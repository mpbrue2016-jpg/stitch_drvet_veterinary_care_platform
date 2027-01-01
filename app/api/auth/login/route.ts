import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { isEmailConfirmedUser } from '@/lib/auth/guards';
import { isMasterAdminAccount, isMasterAdminEmail } from '@/lib/auth/master-admin';
import { parseLoginIdentifier } from '@/lib/documents';
import { logAuditEvent } from '@/lib/logging/audit';
import { persistServerAuditLog } from '@/lib/notifications/outbox';
import {
  applyRateLimitHeadersToResponse,
  checkRequestRateLimit,
} from '@/lib/security/api-guard';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const loginBodySchema = z
  .object({
    identifier: z.string().trim().min(1, 'Informe seu documento ou e-mail.').max(200),
    password: z.string().min(8, 'A senha precisa ter pelo menos 8 caracteres.').max(200),
    portal: z.enum(['tutor', 'veterinarian', 'partner', 'admin']),
  })
  .strict();

export async function POST(request: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: 'O serviço de autenticação está temporariamente indisponível.' },
      { status: 503 },
    );
  }

  const rateCheck = checkRequestRateLimit(request, {
    routeKey: 'api:auth:login',
    limit: 15,
    windowMs: 60_000,
  });
  if (!rateCheck.allowed) return rateCheck.response;
  const { rateLimit } = rateCheck;

  const body: unknown = await request.json().catch(() => null);
  const parsed = loginBodySchema.safeParse(body);
  if (!parsed.success) {
    return applyRateLimitHeadersToResponse(
      NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Credenciais inválidas.' },
        { status: 400 },
      ),
      rateLimit,
    );
  }

  const { identifier, password, portal } = parsed.data;
  const idCheck = parseLoginIdentifier(identifier, portal);
  if (!idCheck.ok) {
    return applyRateLimitHeadersToResponse(
      NextResponse.json({ error: idCheck.error }, { status: 400 }),
      rateLimit,
    );
  }

  const supabase = await createSupabaseServerClient();
  let resolvedEmail: string | null = null;

  if (idCheck.kind === 'email') {
    resolvedEmail = idCheck.value;
    if (portal === 'admin' && !isMasterAdminEmail(resolvedEmail)) {
      const deniedAudit = {
        event: 'auth.admin_email_denied',
        resource: 'auth',
        action: 'login',
        outcome: 'denied' as const,
        actorId: null,
        statusCode: 403,
        metadata: { portal },
      };
      logAuditEvent(deniedAudit);
      await persistServerAuditLog(deniedAudit);
      return applyRateLimitHeadersToResponse(
        NextResponse.json(
          {
            error:
              'Acesso restrito ao único Administrador Master autorizado. Selecione a aba do seu perfil (Tutor, Veterinário ou Parceiro) para entrar.',
          },
          { status: 403 },
        ),
        rateLimit,
      );
    }
  } else {
    const { data: emailFromDoc, error: resolveError } = await supabase.rpc(
      'resolve_login_email_by_identifier',
      {
        target_kind: idCheck.kind,
        target_value: idCheck.value,
        target_region: idCheck.kind === 'crmv' ? idCheck.region : null,
      },
    );
    if (resolveError) {
      return applyRateLimitHeadersToResponse(
        NextResponse.json(
          { error: 'Não foi possível validar o documento informado agora.' },
          { status: 500 },
        ),
        rateLimit,
      );
    }
    resolvedEmail = typeof emailFromDoc === 'string' && emailFromDoc.trim() ? emailFromDoc.trim() : null;
  }

  if (!resolvedEmail) {
    return applyRateLimitHeadersToResponse(
      NextResponse.json(
        { error: 'Documento, e-mail ou senha incorretos.' },
        { status: 401 },
      ),
      rateLimit,
    );
  }

  const { data: authData, error: signInError } =
    await supabase.auth.signInWithPassword({
      email: resolvedEmail,
      password,
    });

  if (signInError || !authData.user) {
    const raw = (signInError?.message ?? '').toLowerCase();
    if (raw.includes('email not confirmed')) {
      return applyRateLimitHeadersToResponse(
        NextResponse.json(
          {
            error: 'Confirme seu e-mail pelo link enviado antes de entrar.',
            code: 'unconfirmed',
          },
          { status: 403 },
        ),
        rateLimit,
      );
    }
    if (raw.includes('rate limit') || raw.includes('too many requests')) {
      return applyRateLimitHeadersToResponse(
        NextResponse.json(
          {
            error:
              'Muitas tentativas em sequência. Aguarde alguns instantes e tente novamente.',
          },
          { status: 429 },
        ),
        rateLimit,
      );
    }
    return applyRateLimitHeadersToResponse(
      NextResponse.json(
        { error: 'Documento, e-mail ou senha incorretos.' },
        { status: 401 },
      ),
      rateLimit,
    );
  }

  if (!isEmailConfirmedUser(authData.user)) {
    await supabase.auth.signOut().catch(() => null);
    return applyRateLimitHeadersToResponse(
      NextResponse.json(
        {
          error: 'Confirme seu e-mail pelo link enviado antes de entrar.',
          code: 'unconfirmed',
        },
        { status: 403 },
      ),
      rateLimit,
    );
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select(
      'id, display_name, email, role, document_type, document_number, account_status, status_reason',
    )
    .eq('id', authData.user.id)
    .maybeSingle();

  if (
    profile?.account_status === 'blocked' ||
    profile?.account_status === 'suspended'
  ) {
    await supabase.auth.signOut().catch(() => null);
    const blockedMsg =
      profile.account_status === 'blocked'
        ? 'Esta conta foi bloqueada pela administração do DrVet.'
        : 'Esta conta está temporariamente suspensa pela administração do DrVet.';
    return applyRateLimitHeadersToResponse(
      NextResponse.json(
        {
          error: profile.status_reason
            ? `${blockedMsg} Motivo: ${profile.status_reason}`
            : `${blockedMsg} Entre em contato com o suporte.`,
          code: profile.account_status,
        },
        { status: 403 },
      ),
      rateLimit,
    );
  }

  const effectiveRole = profile?.role ?? 'tutor';
  if (
    portal === 'admin' &&
    !isMasterAdminAccount(effectiveRole, authData.user.email)
  ) {
    await supabase.auth.signOut().catch(() => null);
    const deniedAudit = {
      event: 'auth.admin_portal_denied',
      resource: 'auth',
      action: 'login',
      outcome: 'denied' as const,
      actorId: authData.user.id,
      statusCode: 403,
      metadata: { portal, effectiveRole },
    };
    logAuditEvent(deniedAudit);
    await persistServerAuditLog(deniedAudit);
    return applyRateLimitHeadersToResponse(
      NextResponse.json(
        {
          error:
            'Acesso restrito ao único Administrador Master autorizado. Selecione a aba do seu perfil (Tutor, Veterinário ou Parceiro) para entrar.',
        },
        { status: 403 },
      ),
      rateLimit,
    );
  }

  const okAudit = {
    event: 'auth.login_success',
    resource: 'auth',
    action: 'login',
    outcome: 'allowed' as const,
    actorId: authData.user.id,
    statusCode: 200,
    metadata: { portal, identifierKind: idCheck.kind },
  };
  logAuditEvent(okAudit);
  await persistServerAuditLog(okAudit);

  return applyRateLimitHeadersToResponse(
    NextResponse.json({
      ok: true,
      user: {
        id: authData.user.id,
        display_name: profile?.display_name || authData.user.email || 'Usuário DrVet',
        email: profile?.email || authData.user.email || '',
        role: effectiveRole,
        document_type: profile?.document_type ?? null,
        document_number: profile?.document_number ?? null,
      },
    }),
    rateLimit,
  );
}
