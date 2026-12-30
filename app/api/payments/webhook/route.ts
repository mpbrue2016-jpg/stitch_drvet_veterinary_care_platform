import { createClient } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { logAuditEvent } from '@/lib/logging/audit';
import { persistServerAuditLog } from '@/lib/notifications/outbox';
import {
  computePayloadSha256,
  isWithinReplayWindow,
  parseMercadoPagoWebhookPayload,
  verifyMercadoPagoSignature,
  verifySharedWebhookSecret,
} from '@/lib/payments/architecture';
import {
  applyRateLimitHeadersToResponse,
  checkRequestRateLimit,
} from '@/lib/security/api-guard';
import { isSchemaMissingError } from '@/services/errors';
import { getSupabasePublicConfig, isSupabaseConfigured } from '@/lib/supabase/config';
import type { Database } from '@/types/database';

const uuidSchema = z.string().uuid();

const internalWebhookPayloadSchema = z
  .object({
    orderId: z.string().uuid(),
    externalReference: z.string().trim().max(80).nullable().optional(),
    provider: z.enum(['asaas', 'mercado_pago', 'manual_gateway']).optional(),
    eventId: z.string().trim().min(1).max(160).optional(),
    eventType: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

interface ResolvedPaymentSettlement {
  orderId: string;
  externalReference: string | null;
  provider: 'asaas' | 'mercado_pago' | 'manual_gateway';
  eventId: string;
  eventType: string;
}

export async function POST(request: NextRequest) {
  const limitCheck = checkRequestRateLimit(request, {
    routeKey: 'api:payments:webhook',
    limit: 60,
    windowMs: 60_000,
  });
  if (!limitCheck.allowed) return limitCheck.response;

  if (!isSupabaseConfigured()) {
    return applyRateLimitHeadersToResponse(
      NextResponse.json({ error: 'Supabase não configurado.' }, { status: 503 }),
      limitCheck.rateLimit,
    );
  }

  const expectedSecret =
    process.env.PAYMENT_WEBHOOK_SECRET?.trim() ||
    process.env.MERCADO_PAGO_WEBHOOK_SECRET?.trim() ||
    '';
  const providedSecret = request.headers.get('x-webhook-secret')?.trim() ?? '';
  const mpSignature = request.headers.get('x-signature')?.trim() ?? '';
  const mpRequestId = request.headers.get('x-request-id')?.trim() ?? '';

  if (!expectedSecret) {
    return applyRateLimitHeadersToResponse(
      NextResponse.json({ error: 'Assinatura de webhook inválida.' }, { status: 401 }),
      limitCheck.rateLimit,
    );
  }

  if (!mpSignature && !verifySharedWebhookSecret(providedSecret, expectedSecret)) {
    const deniedEvent = {
      event: 'payments.webhook_invalid_signature',
      resource: 'payment_orders',
      action: 'webhook_settle',
      outcome: 'denied' as const,
      statusCode: 401,
    };
    logAuditEvent(deniedEvent);
    await persistServerAuditLog(deniedEvent);
    return applyRateLimitHeadersToResponse(
      NextResponse.json({ error: 'Assinatura de webhook inválida.' }, { status: 401 }),
      limitCheck.rateLimit,
    );
  }

  const rawBody = await request.text().catch(() => '');
  let body: unknown = null;
  try {
    body = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    body = null;
  }

  const queryDataId = request.nextUrl.searchParams.get('data.id')?.trim() ?? null;
  const queryType = request.nextUrl.searchParams.get('type')?.trim() ?? null;
  const mpEvent = parseMercadoPagoWebhookPayload(body, {
    dataId: queryDataId,
    type: queryType,
  });

  let resolved: ResolvedPaymentSettlement | null = null;

  if (mpEvent) {
    if (mpSignature) {
      const mpCheck = verifyMercadoPagoSignature({
        signatureHeader: mpSignature,
        requestIdHeader: mpRequestId,
        dataId: queryDataId || mpEvent.paymentId,
        secret: expectedSecret,
      });
      if (!mpCheck.valid) {
        const deniedEvent = {
          event: 'payments.webhook_invalid_signature',
          resource: 'payment_orders',
          action: 'webhook_settle',
          outcome: 'denied' as const,
          statusCode: 401,
          metadata: { paymentId: mpEvent.paymentId },
        };
        logAuditEvent(deniedEvent);
        await persistServerAuditLog(deniedEvent);
        return applyRateLimitHeadersToResponse(
          NextResponse.json({ error: 'Assinatura de webhook inválida.' }, { status: 401 }),
          limitCheck.rateLimit,
        );
      }
    }

    const mpToken = process.env.MERCADO_PAGO_ACCESS_TOKEN?.trim();
    if (!mpToken) {
      return applyRateLimitHeadersToResponse(
        NextResponse.json(
          { error: 'MERCADO_PAGO_ACCESS_TOKEN não configurado no servidor.' },
          { status: 503 },
        ),
        limitCheck.rateLimit,
      );
    }

    let mpRes: Response;
    try {
      mpRes = await fetch(
        `https://api.mercadopago.com/v1/payments/${encodeURIComponent(mpEvent.paymentId)}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${mpToken}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(8000),
        },
      );
    } catch {
      return applyRateLimitHeadersToResponse(
        NextResponse.json(
          { error: 'Falha ao consultar pagamento na API do Mercado Pago.' },
          { status: 502 },
        ),
        limitCheck.rateLimit,
      );
    }

    if (!mpRes.ok) {
      return applyRateLimitHeadersToResponse(
        NextResponse.json(
          { error: `Mercado Pago retornou HTTP ${mpRes.status} ao validar pagamento.` },
          { status: 502 },
        ),
        limitCheck.rateLimit,
      );
    }

    const mpPayment = (await mpRes.json().catch(() => null)) as {
      id?: string | number;
      status?: string;
      external_reference?: string | null;
    } | null;

    const mpStatus = (mpPayment?.status ?? '').toLowerCase();
    const externalOrderId = mpPayment?.external_reference?.trim() ?? '';

    if (mpStatus !== 'approved') {
      logAuditEvent({
        event: 'payments.webhook_mp_non_approved',
        resource: 'webhook_events',
        action: 'webhook_ignore',
        outcome: 'allowed',
        statusCode: 200,
        metadata: {
          paymentId: mpEvent.paymentId,
          providerStatus: mpStatus || 'unknown',
        },
      });
      return applyRateLimitHeadersToResponse(
        NextResponse.json({
          ignored: true,
          provider: 'mercado_pago',
          providerStatus: mpStatus || 'unknown',
        }),
        limitCheck.rateLimit,
      );
    }

    if (!uuidSchema.safeParse(externalOrderId).success) {
      return applyRateLimitHeadersToResponse(
        NextResponse.json(
          { error: 'Pagamento Mercado Pago sem external_reference UUID válido.' },
          { status: 400 },
        ),
        limitCheck.rateLimit,
      );
    }

    resolved = {
      orderId: externalOrderId,
      externalReference: `MP-${String(mpPayment?.id ?? mpEvent.paymentId)}`,
      provider: 'mercado_pago',
      eventId: `${mpEvent.eventId}:approved`,
      eventType: mpEvent.eventType,
    };
  } else {
    const parsed = internalWebhookPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return applyRateLimitHeadersToResponse(
        NextResponse.json({ error: 'Payload de webhook inválido.' }, { status: 400 }),
        limitCheck.rateLimit,
      );
    }

    if (mpSignature) {
      const mpCheck = verifyMercadoPagoSignature({
        signatureHeader: mpSignature,
        requestIdHeader: mpRequestId,
        dataId: queryDataId || parsed.data.eventId || parsed.data.orderId,
        secret: expectedSecret,
      });
      if (!mpCheck.valid) {
        const deniedEvent = {
          event: 'payments.webhook_invalid_signature',
          resource: 'payment_orders',
          action: 'webhook_settle',
          outcome: 'denied' as const,
          statusCode: 401,
          metadata: { orderId: parsed.data.orderId },
        };
        logAuditEvent(deniedEvent);
        await persistServerAuditLog(deniedEvent);
        return applyRateLimitHeadersToResponse(
          NextResponse.json({ error: 'Assinatura de webhook inválida.' }, { status: 401 }),
          limitCheck.rateLimit,
        );
      }
    }

    resolved = {
      orderId: parsed.data.orderId,
      externalReference: parsed.data.externalReference ?? null,
      provider: parsed.data.provider ?? 'manual_gateway',
      eventId:
        parsed.data.eventId ||
        request.headers.get('x-webhook-event-id')?.trim() ||
        `order:${parsed.data.orderId}`,
      eventType: parsed.data.eventType ?? 'payment.confirmed',
    };
  }

  const rawTimestamp = request.headers.get('x-webhook-timestamp')?.trim();
  if (rawTimestamp) {
    const parsedTs = Number.parseInt(rawTimestamp, 10);
    if (!isWithinReplayWindow(parsedTs, { maxAgeSeconds: 300 })) {
      const replayEvent = {
        event: 'payments.webhook_replay_rejected',
        resource: 'webhook_events',
        action: 'webhook_settle',
        outcome: 'denied' as const,
        statusCode: 401,
        metadata: { orderId: resolved.orderId },
      };
      logAuditEvent(replayEvent);
      await persistServerAuditLog(replayEvent);
      return applyRateLimitHeadersToResponse(
        NextResponse.json(
          { error: 'Timestamp do webhook fora da janela anti-replay.' },
          { status: 401 },
        ),
        limitCheck.rateLimit,
      );
    }
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!serviceRoleKey) {
    return applyRateLimitHeadersToResponse(
      NextResponse.json(
        { error: 'Chave de serviço do servidor não configurada.' },
        { status: 503 },
      ),
      limitCheck.rateLimit,
    );
  }

  const { url } = getSupabasePublicConfig();
  const adminClient = createClient<Database>(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { provider, eventId, eventType, orderId, externalReference } = resolved;
  const payloadHash = computePayloadSha256(rawBody || JSON.stringify(resolved));

  // Idempotência: verificar se evento já foi processado na tabela webhook_events
  const { data: existingEvent, error: lookupError } = await adminClient
    .from('webhook_events')
    .select('id, status, processed_at')
    .eq('provider', provider)
    .eq('event_id', eventId)
    .maybeSingle();

  const idempotencyTableMissing = lookupError ? isSchemaMissingError(lookupError) : false;

  if (!idempotencyTableMissing && existingEvent) {
    logAuditEvent({
      event: 'payments.webhook_duplicate',
      resource: 'webhook_events',
      action: 'webhook_settle',
      outcome: 'allowed',
      statusCode: 200,
      metadata: {
        provider,
        eventId,
        orderId,
        duplicate: true,
      },
    });
    return applyRateLimitHeadersToResponse(
      NextResponse.json({
        duplicate: true,
        settled: null,
        processedAt: existingEvent.processed_at,
      }),
      limitCheck.rateLimit,
    );
  }

  const { data: order, error } = await adminClient.rpc('settle_payment_order', {
    target_order_id: orderId,
    target_reference: externalReference,
  });

  if (error) {
    const status = error.code === 'P0002' ? 404 : 400;
    if (!idempotencyTableMissing) {
      await adminClient.from('webhook_events').upsert(
        {
          provider,
          event_id: eventId,
          event_type: eventType,
          order_id: status === 404 ? null : orderId,
          payload_hash: payloadHash,
          status: 'failed',
        },
        { onConflict: 'provider,event_id' },
      );
    }
    logAuditEvent({
      event: 'payments.webhook_failed',
      resource: 'payment_orders',
      action: 'webhook_settle',
      outcome: 'error',
      statusCode: status,
      metadata: { provider, eventId, orderId },
    });
    return applyRateLimitHeadersToResponse(
      NextResponse.json({ error: error.message }, { status }),
      limitCheck.rateLimit,
    );
  }

  if (!idempotencyTableMissing) {
    await adminClient.from('webhook_events').insert({
      provider,
      event_id: eventId,
      event_type: eventType,
      order_id: orderId,
      payload_hash: payloadHash,
      status: 'processed',
    });
  }

  const settledAudit = {
    event: 'payments.webhook_settled',
    resource: 'payment_orders',
    action: 'webhook_settle',
    outcome: 'allowed' as const,
    statusCode: 200,
    metadata: {
      provider,
      eventId,
      orderId,
      idempotencyRecorded: !idempotencyTableMissing,
    },
  };
  logAuditEvent(settledAudit);
  await persistServerAuditLog(settledAudit);

  return applyRateLimitHeadersToResponse(
    NextResponse.json({
      duplicate: false,
      settled: order,
      idempotencyRecorded: !idempotencyTableMissing,
    }),
    limitCheck.rateLimit,
  );
}
