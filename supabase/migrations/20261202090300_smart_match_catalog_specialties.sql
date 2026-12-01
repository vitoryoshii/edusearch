-- EduSearch — Catálogo Acadêmico V1 (4/4): Smart Match lê as especialidades do catálogo.
--
-- Mesma função e MESMO filtro de elegibilidade da 20261129100000 (credenciamento aprovado pelo
-- Trust Engine, publicado/aprovado, conta não suspensa, preço, duração, disponibilidade e, em
-- produção, conta de recebimento ativa). Única mudança: cada candidato traz também os nomes das
-- especialidades do catálogo que declarou (gerais ou desta disciplina), usados pela API para
-- explicar e desempatar pelo objetivo do aluno. Declarar especialidade não torna ninguém elegível.

create or replace function private.match_candidates(p_subject text, p_env public.payment_environment)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(c) order by c.display_name, c.id), '[]'::jsonb)
    from (
      select t.user_id as id, p.display_name, p.avatar_url, t.headline, t.specialties,
             t.experience::text as experience, t.modality::text as modality, t.price_cents,
             t.teaching_methods::text[] as teaching_methods,
             t.lesson_durations_minutes::int[] as lesson_durations_minutes,
             ts.levels::text[] as subject_levels,
             -- Catálogo acadêmico: especialidades declaradas (gerais ou desta disciplina). Só
             -- explicam e desempatam (objetivo do aluno); não alteram a nota nem a elegibilidade.
             coalesce(array(select sp.name from public.teacher_specialties as tsp
                              join public.specialties as sp on sp.id = tsp.specialty_id
                             where tsp.teacher_id = t.user_id and sp.status = 'published'
                               and (sp.subject_id is null or sp.subject_id = s.id)
                             order by sp.sort_order, sp.name), '{}') as catalog_specialties,
             (select coalesce(jsonb_agg(jsonb_build_object('weekday', a.weekday, 'start_minute', a.start_minute,
                                                           'end_minute', a.end_minute)), '[]'::jsonb)
                from public.teacher_availability as a where a.teacher_id = t.user_id) as windows
        from public.teacher_profiles as t
        join public.profiles as p on p.id = t.user_id
        join public.teacher_subjects as ts on ts.teacher_id = t.user_id
        join public.subjects as s on s.id = ts.subject_id and s.slug = p_subject
       where t.is_published
         and t.verification_status = 'approved'
         and p.status <> 'suspended'
         and t.user_id is distinct from private.claims_sub()
         and exists (select 1 from private.teacher_verifications as v
                      where v.teacher_id = t.user_id and v.status = 'approved')
         and t.price_cents is not null
         and cardinality(t.lesson_durations_minutes) > 0
         and exists (select 1 from public.teacher_availability as a where a.teacher_id = t.user_id)
         and (p_env = 'sandbox' or exists (
               select 1 from public.teacher_payout_accounts as pa
                where pa.teacher_id = t.user_id and pa.environment = p_env and pa.status = 'active'))
       limit 200
    ) as c;
$$;

revoke all on function private.match_candidates(text, public.payment_environment) from public, anon, authenticated;
grant execute on function private.match_candidates(text, public.payment_environment) to edusearch_api;
