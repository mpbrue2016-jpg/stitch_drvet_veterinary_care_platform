# PROGRESSO DrVet

Marcas: [x] concluída, [~] em andamento, [ ] pendente, [!] bloqueada por algo que depende do usuário.

- Última atualização: 2026-12-08 09:10 (America/Sao_Paulo)
- Branch de trabalho: `finalizacao-drvet`
- Fase atual: FASE 0 - Base
- Tarefa atual: T04 (escrita, aguardando validação final); T02 e T03 bloqueadas

## Tarefas

### FASE 0 - Base
- [x] T01 Ler documentação e criar `PROMPT_MESTRE_DRVET.md` e `PROGRESSO_DRVET.md`
- [!] T02 Instalar dependências e rodar typecheck, lint, test e build
- [!] T03 Banco de staging, migrations e seed

### FASE 1 - Multi-tenant e isolamento
- [~] T04 Formalizar o tenant sobre `organizations` (slug, tipo, status, branding) — migration e testes SQL validados em Postgres 16 local; falta rodar `typecheck`, `lint`, `test` e `build` (T02) e aplicar no staging (T03)
- [ ] T05 Suíte de testes de isolamento no banco com duas organizações
- [ ] T06 Revisão das policies RLS e advisor de segurança

### FASE 2 - Financeiro
- [ ] T07 Pagamentos reais com Mercado Pago (depende de `MERCADO_PAGO_ACCESS_TOKEN` e `PAYMENT_WEBHOOK_SECRET`)
- [ ] T08 Reembolso e estorno de comissão
- [ ] T09 Carteira (wallets)

### FASE 3 - Clínico
- [ ] T10 Encaminhamento a especialista
- [ ] T11 Metadados de documentos e tabela `prescriptions`
- [ ] T12 Teleconsulta com vídeo via LiveKit (depende de `LIVEKIT_*`)

### FASE 4 - Comercial
- [ ] T13 TeleVet Ads: preços definidos pelo admin master
- [ ] T14 TeleVet Ads: aprovação e cobrança do anunciante
- [ ] T15 Diretório nacional de serviços (escopo definido: todos os tipos de serviço)

### FASE 5 - Plataforma
- [ ] T16 Suporte (tickets)
- [ ] T17 LGPD do titular (exportar, corrigir, excluir)
- [ ] T18 White-label
- [ ] T19 Notificações por e-mail e WhatsApp (depende de `RESEND_API_KEY`, `TWILIO_*`, `REMINDER_CRON_SECRET`)
- [!] T20 Assinatura digital ICP-Brasil (aguardando provedor contratado)

### FASE 6 - Qualidade e entrega
- [ ] T21 Testes de ponta a ponta
- [ ] T22 Responsividade, acessibilidade e PWA
- [ ] T23 Atualizar documentação e `.env.example`
- [ ] T24 Deploy na Vercel
- [ ] T25 Relatório final

## Tarefas concluídas

### T01 (2026-12-07)
- Arquivos: `PROMPT_MESTRE_DRVET.md`, `PROGRESSO_DRVET.md`
- Lidos: `README.md`, `HANDOFF_AI_STUDIO.md`, `AUDIT_ACAO_DRVET.md`, `supabase/README_MIGRATIONS.md` e as 17 migrations
- Testes: não se aplica (somente documentos)

### T04 [~] (2026-12-08)
- Arquivos: `supabase/migrations/20261208000100_tenant_foundation.sql`, `supabase/tests/t04_tenant_foundation.sql`, `src/types/database.ts`, `src/types/entities.ts`, `supabase/README_MIGRATIONS.md`
- Feito: colunas `slug` (único, gerado do nome sem acentos), `kind` (`pet_shop`, `clinic`, `partner`), `status` (`active`, `suspended`) e `branding` (jsonb objeto até 4096 bytes) em `organizations`; trigger de slug; função `update_organization_branding` (dono, admin da organização ou admin global); tipos TypeScript atualizados.
- Validação feita: as 17 migrations antigas e a nova aplicam sem erro, em ordem, num Postgres 16 local descartável (com `auth` e `storage` simulados); a migration é idempotente (aplicada 2 vezes); 16 verificações SQL passaram, duas vezes seguidas; os dois arquivos de tipos compilam com `tsc --strict`.
- Falta: `typecheck`, `lint`, `test` e `build` do projeto inteiro (T02) e aplicar no Supabase de staging (T03). Só depois marcar `[x]`.
- Não coberto nesta tarefa (ficam para T05/T06/T18): `status = suspended` ainda não bloqueia acesso; a leitura pública do branding por slug será feita na T18; as telas ainda não mostram os campos novos.

## Decisões

- 2026-12-07: T15 definida pelo usuário: o diretório inclui todos os tipos (clínicas, hospitais, pet shops, banho e tosa e especialistas).
- 2026-12-07: o banco de dados é Supabase (confirmado pelo usuário).
- 2026-12-07: o trabalho fica na branch `finalizacao-drvet`, sem tocar na `main`, para o usuário revisar antes de unir.
- 2026-12-07: o repositório tem 17 migrations (o AUDIT cita 15); `apply_all_migrations.sql` e `install_all_11_migrations.sql` estão desatualizados e devem ser regenerados na T23.

## Bloqueios do usuário

- T02: tentado de novo em 2026-12-08; `npm ci` falha com `ENOTFOUND registry.npmjs.org` (rede de pacotes desativada nesta conversa). Liberar o acesso à rede para pacotes e abrir uma sessão nova, ou rodar `npm ci` na máquina do usuário.
- T03: **decisão tomada pelo Claude, a pedido do usuário (2026-12-08): usar o projeto Supabase `waevrpxnuztvgwvvxwne`** (o que o código já usa, ativo, sem custo novo e, na auditoria de 24/11, com 0 tabelas). Ele está em outra conta que a conexão do Claude não enxerga, então o usuário precisa colar `supabase/apply_all_migrations.sql` no SQL Editor desse projeto (roteiro abaixo) e informar o resultado. O `televet` (`griohqwryktqupvcfskh`) fica pausado e sem uso. O `seed.sql` NÃO deve ser rodado nesse projeto (cria contas de teste com senha conhecida).
- T20: o usuário pediu explicação do provedor, custo e finalidade (explicado em 2026-12-07); falta decidir se vai contratar e qual provedor.
- T07, T12, T19: fornecer as chaves de Mercado Pago, LiveKit, Resend e Twilio quando chegar a vez de cada tarefa.

## Pontos observados para a T23

- `ENV_SETUP.md` está fora de sincronia com `.env.example`: cita `ASAAS_*`, `NEXT_PUBLIC_SITE_URL`, `EMAIL_RESEND_API_KEY` e `EMAIL_FROM`, enquanto o código usa `RESEND_API_KEY`, `RESEND_FROM_EMAIL` e `NEXT_PUBLIC_APP_URL`.

## Lembretes ao usuário

- T20: o usuário pediu para ser lembrado, ao chegar ao final do plano, de decidir sobre o provedor de assinatura digital ICP-Brasil. Lembrar ao concluir a T19 e de novo na T25. Resumo já explicado: serve para assinar receitas com validade jurídica; custo em duas partes (certificado e-CPF de cada veterinário, cerca de R$ 120 a R$ 390, e API de assinatura da plataforma, a partir de R$ 0,29 por documento no exemplo da TecnoSpeed); relevante principalmente se o app emitir receita de controlados.

## Roteiro T03 (para o usuário)

1. No projeto `waevrpxnuztvgwvvxwne`, abrir o SQL Editor e rodar `select count(*) from information_schema.tables where table_schema = 'public';`. Se o resultado não for 0 (ou se houver tabelas do DrVet), parar e avisar o Claude.
2. Colar o conteúdo de `supabase/apply_all_migrations.sql` e executar uma vez. Esperado: sem erros; 34 tabelas em `public`, todas com RLS.
3. Rodar `supabase/tests/t04_tenant_foundation.sql`. Esperado: linha `T04 OK`.
4. Avisar o Claude o resultado (ou colar a mensagem de erro, se houver).

## Próximo passo exato

Se o usuário avisar que aplicou o roteiro T03: registrar o resultado e marcar T03 como [x]. Se a rede de pacotes for liberada: `npm ci` e as quatro validações (T02). Sem nenhuma das duas, seguir com a T05 (testes de isolamento no banco), que também pode ser validada no Postgres local.

## Registro por dia

- 2026-12-08: banco escolhido (`waevrpxnuztvgwvvxwne`); `apply_all_migrations.sql` regenerado com as 18 migrations e validado em Postgres 16 local numa única transação (34 tabelas, todas com RLS, T04 OK). T03 aguarda o usuário colar o arquivo no SQL Editor.
- 2026-12-08: T04 escrita e validada no Postgres local (aguarda T02 e T03 para virar [x]). Descoberta útil: as 17 migrations antigas aplicam sem erro em ordem.
- 2026-12-08: usuário escolheu reaproveitar o `televet`; reativação recusada pelo limite de 2 projetos gratuitos ativos.
- 2026-12-08: criação do `drvet-staging` recusada pelo limite do plano gratuito (T03 segue bloqueada).
- 2026-12-08: retomada; T02 tentada de novo e continua bloqueada (ENOTFOUND); sem alterações de código, pois todas as tarefas seguintes exigem build e testes. Aguardando o usuário: ok para criar `drvet-staging` (T03) e uma conversa nova com a rede de pacotes liberada (T02).
- 2026-12-07: T01 concluída; T02 e T03 bloqueadas; T20 sinalizada como bloqueada. T15 desbloqueada após resposta do usuário (todos os tipos).
