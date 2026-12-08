-- Testes da migration 20261208000100_tenant_foundation.sql (T04).
-- Uso (somente desenvolvimento ou staging, com a migration já aplicada):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/t04_tenant_foundation.sql
-- Tudo roda dentro de uma transação que termina em ROLLBACK: nenhum dado é mantido.
-- Cada verificação lança exceção se falhar; ao final aparece a linha "T04 OK".

begin;

create or replace function pg_temp.expect_error(sql_text text, expected text)
returns void
language plpgsql
as $$
begin
  begin
    execute sql_text;
  exception when others then
    if sqlerrm like '%' || expected || '%' then
      return;
    end if;
    raise exception 'erro diferente do esperado (%): %', expected, sqlerrm;
  end;
  raise exception 'deveria falhar com "%": %', expected, sql_text;
end;
$$;

-- Usuários de teste: dono da organização, outro usuário e administrador global.
insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-0000000000a1', 't04-dono@example.test'),
  ('a0000000-0000-0000-0000-0000000000a2', 't04-outro@example.test'),
  ('a0000000-0000-0000-0000-0000000000a3', 't04-admin@example.test');

update public.profiles set role = 'admin'
where id = 'a0000000-0000-0000-0000-0000000000a3';

-- 1. Slug gerado a partir do nome, sem acentos, com sufixo do id.
do $$
begin
  if public.generate_organization_slug('Pet Shop São João & Cia', '11111111-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
     <> 'pet-shop-sao-joao-cia-11111111' then
    raise exception 'slug com acentos incorreto';
  end if;
  if public.generate_organization_slug('ÇÇÇ', '22222222-aaaa-aaaa-aaaa-aaaaaaaaaaaa') <> 'ccc-22222222' then
    raise exception 'slug de nome só com acentos incorreto';
  end if;
  if public.generate_organization_slug('!!!', '33333333-aaaa-aaaa-aaaa-aaaaaaaaaaaa') <> 'org-33333333' then
    raise exception 'slug de nome sem letras incorreto';
  end if;
end;
$$;

-- 2. Inserção sem slug usa o trigger; padrões do tenant.
insert into public.organizations (id, name, created_by) values
  ('b0000000-0000-0000-0000-000000000001', 'T04 Clínica Alfa', 'a0000000-0000-0000-0000-0000000000a1');

do $$
declare
  org public.organizations;
begin
  select * into org from public.organizations where id = 'b0000000-0000-0000-0000-000000000001';
  if org.slug <> 't04-clinica-alfa-b0000000' then raise exception 'slug gerado: %', org.slug; end if;
  if org.kind <> 'partner' or org.status <> 'active' or org.branding <> '{}'::jsonb then
    raise exception 'valores padrão incorretos';
  end if;
end;
$$;

-- 3. Slug informado é normalizado; duplicado e inválido são recusados.
insert into public.organizations (id, name, created_by, slug) values
  ('b0000000-0000-0000-0000-000000000002', 'T04 Loja Beta', 'a0000000-0000-0000-0000-0000000000a1', '  T04-Loja-Beta ');

do $$
begin
  if (select slug from public.organizations where id = 'b0000000-0000-0000-0000-000000000002') <> 't04-loja-beta' then
    raise exception 'slug informado não foi normalizado';
  end if;
end;
$$;

select pg_temp.expect_error(
  $q$insert into public.organizations (name, created_by, slug) values ('T04 Dup', 'a0000000-0000-0000-0000-0000000000a1', 't04-loja-beta')$q$,
  'organizations_slug_unique_idx');
select pg_temp.expect_error(
  $q$insert into public.organizations (name, created_by, slug) values ('T04 Curto', 'a0000000-0000-0000-0000-0000000000a1', 'ab')$q$,
  'organizations_slug_format_check');
select pg_temp.expect_error(
  $q$insert into public.organizations (name, created_by, slug) values ('T04 Hifens', 'a0000000-0000-0000-0000-0000000000a1', 'a--b')$q$,
  'organizations_slug_format_check');

-- 4. Branding precisa ser objeto de até 4096 bytes; tipo precisa ser do enum.
select pg_temp.expect_error(
  $q$update public.organizations set branding = '[1]' where id = 'b0000000-0000-0000-0000-000000000001'$q$,
  'organizations_branding_check');
select pg_temp.expect_error(
  $q$update public.organizations set branding = jsonb_build_object('x', repeat('a', 5000)) where id = 'b0000000-0000-0000-0000-000000000001'$q$,
  'organizations_branding_check');
select pg_temp.expect_error(
  $q$update public.organizations set kind = 'hospital' where id = 'b0000000-0000-0000-0000-000000000001'$q$,
  'organization_kind');

-- 5. Função update_organization_branding: dono e admin global podem; outros não.
insert into public.organization_memberships (organization_id, user_id, role) values
  ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-0000000000a1', 'owner');

set local role authenticated;

select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-0000000000a1', true);
select public.update_organization_branding('b0000000-0000-0000-0000-000000000001', '{"primary":"#0a7"}'::jsonb);

select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-0000000000a3', true);
select public.update_organization_branding('b0000000-0000-0000-0000-000000000001', '{"primary":"#00f"}'::jsonb);

select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-0000000000a2', true);
select pg_temp.expect_error(
  $q$select public.update_organization_branding('b0000000-0000-0000-0000-000000000001', '{"primary":"#f00"}'::jsonb)$q$,
  'Not allowed to update this organization');

select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-0000000000a1', true);
select pg_temp.expect_error(
  $q$select public.update_organization_branding('b0000000-0000-0000-0000-000000000001', '[1]'::jsonb)$q$,
  'Branding must be a JSON object');

select set_config('request.jwt.claim.sub', '', true);
select pg_temp.expect_error(
  $q$select public.update_organization_branding('b0000000-0000-0000-0000-000000000001', '{}'::jsonb)$q$,
  'Authentication required');

-- 6. O dono não consegue alterar tipo nem status diretamente (RLS não libera o UPDATE).
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-0000000000a1', true);
update public.organizations set kind = 'clinic', status = 'suspended'
where id = 'b0000000-0000-0000-0000-000000000001';

reset role;

do $$
declare
  org public.organizations;
begin
  select * into org from public.organizations where id = 'b0000000-0000-0000-0000-000000000001';
  if org.kind <> 'partner' or org.status <> 'active' then
    raise exception 'o dono conseguiu alterar tipo ou status';
  end if;
  if org.branding <> '{"primary":"#00f"}'::jsonb then
    raise exception 'branding final inesperado: %', org.branding;
  end if;
end;
$$;

select 'T04 OK' as resultado;

rollback;
