'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { PasswordRequirementsHint } from '@/components/password-requirements-hint';
import { Badge, Button, Card, DemoNotice, Input, PageHeader, Select, Toast } from '@/components/ui';
import { useResetOnNavigation } from '@/hooks/use-reset-on-navigation';
import {
  formatCpf,
  isValidCpf,
  onlyDigits,
  parseLoginIdentifier,
} from '@/lib/documents';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { createPetSchema, signUpSchema } from '@/lib/validations';
import {
  buscarPerfilAtual,
  cadastrarUsuario,
  entrarComDocumentoOuEmail,
  verificarDisponibilidadeDocumento,
} from '@/services/auth.service';
import {
  buscarAtribuicaoAtiva,
  buscarParceiroPorCupom,
  registrarAtribuicaoParceiro,
} from '@/services/partners.service';
import { criarPet, listarPets } from '@/services/pets.service';
import type {
  PartnerAttribution,
  PartnerListing,
  Pet,
  UserProfile,
} from '@/types/entities';

type Step = 'account' | 'pet' | 'success';

export function PartnerTutorOnboarding() {
  const configured = isSupabaseConfigured();
  const [step, setStep] = useState<Step>('account');
  const [couponCode, setCouponCode] = useState('');
  const [partnerName, setPartnerName] = useState('');
  const [resolvedPartner, setResolvedPartner] = useState<PartnerListing | null>(
    null,
  );
  const [authMode, setAuthMode] = useState<'signup' | 'login'>('signup');

  const [displayName, setDisplayName] = useState('');
  const [cpfInput, setCpfInput] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [petName, setPetName] = useState('');
  const [species, setSpecies] = useState('Cachorro');
  const [breed, setBreed] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [sex, setSex] = useState<'female' | 'male' | 'unknown'>('unknown');

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [existingPets, setExistingPets] = useState<Pet[]>([]);
  const [createdPet, setCreatedPet] = useState<Pet | null>(null);
  const [attribution, setAttribution] = useState<PartnerAttribution | null>(null);

  const [loading, setLoading] = useState(configured);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const resetOnboardingFields = useCallback(() => {
    setDisplayName('');
    setCpfInput('');
    setEmail('');
    setPassword('');
    setPetName('');
    setSpecies('Cachorro');
    setBreed('');
    setBirthDate('');
    setSex('unknown');
    setNotice('');
    setErrorMessage('');
  }, []);

  useResetOnNavigation(resetOnboardingFields);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const cupom = params.get('cupom')?.trim().toUpperCase().slice(0, 24) ?? '';
    const parceiro = params.get('parceiro')?.trim().slice(0, 80) ?? '';
    if (cupom) {
      setCouponCode(cupom);
      if (configured) {
        void buscarParceiroPorCupom(cupom).then(({ partner }) => {
          if (partner) {
            setResolvedPartner(partner);
            setPartnerName(partner.trade_name);
            setCouponCode(partner.coupon_code);
          }
        });
      }
    }
    if (parceiro) setPartnerName(parceiro);
  }, [configured]);

  const syncSession = useCallback(async () => {
    if (!configured) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const current = await buscarPerfilAtual();
      setProfile(current);
      if (current) {
        const urlCupom =
          typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('cupom')?.trim().toUpperCase()
            : '';

        if (urlCupom) {
          try {
            const { attribution: saved } = await registrarAtribuicaoParceiro(urlCupom);
            setAttribution(saved);
            setCouponCode(saved.coupon_code);
          } catch {
            // Non-blocking fallback when partner coupon isn't seeded or migration not applied yet
          }
        } else {
          const activeAttr = await buscarAtribuicaoAtiva().catch(() => ({ attribution: null }));
          if (activeAttr.attribution) {
            setAttribution(activeAttr.attribution);
            setCouponCode(activeAttr.attribution.coupon_code);
            if (activeAttr.attribution.partner_name) {
              setPartnerName(activeAttr.attribution.partner_name);
            }
          }
        }

        const { pets } = await listarPets();
        setExistingPets(pets);
        setStep('pet');
      }
    } catch {
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, [configured]);

  useEffect(() => {
    void syncSession();
  }, [syncSession]);

  async function handleAccountSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!configured) return;
    setErrorMessage('');
    setNotice('');
    setSubmitting(true);
    try {
      if (authMode === 'signup') {
        const cleanCpf = onlyDigits(cpfInput);
        if (!isValidCpf(cleanCpf)) {
          throw new Error('Informe um CPF válido (11 dígitos) para criar sua conta.');
        }

        const parsedSignup = signUpSchema.safeParse({
          displayName: displayName.trim(),
          email: email.trim(),
          password,
        });
        if (!parsedSignup.success) {
          throw new Error(
            parsedSignup.error.issues[0]?.message ??
              'Confira os dados do cadastro.',
          );
        }

        const availability = await verificarDisponibilidadeDocumento({
          documentType: 'cpf',
          documentNumber: cleanCpf,
        });
        if (!availability.available) {
          throw new Error(
            availability.error ||
              'Este CPF já está cadastrado. Clique em "Já tenho conta" para entrar.',
          );
        }

        const normalizedCoupon = couponCode.trim().toUpperCase();
        const callbackNext = normalizedCoupon
          ? `/cadastro?cupom=${encodeURIComponent(normalizedCoupon)}${partnerName ? `&parceiro=${encodeURIComponent(partnerName)}` : ''}`
          : '/cadastro';
        const redirect =
          typeof window !== 'undefined'
            ? `${window.location.origin}/auth/callback?next=${encodeURIComponent(callbackNext)}`
            : undefined;
        const result = await cadastrarUsuario({
          email: parsedSignup.data.email,
          password: parsedSignup.data.password,
          displayName: parsedSignup.data.displayName,
          emailRedirectTo: redirect,
          metadata: {
            document_type: 'cpf',
            document_number: cleanCpf,
            ...(normalizedCoupon ? { referral_coupon: normalizedCoupon } : {}),
          },
        });
        if (
          result.session &&
          (result.user?.email_confirmed_at || result.user?.confirmed_at)
        ) {
          await syncSession();
          setNotice('Conta criada com sucesso! Agora cadastre o seu pet.');
        } else {
          setNotice(
            'Cadastro iniciado! Verifique o link de confirmação no seu e-mail (confira também Spam/Promoções) para liberar o acesso.',
          );
        }
      } else {
        const idCheck = parseLoginIdentifier(email, 'tutor');
        if (!idCheck.ok) {
          throw new Error(idCheck.error);
        }
        if (password.length < 8) {
          throw new Error('A senha precisa ter pelo menos 8 caracteres.');
        }
        await entrarComDocumentoOuEmail({
          identifier: email.trim(),
          password,
          portal: 'tutor',
        });
        await syncSession();
        setNotice('Sessão autenticada! Continue cadastrando o seu pet.');
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível autenticar sua conta.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePetSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!configured) return;
    setErrorMessage('');
    setNotice('');
    const parsed = createPetSchema.safeParse({
      name: petName.trim(),
      species: species.trim(),
      breed: breed.trim() || null,
      birth_date: birthDate || null,
      sex,
    });
    if (!parsed.success) {
      setErrorMessage(
        parsed.error.issues[0]?.message ?? 'Verifique os dados do pet antes de salvar.',
      );
      return;
    }

    setSubmitting(true);
    try {
      if (!attribution && couponCode) {
        try {
          const { attribution: saved } = await registrarAtribuicaoParceiro(couponCode);
          setAttribution(saved);
        } catch {
          // Allow onboarding completion even if coupon isn't registered in partner_listings
        }
      }
      const { pet } = await criarPet(parsed.data);
      setCreatedPet(pet);
      setExistingPets((current) => [pet, ...current]);
      setStep('success');
      setNotice(`Cadastro de ${pet.name} concluído com benefício ${couponCode}!`);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível concluir o cadastro do pet.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        action={
          <Link
            className="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-brand-ink hover:bg-brand-ice"
            href="/"
            onClick={resetOnboardingFields}
          >
            Voltar à Home
          </Link>
        }
        description="Cadastro rápido do tutor via QR Code do Pet Shop parceiro com vínculo imediato do primeiro paciente."
        title="Onboarding QR Code — Tutor & Pet"
      />

      {!configured && <DemoNotice />}

      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-200 bg-gradient-to-r from-[#10344A] to-[#153B50] p-5 text-white shadow-card">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-3 py-1 text-xs font-bold uppercase tracking-wider text-emerald-300">
            {attribution
              ? `Origem vinculada · ${attribution.discount_percent}% OFF`
              : resolvedPartner
                ? `${resolvedPartner.kind === 'pharmacy' ? 'Farmácia' : 'Pet Shop'} Parceiro Verificado · ${resolvedPartner.discount_percent}% OFF`
                : couponCode
                  ? 'Indicação via QR Code Parceiro'
                  : 'Cadastro Direto DrVet'}
          </span>
          <h2 className="mt-2 text-lg font-extrabold sm:text-xl">
            {resolvedPartner?.trade_name ||
              attribution?.partner_name ||
              partnerName ||
              'Rede Credenciada DrVet'}
          </h2>
          <p className="mt-1 text-xs text-slate-300">
            {resolvedPartner
              ? `${resolvedPartner.city}/${resolvedPartner.state} · A origem do seu cadastro ficará identificada automaticamente na sua conta.`
              : couponCode
                ? 'A origem da indicação ficará vinculada à sua conta para benefícios e identificação do parceiro.'
                : 'Se você veio de um Pet Shop ou Farmácia parceira, informe o código do QR Code abaixo.'}
          </p>
        </div>
        <div className="rounded-xl border border-emerald-400/40 bg-white/10 px-4 py-2.5 text-center">
          <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
            {attribution ? 'Código Salvo na Conta' : 'Código do Parceiro'}
          </p>
          <p className="mt-0.5 text-xl font-extrabold tracking-widest text-white">
            {couponCode || 'DIRETO'}
          </p>
        </div>
      </div>

      <div className="mb-6 grid grid-cols-3 gap-2">
        {[
          { key: 'account', label: '1. Conta do Tutor' },
          { key: 'pet', label: '2. Dados do Pet' },
          { key: 'success', label: '3. Pronto para Consulta' },
        ].map((item) => {
          const active = step === item.key;
          return (
            <div
              className={`rounded-xl border px-3 py-2.5 text-center text-xs font-bold ${
                active
                  ? 'border-brand-green bg-emerald-50 text-brand-navy'
                  : 'border-slate-200 bg-white text-slate-500'
              }`}
              key={item.key}
            >
              {item.label}
            </div>
          );
        })}
      </div>

      {notice && (
        <div className="mb-4">
          <Toast message={notice} onDismiss={() => setNotice('')} variant="success" />
        </div>
      )}
      {errorMessage && (
        <div className="mb-4">
          <Toast message={errorMessage} onDismiss={() => setErrorMessage('')} variant="danger" />
        </div>
      )}

      {loading ? (
        <Card title="Verificando sessão">
          <p className="text-sm text-brand-muted">Carregando dados de onboarding…</p>
        </Card>
      ) : step === 'account' ? (
        <Card
          description="Entre com sua conta DrVet ou crie seu acesso em menos de 1 minuto."
          title="Etapa 1 — Identificação do Tutor"
        >
          <div className="mb-5 flex gap-2">
            <Button
              onClick={() => {
                resetOnboardingFields();
                setAuthMode('signup');
              }}
              type="button"
              variant={authMode === 'signup' ? 'secondary' : 'outline'}
            >
              Criar nova conta
            </Button>
            <Button
              onClick={() => {
                resetOnboardingFields();
                setAuthMode('login');
              }}
              type="button"
              variant={authMode === 'login' ? 'secondary' : 'outline'}
            >
              Já tenho conta
            </Button>
          </div>

          <form
            autoComplete="off"
            className="grid gap-4"
            onSubmit={(event) => void handleAccountSubmit(event)}
          >
            {!resolvedPartner && (
              <Input
                label="Código do Parceiro / QR Code (opcional)"
                maxLength={24}
                name="couponCode"
                onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                placeholder="Ex.: PETAMIGO10"
                value={couponCode}
              />
            )}
            {authMode === 'signup' && (
              <>
                <Input
                  label="Seu nome completo"
                  maxLength={120}
                  name="displayName"
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ex.: Mariana Silva"
                  required
                  value={displayName}
                />
                <Input
                  inputMode="numeric"
                  label="CPF (único por conta)"
                  maxLength={14}
                  name="cpf"
                  onChange={(e) => setCpfInput(formatCpf(e.target.value))}
                  placeholder="000.000.000-00"
                  required
                  value={cpfInput}
                />
              </>
            )}
            <Input
              label={authMode === 'signup' ? 'E-mail' : 'CPF ou E-mail'}
              name="email"
              onChange={(e) => {
                const val = e.target.value;
                if (
                  authMode === 'login' &&
                  !val.includes('@') &&
                  !/[a-zA-Z]/.test(val) &&
                  onlyDigits(val).length > 0
                ) {
                  setEmail(formatCpf(val));
                  return;
                }
                setEmail(val);
              }}
              placeholder={
                authMode === 'signup'
                  ? 'tutor@email.com'
                  : '000.000.000-00 ou tutor@email.com'
              }
              required
              type={authMode === 'signup' ? 'email' : 'text'}
              value={email}
            />
            <div
              className={
                authMode === 'signup'
                  ? 'grid gap-4 sm:grid-cols-2 sm:items-start'
                  : 'grid gap-2'
              }
            >
              <Input
                label={authMode === 'signup' ? 'Criar senha' : 'Senha'}
                minLength={8}
                name="password"
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  authMode === 'signup'
                    ? 'Ex.: DrVet@2026'
                    : 'Digite sua senha'
                }
                required
                type="password"
                value={password}
              />
              {authMode === 'signup' && (
                <PasswordRequirementsHint password={password} />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Button disabled={!configured || submitting} type="submit" variant="secondary">
                {submitting
                  ? 'Processando…'
                  : authMode === 'signup'
                    ? 'Continuar para cadastro do pet'
                    : 'Entrar e continuar'}
              </Button>
              {!configured && (
                <Button onClick={() => setStep('pet')} type="button" variant="outline">
                  Pré-visualizar etapa do pet
                </Button>
              )}
            </div>
          </form>
        </Card>
      ) : step === 'pet' ? (
        <Card
          description={
            profile
              ? `Conta conectada como ${profile.display_name}. Cadastre o paciente para liberar o agendamento.`
              : 'Cadastre os dados básicos do paciente.'
          }
          title="Etapa 2 — Cadastro do Primeiro Pet"
        >
          {existingPets.length > 0 && (
            <div className="mb-5 rounded-xl border border-slate-200 bg-[#F5F8FA] p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Pets já vinculados ({existingPets.length})
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {existingPets.map((item) => (
                  <Badge key={item.id} variant="info">
                    {item.name} · {item.species}
                  </Badge>
                ))}
              </div>
              <div className="mt-3">
                <Link
                  className="text-xs font-bold text-brand-green hover:underline"
                  href={`/agendamento/edit?cupom=${encodeURIComponent(couponCode)}`}
                >
                  Já quero agendar com um pet existente →
                </Link>
              </div>
            </div>
          )}

          <form
            autoComplete="off"
            className="grid gap-4 sm:grid-cols-2"
            onSubmit={(event) => void handlePetSubmit(event)}
          >
            <Input
              label="Nome do pet"
              maxLength={100}
              name="petName"
              onChange={(e) => setPetName(e.target.value)}
              placeholder="Ex.: Pipoca"
              required
              value={petName}
            />
            <Select
              label="Espécie"
              name="species"
              onChange={(e) => setSpecies(e.target.value)}
              value={species}
            >
              <option value="Cachorro">Cachorro</option>
              <option value="Gato">Gato</option>
              <option value="Ave">Ave</option>
              <option value="Outro">Coelho / Exótico</option>
            </Select>
            <Input
              label="Raça (opcional)"
              maxLength={100}
              name="breed"
              onChange={(e) => setBreed(e.target.value)}
              placeholder="Ex.: Spitz Alemão"
              value={breed}
            />
            <Select
              label="Sexo (opcional)"
              name="sex"
              onChange={(e) =>
                setSex(e.target.value as 'female' | 'male' | 'unknown')
              }
              value={sex}
            >
              <option value="unknown">Não informado</option>
              <option value="female">Fêmea</option>
              <option value="male">Macho</option>
            </Select>
            <Input
              label="Data de nascimento (opcional)"
              name="birthDate"
              onChange={(e) => setBirthDate(e.target.value)}
              type="date"
              value={birthDate}
            />
            <div className="flex flex-wrap gap-3 sm:col-span-2">
              <Button disabled={!configured || submitting} type="submit" variant="secondary">
                {submitting ? 'Salvando pet…' : 'Concluir cadastro do pet'}
              </Button>
              <Link
                className="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-brand-ink hover:bg-brand-ice"
                href="/pets"
              >
                Ir para Meus Pets
              </Link>
            </div>
          </form>
        </Card>
      ) : (
        <Card title="Cadastro concluído com sucesso">
          <div className="grid gap-4 py-2">
            <div className="flex items-center gap-3">
              <span className="grid h-12 w-12 place-items-center rounded-full bg-emerald-100 text-2xl font-bold text-emerald-700">
                ✓
              </span>
              <div>
                <h3 className="text-lg font-extrabold text-brand-navy">
                  {createdPet?.name ?? 'Paciente'} já está pronto no DrVet!
                </h3>
                <p className="text-sm text-brand-muted">
                  Código {couponCode} registrado para atendimento prioritário com {partnerName}.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                className="inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-green px-5 text-sm font-bold text-white hover:bg-[#0f8a72]"
                href={`/agendamento/edit?cupom=${encodeURIComponent(couponCode)}`}
              >
                Agendar 1ª teleconsulta agora →
              </Link>
              <Link
                className="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-5 text-sm font-semibold text-brand-ink hover:bg-brand-ice"
                href="/carteira/vacinas"
              >
                Abrir carteira de vacinas
              </Link>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
