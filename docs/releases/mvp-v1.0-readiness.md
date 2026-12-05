# EduSearch MVP V1.0 — Matriz de prontidão

| Campo | Valor |
| --- | --- |
| Commit base auditado | `1a828f0` (`main` = `origin/main`, 2026-12-05) |
| Branch | `feat/mvp-readiness-stabilization-v1` |
| Escopo | `apps/api`, `apps/web`, `apps/website`, `apps/admin`, `packages/ui`, `supabase/`, `workers/`, `.github/workflows`, `docs/` |
| Acesso a produção nesta auditoria | **Nenhum.** Sem credenciais de Supabase, Vercel, Cloudflare, Google, AbacatePay ou Resend. Toda "evidência de produção" abaixo vem dos registros de release existentes no repositório, não de verificação nova |
| Conclusão | **Não pronto para beta com alunos e professores reais.** O código cobre quase toda a jornada, mas bloqueadores P0 de operação/negócio impedem que um aluno real contrate e pague uma aula real (ver §3) |
| Atualização 2026-12-05 (Trust V2) | Branch `feat/teacher-trust-human-review-v2`: o P0-1 (credenciamento sem caminho de aprovação) foi **resolvido em código** com revisão humana auditável ([teacher-trust-v2.md](teacher-trust-v2.md)). A migration ainda **não foi aplicada** em produção. Fatos operacionais confirmados pelo responsável em §2.5 |
| Atualização 2026-12-06 (Agenda V1) | Branch `feat/mvp-scheduling-production-v1`: estágio `production` da agenda na API (beta fechado com allowlist, documentos vigentes, reserva só por checkout, interruptor `API_SCHEDULING_BOOKINGS_PAUSED`), bloqueios e horários extras do professor, preço e formação verificada no perfil. Migration `20261206090000` **não aplicada** em produção. Detalhes: [mvp-scheduling-production-v1.md](mvp-scheduling-production-v1.md) |
| Atualização 2026-12-05 (cadastro · etapa 5) | PR #60 mergeada na `main` (`b82e2fe`, verificado no git). Branch `feat/teacher-onboarding-academic-verification`: a etapa "Verificação de formação" do cadastro deixou de ser "etapa futura" e usa o mesmo fluxo de credenciamento da Trust V2 (sem migration, sem mudança de API). Evidências em §6.1 |

## 1. Legenda

| Estado | Significado nesta matriz |
| --- | --- |
| `READY` | Código + testes automatizados aprovados + funcionamento em produção registrado |
| `IMPLEMENTED_NOT_VALIDATED` | Código e testes aprovados; sem comprovação em produção (ou desligado por flag) |
| `PARTIAL` | Parte da funcionalidade existe; lacuna funcional conhecida |
| `BLOCKED` | Código existe, mas depende de decisão/integração/operação externa para funcionar |
| `NOT_IMPLEMENTED` | Não existe código |
| `DEFERRED` | Fora do MVP por decisão |

Colunas de evidência: **Código** = arquivos; **Testes** = suíte que cobre (resultado desta auditoria em §6);
**Produção** = registro existente em `docs/` (não reverificado).

## 2. Matriz por módulo

### 2.1 Jornada do aluno

| Funcionalidade | Estado | Código | Testes | Produção | Problema | Prior. | Critério de aceite | Dependências |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Login Google | IMPLEMENTED_NOT_VALIDATED | `apps/web/src/lib/auth/*`, `components/GoogleSignIn.tsx` | `auth.mjs` (GIS/Supabase falsos), unit | Config. de produção preparada, **não aplicada** (`production-environment-cleanup.md`) | Estágio `production` exige links jurídicos vigentes | P0 | Login real em produção com `VITE_STAGE_GOOGLE_AUTH=production` | Legal vigente, Cloudflare Pages env |
| Controle de admissão | BLOCKED | `20261119120200_signup_admission_hook.sql` | `test_rls.py` (banco) | Hook **desligado** | Comentário da API diz que "admissão já restringe quem entra" em `testing`, mas o hook está desligado: qualquer conta Google entra | P0 | Decisão: beta fechado com allowlist ligada **ou** cadastro aberto com legal vigente | Supabase Auth Hooks |
| Cadastro/onboarding | IMPLEMENTED_NOT_VALIDATED | `pages/account/*Onboarding.tsx`, `routers/onboarding.py`, `components/CredentialingFlow.tsx` | `persistence.mjs`, `credentialing.mjs`, `test_onboarding_*`, `test_teacher_document_upload_db.py` | Persistência em `testing` (auditoria 30/11). Etapa 5 do professor conectada ao credenciamento: aguardando merge | — | P1 | Onboarding real em produção, com documentos enviados pela etapa 5 e revisados na Central | Persistência `production`, merge da etapa 5 |
| Perfil acadêmico | IMPLEMENTED_NOT_VALIDATED | `StudentOnboarding.tsx`, `/v1/me/student-profile` | `persistence.mjs`, `test_onboarding_db.py` | idem | — | P1 | idem | idem |
| Catálogo acadêmico | READY | `catalog.py`, `SubjectCombobox` | `test_academic_catalog*`, CI | ✅ `academic-catalog-v1.1.md` | — | — | — | — |
| Pesquisa de professores | BLOCKED | `/v1/teachers`, `Explore.tsx` | `agenda.mjs`, `test_scheduling_db.py`, `test_trust_v2_db.py` | Sem professores publicados | Só lista **publicados**; o caminho de credenciamento existe na Trust V2, mas não está implantado | P0 | ≥ 1 professor credenciado visível | Deploy Trust V2 + revisão real |
| Filtros e recomendações / Smart Match | IMPLEMENTED_NOT_VALIDATED | `matching.py`, `20261129100000_*` | `matching.mjs`, `test_matching*`, `test_trust_v2_db.py` (só entra credenciado **com agenda**) | Determinístico, sem IA | Sem candidatos até o deploy da Trust V2 | P0 (via Trust) | Recomendação com professor real | Trust V2 |
| Perfil público do professor | IMPLEMENTED_NOT_VALIDATED | `TeacherDetails.tsx`, `/v1/teachers/{id}` | `agenda.mjs`, `payments.mjs`, `test_catalog_db.py` | — | Agenda V1: preço por aula (com pagamentos ligados) e categoria do credenciamento aprovado; graduação em andamento nunca aparece como concluída | P1 | — | Trust Engine |
| Disponibilidade e agendamento | IMPLEMENTED_NOT_VALIDATED (Agenda V1) | `services/scheduling.py`, `services/scheduling_gate.py`, `BookingPanel.tsx`, `20261206090000_scheduling_production_v1.sql` | `agenda.mjs`, `test_scheduling_db.py`, `test_scheduling_production_db.py` (18) | API em `testing`; migration V1 **não aplicada** | Estágio `production` implementado (allowlist, documentos vigentes, só checkout, interruptor). Falta homologar com contas reais | P0 | Homologação real de [mvp-scheduling-production-v1.md](mvp-scheduling-production-v1.md) §8 | Legal vigente, allowlist, deploy da migration |
| Checkout Pix | BLOCKED | `services/payments.py`, `Payment.tsx` | `payments.mjs`, `test_payments*` | Sandbox apenas | Produção exige `abc_prod_`, split confirmado e aprovação formal | P0 | Pix real de baixo valor conciliado (`payments-homologation.md`) | AbacatePay (split), homologação financeira |
| Confirmação de pagamento | IMPLEMENTED_NOT_VALIDATED | webhook HMAC + reconciliação por polling | `test_payments_db.py` (idempotência, assinatura) | Sandbox | — | P0 (com checkout) | Webhook de produção validado | idem |
| Google Calendar / Meet | IMPLEMENTED_NOT_VALIDATED | `google_calendar.py`, `services/scheduling.py` | `test_scheduling_units.py`, `agenda.mjs` | `testing` | Verificação OAuth do Google para escopo de Calendar não comprovada no repositório | P1 | Evento + Meet criados para professor real | Google Cloud (consent screen) |
| Cancelamento | IMPLEMENTED_NOT_VALIDATED | `/v1/lessons/{id}/cancel` | `test_scheduling_db.py`, `test_payments_db.py` | — | — | P1 | — | — |
| Reembolso | PARTIAL | `refund_requests`; `AbacatePayClient.refund()` **sem chamador** | `test_payments_db.py` | — | Reembolso vira **solicitação**; não há tela/endpoint que execute o estorno no gateway | P1 | Runbook manual aprovado **ou** ação de Admin auditada | Homologação financeira |
| Conclusão de aulas (Proteção de Aula) | IMPLEMENTED_NOT_VALIDATED | `lesson_protection.py`, migrations `20261128*` | `lessonProtection.mjs`, `test_lesson_protection*` | Cron **implantado** com segredo (a cada 15 min, informado em 05/12) | Execução real ainda não homologada (nenhuma aula real) | P1 | Primeira varredura auditada sobre aula real | — |
| Avaliação de professores | NOT_IMPLEMENTED | — | — | — | Não há tabela, endpoint ou tela de avaliação | P2 | — | — |
| Histórico de aulas | IMPLEMENTED_NOT_VALIDATED | `/v1/me/lessons`, `Lessons.tsx` | `agenda.mjs` | — | — | P1 | — | — |
| Learning Space | IMPLEMENTED_NOT_VALIDATED | `learning.py`, `Learning.tsx` | `learning.mjs`, `test_learning*` | — | Sem IA generativa (conforme restrição) | P2 | — | — |
| Notificações | PARTIAL | `notifications.py`, outbox, `workers/notifications-cron` | `test_notifications*` | Worker **implantado** (1 min) e domínio `mail.edusearch.com.br` **verificado** no Resend (informado em 05/12); estágio de envio da API não confirmado | Nenhum envio real homologado | P1 | E-mail transacional real entregue e conferido | Operador |
| Responsividade | IMPLEMENTED_NOT_VALIDATED | Tailwind + `packages/ui` | capturas 320–1440 px em todos os E2E | — | — | — | — | — |
| Títulos das páginas (a11y) | **Corrigido nesta PR** | `lib/routeTitles.ts` | unit | — | Rotas reais da conta exibiam "Página não encontrada" na aba | P1 | Unit test cobre todas as rotas `/conta` | — |

### 2.2 Jornada do professor

| Funcionalidade | Estado | Código | Testes | Produção | Problema | Prior. | Critério de aceite | Dependências |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Login/onboarding | IMPLEMENTED_NOT_VALIDATED | `TeacherOnboarding.tsx` | `persistence.mjs`, `credentialing.mjs` (etapa 5) | `testing` | Etapa 5 ("Verificação de formação") ligada ao credenciamento Trust V2; aguarda merge | P1 | Professor real envia documentos pela etapa 5 e acompanha o estado | Legal vigente, merge da etapa 5 |
| Perfil profissional, disciplinas, formação | IMPLEMENTED_NOT_VALIDATED | `/v1/me/teacher-profile` | `test_onboarding_*` | — | — | P1 | — | — |
| Upload de documentos / Storage privado | IMPLEMENTED_NOT_VALIDATED | `CredentialingFlow.tsx` (página de credenciamento e etapa 5 do cadastro), `trust/inspection.py` | `credentialing.mjs`, `test_trust_engine*`, `test_teacher_document_upload_db.py` (11) | — | Upload pelo titular, SHA-256, limite 10 MiB, PDF sem scripts | P1 | — | Bucket privado + policies conferidos em produção |
| Trust Engine / credenciamento | IMPLEMENTED_NOT_VALIDATED (Trust V2) | `app/trust/*`, `20261205090000_trust_v2_human_review.sql` | `test_trust_engine*`, `test_trust_v2_db.py` (22), `admin.e2e.mjs`, `credentialing.mjs` | Cron Trust **implantado** (5 min, informado em 05/12); migration V2 **aplicada** (verificado 05/12); API/Admin aguardam merge | Revisão humana auditável substitui só identidade/formação; aprovação recalcula todos os requisitos no banco | **P0** até o deploy | Migration aplicada + primeiro credenciamento real revisado e auditado | Autorização de deploy, revisores habilitados |
| Elegibilidade comercial | IMPLEMENTED_NOT_VALIDATED | `20261201100000_*` (gatilho) | `test_*_db.py` | — | Correta; depende do credenciamento | — | — | Trust Engine |
| Preços | IMPLEMENTED_NOT_VALIDATED | perfil + `payment_create_hold` | `test_payments_db.py` | — | — | P1 | — | — |
| Disponibilidade recorrente / agenda | IMPLEMENTED_NOT_VALIDATED | `/v1/me/availability`, `/v1/me/availability/exceptions`, `Agenda.tsx` | `agenda.mjs`, `test_scheduling_production_db.py` | `testing` | Agenda V1: bloqueios (férias/compromissos) e horários extras por data, aplicados também pelo banco (reserva, Pix e reagendamento) | P1 | — | Estágio de agenda |
| Google Calendar / Meet | IMPLEMENTED_NOT_VALIDATED | ver aluno | — | — | — | P1 | — | Google |
| Conclusão e comprovação | IMPLEMENTED_NOT_VALIDATED | check-in, relatório, confirmação | `lessonProtection.mjs` | — | Cron pendente | P1 | — | Cron |
| Dashboard financeiro | IMPLEMENTED_NOT_VALIDATED | `TeacherFinancePanel.tsx`, `/v1/me/teacher-finance` | `payments.mjs` | Sandbox | Texto "valores simulados" fixo — **corrigido nesta PR** (depende do estágio) | P2 | — | — |
| Comissão vigente (15 %) | READY (regra) | `commission_policies` v1, `commission.ts` | unit + banco | Política v1 ativa (registro) | Não alterada | — | — | — |
| Split financeiro | BLOCKED | `API_ABACATEPAY_SPLIT_ENABLED` | `test_payments_db.py` | `false` | Suporte do provedor não confirmado | P0 | Split conciliado em Pix real | AbacatePay |
| Retenção/liberação de valores | IMPLEMENTED_NOT_VALIDATED | `lesson-earnings`, Proteção de Aula | `test_lesson_protection_db.py` | — | — | P1 | — | Cron |
| Conta de recebimento (subconta) | IMPLEMENTED_NOT_VALIDATED | `/v1/me/payout-account` | `test_payments_db.py` | Sandbox | — | P0 (com checkout) | Subconta de produção validada | AbacatePay |
| Saques | BLOCKED (deliberado) | `/v1/me/withdrawals` | `test_payments_db.py` | `API_SUBACCOUNT_WITHDRAWALS_ENABLED=false` | Exige homologação financeira | P1 | — | Homologação |
| Notificações | PARTIAL | ver aluno | — | ver aluno | — | P1 | — | — |

### 2.3 Administração (Admin V2.1)

| Funcionalidade | Estado | Código | Testes | Produção | Problema | Prior. | Critério de aceite | Dependências |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Autenticação + RBAC | IMPLEMENTED_NOT_VALIDATED | `20261125010000_admin_rbac.sql`, `routers/admin.py` | `admin.e2e.mjs`, `test_admin_*` | Release gate PR #58 | — | P1 | — | — |
| Dashboard real por ambiente | IMPLEMENTED_NOT_VALIDATED | `admin_dashboard_v2` | `test_admin_release_gate_db.py` | Migration `20261202100000` **aplicada** em produção (informado em 05/12) | Gate do schema atendido | — | Conferir o dashboard com dados reais | — |
| Gestão de alunos | PARTIAL | `/admin/students` (leitura) | admin E2E | — | Sem suspensão de aluno | P1 | — | — |
| Gestão de professores / suspensão | IMPLEMENTED_NOT_VALIDATED | `admin_transition_teacher` | `test_admin_db.py` | — | — | P1 | — | — |
| Credenciamento | IMPLEMENTED_NOT_VALIDATED | `apps/admin/src/credentialing.tsx`, `/admin/trust/queue`, `/review`, `/evidence`, `/approve` … | `admin.e2e.mjs`, `test_trust_v2_db.py` | Não publicado | Central de credenciamento com evidência humana fundamentada, acesso a documento por link de 60 s auditado, decisões com trava de duplo envio | P0 (deploy) | Deploy na ordem Supabase → API → Admin | Trust V2 |
| Catálogo | READY | `/admin/catalog/*` | CI | ✅ | — | — | — | — |
| Aulas, disputas, resolução | IMPLEMENTED_NOT_VALIDATED | `/admin/lessons/*` | `test_admin_*` | — | — | P1 | — | — |
| Financeiro sandbox × produção | IMPLEMENTED_NOT_VALIDATED | `admin_financial_list_v2` | gate | — | — | P1 | — | Migration |
| Reembolso executado pelo Admin | NOT_IMPLEMENTED | — | — | — | Só `refund_due` registrado | P1 | — | Homologação |
| Denúncias de usuários (fora de aula) | NOT_IMPLEMENTED | — | — | — | Só contestação de aula | P2 | — | — |
| Auditoria | IMPLEMENTED_NOT_VALIDATED | `admin_audit_log` | `test_admin_db.py` | — | — | — | — | — |
| Headers de segurança do Admin | **Corrigido nesta PR** | `apps/admin/public/_headers` | build | — | Admin não tinha `_headers` (sem anti-clickjacking/nosniff) | P1 | Headers presentes no deploy | Cloudflare Pages |
| Responsividade/a11y | IMPLEMENTED_NOT_VALIDATED | — | admin E2E + axe (dois temas) | — | — | — | — | — |

### 2.4 Jurídico, plataforma e integrações

| Item | Estado | Evidência | Problema | Prior. | Dependências |
| --- | --- | --- | --- | --- | --- |
| Documentos jurídicos V1.0 | BLOCKED | 7 documentos `final` no repositório; **7 versões `candidate` no Supabase** (informado em 05/12) | Configurados, mas **sem vigência**: razão social/endereço e verificações obrigatórias pendentes (`checklist-publicacao.md`) | **P0** | Jurídico, comprovante cadastral |
| Aceite versionado | IMPLEMENTED_NOT_VALIDATED | `20261129130000`, guarda de reserva `20261201090000` | Sem versão vigente nada é exigido | P0 (com legal) | idem |
| Website público | READY (conteúdo) | `check:legal`, `legal-browser.mjs` | Copy não promete IA nem recurso inexistente | — | — |
| Demonstração HackBrasil | READY (isolamento) | `VITE_DEMO_MODE`, `no-demo.mjs`, guarda no CI | Isolada da produção | — | — |
| Supabase Auth/Postgres/RLS | IMPLEMENTED_NOT_VALIDATED | CI banco + Security Advisor | Testes de banco **não rodaram localmente** (sem Docker) — dependem do CI | — | — |
| Supabase Storage | IMPLEMENTED_NOT_VALIDATED | policies de bucket privado | Conferir em produção | P1 | — |
| Google OAuth / Calendar / Meet | IMPLEMENTED_NOT_VALIDATED | — | Verificação do app OAuth não registrada | P1 | Google |
| AbacatePay | BLOCKED | API configurada em `production` e PWA em `sandbox` (informado em 05/12) | Configurado, **não homologado**: split e Pix real conciliado pendentes. Com o PWA em sandbox nenhum checkout real parte da interface; manter assim até a homologação | P0 | Provedor, homologação financeira |
| Resend | PARTIAL | domínio `mail.edusearch.com.br` verificado (informado em 05/12) | Configurado; envio real não homologado nesta auditoria | P1 | — |
| Firecrawl | NOT_IMPLEMENTED no código | nenhuma referência no repositório | Restrição "preservar Firecrawl": nada a preservar no código; se existir uso operacional fora do repo, documentar | P2 | — |
| Cloudflare (Pages + Workers cron) | IMPLEMENTED_NOT_VALIDATED | `wrangler*.jsonc` | 3 workers **implantados** com cron e segredos: Trust 5 min, Notificações 1 min, Proteção de Aula 15 min (informado em 05/12; não reverificado, sem credenciais). Não recriar | P1 | Primeira execução auditada de cada cron |
| Vercel (API) | IMPLEMENTED_NOT_VALIDATED | config. e docs | Não migrar nesta implantação | — | — |
| Health/readiness | PARTIAL | `GET /health` (sem banco) | Não existe readiness com banco/JWKS | P2 | — |
| Rate limiting | PARTIAL | só catálogo e cliente | Sem limite por usuário em checkout/escrita | P1 | Vercel/Cloudflare WAF |
| CORS | READY (configurado) | allowlist exata, sem credenciais | Produção inclui `app.edusearch.com.br` e `admin.edusearch.com.br`; documentação da API desligada (`API_ENABLE_DOCS=false`) (informado em 05/12) | — | — |
| Endpoints internos (Cron) | **Corrigido nesta PR** | `app/auth/service.py` | Credencial com caractere não ASCII gerava 500 em vez de 401 | P1 | — |
| Webhook AbacatePay | READY (código) | segredo + HMAC em tempo constante, limite de corpo | — | — | — |
| Logs | READY (código) | só classes de exceção e IDs; nenhum e-mail/token | — | — | — |
| Dependências | READY | `pnpm audit --prod` e `pip-audit` sem vulnerabilidades conhecidas (2026-12-05) | — | — | — |
| Arquitetura documentada | **Corrigido nesta PR** | `docs/architecture.md` | Ainda citava Gemini para matching | P2 | — |

### 2.5 Fatos operacionais confirmados pelo responsável (05/12/2026)

Informados pelo responsável. **Não reverificados nesta implantação** (sem credenciais, por decisão).
Nada foi recriado nem alterado.

| Item | Configurado | Implantado | Homologado |
| --- | --- | --- | --- |
| CORS com `app.edusearch.com.br` e `admin.edusearch.com.br` | ✅ | ✅ (API) | — |
| `API_ENABLE_DOCS=false` | ✅ | ✅ | — |
| Worker Trust (cron 5 min, segredos) | ✅ | ✅ | ❌ sem execução auditada registrada |
| Worker Notificações (cron 1 min, segredos) | ✅ | ✅ | ❌ sem envio real conferido |
| Worker Proteção de Aula (cron 15 min, segredos) | ✅ | ✅ | ❌ sem aula real |
| Domínio `mail.edusearch.com.br` no Resend | ✅ verificado | ✅ | ❌ sem entrega real conferida |
| Pagamentos: API `production` / PWA `sandbox` | ✅ | ✅ | ❌ split e Pix real pendentes |
| 7 documentos jurídicos V1.0 | ✅ como `candidate` | ✅ no Supabase | ❌ sem vigência |
| Admin V2.1 (migration `20261202100000`) | ✅ | ✅ aplicada (verificado) | — |
| Trust V2: migration `20261205090000` | ✅ | ✅ aplicada (verificado; versão da PR #60) | ❌ |
| Trust V2: API, Admin, Web | ✅ PR #60 mergeada (`b82e2fe`) | Informado pelo responsável em 05/12 (não verificado por esta branch) | ❌ checklist em `teacher-trust-v2.md` §9.5 |
| Cadastro: etapa 5 "Verificação de formação" ligada à Trust V2 | ✅ branch `feat/teacher-onboarding-academic-verification` (só frontend, testes e docs) | ❌ aguardando revisão e merge | ❌ incluir no checklist §9.5 (envio pelo cadastro) |

## 3. Backlog definitivo do MVP

### P0 — Bloqueadores de lançamento

1. **Credenciamento: deploy da Trust V2.** ~~Sem caminho de aprovação~~: **resolvido em código** pela revisão humana
   auditável ([teacher-trust-v2.md](teacher-trust-v2.md)). Migration `20261205090000` já aplicada (verificado em
   05/12); PR #60 mergeada (`b82e2fe`); faltam habilitar revisores e homologar (§9.5 do registro). A etapa 5 do cadastro passa
   a levar o professor ao envio de documentos (branch `feat/teacher-onboarding-academic-verification`). Até lá: zero professores publicados ⇒
   busca, Smart Match, agenda e checkout vazios.
2. **Documentos jurídicos sem vigência.** Bloqueia estágio `production` de login, persistência, agenda e
   pagamentos no frontend. Requer dados cadastrais e verificações de `checklist-publicacao.md`, depois a
   migration `legal_v1_0_current` renderizada com data efetiva.
3. ~~**Agenda sem estágio de produção na API.**~~ **Resolvido em código (Agenda V1):** `production` exige
   allowlist de admissão, documentos da contratação vigentes e reserva só por checkout. Pendente: deploy da
   migration `20261206090000` e homologação real ([mvp-scheduling-production-v1.md](mvp-scheduling-production-v1.md)).
4. **Pagamentos reais.** Split AbacatePay, chave `abc_prod_`, webhook de produção e Pix de baixo valor
   conciliado (`payments-homologation.md`). Sem isso não há operação comercial.
5. **Admissão de contas indefinida.** Hook de allowlist desligado enquanto a API trata `testing` como "contas
   autorizadas". Ligar o hook para o beta fechado (e cadastrar testadores) **ou** abrir o cadastro após o
   item 2.
6. ~~**Ordem de deploy do Admin V2.1.**~~ Migration `20261202100000` **aplicada em produção** (informado em
   05/12). Item encerrado do lado do banco.

### P1 — Experiência essencial

1. ~~Implantar os crons~~: os 3 workers estão implantados (informado em 05/12). Falta registrar a primeira execução auditada de cada um.
   Trust Engine e as transições da Proteção de Aula não andam.
2. Reembolso operacional: runbook manual aprovado ou ação de Admin auditada que chame o estorno do gateway.
3. Notificações transacionais (Resend + DNS + `notifications-cron` com `package.json`, testes e CI).
4. Rate limiting por usuário em escrita/checkout (WAF Cloudflare/Vercel ou limite na API).
5. Suspensão de aluno no Admin.
6. Verificação do app OAuth do Google para o escopo de Calendar; conferir bucket privado em produção.
7. Aplicar `production-environment-cleanup.md` no Cloudflare Pages após os P0 1–2.
8. Saques: manter desligados até homologação financeira explícita.

### P2 — Pós-MVP

Avaliação de professores; denúncias fora de aula; readiness com banco/JWKS; HSTS/CSP completas nos
Pages; foto de perfil personalizada; Firecrawl (sem uso no código atual).

## 4. Correções desta implantação

| Correção | Arquivos | Teste |
| --- | --- | --- |
| Títulos das rotas reais da conta (antes "Página não encontrada") | `apps/web/src/lib/routeTitles.ts`, `apps/web/src/app/router.tsx` | `scripts/unit.test.mjs` (2 testes) |
| Endpoints internos: credencial não ASCII → 401 (antes 500) | `apps/api/app/auth/service.py`, 3 routers | `tests/test_internal_secrets.py` (4 testes; falham sem a correção) |
| Headers de segurança do Admin | `apps/admin/public/_headers` | build |
| Texto financeiro coerente com o estágio | `apps/web/src/pages/account/Dashboard.tsx` | `payments.mjs` |
| Documentação de arquitetura sem Gemini | `docs/architecture.md` | — |

Nenhuma migration, flag, secret, comissão, dado de produção ou deploy foi alterado.

## 5. Migrations e configurações pendentes (sem valores)

| Item | Situação |
| --- | --- |
| `20261202100000_admin_stabilization_reads.sql` | **Aplicada em produção** (verificado em 05/12 por `supabase migration list`) |
| `20261205090000_trust_v2_human_review.sql` | **Aplicada em produção** (verificado em 05/12 por `migration list`, `db push --dry-run` = up to date e consulta ao catálogo; versão idêntica à PR #60). Aplicação anterior à autorização final: confirmar o responsável. Aditiva, rollback compensatório em `supabase/rollback/20261205_trust_v2_human_review_down.sql` |
| `20261206090000_scheduling_production_v1.sql` | **Não aplicada.** Aditiva (exceções de disponibilidade, regra única de disponibilidade, portões do estágio `production`). Aplicar **antes** do deploy da API da Agenda V1. Rollback compensatório em `supabase/rollback/20261206_scheduling_production_v1_down.sql` |
| `supabase/pending/legal_v1_0_current.sql` | Preparada; só entra em `migrations/` com autorização jurídica |
| Migrations `20261128*`/`20261129*`/`20261201*` | Status em produção não comprovado nesta auditoria — conferir `supabase migration list` com operador |
| API (Vercel) | `API_SCHEDULING_STAGE`, `API_SCHEDULING_BOOKINGS_PAUSED`, `API_PAYMENTS_STAGE`, `API_PAYMENTS_PRODUCTION_APPROVED`, `API_ABACATEPAY_SPLIT_ENABLED`, `API_ABACATEPAY_API_KEY`, `API_ABACATEPAY_WEBHOOK_SECRET`, `API_ABACATEPAY_WEBHOOK_PUBLIC_KEY`, `API_SUBACCOUNT_WITHDRAWALS_ENABLED` (manter `false`), `API_NOTIFICATIONS_STAGE`, `API_RESEND_API_KEY`, `API_RESEND_FROM`, `API_NOTIFICATIONS_DISPATCH_SECRET`, `API_TRUST_DISPATCH_SECRET`, `API_LESSON_PROTECTION_SWEEP_SECRET`, `API_CORS_ORIGINS` (incluir Admin) |
| Web (Cloudflare Pages) | `VITE_STAGE_*`, `VITE_DEMO_MODE=off`, `VITE_LEGAL_TERMS_URL`, `VITE_LEGAL_PRIVACY_URL` (ver `production-environment-cleanup.md`) |
| Workers | `TRUST_DISPATCH_SECRET`, `LESSON_SWEEP_SECRET`, `NOTIFICATIONS_DISPATCH_SECRET` (nomes conforme cada `README.md`) |
| Supabase | Hook *Before User Created* (decisão P0-5) |

## 6. Resultado dos testes (execução local, 2026-12-05)

Ambiente: Windows 11, Node 26.14, pnpm 10.34.9 (via npx), Python 3.15.2, Chrome 158 headless.
Sem Docker/Supabase CLI ⇒ testes PostgreSQL e o e2e do Worker (workerd) **não executados localmente**;
eles rodam no Backend CI da PR.

### 6.1 Cadastro · etapa 5 "Verificação de formação" (branch `feat/teacher-onboarding-academic-verification`, local, 2026-12-05)

| Verificação | Comando | Resultado |
| --- | --- | --- |
| Typecheck ui / web / admin | `pnpm -r --filter @edusearch/{ui,web,admin} typecheck` | ✅ |
| Lint web | `pnpm --filter @edusearch/web lint` | ✅ |
| Build web | `pnpm --filter @edusearch/web build` | ✅ |
| Unitários web | `node --test scripts/unit.test.mjs` | ✅ 109/109 (3 novos: versão vigente, selo do documento, resumo na revisão) |
| API + PostgreSQL 17 | `pytest -q` | ✅ 646/646 (11 novos em `test_teacher_document_upload_db.py`) |
| Lint/format API | `ruff check .`, `ruff format --check .` | ✅ |
| Credenciamento + etapa 5 (navegador) | `credentialing.mjs` | ✅ 75 verificações (26 → 75): sem documento, dossiê, tipo/tamanho inválidos, falha no Storage, recusa do servidor, upload, reenvio (v2/v3), envio, aguardando análise, correção solicitada, aprovado, axe em cada estado, 320–1440 px |
| Persistência (salvar na etapa 5) | `persistence.mjs` | ✅ 88 |
| Login/onboarding (prévia sem envio) | `auth.mjs` | ✅ 195 |
| Demais suítes do Frontend CI | smoke, a11y, agenda, payments, lesson-protection, matching, learning, legal, no-demo, admin-e2e (287), legal-browser, journey (41/41) | ✅ todas |

Não houve migration nem mudança de API: o contrato da Trust V2 já cobria o envio. Isolamento entre professores,
acesso só de revisores com `teachers.verify` e invalidação da evidência anterior continuam cobertos por
`test_trust_engine_db.py` e `test_trust_v2_db.py`.

### Aprovados

| Suíte | Comando | Resultado |
| --- | --- | --- |
| Typecheck (todos os pacotes) | `pnpm -r typecheck` | ✅ |
| Lint web / Admin | `pnpm --filter @edusearch/web lint`, `... admin lint` | ✅ / ✅ |
| Lint e formatação API | `ruff check .`, `ruff format --check .` | ✅ (118 arquivos) |
| Build (website, web, admin, ui) | `pnpm -r build` | ✅; bundles sem segredos; build de produção sem demonstração |
| Unitários web | `test:unit` | ✅ 105/105 (2 novos) |
| Unitários Admin | `test:auth` | ✅ 6/6 |
| Jurídico website | `test:legal`, `check:legal` | ✅ 25/25; ✅ |
| API sem banco | `pytest -q` | ✅ 325 aprovados (4 novos) |
| Workers cron | `node --test` trust-cron / lesson-protection-cron | ✅ 7/7; ✅ 7/7 |
| Smoke | `smoke.mjs` | ✅ 36 rotas |
| Acessibilidade (axe + teclado) | `a11y.mjs` | ✅ |
| Login/onboarding | `auth.mjs` | ✅ 194 verificações |
| Persistência | `persistence.mjs` | ✅ 81 |
| Agenda/marketplace | `agenda.mjs` | ✅ 110 |
| Checkout Pix sandbox | `payments.mjs` | ✅ 55 |
| Credenciamento | `credentialing.mjs` | ✅ 26 |
| Proteção de Aula | `lessonProtection.mjs` | ✅ 32 |
| Smart Match | `matching.mjs` | ✅ 17 |
| Learning Space | `learning.mjs` | ✅ 19 |
| Aceite jurídico | `legal.mjs` | ✅ 31 |
| Produção sem demonstração | `no-demo.mjs` | ✅ 17 |
| Páginas jurídicas (navegador) | `legal-browser.mjs` | ✅ 108 |
| Jornada completa (regressão) | `journey.mjs` | ✅ 41/41 etapas |
| Dependências | `pnpm audit --prod`, `pip-audit -r constraints.txt` | ✅ nenhuma vulnerabilidade conhecida |

### Reprovados / instáveis

| Suíte | Resultado | Análise |
| --- | --- | --- |
| Admin E2E (`admin.e2e.mjs`) | ✅ **Corrigido na PR #60** (antes: intermitente) | Causa raiz comprovada: a troca de tema alterava `data-theme` com as `transition` de cor de 150 ms dos botões ainda ativas, e o axe media cores interpoladas entre os dois temas (ex.: `#adb8c3` sobre `#596e7e`, 2.63:1). `applyTheme` agora troca o tema de uma vez (`data-theme-switching` desliga as transições só durante a troca). O E2E prova que nenhuma cor fica interpolando, inclusive pelo botão real de tema. Sem desligar regras do axe nem usar retries |

### Não executados localmente (bloqueados por ambiente)

| Suíte | Motivo | Onde roda |
| --- | --- | --- |
| PostgreSQL (`pytest tests/db`, 277 testes), lint plpgsql, Security Advisor, reset | Sem Docker/Supabase CLI nesta máquina | Backend CI → job "database" da PR |
| E2E da API no workerd (`worker/e2e.py`) | Sem Docker/uv | Backend CI → job "worker" |
| Verificações em produção | Sem credenciais (por decisão desta implantação) | Operador autorizado |

### Limitações do ambiente

Node local 26 (CI usa 22); Python 3.15 (CI usa 3.13); Chrome 158 headless. Os servidores Vite precisam
subir em sequência (subir todos juntos corrompe o cache `.vite` e gera "Invalid hook call" — artefato do
ambiente, observado e descartado nesta auditoria).

### Regressões identificadas

Nenhuma regressão funcional introduzida pelas últimas implantações foi encontrada nas suítes executadas.
