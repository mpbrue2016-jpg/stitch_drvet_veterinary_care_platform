export function normalizeSupabaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
}

function getTrimmedSupabaseUrl(): string {
  const publicUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? '';
  const serverUrl =
    typeof window === 'undefined'
      ? (process.env.SUPABASE_URL?.trim() ?? '')
      : '';
  return publicUrl || serverUrl;
}

function getTrimmedSupabaseKey(): string {
  const publishable =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ?? '';
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? '';
  if (publishable || anon) return publishable || anon;

  if (typeof window === 'undefined') {
    const serverPublishable =
      process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ?? '';
    const serverAnon = process.env.SUPABASE_ANON_KEY?.trim() ?? '';
    return serverPublishable || serverAnon;
  }

  return '';
}

export function getSupabasePublicConfig() {
  const rawUrl = getTrimmedSupabaseUrl();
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

export function getSupabasePublicConfigSafe(): {
  url: string;
  key: string;
} | null {
  try {
    return getSupabasePublicConfig();
  } catch {
    return null;
  }
}

export function isSupabaseConfigured() {
  return getSupabasePublicConfigSafe() !== null;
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
