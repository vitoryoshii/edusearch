-- EduSearch — Catálogo Acadêmico V1 (2/3): catálogo dinâmico, pesquisável e administrável.
--
-- Decisões (docs/academic-catalog.md):
-- * public.subjects é ADAPTADA, não recriada: o id smallint continua a chave interna porque é
--   referenciado por lessons, teacher_subjects, student_subjects, student_study_items e por
--   private.payment_create_hold. Ganha public_id (UUID) para API/Admin/auditoria, categoria,
--   status de publicação, ordem, descrição e chave de busca. Nenhuma linha existente muda de id.
-- * teacher_subjects.levels (education_level[]) JÁ é a relação "níveis por disciplina do
--   professor": não há tabela teacher_subject_levels redundante.
-- * Tabelas novas usam UUID. Slugs são únicos e imutáveis (cache e URLs estáveis).
-- * Leitura pública (anon): só registros ativos E publicados. Contas autenticadas também leem
--   disciplinas/especialidades publicadas e desativadas, para que aulas e perfis antigos
--   continuem com nome (antes, desativar uma disciplina sumia com o histórico de aulas).
-- * Escrita: só pelas funções private.admin_catalog_* (permissões catalog.read/catalog.manage),
--   todas auditadas em private.admin_audit_log. Sem exclusão destrutiva: disciplinas,
--   categorias e especialidades são desativadas; só sinônimos podem ser removidos.
-- * Selecionar disciplina não credencia ninguém: nada aqui toca verificação ou publicação.

create extension if not exists unaccent with schema extensions;

create type public.catalog_status as enum ('draft', 'published');

-- ------------------------------------------------------------------ normalização para busca

-- Minúsculas, sem acentos e com espaços simples: "Matemática  Básica" → "matematica basica".
create function private.catalog_key(p_text text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select regexp_replace(lower(extensions.unaccent('extensions.unaccent'::regdictionary, btrim(coalesce(p_text, '')))), '\s+', ' ', 'g')
$$;

create function private.catalog_slug(p_text text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select left(btrim(regexp_replace(private.catalog_key(p_text), '[^a-z0-9]+', '-', 'g'), '-'), 60)
$$;

-- ------------------------------------------------------------------ categorias

create table public.subject_categories (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique,
  name        text not null unique,
  description text,
  sort_order  integer not null default 0,
  status      public.catalog_status not null default 'published',
  is_active   boolean not null default true,
  search_key  text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint subject_categories_slug check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  constraint subject_categories_name check (char_length(btrim(name)) between 2 and 80),
  constraint subject_categories_description check (description is null or char_length(description) <= 300)
);
alter table public.subject_categories enable row level security;

-- ------------------------------------------------------------------ disciplinas (adaptada)

alter table public.subjects
  add column public_id   uuid not null default gen_random_uuid(),
  add column category_id uuid references public.subject_categories (id) on delete restrict,
  add column description text,
  add column status      public.catalog_status not null default 'published',
  add column sort_order  integer not null default 0,
  add column search_key  text not null default '',
  add column updated_at  timestamptz not null default now(),
  add constraint subjects_public_id_unique unique (public_id),
  add constraint subjects_description check (description is null or char_length(description) <= 300);
create index subjects_category_idx on public.subjects (category_id, sort_order, name);
create index subjects_search_idx on public.subjects (search_key);

-- ------------------------------------------------------------------ sinônimos

create table public.subject_aliases (
  id         uuid primary key default gen_random_uuid(),
  subject_id smallint not null references public.subjects (id) on delete cascade,
  alias      text not null,
  alias_key  text not null default '',
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subject_aliases_alias check (char_length(btrim(alias)) between 2 and 80)
);
create unique index subject_aliases_key_unique on public.subject_aliases (alias_key);
create index subject_aliases_subject_idx on public.subject_aliases (subject_id);
alter table public.subject_aliases enable row level security;

-- ------------------------------------------------------------------ especialidades

create table public.specialties (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique,
  name        text not null,
  subject_id  smallint references public.subjects (id) on delete restrict,
  description text,
  sort_order  integer not null default 0,
  status      public.catalog_status not null default 'published',
  is_active   boolean not null default true,
  search_key  text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint specialties_slug check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  constraint specialties_name check (char_length(btrim(name)) between 2 and 80),
  constraint specialties_description check (description is null or char_length(description) <= 300)
);
-- Sem nomes repetidos na mesma disciplina (ou entre as gerais, sem disciplina).
create unique index specialties_subject_name_unique on public.specialties (subject_id, search_key) nulls not distinct;
create index specialties_subject_idx on public.specialties (subject_id, sort_order, name);
alter table public.specialties enable row level security;

-- ------------------------------------------------------------------ níveis e objetivos

-- Metadados (nome, ordem, ativo) dos valores do enum public.education_level, que continua sendo
-- o tipo de student_profiles.education_level e teacher_subjects.levels.
create table public.education_levels (
  id          uuid primary key default gen_random_uuid(),
  code        public.education_level not null unique,
  name        text not null unique,
  description text,
  sort_order  integer not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint education_levels_name check (char_length(btrim(name)) between 2 and 80)
);
alter table public.education_levels enable row level security;

create table public.learning_goals (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique,
  name        text not null unique,
  description text,
  sort_order  integer not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint learning_goals_slug check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  constraint learning_goals_name check (char_length(btrim(name)) between 2 and 80)
);
alter table public.learning_goals enable row level security;

-- ------------------------------------------------------------------ especialidades do professor

create table public.teacher_specialties (
  teacher_id   uuid not null references public.teacher_profiles (user_id) on delete cascade,
  specialty_id uuid not null references public.specialties (id) on delete restrict,
  created_at   timestamptz not null default now(),
  primary key (teacher_id, specialty_id)
);
create index teacher_specialties_specialty_idx on public.teacher_specialties (specialty_id);
alter table public.teacher_specialties enable row level security;

-- ------------------------------------------------------------------ sugestões de disciplinas

create table public.subject_requests (
  id                  uuid primary key default gen_random_uuid(),
  requested_by        uuid default auth.uid() references public.profiles (id) on delete set null,
  name                text not null,
  name_key            text not null default '',
  category_id         uuid references public.subject_categories (id) on delete set null,
  note                text,
  status              text not null default 'pending'
                        check (status in ('pending', 'approved', 'rejected', 'duplicate')),
  resolved_subject_id smallint references public.subjects (id) on delete restrict,
  resolution_note     text,
  resolved_by         uuid references public.profiles (id) on delete set null,
  created_at          timestamptz not null default now(),
  resolved_at         timestamptz,
  constraint subject_requests_name check (char_length(btrim(name)) between 2 and 80),
  constraint subject_requests_note check (note is null or char_length(note) <= 300),
  constraint subject_requests_resolution check (resolution_note is null or char_length(resolution_note) <= 300)
);
create unique index subject_requests_pending_unique
  on public.subject_requests (requested_by, name_key) where status = 'pending';
create index subject_requests_status_idx on public.subject_requests (status, created_at desc);
-- Toda FK indexada (verificação de segurança/desempenho do CI).
create index subject_requests_category_idx on public.subject_requests (category_id);
create index subject_requests_resolved_subject_idx on public.subject_requests (resolved_subject_id);
create index subject_requests_resolved_by_idx on public.subject_requests (resolved_by);
alter table public.subject_requests enable row level security;

-- ------------------------------------------------------------------ versão (cache)

-- Um número que muda a cada alteração do catálogo: ETag das leituras públicas.
create table public.catalog_meta (
  id         boolean primary key default true check (id),
  version    bigint not null default 1,
  updated_at timestamptz not null default now()
);
insert into public.catalog_meta default values;
alter table public.catalog_meta enable row level security;

create function private.catalog_bump_version()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.catalog_meta set version = version + 1, updated_at = now() where id;
  return null;
end;
$$;

-- ------------------------------------------------------------------ gatilhos de integridade

create function private.catalog_row_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    -- Slug e public_id são identidade pública: imutáveis (URLs, cache e cadastros salvos).
    if to_jsonb(new) ? 'slug' and (to_jsonb(new) ->> 'slug') is distinct from (to_jsonb(old) ->> 'slug') then
      raise exception using errcode = 'P0001', message = 'catalog_slug_immutable';
    end if;
    if to_jsonb(new) ? 'public_id' and (to_jsonb(new) ->> 'public_id') is distinct from (to_jsonb(old) ->> 'public_id') then
      raise exception using errcode = 'P0001', message = 'catalog_slug_immutable';
    end if;
    -- Publicado não volta a rascunho (já pode estar em perfis e aulas): desative.
    if to_jsonb(new) ? 'status' and (to_jsonb(old) ->> 'status') = 'published' and (to_jsonb(new) ->> 'status') = 'draft' then
      raise exception using errcode = 'P0001', message = 'catalog_unpublish_forbidden';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create function private.catalog_search_key()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'subject_aliases' then
    new.alias := btrim(new.alias);
    new.alias_key := private.catalog_key(new.alias);
  else
    new.name := btrim(new.name);
    new.search_key := private.catalog_key(new.name);
  end if;
  return new;
end;
$$;

create trigger subject_categories_search_key before insert or update of name on public.subject_categories
  for each row execute function private.catalog_search_key();
create trigger subjects_search_key before insert or update of name on public.subjects
  for each row execute function private.catalog_search_key();
create trigger specialties_search_key before insert or update of name on public.specialties
  for each row execute function private.catalog_search_key();
create trigger subject_aliases_search_key before insert or update of alias on public.subject_aliases
  for each row execute function private.catalog_search_key();

do $$
declare
  t text;
begin
  foreach t in array array['subject_categories', 'subjects', 'subject_aliases', 'specialties',
                           'education_levels', 'learning_goals'] loop
    execute format('create trigger %I before update on public.%I for each row execute function private.catalog_row_guard()', t || '_guard', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each statement execute function private.catalog_bump_version()', t || '_version', t);
  end loop;
end
$$;

-- Disciplinas existentes: chave de busca preenchida (o gatilho só roda em INSERT/UPDATE de name).
update public.subjects set search_key = private.catalog_key(name);

-- Sugestão: dados do servidor, limite por pessoa e nada que já exista no catálogo.
create function private.subject_requests_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.name := btrim(new.name);
  new.name_key := private.catalog_key(new.name);
  new.status := 'pending';
  new.resolved_subject_id := null;
  new.resolution_note := null;
  new.resolved_by := null;
  new.resolved_at := null;
  new.created_at := now();
  if exists (select 1 from public.subjects s where s.search_key = new.name_key)
     or exists (select 1 from public.subject_aliases a where a.alias_key = new.name_key) then
    raise exception using errcode = 'P0001', message = 'subject_already_exists';
  end if;
  if (select count(*) from public.subject_requests r
       where r.requested_by = new.requested_by and r.status = 'pending') >= 10 then
    raise exception using errcode = 'P0001', message = 'subject_request_limit';
  end if;
  return new;
end;
$$;
create trigger subject_requests_guard before insert on public.subject_requests
  for each row execute function private.subject_requests_guard();

-- Especialidade do professor: só uma ativa e publicada pode ser ESCOLHIDA (as já salvas ficam).
create function private.teacher_specialties_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.specialties s
                  where s.id = new.specialty_id and s.is_active and s.status = 'published') then
    raise exception using errcode = 'P0001', message = 'specialty_unavailable';
  end if;
  return new;
end;
$$;
create trigger teacher_specialties_guard before insert on public.teacher_specialties
  for each row execute function private.teacher_specialties_guard();

revoke all on function private.catalog_key(text), private.catalog_slug(text),
  private.catalog_bump_version(), private.catalog_row_guard(), private.catalog_search_key(),
  private.subject_requests_guard(), private.teacher_specialties_guard()
  from public, anon, authenticated;
grant execute on function private.catalog_key(text), private.catalog_slug(text) to edusearch_api;

-- ------------------------------------------------------------------ RLS e grants

-- subjects: anon vê só ativo+publicado; autenticado vê publicados (inclusive desativados, para
-- histórico de aulas e perfis). Rascunhos só pelas funções administrativas.
drop policy subjects_select_active on public.subjects;
create policy subjects_select_public on public.subjects
  for select to anon using (is_active and status = 'published');
create policy subjects_select_authenticated on public.subjects
  for select to authenticated using (status = 'published');

revoke all on public.subject_categories, public.subject_aliases, public.specialties,
  public.education_levels, public.learning_goals, public.catalog_meta
  from public, anon, authenticated;
grant select on public.subject_categories, public.subject_aliases, public.specialties,
  public.education_levels, public.learning_goals, public.catalog_meta
  to anon, authenticated;

create policy subject_categories_select on public.subject_categories
  for select to anon, authenticated using (is_active and status = 'published');
create policy subject_aliases_select on public.subject_aliases
  for select to anon, authenticated using (
    is_active and exists (select 1 from public.subjects s
                           where s.id = subject_aliases.subject_id and s.is_active and s.status = 'published'));
create policy specialties_select_public on public.specialties
  for select to anon using (is_active and status = 'published');
create policy specialties_select_authenticated on public.specialties
  for select to authenticated using (status = 'published');
create policy education_levels_select on public.education_levels
  for select to anon, authenticated using (is_active);
create policy learning_goals_select on public.learning_goals
  for select to anon, authenticated using (is_active);
create policy catalog_meta_select on public.catalog_meta
  for select to anon, authenticated using (true);

-- teacher_specialties: como teacher_subjects (dono escreve; aluno vê de professor publicado).
revoke all on public.teacher_specialties from public, anon, authenticated;
grant select, delete on public.teacher_specialties to authenticated;
grant insert (teacher_id, specialty_id) on public.teacher_specialties to authenticated;
create policy teacher_specialties_select on public.teacher_specialties
  for select to authenticated using (
    teacher_id = (select auth.uid())
    or exists (select 1 from public.teacher_profiles t
                where t.user_id = teacher_specialties.teacher_id and t.is_published));
create policy teacher_specialties_insert_own on public.teacher_specialties
  for insert to authenticated with check (teacher_id = (select auth.uid()));
create policy teacher_specialties_delete_own on public.teacher_specialties
  for delete to authenticated using (teacher_id = (select auth.uid()));

-- subject_requests: cada pessoa cria e lê só as próprias; a decisão é da equipe (Admin).
revoke all on public.subject_requests from public, anon, authenticated;
grant select on public.subject_requests to authenticated;
grant insert (name, category_id, note) on public.subject_requests to authenticated;
create policy subject_requests_select_own on public.subject_requests
  for select to authenticated using (requested_by = (select auth.uid()));
create policy subject_requests_insert_own on public.subject_requests
  for insert to authenticated with check (requested_by = (select auth.uid()));

-- ------------------------------------------------------------------ permissões do Admin

-- Mesma matriz da 20261129120000 + catalog.read (operações e suporte) e catalog.manage
-- (operações). super_admin continua com tudo.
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

create function private.admin_catalog_require(p_actor uuid, p_permission text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_actor is null or not private.admin_has_permission(p_actor, p_permission) then
    raise exception using errcode = '42501', message = 'admin_forbidden';
  end if;
end;
$$;

create function private.admin_catalog_audit(
  p_actor uuid, p_action text, p_type text, p_id uuid, p_before jsonb, p_after jsonb, p_request uuid
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into private.admin_audit_log
    (actor_id, action, resource_type, resource_id, before_state, after_state, result, request_id)
  values (p_actor, p_action, p_type, p_id, p_before, p_after, 'success', p_request)
$$;

-- Representação de cada registro para Admin e auditoria (inclui rascunhos e desativados).
create function private.admin_catalog_row(p_kind text, p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r jsonb;
begin
  if p_kind = 'categories' then
    select jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'description', c.description,
      'sort_order', c.sort_order, 'status', c.status, 'is_active', c.is_active, 'updated_at', c.updated_at,
      'subjects', (select count(*) from public.subjects s where s.category_id = c.id))
      into r from public.subject_categories c where c.id = p_id;
  elsif p_kind = 'subjects' then
    select jsonb_build_object('id', s.public_id, 'slug', s.slug, 'name', s.name, 'description', s.description,
      'category_id', c.id, 'category', c.name, 'sort_order', s.sort_order, 'status', s.status,
      'is_active', s.is_active, 'updated_at', s.updated_at,
      'aliases', (select count(*) from public.subject_aliases a where a.subject_id = s.id),
      'teachers', (select count(*) from public.teacher_subjects ts where ts.subject_id = s.id),
      'lessons', (select count(*) from public.lessons l where l.subject_id = s.id))
      into r from public.subjects s left join public.subject_categories c on c.id = s.category_id
     where s.public_id = p_id;
  elsif p_kind = 'specialties' then
    select jsonb_build_object('id', sp.id, 'slug', sp.slug, 'name', sp.name, 'description', sp.description,
      'subject', s.slug, 'subject_name', s.name, 'sort_order', sp.sort_order, 'status', sp.status,
      'is_active', sp.is_active, 'updated_at', sp.updated_at,
      'teachers', (select count(*) from public.teacher_specialties ts where ts.specialty_id = sp.id))
      into r from public.specialties sp left join public.subjects s on s.id = sp.subject_id
     where sp.id = p_id;
  elsif p_kind = 'aliases' then
    select jsonb_build_object('id', a.id, 'alias', a.alias, 'subject', s.slug, 'subject_name', s.name,
      'is_active', a.is_active, 'updated_at', a.updated_at)
      into r from public.subject_aliases a join public.subjects s on s.id = a.subject_id where a.id = p_id;
  elsif p_kind = 'levels' then
    select jsonb_build_object('id', l.id, 'code', l.code, 'name', l.name, 'description', l.description,
      'sort_order', l.sort_order, 'is_active', l.is_active, 'updated_at', l.updated_at)
      into r from public.education_levels l where l.id = p_id;
  elsif p_kind = 'goals' then
    select jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'description', g.description,
      'sort_order', g.sort_order, 'is_active', g.is_active, 'updated_at', g.updated_at)
      into r from public.learning_goals g where g.id = p_id;
  elsif p_kind = 'requests' then
    select jsonb_build_object('id', q.id, 'name', q.name, 'note', q.note, 'status', q.status,
      'category_id', q.category_id, 'category', c.name, 'resolved_subject', s.slug,
      'resolution_note', q.resolution_note, 'created_at', q.created_at, 'resolved_at', q.resolved_at,
      'requester', p.display_name)
      into r from public.subject_requests q
      left join public.subject_categories c on c.id = q.category_id
      left join public.subjects s on s.id = q.resolved_subject_id
      left join public.profiles p on p.id = q.requested_by
     where q.id = p_id;
  else
    raise exception using errcode = '22023', message = 'catalog_invalid';
  end if;
  return r;
end;
$$;

-- Lista paginada com busca sem acentos (nome, slug e, para disciplinas, sinônimos).
create function private.admin_catalog_list(
  p_actor uuid, p_kind text, p_q text, p_active boolean, p_limit integer, p_offset integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  k text := '%' || private.catalog_key(coalesce(p_q, '')) || '%';
  lim integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  off integer := greatest(coalesce(p_offset, 0), 0);
  ids uuid[];
  total integer;
begin
  perform private.admin_catalog_require(p_actor, 'catalog.read');
  if p_kind = 'categories' then
    select array_agg(id order by sort_order, name), count(*) into ids, total from (
      select c.id, c.sort_order, c.name from public.subject_categories c
       where (private.catalog_key(c.name) like k or c.slug like k) and (p_active is null or c.is_active = p_active)) x;
  elsif p_kind = 'subjects' then
    select array_agg(public_id order by name), count(*) into ids, total from (
      select s.public_id, s.name from public.subjects s
       where (s.search_key like k or s.slug like k
              or exists (select 1 from public.subject_aliases a where a.subject_id = s.id and a.alias_key like k))
         and (p_active is null or s.is_active = p_active)) x;
  elsif p_kind = 'specialties' then
    select array_agg(id order by name), count(*) into ids, total from (
      select sp.id, sp.name from public.specialties sp
       where (sp.search_key like k or sp.slug like k) and (p_active is null or sp.is_active = p_active)) x;
  elsif p_kind = 'aliases' then
    select array_agg(id order by alias), count(*) into ids, total from (
      select a.id, a.alias from public.subject_aliases a join public.subjects s on s.id = a.subject_id
       where (a.alias_key like k or s.search_key like k) and (p_active is null or a.is_active = p_active)) x;
  elsif p_kind = 'levels' then
    select array_agg(id order by sort_order), count(*) into ids, total from (
      select l.id, l.sort_order from public.education_levels l
       where private.catalog_key(l.name) like k and (p_active is null or l.is_active = p_active)) x;
  elsif p_kind = 'goals' then
    select array_agg(id order by sort_order, name), count(*) into ids, total from (
      select g.id, g.sort_order, g.name from public.learning_goals g
       where private.catalog_key(g.name) like k and (p_active is null or g.is_active = p_active)) x;
  elsif p_kind = 'requests' then
    -- p_active aqui = só pendentes (true) / só resolvidas (false) / todas (null).
    select array_agg(id order by created_at desc), count(*) into ids, total from (
      select q.id, q.created_at from public.subject_requests q
       where q.name_key like k
         and (p_active is null or (q.status = 'pending') = p_active)) x;
  else
    raise exception using errcode = '22023', message = 'catalog_invalid';
  end if;
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(private.admin_catalog_row(p_kind, i) order by o)
                         from unnest(coalesce(ids, '{}')) with ordinality as u(i, o)
                        where o > off and o <= off + lim), '[]'::jsonb),
    'total', coalesce(total, 0), 'limit', lim, 'offset', off);
end;
$$;

-- Indicadores do módulo Catálogo Acadêmico (contagens reais, sem dados pessoais).
create function private.admin_catalog_stats(p_actor uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.admin_catalog_require(p_actor, 'catalog.read');
  return jsonb_build_object(
    'categories', (select count(*) from public.subject_categories),
    'categories_active', (select count(*) from public.subject_categories where is_active and status = 'published'),
    'subjects', (select count(*) from public.subjects),
    'subjects_active', (select count(*) from public.subjects where is_active and status = 'published'),
    'subjects_draft', (select count(*) from public.subjects where status = 'draft'),
    'specialties', (select count(*) from public.specialties),
    'specialties_active', (select count(*) from public.specialties where is_active and status = 'published'),
    'aliases', (select count(*) from public.subject_aliases),
    'requests_pending', (select count(*) from public.subject_requests where status = 'pending'),
    'requests_resolved_30d', (select count(*) from public.subject_requests
                               where status <> 'pending' and resolved_at > now() - interval '30 days'),
    'teachers_with_catalog', (select count(distinct teacher_id) from public.teacher_subjects),
    'version', (select version from public.catalog_meta));
end;
$$;

-- Cria (p_id nulo) ou edita um registro. Campos aceitos por tipo; o resto é ignorado.
create function private.admin_catalog_save(
  p_actor uuid, p_kind text, p_id uuid, p_data jsonb, p_request uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb;
  v_id uuid := p_id;
  v_subject smallint;
  v_category uuid;
  v_slug text;
  d jsonb := coalesce(p_data, '{}'::jsonb);
begin
  perform private.admin_catalog_require(p_actor, 'catalog.manage');
  if p_id is not null then
    v_before := private.admin_catalog_row(p_kind, p_id);
    if v_before is null then
      raise exception using errcode = 'P0002', message = 'catalog_not_found';
    end if;
  end if;
  if d ? 'category_id' and d ->> 'category_id' is not null then
    v_category := (d ->> 'category_id')::uuid;
    if not exists (select 1 from public.subject_categories c where c.id = v_category) then
      raise exception using errcode = 'P0002', message = 'catalog_not_found';
    end if;
  end if;
  if d ? 'subject' and d ->> 'subject' is not null then
    select s.id into v_subject from public.subjects s where s.slug = d ->> 'subject';
    if v_subject is null then
      raise exception using errcode = 'P0002', message = 'catalog_not_found';
    end if;
  end if;
  v_slug := coalesce(nullif(d ->> 'slug', ''), private.catalog_slug(coalesce(d ->> 'name', d ->> 'alias')));

  if p_kind = 'categories' then
    if p_id is null then
      insert into public.subject_categories (slug, name, description, sort_order, status, is_active)
      values (v_slug, d ->> 'name', d ->> 'description', coalesce((d ->> 'sort_order')::int, 0),
              coalesce((d ->> 'status')::public.catalog_status, 'published'), coalesce((d ->> 'is_active')::boolean, true))
      returning id into v_id;
    else
      update public.subject_categories set
        name = coalesce(d ->> 'name', name),
        description = case when d ? 'description' then d ->> 'description' else description end,
        sort_order = coalesce((d ->> 'sort_order')::int, sort_order),
        status = coalesce((d ->> 'status')::public.catalog_status, status),
        is_active = coalesce((d ->> 'is_active')::boolean, is_active)
       where id = p_id;
    end if;
  elsif p_kind = 'subjects' then
    if p_id is null then
      if v_category is null then
        raise exception using errcode = '22023', message = 'catalog_invalid', detail = 'categoria obrigatória';
      end if;
      insert into public.subjects (slug, name, description, category_id, sort_order, status, is_active)
      values (v_slug, d ->> 'name', d ->> 'description', v_category, coalesce((d ->> 'sort_order')::int, 0),
              coalesce((d ->> 'status')::public.catalog_status, 'published'), coalesce((d ->> 'is_active')::boolean, true))
      returning public_id into v_id;
    else
      update public.subjects set
        name = coalesce(d ->> 'name', name),
        description = case when d ? 'description' then d ->> 'description' else description end,
        category_id = coalesce(v_category, category_id),
        sort_order = coalesce((d ->> 'sort_order')::int, sort_order),
        status = coalesce((d ->> 'status')::public.catalog_status, status),
        is_active = coalesce((d ->> 'is_active')::boolean, is_active)
       where public_id = p_id;
    end if;
  elsif p_kind = 'specialties' then
    if p_id is null then
      insert into public.specialties (slug, name, description, subject_id, sort_order, status, is_active)
      values (v_slug, d ->> 'name', d ->> 'description', v_subject, coalesce((d ->> 'sort_order')::int, 0),
              coalesce((d ->> 'status')::public.catalog_status, 'published'), coalesce((d ->> 'is_active')::boolean, true))
      returning id into v_id;
    else
      update public.specialties set
        name = coalesce(d ->> 'name', name),
        description = case when d ? 'description' then d ->> 'description' else description end,
        subject_id = case when d ? 'subject' then v_subject else subject_id end,
        sort_order = coalesce((d ->> 'sort_order')::int, sort_order),
        status = coalesce((d ->> 'status')::public.catalog_status, status),
        is_active = coalesce((d ->> 'is_active')::boolean, is_active)
       where id = p_id;
    end if;
  elsif p_kind = 'aliases' then
    if p_id is null then
      if v_subject is null then
        raise exception using errcode = '22023', message = 'catalog_invalid', detail = 'disciplina obrigatória';
      end if;
      insert into public.subject_aliases (subject_id, alias, is_active)
      values (v_subject, d ->> 'alias', coalesce((d ->> 'is_active')::boolean, true))
      returning id into v_id;
    else
      update public.subject_aliases set
        alias = coalesce(d ->> 'alias', alias),
        subject_id = coalesce(v_subject, subject_id),
        is_active = coalesce((d ->> 'is_active')::boolean, is_active)
       where id = p_id;
    end if;
  elsif p_kind = 'levels' then
    if p_id is null then
      -- Os níveis seguem o enum public.education_level: só edição de nome, ordem e ativo.
      raise exception using errcode = '22023', message = 'catalog_invalid', detail = 'níveis não são criados pelo Admin';
    end if;
    update public.education_levels set
      name = coalesce(d ->> 'name', name),
      description = case when d ? 'description' then d ->> 'description' else description end,
      sort_order = coalesce((d ->> 'sort_order')::int, sort_order),
      is_active = coalesce((d ->> 'is_active')::boolean, is_active)
     where id = p_id;
  elsif p_kind = 'goals' then
    if p_id is null then
      insert into public.learning_goals (slug, name, description, sort_order, is_active)
      values (v_slug, d ->> 'name', d ->> 'description', coalesce((d ->> 'sort_order')::int, 0),
              coalesce((d ->> 'is_active')::boolean, true))
      returning id into v_id;
    else
      update public.learning_goals set
        name = coalesce(d ->> 'name', name),
        description = case when d ? 'description' then d ->> 'description' else description end,
        sort_order = coalesce((d ->> 'sort_order')::int, sort_order),
        is_active = coalesce((d ->> 'is_active')::boolean, is_active)
       where id = p_id;
    end if;
  else
    raise exception using errcode = '22023', message = 'catalog_invalid';
  end if;

  v_slug := case p_kind when 'categories' then 'category' when 'subjects' then 'subject'
    when 'specialties' then 'specialty' when 'aliases' then 'alias' when 'levels' then 'level' else 'goal' end;
  perform private.admin_catalog_audit(
    p_actor, 'catalog.' || v_slug || case when p_id is null then '_create' else '_update' end,
    'catalog_' || v_slug, v_id, v_before, private.admin_catalog_row(p_kind, v_id), p_request);
  return private.admin_catalog_row(p_kind, v_id);
end;
$$;

-- Única exclusão permitida: sinônimo (não é referenciado por cadastros nem aulas).
create function private.admin_catalog_delete_alias(p_actor uuid, p_id uuid, p_request uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb;
begin
  perform private.admin_catalog_require(p_actor, 'catalog.manage');
  v_before := private.admin_catalog_row('aliases', p_id);
  if v_before is null then
    raise exception using errcode = 'P0002', message = 'catalog_not_found';
  end if;
  delete from public.subject_aliases where id = p_id;
  perform private.admin_catalog_audit(p_actor, 'catalog.alias_delete', 'catalog_alias', p_id, v_before, null, p_request);
  return v_before;
end;
$$;

-- Sugestões: aprovar (cria a disciplina publicada na categoria escolhida), marcar como duplicada
-- (aponta para a disciplina existente e cria o sinônimo) ou recusar.
create function private.admin_catalog_resolve_request(
  p_actor uuid, p_id uuid, p_resolution text, p_category_id uuid, p_subject_id uuid, p_note text, p_request uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.subject_requests;
  v_before jsonb;
  v_subject smallint;
  v_slug text;
begin
  perform private.admin_catalog_require(p_actor, 'catalog.manage');
  select * into q from public.subject_requests where id = p_id for update;
  if q.id is null then
    raise exception using errcode = 'P0002', message = 'catalog_not_found';
  end if;
  if q.status <> 'pending' then
    raise exception using errcode = 'P0001', message = 'subject_request_resolved';
  end if;
  v_before := private.admin_catalog_row('requests', p_id);
  if p_resolution = 'approve' then
    if p_category_id is null or not exists (select 1 from public.subject_categories c where c.id = p_category_id) then
      raise exception using errcode = '22023', message = 'catalog_invalid', detail = 'categoria obrigatória';
    end if;
    v_slug := private.catalog_slug(q.name);
    if exists (select 1 from public.subjects s where s.slug = v_slug or s.search_key = q.name_key) then
      raise exception using errcode = '23505', message = 'catalog_duplicate';
    end if;
    insert into public.subjects (slug, name, category_id, status, is_active)
    values (v_slug, q.name, p_category_id, 'published', true) returning id into v_subject;
    perform private.admin_catalog_audit(p_actor, 'catalog.subject_create', 'catalog_subject',
      (select public_id from public.subjects where id = v_subject), null,
      private.admin_catalog_row('subjects', (select public_id from public.subjects where id = v_subject)), p_request);
  elsif p_resolution = 'duplicate' then
    select s.id into v_subject from public.subjects s where s.public_id = p_subject_id;
    if v_subject is null then
      raise exception using errcode = 'P0002', message = 'catalog_not_found';
    end if;
    if not exists (select 1 from public.subject_aliases a where a.alias_key = q.name_key)
       and not exists (select 1 from public.subjects s where s.search_key = q.name_key) then
      insert into public.subject_aliases (subject_id, alias) values (v_subject, q.name);
    end if;
  elsif p_resolution <> 'reject' then
    raise exception using errcode = '22023', message = 'catalog_invalid';
  end if;
  update public.subject_requests set
    status = case p_resolution when 'approve' then 'approved' when 'duplicate' then 'duplicate' else 'rejected' end,
    resolved_subject_id = v_subject,
    resolution_note = nullif(btrim(coalesce(p_note, '')), ''),
    resolved_by = p_actor,
    resolved_at = now()
   where id = p_id;
  perform private.admin_catalog_audit(p_actor, 'catalog.request_' || p_resolution, 'catalog_request',
    p_id, v_before, private.admin_catalog_row('requests', p_id), p_request);
  return private.admin_catalog_row('requests', p_id);
end;
$$;

revoke all on function
  private.admin_catalog_stats(uuid),
  private.admin_catalog_require(uuid, text),
  private.admin_catalog_audit(uuid, text, text, uuid, jsonb, jsonb, uuid),
  private.admin_catalog_row(text, uuid),
  private.admin_catalog_list(uuid, text, text, boolean, integer, integer),
  private.admin_catalog_save(uuid, text, uuid, jsonb, uuid),
  private.admin_catalog_delete_alias(uuid, uuid, uuid),
  private.admin_catalog_resolve_request(uuid, uuid, text, uuid, uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function
  private.admin_catalog_stats(uuid),
  private.admin_catalog_list(uuid, text, text, boolean, integer, integer),
  private.admin_catalog_save(uuid, text, uuid, jsonb, uuid),
  private.admin_catalog_delete_alias(uuid, uuid, uuid),
  private.admin_catalog_resolve_request(uuid, uuid, text, uuid, uuid, text, uuid)
  to edusearch_api;

comment on table public.subject_categories is 'Categorias do catálogo acadêmico (dados de referência).';
comment on table public.subject_aliases is 'Sinônimos de disciplinas para a busca (ex.: "matemática financeira" ↔ "finanças").';
comment on table public.specialties is 'Especialidades (gerais ou ligadas a uma disciplina). Escolhê-las não credencia o professor.';
comment on table public.education_levels is 'Nome, ordem e status dos valores de public.education_level.';
comment on table public.learning_goals is 'Objetivos de aprendizagem sugeridos ao aluno.';
comment on table public.teacher_specialties is 'Especialidades declaradas pelo professor (não comprovam credenciamento).';
comment on table public.subject_requests is 'Sugestões de novas disciplinas, decididas pela equipe no Admin.';
comment on table public.catalog_meta is 'Versão do catálogo (ETag das leituras públicas).';
