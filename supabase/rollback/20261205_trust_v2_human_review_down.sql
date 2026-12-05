-- Rollback compensatório do Trust V2 (20261205090000_trust_v2_human_review.sql).
-- Nunca executar automaticamente. Revisar antes, rodar em UMA transação e somente depois de
-- reverter API/Admin (os consumidores das funções abaixo).
-- Se a migration já consta como aplicada, prefira uma NOVA migration compensatória; não apague
-- nem edite o histórico de migrations.
--
-- ATENÇÃO — histórico de auditoria:
-- * As tabelas de revisão humana, concessões de acesso e base das decisões são append-only e
--   podem sustentar credenciamentos aprovados. Este script NÃO apaga nem renomeia dados: as
--   tabelas ficam inertes (RLS ligada, sem grants, sem funções que as usem). Descartar o
--   histórico é decisão separada, com exportação e registro de auditoria.
-- * Credenciamentos aprovados por revisão humana continuam aprovados (decisões em
--   teacher_verification_decisions não são tocadas). Para suspender a publicação desses
--   professores, use o fluxo administrativo existente, nunca um UPDATE manual.
-- Sem CASCADE: dependências inesperadas devem interromper o rollback para análise.

begin;

drop policy if exists teacher_verification_storage_select_reviewer on storage.objects;
drop function if exists trust_review.can_read_document(text);
drop schema if exists trust_review;

drop function if exists private.admin_trust_review_dossier(uuid, uuid);
drop function if exists private.admin_trust_queue(uuid, text, text, integer, integer);
drop function if exists private.admin_trust_revoke(uuid, uuid, text, text, uuid);
drop function if exists private.admin_trust_reject(uuid, uuid, text, text, uuid);
drop function if exists private.admin_trust_request_changes(uuid, uuid, text[], text, uuid);
drop function if exists private.admin_trust_approve(uuid, uuid, text, uuid);
drop function if exists private.admin_trust_record_evidence(uuid, uuid, text, text, uuid, text, text[], text, text, uuid);
drop function if exists private.admin_trust_document_access(uuid, uuid, uuid);
drop function if exists private.trust_require_justification(text, integer);
drop function if exists private.trust_review_guard(uuid, uuid, text);
drop function if exists private.trust_v2_requirements(uuid);

-- Restaura admin_has_permission sem teachers.verify (definição de 20261202090100).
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
          'teachers.reject','teachers.suspend','lessons.read','lessons.resolve','integrations.read','audit.read',
          'catalog.read','catalog.manage'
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

-- private.trust_append_only() permanece: continua protegendo o histórico preservado.

commit;
