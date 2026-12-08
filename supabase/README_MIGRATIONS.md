# Procedimento Seguro de Aplicação das Migrations (Dev / Staging)

As migrations do DrVet residem em `supabase/migrations/` em ordem cronológica estrita (`20261112210000` até `20261208000100`).

> **Regra de segurança:** nunca aplique migrations diretamente em produção sem aprovação prévia, backup/snapshot e validação prévia em desenvolvimento ou staging.

## Pré-requisitos
1. Supabase CLI instalado (`npx supabase --version`) ou acesso autenticado ao SQL Editor do projeto alvo de **desenvolvimento/staging**.
2. Variáveis configuradas em `.env.local` (nunca versionadas no Git):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` ou `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (somente servidor)

## Ordem de Execução
1. `20261112210000_initial_drvet_backend.sql`
2. `20261112213000_clinical_records.sql`
3. `20261112214000_vaccination_records.sql`
4. `20261112215000_exam_orders.sql`
5. `20261112216000_availability_blocks.sql`
6. `20261112217000_prescription_drafts.sql`
7. `20261113000100_profiles_roles_and_updated_at.sql`
8. `20261113000200_commissions_and_payouts.sql`
9. `20261113000300_storage_buckets_and_policies.sql`
10. `20261113000400_teleconsulta_subscriptions_partners.sql`
11. `20261113000500_admin_integrations_and_checkout.sql`
12. `20261113000600_push_notifications.sql`
13. `20261123000100_production_repairs_and_features.sql`
14. `20261124000100_security_indexes_and_audit_logs.sql`
15. `20261124000200_mvp_architecture_readiness.sql`
16. `20261125000100_vet_photo_and_facial_biometrics.sql`
17. `20261126000100_individual_vet_agenda_and_comms.sql`
18. `20261208000100_tenant_foundation.sql` (T04: slug, tipo, status e branding em `organizations`; função `update_organization_branding`)

## Passo a passo em Desenvolvimento / Staging (via Supabase CLI)
```bash
# 1. Autenticar no CLI e vincular ao projeto de staging/dev
npx supabase login
npx supabase link --project-ref <SEU_PROJECT_REF_STAGING>

# 2. Conferir plano de execução antes de aplicar
npx supabase db push --dry-run

# 3. Aplicar em staging/dev
npx supabase db push

# 4. Verificar saúde via API ou painel administrativo
```

## Passo a passo alternativo (SQL Editor do Painel Supabase — Dev/Staging)
Se não houver `SUPABASE_ACCESS_TOKEN` ou `DATABASE_URL` no terminal:
1. Abra o **SQL Editor** do projeto de desenvolvimento/staging no painel do Supabase.
2. Cole e execute o arquivo `supabase/apply_all_migrations.sql` (as 18 migrations em ordem, em um único arquivo, para um banco sem as tabelas do DrVet). Alternativa: executar cada arquivo de `supabase/migrations/` na ordem numérica acima (`1` a `18`).
3. Verifique no **Table Editor** se todas as tabelas de `DRVET_ALL_TABLES` foram criadas.
4. Verifique no **Authentication -> Providers / Email** se a confirmação de e-mail (`Confirm email`) está habilitada conforme a política do ambiente.

## Testes SQL das migrations
Os testes ficam em `supabase/tests/` e rodam em transação com `ROLLBACK` (nenhum dado é mantido). Rodar só em desenvolvimento ou staging, com as migrations já aplicadas:
```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/t04_tenant_foundation.sql
```
Resultado esperado: a linha `T04 OK`.

> Não execute `supabase/seed.sql` em um projeto que será usado de verdade: ele cria contas de teste (inclusive administrador) com senha conhecida. Use apenas em um banco de desenvolvimento descartável.
