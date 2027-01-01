import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { isMasterAdminEmail } from '@/lib/auth/master-admin';
import { parseLoginIdentifier } from '@/lib/documents';
import {
  applyRateLimitHeadersToResponse,
  checkRequestRateLimit,
} from '@/lib/security/api-guard';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const resetBodySchema = z
  .object({
    identifier: z.string().trim().min(1, 'Informe seu CPF, CNPJ, CRMV ou e-mail.').max(200),
    portal: z.enum(['tutor', 'veterinarian', 'partner', 'admin']),
  })
  .strict();

const NEUTRAL_SUCCESS_MESSAGE =
  'Se houver uma conta cadastrada com os dados informados, enviaremos um link para redefinir sua senha no e-mail vinculado. Verifique também a pasta de Spam.';

export async function POST(request: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: 'O serviço de autenticação está temporariamente indisponível.' },
      { status: 503 },
    );
  }

  const rateCheck = checkRequestRateLimit(request, {
    routeKey: 'api:auth:reset-password',
    limit: 6,
    windowMs: 60_000,
  });
  if (!rateCheck.allowed) return rateCheck.response;
  const { rateLimit } = rateCheck;

  const body: unknown = await request.json().catch(() => null);
  const parsed = resetBodySchema.safeParse(body);
  if (!parsed.success) {
    return applyRateLimitHeadersToResponse(
      NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Informe um identificador válido.' },
        { status: 400 },
      ),
      rateLimit,
    );
  }

  const { identifier, portal } = parsed.data;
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
    resolvedEmail =
      portal === 'admin' && !isMasterAdminEmail(idCheck.value)
        ? null
        : idCheck.value;
  } else {
    const { data: emailFromDoc } = await supabase.rpc(
      'resolve_login_email_by_identifier',
      {
        target_kind: idCheck.kind,
        target_value: idCheck.value,
        target_region: idCheck.kind === 'crmv' ? idCheck.region : null,
      },
    );
    resolvedEmail =
      typeof emailFromDoc === 'string' && emailFromDoc.trim()
        ? emailFromDoc.trim()
        : null;
  }

  if (resolvedEmail) {
    const redirectTo = `${request.nextUrl.origin}/auth/callback?next=/senha/nova`;
    const { error } = await supabase.auth.resetPasswordForEmail(resolvedEmail, {
      redirectTo,
    });
    if (error) {
      const lower = error.message.toLowerCase();
      if (
        lower.includes('over_email_send_rate_limit') ||
        lower.includes('email rate limit') ||
        lower.includes('only request this after') ||
        lower.includes('rate limit')
      ) {
        return applyRateLimitHeadersToResponse(
          NextResponse.json(
            {
              error:
                'O limite temporário de envio de e-mails foi atingido. Verifique sua caixa de entrada e Spam ou aguarde alguns minutos.',
            },
            { status: 429 },
          ),
          rateLimit,
        );
      }
    }
  }

  return applyRateLimitHeadersToResponse(
    NextResponse.json({ ok: true, message: NEUTRAL_SUCCESS_MESSAGE }),
    rateLimit,
  );
}
