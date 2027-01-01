import { NextResponse, type NextRequest } from 'next/server';
import { isMasterAdminAccount } from '@/lib/auth/master-admin';
import { logAuditEvent } from '@/lib/logging/audit';
import { persistServerAuditLog } from '@/lib/notifications/outbox';
import {
  applyRateLimitHeadersToResponse,
  requireProtectedApiContext,
} from '@/lib/security/api-guard';
import { supabaseErrorResponse } from '@/lib/supabase/api-error';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const ctx = await requireProtectedApiContext(request, {
    routeKey: 'api:admin:overview',
    limit: 60,
    windowMs: 60_000,
  });
  if (!ctx.ok) return ctx.response;
  const { supabase, user: authUser, rateLimit, requestId } = ctx;

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', authUser.id)
    .maybeSingle();

  if (profileError) {
    return applyRateLimitHeadersToResponse(
      supabaseErrorResponse(
        profileError,
        'Não foi possível validar suas permissões administrativas.',
        500,
      ),
      rateLimit,
    );
  }

  if (!isMasterAdminAccount(profile?.role, authUser.email)) {
    const deniedAudit = {
      event: 'admin.overview_denied',
      resource: 'admin_overview',
      action: 'read',
      outcome: 'denied' as const,
      actorId: authUser.id,
      statusCode: 403,
      requestId,
    };
    logAuditEvent(deniedAudit);
    await persistServerAuditLog(deniedAudit);
    return applyRateLimitHeadersToResponse(
      NextResponse.json(
        { error: 'Acesso restrito ao Administrador Master.' },
        { status: 403 },
      ),
      rateLimit,
    );
  }

  const [
    profilesRes,
    organizationsRes,
    vetsRes,
    petsRes,
    appointmentsRes,
    clinicalRes,
    vaccinationsRes,
    examsRes,
    prescriptionsRes,
    subscriptionsRes,
    plansRes,
    partnersRes,
    adsRes,
    paymentsRes,
    commissionsRes,
    teleconsultationsRes,
    pricingRes,
    attributionsRes,
  ] = await Promise.all([
    supabase
      .from('profiles')
      .select(
        'id, display_name, email, phone, role, avatar_path, document_type, document_number, account_status, status_reason, status_updated_at, created_at, updated_at',
      )
      .order('created_at', { ascending: false })
      .limit(300),
    supabase
      .from('organizations')
      .select('id, name, created_by, created_at')
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('veterinarian_profiles')
      .select(
        'user_id, organization_id, registration_number, registration_region, specialty, status, consultation_fee_cents, is_general_practitioner, bio, is_online_now, avatar_path, created_at',
      )
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('pets')
      .select('id, owner_id, name, species, breed, birth_date, sex, notes, created_at')
      .order('created_at', { ascending: false })
      .limit(300),
    supabase
      .from('appointments')
      .select(
        'id, organization_id, pet_id, tutor_id, veterinarian_id, kind, status, reason, starts_at, ends_at',
      )
      .order('starts_at', { ascending: false })
      .limit(300),
    supabase
      .from('clinical_records')
      .select(
        'id, appointment_id, pet_id, veterinarian_id, subjective, objective, assessment, plan, vitals, status, finalized_at, updated_at',
      )
      .order('updated_at', { ascending: false })
      .limit(300),
    supabase
      .from('vaccination_records')
      .select(
        'id, appointment_id, pet_id, veterinarian_id, vaccine_name, administered_on, batch_number, manufacturer, next_due_on, notes',
      )
      .order('administered_on', { ascending: false })
      .limit(300),
    supabase
      .from('exam_orders')
      .select(
        'id, appointment_id, pet_id, veterinarian_id, modality, exam_name, clinical_indication, status, result_summary, laboratory_name, requested_at, resulted_at',
      )
      .order('requested_at', { ascending: false })
      .limit(300),
    supabase
      .from('prescription_drafts')
      .select(
        'id, appointment_id, pet_id, veterinarian_id, items, status, verification_code, issued_at, updated_at',
      )
      .order('updated_at', { ascending: false })
      .limit(300),
    supabase
      .from('pet_subscriptions')
      .select('id, plan_id, pet_id, owner_id, status, discount_percent, started_at, next_billing_at')
      .order('started_at', { ascending: false })
      .limit(200),
    supabase
      .from('subscription_plans')
      .select(
        'id, slug, name, description, price_cents, interval, discount_percent, benefits, active, partner_listing_id',
      )
      .order('price_cents', { ascending: true })
      .limit(100),
    supabase
      .from('partner_listings')
      .select(
        'id, organization_id, kind, trade_name, city, state, coupon_code, discount_percent, active, created_at',
      )
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('ad_campaigns')
      .select(
        'id, organization_id, title, placement, budget_cents, status, starts_on, clicks_count, created_at',
      )
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('payment_orders')
      .select(
        'id, user_id, organization_id, appointment_id, subscription_id, kind, description, amount_cents, discount_cents, net_amount_cents, method, status, external_reference, paid_at, created_at',
      )
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('commission_ledger')
      .select(
        'id, organization_id, veterinarian_id, reference, tutor_name, pet_name, origin, gross_amount_cents, net_amount_cents, status, occurred_at',
      )
      .order('occurred_at', { ascending: false })
      .limit(200),
    supabase
      .from('teleconsultation_sessions')
      .select(
        'id, appointment_id, pet_id, tutor_id, veterinarian_id, room_code, status, recording_consent, started_at, ended_at, created_at',
      )
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('platform_pricing_settings')
      .select('id, general_practitioner_fee_cents, updated_at')
      .eq('id', 1)
      .maybeSingle(),
    supabase
      .from('partner_attributions')
      .select(
        'id, tutor_id, partner_listing_id, organization_id, coupon_code, discount_percent, source, active, created_at, updated_at',
      )
      .eq('active', true)
      .order('updated_at', { ascending: false })
      .limit(500),
  ]);

  const profiles = profilesRes.data ?? [];
  const organizations = organizationsRes.data ?? [];
  const vetRows = vetsRes.data ?? [];
  const petRows = petsRes.data ?? [];
  const appointments = appointmentsRes.data ?? [];
  const clinicalRecords = clinicalRes.data ?? [];
  const vaccinations = vaccinationsRes.data ?? [];
  const exams = examsRes.data ?? [];
  const prescriptions = prescriptionsRes.data ?? [];
  const petSubscriptions = subscriptionsRes.data ?? [];
  const plans = plansRes.data ?? [];
  const partnerRows = partnersRes.data ?? [];
  const adRows = adsRes.data ?? [];
  const paymentOrders = paymentsRes.data ?? [];
  const commissions = commissionsRes.data ?? [];
  const teleconsultations = teleconsultationsRes.data ?? [];
  const attributions = attributionsRes.data ?? [];
  const pricingSettings = {
    general_practitioner_fee_cents:
      pricingRes.data?.general_practitioner_fee_cents ?? 14900,
    updated_at: pricingRes.data?.updated_at ?? null,
  };

  const profileById = new Map(profiles.map((p) => [p.id, p]));
  const orgById = new Map(organizations.map((o) => [o.id, o]));
  const planById = new Map(plans.map((pl) => [pl.id, pl]));
  const partnerById = new Map(partnerRows.map((partner) => [partner.id, partner]));
  const attributionByTutorId = new Map<
    string,
    (typeof attributions)[number]
  >();
  const referralsByPartnerId = new Map<
    string,
    Array<{
      tutor_id: string;
      display_name: string;
      email: string | null;
      coupon_code: string;
      created_at: string;
    }>
  >();
  for (const attr of attributions) {
    if (!attributionByTutorId.has(attr.tutor_id)) {
      attributionByTutorId.set(attr.tutor_id, attr);
    }
    if (attr.partner_listing_id) {
      const tutorProfile = profileById.get(attr.tutor_id);
      const list = referralsByPartnerId.get(attr.partner_listing_id) ?? [];
      list.push({
        tutor_id: attr.tutor_id,
        display_name:
          tutorProfile?.display_name || tutorProfile?.email || 'Tutor',
        email: tutorProfile?.email ?? null,
        coupon_code: attr.coupon_code,
        created_at: attr.created_at,
      });
      referralsByPartnerId.set(attr.partner_listing_id, list);
    }
  }

  const appointmentsCountByVet = new Map<string, number>();
  for (const apt of appointments) {
    appointmentsCountByVet.set(
      apt.veterinarian_id,
      (appointmentsCountByVet.get(apt.veterinarian_id) ?? 0) + 1,
    );
  }

  const petsCountByOwner = new Map<string, number>();
  for (const pet of petRows) {
    petsCountByOwner.set(pet.owner_id, (petsCountByOwner.get(pet.owner_id) ?? 0) + 1);
  }

  const veterinarians = vetRows.map((vet) => {
    const p = profileById.get(vet.user_id);
    const org = orgById.get(vet.organization_id);
    return {
      ...vet,
      display_name: p?.display_name || p?.email || 'Médico-Veterinário',
      email: p?.email ?? null,
      phone: p?.phone ?? null,
      document_type: p?.document_type ?? null,
      document_number: p?.document_number ?? null,
      account_status: p?.account_status ?? 'active',
      status_reason: p?.status_reason ?? null,
      organization_name: org?.name ?? 'Clínica',
      appointments_count: appointmentsCountByVet.get(vet.user_id) ?? 0,
    };
  });

  const tutors = profiles
    .filter((p) => p.role === 'tutor' || (petsCountByOwner.get(p.id) ?? 0) > 0)
    .map((tutor) => {
      const attr = attributionByTutorId.get(tutor.id);
      const linkedPartner = attr?.partner_listing_id
        ? partnerById.get(attr.partner_listing_id)
        : null;
      return {
        id: tutor.id,
        display_name: tutor.display_name || tutor.email || 'Tutor',
        email: tutor.email ?? null,
        phone: tutor.phone ?? null,
        document_type: tutor.document_type ?? null,
        document_number: tutor.document_number ?? null,
        account_status: tutor.account_status ?? 'active',
        status_reason: tutor.status_reason ?? null,
        role: tutor.role,
        pets_count: petsCountByOwner.get(tutor.id) ?? 0,
        created_at: tutor.created_at,
        referral_partner_id: attr?.partner_listing_id ?? null,
        referral_partner_name: linkedPartner
          ? `${linkedPartner.trade_name} (${linkedPartner.city}/${linkedPartner.state})`
          : attr
            ? `Cupom ${attr.coupon_code}`
            : null,
        referral_coupon_code: attr?.coupon_code ?? null,
        referral_source: attr?.source ?? null,
      };
    });

  const pets = petRows.map((pet) => {
    const owner = profileById.get(pet.owner_id);
    const petApts = appointments
      .filter((a) => a.pet_id === pet.id)
      .map((a) => ({
        ...a,
        veterinarian_name:
          profileById.get(a.veterinarian_id)?.display_name ||
          profileById.get(a.veterinarian_id)?.email ||
          'Veterinário',
      }));
    const petClinical = clinicalRecords
      .filter((c) => c.pet_id === pet.id)
      .map((c) => ({
        ...c,
        veterinarian_name:
          profileById.get(c.veterinarian_id)?.display_name || 'Veterinário',
      }));
    const petVaccines = vaccinations.filter((v) => v.pet_id === pet.id);
    const petExams = exams.filter((e) => e.pet_id === pet.id);
    const petPrescriptions = prescriptions.map((rx) => ({
      ...rx,
      items_count: Array.isArray(rx.items) ? rx.items.length : 0,
      veterinarian_name:
        profileById.get(rx.veterinarian_id)?.display_name || 'Veterinário',
    })).filter((rx) => rx.pet_id === pet.id);
    const petSubs = petSubscriptions
      .filter((s) => s.pet_id === pet.id)
      .map((s) => ({
        ...s,
        plan_name: planById.get(s.plan_id)?.name ?? 'Plano Clube DrVet',
      }));

    const ownerAttr = attributionByTutorId.get(pet.owner_id);
    const ownerPartner = ownerAttr?.partner_listing_id
      ? partnerById.get(ownerAttr.partner_listing_id)
      : null;

    return {
      ...pet,
      owner_name: owner?.display_name || owner?.email || 'Tutor',
      owner_email: owner?.email ?? null,
      owner_phone: owner?.phone ?? null,
      owner_referral_partner_name: ownerPartner
        ? `${ownerPartner.trade_name} (${ownerPartner.city}/${ownerPartner.state})`
        : ownerAttr
          ? `Cupom ${ownerAttr.coupon_code}`
          : null,
      owner_referral_coupon_code: ownerAttr?.coupon_code ?? null,
      appointments: petApts,
      clinical_records: petClinical,
      vaccinations: petVaccines,
      exams: petExams,
      prescriptions: petPrescriptions,
      subscriptions: petSubs,
    };
  });

  const partners = partnerRows.map((partner) => {
    const referredTutors = referralsByPartnerId.get(partner.id) ?? [];
    const org = orgById.get(partner.organization_id);
    const ownerProfile = org?.created_by ? profileById.get(org.created_by) : null;
    return {
      ...partner,
      organization_name: org?.name ?? partner.trade_name,
      owner_user_id: ownerProfile?.id ?? null,
      owner_display_name: ownerProfile?.display_name ?? null,
      owner_email: ownerProfile?.email ?? null,
      owner_account_status: ownerProfile?.account_status ?? 'active',
      referred_tutors_count: referredTutors.length,
      referred_tutors: referredTutors,
    };
  });

  const adCampaigns = adRows.map((ad) => ({
    ...ad,
    organization_name: orgById.get(ad.organization_id)?.name ?? 'Parceiro',
  }));

  const subscriptionPlans = plans.map((plan) => {
    const linkedPartner = plan.partner_listing_id
      ? partnerById.get(plan.partner_listing_id)
      : null;
    return {
      id: plan.id,
      slug: plan.slug,
      name: plan.name,
      description: plan.description,
      price_cents: plan.price_cents,
      interval: plan.interval,
      discount_percent: plan.discount_percent,
      benefits: Array.isArray(plan.benefits)
        ? plan.benefits.map((item) => String(item))
        : [],
      active: plan.active,
      partner_listing_id: plan.partner_listing_id ?? null,
      partner_name: linkedPartner
        ? `${linkedPartner.trade_name} (${linkedPartner.city}/${linkedPartner.state})`
        : null,
    };
  });

  const paidRevenueCents = paymentOrders
    .filter((o) => o.status === 'paid')
    .reduce((acc, o) => acc + (o.net_amount_cents ?? 0), 0);

  return applyRateLimitHeadersToResponse(
    NextResponse.json({
      summary: {
        totalUsers: profiles.length,
        totalTutors: tutors.length,
        totalVets: veterinarians.length,
        approvedVets: veterinarians.filter((v) => v.status === 'approved').length,
        pendingVets: veterinarians.filter((v) => v.status === 'pending').length,
        totalPets: pets.length,
        totalAppointments: appointments.length,
        totalClinicalRecords: clinicalRecords.length,
        totalVaccinations: vaccinations.length,
        totalExams: exams.length,
        totalPrescriptions: prescriptions.length,
        totalTeleconsultations: teleconsultations.length,
        totalPartners: partners.length,
        activePartners: partners.filter((p) => p.active).length,
        totalAdCampaigns: adCampaigns.length,
        activeAdCampaigns: adCampaigns.filter((a) => a.status === 'active').length,
        paidRevenueCents,
      },
      pricingSettings,
      subscriptionPlans,
      tutors,
      veterinarians,
      pets,
      partners,
      adCampaigns,
      organizations,
      paymentOrders: paymentOrders.slice(0, 50).map((order) => ({
        ...order,
        user_name:
          profileById.get(order.user_id)?.display_name ||
          profileById.get(order.user_id)?.email ||
          'Usuário',
      })),
      commissions: commissions.slice(0, 50),
      teleconsultations: teleconsultations.slice(0, 50).map((tc) => ({
        ...tc,
        tutor_name: profileById.get(tc.tutor_id)?.display_name || 'Tutor',
        veterinarian_name:
          profileById.get(tc.veterinarian_id)?.display_name || 'Veterinário',
      })),
    }),
    rateLimit,
  );
}
