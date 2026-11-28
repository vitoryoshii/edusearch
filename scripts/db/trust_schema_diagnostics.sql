-- EduSearch — diagnóstico SOMENTE LEITURA do Trust Engine no banco hospedado.
--
-- Rode ANTES de aplicar a reconciliação e anexe a saída à PR do hotfix:
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f scripts/db/trust_schema_diagnostics.sql > trust-diagnostics.txt
--
-- A transação é READ ONLY e termina em ROLLBACK. Nenhum dado pessoal é exibido: só nomes de
-- objetos, tipos, definições e contagens.

begin read only;

\echo '== enums do Trust Engine (private)'
select t.typname, string_agg(e.enumlabel, ', ' order by e.enumsortorder) as labels
  from pg_type t join pg_enum e on e.enumtypid = t.oid
 where t.typnamespace = 'private'::regnamespace
   and (t.typname like 'trust%' or t.typname like 'teacher\_%')
 group by t.typname order by 1;

\echo '== tabelas e colunas'
select c.relname as tabela, a.attnum, a.attname as coluna, format_type(a.atttypid, a.atttypmod) as tipo,
       a.attnotnull as not_null, pg_get_expr(d.adbin, d.adrelid) as default_
  from pg_class c join pg_attribute a on a.attrelid = c.oid
  left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
 where c.relnamespace = 'private'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
   and (c.relname like 'teacher\_verification%' or c.relname like 'trust%' or c.relname like 'teacher\_credential%')
 order by 1, 2;

\echo '== constraints'
select conrelid::regclass as tabela, conname, pg_get_constraintdef(oid) as definicao
  from pg_constraint
 where connamespace = 'private'::regnamespace
   and (conrelid::regclass::text like 'private.teacher\_verification%' or conrelid::regclass::text like 'private.trust%'
        or conrelid::regclass::text like 'private.teacher\_credential%')
 order by 1, 2;

\echo '== índices'
select tablename, indexname, indexdef from pg_indexes
 where schemaname = 'private' and (tablename like 'teacher\_verification%' or tablename like 'trust%' or tablename like 'teacher\_credential%')
 order by 1, 2;

\echo '== gatilhos (dossiês e perfis)'
select tgrelid::regclass as tabela, tgname, pg_get_triggerdef(oid) as definicao
  from pg_trigger
 where not tgisinternal
   and tgrelid in ('private.teacher_verifications'::regclass, 'private.teacher_verification_documents'::regclass,
                   'public.teacher_profiles'::regclass)
 order by 1, 2;

\echo '== funções (assinatura, retorno, security definer, quem executa)'
select p.oid::regprocedure as funcao, pg_get_function_result(p.oid) as retorno, p.prosecdef,
       has_function_privilege('anon', p.oid, 'execute') as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
       has_function_privilege('edusearch_api', p.oid, 'execute') as api,
       md5(p.prosrc) as corpo_md5
  from pg_proc p
 where p.pronamespace = 'private'::regnamespace
   and (p.proname like 'teacher\_verification%' or p.proname like 'trust%' or p.proname like 'admin\_trust%'
        or p.proname in ('teacher_profile_requires_credential', 'admin_transition_teacher'))
 order by 1;

\echo '== RLS e grants'
select c.relname, c.relrowsecurity, c.relacl
  from pg_class c
 where c.relnamespace = 'private'::regnamespace and c.relkind = 'r'
   and (c.relname like 'teacher\_verification%' or c.relname like 'trust%' or c.relname like 'teacher\_credential%')
 order by 1;

\echo '== políticas do Storage do credenciamento'
select policyname, cmd, roles, qual, with_check from pg_policies
 where schemaname = 'storage' and policyname like 'teacher\_verification%';

\echo '== volumes por estado (sem dados pessoais)'
select status::text, count(*) from private.teacher_verifications group by 1 order by 1;
select 'perfis publicados sem credenciamento aprovado' as item, count(*)
  from public.teacher_profiles tp
 where tp.is_published and not exists (
   select 1 from private.teacher_verifications v where v.teacher_id = tp.user_id and v.status = 'approved');
select relname as tabela, n_live_tup as linhas_estimadas from pg_stat_user_tables
 where schemaname = 'private' and (relname like 'teacher\_verification%' or relname like 'trust%' or relname like 'teacher\_credential%')
 order by 1;

\echo '== migrations registradas'
select version, name from supabase_migrations.schema_migrations where version >= '20261126' order by 1;

rollback;
