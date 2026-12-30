import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

import { getSupabasePublicConfig, isSupabaseConfigured } from './supabase/config';

export const isSupabaseEnvConfigured = isSupabaseConfigured();

let browserClient: SupabaseClient<Database, 'public'> | null = null;

/**
 * Cliente Supabase singleton para uso exclusivo na camada `src/services/*`.
 */
export function getSupabaseClient(): SupabaseClient<Database, 'public'> {
  if (!isSupabaseConfigured()) {
    throw new Error(
      'Serviço de autenticação e dados temporariamente indisponível.',
    );
  }
  if (!browserClient) {
    const { url, key } = getSupabasePublicConfig();
    browserClient = createBrowserClient<Database, 'public'>(
      url,
      key,
    ) as unknown as SupabaseClient<Database, 'public'>;
  }
  return browserClient;
}
