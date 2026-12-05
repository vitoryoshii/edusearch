-- =============================================================================================
-- Trust Engine V2 — revisão humana auditável como fonte legítima de verificação
-- =============================================================================================
-- Depende de: 20261128093000 (reconciliação do Trust Engine), 20261201100000 (gatilho de
-- elegibilidade comercial), 20261202090100 (admin_has_permission com o catálogo) e
-- 20261202100000 (leituras do Admin V2.1). Ordem de deploy: as migrations pendentes do Admin V2.1
-- primeiro, depois esta. Nunca aplicar automaticamente em produção. Reversão:
-- supabase/rollback/20261205_trust_v2_human_review_down.sql (compensatória, revisada à mão).
--
-- Princípios:
-- * Aditiva. Não altera enums, tabelas nem funções recriadas pela reconciliação 20261128093000
--   (a reexecução dela continua idempotente). Só ACRESCENTA tabelas e funções e redefine
--   private.admin_has_permission (nova permissão teachers.verify).
-- * O motor automático continua igual: sem provedor oficial ele termina em pending_external.
-- * Revisão humana não é atalho: cada requisito de identidade e formação exige um registro
--   individual, ligado ao ciclo de envio, ao documento, à versão e ao hash conferidos, com método
--   permitido, conferências obrigatórias e justificativa. A aprovação recalcula TODOS os requisitos
--   da política (automáticos + humanos) e falha se faltar qualquer um.
-- * Enviar documento não é prova: exame documental sozinho não comprova formação; a formação
--   exige registro público oficial, confirmação da instituição ou certificado digital verificável.
-- * Histórico imutável (append-only), concorrência resolvida por FOR UPDATE na linha do dossiê.
-- =============================================================================================

-- ---------------------------------------------------------------------------------------------
-- Política de revisão humana (versão própria; as regras automáticas v1 seguem intactas)
-- ---------------------------------------------------------------------------------------------
create table private.trust_human_review_rules (
  policy_version text not null check (policy_version ~ '^trust-human-review-[0-9]{4}\.[0-9]{2}-v[0-9]+$'),
  requirement text not null,
  document_kind private.teacher_document_kind not null,
  allowed_methods text[] not null check (cardinality(allowed_methods) > 0),
  required_checks text[] not null check (cardinality(required_checks) > 0),
  primary key (policy_version, requirement)
);
alter table private.trust_human_review_rules enable row level security;
revoke all on table private.trust_human_review_rules from public, anon, authenticated;

insert into private.trust_human_review_rules
  (policy_version, requirement, document_kind, allowed_methods, required_checks) values
  ('trust-human-review-2026.12-v1', 'identity.verified', 'identity',
   array['document_examination', 'official_public_registry', 'digital_certificate'],
   array['name_matches_profile', 'document_authentic_features', 'document_valid', 'no_tampering_signs']),
  ('trust-human-review-2026.12-v1', 'academic.issuer_verified', 'academic_proof',
   array['official_public_registry', 'institution_confirmation', 'digital_certificate'],
   array['holder_matches_identity', 'institution_recognized', 'qualification_matches_declaration',
         'source_confirms_record']);

-- Configuração operacional (linha única). Dupla checagem desligada por padrão para não travar
-- uma operação com um único revisor; ligar assim que houver dois revisores habilitados.
create table private.trust_review_policy (
  id boolean primary key default true check (id),
  policy_version text not null default 'trust-human-review-2026.12-v1',
  require_distinct_approver boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table private.trust_review_policy enable row level security;
revoke all on table private.trust_review_policy from public, anon, authenticated;
insert into private.trust_review_policy (id) values (true);

-- ---------------------------------------------------------------------------------------------
-- Registros de revisão humana (append-only)
-- ---------------------------------------------------------------------------------------------
create table private.teacher_verification_human_reviews (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles (id) on delete restrict,
  -- Ciclo de envio: um reenvio muda submitted_at e invalida as revisões anteriores.
  submitted_at timestamptz not null,
  policy_version text not null,
  requirement text not null,
  method text not null check (method in ('document_examination', 'official_public_registry',
                                         'institution_confirmation', 'digital_certificate')),
  document_id uuid not null references private.teacher_verification_documents (id) on delete restrict,
  document_version smallint not null,
  document_sha256 text not null check (document_sha256 ~ '^[0-9a-f]{64}$'),
  result text not null check (result in ('passed', 'failed', 'inconclusive')),
  checks text[] not null default '{}',
  -- Referência verificável (protocolo, URL do registro, identificador do certificado). Nunca CPF,
  -- RG ou número completo de documento: a checagem abaixo rejeita sequências de 9+ dígitos.
  reference text check (reference is null or (char_length(reference) between 3 and 300
                        and reference !~ '[0-9][0-9.\-/ ]{7,}[0-9]')),
  justification text not null check (char_length(justification) between 20 and 500),
  reviewer_id uuid not null references public.profiles (id) on delete restrict,
  recorded_at timestamptz not null default now(),
  constraint human_review_not_self check (reviewer_id <> teacher_id),
  constraint human_review_rule_fk foreign key (policy_version, requirement)
    references private.trust_human_review_rules (policy_version, requirement)
);
alter table private.teacher_verification_human_reviews enable row level security;
revoke all on table private.teacher_verification_human_reviews from public, anon, authenticated;
create index teacher_verification_human_reviews_cycle
  on private.teacher_verification_human_reviews (teacher_id, submitted_at, requirement, recorded_at desc);
create index teacher_verification_human_reviews_document
  on private.teacher_verification_human_reviews (document_id);
create index teacher_verification_human_reviews_reviewer
  on private.teacher_verification_human_reviews (reviewer_id);

create function private.trust_append_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'trust_history_immutable' using errcode = 'P0001',
    detail = 'Registros de revisão e acesso a documentos não podem ser alterados nem apagados.';
end;
$$;
revoke all on function private.trust_append_only() from public, anon, authenticated;

create trigger teacher_verification_human_reviews_immutable
  before update or delete on private.teacher_verification_human_reviews
  for each row execute function private.trust_append_only();
create trigger teacher_verification_human_reviews_no_truncate
  before truncate on private.teacher_verification_human_reviews
  for each statement execute function private.trust_append_only();

-- A decisão humana final referencia a revisão que a sustentou (vínculo auditável).
create table private.teacher_verification_decision_basis (
  decision_id uuid not null references private.teacher_verification_decisions (id) on delete restrict,
  requirement text not null,
  human_review_id uuid references private.teacher_verification_human_reviews (id) on delete restrict,
  evidence_id bigint references private.teacher_verification_evidence (id) on delete restrict,
  primary key (decision_id, requirement),
  constraint decision_basis_one_source check ((human_review_id is null) <> (evidence_id is null))
);
alter table private.teacher_verification_decision_basis enable row level security;
revoke all on table private.teacher_verification_decision_basis from public, anon, authenticated;
create index teacher_verification_decision_basis_review
  on private.teacher_verification_decision_basis (human_review_id);
create index teacher_verification_decision_basis_evidence
  on private.teacher_verification_decision_basis (evidence_id);
create trigger teacher_verification_decision_basis_immutable
  before update or delete on private.teacher_verification_decision_basis
  for each row execute function private.trust_append_only();
create trigger teacher_verification_decision_basis_no_truncate
  before truncate on private.teacher_verification_decision_basis
  for each statement execute function private.trust_append_only();

-- ---------------------------------------------------------------------------------------------
-- Acesso de revisores a documentos: concessão curta, auditada, por documento
-- ---------------------------------------------------------------------------------------------
create table private.teacher_document_access_grants (
  id bigint generated always as identity primary key,
  actor_id uuid not null references public.profiles (id) on delete restrict,
  document_id uuid not null references private.teacher_verification_documents (id) on delete restrict,
  storage_path text not null,
  request_id uuid,
  granted_at timestamptz not null default now(),
  expires_at timestamptz not null,
  constraint document_access_grant_window check (expires_at > granted_at
                                                 and expires_at <= granted_at + interval '5 minutes')
);
alter table private.teacher_document_access_grants enable row level security;
revoke all on table private.teacher_document_access_grants from public, anon, authenticated;
create index teacher_document_access_grants_lookup
  on private.teacher_document_access_grants (storage_path, actor_id, expires_at desc);
create index teacher_document_access_grants_document
  on private.teacher_document_access_grants (document_id, actor_id);
create trigger teacher_document_access_grants_immutable
  before update or delete on private.teacher_document_access_grants
  for each row execute function private.trust_append_only();
create trigger teacher_document_access_grants_no_truncate
  before truncate on private.teacher_document_access_grants
  for each statement execute function private.trust_append_only();

-- Esquema mínimo para a policy do Storage: o schema private continua inacessível a
-- anon/authenticated. Só esta função é exposta, e só responde true com concessão válida E
-- permissão vigente (revogar o papel corta o acesso na hora).
create schema if not exists trust_review;
revoke all on schema trust_review from public;
grant usage on schema trust_review to authenticated;

create function trust_review.can_read_document(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
     and exists (
       select 1 from private.teacher_document_access_grants as g
        join private.teacher_verification_documents as d on d.id = g.document_id
        where g.storage_path = p_name and d.storage_path = p_name
          and g.actor_id = auth.uid() and g.expires_at > now()
          and d.teacher_id <> auth.uid()
     )
     and private.admin_has_permission(auth.uid(), 'teachers.verify')
$$;
revoke all on function trust_review.can_read_document(text) from public, anon;
grant execute on function trust_review.can_read_document(text) to authenticated;

create policy teacher_verification_storage_select_reviewer on storage.objects
  for select to authenticated
  using (bucket_id = 'teacher-verification' and trust_review.can_read_document(name));

-- ---------------------------------------------------------------------------------------------
-- RBAC: teachers.verify (examinar documentos e registrar evidência humana)
-- ---------------------------------------------------------------------------------------------
create or replace function private.admin_has_permission(p_user uuid, p_permission text)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select exists (
    select 1
    from private.admin_memberships m
    join public.profiles p on p.id = m.user_id
    where m.user_id = p_user
      and m.active
      and m.revoked_at is null
      and p.status <> 'suspended'
      and (
        m.role = 'super_admin'
        or (m.role = 'operations_admin' and p_permission = any(array[
          'dashboard.read','users.read','users.suspend','teachers.read','teachers.approve',
          'teachers.reject','teachers.suspend','teachers.verify','lessons.read','lessons.resolve',
          'integrations.read','audit.read','catalog.read','catalog.manage'
        ]))
        or (m.role = 'finance_admin' and p_permission = any(array[
          'dashboard.read','payments.read','lessons.read','audit.read'
        ]))
        or (m.role = 'support_admin' and p_permission = any(array[
          'dashboard.read','users.read','teachers.read','lessons.read','notifications.read','integrations.read',
          'catalog.read'
        ]))
        or (m.role = 'auditor' and p_permission = 'audit.read')
      )
  )
$$;

-- ---------------------------------------------------------------------------------------------
-- Avaliação dos requisitos (automáticos + humanos) do ciclo atual
-- ---------------------------------------------------------------------------------------------
create function private.trust_v2_requirements(p_teacher uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_submitted timestamptz;
  v_job uuid;
  v_rules text;
  v_policy text;
  v_items jsonb := '[]'::jsonb;
  r record;
  v_evidence bigint;
  v_review private.teacher_verification_human_reviews;
  v_current boolean;
begin
  select v.submitted_at into v_submitted from private.teacher_verifications as v where v.teacher_id = p_teacher;
  select p.policy_version into v_policy from private.trust_review_policy as p;
  -- Âncora: a análise técnica automática concluída para ESTE envio (inspeção de arquivos etc.).
  select j.id, j.rules_version into v_job, v_rules from private.teacher_verification_jobs as j
   where j.teacher_id = p_teacher and j.submitted_at = v_submitted and j.status = 'completed'
     and j.rules_version is not null
   order by j.completed_at desc limit 1;

  for r in select rr.requirement, rr.allowed_sources, hr.document_kind
             from private.trust_rule_requirements as rr
             left join private.trust_human_review_rules as hr
               on hr.requirement = rr.requirement and hr.policy_version = v_policy
            where rr.rules_version = coalesce(v_rules, 'trust-rules-2026.11-v1')
            order by rr.requirement
  loop
    v_evidence := null;
    v_review := null;
    v_current := false;
    if v_job is not null then
      select e.id into v_evidence from private.teacher_verification_evidence as e
       where e.job_id = v_job and e.requirement = r.requirement and e.result = 'passed'
         and e.source = any(r.allowed_sources);
    end if;
    if r.document_kind is not null and v_submitted is not null then
      -- Só vale a revisão MAIS RECENTE do requisito no ciclo, e só sobre o documento vigente
      -- (última versão, não rejeitado, inspeção técnica aprovada e hash idêntico).
      select h.* into v_review from private.teacher_verification_human_reviews as h
       where h.teacher_id = p_teacher and h.submitted_at = v_submitted and h.requirement = r.requirement
       order by h.recorded_at desc, h.id desc limit 1;
      if v_review.id is not null then
        select exists (
          select 1 from private.teacher_verification_documents as d
           where d.id = v_review.document_id and d.teacher_id = p_teacher
             and d.document_kind = r.document_kind and d.status <> 'rejected'
             and d.inspection_status = 'passed' and d.sha256 = v_review.document_sha256
             and d.version = (select max(d2.version) from private.teacher_verification_documents as d2
                               where d2.teacher_id = p_teacher and d2.document_kind = r.document_kind)
        ) into v_current;
      end if;
    end if;
    v_items := v_items || jsonb_build_object(
      'requirement', r.requirement,
      'human_reviewable', r.document_kind is not null,
      'document_kind', r.document_kind,
      'automated_evidence_id', v_evidence,
      'human_review_id', case when v_review.result = 'passed' and v_current then v_review.id end,
      'last_human_result', v_review.result,
      'last_human_review_current', v_current,
      'satisfied', v_evidence is not null or (v_review.result = 'passed' and v_current)
    );
  end loop;
  return jsonb_build_object('job_id', v_job, 'rules_version', v_rules, 'policy_version', v_policy,
    'submitted_at', v_submitted, 'items', v_items,
    'complete', v_job is not null and jsonb_array_length(v_items) > 0
                and not exists (select 1 from jsonb_array_elements(v_items) as x where not (x ->> 'satisfied')::boolean));
end;
$$;

-- Guardas comuns das ações humanas.
create function private.trust_review_guard(p_actor uuid, p_teacher uuid, p_permission text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.admin_has_permission(p_actor, p_permission) then
    raise exception 'admin_forbidden' using errcode = '42501';
  end if;
  if p_actor = p_teacher then
    raise exception 'trust_self_review_forbidden' using errcode = '42501';
  end if;
end;
$$;

create function private.trust_require_justification(p_text text, p_min integer)
returns text language plpgsql immutable set search_path = '' as $$
begin
  if p_text is null or char_length(btrim(p_text)) not between p_min and 500 then
    raise exception 'trust_justification_invalid' using errcode = '22023';
  end if;
  return btrim(p_text);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Acesso a documento (devolve o caminho privado; a URL assinada é emitida pela API com o JWT
-- do revisor e expira em segundos)
-- ---------------------------------------------------------------------------------------------
create function private.admin_trust_document_access(p_actor uuid, p_document uuid, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_doc private.teacher_verification_documents;
  v_status private.teacher_credential_status;
  v_expires timestamptz := now() + interval '2 minutes';
begin
  if not private.admin_has_permission(p_actor, 'teachers.verify') then
    raise exception 'admin_forbidden' using errcode = '42501';
  end if;
  select d.* into v_doc from private.teacher_verification_documents as d where d.id = p_document;
  if not found then raise exception 'trust_document_not_found' using errcode = 'P0002'; end if;
  perform private.trust_review_guard(p_actor, v_doc.teacher_id, 'teachers.verify');
  select v.status into v_status from private.teacher_verifications as v where v.teacher_id = v_doc.teacher_id;
  if v_status is null or v_status = 'draft' then
    raise exception 'trust_document_not_reviewable' using errcode = '22023';
  end if;
  insert into private.teacher_document_access_grants (actor_id, document_id, storage_path, request_id, expires_at)
  values (p_actor, v_doc.id, v_doc.storage_path, p_request_id, v_expires);
  perform private.admin_audit(p_actor, 'trust.document_viewed', 'teacher', v_doc.teacher_id, null, null,
    jsonb_build_object('document_id', v_doc.id, 'kind', v_doc.document_kind, 'version', v_doc.version),
    'success', p_request_id);
  return jsonb_build_object('document_id', v_doc.id, 'storage_path', v_doc.storage_path,
    'content_type', coalesce(v_doc.detected_content_type, v_doc.content_type),
    'kind', v_doc.document_kind, 'version', v_doc.version, 'grant_expires_at', v_expires);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Registrar evidência humana
-- ---------------------------------------------------------------------------------------------
create function private.admin_trust_record_evidence(
  p_actor uuid, p_teacher uuid, p_requirement text, p_method text, p_document uuid, p_result text,
  p_checks text[], p_reference text, p_justification text, p_request_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_ver private.teacher_verifications;
  v_rule private.trust_human_review_rules;
  v_doc private.teacher_verification_documents;
  v_policy text;
  v_checks text[] := coalesce((select array_agg(distinct c order by c) from unnest(p_checks) as c
                                where c is not null), '{}');
  v_reference text := nullif(btrim(coalesce(p_reference, '')), '');
  v_justification text;
  v_id uuid;
begin
  perform private.trust_review_guard(p_actor, p_teacher, 'teachers.verify');
  v_justification := private.trust_require_justification(p_justification, 20);
  select v.* into v_ver from private.teacher_verifications as v where v.teacher_id = p_teacher for update;
  if not found then raise exception 'teacher_not_found' using errcode = 'P0002'; end if;
  if v_ver.status not in ('pending_external', 'under_review') or v_ver.submitted_at is null then
    raise exception 'trust_review_not_allowed' using errcode = '22023';
  end if;
  select p.policy_version into v_policy from private.trust_review_policy as p;
  select r.* into v_rule from private.trust_human_review_rules as r
   where r.policy_version = v_policy and r.requirement = p_requirement;
  if not found then raise exception 'trust_review_requirement_invalid' using errcode = '22023'; end if;
  if p_method is null or not (p_method = any(v_rule.allowed_methods)) then
    raise exception 'trust_review_method_invalid' using errcode = '22023';
  end if;
  if p_result is null or p_result not in ('passed', 'failed', 'inconclusive') then
    raise exception 'trust_review_result_invalid' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_checks) as c where not (c = any(v_rule.required_checks))) then
    raise exception 'trust_review_checks_invalid' using errcode = '22023';
  end if;
  if p_result = 'passed' and not (v_checks @> v_rule.required_checks) then
    raise exception 'trust_review_checks_incomplete' using errcode = '22023';
  end if;
  if p_method <> 'document_examination' and v_reference is null then
    raise exception 'trust_review_reference_required' using errcode = '22023';
  end if;
  if v_reference is not null and (char_length(v_reference) not between 3 and 300
                                   or v_reference ~ '[0-9][0-9.\-/ ]{7,}[0-9]') then
    raise exception 'trust_review_reference_invalid' using errcode = '22023';
  end if;

  select d.* into v_doc from private.teacher_verification_documents as d
   where d.id = p_document and d.teacher_id = p_teacher and d.document_kind = v_rule.document_kind;
  if not found or v_doc.status = 'rejected' or v_doc.inspection_status <> 'passed' or v_doc.sha256 is null
     or v_doc.version <> (select max(d2.version) from private.teacher_verification_documents as d2
                           where d2.teacher_id = p_teacher and d2.document_kind = v_rule.document_kind) then
    raise exception 'trust_document_not_reviewable' using errcode = '22023';
  end if;
  -- Quem registra precisa ter aberto o documento neste ciclo (concessão auditada).
  if not exists (select 1 from private.teacher_document_access_grants as g
                  where g.actor_id = p_actor and g.document_id = v_doc.id
                    and g.granted_at >= v_ver.submitted_at) then
    raise exception 'trust_document_not_examined' using errcode = '22023';
  end if;

  insert into private.teacher_verification_human_reviews (
    teacher_id, submitted_at, policy_version, requirement, method, document_id, document_version,
    document_sha256, result, checks, reference, justification, reviewer_id
  ) values (
    p_teacher, v_ver.submitted_at, v_policy, p_requirement, p_method, v_doc.id, v_doc.version,
    v_doc.sha256, p_result, v_checks, v_reference, v_justification, p_actor
  ) returning id into v_id;

  if v_ver.status = 'pending_external' then
    update private.teacher_verifications as v
       set status = 'under_review', review_reason = 'verification.human_review_in_progress'
     where v.teacher_id = p_teacher;
  end if;
  insert into private.teacher_verification_audit_log (teacher_id, actor_id, action, from_status, to_status, detail)
  values (p_teacher, p_actor, 'admin.human_evidence_recorded', v_ver.status, 'under_review',
          p_requirement || ':' || p_result);
  perform private.admin_audit(p_actor, 'trust.evidence_recorded', 'teacher', p_teacher, v_justification,
    jsonb_build_object('status', v_ver.status),
    jsonb_build_object('review_id', v_id, 'requirement', p_requirement, 'method', p_method,
                       'result', p_result, 'document_id', v_doc.id, 'document_version', v_doc.version),
    'success', p_request_id);
  return jsonb_build_object('id', v_id, 'status', 'under_review',
    'requirements', private.trust_v2_requirements(p_teacher));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Aprovar (somente com todos os requisitos satisfeitos)
-- ---------------------------------------------------------------------------------------------
create function private.admin_trust_approve(
  p_actor uuid, p_teacher uuid, p_justification text, p_request_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_ver private.teacher_verifications;
  v_state jsonb;
  v_justification text;
  v_decision uuid;
  v_distinct boolean;
  x jsonb;
begin
  perform private.trust_review_guard(p_actor, p_teacher, 'teachers.approve');
  v_justification := private.trust_require_justification(p_justification, 20);
  select v.* into v_ver from private.teacher_verifications as v where v.teacher_id = p_teacher for update;
  if not found then raise exception 'teacher_not_found' using errcode = 'P0002'; end if;
  -- Conta suspensa nunca é credenciada (a suspensão da conta é decisão separada e prevalece).
  if v_ver.status not in ('pending_external', 'under_review')
     or exists (select 1 from private.teacher_verification_contestations as c
                 where c.teacher_id = p_teacher and c.status = 'open')
     or exists (select 1 from public.profiles as pr where pr.id = p_teacher and pr.status = 'suspended') then
    raise exception 'trust_approval_not_allowed' using errcode = '22023';
  end if;
  v_state := private.trust_v2_requirements(p_teacher);
  if not (v_state ->> 'complete')::boolean then
    raise exception 'trust_approval_requirements_unmet' using errcode = '22023';
  end if;
  select p.require_distinct_approver into v_distinct from private.trust_review_policy as p;
  if v_distinct and exists (
       select 1 from jsonb_array_elements(v_state -> 'items') as i
        join private.teacher_verification_human_reviews as h on h.id = (i ->> 'human_review_id')::uuid
       where h.reviewer_id = p_actor) then
    raise exception 'trust_distinct_approver_required' using errcode = '22023';
  end if;

  insert into private.teacher_verification_decisions (
    teacher_id, decision, rules_version, reasons, actor_kind, actor_id, justification
  ) values (
    p_teacher, 'approved', v_state ->> 'rules_version', array['verification.approved_after_human_review'],
    'human', p_actor, v_justification
  ) returning id into v_decision;
  for x in select * from jsonb_array_elements(v_state -> 'items') loop
    insert into private.teacher_verification_decision_basis (decision_id, requirement, human_review_id, evidence_id)
    values (v_decision, x ->> 'requirement',
            case when x ->> 'automated_evidence_id' is null then (x ->> 'human_review_id')::uuid end,
            (x ->> 'automated_evidence_id')::bigint);
  end loop;

  update private.teacher_verifications as v
     set status = 'approved', reviewed_at = now(), reviewer_id = p_actor,
         review_reason = 'verification.approved_after_human_review'
   where v.teacher_id = p_teacher;
  -- Só os documentos que sustentaram a decisão (versão vigente revisada) viram "aceitos";
  -- versões anteriores ficam como estavam.
  update private.teacher_verification_documents as d
     set status = 'accepted', reviewed_at = now(), reviewer_id = p_actor, reviewed_by_service = null,
         review_reason = null
   where d.teacher_id = p_teacher and d.status = 'quarantined' and d.inspection_status = 'passed'
     and d.id in (select h.document_id
                    from private.teacher_verification_decision_basis as b
                    join private.teacher_verification_human_reviews as h on h.id = b.human_review_id
                   where b.decision_id = v_decision);
  -- Publicação segue a mesma regra do motor; a elegibilidade comercial (durações, conta ativa,
  -- recebimento) continua exigida pelos gatilhos de agendamento/checkout.
  update public.teacher_profiles as tp
     set verification_status = 'approved', verified_at = now(), is_published = true, published_at = now()
   where tp.user_id = p_teacher;
  insert into private.teacher_verification_audit_log (teacher_id, actor_id, action, from_status, to_status, detail)
  values (p_teacher, p_actor, 'admin.credential_approved', v_ver.status, 'approved', v_decision::text);
  perform private.admin_audit(p_actor, 'trust.credential_approved', 'teacher', p_teacher, v_justification,
    jsonb_build_object('status', v_ver.status),
    jsonb_build_object('status', 'approved', 'decision_id', v_decision, 'requirements', v_state -> 'items'),
    'success', p_request_id);
  perform private.teacher_verification_notify(p_teacher, 'credential.approved',
    'edusearch-credenciamento-aprovado-v1', null, v_decision);
  return jsonb_build_object('status', 'approved', 'decision_id', v_decision);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Solicitar correções (motivos padronizados que o professor vê)
-- ---------------------------------------------------------------------------------------------
create function private.admin_trust_request_changes(
  p_actor uuid, p_teacher uuid, p_reasons text[], p_justification text, p_request_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_ver private.teacher_verifications;
  v_justification text;
  v_reasons text[] := coalesce((select array_agg(distinct r order by r) from unnest(p_reasons) as r
                                 where r is not null), '{}');
  v_allowed text[] := array['document.identity_unreadable', 'document.identity_mismatch',
    'document.identity_expired', 'document.academic_unreadable', 'document.academic_unverifiable',
    'document.academic_mismatch', 'profile.incomplete', 'profile.qualification_mismatch'];
  v_decision uuid;
begin
  perform private.trust_review_guard(p_actor, p_teacher, 'teachers.reject');
  v_justification := private.trust_require_justification(p_justification, 20);
  if cardinality(v_reasons) = 0 or not (v_reasons <@ v_allowed) then
    raise exception 'trust_reason_invalid' using errcode = '22023';
  end if;
  select v.* into v_ver from private.teacher_verifications as v where v.teacher_id = p_teacher for update;
  if not found then raise exception 'teacher_not_found' using errcode = 'P0002'; end if;
  if v_ver.status not in ('pending_external', 'under_review', 'suspended')
     or exists (select 1 from private.teacher_verification_contestations as c
                 where c.teacher_id = p_teacher and c.status = 'open') then
    raise exception 'trust_transition_invalid' using errcode = '22023';
  end if;

  insert into private.teacher_verification_decisions (teacher_id, decision, reasons, actor_kind, actor_id, justification)
  values (p_teacher, 'changes_requested', v_reasons, 'human', p_actor, v_justification)
  returning id into v_decision;
  -- O documento apontado volta para o professor substituir (nova versão = nova revisão).
  update private.teacher_verification_documents as d
     set status = 'rejected', reviewed_at = now(), reviewer_id = p_actor, reviewed_by_service = null,
         review_reason = (select r from unnest(v_reasons) as r
                           where r like case d.document_kind when 'identity' then 'document.identity_%'
                                                             else 'document.academic_%' end
                           order by r limit 1)
   where d.teacher_id = p_teacher and d.status <> 'rejected'
     and ((d.document_kind = 'identity' and v_reasons && array['document.identity_unreadable',
            'document.identity_mismatch', 'document.identity_expired'])
       or (d.document_kind = 'academic_proof' and v_reasons && array['document.academic_unreadable',
            'document.academic_unverifiable', 'document.academic_mismatch']));
  update private.teacher_verifications as v
     set status = 'changes_requested', submitted_at = null, review_reason = v_reasons[1],
         reviewed_at = now(), reviewer_id = p_actor
   where v.teacher_id = p_teacher;
  update public.teacher_profiles as tp
     set verification_status = 'pending', verified_at = null, is_published = false, published_at = null
   where tp.user_id = p_teacher;
  insert into private.teacher_verification_audit_log (teacher_id, actor_id, action, from_status, to_status, detail)
  values (p_teacher, p_actor, 'admin.changes_requested', v_ver.status, 'changes_requested',
          array_to_string(v_reasons, ','));
  perform private.admin_audit(p_actor, 'trust.changes_requested', 'teacher', p_teacher, v_justification,
    jsonb_build_object('status', v_ver.status),
    jsonb_build_object('status', 'changes_requested', 'reasons', to_jsonb(v_reasons), 'decision_id', v_decision),
    'success', p_request_id);
  perform private.teacher_verification_notify(p_teacher, 'credential.changes_requested',
    'edusearch-credenciamento-correcao-v1', v_reasons[1], v_decision);
  return jsonb_build_object('status', 'changes_requested', 'decision_id', v_decision, 'reasons', to_jsonb(v_reasons));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Reprovar (fundamentado)
-- ---------------------------------------------------------------------------------------------
create function private.admin_trust_reject(
  p_actor uuid, p_teacher uuid, p_reason text, p_justification text, p_request_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_ver private.teacher_verifications;
  v_justification text;
  v_decision uuid;
begin
  perform private.trust_review_guard(p_actor, p_teacher, 'teachers.reject');
  v_justification := private.trust_require_justification(p_justification, 20);
  if p_reason is null or p_reason not in ('verification.identity_not_confirmed',
       'verification.qualification_not_confirmed', 'verification.document_inconsistent',
       'verification.ineligible') then
    raise exception 'trust_reason_invalid' using errcode = '22023';
  end if;
  select v.* into v_ver from private.teacher_verifications as v where v.teacher_id = p_teacher for update;
  if not found then raise exception 'teacher_not_found' using errcode = 'P0002'; end if;
  if v_ver.status not in ('pending_external', 'under_review')
     or exists (select 1 from private.teacher_verification_contestations as c
                 where c.teacher_id = p_teacher and c.status = 'open') then
    raise exception 'trust_transition_invalid' using errcode = '22023';
  end if;
  insert into private.teacher_verification_decisions (teacher_id, decision, reasons, actor_kind, actor_id, justification)
  values (p_teacher, 'rejected', array[p_reason], 'human', p_actor, v_justification)
  returning id into v_decision;
  update private.teacher_verifications as v
     set status = 'rejected', reviewed_at = now(), reviewer_id = p_actor, review_reason = p_reason
   where v.teacher_id = p_teacher;
  update public.teacher_profiles as tp
     set verification_status = 'rejected', verified_at = null, is_published = false, published_at = null
   where tp.user_id = p_teacher;
  insert into private.teacher_verification_audit_log (teacher_id, actor_id, action, from_status, to_status, detail)
  values (p_teacher, p_actor, 'admin.credential_rejected', v_ver.status, 'rejected', p_reason);
  perform private.admin_audit(p_actor, 'trust.credential_rejected', 'teacher', p_teacher, v_justification,
    jsonb_build_object('status', v_ver.status),
    jsonb_build_object('status', 'rejected', 'reason', p_reason, 'decision_id', v_decision),
    'success', p_request_id);
  perform private.teacher_verification_notify(p_teacher, 'credential.rejected',
    'edusearch-credenciamento-nao-aprovado-v1', p_reason, v_decision);
  return jsonb_build_object('status', 'rejected', 'decision_id', v_decision);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Suspender/revogar credencial aprovada (histórico de aulas e transações preservado)
-- ---------------------------------------------------------------------------------------------
create function private.admin_trust_revoke(
  p_actor uuid, p_teacher uuid, p_reason text, p_justification text, p_request_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_ver private.teacher_verifications;
  v_justification text;
  v_decision uuid;
begin
  perform private.trust_review_guard(p_actor, p_teacher, 'teachers.suspend');
  v_justification := private.trust_require_justification(p_justification, 20);
  if p_reason is null or p_reason not in ('verification.credential_revoked_document',
       'verification.credential_revoked_conduct', 'verification.credential_revoked_request') then
    raise exception 'trust_reason_invalid' using errcode = '22023';
  end if;
  select v.* into v_ver from private.teacher_verifications as v where v.teacher_id = p_teacher for update;
  if not found then raise exception 'teacher_not_found' using errcode = 'P0002'; end if;
  if v_ver.status <> 'approved' then
    raise exception 'trust_transition_invalid' using errcode = '22023';
  end if;
  -- Sem novo valor de enum: a revogação é uma decisão humana 'rejected' com motivo explícito.
  insert into private.teacher_verification_decisions (teacher_id, decision, reasons, actor_kind, actor_id, justification)
  values (p_teacher, 'rejected', array[p_reason], 'human', p_actor, v_justification)
  returning id into v_decision;
  update private.teacher_verifications as v
     set status = 'suspended', reviewed_at = now(), reviewer_id = p_actor, review_reason = p_reason
   where v.teacher_id = p_teacher;
  -- Sai da vitrine e do Smart Match; o gatilho de elegibilidade bloqueia novas aulas. Aulas,
  -- pagamentos e repasses existentes não são tocados.
  update public.teacher_profiles as tp
     set verification_status = 'pending', verified_at = null, is_published = false, published_at = null
   where tp.user_id = p_teacher;
  insert into private.teacher_verification_audit_log (teacher_id, actor_id, action, from_status, to_status, detail)
  values (p_teacher, p_actor, 'admin.credential_revoked', 'approved', 'suspended', p_reason);
  perform private.admin_audit(p_actor, 'trust.credential_revoked', 'teacher', p_teacher, v_justification,
    jsonb_build_object('status', 'approved'),
    jsonb_build_object('status', 'suspended', 'reason', p_reason, 'decision_id', v_decision),
    'success', p_request_id);
  return jsonb_build_object('status', 'suspended', 'decision_id', v_decision);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Fila e dossiê da central de credenciamento
-- ---------------------------------------------------------------------------------------------
create function private.admin_trust_queue(
  p_actor uuid, p_filter text, p_query text, p_limit integer, p_offset integer
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_statuses private.teacher_credential_status[];
  v_query text := nullif(btrim(coalesce(p_query, '')), '');
begin
  if not private.admin_has_permission(p_actor, 'teachers.read') then
    raise exception 'admin_forbidden' using errcode = '42501';
  end if;
  v_statuses := case coalesce(p_filter, 'awaiting')
    when 'awaiting' then array['pending_external', 'under_review']::private.teacher_credential_status[]
    when 'processing' then array['submitted']::private.teacher_credential_status[]
    when 'changes_requested' then array['changes_requested']::private.teacher_credential_status[]
    when 'approved' then array['approved']::private.teacher_credential_status[]
    when 'rejected' then array['rejected']::private.teacher_credential_status[]
    when 'suspended' then array['suspended']::private.teacher_credential_status[]
    when 'all' then null
    else array[]::private.teacher_credential_status[] end;
  if v_statuses is not null and cardinality(v_statuses) = 0 then
    raise exception 'trust_filter_invalid' using errcode = '22023';
  end if;
  return (
    with base as (
      select v.teacher_id, p.display_name, v.status, v.submitted_at, v.updated_at, v.review_reason,
             v.qualification_kind
        from private.teacher_verifications as v join public.profiles as p on p.id = v.teacher_id
       where v.status <> 'draft'
         and (v_statuses is null or v.status = any(v_statuses))
         and (v_query is null or p.display_name ilike '%' || replace(replace(v_query, '%', ''), '_', '') || '%')
    )
    select jsonb_build_object(
      'total', (select count(*) from base),
      'items', coalesce((select jsonb_agg(x order by (x ->> 'submitted_at') nulls last) from (
        select jsonb_build_object(
          'teacher_id', b.teacher_id, 'teacher_name', b.display_name, 'status', b.status,
          'qualification_kind', b.qualification_kind, 'submitted_at', b.submitted_at,
          'updated_at', b.updated_at, 'review_reason', b.review_reason,
          'human_reviews', (select count(*) from private.teacher_verification_human_reviews as h
                             where h.teacher_id = b.teacher_id and h.submitted_at = b.submitted_at),
          'open_contestation', exists (select 1 from private.teacher_verification_contestations as c
                                        where c.teacher_id = b.teacher_id and c.status = 'open')
        ) as x
          from base as b
         order by b.submitted_at asc nulls last, b.teacher_id
         limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0)
      ) as q), '[]'::jsonb)
    )
  );
end;
$$;

create function private.admin_trust_review_dossier(p_actor uuid, p_teacher uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_result jsonb; v_status private.teacher_credential_status;
begin
  if not private.admin_has_permission(p_actor, 'teachers.read') then
    raise exception 'admin_forbidden' using errcode = '42501';
  end if;
  select v.status into v_status from private.teacher_verifications as v where v.teacher_id = p_teacher;
  if v_status is null then raise exception 'teacher_not_found' using errcode = 'P0002'; end if;
  select jsonb_build_object(
    'teacher_id', tp.user_id, 'teacher_name', p.display_name, 'account_status', p.status,
    'credential_status', v_status,
    'profile', jsonb_build_object('headline', tp.headline, 'bio', tp.bio,
      'academic_background', tp.academic_background, 'experience', tp.experience,
      'modality', tp.modality, 'price_cents', tp.price_cents,
      'lesson_durations_minutes', tp.lesson_durations_minutes,
      'verification_status', tp.verification_status, 'is_published', tp.is_published,
      'subjects', coalesce((select jsonb_agg(s.name order by s.name) from public.teacher_subjects as ts
                             join public.subjects as s on s.id = ts.subject_id
                            where ts.teacher_id = tp.user_id), '[]'::jsonb)),
    'documents_current', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.document_kind,
        'version', d.version, 'status', d.status, 'inspection_status', d.inspection_status,
        'content_type', coalesce(d.detected_content_type, d.content_type), 'size_bytes', d.size_bytes,
        'uploaded_at', d.uploaded_at, 'review_reason', d.review_reason) order by d.document_kind, d.version desc)
      from private.teacher_verification_documents as d where d.teacher_id = tp.user_id), '[]'::jsonb),
    'requirements', private.trust_v2_requirements(p_teacher),
    'human_rules', coalesce((select jsonb_agg(jsonb_build_object('requirement', r.requirement,
        'document_kind', r.document_kind, 'allowed_methods', to_jsonb(r.allowed_methods),
        'required_checks', to_jsonb(r.required_checks)) order by r.requirement)
      from private.trust_human_review_rules as r
      join private.trust_review_policy as pol on pol.policy_version = r.policy_version), '[]'::jsonb),
    'human_reviews', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'requirement', h.requirement,
        'method', h.method, 'document_id', h.document_id, 'document_version', h.document_version,
        'result', h.result, 'checks', to_jsonb(h.checks), 'reference', h.reference,
        'justification', h.justification, 'reviewer_name', rp.display_name,
        'submitted_at', h.submitted_at, 'recorded_at', h.recorded_at) order by h.recorded_at desc)
      from private.teacher_verification_human_reviews as h join public.profiles as rp on rp.id = h.reviewer_id
      where h.teacher_id = tp.user_id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('action', a.action, 'from_status', a.from_status,
        'to_status', a.to_status, 'detail', a.detail, 'actor_kind',
        case when a.service_name is not null then 'service' when a.actor_id = a.teacher_id then 'teacher' else 'admin' end,
        'occurred_at', a.occurred_at) order by a.occurred_at desc, a.id desc)
      from private.teacher_verification_audit_log as a where a.teacher_id = tp.user_id), '[]'::jsonb),
    'can_review', v_status in ('pending_external', 'under_review') and p_actor <> tp.user_id
                  and private.admin_has_permission(p_actor, 'teachers.verify'),
    'can_decide', v_status in ('pending_external', 'under_review') and p_actor <> tp.user_id
                  and not exists (select 1 from private.teacher_verification_contestations as c
                                   where c.teacher_id = tp.user_id and c.status = 'open'),
    'can_revoke', v_status = 'approved' and p_actor <> tp.user_id
                  and private.admin_has_permission(p_actor, 'teachers.suspend'),
    'permissions', jsonb_build_object(
      'verify', private.admin_has_permission(p_actor, 'teachers.verify'),
      'approve', private.admin_has_permission(p_actor, 'teachers.approve'),
      'reject', private.admin_has_permission(p_actor, 'teachers.reject'),
      'suspend', private.admin_has_permission(p_actor, 'teachers.suspend')),
    'require_distinct_approver', (select pol.require_distinct_approver from private.trust_review_policy as pol)
  ) into v_result
  from public.teacher_profiles as tp join public.profiles as p on p.id = tp.user_id
  where tp.user_id = p_teacher;
  if v_result is null then raise exception 'teacher_not_found' using errcode = 'P0002'; end if;
  perform private.admin_audit(p_actor, 'trust.dossier_viewed', 'teacher', p_teacher, null,
    null, null, 'success', null);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Grants: só a API (edusearch_api) executa; nada para anon/authenticated
-- ---------------------------------------------------------------------------------------------
revoke all on function
  private.trust_v2_requirements(uuid),
  private.trust_review_guard(uuid, uuid, text),
  private.trust_require_justification(text, integer),
  private.admin_trust_document_access(uuid, uuid, uuid),
  private.admin_trust_record_evidence(uuid, uuid, text, text, uuid, text, text[], text, text, uuid),
  private.admin_trust_approve(uuid, uuid, text, uuid),
  private.admin_trust_request_changes(uuid, uuid, text[], text, uuid),
  private.admin_trust_reject(uuid, uuid, text, text, uuid),
  private.admin_trust_revoke(uuid, uuid, text, text, uuid),
  private.admin_trust_queue(uuid, text, text, integer, integer),
  private.admin_trust_review_dossier(uuid, uuid)
from public, anon, authenticated;

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'edusearch_api') then
    grant execute on function
      private.admin_trust_document_access(uuid, uuid, uuid),
      private.admin_trust_record_evidence(uuid, uuid, text, text, uuid, text, text[], text, text, uuid),
      private.admin_trust_approve(uuid, uuid, text, uuid),
      private.admin_trust_request_changes(uuid, uuid, text[], text, uuid),
      private.admin_trust_reject(uuid, uuid, text, text, uuid),
      private.admin_trust_revoke(uuid, uuid, text, text, uuid),
      private.admin_trust_queue(uuid, text, text, integer, integer),
      private.admin_trust_review_dossier(uuid, uuid)
    to edusearch_api;
  end if;
end
$grants$;

comment on table private.teacher_verification_human_reviews is
  'Trust V2: evidência humana por requisito, ligada ao ciclo de envio, documento, versão e hash. Append-only.';
comment on table private.teacher_document_access_grants is
  'Trust V2: concessões curtas e auditadas para o revisor ler um documento privado via Storage. Append-only.';
comment on function trust_review.can_read_document(text) is
  'Policy do Storage: true somente com concessão válida e permissão teachers.verify vigente.';
