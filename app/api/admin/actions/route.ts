import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { isMasterAdminAccount } from '@/lib/auth/master-admin';
import { isValidCnpj, isValidCpf, isValidUf, onlyDigits } from '@/lib/documents';
import { logAuditEvent } from '@/lib/logging/audit';
import type { Database } from '@/types/database';
import {
  persistServerAuditLog,
  recordRoleApplicationNotificationOutbox,
} from '@/lib/notifications/outbox';
import {
  applyRateLimitHeadersToResponse,
  requireProtectedApiContext,
} from '@/lib/security/api-guard';
import { validateSafeExternalUrl } from '@/lib/security/ssrf';
import { supabaseErrorResponse } from '@/lib/supabase/api-error';
import {
  adminReviewRoleApplicationSchema,
  adminUpdateUserRoleSchema,
  saveIntegrationConfigSchema,
} from '@/lib/validations';

const adminActionBodySchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('update_role'),
      payload: adminUpdateUserRoleSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('review_application'),
      payload: adminReviewRoleApplicationSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('save_integration'),
      payload: saveIntegrationConfigSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('toggle_partner_listing'),
      payload: z
        .object({
          partnerId: z.string().uuid(),
          active: z.boolean(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('toggle_ad_campaign'),
      payload: z
        .object({
          campaignId: z.string().uuid(),
          status: z.enum(['active', 'paused']),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('toggle_vet_status'),
      payload: z
        .object({
          organizationId: z.string().uuid(),
          userId: z.string().uuid(),
          status: z.enum(['approved', 'pending', 'suspended']),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('update_gp_fee'),
      payload: z
        .object({
          feeCents: z.number().int().min(1000).max(500000),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('set_vet_pricing_tier'),
      payload: z
        .object({
          organizationId: z.string().uuid(),
          userId: z.string().uuid(),
          isGeneralPractitioner: z.boolean(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('create_subscription_plan'),
      payload: z
        .object({
          name: z.string().trim().min(2).max(120),
          description: z.string().trim().min(4).max(400),
          priceCents: z.number().int().min(100).max(5000000),
          interval: z.enum(['monthly', 'annual']),
          discountPercent: z.number().int().min(0).max(100),
          benefits: z.array(z.string().trim().min(1).max(160)).max(12),
          partnerListingId: z.string().uuid().nullable().optional(),
          active: z.boolean().optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('update_subscription_plan'),
      payload: z
        .object({
          planId: z.string().uuid(),
          name: z.string().trim().min(2).max(120).optional(),
          description: z.string().trim().min(4).max(400).optional(),
          priceCents: z.number().int().min(100).max(5000000).optional(),
          interval: z.enum(['monthly', 'annual']).optional(),
          discountPercent: z.number().int().min(0).max(100).optional(),
          benefits: z.array(z.string().trim().min(1).max(160)).max(12).optional(),
          partnerListingId: z.string().uuid().nullable().optional(),
          active: z.boolean().optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('set_user_status'),
      payload: z
        .object({
          userId: z.string().uuid(),
          accountStatus: z.enum(['active', 'suspended', 'blocked']),
          reason: z.string().trim().max(300).nullable().optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('update_user_profile'),
      payload: z
        .object({
          userId: z.string().uuid(),
          displayName: z.string().trim().min(2, 'Nome deve ter pelo menos 2 caracteres.').max(120),
          email: z.string().trim().email('E-mail inválido.').max(320).nullable().optional(),
          phone: z.string().trim().max(32).nullable().optional(),
          role: z.enum(['tutor', 'veterinarian', 'partner', 'admin']).optional(),
          documentType: z.enum(['cpf', 'cnpj']).nullable().optional(),
          documentNumber: z.string().trim().max(24).nullable().optional(),
          crmvNumber: z.string().trim().max(32).nullable().optional(),
          crmvRegion: z.string().trim().max(2).nullable().optional(),
          specialty: z.string().trim().max(120).nullable().optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('delete_user'),
      payload: z
        .object({
          userId: z.string().uuid(),
        })
        .strict(),
    })
    .strict(),
]);

function slugifyPlanName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${base || 'plano'}-${suffix}`;
}

export async function POST(request: NextRequest) {
  const ctx = await requireProtectedApiContext(request, {
    routeKey: 'api:admin:actions',
    limit: 30,
    windowMs: 60_000,
  });
  if (!ctx.ok) return ctx.response;
  const { supabase, user: authUser, rateLimit, requestId } = ctx;

  const body: unknown = await request.json().catch(() => null);
  const parsed = adminActionBodySchema.safeParse(body);
  if (!parsed.success) {
    return applyRateLimitHeadersToResponse(
      NextResponse.json(
        { error: 'Dados administrativos inválidos.', details: parsed.error.flatten() },
        { status: 400 },
      ),
      rateLimit,
    );
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', authUser.id)
    .maybeSingle();

  if (profileError) {
    return applyRateLimitHeadersToResponse(
      supabaseErrorResponse(
        profileError,
        'Não foi possível validar suas permissões administrativas.',
        500,
      ),
      rateLimit,
    );
  }

  if (!isMasterAdminAccount(profile?.role, authUser.email)) {
    const deniedAudit = {
      event: 'admin.action_denied',
      resource: 'admin_console',
      action: parsed.data.action,
      outcome: 'denied' as const,
      actorId: authUser.id,
      statusCode: 403,
      requestId,
    };
    logAuditEvent(deniedAudit);
    await persistServerAuditLog(deniedAudit);
    return applyRateLimitHeadersToResponse(
      NextResponse.json(
        { error: 'Acesso restrito a administradores.' },
        { status: 403 },
      ),
      rateLimit,
    );
  }

  if (parsed.data.action === 'update_role') {
    const { userId, role } = parsed.data.payload;
    if (role === 'admin' && userId !== authUser.id) {
      return applyRateLimitHeadersToResponse(
        NextResponse.json(
          {
            error:
              'A plataforma permite apenas um único Administrador Master exclusivo.',
          },
          { status: 403 },
        ),
        rateLimit,
      );
    }
    if (userId === authUser.id && role !== 'admin') {
      return applyRateLimitHeadersToResponse(
        NextResponse.json(
          { error: 'Não é possível remover o próprio acesso administrativo.' },
          { status: 400 },
        ),
        rateLimit,
      );
    }

    const { data, error } = await supabase.rpc('admin_update_user_role', {
      target_user: userId,
      next_role: role,
    });

    if (error || !data) {
      const status = error?.code === 'P0002' ? 404 : error?.code === '42501' ? 403 : 400;
      return applyRateLimitHeadersToResponse(
        supabaseErrorResponse(
          error ?? new Error('Usuário não encontrado.'),
          'Não foi possível atualizar a permissão deste usuário.',
          status,
        ),
        rateLimit,
      );
    }

    const audit = {
      event: 'admin.user_role_updated',
      resource: 'profiles',
      action: 'update_role',
      outcome: 'allowed' as const,
      actorId: authUser.id,
      statusCode: 200,
      requestId,
      metadata: { targetUserId: userId, nextRole: role },
    };
    logAuditEvent(audit);
    await persistServerAuditLog(audit);

    return applyRateLimitHeadersToResponse(
      NextResponse.json({
        user: {
          ...data,
          email: data.email ?? undefined,
        },
      }),
      rateLimit,
    );
  }

  if (parsed.data.action === 'review_application') {
    const { applicationId, approve, notes } = parsed.data.payload;
    const { data, error } = await supabase.rpc('review_role_application', {
      target_application: applicationId,
      approve,
      target_notes: notes || null,
    });

    if (error || !data) {
      const status = error?.code === 'P0002' ? 404 : error?.code === '42501' ? 403 : 400;
      return applyRateLimitHeadersToResponse(
        supabaseErrorResponse(
          error ?? new Error('Solicitação não encontrada.'),
          'Não foi possível registrar a avaliação deste credenciamento.',
          status,
        ),
        rateLimit,
      );
    }

    await recordRoleApplicationNotificationOutbox({
      recipientUserId: data.user_id,
      approved: approve,
    });

    const audit = {
      event: approve ? 'admin.role_application_approved' : 'admin.role_application_rejected',
      resource: 'role_applications',
      action: 'review',
      outcome: 'allowed' as const,
      actorId: authUser.id,
      statusCode: 200,
      requestId,
      metadata: {
        applicationId: data.id,
        applicantUserId: data.user_id,
        requestedRole: data.requested_role,
        approved: approve,
      },
    };
    logAuditEvent(audit);
    await persistServerAuditLog(audit);

    return applyRateLimitHeadersToResponse(
      NextResponse.json({ application: data }),
      rateLimit,
    );
  }

  if (parsed.data.action === 'toggle_partner_listing') {
    const { partnerId, active } = parsed.data.payload;
    const { data, error } = await supabase
      .from('partner_listings')
      .update({ active })
      .eq('id', partnerId)
      .select('id, trade_name, active')
      .single();

    if (error || !data) {
      return applyRateLimitHeadersToResponse(
        supabaseErrorResponse(
          error ?? new Error('Parceiro não encontrado.'),
          'Não foi possível atualizar o status deste parceiro.',
          400,
        ),
        rateLimit,
      );
    }

    const audit = {
      event: 'admin.partner_listing_toggled',
      resource: 'partner_listings',
      action: 'update',
      outcome: 'allowed' as const,
      actorId: authUser.id,
      statusCode: 200,
      requestId,
      metadata: { partnerId, active },
    };
    logAuditEvent(audit);
    await persistServerAuditLog(audit);

    return applyRateLimitHeadersToResponse(
      NextResponse.json({ partner: data }),
      rateLimit,
    );
  }

  if (parsed.data.action === 'toggle_ad_campaign') {
    const { campaignId, status } = parsed.data.payload;
    const { data, error } = await supabase
      .from('ad_campaigns')
      .update({ status })
      .eq('id', campaignId)
      .select('id, title, status')
      .single();

    if (error || !data) {
      return applyRateLimitHeadersToResponse(
        supabaseErrorResponse(
          error ?? new Error('Campanha não encontrada.'),
          'Não foi possível atualizar o status desta campanha.',
          400,
        ),
        rateLimit,
      );
    }

    const audit = {
      event: 'admin.ad_campaign_toggled',
      resource: 'ad_campaigns',
      action: 'update',
      outcome: 'allowed' as const,
      actorId: authUser.id,
      statusCode: 200,
      requestId,
      metadata: { campaignId, status },
    };
    logAuditEvent(audit);
    await persistServerAuditLog(audit);

    return applyRateLimitHeadersToResponse(
      NextResponse.json({ campaign: data }),
      rateLimit,
    );
  }

  if (parsed.data.action === 'toggle_vet_status') {
    const { organizationId, userId, status } = parsed.data.payload;
    const { data, error } = await supabase
      .from('veterinarian_profiles')
      .update({ status })
      .eq('organization_id', organizationId)
      .eq('user_id', userId)
      .select('organization_id, user_id, status')
      .single();

    if (error || !data) {
      return applyRateLimitHeadersToResponse(
        supabaseErrorResponse(
          error ?? new Error('Perfil veterinário não encontrado.'),
          'Não foi possível atualizar o status deste veterinário.',
          400,
        ),
        rateLimit,
      );
    }

    const audit = {
      event: 'admin.vet_status_updated',
      resource: 'veterinarian_profiles',
      action: 'update',
      outcome: 'allowed' as const,
      actorId: authUser.id,
      statusCode: 200,
      requestId,
      metadata: { organizationId, userId, status },
    };
    logAuditEvent(audit);
    await persistServerAuditLog(audit);

    return applyRateLimitHeadersToResponse(
      NextResponse.json({ veterinarian: data }),
      rateLimit,
    );
  }

  if (parsed.data.action === 'update_gp_fee') {
    const { feeCents } = parsed.data.payload;
    const { data, error } = await supabase.rpc(
      'admin_update_general_practitioner_fee',
      { target_fee_cents: feeCents },
    );

    if (error || !data) {
      const status = error?.code === '42501' ? 403 : 400;
      return applyRateLimitHeadersToResponse(
        supabaseErrorResponse(
          error ?? new Error('Falha ao atualizar valor de Clínico Geral.'),
          'Não foi possível atualizar o valor oficial de Clínico Geral.',
          status,
        ),
        rateLimit,
      );
    }

    const audit = {
      event: 'admin.gp_fee_updated',
      resource: 'platform_pricing_settings',
      action: 'update',
      outcome: 'allowed' as const,
      actorId: authUser.id,
      statusCode: 200,
      requestId,
      metadata: { feeCents },
    };
    logAuditEvent(audit);
    await persistServerAuditLog(audit);

    return applyRateLimitHeadersToResponse(
      NextResponse.json({ pricingSettings: data }),
      rateLimit,
    );
  }

  if (parsed.data.action === 'set_vet_pricing_tier') {
    const { organizationId, userId, isGeneralPractitioner } = parsed.data.payload;
    const { data, error } = await supabase.rpc('admin_set_vet_pricing_tier', {
      target_organization: organizationId,
      target_user: userId,
      target_is_general: isGeneralPractitioner,
    });

    if (error || !data) {
      const status =
        error?.code === 'P0002' ? 404 : error?.code === '42501' ? 403 : 400;
      return applyRateLimitHeadersToResponse(
        supabaseErrorResponse(
          error ?? new Error('Perfil veterinário não encontrado.'),
          'Não foi possível alterar a categoria de preço deste veterinário.',
          status,
        ),
        rateLimit,
      );
    }

    const audit = {
      event: 'admin.vet_pricing_tier_updated',
      resource: 'veterinarian_profiles',
      action: 'update',
      outcome: 'allowed' as const,
      actorId: authUser.id,
      statusCode: 200,
      requestId,
      metadata: { organizationId, userId, isGeneralPractitioner },
    };
    logAuditEvent(audit);
    await persistServerAuditLog(audit);

    return applyRateLimitHeadersToResponse(
      NextResponse.json({ veterinarian: data }),
      rateLimit,
    );
  }

  if (parsed.data.action === 'create_subscription_plan') {
    const input = parsed.data.payload;
    const { data, error } = await supabase
      .from('subscription_plans')
      .insert({
        slug: slugifyPlanName(input.name),
        name: input.name,
        description: input.description,
        price_cents: input.priceCents,
        interval: input.interval,
        discount_percent: input.discountPercent,
        benefits: input.benefits,
        partner_listing_id: input.partnerListingId ?? null,
        active: input.active ?? true,
      })
      .select(
        'id, slug, name, description, price_cents, interval, discount_percent, benefits, active, partner_listing_id',
      )
      .single();

    if (error || !data) {
      return applyRateLimitHeadersToResponse(
        supabaseErrorResponse(
          error ?? new Error('Falha ao criar plano.'),
          'Não foi possível criar o plano de assinatura.',
          400,
        ),
        rateLimit,
      );
    }

    const audit = {
      event: 'admin.subscription_plan_created',
      resource: 'subscription_plans',
      action: 'create',
      outcome: 'allowed' as const,
      actorId: authUser.id,
      statusCode: 201,
      requestId,
      metadata: {
        planId: data.id,
        priceCents: data.price_cents,
        partnerListingId: data.partner_listing_id,
      },
    };
    logAuditEvent(audit);
    await persistServerAuditLog(audit);

    return applyRateLimitHeadersToResponse(
      NextResponse.json({ plan: data }, { status: 201 }),
      rateLimit,
    );
  }

  if (parsed.data.action === 'update_subscription_plan') {
    const input = parsed.data.payload;
    const updatePayload: Database['public']['Tables']['subscription_plans']['Update'] =
      {};
    if (input.name !== undefined) updatePayload.name = input.name;
    if (input.description !== undefined) updatePayload.description = input.description;
    if (input.priceCents !== undefined) updatePayload.price_cents = input.priceCents;
    if (input.interval !== undefined) updatePayload.interval = input.interval;
    if (input.discountPercent !== undefined) {
      updatePayload.discount_percent = input.discountPercent;
    }
    if (input.benefits !== undefined) updatePayload.benefits = input.benefits;
    if (input.partnerListingId !== undefined) {
      updatePayload.partner_listing_id = input.partnerListingId;
    }
    if (input.active !== undefined) updatePayload.active = input.active;

    const { data, error } = await supabase
      .from('subscription_plans')
      .update(updatePayload)
      .eq('id', input.planId)
      .select(
        'id, slug, name, description, price_cents, interval, discount_percent, benefits, active, partner_listing_id',
      )
      .single();

    if (error || !data) {
      return applyRateLimitHeadersToResponse(
        supabaseErrorResponse(
          error ?? new Error('Plano não encontrado.'),
          'Não foi possível atualizar o plano de assinatura.',
          400,
        ),
        rateLimit,
      );
    }

    const audit = {
      event: 'admin.subscription_plan_updated',
      resource: 'subscription_plans',
      action: 'update',
      outcome: 'allowed' as const,
      actorId: authUser.id,
      statusCode: 200,
      requestId,
      metadata: {
        planId: data.id,
        priceCents: data.price_cents,
        active: data.active,
      },
    };
    logAuditEvent(audit);
    await persistServerAuditLog(audit);

    return applyRateLimitHeadersToResponse(
      NextResponse.json({ plan: data }),
      rateLimit,
    );
  }

  if (parsed.data.action === 'set_user_status') {
    const { userId, accountStatus, reason } = parsed.data.payload;
    if (userId === authUser.id && accountStatus !== 'active') {
      return applyRateLimitHeadersToResponse(
        NextResponse.json(
          {
            error:
              'Não é possível suspender ou bloquear sua própria conta administrativa.',
          },
          { status: 400 },
        ),
        rateLimit,
      );
    }

    const { data, error } = await supabase.rpc('admin_set_user_account_status', {
      target_user: userId,
      next_status: accountStatus,
      target_reason: reason || null,
    });

    if (error || !data) {
      const status =
        error?.code === 'P0002' ? 404 : error?.code === '42501' ? 403 : 400;
      return applyRateLimitHeadersToResponse(
        supabaseErrorResponse(
          error ?? new Error('Usuário não encontrado.'),
          'Não foi possível atualizar o status da conta.',
          status,
        ),
        rateLimit,
      );
    }

    const audit = {
      event: `admin.user_${accountStatus}`,
      resource: 'profiles',
      action: 'set_user_status',
      outcome: 'allowed' as const,
      actorId: authUser.id,
      statusCode: 200,
      requestId,
      metadata: { targetUserId: userId, accountStatus, hasReason: Boolean(reason) },
    };
    logAuditEvent(audit);
    await persistServerAuditLog(audit);

    return applyRateLimitHeadersToResponse(
      NextResponse.json({ user: data }),
      rateLimit,
    );
  }

  if (parsed.data.action === 'update_user_profile') {
    const input = parsed.data.payload;
    if (input.role === 'admin' && input.userId !== authUser.id) {
      return applyRateLimitHeadersToResponse(
        NextResponse.json(
          {
            error:
              'A plataforma permite apenas um único Administrador Master exclusivo.',
          },
          { status: 403 },
        ),
        rateLimit,
      );
    }
    const rawDoc = input.documentNumber?.trim() ?? '';
    const cleanDigits = rawDoc ? onlyDigits(rawDoc) : '';
    let normalizedDocType: 'cpf' | 'cnpj' | null = input.documentType ?? null;

    if (cleanDigits) {
      if (normalizedDocType === 'cpf' || (!normalizedDocType && cleanDigits.length === 11)) {
        if (!isValidCpf(cleanDigits)) {
          return applyRateLimitHeadersToResponse(
            NextResponse.json(
              { error: 'CPF inválido. Verifique os 11 dígitos informados.' },
              { status: 400 },
            ),
            rateLimit,
          );
        }
        normalizedDocType = 'cpf';
      } else if (
        normalizedDocType === 'cnpj' ||
        (!normalizedDocType && cleanDigits.length === 14)
      ) {
        if (!isValidCnpj(cleanDigits)) {
          return applyRateLimitHeadersToResponse(
            NextResponse.json(
              { error: 'CNPJ inválido. Verifique os 14 dígitos informados.' },
              { status: 400 },
            ),
            rateLimit,
          );
        }
        normalizedDocType = 'cnpj';
      } else {
        return applyRateLimitHeadersToResponse(
          NextResponse.json(
            { error: 'Documento inválido. Informe CPF (11 dígitos) ou CNPJ (14 dígitos).' },
            { status: 400 },
          ),
          rateLimit,
        );
      }
    }

    const cleanRegion = input.crmvRegion?.trim().toUpperCase() || null;
    if (cleanRegion && !isValidUf(cleanRegion)) {
      return applyRateLimitHeadersToResponse(
        NextResponse.json(
          { error: 'UF do CRMV inválida.' },
          { status: 400 },
        ),
        rateLimit,
      );
    }

    const { data, error } = await supabase.rpc('admin_update_user_profile', {
      target_user: input.userId,
      target_display_name: input.displayName,
      target_email: input.email ?? null,
      target_phone: input.phone ?? null,
      target_role: input.role ?? null,
      target_document_type:
        input.documentNumber === undefined ? null : normalizedDocType,
      target_document_number:
        input.documentNumber === undefined ? null : cleanDigits,
      target_crmv_number: input.crmvNumber?.trim() || null,
      target_crmv_region: cleanRegion,
      target_specialty:
        input.specialty === undefined ? null : input.specialty?.trim() ?? '',
    });

    if (error || !data) {
      const status =
        error?.code === '23505'
          ? 409
          : error?.code === 'P0002'
            ? 404
            : error?.code === '42501'
              ? 403
              : 400;
      return applyRateLimitHeadersToResponse(
        supabaseErrorResponse(
          error ?? new Error('Não foi possível editar o cadastro.'),
          status === 409
            ? 'Este CPF/CNPJ, CRMV ou e-mail já está em uso por outro usuário.'
            : 'Não foi possível atualizar o cadastro do usuário.',
          status,
        ),
        rateLimit,
      );
    }

    const audit = {
      event: 'admin.user_profile_updated',
      resource: 'profiles',
      action: 'update_user_profile',
      outcome: 'allowed' as const,
      actorId: authUser.id,
      statusCode: 200,
      requestId,
      metadata: { targetUserId: input.userId, role: data.role },
    };
    logAuditEvent(audit);
    await persistServerAuditLog(audit);

    return applyRateLimitHeadersToResponse(
      NextResponse.json({ user: data }),
      rateLimit,
    );
  }

  if (parsed.data.action === 'delete_user') {
    const { userId } = parsed.data.payload;
    if (userId === authUser.id) {
      return applyRateLimitHeadersToResponse(
        NextResponse.json(
          { error: 'Não é possível excluir sua própria conta de Administrador Master.' },
          { status: 400 },
        ),
        rateLimit,
      );
    }

    const { data, error } = await supabase.rpc('admin_delete_user', {
      target_user: userId,
    });

    if (error || !data) {
      const status =
        error?.code === 'P0002' ? 404 : error?.code === '42501' ? 403 : 400;
      return applyRateLimitHeadersToResponse(
        supabaseErrorResponse(
          error ?? new Error('Usuário não encontrado.'),
          'Não foi possível excluir esta conta.',
          status,
        ),
        rateLimit,
      );
    }

    const resultObj =
      data && typeof data === 'object' && !Array.isArray(data)
        ? (data as { mode?: string; user_id?: string })
        : {};

    const audit = {
      event: 'admin.user_deleted',
      resource: 'profiles',
      action: 'delete_user',
      outcome: 'allowed' as const,
      actorId: authUser.id,
      statusCode: 200,
      requestId,
      metadata: { targetUserId: userId, mode: resultObj.mode ?? 'unknown' },
    };
    logAuditEvent(audit);
    await persistServerAuditLog(audit);

    return applyRateLimitHeadersToResponse(
      NextResponse.json({
        deleted: {
          userId,
          mode: resultObj.mode === 'anonymized' ? 'anonymized' : 'hard_deleted',
        },
      }),
      rateLimit,
    );
  }

  const integrationInput = parsed.data.payload;
  const urlCheck = await validateSafeExternalUrl(integrationInput.webhook_endpoint);
  if (!urlCheck.valid) {
    const blockedAudit = {
      event: 'admin.integration_ssrf_blocked',
      resource: 'integration_configs',
      action: 'save',
      outcome: 'denied' as const,
      actorId: authUser.id,
      statusCode: 400,
      requestId,
      metadata: { provider: integrationInput.provider },
    };
    logAuditEvent(blockedAudit);
    await persistServerAuditLog(blockedAudit);

    return applyRateLimitHeadersToResponse(
      NextResponse.json({ error: urlCheck.reason }, { status: 400 }),
      rateLimit,
    );
  }

  const existingQuery = supabase
    .from('integration_configs')
    .select('id')
    .eq('provider', integrationInput.provider);

  const { data: existing, error: existingError } = await (
    integrationInput.organization_id
      ? existingQuery.eq('organization_id', integrationInput.organization_id)
      : existingQuery.is('organization_id', null)
  ).maybeSingle();

  if (existingError) {
    return applyRateLimitHeadersToResponse(
      supabaseErrorResponse(
        existingError,
        'Não foi possível consultar a configuração existente da integração.',
        500,
      ),
      rateLimit,
    );
  }

  const payload = {
    organization_id: integrationInput.organization_id ?? null,
    provider: integrationInput.provider,
    environment: integrationInput.environment,
    webhook_endpoint: urlCheck.url.toString(),
    active: integrationInput.active,
    last_status: integrationInput.active ? 'pending_test' : 'paused',
    last_checked_at: null,
  };

  const query = existing
    ? supabase
        .from('integration_configs')
        .update(payload)
        .eq('id', existing.id)
    : supabase.from('integration_configs').insert(payload);

  const { data: savedIntegration, error: saveError } = await query
    .select(
      'id, organization_id, provider, environment, webhook_endpoint, active, last_status, last_checked_at',
    )
    .single();

  if (saveError || !savedIntegration) {
    return applyRateLimitHeadersToResponse(
      supabaseErrorResponse(
        saveError ?? new Error('Falha ao salvar integração.'),
        'Não foi possível salvar a configuração da integração.',
        400,
      ),
      rateLimit,
    );
  }

  const savedAudit = {
    event: 'admin.integration_saved',
    resource: 'integration_configs',
    action: 'save',
    outcome: 'allowed' as const,
    actorId: authUser.id,
    statusCode: 200,
    requestId,
    metadata: {
      integrationId: savedIntegration.id,
      provider: savedIntegration.provider,
      environment: savedIntegration.environment,
      active: savedIntegration.active,
    },
  };
  logAuditEvent(savedAudit);
  await persistServerAuditLog(savedAudit);

  return applyRateLimitHeadersToResponse(
    NextResponse.json({ integration: savedIntegration }),
    rateLimit,
  );
}
