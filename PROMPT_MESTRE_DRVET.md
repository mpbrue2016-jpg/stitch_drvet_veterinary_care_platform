# PROMPT MESTRE - FINALIZAÇÃO DO DRVET

## 1. Contexto
Repositório: https://github.com/mpbrue2016-jpg/stitch_drvet_veterinary_care_platform (Next.js 14 App Router, TypeScript, Supabase, Tailwind).
Objetivo: finalizar o app como aplicação REAL e FUNCIONAL (Tele Veterinária + Pet Shops Parceiros): multi-tenant, marketplace, SaaS, preparado para white-label, seguro, escalável, responsivo, com permissões, auditoria e LGPD.

## 2. Regras do projeto (valem sempre)
- Preservar a arquitetura existente. Não reconstruir do zero.
- Nada simulado: sem pagamento, webhook, assinatura ou envio de mensagem falsos. Se depender de credencial, contrato ou API de terceiros, deixe a arquitetura pronta e marque a tarefa como [!] com o que o usuário precisa fornecer.
- Nunca invente credenciais. Use apenas placeholders vazios em .env.example.
- Migrations: sempre novas e incrementais em supabase/migrations (nunca editar as antigas). Aplicar somente em desenvolvimento ou staging. NUNCA em produção sem autorização expressa do usuário.
- Toda tabela nova: RLS ativa, policies por perfil e por organização (tenant), índices, trigger updated_at, registro em src/lib/supabase/schema-registry.ts e src/types/database.ts, e documentação em supabase/README_MIGRATIONS.md.
- Toda API nova: requireProtectedApiContext, validação Zod estrita, rate limit, e-mail confirmado e auditoria em audit_logs sem dados sensíveis.
- Cada tarefa só termina depois de testada: typecheck, lint, test e build sem erros, mais um teste novo para a regra criada.
- Textos da interface e respostas em português do Brasil.

## 3. Continuidade entre dias (o crédito diário pode acabar a qualquer momento)
1. Na primeira execução, salve este prompt inteiro em PROMPT_MESTRE_DRVET.md na raiz do repositório e crie PROGRESSO_DRVET.md com o modelo da seção 4.
2. Em toda execução, antes de qualquer coisa: leia PROGRESSO_DRVET.md, rode git log -10 e git status, confirme que a última tarefa [x] continua íntegra (typecheck e testes) e retome a primeira tarefa [~] ou [ ] que não esteja bloqueada.
3. Trabalhe em tarefas pequenas, uma por vez. Ao concluir cada uma: atualize PROGRESSO_DRVET.md (marque [x], data, arquivos alterados, testes executados e resultado), faça um commit com a mensagem T## - descrição e só então inicie a próxima.
4. Se uma tarefa for ficar incompleta, marque [~] e escreva em PROGRESSO_DRVET.md exatamente o que já foi feito e o que falta, antes de parar. Faça isso a cada 3 tarefas, a cada bloco grande de alterações e sempre que perceber que o limite de uso está perto. Nunca deixe alterações sem commit.
5. Se uma tarefa estiver bloqueada por algo do usuário, marque [!], registre o que é necessário e siga para a próxima tarefa independente.
6. Não refaça tarefas [x]. Não peça confirmação para o que tem padrão definido: decida, registre em Decisões e continue.
7. Ao fim de cada resposta, escreva um resumo curto com: Feito nesta sessão (códigos T##), Próximo passo exato e Preciso de você (se houver).

## 4. Modelo de PROGRESSO_DRVET.md
- Cabeçalho: última atualização (data e hora), fase atual e tarefa atual.
- Tarefas: a lista T01 a T25 abaixo, cada uma com a marca [ ], [~], [x] ou [!].
- Para cada tarefa concluída: data, commit, arquivos principais, testes e resultado.
- Decisões: decisões tomadas e suposições.
- Bloqueios do usuário: o que falta fornecer, por tarefa.
- Próximo passo exato: a primeira ação da próxima sessão, em uma frase.
- Registro por dia: uma linha por dia com as tarefas feitas.

## 5. Tarefas

FASE 0 - Base
T01 Ler README.md, HANDOFF_AI_STUDIO.md, AUDIT_ACAO_DRVET.md e supabase/README_MIGRATIONS.md. Criar PROMPT_MESTRE_DRVET.md e PROGRESSO_DRVET.md.
T02 Instalar dependências e rodar npm run typecheck, lint, test e build. Corrigir todas as falhas.
T03 Banco: usar o projeto Supabase de staging indicado pelo usuário (o código aponta para waevrpxnuztvgwvvxwne, que pode não ser dele). Aplicar as migrations existentes na ordem, conferir tabelas, RLS e avisos de segurança, e rodar supabase/seed.sql. Se não houver projeto definido, marcar [!].

FASE 1 - Multi-tenant e isolamento
T04 Formalizar o tenant: manter organizations como tenant e adicionar slug, tipo (pet_shop, clinic, partner), status e branding (jsonb) por migration incremental. Não criar tabela paralela.
T05 Criar suíte de testes de isolamento rodando no banco: duas organizações e usuários de teste, comprovando que nenhum lê ou altera dados da outra, em todas as tabelas com organization_id. Gerar relatório em docs/.
T06 Revisar as policies RLS de todas as tabelas, corrigir brechas e confirmar zero avisos críticos no advisor de segurança.

FASE 2 - Financeiro
T07 Pagamentos reais com Mercado Pago: checkout, confirmação e webhook com assinatura, idempotência e conciliação. Sem simulação. Marcar [!] enquanto faltar MERCADO_PAGO_ACCESS_TOKEN e PAYMENT_WEBHOOK_SECRET; mocks só nos testes automatizados.
T08 Reembolso: tabela refunds, fluxo de solicitação e aprovação, estorno proporcional da comissão no commission_ledger, auditoria e telas.
T09 Carteira (wallets): saldo, extrato e movimentações ligadas a comissões e repasses, com cálculo em centavos no servidor.

FASE 3 - Clínico
T10 Encaminhamento a especialista: tabela de encaminhamentos com RLS, fluxo do veterinário que encaminha, aceite do especialista, tela do tutor, notificação e compartilhamento do prontuário com consentimento registrado.
T11 Documentos: tabela de metadados dos anexos (bucket, caminho, tipo, tamanho, sha256, vínculo ao atendimento) e tabela prescriptions própria, migrando o que hoje está em prescription_drafts sem perder dados.
T12 Teleconsulta com vídeo e áudio via LiveKit: token no servidor com validade curta e só para o tutor e o veterinário da consulta. Gravação continua desligada. Marcar [!] enquanto faltarem LIVEKIT_URL, LIVEKIT_API_KEY e LIVEKIT_API_SECRET.

FASE 4 - Comercial
T13 TeleVet Ads, preços: tabela de preços por posicionamento e período definida apenas pelo ADMIN MASTER, tela de administração, e o anunciante sem poder alterar valores.
T14 TeleVet Ads, aprovação e cobrança: aprovação da campanha pelo admin, cobrança do anunciante pelo gateway (novo payment_kind), campanha só ativa após pagamento confirmado e métricas de cliques.
T15 Diretório nacional de serviços: busca por UF, cidade e categoria, cadastro e aprovação pelo admin. ESCOPO AMBÍGUO: o registro do usuário diz diretório nacional de serviços sem clínicas, hospitais, pet shops, banho e tosa e especialistas. Marcar [!] e perguntar ao usuário quais tipos entram e quais ficam de fora antes de construir.

FASE 5 - Plataforma
T16 Suporte: tabelas de tickets e mensagens com RLS, telas do usuário e do admin, status e prioridade.
T17 LGPD do titular: exportar meus dados (JSON), corrigir dados, solicitar exclusão ou anonimização, com registro em audit_logs e prazo; atualizar política de privacidade e termos de uso.
T18 White-label: aplicar o branding do tenant (logo, cores, nome e domínio ou subdomínio) no layout, na landing e nos e-mails.
T19 Notificações: processar a fila notification_outbox por e-mail (Resend) e WhatsApp (Twilio), com templates, opt-in e opt-out, tentativas, status de entrega e cron na Vercel. Marcar [!] enquanto faltarem RESEND_API_KEY, TWILIO_* e REMINDER_CRON_SECRET.
T20 Assinatura digital ICP-Brasil das receitas: preparar a integração com provedor homologado sem armazenar chave privada. Marcar [!] até o usuário contratar o provedor.

FASE 6 - Qualidade e entrega
T21 Testes de ponta a ponta dos fluxos principais: cadastro, agendamento, pagamento, teleconsulta, prontuário, receita, comissão e anúncio.
T22 Revisão de responsividade, acessibilidade e PWA nas telas principais.
T23 Atualizar HANDOFF_AI_STUDIO.md, AUDIT_ACAO_DRVET.md, ENV_SETUP.md, README_MIGRATIONS.md e .env.example com tudo que mudou.
T24 Deploy: variáveis de ambiente na Vercel, vercel.json, crons, checklist de produção e teste de fumaça. Produção só com autorização do usuário.
T25 Relatório final: matriz de aderência atualizada, lista do que depende do usuário e o que ficou fora.