-- EduSearch — Lesson Protection Engine V1.
--
-- Protege o aluno que pagou e impede que a parcela do professor fique elegível para saque antes
-- de a aula ser comprovadamente realizada. Detalhes em docs/lesson-protection.md.
--
-- Separação de estados (nenhum substitui o outro):
-- * public.lessons.status ............ agenda (awaiting_payment, scheduled, cancelled, expired)
-- * public.payment_intents.status .... cobrança (pending, paid, refunded, under_dispute ...)
-- * public.lesson_protection ......... realização da aula (check-ins, conclusão, não realização)
-- * public.lesson_disputes ........... contestações e sua resolução humana
-- * public.lesson_earnings ........... elegibilidade financeira da parcela do professor
--
-- Princípios:
-- * Nenhum valor novo é criado: lesson_earnings referencia payment_intents (teacher_share_cents)
--   e o ledger registra apenas TRANSIÇÕES de estado, sob bloqueio e sem duplicidade.
-- * Horários de check-in e de cada ação vêm de now() do servidor; o cliente nunca informa horário.
-- * Nada é concluído automaticamente sem evidência: conclusão automática só com check-in dos dois
--   participantes, relato de conclusão do professor e janela de contestação encerrada sem disputa.
-- * Nenhum reembolso é executado aqui: a resolução "refund_due" apenas abre a solicitação de
--   reembolso (refund_requests), processada pela operação.
-- * Saque: withdrawal_create passa a recusar valores acima do saldo ELEGÍVEL menos saques já
--   solicitados. O saldo creditado na subconta pelo split não é tratado como sacável.
-- * Aulas de teste (is_test, sem cobrança) não entram no motor.

-- ---------------------------------------------------------------------------------------------
-- Tipos e política versionada
-- ---------------------------------------------------------------------------------------------
create type public.lesson_delivery_status as enum (
  'scheduled', 'in_progress', 'awaiting_confirmation', 'completed', 'not_held', 'disputed', 'cancelled'
);
create type public.lesson_earning_state as enum ('pending_completion', 'blocked', 'eligible', 'refunded');

create table private.lesson_protection_policies (
  version                   text primary key check (version ~ '^lesson-protection-[0-9]{4}\.[0-9]{2}-v[0-9]+$'),
  active                    boolean not null default false,
  early_checkin_minutes     smallint not null check (early_checkin_minutes between 0 and 60),
  checkin_tolerance_minutes smallint not null check (checkin_tolerance_minutes between 5 and 60),
  contest_window_hours      smallint not null check (contest_window_hours between 24 and 720),
  created_at                timestamptz not null default now()
);
create unique index lesson_protection_policies_one_active on private.lesson_protection_policies (active) where active;
alter table private.lesson_protection_policies enable row level security;
revoke all on table private.lesson_protection_policies from public, anon, authenticated;
insert into private.lesson_protection_policies
  (version, active, early_checkin_minutes, checkin_tolerance_minutes, contest_window_hours)
values ('lesson-protection-2026.11-v1', true, 15, 15, 48);
comment on table private.lesson_protection_policies is
  'Política operacional (tolerância de check-in e janela de contestação). Não limita direitos legais do consumidor.';

-- ---------------------------------------------------------------------------------------------
-- Realização da aula
-- ---------------------------------------------------------------------------------------------
create table public.lesson_protection (
  lesson_id              uuid primary key references public.lessons (id) on delete cascade,
  intent_id              uuid not null unique references public.payment_intents (id) on delete restrict,
  teacher_id             uuid not null,
  student_id             uuid not null,
  policy_version         text not null references private.lesson_protection_policies (version),
  delivery_status        public.lesson_delivery_status not null default 'scheduled',
  teacher_checked_in_at  timestamptz,
  student_checked_in_at  timestamptz,
  teacher_reported_at    timestamptz,
  student_confirmed_at   timestamptz,
  contest_deadline       timestamptz not null,
  outcome_reason         text check (outcome_reason is null or outcome_reason in (
    'student_confirmed', 'evidence_window_elapsed', 'teacher_no_show', 'student_no_show',
    'admin_release', 'admin_refund_due', 'lesson_cancelled'
  )),
  completed_at           timestamptz,
  resolved_by            uuid references public.profiles (id) on delete restrict,
  resolution_justification text check (resolution_justification is null or char_length(resolution_justification) between 3 and 500),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint lesson_protection_people check (teacher_id <> student_id),
  constraint lesson_protection_completed check ((delivery_status = 'completed') = (completed_at is not null))
);
alter table public.lesson_protection enable row level security;
create index lesson_protection_teacher_idx on public.lesson_protection (teacher_id, delivery_status);
create index lesson_protection_student_idx on public.lesson_protection (student_id, delivery_status);
create index lesson_protection_open_idx on public.lesson_protection (delivery_status)
  where delivery_status in ('scheduled', 'in_progress', 'awaiting_confirmation', 'disputed', 'not_held');
create index lesson_protection_policy_idx on public.lesson_protection (policy_version);
create index lesson_protection_resolved_by_idx on public.lesson_protection (resolved_by) where resolved_by is not null;
create trigger lesson_protection_set_updated_at before update on public.lesson_protection
  for each row execute function private.set_updated_at();

create table public.lesson_protection_events (
  id          bigint generated always as identity primary key,
  lesson_id   uuid not null references public.lessons (id) on delete cascade,
  actor_kind  text not null check (actor_kind in ('student', 'teacher', 'service', 'admin')),
  actor_id    uuid,
  event       text not null check (event ~ '^[a-z]+(\.[a-z_]+)+$'),
  detail      jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object'),
  created_at  timestamptz not null default now(),
  constraint lesson_protection_events_actor check ((actor_kind = 'service') = (actor_id is null))
);
alter table public.lesson_protection_events enable row level security;
create index lesson_protection_events_lesson_idx on public.lesson_protection_events (lesson_id, id);

create table public.lesson_disputes (
  id               uuid primary key default gen_random_uuid(),
  lesson_id        uuid not null references public.lessons (id) on delete cascade,
  opened_by_role   public.account_role not null,
  opened_by        uuid not null,
  reason           text not null check (reason in (
    'teacher_absent', 'student_absent', 'lesson_incomplete', 'technical_issue', 'quality', 'other'
  )),
  description      text not null check (char_length(description) between 10 and 1000),
  counter_statement text check (counter_statement is null or char_length(counter_statement) between 10 and 1000),
  status           text not null default 'open' check (status in ('open', 'resolved')),
  resolution       text check (resolution is null or resolution in ('release_to_teacher', 'refund_due', 'rescheduled')),
  resolved_by      uuid references public.profiles (id) on delete restrict,
  resolution_justification text,
  resolved_at      timestamptz,
  created_at       timestamptz not null default now(),
  constraint lesson_disputes_resolved check (
    (status = 'resolved') = (resolved_at is not null) and (status = 'resolved') = (resolution is not null)
  )
);
alter table public.lesson_disputes enable row level security;
create unique index lesson_disputes_one_open on public.lesson_disputes (lesson_id) where status = 'open';
create index lesson_disputes_lesson_idx on public.lesson_disputes (lesson_id, created_at);
create index lesson_disputes_resolved_by_idx on public.lesson_disputes (resolved_by) where resolved_by is not null;

create table public.lesson_reschedule_requests (
  id             uuid primary key default gen_random_uuid(),
  lesson_id      uuid not null references public.lessons (id) on delete cascade,
  proposed_by_role public.account_role not null,
  proposed_by    uuid not null,
  new_starts_at  timestamptz not null,
  new_ends_at    timestamptz not null,
  status         text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'superseded')),
  decided_at     timestamptz,
  created_at     timestamptz not null default now(),
  constraint lesson_reschedule_range check (new_ends_at > new_starts_at),
  constraint lesson_reschedule_decided check ((status = 'pending') = (decided_at is null))
);
alter table public.lesson_reschedule_requests enable row level security;
create unique index lesson_reschedule_one_pending on public.lesson_reschedule_requests (lesson_id) where status = 'pending';
create index lesson_reschedule_lesson_idx on public.lesson_reschedule_requests (lesson_id);

-- Tópicos abordados e anotações autorizadas (privados aos participantes). Base futura do
-- Learning Engine: nada é gerado aqui, e sem conteúdo real nenhum resumo é produzido.
create table public.lesson_learning_notes (
  lesson_id       uuid primary key references public.lessons (id) on delete cascade,
  topics          text[] not null default '{}',
  notes           text check (notes is null or char_length(notes) <= 4000),
  student_consent boolean not null default false,
  consented_at    timestamptz,
  updated_at      timestamptz not null default now(),
  constraint lesson_learning_topics check (cardinality(topics) <= 20),
  constraint lesson_learning_consent check (student_consent = (consented_at is not null))
);
alter table public.lesson_learning_notes enable row level security;
create trigger lesson_learning_notes_set_updated_at before update on public.lesson_learning_notes
  for each row execute function private.set_updated_at();

create table private.learning_event_outbox (
  id                uuid primary key default gen_random_uuid(),
  lesson_id         uuid not null references public.lessons (id) on delete cascade,
  event_type        text not null check (event_type in ('lesson.completed')),
  content_available boolean not null,
  status            text not null default 'pending' check (status in ('pending', 'consumed', 'discarded')),
  created_at        timestamptz not null default now(),
  unique (lesson_id, event_type)
);
alter table private.learning_event_outbox enable row level security;
revoke all on table private.learning_event_outbox from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Elegibilidade financeira (sobre payment_intents; sem novo registro de valor)
-- ---------------------------------------------------------------------------------------------
create table public.lesson_earnings (
  intent_id     uuid primary key references public.payment_intents (id) on delete restrict,
  lesson_id     uuid references public.lessons (id) on delete set null,
  teacher_id    uuid not null,
  environment   public.payment_environment not null,
  amount_cents  integer not null check (amount_cents >= 0),
  -- teacher_subaccount: o split já creditou a parcela na subconta do professor (exposição da
  -- plataforma enquanto a aula não for concluída); platform: o valor está com a EduSearch.
  custody       text not null check (custody in ('teacher_subaccount', 'platform')),
  state         public.lesson_earning_state not null,
  eligible_at   timestamptz,
  updated_at    timestamptz not null default now(),
  constraint lesson_earnings_eligible check ((state = 'eligible') = (eligible_at is not null))
);
alter table public.lesson_earnings enable row level security;
create index lesson_earnings_teacher_idx on public.lesson_earnings (teacher_id, environment, state);
create index lesson_earnings_lesson_idx on public.lesson_earnings (lesson_id);
create trigger lesson_earnings_set_updated_at before update on public.lesson_earnings
  for each row execute function private.set_updated_at();

create table private.lesson_earnings_ledger (
  id           bigint generated always as identity primary key,
  intent_id    uuid not null references public.payment_intents (id) on delete restrict,
  from_state   public.lesson_earning_state,
  to_state     public.lesson_earning_state not null,
  amount_cents integer not null,
  actor        text not null check (actor in ('service', 'student', 'teacher', 'admin', 'gateway', 'backfill')),
  reason       text not null check (char_length(reason) between 3 and 80),
  created_at   timestamptz not null default now(),
  constraint lesson_earnings_ledger_change check (from_state is distinct from to_state)
);
alter table private.lesson_earnings_ledger enable row level security;
revoke all on table private.lesson_earnings_ledger from public, anon, authenticated;
create index lesson_earnings_ledger_intent_idx on private.lesson_earnings_ledger (intent_id, id);

-- Leitura pelos participantes; nenhuma escrita pelos papéis do app.
revoke all on table public.lesson_protection, public.lesson_protection_events, public.lesson_disputes,
  public.lesson_reschedule_requests, public.lesson_learning_notes, public.lesson_earnings
  from public, anon, authenticated;
grant select on public.lesson_protection, public.lesson_protection_events, public.lesson_disputes,
  public.lesson_reschedule_requests, public.lesson_learning_notes to authenticated;
grant select on public.lesson_earnings to authenticated;

create policy lesson_protection_select_participant on public.lesson_protection
  for select to authenticated using ((select auth.uid()) in (teacher_id, student_id));
create policy lesson_protection_events_select_participant on public.lesson_protection_events
  for select to authenticated using (exists (
    select 1 from public.lesson_protection lp
     where lp.lesson_id = lesson_protection_events.lesson_id
       and (select auth.uid()) in (lp.teacher_id, lp.student_id)));
create policy lesson_disputes_select_participant on public.lesson_disputes
  for select to authenticated using (exists (
    select 1 from public.lesson_protection lp
     where lp.lesson_id = lesson_disputes.lesson_id
       and (select auth.uid()) in (lp.teacher_id, lp.student_id)));
create policy lesson_reschedule_select_participant on public.lesson_reschedule_requests
  for select to authenticated using (exists (
    select 1 from public.lesson_protection lp
     where lp.lesson_id = lesson_reschedule_requests.lesson_id
       and (select auth.uid()) in (lp.teacher_id, lp.student_id)));
create policy lesson_learning_notes_select_participant on public.lesson_learning_notes
  for select to authenticated using (exists (
    select 1 from public.lesson_protection lp
     where lp.lesson_id = lesson_learning_notes.lesson_id
       and (select auth.uid()) in (lp.teacher_id, lp.student_id)));
-- Parcela financeira: somente o próprio professor.
create policy lesson_earnings_select_teacher on public.lesson_earnings
  for select to authenticated using (teacher_id = (select auth.uid()));

-- ---------------------------------------------------------------------------------------------
-- Núcleo: eventos, elegibilidade e criação da proteção
-- ---------------------------------------------------------------------------------------------
create function private.lesson_protection_log(
  p_lesson uuid, p_actor_kind text, p_actor uuid, p_event text, p_detail jsonb
) returns void language sql security definer set search_path = '' as $$
  insert into public.lesson_protection_events (lesson_id, actor_kind, actor_id, event, detail)
  values (p_lesson, p_actor_kind, case when p_actor_kind = 'service' then null else p_actor end,
          p_event, coalesce(p_detail, '{}'::jsonb));
$$;

/** Recalcula o estado financeiro da parcela a partir da cobrança e da realização da aula. */
create function private.lesson_earnings_sync(p_intent uuid, p_actor text, p_reason text)
returns public.lesson_earning_state
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pay public.payment_intents;
  v_delivery public.lesson_delivery_status;
  v_current public.lesson_earnings;
  v_target public.lesson_earning_state;
begin
  select * into v_pay from public.payment_intents as p where p.id = p_intent for update;
  if not found or v_pay.status not in ('paid', 'under_dispute', 'refunded') then
    return null;
  end if;
  select lp.delivery_status into v_delivery from public.lesson_protection as lp where lp.intent_id = p_intent;
  if v_delivery is null then
    -- Sem proteção (aula ainda reservando, horário perdido, cancelada ou apagada): nunca elegível.
    select case when l.status in ('awaiting_payment', 'scheduled') then 'scheduled' else 'cancelled' end::public.lesson_delivery_status
      into v_delivery from public.lessons as l where l.id = v_pay.lesson_id;
    v_delivery := coalesce(v_delivery, 'cancelled');
  end if;
  v_target := case
    when v_pay.status = 'refunded' then 'refunded'
    -- MED/contestação no gateway: valor bloqueado até a resolução do provedor.
    when v_pay.status = 'under_dispute' then 'blocked'
    when v_delivery = 'completed' then 'eligible'
    when v_delivery in ('disputed', 'not_held', 'cancelled') then 'blocked'
    else 'pending_completion'
  end::public.lesson_earning_state;

  select * into v_current from public.lesson_earnings as e where e.intent_id = p_intent for update;
  if not found then
    insert into public.lesson_earnings (intent_id, lesson_id, teacher_id, environment, amount_cents, custody, state, eligible_at)
    values (v_pay.id, v_pay.lesson_id, v_pay.teacher_id, v_pay.environment, v_pay.teacher_share_cents,
            case when exists (select 1 from public.payment_splits as s where s.intent_id = v_pay.id)
                 then 'teacher_subaccount' else 'platform' end,
            v_target, case when v_target = 'eligible' then pg_catalog.now() end);
    insert into private.lesson_earnings_ledger (intent_id, from_state, to_state, amount_cents, actor, reason)
    values (v_pay.id, null, v_target, v_pay.teacher_share_cents, p_actor, p_reason);
    return v_target;
  end if;
  if v_current.state = v_target then
    return v_target;
  end if;
  update public.lesson_earnings as e
     set state = v_target,
         eligible_at = case when v_target = 'eligible' then pg_catalog.now() end
   where e.intent_id = p_intent;
  insert into private.lesson_earnings_ledger (intent_id, from_state, to_state, amount_cents, actor, reason)
  values (p_intent, v_current.state, v_target, v_current.amount_cents, p_actor, p_reason);
  return v_target;
end;
$$;

/** Cria a proteção de uma aula paga (idempotente). */
create function private.lesson_protection_ensure(p_intent uuid, p_actor text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pay public.payment_intents;
  v_lesson public.lessons;
  v_policy private.lesson_protection_policies;
begin
  select * into v_pay from public.payment_intents as p where p.id = p_intent;
  if not found or v_pay.lesson_id is null or v_pay.status not in ('paid', 'under_dispute', 'refunded') then
    return;
  end if;
  select * into v_lesson from public.lessons as l where l.id = v_pay.lesson_id;
  if not found or v_lesson.is_test then
    return;
  end if;
  -- payment_confirm marca a cobrança como paga ANTES de reagendar a aula: enquanto ela não estiver
  -- agendada (ou cancelada), só a elegibilidade é registrada; a proteção nasce com o agendamento.
  if v_lesson.status not in ('scheduled', 'cancelled') then
    perform private.lesson_earnings_sync(v_pay.id, case when p_actor = 'backfill' then 'backfill' else 'gateway' end,
                                         'payment_' || v_pay.status::text);
    return;
  end if;
  select * into v_policy from private.lesson_protection_policies as pol where pol.active;
  insert into public.lesson_protection (lesson_id, intent_id, teacher_id, student_id, policy_version,
                                        delivery_status, contest_deadline, outcome_reason)
  values (v_lesson.id, v_pay.id, v_lesson.teacher_id, v_lesson.student_id, v_policy.version,
          case when v_lesson.status = 'cancelled' then 'cancelled' else 'scheduled' end::public.lesson_delivery_status,
          v_lesson.ends_at + pg_catalog.make_interval(hours => v_policy.contest_window_hours),
          case when v_lesson.status = 'cancelled' then 'lesson_cancelled' end)
  on conflict (lesson_id) do nothing;
  if found then
    perform private.lesson_protection_log(v_lesson.id, 'service', null, 'protection.started',
      jsonb_build_object('policy_version', v_policy.version, 'source', p_actor));
  end if;
  perform private.lesson_earnings_sync(v_pay.id, case when p_actor = 'backfill' then 'backfill' else 'gateway' end,
                                       'payment_' || v_pay.status::text);
end;
$$;

-- Pagamento confirmado/reembolsado/em disputa → proteção e elegibilidade.
create function private.lesson_protection_on_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('paid', 'under_dispute', 'refunded') then
    perform private.lesson_protection_ensure(new.id, 'payment');
  end if;
  return null;
end;
$$;
create trigger payment_intents_lesson_protection
  after update of status on public.payment_intents
  for each row when (old.status is distinct from new.status)
  execute function private.lesson_protection_on_payment();

-- Mudança na realização da aula → elegibilidade (e evento para o Learning Engine).
create function private.lesson_protection_on_delivery()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lesson_earnings_sync(new.intent_id, 'service', 'delivery_' || new.delivery_status::text);
  if new.delivery_status = 'completed' then
    insert into private.learning_event_outbox (lesson_id, event_type, content_available)
    values (new.lesson_id, 'lesson.completed', exists (
      select 1 from public.lesson_learning_notes as n
       where n.lesson_id = new.lesson_id and n.student_consent and cardinality(n.topics) > 0))
    on conflict (lesson_id, event_type) do nothing;
  end if;
  return null;
end;
$$;
create trigger lesson_protection_delivery_changed
  after update of delivery_status on public.lesson_protection
  for each row when (old.delivery_status is distinct from new.delivery_status)
  execute function private.lesson_protection_on_delivery();

-- Aula agendada após o Pix → proteção criada. Aula cancelada → proteção cancelada (a solicitação
-- de reembolso já nasce no fluxo de pagamento). Horário perdido/expirado → parcela bloqueada.
create function private.lesson_protection_on_lesson_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_intent uuid;
begin
  select p.id into v_intent from public.payment_intents as p
   where p.lesson_id = new.id and p.status in ('paid', 'under_dispute', 'refunded');
  if v_intent is null then
    return null;
  end if;
  if new.status = 'scheduled' then
    perform private.lesson_protection_ensure(v_intent, 'lesson');
    return null;
  end if;
  if new.status <> 'cancelled' then
    perform private.lesson_earnings_sync(v_intent, 'service', 'lesson_' || new.status::text);
    return null;
  end if;
  update public.lesson_protection as lp
     set delivery_status = 'cancelled', outcome_reason = 'lesson_cancelled', completed_at = null
   where lp.lesson_id = new.id and lp.delivery_status not in ('completed', 'cancelled');
  if found then
    perform private.lesson_protection_log(new.id, 'service', null, 'lesson.cancelled',
      jsonb_build_object('cancelled_by_role', new.cancelled_by_role));
  else
    perform private.lesson_earnings_sync(v_intent, 'service', 'lesson_cancelled');
  end if;
  return null;
end;
$$;
create trigger lessons_protection_status
  after update of status on public.lessons
  for each row when (old.status is distinct from new.status and not new.is_test)
  execute function private.lesson_protection_on_lesson_status();

/**
 * Transições por tempo (sem ação humana): andamento, aguardando confirmação e conclusão por
 * evidência. Conclusão automática exige os dois check-ins, o relato do professor e a janela de
 * contestação encerrada sem disputa aberta. Sem isso a aula fica aguardando confirmação/revisão.
 */
create function private.lesson_protection_refresh(p_lesson uuid)
returns public.lesson_delivery_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.lesson_protection;
  v_starts timestamptz;
  v_ends timestamptz;
  v_now timestamptz := pg_catalog.now();
  v_next public.lesson_delivery_status;
begin
  select * into v from public.lesson_protection as lp where lp.lesson_id = p_lesson for update;
  if not found then
    return null;
  end if;
  select l.starts_at, l.ends_at into v_starts, v_ends from public.lessons as l where l.id = p_lesson;
  v_next := v.delivery_status;
  if v_next = 'scheduled' and v_now >= v_starts and v_now < v_ends and v.teacher_checked_in_at is not null then
    v_next := 'in_progress';
  end if;
  if v_next in ('scheduled', 'in_progress') and v_now >= v_ends then
    v_next := 'awaiting_confirmation';
  end if;
  if v_next = 'awaiting_confirmation'
     and v_now > v.contest_deadline
     and v.teacher_reported_at is not null
     and v.teacher_checked_in_at is not null
     and v.student_checked_in_at is not null
     and not exists (select 1 from public.lesson_disputes as d where d.lesson_id = p_lesson and d.status = 'open') then
    update public.lesson_protection as lp
       set delivery_status = 'completed', completed_at = v_now, outcome_reason = 'evidence_window_elapsed'
     where lp.lesson_id = p_lesson;
    perform private.lesson_protection_log(p_lesson, 'service', null, 'lesson.completed',
      jsonb_build_object('rule', 'both_checkins_teacher_report_window_elapsed', 'policy_version', v.policy_version));
    return 'completed';
  end if;
  if v_next is distinct from v.delivery_status then
    update public.lesson_protection as lp set delivery_status = v_next where lp.lesson_id = p_lesson;
    perform private.lesson_protection_log(p_lesson, 'service', null, 'lesson.' || v_next::text, '{}'::jsonb);
  end if;
  return v_next;
end;
$$;

/** Atualiza as aulas do usuário autenticado que dependem do relógio (antes de listar). */
create function private.lesson_protection_refresh_mine()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.claims_sub();
  v_count integer := 0;
  r record;
begin
  if v_uid is null then
    return 0;
  end if;
  for r in
    select lp.lesson_id from public.lesson_protection as lp join public.lessons as l on l.id = lp.lesson_id
     where v_uid in (lp.teacher_id, lp.student_id)
       and ((lp.delivery_status in ('scheduled', 'in_progress') and l.starts_at <= pg_catalog.now())
            or (lp.delivery_status = 'awaiting_confirmation' and lp.contest_deadline < pg_catalog.now()))
     order by l.starts_at limit 50
  loop
    perform private.lesson_protection_refresh(r.lesson_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Carrega a proteção bloqueada e o papel do usuário autenticado na aula.
create function private.lesson_protection_lock(p_lesson uuid, out o_role text, out o_starts timestamptz, out o_ends timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.claims_sub();
  v_teacher uuid;
  v_student uuid;
begin
  -- Verifica a participação ANTES de qualquer escrita (inclusive transições por tempo).
  select lp.teacher_id, lp.student_id into v_teacher, v_student
    from public.lesson_protection as lp where lp.lesson_id = p_lesson for update;
  if not found or v_uid is null or v_uid not in (v_teacher, v_student) then
    raise exception using errcode = 'P0002', message = 'lesson_not_found';
  end if;
  perform private.lesson_protection_refresh(p_lesson);
  o_role := case when v_uid = v_teacher then 'teacher' else 'student' end;
  select l.starts_at, l.ends_at into o_starts, o_ends from public.lessons as l where l.id = p_lesson;
end;
$$;

create function private.lesson_protection_policy(p_version text)
returns private.lesson_protection_policies
language sql stable security definer set search_path = '' as $$
  select * from private.lesson_protection_policies as pol where pol.version = p_version;
$$;

create function private.lesson_protection_notify(p_lesson uuid, p_recipient uuid, p_event text, p_template text, p_extra jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_name text; v_subject text;
begin
  select p.display_name into v_name from public.profiles as p where p.id = p_recipient;
  select s.name into v_subject from public.lessons as l join public.subjects as s on s.id = l.subject_id where l.id = p_lesson;
  perform private.notification_enqueue_for_user(
    p_event, p_lesson, p_recipient, p_template,
    jsonb_build_object('NOME', coalesce(v_name, 'Olá'), 'DISCIPLINA', coalesce(v_subject, 'Aula')) || coalesce(p_extra, '{}'::jsonb),
    p_event || ':' || p_lesson::text || ':' || p_recipient::text || ':' || pg_catalog.md5(coalesce(p_extra::text, ''))
  );
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Ações dos participantes (claims do JWT verificadas pela API; horário sempre do servidor)
-- ---------------------------------------------------------------------------------------------
create function private.lesson_check_in(p_lesson uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.lesson_protection; v_role text; v_starts timestamptz; v_ends timestamptz;
  v_policy private.lesson_protection_policies;
  v_now timestamptz := pg_catalog.now();
  v_late boolean;
begin
  select o.o_role, o.o_starts, o.o_ends into v_role, v_starts, v_ends from private.lesson_protection_lock(p_lesson) as o;
  select * into v from public.lesson_protection as lp where lp.lesson_id = p_lesson;
  v_policy := private.lesson_protection_policy(v.policy_version);
  if v.delivery_status not in ('scheduled', 'in_progress') then
    raise exception using errcode = 'P0001', message = 'lesson_action_not_allowed';
  end if;
  if v_now < v_starts - pg_catalog.make_interval(mins => v_policy.early_checkin_minutes) or v_now >= v_ends then
    raise exception using errcode = 'P0001', message = 'checkin_window_closed';
  end if;
  if (v_role = 'teacher' and v.teacher_checked_in_at is not null)
     or (v_role = 'student' and v.student_checked_in_at is not null) then
    return jsonb_build_object('checked_in', true, 'repeated', true);
  end if;
  v_late := v_now > v_starts + pg_catalog.make_interval(mins => v_policy.checkin_tolerance_minutes);
  update public.lesson_protection as lp
     set teacher_checked_in_at = case when v_role = 'teacher' then v_now else lp.teacher_checked_in_at end,
         student_checked_in_at = case when v_role = 'student' then v_now else lp.student_checked_in_at end
   where lp.lesson_id = p_lesson;
  perform private.lesson_protection_log(p_lesson, v_role, private.claims_sub(), 'attendance.checked_in',
    jsonb_build_object('late', v_late, 'minutes_from_start', round(extract(epoch from (v_now - v_starts)) / 60)));
  perform private.lesson_protection_refresh(p_lesson);
  return jsonb_build_object('checked_in', true, 'repeated', false, 'late', v_late);
end;
$$;

/** Professor informa a conclusão (com tópicos e anotações opcionais). Não conclui sozinho. */
create function private.lesson_report_completion(p_lesson uuid, p_topics text[], p_notes text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.lesson_protection; v_role text; v_starts timestamptz; v_ends timestamptz;
  v_policy private.lesson_protection_policies;
  v_topics text[];
begin
  select o.o_role, o.o_starts, o.o_ends into v_role, v_starts, v_ends from private.lesson_protection_lock(p_lesson) as o;
  select * into v from public.lesson_protection as lp where lp.lesson_id = p_lesson;
  v_policy := private.lesson_protection_policy(v.policy_version);
  if v_role <> 'teacher' then
    raise exception using errcode = 'P0001', message = 'lesson_action_not_allowed';
  end if;
  if v.delivery_status not in ('scheduled', 'in_progress', 'awaiting_confirmation') or v.teacher_reported_at is not null then
    raise exception using errcode = 'P0001', message = 'lesson_action_not_allowed';
  end if;
  if v.teacher_checked_in_at is null then
    raise exception using errcode = 'P0001', message = 'checkin_required';
  end if;
  if pg_catalog.now() < v_ends - pg_catalog.make_interval(mins => v_policy.checkin_tolerance_minutes) then
    raise exception using errcode = 'P0001', message = 'lesson_not_finished';
  end if;
  select coalesce(array_agg(left(btrim(t.topic), 120)) filter (where btrim(t.topic) <> ''), '{}')
    into v_topics from unnest(coalesce(p_topics, '{}')) as t(topic);
  if cardinality(v_topics) > 20 or char_length(coalesce(p_notes, '')) > 4000 then
    raise exception using errcode = 'P0001', message = 'learning_notes_invalid';
  end if;
  update public.lesson_protection as lp
     set teacher_reported_at = pg_catalog.now(),
         delivery_status = case when lp.delivery_status = 'awaiting_confirmation' then lp.delivery_status else 'awaiting_confirmation' end
   where lp.lesson_id = p_lesson;
  insert into public.lesson_learning_notes as n (lesson_id, topics, notes)
  values (p_lesson, v_topics, nullif(btrim(coalesce(p_notes, '')), ''))
  on conflict (lesson_id) do update set topics = excluded.topics, notes = excluded.notes;
  perform private.lesson_protection_log(p_lesson, 'teacher', private.claims_sub(), 'lesson.completion_reported',
    jsonb_build_object('topics', cardinality(v_topics), 'has_notes', p_notes is not null and btrim(p_notes) <> ''));
  perform private.lesson_protection_notify(p_lesson, v.student_id, 'lesson.confirmation_requested',
    'edusearch-aula-confirmar-v1', '{}'::jsonb);
  return jsonb_build_object('reported', true);
end;
$$;

/** Aluno confirma que a aula aconteceu: única conclusão imediata feita por participante. */
create function private.lesson_confirm_completion(p_lesson uuid, p_learning_consent boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.lesson_protection; v_role text; v_starts timestamptz; v_ends timestamptz;
begin
  select o.o_role, o.o_starts, o.o_ends into v_role, v_starts, v_ends from private.lesson_protection_lock(p_lesson) as o;
  select * into v from public.lesson_protection as lp where lp.lesson_id = p_lesson;
  if v_role <> 'student' or v.delivery_status not in ('scheduled', 'in_progress', 'awaiting_confirmation')
     or pg_catalog.now() < v_starts then
    raise exception using errcode = 'P0001', message = 'lesson_action_not_allowed';
  end if;
  if exists (select 1 from public.lesson_disputes as d where d.lesson_id = p_lesson and d.status = 'open') then
    raise exception using errcode = 'P0001', message = 'dispute_already_open';
  end if;
  if coalesce(p_learning_consent, false) then
    insert into public.lesson_learning_notes as n (lesson_id, student_consent, consented_at)
    values (p_lesson, true, pg_catalog.now())
    on conflict (lesson_id) do update set student_consent = true, consented_at = coalesce(n.consented_at, pg_catalog.now());
  end if;
  update public.lesson_protection as lp
     set delivery_status = 'completed', student_confirmed_at = pg_catalog.now(), completed_at = pg_catalog.now(),
         outcome_reason = 'student_confirmed'
   where lp.lesson_id = p_lesson;
  perform private.lesson_protection_log(p_lesson, 'student', private.claims_sub(), 'lesson.completed',
    jsonb_build_object('rule', 'student_confirmed', 'learning_consent', coalesce(p_learning_consent, false)));
  return jsonb_build_object('completed', true);
end;
$$;

/**
 * Contestação, inclusive ausência da outra parte. Ausência só vira "não realizada" quando quem
 * informa fez check-in e a outra parte não fez até o fim da tolerância; caso contrário a aula fica
 * "contestada". Em ambos os casos a parcela é bloqueada e a resolução é humana.
 */
create function private.lesson_open_dispute(p_lesson uuid, p_reason text, p_description text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.lesson_protection; v_role text; v_starts timestamptz; v_ends timestamptz;
  v_policy private.lesson_protection_policies;
  v_now timestamptz := pg_catalog.now();
  v_next public.lesson_delivery_status := 'disputed';
  v_outcome text;
  v_dispute uuid;
begin
  select o.o_role, o.o_starts, o.o_ends into v_role, v_starts, v_ends from private.lesson_protection_lock(p_lesson) as o;
  select * into v from public.lesson_protection as lp where lp.lesson_id = p_lesson;
  v_policy := private.lesson_protection_policy(v.policy_version);
  if p_reason is null or p_reason not in ('teacher_absent', 'student_absent', 'lesson_incomplete', 'technical_issue', 'quality', 'other')
     or (p_reason = 'teacher_absent' and v_role <> 'student') or (p_reason = 'student_absent' and v_role <> 'teacher') then
    raise exception using errcode = 'P0001', message = 'dispute_reason_invalid';
  end if;
  if char_length(btrim(coalesce(p_description, ''))) not between 10 and 1000 then
    raise exception using errcode = 'P0001', message = 'dispute_description_invalid';
  end if;
  if v.delivery_status in ('cancelled', 'disputed', 'not_held') then
    raise exception using errcode = 'P0001', message = 'dispute_already_open';
  end if;
  if v.resolved_by is not null then
    raise exception using errcode = 'P0001', message = 'lesson_already_resolved';
  end if;
  if v_now < v_starts then
    raise exception using errcode = 'P0001', message = 'lesson_not_started';
  end if;
  if p_reason in ('teacher_absent', 'student_absent')
     and v_now < v_starts + pg_catalog.make_interval(mins => v_policy.checkin_tolerance_minutes) then
    raise exception using errcode = 'P0001', message = 'absence_tolerance_pending';
  end if;
  if v_now > v.contest_deadline then
    raise exception using errcode = 'P0001', message = 'contest_window_closed';
  end if;
  if p_reason = 'teacher_absent' and v.teacher_checked_in_at is null and v.student_checked_in_at is not null then
    v_next := 'not_held'; v_outcome := 'teacher_no_show';
  elsif p_reason = 'student_absent' and v.student_checked_in_at is null and v.teacher_checked_in_at is not null then
    v_next := 'not_held'; v_outcome := 'student_no_show';
  end if;
  insert into public.lesson_disputes (lesson_id, opened_by_role, opened_by, reason, description)
  values (p_lesson, v_role::public.account_role, private.claims_sub(), p_reason, btrim(p_description))
  returning id into v_dispute;
  update public.lesson_protection as lp
     set delivery_status = v_next, outcome_reason = v_outcome, completed_at = null
   where lp.lesson_id = p_lesson;
  perform private.lesson_protection_log(p_lesson, v_role, private.claims_sub(), 'dispute.opened',
    jsonb_build_object('reason', p_reason, 'resulting_status', v_next,
                       'teacher_checked_in', v.teacher_checked_in_at is not null,
                       'student_checked_in', v.student_checked_in_at is not null));
  perform private.lesson_protection_notify(p_lesson,
    case when v_role = 'teacher' then v.student_id else v.teacher_id end,
    'lesson.dispute_opened', 'edusearch-aula-contestada-v1', '{}'::jsonb);
  return jsonb_build_object('dispute_id', v_dispute, 'delivery_status', v_next);
end;
$$;

/** A outra parte registra a sua versão (uma vez). */
create function private.lesson_dispute_respond(p_lesson uuid, p_statement text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.lesson_protection; v_role text; v_starts timestamptz; v_ends timestamptz;
  v_dispute public.lesson_disputes;
begin
  select o.o_role, o.o_starts, o.o_ends into v_role, v_starts, v_ends from private.lesson_protection_lock(p_lesson) as o;
  select * into v from public.lesson_protection as lp where lp.lesson_id = p_lesson;
  select * into v_dispute from public.lesson_disputes as d where d.lesson_id = p_lesson and d.status = 'open' for update;
  if not found or v_dispute.opened_by_role::text = v_role or v_dispute.counter_statement is not null then
    raise exception using errcode = 'P0001', message = 'lesson_action_not_allowed';
  end if;
  if char_length(btrim(coalesce(p_statement, ''))) not between 10 and 1000 then
    raise exception using errcode = 'P0001', message = 'dispute_description_invalid';
  end if;
  update public.lesson_disputes as d set counter_statement = btrim(p_statement) where d.id = v_dispute.id;
  perform private.lesson_protection_log(p_lesson, v_role, private.claims_sub(), 'dispute.responded', '{}'::jsonb);
  return jsonb_build_object('responded', true);
end;
$$;

/** Proposta de novo horário (mesma duração, dentro da disponibilidade do professor). */
create function private.lesson_propose_reschedule(p_lesson uuid, p_starts timestamptz)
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

create function private.lesson_answer_reschedule(p_lesson uuid, p_request uuid, p_accept boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.lesson_protection; v_role text; v_starts timestamptz; v_ends timestamptz;
  v_req public.lesson_reschedule_requests;
  v_policy private.lesson_protection_policies;
begin
  select o.o_role, o.o_starts, o.o_ends into v_role, v_starts, v_ends from private.lesson_protection_lock(p_lesson) as o;
  select * into v from public.lesson_protection as lp where lp.lesson_id = p_lesson;
  select * into v_req from public.lesson_reschedule_requests as r
   where r.id = p_request and r.lesson_id = p_lesson and r.status = 'pending' for update;
  if not found or v_req.proposed_by_role::text = v_role then
    raise exception using errcode = 'P0001', message = 'lesson_action_not_allowed';
  end if;
  if not coalesce(p_accept, false) then
    update public.lesson_reschedule_requests as r set status = 'declined', decided_at = pg_catalog.now() where r.id = p_request;
    perform private.lesson_protection_log(p_lesson, v_role, private.claims_sub(), 'reschedule.declined', '{}'::jsonb);
    return jsonb_build_object('accepted', false);
  end if;
  if v_req.new_starts_at <= pg_catalog.now() or v.delivery_status not in ('scheduled', 'not_held', 'disputed') then
    raise exception using errcode = 'P0001', message = 'reschedule_slot_invalid';
  end if;
  v_policy := private.lesson_protection_policy(v.policy_version);
  begin
    update public.lessons as l
       set starts_at = v_req.new_starts_at, ends_at = v_req.new_ends_at, calendar_sync_status = 'pending'
     where l.id = p_lesson and l.status = 'scheduled';
    if not found then
      raise exception using errcode = 'P0001', message = 'reschedule_slot_invalid';
    end if;
  exception when exclusion_violation then
    raise exception using errcode = 'P0001', message = 'reschedule_slot_unavailable';
  end;
  update public.lesson_reschedule_requests as r set status = 'accepted', decided_at = pg_catalog.now() where r.id = p_request;
  update public.lesson_disputes as d
     set status = 'resolved', resolution = 'rescheduled', resolved_at = pg_catalog.now(),
         resolution_justification = 'Novo horário aceito pelos participantes.'
   where d.lesson_id = p_lesson and d.status = 'open';
  update public.lesson_protection as lp
     set delivery_status = 'scheduled', teacher_checked_in_at = null, student_checked_in_at = null,
         teacher_reported_at = null, student_confirmed_at = null, outcome_reason = null, completed_at = null,
         contest_deadline = v_req.new_ends_at + pg_catalog.make_interval(hours => v_policy.contest_window_hours)
   where lp.lesson_id = p_lesson;
  perform private.lesson_protection_log(p_lesson, v_role, private.claims_sub(), 'reschedule.accepted',
    jsonb_build_object('previous_starts_at', v_starts, 'new_starts_at', v_req.new_starts_at));
  return jsonb_build_object('accepted', true, 'starts_at', v_req.new_starts_at, 'ends_at', v_req.new_ends_at);
end;
$$;

/** Estado completo para o participante, com as ações permitidas calculadas no servidor. */
create function private.lesson_protection_view(p_lesson uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.lesson_protection; v_role text; v_starts timestamptz; v_ends timestamptz;
  v_policy private.lesson_protection_policies;
  v_now timestamptz := pg_catalog.now();
  v_open public.lesson_disputes;
  v_pending public.lesson_reschedule_requests;
  v_earning public.lesson_earnings;
  v_active boolean;
  v_window_open boolean;
begin
  select o.o_role, o.o_starts, o.o_ends into v_role, v_starts, v_ends from private.lesson_protection_lock(p_lesson) as o;
  select * into v from public.lesson_protection as lp where lp.lesson_id = p_lesson;
  v_policy := private.lesson_protection_policy(v.policy_version);
  select * into v_open from public.lesson_disputes as d where d.lesson_id = p_lesson order by d.created_at desc limit 1;
  select * into v_pending from public.lesson_reschedule_requests as r where r.lesson_id = p_lesson and r.status = 'pending';
  v_active := v.delivery_status in ('scheduled', 'in_progress');
  v_window_open := v_now >= v_starts and v_now <= v.contest_deadline and v.resolved_by is null
                   and v.delivery_status not in ('cancelled', 'disputed', 'not_held');
  if v_role = 'teacher' then
    select * into v_earning from public.lesson_earnings as e where e.intent_id = v.intent_id;
  end if;
  return jsonb_build_object(
    'lesson_id', v.lesson_id,
    'role', v_role,
    'delivery_status', v.delivery_status,
    'outcome_reason', v.outcome_reason,
    'starts_at', v_starts,
    'ends_at', v_ends,
    'policy', jsonb_build_object('version', v_policy.version, 'early_checkin_minutes', v_policy.early_checkin_minutes,
                                 'checkin_tolerance_minutes', v_policy.checkin_tolerance_minutes,
                                 'contest_window_hours', v_policy.contest_window_hours),
    'checkin_opens_at', v_starts - pg_catalog.make_interval(mins => v_policy.early_checkin_minutes),
    'contest_deadline', v.contest_deadline,
    'teacher_checked_in_at', v.teacher_checked_in_at,
    'student_checked_in_at', v.student_checked_in_at,
    'teacher_reported_at', v.teacher_reported_at,
    'student_confirmed_at', v.student_confirmed_at,
    'completed_at', v.completed_at,
    'resolution_justification', v.resolution_justification,
    'dispute', case when v_open.id is null then null else jsonb_build_object(
      'id', v_open.id, 'status', v_open.status, 'reason', v_open.reason, 'opened_by_role', v_open.opened_by_role,
      'description', v_open.description, 'counter_statement', v_open.counter_statement,
      'resolution', v_open.resolution, 'resolution_justification', v_open.resolution_justification,
      'created_at', v_open.created_at, 'resolved_at', v_open.resolved_at) end,
    'reschedule', case when v_pending.id is null then null else jsonb_build_object(
      'id', v_pending.id, 'proposed_by_role', v_pending.proposed_by_role, 'new_starts_at', v_pending.new_starts_at,
      'new_ends_at', v_pending.new_ends_at, 'can_answer', v_pending.proposed_by_role::text <> v_role) end,
    'earning', case when v_earning.intent_id is null then null else jsonb_build_object(
      'amount_cents', v_earning.amount_cents, 'state', v_earning.state, 'eligible_at', v_earning.eligible_at) end,
    'notes', (select jsonb_build_object('topics', n.topics, 'notes', n.notes, 'student_consent', n.student_consent)
                from public.lesson_learning_notes as n where n.lesson_id = p_lesson),
    'actions', jsonb_build_object(
      'check_in', v_active and v_now >= v_starts - pg_catalog.make_interval(mins => v_policy.early_checkin_minutes) and v_now < v_ends
                  and (case when v_role = 'teacher' then v.teacher_checked_in_at else v.student_checked_in_at end) is null,
      'report_completion', v_role = 'teacher' and v.teacher_reported_at is null and v.teacher_checked_in_at is not null
                  and v.delivery_status in ('scheduled', 'in_progress', 'awaiting_confirmation')
                  and v_now >= v_ends - pg_catalog.make_interval(mins => v_policy.checkin_tolerance_minutes),
      'confirm_completion', v_role = 'student' and v_now >= v_starts
                  and v.delivery_status in ('scheduled', 'in_progress', 'awaiting_confirmation'),
      'report_absence', v_window_open and v_now >= v_starts + pg_catalog.make_interval(mins => v_policy.checkin_tolerance_minutes),
      'dispute', v_window_open and v.resolved_by is null,
      'respond_dispute', v_open.id is not null and v_open.status = 'open' and v_open.opened_by_role::text <> v_role
                  and v_open.counter_statement is null,
      'propose_reschedule', v.delivery_status in ('not_held', 'disputed') or (v.delivery_status = 'scheduled' and v_now < v_starts)
    ),
    'events', coalesce((select jsonb_agg(jsonb_build_object('event', e.event, 'actor_kind', e.actor_kind,
                          'detail', e.detail, 'created_at', e.created_at) order by e.id)
                          from public.lesson_protection_events as e where e.lesson_id = p_lesson), '[]'::jsonb)
  );
end;
$$;

/** Resumo financeiro do professor: pendente, bloqueado, elegível, sacado e disponível. */
create function private.lesson_earnings_summary(p_env public.payment_environment)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with e as (
    select coalesce(sum(x.amount_cents) filter (where x.state = 'pending_completion'), 0)::bigint as pending,
           coalesce(sum(x.amount_cents) filter (where x.state = 'blocked'), 0)::bigint as blocked,
           coalesce(sum(x.amount_cents) filter (where x.state = 'eligible'), 0)::bigint as eligible,
           coalesce(sum(x.amount_cents) filter (where x.state = 'refunded'), 0)::bigint as refunded
      from public.lesson_earnings as x
     where x.teacher_id = private.claims_sub() and x.environment = p_env
  ), w as (
    select coalesce(sum(r.amount_cents) filter (where r.status = 'completed'), 0)::bigint as withdrawn,
           coalesce(sum(r.amount_cents) filter (where r.status = 'pending'), 0)::bigint as withdrawing
      from public.withdrawal_requests as r
     where r.teacher_id = private.claims_sub() and r.environment = p_env
  )
  select jsonb_build_object(
    'environment', p_env,
    'pending_completion_cents', e.pending,
    'blocked_cents', e.blocked,
    'eligible_cents', e.eligible,
    'refunded_cents', e.refunded,
    'withdrawn_cents', w.withdrawn,
    'withdrawal_pending_cents', w.withdrawing,
    'available_to_withdraw_cents', greatest(e.eligible - w.withdrawn - w.withdrawing, 0)
  ) from e, w;
$$;

-- ---------------------------------------------------------------------------------------------
-- Saque: nunca acima do saldo elegível (aulas concluídas) menos saques já solicitados
-- ---------------------------------------------------------------------------------------------
create or replace function private.withdrawal_create(p_amount integer, p_key uuid, p_external text,
  p_env public.payment_environment, p_sacc text)
returns public.withdrawal_requests language plpgsql security definer set search_path = '' as $$
declare
  v_teacher uuid := private.claims_sub();
  v public.withdrawal_requests;
  v_available bigint;
begin
  if v_teacher is null or not exists (select 1 from public.account_roles as ar where ar.user_id = v_teacher and ar.role = 'teacher') then
    raise exception using errcode = 'insufficient_privilege', message = 'role_required';
  end if;
  -- Serializa as solicitações do mesmo professor/ambiente: duas abas não sacam o mesmo saldo.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('withdrawal:' || v_teacher::text || ':' || p_env::text, 0));
  select * into v from public.withdrawal_requests as r
   where r.teacher_id = v_teacher and r.environment = p_env and r.idempotency_key = p_key;
  if found then
    -- Só a mesma solicitação pode reutilizar a chave; trocar o valor é erro, nunca nova ordem.
    if v.amount_cents <> p_amount then
      raise exception using errcode = 'P0001', message = 'withdrawal_idempotency_conflict';
    end if;
    return v;
  end if;
  select (private.lesson_earnings_summary(p_env) ->> 'available_to_withdraw_cents')::bigint into v_available;
  if p_amount > coalesce(v_available, 0) then
    raise exception using errcode = 'P0001', message = 'withdrawal_exceeds_eligible';
  end if;
  insert into public.withdrawal_requests (teacher_id, environment, sub_account_id, amount_cents, idempotency_key, external_id)
  values (v_teacher, p_env, p_sacc, p_amount, p_key, p_external)
  returning * into v;
  insert into private.withdrawal_audit_log (withdrawal_id, actor, to_status, detail) values (v.id, 'teacher', 'pending', 'requested');
  return v;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Administração (RBAC do PR #36; leitura e resolução auditadas)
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
      and p.status = 'active'
      and (
        m.role = 'super_admin'
        or (m.role = 'operations_admin' and p_permission = any(array[
          'dashboard.read','users.read','users.suspend','teachers.read','teachers.approve',
          'teachers.reject','teachers.suspend','lessons.read','lessons.resolve','integrations.read','audit.read'
        ]))
        or (m.role = 'finance_admin' and p_permission = any(array[
          'dashboard.read','payments.read','lessons.read','audit.read'
        ]))
        or (m.role = 'support_admin' and p_permission = any(array[
          'dashboard.read','users.read','teachers.read','lessons.read','notifications.read','integrations.read'
        ]))
        or (m.role = 'auditor' and p_permission = 'audit.read')
      )
  )
$$;

create function private.admin_lesson_protection_overview(p_actor uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r record;
begin
  if not private.admin_has_permission(p_actor, 'lessons.read') then
    raise exception 'admin_forbidden' using errcode = '42501';
  end if;
  -- Aulas cujo relógio já mudou o estado (sem ação humana; mesmas regras dos participantes).
  for r in
    select lp.lesson_id from public.lesson_protection as lp join public.lessons as l on l.id = lp.lesson_id
     where (lp.delivery_status in ('scheduled', 'in_progress') and l.starts_at <= pg_catalog.now())
        or (lp.delivery_status = 'awaiting_confirmation' and lp.contest_deadline < pg_catalog.now())
     order by l.starts_at limit 200
  loop
    perform private.lesson_protection_refresh(r.lesson_id);
  end loop;
  return jsonb_build_object(
    'counts', (select jsonb_object_agg(s.status, coalesce(c.n, 0)) from unnest(enum_range(null::public.lesson_delivery_status)) as s(status)
                left join (select lp.delivery_status, count(*) as n from public.lesson_protection as lp group by 1) as c
                  on c.delivery_status = s.status),
    'open_disputes', (select count(*) from public.lesson_disputes as d where d.status = 'open'),
    'needs_review', (select count(*) from public.lesson_protection as lp
                      where lp.delivery_status = 'awaiting_confirmation' and lp.contest_deadline < pg_catalog.now()),
    'amounts', (select jsonb_build_object(
        'pending_completion_cents', coalesce(sum(e.amount_cents) filter (where e.state = 'pending_completion'), 0),
        'blocked_cents', coalesce(sum(e.amount_cents) filter (where e.state = 'blocked'), 0),
        'eligible_cents', coalesce(sum(e.amount_cents) filter (where e.state = 'eligible'), 0),
        'refunded_cents', coalesce(sum(e.amount_cents) filter (where e.state = 'refunded'), 0),
        -- Parcela já creditada na subconta do professor sem aula concluída: risco da plataforma,
        -- pois reembolsos e MED são debitados do saldo da EduSearch.
        'platform_exposure_cents', coalesce(sum(e.amount_cents) filter (
            where e.custody = 'teacher_subaccount' and e.state in ('pending_completion', 'blocked', 'refunded')), 0))
      from public.lesson_earnings as e),
    'cases', coalesce((select jsonb_agg(c order by c.starts_at desc) from (
        select lp.lesson_id, lp.delivery_status, lp.outcome_reason, l.starts_at, l.ends_at, lp.contest_deadline,
               pt.display_name as teacher_name, ps.display_name as student_name, sub.name as subject,
               e.amount_cents, e.state as earning_state,
               lp.teacher_checked_in_at is not null as teacher_checked_in,
               lp.student_checked_in_at is not null as student_checked_in,
               lp.teacher_reported_at is not null as teacher_reported,
               d.reason as dispute_reason, d.opened_by_role as dispute_opened_by
          from public.lesson_protection as lp
          join public.lessons as l on l.id = lp.lesson_id
          join public.subjects as sub on sub.id = l.subject_id
          left join public.profiles as pt on pt.id = lp.teacher_id
          left join public.profiles as ps on ps.id = lp.student_id
          left join public.lesson_earnings as e on e.intent_id = lp.intent_id
          left join public.lesson_disputes as d on d.lesson_id = lp.lesson_id and d.status = 'open'
         where lp.delivery_status in ('disputed', 'not_held')
            or (lp.delivery_status = 'awaiting_confirmation' and lp.contest_deadline < pg_catalog.now())
         order by l.starts_at desc limit 100) as c), '[]'::jsonb)
  );
end;
$$;

create function private.admin_lesson_case(p_actor uuid, p_lesson uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.lesson_protection;
  v_out jsonb;
begin
  if not private.admin_has_permission(p_actor, 'lessons.read') then
    raise exception 'admin_forbidden' using errcode = '42501';
  end if;
  perform private.lesson_protection_refresh(p_lesson);
  select * into v from public.lesson_protection as lp where lp.lesson_id = p_lesson;
  if not found then
    raise exception using errcode = 'P0002', message = 'lesson_not_found';
  end if;
  select jsonb_build_object(
    'lesson_id', v.lesson_id, 'delivery_status', v.delivery_status, 'outcome_reason', v.outcome_reason,
    'policy_version', v.policy_version, 'starts_at', l.starts_at, 'ends_at', l.ends_at,
    'contest_deadline', v.contest_deadline, 'subject', sub.name,
    'teacher_name', pt.display_name, 'student_name', ps.display_name,
    'teacher_checked_in_at', v.teacher_checked_in_at, 'student_checked_in_at', v.student_checked_in_at,
    'teacher_reported_at', v.teacher_reported_at, 'student_confirmed_at', v.student_confirmed_at,
    'completed_at', v.completed_at, 'resolution_justification', v.resolution_justification,
    'payment', jsonb_build_object('status', pi.status, 'amount_cents', pi.amount_cents,
                                  'teacher_share_cents', pi.teacher_share_cents, 'environment', pi.environment),
    'earning', (select jsonb_build_object('state', e.state, 'custody', e.custody, 'amount_cents', e.amount_cents)
                  from public.lesson_earnings as e where e.intent_id = v.intent_id),
    'ledger', coalesce((select jsonb_agg(jsonb_build_object('from_state', g.from_state, 'to_state', g.to_state,
                          'amount_cents', g.amount_cents, 'actor', g.actor, 'reason', g.reason, 'created_at', g.created_at) order by g.id)
                          from private.lesson_earnings_ledger as g where g.intent_id = v.intent_id), '[]'::jsonb),
    'disputes', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'status', d.status, 'reason', d.reason,
                          'opened_by_role', d.opened_by_role, 'description', d.description,
                          'counter_statement', d.counter_statement, 'resolution', d.resolution,
                          'resolution_justification', d.resolution_justification, 'created_at', d.created_at,
                          'resolved_at', d.resolved_at) order by d.created_at)
                          from public.lesson_disputes as d where d.lesson_id = v.lesson_id), '[]'::jsonb),
    'refund_requests', coalesce((select jsonb_agg(jsonb_build_object('status', rr.status, 'reason', rr.reason,
                          'amount_cents', rr.amount_cents, 'created_at', rr.created_at) order by rr.created_at)
                          from public.refund_requests as rr where rr.intent_id = v.intent_id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('event', ev.event, 'actor_kind', ev.actor_kind,
                          'detail', ev.detail, 'created_at', ev.created_at) order by ev.id)
                          from public.lesson_protection_events as ev where ev.lesson_id = v.lesson_id), '[]'::jsonb)
  ) into v_out
  from public.lessons as l
  join public.subjects as sub on sub.id = l.subject_id
  join public.payment_intents as pi on pi.id = v.intent_id
  left join public.profiles as pt on pt.id = v.teacher_id
  left join public.profiles as ps on ps.id = v.student_id
  where l.id = v.lesson_id;
  perform private.admin_audit(p_actor, 'lessons.case_viewed', 'lesson', p_lesson, null, null, null, 'success', null);
  return v_out;
end;
$$;

/**
 * Resolução humana: liberar ao professor (aula realizada) ou registrar reembolso devido (abre a
 * solicitação; nenhum estorno é executado). Aguardando confirmação só após a janela encerrar.
 */
create function private.admin_lesson_resolve(p_actor uuid, p_lesson uuid, p_resolution text,
                                             p_justification text, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.lesson_protection;
  v_before jsonb;
  v_pay public.payment_intents;
begin
  if not private.admin_has_permission(p_actor, 'lessons.resolve') then
    raise exception 'admin_forbidden' using errcode = '42501';
  end if;
  if p_resolution not in ('release_to_teacher', 'refund_due') or char_length(btrim(coalesce(p_justification, ''))) < 3 then
    raise exception using errcode = '22023', message = 'lesson_resolution_invalid';
  end if;
  perform private.lesson_protection_refresh(p_lesson);
  select * into v from public.lesson_protection as lp where lp.lesson_id = p_lesson for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'lesson_not_found';
  end if;
  if not (v.delivery_status in ('disputed', 'not_held')
          or (v.delivery_status = 'awaiting_confirmation' and v.contest_deadline < pg_catalog.now())) then
    raise exception using errcode = '22023', message = 'lesson_resolution_not_allowed';
  end if;
  v_before := jsonb_build_object('delivery_status', v.delivery_status, 'outcome_reason', v.outcome_reason);
  if p_resolution = 'release_to_teacher' then
    update public.lesson_protection as lp
       set delivery_status = 'completed', completed_at = pg_catalog.now(), outcome_reason = 'admin_release',
           resolved_by = p_actor, resolution_justification = btrim(p_justification)
     where lp.lesson_id = p_lesson;
  else
    update public.lesson_protection as lp
       set delivery_status = 'not_held', completed_at = null, outcome_reason = 'admin_refund_due',
           resolved_by = p_actor, resolution_justification = btrim(p_justification)
     where lp.lesson_id = p_lesson;
    select * into v_pay from public.payment_intents as p where p.id = v.intent_id;
    if v_pay.status = 'paid' then
      insert into public.refund_requests (intent_id, reason, requested_by, amount_cents)
      values (v_pay.id, 'manual', 'operator', v_pay.amount_cents)
      on conflict do nothing;
      perform private.payment_audit(v_pay.id, 'paid', 'paid', 'operator', 'aula não realizada: reembolso devido (não executado)');
    end if;
  end if;
  update public.lesson_disputes as d
     set status = 'resolved', resolution = p_resolution, resolved_by = p_actor,
         resolution_justification = btrim(p_justification), resolved_at = pg_catalog.now()
   where d.lesson_id = p_lesson and d.status = 'open';
  perform private.lesson_protection_log(p_lesson, 'admin', p_actor, 'dispute.resolved',
    jsonb_build_object('resolution', p_resolution));
  perform private.admin_audit(p_actor, 'lessons.resolved', 'lesson', p_lesson, btrim(p_justification), v_before,
    jsonb_build_object('resolution', p_resolution), 'success', p_request_id);
  perform private.lesson_protection_notify(p_lesson, v.student_id, 'lesson.resolved', 'edusearch-aula-resolvida-v1',
    jsonb_build_object('RESULTADO', p_resolution));
  perform private.lesson_protection_notify(p_lesson, v.teacher_id, 'lesson.resolved', 'edusearch-aula-resolvida-v1',
    jsonb_build_object('RESULTADO', p_resolution));
  return jsonb_build_object('lesson_id', p_lesson, 'resolution', p_resolution);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Backfill: aulas pagas existentes entram como pendentes de conclusão (nenhuma é concluída sem
-- evidência; reembolsadas e em disputa refletem o estado da cobrança).
-- ---------------------------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in select p.id from public.payment_intents as p
            where p.status in ('paid', 'under_dispute', 'refunded') and p.lesson_id is not null
  loop
    perform private.lesson_protection_ensure(r.id, 'backfill');
  end loop;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Permissões: somente o papel da API executa; nada para anon/authenticated.
-- ---------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'private.lesson_protection_log(uuid, text, uuid, text, jsonb)',
    'private.lesson_earnings_sync(uuid, text, text)',
    'private.lesson_protection_ensure(uuid, text)',
    'private.lesson_protection_refresh(uuid)',
    'private.lesson_protection_refresh_mine()',
    'private.lesson_protection_lock(uuid)',
    'private.lesson_protection_policy(text)',
    'private.lesson_protection_notify(uuid, uuid, text, text, jsonb)',
    'private.lesson_check_in(uuid)',
    'private.lesson_report_completion(uuid, text[], text)',
    'private.lesson_confirm_completion(uuid, boolean)',
    'private.lesson_open_dispute(uuid, text, text)',
    'private.lesson_dispute_respond(uuid, text)',
    'private.lesson_propose_reschedule(uuid, timestamptz)',
    'private.lesson_answer_reschedule(uuid, uuid, boolean)',
    'private.lesson_protection_view(uuid)',
    'private.lesson_earnings_summary(public.payment_environment)',
    'private.withdrawal_create(integer, uuid, text, public.payment_environment, text)',
    'private.admin_has_permission(uuid, text)',
    'private.admin_lesson_protection_overview(uuid)',
    'private.admin_lesson_case(uuid, uuid)',
    'private.admin_lesson_resolve(uuid, uuid, text, text, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to edusearch_api', f);
  end loop;
end
$$;
revoke all on function private.lesson_protection_on_payment(), private.lesson_protection_on_delivery(),
  private.lesson_protection_on_lesson_status() from public, anon, authenticated;
