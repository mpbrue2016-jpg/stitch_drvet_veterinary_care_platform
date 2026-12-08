-- T04 — Fundação do tenant sobre public.organizations.
-- Cada organização (pet shop, clínica ou parceiro) é um tenant. Não há tabela paralela:
-- apenas slug, tipo, status e branding são adicionados a public.organizations.
-- Migration incremental e idempotente. Aplicar somente em desenvolvimento ou staging.

-- 1. Tipos ---------------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public' and t.typname = 'organization_kind'
  ) then
    create type public.organization_kind as enum ('pet_shop', 'clinic', 'partner');
  end if;

  if not exists (
    select 1 from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public' and t.typname = 'organization_status'
  ) then
    create type public.organization_status as enum ('active', 'suspended');
  end if;
end;
$$;

-- 2. Colunas -------------------------------------------------------------------------------
alter table public.organizations
  add column if not exists slug text,
  add column if not exists kind public.organization_kind not null default 'partner',
  add column if not exists status public.organization_status not null default 'active',
  add column if not exists branding jsonb not null default '{}'::jsonb;

-- 3. Geração de slug -----------------------------------------------------------------------
-- Slug base = nome em minúsculas sem acentos, apenas a-z e 0-9 separados por hífen,
-- limitado a 40 caracteres, mais os 8 primeiros caracteres do id para garantir unicidade.
create or replace function public.generate_organization_slug(
  organization_name text,
  organization_id uuid
)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when base = '' then 'org-' || substr(organization_id::text, 1, 8)
    else base || '-' || substr(organization_id::text, 1, 8)
  end
  from (
    select btrim(
      left(
        btrim(
          regexp_replace(
            translate(
              lower(coalesce(organization_name, '')),
              'áàâãäéèêëíìîïóòôõöúùûüç',
              'aaaaaeeeeiiiiooooouuuuc'
            ),
            '[^a-z0-9]+',
            '-',
            'g'
          ),
          '-'
        ),
        40
      ),
      '-'
    ) as base
  ) s;
$$;

create or replace function public.set_organization_slug()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.slug is null or btrim(new.slug) = '' then
    new.slug := public.generate_organization_slug(new.name, new.id);
  else
    new.slug := lower(btrim(new.slug));
  end if;
  return new;
end;
$$;

-- Preenche as organizações já existentes.
update public.organizations
set slug = public.generate_organization_slug(name, id)
where slug is null or btrim(slug) = '';

drop trigger if exists organizations_set_slug on public.organizations;
create trigger organizations_set_slug
  before insert or update of slug on public.organizations
  for each row execute function public.set_organization_slug();

-- 4. Restrições e índices ------------------------------------------------------------------
alter table public.organizations
  alter column slug set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'organizations_slug_format_check'
      and conrelid = 'public.organizations'::regclass
  ) then
    alter table public.organizations
      add constraint organizations_slug_format_check
      check (
        char_length(slug) between 3 and 63
        and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
      );
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'organizations_branding_check'
      and conrelid = 'public.organizations'::regclass
  ) then
    alter table public.organizations
      add constraint organizations_branding_check
      check (
        jsonb_typeof(branding) = 'object'
        and octet_length(branding::text) <= 4096
      );
  end if;
end;
$$;

create unique index if not exists organizations_slug_unique_idx
  on public.organizations (slug);

create index if not exists organizations_kind_status_idx
  on public.organizations (kind, status);

-- 5. Atualização de branding pelo dono ou administrador da organização -------------------------
-- A política de leitura e a de administrador global já existem. Para o dono da organização
-- alterar somente o branding (e nunca tipo ou status), a escrita ocorre por esta função.
create or replace function public.update_organization_branding(
  target_organization_id uuid,
  new_branding jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if new_branding is null
     or jsonb_typeof(new_branding) <> 'object'
     or octet_length(new_branding::text) > 4096 then
    raise exception 'Branding must be a JSON object with up to 4096 bytes'
      using errcode = '22023';
  end if;

  if not (
    public.is_admin()
    or exists (
      select 1
      from public.organization_memberships m
      where m.organization_id = target_organization_id
        and m.user_id = auth.uid()
        and m.role in ('owner', 'admin')
    )
  ) then
    raise exception 'Not allowed to update this organization' using errcode = '42501';
  end if;

  update public.organizations
  set branding = new_branding
  where id = target_organization_id;

  if not found then
    raise exception 'Organization not found' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.update_organization_branding(uuid, jsonb) from public, anon;
grant execute on function public.update_organization_branding(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
