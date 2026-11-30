# Homologação financeira — AbacatePay (V1.0)

Auditoria da integração **real** (código em `apps/api/app/abacatepay.py`, `apps/api/app/services/payments.py`,
`supabase/migrations/*payments*`, `*commission*`, `*split*`, `*withdrawals*`) e roteiro de homologação.
Complementa [payments.md](payments.md) (arquitetura), [progressive-commission.md](progressive-commission.md),
[finance-v2.md](finance-v2.md) e [production-readiness.md](production-readiness.md) — não os repete.

> **Nenhuma transação real foi executada.** Toda verificação abaixo marcada "automatizada" roda no CI com
> gateway falso (`FakeAbacate`) e banco descartável. Os passos "com autorização" exigem chave de produção,
> conta bancária e aprovação explícita do responsável financeiro.

## 1. Resultado da auditoria

| Tema | Como funciona hoje (verificado no código) | Situação |
| --- | --- | --- |
| Pix | `POST /v2/transparents/create`, valor em centavos congelado na reserva (`private.payment_create_hold`), `externalId` = id da cobrança interna (idempotência no gateway), expiração = tempo restante da reserva (padrão 15 min) | ✅ automatizada |
| Comissão / split 15% | Política `v1` = 1500 bps, arredondamento meio-para-cima em centavos inteiros (`payments_rules.split_amount` = SQL = app). Split `[{subAccountId, amount: teacher_share}]`. Produção **exige** split habilitado e subconta validada (`externalId` = professor, mesmo ambiente); sem split o Pix real não é criado (sem fallback) | ✅ automatizada |
| Tarifas | `platformFee` da cobrança é gravado à parte (não altera comissão nem parte do professor) | ✅ automatizada · ⚠️ conferir valor real na homologação |
| Webhooks | Segredo (`X-Webhook-Secret` ou query) **e** HMAC-SHA256/base64 do corpo bruto, comparação em tempo constante; evento de outro ambiente ignorado; corpo > 256 KB descartado | ✅ automatizada |
| Idempotência | Checkout: mesma `idempotency_key` → mesma reserva e mesmo Pix (200); webhook: `record_webhook` por id do evento (reentrega = `duplicate`); confirmação `private.payment_confirm` idempotente e com trava | ✅ automatizada |
| Conciliação | Pendente: consulta ao gateway no máximo a cada 5 s por cobrança, ao ler o pagamento; PAID → confirma com o valor congelado; EXPIRED/CANCELLED → fecha. Valor pago divergente → `invalid_amount`/`amount_mismatch` | ✅ automatizada · ⚠️ ver pendência P3 |
| Cancelamento | Aula cancelada: cobrança pendente → `cancelled`; paga → `refund_requests` (`lesson_cancelled`). Pago após cancelar/expirar com horário ocupado → reembolso solicitado | ✅ automatizada |
| Contestação | `transparent.disputed` → `under_dispute` (auditado); só a partir de `paid` | ✅ automatizada |
| Reembolso manual | Não há reembolso automático. A operação executa no painel da AbacatePay; o webhook `transparent.refunded` marca a cobrança `refunded` e conclui a `refund_request` | ✅ automatizada (webhook) · ⚠️ ver P2 |
| Saques | `API_SUBACCOUNT_WITHDRAWALS_ENABLED=false` (padrão, teste de configuração); `POST /v1/me/withdrawals` → 403 `withdrawals_disabled` fora de produção ou sem a flag | ✅ mantido desligado |
| Elegibilidade do professor | Ver seção 2 | ✅ corrigido nesta PR |

## 2. Elegibilidade comercial (correção desta PR)

**Achado:** a suspensão pelo Admin altera só `profiles.status`; `is_published` continuava `true`. A busca,
os horários, a agenda e o checkout filtravam apenas `is_published` → **professor suspenso continuava
recebendo reservas e Pix**. Em produção, sem subconta, o checkout segurava o horário por 15 min antes de
responder 503.

**Correção:**

- Mesma regra do Smart Match (`private.match_candidates`) e do Trust Engine: publicado, aprovado,
  credenciamento aprovado e conta **não suspensa**. `onboarding` é o estado normal do ciclo de vida
  atual (PR #45) e continua elegível — exigir `active` excluiria todos os professores reais.
- `teacher_offer` (horários, agenda e checkout) e a busca excluem contas suspensas.
- Migration `20261201100000_teacher_commercial_eligibility_guard.sql`: gatilho `BEFORE INSERT` em
  `public.lessons` recusa (`teacher_not_eligible`) qualquer nova reserva para professor não publicado, não
  aprovado, sem credenciamento aprovado, sem duração de aula ou suspenso, por qualquer caminho. Convive
  com o gatilho jurídico `lessons_require_legal_acceptance` (PR #49): ambos `BEFORE INSERT`, independentes. Não altera `payment_create_hold`, valores, comissão, split ou saques;
  reservas e cobranças existentes não são tocadas. Rollback em `supabase/rollback/`.
- Produção: sem subconta ativa do professor, o checkout responde 503 `payout_account_required` **antes**
  de criar a aula aguardando pagamento (o horário continua livre).
- Testes de banco: suspenso some da busca, horários/agenda/checkout → 404, INSERT direto recusado,
  cobranças existentes intactas, reativação (ao status anterior) volta a permitir; professor em `onboarding` credenciado e publicado recebe reservas; professor não publicado recusado; produção
  sem subconta não segura horário.

## 3. Roteiro de homologação (com autorização — não executado)

Pré-requisitos: `API_PAYMENTS_STAGE=production`, `API_PAYMENTS_PRODUCTION_APPROVED=true`,
`API_ABACATEPAY_SPLIT_ENABLED=true` (split habilitado pelo suporte), chave `abc_prod_`, segredo e chave
pública do webhook, **`API_SUBACCOUNT_WITHDRAWALS_ENABLED=false`**, documentos jurídicos vigentes.

| # | Passo | Evidência esperada |
| --- | --- | --- |
| H1 | Professor de teste credenciado cria subconta (`PUT /v1/me/payout-account`) | `sacc_…` com `externalId` = id do professor; só 4 dígitos salvos |
| H2 | Aluno de teste reserva com Pix de **valor mínimo** autorizado | Valor, comissão (1500 bps) e parte do professor congelados; `splits` no corpo |
| H3 | Pagar o Pix | Webhook `transparent.completed` autenticado → `paid`; aula `scheduled`; Meet criado |
| H4 | Conferir no painel AbacatePay | Split creditado na subconta = `teacher_share_cents`; `platformFee` = gravado |
| H5 | Reentregar o mesmo webhook | `duplicate`, nada muda |
| H6 | Cancelar uma aula paga | `refund_requests` = `requested` |
| H7 | Reembolsar manualmente no painel | Webhook `transparent.refunded` → `refunded` e solicitação `completed` |
| H8 | Contestação (se o sandbox/suporte permitir simular) | `under_dispute` registrado e auditado |
| H9 | Tentar saque | 403 `withdrawals_disabled` |
| H10 | Professor suspenso | Some da busca; checkout 404 |

## 4. Pendências de produção

- **P1 — Autorização financeira** para H1–H10 (transação real de valor mínimo) e habilitação do split pelo suporte da AbacatePay.
- **P2 — Reembolso manual:** não há ferramenta de operação no repositório (`AbacatePayClient.refund` e `private.refund_set_status` existem, mas nenhum fluxo os chama). Definir responsável, prazo (Política de Cancelamento e Reembolso) e registro de quem executou.
- **P3 — Webhook perdido após pagamento:** a conciliação automática cobre cobranças **pendentes**. `refunded`/`under_dispute` dependem do webhook; se ele não chegar, não há varredura. Recomenda-se conciliação diária (painel × `payment_intents`) até existir rotina automática.
- **P4 — Tarifa real:** confirmar `platformFee` de produção e o tratamento contábil (fora da comissão de 15%).
- **P5 — Política progressiva:** com níveis além da `v1`, o percentual congelado pode ser menor que 15%; o texto jurídico e a comunicação aos professores precisam refletir isso.
- **P6 — Saques:** permanecem desligados; liberar exige decisão separada, saldo conciliado e revisão da Proteção de Aula.
