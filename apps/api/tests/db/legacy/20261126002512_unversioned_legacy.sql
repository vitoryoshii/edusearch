-- FIXTURE DE TESTE (somente banco descartável): simula a 20261126002512 DIVERGENTE registrada no
-- Supabase hospedado. O arquivo real nunca foi versionado; esta reconstrução usa os rótulos de
-- enum observados em produção:
--   private.trust_decision        = approved, pending_evidence, rejected
--   private.trust_evidence_status = verified, unavailable, rejected
-- e tabelas com os MESMOS NOMES das finais, porém com outro formato — o pior caso para a
-- reconciliação (colisão de nomes de tipos, tabelas, índices, sequências, funções e gatilhos).

create type private.trust_decision as enum ('approved', 'pending_evidence', 'rejected');
create type private.trust_evidence_status as enum ('verified', 'unavailable', 'rejected');

alter table private.teacher_verification_documents
  add column sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$');

create table private.teacher_verification_jobs (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teacher_profiles(user_id) on delete restrict,
  status text not null default 'queued',
  created_at timestamptz not null default now()
);
alter table private.teacher_verification_jobs enable row level security;
create index teacher_verification_jobs_claim_idx on private.teacher_verification_jobs (status, created_at);

create table private.teacher_verification_evidence (
  id bigint generated always as identity primary key,
  job_id uuid not null references private.teacher_verification_jobs(id) on delete restrict,
  requirement text not null,
  status private.trust_evidence_status not null,
  observed_at timestamptz not null default now()
);
alter table private.teacher_verification_evidence enable row level security;

create table private.teacher_verification_decisions (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teacher_profiles(user_id) on delete restrict,
  decision private.trust_decision not null,
  decided_at timestamptz not null default now()
);
alter table private.teacher_verification_decisions enable row level security;

create function private.teacher_verification_enqueue_trust_job()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'submitted' then
    insert into private.teacher_verification_jobs (teacher_id) values (new.teacher_id);
  end if;
  return new;
end;
$$;
create trigger teacher_verification_enqueue_legacy
  after update of status on private.teacher_verifications
  for each row execute function private.teacher_verification_enqueue_trust_job();

create function private.teacher_verification_record_decision(p_teacher uuid, p_decision private.trust_decision)
returns void language sql security definer set search_path = '' as $$
  insert into private.teacher_verification_decisions (teacher_id, decision) values (p_teacher, p_decision);
$$;

create function private.trust_legacy_summary()
returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from private.teacher_verification_decisions;
$$;
-- Exposição indevida que a reconciliação precisa fechar.
grant execute on function private.trust_legacy_summary() to authenticated;
