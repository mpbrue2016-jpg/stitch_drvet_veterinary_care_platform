'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  Eye,
  EyeOff,
  HeartHandshake,
  Loader2,
  LogOut,
  PawPrint,
  ShieldCheck,
  Stethoscope,
  Store,
} from 'lucide-react';
import { FacialBiometricsCapture } from '@/components/facial-biometrics-capture';
import { PasswordRequirementsHint } from '@/components/password-requirements-hint';
import { useResetOnNavigation } from '@/hooks/use-reset-on-navigation';
import { sanitizeNextPath } from '@/lib/auth/guards';
import {
  formatCnpj,
  formatCpf,
  formatCpfOrCnpj,
  isValidCnpj,
  isValidCpf,
  onlyDigits,
  parseLoginIdentifier,
} from '@/lib/documents';
import {
  configureBrowserSupabase,
  hasBrowserSupabaseConfig,
} from '@/lib/supabase';
import {
  resetRequestSchema,
  signUpSchema,
  strictRoleApplicationSchema,
} from '@/lib/validations';
import {
  atualizarPerfilAtual,
  buscarPerfilAtual,
  cadastrarUsuario,
  entrarComDocumentoOuEmail,
  enviarRecuperacaoPorDocumentoOuEmail,
  reenviarConfirmacaoEmail,
  sairDaConta,
  verificarDisponibilidadeDocumento,
} from '@/services/auth.service';
import { consultarBiometriaFacial } from '@/services/biometrics.service';
import { enviarSolicitacaoPerfil } from '@/services/operations.service';

type AuthMode = 'login' | 'signup' | 'reset';
type ProfilePortal = 'tutor' | 'veterinarian' | 'partner' | 'admin';

export interface LoginFormProps {
  initialPublicConfig: { url: string; key: string } | null;
  initialNext: string;
  initialEmail: string;
  initialErrorCode: string;
  initialConfirmRequired: boolean;
  initialProfileTab?: string;
  initialMode?: string;
}

const PORTAL_CONFIG: Record<
  ProfilePortal,
  {
    label: string;
    badge: string;
    loginTitle: string;
    loginSubtitle: string;
    signupTitle: string;
    signupSubtitle: string;
    signupButton: string;
    loginButton: string;
    allowSignup: boolean;
  }
> = {
  tutor: {
    label: 'Tutor',
    badge: 'Área do Tutor',
    loginTitle: 'Entrar como Tutor',
    loginSubtitle:
      'Acesse seus pets, agendamentos, teleconsultas, carteira de vacinas, exames e receitas.',
    signupTitle: 'Criar conta de Tutor',
    signupSubtitle:
      'Cadastre sua conta gratuita para registrar seus animais e agendar teleconsultas.',
    signupButton: 'Criar conta de Tutor',
    loginButton: 'Entrar como Tutor',
    allowSignup: true,
  },
  veterinarian: {
    label: 'Veterinário',
    badge: 'Médico-Veterinário (CRMV)',
    loginTitle: 'Entrar como Veterinário',
    loginSubtitle:
      'Acesse sua agenda individual, fila de teleconsultas, prontuários SOAP, receitas e comissões.',
    signupTitle: 'Cadastro de Veterinário',
    signupSubtitle:
      'Crie sua conta e envie seu CRMV para aprovação do Administrador Master.',
    signupButton: 'Criar conta e enviar CRMV',
    loginButton: 'Entrar como Veterinário',
    allowSignup: true,
  },
  partner: {
    label: 'Parceiro',
    badge: 'Pet Shop & Farmácia B2B',
    loginTitle: 'Entrar como Parceiro B2B',
    loginSubtitle:
      'Gerencie sua loja, cupons QR de balcão, campanhas DrVet Ads e repasses.',
    signupTitle: 'Cadastro de Parceiro B2B',
    signupSubtitle:
      'Crie sua conta e envie o CNPJ do seu Pet Shop ou Farmácia para credenciamento.',
    signupButton: 'Criar conta e credenciar loja',
    loginButton: 'Entrar como Parceiro',
    allowSignup: true,
  },
  admin: {
    label: 'Admin',
    badge: 'Administrador Master · Acesso Exclusivo',
    loginTitle: 'Acesso Admin Master',
    loginSubtitle:
      'Área restrita ao administrador principal do DrVet. Entre com seu e-mail e senha de administrador.',
    signupTitle: 'Acesso Admin Master',
    signupSubtitle: 'Acesso restrito ao administrador principal.',
    signupButton: 'Entrar como Admin Master',
    loginButton: 'Entrar como Admin Master',
    allowSignup: false,
  },
};

function resolveInitialPortal(raw?: string): ProfilePortal {
  const normalized = (raw ?? '').trim().toLowerCase();
  if (
    normalized === 'veterinarian' ||
    normalized === 'vet' ||
    normalized === 'veterinario'
  ) {
    return 'veterinarian';
  }
  if (normalized === 'partner' || normalized === 'parceiro') {
    return 'partner';
  }
  if (normalized === 'admin' || normalized === 'master') {
    return 'admin';
  }
  return 'tutor';
}

export function LoginForm({
  initialPublicConfig,
  initialNext,
  initialEmail,
  initialErrorCode,
  initialConfirmRequired,
  initialProfileTab,
  initialMode,
}: LoginFormProps) {
  if (initialPublicConfig) {
    configureBrowserSupabase(initialPublicConfig);
  }

  const router = useRouter();
  const isConfigured = Boolean(initialPublicConfig) || hasBrowserSupabaseConfig();
  const hasExplicitNext = Boolean(initialNext.trim());
  const nextPath = sanitizeNextPath(initialNext, '/agendamento');

  const startingPortal = resolveInitialPortal(initialProfileTab);
  const startingMode: AuthMode =
    initialMode === 'signup' && PORTAL_CONFIG[startingPortal].allowSignup
      ? 'signup'
      : initialMode === 'reset'
        ? 'reset'
        : 'login';

  const [portal, setPortal] = useState<ProfilePortal>(startingPortal);
  const [mode, setMode] = useState<AuthMode>(startingMode);

  // Campos comuns
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [loginIdentifier, setLoginIdentifier] = useState(initialEmail.trim());
  const [emailInput, setEmailInput] = useState(initialEmail.trim());
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // CPF / CNPJ no cadastro (garante 1 conta por documento)
  const [signupDocType, setSignupDocType] = useState<'cpf' | 'cnpj'>(
    startingPortal === 'partner' ? 'cnpj' : 'cpf',
  );
  const [signupDocument, setSignupDocument] = useState('');

  // Campos adicionais de Veterinário e Parceiro no cadastro
  const [orgName, setOrgName] = useState('');
  const [documentId, setDocumentId] = useState('');
  const [crmvRegion, setCrmvRegion] = useState('SP');
  const [specialty, setSpecialty] = useState('');
  const [partnerCity, setPartnerCity] = useState('');
  const [partnerState, setPartnerState] = useState('SP');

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
    if (initialErrorCode === 'blocked') {
      return 'Sua conta foi bloqueada pela administração do DrVet. Entre em contato com o suporte.';
    }
    if (initialErrorCode === 'suspended') {
      return 'Sua conta está temporariamente suspensa pela administração do DrVet. Entre em contato com o suporte.';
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

  const portalInfo = PORTAL_CONFIG[portal];

  function getLandingPathByRole(role?: string | null): string {
    if (hasExplicitNext) return nextPath;
    if (role === 'admin') return '/admin';
    if (role === 'veterinarian') return '/painel/veterinario';
    if (role === 'partner') return '/painel/parceiro';
    return '/agendamento';
  }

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

  function resetAllFormFields() {
    setDisplayName('');
    setPhone('');
    setLoginIdentifier('');
    setEmailInput('');
    setPassword('');
    setShowPassword(false);
    setSignupDocument('');
    setOrgName('');
    setDocumentId('');
    setCrmvRegion('SP');
    setSpecialty('');
    setPartnerCity('');
    setPartnerState('SP');
    setMessage('');
    setErrorMessage('');
    setShowResendConfirmation(false);
  }

  useResetOnNavigation(resetAllFormFields);

  function selectPortal(nextPortal: ProfilePortal) {
    resetAllFormFields();
    setPortal(nextPortal);
    if (nextPortal === 'partner') {
      setSignupDocType('cnpj');
    } else if (nextPortal === 'tutor') {
      setSignupDocType('cpf');
    }
    if (nextPortal === 'admin' && mode === 'signup') {
      setMode('login');
    }
  }

  function handleLoginIdentifierChange(raw: string) {
    const trimmed = raw.trimStart();
    if (
      portal !== 'admin' &&
      !trimmed.includes('@') &&
      !/[a-zA-Z]/.test(trimmed) &&
      onlyDigits(trimmed).length > 0
    ) {
      if (portal === 'tutor') {
        setLoginIdentifier(formatCpf(trimmed));
        return;
      }
      if (portal === 'partner') {
        setLoginIdentifier(formatCnpj(trimmed));
        return;
      }
      if (portal === 'veterinarian') {
        setLoginIdentifier(formatCpfOrCnpj(trimmed));
        return;
      }
    }
    setLoginIdentifier(raw);
  }

  function switchMode(nextMode: AuthMode) {
    if (portal === 'admin' && nextMode === 'signup') return;
    resetAllFormFields();
    setMode(nextMode);
  }

  async function handleResendConfirmation() {
    if (emailCooldownSeconds > 0 || isResending) return;
    setMessage('');
    setErrorMessage('');
    const candidateEmail =
      mode === 'signup'
        ? emailInput.trim()
        : loginIdentifier.includes('@')
          ? loginIdentifier.trim()
          : emailInput.trim();
    const parsedEmail = resetRequestSchema.safeParse({ email: candidateEmail });
    if (!parsedEmail.success) {
      setErrorMessage(
        parsedEmail.error.issues[0]?.message ??
          'Informe seu e-mail para reenviar o link de confirmação.',
      );
      return;
    }

    setIsResending(true);
    try {
      await reenviarConfirmacaoEmail(
        parsedEmail.data.email,
        `${window.location.origin}/auth/callback?next=${encodeURIComponent(
          portal === 'veterinarian' || portal === 'partner' ? '/perfil' : nextPath,
        )}`,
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
    const activeDocType: 'cpf' | 'cnpj' =
      portal === 'partner'
        ? 'cnpj'
        : portal === 'tutor'
          ? 'cpf'
          : signupDocType;
    const rawDocValue =
      portal === 'partner' ? documentId : signupDocument;
    const cleanDocDigits = onlyDigits(rawDocValue);

    if (mode === 'reset') {
      const idCheck = parseLoginIdentifier(loginIdentifier, portal);
      if (!idCheck.ok) {
        setErrorMessage(idCheck.error);
        return;
      }
    } else if (mode === 'signup') {
      if (portal === 'admin') {
        setErrorMessage(
          'Contas de Administrador Master não podem ser criadas pelo cadastro público.',
        );
        return;
      }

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

      if (activeDocType === 'cpf' && !isValidCpf(cleanDocDigits)) {
        setErrorMessage('Informe um CPF válido (11 dígitos).');
        return;
      }
      if (activeDocType === 'cnpj' && !isValidCnpj(cleanDocDigits)) {
        setErrorMessage('Informe um CNPJ válido (14 dígitos).');
        return;
      }

      if (portal === 'veterinarian' || portal === 'partner') {
        const parsedApp = strictRoleApplicationSchema.safeParse({
          requested_role: portal,
          organization_name: orgName.trim(),
          document_id:
            portal === 'partner'
              ? formatCnpj(cleanDocDigits)
              : documentId.trim(),
          registration_region:
            portal === 'veterinarian' ? crmvRegion.trim().toUpperCase() : null,
          specialty:
            portal === 'veterinarian' ? specialty.trim() || null : null,
          city: portal === 'partner' ? partnerCity.trim() || null : null,
          state:
            portal === 'partner' && partnerState.trim()
              ? partnerState.trim().toUpperCase()
              : null,
          avatar_path: null,
        });
        if (!parsedApp.success) {
          setErrorMessage(
            parsedApp.error.issues[0]?.message ??
              'Confira os dados obrigatórios do credenciamento.',
          );
          return;
        }
      }
    } else {
      const idCheck = parseLoginIdentifier(loginIdentifier, portal);
      if (!idCheck.ok) {
        setErrorMessage(idCheck.error);
        return;
      }
      if (password.length < 8) {
        setErrorMessage('A senha precisa ter pelo menos 8 caracteres.');
        return;
      }
    }

    setIsSubmitting(true);

    try {
      if (mode === 'reset') {
        if (emailCooldownSeconds > 0) return;
        const { message: resetMsg } =
          await enviarRecuperacaoPorDocumentoOuEmail({
            identifier: loginIdentifier.trim(),
            portal,
          });
        setEmailCooldownSeconds(60);
        setMessage(resetMsg);
        return;
      }

      if (mode === 'signup') {
        const availability = await verificarDisponibilidadeDocumento({
          documentType: activeDocType,
          documentNumber: cleanDocDigits,
          crmvNumber:
            portal === 'veterinarian' ? documentId.trim() : undefined,
          crmvRegion:
            portal === 'veterinarian'
              ? crmvRegion.trim().toUpperCase()
              : undefined,
        });
        if (!availability.available) {
          setErrorMessage(
            availability.error ||
              'Este CPF/CNPJ ou CRMV já está cadastrado. Acesse pela aba Entrar.',
          );
          return;
        }

        const pendingApplication =
          portal === 'veterinarian' || portal === 'partner'
            ? {
                requested_role: portal,
                organization_name: orgName.trim(),
                document_id:
                  portal === 'partner'
                    ? formatCnpj(cleanDocDigits)
                    : documentId.trim(),
                registration_region:
                  portal === 'veterinarian'
                    ? crmvRegion.trim().toUpperCase()
                    : null,
                specialty:
                  portal === 'veterinarian' ? specialty.trim() || null : null,
                city: portal === 'partner' ? partnerCity.trim() || null : null,
                state:
                  portal === 'partner' && partnerState.trim()
                    ? partnerState.trim().toUpperCase()
                    : null,
                avatar_path: null,
              }
            : null;

        const callbackTarget = pendingApplication ? '/perfil' : nextPath;
        const data = await cadastrarUsuario({
          email,
          password,
          displayName: cleanName,
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(callbackTarget)}`,
          metadata: {
            phone: phone.trim() || null,
            document_type: activeDocType,
            document_number: cleanDocDigits,
            pending_role_application: pendingApplication,
          },
        });

        const hasConfirmedSession = Boolean(
          data.session &&
            (data.user?.email_confirmed_at || data.user?.confirmed_at),
        );

        if (hasConfirmedSession) {
          await atualizarPerfilAtual({
            display_name: cleanName,
            phone: phone.trim() || null,
            document_type: activeDocType,
            document_number: cleanDocDigits,
          }).catch(() => null);

          if (pendingApplication) {
            await enviarSolicitacaoPerfil(pendingApplication).catch(() => null);
            router.replace('/perfil?application=submitted');
            router.refresh();
            return;
          }

          router.replace(nextPath);
          router.refresh();
          return;
        }

        setShowResendConfirmation(true);
        setEmailCooldownSeconds(60);
        setMessage(
          pendingApplication
            ? 'Conta criada! Confirme seu e-mail pelo link enviado (verifique Spam/Promoções). Assim que confirmar, sua solicitação de credenciamento será enviada automaticamente ao Administrador Master.'
            : 'Conta de Tutor criada! Abra o link enviado para o seu e-mail (confira também Spam/Promoções) para confirmar o cadastro e entrar.',
        );
        return;
      }

      const { user: loggedUser } = await entrarComDocumentoOuEmail({
        identifier: loginIdentifier.trim(),
        password,
        portal,
      });

      const bioStatus = await consultarBiometriaFacial().catch(() => null);
      const targetPath = getLandingPathByRole(loggedUser.role);

      if (bioStatus?.schemaReady && bioStatus.enrolled) {
        setActiveSessionUser({
          name: loggedUser.display_name || loggedUser.email,
          email: loggedUser.email,
          role: loggedUser.role,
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
      <section
        className={`w-full rounded-3xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8 ${
          mode === 'signup' ? 'max-w-2xl' : 'max-w-lg'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <Link
            className="text-sm font-bold text-[#087a68] hover:underline"
            href="/"
            onClick={resetAllFormFields}
          >
            ← Voltar ao DrVet
          </Link>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-[#087a68]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Conexão segura
          </span>
        </div>

        {/* Divisão por perfil: Tutor, Veterinário, Parceiro e Admin Master */}
        {biometricStep === 'none' && (
          <div className="mt-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">
              Selecione o tipo de acesso
            </p>
            <div
              aria-label="Selecionar perfil de acesso"
              className="grid grid-cols-2 gap-2 sm:grid-cols-4"
              role="tablist"
            >
              {(
                [
                  { id: 'tutor', label: 'Tutor', icon: PawPrint },
                  { id: 'veterinarian', label: 'Veterinário', icon: Stethoscope },
                  { id: 'partner', label: 'Parceiro', icon: Store },
                  { id: 'admin', label: 'Admin', icon: HeartHandshake },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = portal === item.id;
                return (
                  <button
                    aria-selected={active}
                    className={`flex min-h-11 flex-col items-center justify-center gap-1 rounded-2xl border px-2 py-2 text-xs font-bold transition ${
                      active
                        ? item.id === 'admin'
                          ? 'border-[#153b50] bg-[#153b50] text-white shadow-sm'
                          : 'border-[#087a68] bg-[#087a68] text-white shadow-sm'
                        : 'border-slate-200 bg-[#f6faff] text-slate-700 hover:border-[#087a68]/40 hover:bg-white'
                    }`}
                    key={item.id}
                    onClick={() => selectPortal(item.id)}
                    role="tab"
                    type="button"
                  >
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <p className="mt-5 text-xs font-bold uppercase tracking-[0.18em] text-[#087a68]">
          {biometricStep === 'verify' ? 'Biometria Facial' : portalInfo.badge}
        </p>
        <h1 className="mt-1.5 text-2xl font-extrabold text-[#153b50] sm:text-3xl">
          {biometricStep === 'verify'
            ? 'Validar biometria facial'
            : mode === 'reset'
              ? 'Recuperar senha'
              : mode === 'signup'
                ? portalInfo.signupTitle
                : portalInfo.loginTitle}
        </h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          {biometricStep === 'verify'
            ? 'Sua conta possui biometria facial opcional ativa. Confirme seu rosto pela câmera para liberar o acesso.'
            : mode === 'reset'
              ? 'Informe o e-mail da sua conta para receber o link de redefinição de senha.'
              : mode === 'signup'
                ? portalInfo.signupSubtitle
                : portalInfo.loginSubtitle}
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
            {/* Admin Master NÃO possui aba de cadastro — somente Entrar e Esqueci minha senha */}
            {mode !== 'reset' && portalInfo.allowSignup && (
              <div
                aria-label="Modo de acesso"
                className="mt-5 grid grid-cols-2 gap-1 rounded-2xl bg-[#ebf5ff] p-1"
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
                  Criar conta ({portalInfo.label})
                </button>
              </div>
            )}

            <form
              autoComplete="off"
              className="mt-5 grid gap-4"
              noValidate
              onSubmit={handleSubmit}
            >
              {mode === 'signup' && portalInfo.allowSignup && (
                <>
                  <label className="grid gap-1.5 text-sm font-semibold text-slate-700">
                    {portal === 'partner'
                      ? 'Nome completo do responsável'
                      : 'Nome completo'}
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

                  {portal === 'tutor' && (
                    <>
                      <label className="grid gap-1.5 text-sm font-semibold text-slate-700">
                        CPF (único por conta)
                        <input
                          autoComplete="off"
                          className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm text-[#153b50] outline-none focus:border-[#087a68] focus:ring-2 focus:ring-[#087a68]/20 disabled:bg-slate-50"
                          disabled={!isConfigured || isSubmitting}
                          inputMode="numeric"
                          maxLength={14}
                          name="cpf"
                          onChange={(event) =>
                            setSignupDocument(formatCpf(event.target.value))
                          }
                          placeholder="000.000.000-00"
                          required
                          value={signupDocument}
                        />
                      </label>
                      <label className="grid gap-1.5 text-sm font-semibold text-slate-700">
                        Telefone / WhatsApp (opcional)
                        <input
                          autoComplete="tel"
                          className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm text-[#153b50] outline-none focus:border-[#087a68] focus:ring-2 focus:ring-[#087a68]/20 disabled:bg-slate-50"
                          disabled={!isConfigured || isSubmitting}
                          maxLength={32}
                          name="phone"
                          onChange={(event) => setPhone(event.target.value)}
                          placeholder="(11) 99999-9999"
                          type="tel"
                          value={phone}
                        />
                      </label>
                    </>
                  )}

                  {portal === 'veterinarian' && (
                    <div className="grid gap-3 rounded-2xl border border-emerald-200/80 bg-[#f6faff] p-4 sm:grid-cols-2">
                      <p className="text-xs font-bold uppercase tracking-wide text-[#087a68] sm:col-span-2">
                        Identificação profissional (CPF/CNPJ + CRMV único)
                      </p>
                      <div className="grid grid-cols-2 gap-1.5 sm:col-span-2">
                        <button
                          className={`min-h-9 rounded-xl border text-xs font-bold transition ${
                            signupDocType === 'cpf'
                              ? 'border-[#087a68] bg-[#087a68] text-white'
                              : 'border-slate-300 bg-white text-slate-700'
                          }`}
                          onClick={() => {
                            setSignupDocType('cpf');
                            setSignupDocument('');
                          }}
                          type="button"
                        >
                          CPF (Autônomo)
                        </button>
                        <button
                          className={`min-h-9 rounded-xl border text-xs font-bold transition ${
                            signupDocType === 'cnpj'
                              ? 'border-[#087a68] bg-[#087a68] text-white'
                              : 'border-slate-300 bg-white text-slate-700'
                          }`}
                          onClick={() => {
                            setSignupDocType('cnpj');
                            setSignupDocument('');
                          }}
                          type="button"
                        >
                          CNPJ (Clínica / PJ)
                        </button>
                      </div>
                      <label className="grid gap-1.5 text-xs font-semibold text-slate-700 sm:col-span-2">
                        {signupDocType === 'cnpj'
                          ? 'CNPJ da clínica / PJ (único por conta)'
                          : 'CPF do médico-veterinário (único por conta)'}
                        <input
                          className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#153b50] outline-none focus:border-[#087a68]"
                          disabled={!isConfigured || isSubmitting}
                          inputMode="numeric"
                          maxLength={signupDocType === 'cnpj' ? 18 : 14}
                          name="vetDocument"
                          onChange={(e) =>
                            setSignupDocument(
                              signupDocType === 'cnpj'
                                ? formatCnpj(e.target.value)
                                : formatCpf(e.target.value),
                            )
                          }
                          placeholder={
                            signupDocType === 'cnpj'
                              ? '00.000.000/0001-00'
                              : '000.000.000-00'
                          }
                          required
                          value={signupDocument}
                        />
                      </label>
                      <label className="grid gap-1.5 text-xs font-semibold text-slate-700 sm:col-span-2">
                        Nome da clínica ou consultório
                        <input
                          className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#153b50] outline-none focus:border-[#087a68]"
                          disabled={!isConfigured || isSubmitting}
                          maxLength={120}
                          name="orgName"
                          onChange={(e) => setOrgName(e.target.value)}
                          placeholder="Ex.: Consultório Vet Central"
                          required
                          value={orgName}
                        />
                      </label>
                      <label className="grid gap-1.5 text-xs font-semibold text-slate-700">
                        Número do CRMV
                        <input
                          className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#153b50] outline-none focus:border-[#087a68]"
                          disabled={!isConfigured || isSubmitting}
                          maxLength={32}
                          name="documentId"
                          onChange={(e) => setDocumentId(e.target.value)}
                          placeholder="Ex.: 42189"
                          required
                          value={documentId}
                        />
                      </label>
                      <label className="grid gap-1.5 text-xs font-semibold text-slate-700">
                        UF do CRMV
                        <input
                          className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm uppercase text-[#153b50] outline-none focus:border-[#087a68]"
                          disabled={!isConfigured || isSubmitting}
                          maxLength={2}
                          name="crmvRegion"
                          onChange={(e) =>
                            setCrmvRegion(e.target.value.toUpperCase())
                          }
                          placeholder="SP"
                          required
                          value={crmvRegion}
                        />
                      </label>
                      <label className="grid gap-1.5 text-xs font-semibold text-slate-700 sm:col-span-2">
                        Especialidade principal (opcional)
                        <input
                          className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#153b50] outline-none focus:border-[#087a68]"
                          disabled={!isConfigured || isSubmitting}
                          maxLength={120}
                          name="specialty"
                          onChange={(e) => setSpecialty(e.target.value)}
                          placeholder="Ex.: Clínica Geral, Dermatologia, Felinos"
                          value={specialty}
                        />
                      </label>
                    </div>
                  )}

                  {portal === 'partner' && (
                    <div className="grid gap-3 rounded-2xl border border-sky-200 bg-[#f6faff] p-4 sm:grid-cols-2">
                      <p className="text-xs font-bold uppercase tracking-wide text-[#153b50] sm:col-span-2">
                        Dados do Pet Shop ou Farmácia (CNPJ único)
                      </p>
                      <label className="grid gap-1.5 text-xs font-semibold text-slate-700 sm:col-span-2">
                        Nome fantasia da loja
                        <input
                          className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#153b50] outline-none focus:border-[#087a68]"
                          disabled={!isConfigured || isSubmitting}
                          maxLength={120}
                          name="orgName"
                          onChange={(e) => setOrgName(e.target.value)}
                          placeholder="Ex.: Pet Shop Amigos da Vila"
                          required
                          value={orgName}
                        />
                      </label>
                      <label className="grid gap-1.5 text-xs font-semibold text-slate-700 sm:col-span-2">
                        CNPJ (único por conta)
                        <input
                          className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#153b50] outline-none focus:border-[#087a68]"
                          disabled={!isConfigured || isSubmitting}
                          inputMode="numeric"
                          maxLength={18}
                          name="documentId"
                          onChange={(e) =>
                            setDocumentId(formatCnpj(e.target.value))
                          }
                          placeholder="00.000.000/0001-00"
                          required
                          value={documentId}
                        />
                      </label>
                      <label className="grid gap-1.5 text-xs font-semibold text-slate-700">
                        Cidade
                        <input
                          className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#153b50] outline-none focus:border-[#087a68]"
                          disabled={!isConfigured || isSubmitting}
                          maxLength={80}
                          name="partnerCity"
                          onChange={(e) => setPartnerCity(e.target.value)}
                          placeholder="São Paulo"
                          value={partnerCity}
                        />
                      </label>
                      <label className="grid gap-1.5 text-xs font-semibold text-slate-700">
                        UF
                        <input
                          className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm uppercase text-[#153b50] outline-none focus:border-[#087a68]"
                          disabled={!isConfigured || isSubmitting}
                          maxLength={2}
                          name="partnerState"
                          onChange={(e) =>
                            setPartnerState(e.target.value.toUpperCase())
                          }
                          placeholder="SP"
                          value={partnerState}
                        />
                      </label>
                    </div>
                  )}
                </>
              )}

              {mode === 'signup' ? (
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
              ) : (
                <label className="grid gap-1.5 text-sm font-semibold text-slate-700">
                  {portal === 'admin'
                    ? 'E-mail de Administrador Master'
                    : portal === 'tutor'
                      ? 'CPF ou E-mail'
                      : portal === 'partner'
                        ? 'CNPJ ou E-mail'
                        : 'CPF, CNPJ, CRMV (ex.: 42189-SP) ou E-mail'}
                  <input
                    autoComplete="username"
                    className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm text-[#153b50] outline-none focus:border-[#087a68] focus:ring-2 focus:ring-[#087a68]/20 disabled:bg-slate-50"
                    disabled={!isConfigured || isSubmitting}
                    name="identifier"
                    onChange={(event) =>
                      handleLoginIdentifierChange(event.target.value)
                    }
                    placeholder={
                      portal === 'admin'
                        ? 'admin@seudominio.com'
                        : portal === 'tutor'
                          ? '000.000.000-00 ou voce@email.com'
                          : portal === 'partner'
                            ? '00.000.000/0001-00 ou loja@parceiro.com'
                            : '000.000.000-00, 42189-SP ou vet@clinica.com'
                    }
                    required
                    type={portal === 'admin' ? 'email' : 'text'}
                    value={loginIdentifier}
                  />
                </label>
              )}

              {mode !== 'reset' && (
                <div
                  className={
                    mode === 'signup'
                      ? 'grid gap-4 sm:grid-cols-2 sm:items-start'
                      : 'grid gap-2'
                  }
                >
                  <label className="grid gap-1.5 text-sm font-semibold text-slate-700">
                    {mode === 'signup' ? 'Criar senha' : 'Senha'}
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
                        placeholder={
                          mode === 'signup'
                            ? 'Ex.: DrVet@2026'
                            : 'Mínimo de 8 caracteres'
                        }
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
                  {mode === 'signup' && (
                    <PasswordRequirementsHint password={password} />
                  )}
                </div>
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
                className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-5 font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-60 ${
                  portal === 'admin'
                    ? 'bg-[#153b50] hover:bg-[#0d2a3a]'
                    : 'bg-[#087a68] hover:bg-[#066355]'
                }`}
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
                      ? portalInfo.signupButton
                      : portalInfo.loginButton}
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
