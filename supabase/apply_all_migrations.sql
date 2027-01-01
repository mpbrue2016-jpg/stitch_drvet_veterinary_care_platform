-- ============================================================================
-- MIGRATION: 20261112210000_initial_drvet_backend.sql
-- ============================================================================
create schema if not exists extensions;

set search_path = public, extensions;

create extension if not exists btree_gist with schema extensions;

create type public.organization_role as enum (
  'owner',
  'admin',
  'veterinarian',
  'staff',
  'billing'
);

create type public.professional_status as enum (
  'pending',
  'approved',
  'suspended'
);

create type public.appointment_kind as enum (
  'teleconsultation',
  'in_person'
);

create type public.appointment_status as enum (
  'pending',
  'confirmed',
  'cancelled',
  'completed'
);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 120),
  phone text check (phone is null or char_length(phone) <= 32),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 120),
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now()
);

create table public.organization_memberships (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role public.organization_role not null,
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);

create table public.veterinarian_profiles (
  user_id uuid not null references public.profiles (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  registration_number text not null,
  registration_region char(2) not null,
  specialty text check (specialty is null or char_length(specialty) <= 120),
  status public.professional_status not null default 'pending',
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id),
  unique (registration_region, registration_number)
);

create table public.pets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete restrict,
  name text not null check (char_length(name) between 1 and 100),
  species text not null check (char_length(species) between 1 and 60),
  breed text check (breed is null or char_length(breed) <= 100),
  birth_date date,
  sex text check (sex is null or sex in ('female', 'male', 'unknown')),
  notes text check (notes is null or char_length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.professional_availability (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  veterinarian_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  is_available boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (organization_id, veterinarian_id)
    references public.veterinarian_profiles (organization_id, user_id)
    on delete cascade,
  check (ends_at > starts_at),
  exclude using gist (
    veterinarian_id with =,
    tstzrange(starts_at, ends_at, '[)') with &&
  ) where (is_available)
);

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  availability_id uuid not null
    references public.professional_availability (id) on delete restrict,
  organization_id uuid not null,
  pet_id uuid not null references public.pets (id) on delete restrict,
  tutor_id uuid not null references public.profiles (id) on delete restrict,
  veterinarian_id uuid not null,
  kind public.appointment_kind not null,
  status public.appointment_status not null default 'pending',
  reason text check (reason is null or char_length(reason) <= 1000),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, veterinarian_id)
    references public.veterinarian_profiles (organization_id, user_id)
    on delete restrict,
  check (ends_at > starts_at),
  exclude using gist (
    veterinarian_id with =,
    tstzrange(starts_at, ends_at, '[)') with &&
  ) where (status in ('pending', 'confirmed'))
);

create index pets_owner_id_idx on public.pets (owner_id);
create index appointments_tutor_starts_idx
  on public.appointments (tutor_id, starts_at desc);
create index appointments_veterinarian_starts_idx
  on public.appointments (veterinarian_id, starts_at);
create index appointments_organization_starts_idx
  on public.appointments (organization_id, starts_at);
create index availability_start_idx
  on public.professional_availability (starts_at)
  where (is_available);

create function public.validate_availability_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1
  from public.veterinarian_profiles professional
  where professional.organization_id = new.organization_id
    and professional.user_id = new.veterinarian_id
  for update;

  if new.is_available and exists (
    select 1
    from public.appointments appointment
    where appointment.veterinarian_id = new.veterinarian_id
      and appointment.status in ('pending', 'confirmed')
      and tstzrange(appointment.starts_at, appointment.ends_at, '[)')
        && tstzrange(new.starts_at, new.ends_at, '[)')
  ) then
    raise exception 'Availability overlaps an active appointment'
      using errcode = '23P01';
  end if;

  return new;
end;
$$;

create trigger professional_availability_validate
  before insert or update of starts_at, ends_at, is_available
  on public.professional_availability
  for each row execute function public.validate_availability_change();

create function public.validate_appointment_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1
  from public.veterinarian_profiles professional
  where professional.organization_id = new.organization_id
    and professional.user_id = new.veterinarian_id
  for update;

  if not exists (
    select 1
    from public.professional_availability availability
    where availability.id = new.availability_id
      and availability.organization_id = new.organization_id
      and availability.veterinarian_id = new.veterinarian_id
      and availability.starts_at = new.starts_at
      and availability.ends_at = new.ends_at
      and availability.is_available
      and availability.starts_at > now()
  ) then
    raise exception 'Availability is no longer open'
      using errcode = '23P01';
  end if;

  return new;
end;
$$;

create trigger appointments_validate_insert
  before insert on public.appointments
  for each row execute function public.validate_appointment_insert();

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create trigger pets_set_updated_at
  before update on public.pets
  for each row execute function public.set_updated_at();

create trigger appointments_set_updated_at
  before update on public.appointments
  for each row execute function public.set_updated_at();

create function public.sync_appointment_availability()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.professional_availability
    set is_available = false
    where id = new.availability_id;
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    update public.professional_availability availability
    set is_available = not exists (
      select 1
      from public.appointments appointment
      where appointment.availability_id = new.availability_id
        and appointment.id <> new.id
        and appointment.status in ('pending', 'confirmed')
    )
    where availability.id = new.availability_id;
  end if;
  return new;
end;
$$;

create trigger appointments_sync_availability
  after insert or update of status on public.appointments
  for each row execute function public.sync_appointment_availability();

create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    left(coalesce(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''), ''), 120)
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.has_organization_role(
  target_organization uuid,
  allowed_roles public.organization_role[]
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_memberships membership
    where membership.organization_id = target_organization
      and membership.user_id = (select auth.uid())
      and membership.role = any (allowed_roles)
  );
$$;

create function public.is_approved_veterinarian(
  target_organization uuid,
  target_user uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.veterinarian_profiles professional
    join public.organization_memberships membership
      on membership.organization_id = professional.organization_id
      and membership.user_id = professional.user_id
      and membership.role = 'veterinarian'
    where professional.organization_id = target_organization
      and professional.user_id = target_user
      and professional.status = 'approved'
  );
$$;

create function public.owns_pet(target_pet uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.pets pet
    where pet.id = target_pet
      and pet.owner_id = (select auth.uid())
  );
$$;

create function public.can_access_pet_as_professional(target_pet uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.appointments appointment
    where appointment.pet_id = target_pet
      and appointment.veterinarian_id = (select auth.uid())
      and appointment.status in ('pending', 'confirmed', 'completed')
  );
$$;

create function public.create_organization(organization_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_organization_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if char_length(btrim(organization_name)) not between 2 and 120 then
    raise exception 'Organization name must have between 2 and 120 characters'
      using errcode = '22023';
  end if;

  insert into public.organizations (name, created_by)
  values (btrim(organization_name), auth.uid())
  returning id into new_organization_id;

  insert into public.organization_memberships (organization_id, user_id, role)
  values (new_organization_id, auth.uid(), 'owner');

  return new_organization_id;
end;
$$;

create function public.add_veterinarian(
  target_organization uuid,
  target_user uuid,
  target_registration_number text,
  target_registration_region text,
  target_specialty text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
     or not public.has_organization_role(
       target_organization,
       array['owner', 'admin']::public.organization_role[]
     ) then
    raise exception 'Not authorized to add a veterinarian'
      using errcode = '42501';
  end if;

  if not exists (select 1 from public.profiles where id = target_user) then
    raise exception 'User profile not found' using errcode = 'P0002';
  end if;

  if char_length(btrim(target_registration_number)) not between 1 and 32
     or target_registration_region !~ '^[A-Z]{2}$'
     or (target_specialty is not null and char_length(target_specialty) > 120) then
    raise exception 'Invalid veterinarian registration data'
      using errcode = '22023';
  end if;

  insert into public.organization_memberships (organization_id, user_id, role)
  values (target_organization, target_user, 'veterinarian');

  insert into public.veterinarian_profiles (
    user_id,
    organization_id,
    registration_number,
    registration_region,
    specialty
  )
  values (
    target_user,
    target_organization,
    btrim(target_registration_number),
    target_registration_region,
    nullif(btrim(target_specialty), '')
  );
end;
$$;

create function public.approve_veterinarian(
  target_organization uuid,
  target_user uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
     or not public.has_organization_role(
       target_organization,
       array['owner', 'admin']::public.organization_role[]
     ) then
    raise exception 'Not authorized to approve a veterinarian'
      using errcode = '42501';
  end if;

  update public.veterinarian_profiles
  set status = 'approved'
  where organization_id = target_organization
    and user_id = target_user
    and status = 'pending';

  if not found then
    raise exception 'Pending veterinarian profile not found'
      using errcode = 'P0002';
  end if;
end;
$$;

create function public.transition_appointment(
  target_appointment uuid,
  next_status public.appointment_status
)
returns public.appointments
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_appointment public.appointments;
  is_assigned_veterinarian boolean;
  is_authorized_owner boolean;
begin
  select appointment.*
  into current_appointment
  from public.appointments appointment
  where appointment.id = target_appointment
  for update;

  if not found then
    raise exception 'Appointment not found' using errcode = 'P0002';
  end if;

  is_assigned_veterinarian :=
    current_appointment.veterinarian_id = auth.uid()
    and public.is_approved_veterinarian(
      current_appointment.organization_id,
      auth.uid()
    );
  is_authorized_owner :=
    current_appointment.tutor_id = auth.uid()
    or public.has_organization_role(
      current_appointment.organization_id,
      array['owner', 'admin']::public.organization_role[]
    );

  if next_status = 'cancelled' then
    if not (is_authorized_owner or is_assigned_veterinarian) then
      raise exception 'Not authorized to cancel this appointment'
        using errcode = '42501';
    end if;
    if current_appointment.status not in ('pending', 'confirmed')
       or current_appointment.starts_at <= now() then
      raise exception 'Appointment can no longer be cancelled'
        using errcode = '22023';
    end if;
  elsif next_status = 'confirmed' then
    if not is_assigned_veterinarian
       or current_appointment.status <> 'pending'
       or current_appointment.starts_at <= now() then
      raise exception 'Appointment cannot be confirmed'
        using errcode = '42501';
    end if;
  elsif next_status = 'completed' then
    if not is_assigned_veterinarian
       or current_appointment.status <> 'confirmed'
       or current_appointment.ends_at > now() then
      raise exception 'Appointment cannot be completed'
        using errcode = '42501';
    end if;
  else
    raise exception 'Unsupported appointment status transition'
      using errcode = '22023';
  end if;

  update public.appointments
  set status = next_status
  where id = target_appointment
  returning * into current_appointment;

  return current_appointment;
end;
$$;

alter table public.profiles enable row level security;
alter table public.organizations enable row level security;
alter table public.organization_memberships enable row level security;
alter table public.veterinarian_profiles enable row level security;
alter table public.pets enable row level security;
alter table public.professional_availability enable row level security;
alter table public.appointments enable row level security;

grant usage on type public.organization_role to authenticated;
grant usage on type public.appointment_kind to authenticated;
grant usage on type public.appointment_status to authenticated;
grant select on public.profiles to authenticated;
grant update (display_name, phone) on public.profiles to authenticated;
grant select on public.organizations to authenticated;
grant select on public.organization_memberships to authenticated;
grant select on public.veterinarian_profiles to authenticated;
grant insert, update, delete on public.pets to authenticated;
grant select, insert, update, delete on public.professional_availability
  to authenticated;
grant select, insert on public.appointments to authenticated;
grant execute on function public.create_organization(text) to authenticated;
grant execute on function public.add_veterinarian(
  uuid,
  uuid,
  text,
  text,
  text
) to authenticated;
grant execute on function public.approve_veterinarian(uuid, uuid)
  to authenticated;
grant execute on function public.transition_appointment(
  uuid,
  public.appointment_status
) to authenticated;

create policy "Profiles are visible to their owner"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));

create policy "Users update their own profile"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy "Organization members can read their organizations"
  on public.organizations for select to authenticated
  using (
    public.has_organization_role(
      id,
      array['owner', 'admin', 'veterinarian', 'staff', 'billing']
        ::public.organization_role[]
    )
  );

create policy "Members can read their own membership"
  on public.organization_memberships for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.has_organization_role(
      organization_id,
      array['owner', 'admin']::public.organization_role[]
    )
  );

create policy "Members can read their veterinarian roster"
  on public.veterinarian_profiles for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.has_organization_role(
      organization_id,
      array['owner', 'admin', 'veterinarian', 'staff', 'billing']
        ::public.organization_role[]
    )
  );

create policy "Organization owners can register veterinarians"
  on public.veterinarian_profiles for insert to authenticated
  with check (
    public.has_organization_role(
      organization_id,
      array['owner', 'admin']::public.organization_role[]
    )
    and exists (
      select 1
      from public.organization_memberships membership
      where membership.organization_id = organization_id
        and membership.user_id = user_id
        and membership.role = 'veterinarian'
    )
  );

create policy "Organization owners can update veterinarian approval"
  on public.veterinarian_profiles for update to authenticated
  using (
    public.has_organization_role(
      organization_id,
      array['owner', 'admin']::public.organization_role[]
    )
  )
  with check (
    public.has_organization_role(
      organization_id,
      array['owner', 'admin']::public.organization_role[]
    )
  );

create policy "Pet owners can manage their pets"
  on public.pets for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy "Assigned veterinarians can read patient pets"
  on public.pets for select to authenticated
  using (public.can_access_pet_as_professional(id));

create policy "Authenticated users can view open availability"
  on public.professional_availability for select to authenticated
  using (
    (is_available and starts_at > now())
    or veterinarian_id = (select auth.uid())
    or public.has_organization_role(
      organization_id,
      array['owner', 'admin']::public.organization_role[]
    )
  );

create policy "Approved veterinarians manage their availability"
  on public.professional_availability for all to authenticated
  using (
    veterinarian_id = (select auth.uid())
    and public.is_approved_veterinarian(organization_id, (select auth.uid()))
  )
  with check (
    veterinarian_id = (select auth.uid())
    and public.is_approved_veterinarian(organization_id, (select auth.uid()))
    and (not is_available or starts_at > now())
  );

create policy "Owners and assigned care team can read appointments"
  on public.appointments for select to authenticated
  using (
    tutor_id = (select auth.uid())
    or (
      veterinarian_id = (select auth.uid())
      and public.is_approved_veterinarian(
        organization_id,
        (select auth.uid())
      )
    )
    or public.has_organization_role(
      organization_id,
      array['owner', 'admin']::public.organization_role[]
    )
  );

create policy "Pet owners can request appointments in open slots"
  on public.appointments for insert to authenticated
  with check (
    tutor_id = (select auth.uid())
    and public.owns_pet(pet_id)
    and status = 'pending'
    and exists (
      select 1
      from public.professional_availability availability
      where availability.id = availability_id
        and availability.organization_id = appointments.organization_id
        and availability.veterinarian_id = appointments.veterinarian_id
        and availability.starts_at = appointments.starts_at
        and availability.ends_at = appointments.ends_at
        and availability.is_available
        and availability.starts_at > now()
    )
    and public.is_approved_veterinarian(organization_id, veterinarian_id)
  );

revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.sync_appointment_availability()
  from public, anon, authenticated;
revoke all on function public.validate_availability_change()
  from public, anon, authenticated;
revoke all on function public.validate_appointment_insert()
  from public, anon, authenticated;
revoke all on function public.has_organization_role(
  uuid,
  public.organization_role[]
) from public, anon;
revoke all on function public.is_approved_veterinarian(uuid, uuid)
  from public, anon;
revoke all on function public.owns_pet(uuid) from public, anon;
revoke all on function public.can_access_pet_as_professional(uuid)
  from public, anon;
revoke all on function public.create_organization(text) from public, anon;
revoke all on function public.add_veterinarian(
  uuid,
  uuid,
  text,
  text,
  text
) from public, anon;
revoke all on function public.approve_veterinarian(uuid, uuid)
  from public, anon;
revoke all on function public.transition_appointment(
  uuid,
  public.appointment_status
) from public, anon;
grant execute on function public.has_organization_role(
  uuid,
  public.organization_role[]
) to authenticated;
grant execute on function public.is_approved_veterinarian(uuid, uuid)
  to authenticated;
grant execute on function public.owns_pet(uuid) to authenticated;
grant execute on function public.can_access_pet_as_professional(uuid)
  to authenticated;

comment on schema public is
  'DrVet initial schema for identity, organizations, pets and appointments. Review before applying to any existing project.';

-- ============================================================================
-- MIGRATION: 20261112213000_clinical_records.sql
-- ============================================================================
-- Finalized SOAP records are immutable; edits remain drafts until finalized.
create type public.clinical_record_status as enum ('draft', 'finalized');

create table public.clinical_records (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null unique
    references public.appointments (id) on delete restrict,
  organization_id uuid not null references public.organizations (id) on delete restrict,
  pet_id uuid not null references public.pets (id) on delete restrict,
  veterinarian_id uuid not null references public.profiles (id) on delete restrict,
  subjective text not null default '' check (char_length(subjective) <= 10000),
  objective text not null default '' check (char_length(objective) <= 10000),
  assessment text not null default '' check (char_length(assessment) <= 10000),
  plan text not null default '' check (char_length(plan) <= 10000),
  vitals jsonb not null default '{}'::jsonb
    check (jsonb_typeof(vitals) = 'object'),
  status public.clinical_record_status not null default 'draft',
  finalized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (status = 'draft' and finalized_at is null)
    or (status = 'finalized' and finalized_at is not null)
  )
);

create index clinical_records_pet_created_idx
  on public.clinical_records (pet_id, created_at desc);
create index clinical_records_organization_created_idx
  on public.clinical_records (organization_id, created_at desc);

create trigger clinical_records_set_updated_at
  before update on public.clinical_records
  for each row execute function public.set_updated_at();

alter table public.clinical_records enable row level security;

revoke all on table public.clinical_records from anon, authenticated;
grant usage on type public.clinical_record_status to authenticated;
grant select on public.clinical_records to authenticated;

create policy "Care team and tutors can read authorized clinical records"
  on public.clinical_records for select to authenticated
  using (
    (
      veterinarian_id = (select auth.uid())
      and public.is_approved_veterinarian(organization_id, (select auth.uid()))
    )
    or public.has_organization_role(
      organization_id,
      array['owner', 'admin']::public.organization_role[]
    )
    or (
      status = 'finalized'
      and exists (
        select 1
        from public.appointments appointment
        where appointment.id = clinical_records.appointment_id
          and appointment.tutor_id = (select auth.uid())
      )
    )
  );

create function public.save_clinical_record(
  target_appointment uuid,
  target_subjective text,
  target_objective text,
  target_assessment text,
  target_plan text,
  target_vitals jsonb,
  target_status public.clinical_record_status
)
returns public.clinical_records
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_appointment public.appointments;
  saved_record public.clinical_records;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select appointment.*
  into current_appointment
  from public.appointments appointment
  where appointment.id = target_appointment
  for update;

  if not found then
    raise exception 'Appointment not found' using errcode = 'P0002';
  end if;

  if current_appointment.veterinarian_id <> auth.uid()
     or current_appointment.status not in ('confirmed', 'completed')
     or (
       current_appointment.status = 'confirmed'
       and current_appointment.starts_at > now()
     )
     or not public.is_approved_veterinarian(
       current_appointment.organization_id,
       auth.uid()
     ) then
    raise exception 'Not authorized to save this clinical record'
      using errcode = '42501';
  end if;

  if char_length(coalesce(target_subjective, '')) > 10000
     or char_length(coalesce(target_objective, '')) > 10000
     or char_length(coalesce(target_assessment, '')) > 10000
     or char_length(coalesce(target_plan, '')) > 10000
     or target_vitals is null
     or jsonb_typeof(target_vitals) <> 'object' then
    raise exception 'Invalid clinical record data' using errcode = '22023';
  end if;

  if target_status = 'finalized'
     and (
       char_length(btrim(coalesce(target_subjective, ''))) = 0
       or char_length(btrim(coalesce(target_objective, ''))) = 0
       or char_length(btrim(coalesce(target_assessment, ''))) = 0
       or char_length(btrim(coalesce(target_plan, ''))) = 0
     ) then
    raise exception 'All SOAP sections are required to finalize'
      using errcode = '22023';
  end if;

  insert into public.clinical_records as current_record (
    appointment_id,
    organization_id,
    pet_id,
    veterinarian_id,
    subjective,
    objective,
    assessment,
    plan,
    vitals,
    status,
    finalized_at
  )
  values (
    current_appointment.id,
    current_appointment.organization_id,
    current_appointment.pet_id,
    current_appointment.veterinarian_id,
    coalesce(target_subjective, ''),
    coalesce(target_objective, ''),
    coalesce(target_assessment, ''),
    coalesce(target_plan, ''),
    target_vitals,
    target_status,
    case when target_status = 'finalized' then now() else null end
  )
  on conflict (appointment_id) do update
  set subjective = excluded.subjective,
      objective = excluded.objective,
      assessment = excluded.assessment,
      plan = excluded.plan,
      vitals = excluded.vitals,
      status = excluded.status,
      finalized_at = excluded.finalized_at
  where current_record.status = 'draft'
  returning current_record.* into saved_record;

  if not found then
    raise exception 'Finalized clinical records cannot be changed'
      using errcode = '55000';
  end if;

  return saved_record;
end;
$$;

revoke all on function public.save_clinical_record(
  uuid,
  text,
  text,
  text,
  text,
  jsonb,
  public.clinical_record_status
) from public, anon;
grant execute on function public.save_clinical_record(
  uuid,
  text,
  text,
  text,
  text,
  jsonb,
  public.clinical_record_status
) to authenticated;

-- ============================================================================
-- MIGRATION: 20261112214000_vaccination_records.sql
-- ============================================================================
create table public.vaccination_records (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null
    references public.appointments (id) on delete restrict,
  organization_id uuid not null references public.organizations (id) on delete restrict,
  pet_id uuid not null references public.pets (id) on delete restrict,
  veterinarian_id uuid not null references public.profiles (id) on delete restrict,
  vaccine_name text not null
    check (char_length(btrim(vaccine_name)) between 1 and 160),
  administered_on date not null,
  batch_number text check (batch_number is null or char_length(batch_number) <= 80),
  manufacturer text check (manufacturer is null or char_length(manufacturer) <= 120),
  next_due_on date,
  notes text check (notes is null or char_length(notes) <= 2000),
  created_at timestamptz not null default now(),
  check (next_due_on is null or next_due_on >= administered_on)
);

create index vaccination_records_pet_administered_idx
  on public.vaccination_records (pet_id, administered_on desc);
create index vaccination_records_appointment_idx
  on public.vaccination_records (appointment_id);

alter table public.vaccination_records enable row level security;

revoke all on table public.vaccination_records from anon, authenticated;
grant select on public.vaccination_records to authenticated;

create policy "Tutors and treating veterinarians can read vaccination records"
  on public.vaccination_records for select to authenticated
  using (
    exists (
      select 1
      from public.appointments appointment
      where appointment.id = vaccination_records.appointment_id
        and appointment.pet_id = vaccination_records.pet_id
        and (
          appointment.tutor_id = (select auth.uid())
          or (
            appointment.veterinarian_id = (select auth.uid())
            and public.is_approved_veterinarian(
              appointment.organization_id,
              (select auth.uid())
            )
          )
        )
    )
  );

create function public.create_vaccination_record(
  target_appointment uuid,
  target_vaccine_name text,
  target_administered_on date,
  target_batch_number text default null,
  target_manufacturer text default null,
  target_next_due_on date default null,
  target_notes text default null
)
returns public.vaccination_records
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_appointment public.appointments;
  saved_record public.vaccination_records;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select appointment.*
  into current_appointment
  from public.appointments appointment
  where appointment.id = target_appointment
  for update;

  if not found then
    raise exception 'Appointment not found' using errcode = 'P0002';
  end if;

  if current_appointment.veterinarian_id <> auth.uid()
     or current_appointment.status not in ('confirmed', 'completed')
     or current_appointment.ends_at > now()
     or not public.is_approved_veterinarian(
       current_appointment.organization_id,
       auth.uid()
     ) then
    raise exception 'Only the assigned veterinarian can record vaccination'
      using errcode = '42501';
  end if;

  if char_length(btrim(coalesce(target_vaccine_name, ''))) not between 1 and 160
     or target_administered_on is null
     or target_administered_on > current_date
     or char_length(coalesce(target_batch_number, '')) > 80
     or char_length(coalesce(target_manufacturer, '')) > 120
     or char_length(coalesce(target_notes, '')) > 2000
     or (
       target_next_due_on is not null
       and target_next_due_on < target_administered_on
     ) then
    raise exception 'Invalid vaccination record data' using errcode = '22023';
  end if;

  insert into public.vaccination_records (
    appointment_id,
    organization_id,
    pet_id,
    veterinarian_id,
    vaccine_name,
    administered_on,
    batch_number,
    manufacturer,
    next_due_on,
    notes
  )
  values (
    current_appointment.id,
    current_appointment.organization_id,
    current_appointment.pet_id,
    current_appointment.veterinarian_id,
    btrim(target_vaccine_name),
    target_administered_on,
    nullif(btrim(target_batch_number), ''),
    nullif(btrim(target_manufacturer), ''),
    target_next_due_on,
    nullif(btrim(target_notes), '')
  )
  returning * into saved_record;

  return saved_record;
end;
$$;

revoke all on function public.create_vaccination_record(
  uuid,
  text,
  date,
  text,
  text,
  date,
  text
) from public, anon;
grant execute on function public.create_vaccination_record(
  uuid,
  text,
  date,
  text,
  text,
  date,
  text
) to authenticated;

-- ============================================================================
-- MIGRATION: 20261112215000_exam_orders.sql
-- ============================================================================
create type public.exam_modality as enum ('laboratory', 'imaging');
create type public.exam_order_status as enum ('requested', 'resulted');

create table public.exam_orders (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null
    references public.appointments (id) on delete restrict,
  organization_id uuid not null references public.organizations (id) on delete restrict,
  pet_id uuid not null references public.pets (id) on delete restrict,
  veterinarian_id uuid not null references public.profiles (id) on delete restrict,
  modality public.exam_modality not null,
  exam_name text not null
    check (char_length(btrim(exam_name)) between 1 and 160),
  clinical_indication text not null
    check (char_length(btrim(clinical_indication)) between 1 and 2000),
  instructions text check (instructions is null or char_length(instructions) <= 2000),
  status public.exam_order_status not null default 'requested',
  result_summary text check (result_summary is null or char_length(result_summary) <= 10000),
  laboratory_name text check (laboratory_name is null or char_length(laboratory_name) <= 160),
  performed_at timestamptz,
  requested_at timestamptz not null default now(),
  resulted_at timestamptz,
  created_at timestamptz not null default now(),
  check (
    (status = 'requested' and result_summary is null and resulted_at is null)
    or (status = 'resulted' and result_summary is not null and resulted_at is not null)
  )
);

create index exam_orders_pet_requested_idx
  on public.exam_orders (pet_id, requested_at desc);
create index exam_orders_appointment_idx
  on public.exam_orders (appointment_id);

alter table public.exam_orders enable row level security;

revoke all on table public.exam_orders from anon, authenticated;
grant usage on type public.exam_modality to authenticated;
grant usage on type public.exam_order_status to authenticated;
grant select on public.exam_orders to authenticated;

create policy "Tutors, treating veterinarians and organization admins can read exam orders"
  on public.exam_orders for select to authenticated
  using (
    exists (
      select 1
      from public.appointments appointment
      where appointment.id = exam_orders.appointment_id
        and appointment.pet_id = exam_orders.pet_id
        and (
          appointment.tutor_id = (select auth.uid())
          or (
            appointment.veterinarian_id = (select auth.uid())
            and public.is_approved_veterinarian(
              appointment.organization_id,
              (select auth.uid())
            )
          )
          or public.has_organization_role(
            appointment.organization_id,
            array['owner', 'admin']::public.organization_role[]
          )
        )
    )
  );

create function public.create_exam_order(
  target_appointment uuid,
  target_modality public.exam_modality,
  target_exam_name text,
  target_clinical_indication text,
  target_instructions text default null
)
returns public.exam_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_appointment public.appointments;
  saved_order public.exam_orders;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select appointment.*
  into current_appointment
  from public.appointments appointment
  where appointment.id = target_appointment
  for update;

  if not found then
    raise exception 'Appointment not found' using errcode = 'P0002';
  end if;

  if current_appointment.veterinarian_id <> auth.uid()
     or current_appointment.status not in ('confirmed', 'completed')
     or current_appointment.starts_at > now()
     or not public.is_approved_veterinarian(
       current_appointment.organization_id,
       auth.uid()
     ) then
    raise exception 'Only the assigned veterinarian can request an exam'
      using errcode = '42501';
  end if;

  if target_modality is null
     or char_length(btrim(coalesce(target_exam_name, ''))) not between 1 and 160
     or char_length(btrim(coalesce(target_clinical_indication, ''))) not between 1 and 2000
     or char_length(coalesce(target_instructions, '')) > 2000 then
    raise exception 'Invalid exam order data' using errcode = '22023';
  end if;

  insert into public.exam_orders (
    appointment_id,
    organization_id,
    pet_id,
    veterinarian_id,
    modality,
    exam_name,
    clinical_indication,
    instructions
  )
  values (
    current_appointment.id,
    current_appointment.organization_id,
    current_appointment.pet_id,
    current_appointment.veterinarian_id,
    target_modality,
    btrim(target_exam_name),
    btrim(target_clinical_indication),
    nullif(btrim(target_instructions), '')
  )
  returning * into saved_order;

  return saved_order;
end;
$$;

create function public.record_exam_result(
  target_exam_order uuid,
  target_result_summary text,
  target_laboratory_name text default null,
  target_performed_at timestamptz default null
)
returns public.exam_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_order public.exam_orders;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select exam_order.*
  into current_order
  from public.exam_orders exam_order
  where exam_order.id = target_exam_order
  for update;

  if not found then
    raise exception 'Exam order not found' using errcode = 'P0002';
  end if;

  if current_order.veterinarian_id <> auth.uid()
     or not public.is_approved_veterinarian(
       current_order.organization_id,
       auth.uid()
     ) then
    raise exception 'Only the assigned veterinarian can record this result'
      using errcode = '42501';
  end if;

  if current_order.status <> 'requested' then
    raise exception 'Exam result is already recorded'
      using errcode = '55000';
  end if;

  if char_length(btrim(coalesce(target_result_summary, ''))) not between 1 and 10000
     or char_length(coalesce(target_laboratory_name, '')) > 160
     or (target_performed_at is not null and target_performed_at > now()) then
    raise exception 'Invalid exam result data' using errcode = '22023';
  end if;

  update public.exam_orders
  set status = 'resulted',
      result_summary = btrim(target_result_summary),
      laboratory_name = nullif(btrim(target_laboratory_name), ''),
      performed_at = target_performed_at,
      resulted_at = now()
  where id = target_exam_order
  returning * into current_order;

  return current_order;
end;
$$;

revoke all on function public.create_exam_order(
  uuid,
  public.exam_modality,
  text,
  text,
  text
) from public, anon;
grant execute on function public.create_exam_order(
  uuid,
  public.exam_modality,
  text,
  text,
  text
) to authenticated;

revoke all on function public.record_exam_result(
  uuid,
  text,
  text,
  timestamptz
) from public, anon;
grant execute on function public.record_exam_result(
  uuid,
  text,
  text,
  timestamptz
) to authenticated;

-- ============================================================================
-- MIGRATION: 20261112216000_availability_blocks.sql
-- ============================================================================
alter table public.professional_availability
  add column is_blocked boolean not null default false,
  add column blocked_at timestamptz,
  add column block_reason text
    check (block_reason is null or char_length(block_reason) <= 300),
  add constraint professional_availability_block_state_check
    check (
      not (is_available and is_blocked)
      and (
        (is_blocked and blocked_at is not null)
        or (not is_blocked and blocked_at is null and block_reason is null)
      )
    );

create or replace function public.validate_availability_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1
  from public.veterinarian_profiles professional
  where professional.organization_id = new.organization_id
    and professional.user_id = new.veterinarian_id
  for update;

  if new.is_available and (
    new.is_blocked
    or exists (
      select 1
      from public.appointments appointment
      where appointment.veterinarian_id = new.veterinarian_id
        and appointment.status in ('pending', 'confirmed')
        and tstzrange(appointment.starts_at, appointment.ends_at, '[)')
          && tstzrange(new.starts_at, new.ends_at, '[)')
    )
  ) then
    raise exception 'Availability is blocked or overlaps an active appointment'
      using errcode = '23P01';
  end if;

  return new;
end;
$$;

drop trigger professional_availability_validate
  on public.professional_availability;
create trigger professional_availability_validate
  before insert or update of starts_at, ends_at, is_available, is_blocked
  on public.professional_availability
  for each row execute function public.validate_availability_change();

create or replace function public.sync_appointment_availability()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.professional_availability
    set is_available = false
    where id = new.availability_id;
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    update public.professional_availability availability
    set is_available =
      not availability.is_blocked
      and not exists (
        select 1
        from public.appointments appointment
        where appointment.availability_id = new.availability_id
          and appointment.id <> new.id
          and appointment.status in ('pending', 'confirmed')
      )
    where availability.id = new.availability_id;
  end if;
  return new;
end;
$$;

create function public.set_availability_block(
  target_availability uuid,
  should_block boolean,
  target_reason text default null
)
returns public.professional_availability
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_availability public.professional_availability;
  updated_availability public.professional_availability;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  perform 1
  from public.veterinarian_profiles professional
  where professional.user_id = auth.uid()
    and professional.status = 'approved'
    and professional.organization_id = (
      select availability.organization_id
      from public.professional_availability availability
      where availability.id = target_availability
    )
  for update;

  if not found then
    raise exception 'Approved veterinarian profile not found'
      using errcode = '42501';
  end if;

  select availability.*
  into current_availability
  from public.professional_availability availability
  where availability.id = target_availability
    and availability.veterinarian_id = auth.uid()
  for update;

  if not found then
    raise exception 'Availability not found' using errcode = 'P0002';
  end if;

  if current_availability.starts_at <= now() then
    raise exception 'Past or started availability cannot be changed'
      using errcode = '22023';
  end if;

  if char_length(coalesce(target_reason, '')) > 300 then
    raise exception 'Block reason is too long' using errcode = '22023';
  end if;

  if should_block and exists (
    select 1
    from public.appointments appointment
    where appointment.availability_id = target_availability
      and appointment.status in ('pending', 'confirmed')
  ) then
    raise exception 'Availability has an active appointment'
      using errcode = '23P01';
  end if;

  update public.professional_availability availability
  set is_blocked = should_block,
      blocked_at = case when should_block then now() else null end,
      block_reason = case
        when should_block then nullif(btrim(target_reason), '')
        else null
      end,
      is_available = not should_block and not exists (
        select 1
        from public.appointments appointment
        where appointment.availability_id = target_availability
          and appointment.status in ('pending', 'confirmed')
      )
  where availability.id = target_availability
  returning availability.* into updated_availability;

  return updated_availability;
end;
$$;

revoke all on function public.set_availability_block(uuid, boolean, text)
  from public, anon;
grant execute on function public.set_availability_block(uuid, boolean, text)
  to authenticated;

-- ============================================================================
-- MIGRATION: 20261112217000_prescription_drafts.sql
-- ============================================================================
create table public.prescription_drafts (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null unique
    references public.appointments (id) on delete restrict,
  organization_id uuid not null references public.organizations (id) on delete restrict,
  pet_id uuid not null references public.pets (id) on delete restrict,
  veterinarian_id uuid not null references public.profiles (id) on delete restrict,
  items jsonb not null
    check (
      case
        when jsonb_typeof(items) = 'array'
          then jsonb_array_length(items) between 1 and 30
        else false
      end
    ),
  updated_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index prescription_drafts_veterinarian_updated_idx
  on public.prescription_drafts (veterinarian_id, updated_at desc);

alter table public.prescription_drafts enable row level security;

revoke all on table public.prescription_drafts from anon, authenticated;
grant select on public.prescription_drafts to authenticated;

create policy "Assigned veterinarians can read their prescription drafts"
  on public.prescription_drafts for select to authenticated
  using (
    veterinarian_id = (select auth.uid())
    and public.is_approved_veterinarian(
      organization_id,
      (select auth.uid())
    )
  );

create function public.save_prescription_draft(
  target_appointment uuid,
  target_items jsonb
)
returns public.prescription_drafts
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_appointment public.appointments;
  saved_draft public.prescription_drafts;
  item jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select appointment.*
  into current_appointment
  from public.appointments appointment
  where appointment.id = target_appointment
  for update;

  if not found then
    raise exception 'Appointment not found' using errcode = 'P0002';
  end if;

  if current_appointment.veterinarian_id <> auth.uid()
     or current_appointment.status not in ('confirmed', 'completed')
     or (
       current_appointment.status = 'confirmed'
       and current_appointment.starts_at > now()
     )
     or not public.is_approved_veterinarian(
       current_appointment.organization_id,
       auth.uid()
     ) then
    raise exception 'Only the assigned veterinarian can save a prescription draft'
      using errcode = '42501';
  end if;

  if target_items is null or jsonb_typeof(target_items) <> 'array' then
    raise exception 'Invalid prescription items' using errcode = '22023';
  end if;

  if jsonb_array_length(target_items) not between 1 and 30 then
    raise exception 'A draft must contain between 1 and 30 items'
      using errcode = '22023';
  end if;

  for item in select value from jsonb_array_elements(target_items)
  loop
    if jsonb_typeof(item) is distinct from 'object'
       or item - array[
         'name',
         'presentation',
         'dose',
         'route',
         'frequency',
         'duration',
         'quantity',
         'instructions'
       ] <> '{}'::jsonb
       or jsonb_typeof(item -> 'name') is distinct from 'string'
       or char_length(btrim(coalesce(item ->> 'name', ''))) not between 1 and 160
       or jsonb_typeof(item -> 'presentation') is distinct from 'string'
       or char_length(item ->> 'presentation') > 120
       or jsonb_typeof(item -> 'dose') is distinct from 'string'
       or char_length(item ->> 'dose') > 250
       or jsonb_typeof(item -> 'route') is distinct from 'string'
       or char_length(item ->> 'route') > 100
       or jsonb_typeof(item -> 'frequency') is distinct from 'string'
       or char_length(item ->> 'frequency') > 160
       or jsonb_typeof(item -> 'duration') is distinct from 'string'
       or char_length(item ->> 'duration') > 160
       or jsonb_typeof(item -> 'quantity') is distinct from 'string'
       or char_length(item ->> 'quantity') > 120
       or jsonb_typeof(item -> 'instructions') is distinct from 'string'
       or char_length(item ->> 'instructions') > 1000 then
      raise exception 'Invalid prescription item' using errcode = '22023';
    end if;
  end loop;

  insert into public.prescription_drafts (
    appointment_id,
    organization_id,
    pet_id,
    veterinarian_id,
    items,
    updated_by
  )
  values (
    current_appointment.id,
    current_appointment.organization_id,
    current_appointment.pet_id,
    current_appointment.veterinarian_id,
    target_items,
    auth.uid()
  )
  on conflict (appointment_id) do update
  set items = excluded.items,
      updated_by = excluded.updated_by,
      updated_at = now()
  where public.prescription_drafts.veterinarian_id = auth.uid()
  returning * into saved_draft;

  if not found then
    raise exception 'Prescription draft is not owned by this veterinarian'
      using errcode = '42501';
  end if;

  return saved_draft;
end;
$$;

revoke all on function public.save_prescription_draft(uuid, jsonb)
  from public, anon;
grant execute on function public.save_prescription_draft(uuid, jsonb)
  to authenticated;

-- ============================================================================
-- MIGRATION: 20261113000100_profiles_roles_and_updated_at.sql
-- ============================================================================
-- Fase 1: Perfis com role/email, updated_at em todas as tabelas e auditoria de RLS (incluindo perfil admin).

do $$
begin
  if not exists (
    select 1
    from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public' and t.typname = 'user_role'
  ) then
    create type public.user_role as enum ('tutor', 'veterinarian', 'partner', 'admin');
  end if;
end
$$;

alter table public.profiles
  add column if not exists email text check (email is null or char_length(email) <= 320),
  add column if not exists role public.user_role not null default 'tutor';

create index if not exists profiles_role_idx on public.profiles (role);

-- Atualiza trigger de criação automática de perfil quando um usuário se registra no Supabase Auth.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name, email, role)
  values (
    new.id,
    left(coalesce(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''), ''), 120),
    new.email,
    'tutor'
  )
  on conflict (id) do update
  set email = coalesce(excluded.email, public.profiles.email),
      display_name = case
        when public.profiles.display_name = '' then excluded.display_name
        else public.profiles.display_name
      end;
  return new;
end;
$$;

-- Helper seguro para verificar se o usuário autenticado possui perfil global 'admin'.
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
  );
$$;

revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Atualiza add_veterinarian para também promover o perfil de tutor para veterinarian ao vinculá-lo a uma clínica.
create or replace function public.add_veterinarian(
  target_organization uuid,
  target_user uuid,
  target_registration_number text,
  target_registration_region text,
  target_specialty text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
     or (
       not public.is_admin()
       and not public.has_organization_role(
         target_organization,
         array['owner', 'admin']::public.organization_role[]
       )
     ) then
    raise exception 'Not authorized to add a veterinarian'
      using errcode = '42501';
  end if;

  if not exists (select 1 from public.profiles where id = target_user) then
    raise exception 'User profile not found' using errcode = 'P0002';
  end if;

  if char_length(btrim(target_registration_number)) not between 1 and 32
     or target_registration_region !~ '^[A-Z]{2}$'
     or (target_specialty is not null and char_length(target_specialty) > 120) then
    raise exception 'Invalid veterinarian registration data'
      using errcode = '22023';
  end if;

  insert into public.organization_memberships (organization_id, user_id, role)
  values (target_organization, target_user, 'veterinarian')
  on conflict (organization_id, user_id) do update
  set role = 'veterinarian';

  insert into public.veterinarian_profiles (
    user_id,
    organization_id,
    registration_number,
    registration_region,
    specialty
  )
  values (
    target_user,
    target_organization,
    btrim(target_registration_number),
    target_registration_region,
    nullif(btrim(target_specialty), '')
  );

  update public.profiles
  set role = 'veterinarian'
  where id = target_user
    and role = 'tutor';
end;
$$;

-- Garante colunas updated_at e triggers em todas as tabelas que ainda não possuíam.
alter table public.organizations
  add column if not exists updated_at timestamptz not null default now();

alter table public.organization_memberships
  add column if not exists updated_at timestamptz not null default now();

alter table public.veterinarian_profiles
  add column if not exists updated_at timestamptz not null default now();

alter table public.professional_availability
  add column if not exists updated_at timestamptz not null default now();

alter table public.vaccination_records
  add column if not exists updated_at timestamptz not null default now();

alter table public.exam_orders
  add column if not exists updated_at timestamptz not null default now();

drop trigger if exists organizations_set_updated_at on public.organizations;
create trigger organizations_set_updated_at
  before update on public.organizations
  for each row execute function public.set_updated_at();

drop trigger if exists organization_memberships_set_updated_at on public.organization_memberships;
create trigger organization_memberships_set_updated_at
  before update on public.organization_memberships
  for each row execute function public.set_updated_at();

drop trigger if exists veterinarian_profiles_set_updated_at on public.veterinarian_profiles;
create trigger veterinarian_profiles_set_updated_at
  before update on public.veterinarian_profiles
  for each row execute function public.set_updated_at();

drop trigger if exists professional_availability_set_updated_at on public.professional_availability;
create trigger professional_availability_set_updated_at
  before update on public.professional_availability
  for each row execute function public.set_updated_at();

drop trigger if exists vaccination_records_set_updated_at on public.vaccination_records;
create trigger vaccination_records_set_updated_at
  before update on public.vaccination_records
  for each row execute function public.set_updated_at();

drop trigger if exists exam_orders_set_updated_at on public.exam_orders;
create trigger exam_orders_set_updated_at
  before update on public.exam_orders
  for each row execute function public.set_updated_at();

drop trigger if exists prescription_drafts_set_updated_at on public.prescription_drafts;
create trigger prescription_drafts_set_updated_at
  before update on public.prescription_drafts
  for each row execute function public.set_updated_at();

-- Corrige bug de qualificação na policy de inserção de veterinarian_profiles.
drop policy if exists "Organization owners can register veterinarians" on public.veterinarian_profiles;

-- Policy: apenas donos/admins da mesma organização (ou admin global) podem cadastrar veterinários que já possuam vínculo 'veterinarian' naquela organização.
create policy "Organization owners can register veterinarians"
  on public.veterinarian_profiles for insert to authenticated
  with check (
    public.is_admin()
    or (
      public.has_organization_role(
        veterinarian_profiles.organization_id,
        array['owner', 'admin']::public.organization_role[]
      )
      and exists (
        select 1
        from public.organization_memberships membership
        where membership.organization_id = veterinarian_profiles.organization_id
          and membership.user_id = veterinarian_profiles.user_id
          and membership.role = 'veterinarian'
      )
    )
  );

-- Policies adicionais para suporte a leitura de nomes na equipe/agendamento e acesso total do perfil admin.

-- Policy: administradores globais podem consultar todos os perfis de usuário.
create policy "Admins can read all profiles"
  on public.profiles for select to authenticated
  using (public.is_admin());

-- Policy: membros de uma organização e usuários autenticados visualizando veterinários aprovados podem ler o nome de exibição do profissional.
create policy "Authenticated users can read approved veterinarian profiles summary"
  on public.profiles for select to authenticated
  using (
    exists (
      select 1
      from public.veterinarian_profiles vp
      where vp.user_id = profiles.id
        and (
          vp.status = 'approved'
          or public.has_organization_role(
            vp.organization_id,
            array['owner', 'admin', 'veterinarian', 'staff', 'billing']::public.organization_role[]
          )
        )
    )
  );

-- Policy: usuários autenticados podem consultar dados públicos de credenciamento de veterinários aprovados durante o agendamento.
create policy "Authenticated users can read approved veterinarians"
  on public.veterinarian_profiles for select to authenticated
  using (status = 'approved');

-- Policy: administradores globais podem gerenciar organizações.
create policy "Admins can manage all organizations"
  on public.organizations for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Policy: administradores globais podem consultar e gerenciar vínculos organizacionais.
create policy "Admins can manage all memberships"
  on public.organization_memberships for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Policy: administradores globais podem gerenciar todos os perfis de veterinários.
create policy "Admins can manage all veterinarian profiles"
  on public.veterinarian_profiles for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Policy: administradores globais podem consultar e gerenciar todos os pets.
create policy "Admins can manage all pets"
  on public.pets for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Policy: administradores globais podem consultar e gerenciar toda a disponibilidade publicada.
create policy "Admins can manage all availability"
  on public.professional_availability for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Policy: administradores globais podem consultar todos os agendamentos.
create policy "Admins can read all appointments"
  on public.appointments for select to authenticated
  using (public.is_admin());

-- Policy: administradores globais podem consultar todos os prontuários clínicos.
create policy "Admins can read all clinical records"
  on public.clinical_records for select to authenticated
  using (public.is_admin());

-- Policy: administradores globais podem consultar todos os registros de vacinação.
create policy "Admins can read all vaccination records"
  on public.vaccination_records for select to authenticated
  using (public.is_admin());

-- Policy: administradores globais podem consultar todos os pedidos e resultados de exames.
create policy "Admins can read all exam orders"
  on public.exam_orders for select to authenticated
  using (public.is_admin());

-- Policy: administradores globais podem consultar rascunhos de receita.
create policy "Admins can read all prescription drafts"
  on public.prescription_drafts for select to authenticated
  using (public.is_admin());

grant usage on type public.user_role to authenticated;

-- ============================================================================
-- MIGRATION: 20261113000200_commissions_and_payouts.sql
-- ============================================================================
-- Fase 1: Tabelas financeiras para /comissoes (extrato de comissões, contas de repasse e solicitações de antecipação).

create type public.commission_origin as enum (
  'teleconsultation',
  'in_person',
  'pharmacy_split',
  'partner_plan'
);

create type public.commission_status as enum (
  'available',
  'pending',
  'paid'
);

create type public.anticipation_status as enum (
  'requested',
  'approved',
  'paid',
  'rejected'
);

create table public.payout_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  veterinarian_id uuid not null references public.profiles (id) on delete cascade,
  provider text not null default 'asaas' check (provider in ('asaas', 'mercadopago')),
  provider_connected boolean not null default false,
  payout_account_label text not null check (char_length(btrim(payout_account_label)) between 2 and 160),
  pix_key_masked text check (pix_key_masked is null or char_length(pix_key_masked) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, veterinarian_id)
);

create table public.commission_ledger (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  veterinarian_id uuid not null references public.profiles (id) on delete restrict,
  appointment_id uuid references public.appointments (id) on delete set null,
  reference text not null unique check (char_length(btrim(reference)) between 3 and 80),
  tutor_name text not null check (char_length(btrim(tutor_name)) between 1 and 120),
  pet_name text not null check (char_length(btrim(pet_name)) between 1 and 100),
  origin public.commission_origin not null,
  gross_amount_cents integer not null check (gross_amount_cents >= 0),
  net_amount_cents integer not null check (net_amount_cents >= 0 and net_amount_cents <= gross_amount_cents),
  status public.commission_status not null default 'pending',
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.anticipation_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  veterinarian_id uuid not null references public.profiles (id) on delete restrict,
  protocol text not null unique check (char_length(btrim(protocol)) between 6 and 60),
  requested_cents integer not null check (requested_cents > 0),
  notes text check (notes is null or char_length(notes) <= 500),
  status public.anticipation_status not null default 'requested',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index payout_accounts_vet_idx
  on public.payout_accounts (veterinarian_id);
create index commission_ledger_vet_occurred_idx
  on public.commission_ledger (veterinarian_id, occurred_at desc);
create index commission_ledger_org_status_idx
  on public.commission_ledger (organization_id, status, origin);
create index anticipation_requests_vet_created_idx
  on public.anticipation_requests (veterinarian_id, created_at desc);

create trigger payout_accounts_set_updated_at
  before update on public.payout_accounts
  for each row execute function public.set_updated_at();

create trigger commission_ledger_set_updated_at
  before update on public.commission_ledger
  for each row execute function public.set_updated_at();

create trigger anticipation_requests_set_updated_at
  before update on public.anticipation_requests
  for each row execute function public.set_updated_at();

alter table public.payout_accounts enable row level security;
alter table public.commission_ledger enable row level security;
alter table public.anticipation_requests enable row level security;

revoke all on table public.payout_accounts from anon, authenticated;
revoke all on table public.commission_ledger from anon, authenticated;
revoke all on table public.anticipation_requests from anon, authenticated;

grant usage on type public.commission_origin to authenticated;
grant usage on type public.commission_status to authenticated;
grant usage on type public.anticipation_status to authenticated;
grant select on public.payout_accounts to authenticated;
grant select on public.commission_ledger to authenticated;
grant select on public.anticipation_requests to authenticated;

-- Policy: o veterinário titular, gestores/billing da clínica e administradores globais podem consultar dados de conta de repasse.
create policy "Veterinarians, org billing and admins can read payout accounts"
  on public.payout_accounts for select to authenticated
  using (
    veterinarian_id = (select auth.uid())
    or public.has_organization_role(
      organization_id,
      array['owner', 'admin', 'billing']::public.organization_role[]
    )
    or public.is_admin()
  );

-- Policy: apenas o titular da conta ou administradores podem cadastrar/alterar sua conta de repasse (não altera saldo).
create policy "Veterinarians and admins can manage own payout account"
  on public.payout_accounts for all to authenticated
  using (veterinarian_id = (select auth.uid()) or public.is_admin())
  with check (veterinarian_id = (select auth.uid()) or public.is_admin());

-- Policy: apenas o veterinário titular, perfis de gestão/billing da organização e administradores podem visualizar lançamentos no extrato (imutáveis pelo cliente).
create policy "Veterinarians, org billing and admins can read commission ledger"
  on public.commission_ledger for select to authenticated
  using (
    veterinarian_id = (select auth.uid())
    or public.has_organization_role(
      organization_id,
      array['owner', 'admin', 'billing']::public.organization_role[]
    )
    or public.is_admin()
  );

-- Policy: apenas administradores globais podem inserir/atualizar lançamentos diretos no ledger (webhooks usam service_role no servidor).
create policy "Admins can manage commission ledger"
  on public.commission_ledger for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Policy: o veterinário solicitante, gestores da organização e administradores podem consultar pedidos de antecipação.
create policy "Veterinarians, org admins and global admins can read anticipation requests"
  on public.anticipation_requests for select to authenticated
  using (
    veterinarian_id = (select auth.uid())
    or public.has_organization_role(
      organization_id,
      array['owner', 'admin', 'billing']::public.organization_role[]
    )
    or public.is_admin()
  );

-- Policy: administradores globais podem gerenciar o ciclo de antecipações.
create policy "Admins can manage anticipation requests"
  on public.anticipation_requests for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- RPC transacional para solicitar antecipação garantindo no servidor que o valor não ultrapassa o saldo disponível.
create or replace function public.request_commission_anticipation(
  target_amount_cents integer,
  target_notes text default null
)
returns public.anticipation_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  target_org_id uuid;
  available_total integer;
  reserved_total integer;
  remaining_available integer;
  generated_protocol text;
  created_request public.anticipation_requests;
begin
  if caller_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if target_amount_cents is null or target_amount_cents <= 0 then
    raise exception 'Valor de antecipação deve ser maior que zero'
      using errcode = '22023';
  end if;

  if char_length(coalesce(target_notes, '')) > 500 then
    raise exception 'Observação excede o limite de 500 caracteres'
      using errcode = '22023';
  end if;

  select membership.organization_id
  into target_org_id
  from public.organization_memberships membership
  where membership.user_id = caller_id
  order by membership.created_at asc
  limit 1;

  if target_org_id is null then
    raise exception 'Nenhuma organização vinculada ao profissional'
      using errcode = '42501';
  end if;

  select coalesce(sum(entry.net_amount_cents), 0)
  into available_total
  from public.commission_ledger entry
  where entry.veterinarian_id = caller_id
    and entry.status = 'available';

  select coalesce(sum(req.requested_cents), 0)
  into reserved_total
  from public.anticipation_requests req
  where req.veterinarian_id = caller_id
    and req.status in ('requested', 'approved');

  remaining_available := greatest(0, available_total - reserved_total);

  if target_amount_cents > remaining_available then
    raise exception 'Valor solicitado excede o saldo disponível para antecipação'
      using errcode = '22023';
  end if;

  generated_protocol := 'ANT-' || to_char(now(), 'YYYYMMDD') || '-' ||
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  insert into public.anticipation_requests (
    organization_id,
    veterinarian_id,
    protocol,
    requested_cents,
    notes,
    status
  )
  values (
    target_org_id,
    caller_id,
    generated_protocol,
    target_amount_cents,
    nullif(btrim(target_notes), ''),
    'requested'
  )
  returning * into created_request;

  return created_request;
end;
$$;

revoke all on function public.request_commission_anticipation(integer, text)
  from public, anon;
grant execute on function public.request_commission_anticipation(integer, text)
  to authenticated;

-- ============================================================================
-- MIGRATION: 20261113000300_storage_buckets_and_policies.sql
-- ============================================================================
-- Fase 3: Buckets de Storage e políticas de acesso para laudos de exames, anexos clínicos e avatares de pets.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'exam-reports',
    'exam-reports',
    false,
    10485760,
    array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
  ),
  (
    'clinical-attachments',
    'clinical-attachments',
    false,
    10485760,
    array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
  ),
  (
    'pet-avatars',
    'pet-avatars',
    false,
    5242880,
    array['image/jpeg', 'image/png', 'image/webp']
  )
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Convenção de caminho nos buckets privados:
--   pet-avatars:          <owner_id>/<pet_id>/<arquivo>
--   exam-reports:         <pet_id>/<exam_order_id>/<arquivo>
--   clinical-attachments: <pet_id>/<appointment_id>/<arquivo>

-- Policy: tutores donos do pet, veterinários que atendem o pet e administradores globais podem visualizar arquivos clínicos, laudos e avatares autorizados.
drop policy if exists "Authorized users can read DrVet storage objects" on storage.objects;
create policy "Authorized users can read DrVet storage objects"
  on storage.objects for select to authenticated
  using (
    bucket_id in ('pet-avatars', 'exam-reports', 'clinical-attachments')
    and (
      public.is_admin()
      or (
        bucket_id = 'pet-avatars'
        and (storage.foldername(name))[1] = (select auth.uid()::text)
      )
      or (
        bucket_id in ('exam-reports', 'clinical-attachments')
        and (
          exists (
            select 1
            from public.pets p
            where p.id::text = (storage.foldername(name))[1]
              and (
                p.owner_id = (select auth.uid())
                or public.can_access_pet_as_professional(p.id)
              )
          )
        )
      )
    )
  );

-- Policy: tutores podem enviar avatares de seus pets; veterinários aprovados (e tutores em exames) podem enviar arquivos nos respectivos atendimentos/pets.
drop policy if exists "Authorized users can upload DrVet storage objects" on storage.objects;
create policy "Authorized users can upload DrVet storage objects"
  on storage.objects for insert to authenticated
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

-- Policy: apenas quem enviou o arquivo (owner), o tutor dono do avatar ou o administrador global pode remover objetos do Storage.
drop policy if exists "Owners and admins can delete DrVet storage objects" on storage.objects;
create policy "Owners and admins can delete DrVet storage objects"
  on storage.objects for delete to authenticated
  using (
    bucket_id in ('pet-avatars', 'exam-reports', 'clinical-attachments')
    and (
      public.is_admin()
      or owner = (select auth.uid())
      or (
        bucket_id = 'pet-avatars'
        and (storage.foldername(name))[1] = (select auth.uid()::text)
      )
    )
  );

-- ============================================================================
-- MIGRATION: 20261113000400_teleconsulta_subscriptions_partners.sql
-- ============================================================================
-- Fase 4 (Expansão Stitch): Teleconsulta, Clube DrVet (Assinaturas & Pagamentos), Portal B2B de Parceiros e DrVet Ads.

do $$
begin
  if not exists (select 1 from pg_type where typname = 'teleconsultation_status') then
    create type public.teleconsultation_status as enum ('waiting', 'in_progress', 'ended');
  end if;
  if not exists (select 1 from pg_type where typname = 'subscription_interval') then
    create type public.subscription_interval as enum ('monthly', 'annual');
  end if;
  if not exists (select 1 from pg_type where typname = 'pet_subscription_status') then
    create type public.pet_subscription_status as enum ('active', 'paused', 'cancelled');
  end if;
  if not exists (select 1 from pg_type where typname = 'payment_kind') then
    create type public.payment_kind as enum ('teleconsultation', 'subscription', 'pharmacy');
  end if;
  if not exists (select 1 from pg_type where typname = 'payment_method') then
    create type public.payment_method as enum ('pix', 'credit_card', 'voucher');
  end if;
  if not exists (select 1 from pg_type where typname = 'payment_order_status') then
    create type public.payment_order_status as enum ('pending', 'paid', 'refunded', 'cancelled');
  end if;
  if not exists (select 1 from pg_type where typname = 'partner_kind') then
    create type public.partner_kind as enum ('pet_shop', 'pharmacy');
  end if;
  if not exists (select 1 from pg_type where typname = 'ad_placement') then
    create type public.ad_placement as enum ('home_banner', 'booking_sidebar', 'partner_coupon');
  end if;
  if not exists (select 1 from pg_type where typname = 'ad_campaign_status') then
    create type public.ad_campaign_status as enum ('draft', 'active', 'paused', 'ended');
  end if;
end
$$;

-- ============================================================================
-- 1. SALA DE TELECONSULTA
-- ============================================================================

create table if not exists public.teleconsultation_sessions (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null unique references public.appointments(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  pet_id uuid not null references public.pets(id) on delete cascade,
  tutor_id uuid not null references public.profiles(id) on delete cascade,
  veterinarian_id uuid not null references public.profiles(id) on delete cascade,
  room_code text not null unique,
  status public.teleconsultation_status not null default 'waiting',
  recording_consent boolean not null default false,
  started_at timestamptz,
  ended_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint teleconsultation_notes_len check (notes is null or char_length(notes) <= 2000)
);

create index if not exists idx_teleconsultation_sessions_tutor
  on public.teleconsultation_sessions(tutor_id, created_at desc);

create index if not exists idx_teleconsultation_sessions_vet
  on public.teleconsultation_sessions(veterinarian_id, status, created_at desc);

drop trigger if exists set_teleconsultation_sessions_updated_at on public.teleconsultation_sessions;
create trigger set_teleconsultation_sessions_updated_at
  before update on public.teleconsultation_sessions
  for each row execute function public.set_updated_at();

alter table public.teleconsultation_sessions enable row level security;

-- Policy: tutor participante, veterinário designado, membro da clínica e admin podem visualizar a sessão de teleconsulta.
drop policy if exists "Participants and org members can view teleconsultation sessions" on public.teleconsultation_sessions;
create policy "Participants and org members can view teleconsultation sessions"
  on public.teleconsultation_sessions for select to authenticated
  using (
    public.is_admin()
    or tutor_id = (select auth.uid())
    or veterinarian_id = (select auth.uid())
    or exists (
      select 1 from public.organization_memberships m
      where m.organization_id = teleconsultation_sessions.organization_id
        and m.user_id = (select auth.uid())
        and m.role in ('owner', 'admin')
    )
  );

-- Policy: apenas o veterinário designado (ou admin) pode atualizar estado, consentimento de gravação e anotações da sala.
drop policy if exists "Assigned veterinarian or admin can update teleconsultation session" on public.teleconsultation_sessions;
create policy "Assigned veterinarian or admin can update teleconsultation session"
  on public.teleconsultation_sessions for update to authenticated
  using (public.is_admin() or veterinarian_id = (select auth.uid()))
  with check (public.is_admin() or veterinarian_id = (select auth.uid()));

create table if not exists public.teleconsultation_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.teleconsultation_sessions(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  sender_name text not null,
  message text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint teleconsultation_message_nonempty check (char_length(btrim(message)) between 1 and 2000)
);

create index if not exists idx_teleconsultation_messages_session
  on public.teleconsultation_messages(session_id, created_at asc);

drop trigger if exists set_teleconsultation_messages_updated_at on public.teleconsultation_messages;
create trigger set_teleconsultation_messages_updated_at
  before update on public.teleconsultation_messages
  for each row execute function public.set_updated_at();

alter table public.teleconsultation_messages enable row level security;

-- Policy: somente participantes da sessão (tutor, veterinário) e admin podem ler mensagens da sala.
drop policy if exists "Session participants can view teleconsultation messages" on public.teleconsultation_messages;
create policy "Session participants can view teleconsultation messages"
  on public.teleconsultation_messages for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.teleconsultation_sessions s
      where s.id = teleconsultation_messages.session_id
        and (s.tutor_id = (select auth.uid()) or s.veterinarian_id = (select auth.uid()))
    )
  );

-- Policy: somente o tutor ou o veterinário da sessão podem enviar mensagens identificadas pelo próprio user_id.
drop policy if exists "Session participants can send teleconsultation messages" on public.teleconsultation_messages;
create policy "Session participants can send teleconsultation messages"
  on public.teleconsultation_messages for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and exists (
      select 1 from public.teleconsultation_sessions s
      where s.id = teleconsultation_messages.session_id
        and (s.tutor_id = (select auth.uid()) or s.veterinarian_id = (select auth.uid()))
    )
  );

-- RPC transacional para abrir ou recuperar a sala de teleconsulta de um atendimento autorizado.
create or replace function public.open_teleconsultation_session(target_appointment uuid)
returns public.teleconsultation_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  apt public.appointments;
  existing_session public.teleconsultation_sessions;
  generated_code text;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.';
  end if;

  select * into apt
  from public.appointments
  where id = target_appointment;

  if not found then
    raise exception 'Atendimento não encontrado.';
  end if;

  if apt.kind <> 'teleconsultation' then
    raise exception 'Este atendimento é presencial e não utiliza sala de vídeo.';
  end if;

  if apt.status not in ('confirmed', 'completed') then
    raise exception 'A sala só fica disponível após confirmação da consulta.';
  end if;

  if not (public.is_admin() or apt.tutor_id = actor_id or apt.veterinarian_id = actor_id) then
    raise exception 'Você não tem permissão para acessar esta sala.';
  end if;

  select * into existing_session
  from public.teleconsultation_sessions
  where appointment_id = target_appointment;

  if found then
    return existing_session;
  end if;

  generated_code := 'DRVET-' || upper(substr(replace(target_appointment::text, '-', ''), 1, 8));

  insert into public.teleconsultation_sessions (
    appointment_id,
    organization_id,
    pet_id,
    tutor_id,
    veterinarian_id,
    room_code,
    status
  )
  values (
    apt.id,
    apt.organization_id,
    apt.pet_id,
    apt.tutor_id,
    apt.veterinarian_id,
    generated_code,
    case when apt.status = 'completed' then 'ended'::public.teleconsultation_status else 'waiting'::public.teleconsultation_status end
  )
  returning * into existing_session;

  return existing_session;
end;
$$;

grant execute on function public.open_teleconsultation_session(uuid) to authenticated;

-- ============================================================================
-- 2. CLUBE DRVET (ASSINATURAS PREVENTIVAS) & PAGAMENTOS
-- ============================================================================

create table if not exists public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text not null,
  price_cents integer not null,
  interval public.subscription_interval not null default 'monthly',
  discount_percent integer not null default 15,
  benefits jsonb not null default '[]'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subscription_plan_price_check check (price_cents > 0),
  constraint subscription_plan_discount_check check (discount_percent between 0 and 100)
);

drop trigger if exists set_subscription_plans_updated_at on public.subscription_plans;
create trigger set_subscription_plans_updated_at
  before update on public.subscription_plans
  for each row execute function public.set_updated_at();

alter table public.subscription_plans enable row level security;

-- Policy: qualquer usuário autenticado pode visualizar planos ativos do Clube DrVet; admins gerenciam todos os planos.
drop policy if exists "Authenticated users can view active subscription plans" on public.subscription_plans;
create policy "Authenticated users can view active subscription plans"
  on public.subscription_plans for select to authenticated
  using (active = true or public.is_admin());

-- Policy: apenas administradores globais podem criar, editar ou desativar planos do Clube DrVet.
drop policy if exists "Admins manage subscription plans" on public.subscription_plans;
create policy "Admins manage subscription plans"
  on public.subscription_plans for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create table if not exists public.pet_subscriptions (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.subscription_plans(id) on delete restrict,
  pet_id uuid not null references public.pets(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  status public.pet_subscription_status not null default 'active',
  discount_percent integer not null default 15,
  started_at timestamptz not null default now(),
  next_billing_at timestamptz not null default (now() + interval '1 month'),
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_pet_subscriptions_owner
  on public.pet_subscriptions(owner_id, status, created_at desc);

create index if not exists idx_pet_subscriptions_pet
  on public.pet_subscriptions(pet_id);

drop trigger if exists set_pet_subscriptions_updated_at on public.pet_subscriptions;
create trigger set_pet_subscriptions_updated_at
  before update on public.pet_subscriptions
  for each row execute function public.set_updated_at();

alter table public.pet_subscriptions enable row level security;

-- Policy: tutores visualizam e atualizam (pausar/cancelar) apenas assinaturas dos próprios pets; admin visualiza tudo.
drop policy if exists "Owners and admins can view pet subscriptions" on public.pet_subscriptions;
create policy "Owners and admins can view pet subscriptions"
  on public.pet_subscriptions for select to authenticated
  using (public.is_admin() or owner_id = (select auth.uid()));

drop policy if exists "Owners and admins can update pet subscriptions" on public.pet_subscriptions;
create policy "Owners and admins can update pet subscriptions"
  on public.pet_subscriptions for update to authenticated
  using (public.is_admin() or owner_id = (select auth.uid()))
  with check (public.is_admin() or owner_id = (select auth.uid()));

create table if not exists public.payment_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  organization_id uuid references public.organizations(id) on delete set null,
  appointment_id uuid references public.appointments(id) on delete set null,
  subscription_id uuid references public.pet_subscriptions(id) on delete set null,
  kind public.payment_kind not null,
  description text not null,
  amount_cents integer not null,
  discount_cents integer not null default 0,
  net_amount_cents integer not null,
  method public.payment_method not null default 'pix',
  status public.payment_order_status not null default 'pending',
  external_reference text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_amounts_check check (amount_cents >= 0 and discount_cents >= 0 and net_amount_cents >= 0)
);

create index if not exists idx_payment_orders_user
  on public.payment_orders(user_id, created_at desc);

create index if not exists idx_payment_orders_org
  on public.payment_orders(organization_id, created_at desc);

drop trigger if exists set_payment_orders_updated_at on public.payment_orders;
create trigger set_payment_orders_updated_at
  before update on public.payment_orders
  for each row execute function public.set_updated_at();

alter table public.payment_orders enable row level security;

-- Policy: cada usuário visualiza apenas os próprios comprovantes/pedidos de pagamento; org owners/admins e admin global podem auditar.
drop policy if exists "Users and authorized admins can view payment orders" on public.payment_orders;
create policy "Users and authorized admins can view payment orders"
  on public.payment_orders for select to authenticated
  using (
    public.is_admin()
    or user_id = (select auth.uid())
    or (
      organization_id is not null
      and exists (
        select 1 from public.organization_memberships m
        where m.organization_id = payment_orders.organization_id
          and m.user_id = (select auth.uid())
          and m.role in ('owner', 'admin', 'billing')
      )
    )
  );

-- RPC transacional para assinar um pet em um plano ativo do Clube DrVet e registrar o pedido de pagamento.
create or replace function public.subscribe_pet_to_plan(
  target_plan uuid,
  target_pet uuid,
  target_method public.payment_method default 'pix'
)
returns public.pet_subscriptions
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  plan_row public.subscription_plans;
  pet_row public.pets;
  created_sub public.pet_subscriptions;
  next_cycle timestamptz;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.';
  end if;

  select * into plan_row
  from public.subscription_plans
  where id = target_plan and active = true;

  if not found then
    raise exception 'Plano não encontrado ou indisponível.';
  end if;

  select * into pet_row
  from public.pets
  where id = target_pet;

  if not found or pet_row.owner_id <> actor_id then
    raise exception 'Selecione um pet pertencente à sua conta.';
  end if;

  if exists (
    select 1 from public.pet_subscriptions
    where pet_id = target_pet and status = 'active'
  ) then
    raise exception 'Este pet já possui uma assinatura ativa no Clube DrVet.';
  end if;

  next_cycle := case
    when plan_row.interval = 'annual' then now() + interval '1 year'
    else now() + interval '1 month'
  end;

  insert into public.pet_subscriptions (
    plan_id,
    pet_id,
    owner_id,
    status,
    discount_percent,
    next_billing_at
  )
  values (
    plan_row.id,
    pet_row.id,
    actor_id,
    'active',
    plan_row.discount_percent,
    next_cycle
  )
  returning * into created_sub;

  insert into public.payment_orders (
    user_id,
    subscription_id,
    kind,
    description,
    amount_cents,
    discount_cents,
    net_amount_cents,
    method,
    status,
    external_reference,
    paid_at
  )
  values (
    actor_id,
    created_sub.id,
    'subscription',
    plan_row.name || ' — ' || pet_row.name,
    plan_row.price_cents,
    0,
    plan_row.price_cents,
    target_method,
    'paid',
    'SUB-' || upper(substr(replace(created_sub.id::text, '-', ''), 1, 8)),
    now()
  );

  return created_sub;
end;
$$;

grant execute on function public.subscribe_pet_to_plan(uuid, uuid, public.payment_method) to authenticated;

-- ============================================================================
-- 3. PORTAL B2B DE PARCEIROS & DRVET ADS
-- ============================================================================

create table if not exists public.partner_listings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind public.partner_kind not null,
  trade_name text not null,
  city text not null,
  state text not null,
  coupon_code text not null,
  discount_percent integer not null default 15,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint partner_state_uf check (state ~ '^[A-Z]{2}$'),
  constraint partner_discount_range check (discount_percent between 0 and 80)
);

create index if not exists idx_partner_listings_active
  on public.partner_listings(active, kind, city);

drop trigger if exists set_partner_listings_updated_at on public.partner_listings;
create trigger set_partner_listings_updated_at
  before update on public.partner_listings
  for each row execute function public.set_updated_at();

alter table public.partner_listings enable row level security;

-- Policy: usuários autenticados visualizam parceiros ativos e cupons; membros da organização e admin gerenciam os cadastros da própria organização.
drop policy if exists "Authenticated users can view active partner listings" on public.partner_listings;
create policy "Authenticated users can view active partner listings"
  on public.partner_listings for select to authenticated
  using (
    active = true
    or public.is_admin()
    or exists (
      select 1 from public.organization_memberships m
      where m.organization_id = partner_listings.organization_id
        and m.user_id = (select auth.uid())
    )
  );

drop policy if exists "Org owners and admins manage partner listings" on public.partner_listings;
create policy "Org owners and admins manage partner listings"
  on public.partner_listings for all to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.organization_memberships m
      where m.organization_id = partner_listings.organization_id
        and m.user_id = (select auth.uid())
        and m.role in ('owner', 'admin')
    )
  )
  with check (
    public.is_admin()
    or exists (
      select 1 from public.organization_memberships m
      where m.organization_id = partner_listings.organization_id
        and m.user_id = (select auth.uid())
        and m.role in ('owner', 'admin')
    )
  );

create table if not exists public.ad_campaigns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  title text not null,
  placement public.ad_placement not null default 'booking_sidebar',
  budget_cents integer not null,
  status public.ad_campaign_status not null default 'draft',
  starts_on date not null default current_date,
  ends_on date,
  clicks_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ad_campaign_budget_check check (budget_cents > 0),
  constraint ad_campaign_clicks_check check (clicks_count >= 0)
);

create index if not exists idx_ad_campaigns_org
  on public.ad_campaigns(organization_id, status, created_at desc);

drop trigger if exists set_ad_campaigns_updated_at on public.ad_campaigns;
create trigger set_ad_campaigns_updated_at
  before update on public.ad_campaigns
  for each row execute function public.set_updated_at();

alter table public.ad_campaigns enable row level security;

-- Policy: membros da organização e administradores gerenciam as campanhas DrVet Ads da própria empresa.
drop policy if exists "Org members and admins view ad campaigns" on public.ad_campaigns;
create policy "Org members and admins view ad campaigns"
  on public.ad_campaigns for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.organization_memberships m
      where m.organization_id = ad_campaigns.organization_id
        and m.user_id = (select auth.uid())
    )
  );

drop policy if exists "Org owners and admins manage ad campaigns" on public.ad_campaigns;
create policy "Org owners and admins manage ad campaigns"
  on public.ad_campaigns for all to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.organization_memberships m
      where m.organization_id = ad_campaigns.organization_id
        and m.user_id = (select auth.uid())
        and m.role in ('owner', 'admin')
    )
  )
  with check (
    public.is_admin()
    or exists (
      select 1 from public.organization_memberships m
      where m.organization_id = ad_campaigns.organization_id
        and m.user_id = (select auth.uid())
        and m.role in ('owner', 'admin')
    )
  );

-- ============================================================================
-- MIGRATION: 20261113000500_admin_integrations_and_checkout.sql
-- ============================================================================
-- Fase 5 (Expansão Stitch): Painel Master Admin, RBAC, Integrações (Asaas/Mercado Pago/LiveKit/ERP) e Checkout de Teleconsulta.

do $$
begin
  if not exists (select 1 from pg_type where typname = 'integration_provider') then
    create type public.integration_provider as enum ('asaas', 'mercado_pago', 'livekit', 'bling', 'omie');
  end if;
  if not exists (select 1 from pg_type where typname = 'integration_environment') then
    create type public.integration_environment as enum ('sandbox', 'production');
  end if;
end
$$;

create table if not exists public.integration_configs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete cascade,
  provider public.integration_provider not null,
  environment public.integration_environment not null default 'sandbox',
  webhook_endpoint text not null,
  active boolean not null default false,
  last_status text not null default 'pending_test',
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint integration_webhook_len check (char_length(webhook_endpoint) between 1 and 500)
);

create unique index if not exists idx_integration_configs_scope_provider
  on public.integration_configs (coalesce(organization_id, '00000000-0000-0000-0000-000000000000'::uuid), provider);

drop trigger if exists set_integration_configs_updated_at on public.integration_configs;
create trigger set_integration_configs_updated_at
  before update on public.integration_configs
  for each row execute function public.set_updated_at();

alter table public.integration_configs enable row level security;

-- Policy: apenas administradores globais ou owners/admins da própria organização visualizam metadados de integrações (sem segredos).
drop policy if exists "Admins and org owners view integration configs" on public.integration_configs;
create policy "Admins and org owners view integration configs"
  on public.integration_configs for select to authenticated
  using (
    public.is_admin()
    or (
      organization_id is not null
      and exists (
        select 1 from public.organization_memberships m
        where m.organization_id = integration_configs.organization_id
          and m.user_id = (select auth.uid())
          and m.role in ('owner', 'admin')
      )
    )
  );

-- Policy: apenas administradores globais ou owners/admins da própria organização gerenciam integrações.
drop policy if exists "Admins and org owners manage integration configs" on public.integration_configs;
create policy "Admins and org owners manage integration configs"
  on public.integration_configs for all to authenticated
  using (
    public.is_admin()
    or (
      organization_id is not null
      and exists (
        select 1 from public.organization_memberships m
        where m.organization_id = integration_configs.organization_id
          and m.user_id = (select auth.uid())
          and m.role in ('owner', 'admin')
      )
    )
  )
  with check (
    public.is_admin()
    or (
      organization_id is not null
      and exists (
        select 1 from public.organization_memberships m
        where m.organization_id = integration_configs.organization_id
          and m.user_id = (select auth.uid())
          and m.role in ('owner', 'admin')
      )
    )
  );

-- RPC para painel Master Admin listar usuários e papéis RBAC.
create or replace function public.admin_list_users()
returns setof public.profiles
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito ao administrador global.';
  end if;

  return query
  select *
  from public.profiles
  order by created_at desc
  limit 200;
end;
$$;

grant execute on function public.admin_list_users() to authenticated;

-- RPC para painel Master Admin atualizar o papel RBAC de um usuário com proteção contra autorrebaixamento.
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
  updated_profile public.profiles;
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito ao administrador global.';
  end if;

  if target_user = auth.uid() and next_role <> 'admin' then
    raise exception 'Não é permitido remover seu próprio acesso de administrador.';
  end if;

  update public.profiles
  set role = next_role
  where id = target_user
  returning * into updated_profile;

  if not found then
    raise exception 'Usuário não encontrado.';
  end if;

  return updated_profile;
end;
$$;

grant execute on function public.admin_update_user_role(uuid, public.user_role) to authenticated;

-- RPC transacional para calcular desconto (cupom parceiro ou Clube DrVet) e registrar pagamento de teleconsulta.
create or replace function public.create_teleconsultation_payment(
  target_appointment uuid,
  target_method public.payment_method default 'pix',
  target_coupon text default null
)
returns public.payment_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  apt public.appointments;
  pet_row public.pets;
  base_amount integer := 18000;
  discount_pct integer := 0;
  club_pct integer := 0;
  coupon_pct integer := 0;
  discount_val integer := 0;
  net_val integer := 18000;
  created_order public.payment_orders;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.';
  end if;

  select * into apt
  from public.appointments
  where id = target_appointment;

  if not found or (apt.tutor_id <> actor_id and not public.is_admin()) then
    raise exception 'Consulta não encontrada ou sem permissão de pagamento.';
  end if;

  if apt.status = 'cancelled' then
    raise exception 'Não é possível pagar uma consulta cancelada.';
  end if;

  if exists (
    select 1 from public.payment_orders
    where appointment_id = target_appointment
      and status = 'paid'
  ) then
    raise exception 'Esta consulta já possui pagamento confirmado.';
  end if;

  select * into pet_row from public.pets where id = apt.pet_id;

  select coalesce(max(discount_percent), 0) into club_pct
  from public.pet_subscriptions
  where pet_id = apt.pet_id
    and status = 'active';

  if target_coupon is not null and btrim(target_coupon) <> '' then
    select coalesce(max(discount_percent), 0) into coupon_pct
    from public.partner_listings
    where upper(coupon_code) = upper(btrim(target_coupon))
      and active = true;

    if coupon_pct = 0 then
      raise exception 'Cupom informado não encontrado ou inativo.';
    end if;
  end if;

  discount_pct := greatest(club_pct, coupon_pct);
  discount_val := round((base_amount * discount_pct)::numeric / 100.0)::integer;
  net_val := greatest(0, base_amount - discount_val);

  insert into public.payment_orders (
    user_id,
    organization_id,
    appointment_id,
    kind,
    description,
    amount_cents,
    discount_cents,
    net_amount_cents,
    method,
    status,
    external_reference,
    paid_at
  )
  values (
    apt.tutor_id,
    apt.organization_id,
    apt.id,
    case when apt.kind = 'teleconsultation' then 'teleconsultation'::public.payment_kind else 'pharmacy'::public.payment_kind end,
    'Atendimento Veterinário — ' || coalesce(pet_row.name, 'Pet'),
    base_amount,
    discount_val,
    net_val,
    target_method,
    'paid',
    'PAY-' || upper(substr(replace(apt.id::text, '-', ''), 1, 8)),
    now()
  )
  returning * into created_order;

  return created_order;
end;
$$;

grant execute on function public.create_teleconsultation_payment(uuid, public.payment_method, text) to authenticated;

-- ============================================================================
-- MIGRATION: 20261113000600_push_notifications.sql
-- ============================================================================
-- Fase 6: Notificações Push (Web Push VAPID), Preferências de Lembrete e Alertas de Fila Veterinária.

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth_secret text not null,
  user_agent text,
  role_hint public.user_role not null default 'tutor',
  reminder_lead_minutes integer not null default 30 check (reminder_lead_minutes in (15, 30, 60, 120, 1440)),
  notify_appointments boolean not null default true,
  notify_queue boolean not null default true,
  is_active boolean not null default true,
  last_notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_push_subscriptions_user
  on public.push_subscriptions (user_id, is_active);

drop trigger if exists push_subscriptions_updated_at on public.push_subscriptions;
create trigger push_subscriptions_updated_at
  before update on public.push_subscriptions
  for each row execute function public.set_updated_at();

alter table public.push_subscriptions enable row level security;

drop policy if exists "push_subscriptions_select_own_or_admin" on public.push_subscriptions;
create policy "push_subscriptions_select_own_or_admin"
  on public.push_subscriptions for select
  to authenticated
  using (auth.uid() = user_id or public.is_admin());

drop policy if exists "push_subscriptions_insert_own" on public.push_subscriptions;
create policy "push_subscriptions_insert_own"
  on public.push_subscriptions for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "push_subscriptions_update_own" on public.push_subscriptions;
create policy "push_subscriptions_update_own"
  on public.push_subscriptions for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "push_subscriptions_delete_own" on public.push_subscriptions;
create policy "push_subscriptions_delete_own"
  on public.push_subscriptions for delete
  to authenticated
  using (auth.uid() = user_id);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  appointment_id uuid references public.appointments(id) on delete cascade,
  kind text not null check (
    kind in (
      'appointment_reminder',
      'appointment_confirmed',
      'appointment_cancelled',
      'vet_queue_new',
      'system_test'
    )
  ),
  title text not null,
  body text not null,
  action_url text not null default '/agendamento',
  dedupe_key text,
  read_at timestamptz,
  pushed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_recipient_created
  on public.notifications (recipient_id, created_at desc);

create unique index if not exists idx_notifications_dedupe
  on public.notifications (recipient_id, dedupe_key)
  where dedupe_key is not null;

alter table public.notifications enable row level security;

drop policy if exists "notifications_select_own" on public.notifications;
create policy "notifications_select_own"
  on public.notifications for select
  to authenticated
  using (auth.uid() = recipient_id);

drop policy if exists "notifications_insert_own_test" on public.notifications;
create policy "notifications_insert_own_test"
  on public.notifications for insert
  to authenticated
  with check (auth.uid() = recipient_id and kind = 'system_test');

drop policy if exists "notifications_update_own" on public.notifications;
create policy "notifications_update_own"
  on public.notifications for update
  to authenticated
  using (auth.uid() = recipient_id)
  with check (auth.uid() = recipient_id);

create or replace function public.notify_on_appointment_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  pet_name_text text;
  formatted_when text;
  kind_label text;
begin
  select p.name into pet_name_text
  from public.pets p
  where p.id = new.pet_id;

  pet_name_text := coalesce(pet_name_text, 'Paciente');
  formatted_when := to_char(new.starts_at at time zone 'America/Sao_Paulo', 'DD/MM às HH24:MI');
  kind_label := case when new.kind = 'teleconsultation' then 'Teleconsulta' else 'Presencial' end;

  if tg_op = 'INSERT' then
    insert into public.notifications (
      recipient_id,
      appointment_id,
      kind,
      title,
      body,
      action_url,
      dedupe_key
    )
    values (
      new.veterinarian_id,
      new.id,
      'vet_queue_new',
      'Nova solicitação na fila: ' || pet_name_text,
      kind_label || ' solicitada para ' || formatted_when || '. Confirme na sua fila clínica.',
      '/painel/veterinario',
      'queue-' || new.id::text
    )
    on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;

    return new;
  end if;

  if tg_op = 'UPDATE' and old.status is distinct from new.status then
    if new.status = 'confirmed' then
      insert into public.notifications (
        recipient_id,
        appointment_id,
        kind,
        title,
        body,
        action_url,
        dedupe_key
      )
      values (
        new.tutor_id,
        new.id,
        'appointment_confirmed',
        'Consulta confirmada para ' || pet_name_text,
        kind_label || ' confirmada para ' || formatted_when || '.',
        '/agendamento',
        'confirmed-' || new.id::text
      )
      on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;
    elsif new.status = 'cancelled' then
      insert into public.notifications (
        recipient_id,
        appointment_id,
        kind,
        title,
        body,
        action_url,
        dedupe_key
      )
      values (
        new.tutor_id,
        new.id,
        'appointment_cancelled',
        'Consulta cancelada: ' || pet_name_text,
        'O atendimento de ' || formatted_when || ' foi cancelado.',
        '/agendamento',
        'cancelled-tutor-' || new.id::text
      )
      on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;

      insert into public.notifications (
        recipient_id,
        appointment_id,
        kind,
        title,
        body,
        action_url,
        dedupe_key
      )
      values (
        new.veterinarian_id,
        new.id,
        'appointment_cancelled',
        'Agendamento cancelado na fila: ' || pet_name_text,
        'O horário de ' || formatted_when || ' foi liberado.',
        '/agenda',
        'cancelled-vet-' || new.id::text
      )
      on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists appointments_push_notifications on public.appointments;
create trigger appointments_push_notifications
  after insert or update on public.appointments
  for each row execute function public.notify_on_appointment_change();

create or replace function public.enqueue_appointment_reminders()
returns setof public.notifications
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_id uuid := auth.uid();
  lead_minutes integer := 30;
  apt record;
  formatted_when text;
  inserted_row public.notifications;
begin
  if caller_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select coalesce(max(ps.reminder_lead_minutes), 30)
  into lead_minutes
  from public.push_subscriptions ps
  where ps.user_id = caller_id
    and ps.is_active = true
    and ps.notify_appointments = true;

  for apt in
    select
      a.id,
      a.tutor_id,
      a.kind,
      a.starts_at,
      coalesce(p.name, 'seu pet') as pet_name
    from public.appointments a
    left join public.pets p on p.id = a.pet_id
    where a.tutor_id = caller_id
      and a.status in ('confirmed', 'pending')
      and a.starts_at > now() - interval '5 minutes'
      and a.starts_at <= now() + make_interval(mins => lead_minutes)
  loop
    formatted_when := to_char(apt.starts_at at time zone 'America/Sao_Paulo', 'DD/MM às HH24:MI');

    insert into public.notifications (
      recipient_id,
      appointment_id,
      kind,
      title,
      body,
      action_url,
      dedupe_key
    )
    values (
      caller_id,
      apt.id,
      'appointment_reminder',
      'Lembrete de consulta: ' || apt.pet_name,
      case when apt.kind = 'teleconsultation' then 'Teleconsulta' else 'Consulta presencial' end
        || ' marcada para ' || formatted_when || '.',
      case when apt.kind = 'teleconsultation' then '/teleconsulta' else '/agendamento' end,
      'reminder-' || apt.id::text || '-' || lead_minutes::text
    )
    on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing
    returning * into inserted_row;

    if inserted_row.id is not null then
      return next inserted_row;
    end if;
  end loop;

  return;
end;
$$;

grant execute on function public.enqueue_appointment_reminders() to authenticated;

create or replace function public.mark_all_notifications_read()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_id uuid := auth.uid();
  updated_count integer := 0;
begin
  if caller_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  update public.notifications
  set read_at = now()
  where recipient_id = caller_id
    and read_at is null;

  get diagnostics updated_count = row_count;
  return updated_count;
end;
$$;

grant execute on function public.mark_all_notifications_read() to authenticated;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'notifications'
  ) then
    alter publication supabase_realtime add table public.notifications;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'appointments'
  ) then
    alter publication supabase_realtime add table public.appointments;
  end if;
end $$;

-- ============================================================================
-- MIGRATION: 20261123000100_production_repairs_and_features.sql
-- ============================================================================
-- Migration 13: Correções estruturais, catálogo público seguro, receitas emitidas com QR,
-- notas fiscais, termos persistidos, atribuição QR parceiro, solicitações de perfil e liquidação financeira.

-- ============================================================================
-- 1. CATÁLOGO PÚBLICO DE VETERINÁRIOS (SEM EXPOSIÇÃO DE PII)
-- ============================================================================

alter table public.veterinarian_profiles
  add column if not exists consultation_fee_cents integer not null default 18000,
  add column if not exists bio text,
  add column if not exists is_online_now boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'veterinarian_fee_range_check'
  ) then
    alter table public.veterinarian_profiles
      add constraint veterinarian_fee_range_check
      check (consultation_fee_cents between 1000 and 500000);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'veterinarian_bio_len_check'
  ) then
    alter table public.veterinarian_profiles
      add constraint veterinarian_bio_len_check
      check (bio is null or char_length(bio) <= 600);
  end if;
end
$$;

-- Permite leitura pública apenas dos catálogos comerciais sem PII (planos e parceiros ativos).
drop policy if exists "Anon can view active subscription plans" on public.subscription_plans;
create policy "Anon can view active subscription plans"
  on public.subscription_plans for select to anon
  using (active = true);

drop policy if exists "Anon can view active partner listings" on public.partner_listings;
create policy "Anon can view active partner listings"
  on public.partner_listings for select to anon
  using (active = true);

-- Função pública segura que retorna somente dados profissionais públicos (sem email ou telefone).
create or replace function public.get_public_veterinarians()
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
  open_slots_count bigint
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
    ) as open_slots_count
  from public.veterinarian_profiles vp
  join public.profiles p on p.id = vp.user_id
  join public.organizations o on o.id = vp.organization_id
  where vp.status = 'approved'
  order by vp.is_online_now desc, open_slots_count desc, p.display_name asc;
$$;

revoke all on function public.get_public_veterinarians() from public;
grant execute on function public.get_public_veterinarians() to anon, authenticated;

-- RPC segura para o próprio veterinário atualizar honorário, bio e status online sem escalar status/papel.
create or replace function public.update_my_vet_profile(
  target_consultation_fee_cents integer,
  target_bio text default null,
  target_is_online_now boolean default null
)
returns public.veterinarian_profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  updated_row public.veterinarian_profiles;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  if target_consultation_fee_cents is null
     or target_consultation_fee_cents < 1000
     or target_consultation_fee_cents > 500000 then
    raise exception 'Valor de consulta deve estar entre R$ 10,00 e R$ 5.000,00.'
      using errcode = '22023';
  end if;

  if target_bio is not null and char_length(target_bio) > 600 then
    raise exception 'Biografia deve ter no máximo 600 caracteres.'
      using errcode = '22023';
  end if;

  update public.veterinarian_profiles
  set consultation_fee_cents = target_consultation_fee_cents,
      bio = nullif(btrim(target_bio), ''),
      is_online_now = coalesce(target_is_online_now, is_online_now),
      updated_at = now()
  where user_id = actor_id
    and status = 'approved'
  returning * into updated_row;

  if not found then
    raise exception 'Perfil veterinário aprovado não encontrado para sua conta.'
      using errcode = 'P0002';
  end if;

  return updated_row;
end;
$$;

revoke all on function public.update_my_vet_profile(integer, text, boolean) from public, anon;
grant execute on function public.update_my_vet_profile(integer, text, boolean) to authenticated;

-- ============================================================================
-- 2. CORREÇÃO DA POLICY DE STORAGE (PET-AVATARS PARA VETERINÁRIOS DESIGNADOS)
-- ============================================================================

drop policy if exists "Authorized users can read DrVet storage objects" on storage.objects;
create policy "Authorized users can read DrVet storage objects"
  on storage.objects for select to authenticated
  using (
    bucket_id in ('pet-avatars', 'exam-reports', 'clinical-attachments')
    and (
      public.is_admin()
      or (
        bucket_id = 'pet-avatars'
        and (
          (storage.foldername(name))[1] = (select auth.uid()::text)
          or exists (
            select 1
            from public.pets p
            where p.id::text = (storage.foldername(name))[2]
              and (
                p.owner_id = (select auth.uid())
                or public.can_access_pet_as_professional(p.id)
              )
          )
        )
      )
      or (
        bucket_id in ('exam-reports', 'clinical-attachments')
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
    )
  );

-- ============================================================================
-- 3. CIÊNCIA DE DOCUMENTOS E TERMOS LEGAIS PERSISTIDA NO BANCO
-- ============================================================================

create table if not exists public.legal_acknowledgements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  document_key text not null,
  document_version text not null,
  acknowledged_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint legal_ack_key_len check (char_length(btrim(document_key)) between 2 and 80),
  constraint legal_ack_ver_len check (char_length(btrim(document_version)) between 1 and 40),
  unique (user_id, document_key, document_version)
);

drop trigger if exists set_legal_acknowledgements_updated_at on public.legal_acknowledgements;
create trigger set_legal_acknowledgements_updated_at
  before update on public.legal_acknowledgements
  for each row execute function public.set_updated_at();

alter table public.legal_acknowledgements enable row level security;

revoke all on table public.legal_acknowledgements from anon, authenticated;
grant select, insert on table public.legal_acknowledgements to authenticated;

drop policy if exists "Users read own legal acknowledgements" on public.legal_acknowledgements;
create policy "Users read own legal acknowledgements"
  on public.legal_acknowledgements for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

drop policy if exists "Users insert own legal acknowledgements" on public.legal_acknowledgements;
create policy "Users insert own legal acknowledgements"
  on public.legal_acknowledgements for insert to authenticated
  with check (user_id = (select auth.uid()));

-- ============================================================================
-- 4. NOTAS FISCAIS DE SERVIÇO (NFSe / CONCILIAÇÃO NO /comissoes)
-- ============================================================================

create table if not exists public.fiscal_invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  veterinarian_id uuid not null references public.profiles(id) on delete cascade,
  invoice_number text not null unique,
  period_label text not null,
  total_cents integer not null,
  tax_id text not null,
  verification_code text not null unique,
  status text not null default 'requested' check (status in ('requested', 'issued', 'cancelled')),
  provider text not null default 'drvet_fiscal' check (provider in ('drvet_fiscal', 'bling', 'omie')),
  notes text,
  issued_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fiscal_invoice_period_len check (char_length(btrim(period_label)) between 2 and 60),
  constraint fiscal_invoice_total_positive check (total_cents > 0),
  constraint fiscal_invoice_tax_id_len check (char_length(btrim(tax_id)) between 11 and 24),
  constraint fiscal_invoice_notes_len check (notes is null or char_length(notes) <= 500)
);

create index if not exists idx_fiscal_invoices_vet_created
  on public.fiscal_invoices(veterinarian_id, created_at desc);

drop trigger if exists set_fiscal_invoices_updated_at on public.fiscal_invoices;
create trigger set_fiscal_invoices_updated_at
  before update on public.fiscal_invoices
  for each row execute function public.set_updated_at();

alter table public.fiscal_invoices enable row level security;

revoke all on table public.fiscal_invoices from anon, authenticated;
grant select on table public.fiscal_invoices to authenticated;

drop policy if exists "Authorized users view fiscal invoices" on public.fiscal_invoices;
create policy "Authorized users view fiscal invoices"
  on public.fiscal_invoices for select to authenticated
  using (
    veterinarian_id = (select auth.uid())
    or public.has_organization_role(
      organization_id,
      array['owner', 'admin', 'billing']::public.organization_role[]
    )
    or public.is_admin()
  );

create or replace function public.request_fiscal_invoice(
  target_period_label text,
  target_total_cents integer,
  target_tax_id text,
  target_provider text default 'drvet_fiscal',
  target_notes text default null
)
returns public.fiscal_invoices
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  target_org_id uuid;
  clean_tax_id text := regexp_replace(coalesce(target_tax_id, ''), '[^0-9A-Za-z./-]', '', 'g');
  gen_number text;
  gen_code text;
  created_invoice public.fiscal_invoices;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  if target_total_cents is null or target_total_cents <= 0 then
    raise exception 'Valor da nota fiscal deve ser positivo.' using errcode = '22023';
  end if;

  if char_length(btrim(coalesce(target_period_label, ''))) not between 2 and 60 then
    raise exception 'Informe uma competência válida.' using errcode = '22023';
  end if;

  if char_length(clean_tax_id) not between 11 and 24 then
    raise exception 'Informe um CPF ou CNPJ válido.' using errcode = '22023';
  end if;

  if target_provider not in ('drvet_fiscal', 'bling', 'omie') then
    raise exception 'Emissor fiscal inválido.' using errcode = '22023';
  end if;

  select m.organization_id into target_org_id
  from public.organization_memberships m
  where m.user_id = actor_id
  order by m.created_at asc
  limit 1;

  if target_org_id is null then
    raise exception 'Você precisa estar vinculado a uma clínica ou organização parceira para solicitar NFSe.'
      using errcode = '42501';
  end if;

  gen_number := 'RPS-' || to_char(now(), 'YYYYMM') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  gen_code := 'NF-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));

  insert into public.fiscal_invoices (
    organization_id,
    veterinarian_id,
    invoice_number,
    period_label,
    total_cents,
    tax_id,
    verification_code,
    status,
    provider,
    notes
  )
  values (
    target_org_id,
    actor_id,
    gen_number,
    btrim(target_period_label),
    target_total_cents,
    clean_tax_id,
    gen_code,
    'requested',
    target_provider,
    nullif(btrim(target_notes), '')
  )
  returning * into created_invoice;

  return created_invoice;
end;
$$;

revoke all on function public.request_fiscal_invoice(text, integer, text, text, text) from public, anon;
grant execute on function public.request_fiscal_invoice(text, integer, text, text, text) to authenticated;

create or replace function public.update_fiscal_invoice_status(
  target_invoice uuid,
  next_status text
)
returns public.fiscal_invoices
language plpgsql
security definer
set search_path = ''
as $$
declare
  inv public.fiscal_invoices;
  updated_inv public.fiscal_invoices;
begin
  if auth.uid() is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  if next_status not in ('requested', 'issued', 'cancelled') then
    raise exception 'Status fiscal inválido.' using errcode = '22023';
  end if;

  select * into inv from public.fiscal_invoices where id = target_invoice;
  if not found then
    raise exception 'Nota fiscal não encontrada.' using errcode = 'P0002';
  end if;

  if not (
    public.is_admin()
    or public.has_organization_role(
      inv.organization_id,
      array['owner', 'admin', 'billing']::public.organization_role[]
    )
  ) then
    raise exception 'Sem permissão para alterar status fiscal.' using errcode = '42501';
  end if;

  update public.fiscal_invoices
  set status = next_status,
      issued_at = case when next_status = 'issued' then coalesce(issued_at, now()) else issued_at end,
      updated_at = now()
  where id = target_invoice
  returning * into updated_inv;

  return updated_inv;
end;
$$;

revoke all on function public.update_fiscal_invoice_status(uuid, text) from public, anon;
grant execute on function public.update_fiscal_invoice_status(uuid, text) to authenticated;

-- ============================================================================
-- 5. ATRIBUIÇÃO DE CUPONS E QR CODE PARCEIRO (PERSISTÊNCIA NO ONBOARDING)
-- ============================================================================

create table if not exists public.partner_attributions (
  id uuid primary key default gen_random_uuid(),
  tutor_id uuid not null references public.profiles(id) on delete cascade,
  partner_listing_id uuid references public.partner_listings(id) on delete set null,
  organization_id uuid references public.organizations(id) on delete set null,
  coupon_code text not null,
  discount_percent integer not null default 0 check (discount_percent between 0 and 80),
  source text not null default 'qr_onboarding',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint partner_attr_coupon_len check (char_length(btrim(coupon_code)) between 2 and 32),
  unique (tutor_id, coupon_code)
);

create index if not exists idx_partner_attributions_tutor_active
  on public.partner_attributions(tutor_id, active, updated_at desc);

drop trigger if exists set_partner_attributions_updated_at on public.partner_attributions;
create trigger set_partner_attributions_updated_at
  before update on public.partner_attributions
  for each row execute function public.set_updated_at();

alter table public.partner_attributions enable row level security;

revoke all on table public.partner_attributions from anon, authenticated;
grant select on table public.partner_attributions to authenticated;

drop policy if exists "Authorized users view partner attributions" on public.partner_attributions;
create policy "Authorized users view partner attributions"
  on public.partner_attributions for select to authenticated
  using (
    tutor_id = (select auth.uid())
    or public.is_admin()
    or (
      organization_id is not null
      and public.has_organization_role(
        organization_id,
        array['owner', 'admin']::public.organization_role[]
      )
    )
  );

create or replace function public.record_partner_attribution(target_coupon text)
returns public.partner_attributions
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  normalized_coupon text := upper(btrim(coalesce(target_coupon, '')));
  listing public.partner_listings;
  saved_row public.partner_attributions;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  if char_length(normalized_coupon) not between 2 and 32 then
    raise exception 'Código de cupom inválido.' using errcode = '22023';
  end if;

  select * into listing
  from public.partner_listings
  where upper(coupon_code) = normalized_coupon
    and active = true
  order by created_at desc
  limit 1;

  if not found then
    raise exception 'Cupom parceiro não encontrado ou inativo.' using errcode = 'P0002';
  end if;

  update public.partner_attributions
  set active = false, updated_at = now()
  where tutor_id = actor_id and coupon_code <> listing.coupon_code and active = true;

  insert into public.partner_attributions (
    tutor_id,
    partner_listing_id,
    organization_id,
    coupon_code,
    discount_percent,
    source,
    active
  )
  values (
    actor_id,
    listing.id,
    listing.organization_id,
    listing.coupon_code,
    listing.discount_percent,
    'qr_onboarding',
    true
  )
  on conflict (tutor_id, coupon_code) do update
  set partner_listing_id = excluded.partner_listing_id,
      organization_id = excluded.organization_id,
      discount_percent = excluded.discount_percent,
      active = true,
      updated_at = now()
  returning * into saved_row;

  return saved_row;
end;
$$;

revoke all on function public.record_partner_attribution(text) from public, anon;
grant execute on function public.record_partner_attribution(text) to authenticated;

-- ============================================================================
-- 6. SOLICITAÇÕES DE CREDENCIAMENTO (VETERINÁRIO / PARCEIRO B2B) -> ADMIN
-- ============================================================================

create table if not exists public.role_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  requested_role text not null check (requested_role in ('veterinarian', 'partner')),
  organization_name text not null,
  document_id text not null,
  registration_region text check (registration_region is null or registration_region ~ '^[A-Z]{2}$'),
  specialty text check (specialty is null or char_length(specialty) <= 120),
  city text check (city is null or char_length(city) <= 80),
  state text check (state is null or state ~ '^[A-Z]{2}$'),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewer_notes text check (reviewer_notes is null or char_length(reviewer_notes) <= 500),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint role_app_org_len check (char_length(btrim(organization_name)) between 2 and 140),
  constraint role_app_doc_len check (char_length(btrim(document_id)) between 2 and 32)
);

create index if not exists idx_role_applications_status_created
  on public.role_applications(status, created_at desc);

drop trigger if exists set_role_applications_updated_at on public.role_applications;
create trigger set_role_applications_updated_at
  before update on public.role_applications
  for each row execute function public.set_updated_at();

alter table public.role_applications enable row level security;

revoke all on table public.role_applications from anon, authenticated;
grant select on table public.role_applications to authenticated;

drop policy if exists "Applicants and admins view role applications" on public.role_applications;
create policy "Applicants and admins view role applications"
  on public.role_applications for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

create or replace function public.submit_role_application(
  target_requested_role text,
  target_organization_name text,
  target_document_id text,
  target_registration_region text default null,
  target_specialty text default null,
  target_city text default null,
  target_state text default null
)
returns public.role_applications
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  clean_uf text := nullif(upper(btrim(coalesce(target_registration_region, ''))), '');
  clean_state text := nullif(upper(btrim(coalesce(target_state, ''))), '');
  created_app public.role_applications;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  if target_requested_role not in ('veterinarian', 'partner') then
    raise exception 'Tipo de credenciamento inválido.' using errcode = '22023';
  end if;

  if char_length(btrim(coalesce(target_organization_name, ''))) not between 2 and 140 then
    raise exception 'Informe o nome da clínica, consultório ou estabelecimento.' using errcode = '22023';
  end if;

  if char_length(btrim(coalesce(target_document_id, ''))) not between 2 and 32 then
    raise exception 'Informe o CRMV (veterinário) ou CNPJ (parceiro).' using errcode = '22023';
  end if;

  if target_requested_role = 'veterinarian' and (clean_uf is null or clean_uf !~ '^[A-Z]{2}$') then
    raise exception 'Informe a UF de 2 letras do CRMV.' using errcode = '22023';
  end if;

  if clean_state is not null and clean_state !~ '^[A-Z]{2}$' then
    raise exception 'UF da cidade deve ter 2 letras.' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.role_applications
    where user_id = actor_id and status = 'pending'
  ) then
    raise exception 'Você já possui uma solicitação em análise pela equipe.' using errcode = '23505';
  end if;

  insert into public.role_applications (
    user_id,
    requested_role,
    organization_name,
    document_id,
    registration_region,
    specialty,
    city,
    state,
    status
  )
  values (
    actor_id,
    target_requested_role,
    btrim(target_organization_name),
    btrim(target_document_id),
    clean_uf,
    nullif(btrim(target_specialty), ''),
    nullif(btrim(target_city), ''),
    clean_state,
    'pending'
  )
  returning * into created_app;

  return created_app;
end;
$$;

revoke all on function public.submit_role_application(text, text, text, text, text, text, text) from public, anon;
grant execute on function public.submit_role_application(text, text, text, text, text, text, text) to authenticated;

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
    set role = case when role = 'admin' then 'admin'::public.user_role else app.requested_role::public.user_role end
    where id = app.user_id;

    insert into public.organizations (name, created_by)
    values (app.organization_name, app.user_id)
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
      insert into public.veterinarian_profiles (
        user_id,
        organization_id,
        registration_number,
        registration_region,
        specialty,
        status
      )
      values (
        app.user_id,
        new_org_id,
        app.document_id,
        coalesce(app.registration_region, 'SP'),
        app.specialty,
        'approved'
      )
      on conflict (organization_id, user_id) do update
      set registration_number = excluded.registration_number,
          registration_region = excluded.registration_region,
          specialty = excluded.specialty,
          status = 'approved';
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
        app.organization_name,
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

-- ============================================================================
-- 7. RECEITAS EMITIDAS COM VERIFICAÇÃO POR QR CODE E VISIBILIDADE AO TUTOR
-- ============================================================================

alter table public.prescription_drafts
  add column if not exists status text not null default 'draft',
  add column if not exists issued_at timestamptz,
  add column if not exists verification_code text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'prescription_drafts_status_check'
  ) then
    alter table public.prescription_drafts
      add constraint prescription_drafts_status_check
      check (status in ('draft', 'issued'));
  end if;
end
$$;

create unique index if not exists idx_prescription_drafts_verification_code
  on public.prescription_drafts(verification_code)
  where verification_code is not null;

drop policy if exists "Tutors can read issued prescriptions for own pets" on public.prescription_drafts;
create policy "Tutors can read issued prescriptions for own pets"
  on public.prescription_drafts for select to authenticated
  using (
    status = 'issued'
    and exists (
      select 1 from public.appointments a
      where a.id = prescription_drafts.appointment_id
        and a.tutor_id = (select auth.uid())
    )
  );

-- Impede edição de receita já emitida ao salvar rascunho.
create or replace function public.save_prescription_draft(
  target_appointment uuid,
  target_items jsonb
)
returns public.prescription_drafts
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_appointment public.appointments;
  existing_draft public.prescription_drafts;
  saved_draft public.prescription_drafts;
  item jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select appointment.*
  into current_appointment
  from public.appointments appointment
  where appointment.id = target_appointment
  for update;

  if not found then
    raise exception 'Appointment not found' using errcode = 'P0002';
  end if;

  if current_appointment.veterinarian_id <> auth.uid()
     or current_appointment.status not in ('confirmed', 'completed')
     or (
       current_appointment.status = 'confirmed'
       and current_appointment.starts_at > now()
     )
     or not public.is_approved_veterinarian(
       current_appointment.organization_id,
       auth.uid()
     ) then
    raise exception 'Only the assigned veterinarian can save a prescription draft'
      using errcode = '42501';
  end if;

  select * into existing_draft
  from public.prescription_drafts
  where appointment_id = target_appointment;

  if found and existing_draft.status = 'issued' then
    raise exception 'Esta receita já foi emitida oficialmente e não pode ser alterada.'
      using errcode = '55000';
  end if;

  if target_items is null or jsonb_typeof(target_items) <> 'array' then
    raise exception 'Invalid prescription items' using errcode = '22023';
  end if;

  if jsonb_array_length(target_items) not between 1 and 30 then
    raise exception 'A draft must contain between 1 and 30 items'
      using errcode = '22023';
  end if;

  for item in select value from jsonb_array_elements(target_items)
  loop
    if jsonb_typeof(item) is distinct from 'object'
       or item - array[
         'name',
         'presentation',
         'dose',
         'route',
         'frequency',
         'duration',
         'quantity',
         'instructions'
       ] <> '{}'::jsonb
       or jsonb_typeof(item -> 'name') is distinct from 'string'
       or char_length(btrim(coalesce(item ->> 'name', ''))) not between 1 and 160
       or jsonb_typeof(item -> 'presentation') is distinct from 'string'
       or char_length(item ->> 'presentation') > 120
       or jsonb_typeof(item -> 'dose') is distinct from 'string'
       or char_length(item ->> 'dose') > 250
       or jsonb_typeof(item -> 'route') is distinct from 'string'
       or char_length(item ->> 'route') > 100
       or jsonb_typeof(item -> 'frequency') is distinct from 'string'
       or char_length(item ->> 'frequency') > 160
       or jsonb_typeof(item -> 'duration') is distinct from 'string'
       or char_length(item ->> 'duration') > 160
       or jsonb_typeof(item -> 'quantity') is distinct from 'string'
       or char_length(item ->> 'quantity') > 120
       or jsonb_typeof(item -> 'instructions') is distinct from 'string'
       or char_length(item ->> 'instructions') > 1000 then
      raise exception 'Invalid prescription item' using errcode = '22023';
    end if;
  end loop;

  insert into public.prescription_drafts (
    appointment_id,
    organization_id,
    pet_id,
    veterinarian_id,
    items,
    updated_by,
    status
  )
  values (
    current_appointment.id,
    current_appointment.organization_id,
    current_appointment.pet_id,
    current_appointment.veterinarian_id,
    target_items,
    auth.uid(),
    'draft'
  )
  on conflict (appointment_id) do update
  set items = excluded.items,
      updated_by = excluded.updated_by,
      updated_at = now()
  where public.prescription_drafts.veterinarian_id = auth.uid()
    and public.prescription_drafts.status = 'draft'
  returning * into saved_draft;

  if not found then
    raise exception 'Prescription draft cannot be updated'
      using errcode = '42501';
  end if;

  return saved_draft;
end;
$$;

create or replace function public.issue_prescription(target_appointment uuid)
returns public.prescription_drafts
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  apt public.appointments;
  draft public.prescription_drafts;
  pet_name_text text;
  gen_code text;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  select * into apt
  from public.appointments
  where id = target_appointment;

  if not found then
    raise exception 'Atendimento não encontrado.' using errcode = 'P0002';
  end if;

  if apt.veterinarian_id <> actor_id
     or not public.is_approved_veterinarian(apt.organization_id, actor_id) then
    raise exception 'Somente o veterinário responsável aprovado pode emitir a receita.'
      using errcode = '42501';
  end if;

  select * into draft
  from public.prescription_drafts
  where appointment_id = target_appointment
  for update;

  if not found then
    raise exception 'Salve o rascunho da receita antes de emitir.' using errcode = 'P0002';
  end if;

  if draft.status = 'issued' then
    return draft;
  end if;

  gen_code := 'RX-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));

  update public.prescription_drafts
  set status = 'issued',
      issued_at = now(),
      verification_code = gen_code,
      updated_by = actor_id,
      updated_at = now()
  where id = draft.id
  returning * into draft;

  select p.name into pet_name_text from public.pets p where p.id = apt.pet_id;

  insert into public.notifications (
    recipient_id,
    appointment_id,
    kind,
    title,
    body,
    action_url,
    dedupe_key
  )
  values (
    apt.tutor_id,
    apt.id,
    'appointment_confirmed',
    'Nova receita emitida para ' || coalesce(pet_name_text, 'seu pet'),
    'Código de verificação ' || gen_code || ' disponível para impressão ou uso na farmácia.',
    '/receitas',
    'rx-' || draft.id::text
  )
  on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;

  return draft;
end;
$$;

revoke all on function public.issue_prescription(uuid) from public, anon;
grant execute on function public.issue_prescription(uuid) to authenticated;

create or replace function public.verify_prescription_code(target_code text)
returns table (
  verification_code text,
  status text,
  issued_at timestamptz,
  pet_name text,
  species text,
  veterinarian_name text,
  crmv text,
  items_count integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    d.verification_code,
    d.status,
    d.issued_at,
    p.name as pet_name,
    p.species,
    coalesce(nullif(btrim(prof.display_name), ''), 'Médico-Veterinário') as veterinarian_name,
    'CRMV-' || vp.registration_region || ' ' || vp.registration_number as crmv,
    jsonb_array_length(d.items) as items_count
  from public.prescription_drafts d
  join public.pets p on p.id = d.pet_id
  join public.profiles prof on prof.id = d.veterinarian_id
  join public.veterinarian_profiles vp
    on vp.user_id = d.veterinarian_id and vp.organization_id = d.organization_id
  where d.verification_code = upper(btrim(target_code))
    and d.status = 'issued'
  limit 1;
$$;

revoke all on function public.verify_prescription_code(text) from public;
grant execute on function public.verify_prescription_code(text) to anon, authenticated;

-- ============================================================================
-- 8. PAGAMENTOS PENDENTES COM PIX + LIQUIDAÇÃO AUTOMÁTICA EM COMISSÕES
-- ============================================================================

alter table public.payment_orders
  add column if not exists pix_payload text,
  add column if not exists provider_payment_id text;

create or replace function public.settle_payment_order(
  target_order_id uuid,
  target_reference text default null
)
returns public.payment_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  ord public.payment_orders;
  updated_ord public.payment_orders;
  apt public.appointments;
  tutor_name_text text;
  pet_name_text text;
  vet_net_cents integer;
  comm_ref text;
begin
  select * into ord
  from public.payment_orders
  where id = target_order_id
  for update;

  if not found then
    raise exception 'Pedido de pagamento não encontrado.' using errcode = 'P0002';
  end if;

  if actor_id is not null and not (
    public.is_admin()
    or (
      ord.organization_id is not null
      and public.has_organization_role(
        ord.organization_id,
        array['owner', 'admin', 'billing']::public.organization_role[]
      )
    )
  ) then
    raise exception 'Apenas administradores, financeiro da clínica ou webhooks autorizados podem dar baixa no pagamento.'
      using errcode = '42501';
  end if;

  if ord.status = 'paid' then
    return ord;
  end if;

  update public.payment_orders
  set status = 'paid',
      paid_at = coalesce(paid_at, now()),
      external_reference = coalesce(nullif(btrim(target_reference), ''), external_reference),
      updated_at = now()
  where id = ord.id
  returning * into updated_ord;

  if updated_ord.subscription_id is not null then
    update public.pet_subscriptions
    set status = 'active',
        updated_at = now()
    where id = updated_ord.subscription_id
      and status = 'paused';
  end if;

  if updated_ord.appointment_id is not null then
    select * into apt
    from public.appointments
    where id = updated_ord.appointment_id;

    if found then
      if apt.status = 'pending' then
        update public.appointments
        set status = 'confirmed', updated_at = now()
        where id = apt.id;
      end if;

      select coalesce(nullif(btrim(prof.display_name), ''), 'Tutor')
      into tutor_name_text
      from public.profiles prof where prof.id = apt.tutor_id;

      select coalesce(nullif(btrim(p.name), ''), 'Pet')
      into pet_name_text
      from public.pets p where p.id = apt.pet_id;

      vet_net_cents := round((updated_ord.net_amount_cents * 85)::numeric / 100.0)::integer;
      comm_ref := 'COM-' || upper(substr(replace(updated_ord.id::text, '-', ''), 1, 10));

      insert into public.commission_ledger (
        organization_id,
        veterinarian_id,
        appointment_id,
        reference,
        tutor_name,
        pet_name,
        origin,
        gross_amount_cents,
        net_amount_cents,
        status,
        occurred_at
      )
      values (
        apt.organization_id,
        apt.veterinarian_id,
        apt.id,
        comm_ref,
        coalesce(tutor_name_text, 'Tutor'),
        coalesce(pet_name_text, 'Pet'),
        case when apt.kind = 'teleconsultation' then 'teleconsultation'::public.commission_origin else 'in_person'::public.commission_origin end,
        updated_ord.net_amount_cents,
        vet_net_cents,
        'available',
        now()
      )
      on conflict (reference) do nothing;
    end if;
  end if;

  return updated_ord;
end;
$$;

revoke all on function public.settle_payment_order(uuid, text) from public, anon;
grant execute on function public.settle_payment_order(uuid, text) to authenticated;

create or replace function public.create_pending_appointment_order(
  target_appointment uuid,
  target_method public.payment_method default 'pix',
  target_coupon text default null,
  target_pix_payload text default null,
  target_provider_id text default null
)
returns public.payment_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  apt public.appointments;
  pet_row public.pets;
  vet_fee integer := 18000;
  discount_pct integer := 0;
  club_pct integer := 0;
  coupon_pct integer := 0;
  discount_val integer := 0;
  net_val integer := 18000;
  effective_coupon text := nullif(upper(btrim(coalesce(target_coupon, ''))), '');
  existing_pending public.payment_orders;
  saved_order public.payment_orders;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  select * into apt
  from public.appointments
  where id = target_appointment;

  if not found or (apt.tutor_id <> actor_id and not public.is_admin()) then
    raise exception 'Consulta não encontrada ou sem permissão de pagamento.'
      using errcode = '42501';
  end if;

  if apt.status = 'cancelled' then
    raise exception 'Não é possível gerar cobrança para uma consulta cancelada.'
      using errcode = '22023';
  end if;

  if exists (
    select 1 from public.payment_orders
    where appointment_id = target_appointment and status = 'paid'
  ) then
    raise exception 'Esta consulta já possui pagamento confirmado.'
      using errcode = '23505';
  end if;

  select coalesce(vp.consultation_fee_cents, 18000) into vet_fee
  from public.veterinarian_profiles vp
  where vp.user_id = apt.veterinarian_id
    and vp.organization_id = apt.organization_id
  limit 1;

  vet_fee := coalesce(vet_fee, 18000);

  select * into pet_row from public.pets where id = apt.pet_id;

  select coalesce(max(discount_percent), 0) into club_pct
  from public.pet_subscriptions
  where pet_id = apt.pet_id and status = 'active';

  if effective_coupon is null then
    select pa.coupon_code, pa.discount_percent
    into effective_coupon, coupon_pct
    from public.partner_attributions pa
    where pa.tutor_id = apt.tutor_id and pa.active = true
    order by pa.updated_at desc
    limit 1;
  elsif effective_coupon <> '' then
    select coalesce(max(discount_percent), 0) into coupon_pct
    from public.partner_listings
    where upper(coupon_code) = effective_coupon and active = true;

    if coupon_pct = 0 then
      raise exception 'Cupom informado não encontrado ou inativo.'
        using errcode = '22023';
    end if;
  end if;

  discount_pct := greatest(coalesce(club_pct, 0), coalesce(coupon_pct, 0));
  discount_val := round((vet_fee * discount_pct)::numeric / 100.0)::integer;
  net_val := greatest(0, vet_fee - discount_val);

  select * into existing_pending
  from public.payment_orders
  where appointment_id = target_appointment and status = 'pending'
  order by created_at desc
  limit 1;

  if found then
    update public.payment_orders
    set amount_cents = vet_fee,
        discount_cents = discount_val,
        net_amount_cents = net_val,
        method = target_method,
        pix_payload = coalesce(target_pix_payload, pix_payload),
        provider_payment_id = coalesce(target_provider_id, provider_payment_id),
        updated_at = now()
    where id = existing_pending.id
    returning * into saved_order;
    return saved_order;
  end if;

  insert into public.payment_orders (
    user_id,
    organization_id,
    appointment_id,
    kind,
    description,
    amount_cents,
    discount_cents,
    net_amount_cents,
    method,
    status,
    external_reference,
    pix_payload,
    provider_payment_id
  )
  values (
    apt.tutor_id,
    apt.organization_id,
    apt.id,
    case when apt.kind = 'teleconsultation' then 'teleconsultation'::public.payment_kind else 'pharmacy'::public.payment_kind end,
    'Atendimento Veterinário — ' || coalesce(pet_row.name, 'Pet'),
    vet_fee,
    discount_val,
    net_val,
    target_method,
    'pending',
    'PAY-' || upper(substr(replace(apt.id::text, '-', ''), 1, 8)),
    target_pix_payload,
    target_provider_id
  )
  returning * into saved_order;

  return saved_order;
end;
$$;

revoke all on function public.create_pending_appointment_order(uuid, public.payment_method, text, text, text) from public, anon;
grant execute on function public.create_pending_appointment_order(uuid, public.payment_method, text, text, text) to authenticated;

-- Atualiza create_teleconsultation_payment para usar honorário real do veterinário e registrar comissão.
create or replace function public.create_teleconsultation_payment(
  target_appointment uuid,
  target_method public.payment_method default 'pix',
  target_coupon text default null
)
returns public.payment_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  created_order public.payment_orders;
begin
  if not public.is_admin() then
    -- Tutores geram cobrança pendente (PIX QR / gateway) via create_pending_appointment_order.
    return public.create_pending_appointment_order(target_appointment, target_method, target_coupon, null, null);
  end if;

  created_order := public.create_pending_appointment_order(target_appointment, target_method, target_coupon, null, null);
  return public.settle_payment_order(created_order.id, created_order.external_reference);
end;
$$;

-- ============================================================================
-- 9. REALTIME PUBLICATION COMPLETA PARA MENSAGENS, SESSÕES E PAGAMENTOS
-- ============================================================================

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'teleconsultation_messages'
  ) then
    alter publication supabase_realtime add table public.teleconsultation_messages;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'teleconsultation_sessions'
  ) then
    alter publication supabase_realtime add table public.teleconsultation_sessions;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'payment_orders'
  ) then
    alter publication supabase_realtime add table public.payment_orders;
  end if;
end
$$;

-- ============================================================================
-- 10. CONTA DE REPASSE / CHAVE PIX DO VETERINÁRIO
-- ============================================================================

grant insert, update on table public.payout_accounts to authenticated;

create or replace function public.upsert_my_payout_account(
  target_provider text,
  target_label text,
  target_pix_key text
)
returns public.payout_accounts
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  target_org_id uuid;
  clean_provider text := lower(btrim(coalesce(target_provider, 'asaas')));
  clean_label text := btrim(coalesce(target_label, ''));
  clean_pix text := btrim(coalesce(target_pix_key, ''));
  saved_account public.payout_accounts;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  if clean_provider not in ('asaas', 'mercadopago') then
    raise exception 'Provedor inválido. Escolha asaas ou mercadopago.' using errcode = '22023';
  end if;

  if char_length(clean_label) not between 3 and 160 then
    raise exception 'Informe a identificação da conta bancária ou titular.' using errcode = '22023';
  end if;

  if char_length(clean_pix) not between 5 and 120 then
    raise exception 'Informe uma chave PIX válida.' using errcode = '22023';
  end if;

  select coalesce(vp.organization_id, m.organization_id) into target_org_id
  from public.organization_memberships m
  left join public.veterinarian_profiles vp
    on vp.user_id = m.user_id and vp.organization_id = m.organization_id
  where m.user_id = actor_id
  order by m.created_at asc
  limit 1;

  if target_org_id is null then
    raise exception 'Vincule-se a uma clínica ou credencie-se como veterinário para configurar repasses.'
      using errcode = '42501';
  end if;

  insert into public.payout_accounts (
    organization_id,
    veterinarian_id,
    provider,
    provider_connected,
    payout_account_label,
    pix_key_masked
  )
  values (
    target_org_id,
    actor_id,
    clean_provider,
    true,
    clean_label,
    clean_pix
  )
  on conflict (organization_id, veterinarian_id) do update
  set provider = excluded.provider,
      provider_connected = true,
      payout_account_label = excluded.payout_account_label,
      pix_key_masked = excluded.pix_key_masked,
      updated_at = now()
  returning * into saved_account;

  return saved_account;
end;
$$;

revoke all on function public.upsert_my_payout_account(text, text, text) from public, anon;
grant execute on function public.upsert_my_payout_account(text, text, text) to authenticated;

-- ============================================================================
-- 11. PERMISSÕES EXPLÍCITAS DE TABELAS E FUNÇÕES (GRANTS + RLS)
-- ============================================================================

grant select on table public.pets to authenticated;
grant select on table public.subscription_plans, public.partner_listings to anon, authenticated;
grant insert, update, delete on table
  public.organizations,
  public.organization_memberships,
  public.veterinarian_profiles,
  public.commission_ledger,
  public.anticipation_requests
  to authenticated;

grant execute on function public.settle_payment_order(uuid, text) to authenticated, service_role;

-- ============================================================================
-- 12. BACKFILL DE PERFIS PARA USUÁRIOS JÁ EXISTENTES EM auth.users
-- ============================================================================

insert into public.profiles (id, display_name, email, role)
select
  u.id,
  left(coalesce(nullif(btrim(u.raw_user_meta_data ->> 'display_name'), ''), ''), 120),
  u.email,
  case
    when u.email = 'admin@drvet.local' then 'admin'::public.user_role
    when u.email in ('camila.vet@drvet.local', 'rafael.vet@drvet.local') then 'veterinarian'::public.user_role
    else 'tutor'::public.user_role
  end
from auth.users u
on conflict (id) do update
set email = coalesce(excluded.email, public.profiles.email),
    display_name = case
      when public.profiles.display_name = '' then excluded.display_name
      else public.profiles.display_name
    end,
    role = case
      when excluded.email = 'admin@drvet.local' then 'admin'::public.user_role
      else public.profiles.role
    end;

-- ============================================================================
-- 13. SUPORTE ADMINISTRATIVO EM transition_appointment
-- ============================================================================

create or replace function public.transition_appointment(
  target_appointment uuid,
  next_status public.appointment_status
)
returns public.appointments
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_appointment public.appointments;
  is_assigned_veterinarian boolean;
  is_authorized_owner boolean;
  is_global_admin boolean := public.is_admin();
begin
  select appointment.*
  into current_appointment
  from public.appointments appointment
  where appointment.id = target_appointment
  for update;

  if not found then
    raise exception 'Appointment not found' using errcode = 'P0002';
  end if;

  is_assigned_veterinarian :=
    current_appointment.veterinarian_id = auth.uid()
    and public.is_approved_veterinarian(
      current_appointment.organization_id,
      auth.uid()
    );
  is_authorized_owner :=
    is_global_admin
    or current_appointment.tutor_id = auth.uid()
    or public.has_organization_role(
      current_appointment.organization_id,
      array['owner', 'admin']::public.organization_role[]
    );

  if next_status = 'cancelled' then
    if not (is_authorized_owner or is_assigned_veterinarian) then
      raise exception 'Not authorized to cancel this appointment'
        using errcode = '42501';
    end if;
    if current_appointment.status not in ('pending', 'confirmed')
       or (current_appointment.starts_at <= now() and not is_global_admin) then
      raise exception 'Appointment can no longer be cancelled'
        using errcode = '22023';
    end if;
  elsif next_status = 'confirmed' then
    if (not is_assigned_veterinarian and not is_global_admin)
       or current_appointment.status <> 'pending'
       or current_appointment.starts_at <= now() then
      raise exception 'Appointment cannot be confirmed'
        using errcode = '42501';
    end if;
  elsif next_status = 'completed' then
    if (not is_assigned_veterinarian and not is_global_admin)
       or current_appointment.status <> 'confirmed'
       or (current_appointment.ends_at > now() and not is_global_admin) then
      raise exception 'Appointment cannot be completed'
        using errcode = '42501';
    end if;
  else
    raise exception 'Unsupported appointment status transition'
      using errcode = '22023';
  end if;

  update public.appointments
  set status = next_status
  where id = target_appointment
  returning * into current_appointment;

  return current_appointment;
end;
$$;

notify pgrst, 'reload schema';

-- ============================================================================
-- MIGRATION: 20261124000100_security_indexes_and_audit_logs.sql
-- ============================================================================
-- Fase 3 / Fase 5 (Incremental): Índices para paginação/filtros, reforço de grant em pets e tabela audit_logs.
-- Migration incremental segura (não altera histórico das migrations anteriores 1..13).

-- 1. Reforço idempotente de permissão SELECT em public.pets para usuários autenticados (sujeito às políticas RLS).
grant select on table public.pets to authenticated;

-- 2. Índices compostos para paginação e filtragem por tutor, veterinário, clínica, status e período.
create index if not exists pets_owner_name_idx
  on public.pets (owner_id, name);

create index if not exists appointments_tutor_status_starts_idx
  on public.appointments (tutor_id, status, starts_at desc);

create index if not exists appointments_vet_status_starts_idx
  on public.appointments (veterinarian_id, status, starts_at desc);

create index if not exists vaccination_records_org_administered_idx
  on public.vaccination_records (organization_id, administered_on desc);

create index if not exists exam_orders_org_status_requested_idx
  on public.exam_orders (organization_id, status, requested_at desc);

-- 3. Tabela persistente de trilha de auditoria (escrita exclusivamente server-side via service_role).
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  event text not null check (char_length(btrim(event)) between 2 and 120),
  resource text not null check (char_length(btrim(resource)) between 2 and 120),
  action text not null check (char_length(btrim(action)) between 2 and 80),
  outcome text not null check (outcome in ('allowed', 'denied', 'error', 'rate_limited')),
  status_code integer,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create index if not exists audit_logs_created_idx
  on public.audit_logs (created_at desc);

create index if not exists audit_logs_actor_created_idx
  on public.audit_logs (actor_id, created_at desc);

create index if not exists audit_logs_event_outcome_idx
  on public.audit_logs (event, outcome, created_at desc);

alter table public.audit_logs enable row level security;

revoke all on table public.audit_logs from anon, authenticated;
grant select on table public.audit_logs to authenticated;

drop policy if exists "Global admins can read audit logs" on public.audit_logs;
create policy "Global admins can read audit logs"
  on public.audit_logs for select to authenticated
  using (public.is_admin());

notify pgrst, 'reload schema';

-- ============================================================================
-- MIGRATION: 20261124000200_mvp_architecture_readiness.sql
-- ============================================================================
-- Migration 15 (FASE 6 — Prontidão de Arquitetura MVP):
-- 1) Idempotência e auditoria de webhooks financeiros (webhook_events)
-- 2) Consentimento bilateral LGPD/CFMV para gravação de teleconsulta (teleconsultation_consents + RPC record_teleconsultation_consent)
-- 3) Fila desacoplada de notificações E-mail / WhatsApp / Push (notification_outbox)

create table if not exists public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  event_id text not null,
  event_type text not null,
  order_id uuid references public.payment_orders(id) on delete set null,
  payload_hash text not null,
  status text not null default 'processed' check (status in ('processed', 'ignored', 'failed')),
  processed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint webhook_events_provider_event_uidx unique (provider, event_id)
);

alter table public.webhook_events enable row level security;

drop policy if exists "Admins view webhook events" on public.webhook_events;
create policy "Admins view webhook events"
  on public.webhook_events for select to authenticated
  using (public.is_admin());

revoke all on table public.webhook_events from public, anon, authenticated;
grant select on table public.webhook_events to authenticated;

create table if not exists public.teleconsultation_consents (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null unique references public.teleconsultation_sessions(id) on delete cascade,
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  tutor_id uuid not null references public.profiles(id) on delete cascade,
  veterinarian_id uuid not null references public.profiles(id) on delete cascade,
  policy_version text not null default 'v1-lgpd-cfmv-2026',
  tutor_consented_at timestamptz,
  tutor_revoked_at timestamptz,
  vet_consented_at timestamptz,
  vet_revoked_at timestamptz,
  retention_days integer not null default 1825 check (retention_days >= 365),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists teleconsultation_consents_appointment_idx
  on public.teleconsultation_consents (appointment_id);

drop trigger if exists set_teleconsultation_consents_updated_at on public.teleconsultation_consents;
create trigger set_teleconsultation_consents_updated_at
  before update on public.teleconsultation_consents
  for each row execute function public.set_updated_at();

alter table public.teleconsultation_consents enable row level security;

drop policy if exists "Session participants or admins read consents" on public.teleconsultation_consents;
create policy "Session participants or admins read consents"
  on public.teleconsultation_consents for select to authenticated
  using (
    public.is_admin()
    or tutor_id = (select auth.uid())
    or veterinarian_id = (select auth.uid())
  );

revoke all on table public.teleconsultation_consents from public, anon, authenticated;
grant select on table public.teleconsultation_consents to authenticated;

create or replace function public.record_teleconsultation_consent(
  target_session uuid,
  consent_granted boolean
)
returns public.teleconsultation_consents
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  sess public.teleconsultation_sessions;
  consent_row public.teleconsultation_consents;
  now_ts timestamptz := now();
  tutor_active boolean;
  vet_active boolean;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  select * into sess
  from public.teleconsultation_sessions
  where id = target_session;

  if not found then
    raise exception 'Sessão de teleconsulta não encontrada.' using errcode = 'P0002';
  end if;

  if actor_id <> sess.tutor_id and actor_id <> sess.veterinarian_id then
    raise exception 'Somente o tutor ou o veterinário da sessão pode registrar consentimento próprio.' using errcode = '42501';
  end if;

  if sess.status = 'ended' then
    raise exception 'Não é possível alterar consentimento de uma sessão já encerrada.' using errcode = '55000';
  end if;

  insert into public.teleconsultation_consents (
    session_id,
    appointment_id,
    tutor_id,
    veterinarian_id
  )
  values (
    sess.id,
    sess.appointment_id,
    sess.tutor_id,
    sess.veterinarian_id
  )
  on conflict (session_id) do nothing;

  if actor_id = sess.tutor_id then
    update public.teleconsultation_consents
    set
      tutor_consented_at = case when consent_granted then now_ts else tutor_consented_at end,
      tutor_revoked_at = case when consent_granted then null else now_ts end,
      updated_at = now_ts
    where session_id = sess.id
    returning * into consent_row;
  else
    update public.teleconsultation_consents
    set
      vet_consented_at = case when consent_granted then now_ts else vet_consented_at end,
      vet_revoked_at = case when consent_granted then null else now_ts end,
      updated_at = now_ts
    where session_id = sess.id
    returning * into consent_row;
  end if;

  tutor_active := consent_row.tutor_consented_at is not null
    and (consent_row.tutor_revoked_at is null or consent_row.tutor_consented_at > consent_row.tutor_revoked_at);
  vet_active := consent_row.vet_consented_at is not null
    and (consent_row.vet_revoked_at is null or consent_row.vet_consented_at > consent_row.vet_revoked_at);

  update public.teleconsultation_sessions
  set
    recording_consent = (tutor_active and vet_active),
    updated_at = now_ts
  where id = sess.id;

  return consent_row;
end;
$$;

revoke all on function public.record_teleconsultation_consent(uuid, boolean) from public, anon;
grant execute on function public.record_teleconsultation_consent(uuid, boolean) to authenticated;

create table if not exists public.notification_outbox (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references public.profiles(id) on delete cascade,
  channel text not null check (channel in ('email', 'whatsapp', 'push')),
  template_key text not null,
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  provider_message_id text,
  scheduled_for timestamptz not null default now(),
  sent_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists notification_outbox_status_sched_idx
  on public.notification_outbox (status, scheduled_for asc);

drop trigger if exists set_notification_outbox_updated_at on public.notification_outbox;
create trigger set_notification_outbox_updated_at
  before update on public.notification_outbox
  for each row execute function public.set_updated_at();

alter table public.notification_outbox enable row level security;

drop policy if exists "Recipients or admins view notification outbox" on public.notification_outbox;
create policy "Recipients or admins view notification outbox"
  on public.notification_outbox for select to authenticated
  using (
    public.is_admin()
    or recipient_user_id = (select auth.uid())
  );

revoke all on table public.notification_outbox from public, anon, authenticated;
grant select on table public.notification_outbox to authenticated;

notify pgrst, 'reload schema';

-- ============================================================================
-- MIGRATION: 20261125000100_vet_photo_and_facial_biometrics.sql
-- ============================================================================
-- Migration 16: Foto profissional no cadastro de veterinário (vet-avatars + avatar_path)
-- e sistema completo de Biometria Facial no login (facial_biometrics + facial_biometric_verifications).

-- ============================================================================
-- 1. LOCAL DA FOTO DO VETERINÁRIO (COLUNAS + BUCKET + POLICIES)
-- ============================================================================

alter table public.profiles
  add column if not exists avatar_path text;

alter table public.veterinarian_profiles
  add column if not exists avatar_path text;

alter table public.role_applications
  add column if not exists avatar_path text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_avatar_path_check'
  ) then
    alter table public.profiles
      add constraint profiles_avatar_path_check
      check (
        avatar_path is null
        or (
          char_length(btrim(avatar_path)) between 5 and 300
          and position('..' in avatar_path) = 0
        )
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'vet_profiles_avatar_path_check'
  ) then
    alter table public.veterinarian_profiles
      add constraint vet_profiles_avatar_path_check
      check (
        avatar_path is null
        or (
          char_length(btrim(avatar_path)) between 5 and 300
          and position('..' in avatar_path) = 0
        )
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'role_applications_avatar_path_check'
  ) then
    alter table public.role_applications
      add constraint role_applications_avatar_path_check
      check (
        avatar_path is null
        or (
          char_length(btrim(avatar_path)) between 5 and 300
          and position('..' in avatar_path) = 0
        )
      );
  end if;
end
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'vet-avatars',
  'vet-avatars',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can view veterinarian avatars" on storage.objects;
create policy "Public can view veterinarian avatars"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'vet-avatars');

drop policy if exists "Authorized users can upload veterinarian avatars" on storage.objects;
create policy "Authorized users can upload veterinarian avatars"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'vet-avatars'
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = (select auth.uid()::text)
      or exists (
        select 1
        from public.organizations o
        where o.id::text = (storage.foldername(name))[1]
          and public.has_organization_role(
            o.id,
            array['owner', 'admin']::public.organization_role[]
          )
      )
    )
  );

drop policy if exists "Authorized users can update veterinarian avatars" on storage.objects;
create policy "Authorized users can update veterinarian avatars"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'vet-avatars'
    and (
      public.is_admin()
      or owner = (select auth.uid())
      or (storage.foldername(name))[1] = (select auth.uid()::text)
      or exists (
        select 1
        from public.organizations o
        where o.id::text = (storage.foldername(name))[1]
          and public.has_organization_role(
            o.id,
            array['owner', 'admin']::public.organization_role[]
          )
      )
    )
  )
  with check (
    bucket_id = 'vet-avatars'
    and (
      public.is_admin()
      or owner = (select auth.uid())
      or (storage.foldername(name))[1] = (select auth.uid()::text)
      or exists (
        select 1
        from public.organizations o
        where o.id::text = (storage.foldername(name))[1]
          and public.has_organization_role(
            o.id,
            array['owner', 'admin']::public.organization_role[]
          )
      )
    )
  );

drop policy if exists "Authorized users can delete veterinarian avatars" on storage.objects;
create policy "Authorized users can delete veterinarian avatars"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'vet-avatars'
    and (
      public.is_admin()
      or owner = (select auth.uid())
      or (storage.foldername(name))[1] = (select auth.uid()::text)
      or exists (
        select 1
        from public.organizations o
        where o.id::text = (storage.foldername(name))[1]
          and public.has_organization_role(
            o.id,
            array['owner', 'admin']::public.organization_role[]
          )
      )
    )
  );

-- ============================================================================
-- 2. ATUALIZAÇÃO DAS RPCS DE CADASTRO E CATÁLOGO DE VETERINÁRIOS COM FOTO
-- ============================================================================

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
  avatar_path text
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
    coalesce(vp.avatar_path, p.avatar_path) as avatar_path
  from public.veterinarian_profiles vp
  join public.profiles p on p.id = vp.user_id
  join public.organizations o on o.id = vp.organization_id
  where vp.status = 'approved'
  order by vp.is_online_now desc, open_slots_count desc, p.display_name asc;
$$;

revoke all on function public.get_public_veterinarians() from public;
grant execute on function public.get_public_veterinarians() to anon, authenticated;

drop function if exists public.add_veterinarian(uuid, uuid, text, text, text);
create or replace function public.add_veterinarian(
  target_organization uuid,
  target_user uuid,
  target_registration_number text,
  target_registration_region text,
  target_specialty text default null,
  target_avatar_path text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_avatar text := nullif(btrim(coalesce(target_avatar_path, '')), '');
begin
  if auth.uid() is null
     or not public.has_organization_role(
       target_organization,
       array['owner', 'admin']::public.organization_role[]
     ) then
    raise exception 'Not authorized to add a veterinarian'
      using errcode = '42501';
  end if;

  if not exists (select 1 from public.profiles where id = target_user) then
    raise exception 'User profile not found' using errcode = 'P0002';
  end if;

  if char_length(btrim(target_registration_number)) not between 1 and 32
     or target_registration_region !~ '^[A-Z]{2}$'
     or (target_specialty is not null and char_length(target_specialty) > 120) then
    raise exception 'Invalid veterinarian registration data'
      using errcode = '22023';
  end if;

  if clean_avatar is not null and (char_length(clean_avatar) not between 5 and 300 or position('..' in clean_avatar) > 0) then
    raise exception 'Caminho da foto profissional inválido.' using errcode = '22023';
  end if;

  insert into public.organization_memberships (organization_id, user_id, role)
  values (target_organization, target_user, 'veterinarian')
  on conflict (organization_id, user_id) do update
  set role = 'veterinarian';

  insert into public.veterinarian_profiles (
    user_id,
    organization_id,
    registration_number,
    registration_region,
    specialty,
    avatar_path
  )
  values (
    target_user,
    target_organization,
    btrim(target_registration_number),
    target_registration_region,
    nullif(btrim(target_specialty), ''),
    clean_avatar
  );

  if clean_avatar is not null then
    update public.profiles
    set avatar_path = coalesce(avatar_path, clean_avatar),
        updated_at = now()
    where id = target_user;
  end if;
end;
$$;

revoke all on function public.add_veterinarian(uuid, uuid, text, text, text, text) from public, anon;
grant execute on function public.add_veterinarian(uuid, uuid, text, text, text, text) to authenticated;

drop function if exists public.update_my_vet_profile(integer, text, boolean);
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
  updated_row public.veterinarian_profiles;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  if target_consultation_fee_cents is null
     or target_consultation_fee_cents < 1000
     or target_consultation_fee_cents > 500000 then
    raise exception 'Valor de consulta deve estar entre R$ 10,00 e R$ 5.000,00.'
      using errcode = '22023';
  end if;

  if target_bio is not null and char_length(target_bio) > 600 then
    raise exception 'Biografia deve ter no máximo 600 caracteres.'
      using errcode = '22023';
  end if;

  if clean_avatar is not null and (char_length(clean_avatar) not between 5 and 300 or position('..' in clean_avatar) > 0) then
    raise exception 'Caminho da foto profissional inválido.' using errcode = '22023';
  end if;

  update public.veterinarian_profiles
  set consultation_fee_cents = target_consultation_fee_cents,
      bio = nullif(btrim(target_bio), ''),
      is_online_now = coalesce(target_is_online_now, is_online_now),
      avatar_path = coalesce(clean_avatar, avatar_path),
      updated_at = now()
  where user_id = actor_id
    and status = 'approved'
  returning * into updated_row;

  if not found then
    raise exception 'Perfil veterinário aprovado não encontrado para sua conta.'
      using errcode = 'P0002';
  end if;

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

drop function if exists public.submit_role_application(text, text, text, text, text, text, text);
create or replace function public.submit_role_application(
  target_requested_role text,
  target_organization_name text,
  target_document_id text,
  target_registration_region text default null,
  target_specialty text default null,
  target_city text default null,
  target_state text default null,
  target_avatar_path text default null
)
returns public.role_applications
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  clean_uf text := nullif(upper(btrim(coalesce(target_registration_region, ''))), '');
  clean_state text := nullif(upper(btrim(coalesce(target_state, ''))), '');
  clean_avatar text := nullif(btrim(coalesce(target_avatar_path, '')), '');
  created_app public.role_applications;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  if target_requested_role not in ('veterinarian', 'partner') then
    raise exception 'Tipo de credenciamento inválido.' using errcode = '22023';
  end if;

  if char_length(btrim(coalesce(target_organization_name, ''))) not between 2 and 140 then
    raise exception 'Informe o nome da clínica, consultório ou estabelecimento.' using errcode = '22023';
  end if;

  if char_length(btrim(coalesce(target_document_id, ''))) not between 2 and 32 then
    raise exception 'Informe o CRMV (veterinário) ou CNPJ (parceiro).' using errcode = '22023';
  end if;

  if target_requested_role = 'veterinarian' and (clean_uf is null or clean_uf !~ '^[A-Z]{2}$') then
    raise exception 'Informe a UF de 2 letras do CRMV.' using errcode = '22023';
  end if;

  if clean_state is not null and clean_state !~ '^[A-Z]{2}$' then
    raise exception 'UF da cidade deve ter 2 letras.' using errcode = '22023';
  end if;

  if clean_avatar is not null and (char_length(clean_avatar) not between 5 and 300 or position('..' in clean_avatar) > 0) then
    raise exception 'Caminho da foto profissional inválido.' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.role_applications
    where user_id = actor_id and status = 'pending'
  ) then
    raise exception 'Você já possui uma solicitação em análise pela equipe.' using errcode = '23505';
  end if;

  insert into public.role_applications (
    user_id,
    requested_role,
    organization_name,
    document_id,
    registration_region,
    specialty,
    city,
    state,
    avatar_path,
    status
  )
  values (
    actor_id,
    target_requested_role,
    btrim(target_organization_name),
    btrim(target_document_id),
    clean_uf,
    nullif(btrim(target_specialty), ''),
    nullif(btrim(target_city), ''),
    clean_state,
    clean_avatar,
    'pending'
  )
  returning * into created_app;

  if clean_avatar is not null then
    update public.profiles
    set avatar_path = coalesce(avatar_path, clean_avatar),
        updated_at = now()
    where id = actor_id;
  end if;

  return created_app;
end;
$$;

revoke all on function public.submit_role_application(text, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.submit_role_application(text, text, text, text, text, text, text, text) to authenticated;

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
    values (app.organization_name, app.user_id)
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
      insert into public.veterinarian_profiles (
        user_id,
        organization_id,
        registration_number,
        registration_region,
        specialty,
        avatar_path,
        status
      )
      values (
        app.user_id,
        new_org_id,
        app.document_id,
        coalesce(app.registration_region, 'SP'),
        app.specialty,
        app.avatar_path,
        'approved'
      )
      on conflict (organization_id, user_id) do update
      set registration_number = excluded.registration_number,
          registration_region = excluded.registration_region,
          specialty = excluded.specialty,
          avatar_path = coalesce(excluded.avatar_path, public.veterinarian_profiles.avatar_path),
          status = 'approved';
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
        app.organization_name,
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

-- ============================================================================
-- 3. SISTEMA DE BIOMETRIA FACIAL (CADASTRO E VALIDAÇÃO NO LOGIN)
-- ============================================================================

create table if not exists public.facial_biometrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'revoked', 'pending_recalibration')),
  algorithm text not null default 'drvet-face-descriptor-v1',
  template_hash text not null check (template_hash ~ '^[a-f0-9]{64}$'),
  descriptor_vector jsonb not null check (
    jsonb_typeof(descriptor_vector) = 'array'
    and jsonb_array_length(descriptor_vector) between 32 and 256
  ),
  liveness_score numeric(5,4) not null check (liveness_score >= 0 and liveness_score <= 1),
  device_label text check (device_label is null or char_length(device_label) <= 160),
  enrolled_at timestamptz not null default now(),
  last_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_facial_biometrics_user_status
  on public.facial_biometrics (user_id, status);

drop trigger if exists set_facial_biometrics_updated_at on public.facial_biometrics;
create trigger set_facial_biometrics_updated_at
  before update on public.facial_biometrics
  for each row execute function public.set_updated_at();

alter table public.facial_biometrics enable row level security;

revoke all on table public.facial_biometrics from public, anon, authenticated;
grant select on table public.facial_biometrics to authenticated;

drop policy if exists "Users and admins read own facial biometrics" on public.facial_biometrics;
create policy "Users and admins read own facial biometrics"
  on public.facial_biometrics for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

create table if not exists public.facial_biometric_verifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  biometric_id uuid references public.facial_biometrics(id) on delete set null,
  event_type text not null check (event_type in ('enroll', 'verify_success', 'verify_failed', 'revoke')),
  similarity_score numeric(5,4),
  liveness_score numeric(5,4),
  matched boolean not null default false,
  device_label text check (device_label is null or char_length(device_label) <= 160),
  created_at timestamptz not null default now()
);

create index if not exists idx_facial_biometric_verifications_user_created
  on public.facial_biometric_verifications (user_id, created_at desc);

alter table public.facial_biometric_verifications enable row level security;

revoke all on table public.facial_biometric_verifications from public, anon, authenticated;
grant select on table public.facial_biometric_verifications to authenticated;

drop policy if exists "Users and admins read own facial biometric logs" on public.facial_biometric_verifications;
create policy "Users and admins read own facial biometric logs"
  on public.facial_biometric_verifications for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

create or replace function public.enroll_facial_biometrics(
  target_template_hash text,
  target_descriptor_vector jsonb,
  target_liveness_score numeric,
  target_device_label text default null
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
  saved_row public.facial_biometrics;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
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
    now_ts
  )
  on conflict (user_id) do update
  set status = 'active',
      algorithm = 'drvet-face-descriptor-v1',
      template_hash = excluded.template_hash,
      descriptor_vector = excluded.descriptor_vector,
      liveness_score = excluded.liveness_score,
      device_label = excluded.device_label,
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

revoke all on function public.enroll_facial_biometrics(text, jsonb, numeric, text) from public, anon;
grant execute on function public.enroll_facial_biometrics(text, jsonb, numeric, text) to authenticated;

create or replace function public.record_facial_biometric_verification(
  target_matched boolean,
  target_similarity_score numeric,
  target_liveness_score numeric,
  target_device_label text default null
)
returns public.facial_biometric_verifications
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  now_ts timestamptz := now();
  bio public.facial_biometrics;
  clean_device text := nullif(left(btrim(coalesce(target_device_label, '')), 160), '');
  created_log public.facial_biometric_verifications;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  select * into bio
  from public.facial_biometrics
  where user_id = actor_id
    and status = 'active';

  if not found then
    raise exception 'Nenhuma biometria facial ativa cadastrada para esta conta.' using errcode = 'P0002';
  end if;

  if target_matched then
    update public.facial_biometrics
    set last_verified_at = now_ts,
        updated_at = now_ts
    where id = bio.id;
  end if;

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
    bio.id,
    case when target_matched then 'verify_success' else 'verify_failed' end,
    round(least(greatest(coalesce(target_similarity_score, 0), 0), 1)::numeric, 4),
    round(least(greatest(coalesce(target_liveness_score, 0), 0), 1)::numeric, 4),
    coalesce(target_matched, false),
    clean_device
  )
  returning * into created_log;

  return created_log;
end;
$$;

revoke all on function public.record_facial_biometric_verification(boolean, numeric, numeric, text) from public, anon;
grant execute on function public.record_facial_biometric_verification(boolean, numeric, numeric, text) to authenticated;

create or replace function public.revoke_facial_biometrics()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  bio public.facial_biometrics;
begin
  if actor_id is null then
    raise exception 'Autenticação necessária.' using errcode = '42501';
  end if;

  update public.facial_biometrics
  set status = 'revoked',
      updated_at = now()
  where user_id = actor_id
    and status <> 'revoked'
  returning * into bio;

  if found then
    insert into public.facial_biometric_verifications (
      user_id,
      biometric_id,
      event_type,
      matched
    )
    values (
      actor_id,
      bio.id,
      'revoke',
      false
    );
  end if;
end;
$$;

revoke all on function public.revoke_facial_biometrics() from public, anon;
grant execute on function public.revoke_facial_biometrics() to authenticated;

notify pgrst, 'reload schema';

-- ============================================================================
-- MIGRATION: 20261126000100_individual_vet_agenda_and_comms.sql
-- ============================================================================
-- Fase 11: Agenda Individual por Veterinário & Comunicados Individuais de Agenda.

-- 1. Ampliar os tipos de notificação para suportar lembretes e comunicados individuais da agenda do veterinário.
do $$
declare
  constraint_name_row record;
begin
  for constraint_name_row in
    select conname
    from pg_constraint
    where conrelid = 'public.notifications'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%kind%'
  loop
    execute format(
      'alter table public.notifications drop constraint if exists %I',
      constraint_name_row.conname
    );
  end loop;
end $$;

alter table public.notifications
  add constraint notifications_kind_check check (
    kind in (
      'appointment_reminder',
      'appointment_confirmed',
      'appointment_cancelled',
      'vet_queue_new',
      'vet_agenda_reminder',
      'vet_agenda_summary',
      'system_test'
    )
  );

create index if not exists idx_availability_vet_starts_at
  on public.professional_availability (veterinarian_id, starts_at);

create index if not exists idx_appointments_vet_starts_at
  on public.appointments (veterinarian_id, starts_at);

-- 2. Trigger de movimentações de agendamento: comunica estritamente o veterinário dono da agenda e o tutor.
create or replace function public.notify_on_appointment_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  pet_name_text text;
  formatted_when text;
  kind_label text;
begin
  select p.name into pet_name_text
  from public.pets p
  where p.id = new.pet_id;

  pet_name_text := coalesce(pet_name_text, 'Paciente');
  formatted_when := to_char(new.starts_at at time zone 'America/Sao_Paulo', 'DD/MM às HH24:MI');
  kind_label := case when new.kind = 'teleconsultation' then 'Teleconsulta' else 'Presencial' end;

  if tg_op = 'INSERT' then
    insert into public.notifications (
      recipient_id,
      appointment_id,
      kind,
      title,
      body,
      action_url,
      dedupe_key
    )
    values (
      new.veterinarian_id,
      new.id,
      'vet_queue_new',
      'Nova reserva na sua agenda: ' || pet_name_text,
      kind_label || ' solicitada na sua agenda individual para ' || formatted_when || '.',
      '/agenda',
      'queue-' || new.id::text
    )
    on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;

    return new;
  end if;

  if tg_op = 'UPDATE' and old.status is distinct from new.status then
    if new.status = 'confirmed' then
      insert into public.notifications (
        recipient_id,
        appointment_id,
        kind,
        title,
        body,
        action_url,
        dedupe_key
      )
      values (
        new.tutor_id,
        new.id,
        'appointment_confirmed',
        'Consulta confirmada para ' || pet_name_text,
        kind_label || ' confirmada para ' || formatted_when || '.',
        '/agendamento',
        'confirmed-' || new.id::text
      )
      on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;

      insert into public.notifications (
        recipient_id,
        appointment_id,
        kind,
        title,
        body,
        action_url,
        dedupe_key
      )
      values (
        new.veterinarian_id,
        new.id,
        'vet_agenda_summary',
        'Agenda confirmada: ' || pet_name_text,
        kind_label || ' confirmada na sua agenda individual para ' || formatted_when || '.',
        '/agenda',
        'vet-confirmed-' || new.id::text
      )
      on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;
    elsif new.status = 'cancelled' then
      insert into public.notifications (
        recipient_id,
        appointment_id,
        kind,
        title,
        body,
        action_url,
        dedupe_key
      )
      values (
        new.tutor_id,
        new.id,
        'appointment_cancelled',
        'Consulta cancelada: ' || pet_name_text,
        'O atendimento de ' || formatted_when || ' foi cancelado.',
        '/agendamento',
        'cancelled-tutor-' || new.id::text
      )
      on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;

      insert into public.notifications (
        recipient_id,
        appointment_id,
        kind,
        title,
        body,
        action_url,
        dedupe_key
      )
      values (
        new.veterinarian_id,
        new.id,
        'appointment_cancelled',
        'Horário liberado na sua agenda: ' || pet_name_text,
        'O atendimento de ' || formatted_when || ' foi cancelado e a janela retornou para sua agenda individual.',
        '/agenda',
        'cancelled-vet-' || new.id::text
      )
      on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;
    end if;
  end if;

  return new;
end;
$$;

-- 3. Lembretes individuais de consulta para tutor E para o veterinário dono da agenda.
create or replace function public.enqueue_appointment_reminders()
returns setof public.notifications
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_id uuid := auth.uid();
  tutor_lead_minutes integer := 30;
  vet_lead_minutes integer := 30;
  has_vet_opt_out boolean := false;
  apt record;
  formatted_when text;
  inserted_row public.notifications;
begin
  if caller_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select coalesce(max(ps.reminder_lead_minutes), 30)
  into tutor_lead_minutes
  from public.push_subscriptions ps
  where ps.user_id = caller_id
    and ps.is_active = true
    and ps.notify_appointments = true;

  for apt in
    select
      a.id,
      a.tutor_id,
      a.kind,
      a.starts_at,
      coalesce(p.name, 'seu pet') as pet_name
    from public.appointments a
    left join public.pets p on p.id = a.pet_id
    where a.tutor_id = caller_id
      and a.status in ('confirmed', 'pending')
      and a.starts_at > now() - interval '5 minutes'
      and a.starts_at <= now() + make_interval(mins => tutor_lead_minutes)
  loop
    formatted_when := to_char(apt.starts_at at time zone 'America/Sao_Paulo', 'DD/MM às HH24:MI');

    insert into public.notifications (
      recipient_id,
      appointment_id,
      kind,
      title,
      body,
      action_url,
      dedupe_key
    )
    values (
      caller_id,
      apt.id,
      'appointment_reminder',
      'Lembrete de consulta: ' || apt.pet_name,
      case when apt.kind = 'teleconsultation' then 'Teleconsulta' else 'Consulta presencial' end
        || ' marcada para ' || formatted_when || '.',
      case when apt.kind = 'teleconsultation' then '/teleconsulta' else '/agendamento' end,
      'reminder-' || apt.id::text || '-' || tutor_lead_minutes::text
    )
    on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing
    returning * into inserted_row;

    if inserted_row.id is not null then
      return next inserted_row;
    end if;
  end loop;

  select
    coalesce(max(ps.reminder_lead_minutes), 30),
    exists (
      select 1
      from public.push_subscriptions ps2
      where ps2.user_id = caller_id
        and ps2.is_active = true
    ) and not exists (
      select 1
      from public.push_subscriptions ps3
      where ps3.user_id = caller_id
        and ps3.is_active = true
        and ps3.notify_queue = true
    )
  into vet_lead_minutes, has_vet_opt_out
  from public.push_subscriptions ps
  where ps.user_id = caller_id
    and ps.is_active = true
    and ps.notify_queue = true;

  if not has_vet_opt_out then
    for apt in
      select
        a.id,
        a.veterinarian_id,
        a.kind,
        a.status,
        a.starts_at,
        coalesce(p.name, 'Paciente') as pet_name
      from public.appointments a
      left join public.pets p on p.id = a.pet_id
      where a.veterinarian_id = caller_id
        and a.status in ('confirmed', 'pending')
        and a.starts_at > now() - interval '5 minutes'
        and a.starts_at <= now() + make_interval(mins => vet_lead_minutes)
    loop
      formatted_when := to_char(apt.starts_at at time zone 'America/Sao_Paulo', 'DD/MM às HH24:MI');

      insert into public.notifications (
        recipient_id,
        appointment_id,
        kind,
        title,
        body,
        action_url,
        dedupe_key
      )
      values (
        caller_id,
        apt.id,
        'vet_agenda_reminder',
        'Sua agenda individual: ' || apt.pet_name || ' às ' || to_char(apt.starts_at at time zone 'America/Sao_Paulo', 'HH24:MI'),
        case when apt.kind = 'teleconsultation' then 'Teleconsulta' else 'Atendimento presencial' end
          || ' (' || case when apt.status = 'confirmed' then 'confirmado' else 'aguardando confirmação' end || ')'
          || ' agendado na sua agenda individual para ' || formatted_when || '.',
        case when apt.kind = 'teleconsultation' then '/teleconsulta?appointmentId=' || apt.id::text else '/agenda' end,
        'vet-reminder-' || apt.id::text || '-' || vet_lead_minutes::text
      )
      on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing
      returning * into inserted_row;

      if inserted_row.id is not null then
        return next inserted_row;
      end if;
    end loop;
  end if;

  return;
end;
$$;

-- 4. Comunicado individual consolidado da agenda do veterinário (estritamente veterinarian_id = auth.uid()).
create or replace function public.enqueue_vet_agenda_summary(force_new boolean default false)
returns setof public.notifications
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_id uuid := auth.uid();
  is_vet boolean := false;
  vet_name text := 'Veterinário(a)';
  confirmed_count integer := 0;
  pending_count integer := 0;
  open_slots_count integer := 0;
  next_pet_name text;
  next_starts_at timestamptz;
  next_when text;
  summary_title text;
  summary_body text;
  computed_dedupe_key text;
  inserted_row public.notifications;
begin
  if caller_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select
    exists (
      select 1
      from public.veterinarian_profiles vp
      where vp.user_id = caller_id
    )
    or exists (
      select 1
      from public.profiles pr
      where pr.id = caller_id
        and pr.role = 'veterinarian'
    )
  into is_vet;

  if not is_vet then
    raise exception 'Only registered veterinarians can generate an individual agenda briefing.'
      using errcode = '42501';
  end if;

  select coalesce(nullif(trim(pr.display_name), ''), 'Veterinário(a)')
  into vet_name
  from public.profiles pr
  where pr.id = caller_id;

  select
    count(*) filter (where a.status = 'confirmed')::integer,
    count(*) filter (where a.status = 'pending')::integer
  into confirmed_count, pending_count
  from public.appointments a
  where a.veterinarian_id = caller_id
    and a.status in ('confirmed', 'pending')
    and a.starts_at >= now()
    and a.starts_at <= now() + interval '7 days';

  select count(*)::integer
  into open_slots_count
  from public.professional_availability s
  where s.veterinarian_id = caller_id
    and s.is_available = true
    and s.is_blocked = false
    and s.starts_at > now()
    and s.starts_at <= now() + interval '7 days';

  select
    coalesce(p.name, 'Paciente'),
    a.starts_at
  into next_pet_name, next_starts_at
  from public.appointments a
  left join public.pets p on p.id = a.pet_id
  where a.veterinarian_id = caller_id
    and a.status in ('confirmed', 'pending')
    and a.ends_at >= now()
  order by a.starts_at asc
  limit 1;

  summary_title := 'Comunicado da Agenda Individual · ' || vet_name;

  if next_starts_at is not null then
    next_when := to_char(next_starts_at at time zone 'America/Sao_Paulo', 'DD/MM às HH24:MI');
    summary_body := format(
      'Próximos 7 dias da sua agenda: %s confirmada(s), %s pendente(s) e %s horário(s) aberto(s). Próximo atendimento: %s em %s.',
      confirmed_count,
      pending_count,
      open_slots_count,
      next_pet_name,
      next_when
    );
  else
    summary_body := format(
      'Próximos 7 dias da sua agenda: %s confirmada(s), %s pendente(s) e %s horário(s) aberto(s) para novos agendamentos.',
      confirmed_count,
      pending_count,
      open_slots_count
    );
  end if;

  computed_dedupe_key := case
    when force_new then 'vet-summary-manual-' || caller_id::text || '-' || extract(epoch from clock_timestamp())::bigint::text
    else 'vet-summary-' || caller_id::text || '-' || to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD-HH24')
  end;

  insert into public.notifications (
    recipient_id,
    appointment_id,
    kind,
    title,
    body,
    action_url,
    dedupe_key
  )
  values (
    caller_id,
    null,
    'vet_agenda_summary',
    summary_title,
    summary_body,
    '/agenda',
    computed_dedupe_key
  )
  on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing
  returning * into inserted_row;

  if inserted_row.id is not null then
    return next inserted_row;
  end if;

  return;
end;
$$;

revoke all on function public.enqueue_vet_agenda_summary(boolean) from public, anon;
grant execute on function public.enqueue_vet_agenda_summary(boolean) to authenticated;

notify pgrst, 'reload schema';

-- ============================================================================
-- MIGRATION: 20261127000100_production_hardening_storage_biometrics_lgpd.sql
-- ============================================================================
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


-- ============================================================================
-- MIGRATION 19: 20261128000100_advisor_security_and_rls_hardening.sql
-- ============================================================================

revoke execute on function public.admin_list_users() from public, anon;
grant execute on function public.admin_list_users() to authenticated;

revoke execute on function public.admin_update_user_role(uuid, public.user_role) from public, anon;
grant execute on function public.admin_update_user_role(uuid, public.user_role) to authenticated;

revoke execute on function public.create_teleconsultation_payment(uuid, public.payment_method, text) from public, anon;
grant execute on function public.create_teleconsultation_payment(uuid, public.payment_method, text) to authenticated;

revoke execute on function public.enqueue_appointment_reminders() from public, anon;
grant execute on function public.enqueue_appointment_reminders() to authenticated;

revoke execute on function public.mark_all_notifications_read() from public, anon;
grant execute on function public.mark_all_notifications_read() to authenticated;

revoke execute on function public.open_teleconsultation_session(uuid) from public, anon;
grant execute on function public.open_teleconsultation_session(uuid) to authenticated;

revoke execute on function public.subscribe_pet_to_plan(uuid, uuid, public.payment_method) from public, anon;
grant execute on function public.subscribe_pet_to_plan(uuid, uuid, public.payment_method) to authenticated;

revoke execute on function public.notify_on_appointment_change() from public, anon, authenticated;

drop policy if exists "push_subscriptions_select_own_or_admin" on public.push_subscriptions;
create policy "push_subscriptions_select_own_or_admin"
  on public.push_subscriptions for select to authenticated
  using ((select auth.uid()) = user_id or public.is_admin());

drop policy if exists "push_subscriptions_insert_own" on public.push_subscriptions;
create policy "push_subscriptions_insert_own"
  on public.push_subscriptions for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "push_subscriptions_update_own" on public.push_subscriptions;
create policy "push_subscriptions_update_own"
  on public.push_subscriptions for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "push_subscriptions_delete_own" on public.push_subscriptions;
create policy "push_subscriptions_delete_own"
  on public.push_subscriptions for delete to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "notifications_select_own" on public.notifications;
create policy "notifications_select_own"
  on public.notifications for select to authenticated
  using ((select auth.uid()) = recipient_id);

drop policy if exists "notifications_insert_own_test" on public.notifications;
create policy "notifications_insert_own_test"
  on public.notifications for insert to authenticated
  with check ((select auth.uid()) = recipient_id and kind = 'system_test');

drop policy if exists "notifications_update_own" on public.notifications;
create policy "notifications_update_own"
  on public.notifications for update to authenticated
  using ((select auth.uid()) = recipient_id)
  with check ((select auth.uid()) = recipient_id);

drop index if exists public.idx_appointments_vet_starts_at;

notify pgrst, 'reload schema';
-- Migration 20: GovernanÃ§a de PreÃ§os (ClÃ­nico Geral definido pelo Admin Master,
-- demais especialidades definidas pelo prÃ³prio VeterinÃ¡rio) e Planos de Parceiros
-- precificados pelo Admin Master para pagamento pelo Tutor.

-- ============================================================================
-- 1. CONFIGURAÃ‡ÃƒO GLOBAL DE PREÃ‡O DE CLÃNICO GERAL (CONTROLADA PELO ADMIN)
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
-- 2. CLASSIFICAÃ‡ÃƒO CLÃNICO GERAL VS ESPECIALIDADE EM VETERINARIAN_PROFILES
-- ============================================================================

alter table public.veterinarian_profiles
  add column if not exists is_general_practitioner boolean not null default true;

update public.veterinarian_profiles
set is_general_practitioner = (
  specialty is null
  or btrim(specialty) = ''
  or lower(btrim(specialty)) like 'clÃ­nica geral%'
  or lower(btrim(specialty)) like 'clinica geral%'
  or lower(btrim(specialty)) like 'clÃ­nico geral%'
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
-- 3. VÃNCULO OPCIONAL DE PLANOS A PET SHOPS / PARCEIROS EM SUBSCRIPTION_PLANS
-- ============================================================================

alter table public.subscription_plans
  add column if not exists partner_listing_id uuid references public.partner_listings(id) on delete set null;

create index if not exists idx_subscription_plans_partner_listing
  on public.subscription_plans (partner_listing_id);

-- ============================================================================
-- 4. RPCS DE GOVERNANÃ‡A DE PREÃ‡OS E ATUALIZAÃ‡ÃƒO DE PERFIL / APROVAÃ‡ÃƒO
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
    raise exception 'Valor de ClÃ­nico Geral deve estar entre R$ 10,00 e R$ 5.000,00.'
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
    raise exception 'Perfil veterinÃ¡rio nÃ£o encontrado.' using errcode = 'P0002';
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
    raise exception 'AutenticaÃ§Ã£o necessÃ¡ria.' using errcode = '42501';
  end if;

  select * into current_vet
  from public.veterinarian_profiles
  where user_id = actor_id
    and status = 'approved'
  limit 1;

  if not found then
    raise exception 'Perfil veterinÃ¡rio aprovado nÃ£o encontrado para sua conta.'
      using errcode = 'P0002';
  end if;

  if target_bio is not null and char_length(target_bio) > 600 then
    raise exception 'Biografia deve ter no mÃ¡ximo 600 caracteres.'
      using errcode = '22023';
  end if;

  if clean_avatar is not null and (char_length(clean_avatar) not between 5 and 300 or position('..' in clean_avatar) > 0) then
    raise exception 'Caminho da foto profissional invÃ¡lido.' using errcode = '22023';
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
    raise exception 'SolicitaÃ§Ã£o nÃ£o encontrada.' using errcode = 'P0002';
  end if;

  if app.status <> 'pending' then
    raise exception 'Esta solicitaÃ§Ã£o jÃ¡ foi avaliada.' using errcode = '55000';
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
        or lower(btrim(app.specialty)) like 'clÃ­nica geral%'
        or lower(btrim(app.specialty)) like 'clinica geral%'
        or lower(btrim(app.specialty)) like 'clÃ­nico geral%'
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
        coalesce(app.city, 'SÃ£o Paulo'),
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
    coalesce(nullif(btrim(p.display_name), ''), 'MÃ©dico-VeterinÃ¡rio') as display_name,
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


-- ============================================================================
-- MIGRATION 21: 20261231000100_unique_cpf_cnpj_crmv_and_document_login.sql
-- ============================================================================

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


-- ============================================================================
-- MIGRATION 22: 20261231000200_admin_user_lifecycle_controls.sql
-- ============================================================================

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


-- ============================================================================
-- MIGRATION 23: 20261231000300_single_master_admin_lock.sql
-- ============================================================================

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

