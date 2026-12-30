import { LoginForm } from '@/components/login-form';
import { getSupabasePublicConfigSafe } from '@/lib/supabase/config';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    next?: string;
    email?: string;
    error?: string;
    confirm_email?: string;
    perfil?: string;
    modo?: string;
  }>;
}) {
  const params = await searchParams;
  const publicConfig = getSupabasePublicConfigSafe();

  return (
    <LoginForm
      initialConfirmRequired={params.confirm_email === 'required'}
      initialEmail={params.email ?? ''}
      initialErrorCode={params.error ?? ''}
      initialMode={params.modo ?? ''}
      initialNext={params.next ?? ''}
      initialProfileTab={params.perfil ?? ''}
      initialPublicConfig={publicConfig}
    />
  );
}
