-- Migration #21: CPF/CNPJ único em profiles, CRMV+UF único em veterinarian_profiles e login por documento/CRMV
-- Idempotente para execução segura em bancos já provisionados.

alter table public.profiles
  add column if not exists document_type text,
  add column if not exists document_number text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_document_type_number_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_document_type_number_check
      check (
        (document_type is null and document_number is null)
        or (document_type = 'cpf' and document_number ~ '^[0-9]{11}$')
        or (document_type = 'cnpj' and document_number ~ '^[0-9]{14}$')
      );
  end if;
end $$;

create unique index if not exists idx_profiles_document_number_unique
  on public.profiles (document_number)
  where document_number is not null;

create unique index if not exists idx_vet_profiles_crmv_unique
  on public.veterinarian_profiles (
    upper(btrim(registration_region)),
    regexp_replace(upper(btrim(registration_number)), '[^0-9A-Z]', '', 'g')
  );

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  raw_doc_type text := lower(btrim(coalesce(new.raw_user_meta_data ->> 'document_type', '')));
  raw_doc_digits text := regexp_replace(coalesce(new.raw_user_meta_data ->> 'document_number', ''), '[^0-9]', '', 'g');
  final_doc_type text := null;
  final_doc_number text := null;
  raw_phone text := left(nullif(btrim(coalesce(new.raw_user_meta_data ->> 'phone', '')), ''), 32);
begin
  if raw_doc_digits <> '' then
    if raw_doc_type = 'cpf' or (raw_doc_type = '' and char_length(raw_doc_digits) = 11) then
      if char_length(raw_doc_digits) <> 11 then
        raise exception 'CPF inválido. Informe 11 dígitos.' using errcode = '22023';
      end if;
      final_doc_type := 'cpf';
      final_doc_number := raw_doc_digits;
    elsif raw_doc_type = 'cnpj' or (raw_doc_type = '' and char_length(raw_doc_digits) = 14) then
      if char_length(raw_doc_digits) <> 14 then
        raise exception 'CNPJ inválido. Informe 14 dígitos.' using errcode = '22023';
      end if;
      final_doc_type := 'cnpj';
      final_doc_number := raw_doc_digits;
    end if;
  end if;

  if final_doc_number is not null and exists (
    select 1
    from public.profiles p
    where p.document_number = final_doc_number
      and p.id <> new.id
  ) then
    raise exception 'Já existe uma conta cadastrada com este CPF/CNPJ.'
      using errcode = '23505';
  end if;

  insert into public.profiles (
    id,
    display_name,
    email,
    phone,
    role,
    document_type,
    document_number
  )
  values (
    new.id,
    left(coalesce(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''), ''), 120),
    new.email,
    raw_phone,
    'tutor',
    final_doc_type,
    final_doc_number
  )
  on conflict (id) do update
  set email = coalesce(excluded.email, public.profiles.email),
      phone = coalesce(public.profiles.phone, excluded.phone),
      document_type = coalesce(public.profiles.document_type, excluded.document_type),
      document_number = coalesce(public.profiles.document_number, excluded.document_number),
      display_name = case
        when public.profiles.display_name = '' then excluded.display_name
        else public.profiles.display_name
      end;

  return new;
end;
$$;

create or replace function public.check_identity_availability(
  target_document_number text default null,
  target_crmv_number text default null,
  target_crmv_region text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_doc text := regexp_replace(coalesce(target_document_number, ''), '[^0-9]', '', 'g');
  clean_crmv text := regexp_replace(upper(btrim(coalesce(target_crmv_number, ''))), '[^0-9A-Z]', '', 'g');
  clean_region text := upper(btrim(coalesce(target_crmv_region, '')));
  actor_id uuid := auth.uid();
  doc_taken boolean := false;
  crmv_taken boolean := false;
begin
  if clean_doc <> '' then
    select exists (
      select 1
      from public.profiles p
      where p.document_number = clean_doc
        and (actor_id is null or p.id <> actor_id)
    ) or exists (
      select 1
      from public.role_applications ra
      where ra.requested_role = 'partner'
        and ra.status in ('pending', 'approved')
        and regexp_replace(coalesce(ra.document_id, ''), '[^0-9]', '', 'g') = clean_doc
        and (actor_id is null or ra.user_id <> actor_id)
    )
    into doc_taken;
  end if;

  if clean_crmv <> '' and clean_region ~ '^[A-Z]{2}$' then
    select exists (
      select 1
      from public.veterinarian_profiles vp
      where upper(btrim(vp.registration_region)) = clean_region
        and regexp_replace(upper(btrim(vp.registration_number)), '[^0-9A-Z]', '', 'g') = clean_crmv
        and (actor_id is null or vp.user_id <> actor_id)
    ) or exists (
      select 1
      from public.role_applications ra
      where ra.requested_role = 'veterinarian'
        and ra.status in ('pending', 'approved')
        and upper(btrim(coalesce(ra.registration_region, ''))) = clean_region
        and regexp_replace(upper(btrim(coalesce(ra.document_id, ''))), '[^0-9A-Z]', '', 'g') = clean_crmv
        and (actor_id is null or ra.user_id <> actor_id)
    )
    into crmv_taken;
  end if;

  return jsonb_build_object(
    'document_available', not doc_taken,
    'crmv_available', not crmv_taken
  );
end;
$$;

revoke all on function public.check_identity_availability(text, text, text) from public;
grant execute on function public.check_identity_availability(text, text, text) to anon, authenticated;

create or replace function public.resolve_login_email_by_identifier(
  target_kind text,
  target_value text,
  target_region text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_kind text := lower(btrim(coalesce(target_kind, '')));
  clean_digits text := regexp_replace(coalesce(target_value, ''), '[^0-9]', '', 'g');
  clean_crmv text := regexp_replace(upper(btrim(coalesce(target_value, ''))), '[^0-9A-Z]', '', 'g');
  clean_region text := upper(btrim(coalesce(target_region, '')));
  matched_email text := null;
begin
  if normalized_kind = 'cpf' and char_length(clean_digits) = 11 then
    select coalesce(p.email, u.email)
    into matched_email
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.document_number = clean_digits
      and p.document_type = 'cpf'
      and p.role <> 'admin'
    limit 1;
    return matched_email;
  end if;

  if normalized_kind = 'cnpj' and char_length(clean_digits) = 14 then
    select coalesce(p.email, u.email)
    into matched_email
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.document_number = clean_digits
      and p.document_type = 'cnpj'
      and p.role <> 'admin'
    limit 1;

    if matched_email is null then
      select coalesce(p.email, u.email)
      into matched_email
      from public.role_applications ra
      join public.profiles p on p.id = ra.user_id
      join auth.users u on u.id = p.id
      where ra.requested_role = 'partner'
        and ra.status in ('pending', 'approved')
        and regexp_replace(coalesce(ra.document_id, ''), '[^0-9]', '', 'g') = clean_digits
        and p.role <> 'admin'
      order by ra.created_at desc
      limit 1;
    end if;

    return matched_email;
  end if;

  if normalized_kind = 'crmv' and clean_crmv <> '' and clean_region ~ '^[A-Z]{2}$' then
    select coalesce(p.email, u.email)
    into matched_email
    from public.veterinarian_profiles vp
    join public.profiles p on p.id = vp.user_id
    join auth.users u on u.id = p.id
    where upper(btrim(vp.registration_region)) = clean_region
      and regexp_replace(upper(btrim(vp.registration_number)), '[^0-9A-Z]', '', 'g') = clean_crmv
      and p.role <> 'admin'
    order by vp.created_at desc
    limit 1;

    if matched_email is null then
      select coalesce(p.email, u.email)
      into matched_email
      from public.role_applications ra
      join public.profiles p on p.id = ra.user_id
      join auth.users u on u.id = p.id
      where ra.requested_role = 'veterinarian'
        and ra.status in ('pending', 'approved')
        and upper(btrim(coalesce(ra.registration_region, ''))) = clean_region
        and regexp_replace(upper(btrim(coalesce(ra.document_id, ''))), '[^0-9A-Z]', '', 'g') = clean_crmv
        and p.role <> 'admin'
      order by ra.created_at desc
      limit 1;
    end if;

    return matched_email;
  end if;

  return null;
end;
$$;

revoke all on function public.resolve_login_email_by_identifier(text, text, text) from public;
grant execute on function public.resolve_login_email_by_identifier(text, text, text) to anon, authenticated;

create or replace function public.update_my_profile_document(
  target_document_type text,
  target_document_number text
)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  clean_type text := lower(btrim(coalesce(target_document_type, '')));
  clean_digits text := regexp_replace(coalesce(target_document_number, ''), '[^0-9]', '', 'g');
  updated_profile public.profiles;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  if clean_type = 'cpf' then
    if char_length(clean_digits) <> 11 then
      raise exception 'CPF deve conter exatamente 11 dígitos.' using errcode = '22023';
    end if;
  elsif clean_type = 'cnpj' then
    if char_length(clean_digits) <> 14 then
      raise exception 'CNPJ deve conter exatamente 14 dígitos.' using errcode = '22023';
    end if;
  else
    raise exception 'Tipo de documento inválido (use cpf ou cnpj).' using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.profiles p
    where p.document_number = clean_digits
      and p.id <> actor_id
  ) then
    raise exception 'Este CPF/CNPJ já está vinculado a outra conta no DrVet.'
      using errcode = '23505';
  end if;

  update public.profiles
  set document_type = clean_type,
      document_number = clean_digits,
      updated_at = now()
  where id = actor_id
  returning * into updated_profile;

  if not found then
    raise exception 'Perfil não encontrado.' using errcode = 'P0002';
  end if;

  return updated_profile;
end;
$$;

revoke all on function public.update_my_profile_document(text, text) from public, anon;
grant execute on function public.update_my_profile_document(text, text) to authenticated;
