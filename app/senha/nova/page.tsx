'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff } from 'lucide-react';
import { PasswordRequirementsHint } from '@/components/password-requirements-hint';
import { useResetOnNavigation } from '@/hooks/use-reset-on-navigation';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { newPasswordSchema } from '@/lib/validations';
import { atualizarSenha, buscarContextoAcessoAtual } from '@/services/auth.service';

export default function NewPasswordPage() {
  const router = useRouter();
  const [checkingSession, setCheckingSession] = useState(true);
  const [hasValidSession, setHasValidSession] = useState(true);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [message, setMessage] = useState('');

  useResetOnNavigation(() => {
    setPassword('');
    setConfirmation('');
    setShowPassword(false);
    setErrorMessage('');
    setMessage('');
  });

  useEffect(() => {
    let active = true;
    async function checkSession() {
      if (!isSupabaseConfigured()) {
        if (active) {
          setHasValidSession(false);
          setCheckingSession(false);
        }
        return;
      }
      const ctx = await buscarContextoAcessoAtual();
      if (active) {
        setHasValidSession(ctx.authenticated && ctx.emailConfirmed);
        setCheckingSession(false);
      }
    }
    void checkSession();
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage('');
    setMessage('');

    const parsed = newPasswordSchema.safeParse({ password, confirmation });
    if (!parsed.success) {
      setErrorMessage(
        parsed.error.issues[0]?.message ?? 'Verifique os campos da nova senha.',
      );
      return;
    }

    setIsSubmitting(true);
    try {
      await atualizarSenha(parsed.data.password);

      setMessage('Senha alterada. Você já pode continuar usando sua conta.');
      window.setTimeout(() => {
        router.replace('/agendamento');
        router.refresh();
      }, 1200);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Não foi possível redefinir a senha. Solicite um novo link.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#f6faff] px-4 py-10">
      <section className="w-full max-w-2xl rounded-3xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8">
        <Link className="text-sm font-bold text-[#087a68]" href="/login">
          ← Voltar para entrar
        </Link>
        <p className="mt-7 text-xs font-bold uppercase tracking-[0.18em] text-[#087a68]">
          Acesso seguro
        </p>
        <h1 className="mt-2 text-3xl font-extrabold text-[#153b50]">
          Criar nova senha
        </h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Monte uma senha forte seguindo os requisitos ao lado.
        </p>

        {!checkingSession && !hasValidSession ? (
          <div className="mt-6 grid gap-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
            <p className="font-semibold">
              Sessão de recuperação ausente, não confirmada ou expirada.
            </p>
            <p>
              Para redefinir sua senha com segurança, abra o link enviado por e-mail
              ou solicite uma nova recuperação na tela de login.
            </p>
            <Link
              className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#087a68] px-5 font-bold text-white"
              href="/login"
            >
              Ir para login e solicitar link
            </Link>
          </div>
        ) : (
          <form
            autoComplete="off"
            className="mt-6 grid gap-5"
            noValidate
            onSubmit={handleSubmit}
          >
            <div className="grid gap-4 sm:grid-cols-2 sm:items-start">
              <div className="grid gap-4">
                <label className="grid gap-1.5 text-sm font-semibold text-slate-700">
                  Nova senha
                  <div className="relative">
                    <input
                      autoComplete="new-password"
                      className="min-h-11 w-full rounded-xl border border-slate-300 px-3 pr-11 text-sm text-[#153b50]"
                      disabled={checkingSession || isSubmitting}
                      minLength={8}
                      name="password"
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Ex.: DrVet@2026"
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
                <label className="grid gap-1.5 text-sm font-semibold text-slate-700">
                  Confirmar nova senha
                  <input
                    autoComplete="new-password"
                    className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm text-[#153b50]"
                    disabled={checkingSession || isSubmitting}
                    minLength={8}
                    name="confirmation"
                    onChange={(e) => setConfirmation(e.target.value)}
                    placeholder="Repita a nova senha"
                    required
                    type={showPassword ? 'text' : 'password'}
                    value={confirmation}
                  />
                </label>
              </div>
              <PasswordRequirementsHint password={password} />
            </div>
            {errorMessage && (
              <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800" role="alert">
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
            <button
              className="min-h-12 rounded-full bg-[#087a68] px-5 font-bold text-white disabled:opacity-60"
              disabled={checkingSession || isSubmitting}
              type="submit"
            >
              {checkingSession
                ? 'Validando sessão...'
                : isSubmitting
                  ? 'Salvando...'
                  : 'Salvar nova senha'}
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
