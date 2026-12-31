import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { isValidCnpj, isValidCpf, isValidUf, onlyDigits } from '@/lib/documents';
import {
  applyRateLimitHeadersToResponse,
  checkRequestRateLimit,
} from '@/lib/security/api-guard';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const checkDocumentSchema = z
  .object({
    documentType: z.enum(['cpf', 'cnpj']).optional(),
    documentNumber: z.string().trim().max(32).optional(),
    crmvNumber: z.string().trim().max(32).optional(),
    crmvRegion: z.string().trim().max(2).optional(),
  })
  .strict();

export async function POST(request: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Serviço indisponível no momento.' },
      { status: 503 },
    );
  }

  const rateCheck = checkRequestRateLimit(request, {
    routeKey: 'api:auth:check-document',
    limit: 25,
    windowMs: 60_000,
  });
  if (!rateCheck.allowed) return rateCheck.response;
  const { rateLimit } = rateCheck;

  const body: unknown = await request.json().catch(() => null);
  const parsed = checkDocumentSchema.safeParse(body);
  if (!parsed.success) {
    return applyRateLimitHeadersToResponse(
      NextResponse.json({ error: 'Dados de documento inválidos.' }, { status: 400 }),
      rateLimit,
    );
  }

  const { documentType, documentNumber, crmvNumber, crmvRegion } = parsed.data;
  const cleanDigits = documentNumber ? onlyDigits(documentNumber) : '';

  if (cleanDigits) {
    if (documentType === 'cpf' || (!documentType && cleanDigits.length <= 11)) {
      if (!isValidCpf(cleanDigits)) {
        return applyRateLimitHeadersToResponse(
          NextResponse.json(
            {
              available: false,
              documentAvailable: false,
              crmvAvailable: true,
              error: 'CPF inválido. Confira os 11 dígitos informados.',
            },
            { status: 400 },
          ),
          rateLimit,
        );
      }
    } else if (!isValidCnpj(cleanDigits)) {
      return applyRateLimitHeadersToResponse(
        NextResponse.json(
          {
            available: false,
            documentAvailable: false,
            crmvAvailable: true,
            error: 'CNPJ inválido. Confira os 14 dígitos informados.',
          },
          { status: 400 },
        ),
        rateLimit,
      );
    }
  }

  const cleanRegion = crmvRegion?.trim().toUpperCase() ?? '';
  if (crmvNumber && cleanRegion && !isValidUf(cleanRegion)) {
    return applyRateLimitHeadersToResponse(
      NextResponse.json(
        {
          available: false,
          documentAvailable: true,
          crmvAvailable: false,
          error: 'UF do CRMV inválida.',
        },
        { status: 400 },
      ),
      rateLimit,
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('check_identity_availability', {
    target_document_number: cleanDigits || null,
    target_crmv_number: crmvNumber?.trim() || null,
    target_crmv_region: cleanRegion || null,
  });

  if (error) {
    return applyRateLimitHeadersToResponse(
      NextResponse.json(
        { error: 'Não foi possível verificar a disponibilidade do documento.' },
        { status: 500 },
      ),
      rateLimit,
    );
  }

  const payload =
    data && typeof data === 'object' && !Array.isArray(data)
      ? (data as { document_available?: boolean; crmv_available?: boolean })
      : {};
  const documentAvailable = payload.document_available !== false;
  const crmvAvailable = payload.crmv_available !== false;

  if (!documentAvailable) {
    const label = cleanDigits.length === 14 ? 'CNPJ' : 'CPF';
    return applyRateLimitHeadersToResponse(
      NextResponse.json(
        {
          available: false,
          documentAvailable: false,
          crmvAvailable,
          error: `Já existe um usuário cadastrado com este ${label}. Acesse pela aba Entrar ou recupere sua senha.`,
        },
        { status: 409 },
      ),
      rateLimit,
    );
  }

  if (!crmvAvailable) {
    return applyRateLimitHeadersToResponse(
      NextResponse.json(
        {
          available: false,
          documentAvailable,
          crmvAvailable: false,
          error: `Já existe um médico-veterinário cadastrado com CRMV-${cleanRegion} ${crmvNumber}. Acesse pela aba Entrar ou contate o suporte.`,
        },
        { status: 409 },
      ),
      rateLimit,
    );
  }

  return applyRateLimitHeadersToResponse(
    NextResponse.json({
      available: true,
      documentAvailable: true,
      crmvAvailable: true,
    }),
    rateLimit,
  );
}
