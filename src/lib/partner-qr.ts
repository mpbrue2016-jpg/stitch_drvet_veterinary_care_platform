export function buildPartnerQrPath(input: {
  couponCode: string;
  tradeName?: string | null;
}): string {
  const code = input.couponCode.trim().toUpperCase();
  const params = new URLSearchParams();
  if (code) params.set('cupom', code);
  if (input.tradeName?.trim()) {
    params.set('parceiro', input.tradeName.trim());
  }
  const qs = params.toString();
  return qs ? `/cadastro?${qs}` : '/cadastro';
}

export function buildPartnerQrAbsoluteUrl(input: {
  origin?: string;
  couponCode: string;
  tradeName?: string | null;
}): string {
  const path = buildPartnerQrPath(input);
  const cleanOrigin = (
    input.origin ||
    (typeof window !== 'undefined' ? window.location.origin : '') ||
    process.env.NEXT_PUBLIC_APP_URL ||
    ''
  ).replace(/\/+$/, '');
  return cleanOrigin ? `${cleanOrigin}${path}` : path;
}
