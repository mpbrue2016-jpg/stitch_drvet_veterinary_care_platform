import { NextResponse, type NextRequest } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { isEmailConfirmedUser, sanitizeNextPath } from '@/lib/auth/guards';
import { recordRoleApplicationSubmittedOutbox } from '@/lib/notifications/outbox';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { strictRoleApplicationSchema } from '@/lib/validations';

const ALLOWED_OTP_TYPES = new Set<EmailOtpType>([
  'signup',
  'recovery',
  'invite',
  'magiclink',
  'email_change',
  'email',
]);

export async function GET(request: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.redirect(new URL('/login?setup=required', request.url));
  }

  const upstreamError = request.nextUrl.searchParams.get('error');
  if (upstreamError) {
    return NextResponse.redirect(new URL('/login?error=callback', request.url));
  }

  const code = request.nextUrl.searchParams.get('code');
  const tokenHash = request.nextUrl.searchParams.get('token_hash');
  const otpTypeParam = request.nextUrl.searchParams.get('type');
  const nextPath = sanitizeNextPath(
    request.nextUrl.searchParams.get('next'),
    '/agendamento',
  );

  const supabase = await createSupabaseServerClient();

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      return NextResponse.redirect(new URL('/login?error=callback', request.url));
    }
  } else if (
    tokenHash &&
    otpTypeParam &&
    ALLOWED_OTP_TYPES.has(otpTypeParam as EmailOtpType)
  ) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: otpTypeParam as EmailOtpType,
    });
    if (error) {
      return NextResponse.redirect(new URL('/login?error=callback', request.url));
    }
  } else {
    return NextResponse.redirect(new URL('/login?error=callback', request.url));
  }

  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) {
    return NextResponse.redirect(new URL('/login?error=callback', request.url));
  }

  if (!isEmailConfirmedUser(userData.user)) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('error', 'unconfirmed');
    loginUrl.searchParams.set('next', nextPath);
    if (userData.user.email) {
      loginUrl.searchParams.set('email', userData.user.email);
    }
    return NextResponse.redirect(loginUrl);
  }

  const userMeta = (userData.user.user_metadata ?? {}) as Record<string, unknown>;
  const pendingAppRaw = userMeta.pending_role_application;
  if (pendingAppRaw && typeof pendingAppRaw === 'object') {
    const parsedPending = strictRoleApplicationSchema.safeParse(pendingAppRaw);
    if (parsedPending.success) {
      const input = parsedPending.data;
      const { error: appError } = await supabase.rpc('submit_role_application', {
        target_requested_role: input.requested_role,
        target_organization_name: input.organization_name,
        target_document_id: input.document_id,
        target_registration_region: input.registration_region || null,
        target_specialty: input.specialty?.trim() || null,
        target_city: input.city?.trim() || null,
        target_state: input.state || null,
        target_avatar_path: input.avatar_path || null,
      });

      if (!appError || appError.code === '23505') {
        await recordRoleApplicationSubmittedOutbox({
          recipientUserId: userData.user.id,
        }).catch(() => null);
        await supabase.auth
          .updateUser({
            data: { pending_role_application: null },
          })
          .catch(() => null);
        return NextResponse.redirect(
          new URL('/perfil?application=submitted', request.url),
        );
      }
    }
  }

  const pendingPhone =
    typeof userMeta.phone === 'string' ? userMeta.phone.trim().slice(0, 32) : '';
  if (pendingPhone) {
    await supabase
      .from('profiles')
      .update({ phone: pendingPhone })
      .eq('id', userData.user.id);
  }

  const pendingDocType =
    userMeta.document_type === 'cpf' || userMeta.document_type === 'cnpj'
      ? userMeta.document_type
      : null;
  const pendingDocNumber =
    typeof userMeta.document_number === 'string'
      ? userMeta.document_number.replace(/\D/g, '')
      : '';
  if (pendingDocType && pendingDocNumber) {
    await supabase
      .rpc('update_my_profile_document', {
        target_document_type: pendingDocType,
        target_document_number: pendingDocNumber,
      })
      .then(() => null, () => null);
  }

  let referralCoupon =
    typeof userMeta.referral_coupon === 'string'
      ? userMeta.referral_coupon.trim().toUpperCase().slice(0, 32)
      : '';
  if (!referralCoupon && nextPath.includes('cupom=')) {
    try {
      const parsedNext = new URL(nextPath, request.url);
      referralCoupon = (parsedNext.searchParams.get('cupom') ?? '')
        .trim()
        .toUpperCase()
        .slice(0, 32);
    } catch {
      referralCoupon = '';
    }
  }
  if (referralCoupon) {
    await supabase
      .rpc('record_partner_attribution', { target_coupon: referralCoupon })
      .then(() => null, () => null);
  }

  return NextResponse.redirect(new URL(nextPath, request.url));
}
