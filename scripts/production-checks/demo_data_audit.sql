-- EduSearch — auditoria SOMENTE LEITURA de dados demonstrativos/de teste no banco hospedado.
--
-- Nada é apagado: a transação é READ ONLY e termina em ROLLBACK. O resultado alimenta o
-- procedimento de limpeza (docs/production-data-audit.md), que exige backup, aprovação e
-- verificação de dependências antes de qualquer remoção.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f scripts/production-checks/demo_data_audit.sql

begin read only;

-- 1) Contas com e-mail de domínio reservado para testes (RFC 2606) ou marcadores de fixture.
select 'contas_email_de_teste' as item, count(*) as total
  from auth.users u
 where u.email ~* '@(example\.(com|org|net)|test|invalid|localhost)$'
    or u.email ~* '^(teste|test|demo|fake|ci)[+._-]';

-- 2) Dependências dessas contas (o que seria afetado por uma remoção).
with t as (
  select u.id from auth.users u
   where u.email ~* '@(example\.(com|org|net)|test|invalid|localhost)$'
      or u.email ~* '^(teste|test|demo|fake|ci)[+._-]'
)
select 'aulas' as dependencia, count(*) from public.lessons l where l.teacher_id in (select id from t) or l.student_id in (select id from t)
union all
select 'cobrancas', count(*) from public.payment_intents p where p.teacher_id in (select id from t) or p.student_id in (select id from t)
union all
select 'cobrancas_pagas_ou_reembolsadas', count(*) from public.payment_intents p
 where (p.teacher_id in (select id from t) or p.student_id in (select id from t)) and p.status in ('paid', 'refunded', 'under_dispute')
union all
select 'saques', count(*) from public.withdrawal_requests w where w.teacher_id in (select id from t)
union all
select 'auditoria_admin', count(*) from private.admin_audit_log a where a.actor_id in (select id from t) or a.resource_id in (select id from t)
union all
select 'outbox_notificacoes', count(*) from private.notification_outbox o where o.recipient_user_id in (select id from t);

-- 3) Aulas do piloto (is_test = true, sem cobrança) e cobranças do ambiente sandbox.
select 'aulas_piloto_is_test' as item, count(*) as total from public.lessons where is_test;
select 'cobrancas_sandbox' as item, status::text, count(*) as total
  from public.payment_intents where environment = 'sandbox' group by status order by status;
select 'subcontas_sandbox' as item, count(*) as total from public.teacher_payout_accounts where environment = 'sandbox';

-- 4) Política de comissão demonstrativa (inativa por construção; não deve estar ativa).
select 'politica_demo_ativa' as item, count(*) as total
  from public.commission_policies where version like 'demo-%' and is_active;

-- 5) Professores publicados sem credenciamento aprovado (antes/depois da 20261126003000).
select 'publicados_sem_credencial' as item, count(*) as total
  from public.teacher_profiles tp
 where tp.is_published
   and not exists (select 1 from private.teacher_verifications v where v.teacher_id = tp.user_id and v.status = 'approved');

rollback;
