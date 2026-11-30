-- EduSearch — só professor COMERCIALMENTE ELEGÍVEL recebe reservas (garantia final no banco).
--
-- Elegível = mesma regra do Smart Match (private.match_candidates, 20261129100000) e do Trust
-- Engine (20261126003000), sem os filtros de busca:
--   * perfil publicado (is_published) e aprovado (verification_status = 'approved');
--   * credenciamento aprovado em private.teacher_verifications;
--   * conta NÃO suspensa (profiles.status <> 'suspended'). "onboarding" é o estado normal do
--     ciclo de vida atual (ver PR #45) e continua elegível;
--   * onboarding profissional concluído: ao menos uma duração de aula oferecida.
-- A suspensão pelo Admin (20261125021500) muda só profiles.status e não despublica: sem este
-- gatilho, um professor suspenso continuaria recebendo reservas por caminhos que não filtrassem o
-- status. Preço (Pix) e subconta de produção são exigidos no checkout (payment_create_hold e API).
--
-- A API recusa antes (teacher_offer → 404 teacher_not_found); aqui nenhuma reserva nova — Pix
-- (private.payment_create_hold) ou agenda — nasce para professor inelegível. Convive com o gatilho
-- jurídico lessons_require_legal_acceptance (20261201090000): ambos BEFORE INSERT, independentes.
-- Aulas, cobranças e repasses existentes não são tocados (o gatilho só olha inserções novas).
-- Não altera valores, comissão, split, saques nem a função private.payment_create_hold.

create function private.lessons_require_eligible_teacher()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
      from public.teacher_profiles as t
      join public.profiles as p on p.id = t.user_id
     where t.user_id = new.teacher_id
       and t.is_published
       and t.verification_status = 'approved'
       and p.status <> 'suspended'
       and cardinality(t.lesson_durations_minutes) > 0
       and exists (
         select 1 from private.teacher_verifications as v
          where v.teacher_id = t.user_id and v.status = 'approved'
       )
  ) then
    raise exception using errcode = 'P0001', message = 'teacher_not_eligible';
  end if;
  return new;
end;
$$;
revoke all on function private.lessons_require_eligible_teacher() from public, anon, authenticated;

create trigger lessons_require_eligible_teacher
  before insert on public.lessons
  for each row execute function private.lessons_require_eligible_teacher();

comment on function private.lessons_require_eligible_teacher() is
  'Nova reserva só para professor publicado, aprovado, credenciado e não suspenso (regra do Smart Match).';
