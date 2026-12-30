-- Migration 18: Endurecimento de produção para Storage (políticas UPDATE para upsert)
-- e proteção LGPD para dados biométricos sensíveis (Art. 5º, II; Art. 11, I; Art. 18, VI).

-- ============================================================================
-- 1. POLÍTICA UPDATE EM STORAGE.OBJECTS (NECESSÁRIA PARA UPSERT/SUBSTITUIÇÃO)
-- ============================================================================

drop policy if exists "Authorized users can update DrVet storage objects" on storage.objects;
create policy "Authorized users can update DrVet storage objects"
  on storage.objects for update to authenticated
  using (
    bucket_id in ('pet-avatars', 'exam-reports', 'clinical-attachments')
    and (
      public.is_admin()
      or (
        bucket_id = 'pet-avatars'
        and (storage.foldername(name))[1] = (select auth.uid()::text)
      )
      or (
        bucket_id = 'exam-reports'
        and exists (
          select 1
          from public.pets p
          where p.id::text = (storage.foldername(name))[1]
            and (
              p.owner_id = (select auth.uid())
              or public.can_access_pet_as_professional(p.id)
            )
        )
      )
      or (
        bucket_id = 'clinical-attachments'
        and exists (
          select 1
          from public.pets p
          where p.id::text = (storage.foldername(name))[1]
            and public.can_access_pet_as_professional(p.id)
        )
      )
    )
  )
  with check (
    bucket_id in ('pet-avatars', 'exam-reports', 'clinical-attachments')
    and (
      public.is_admin()
      or (
        bucket_id = 'pet-avatars'
        and (storage.foldername(name))[1] = (select auth.uid()::text)
      )
      or (
        bucket_id = 'exam-reports'
        and exists (
          select 1
          from public.pets p
          where p.id::text = (storage.foldername(name))[1]
            and (
              p.owner_id = (select auth.uid())
              or public.can_access_pet_as_professional(p.id)
            )
        )
      )
      or (
        bucket_id = 'clinical-attachments'
        and exists (
          select 1
          from public.pets p
          where p.id::text = (storage.foldername(name))[1]
            and public.can_access_pet_as_professional(p.id)
        )
      )
    )
  );

-- ============================================================================
-- 2. PROTEÇÃO LGPD DE BIOMETRIA FACIAL (CONSENTIMENTO EXPLÍCITO + ISOLAMENTO + EXCLUSÃO REAL)
-- ============================================================================

alter table public.facial_biometrics
  add column if not exists consent_accepted_at timestamptz,
  add column if not exists consent_version text not null default 'v1-lgpd-biometria-2026';

-- Impedir que administradores ou terceiros leiam o descriptor_vector de outros usuários.
drop policy if exists "Users and admins read own facial biometrics" on public.facial_biometrics;
drop policy if exists "Users read own facial biometrics" on public.facial_biometrics;
create policy "Users read own facial biometrics"
  on public.facial_biometrics for select to authenticated
  using (user_id = (select auth.uid()));

-- Substituir enroll_facial_biometrics exigindo consentimento explícito LGPD.
drop function if exists public.enroll_facial_biometrics(text, jsonb, numeric, text);
create or replace function public.enroll_facial_biometrics(
  target_template_hash text,
  target_descriptor_vector jsonb,
  target_liveness_score numeric,
  target_device_label text default null,
  target_consent_accepted boolean default false,
  target_consent_version text default 'v1-lgpd-biometria-2026'
)
returns public.facial_biometrics
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  now_ts timestamptz := now();
  clean_hash text := lower(btrim(coalesce(target_template_hash, '')));
  clean_device text := nullif(left(btrim(coalesce(target_device_label, '')), 160), '');
  clean_consent_version text := coalesce(nullif(left(btrim(coalesce(target_consent_version, '')), 64), ''), 'v1-lgpd-biometria-2026');
  saved_row public.facial_biometrics;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  if coalesce(target_consent_accepted, false) is not true then
    raise exception 'É obrigatório aceitar o termo de consentimento LGPD para cadastro biométrico.' using errcode = '22023';
  end if;

  if clean_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'Assinatura biométrica inválida.' using errcode = '22023';
  end if;

  if target_descriptor_vector is null
     or jsonb_typeof(target_descriptor_vector) <> 'array'
     or jsonb_array_length(target_descriptor_vector) not between 32 and 256 then
    raise exception 'Descritor facial inválido.' using errcode = '22023';
  end if;

  if target_liveness_score is null or target_liveness_score < 0.55 or target_liveness_score > 1 then
    raise exception 'Prova de vida (liveness) insuficiente para cadastrar biometria.' using errcode = '22023';
  end if;

  insert into public.facial_biometrics (
    user_id,
    status,
    algorithm,
    template_hash,
    descriptor_vector,
    liveness_score,
    device_label,
    consent_accepted_at,
    consent_version,
    enrolled_at,
    last_verified_at
  )
  values (
    actor_id,
    'active',
    'drvet-face-descriptor-v1',
    clean_hash,
    target_descriptor_vector,
    round(target_liveness_score::numeric, 4),
    clean_device,
    now_ts,
    clean_consent_version,
    now_ts,
    now_ts
  )
  on conflict (user_id) do update
  set status = 'active',
      algorithm = 'drvet-face-descriptor-v1',
      template_hash = excluded.template_hash,
      descriptor_vector = excluded.descriptor_vector,
      liveness_score = excluded.liveness_score,
      device_label = excluded.device_label,
      consent_accepted_at = now_ts,
      consent_version = clean_consent_version,
      enrolled_at = now_ts,
      last_verified_at = now_ts,
      updated_at = now_ts
  returning * into saved_row;

  insert into public.facial_biometric_verifications (
    user_id,
    biometric_id,
    event_type,
    similarity_score,
    liveness_score,
    matched,
    device_label
  )
  values (
    actor_id,
    saved_row.id,
    'enroll',
    1.0000,
    round(target_liveness_score::numeric, 4),
    true,
    clean_device
  );

  return saved_row;
end;
$$;

revoke all on function public.enroll_facial_biometrics(text, jsonb, numeric, text, boolean, text) from public, anon;
grant execute on function public.enroll_facial_biometrics(text, jsonb, numeric, text, boolean, text) to authenticated;

-- Revogação LGPD (Art. 18, VI): elimina fisicamente o descriptor_vector mantendo apenas trilha de auditoria.
create or replace function public.revoke_facial_biometrics()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  bio_id uuid;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  select id into bio_id
  from public.facial_biometrics
  where user_id = actor_id;

  if found then
    insert into public.facial_biometric_verifications (
      user_id,
      biometric_id,
      event_type,
      matched
    )
    values (
      actor_id,
      null,
      'revoke',
      false
    );

    delete from public.facial_biometrics
    where id = bio_id;
  end if;
end;
$$;

revoke all on function public.revoke_facial_biometrics() from public, anon;
grant execute on function public.revoke_facial_biometrics() to authenticated;

notify pgrst, 'reload schema';
