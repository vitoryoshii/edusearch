# Teacher Onboarding & Trust Engine V2: revisão humana auditável

| Campo | Valor |
| --- | --- |
| Branch | `feat/teacher-trust-human-review-v2` (base `main` = `0ea3eb4`, inclui a PR #59) |
| Migration | `supabase/migrations/20261205090000_trust_v2_human_review.sql` (aditiva) |
| Rollback | `supabase/rollback/20261205_trust_v2_human_review_down.sql` (compensatório, manual) |
| Situação | Banco de produção **já contém** a migration (verificado em 2026-12-05, §9.1). API, Admin e Web aguardam o merge da PR #60 |
| Resolve | P0-1 da matriz de prontidão: não havia caminho legítimo para aprovar um professor |

## 1. Problema

Os provedores externos de identidade e de formação só aceitam `none`: não existe integração homologada nem
contratada. Com isso o motor automático encerra todo dossiê em `pending_external`. Na V1 a revisão humana
podia reprocessar, pedir correção, reprovar ou manter a decisão, mas nunca aprovar. Resultado: nenhum
professor credenciado, vitrine vazia e Smart Match, agenda e checkout sem candidatos.

## 2. Decisão

A revisão humana passa a ser **uma fonte de verificação**, não um atalho:

* A revisão substitui **apenas** as duas verificações que exigem fonte externa: `identity.verified` e
  `academic.issuer_verified`. Os outros 6 requisitos da regra `trust-rules-2026.11-v1` continuam exigindo
  evidência automática do motor (termos, perfil, maioridade, inspeção técnica dos dois arquivos).
* Cada verificação humana é um **registro próprio**: requisito, método, documento, versão, hash, conferências,
  referência e justificativa. Esse registro fica ligado ao ciclo de envio e é append-only.
* A aprovação é uma **função do banco**. Ela recalcula todos os requisitos e falha com
  `trust_approval_requirements_unmet` se faltar qualquer um. Não existe "mudar status" pela API ou pelo Admin.
* Apresentar um documento não é prova. Para a formação, o exame documental sozinho **não é aceito**: é
  preciso registro público oficial, confirmação da instituição ou certificado digital verificável.
* Nenhuma IA, Firecrawl ou serviço externo participa da validação. Os documentos nunca saem do Storage
  privado, exceto por um link assinado de 60 s entregue ao revisor autorizado.

## 3. Arquitetura

```
Professor (web) ── upload ──► Storage privado  teacher-verification/<uid>/<uuid>.<ext>
      │                         (policy: dono lê/insere; revisor só com concessão válida)
      └─ registra ─► API ─► inspeção real (magic bytes, SHA-256, PDF sem script/criptografia)
                         └► private.teacher_verification_register_document (versão N+1)
submit ─► job ─► trust-cron ─► motor V1 (sem provedor) ─► decisão de serviço `pending_external`
Admin (Central de credenciamento)
  ├─ GET  /v1/admin/trust/queue                    fila com filtros
  ├─ GET  /v1/admin/trust/teachers/{id}/review     dossiê, requisitos, revisões, histórico
  ├─ POST /v1/admin/trust/documents/{id}/signed-url concessão auditada + URL assinada (60 s, JWT do revisor)
  ├─ POST /v1/admin/trust/teachers/{id}/evidence    evidência humana por requisito
  ├─ POST .../approve | request-changes | reject | revoke
  └─ todas chamam funções SECURITY DEFINER em `private` executáveis só por `edusearch_api`
```

### Camadas separadas do Trust Engine

| Camada | Onde vive | Quem produz |
| --- | --- | --- |
| Inspeção técnica do arquivo | `teacher_verification_documents.inspection_*` | API (bytes reais) |
| Evidência automática | `teacher_verification_evidence` (job) | Motor (`trust_engine`) |
| Identidade / formação por fonte externa | evidência `external_registry` / `digital_signature` | Provedor (hoje `none`) |
| **Revisão humana** | `teacher_verification_human_reviews` (append-only) | Revisor com `teachers.verify` |
| Decisão de credenciamento | `teacher_verification_decisions` + `teacher_verification_decision_basis` | Motor ou humano com `teachers.approve` |
| Elegibilidade profissional | `teacher_verifications.status = approved` | Decisão |
| Publicação / vitrine | `teacher_profiles.is_published` (gatilho exige credencial aprovada) | Decisão |
| Elegibilidade comercial | gatilho `lessons_require_eligible_teacher` (PR #50), `match_candidates` (agenda, durações, recebedor em produção) | Banco |

### Objetos novos (todos aditivos)

| Objeto | Função |
| --- | --- |
| `private.trust_human_review_rules` | Política `trust-human-review-2026.12-v1`: métodos permitidos e conferências obrigatórias por requisito |
| `private.trust_review_policy` | Linha única: versão vigente e `require_distinct_approver` (dupla checagem, padrão `false`) |
| `private.teacher_verification_human_reviews` | Evidência humana append-only (gatilhos impedem UPDATE/DELETE/TRUNCATE) |
| `private.teacher_verification_decision_basis` | Para cada decisão humana: qual evidência automática ou revisão sustentou cada requisito |
| `private.teacher_document_access_grants` | Concessões de leitura de 2 min por revisor e documento (append-only) |
| Schema `trust_review` + `trust_review.can_read_document(text)` | Predicado da policy do Storage; `private` continua inacessível a `anon`/`authenticated` |
| Policy `teacher_verification_storage_select_reviewer` | Revisor lê o objeto só com concessão válida **e** permissão vigente |
| Permissão `teachers.verify` | Nova; concedida a `operations_admin` (e `super_admin`) |
| Funções `admin_trust_*` (8) e `trust_v2_requirements` | Fila, dossiê, acesso, evidência, aprovar, correções, reprovar, revogar |

A migration **não altera enums** nem redefine funções recriadas pela reconciliação `20261128093000`. A
reexecução da reconciliação continua idempotente: o teste de convergência legado × limpo passa. A
revogação é registrada como decisão humana `rejected` com motivo `verification.credential_revoked_*`.

## 4. Política de revisão humana e evidência mínima

| Requisito | Documento | Métodos aceitos | Conferências obrigatórias para "comprovado" | Referência |
| --- | --- | --- | --- | --- |
| `identity.verified` | identidade (versão vigente) | exame documental, registro público oficial, certificado digital | nome confere com o cadastro; elementos de autenticidade; documento válido; sem sinais de adulteração | obrigatória, exceto no exame documental |
| `academic.issuer_verified` | comprovante de formação (versão vigente) | registro público oficial (ex.: e-MEC), confirmação da instituição, certificado digital | titular confere com a identidade; instituição reconhecida; formação confere com a declarada; a fonte confirma o registro | sempre obrigatória |

Regras aplicadas pelo banco:

1. Quem registra precisa ter **aberto o documento** neste ciclo, por concessão auditada (`trust_document_not_examined`).
2. O documento precisa ser a **última versão**, não recusada, com inspeção técnica aprovada. O hash fica gravado (`trust_document_not_reviewable`).
3. Vale só a **revisão mais recente** de cada requisito no ciclo. Um "não comprovado" posterior derruba o requisito.
4. Um reenvio muda o ciclo (`submitted_at`) e invalida as revisões anteriores. Documento substituído também invalida.
5. A justificativa tem de 20 a 500 caracteres. A referência recusa sequências de 9 ou mais dígitos, para impedir CPF, RG ou número de documento no histórico.
6. Ninguém revisa nem decide o próprio credenciamento (`trust_self_review_forbidden`). Isso é verificado na função e por CHECK na tabela.
7. Dupla checagem opcional: com `require_distinct_approver = true`, quem aprova não pode ser autor das revisões que sustentam a aprovação. Ligar assim que houver dois revisores habilitados.

## 5. Fluxos

### Professor

1. **Rascunho:** dados profissionais (reaproveita o onboarding: bio, formação, disciplinas do catálogo, experiência, modalidade, preço, durações, disponibilidade), dossiê (qualificação, instituição, data de nascimento, termos vigentes) e documentos (PDF/PNG/JPEG ≤ 10 MiB).
2. **Envio:** o dossiê entra na fila e o perfil é despublicado até a decisão. O e-mail `credenciamento-recebido` vai para o outbox.
3. **Aguardando análise** (`pending_external`): a análise técnica concluiu e a confirmação cabe à equipe.
4. **Em análise** (`under_review`): a primeira evidência humana foi registrada.
5. **Correção necessária** (`changes_requested`): o professor vê o motivo exato (ex.: "Envie uma nova foto ou PDF do documento de identidade, legível e completo"). O documento apontado aparece como recusado e a edição é reaberta. O reenvio gera uma nova versão e um novo ciclo.
6. **Credenciado** (`approved`) / **Não aprovado** (`rejected`) / **Suspenso** (`suspended`).

O professor nunca vê o revisor, a justificativa interna, a referência nem as conferências. Também não vê
prazo inventado. O arquivo enviado aparece como "Arquivo recebido", não como "Verificado": só a decisão
marca o documento como aceito.

### Admin (Central de credenciamento, `/credentialing`)

1. A fila abre por padrão em "Aguardando revisão". Há filtros por situação e por nome, paginação e contestação aberta sinalizada.
2. O dossiê mostra o perfil profissional, os 8 requisitos (automático / revisão humana / pendente), os documentos vigentes, as revisões registradas e o histórico.
3. **Visualizar** gera uma concessão auditada (`trust.document_viewed`) e um link assinado de 60 s, aberto em nova aba com `noopener`. O caminho interno nunca vai para o navegador.
4. **Registrar evidência:** requisito, método filtrado pela política, resultado, conferências, referência e justificativa.
5. **Aprovar** só fica habilitado com todos os requisitos comprovados e a permissão certa. O servidor confere de novo.
6. **Solicitar correções** (motivos padronizados), **Não aprovar** (motivo e justificativa) e **Suspender** (para credenciais aprovadas).
7. Todo envio tem trava contra duplo clique. A interface é responsiva de 320 a 1920 px e auditada com axe (WCAG 2.1 AA).

O monitor do Trust Engine (`/trust`) continua igual: resolver uma contestação ainda não aprova ninguém.

## 6. Permissões e transições

| Ação | Permissão | Estados de origem | Destino |
| --- | --- | --- | --- |
| Ver fila/dossiê | `teachers.read` | qualquer, exceto rascunho | — |
| Abrir documento | `teachers.verify` | qualquer, exceto rascunho | — |
| Registrar evidência | `teachers.verify` | `pending_external`, `under_review` | `under_review` |
| Aprovar | `teachers.approve` | `pending_external`, `under_review`, sem contestação aberta, requisitos completos | `approved` (publica) |
| Solicitar correções | `teachers.reject` | `pending_external`, `under_review`, `suspended` | `changes_requested` |
| Não aprovar | `teachers.reject` | `pending_external`, `under_review` | `rejected` |
| Suspender/revogar | `teachers.suspend` | `approved` | `suspended` (despublica) |

`support_admin`, `finance_admin` e `auditor` não abrem documentos nem decidem. Alunos e outros professores
recebem 403 e não enxergam o objeto no Storage. Uma credencial revogada no RBAC corta o acesso na hora: a
policy consulta `admin_has_permission` a cada leitura.

Efeitos da aprovação profissional: publica o perfil. **Não habilita recebimento.** O Smart Match exige agenda
e, em produção, conta de recebimento ativa. O gatilho da PR #50 continua bloqueando reservas de professor
inelegível. A revogação despublica e bloqueia novas reservas, sem tocar em aulas, pagamentos ou repasses
existentes.

## 7. Notificações

As notificações usam o outbox existente e os templates Resend já publicados:

| Evento | Template |
| --- | --- |
| Recebido | `edusearch-credenciamento-recebido-v1` |
| Correções | `edusearch-credenciamento-correcao-v1` |
| Aprovado | `edusearch-credenciamento-aprovado-v1` |
| Não aprovado | `edusearch-credenciamento-nao-aprovado-v1` |

As variáveis são somente `NOME` e `MOTIVO` (código). Nenhum documento, número ou justificativa interna vai
no e-mail. Uma idempotência por decisão impede e-mail duplicado em decisões concorrentes. A revogação não
envia e-mail: não existe template aprovado para ela (§11). Os testes verificam apenas o outbox; nenhum
envio real foi feito.

## 8. Testes

O resultado das execuções está em `docs/releases/mvp-v1.0-readiness.md` §6. Cobertura nova:

| # exigido | Teste |
| --- | --- |
| 1, 2 | `test_trust_v2_db.py` (fluxo completo onboarding → envio → motor → revisão → aprovação); upload real com inspeção (helpers da V1) |
| 3 | `test_students_and_other_teachers_cannot_read_documents`, `test_roles_without_verify_permission_cannot_open_or_decide` (×3 papéis), `test_revoking_reviewer_permission_cuts_document_access` |
| 4 | `test_teacher_cannot_review_or_approve_themself` (API, função e CHECK) |
| 5 | `test_eligible_teacher_is_credentialed_only_after_full_human_review` (evidência com conferências, referência e auditoria) |
| 6 | `test_document_examination_alone_never_proves_academic_record`, `test_human_evidence_requires_*` (×4), `test_failed_or_unexamined_evidence_does_not_count` |
| 7, 9, 10 | fluxo completo: aprovado aparece para alunos (RLS) e entra no Smart Match só com agenda |
| 8, 14 | `test_changes_requested_then_resubmission_requires_new_review` (nova versão, novo ciclo, revisão antiga recusada, decisão ligada à versão 2) |
| 11 | `test_revoked_teacher_leaves_marketplace_and_gets_no_new_bookings` |
| 12 | `test_direct_requests_cannot_bypass_the_engine`, `test_trust_review_schema_exposes_only_the_storage_predicate` |
| 13 | `test_concurrent_approvals_record_a_single_decision` (duas conexões simultâneas) |
| 15 | asserções de outbox (aprovado, correção, não aprovado, sem dados de documento) |
| 16 | `admin.e2e.mjs`: Central de credenciamento de ponta a ponta, trava de duplo envio, axe e ausência de overflow de 320 a 1440 px |
| 17 | suíte completa de API/banco, E2E web e Admin, jornada |

Outros testes: `tests/test_review_storage.py` (assinador: TTL ≤ 60 s, JWT do revisor, host fixo, falha
fechada), `apps/admin/tests/operations.test.mjs` (regras da central), `apps/web/scripts/unit.test.mjs`
(textos do professor sem revisor nem prazo) e `credentialing.mjs` (fases de correção e suspensão).

Ensaio de upgrade: banco descartável com 38 migrations e dados fictícios (aprovado legado, pendente,
rascunho e admin). A migration preservou estados e contagens, a aprovação sem evidência foi recusada e o
rollback removeu funções, policy e permissão, preservando o histórico.

## 9. Operação, deploy e rollback

### 9.1 Estado verificado em produção (2026-12-05, leitura apenas)

Verificação feita com Supabase CLI 2.x no projeto vinculado `edusearch-db` (`pgltvnwdvatyihrozlvn`,
Postgres 17, `ACTIVE_HEALTHY`). Só comandos de leitura: `migration list`, `db push --dry-run` e consultas
`select` ao catálogo. Nada foi aplicado por esta implantação.

| Verificação | Resultado |
| --- | --- |
| `migration list` | 39/39 migrations locais registradas no remoto, incluindo `20261202100000` (Admin V2.1) e **`20261205090000` (Trust V2)** |
| `db push --dry-run` | `Remote database is up to date`: nenhuma migration pendente |
| Versão aplicada da Trust V2 | É a versão corrigida da PR #60 (`f11b153`): os 6 gatilhos de imutabilidade (UPDATE/DELETE e TRUNCATE nas 3 tabelas), a aprovação que recusa conta suspensa e só aceita as versões revisadas |
| Grants | As 8 funções `admin_trust_*` novas são executáveis só por `edusearch_api`; `trust_review.can_read_document` só por `authenticated`; `trust_v2_requirements` por nenhum papel cliente; nenhuma por `anon` |
| Storage e RBAC | Policy `teacher_verification_storage_select_reviewer` e schema `trust_review` presentes; `teachers.verify` não é concedida a usuário sem papel |
| Política | `trust-human-review-2026.12-v1`, 2 regras, `require_distinct_approver = false` |
| Dados | 0 revisões humanas, 0 concessões de acesso; 1 dossiê em `draft`. Nenhum professor credenciado |

> **Atenção:** a migration foi aplicada em produção **antes** da autorização final prevista nesta
> implantação, e não por ela. O conteúdo aplicado é idêntico ao revisado e o banco está consistente, mas
> o responsável deve confirmar quem aplicou e registrar a autorização.

A migration é aditiva: a API de produção atual (sem as rotas novas) continua funcionando sem mudança. O
banco já está **à frente** do código, que é a ordem correta.

### 9.2 Mecanismos de deploy

| Camada | Mecanismo | Gatilho |
| --- | --- | --- |
| Banco | Manual (Supabase CLI ou pipeline revisado). O CI nunca toca o remoto | Já aplicado (§9.1) |
| API | Vercel, integração Git (preview por PR comprovado pelo check `Vercel`) | Merge em `main` |
| Web | Cloudflare Pages `edusearch-app` (preview por PR comprovado) | Merge em `main` |
| Site | Cloudflare Pages `edusearch` | Merge em `main` |
| Admin | Cloudflare Pages `edusearch-admin` (`docs/admin-v1.md`). **Não publica preview nesta PR**: confirmar no painel se o deploy automático está ligado | Merge em `main` ou deploy manual |

### 9.3 Sequência exata de implantação

1. **Banco:** concluído. Antes do merge, repetir `supabase migration list` e `db push --dry-run` e confirmar que continuam iguais.
2. **Merge da PR #60** (autorização final). A Vercel e os Pages começam juntos.
3. **API:** aguardar o deploy de produção da Vercel ficar `Ready`. Testar `GET /health` e, com uma conta `operations_admin`, `GET /v1/admin/trust/queue` (200). Sem conta, o esperado é 401.
4. **Admin:** confirmar o deploy do `edusearch-admin` (ou disparar o deploy manual). Abrir `/credentialing`. Se o Admin terminar antes da API, a central mostra erro recuperável até a API ficar pronta; não há escrita parcial.
5. **Web:** confirmar o deploy do `edusearch-app`. As mudanças são só de textos e estados do professor.
6. **Revisores:** definir quem tem `operations_admin`. Com dois ou mais, ligar `require_distinct_approver` por migration ou runbook auditado.
7. Executar a homologação (§9.5) antes de anunciar professores.

### 9.4 Recuperação em caso de falha

| Falha | Ação | Efeito nos dados |
| --- | --- | --- |
| API com erro após o deploy | *Instant Rollback* da Vercel para o deploy anterior. A API antiga ignora as funções novas | Nenhum |
| Admin ou Web com erro | *Rollback* do Cloudflare Pages para o deploy anterior | Nenhum |
| Defeito no fluxo de credenciamento | Não aprovar ninguém. Suspender pela própria central (`teachers.suspend`) quem tiver sido aprovado indevidamente | Histórico preservado |
| Precisar retirar o banco | **Nova** migration compensatória com o conteúdo de `supabase/rollback/20261205_trust_v2_human_review_down.sql`, revisada e aplicada só após API e Admin revertidos. A migration já consta como aplicada: nunca editar nem apagar o histórico | Revisões, concessões e decisões ficam preservadas e inertes |

### 9.5 Checklist de homologação (produção, contas reais autorizadas)

Use um professor real de homologação (com consentimento), um revisor `operations_admin` e uma conta
aluno. Nenhum dado fictício em produção. Registre data, conta e resultado de cada item.

| # | Item | Como verificar | Esperado |
| --- | --- | --- | --- |
| 1 | Cadastro do professor | Onboarding até a etapa 5 ("Verificação de formação"): "Salvar cadastro e enviar documentos", dossiê e termos vigentes | Rascunho salvo; perfil não publicado; envio liberado sem sair do cadastro |
| 2 | Envio de documentos | PDF/JPEG da identidade e do comprovante, pela etapa 5 do cadastro **e** por Minha conta › Credenciamento | "Arquivo recebido (v1)", nunca "Verificado"; arquivo só no bucket privado; os dois caminhos mostram o mesmo estado |
| 3 | Inspeção técnica | Enviar o dossiê; aguardar o `trust-cron` (5 min) | Status "Aguardando análise" (`pending_external`) |
| 4 | Acesso auditado ao documento | Central → dossiê → Visualizar | Link de 60 s; `trust.document_viewed` no log de auditoria; URL não abre após expirar |
| 5 | Evidência de identidade | Exame documental com as 4 conferências e justificativa | Status "Em análise"; registro com hash e versão |
| 6 | Evidência de formação | Registro público (e-MEC) com referência | Exame documental não é oferecido; referência obrigatória; CPF na referência é recusado |
| 7 | Solicitação de correções | "Solicitar correções" com motivo | Professor vê o motivo exato, sem revisor nem justificativa; e-mail no outbox (`correcao-v1`) |
| 8 | Reenvio | Nova versão do documento e novo envio | v2; revisões antigas não contam; aprovação bloqueada até nova revisão |
| 9 | Aprovação e publicação | "Aprovar credenciamento" | Decisão com base vinculada às revisões; perfil publicado; e-mail `aprovado-v1` no outbox |
| 10 | Busca | Conta aluno → Explorar | Professor visível |
| 11 | Smart Match | Com preço, durações, agenda e conta de recebimento ativa (produção) | Professor entre os candidatos. Sem agenda ou recebedor, ausente (esperado) |
| 12 | Suspensão | "Suspender credenciamento" com motivo | Sai da busca e do Smart Match; nova reserva recusada (`teacher_not_eligible`); aulas e pagamentos existentes intactos |
| 13 | Permissões | `support_admin`, `finance_admin` e `auditor` | Não abrem documentos nem decidem (403) |
| 14 | Autoavaliação | Revisor tentando revisar o próprio dossiê | 403 `trust_self_review_forbidden` |
| 15 | Isolamento | Aluno e outro professor tentando ler o objeto do Storage | Negado |
| 16 | Imutabilidade | Conferir no SQL Editor (somente leitura) as revisões e decisões | Registros presentes; nenhuma edição possível pela API |
| 17 | Notificações | Outbox | Apenas templates aprovados, sem dados de documento. Envio real só com `API_NOTIFICATIONS_STAGE` homologado |

## 10. Revisão de segurança (PR #60)

| Área | Verificação | Resultado |
| --- | --- | --- |
| RLS e grants | Tabelas novas em `private` com RLS ligada e `revoke all` de `public`/`anon`/`authenticated`; funções `admin_trust_*` executáveis só por `edusearch_api`; `trust_review` expõe apenas o predicado booleano | ✅ testado (`test_trust_review_schema_exposes_only_the_storage_predicate`, Security Advisor no CI) |
| SECURITY DEFINER | Todas com `search_path = ''` e nomes qualificados | ✅ |
| Permissões | `teachers.verify` para documentos e evidência; `approve`, `reject` e `suspend` separados; o papel é consultado a cada leitura do Storage | ✅ testado (3 papéis sem permissão, revogação do papel) |
| IDOR | Documento resolvido pelo id, com dono conferido no banco; a evidência exige documento do mesmo professor e do tipo da regra; a concessão vale por documento e por revisor | ✅ testado |
| Segregação | Auto-revisão bloqueada na função e por CHECK; dupla checagem configurável | ✅ testado |
| Concorrência | `FOR UPDATE` na linha de verificação em todas as escritas; aprovação recalcula os requisitos sob bloqueio | ✅ testado (duas conexões simultâneas) |
| Imutabilidade | Gatilhos bloqueiam UPDATE e DELETE nas 3 tabelas de histórico. **Corrigido:** TRUNCATE só era bloqueado em uma delas; agora está nas três | ✅ testado |
| Aceite de documentos | **Corrigido:** a aprovação marcava como aceitos todos os documentos em quarentena, inclusive versões superadas. Agora só aceita as versões revisadas que sustentaram a decisão | ✅ testado |
| Conta suspensa | **Corrigido:** a aprovação não conferia a suspensão da conta. Agora recusa com `trust_approval_not_allowed` | ✅ testado |
| Documentos | Link assinado de 60 s emitido com o JWT do revisor; caminho nunca enviado ao navegador; concessão de 2 min auditada | ✅ testado. Limite: um link já emitido vale até expirar, mesmo se a permissão for revogada nesse intervalo |

Os três itens corrigidos estavam só na branch: a migration ainda não tinha sido aplicada em nenhum
ambiente persistente, por isso a correção foi feita no próprio arquivo, sem migration nova.

## 11. Riscos e limitações

* **Qualidade da revisão humana:** o sistema garante rastreabilidade e requisitos mínimos, não infalibilidade. Um revisor pode errar ou agir de má-fé. A mitigação é a trilha append-only, a auditoria de cada acesso, a dupla checagem configurável e a revogação.
* **Exame documental de identidade** sem fonte oficial é a evidência mais fraca aceita. Fica registrado como tal (método) e pode ser endurecido numa futura versão da política, sem migration de dados.
* **Revogação sem e-mail:** não existe template `credenciamento-suspenso`. Criar no Resend antes de habilitar a notificação.
* **Retenção:** documentos e histórico ficam guardados enquanto o credenciamento existir. Como as FKs RESTRICT preservam o histórico, a exclusão da conta de um professor revisado exige um runbook de LGPD (anonimizar, não apagar evidência).
* Saques, comissão, split e pagamentos **não foram alterados**. A demonstração continua isolada. Nenhum professor fictício foi criado fora do banco de testes.
