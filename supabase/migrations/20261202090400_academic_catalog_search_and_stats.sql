-- EduSearch — Catálogo Acadêmico V1.1 (1/2): busca por categoria e indicadores do Admin.
--
-- Aditiva sobre 20261202090100 (já aplicada em main; migrations aplicadas nunca são editadas):
-- * subject_categories.search_key (sem acentos), mantida pelo mesmo gatilho das disciplinas, para a
--   busca pública casar também pelo nome da categoria ("idiomas" → Inglês, Espanhol...).
-- * private.admin_catalog_stats: contagens reais do módulo Catálogo Acadêmico (catalog.read).
-- Não altera RLS, grants de tabelas, dados existentes nem as funções de escrita.

alter table public.subject_categories add column search_key text not null default '';
update public.subject_categories set search_key = private.catalog_key(name);
create trigger subject_categories_search_key before insert or update of name on public.subject_categories
  for each row execute function private.catalog_search_key();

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
revoke all on function private.admin_catalog_stats(uuid) from public, anon, authenticated;
grant execute on function private.admin_catalog_stats(uuid) to edusearch_api;
