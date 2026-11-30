-- EduSearch — contratação exige os aceites jurídicos obrigatórios VIGENTES (aluno e professor).
--
-- * private.legal_missing_documents(usuário): documentos vigentes que a pessoa ainda precisa aceitar
--   (ou declarar ciência), com a MESMA regra de app.legal.pending_versions (API):
--     - informativo nunca é exigido; o público (all/student/teacher) segue os papéis da conta;
--     - aceitou a versão vigente → ok; aceitou versão anterior → só pendente se a vigente exigir
--       reaceite; nunca aceitou → pendente.
-- * Gatilho BEFORE INSERT em public.lessons: toda reserva (Pix em private.payment_create_hold ou
--   agenda de testes) cria uma aula. Sem os aceites do ALUNO ou do PROFESSOR, a aula não nasce.
--   Reservas e pagamentos já existentes não são tocados (o gatilho só olha inserções novas).
--
-- Enquanto nenhuma versão estiver vigente (hoje: todas 'candidate'), a lista é vazia e nada muda:
-- esta migration NÃO promove documentos. A promoção é feita por uma migration própria, preparada em
-- supabase/pending/ e aplicada só com autorização jurídica (docs/legal/checklist-publicacao.md).
-- Não altera legal_document_versions, legal_acceptances, suas RLS, hashes ou histórico.

create function private.legal_missing_documents(p_user uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(v.document order by v.document), '{}'::text[])
    from public.legal_document_versions as v
   where v.status = 'current'
     and v.acceptance_kind in ('accept', 'acknowledge')
     and (
       v.audience = 'all'
       or exists (
         select 1 from public.account_roles as r
          where r.user_id = p_user and r.role::text = v.audience
       )
     )
     and not exists (
       select 1 from public.legal_acceptances as a
        where a.user_id = p_user and a.document_version_id = v.id
     )
     and (
       v.requires_reacceptance
       or not exists (
         select 1 from public.legal_acceptances as a
          where a.user_id = p_user and a.document = v.document
       )
     );
$$;
revoke all on function private.legal_missing_documents(uuid) from public, anon, authenticated;
-- A API consulta ANTES de reservar, para responder 409 com os documentos (mensagem clara); o
-- gatilho abaixo é a garantia final, independente do caminho.
grant execute on function private.legal_missing_documents(uuid) to edusearch_api;

create function private.lessons_require_legal_acceptance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_missing text[];
begin
  v_missing := private.legal_missing_documents(new.student_id);
  if cardinality(v_missing) > 0 then
    raise exception using errcode = 'P0001', message = 'legal_acceptance_required',
      detail = array_to_string(v_missing, ',');
  end if;
  v_missing := private.legal_missing_documents(new.teacher_id);
  if cardinality(v_missing) > 0 then
    raise exception using errcode = 'P0001', message = 'teacher_legal_acceptance_required',
      detail = array_to_string(v_missing, ',');
  end if;
  return new;
end;
$$;
revoke all on function private.lessons_require_legal_acceptance() from public, anon, authenticated;

create trigger lessons_require_legal_acceptance
  before insert on public.lessons
  for each row execute function private.lessons_require_legal_acceptance();

comment on function private.legal_missing_documents(uuid) is
  'Documentos jurídicos vigentes ainda sem aceite/ciência da pessoa (mesma regra de app.legal.pending_versions).';
comment on function private.lessons_require_legal_acceptance() is
  'Nova reserva só com os aceites jurídicos vigentes do aluno e do professor. Sem versão vigente: sem efeito.';
