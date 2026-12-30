import crypto from 'node:crypto';
export {
  calculateCommissionSplitCents,
  type CommissionSplitInput,
  type CommissionSplitResult,
} from './split';

export type PaymentGatewayProvider = 'asaas' | 'mercado_pago';

export interface PaymentGatewayReadiness {
  provider: PaymentGatewayProvider;
  configured: boolean;
  webhookVerificationReady: boolean;
  missingEnvVars: string[];
}

export function checkPaymentGatewayReadiness(
  env: Record<string, string | undefined>,
): PaymentGatewayReadiness[] {
  const hasWebhookSecret = Boolean(
    env.PAYMENT_WEBHOOK_SECRET?.trim() || env.MERCADO_PAGO_WEBHOOK_SECRET?.trim(),
  );
  const hasServiceRole = Boolean(env.SUPABASE_SERVICE_ROLE_KEY?.trim());

  const mpMissing: string[] = [];
  if (!env.MERCADO_PAGO_ACCESS_TOKEN?.trim()) mpMissing.push('MERCADO_PAGO_ACCESS_TOKEN');
  if (!hasWebhookSecret) mpMissing.push('PAYMENT_WEBHOOK_SECRET');
  if (!hasServiceRole) mpMissing.push('SUPABASE_SERVICE_ROLE_KEY');

  const asaasMissing: string[] = [];
  if (!env.ASAAS_API_KEY?.trim()) asaasMissing.push('ASAAS_API_KEY');
  if (!hasWebhookSecret) asaasMissing.push('PAYMENT_WEBHOOK_SECRET');
  if (!hasServiceRole) asaasMissing.push('SUPABASE_SERVICE_ROLE_KEY');

  return [
    {
      provider: 'mercado_pago',
      configured: Boolean(env.MERCADO_PAGO_ACCESS_TOKEN?.trim()),
      webhookVerificationReady: hasWebhookSecret && hasServiceRole,
      missingEnvVars: mpMissing,
    },
    {
      provider: 'asaas',
      configured: Boolean(env.ASAAS_API_KEY?.trim()),
      webhookVerificationReady: hasWebhookSecret && hasServiceRole,
      missingEnvVars: asaasMissing,
    },
  ];
}

export function verifySharedWebhookSecret(
  provided: string,
  expected: string,
): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyHmacSha256Hex(params: {
  payload: string;
  signatureHex: string;
  secret: string;
}): boolean {
  if (!params.secret || !params.signatureHex) return false;
  const expectedHex = crypto
    .createHmac('sha256', params.secret)
    .update(params.payload)
    .digest('hex');

  const provided = Buffer.from(params.signatureHex.trim().toLowerCase(), 'utf8');
  const expected = Buffer.from(expectedHex.toLowerCase(), 'utf8');
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

export function isWithinReplayWindow(
  timestampSeconds: number,
  options: { maxAgeSeconds?: number; nowMs?: number } = {},
): boolean {
  if (!Number.isFinite(timestampSeconds) || timestampSeconds <= 0) return false;
  const maxAgeSeconds = options.maxAgeSeconds ?? 300;
  const nowSeconds = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const delta = Math.abs(nowSeconds - Math.floor(timestampSeconds));
  return delta <= maxAgeSeconds;
}

export function verifyMercadoPagoSignature(params: {
  signatureHeader: string;
  requestIdHeader: string;
  dataId: string;
  secret: string;
  nowMs?: number;
  maxAgeSeconds?: number;
}): { valid: boolean; reason?: string; timestampSeconds?: number } {
  const parts = params.signatureHeader
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

  let tsRaw = '';
  let v1 = '';
  for (const part of parts) {
    const [key, value] = part.split('=');
    if (key === 'ts') tsRaw = value ?? '';
    if (key === 'v1') v1 = value ?? '';
  }

  const ts = Number.parseInt(tsRaw, 10);
  if (!tsRaw || !v1 || !Number.isFinite(ts)) {
    return { valid: false, reason: 'Cabeçalho x-signature incompleto.' };
  }

  if (
    !isWithinReplayWindow(ts, {
      nowMs: params.nowMs,
      maxAgeSeconds: params.maxAgeSeconds,
    })
  ) {
    return { valid: false, reason: 'Timestamp de webhook fora da janela anti-replay.' };
  }

  const manifest = `id:${params.dataId};request-id:${params.requestIdHeader};ts:${tsRaw};`;
  const ok = verifyHmacSha256Hex({
    payload: manifest,
    signatureHex: v1,
    secret: params.secret,
  });

  if (!ok) {
    return { valid: false, reason: 'Assinatura HMAC-SHA256 divergente.' };
  }

  return { valid: true, timestampSeconds: ts };
}

export function computePayloadSha256(payload: string): string {
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export interface ParsedMercadoPagoWebhookEvent {
  paymentId: string;
  eventId: string;
  eventType: string;
}

/**
 * Parses standard Mercado Pago webhook notifications (v1/v2 JSON body or query params).
 * Returns null when the payload does not match a Mercado Pago payment event.
 */
export function parseMercadoPagoWebhookPayload(
  body: unknown,
  queryParams?: { dataId?: string | null; type?: string | null },
): ParsedMercadoPagoWebhookEvent | null {
  const obj =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;

  const rawType =
    (typeof obj?.type === 'string' ? obj.type : null) ??
    (typeof obj?.topic === 'string' ? obj.topic : null) ??
    queryParams?.type ??
    '';

  const rawAction = typeof obj?.action === 'string' ? obj.action : '';
  const dataObj =
    obj?.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
      ? (obj.data as Record<string, unknown>)
      : null;

  const rawDataId =
    (dataObj?.id !== undefined && dataObj?.id !== null
      ? String(dataObj.id).trim()
      : '') ||
    (queryParams?.dataId?.trim() ?? '');

  const isPaymentEvent =
    rawType.toLowerCase() === 'payment' ||
    rawAction.toLowerCase().startsWith('payment.');

  if (!isPaymentEvent || !rawDataId || !/^[a-zA-Z0-9_-]{1,64}$/.test(rawDataId)) {
    return null;
  }

  const topLevelId =
    obj?.id !== undefined && obj?.id !== null ? String(obj.id).trim() : '';
  const eventType = rawAction.trim() || 'payment.updated';
  const eventId = topLevelId
    ? `mp:${topLevelId}:${rawDataId}`
    : `mp:${rawDataId}:${eventType}`;

  return {
    paymentId: rawDataId,
    eventId,
    eventType,
  };
}
