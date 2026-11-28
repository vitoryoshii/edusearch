# HOTFIX P0: reconciliação do schema do Trust Engine

## Diagnóstico

O Supabase hospedado registra `20261126000029`, `20261126002512` e `20261126003000`, mas o conteúdo aplicado não é o da `main`.

| Objeto | Hospedado | Final (`main`) | Causa |
| --- | --- | --- | --- |
| `private.teacher_credential_status` | sem `pending_external` | com `pending_external` (após `submitted`) | `000029` aplicada em uma versão anterior (`abf697a` ou antes); o arquivo mudou depois de aplicado |
| `private.trust_decision` | `approved, pending_evidence, rejected` | `approved, changes_requested, pending_external, manual_review, rejected, upheld` | `002512` aplicada a partir de um arquivo **que nunca foi versionado**: nenhum commit contém `pending_evidence` nem `trust_evidence_status` |
| `private.trust_evidence_status` | `verified, unavailable, rejected` | não existe; o final usa `trust_evidence_result` (`passed, failed, unavailable, inconclusive`) e `trust_evidence_source` | idem |

Consequências antes do hotfix:

- O motor não consegue registrar `pending_external`: o enum não tem o valor, e a função `record_decision` final não existe.
- Os jobs falham até esgotar as tentativas.
- A `003000` foi aplicada em cima desse estado. Aprovações legadas com `teacher_verifications.status = 'approved'` **não** foram despublicadas, porque a política de legado só despublica quem não tem credenciamento aprovado.

Como a `002512` hospedada não está no repositório, tabelas, colunas, funções e gatilhos podem divergir de formas que não conhecemos. Por isso a reconciliação **inspeciona o catálogo** e converge. Se não for seguro convergir, ela **aborta**.

O diagnóstico completo do banco real é feito com o script somente leitura `scripts/db/trust_schema_diagnostics.sql`. Rode-o antes de implantar.

## Migrations do hotfix

1. **`20261128090000_reconcile_trust_enum_values.sql`:** `add value if not exists 'pending_external' after 'submitted'`. Fica em arquivo próprio porque um valor de enum novo não pode ser usado na mesma transação em que é criado.
2. **`20261128093000_reconcile_trust_engine_schema.sql`:** gerada por `scripts/db/generate_trust_reconciliation.py` a partir das migrations finais `000029`, `002512` e `003000`. Ela executa quatro etapas:
   - **Preparação:**
     - Tipos com o nome final e rótulos diferentes são arquivados como `*_legacy_20261126`.
     - Tabelas da fila e das decisões (`jobs`, `evidence`, `decisions`, `contestations`, `trust_rule_requirements`, `legacy_review`) com formato diferente do final também são arquivadas, com índices e sequências renomeados. Elas ficam com RLS e sem acesso para `anon`, `authenticated` ou `edusearch_api`.
     - Todas as funções do Trust Engine são recriadas a partir da versão final.
     - Gatilhos legados nos dossiês são removidos.
     - Funções legadas com outros nomes ficam sem `EXECUTE` para o app.
     - Cada ação vai para `private.trust_schema_reconciliation_log`.
   - **Convergência:** as três migrations finais são reproduzidas em forma idempotente. Os detalhes de cada transformação estão no cabeçalho do gerador.
     - As tabelas dos dossiês reais (`teacher_verifications`, documentos e auditoria) **nunca são renomeadas**: só recebem as colunas, constraints, gatilhos e funções finais.
     - Uma constraint redefinida depois só é aplicada na versão final.
   - **Mapeamento explícito:**
     - Credenciamento `approved` sem decisão automática final aprovada (que exige evidência de fonte confiável) passa para `under_review`. O perfil é despublicado, o estado anterior fica em `teacher_credential_legacy_review` (política `trust-schema-reconciliation.legacy-approval`) e a auditoria registra `trust.schema_reconciled` com autoria de serviço.
     - Dossiês `submitted` sem job na fila final recebem um job, e o motor decide. Sem fontes confiáveis, nunca há aprovação.
   - **Verificação (fail-closed):** compara rótulos dos enums, colunas e tipos, constraints, RLS, gatilhos, privilégios das funções, a assinatura do `register_document` v2 e as 8 regras versionadas com o manifesto da `main`. Qualquer divergência levanta exceção e **toda a transação é desfeita**.

Nenhuma migration histórica foi alterada. A estratégia não usa `migration repair` nem `db reset`, e não apaga dados.

Ordem final: `20261126003000` → `20261128090000` → `20261128093000` → `20261128120000_lesson_protection_engine.sql` (PR #38).

## Efeitos esperados no banco hospedado

- Os tipos `trust_decision` (legado) e as tabelas legadas de mesmo nome são arquivados com os dados intactos. O tipo `trust_evidence_status` continua existindo, usado só pela tabela arquivada.
- Os dossiês `submitted` voltam à fila.
  - Documentos enviados antes da inspeção de conteúdo (sem `sha256`/tipo detectado) levam a **pedido de correção**: o professor reenvia e a inspeção real é feita.
  - Com documentos inspecionados, o resultado é `pending_external`.
- Toda aprovação legada volta para revisão humana, e o perfil sai da busca. Aulas e pagamentos existentes não são tocados.

## Testes (`apps/api/tests/db/test_trust_reconciliation_db.py`)

Os testes criam dois bancos descartáveis no servidor de testes do CI:

- **`legacy`:** recebe a `000029` em `abf697a` e uma `002512` divergente (fixture com os rótulos observados em produção e tabelas de mesmo nome e outro formato). Os dados "de produção" são inseridos antes da `003000` e da reconciliação.
- **`fresh`:** instalação limpa a partir da `main`.

| Teste | O que comprova |
| --- | --- |
| Convergência | O catálogo do `legacy` reconciliado é idêntico ao do `fresh`: tabelas, colunas, defaults, constraints, índices, gatilhos, políticas, funções (corpo, `SECURITY DEFINER`, `search_path`, ACL) e enums |
| Idempotência | Reaplicar o hotfix nos dois bancos não muda o catálogo. No `fresh`, nada é arquivado nem mapeado |
| Preservação | As contagens das tabelas arquivadas são iguais às de antes; os dossiês, documentos e `sha256` estão intactos; a aprovação legada foi mapeada e auditada; a função legada exposta foi fechada |
| Trust Engine no banco reconciliado | Submissão real (upsert, Storage e `register_document` v2), job, dispatcher real com provedores `none` (zero aprovações), `pending_external`, pedido de correção para o documento legado, outbox (`recebido`/`correcao`), contestação, auditoria e bloqueio de publicação sem credenciamento |

A instalação limpa também é coberta pelo CI padrão: `supabase db start`, lint `plpgsql_check`, todos os testes de banco e o Security Advisor.

**Limitação honesta:** a fixture legada reconstrói a `002512` divergente a partir dos rótulos observados, não do arquivo real, que não existe no repositório. Se o banco hospedado tiver um formato que a reconciliação não consegue convergir, a verificação final aborta sem aplicar nada. Por isso o diagnóstico somente leitura deve ser anexado à PR antes da implantação.

## Implantação (somente com autorização)

1. **Diagnóstico** (somente leitura). Conferir o resultado com a tabela acima:
   ```bash
   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f scripts/db/trust_schema_diagnostics.sql > trust-diagnostics.txt
   ```
2. **Backup:** PITR ou `pg_dump` do schema `private` e de `public.teacher_profiles`, fora do repositório.
3. **Ensaio:** restaurar o backup em um banco descartável e aplicar as duas migrations com `psql -1 -f`. Conferir `private.trust_schema_reconciliation_log`.
4. **Aplicar no hospedado:** `supabase db push`. Aplica somente `20261128090000` e `20261128093000`; cada arquivo roda em sua transação.
5. **Verificar:**
   ```sql
   select step, object_name, detail from private.trust_schema_reconciliation_log order by id;
   ```
   Rodar de novo o diagnóstico. Os enums devem estar finais e nenhuma função do Trust Engine pode estar executável por `anon` ou `authenticated`.
6. **Homologar:** acionar o dispatcher (Worker `edusearch-trust-cron` ou `POST /v1/internal/trust/dispatch`). Os dossiês `submitted` devem terminar em `pending_external` ou `changes_requested`, nunca em `approved`.

## Rollback

- **Se a verificação abortar:** nada foi aplicado. A transação inteira é desfeita, e a migration `093000` não fica registrada.
- **Depois de aplicada com sucesso**, nada foi destruído e a volta é manual e auditável:
  - **Aprovações legadas mapeadas:** o estado anterior está em `teacher_credential_legacy_review` e em `trust_schema_reconciliation_log`. Restaurar uma aprovação contraria o Trust Engine (aprovação sem evidência confiável) e exige decisão explícita.
  - **Tabelas e tipos arquivados:** podem ser renomeados de volta se for preciso voltar ao código legado. Antes, é necessário remover as tabelas finais vazias. O código atual da `main` não funciona com o formato legado.
  - **Valor de enum `pending_external`:** é inofensivo e não pode ser removido sem recriar o tipo. Pode permanecer.
- **Rollback total:** restaurar o backup do passo 2.
