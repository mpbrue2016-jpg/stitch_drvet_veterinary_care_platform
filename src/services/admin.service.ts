import { getSupabaseClient } from '@/lib/supabase';
import type { UserRole } from '@/types/database';
import type {
  IntegrationConfig,
  IntegrationEnvironment,
  IntegrationProvider,
  RoleApplication,
  UserProfile,
} from '@/types/entities';
import { toFriendlyError } from './errors';

export async function listarUsuariosAdmin(): Promise<{
  users: UserProfile[];
}> {
  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('admin_list_users');
    if (error) throw error;
    return {
      users: (data ?? []).map((row) => ({
        ...row,
        email: row.email ?? undefined,
      })),
    };
  } catch (error) {
    throw toFriendlyError(
      error,
      'Não foi possível carregar a lista de usuários (acesso administrativo).',
    );
  }
}

export async function atualizarRoleUsuarioAdmin(input: {
  userId: string;
  role: UserRole;
}): Promise<{ user: UserProfile }> {
  try {
    const response = await fetch('/api/admin/actions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update_role',
        payload: {
          userId: input.userId,
          role: input.role,
        },
      }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
      user?: UserProfile;
    };
    if (!response.ok || !payload.user) {
      throw new Error(
        payload.error || 'Não foi possível atualizar a permissão deste usuário.',
      );
    }
    return { user: payload.user };
  } catch (error) {
    throw toFriendlyError(
      error,
      'Não foi possível atualizar a permissão deste usuário.',
    );
  }
}

export async function listarIntegracoes(): Promise<{
  integrations: IntegrationConfig[];
}> {
  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('integration_configs')
      .select(
        'id, organization_id, provider, environment, webhook_endpoint, active, last_status, last_checked_at',
      )
      .order('provider');

    if (error) throw error;
    return { integrations: data ?? [] };
  } catch (error) {
    throw toFriendlyError(
      error,
      'Não foi possível carregar as configurações de integração.',
    );
  }
}

export async function salvarIntegracao(input: {
  organization_id?: string | null;
  provider: IntegrationProvider;
  environment: IntegrationEnvironment;
  webhook_endpoint: string;
  active: boolean;
}): Promise<{ integration: IntegrationConfig }> {
  try {
    const response = await fetch('/api/admin/actions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'save_integration',
        payload: {
          organization_id: input.organization_id ?? null,
          provider: input.provider,
          environment: input.environment,
          webhook_endpoint: input.webhook_endpoint.trim(),
          active: input.active,
        },
      }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
      integration?: IntegrationConfig;
    };
    if (!response.ok || !payload.integration) {
      throw new Error(
        payload.error || 'Não foi possível salvar a configuração da integração.',
      );
    }
    return { integration: payload.integration };
  } catch (error) {
    throw toFriendlyError(
      error,
      'Não foi possível salvar a configuração da integração.',
    );
  }
}

export async function testarIntegracao(
  integrationId: string,
): Promise<{ integration: IntegrationConfig; reachable: boolean }> {
  const response = await fetch('/api/admin/integrations/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ integrationId }),
  });

  const payload = (await response.json().catch(() => null)) as {
    integration?: IntegrationConfig;
    reachable?: boolean;
    error?: string;
  } | null;

  if (!response.ok || !payload?.integration) {
    throw new Error(
      payload?.error || 'Não foi possível validar o endpoint informado.',
    );
  }

  return {
    integration: payload.integration,
    reachable: Boolean(payload.reachable),
  };
}

export async function listarSolicitacoesPerfil(): Promise<{
  applications: RoleApplication[];
}> {
  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('role_applications')
      .select(
        'id, user_id, requested_role, organization_name, document_id, registration_region, specialty, city, state, status, reviewer_notes, reviewed_at, created_at',
      )
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) throw error;
    return { applications: data ?? [] };
  } catch (error) {
    throw toFriendlyError(
      error,
      'Não foi possível carregar as solicitações de credenciamento.',
    );
  }
}

export async function avaliarSolicitacaoPerfil(input: {
  applicationId: string;
  approve: boolean;
  notes?: string;
}): Promise<{ application: RoleApplication }> {
  try {
    const response = await fetch('/api/admin/actions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'review_application',
        payload: {
          applicationId: input.applicationId,
          approve: input.approve,
          notes: input.notes?.trim() || undefined,
        },
      }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
      application?: RoleApplication;
    };
    if (!response.ok || !payload.application) {
      throw new Error(
        payload.error ||
          'Não foi possível registrar a avaliação deste credenciamento.',
      );
    }
    return { application: payload.application };
  } catch (error) {
    throw toFriendlyError(
      error,
      'Não foi possível registrar a avaliação deste credenciamento.',
    );
  }
}

export interface AdminMvpReadinessPayload {
  gateways: Array<{
    provider: 'asaas' | 'mercado_pago';
    configured: boolean;
    webhookVerificationReady: boolean;
    missingEnvVars: string[];
  }>;
  channels: {
    webPushConfigured: boolean;
    recordingPolicy: {
      policyVersion: string;
      retentionDays: number;
      storageBucket: string;
      requiresDualConsent: boolean;
      requiresPrivateEncryptedBucket: boolean;
      allowClientLocalRecording: boolean;
    };
    recordingBucketProvisioned: boolean;
    digitalSignature?: {
      mode: string;
      icpBrasilActive: boolean;
      privateKeyStoredInApp: boolean;
      canonicalHashAlgorithm: string;
      schemaVersion: string;
    };
  };
  telemetry: {
    auditSchemaReady: boolean;
    webhookSchemaReady: boolean;
    outboxSchemaReady: boolean;
    auditLogs: Array<{
      id: string;
      actor_id: string | null;
      event: string;
      resource: string;
      action: string;
      outcome: string;
      status_code: number | null;
      created_at: string;
    }>;
    webhookEvents: Array<{
      id: string;
      provider: string;
      event_id: string;
      event_type: string;
      status: string;
      processed_at: string;
    }>;
    outboxItems: Array<{
      id: string;
      channel: string;
      template_key: string;
      status: string;
      attempts: number;
      scheduled_for: string;
    }>;
  };
}

export async function buscarProntidaoMvpAdmin(): Promise<AdminMvpReadinessPayload> {
  const response = await fetch('/api/admin/mvp-readiness', {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = (await response.json().catch(() => null)) as
    | (AdminMvpReadinessPayload & { error?: string })
    | null;
  if (!response.ok || !payload?.gateways) {
    throw new Error(
      payload?.error || 'Não foi possível carregar o painel de prontidão MVP.',
    );
  }
  return payload;
}

export interface AdminOverviewPet {
  id: string;
  owner_id: string;
  name: string;
  species: string;
  breed: string | null;
  birth_date: string | null;
  sex: 'female' | 'male' | 'unknown';
  notes: string | null;
  created_at: string;
  owner_name: string;
  owner_email: string | null;
  owner_phone: string | null;
  owner_referral_partner_name?: string | null;
  owner_referral_coupon_code?: string | null;
  appointments: Array<{
    id: string;
    kind: 'teleconsultation' | 'in_person';
    status: 'pending' | 'confirmed' | 'cancelled' | 'completed';
    reason: string | null;
    starts_at: string;
    ends_at: string;
    veterinarian_name: string;
  }>;
  clinical_records: Array<{
    id: string;
    appointment_id: string;
    subjective: string;
    objective: string;
    assessment: string;
    plan: string;
    status: 'draft' | 'finalized';
    updated_at: string;
    veterinarian_name: string;
  }>;
  vaccinations: Array<{
    id: string;
    vaccine_name: string;
    administered_on: string;
    batch_number: string | null;
    manufacturer: string | null;
    next_due_on: string | null;
  }>;
  exams: Array<{
    id: string;
    modality: 'laboratory' | 'imaging';
    exam_name: string;
    status: 'requested' | 'resulted';
    result_summary: string | null;
    laboratory_name: string | null;
    requested_at: string;
  }>;
  prescriptions: Array<{
    id: string;
    appointment_id: string;
    status: 'draft' | 'issued';
    verification_code: string | null;
    issued_at: string | null;
    items_count: number;
    veterinarian_name: string;
  }>;
  subscriptions: Array<{
    id: string;
    status: 'active' | 'paused' | 'cancelled';
    discount_percent: number;
    plan_name: string;
    next_billing_at: string | null;
  }>;
}

export interface AdminOverviewPayload {
  summary: {
    totalUsers: number;
    totalTutors: number;
    totalVets: number;
    approvedVets: number;
    pendingVets: number;
    totalPets: number;
    totalAppointments: number;
    totalClinicalRecords: number;
    totalVaccinations: number;
    totalExams: number;
    totalPrescriptions: number;
    totalTeleconsultations: number;
    totalPartners: number;
    activePartners: number;
    totalAdCampaigns: number;
    activeAdCampaigns: number;
    paidRevenueCents: number;
  };
  pricingSettings: {
    general_practitioner_fee_cents: number;
    updated_at: string | null;
  };
  subscriptionPlans: Array<{
    id: string;
    slug: string;
    name: string;
    description: string;
    price_cents: number;
    interval: 'monthly' | 'annual';
    discount_percent: number;
    benefits: string[];
    active: boolean;
    partner_listing_id: string | null;
    partner_name: string | null;
  }>;
  tutors: Array<{
    id: string;
    display_name: string;
    email: string | null;
    phone: string | null;
    document_type?: 'cpf' | 'cnpj' | null;
    document_number?: string | null;
    account_status?: 'active' | 'suspended' | 'blocked';
    status_reason?: string | null;
    role: UserRole;
    pets_count: number;
    created_at: string;
    referral_partner_id?: string | null;
    referral_partner_name?: string | null;
    referral_coupon_code?: string | null;
    referral_source?: string | null;
  }>;
  veterinarians: Array<{
    user_id: string;
    organization_id: string;
    organization_name: string;
    display_name: string;
    email: string | null;
    phone: string | null;
    document_type?: 'cpf' | 'cnpj' | null;
    document_number?: string | null;
    account_status?: 'active' | 'suspended' | 'blocked';
    status_reason?: string | null;
    registration_number: string;
    registration_region: string;
    specialty: string | null;
    status: 'pending' | 'approved' | 'suspended';
    consultation_fee_cents: number;
    is_general_practitioner?: boolean;
    is_online_now: boolean;
    appointments_count: number;
  }>;
  pets: AdminOverviewPet[];
  partners: Array<{
    id: string;
    organization_id: string;
    organization_name: string;
    kind: 'pet_shop' | 'pharmacy';
    trade_name: string;
    city: string;
    state: string;
    coupon_code: string;
    discount_percent: number;
    active: boolean;
    created_at: string;
    owner_user_id?: string | null;
    owner_display_name?: string | null;
    owner_email?: string | null;
    owner_account_status?: 'active' | 'suspended' | 'blocked';
    referred_tutors_count?: number;
    referred_tutors?: Array<{
      tutor_id: string;
      display_name: string;
      email: string | null;
      coupon_code: string;
      created_at: string;
    }>;
  }>;
  adCampaigns: Array<{
    id: string;
    organization_id: string;
    organization_name: string;
    title: string;
    placement: string;
    budget_cents: number;
    status: 'draft' | 'active' | 'paused' | 'ended';
    starts_on: string;
    clicks_count: number;
  }>;
  paymentOrders: Array<{
    id: string;
    user_name: string;
    kind: string;
    description: string;
    net_amount_cents: number;
    method: string;
    status: string;
    external_reference: string | null;
    paid_at: string | null;
    created_at: string;
  }>;
  commissions: Array<{
    id: string;
    reference: string;
    tutor_name: string;
    pet_name: string;
    origin: string;
    gross_amount_cents: number;
    net_amount_cents: number;
    status: string;
    occurred_at: string;
  }>;
  teleconsultations: Array<{
    id: string;
    appointment_id: string;
    room_code: string;
    status: string;
    tutor_name: string;
    veterinarian_name: string;
    created_at: string;
  }>;
}

export async function buscarVisaoGeralAdmin(): Promise<AdminOverviewPayload> {
  const response = await fetch('/api/admin/overview', {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = (await response.json().catch(() => null)) as
    | (AdminOverviewPayload & { error?: string })
    | null;
  if (!response.ok || !payload?.summary) {
    throw new Error(
      payload?.error || 'Não foi possível carregar a visão geral administrativa.',
    );
  }
  return payload;
}

export async function alternarStatusParceiroAdmin(input: {
  partnerId: string;
  active: boolean;
}) {
  const response = await fetch('/api/admin/actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'toggle_partner_listing',
      payload: input,
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new Error(payload.error || 'Não foi possível atualizar o parceiro.');
  }
}

export async function alternarStatusCampanhaAdmin(input: {
  campaignId: string;
  status: 'active' | 'paused';
}) {
  const response = await fetch('/api/admin/actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'toggle_ad_campaign',
      payload: input,
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new Error(payload.error || 'Não foi possível atualizar a campanha.');
  }
}

export async function atualizarStatusVeterinarioAdmin(input: {
  organizationId: string;
  userId: string;
  status: 'approved' | 'pending' | 'suspended';
}) {
  const response = await fetch('/api/admin/actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'toggle_vet_status',
      payload: input,
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new Error(
      payload.error || 'Não foi possível atualizar o status do veterinário.',
    );
  }
}

export async function atualizarValorClinicoGeralAdmin(feeCents: number) {
  const response = await fetch('/api/admin/actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'update_gp_fee',
      payload: { feeCents },
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new Error(
      payload.error || 'Não foi possível atualizar o valor oficial de Clínico Geral.',
    );
  }
}

export async function definirCategoriaPrecoVetAdmin(input: {
  organizationId: string;
  userId: string;
  isGeneralPractitioner: boolean;
}) {
  const response = await fetch('/api/admin/actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'set_vet_pricing_tier',
      payload: input,
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new Error(
      payload.error ||
        'Não foi possível atualizar a regra de precificação deste veterinário.',
    );
  }
}

export async function criarPlanoAssinaturaAdmin(input: {
  name: string;
  description: string;
  priceCents: number;
  interval: 'monthly' | 'annual';
  discountPercent: number;
  benefits: string[];
  partnerListingId?: string | null;
  active?: boolean;
}) {
  const response = await fetch('/api/admin/actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'create_subscription_plan',
      payload: input,
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new Error(
      payload.error || 'Não foi possível criar o plano de assinatura.',
    );
  }
}

export async function atualizarPlanoAssinaturaAdmin(input: {
  planId: string;
  name?: string;
  description?: string;
  priceCents?: number;
  interval?: 'monthly' | 'annual';
  discountPercent?: number;
  benefits?: string[];
  partnerListingId?: string | null;
  active?: boolean;
}) {
  const response = await fetch('/api/admin/actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'update_subscription_plan',
      payload: input,
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new Error(
      payload.error || 'Não foi possível atualizar o plano de assinatura.',
    );
  }
}

export async function atualizarStatusContaUsuarioAdmin(input: {
  userId: string;
  accountStatus: 'active' | 'suspended' | 'blocked';
  reason?: string | null;
}) {
  const response = await fetch('/api/admin/actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'set_user_status',
      payload: input,
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new Error(
      payload.error || 'Não foi possível atualizar o status desta conta.',
    );
  }
}

export async function editarCadastroUsuarioAdmin(input: {
  userId: string;
  displayName: string;
  email?: string | null;
  phone?: string | null;
  role?: UserRole;
  documentType?: 'cpf' | 'cnpj' | null;
  documentNumber?: string | null;
  crmvNumber?: string | null;
  crmvRegion?: string | null;
  specialty?: string | null;
}) {
  const response = await fetch('/api/admin/actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'update_user_profile',
      payload: input,
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new Error(
      payload.error || 'Não foi possível salvar a edição do cadastro.',
    );
  }
}

export async function excluirUsuarioAdmin(userId: string): Promise<{
  mode: 'hard_deleted' | 'anonymized';
}> {
  const response = await fetch('/api/admin/actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'delete_user',
      payload: { userId },
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    deleted?: { mode: 'hard_deleted' | 'anonymized' };
  };
  if (!response.ok || !payload.deleted) {
    throw new Error(
      payload.error || 'Não foi possível excluir esta conta.',
    );
  }
  return { mode: payload.deleted.mode };
}


