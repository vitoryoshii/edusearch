-- Rollback de 20261206090000_scheduling_production_v1.sql (aplicar como NOVA migration revisada,
-- somente depois de reverter a API para uma versão que não use as exceções nem o estágio production).
--
-- Efeitos: horários extras e bloqueios cadastrados são APAGADOS (a tabela sai); aulas existentes
-- ficam intactas. A regra de disponibilidade volta a ser só a janela semanal.

drop trigger if exists lessons_within_teacher_availability on public.lessons;
drop function if exists private.lessons_within_teacher_availability();

-- Restaura a checagem de janela semanal no gatilho original (versão de 20261122120100).
create or replace function private.lessons_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_local timestamp := new.starts_at at time zone 'America/Sao_Paulo';
  v_local_end timestamp := new.ends_at at time zone 'America/Sao_Paulo';
  v_weekday public.weekday := (
    array['seg','ter','qua','qui','sex','sab','dom']::public.weekday[]
  )[extract(isodow from v_local)::int];
  v_start int := extract(hour from v_local)::int * 60 + extract(minute from v_local)::int;
  v_end int := v_start + (extract(epoch from (new.ends_at - new.starts_at)) / 60)::int;
begin
  if new.status = 'awaiting_payment' and current_user not in ('authenticated', 'anon', 'edusearch_api') then
    if new.is_test then
      raise exception using errcode = 'check_violation', constraint = 'lessons_paid_hold',
        message = 'reserva paga não pode ser aula de teste';
    end if;
  else
    new.status := 'scheduled';
    new.is_test := true;
  end if;
  new.calendar_sync_status := 'pending';
  new.google_event_id := null;
  new.meet_url := null;
  new.calendar_synced_at := null;
  new.cancelled_at := null;
  new.cancelled_by_role := null;
  if new.starts_at <= pg_catalog.now() or new.starts_at > pg_catalog.now() + interval '60 days' then
    raise exception using errcode = 'check_violation', constraint = 'lessons_starts_window',
      message = 'horário fora da janela de agendamento';
  end if;
  if v_local::date <> v_local_end::date and v_local_end::time <> time '00:00' then
    raise exception using errcode = 'check_violation', constraint = 'lessons_within_availability',
      message = 'a aula precisa terminar no mesmo dia';
  end if;
  if not exists (
    select 1 from public.teacher_availability a
     where a.teacher_id = new.teacher_id and a.weekday = v_weekday
       and a.start_minute <= v_start and a.end_minute >= v_end
  ) then
    raise exception using errcode = 'check_violation', constraint = 'lessons_within_availability',
      message = 'horário fora da disponibilidade do professor';
  end if;
  if not exists (
    select 1 from public.teacher_profiles t
     where t.user_id = new.teacher_id
       and (extract(epoch from (new.ends_at - new.starts_at)) / 60)::smallint = any (t.lesson_durations_minutes)
  ) then
    raise exception using errcode = 'check_violation', constraint = 'lessons_duration_offered',
      message = 'duração não oferecida pelo professor';
  end if;
  if not exists (
    select 1 from public.teacher_subjects s
     where s.teacher_id = new.teacher_id and s.subject_id = new.subject_id
  ) then
    raise exception using errcode = 'check_violation', constraint = 'lessons_subject_offered',
      message = 'disciplina não oferecida pelo professor';
  end if;
  return new;
end;
$$;

-- Proposta de reagendamento: volta à janela semanal (versão de 20261128120000).
create or replace function private.lesson_propose_reschedule(p_lesson uuid, p_starts timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.lesson_protection; v_role text; v_starts timestamptz; v_ends timestamptz;
  v_new_end timestamptz;
  v_local timestamp; v_weekday public.weekday; v_start_min int; v_end_min int;
  v_id uuid;
begin
  select o.o_role, o.o_starts, o.o_ends into v_role, v_starts, v_ends from private.lesson_protection_lock(p_lesson) as o;
  select * into v from public.lesson_protection as lp where lp.lesson_id = p_lesson;
  if not (v.delivery_status in ('not_held', 'disputed') or (v.delivery_status = 'scheduled' and pg_catalog.now() < v_starts)) then
    raise exception using errcode = 'P0001', message = 'lesson_action_not_allowed';
  end if;
  if p_starts is null or p_starts < pg_catalog.now() + interval '1 hour' or p_starts > pg_catalog.now() + interval '60 days' then
    raise exception using errcode = 'P0001', message = 'reschedule_slot_invalid';
  end if;
  v_new_end := p_starts + (v_ends - v_starts);
  v_local := p_starts at time zone 'America/Sao_Paulo';
  v_weekday := (array['seg','ter','qua','qui','sex','sab','dom']::public.weekday[])[extract(isodow from v_local)::int];
  v_start_min := extract(hour from v_local)::int * 60 + extract(minute from v_local)::int;
  v_end_min := v_start_min + (extract(epoch from (v_new_end - p_starts)) / 60)::int;
  if not exists (
    select 1 from public.teacher_availability as a
     where a.teacher_id = v.teacher_id and a.weekday = v_weekday
       and a.start_minute <= v_start_min and a.end_minute >= v_end_min
  ) then
    raise exception using errcode = 'P0001', message = 'reschedule_slot_invalid';
  end if;
  update public.lesson_reschedule_requests as r set status = 'superseded', decided_at = pg_catalog.now()
   where r.lesson_id = p_lesson and r.status = 'pending';
  insert into public.lesson_reschedule_requests (lesson_id, proposed_by_role, proposed_by, new_starts_at, new_ends_at)
  values (p_lesson, v_role::public.account_role, private.claims_sub(), p_starts, v_new_end)
  returning id into v_id;
  perform private.lesson_protection_log(p_lesson, v_role, private.claims_sub(), 'reschedule.proposed',
    jsonb_build_object('new_starts_at', p_starts));
  return jsonb_build_object('request_id', v_id);
end;
$$;

-- Horários ocupados: só aulas (versão de 20261122120100).
create or replace function private.teacher_busy_ranges(p_teacher uuid, p_from timestamptz, p_to timestamptz)
returns table (starts_at timestamptz, ends_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_to <= p_from or p_to - p_from > interval '62 days' then
    raise exception using errcode = 'invalid_parameter_value', message = 'intervalo inválido';
  end if;
  if not exists (
    select 1 from public.teacher_profiles t
     where t.user_id = p_teacher and (t.is_published or t.user_id = private.claims_sub())
  ) then
    return;
  end if;
  return query
    select l.starts_at, l.ends_at
      from public.lessons l
     where l.teacher_id = p_teacher and l.status in ('scheduled', 'awaiting_payment')
       and l.starts_at < p_to and l.ends_at > p_from
     order by l.starts_at;
end;
$$;

drop function if exists private.teacher_extra_ranges(uuid, timestamptz, timestamptz);
drop function if exists private.teacher_slot_allowed(uuid, timestamptz, timestamptz);
drop function if exists private.scheduling_admitted(uuid);
drop function if exists private.scheduling_legal_ready();
drop trigger if exists teacher_availability_exceptions_guard on public.teacher_availability_exceptions;
drop function if exists private.teacher_availability_exceptions_guard();
drop table if exists public.teacher_availability_exceptions;
drop function if exists private.teacher_public_credential(uuid);
