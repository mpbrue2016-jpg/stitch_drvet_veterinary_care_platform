'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, Loader2, LogOut, ShieldCheck } from 'lucide-react';
import { FacialBiometricsCapture } from '@/components/facial-biometrics-capture';
import { sanitizeNextPath } from '@/lib/auth/guards';
import {
  configureBrowserSupabase,
  hasBrowserSupabaseConfig,
} from '@/lib/supabase';
import { loginSchema, resetRequestSchema, signUpSchema } from '@/lib/validations';
import {
  buscarPerfilAtual,
  cadastrarUsuario,
  entrarComEmailSenha,
  enviarRecuperacaoSenha,
  reenviarConfirmacaoEmail,
  sairDaConta,
} from '@/services/auth.service';
import { consultarBiometriaFacial } from '@/services/biometrics.service';

type AuthMode = 'login' | 'signup' | 'reset';

export interface LoginFormProps {
  initialPublicConfig: { url: string; key: string } | null;
  initialNext: string;
  initialEmail: string;
  initialErrorCode: string;
  initialConfirmRequired: boolean;
}

export function LoginForm({
  initialPublicConfig,
  initialNext,
  initialEmail,
  initialErrorCode,
  initialConfirmRequired,
}: LoginFormProps) {
  if (initialPublicConfig) {
    configureBrowserSupabase(initialPublicConfig);
  }

  const router = useRouter();
  const isConfigured = Boolean(initialPublicConfig) || hasBrowserSupabaseConfig();
  const hasExplicitNext = Boolean(initialNext.trim());
  const nextPath = sanitizeNextPath(initialNext, '/agendamento');

  function getLandingPathByRole(role?: string | null): string {
    if (hasExplicitNext) return nextPath;
    if (role === 'admin') return '/admin';
    if (role === 'veterinarian') return '/painel/veterinario';
    if (role === 'partner') return '/painel/parceiro';
    return '/agendamento';
  }

  const [mode, setMode] = useState<AuthMode>('login');
  const [displayName, setDisplayName] = useState('');
  const [emailInput, setEmailInput] = useState(initialEmail.trim());
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [emailCooldownSeconds, setEmailCooldownSeconds] = useState(0);
  const [showResendConfirmation, setShowResendConfirmation] = useState(
    initialErrorCode === 'unconfirmed',
  );
  const [message, setMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState(() => {
    if (initialErrorCode === 'callback') {
      return 'Não foi possível confirmar o link de acesso. Solicite um novo link abaixo.';
    }
    if (initialErrorCode === 'unconfirmed') {
      return 'Seu e-mail ainda não foi confirmado. Verifique sua caixa de entrada ou reenvie o link de confirmação.';
    }
    if (initialConfirmRequired) {
      return 'Confirme seu e-mail pelo link enviado antes de acessar as áreas protegidas.';
    }
    return '';
  });

  const [biometricStep, setBiometricStep] = useState<'none' | 'verify'>('none');
  const [activeSessionUser, setActiveSessionUser] = useState<{
    name: string;
    email: string;
    role: string;
  } | null>(null);

  useEffect(() => {
    if (emailCooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setEmailCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [emailCooldownSeconds]);

  useEffect(() => {
    if (!isConfigured || initialErrorCode) return;
    let active = true;
    void buscarPerfilAtual()
      .then((profile) => {
        if (!active || !profile) return;
        setActiveSessionUser({
          name: profile.display_name || profile.email || 'Usuário DrVet',
          email: profile.email || '',
          role: profile.role || 'tutor',
        });
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, [isConfigured, initialErrorCode]);

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setPassword('');
    setShowPassword(false);
    setMessage('');
    setErrorMessage('');
    setShowResendConfirmation(false);
  }

  async function handleResendConfirmation() {
    if (emailCooldownSeconds > 0 || isResending) return;
    setMessage('');
    setErrorMessage('');
    const parsedEmail = resetRequestSchema.safeParse({ email: emailInput.trim() });
    if (!parsedEmail.success) {
      setErrorMessage(
        parsedEmail.error.issues[0]?.message ??
          'Informe seu e-mail acima para reenviar o link de confirmação.',
      );
      return;
    }

    setIsResending(true);
    try {
      await reenviarConfirmacaoEmail(
        parsedEmail.data.email,
        `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`,
      );
      setEmailCooldownSeconds(60);
      setMessage(
        'Se a conta estiver aguardando confirmação, reenviamos o link para o seu e-mail. Verifique também a pasta de Spam antes de solicitar novamente.',
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Não foi possível reenviar o e-mail de confirmação.',
      );
    } finally {
      setIsResending(false);
    }
  }

  async function handleSwitchAccount() {
    await sairDaConta().catch(() => null);
    setActiveSessionUser(null);
    setBiometricStep('none');
    setPassword('');
    setMessage('');
    setErrorMessage('');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isConfigured || isSubmitting) return;

    setMessage('');
    setErrorMessage('');
    setShowResendConfirmation(false);

    const email = emailInput.trim();
    const cleanName = displayName.trim();

    if (mode === 'reset') {
      const parsed = resetRequestSchema.safeParse({ email });
      if (!parsed.success) {
        setErrorMessage(
          parsed.error.issues[0]?.message ?? 'Informe um e-mail válido.',
        );
        return;
      }
    } else if (mode === 'signup') {
      const parsed = signUpSchema.safeParse({
        email,
        password,
        displayName: cleanName,
      });
      if (!parsed.success) {
        setErrorMessage(
          parsed.error.issues[0]?.message ?? 'Confira os dados do cadastro.',
        );
        return;
      }
    } else {
      const parsed = loginSchema.safeParse({ email, password });
      if (!parsed.success) {
        setErrorMessage(
          parsed.error.issues[0]?.message ?? 'E-mail ou senha inválidos.',
        );
        return;
      }
    }

    setIsSubmitting(true);

    try {
      if (mode === 'reset') {
        if (emailCooldownSeconds > 0) return;
        await enviarRecuperacaoSenha(
          email,
          `${window.location.origin}/auth/callback?next=/senha/nova`,
        );
        setEmailCooldownSeconds(60);
        setMessage(
          'Se houver uma conta cadastrada com esse e-mail, enviaremos um link para redefinir sua senha. Verifique também a pasta de Spam.',
        );
        return;
      }

      if (mode === 'signup') {
        const data = await cadastrarUsuario({
          email,
          password,
          displayName: cleanName,
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`,
        });

        if (
          data.session &&
          (data.user?.email_confirmed_at || data.user?.confirmed_at)
        ) {
          router.replace(nextPath);
          router.refresh();
          return;
        }
        setShowResendConfirmation(true);
        setEmailCooldownSeconds(60);
        setMessage(
          'Conta criada! Abra o link enviado para o seu e-mail (confira também Spam/Promoções) para confirmar o cadastro e entrar.',
        );
        return;
      }

      await entrarComEmailSenha({ email, password });

      const [bioStatus, currentProfile] = await Promise.all([
        consultarBiometriaFacial().catch(() => null),
        buscarPerfilAtual().catch(() => null),
      ]);
      const targetPath = getLandingPathByRole(currentProfile?.role);

      if (bioStatus?.schemaReady && bioStatus.enrolled) {
        setActiveSessionUser({
          name: currentProfile?.display_name || email,
          email: currentProfile?.email || email,
          role: currentProfile?.role || 'tutor',
        });
        setBiometricStep('verify');
        setMessage(
          'Credenciais validadas. Confirme sua biometria facial opcional para liberar o acesso.',
        );
        return;
      }

      router.replace(targetPath);
      router.refresh();
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : 'Não foi possível concluir a autenticação.';
      setErrorMessage(msg);
      if (msg.toLowerCase().includes('confirme seu e-mail')) {
        setShowResendConfirmation(true);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#f6faff] px-4 py-10">
      <section className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8">
        <div className="flex items-center justify-between gap-2">
          <Link className="text-sm font-bold text-[#087a68] hover:underline" href="/">
            ← Voltar ao DrVet
          </Link>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-[#087a68]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Conexão segura
          </span>
        </div>

        <p className="mt-6 text-xs font-bold uppercase tracking-[0.18em] text-[#087a68]">
          {biometricStep === 'verify' ? 'Biometria Facial' : 'Área Autenticada'}
        </p>
        <h1 className="mt-2 text-3xl font-extrabold text-[#153b50]">
          {biometricStep === 'verify'
            ? 'Validar biometria facial'
            : mode === 'reset'
              ? 'Recuperar senha'
              : mode === 'signup'
                ? 'Criar conta'
                : 'Entrar no DrVet'}
        </h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          {biometricStep === 'verify'
            ? 'Sua conta possui biometria facial opcional ativa. Confirme seu rosto pela câmera para liberar o acesso.'
            : mode === 'reset'
              ? 'Informe o e-mail da sua conta para receber o link de redefinição de senha.'
              : mode === 'signup'
                ? 'Crie sua conta de tutor para cadastrar seus pets, agendar teleconsultas e acompanhar vacinas e receitas.'
                : 'Acesse agendamentos, prontuários, carteira de vacinas, receitas e teleconsultas.'}
        </p>

        {!isConfigured && (
          <div
            className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm leading-6 text-amber-950"
            role="status"
          >
            O serviço de autenticação está temporariamente indisponível neste ambiente.
            Tente novamente em instantes ou volte para a{' '}
            <Link className="font-bold underline" href="/">
              página inicial
            </Link>
            .
          </div>
        )}

        {activeSessionUser && biometricStep === 'none' && (
          <div className="mt-5 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
            <p className="text-xs font-bold uppercase tracking-wide text-emerald-800">
              Sessão ativa identificada
            </p>
            <p className="mt-1 text-sm font-semibold text-[#153b50]">
              {activeSessionUser.name}
            </p>
            {activeSessionUser.email && (
              <p className="text-xs text-slate-600">{activeSessionUser.email}</p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                className="min-h-10 flex-1 rounded-full bg-[#087a68] px-4 text-xs font-bold text-white hover:bg-[#066355]"
                onClick={() => {
                  router.replace(getLandingPathByRole(activeSessionUser.role));
                  router.refresh();
                }}
                type="button"
              >
                Continuar para o painel
              </button>
              <button
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                onClick={() => void handleSwitchAccount()}
                type="button"
              >
                <LogOut className="h-3.5 w-3.5" />
                Trocar conta
              </button>
            </div>
          </div>
        )}

        {biometricStep === 'verify' ? (
          <div className="mt-6 grid gap-4">
            {message && (
              <p
                className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900"
                role="status"
              >
                {message}
              </p>
            )}
            <FacialBiometricsCapture
              mode="verify"
              onCompleted={() => {
                router.replace(getLandingPathByRole(activeSessionUser?.role));
                router.refresh();
              }}
            />
            <button
              className="min-h-10 w-full rounded-full border border-slate-200 px-4 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              onClick={() => void handleSwitchAccount()}
              type="button"
            >
              Sair / entrar com outra conta
            </button>
          </div>
        ) : (
          <>
            {mode !== 'reset' && (
              <div
                aria-label="Modo de acesso"
                className="mt-6 grid grid-cols-2 gap-1 rounded-2xl bg-[#ebf5ff] p-1"
                role="tablist"
              >
                <button
                  aria-selected={mode === 'login'}
                  className={`min-h-10 rounded-xl text-sm font-bold transition ${
                    mode === 'login'
                      ? 'bg-white text-[#153b50] shadow-sm'
                      : 'text-slate-600 hover:text-[#153b50]'
                  }`}
                  onClick={() => switchMode('login')}
                  role="tab"
                  type="button"
                >
                  Entrar
                </button>
                <button
                  aria-selected={mode === 'signup'}
                  className={`min-h-10 rounded-xl text-sm font-bold transition ${
                    mode === 'signup'
                      ? 'bg-white text-[#153b50] shadow-sm'
                      : 'text-slate-600 hover:text-[#153b50]'
                  }`}
                  onClick={() => switchMode('signup')}
                  role="tab"
                  type="button"
                >
                  Criar conta
                </button>
              </div>
            )}

            <form className="mt-5 grid gap-4" noValidate onSubmit={handleSubmit}>
              {mode === 'signup' && (
                <label className="grid gap-1.5 text-sm font-semibold text-slate-700">
                  Nome completo
                  <input
                    autoComplete="name"
                    className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm text-[#153b50] outline-none focus:border-[#087a68] focus:ring-2 focus:ring-[#087a68]/20 disabled:bg-slate-50"
                    disabled={!isConfigured || isSubmitting}
                    maxLength={120}
                    name="displayName"
                    onChange={(event) => setDisplayName(event.target.value)}
                    placeholder="Seu nome completo"
                    required
                    value={displayName}
                  />
                </label>
              )}

              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">
                E-mail
                <input
                  autoComplete="email"
                  className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm text-[#153b50] outline-none focus:border-[#087a68] focus:ring-2 focus:ring-[#087a68]/20 disabled:bg-slate-50"
                  disabled={!isConfigured || isSubmitting}
                  name="email"
                  onChange={(event) => setEmailInput(event.target.value)}
                  placeholder="voce@email.com"
                  required
                  type="email"
                  value={emailInput}
                />
              </label>

              {mode !== 'reset' && (
                <label className="grid gap-1.5 text-sm font-semibold text-slate-700">
                  Senha
                  <div className="relative">
                    <input
                      autoComplete={
                        mode === 'signup' ? 'new-password' : 'current-password'
                      }
                      className="min-h-11 w-full rounded-xl border border-slate-300 px-3 pr-11 text-sm text-[#153b50] outline-none focus:border-[#087a68] focus:ring-2 focus:ring-[#087a68]/20 disabled:bg-slate-50"
                      disabled={!isConfigured || isSubmitting}
                      minLength={8}
                      name="password"
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="Mínimo de 8 caracteres"
                      required
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                    />
                    <button
                      aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                      className="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-[#153b50]"
                      onClick={() => setShowPassword((prev) => !prev)}
                      type="button"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </label>
              )}

              {errorMessage && (
                <p
                  className="rounded-xl bg-red-50 p-3 text-sm text-red-800"
                  role="alert"
                >
                  {errorMessage}
                </p>
              )}
              {message && (
                <p
                  className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900"
                  role="status"
                >
                  {message}
                </p>
              )}

              {showResendConfirmation && isConfigured && (
                <button
                  className="min-h-10 rounded-xl border border-[#087a68]/30 bg-[#ebf5ff] px-4 text-xs font-bold text-[#087a68] hover:bg-[#dff0ff] disabled:cursor-not-allowed disabled:opacity-60"
                  disabled={
                    isResending || isSubmitting || emailCooldownSeconds > 0
                  }
                  onClick={() => void handleResendConfirmation()}
                  type="button"
                >
                  {isResending
                    ? 'Reenviando link de confirmação...'
                    : emailCooldownSeconds > 0
                      ? `Aguarde ${emailCooldownSeconds}s para reenviar`
                      : 'Reenviar e-mail de confirmação'}
                </button>
              )}

              <button
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#087a68] px-5 font-bold text-white transition hover:bg-[#066355] disabled:cursor-not-allowed disabled:opacity-60"
                disabled={
                  !isConfigured ||
                  isSubmitting ||
                  (mode === 'reset' && emailCooldownSeconds > 0)
                }
                type="submit"
              >
                {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                {isSubmitting
                  ? 'Aguarde...'
                  : mode === 'reset'
                    ? emailCooldownSeconds > 0
                      ? `Aguarde ${emailCooldownSeconds}s para enviar novamente`
                      : 'Enviar instruções'
                    : mode === 'signup'
                      ? 'Criar conta'
                      : 'Entrar'}
              </button>
            </form>

            <div className="mt-4 flex flex-col items-center gap-2">
              {mode === 'login' && (
                <button
                  className="min-h-10 text-sm font-semibold text-[#087a68] hover:underline"
                  onClick={() => switchMode('reset')}
                  type="button"
                >
                  Esqueci minha senha
                </button>
              )}
              {mode === 'reset' && (
                <button
                  className="min-h-10 text-sm font-semibold text-[#087a68] hover:underline"
                  onClick={() => switchMode('login')}
                  type="button"
                >
                  Voltar para entrar
                </button>
              )}
            </div>

            <p className="mt-4 text-center text-xs leading-5 text-slate-500">
              Ao utilizar a plataforma, você concorda com nossos{' '}
              <Link className="font-semibold text-[#087a68] underline" href="/termos">
                Termos de Uso
              </Link>{' '}
              e{' '}
              <Link
                className="font-semibold text-[#087a68] underline"
                href="/privacidade"
              >
                Política de Privacidade (LGPD)
              </Link>
              .
            </p>
          </>
        )}
      </section>
    </main>
  );
}
