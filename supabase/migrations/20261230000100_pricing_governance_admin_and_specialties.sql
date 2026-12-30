-- Migration 20: Governança de Preços (Clínico Geral definido pelo Admin Master,
-- demais especialidades definidas pelo próprio Veterinário) e Planos de Parceiros
-- precificados pelo Admin Master para pagamento pelo Tutor.

-- ============================================================================
-- 1. CONFIGURAÇÃO GLOBAL DE PREÇO DE CLÍNICO GERAL (CONTROLADA PELO ADMIN)
-- ============================================================================

create table if not exists public.platform_pricing_settings (
  id integer primary key default 1 check (id = 1),
  general_practitioner_fee_cents integer not null default 14900
    check (general_practitioner_fee_cents between 1000 and 500000),
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists set_platform_pricing_settings_updated_at on public.platform_pricing_settings;
create trigger set_platform_pricing_settings_updated_at
  before update on public.platform_pricing_settings
  for each row execute function public.set_updated_at();

insert into public.platform_pricing_settings (id, general_practitioner_fee_cents)
values (1, 14900)
on conflict (id) do nothing;

alter table public.platform_pricing_settings enable row level security;

revoke all on table public.platform_pricing_settings from public, anon, authenticated;
grant select on table public.platform_pricing_settings to anon, authenticated;
grant insert, update on table public.platform_pricing_settings to authenticated;

drop policy if exists "Anyone can view platform pricing settings" on public.platform_pricing_settings;
create policy "Anyone can view platform pricing settings"
  on public.platform_pricing_settings for select to anon, authenticated
  using (true);

drop policy if exists "Admins manage platform pricing settings" on public.platform_pricing_settings;
create policy "Admins manage platform pricing settings"
  on public.platform_pricing_settings for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ============================================================================
-- 2. CLASSIFICAÇÃO CLÍNICO GERAL VS ESPECIALIDADE EM VETERINARIAN_PROFILES
-- ============================================================================

alter table public.veterinarian_profiles
  add column if not exists is_general_practitioner boolean not null default true;

update public.veterinarian_profiles
set is_general_practitioner = (
  specialty is null
  or btrim(specialty) = ''
  or lower(btrim(specialty)) like 'clínica geral%'
  or lower(btrim(specialty)) like 'clinica geral%'
  or lower(btrim(specialty)) like 'clínico geral%'
  or lower(btrim(specialty)) like 'clinico geral%'
);

update public.veterinarian_profiles vp
set consultation_fee_cents = (
  select pps.general_practitioner_fee_cents
  from public.platform_pricing_settings pps
  where pps.id = 1
)
where vp.is_general_practitioner = true;

-- ============================================================================
-- 3. VÍNCULO OPCIONAL DE PLANOS A PET SHOPS / PARCEIROS EM SUBSCRIPTION_PLANS
-- ============================================================================

alter table public.subscription_plans
  add column if not exists partner_listing_id uuid references public.partner_listings(id) on delete set null;

create index if not exists idx_subscription_plans_partner_listing
  on public.subscription_plans (partner_listing_id);

-- ============================================================================
-- 4. RPCS DE GOVERNANÇA DE PREÇOS E ATUALIZAÇÃO DE PERFIL / APROVAÇÃO
-- ============================================================================

create or replace function public.admin_update_general_practitioner_fee(
  target_fee_cents integer
)
returns public.platform_pricing_settings
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  saved_row public.platform_pricing_settings;
begin
  if actor_id is null or not public.is_admin() then
    raise exception 'Acesso restrito ao Administrador Master.' using errcode = '42501';
  end if;

  if target_fee_cents is null or target_fee_cents < 1000 or target_fee_cents > 500000 then
    raise exception 'Valor de Clínico Geral deve estar entre R$ 10,00 e R$ 5.000,00.'
      using errcode = '22023';
  end if;

  insert into public.platform_pricing_settings (id, general_practitioner_fee_cents, updated_by, updated_at)
  values (1, target_fee_cents, actor_id, now())
  on conflict (id) do update
  set general_practitioner_fee_cents = excluded.general_practitioner_fee_cents,
      updated_by = actor_id,
      updated_at = now()
  returning * into saved_row;

  update public.veterinarian_profiles
  set consultation_fee_cents = target_fee_cents,
      updated_at = now()
  where is_general_practitioner = true;

  return saved_row;
end;
$$;

revoke all on function public.admin_update_general_practitioner_fee(integer) from public, anon;
grant execute on function public.admin_update_general_practitioner_fee(integer) to authenticated;

create or replace function public.admin_set_vet_pricing_tier(
  target_organization uuid,
  target_user uuid,
  target_is_general boolean
)
returns public.veterinarian_profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  gp_fee integer := 14900;
  updated_row public.veterinarian_profiles;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Acesso restrito ao Administrador Master.' using errcode = '42501';
  end if;

  select general_practitioner_fee_cents
  into gp_fee
  from public.platform_pricing_settings
  where id = 1;
  gp_fee := coalesce(gp_fee, 14900);

  update public.veterinarian_profiles
  set is_general_practitioner = coalesce(target_is_general, true),
      consultation_fee_cents = case
        when coalesce(target_is_general, true) then gp_fee
        else consultation_fee_cents
      end,
      updated_at = now()
  where organization_id = target_organization
    and user_id = target_user
  returning * into updated_row;

  if not found then
    raise exception 'Perfil veterinário não encontrado.' using errcode = 'P0002';
  end if;

  return updated_row;
end;
$$;

revoke all on function public.admin_set_vet_pricing_tier(uuid, uuid, boolean) from public, anon;
grant execute on function public.admin_set_vet_pricing_tier(uuid, uuid, boolean) to authenticated;

create or replace function public.update_my_vet_profile(
  target_consultation_fee_cents integer,
  target_bio text default null,
  target_is_online_now boolean default null,
  target_avatar_path text default null
)
returns public.veterinarian_profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  clean_avatar text := nullif(btrim(coalesce(target_avatar_path, '')), '');
  current_vet public.veterinarian_profiles;
  gp_fee integer := 14900;
  effective_fee integer;
  updated_row public.veterinarian_profiles;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  select * into current_vet
  from public.veterinarian_profiles
  where user_id = actor_id
    and status = 'approved'
  limit 1;

  if not found then
    raise exception 'Perfil veterinário aprovado não encontrado para sua conta.'
      using errcode = 'P0002';
  end if;

  if target_bio is not null and char_length(target_bio) > 600 then
    raise exception 'Biografia deve ter no máximo 600 caracteres.'
      using errcode = '22023';
  end if;

  if clean_avatar is not null and (char_length(clean_avatar) not between 5 and 300 or position('..' in clean_avatar) > 0) then
    raise exception 'Caminho da foto profissional inválido.' using errcode = '22023';
  end if;

  if current_vet.is_general_practitioner then
    select general_practitioner_fee_cents
    into gp_fee
    from public.platform_pricing_settings
    where id = 1;
    effective_fee := coalesce(gp_fee, current_vet.consultation_fee_cents, 14900);
  else
    if target_consultation_fee_cents is null
       or target_consultation_fee_cents < 1000
       or target_consultation_fee_cents > 500000 then
      raise exception 'Valor de consulta deve estar entre R$ 10,00 e R$ 5.000,00.'
        using errcode = '22023';
    end if;
    effective_fee := target_consultation_fee_cents;
  end if;

  update public.veterinarian_profiles
  set consultation_fee_cents = effective_fee,
      bio = nullif(btrim(target_bio), ''),
      is_online_now = coalesce(target_is_online_now, is_online_now),
      avatar_path = coalesce(clean_avatar, avatar_path),
      updated_at = now()
  where user_id = actor_id
    and status = 'approved'
  returning * into updated_row;

  if clean_avatar is not null then
    update public.profiles
    set avatar_path = clean_avatar,
        updated_at = now()
    where id = actor_id;
  end if;

  return updated_row;
end;
$$;

revoke all on function public.update_my_vet_profile(integer, text, boolean, text) from public, anon;
grant execute on function public.update_my_vet_profile(integer, text, boolean, text) to authenticated;

create or replace function public.review_role_application(
  target_application uuid,
  approve boolean,
  target_notes text default null
)
returns public.role_applications
language plpgsql
security definer
set search_path = ''
as $$
declare
  reviewer_id uuid := auth.uid();
  app public.role_applications;
  updated_app public.role_applications;
  new_org_id uuid;
  gen_coupon text;
  gp_fee integer := 14900;
  v_is_gp boolean := true;
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito ao administrador global.' using errcode = '42501';
  end if;

  select * into app from public.role_applications where id = target_application for update;
  if not found then
    raise exception 'Solicitação não encontrada.' using errcode = 'P0002';
  end if;

  if app.status <> 'pending' then
    raise exception 'Esta solicitação já foi avaliada.' using errcode = '55000';
  end if;

  update public.role_applications
  set status = case when approve then 'approved' else 'rejected' end,
      reviewer_notes = nullif(btrim(target_notes), ''),
      reviewed_by = reviewer_id,
      reviewed_at = now(),
      updated_at = now()
  where id = target_application
  returning * into updated_app;

  if approve then
    update public.profiles
    set role = case when role = 'admin' then 'admin'::public.user_role else app.requested_role::public.user_role end,
        avatar_path = coalesce(app.avatar_path, avatar_path),
        updated_at = now()
    where id = app.user_id;

    insert into public.organizations (name, created_by)
    values (left(btrim(app.organization_name), 120), app.user_id)
    returning id into new_org_id;

    insert into public.organization_memberships (organization_id, user_id, role)
    values (
      new_org_id,
      app.user_id,
      case when app.requested_role = 'partner' then 'owner'::public.organization_role else 'veterinarian'::public.organization_role end
    )
    on conflict (organization_id, user_id) do update
    set role = excluded.role;

    if app.requested_role = 'veterinarian' then
      select general_practitioner_fee_cents
      into gp_fee
      from public.platform_pricing_settings
      where id = 1;
      gp_fee := coalesce(gp_fee, 14900);

      v_is_gp := (
        app.specialty is null
        or btrim(app.specialty) = ''
        or lower(btrim(app.specialty)) like 'clínica geral%'
        or lower(btrim(app.specialty)) like 'clinica geral%'
        or lower(btrim(app.specialty)) like 'clínico geral%'
        or lower(btrim(app.specialty)) like 'clinico geral%'
      );

      insert into public.veterinarian_profiles (
        user_id,
        organization_id,
        registration_number,
        registration_region,
        specialty,
        avatar_path,
        status,
        is_general_practitioner,
        consultation_fee_cents
      )
      values (
        app.user_id,
        new_org_id,
        app.document_id,
        coalesce(app.registration_region, 'SP'),
        app.specialty,
        app.avatar_path,
        'approved',
        v_is_gp,
        gp_fee
      )
      on conflict (organization_id, user_id) do update
      set registration_number = excluded.registration_number,
          registration_region = excluded.registration_region,
          specialty = excluded.specialty,
          avatar_path = coalesce(excluded.avatar_path, public.veterinarian_profiles.avatar_path),
          status = 'approved',
          is_general_practitioner = excluded.is_general_practitioner,
          consultation_fee_cents = case
            when excluded.is_general_practitioner then gp_fee
            else public.veterinarian_profiles.consultation_fee_cents
          end;
    else
      gen_coupon := 'PARC' || upper(substr(replace(new_org_id::text, '-', ''), 1, 5));
      insert into public.partner_listings (
        organization_id,
        kind,
        trade_name,
        city,
        state,
        coupon_code,
        discount_percent,
        active
      )
      values (
        new_org_id,
        'pet_shop',
        left(btrim(app.organization_name), 120),
        coalesce(app.city, 'São Paulo'),
        coalesce(app.state, 'SP'),
        gen_coupon,
        15,
        true
      );
    end if;
  end if;

  return updated_app;
end;
$$;

revoke all on function public.review_role_application(uuid, boolean, text) from public, anon;
grant execute on function public.review_role_application(uuid, boolean, text) to authenticated;

drop function if exists public.get_public_veterinarians();
create function public.get_public_veterinarians()
returns table (
  user_id uuid,
  organization_id uuid,
  organization_name text,
  display_name text,
  registration_number text,
  registration_region text,
  specialty text,
  consultation_fee_cents integer,
  bio text,
  is_online_now boolean,
  open_slots_count bigint,
  avatar_path text,
  is_general_practitioner boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    vp.user_id,
    vp.organization_id,
    o.name as organization_name,
    coalesce(nullif(btrim(p.display_name), ''), 'Médico-Veterinário') as display_name,
    vp.registration_number,
    vp.registration_region,
    vp.specialty,
    vp.consultation_fee_cents,
    vp.bio,
    vp.is_online_now,
    (
      select count(*)
      from public.professional_availability pa
      where pa.veterinarian_id = vp.user_id
        and pa.organization_id = vp.organization_id
        and pa.is_available = true
        and pa.is_blocked = false
        and pa.starts_at > now()
    ) as open_slots_count,
    coalesce(vp.avatar_path, p.avatar_path) as avatar_path,
    vp.is_general_practitioner
  from public.veterinarian_profiles vp
  join public.profiles p on p.id = vp.user_id
  join public.organizations o on o.id = vp.organization_id
  where vp.status = 'approved'
  order by vp.is_online_now desc, open_slots_count desc, p.display_name asc;
$$;

revoke all on function public.get_public_veterinarians() from public;
grant execute on function public.get_public_veterinarians() to anon, authenticated;

notify pgrst, 'reload schema';
