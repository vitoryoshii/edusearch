-- ROLLBACK de 20261201100000_teacher_commercial_eligibility_guard.sql. NÃO é uma migration.
-- Use só com aprovação explícita. Remove apenas o gatilho e a função; não toca dados.

drop trigger if exists lessons_require_eligible_teacher on public.lessons;
drop function if exists private.lessons_require_eligible_teacher();
