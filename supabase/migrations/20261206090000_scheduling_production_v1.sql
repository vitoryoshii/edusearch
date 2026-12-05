-- EduSearch — Agenda V1 para produção (beta fechado): exceções de disponibilidade e portões do estágio.
--
-- Aditiva. Não altera comissão, split, saques, pagamentos, documentos jurídicos nem aulas existentes.
--
-- 1. public.teacher_availability_exceptions: horários EXTRAS numa data (ex.: sábado específico) e
--    BLOQUEIOS (férias, compromisso). Só o próprio professor lê e altera (RLS). Alunos nunca veem
--    motivo nem a tabela: os bloqueios entram em private.teacher_busy_ranges como "ocupado" e os
--    extras vêm de private.teacher_extra_ranges, ambos SECURITY DEFINER e só para o papel da API.
-- 2. private.teacher_slot_allowed: UMA regra de disponibilidade (janela semanal OU extra, e nunca
--    dentro de bloqueio), aplicada a toda aula nova (agenda e Pix), à proposta e ao aceite de
--    reagendamento. A checagem de janela saiu de private.lessons_before_insert (invoker, sem acesso
--    aos bloqueios) para o gatilho SECURITY DEFINER lessons_within_teacher_availability, com o
--    MESMO código de erro (check_violation / lessons_within_availability).
-- 3. Bloqueio sobre aula ativa é recusado (o professor cancela ou reagenda antes); extra com aula
--    dentro não pode ser removido.
-- 4. Portões do estágio "production" da API: private.scheduling_admitted (allowlist de admissão, a
--    mesma do hook de cadastro) e private.scheduling_legal_ready (documentos da contratação vigentes).
--    O estágio é ligado só pela variável API_SCHEDULING_STAGE; esta migration não liga nada.
--
-- Rollback: supabase/rollback/20261206_scheduling_production_v1_down.sql

-- ---------------------------------------------------------------------------------------------
-- 1. Exceções de disponibilidade
-- ---------------------------------------------------------------------------------------------
create table public.teacher_availability_exceptions (
  id          uuid primary key default gen_random_uuid(),
  teacher_id  uuid not null references public.teacher_profiles (user_id) on delete cascade,
  kind        text not null check (kind in ('blocked', 'extra')),
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  note        text check (note is null or char_length(btrim(note)) between 1 and 120),
  created_at  timestamptz not null default now(),
  constraint teacher_availability_exceptions_range check (ends_at > starts_at),
  constraint teacher_availability_exceptions_granularity check (
    extract(second from starts_at) = 0 and extract(second from ends_at) = 0
    and extract(minute from starts_at)::int % 15 = 0 and extract(minute from ends_at)::int % 15 = 0
  ),
  constraint teacher_availability_exceptions_length check (
    (kind = 'blocked' and ends_at - starts_at <= interval '31 days')
    or (kind = 'extra' and ends_at - starts_at <= interval '12 hours')
  ),
  constraint teacher_availability_exceptions_no_overlap exclude using gist (
    teacher_id with =, kind with =, tstzrange(starts_at, ends_at, '[)') with &&
  )
);
alter table public.teacher_availability_exceptions enable row level security;
create index teacher_availability_exceptions_teacher_idx
  on public.teacher_availability_exceptions (teacher_id, starts_at);
comment on table public.teacher_availability_exceptions is
  'Horários extras e bloqueios por data (timestamptz; exibidos em America/Sao_Paulo). Só o professor lê.';

revoke all on table public.teacher_availability_exceptions from public, anon, authenticated;
grant select, delete on public.teacher_availability_exceptions to authenticated;
grant insert (teacher_id, kind, starts_at, ends_at, note) on public.teacher_availability_exceptions to authenticated;

create policy teacher_availability_exceptions_select_own on public.teacher_availability_exceptions
  for select to authenticated
  using (teacher_id = (select auth.uid()));

create policy teacher_availability_exceptions_insert_own on public.teacher_availability_exceptions
  for insert to authenticated
  with check (
    teacher_id = (select auth.uid())
    and exists (
      select 1 from public.account_roles r
       where r.user_id = (select auth.uid()) and r.role = 'teacher'
    )
    and not exists (
      select 1 from public.profiles p where p.id = (select auth.uid()) and p.status = 'suspended'
    )
  );

create policy teacher_availability_exceptions_delete_own on public.teacher_availability_exceptions
  for delete to authenticated
  using (teacher_id = (select auth.uid()));

-- Regras que dependem de outras linhas (aulas ativas, data local) ficam no gatilho.
create function private.teacher_availability_exceptions_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_local_start timestamp;
  v_local_end timestamp;
begin
  if tg_op = 'INSERT' then
    if new.ends_at <= pg_catalog.now() or new.starts_at > pg_catalog.now() + interval '120 days' then
      raise exception using errcode = 'P0001', message = 'availability_exception_out_of_range';
    end if;
    if (select count(*) from public.teacher_availability_exceptions as x
         where x.teacher_id = new.teacher_id and x.ends_at > pg_catalog.now()) >= 100 then
      raise exception using errcode = 'P0001', message = 'availability_exception_limit';
    end if;
    if new.kind = 'extra' then
      v_local_start := new.starts_at at time zone 'America/Sao_Paulo';
      v_local_end := new.ends_at at time zone 'America/Sao_Paulo';
      if v_local_start::date <> v_local_end::date and v_local_end::time <> time '00:00' then
        raise exception using errcode = 'P0001', message = 'availability_exception_same_day';
      end if;
    end if;
    -- Bloqueio não apaga aula: o professor cancela ou reagenda as aulas antes.
    if new.kind = 'blocked' and exists (
      select 1 from public.lessons as l
       where l.teacher_id = new.teacher_id and l.status in ('scheduled', 'awaiting_payment')
         and l.starts_at < new.ends_at and l.ends_at > new.starts_at
    ) then
      raise exception using errcode = 'P0001', message = 'availability_block_has_lessons';
    end if;
    return new;
  end if;
  -- DELETE de horário extra com aula ativa dentro: a aula perderia a base de disponibilidade.
  if old.kind = 'extra' and exists (
    select 1 from public.lessons as l
     where l.teacher_id = old.teacher_id and l.status in ('scheduled', 'awaiting_payment')
       and l.starts_at >= old.starts_at and l.ends_at <= old.ends_at
  ) then
    raise exception using errcode = 'P0001', message = 'availability_extra_has_lessons';
  end if;
  return old;
end;
$$;
revoke all on function private.teacher_availability_exceptions_guard() from public, anon, authenticated;

create trigger teacher_availability_exceptions_guard
  before insert or delete on public.teacher_availability_exceptions
  for each row execute function private.teacher_availability_exceptions_guard();

-- ---------------------------------------------------------------------------------------------
-- 2. Regra única de disponibilidade
-- ---------------------------------------------------------------------------------------------
create function private.teacher_slot_allowed(p_teacher uuid, p_starts timestamptz, p_ends timestamptz)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_local timestamp := p_starts at time zone 'America/Sao_Paulo';
  v_local_end timestamp := p_ends at time zone 'America/Sao_Paulo';
  v_weekday public.weekday := (
    array['seg','ter','qua','qui','sex','sab','dom']::public.weekday[]
  )[extract(isodow from v_local)::int];
  v_start int := extract(hour from v_local)::int * 60 + extract(minute from v_local)::int;
  v_end int := v_start + (extract(epoch from (p_ends - p_starts)) / 60)::int;
begin
  if p_starts is null or p_ends is null or p_ends <= p_starts then
    return false;
  end if;
  if v_local::date <> v_local_end::date and v_local_end::time <> time '00:00' then
    return false;
  end if;
  if exists (
    select 1 from public.teacher_availability_exceptions as x
     where x.teacher_id = p_teacher and x.kind = 'blocked'
       and x.starts_at < p_ends and x.ends_at > p_starts
  ) then
    return false;
  end if;
  return exists (
    select 1 from public.teacher_availability as a
     where a.teacher_id = p_teacher and a.weekday = v_weekday
       and a.start_minute <= v_start and a.end_minute >= v_end
  ) or exists (
    select 1 from public.teacher_availability_exceptions as x
     where x.teacher_id = p_teacher and x.kind = 'extra'
       and x.starts_at <= p_starts and x.ends_at >= p_ends
  );
end;
$$;
revoke all on function private.teacher_slot_allowed(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function private.teacher_slot_allowed(uuid, timestamptz, timestamptz) to edusearch_api;

-- O gatilho original (invoker) continua forçando os campos do servidor, janela de datas, duração e
-- disciplina; a disponibilidade passa ao gatilho SECURITY DEFINER abaixo (lê os bloqueios).
create or replace function private.lessons_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_local timestamp := new.starts_at at time zone 'America/Sao_Paulo';
  v_local_end timestamp := new.ends_at at time zone 'America/Sao_Paulo';
begin
  -- Aula PAGA só nasce pelas funções de pagamento (SECURITY DEFINER: current_user é o dono, não
  -- um papel do app) e sempre como reserva temporária. Qualquer outro caminho = aula de TESTE.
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

create function private.lessons_within_teacher_availability()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    -- Só um novo horário FUTURO de aula ativa é reagendamento (ajustes administrativos no passado não).
    if (new.starts_at is not distinct from old.starts_at and new.ends_at is not distinct from old.ends_at)
       or new.status not in ('scheduled', 'awaiting_payment') or new.starts_at <= pg_catalog.now() then
      return new;
    end if;
    -- Reagendamento aceito: mesma regra da reserva (bloqueio criado depois da proposta também barra).
    if not private.teacher_slot_allowed(new.teacher_id, new.starts_at, new.ends_at) then
      raise exception using errcode = 'P0001', message = 'reschedule_slot_invalid';
    end if;
    return new;
  end if;
  if not private.teacher_slot_allowed(new.teacher_id, new.starts_at, new.ends_at) then
    raise exception using errcode = 'check_violation', constraint = 'lessons_within_availability',
      message = 'horário fora da disponibilidade do professor';
  end if;
  return new;
end;
$$;
revoke all on function private.lessons_within_teacher_availability() from public, anon, authenticated;

create trigger lessons_within_teacher_availability
  before insert or update of starts_at, ends_at on public.lessons
  for each row execute function private.lessons_within_teacher_availability();

-- Proposta de reagendamento: mesma regra (extras valem; bloqueios barram).
create or replace function private.lesson_propose_reschedule(p_lesson uuid, p_starts timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.lesson_protection; v_role text; v_starts timestamptz; v_ends timestamptz;
  v_new_end timestamptz;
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
  if not private.teacher_slot_allowed(v.teacher_id, p_starts, v_new_end) then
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

-- Horários ocupados vistos pelo aluno: aulas ativas + bloqueios (sem motivo nem tipo).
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
    select r.s, r.e from (
      select l.starts_at as s, l.ends_at as e
        from public.lessons l
       where l.teacher_id = p_teacher and l.status in ('scheduled', 'awaiting_payment')
         and l.starts_at < p_to and l.ends_at > p_from
      union all
      select x.starts_at, x.ends_at
        from public.teacher_availability_exceptions x
       where x.teacher_id = p_teacher and x.kind = 'blocked'
         and x.starts_at < p_to and x.ends_at > p_from
    ) as r
    order by r.s;
end;
$$;

-- Horários extras de um professor publicado (ou do próprio), só intervalos.
create function private.teacher_extra_ranges(p_teacher uuid, p_from timestamptz, p_to timestamptz)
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
    select x.starts_at, x.ends_at
      from public.teacher_availability_exceptions x
     where x.teacher_id = p_teacher and x.kind = 'extra'
       and x.starts_at < p_to and x.ends_at > p_from
     order by x.starts_at;
end;
$$;
revoke all on function private.teacher_extra_ranges(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function private.teacher_extra_ranges(uuid, timestamptz, timestamptz) to edusearch_api;

-- ---------------------------------------------------------------------------------------------
-- 3. Portões do estágio "production" (beta fechado)
-- ---------------------------------------------------------------------------------------------
-- Admissão: a mesma allowlist do hook de cadastro. Vale mesmo com o hook desligado.
create function private.scheduling_admitted(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users as u
      join private.signup_allowlist as a on a.email = lower(btrim(u.email))
     where u.id = p_user
  )
$$;
revoke all on function private.scheduling_admitted(uuid) from public, anon, authenticated;
grant execute on function private.scheduling_admitted(uuid) to edusearch_api;

-- Documentos da contratação com versão VIGENTE (sem eles, nenhuma reserva em produção).
create function private.scheduling_legal_ready()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select count(distinct v.document) = 5
    from public.legal_document_versions as v
   where v.status = 'current'
     and v.document in ('termos-de-uso', 'politica-de-privacidade', 'termos-do-professor',
                        'cancelamento-reembolso', 'protecao-de-aula')
$$;
revoke all on function private.scheduling_legal_ready() from public, anon, authenticated;
grant execute on function private.scheduling_legal_ready() to edusearch_api;

-- ---------------------------------------------------------------------------------------------
-- 4. Categoria de formação VERIFICADA no perfil público
-- ---------------------------------------------------------------------------------------------
-- Só a categoria (graduado, especialista, graduação em andamento, tutor) do credenciamento
-- APROVADO de um professor publicado. Instituição, curso, documentos e dados pessoais continuam
-- privados. Formação em andamento nunca aparece como concluída.
create function private.teacher_public_credential(p_teacher uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select v.qualification_kind::text
    from private.teacher_verifications as v
    join public.teacher_profiles as t on t.user_id = v.teacher_id
   where v.teacher_id = p_teacher and v.status = 'approved'
     and (t.is_published or t.user_id = private.claims_sub())
$$;
revoke all on function private.teacher_public_credential(uuid) from public, anon, authenticated;
grant execute on function private.teacher_public_credential(uuid) to edusearch_api;
