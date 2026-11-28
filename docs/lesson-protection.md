# Lesson Protection Engine V1 (Proteção de Aula EduSearch)

O motor protege o aluno que pagou e impede que a parcela do professor fique disponível para saque antes de a aula ser comprovadamente realizada. Todas as regras ficam no banco, em funções `private.lesson_*` com `SECURITY DEFINER`, bloqueio de linha e claims verificadas do JWT. A API só autentica, valida o formato e traduz os erros.

Migrations (nenhuma aplicada em ambiente hospedado):

- `20261128120000_lesson_protection_engine.sql`: motor, estados, ledger, Admin e backfill (PR #38).
- `20261128130000_lesson_protection_sweep_and_results.sql`: varredura agendada e `RESULTADO` legível (incremental; a anterior não é editada).

Ambas vêm **depois** da reconciliação do Trust Engine (`20261128090000` e `20261128093000`, PR #39).

## Estados separados

| Domínio | Onde | Valores |
| --- | --- | --- |
| Agenda | `lessons.status` (sem mudança) | `awaiting_payment`, `scheduled`, `cancelled`, `expired` |
| Cobrança | `payment_intents.status` (sem mudança) | `pending`, `paid`, `refunded`, `under_dispute`, … |
| Realização | `lesson_protection.delivery_status` | `scheduled`, `in_progress`, `awaiting_confirmation`, `completed`, `not_held`, `disputed`, `cancelled` |
| Contestação | `lesson_disputes` | `open`, depois `resolved` com `release_to_teacher`, `refund_due` ou `rescheduled` |
| Elegibilidade financeira | `lesson_earnings.state` | `pending_completion`, `blocked`, `eligible`, `refunded` |

Somente aulas **pagas** entram no motor. Aulas do piloto (`is_test`) ficam fora.

A proteção nasce quando a aula paga passa a `scheduled`. Isso acontece depois do Pix, inclusive no caso de pagamento tardio que ainda encontra o horário livre. Se o horário foi perdido ou a aula foi cancelada, a parcela fica `blocked`.

## Política versionada

Tabela `private.lesson_protection_policies`, versão `lesson-protection-2026.11-v1`:

| Parâmetro | Valor |
| --- | --- |
| Check-in antecipado | 15 min antes do início |
| Tolerância de atraso | 15 min |
| Janela operacional de contestação | 48 h após o fim da aula |

Para alterar a política, crie uma nova versão por migration e marque-a como ativa. Cada aula guarda a versão com que começou.

A janela de 48 h é **operacional**. Depois dela, o app orienta a falar com o suporte, e a mensagem diz explicitamente que os direitos do consumidor não são limitados por esse prazo.

## Ciclo da aula

1. **Pagamento confirmado.** Cria `lesson_protection` (`scheduled`) e `lesson_earnings` (`pending_completion`).
2. **Check-in** (`POST /v1/lessons/{id}/check-in`):
   - o horário é o `now()` do servidor, e o corpo é ignorado;
   - fica disponível de 15 min antes do início até o fim da aula;
   - check-in depois da tolerância é registrado como atrasado;
   - repetir o check-in não altera o primeiro registro;
   - somente os participantes podem fazer check-in; qualquer outra pessoa recebe 404.
3. **Aula em andamento.** Vale do início ao fim da aula, desde que o professor tenha feito check-in.
4. **Aguardando confirmação.** Começa no fim do horário da aula.
5. **Conclusão.** A aula é concluída de uma destas formas:
   - **confirmação do aluno** (`POST /confirm`), com consentimento opcional para o Learning Engine;
   - **conclusão por evidência**, somente com check-in dos dois, relato do professor (`POST /completion-report`) e janela de contestação encerrada sem disputa aberta. Sem essas evidências, a aula nunca é concluída automaticamente: fica aguardando e aparece para revisão no Admin.
6. **Ausência e contestação** (`POST /disputes`):
   - O aluno pode informar que o professor faltou; o professor pode informar que o aluno faltou.
   - Isso só é possível depois do fim da tolerância. A aula vira `not_held` somente se quem informa fez check-in e a outra parte não fez. Caso contrário, vira `disputed`.
   - Outros motivos também levam a `disputed`. Uma aula `completed` ainda pode ser contestada dentro da janela.
   - Toda contestação bloqueia a parcela. A outra parte pode registrar a sua versão uma vez (`POST /disputes/response`).
7. **Reagendamento** (`POST /reschedule` para propor, `POST /reschedule/{request_id}` para responder):
   - A proposta precisa ter a mesma duração e ficar dentro da disponibilidade do professor, entre 1 h e 60 dias à frente.
   - A outra parte aceita ou recusa. Ao aceitar, o horário da aula muda, os check-ins são zerados, a contestação aberta é resolvida como `rescheduled` e a parcela volta a `pending_completion`.
   - **Google Agenda:** ao aceitar, a API move o evento existente (`PATCH`, mesmo ID e mesmo Meet, sem notificar convidados). Sem evento, cria um. Se o Google falhar, a aula fica com sincronização `failed`, e "Sincronizar agenda" move o evento para o horário atual em vez de reler o antigo.
8. **Cancelamento.** Segue o fluxo existente, que já cria a solicitação de reembolso. A proteção passa a `cancelled` e a parcela a `blocked`.

As mudanças que dependem do relógio são aplicadas por `private.lesson_protection_refresh`, em dois momentos:

- **Sob demanda:** a cada leitura e ação dos participantes, na listagem de aulas, no resumo financeiro do professor e na visão do Admin.
- **Agendada:** o Worker `edusearch-lesson-protection-cron` (`*/15 * * * *`) chama `POST /v1/internal/lessons/protection-sweep`, protegido pelo segredo **próprio** `X-Lesson-Sweep-Secret`. A API executa `private.lesson_protection_sweep(lote)`, que é idempotente, usa `FOR UPDATE SKIP LOCKED` e devolve só contadores.

Assim a conclusão por evidência e a elegibilidade não dependem de alguém abrir o app. A varredura segue as mesmas regras do refresh: sem os dois check-ins, o relato do professor e a janela encerrada, nada é concluído.

## Segurança financeira

- **Sem duplicação de valores.** `lesson_earnings.amount_cents` é o `teacher_share_cents` congelado da cobrança. O ledger `private.lesson_earnings_ledger` registra somente as transições de estado: quem mudou, quando e por quê. Cada transição é gravada sob bloqueio, e uma reentrega não cria registro novo.
- **Custódia.** O campo `custody` vale `teacher_subaccount` quando houve split, ou seja, quando a AbacatePay já creditou a parcela na subconta do professor. Caso contrário vale `platform`.
- **Exposição da plataforma.** É a soma das parcelas com custódia `teacher_subaccount` cuja aula não foi concluída ou foi reembolsada. Ela importa porque reembolsos e MED são debitados do saldo da EduSearch. O valor aparece no Admin.
- **Saque.** `private.withdrawal_create` recusa (`withdrawal_exceeds_eligible`, 409) qualquer valor acima de **parcela elegível − saques concluídos − saques pendentes**:
  - as solicitações são serializadas por professor e ambiente com um advisory lock;
  - a repetição idempotente com a mesma chave continua devolvendo a mesma ordem;
  - o saldo creditado na subconta **não** é tratado como saldo sacável;
  - `API_SUBACCOUNT_WITHDRAWALS_ENABLED` continua `false`, e nada aqui ativa saques.
- **Risco de saque externo (dependência AbacatePay).** O bloqueio só vale para saques pedidos **pela EduSearch**. O split credita a parcela na subconta do professor imediatamente, e a AbacatePay confirmou saques por subconta.
  - Se o professor conseguir sacar diretamente na AbacatePay (painel, app ou API com credenciais próprias), ele pode retirar a parcela de uma aula ainda não concluída. Nesse caso, um reembolso ou MED posterior é debitado do saldo da EduSearch.
  - **Antes de habilitar saques ou depender do bloqueio**, é preciso confirmar por escrito com a AbacatePay se a subconta tem algum canal de saque fora da conta da EduSearch e se é possível bloqueá-lo ou impor retenção.
  - Enquanto isso não for confirmado, a métrica "Exposição da plataforma" no Admin mostra o valor em risco.
- **MED e reembolso.** Quando a cobrança vira `under_dispute`, a parcela é bloqueada. Quando vira `refunded`, a parcela passa a `refunded`.

## Admin

Os endpoints seguem o RBAC do PR #36. Toda leitura de caso e toda resolução ficam em `private.admin_audit_log`.

| Endpoint | Permissão |
| --- | --- |
| `GET /v1/admin/lessons/protection`: contadores por estado, contestações abertas, aulas sem evidência após o prazo, valores pendentes, bloqueados, elegíveis e reembolsados, exposição e casos | `lessons.read` (operations, finance, support e super) |
| `GET /v1/admin/lessons/{id}/case`: presença, contestações e justificativas, eventos, ledger e solicitações de reembolso | `lessons.read` |
| `POST /v1/admin/lessons/{id}/resolve` com `release_to_teacher` ou `refund_due` e justificativa | `lessons.resolve` (operations e super) |

Sobre a resolução:

- Uma aula `awaiting_confirmation` só pode ser resolvida depois de encerrada a janela do aluno.
- `refund_due` **não executa estorno**. A resolução abre `refund_requests` (`manual`/`operator`), que a operação processa.
- Depois de uma resolução humana, a aula não pode ser contestada de novo pelo app.

## Learning Engine

- `public.lesson_learning_notes` guarda os tópicos abordados e as anotações do professor. Só os dois participantes enxergam esses dados (RLS). O campo `student_consent` registra o consentimento explícito do aluno.
- Quando a aula é concluída, `private.learning_event_outbox` recebe `lesson.completed`. O campo `content_available` vale `true` somente com tópicos reais **e** consentimento.
- Nada é gerado nesta versão: nenhum resumo, exercício ou flashcard. Sem conteúdo real, nada será gerado.
- O futuro consumidor deve conferir de novo o estado da aula, porque ela ainda pode ser contestada dentro da janela.

## Google Meet

O link do Meet aparece como entrada, mas abrir o link **não** é prova de presença: o app diz isso explicitamente.

**Dependências para usar registros de participação do Meet como evidência** (não integrado e não simulado):

1. **Escopo OAuth** `https://www.googleapis.com/auth/meetings.space.readonly` (Meet REST API `conferenceRecords.list` e `conferenceRecords.participants.list`), além do `calendar.events` já usado.
   - É um escopo **sensível**: exige nova verificação do app OAuth no Google Cloud (tela de consentimento, política de privacidade, possivelmente vídeo de demonstração) e novo consentimento de cada professor.
2. **Contas:** os registros só existem para reuniões criadas pela conta que autorizou, e a disponibilidade varia por tipo de conta Google (pessoal ou Workspace).
   - Participantes anônimos ou sem login aparecem sem identidade confiável.
   - O aluno teria de entrar com a conta Google cadastrada para ser identificado.
3. **Privacidade:** ler o horário de entrada e saída dos participantes é tratamento de dado pessoal. É preciso finalidade declarada nos termos (comprovar a realização da aula) e retenção mínima.
4. **Valor como prova:** a presença no Meet seria evidência adicional ao check-in, nunca prova suficiente por si só. Entrar e sair não comprova que a aula aconteceu.

Nenhum áudio ou vídeo é gravado.

## Notificações (outbox do Resend; nenhum e-mail é enviado nos testes)

Os três templates abaixo precisam ser criados no Resend antes do deploy:

| Evento | Template | Variáveis | Destinatário |
| --- | --- | --- | --- |
| `lesson.confirmation_requested` | `edusearch-aula-confirmar-v1` | `NOME`, `DISCIPLINA` | aluno |
| `lesson.dispute_opened` | `edusearch-aula-contestada-v1` | `NOME`, `DISCIPLINA` | outra parte |
| `lesson.resolved` | `edusearch-aula-resolvida-v1` | `NOME`, `DISCIPLINA`, `RESULTADO` (texto final, ver abaixo) | aluno e professor |

O contrato é validado na API (`TEMPLATE_VARIABLES`): o conjunto de variáveis precisa ser **exatamente** o da tabela, ou o envio é recusado. Os testes de banco conferem que a outbox gera exatamente esse conjunto.

`RESULTADO` chega ao template como texto pronto, nunca como código interno:

- `release_to_teacher`: "A equipe EduSearch concluiu que a aula foi realizada."
- `refund_due`: "A equipe EduSearch concluiu que a aula não foi realizada. O reembolso ao aluno foi solicitado e será processado pela nossa equipe."

## Variáveis

| Variável | Onde | Valor |
| --- | --- | --- |
| `API_LESSON_PROTECTION_SWEEP_SECRET` | Vercel (API) | segredo novo, 32 ou mais caracteres, **diferente** do Trust Engine e das notificações (a API recusa um segredo igual ao do Trust Engine) |
| `LESSON_SWEEP_SECRET` | Worker `edusearch-lesson-protection-cron` | mesmo valor de `API_LESSON_PROTECTION_SWEEP_SECRET` (`wrangler secret put`) |
| `API_LESSON_PROTECTION_SWEEP_BATCH` | Vercel (API) | `100` (padrão; de 1 a 500) |
| `API_PAYMENTS_STAGE` | Vercel (API) | existente: define o ambiente do resumo financeiro |
| `API_SUBACCOUNT_WITHDRAWALS_ENABLED` | Vercel (API) | `false` (inalterado) |

Sem o segredo da varredura, o endpoint responde 401 e a conclusão por evidência só acontece sob demanda.

## Implantação (quando autorizada)

1. A PR #37 precisa estar integrada e o **hotfix de reconciliação** aplicado (`20261128090000` e `20261128093000`, PR #39). A Proteção de Aula é aplicada depois da reconciliação.
2. Fazer backup do banco hospedado.
3. Aplicar `20261128120000_lesson_protection_engine.sql` e `20261128130000_lesson_protection_sweep_and_results.sql`, nesta ordem e depois do hotfix. O backfill cria a proteção para as aulas pagas existentes como `pending_completion`: nenhuma aula é concluída retroativamente sem evidência.
4. Criar os três templates no Resend.
5. Deploy da API e do web.
6. Configurar o segredo e fazer o deploy de `edusearch-lesson-protection-cron` (`workers/lesson-protection-cron/README.md`).
7. Homologação:
   - conta de teste no sandbox: Pix simulado, depois check-in dos dois, depois relato e confirmação; conferir a parcela como `eligible` no Admin;
   - outra aula com ausência informada: conferir `not_held`, a parcela `blocked` e a resolução `refund_due` criando a solicitação de reembolso sem estorno.

## Testes

| Tipo | Arquivo |
| --- | --- |
| Banco real (CI) | `apps/api/tests/db/test_lesson_protection_db.py` |
| Unitários da API | `apps/api/tests/test_lesson_protection.py` |
| Unitários do web | `apps/web/scripts/unit.test.mjs` |
| E2E aluno e professor | `apps/web/scripts/lessonProtection.mjs` |
| E2E Admin | `apps/admin/tests/admin.e2e.mjs` |

Os testes de banco cobrem:

- pagamento sem aula realizada;
- janela e horário do check-in;
- ausência do professor e do aluno;
- confirmação e conclusão por evidência;
- contestação com resolução auditada;
- reagendamento;
- cancelamento;
- concorrência;
- saque prematuro;
- RLS e privilégios.
