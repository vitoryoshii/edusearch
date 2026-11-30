-- EduSearch — só professor COMERCIALMENTE ELEGÍVEL recebe reservas (garantia final no banco).
--
-- Elegível = perfil publicado (is_published, que já exige credenciamento aprovado pelo Trust
-- Engine — 20261126003000) E conta ativa (profiles.status = 'active'). A suspensão pelo Admin
-- (20261125021500) muda só profiles.status e não despublica: sem este gatilho, um professor
-- suspenso continuaria recebendo reservas por qualquer caminho que não filtrasse o status.
--
-- A API já recusa antes (teacher_offer filtra conta ativa → 404 teacher_not_found); aqui nenhuma
-- reserva nova — Pix (private.payment_create_hold) ou agenda — nasce para professor inelegível.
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
       and p.status = 'active'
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
  'Nova reserva só para professor publicado (credenciado) e com conta ativa (não suspensa).';
