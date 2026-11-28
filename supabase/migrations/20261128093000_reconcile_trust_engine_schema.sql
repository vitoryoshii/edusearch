-- EduSearch — HOTFIX P0: reconciliação do schema do Trust Engine (produção x main).
--
-- GERADO por scripts/db/generate_trust_reconciliation.py a partir das migrations FINAIS
-- 20261126000029, 20261126002512 e 20261126003000 (PR #37). Não edite à mão: regenere.
--
-- Diagnóstico (docs/trust-engine-schema-reconciliation.md): o banco hospedado registra as três
-- migrations, mas contém versões que não correspondem ao repositório — teacher_credential_status
-- sem 'pending_external' (versão anterior de 000029) e tipos do Trust Engine com outros rótulos
-- (trust_decision: approved/pending_evidence/rejected; trust_evidence_status: verified/
-- unavailable/rejected), de uma 002512 que nunca foi versionada.
--
-- Garantias:
-- * Nenhum dado é apagado. Tipos e tabelas legados incompatíveis são ARQUIVADOS (renomeados com o
--   sufixo _legacy_20261126), sem acesso para papéis do app, e registrados em
--   private.trust_schema_reconciliation_log.
-- * Dossiês reais (teacher_verifications, documentos, auditoria) nunca são renomeados: são
--   completados com as colunas, constraints, gatilhos e funções finais.
-- * Estados legados mapeados explicitamente (seção "Mapeamento"): credenciamento 'approved' sem
--   decisão automática final comprovada volta para revisão humana e o perfil é despublicado
--   (política de legado da 003000); dossiês 'submitted' recebem job da fila final.
-- * Fail-closed: a verificação final compara o schema com o manifesto da main e ABORTA a transação
--   inteira se algo divergir. Nada fica pela metade.
-- * Idempotente: em banco novo ou já reconciliado, nada é arquivado nem mapeado.
--
-- Pré-requisito: 20261128090000_reconcile_trust_enum_values.sql (valor de enum em transação própria).

create table if not exists private.trust_schema_reconciliation_log (
  id bigint generated always as identity primary key,
  step text not null,
  object_name text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table private.trust_schema_reconciliation_log enable row level security;
revoke all on table private.trust_schema_reconciliation_log from public, anon, authenticated;

-- ==========================================================================================
-- Preparação: arquivar objetos legados incompatíveis (sem apagar dados)
-- ==========================================================================================
do $prep$
declare
  r record;
  v_labels text[];
  v_missing text[];
  v_new text;
  v_obj text;
  v_count bigint;
begin
  -- 1) Tipos com o nome final e rótulos diferentes → arquivados.
  for r in select * from (values
    ('private.teacher_credential_status', array['draft', 'submitted', 'pending_external', 'under_review', 'changes_requested', 'approved', 'rejected', 'suspended']),
    ('private.teacher_qualification_kind', array['graduated', 'specialist', 'university_student', 'tutor']),
    ('private.teacher_document_kind', array['identity', 'academic_proof', 'curriculum']),
    ('private.teacher_document_status', array['quarantined', 'accepted', 'rejected']),
    ('private.trust_job_status', array['pending', 'processing', 'completed', 'failed']),
    ('private.trust_evidence_result', array['passed', 'failed', 'unavailable', 'inconclusive']),
    ('private.trust_evidence_source', array['self_declared', 'file_analysis', 'internal_registry', 'digital_signature', 'external_registry']),
    ('private.trust_decision', array['approved', 'changes_requested', 'pending_external', 'manual_review', 'rejected', 'upheld']),
    ('private.trust_actor_kind', array['service', 'human']),
    ('private.trust_contestation_status', array['open', 'resolved'])
  ) as t(type_name, labels)
  loop
    if to_regtype(r.type_name) is null then
      continue;
    end if;
    select array_agg(e.enumlabel::text order by e.enumsortorder) into v_labels
      from pg_enum e where e.enumtypid = to_regtype(r.type_name);
    if r.type_name = 'private.teacher_credential_status' then
      -- Só ganha valores (20261128090000); qualquer outro desvio aborta.
      if not (r.labels <@ v_labels and v_labels <@ r.labels) then
        raise exception 'trust_reconciliation: % com rótulos inesperados: %', r.type_name, v_labels;
      end if;
      continue;
    end if;
    if v_labels is distinct from r.labels then
      v_new := split_part(r.type_name, '.', 2) || '_legacy_20261126';
      execute format('alter type %s rename to %I', r.type_name, v_new);
      insert into private.trust_schema_reconciliation_log (step, object_name, detail)
      values ('archive_type', r.type_name, jsonb_build_object('archived_as', 'private.' || v_new, 'labels', v_labels));
    end if;
  end loop;

  -- 2) Tabelas da fila/decisões com formato diferente do final → arquivadas com dados intactos.
  for r in select * from (values
    ('private.trust_rule_requirements', array['rules_version text', 'requirement text', 'validator text', 'allowed_sources private.trust_evidence_source[]']),
    ('private.teacher_verification_jobs', array['id uuid', 'teacher_id uuid', 'submitted_at timestamp with time zone', 'status private.trust_job_status', 'attempts smallint', 'next_attempt_at timestamp with time zone', 'locked_at timestamp with time zone', 'completed_at timestamp with time zone', 'rules_version text', 'error_code text', 'created_at timestamp with time zone']),
    ('private.teacher_verification_evidence', array['id bigint', 'job_id uuid', 'validator text', 'requirement text', 'mandatory boolean', 'result private.trust_evidence_result', 'source private.trust_evidence_source', 'reason_code text', 'details jsonb', 'observed_at timestamp with time zone', 'recorded_at timestamp with time zone']),
    ('private.teacher_verification_decisions', array['id uuid', 'job_id uuid', 'teacher_id uuid', 'decision private.trust_decision', 'rules_version text', 'reasons text[]', 'actor_kind private.trust_actor_kind', 'service_name text', 'actor_id uuid', 'justification text', 'decided_at timestamp with time zone']),
    ('private.teacher_verification_contestations', array['id uuid', 'teacher_id uuid', 'decision_id uuid', 'reason text', 'status private.trust_contestation_status', 'created_at timestamp with time zone', 'resolved_at timestamp with time zone', 'resolver_id uuid', 'resolution text', 'resolution_decision_id uuid']),
    ('private.teacher_credential_legacy_review', array['teacher_id uuid', 'previous_verification_status public.teacher_verification_status', 'previous_verified_at timestamp with time zone', 'previous_is_published boolean', 'previous_published_at timestamp with time zone', 'migrated_at timestamp with time zone', 'policy text'])
  ) as t(table_name, expected)
  loop
    if to_regclass(r.table_name) is null then
      continue;
    end if;
    select array_agg(e) into v_missing from unnest(r.expected) as e
     where not exists (select 1 from pg_attribute a
                        where a.attrelid = to_regclass(r.table_name) and a.attnum > 0 and not a.attisdropped
                          and a.attname = split_part(e, ' ', 1)
                          and a.atttypid = to_regtype(substr(e, strpos(e, ' ') + 1)));
    if v_missing is null then
      continue;
    end if;
    execute format('select count(*) from %s', r.table_name) into v_count;
    v_new := split_part(r.table_name, '.', 2) || '_legacy_20261126';
    -- Índices e sequências mantêm o nome após renomear a tabela: renomeia para liberar os finais.
    for v_obj in select i.relname::text from pg_index x join pg_class i on i.oid = x.indexrelid
                  where x.indrelid = to_regclass(r.table_name)
    loop
      execute format('alter index private.%I rename to %I', v_obj, left(v_obj, 40) || '_legacy_20261126');
    end loop;
    for v_obj in select s.relname::text from pg_depend d join pg_class s on s.oid = d.objid
                  where d.refobjid = to_regclass(r.table_name) and s.relkind = 'S'
    loop
      execute format('alter sequence private.%I rename to %I', v_obj, left(v_obj, 40) || '_legacy_20261126');
    end loop;
    -- Constraints sem índice (FK/CHECK) também: senão as finais recebem nomes como "_fkey1".
    for v_obj in select c.conname::text from pg_constraint c
                  where c.conrelid = to_regclass(r.table_name) and c.contype in ('f', 'c')
    loop
      execute format('alter table %s rename constraint %I to %I', r.table_name, v_obj, left(v_obj, 40) || '_legacy_20261126');
    end loop;
    execute format('alter table %s rename to %I', r.table_name, v_new);
    execute format('alter table private.%I enable row level security', v_new);
    execute format('revoke all on table private.%I from public, anon, authenticated, edusearch_api', v_new);
    insert into private.trust_schema_reconciliation_log (step, object_name, detail)
    values ('archive_table', r.table_name, jsonb_build_object('archived_as', 'private.' || v_new,
            'rows', v_count, 'missing_or_different_columns', to_jsonb(v_missing)));
  end loop;

  -- 3) Funções do Trust Engine: todas as sobrecargas são recriadas a partir da versão final.
  for r in select p.oid, p.oid::regprocedure::text as sig
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname || '.' || p.proname = any (array['private.admin_trust_overview', 'private.admin_trust_reprocess', 'private.admin_trust_resolve_contestation', 'private.admin_trust_teacher', 'private.teacher_profile_requires_credential', 'private.teacher_verification_claim', 'private.teacher_verification_claims_sub', 'private.teacher_verification_contest', 'private.teacher_verification_enqueue_trust_job', 'private.teacher_verification_job_context', 'private.teacher_verification_job_failed', 'private.teacher_verification_notify', 'private.teacher_verification_notify_received', 'private.teacher_verification_progress', 'private.teacher_verification_record_decision', 'private.teacher_verification_register_document', 'private.teacher_verification_require_teacher', 'private.teacher_verification_submit', 'private.teacher_verification_summary', 'private.teacher_verification_upsert'])
  loop
    execute format('drop function %s cascade', r.sig);
    insert into private.trust_schema_reconciliation_log (step, object_name, detail)
    values ('drop_function_for_recreate', r.sig, '{}'::jsonb);
  end loop;

  -- 4) Gatilhos legados nos dossiês (fora do conjunto final) são removidos: poderiam gravar em
  --    tabelas com formato antigo. Os finais são recriados abaixo.
  for r in select * from (values
    ('private.teacher_verifications', array['teacher_verification_enqueue_trust_job', 'teacher_verification_notify_received', 'teacher_verifications_set_updated_at']::text[]),
    ('private.teacher_verification_documents', array[]::text[]),
    ('private.teacher_verification_audit_log', array[]::text[])
  ) as t(table_name, keep)
  loop
    for v_new in select tg.tgname::text from pg_trigger tg
                  where tg.tgrelid = to_regclass(r.table_name) and not tg.tgisinternal
                    and not (tg.tgname::text = any (r.keep))
    loop
      execute format('drop trigger %I on %s', v_new, r.table_name);
      insert into private.trust_schema_reconciliation_log (step, object_name, detail)
      values ('drop_legacy_trigger', r.table_name || '.' || v_new, '{}'::jsonb);
    end loop;
  end loop;

  -- 5) Funções legadas restantes (nomes fora do conjunto final): sem execução para o app.
  for r in select p.oid::regprocedure::text as sig
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'private'
              and (p.proname like 'trust\_%' or p.proname like 'teacher\_verification\_%'
                   or p.proname like 'teacher\_credential\_%' or p.proname like 'admin\_trust\_%')
              and not (n.nspname || '.' || p.proname = any (array['private.admin_trust_overview', 'private.admin_trust_reprocess', 'private.admin_trust_resolve_contestation', 'private.admin_trust_teacher', 'private.teacher_profile_requires_credential', 'private.teacher_verification_claim', 'private.teacher_verification_claims_sub', 'private.teacher_verification_contest', 'private.teacher_verification_enqueue_trust_job', 'private.teacher_verification_job_context', 'private.teacher_verification_job_failed', 'private.teacher_verification_notify', 'private.teacher_verification_notify_received', 'private.teacher_verification_progress', 'private.teacher_verification_record_decision', 'private.teacher_verification_register_document', 'private.teacher_verification_require_teacher', 'private.teacher_verification_submit', 'private.teacher_verification_summary', 'private.teacher_verification_upsert']))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    insert into private.trust_schema_reconciliation_log (step, object_name, detail)
    values ('legacy_function_locked', r.sig, '{}'::jsonb);
  end loop;
end
$prep$;


-- ==========================================================================================
-- Convergência de 20261126000029_teacher_verification_credentialing.sql
-- ==========================================================================================

do $t$ begin
  if to_regtype('private.teacher_credential_status') is null then
    create type private.teacher_credential_status as enum (
  'draft', 'submitted', 'pending_external', 'under_review', 'changes_requested', 'approved',
  'rejected', 'suspended'
);
  end if;
end $t$;

do $t$ begin
  if to_regtype('private.teacher_qualification_kind') is null then
    create type private.teacher_qualification_kind as enum (
  'graduated', 'specialist', 'university_student', 'tutor'
);
  end if;
end $t$;

do $t$ begin
  if to_regtype('private.teacher_document_kind') is null then
    create type private.teacher_document_kind as enum ('identity', 'academic_proof', 'curriculum');
  end if;
end $t$;

do $t$ begin
  if to_regtype('private.teacher_document_status') is null then
    create type private.teacher_document_status as enum ('quarantined', 'accepted', 'rejected');
  end if;
end $t$;

create table if not exists private.teacher_verifications (
  teacher_id uuid primary key references public.teacher_profiles(user_id) on delete cascade,
  status private.teacher_credential_status not null default 'draft',
  qualification_kind private.teacher_qualification_kind,
  birth_date date,
  institution text,
  qualification text,
  professional_experience text,
  curriculum_summary text,
  financial_tax_id_kind text check (financial_tax_id_kind in ('cpf', 'cnpj')),
  financial_tax_id_last4 text check (financial_tax_id_last4 is null or financial_tax_id_last4 ~ '^[0-9]{4}$'),
  terms_version text,
  terms_accepted_at timestamptz,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewer_id uuid references public.profiles(id) on delete restrict,
  review_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint teacher_verification_adult check (birth_date is null or birth_date <= current_date - interval '18 years'),
  constraint teacher_verification_institution_len check (institution is null or char_length(institution) between 2 and 160),
  constraint teacher_verification_qualification_len check (qualification is null or char_length(qualification) between 2 and 200),
  constraint teacher_verification_experience_len check (professional_experience is null or char_length(professional_experience) <= 2000),
  constraint teacher_verification_curriculum_len check (curriculum_summary is null or char_length(curriculum_summary) <= 4000),
  constraint teacher_verification_terms_len check (terms_version is null or terms_version ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
  constraint teacher_verification_terms_consistent check (
    (terms_version is null) = (terms_accepted_at is null)
  ),
  constraint teacher_verification_submitted_consistent check (
    (status in ('submitted', 'pending_external', 'under_review', 'approved', 'rejected', 'suspended'))
      = (submitted_at is not null)
  )
);

alter table private.teacher_verifications add column if not exists status private.teacher_credential_status not null default 'draft';

alter table private.teacher_verifications add column if not exists qualification_kind private.teacher_qualification_kind;

alter table private.teacher_verifications add column if not exists birth_date date;

alter table private.teacher_verifications add column if not exists institution text;

alter table private.teacher_verifications add column if not exists qualification text;

alter table private.teacher_verifications add column if not exists professional_experience text;

alter table private.teacher_verifications add column if not exists curriculum_summary text;

alter table private.teacher_verifications add column if not exists financial_tax_id_kind text check (financial_tax_id_kind in ('cpf', 'cnpj'));

alter table private.teacher_verifications add column if not exists financial_tax_id_last4 text check (financial_tax_id_last4 is null or financial_tax_id_last4 ~ '^[0-9]{4}$');

alter table private.teacher_verifications add column if not exists terms_version text;

alter table private.teacher_verifications add column if not exists terms_accepted_at timestamptz;

alter table private.teacher_verifications add column if not exists submitted_at timestamptz;

alter table private.teacher_verifications add column if not exists reviewed_at timestamptz;

alter table private.teacher_verifications add column if not exists reviewer_id uuid references public.profiles(id) on delete restrict;

alter table private.teacher_verifications add column if not exists review_reason text;

alter table private.teacher_verifications add column if not exists created_at timestamptz not null default now();

alter table private.teacher_verifications add column if not exists updated_at timestamptz not null default now();

alter table private.teacher_verifications drop constraint if exists teacher_verification_adult;
alter table private.teacher_verifications add constraint teacher_verification_adult check (birth_date is null or birth_date <= current_date - interval '18 years');

alter table private.teacher_verifications drop constraint if exists teacher_verification_institution_len;
alter table private.teacher_verifications add constraint teacher_verification_institution_len check (institution is null or char_length(institution) between 2 and 160);

alter table private.teacher_verifications drop constraint if exists teacher_verification_qualification_len;
alter table private.teacher_verifications add constraint teacher_verification_qualification_len check (qualification is null or char_length(qualification) between 2 and 200);

alter table private.teacher_verifications drop constraint if exists teacher_verification_experience_len;
alter table private.teacher_verifications add constraint teacher_verification_experience_len check (professional_experience is null or char_length(professional_experience) <= 2000);

alter table private.teacher_verifications drop constraint if exists teacher_verification_curriculum_len;
alter table private.teacher_verifications add constraint teacher_verification_curriculum_len check (curriculum_summary is null or char_length(curriculum_summary) <= 4000);

alter table private.teacher_verifications drop constraint if exists teacher_verification_terms_len;
alter table private.teacher_verifications add constraint teacher_verification_terms_len check (terms_version is null or terms_version ~ '^[a-z0-9][a-z0-9._-]{0,79}$');

alter table private.teacher_verifications drop constraint if exists teacher_verification_terms_consistent;
alter table private.teacher_verifications add constraint teacher_verification_terms_consistent check (
    (terms_version is null) = (terms_accepted_at is null)
  );

alter table private.teacher_verifications drop constraint if exists teacher_verification_submitted_consistent;
alter table private.teacher_verifications add constraint teacher_verification_submitted_consistent check (
    (status in ('submitted', 'pending_external', 'under_review', 'approved', 'rejected', 'suspended'))
      = (submitted_at is not null)
  );

alter table private.teacher_verifications enable row level security;

revoke all on table private.teacher_verifications from public, anon, authenticated;

drop trigger if exists teacher_verifications_set_updated_at on private.teacher_verifications;

create trigger teacher_verifications_set_updated_at before update on private.teacher_verifications
  for each row execute function private.set_updated_at();

create table if not exists private.teacher_verification_documents (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teacher_profiles(user_id) on delete cascade,
  document_kind private.teacher_document_kind not null,
  storage_path text not null unique,
  content_type text not null,
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 10485760),
  version smallint not null check (version > 0),
  status private.teacher_document_status not null default 'quarantined',
  uploaded_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewer_id uuid references public.profiles(id) on delete restrict,
  review_reason text,
  constraint teacher_verification_document_path check (
    storage_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f-]{36}\.(pdf|png|jpe?g)$'
  ),
  constraint teacher_verification_document_review check (
    (status = 'quarantined' and reviewed_at is null and reviewer_id is null)
    or (status in ('accepted', 'rejected') and reviewed_at is not null and reviewer_id is not null)
  ),
  unique (teacher_id, document_kind, version)
);

alter table private.teacher_verification_documents add column if not exists teacher_id uuid not null references public.teacher_profiles(user_id) on delete cascade;

alter table private.teacher_verification_documents add column if not exists document_kind private.teacher_document_kind not null;

alter table private.teacher_verification_documents add column if not exists storage_path text not null unique;

alter table private.teacher_verification_documents add column if not exists content_type text not null;

alter table private.teacher_verification_documents add column if not exists size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 10485760);

alter table private.teacher_verification_documents add column if not exists version smallint not null check (version > 0);

alter table private.teacher_verification_documents add column if not exists status private.teacher_document_status not null default 'quarantined';

alter table private.teacher_verification_documents add column if not exists uploaded_at timestamptz not null default now();

alter table private.teacher_verification_documents add column if not exists reviewed_at timestamptz;

alter table private.teacher_verification_documents add column if not exists reviewer_id uuid references public.profiles(id) on delete restrict;

alter table private.teacher_verification_documents add column if not exists review_reason text;

alter table private.teacher_verification_documents drop constraint if exists teacher_verification_document_path;
alter table private.teacher_verification_documents add constraint teacher_verification_document_path check (
    storage_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f-]{36}\.(pdf|png|jpe?g)$'
  );

alter table private.teacher_verification_documents enable row level security;

revoke all on table private.teacher_verification_documents from public, anon, authenticated;

create index if not exists teacher_verification_documents_teacher_idx
  on private.teacher_verification_documents (teacher_id, document_kind, version desc);

create table if not exists private.teacher_verification_audit_log (
  id bigint generated always as identity primary key,
  teacher_id uuid not null references public.teacher_profiles(user_id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete restrict,
  action text not null check (action ~ '^[a-z][a-z0-9_.-]{2,80}$'),
  from_status private.teacher_credential_status,
  to_status private.teacher_credential_status,
  detail text,
  occurred_at timestamptz not null default now()
);

alter table private.teacher_verification_audit_log add column if not exists teacher_id uuid not null references public.teacher_profiles(user_id) on delete restrict;

alter table private.teacher_verification_audit_log add column if not exists actor_id uuid references public.profiles(id) on delete restrict;

alter table private.teacher_verification_audit_log add column if not exists action text not null check (action ~ '^[a-z][a-z0-9_.-]{2,80}$');

alter table private.teacher_verification_audit_log add column if not exists from_status private.teacher_credential_status;

alter table private.teacher_verification_audit_log add column if not exists to_status private.teacher_credential_status;

alter table private.teacher_verification_audit_log add column if not exists detail text;

alter table private.teacher_verification_audit_log add column if not exists occurred_at timestamptz not null default now();

alter table private.teacher_verification_audit_log enable row level security;

revoke all on table private.teacher_verification_audit_log from public, anon, authenticated;

create index if not exists teacher_verification_audit_teacher_idx
  on private.teacher_verification_audit_log (teacher_id, occurred_at desc);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'teacher-verification', 'teacher-verification', false, 10485760,
  array['application/pdf', 'image/png', 'image/jpeg']::text[]
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists teacher_verification_storage_select_own on storage.objects;

create policy teacher_verification_storage_select_own on storage.objects
  for select to authenticated
  using (
    bucket_id = 'teacher-verification'
    and owner_id = (select auth.uid()::text)
  );

drop policy if exists teacher_verification_storage_insert_own on storage.objects;

create policy teacher_verification_storage_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'teacher-verification'
    and owner_id = (select auth.uid()::text)
    and (storage.foldername(name))[1] = (select auth.jwt() ->> 'sub')
  );

create or replace function private.teacher_verification_claims_sub()
returns uuid language sql stable set search_path = '' as $$
  select (nullif((select current_setting('request.jwt.claims', true)), '')::jsonb ->> 'sub')::uuid
$$;

create or replace function private.teacher_verification_require_teacher()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_teacher uuid := private.teacher_verification_claims_sub();
begin
  if v_teacher is null
     or not exists (
       select 1 from public.account_roles
        where user_id = v_teacher and role = 'teacher'
     )
     or not exists (select 1 from public.teacher_profiles where user_id = v_teacher) then
    raise exception using errcode = 'insufficient_privilege', message = 'teacher_role_required';
  end if;
  if exists (select 1 from public.profiles where id = v_teacher and status = 'suspended') then
    raise exception using errcode = 'insufficient_privilege', message = 'account_suspended';
  end if;
  return v_teacher;
end;
$$;

create or replace function private.teacher_verification_upsert(
  p_qualification_kind private.teacher_qualification_kind,
  p_birth_date date,
  p_institution text,
  p_qualification text,
  p_professional_experience text,
  p_curriculum_summary text,
  p_tax_id_kind text,
  p_tax_id_last4 text,
  p_terms_version text
) returns table (
  status private.teacher_credential_status,
  qualification_kind private.teacher_qualification_kind,
  submitted_at timestamptz,
  terms_accepted_at timestamptz
) language plpgsql security definer set search_path = '' as $$
declare v_teacher uuid := private.teacher_verification_require_teacher();
begin
  if p_tax_id_kind not in ('cpf', 'cnpj') or p_tax_id_last4 !~ '^[0-9]{4}$' then
    raise exception using errcode = '22023', message = 'invalid_financial_identity';
  end if;
  if p_birth_date > current_date - interval '18 years' then
    raise exception using errcode = '22023', message = 'teacher_must_be_adult';
  end if;
  insert into private.teacher_verifications (
    teacher_id, qualification_kind, birth_date, institution, qualification,
    professional_experience, curriculum_summary, financial_tax_id_kind, financial_tax_id_last4,
    terms_version, terms_accepted_at
  ) values (
    v_teacher, p_qualification_kind, p_birth_date, nullif(btrim(p_institution), ''),
    nullif(btrim(p_qualification), ''), nullif(btrim(p_professional_experience), ''),
    nullif(btrim(p_curriculum_summary), ''), p_tax_id_kind, p_tax_id_last4,
    p_terms_version, now()
  ) on conflict (teacher_id) do update set
    qualification_kind = excluded.qualification_kind,
    birth_date = excluded.birth_date,
    institution = excluded.institution,
    qualification = excluded.qualification,
    professional_experience = excluded.professional_experience,
    curriculum_summary = excluded.curriculum_summary,
    financial_tax_id_kind = excluded.financial_tax_id_kind,
    financial_tax_id_last4 = excluded.financial_tax_id_last4,
    terms_version = excluded.terms_version,
    terms_accepted_at = excluded.terms_accepted_at
  where private.teacher_verifications.status in (
    'draft'::private.teacher_credential_status, 'changes_requested'::private.teacher_credential_status
  );
  if not found then
    raise exception using errcode = 'P0001', message = 'verification_locked_for_review';
  end if;
  insert into private.teacher_verification_audit_log (teacher_id, actor_id, action, to_status)
  select v.teacher_id, v_teacher, 'teacher.dossier_saved', v.status
    from private.teacher_verifications as v where v.teacher_id = v_teacher;
  return query select v.status, v.qualification_kind, v.submitted_at, v.terms_accepted_at
    from private.teacher_verifications v where v.teacher_id = v_teacher;
end;
$$;

create or replace function private.teacher_verification_register_document(
  p_document_kind private.teacher_document_kind,
  p_storage_path text
) returns table (
  document_kind private.teacher_document_kind,
  version smallint,
  status private.teacher_document_status,
  uploaded_at timestamptz
) language plpgsql security definer set search_path = '' as $$
declare
  v_teacher uuid := private.teacher_verification_require_teacher();
  v_object storage.objects;
  v_size bigint;
  v_content_type text;
  v_version smallint;
begin
  perform 1 from private.teacher_verifications as v
   where v.teacher_id = v_teacher and v.status in ('draft', 'changes_requested')
   for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'verification_dossier_required';
  end if;
  if p_storage_path !~ ('^' || v_teacher::text || '/[0-9a-f-]{36}\.(pdf|png|jpe?g)$') then
    raise exception using errcode = '22023', message = 'invalid_document_path';
  end if;
  select o.* into v_object from storage.objects as o
   where o.bucket_id = 'teacher-verification' and o.name = p_storage_path
     and o.owner_id = v_teacher::text;
  if not found then
    raise exception using errcode = 'P0001', message = 'document_not_owned';
  end if;
  v_content_type := lower(coalesce(v_object.metadata ->> 'mimetype', ''));
  if v_content_type not in ('application/pdf', 'image/png', 'image/jpeg') then
    raise exception using errcode = '22023', message = 'invalid_document_content_type';
  end if;
  if coalesce(v_object.metadata ->> 'size', '') !~ '^[0-9]+$' then
    raise exception using errcode = '22023', message = 'invalid_document_size';
  end if;
  v_size := (v_object.metadata ->> 'size')::bigint;
  if v_size < 1 or v_size > 10485760 then
    raise exception using errcode = '22023', message = 'invalid_document_size';
  end if;
  select coalesce(max(d.version), 0)::smallint + 1 into v_version
    from private.teacher_verification_documents d
   where d.teacher_id = v_teacher and d.document_kind = p_document_kind;
  insert into private.teacher_verification_documents (
    teacher_id, document_kind, storage_path, content_type, size_bytes, version
  ) values (v_teacher, p_document_kind, p_storage_path, v_content_type, v_size, v_version)
  on conflict (storage_path) do nothing;
  if not found then
    raise exception using errcode = 'P0001', message = 'document_already_registered';
  end if;
  insert into private.teacher_verification_audit_log (teacher_id, actor_id, action, to_status, detail)
  select v_teacher, v_teacher, 'teacher.document_registered', v.status, p_document_kind::text
    from private.teacher_verifications v where v.teacher_id = v_teacher;
  return query select d.document_kind, d.version, d.status, d.uploaded_at
    from private.teacher_verification_documents d where d.storage_path = p_storage_path;
end;
$$;

create or replace function private.teacher_verification_submit()
returns table (status private.teacher_credential_status, submitted_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare v_teacher uuid := private.teacher_verification_require_teacher(); v_status private.teacher_credential_status;
begin
  select v.status into v_status
    from private.teacher_verifications as v
   where v.teacher_id = v_teacher
   for update;
  if not found then raise exception using errcode = 'P0001', message = 'verification_dossier_required'; end if;
  if v_status not in ('draft', 'changes_requested') then
    raise exception using errcode = 'P0001', message = 'verification_not_submittable';
  end if;
  if not exists (
       select 1 from private.teacher_verification_documents as d
        where d.teacher_id = v_teacher and d.document_kind = 'identity' and d.status <> 'rejected'
     )
     or not exists (
       select 1 from private.teacher_verification_documents as d
        where d.teacher_id = v_teacher and d.document_kind = 'academic_proof' and d.status <> 'rejected'
     ) then
    raise exception using errcode = 'P0001', message = 'verification_documents_required';
  end if;
  update private.teacher_verifications as v set status = 'submitted', submitted_at = now(),
    review_reason = null, reviewed_at = null, reviewer_id = null
   where v.teacher_id = v_teacher;
  update public.teacher_profiles as tp set verification_status = 'pending', verified_at = null,
    is_published = false, published_at = null
   where tp.user_id = v_teacher;
  insert into private.teacher_verification_audit_log (teacher_id, actor_id, action, from_status, to_status)
    values (v_teacher, v_teacher, 'teacher.verification_submitted', v_status, 'submitted');
  return query select v.status, v.submitted_at from private.teacher_verifications v where v.teacher_id=v_teacher;
end;
$$;

create or replace function private.teacher_verification_summary()
returns table (
  status private.teacher_credential_status, qualification_kind private.teacher_qualification_kind,
  institution text, qualification text, submitted_at timestamptz, review_reason text,
  terms_version text, terms_accepted_at timestamptz, documents jsonb
) language sql stable security definer set search_path = '' as $$
  select v.status, v.qualification_kind, v.institution, v.qualification, v.submitted_at,
    v.review_reason, v.terms_version, v.terms_accepted_at,
    coalesce(jsonb_agg(jsonb_build_object('kind', d.document_kind, 'version', d.version,
      'status', d.status, 'uploaded_at', d.uploaded_at) order by d.document_kind, d.version)
      filter (where d.id is not null), '[]'::jsonb)
  from private.teacher_verifications v
  left join private.teacher_verification_documents d on d.teacher_id=v.teacher_id
  where v.teacher_id = private.teacher_verification_claims_sub()
  group by v.teacher_id
$$;

revoke all on function
  private.teacher_verification_claims_sub(),
  private.teacher_verification_require_teacher(),
  private.teacher_verification_upsert(private.teacher_qualification_kind, date, text, text, text, text, text, text, text),
  private.teacher_verification_register_document(private.teacher_document_kind, text),
  private.teacher_verification_submit(),
  private.teacher_verification_summary()
from public, anon, authenticated;

grant execute on function
  private.teacher_verification_upsert(private.teacher_qualification_kind, date, text, text, text, text, text, text, text),
  private.teacher_verification_register_document(private.teacher_document_kind, text),
  private.teacher_verification_submit(),
  private.teacher_verification_summary()
to edusearch_api;

comment on table private.teacher_verifications is
  'Dossiê privado de credenciamento; CPF/CNPJ integral não é duplicado aqui (fica apenas no fluxo de subconta).';

comment on table private.teacher_verification_documents is
  'Metadados de documentos em bucket privado. Objetos iniciam em quarentena e requerem revisão humana.';


-- ==========================================================================================
-- Convergência de 20261126002512_trust_engine_queue_and_decisions.sql
-- ==========================================================================================

do $t$ begin
  if to_regtype('private.trust_job_status') is null then
    create type private.trust_job_status as enum ('pending', 'processing', 'completed', 'failed');
  end if;
end $t$;

do $t$ begin
  if to_regtype('private.trust_evidence_result') is null then
    create type private.trust_evidence_result as enum ('passed', 'failed', 'unavailable', 'inconclusive');
  end if;
end $t$;

do $t$ begin
  if to_regtype('private.trust_evidence_source') is null then
    create type private.trust_evidence_source as enum (
  'self_declared', 'file_analysis', 'internal_registry', 'digital_signature', 'external_registry'
);
  end if;
end $t$;

do $t$ begin
  if to_regtype('private.trust_decision') is null then
    create type private.trust_decision as enum (
  'approved', 'changes_requested', 'pending_external', 'manual_review', 'rejected', 'upheld'
);
  end if;
end $t$;

do $t$ begin
  if to_regtype('private.trust_actor_kind') is null then
    create type private.trust_actor_kind as enum ('service', 'human');
  end if;
end $t$;

do $t$ begin
  if to_regtype('private.trust_contestation_status') is null then
    create type private.trust_contestation_status as enum ('open', 'resolved');
  end if;
end $t$;

alter table private.teacher_verification_documents add column if not exists sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$');

alter table private.teacher_verification_documents add column if not exists detected_content_type text check (
    detected_content_type is null
    or detected_content_type in ('application/pdf', 'image/png', 'image/jpeg')
  );

alter table private.teacher_verification_documents add column if not exists inspection_status text not null default 'pending'
    check (inspection_status in ('pending', 'passed', 'failed'));

alter table private.teacher_verification_documents add column if not exists inspection_code text check (
    inspection_code is null or inspection_code ~ '^[a-z][a-z0-9_.-]{2,80}$'
  );

alter table private.teacher_verification_documents add column if not exists signature_present boolean not null default false;

alter table private.teacher_verification_documents add column if not exists inspected_at timestamptz;

alter table private.teacher_verification_documents add column if not exists reviewed_by_service text check (
    reviewed_by_service is null or reviewed_by_service ~ '^[a-z][a-z0-9_.-]{2,80}$'
  );

alter table private.teacher_verification_documents drop constraint if exists teacher_verification_document_inspection;
alter table private.teacher_verification_documents add constraint teacher_verification_document_inspection check (
    (inspection_status = 'passed') = (sha256 is not null and detected_content_type is not null
                                      and inspected_at is not null)
  );

alter table private.teacher_verification_documents drop constraint if exists teacher_verification_document_review;

alter table private.teacher_verification_documents drop constraint if exists teacher_verification_document_review;
alter table private.teacher_verification_documents add constraint teacher_verification_document_review check (
    (status = 'quarantined' and reviewed_at is null and reviewer_id is null
       and reviewed_by_service is null)
    or (status in ('accepted', 'rejected') and reviewed_at is not null
       and ((reviewer_id is not null) <> (reviewed_by_service is not null)))
  );

create index if not exists teacher_verification_documents_sha_idx
  on private.teacher_verification_documents (sha256) where sha256 is not null;

create table if not exists private.trust_rule_requirements (
  rules_version text not null check (rules_version ~ '^trust-rules-[0-9]{4}\.[0-9]{2}-v[0-9]+$'),
  requirement text not null check (requirement ~ '^[a-z][a-z0-9_.-]{2,80}$'),
  validator text not null,
  allowed_sources private.trust_evidence_source[] not null check (cardinality(allowed_sources) > 0),
  primary key (rules_version, requirement)
);

alter table private.trust_rule_requirements add column if not exists rules_version text not null check (rules_version ~ '^trust-rules-[0-9]{4}\.[0-9]{2}-v[0-9]+$');

alter table private.trust_rule_requirements add column if not exists requirement text not null check (requirement ~ '^[a-z][a-z0-9_.-]{2,80}$');

alter table private.trust_rule_requirements add column if not exists validator text not null;

alter table private.trust_rule_requirements add column if not exists allowed_sources private.trust_evidence_source[] not null check (cardinality(allowed_sources) > 0);

alter table private.trust_rule_requirements enable row level security;

revoke all on table private.trust_rule_requirements from public, anon, authenticated;

insert into private.trust_rule_requirements (rules_version, requirement, validator, allowed_sources) values
  ('trust-rules-2026.11-v1', 'registration.terms_current', 'registration_validator', '{self_declared}'),
  ('trust-rules-2026.11-v1', 'registration.profile_complete', 'registration_validator', '{self_declared}'),
  ('trust-rules-2026.11-v1', 'registration.adult', 'registration_validator', '{self_declared,external_registry}'),
  ('trust-rules-2026.11-v1', 'document.identity_valid', 'document_validator', '{file_analysis}'),
  ('trust-rules-2026.11-v1', 'document.academic_valid', 'document_validator', '{file_analysis}'),
  ('trust-rules-2026.11-v1', 'identity.verified', 'identity_validator', '{external_registry,digital_signature}'),
  ('trust-rules-2026.11-v1', 'academic.issuer_verified', 'academic_validator', '{external_registry,digital_signature}'),
  ('trust-rules-2026.11-v1', 'fraud.no_duplicate_documents', 'fraud_detection_service', '{internal_registry}')
on conflict (rules_version, requirement) do nothing;

create table if not exists private.teacher_verification_jobs (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teacher_profiles(user_id) on delete restrict,
  submitted_at timestamptz not null,
  status private.trust_job_status not null default 'pending',
  attempts smallint not null default 0 check (attempts between 0 and 10),
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  completed_at timestamptz,
  rules_version text,
  error_code text check (error_code is null or error_code ~ '^[a-z][a-z0-9_.-]{2,80}$'),
  created_at timestamptz not null default now(),
  unique (teacher_id, submitted_at)
);

alter table private.teacher_verification_jobs add column if not exists teacher_id uuid not null references public.teacher_profiles(user_id) on delete restrict;

alter table private.teacher_verification_jobs add column if not exists submitted_at timestamptz not null;

alter table private.teacher_verification_jobs add column if not exists status private.trust_job_status not null default 'pending';

alter table private.teacher_verification_jobs add column if not exists attempts smallint not null default 0 check (attempts between 0 and 10);

alter table private.teacher_verification_jobs add column if not exists next_attempt_at timestamptz not null default now();

alter table private.teacher_verification_jobs add column if not exists locked_at timestamptz;

alter table private.teacher_verification_jobs add column if not exists completed_at timestamptz;

alter table private.teacher_verification_jobs add column if not exists rules_version text;

alter table private.teacher_verification_jobs add column if not exists error_code text check (error_code is null or error_code ~ '^[a-z][a-z0-9_.-]{2,80}$');

alter table private.teacher_verification_jobs add column if not exists created_at timestamptz not null default now();

alter table private.teacher_verification_jobs enable row level security;

revoke all on table private.teacher_verification_jobs from public, anon, authenticated;

create index if not exists teacher_verification_jobs_claim_idx
  on private.teacher_verification_jobs (status, next_attempt_at, created_at)
  where status in ('pending', 'processing');

create index if not exists teacher_verification_jobs_teacher_idx
  on private.teacher_verification_jobs (teacher_id, created_at desc);

create table if not exists private.teacher_verification_evidence (
  id bigint generated always as identity primary key,
  job_id uuid not null references private.teacher_verification_jobs(id) on delete restrict,
  validator text not null check (validator in (
    'registration_validator', 'identity_validator', 'document_validator', 'academic_validator',
    'curriculum_analyzer', 'fraud_detection_service'
  )),
  requirement text not null check (requirement ~ '^[a-z][a-z0-9_.-]{2,80}$'),
  mandatory boolean not null,
  result private.trust_evidence_result not null,
  source private.trust_evidence_source not null,
  reason_code text not null check (reason_code ~ '^[a-z][a-z0-9_.-]{2,120}$'),
  details jsonb not null default '{}'::jsonb check (
    jsonb_typeof(details) = 'object' and length(details::text) <= 2000
  ),
  observed_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  unique (job_id, requirement)
);

alter table private.teacher_verification_evidence add column if not exists job_id uuid not null references private.teacher_verification_jobs(id) on delete restrict;

alter table private.teacher_verification_evidence add column if not exists validator text not null check (validator in (
    'registration_validator', 'identity_validator', 'document_validator', 'academic_validator',
    'curriculum_analyzer', 'fraud_detection_service'
  ));

alter table private.teacher_verification_evidence add column if not exists requirement text not null check (requirement ~ '^[a-z][a-z0-9_.-]{2,80}$');

alter table private.teacher_verification_evidence add column if not exists mandatory boolean not null;

alter table private.teacher_verification_evidence add column if not exists result private.trust_evidence_result not null;

alter table private.teacher_verification_evidence add column if not exists source private.trust_evidence_source not null;

alter table private.teacher_verification_evidence add column if not exists reason_code text not null check (reason_code ~ '^[a-z][a-z0-9_.-]{2,120}$');

alter table private.teacher_verification_evidence add column if not exists details jsonb not null default '{}'::jsonb check (
    jsonb_typeof(details) = 'object' and length(details::text) <= 2000
  );

alter table private.teacher_verification_evidence add column if not exists observed_at timestamptz not null;

alter table private.teacher_verification_evidence add column if not exists recorded_at timestamptz not null default now();

alter table private.teacher_verification_evidence enable row level security;

revoke all on table private.teacher_verification_evidence from public, anon, authenticated;

create table if not exists private.teacher_verification_decisions (
  id uuid primary key default gen_random_uuid(),
  job_id uuid unique references private.teacher_verification_jobs(id) on delete restrict,
  teacher_id uuid not null references public.teacher_profiles(user_id) on delete restrict,
  decision private.trust_decision not null,
  rules_version text,
  reasons text[] not null default '{}' check (cardinality(reasons) <= 20),
  actor_kind private.trust_actor_kind not null,
  service_name text check (service_name is null or service_name ~ '^[a-z][a-z0-9_.-]{2,80}$'),
  actor_id uuid references public.profiles(id) on delete restrict,
  justification text check (justification is null or char_length(justification) between 3 and 500),
  decided_at timestamptz not null default now(),
  constraint trust_decision_actor check (
    (actor_kind = 'service' and service_name is not null and actor_id is null
       and job_id is not null and rules_version is not null and decision <> 'rejected')
    or (actor_kind = 'human' and actor_id is not null and service_name is null
       and justification is not null)
  )
);

alter table private.teacher_verification_decisions add column if not exists job_id uuid unique references private.teacher_verification_jobs(id) on delete restrict;

alter table private.teacher_verification_decisions add column if not exists teacher_id uuid not null references public.teacher_profiles(user_id) on delete restrict;

alter table private.teacher_verification_decisions add column if not exists decision private.trust_decision not null;

alter table private.teacher_verification_decisions add column if not exists rules_version text;

alter table private.teacher_verification_decisions add column if not exists reasons text[] not null default '{}' check (cardinality(reasons) <= 20);

alter table private.teacher_verification_decisions add column if not exists actor_kind private.trust_actor_kind not null;

alter table private.teacher_verification_decisions add column if not exists service_name text check (service_name is null or service_name ~ '^[a-z][a-z0-9_.-]{2,80}$');

alter table private.teacher_verification_decisions add column if not exists actor_id uuid references public.profiles(id) on delete restrict;

alter table private.teacher_verification_decisions add column if not exists justification text check (justification is null or char_length(justification) between 3 and 500);

alter table private.teacher_verification_decisions add column if not exists decided_at timestamptz not null default now();

alter table private.teacher_verification_decisions drop constraint if exists trust_decision_actor;
alter table private.teacher_verification_decisions add constraint trust_decision_actor check (
    (actor_kind = 'service' and service_name is not null and actor_id is null
       and job_id is not null and rules_version is not null and decision <> 'rejected')
    or (actor_kind = 'human' and actor_id is not null and service_name is null
       and justification is not null)
  );

alter table private.teacher_verification_decisions enable row level security;

revoke all on table private.teacher_verification_decisions from public, anon, authenticated;

create index if not exists teacher_verification_decisions_teacher_idx
  on private.teacher_verification_decisions (teacher_id, decided_at desc);

create table if not exists private.teacher_verification_contestations (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teacher_profiles(user_id) on delete restrict,
  decision_id uuid not null references private.teacher_verification_decisions(id) on delete restrict,
  reason text not null check (char_length(reason) between 20 and 2000),
  status private.trust_contestation_status not null default 'open',
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolver_id uuid references public.profiles(id) on delete restrict,
  resolution text check (resolution is null or resolution in ('reprocess', 'request_changes', 'reject', 'uphold')),
  resolution_decision_id uuid references private.teacher_verification_decisions(id) on delete restrict,
  constraint trust_contestation_resolution check (
    (status = 'open' and resolved_at is null and resolver_id is null and resolution is null)
    or (status = 'resolved' and resolved_at is not null and resolver_id is not null
       and resolution is not null)
  )
);

alter table private.teacher_verification_contestations add column if not exists teacher_id uuid not null references public.teacher_profiles(user_id) on delete restrict;

alter table private.teacher_verification_contestations add column if not exists decision_id uuid not null references private.teacher_verification_decisions(id) on delete restrict;

alter table private.teacher_verification_contestations add column if not exists reason text not null check (char_length(reason) between 20 and 2000);

alter table private.teacher_verification_contestations add column if not exists status private.trust_contestation_status not null default 'open';

alter table private.teacher_verification_contestations add column if not exists created_at timestamptz not null default now();

alter table private.teacher_verification_contestations add column if not exists resolved_at timestamptz;

alter table private.teacher_verification_contestations add column if not exists resolver_id uuid references public.profiles(id) on delete restrict;

alter table private.teacher_verification_contestations add column if not exists resolution text check (resolution is null or resolution in ('reprocess', 'request_changes', 'reject', 'uphold'));

alter table private.teacher_verification_contestations add column if not exists resolution_decision_id uuid references private.teacher_verification_decisions(id) on delete restrict;

alter table private.teacher_verification_contestations drop constraint if exists trust_contestation_resolution;
alter table private.teacher_verification_contestations add constraint trust_contestation_resolution check (
    (status = 'open' and resolved_at is null and resolver_id is null and resolution is null)
    or (status = 'resolved' and resolved_at is not null and resolver_id is not null
       and resolution is not null)
  );

alter table private.teacher_verification_contestations enable row level security;

revoke all on table private.teacher_verification_contestations from public, anon, authenticated;

create unique index if not exists teacher_verification_one_open_contestation
  on private.teacher_verification_contestations (teacher_id) where status = 'open';

create unique index if not exists teacher_verification_one_contestation_per_decision
  on private.teacher_verification_contestations (decision_id);

alter table private.teacher_verification_audit_log add column if not exists service_name text check (service_name is null or service_name ~ '^[a-z][a-z0-9_.-]{2,80}$');

create or replace function private.teacher_verification_enqueue_trust_job()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'submitted'
     and (old.status is distinct from new.status or old.submitted_at is distinct from new.submitted_at) then
    insert into private.teacher_verification_jobs (teacher_id, submitted_at)
    values (new.teacher_id, new.submitted_at)
    on conflict (teacher_id, submitted_at) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists teacher_verification_enqueue_trust_job on private.teacher_verifications;

create trigger teacher_verification_enqueue_trust_job
  after update of status, submitted_at on private.teacher_verifications
  for each row execute function private.teacher_verification_enqueue_trust_job();

create or replace function private.teacher_verification_notify(
  p_teacher uuid, p_event text, p_template text, p_reason text, p_source uuid
) returns void language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  select p.display_name into v_name from public.profiles as p where p.id = p_teacher;
  perform private.notification_enqueue_for_user(
    p_event, p_source, p_teacher, p_template,
    case when p_reason is null then jsonb_build_object('NOME', coalesce(v_name, 'Professor(a)'))
         else jsonb_build_object('NOME', coalesce(v_name, 'Professor(a)'), 'MOTIVO', p_reason) end,
    p_event || ':' || p_source::text
  );
end;
$$;

create or replace function private.teacher_verification_notify_received()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_job uuid;
begin
  select j.id into v_job from private.teacher_verification_jobs as j
   where j.teacher_id = new.teacher_id and j.submitted_at = new.submitted_at;
  if v_job is not null then
    perform private.teacher_verification_notify(
      new.teacher_id, 'credential.received', 'edusearch-credenciamento-recebido-v1', null, v_job
    );
  end if;
  return new;
end;
$$;

drop trigger if exists teacher_verification_notify_received on private.teacher_verifications;

create trigger teacher_verification_notify_received
  after update of status, submitted_at on private.teacher_verifications
  for each row
  when (new.status = 'submitted'
        and (old.status is distinct from new.status or old.submitted_at is distinct from new.submitted_at))
  execute function private.teacher_verification_notify_received();

create or replace function private.teacher_verification_claim(p_limit integer, p_lease_seconds integer)
returns table (id uuid, teacher_id uuid) language plpgsql security definer set search_path = '' as $$
begin
  update private.teacher_verification_jobs as j
     set status = 'failed', locked_at = null,
         error_code = coalesce(j.error_code, 'attempts_exhausted')
   where j.attempts >= 10
     and (j.status = 'pending'
       or (j.status = 'processing'
           and j.locked_at < now() - make_interval(secs => p_lease_seconds)));

  return query
  with candidates as (
    select j.id as job_id
      from private.teacher_verification_jobs as j
     where j.attempts < 10
       and ((j.status = 'pending' and j.next_attempt_at <= now())
         or (j.status = 'processing'
             and j.locked_at < now() - make_interval(secs => p_lease_seconds)))
     order by j.created_at
     for update skip locked
     limit least(greatest(p_limit, 1), 25)
  ), claimed as (
    update private.teacher_verification_jobs as j
       set status = 'processing', locked_at = now(), attempts = j.attempts + 1
      from candidates as c where j.id = c.job_id
    returning j.id as job_id, j.teacher_id as job_teacher
  ) select c.job_id, c.job_teacher from claimed as c;
end;
$$;

create or replace function private.teacher_verification_job_failed(p_job uuid, p_error_code text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_job private.teacher_verification_jobs; v_code text := p_error_code;
begin
  select j.* into v_job from private.teacher_verification_jobs as j where j.id = p_job for update;
  if not found then return 'unknown_job'; end if;
  if v_job.status <> 'processing' then return 'already_processed'; end if;
  if v_code is null or v_code !~ '^[a-z][a-z0-9_.-]{2,80}$' then
    v_code := 'unexpected_error';
  end if;
  if v_job.attempts >= 10 then
    update private.teacher_verification_jobs as j
       set status = 'failed', locked_at = null, error_code = v_code
     where j.id = p_job;
    return 'failed';
  end if;
  update private.teacher_verification_jobs as j
     set status = 'pending', locked_at = null, error_code = v_code,
         next_attempt_at = now() + make_interval(secs => least(3600, 30 * (2 ^ v_job.attempts)))
   where j.id = p_job;
  return 'retry';
end;
$$;

create or replace function private.teacher_verification_job_context(p_job uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_job private.teacher_verification_jobs; v_result jsonb;
begin
  select j.* into v_job from private.teacher_verification_jobs as j where j.id = p_job;
  if not found or v_job.status <> 'processing' then return null; end if;

  select jsonb_build_object(
    'job_id', v_job.id,
    'teacher_id', v_job.teacher_id,
    'submitted_at', v_job.submitted_at,
    'dossier_current', (v.status = 'submitted' and v.submitted_at = v_job.submitted_at),
    'qualification_kind', v.qualification_kind,
    'institution_present', v.institution is not null,
    'qualification_present', v.qualification is not null,
    'experience_length', coalesce(char_length(v.professional_experience), 0),
    'curriculum_length', coalesce(char_length(v.curriculum_summary), 0),
    'is_adult', v.birth_date is not null and v.birth_date <= current_date - interval '18 years',
    'tax_id_kind', v.financial_tax_id_kind,
    'tax_id_last4_present', v.financial_tax_id_last4 is not null,
    'terms_version', v.terms_version,
    'submissions_last_7_days', (
      select count(*) from private.teacher_verification_jobs as j2
       where j2.teacher_id = v_job.teacher_id and j2.created_at > now() - interval '7 days'
    ),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'kind', d.document_kind, 'version', d.version, 'status', d.status,
        'inspection_status', d.inspection_status, 'inspection_code', d.inspection_code,
        'detected_content_type', d.detected_content_type, 'content_type', d.content_type,
        'size_bytes', d.size_bytes, 'signature_present', d.signature_present,
        'sha256', d.sha256,
        'duplicate_other_teachers', (
          select count(*) from private.teacher_verification_documents as o
           where d.sha256 is not null and o.sha256 = d.sha256 and o.teacher_id <> d.teacher_id
        ),
        'duplicate_own_kinds', (
          select count(*) from private.teacher_verification_documents as o
           where d.sha256 is not null and o.sha256 = d.sha256 and o.teacher_id = d.teacher_id
             and o.document_kind <> d.document_kind and o.status <> 'rejected'
        )
      ) order by d.document_kind)
      from (
        select distinct on (dd.document_kind) dd.*
          from private.teacher_verification_documents as dd
         where dd.teacher_id = v_job.teacher_id and dd.status <> 'rejected'
         order by dd.document_kind, dd.version desc
      ) as d
    ), '[]'::jsonb)
  ) into v_result
  from private.teacher_verifications as v
  where v.teacher_id = v_job.teacher_id;
  return v_result;
end;
$$;

create or replace function private.teacher_verification_record_decision(
  p_job uuid, p_rules_version text, p_evidence jsonb, p_decision private.trust_decision,
  p_reasons text[]
) returns text language plpgsql security definer set search_path = '' as $$
declare
  v_job private.teacher_verification_jobs;
  v_missing integer;
  v_to private.teacher_credential_status;
  v_reason text := coalesce(p_reasons[1], 'verification.no_reason');
  v_decision uuid;
  v_item jsonb;
begin
  select j.* into v_job from private.teacher_verification_jobs as j where j.id = p_job for update;
  if not found then return 'unknown_job'; end if;
  if v_job.status <> 'processing' then return 'already_processed'; end if;
  if not exists (select 1 from private.trust_rule_requirements as r where r.rules_version = p_rules_version) then
    raise exception using errcode = '22023', message = 'trust_rules_version_unknown';
  end if;
  if p_decision not in ('approved', 'changes_requested', 'pending_external', 'manual_review') then
    raise exception using errcode = '22023', message = 'trust_decision_not_automatable';
  end if;
  if jsonb_typeof(p_evidence) <> 'array' or jsonb_array_length(p_evidence) > 50 then
    raise exception using errcode = '22023', message = 'trust_evidence_invalid';
  end if;

  perform 1 from private.teacher_verifications as v
    where v.teacher_id = v_job.teacher_id and v.status = 'submitted'
      and v.submitted_at = v_job.submitted_at
    for update;
  if not found then
    update private.teacher_verification_jobs as j set status = 'completed', completed_at = now(),
      locked_at = null, error_code = 'submission_superseded' where j.id = p_job;
    return 'superseded';
  end if;

  for v_item in select e.value from jsonb_array_elements(p_evidence) as e loop
    insert into private.teacher_verification_evidence (
      job_id, validator, requirement, mandatory, result, source, reason_code, details, observed_at
    ) values (
      p_job, v_item ->> 'validator', v_item ->> 'requirement',
      exists (
        select 1 from private.trust_rule_requirements as r
         where r.rules_version = p_rules_version and r.requirement = v_item ->> 'requirement'
      ),
      (v_item ->> 'result')::private.trust_evidence_result,
      (v_item ->> 'source')::private.trust_evidence_source,
      v_item ->> 'reason_code', coalesce(v_item -> 'details', '{}'::jsonb),
      (v_item ->> 'observed_at')::timestamptz
    ) on conflict (job_id, requirement) do nothing;
  end loop;

  select count(*) into v_missing
    from private.trust_rule_requirements as r
   where r.rules_version = p_rules_version
     and not exists (
       select 1 from private.teacher_verification_evidence as e
        where e.job_id = p_job and e.requirement = r.requirement
          and e.result = 'passed' and e.source = any(r.allowed_sources)
     );
  if p_decision = 'approved' and v_missing > 0 then
    raise exception using errcode = 'P0001', message = 'trust_approval_requirements_unmet';
  end if;

  if p_decision = 'approved' then
    v_to := 'approved';
    update private.teacher_verifications as v
       set status = 'approved', reviewed_at = now(), reviewer_id = null,
           review_reason = 'verification.approved_automatically'
     where v.teacher_id = v_job.teacher_id;
    update private.teacher_verification_documents as d
       set status = 'accepted', reviewed_at = now(), reviewed_by_service = 'trust_engine'
     where d.teacher_id = v_job.teacher_id and d.status = 'quarantined'
       and d.inspection_status = 'passed';
    update public.teacher_profiles as tp
       set verification_status = 'approved', verified_at = now(),
           is_published = true, published_at = now()
     where tp.user_id = v_job.teacher_id;
  elsif p_decision = 'changes_requested' then
    v_to := 'changes_requested';
    update private.teacher_verifications as v
       set status = 'changes_requested', submitted_at = null, review_reason = v_reason
     where v.teacher_id = v_job.teacher_id;
    update private.teacher_verification_documents as d
       set status = 'rejected', reviewed_at = now(), reviewed_by_service = 'trust_engine',
           review_reason = coalesce(d.inspection_code, 'document.inspection_failed')
     where d.teacher_id = v_job.teacher_id and d.status = 'quarantined'
       and d.inspection_status = 'failed';
  elsif p_decision = 'pending_external' then
    v_to := 'pending_external';
    update private.teacher_verifications as v
       set status = 'pending_external', review_reason = v_reason
     where v.teacher_id = v_job.teacher_id;
  else
    v_to := 'under_review';
    update private.teacher_verifications as v
       set status = 'under_review', review_reason = v_reason
     where v.teacher_id = v_job.teacher_id;
  end if;
  if v_to <> 'approved' then
    update public.teacher_profiles as tp
       set verification_status = 'pending', verified_at = null,
           is_published = false, published_at = null
     where tp.user_id = v_job.teacher_id;
  end if;

  insert into private.teacher_verification_decisions (
    job_id, teacher_id, decision, rules_version, reasons, actor_kind, service_name
  ) values (
    p_job, v_job.teacher_id, p_decision, p_rules_version, coalesce(p_reasons, '{}'),
    'service', 'trust_engine'
  ) returning id into v_decision;
  insert into private.teacher_verification_audit_log (
    teacher_id, action, from_status, to_status, detail, service_name
  ) values (
    v_job.teacher_id, 'trust.decision_recorded', 'submitted', v_to,
    p_decision::text || ':' || v_reason, 'trust_engine'
  );
  update private.teacher_verification_jobs as j set status = 'completed', completed_at = now(),
    locked_at = null, error_code = null, rules_version = p_rules_version where j.id = p_job;

  if p_decision = 'approved' then
    perform private.teacher_verification_notify(v_job.teacher_id, 'credential.approved',
      'edusearch-credenciamento-aprovado-v1', null, v_decision);
  elsif p_decision = 'changes_requested' then
    perform private.teacher_verification_notify(v_job.teacher_id, 'credential.changes_requested',
      'edusearch-credenciamento-correcao-v1', v_reason, v_decision);
  end if;
  return v_to::text;
end;
$$;

drop function if exists private.teacher_verification_register_document(private.teacher_document_kind, text);

create or replace function private.teacher_verification_register_document(
  p_document_kind private.teacher_document_kind,
  p_storage_path text,
  p_sha256 text,
  p_detected_content_type text,
  p_inspected_size bigint,
  p_signature_present boolean
) returns table (
  document_kind private.teacher_document_kind,
  version smallint,
  status private.teacher_document_status,
  uploaded_at timestamptz
) language plpgsql security definer set search_path = '' as $$
declare
  v_teacher uuid := private.teacher_verification_require_teacher();
  v_object storage.objects;
  v_size bigint;
  v_content_type text;
  v_version smallint;
begin
  perform 1 from private.teacher_verifications as v
   where v.teacher_id = v_teacher and v.status in ('draft', 'changes_requested')
   for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'verification_dossier_required';
  end if;
  if p_storage_path !~ ('^' || v_teacher::text || '/[0-9a-f-]{36}\.(pdf|png|jpe?g)$') then
    raise exception using errcode = '22023', message = 'invalid_document_path';
  end if;
  select o.* into v_object from storage.objects as o
   where o.bucket_id = 'teacher-verification' and o.name = p_storage_path
     and o.owner_id = v_teacher::text;
  if not found then
    raise exception using errcode = 'P0001', message = 'document_not_owned';
  end if;
  v_content_type := lower(coalesce(v_object.metadata ->> 'mimetype', ''));
  if v_content_type not in ('application/pdf', 'image/png', 'image/jpeg') then
    raise exception using errcode = '22023', message = 'invalid_document_content_type';
  end if;
  if coalesce(v_object.metadata ->> 'size', '') !~ '^[0-9]+$' then
    raise exception using errcode = '22023', message = 'invalid_document_size';
  end if;
  v_size := (v_object.metadata ->> 'size')::bigint;
  if v_size < 1 or v_size > 10485760 then
    raise exception using errcode = '22023', message = 'invalid_document_size';
  end if;
  if p_sha256 is not null then
    if p_sha256 !~ '^[0-9a-f]{64}$' or p_inspected_size is distinct from v_size
       or p_detected_content_type is distinct from v_content_type then
      raise exception using errcode = '22023', message = 'document_content_mismatch';
    end if;
    if exists (
      select 1 from private.teacher_verification_documents as d
       where d.teacher_id = v_teacher and d.sha256 = p_sha256 and d.status <> 'rejected'
    ) then
      raise exception using errcode = 'P0001', message = 'document_already_registered';
    end if;
  end if;
  select coalesce(max(d.version), 0)::smallint + 1 into v_version
    from private.teacher_verification_documents as d
   where d.teacher_id = v_teacher and d.document_kind = p_document_kind;
  insert into private.teacher_verification_documents (
    teacher_id, document_kind, storage_path, content_type, size_bytes, version,
    sha256, detected_content_type, inspection_status, inspection_code, signature_present, inspected_at
  ) values (
    v_teacher, p_document_kind, p_storage_path, v_content_type, v_size, v_version,
    p_sha256, case when p_sha256 is null then null else p_detected_content_type end,
    case when p_sha256 is null then 'pending' else 'passed' end,
    case when p_sha256 is null then 'inspection.unavailable' else 'inspection.content_verified' end,
    coalesce(p_signature_present, false) and p_sha256 is not null,
    case when p_sha256 is null then null else now() end
  )
  on conflict (storage_path) do nothing;
  if not found then
    raise exception using errcode = 'P0001', message = 'document_already_registered';
  end if;
  insert into private.teacher_verification_audit_log (teacher_id, actor_id, action, to_status, detail)
  select v_teacher, v_teacher, 'teacher.document_registered', v.status, p_document_kind::text
    from private.teacher_verifications as v where v.teacher_id = v_teacher;
  return query select d.document_kind, d.version, d.status, d.uploaded_at
    from private.teacher_verification_documents as d where d.storage_path = p_storage_path;
end;
$$;

create or replace function private.teacher_verification_progress()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_teacher uuid := private.teacher_verification_require_teacher(); v_result jsonb;
begin
  select jsonb_build_object(
    'status', v.status,
    'review_reason', v.review_reason,
    'submitted_at', v.submitted_at,
    'decision', (
      select jsonb_build_object('id', dc.id, 'decision', dc.decision, 'reasons', dc.reasons,
        'actor_kind', dc.actor_kind, 'rules_version', dc.rules_version, 'decided_at', dc.decided_at,
        'contestable', dc.decision in ('changes_requested', 'pending_external', 'manual_review', 'rejected')
          and not exists (select 1 from private.teacher_verification_contestations as c2
                           where c2.decision_id = dc.id))
        from private.teacher_verification_decisions as dc
       where dc.teacher_id = v_teacher order by dc.decided_at desc limit 1
    ),
    'evidence', coalesce((
      select jsonb_agg(jsonb_build_object(
        'validator', e.validator, 'requirement', e.requirement, 'mandatory', e.mandatory,
        'result', e.result, 'source', e.source, 'reason_code', e.reason_code,
        'observed_at', e.observed_at) order by e.mandatory desc, e.requirement)
        from private.teacher_verification_evidence as e
       where e.job_id = (
         select j.id from private.teacher_verification_jobs as j
          where j.teacher_id = v_teacher and j.status = 'completed'
          order by j.created_at desc limit 1)
    ), '[]'::jsonb),
    'processing', exists (
      select 1 from private.teacher_verification_jobs as j
       where j.teacher_id = v_teacher and j.status in ('pending', 'processing')
    ),
    'contestation', (
      select jsonb_build_object('status', c.status, 'created_at', c.created_at,
        'resolution', c.resolution, 'resolved_at', c.resolved_at)
        from private.teacher_verification_contestations as c
       where c.teacher_id = v_teacher order by c.created_at desc limit 1
    ),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object('kind', d.document_kind, 'version', d.version,
        'status', d.status, 'inspection_status', d.inspection_status,
        'inspection_code', d.inspection_code, 'review_reason', d.review_reason,
        'uploaded_at', d.uploaded_at) order by d.document_kind, d.version)
        from private.teacher_verification_documents as d where d.teacher_id = v_teacher
    ), '[]'::jsonb)
  ) into v_result
  from private.teacher_verifications as v where v.teacher_id = v_teacher;
  return v_result;
end;
$$;

create or replace function private.teacher_verification_contest(p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_teacher uuid := private.teacher_verification_require_teacher();
  v_status private.teacher_credential_status;
  v_decision uuid;
  v_contestation uuid;
begin
  if p_reason is null or char_length(btrim(p_reason)) not between 20 and 2000 then
    raise exception using errcode = '22023', message = 'contestation_reason_invalid';
  end if;
  select v.status into v_status from private.teacher_verifications as v
   where v.teacher_id = v_teacher for update;
  if not found or v_status not in ('changes_requested', 'pending_external', 'under_review', 'rejected') then
    raise exception using errcode = 'P0001', message = 'contestation_not_allowed';
  end if;
  select dc.id into v_decision from private.teacher_verification_decisions as dc
   where dc.teacher_id = v_teacher
     and dc.decision in ('changes_requested', 'pending_external', 'manual_review', 'rejected')
     and dc.decided_at = (select max(d2.decided_at) from private.teacher_verification_decisions as d2
                           where d2.teacher_id = v_teacher)
   limit 1;
  if v_decision is null
     or exists (select 1 from private.teacher_verification_contestations as c
                 where c.teacher_id = v_teacher and (c.status = 'open' or c.decision_id = v_decision)) then
    raise exception using errcode = 'P0001', message = 'contestation_not_allowed';
  end if;
  insert into private.teacher_verification_contestations (teacher_id, decision_id, reason)
  values (v_teacher, v_decision, btrim(p_reason)) returning id into v_contestation;
  update private.teacher_verifications as v
     set status = 'under_review', submitted_at = coalesce(v.submitted_at, now()),
         review_reason = 'verification.contestation_open'
   where v.teacher_id = v_teacher;
  update public.teacher_profiles as tp
     set verification_status = 'pending', verified_at = null, is_published = false, published_at = null
   where tp.user_id = v_teacher;
  insert into private.teacher_verification_audit_log (teacher_id, actor_id, action, from_status, to_status)
  values (v_teacher, v_teacher, 'teacher.decision_contested', v_status, 'under_review');
  perform private.teacher_verification_notify(v_teacher, 'credential.contest_received',
    'edusearch-credenciamento-contestacao-v1', null, v_contestation);
  return jsonb_build_object('id', v_contestation, 'status', 'open');
end;
$$;

create or replace function private.admin_trust_overview(p_actor uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.admin_has_permission(p_actor, 'teachers.read') then
    raise exception 'admin_forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'counts', jsonb_build_object(
      'processing', (select count(*) from private.teacher_verification_jobs as j where j.status in ('pending', 'processing')),
      'failed_jobs', (select count(*) from private.teacher_verification_jobs as j where j.status = 'failed'),
      'pending_external', (select count(*) from private.teacher_verifications as v where v.status = 'pending_external'),
      'under_review', (select count(*) from private.teacher_verifications as v where v.status = 'under_review'),
      'auto_approved', (select count(*) from private.teacher_verification_decisions as dc
                         where dc.decision = 'approved' and dc.actor_kind = 'service'),
      'pending_documents', (select count(*) from private.teacher_verification_documents as d
                             where d.status = 'quarantined'),
      'open_contestations', (select count(*) from private.teacher_verification_contestations as c where c.status = 'open'),
      'legacy_unpublished', (select count(*) from private.teacher_credential_legacy_review)
    ),
    'jobs', coalesce((select jsonb_agg(x order by x ->> 'created_at' desc) from (
      select jsonb_build_object('id', j.id, 'teacher_id', j.teacher_id, 'teacher_name', p.display_name,
        'status', j.status, 'attempts', j.attempts, 'error_code', j.error_code,
        'created_at', j.created_at, 'completed_at', j.completed_at) as x
        from private.teacher_verification_jobs as j join public.profiles as p on p.id = j.teacher_id
       where j.status in ('pending', 'processing', 'failed')
       order by j.created_at desc limit 50) as q), '[]'::jsonb),
    'decisions', coalesce((select jsonb_agg(x order by x ->> 'decided_at' desc) from (
      select jsonb_build_object('id', dc.id, 'teacher_id', dc.teacher_id, 'teacher_name', p.display_name,
        'decision', dc.decision, 'reasons', dc.reasons, 'actor_kind', dc.actor_kind,
        'rules_version', dc.rules_version, 'decided_at', dc.decided_at) as x
        from private.teacher_verification_decisions as dc join public.profiles as p on p.id = dc.teacher_id
       order by dc.decided_at desc limit 50) as q), '[]'::jsonb),
    'contestations', coalesce((select jsonb_agg(x order by x ->> 'created_at' desc) from (
      select jsonb_build_object('id', c.id, 'teacher_id', c.teacher_id, 'teacher_name', p.display_name,
        'status', c.status, 'reason', c.reason, 'resolution', c.resolution,
        'created_at', c.created_at, 'resolved_at', c.resolved_at) as x
        from private.teacher_verification_contestations as c join public.profiles as p on p.id = c.teacher_id
       order by (c.status = 'open') desc, c.created_at desc limit 50) as q), '[]'::jsonb),
    'validator_failures', coalesce((select jsonb_agg(x) from (
      select jsonb_build_object('validator', e.validator, 'requirement', e.requirement,
        'result', e.result, 'reason_code', e.reason_code, 'occurrences', count(*)) as x
        from private.teacher_verification_evidence as e
       where e.result in ('failed', 'unavailable') and e.recorded_at > now() - interval '30 days'
       group by e.validator, e.requirement, e.result, e.reason_code
       order by count(*) desc limit 30) as q), '[]'::jsonb)
  );
end;
$$;

create or replace function private.admin_trust_teacher(p_actor uuid, p_teacher uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_result jsonb;
begin
  if not private.admin_has_permission(p_actor, 'teachers.read') then
    raise exception 'admin_forbidden' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'teacher_id', v.teacher_id, 'teacher_name', p.display_name, 'status', v.status,
    'qualification_kind', v.qualification_kind, 'institution', v.institution,
    'qualification', v.qualification, 'submitted_at', v.submitted_at,
    'review_reason', v.review_reason,
    'documents', coalesce((select jsonb_agg(jsonb_build_object('kind', d.document_kind,
        'version', d.version, 'status', d.status, 'inspection_status', d.inspection_status,
        'inspection_code', d.inspection_code, 'detected_content_type', d.detected_content_type,
        'size_bytes', d.size_bytes, 'signature_present', d.signature_present,
        'sha256_prefix', left(d.sha256, 12), 'reviewed_by_service', d.reviewed_by_service,
        'uploaded_at', d.uploaded_at) order by d.document_kind, d.version)
      from private.teacher_verification_documents as d where d.teacher_id = v.teacher_id), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'status', j.status,
        'attempts', j.attempts, 'error_code', j.error_code, 'rules_version', j.rules_version,
        'created_at', j.created_at, 'completed_at', j.completed_at,
        'evidence', coalesce((select jsonb_agg(jsonb_build_object('validator', e.validator,
            'requirement', e.requirement, 'mandatory', e.mandatory, 'result', e.result,
            'source', e.source, 'reason_code', e.reason_code, 'details', e.details,
            'observed_at', e.observed_at) order by e.requirement)
          from private.teacher_verification_evidence as e where e.job_id = j.id), '[]'::jsonb))
        order by j.created_at desc)
      from private.teacher_verification_jobs as j where j.teacher_id = v.teacher_id), '[]'::jsonb),
    'decisions', coalesce((select jsonb_agg(jsonb_build_object('id', dc.id, 'decision', dc.decision,
        'reasons', dc.reasons, 'actor_kind', dc.actor_kind, 'service_name', dc.service_name,
        'actor_id', dc.actor_id, 'justification', dc.justification,
        'rules_version', dc.rules_version, 'decided_at', dc.decided_at) order by dc.decided_at desc)
      from private.teacher_verification_decisions as dc where dc.teacher_id = v.teacher_id), '[]'::jsonb),
    'contestations', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'status', c.status,
        'reason', c.reason, 'resolution', c.resolution, 'created_at', c.created_at,
        'resolved_at', c.resolved_at) order by c.created_at desc)
      from private.teacher_verification_contestations as c where c.teacher_id = v.teacher_id), '[]'::jsonb)
  ) into v_result
  from private.teacher_verifications as v join public.profiles as p on p.id = v.teacher_id
  where v.teacher_id = p_teacher;
  if v_result is null then raise exception 'teacher_not_found' using errcode = 'P0002'; end if;
  perform private.admin_audit(p_actor, 'trust.dossier_viewed', 'teacher', p_teacher, null,
    null, null, 'success', null);
  return v_result;
end;
$$;

create or replace function private.admin_trust_resolve_contestation(
  p_actor uuid, p_contestation uuid, p_resolution text, p_justification text, p_request_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_contest private.teacher_verification_contestations;
  v_prev private.trust_decision;
  v_decision uuid;
  v_to private.teacher_credential_status;
begin
  if not private.admin_has_permission(p_actor, 'teachers.reject') then
    raise exception 'admin_forbidden' using errcode = '42501';
  end if;
  if p_justification is null or char_length(btrim(p_justification)) not between 3 and 500 then
    raise exception 'admin_justification_required' using errcode = '22023';
  end if;
  if p_resolution not in ('reprocess', 'request_changes', 'reject', 'uphold') then
    raise exception 'trust_resolution_invalid' using errcode = '22023';
  end if;
  select c.* into v_contest from private.teacher_verification_contestations as c
   where c.id = p_contestation for update;
  if not found then raise exception 'contestation_not_found' using errcode = 'P0002'; end if;
  if v_contest.status <> 'open' then raise exception 'contestation_already_resolved' using errcode = '22023'; end if;
  perform 1 from private.teacher_verifications as v where v.teacher_id = v_contest.teacher_id for update;
  select dc.decision into v_prev from private.teacher_verification_decisions as dc where dc.id = v_contest.decision_id;

  if p_resolution = 'reprocess' then
    v_to := 'submitted';
    update private.teacher_verifications as v
       set status = 'submitted', submitted_at = now(), review_reason = 'verification.reprocess_requested'
     where v.teacher_id = v_contest.teacher_id;
  elsif p_resolution = 'request_changes' then
    v_to := 'changes_requested';
    update private.teacher_verifications as v
       set status = 'changes_requested', submitted_at = null,
           review_reason = 'verification.changes_requested_by_review'
     where v.teacher_id = v_contest.teacher_id;
  elsif p_resolution = 'reject' then
    v_to := 'rejected';
    update private.teacher_verifications as v
       set status = 'rejected', reviewed_at = now(), reviewer_id = p_actor,
           review_reason = 'verification.rejected_after_review'
     where v.teacher_id = v_contest.teacher_id;
    update public.teacher_profiles as tp
       set verification_status = 'rejected', verified_at = null, is_published = false, published_at = null
     where tp.user_id = v_contest.teacher_id;
  else
    v_to := case v_prev when 'changes_requested' then 'changes_requested'
                        when 'pending_external' then 'pending_external'
                        when 'rejected' then 'rejected'
                        else 'under_review' end;
    update private.teacher_verifications as v
       set status = v_to,
           submitted_at = case when v_to = 'changes_requested' then null else v.submitted_at end,
           review_reason = 'verification.decision_upheld'
     where v.teacher_id = v_contest.teacher_id;
  end if;

  if p_resolution <> 'reprocess' then
    insert into private.teacher_verification_decisions (
      teacher_id, decision, reasons, actor_kind, actor_id, justification
    ) values (
      v_contest.teacher_id,
      case p_resolution when 'request_changes' then 'changes_requested'::private.trust_decision
                        when 'reject' then 'rejected'::private.trust_decision
                        else 'upheld'::private.trust_decision end,
      array['verification.human_review'], 'human', p_actor, btrim(p_justification)
    ) returning id into v_decision;
  end if;
  update private.teacher_verification_contestations as c
     set status = 'resolved', resolved_at = now(), resolver_id = p_actor,
         resolution = p_resolution, resolution_decision_id = v_decision
   where c.id = p_contestation;
  insert into private.teacher_verification_audit_log (teacher_id, actor_id, action, from_status, to_status, detail)
  values (v_contest.teacher_id, p_actor, 'admin.contestation_resolved', 'under_review', v_to, p_resolution);
  perform private.admin_audit(p_actor, 'trust.contestation_resolved', 'teacher', v_contest.teacher_id,
    btrim(p_justification), jsonb_build_object('status', 'under_review'),
    jsonb_build_object('status', v_to, 'resolution', p_resolution), 'success', p_request_id);
  if p_resolution = 'reject' then
    perform private.teacher_verification_notify(v_contest.teacher_id, 'credential.rejected',
      'edusearch-credenciamento-nao-aprovado-v1', 'verification.rejected_after_review', v_decision);
  elsif p_resolution = 'request_changes' then
    perform private.teacher_verification_notify(v_contest.teacher_id, 'credential.changes_requested',
      'edusearch-credenciamento-correcao-v1', 'verification.changes_requested_by_review', v_decision);
  end if;
  return jsonb_build_object('status', v_to, 'resolution', p_resolution);
end;
$$;

create or replace function private.admin_trust_reprocess(
  p_actor uuid, p_teacher uuid, p_justification text, p_request_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_status private.teacher_credential_status;
begin
  if not private.admin_has_permission(p_actor, 'teachers.reject') then
    raise exception 'admin_forbidden' using errcode = '42501';
  end if;
  if p_justification is null or char_length(btrim(p_justification)) not between 3 and 500 then
    raise exception 'admin_justification_required' using errcode = '22023';
  end if;
  select v.status into v_status from private.teacher_verifications as v
   where v.teacher_id = p_teacher for update;
  if not found then raise exception 'teacher_not_found' using errcode = 'P0002'; end if;
  if not (v_status = 'pending_external'
          or (v_status = 'submitted' and not exists (
                select 1 from private.teacher_verification_jobs as j
                 where j.teacher_id = p_teacher and j.status in ('pending', 'processing')))) then
    raise exception 'trust_reprocess_not_allowed' using errcode = '22023';
  end if;
  update private.teacher_verifications as v
     set status = 'submitted', submitted_at = now(), review_reason = 'verification.reprocess_requested'
   where v.teacher_id = p_teacher;
  insert into private.teacher_verification_audit_log (teacher_id, actor_id, action, from_status, to_status)
  values (p_teacher, p_actor, 'admin.reprocess_requested', v_status, 'submitted');
  perform private.admin_audit(p_actor, 'trust.reprocess_requested', 'teacher', p_teacher,
    btrim(p_justification), jsonb_build_object('status', v_status),
    jsonb_build_object('status', 'submitted'), 'success', p_request_id);
  return jsonb_build_object('status', 'submitted');
end;
$$;

revoke all on function
  private.teacher_verification_enqueue_trust_job(),
  private.teacher_verification_notify(uuid, text, text, text, uuid),
  private.teacher_verification_notify_received(),
  private.teacher_verification_claim(integer, integer),
  private.teacher_verification_job_failed(uuid, text),
  private.teacher_verification_job_context(uuid),
  private.teacher_verification_record_decision(uuid, text, jsonb, private.trust_decision, text[]),
  private.teacher_verification_register_document(private.teacher_document_kind, text, text, text, bigint, boolean),
  private.teacher_verification_progress(),
  private.teacher_verification_contest(text),
  private.admin_trust_overview(uuid),
  private.admin_trust_teacher(uuid, uuid),
  private.admin_trust_resolve_contestation(uuid, uuid, text, text, uuid),
  private.admin_trust_reprocess(uuid, uuid, text, uuid)
from public, anon, authenticated;

grant execute on function
  private.teacher_verification_claim(integer, integer),
  private.teacher_verification_job_failed(uuid, text),
  private.teacher_verification_job_context(uuid),
  private.teacher_verification_record_decision(uuid, text, jsonb, private.trust_decision, text[]),
  private.teacher_verification_register_document(private.teacher_document_kind, text, text, text, bigint, boolean),
  private.teacher_verification_progress(),
  private.teacher_verification_contest(text),
  private.admin_trust_overview(uuid),
  private.admin_trust_teacher(uuid, uuid),
  private.admin_trust_resolve_contestation(uuid, uuid, text, text, uuid),
  private.admin_trust_reprocess(uuid, uuid, text, uuid)
to edusearch_api;

comment on table private.teacher_verification_jobs is
  'Fila do Trust Engine (uma linha por submissão), com lease, retry e versão de regras.';

comment on table private.teacher_verification_decisions is
  'Histórico de decisões. Serviço nunca rejeita; humano nunca aprova. Aprovação exige regras atendidas.';


-- ==========================================================================================
-- Convergência de 20261126003000_trust_verified_teacher_eligibility.sql
-- ==========================================================================================

create table if not exists private.teacher_credential_legacy_review (
  teacher_id uuid primary key references public.teacher_profiles(user_id) on delete restrict,
  previous_verification_status public.teacher_verification_status not null,
  previous_verified_at timestamptz,
  previous_is_published boolean not null,
  previous_published_at timestamptz,
  migrated_at timestamptz not null default now(),
  policy text not null default 'trust-engine-v1.requires-credentialing'
);

alter table private.teacher_credential_legacy_review add column if not exists previous_verification_status public.teacher_verification_status not null;

alter table private.teacher_credential_legacy_review add column if not exists previous_verified_at timestamptz;

alter table private.teacher_credential_legacy_review add column if not exists previous_is_published boolean not null;

alter table private.teacher_credential_legacy_review add column if not exists previous_published_at timestamptz;

alter table private.teacher_credential_legacy_review add column if not exists migrated_at timestamptz not null default now();

alter table private.teacher_credential_legacy_review add column if not exists policy text not null default 'trust-engine-v1.requires-credentialing';

alter table private.teacher_credential_legacy_review enable row level security;

revoke all on table private.teacher_credential_legacy_review from public, anon, authenticated;

insert into private.teacher_credential_legacy_review (
  teacher_id, previous_verification_status, previous_verified_at, previous_is_published,
  previous_published_at
)
select tp.user_id, tp.verification_status, tp.verified_at, tp.is_published, tp.published_at
  from public.teacher_profiles as tp
 where (tp.verification_status = 'approved' or tp.is_published)
   and not exists (
     select 1 from private.teacher_verifications as v
      where v.teacher_id = tp.user_id and v.status = 'approved'
   )
on conflict (teacher_id) do nothing;

update public.teacher_profiles as tp
   set verification_status = 'pending', verified_at = null, is_published = false, published_at = null
 where tp.user_id in (select l.teacher_id from private.teacher_credential_legacy_review as l)
   and not exists (select 1 from private.teacher_verifications as v
                    where v.teacher_id = tp.user_id and v.status = 'approved');

create or replace function private.teacher_profile_requires_credential()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.verification_status = 'approved' or new.is_published)
     and not exists (
       select 1 from private.teacher_verifications as v
        where v.teacher_id = new.user_id and v.status = 'approved'
     ) then
    raise exception using errcode = 'P0001', message = 'teacher_credential_required';
  end if;
  return new;
end;
$$;

drop trigger if exists teacher_profiles_require_credential on public.teacher_profiles;

create trigger teacher_profiles_require_credential
  before insert or update on public.teacher_profiles
  for each row execute function private.teacher_profile_requires_credential();

create or replace function private.admin_transition_teacher(
  p_actor uuid, p_teacher uuid, p_action text, p_justification text, p_request_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_permission text;
  v_verification public.teacher_verification_status;
  v_account public.profile_status;
begin
  if p_justification is null or length(trim(p_justification)) < 3 then
    raise exception 'admin_justification_required' using errcode='22023';
  end if;
  v_permission := case p_action
    when 'approve' then 'teachers.approve'
    when 'reject' then 'teachers.reject'
    when 'suspend' then 'teachers.suspend'
    when 'reactivate' then 'teachers.suspend'
    else null
  end;
  if v_permission is null or not private.admin_has_permission(p_actor, v_permission) then
    raise exception 'admin_forbidden' using errcode='42501';
  end if;

  select tp.verification_status, p.status,
    jsonb_build_object('verification_status', tp.verification_status::text,
      'is_published', tp.is_published, 'account_status', p.status::text)
    into v_verification, v_account, v_before
  from public.teacher_profiles as tp
  join public.profiles as p on p.id = tp.user_id
  where tp.user_id = p_teacher
  for update of tp, p;
  if v_before is null then raise exception 'teacher_not_found' using errcode='P0002'; end if;

  if p_action = 'approve' then
    if not exists (select 1 from private.teacher_verifications as v
                    where v.teacher_id = p_teacher and v.status = 'approved') then
      raise exception 'trust_credential_required' using errcode='22023';
    end if;
    if v_verification <> 'pending' then raise exception 'teacher_transition_invalid' using errcode='22023'; end if;
    update public.teacher_profiles as tp
      set verification_status='approved', verified_at=now(), is_published=true, published_at=now()
      where tp.user_id=p_teacher;
  elsif p_action='reject' then
    if v_verification <> 'pending' then raise exception 'teacher_transition_invalid' using errcode='22023'; end if;
    update public.teacher_profiles as tp
      set verification_status='rejected', verified_at=null, is_published=false, published_at=null
      where tp.user_id=p_teacher;
  elsif p_action='suspend' then
    if v_account <> 'active' then raise exception 'teacher_transition_invalid' using errcode='22023'; end if;
    update public.profiles as p set status='suspended' where p.id=p_teacher;
  else
    if v_account <> 'suspended' then raise exception 'teacher_transition_invalid' using errcode='22023'; end if;
    update public.profiles as p set status='active' where p.id=p_teacher;
  end if;

  select jsonb_build_object('verification_status', tp.verification_status::text,
    'is_published', tp.is_published, 'account_status', p.status::text)
    into v_after
  from public.teacher_profiles as tp join public.profiles as p on p.id = tp.user_id
  where tp.user_id = p_teacher;
  perform private.admin_audit(p_actor, 'teachers.' || p_action, 'teacher', p_teacher,
    p_justification, v_before, v_after, 'success', p_request_id);
  return v_after;
end $$;

revoke all on function private.teacher_profile_requires_credential() from public, anon, authenticated;

comment on table private.teacher_credential_legacy_review is
  'Professores aprovados antes do Trust Engine, despublicados para novas reservas; estado anterior preservado.';

-- ==========================================================================================
-- Mapeamento explícito de estados legados
-- ==========================================================================================
do $map$
declare
  r record;
begin
  -- Credenciamento aprovado SEM decisão automática final com evidências: nenhuma aprovação legada
  -- é aceita como comprovada. Volta para revisão humana e o perfil sai da vitrine (mesma política
  -- de legado da 003000: estado anterior preservado em teacher_credential_legacy_review).
  for r in
    select v.teacher_id, v.submitted_at from private.teacher_verifications as v
     where v.status = 'approved'
       and not exists (
         select 1 from private.teacher_verification_decisions as d
          where d.teacher_id = v.teacher_id and d.decision = 'approved' and d.actor_kind = 'service'
            and d.decided_at >= v.submitted_at)
  loop
    update private.teacher_verifications as v set status = 'under_review' where v.teacher_id = r.teacher_id;
    insert into private.teacher_verification_audit_log (teacher_id, actor_id, action, from_status, to_status, detail, service_name)
    values (r.teacher_id, null, 'trust.schema_reconciled', 'approved', 'under_review',
            'aprovação legada sem evidência final: revisão humana', 'trust-schema-reconciliation');
    insert into private.teacher_credential_legacy_review (
      teacher_id, previous_verification_status, previous_verified_at, previous_is_published, previous_published_at, policy)
    select tp.user_id, tp.verification_status, tp.verified_at, tp.is_published, tp.published_at,
           'trust-schema-reconciliation.legacy-approval'
      from public.teacher_profiles as tp where tp.user_id = r.teacher_id
    on conflict (teacher_id) do nothing;
    update public.teacher_profiles as tp
       set verification_status = 'pending', verified_at = null, is_published = false, published_at = null
     where tp.user_id = r.teacher_id and (tp.verification_status = 'approved' or tp.is_published);
    insert into private.trust_schema_reconciliation_log (step, object_name, detail)
    values ('map_legacy_approval', r.teacher_id::text, jsonb_build_object('from', 'approved', 'to', 'under_review'));
  end loop;

  -- Dossiês enviados sem job na fila final: entram na fila (o motor decide; sem provedor oficial,
  -- o resultado é pending_external — nunca aprovação).
  for r in
    insert into private.teacher_verification_jobs (teacher_id, submitted_at)
    select v.teacher_id, v.submitted_at from private.teacher_verifications as v
     where v.status = 'submitted' and v.submitted_at is not null
    on conflict (teacher_id, submitted_at) do nothing
    returning teacher_id
  loop
    insert into private.trust_schema_reconciliation_log (step, object_name, detail)
    values ('enqueue_submitted', r.teacher_id::text, '{}'::jsonb);
  end loop;
end
$map$;

-- ==========================================================================================
-- Verificação final (fail-closed): o schema precisa coincidir com o manifesto da main
-- ==========================================================================================
do $verify$
declare
  r record;
  v_labels text[];
  v_missing text[];
  v_cons text[];
  v_problems text[] := '{}';
begin
  for r in select * from (values
    ('private.teacher_credential_status', array['draft', 'submitted', 'pending_external', 'under_review', 'changes_requested', 'approved', 'rejected', 'suspended']),
    ('private.teacher_qualification_kind', array['graduated', 'specialist', 'university_student', 'tutor']),
    ('private.teacher_document_kind', array['identity', 'academic_proof', 'curriculum']),
    ('private.teacher_document_status', array['quarantined', 'accepted', 'rejected']),
    ('private.trust_job_status', array['pending', 'processing', 'completed', 'failed']),
    ('private.trust_evidence_result', array['passed', 'failed', 'unavailable', 'inconclusive']),
    ('private.trust_evidence_source', array['self_declared', 'file_analysis', 'internal_registry', 'digital_signature', 'external_registry']),
    ('private.trust_decision', array['approved', 'changes_requested', 'pending_external', 'manual_review', 'rejected', 'upheld']),
    ('private.trust_actor_kind', array['service', 'human']),
    ('private.trust_contestation_status', array['open', 'resolved'])
  ) as t(type_name, labels)
  loop
    select array_agg(e.enumlabel::text order by e.enumsortorder) into v_labels
      from pg_enum e where e.enumtypid = to_regtype(r.type_name);
    if r.type_name = 'private.teacher_credential_status' then
      if v_labels is null or not (r.labels <@ v_labels and v_labels <@ r.labels) then
        v_problems := v_problems || format('tipo %s: %s', r.type_name, v_labels);
      end if;
    elsif v_labels is distinct from r.labels then
      v_problems := v_problems || format('tipo %s: %s', r.type_name, v_labels);
    end if;
  end loop;

  for r in select * from (values
    ('private.teacher_verifications', array['teacher_id uuid', 'status private.teacher_credential_status', 'qualification_kind private.teacher_qualification_kind', 'birth_date date', 'institution text', 'qualification text', 'professional_experience text', 'curriculum_summary text', 'financial_tax_id_kind text', 'financial_tax_id_last4 text', 'terms_version text', 'terms_accepted_at timestamp with time zone', 'submitted_at timestamp with time zone', 'reviewed_at timestamp with time zone', 'reviewer_id uuid', 'review_reason text', 'created_at timestamp with time zone', 'updated_at timestamp with time zone'], array['teacher_verification_adult', 'teacher_verification_institution_len', 'teacher_verification_qualification_len', 'teacher_verification_experience_len', 'teacher_verification_curriculum_len', 'teacher_verification_terms_len', 'teacher_verification_terms_consistent', 'teacher_verification_submitted_consistent']::text[]),
    ('private.teacher_verification_documents', array['id uuid', 'teacher_id uuid', 'document_kind private.teacher_document_kind', 'storage_path text', 'content_type text', 'size_bytes bigint', 'version smallint', 'status private.teacher_document_status', 'uploaded_at timestamp with time zone', 'reviewed_at timestamp with time zone', 'reviewer_id uuid', 'review_reason text', 'sha256 text', 'detected_content_type text', 'inspection_status text', 'inspection_code text', 'signature_present boolean', 'inspected_at timestamp with time zone', 'reviewed_by_service text'], array['teacher_verification_document_path', 'teacher_verification_document_review', 'teacher_verification_document_inspection', 'teacher_verification_document_review']::text[]),
    ('private.teacher_verification_audit_log', array['id bigint', 'teacher_id uuid', 'actor_id uuid', 'action text', 'from_status private.teacher_credential_status', 'to_status private.teacher_credential_status', 'detail text', 'occurred_at timestamp with time zone', 'service_name text'], array[]::text[]),
    ('private.trust_rule_requirements', array['rules_version text', 'requirement text', 'validator text', 'allowed_sources private.trust_evidence_source[]'], array[]::text[]),
    ('private.teacher_verification_jobs', array['id uuid', 'teacher_id uuid', 'submitted_at timestamp with time zone', 'status private.trust_job_status', 'attempts smallint', 'next_attempt_at timestamp with time zone', 'locked_at timestamp with time zone', 'completed_at timestamp with time zone', 'rules_version text', 'error_code text', 'created_at timestamp with time zone'], array[]::text[]),
    ('private.teacher_verification_evidence', array['id bigint', 'job_id uuid', 'validator text', 'requirement text', 'mandatory boolean', 'result private.trust_evidence_result', 'source private.trust_evidence_source', 'reason_code text', 'details jsonb', 'observed_at timestamp with time zone', 'recorded_at timestamp with time zone'], array[]::text[]),
    ('private.teacher_verification_decisions', array['id uuid', 'job_id uuid', 'teacher_id uuid', 'decision private.trust_decision', 'rules_version text', 'reasons text[]', 'actor_kind private.trust_actor_kind', 'service_name text', 'actor_id uuid', 'justification text', 'decided_at timestamp with time zone'], array['trust_decision_actor']::text[]),
    ('private.teacher_verification_contestations', array['id uuid', 'teacher_id uuid', 'decision_id uuid', 'reason text', 'status private.trust_contestation_status', 'created_at timestamp with time zone', 'resolved_at timestamp with time zone', 'resolver_id uuid', 'resolution text', 'resolution_decision_id uuid'], array['trust_contestation_resolution']::text[]),
    ('private.teacher_credential_legacy_review', array['teacher_id uuid', 'previous_verification_status public.teacher_verification_status', 'previous_verified_at timestamp with time zone', 'previous_is_published boolean', 'previous_published_at timestamp with time zone', 'migrated_at timestamp with time zone', 'policy text'], array[]::text[])
  ) as t(table_name, expected, constraints)
  loop
    if to_regclass(r.table_name) is null then
      v_problems := v_problems || format('tabela ausente %s', r.table_name);
      continue;
    end if;
    select array_agg(e) into v_missing from unnest(r.expected) as e
     where not exists (select 1 from pg_attribute a
                        where a.attrelid = to_regclass(r.table_name) and a.attnum > 0 and not a.attisdropped
                          and a.attname = split_part(e, ' ', 1)
                          and a.atttypid = to_regtype(substr(e, strpos(e, ' ') + 1)));
    if v_missing is not null then
      v_problems := v_problems || format('%s colunas divergentes: %s', r.table_name, v_missing);
    end if;
    select array_agg(c.conname::text) into v_cons from pg_constraint c where c.conrelid = to_regclass(r.table_name);
    select array_agg(x) into v_missing from unnest(r.constraints) as x where not (x = any (coalesce(v_cons, '{}')));
    if v_missing is not null then
      v_problems := v_problems || format('%s constraints ausentes: %s', r.table_name, v_missing);
    end if;
    if not (select c.relrowsecurity from pg_class c where c.oid = to_regclass(r.table_name)) then
      v_problems := v_problems || format('%s sem RLS', r.table_name);
    end if;
  end loop;

  for r in select * from (values
    ('private.teacher_verifications', 'teacher_verifications_set_updated_at'),
    ('private.teacher_verifications', 'teacher_verification_enqueue_trust_job'),
    ('private.teacher_verifications', 'teacher_verification_notify_received'),
    ('public.teacher_profiles', 'teacher_profiles_require_credential')
  ) as t(table_name, trigger_name)
  loop
    if not exists (select 1 from pg_trigger tg where tg.tgrelid = to_regclass(r.table_name) and tg.tgname = r.trigger_name) then
      v_problems := v_problems || format('gatilho ausente %s.%s', r.table_name, r.trigger_name);
    end if;
  end loop;

  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'private'
                and (p.proname like 'trust\_%' or p.proname like 'teacher\_verification\_%'
                     or p.proname like 'admin\_trust\_%' or p.proname = 'teacher_profile_requires_credential')
                and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) then
    v_problems := v_problems || 'função privada do Trust Engine executável por anon/authenticated'::text;
  end if;

  if to_regprocedure('private.teacher_verification_register_document(private.teacher_document_kind, text, text, text, bigint, boolean)') is null then
    v_problems := v_problems || 'register_document v2 ausente'::text;
  end if;
  if (select count(*) from private.trust_rule_requirements where rules_version = 'trust-rules-2026.11-v1') <> 8 then
    v_problems := v_problems || 'regras trust-rules-2026.11-v1 incompletas'::text;
  end if;

  if cardinality(v_problems) > 0 then
    raise exception 'trust_reconciliation: schema não convergiu: %', array_to_string(v_problems, ' | ');
  end if;
  insert into private.trust_schema_reconciliation_log (step, object_name, detail)
  values ('verified', 'trust_engine', jsonb_build_object('manifest', 'main@20261126003000'));
end
$verify$;
