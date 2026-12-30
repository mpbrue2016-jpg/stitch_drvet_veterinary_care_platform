export function normalizeSupabaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
}

function getTrimmedSupabaseKey(): string {
  const publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ?? '';
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? '';
  return publishable || anon;
}

export function getSupabasePublicConfig() {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? '';
  const key = getTrimmedSupabaseKey();

  if (!rawUrl || !key) {
    throw new Error(
      'Serviço de autenticação e dados temporariamente indisponível.',
    );
  }

  const url = normalizeSupabaseUrl(rawUrl);
  const parsedUrl = new URL(url);
  const isLoopback =
    parsedUrl.hostname === 'localhost' ||
    parsedUrl.hostname === '127.0.0.1' ||
    parsedUrl.hostname === '[::1]';
  if (parsedUrl.protocol !== 'https:' && !isLoopback) {
    throw new Error('A URL do serviço de dados deve usar HTTPS.');
  }

  return { url, key };
}

export function isSupabaseConfigured() {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? '';
  const key = getTrimmedSupabaseKey();
  return Boolean(rawUrl && key);
}

export function getAppBaseUrl(fallbackOrigin = 'http://localhost:3000'): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!configured) return fallbackOrigin;
  try {
    const parsed = new URL(configured);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
  } catch {
    // Fallback to request/browser origin if NEXT_PUBLIC_APP_URL is invalid.
  }
  return fallbackOrigin;
}

