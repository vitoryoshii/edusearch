# Produção limpa: auditoria de dados demonstrativos

Esta etapa **não apaga nada**: nenhum registro hospedado foi removido. Ela lista os pontos em que dados fictícios podem aparecer e descreve o procedimento de limpeza a executar depois de aprovado.

## Onde dados fictícios podem aparecer

| Ponto | Situação | Risco em produção |
| --- | --- | --- |
| `apps/web/src/lib/data/mock/*` (`/aluno`, `/professor`) | Demonstração com dados fictícios. Fica isolada da conta real (`/conta`), que usa só a API. A demonstração exibe `DemoNotice` | Médio: as rotas `/aluno` e `/professor` continuam públicas no app. Recomendação: esconder a entrada "demonstração" em produção ou manter o aviso fixo |
| `apps/website` "Ver demonstração" | O link só aparece com a URL configurada | Baixo |
| `supabase/seed.sql` | Vazio de propósito e usado só no `db reset` local | Nenhum |
| Política `demo-v2` (`commission_policies`) | Criada **inativa** por migration. Só a `v1` (15%) vale | Baixo. Verificado pelo item 4 da auditoria |
| Fixtures dos testes (`tests/db/*`, `scripts/*.mjs`) | Só rodam em banco descartável ou com API interceptada no navegador | Nenhum: nunca tocam o ambiente hospedado |
| `grant_eligible_earnings` e `credential_approved` (testes) | Fixtures marcadas como "FIXTURE DE TESTE" | Nenhum: não existem fora de `tests/` |
| Aulas do piloto (`lessons.is_test`) | Aulas reais do piloto, sem cobrança | Não são fictícias. **Preservar** |
| Cobranças `sandbox` | Pix do Modo Teste da AbacatePay, sem dinheiro real | Podem ser removidas depois de exportadas, se a operação decidir |
| Contas de teste manuais (`@example.com`, prefixos `teste`, `demo`, `ci`) | Podem existir no banco hospedado se alguém testou manualmente | Medir com a auditoria |
| Mocks do Admin (`apps/admin/tests`) | Só existem no E2E | Nenhum |
| Fallbacks da API | Provedores do Trust Engine `none` dão evidência indisponível, nunca aprovação. O gateway ausente responde 503 | Nenhum dado fictício é gerado |

## Procedimento de limpeza (somente com autorização)

1. **Auditoria somente leitura:**

   ```bash
   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f scripts/production-checks/demo_data_audit.sql
   ```

   O script conta as contas de teste e as dependências delas: aulas, cobranças (as pagas separadamente), saques, auditoria e outbox. Também conta as aulas do piloto, as cobranças e subcontas do sandbox, a política demonstrativa e os professores publicados sem credenciamento.

2. **Backup:** fazer o backup do Supabase (PITR ou `pg_dump`) e guardar o arquivo fora do projeto.

3. **Dry-run:** montar uma lista explícita de IDs a partir da auditoria e revisá-la com a operação. A lista **exclui** qualquer conta com:
   - cobrança `paid`, `refunded` ou `under_dispute`;
   - saque;
   - registro de auditoria administrativa.

   Registros financeiros e auditorias são preservados, sem exceção.

4. **Verificação de dependências:** para cada ID, conferir as FKs `RESTRICT`:
   - `withdrawal_requests`;
   - `admin_audit_log`;
   - `teacher_verification_*`;
   - `lesson_disputes.resolved_by`.

5. **Execução:** uma transação por lote, com contagem antes e depois. Usar `ROLLBACK` no primeiro lote como ensaio.

6. **Registro:** anotar quem aprovou, a data, as contagens e o identificador do backup.

Nada disso foi executado. A remoção de dados hospedados depende de autorização específica.
