-- EduSearch — Learning Space V1: checklist de estudos do aluno (sem IA generativa).
--
-- O histórico, os tópicos e as anotações vêm das tabelas existentes da Proteção de Aula
-- (lesson_protection, lesson_learning_notes), lidas pela API com o RLS de participante.
-- Esta migration só cria o checklist pessoal: itens criados pelo próprio aluno (opcionalmente
-- ligados a uma aula concluída dele). Privado: somente o dono lê e altera (RLS).

create table public.student_study_items (
  id         uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.student_profiles (user_id) on delete cascade,
  title      text not null check (char_length(btrim(title)) between 2 and 160),
  subject_id smallint references public.subjects (id),
  lesson_id  uuid references public.lessons (id) on delete set null,
  done       boolean not null default false,
  done_at    timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint student_study_items_done check (done = (done_at is not null))
);
alter table public.student_study_items enable row level security;
create index student_study_items_student_idx on public.student_study_items (student_id, done, created_at desc);
create index student_study_items_subject_idx on public.student_study_items (subject_id);
create index student_study_items_lesson_idx on public.student_study_items (lesson_id);
create trigger student_study_items_set_updated_at before update on public.student_study_items
  for each row execute function private.set_updated_at();

revoke all on table public.student_study_items from public, anon, authenticated;
grant select, insert, delete on public.student_study_items to authenticated;
grant update (title, done, done_at) on public.student_study_items to authenticated;

create policy student_study_items_select_own on public.student_study_items
  for select to authenticated using (student_id = (select auth.uid()));
create policy student_study_items_insert_own on public.student_study_items
  for insert to authenticated
  with check (
    student_id = (select auth.uid())
    -- Aula vinculada precisa ser do próprio aluno (nunca de outra pessoa).
    and (student_study_items.lesson_id is null or exists (
      select 1 from public.lessons as l where l.id = student_study_items.lesson_id and l.student_id = (select auth.uid())))
  );
create policy student_study_items_update_own on public.student_study_items
  for update to authenticated
  using (student_id = (select auth.uid())) with check (student_id = (select auth.uid()));
create policy student_study_items_delete_own on public.student_study_items
  for delete to authenticated using (student_id = (select auth.uid()));

comment on table public.student_study_items is
  'Checklist de estudos do aluno (Learning Space). Privado ao dono; nada é gerado automaticamente.';
