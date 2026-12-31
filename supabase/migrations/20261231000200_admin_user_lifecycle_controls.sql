-- Migration #22: Status administrativo da conta (active, suspended, blocked) e RPCs de gestão completa de usuários
-- Idempotente para execução segura em bancos já provisionados.

alter table public.profiles
  add column if not exists account_status text not null default 'active',
  add column if not exists status_reason text,
  add column if not exists status_updated_at timestamptz;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_account_status_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_account_status_check
      check (account_status in ('active', 'suspended', 'blocked'));
  end if;
end $$;

create index if not exists idx_profiles_account_status
  on public.profiles (account_status);

create or replace function public.admin_set_user_account_status(
  target_user uuid,
  next_status text,
  target_reason text default null
)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  clean_status text := lower(btrim(coalesce(next_status, '')));
  clean_reason text := left(nullif(btrim(coalesce(target_reason, '')), ''), 300);
  updated_profile public.profiles;
begin
  if actor_id is null or not public.is_admin() then
    raise exception 'Acesso restrito ao Administrador Master.' using errcode = '42501';
  end if;

  if target_user = actor_id and clean_status <> 'active' then
    raise exception 'Não é permitido suspender ou bloquear sua própria conta administrativa.'
      using errcode = '22023';
  end if;

  if clean_status not in ('active', 'suspended', 'blocked') then
    raise exception 'Status inválido. Use active, suspended ou blocked.'
      using errcode = '22023';
  end if;

  update public.profiles
  set account_status = clean_status,
      status_reason = case when clean_status = 'active' then null else clean_reason end,
      status_updated_at = now(),
      updated_at = now()
  where id = target_user
  returning * into updated_profile;

  if not found then
    raise exception 'Usuário não encontrado.' using errcode = 'P0002';
  end if;

  if clean_status in ('suspended', 'blocked') then
    update public.veterinarian_profiles
    set status = 'suspended',
        is_online_now = false,
        updated_at = now()
    where user_id = target_user;

    update public.partner_listings pl
    set active = false,
        updated_at = now()
    where exists (
      select 1
      from public.organization_memberships m
      where m.organization_id = pl.organization_id
        and m.user_id = target_user
        and m.role in ('owner', 'admin')
    );

    delete from auth.sessions where user_id = target_user;
  else
    update public.veterinarian_profiles
    set status = 'approved',
        updated_at = now()
    where user_id = target_user
      and status = 'suspended';

    update public.partner_listings pl
    set active = true,
        updated_at = now()
    where exists (
      select 1
      from public.organization_memberships m
      where m.organization_id = pl.organization_id
        and m.user_id = target_user
        and m.role in ('owner', 'admin')
    );
  end if;

  return updated_profile;
end;
$$;

revoke all on function public.admin_set_user_account_status(uuid, text, text) from public, anon;
grant execute on function public.admin_set_user_account_status(uuid, text, text) to authenticated;

create or replace function public.admin_update_user_profile(
  target_user uuid,
  target_display_name text,
  target_email text default null,
  target_phone text default null,
  target_role public.user_role default null,
  target_document_type text default null,
  target_document_number text default null,
  target_crmv_number text default null,
  target_crmv_region text default null,
  target_specialty text default null
)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  clean_name text := left(btrim(coalesce(target_display_name, '')), 120);
  clean_email text := lower(nullif(btrim(coalesce(target_email, '')), ''));
  clean_phone text := left(nullif(btrim(coalesce(target_phone, '')), ''), 32);
  clean_doc_type text := lower(nullif(btrim(coalesce(target_document_type, '')), ''));
  clean_doc_digits text := regexp_replace(coalesce(target_document_number, ''), '[^0-9]', '', 'g');
  final_doc_type text := null;
  final_doc_number text := null;
  clean_crmv text := nullif(btrim(coalesce(target_crmv_number, '')), '');
  clean_region text := upper(nullif(btrim(coalesce(target_crmv_region, '')), ''));
  clean_specialty text := left(nullif(btrim(coalesce(target_specialty, '')), ''), 120);
  current_profile public.profiles;
  updated_profile public.profiles;
begin
  if actor_id is null or not public.is_admin() then
    raise exception 'Acesso restrito ao Administrador Master.' using errcode = '42501';
  end if;

  if char_length(clean_name) < 2 then
    raise exception 'Informe um nome válido (mínimo 2 caracteres).' using errcode = '22023';
  end if;

  select * into current_profile
  from public.profiles
  where id = target_user;

  if not found then
    raise exception 'Usuário não encontrado.' using errcode = 'P0002';
  end if;

  if target_user = actor_id and target_role is not null and target_role <> 'admin' then
    raise exception 'Não é permitido remover seu próprio acesso de Administrador Master.'
      using errcode = '22023';
  end if;

  if clean_doc_digits <> '' then
    if clean_doc_type = 'cpf' or (clean_doc_type is null and char_length(clean_doc_digits) = 11) then
      if char_length(clean_doc_digits) <> 11 then
        raise exception 'CPF deve conter exatamente 11 dígitos.' using errcode = '22023';
      end if;
      final_doc_type := 'cpf';
      final_doc_number := clean_doc_digits;
    elsif clean_doc_type = 'cnpj' or (clean_doc_type is null and char_length(clean_doc_digits) = 14) then
      if char_length(clean_doc_digits) <> 14 then
        raise exception 'CNPJ deve conter exatamente 14 dígitos.' using errcode = '22023';
      end if;
      final_doc_type := 'cnpj';
      final_doc_number := clean_doc_digits;
    else
      raise exception 'Documento inválido. Informe CPF (11 dígitos) ou CNPJ (14 dígitos).'
        using errcode = '22023';
    end if;

    if exists (
      select 1
      from public.profiles p
      where p.document_number = final_doc_number
        and p.id <> target_user
    ) then
      raise exception 'Este CPF/CNPJ já está vinculado a outro usuário.'
        using errcode = '23505';
    end if;
  end if;

  if clean_email is not null and clean_email <> coalesce(lower(current_profile.email), '') then
    if exists (
      select 1
      from auth.users u
      where lower(u.email) = clean_email
        and u.id <> target_user
    ) then
      raise exception 'Este e-mail já está em uso por outra conta.'
        using errcode = '23505';
    end if;

    update auth.users
    set email = clean_email,
        raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
          || jsonb_build_object('display_name', clean_name, 'email', clean_email),
        updated_at = now()
    where id = target_user;
  end if;

  update public.profiles
  set display_name = clean_name,
      email = coalesce(clean_email, public.profiles.email),
      phone = clean_phone,
      role = coalesce(target_role, public.profiles.role),
      document_type = case
        when target_document_number is null then public.profiles.document_type
        else final_doc_type
      end,
      document_number = case
        when target_document_number is null then public.profiles.document_number
        else final_doc_number
      end,
      updated_at = now()
  where id = target_user
  returning * into updated_profile;

  if clean_crmv is not null or clean_region is not null or target_specialty is not null then
    if clean_crmv is not null and clean_region is not null then
      if exists (
        select 1
        from public.veterinarian_profiles vp
        where upper(btrim(vp.registration_region)) = clean_region
          and regexp_replace(upper(btrim(vp.registration_number)), '[^0-9A-Z]', '', 'g')
              = regexp_replace(upper(clean_crmv), '[^0-9A-Z]', '', 'g')
          and vp.user_id <> target_user
      ) then
        raise exception 'Este CRMV/UF já está cadastrado para outro veterinário.'
          using errcode = '23505';
      end if;
    end if;

    update public.veterinarian_profiles
    set registration_number = coalesce(clean_crmv, registration_number),
        registration_region = coalesce(clean_region, registration_region),
        specialty = case
          when target_specialty is null then specialty
          else clean_specialty
        end,
        updated_at = now()
    where user_id = target_user;
  end if;

  return updated_profile;
end;
$$;

revoke all on function public.admin_update_user_profile(uuid, text, text, text, public.user_role, text, text, text, text, text) from public, anon;
grant execute on function public.admin_update_user_profile(uuid, text, text, text, public.user_role, text, text, text, text, text) to authenticated;

create or replace function public.admin_delete_user(
  target_user uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  has_clinical_or_financial_history boolean := false;
  anonymized_email text;
begin
  if actor_id is null or not public.is_admin() then
    raise exception 'Acesso restrito ao Administrador Master.' using errcode = '42501';
  end if;

  if target_user = actor_id then
    raise exception 'Não é permitido excluir sua própria conta de Administrador Master.'
      using errcode = '22023';
  end if;

  if not exists (select 1 from public.profiles where id = target_user) then
    raise exception 'Usuário não encontrado.' using errcode = 'P0002';
  end if;

  delete from auth.sessions where user_id = target_user;

  select (
    exists (select 1 from public.appointments where tutor_id = target_user or veterinarian_id = target_user)
    or exists (select 1 from public.clinical_records where veterinarian_id = target_user)
    or exists (select 1 from public.vaccination_records where veterinarian_id = target_user)
    or exists (select 1 from public.exam_orders where veterinarian_id = target_user)
    or exists (select 1 from public.prescription_drafts where veterinarian_id = target_user or updated_by = target_user)
    or exists (select 1 from public.commission_ledger where veterinarian_id = target_user)
    or exists (select 1 from public.anticipation_requests where veterinarian_id = target_user)
  )
  into has_clinical_or_financial_history;

  if not has_clinical_or_financial_history then
    update public.organizations
    set created_by = actor_id,
        updated_at = now()
    where created_by = target_user;

    delete from public.pets where owner_id = target_user;

    delete from auth.users where id = target_user;

    return jsonb_build_object(
      'mode', 'hard_deleted',
      'user_id', target_user
    );
  end if;

  anonymized_email := 'excluido-' || replace(target_user::text, '-', '') || '@deleted.drvet.local';

  update public.veterinarian_profiles
  set status = 'suspended',
      is_online_now = false,
      updated_at = now()
  where user_id = target_user;

  update public.partner_listings pl
  set active = false,
      updated_at = now()
  where exists (
    select 1
    from public.organization_memberships m
    where m.organization_id = pl.organization_id
      and m.user_id = target_user
      and m.role in ('owner', 'admin')
  );

  update public.profiles
  set display_name = 'Usuário excluído',
      email = anonymized_email,
      phone = null,
      document_type = null,
      document_number = null,
      account_status = 'blocked',
      status_reason = 'Conta excluída pelo Administrador Master (histórico clínico preservado).',
      status_updated_at = now(),
      updated_at = now()
  where id = target_user;

  update auth.users
  set email = anonymized_email,
      banned_until = '2999-12-31 00:00:00+00'::timestamptz,
      updated_at = now()
  where id = target_user;

  return jsonb_build_object(
    'mode', 'anonymized',
    'user_id', target_user
  );
end;
$$;

revoke all on function public.admin_delete_user(uuid) from public, anon;
grant execute on function public.admin_delete_user(uuid) to authenticated;
