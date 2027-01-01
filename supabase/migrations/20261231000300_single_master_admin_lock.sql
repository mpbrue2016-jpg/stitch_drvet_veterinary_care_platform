-- Migration #23: Trava de Administrador Master único (exclusivo Marco — mpbrue2016@gmail.com)
-- Idempotente para execução segura em bancos já provisionados.

update public.profiles
set role = 'tutor',
    updated_at = now()
where role = 'admin'
  and lower(coalesce(email, '')) <> 'mpbrue2016@gmail.com';

update public.profiles
set role = 'admin',
    account_status = 'active',
    status_reason = null,
    updated_at = now()
where lower(coalesce(email, '')) = 'mpbrue2016@gmail.com';

create unique index if not exists idx_profiles_single_master_admin
  on public.profiles ((role))
  where role = 'admin';

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles profile
    where profile.id = (select auth.uid())
      and profile.role = 'admin'
      and profile.account_status = 'active'
      and lower(coalesce(profile.email, '')) = 'mpbrue2016@gmail.com'
  );
$$;

create or replace function public.admin_update_user_role(
  target_user uuid,
  next_role public.user_role
)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_profile public.profiles;
  updated_profile public.profiles;
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito ao Administrador Master.' using errcode = '42501';
  end if;

  select * into target_profile
  from public.profiles
  where id = target_user;

  if not found then
    raise exception 'Usuário não encontrado.' using errcode = 'P0002';
  end if;

  if next_role = 'admin' and lower(coalesce(target_profile.email, '')) <> 'mpbrue2016@gmail.com' then
    raise exception 'A plataforma permite apenas um único Administrador Master exclusivo.'
      using errcode = '42501';
  end if;

  if lower(coalesce(target_profile.email, '')) = 'mpbrue2016@gmail.com' and next_role <> 'admin' then
    raise exception 'Não é permitido remover o acesso do Administrador Master principal.'
      using errcode = '22023';
  end if;

  update public.profiles
  set role = next_role,
      updated_at = now()
  where id = target_user
  returning * into updated_profile;

  return updated_profile;
end;
$$;

revoke all on function public.admin_update_user_role(uuid, public.user_role) from public, anon;
grant execute on function public.admin_update_user_role(uuid, public.user_role) to authenticated;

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

  if target_role = 'admin' and lower(coalesce(current_profile.email, '')) <> 'mpbrue2016@gmail.com' then
    raise exception 'A plataforma permite apenas um único Administrador Master exclusivo.'
      using errcode = '42501';
  end if;

  if lower(coalesce(current_profile.email, '')) = 'mpbrue2016@gmail.com'
     and target_role is not null
     and target_role <> 'admin' then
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
    if lower(coalesce(current_profile.email, '')) = 'mpbrue2016@gmail.com' then
      raise exception 'O e-mail do Administrador Master principal não pode ser alterado por esta tela.'
        using errcode = '42501';
    end if;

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
