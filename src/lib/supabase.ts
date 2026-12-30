import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

import {
  getSupabasePublicConfigSafe,
  isSupabaseConfigured,
  normalizeSupabaseUrl,
} from './supabase/config';

let runtimePublicConfig: { url: string; key: string } | null = null;
let browserClient: SupabaseClient<Database, 'public'> | null = null;

/**
 * Permite injetar a URL e chave pública (anon/publishable) resolvidas no servidor em runtime.
 * Nunca passe service_role aqui.
 */
export function configureBrowserSupabase(config: {
  url: string;
  key: string;
} | null): void {
  if (!config?.url?.trim() || !config?.key?.trim()) return;
  const normalizedUrl = normalizeSupabaseUrl(config.url);
  const cleanKey = config.key.trim();
  if (
    runtimePublicConfig?.url === normalizedUrl &&
    runtimePublicConfig?.key === cleanKey
  ) {
    return;
  }
  runtimePublicConfig = { url: normalizedUrl, key: cleanKey };
  browserClient = null;
}

export function hasBrowserSupabaseConfig(): boolean {
  return Boolean(runtimePublicConfig || isSupabaseConfigured());
}

export const isSupabaseEnvConfigured = isSupabaseConfigured();

/**
 * Cliente Supabase singleton para uso exclusivo na camada `src/services/*`.
 */
export function getSupabaseClient(): SupabaseClient<Database, 'public'> {
  const resolved = runtimePublicConfig ?? getSupabasePublicConfigSafe();
  if (!resolved) {
    throw new Error(
      'Serviço de autenticação e dados temporariamente indisponível.',
    );
  }
  if (!browserClient) {
    browserClient = createBrowserClient<Database, 'public'>(
      resolved.url,
      resolved.key,
    ) as unknown as SupabaseClient<Database, 'public'>;
  }
  return browserClient;
}
