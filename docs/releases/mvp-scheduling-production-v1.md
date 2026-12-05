# Agenda V1 para produção: disponibilidade, busca, reserva e Google Agenda/Meet

| Campo | Valor |
| --- | --- |
| Branch | `feat/mvp-scheduling-production-v1` (base `main` = `76abb06`, inclui as PRs #59, #60 e #61) |
| Migration | `supabase/migrations/20261206090000_scheduling_production_v1.sql` (aditiva) |
| Rollback | `supabase/rollback/20261206_scheduling_production_v1_down.sql` (compensatório, manual) |
| Situação | **Nada aplicado nem ligado em produção.** A API continua em `API_SCHEDULING_STAGE=testing` até a homologação real (§8) |
| Resolve | P0-3 da matriz de prontidão (não havia estágio de produção da agenda na API) e a lacuna de bloqueios/horários extras |
| Não altera | Comissão (15 %), split, saques, pagamentos reais, documentos jurídicos, aprovação de professores, regras do Trust Engine |

## 1. O que foi implementado

### 1.1 Estágio `production` da agenda na API (beta fechado)

`API_SCHEDULING_STAGE` passa a aceitar `off | testing | production`. O padrão continua `off` e nada muda
sozinho: o estágio só muda pela variável de ambiente.

| Regra | `testing` | `production` |
| --- | --- | --- |
| Quem usa a agenda (catálogo, perfis, horários, disponibilidade) | Toda conta autenticada | Só contas na allowlist de admissão (`private.signup_allowlist`), conferida pela API **mesmo com o hook de cadastro desligado** |
| Professores visíveis/reserváveis | Publicados, aprovados, não suspensos | Os mesmos, **e** admitidos no beta. Fora do beta: `404 teacher_not_found` (não vaza existência) |
| Aula de teste gratuita (`POST /v1/lessons`) | Permitida (`is_test = true`) | Recusada: `403 test_lessons_disabled` |
| Reserva paga | `POST /v1/payments/checkout` | **Somente** `POST /v1/payments/checkout` |
| Documentos jurídicos | Aceites conferidos quando há versão vigente | Exige versão **vigente** de Termos de Uso, Privacidade, Termos do Professor, Cancelamento e Reembolso e Proteção de Aula (`503 legal_documents_not_current`), além dos aceites de aluno e professor (regra existente) |
| Interruptor `API_SCHEDULING_BOOKINGS_PAUSED=true` | Pausa novas reservas e checkouts (`503 scheduling_bookings_paused`) | Idem |

O checkout passou a respeitar o estágio da agenda: com `API_SCHEDULING_STAGE=off` ele também recusa
(`403 scheduling_disabled`). Antes, o checkout ignorava o estágio da agenda.

`GET /v1/scheduling/status` responde **para a conta do token**: `stage`, `admitted`, `bookings_open`,
`bookings_paused`, `test_lessons_enabled` e `blocked_reason`. O app usa isso para explicar por que a reserva
não está disponível (beta fechado, pausa, documentos) em vez de deixar a pessoa descobrir no erro.

### 1.2 Bloqueios e horários extras do professor

Nova tabela `public.teacher_availability_exceptions` (RLS: só o próprio professor lê, cria e remove):

* **Bloqueio** (`blocked`): férias, compromisso. Até 31 dias. Some dos horários livres e o banco recusa
  aula dentro dele. Bloqueio sobre aula ativa é recusado (`409 availability_block_has_lessons`): o professor
  cancela ou reagenda antes. Nada é cancelado automaticamente.
* **Horário extra** (`extra`): uma data específica fora das janelas semanais. Até 12 h, no mesmo dia. Não
  pode ser removido com aula dentro (`409 availability_extra_has_lessons`).
* Granularidade de 15 min, entre agora e 120 dias, até 100 futuros por professor, sem sobreposição do mesmo
  tipo (`EXCLUDE`).
* A observação é privada do professor. O aluno só vê horários livres: os bloqueios entram em
  `private.teacher_busy_ranges` como "ocupado", sem tipo nem motivo.

### 1.3 Uma única regra de disponibilidade

`private.teacher_slot_allowed(professor, início, fim)`: dentro de uma janela semanal **ou** de um horário
extra, e nunca sobre bloqueio. É aplicada:

* a toda aula nova (aula de teste e Pix), pelo gatilho `lessons_within_teacher_availability`;
* à proposta de reagendamento (`private.lesson_propose_reschedule`);
* ao aceite do reagendamento (gatilho de `UPDATE`): um bloqueio criado depois da proposta também barra.

A API aplica a mesma regra antes (`app/scheduling.py`, com `extra`) para responder com mensagens claras; o
banco é a garantia final.

### 1.4 Busca, perfil e reserva

* Catálogo e perfil público passam a trazer `price_cents` (preço por aula do cadastro, o mesmo que o
  checkout cobra) e `credential` (categoria do credenciamento **aprovado**:
  `graduated`, `specialist`, `university_student`, `tutor`). A categoria vem de
  `private.teacher_public_credential`; instituição, curso, documentos e dados pessoais continuam privados.
* Graduação em andamento aparece como **"Graduação em andamento · verificada"**, nunca como concluída.
* O preço só aparece com pagamentos ligados no app (aula de teste é gratuita; mostrar preço ali seria
  enganoso).
* O resumo da reserva mostra professor, disciplina, duração, data, horário e valor, e avisa que a aula só
  fica confirmada depois do pagamento. O preço nunca sai do navegador (campo extra no checkout = `422`).

### 1.5 Telas

* **Agenda do professor**: novo cartão "Bloqueios e horários extras", com formulário (tipo, datas, horários
  de Brasília, observação), validação igual à da API, lista dos próximos e remoção.
* **Perfil público e busca**: preço por aula (com pagamentos) e formação verificada.
* **Reserva**: aviso com o motivo quando a reserva não está aberta para a conta e botão desabilitado.
* Corrigido: o botão "Próximo" da visão semanal tinha nome acessível "Próxima semana" sem conter o texto
  visível (WCAG 2.5.3). Agora o texto é "Próxima".

## 2. O que já existia e foi revalidado (sem mudança de código)

| Item | Onde | Cobertura |
| --- | --- | --- |
| Professor elegível (publicado, aprovado, credenciado, não suspenso, com durações) | `teacher_offer`, gatilho `lessons_require_eligible_teacher` | `test_payments_db.py` (suspenso, sem credenciamento), `test_catalog_db.py` |
| Concorrência / dupla reserva | `EXCLUDE` por professor e por aluno; corrida devolve `409` | `test_scheduling_db.py`, `test_payments_db.py::test_double_click_and_conflicts`, `::test_simultaneous_confirmations_are_serialized` |
| Idempotência | Chave por aluno; repetição devolve a mesma aula/Pix | `test_booking_creates_meet_and_is_idempotent`, `payments.mjs` (clique duplo) |
| Expiração de reserva pendente | `private.payment_expire_holds()` antes de calcular horários e no checkout | `test_expired_hold_frees_slot_and_late_payment_is_honored_if_free` |
| Horário passado / antecedência / horizonte | 2 h de antecedência e 60 dias (API e gatilho) | `test_booking_validation_errors`, unit |
| Reserva sem pagamento ≠ aula paga | `awaiting_payment`, sem Meet, até o webhook confirmar | `test_production_booking_is_only_a_hold_until_payment_is_confirmed` (novo) |
| Fuso | Regras em `America/Sao_Paulo`; telas sempre no fuso da plataforma | unit (API e web) |
| Google: consentimento, PKCE, escopo, token cifrado, refresh, revogação | `google_calendar.py`, `crypto.py` | `test_connect_stores_only_ciphertext_and_reconnects`, `test_state_from_another_account_and_denied_scope`, `test_refresh_revoked_and_google_errors` |
| Google: evento idempotente (ID = aula), Meet só de `meet.google.com` | `services/scheduling.py` | `test_create_event_is_idempotent_and_waits_for_meet`, `test_meet_url_only_from_google_meet` |
| Google fora do ar não desfaz aula nem pagamento | `calendar_sync_status=failed` + ressincronização | `test_google_outage_keeps_lesson_and_allows_resync`, `test_google_failure_after_payment_keeps_payment` |
| Reagendamento atualiza o mesmo evento/Meet; cancelamento remove | `lesson_protection.py`, `services/scheduling.py` | `test_accepted_reschedule_moves_the_google_event`, `test_cancel_removes_event_and_frees_slot` |
| Link do Meet só para participantes | RLS de `lessons` + `meet_url` só com aula `scheduled` | `test_rls_on_lessons`, teste novo de reserva pendente |

O Google é sempre **falso e controlado** nos testes (`httpx.MockTransport`). Nenhum link do Meet é inventado:
o app só exibe o `hangoutLink` devolvido pelo Google.

## 3. Arquitetura

```
Navegador ──► API (FastAPI)
               ├─ scheduling_gate.require_access / require_booking   ← estágio, allowlist, documentos, interruptor
               ├─ app/scheduling.booking_problem / available_slots   ← janelas + extras − (aulas + bloqueios)
               └─ Postgres (RLS)
                    ├─ teacher_availability / teacher_availability_exceptions (só o dono)
                    ├─ private.teacher_busy_ranges / teacher_extra_ranges (papel da API; sem motivo)
                    ├─ private.teacher_slot_allowed  ← gatilhos de lessons e reagendamento
                    └─ private.scheduling_admitted / scheduling_legal_ready (papel da API)
```

As funções `private.*` são `SECURITY DEFINER`, com `search_path` vazio, executáveis **só** por
`edusearch_api` (nunca `anon`/`authenticated`). Security Advisor (splinter, versão fixada no CI): 0 ERROR/WARN.

## 4. Variáveis de ambiente (sem valores)

| Variável | Onde | Padrão | Observação |
| --- | --- | --- | --- |
| `API_SCHEDULING_STAGE` | API | `off` | `off`, `testing` ou `production`. `production` só após §8 |
| `API_SCHEDULING_BOOKINGS_PAUSED` | API | `false` | Interruptor de emergência. Efeito no próximo cold start/deploy da API |
| `VITE_STAGE_SCHEDULING` | Web | `off` | `production` no app exige documentos publicados (senão cai para `testing`) |
| `VITE_STAGE_PAYMENTS` | Web | `off` | Controla a exibição de preço e o caminho de checkout |

Admissão do beta: e-mails em `private.signup_allowlist` (operação via SQL, sem tela nesta versão).

## 5. Migrations

| Arquivo | Conteúdo | Reversão |
| --- | --- | --- |
| `20261206090000_scheduling_production_v1.sql` | Tabela de exceções + RLS + gatilho de validação; `teacher_slot_allowed`; checagem de disponibilidade movida para gatilho `SECURITY DEFINER` (mesmo código de erro); `lesson_propose_reschedule` e `teacher_busy_ranges` atualizadas; `teacher_extra_ranges`, `scheduling_admitted`, `scheduling_legal_ready`, `teacher_public_credential` | `supabase/rollback/20261206_scheduling_production_v1_down.sql`: restaura as versões anteriores das funções e remove a tabela (**apaga** bloqueios/extras cadastrados; aulas ficam intactas) |

Validado localmente: banco limpo com todas as migrations (330 testes de banco), rollback seguido de nova
aplicação no mesmo banco, Security Advisor.

## 6. Ordem de deploy

1. Revisar e aprovar esta PR (sem merge automático).
2. Aplicar a migration `20261206090000` no Supabase (`supabase db push`, com operador). Ela é compatível com
   a API atual: a regra de disponibilidade fica igual para quem não cadastra exceções.
3. Deploy da API (Vercel) **mantendo** `API_SCHEDULING_STAGE=testing` e `API_SCHEDULING_BOOKINGS_PAUSED=false`.
4. Deploy do Web (Cloudflare Pages). O app tolera API antiga e nova (campos ausentes do status não bloqueiam).
5. Homologação real em `testing` (§8, itens 1–10).
6. Só depois, com decisão registrada: cadastrar a allowlist, publicar os documentos jurídicos (fluxo
   próprio, fora desta PR) e trocar para `API_SCHEDULING_STAGE=production` (itens 11–15).

## 7. Rollback

* **Rápido (sem deploy de código):** `API_SCHEDULING_BOOKINGS_PAUSED=true` pausa novas reservas; ou voltar
  `API_SCHEDULING_STAGE` para `testing`/`off`.
* **Código:** reverter o deploy da API e do Web para a versão anterior.
* **Banco (só se necessário):** aplicar o script de rollback como **nova** migration revisada, depois de
  reverter a API (a API nova lê a tabela de exceções).

## 8. Checklist de homologação real (a executar pelo responsável)

Em `testing`, com contas reais de teste:

1. [ ] Professor credenciado e publicado aparece na busca com preço (pagamentos em sandbox) e formação correta.
2. [ ] Professor com graduação em andamento aparece como "em andamento".
3. [ ] Professor suspenso/não aprovado não aparece nem recebe reserva.
4. [ ] Professor conecta a Google Agenda (consentimento real) e cadastra janelas semanais.
5. [ ] Professor cria um bloqueio: o horário some para o aluno; bloqueio sobre aula marcada é recusado.
6. [ ] Professor cria um horário extra num sábado: o aluno vê e consegue reservar.
7. [ ] Aluno reserva pelo checkout (sandbox): aula fica "aguardando pagamento", sem Meet.
8. [ ] Após o pagamento (sandbox), a aula vira "agendada", o evento aparece na Google Agenda do professor e o Meet aparece para os dois participantes.
9. [ ] Reagendamento aceito move o mesmo evento; cancelamento remove o evento.
10. [ ] Revogar o acesso no Google: a agenda mostra "Reconexão necessária" e a aula segue válida.

Para `production` (beta fechado):

11. [ ] Allowlist com os e-mails do beta cadastrada.
12. [ ] Documentos da contratação vigentes (fluxo jurídico próprio).
13. [ ] Conta fora da allowlist vê "beta fechado" e não reserva; professor fora do beta não aparece.
14. [ ] `API_SCHEDULING_BOOKINGS_PAUSED=true` pausa reservas e mostra o aviso; voltar para `false` reabre.
15. [ ] Pagamento real **não** faz parte desta homologação (continua em sandbox; ver `payments-homologation.md`).

## 9. Dependências externas

* Google Cloud: tela de consentimento verificada para o escopo `calendar.events.owned` (não comprovada no
  repositório).
* Documentos jurídicos vigentes (bloqueiam `production`).
* AbacatePay: pagamentos reais continuam fora desta entrega (sandbox).
* Supabase: aplicação da migration por operador.

## 10. Riscos e limitações

| Risco | Mitigação |
| --- | --- |
| Allowlist sem tela de gestão | Operação via SQL documentada; volume pequeno no beta |
| Catálogo em `production` filtra admitidos em memória (até 200 candidatos) | Suficiente para o beta; índice materializado quando abrir |
| Interruptor depende de redeploy/cold start da API | Documentado; o estágio `off` tem o mesmo efeito |
| Fuso fixo America/Sao_Paulo (-03:00 sem horário de verão) | Regra única do produto; se o Brasil voltar a ter horário de verão, revisar `saoPauloIso` no app |
| Bloqueio não cancela aulas existentes | Decisão deliberada: o professor decide (cancelar/reagendar pela Proteção de Aula) |
| Rollback do banco apaga bloqueios/extras | Usar primeiro o interruptor/estágio; rollback de banco só como último recurso |

## 11. Testes desta entrega (execução local, 2026-12-06)

| Suíte | Resultado |
| --- | --- |
| API: ruff (lint + formatação) | OK |
| API: pytest completo com PostgreSQL 17 local (unit + banco) | 668 aprovados |
| API: banco limpo, todas as migrations do zero | 330 aprovados |
| API: `test_scheduling_production_db.py` (novo) | 18 aprovados |
| Security Advisor (splinter fixado no CI) | 0 ERROR/WARN |
| Rollback → reaplicação da migration | OK |
| Web: typecheck, lint (efeitos), unit | OK · 114 unit |
| Web E2E (navegador, APIs falsas): agenda | 126 verificações |
| Web E2E: pagamentos, Smart Match, estudos, aceite jurídico, Proteção de Aula, credenciamento | 57 · 17 · 19 · 31 · 32 · 75 |

Não executados localmente: `supabase db lint` (plpgsql_check) e o e2e do Worker (workerd), ambos no
Backend CI da PR.
