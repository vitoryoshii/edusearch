-- EduSearch — Smart Match Engine V1: candidatos ELEGÍVEIS para recomendação determinística.
--
-- A pontuação (0–100) é calculada na API (app/matching.py); aqui só o filtro de elegibilidade,
-- que depende de dados que o aluno não pode ler diretamente (credenciamento e conta de recebimento):
--   * credenciamento aprovado pelo Trust Engine (private.teacher_verifications);
--   * perfil publicado e aprovado; conta ativa (não suspensa);
--   * ensina a disciplina pedida; preço definido; ao menos uma duração e uma janela de
--     disponibilidade cadastradas;
--   * elegibilidade comercial: em produção, conta de recebimento ativa no ambiente (sem ela o
--     checkout de produção recusa o Pix com split).
-- Devolve só dados públicos do perfil + níveis atendidos na disciplina + janelas semanais.
-- Nenhuma avaliação, nota ou professor fictício existe aqui.

create function private.match_candidates(p_subject text, p_env public.payment_environment)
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
