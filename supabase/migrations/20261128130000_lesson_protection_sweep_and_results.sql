-- EduSearch — Proteção de Aula: varredura agendada e resultado legível nas notificações.
--
-- Incremental sobre 20261128120000_lesson_protection_engine.sql (já integrada à main; não é
-- editada). Depende da reconciliação do Trust Engine (20261128090000/093000) apenas pela ordem.
--
-- * private.lesson_protection_sweep(lote): transições por tempo sem usuário (Cron → API), com as
--   MESMAS regras de private.lesson_protection_refresh. Idempotente e com FOR UPDATE SKIP LOCKED.
-- * private.admin_lesson_resolve: RESULTADO do e-mail passa a ser texto final, nunca o código
--   interno (release_to_teacher/refund_due). Assinatura e regras inalteradas.

/**
 * Varredura agendada (Cron → API, sem usuário): aplica as transições por tempo às aulas vencidas.
 * Idempotente (refresh só muda o que o relógio já determinou) e concorrente com segurança:
 * SKIP LOCKED evita duas execuções na mesma aula; o lote é limitado.
 */
create function private.lesson_protection_sweep(p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_before public.lesson_delivery_status;
  v_after public.lesson_delivery_status;
  v_checked integer := 0;
  v_changed integer := 0;
  v_completed integer := 0;
begin
  for r in
    select lp.lesson_id, lp.delivery_status
      from public.lesson_protection as lp join public.lessons as l on l.id = lp.lesson_id
     where (lp.delivery_status in ('scheduled', 'in_progress') and l.starts_at <= pg_catalog.now())
        or (lp.delivery_status = 'awaiting_confirmation' and lp.contest_deadline < pg_catalog.now())
     order by l.starts_at
     limit least(greatest(coalesce(p_limit, 50), 1), 500)
     for update of lp skip locked
  loop
    v_before := r.delivery_status;
    v_after := private.lesson_protection_refresh(r.lesson_id);
    v_checked := v_checked + 1;
    if v_after is distinct from v_before then
      v_changed := v_changed + 1;
    end if;
    if v_after = 'completed' then
      v_completed := v_completed + 1;
    end if;
  end loop;
  return jsonb_build_object('checked', v_checked, 'changed', v_changed, 'completed', v_completed);
end;
$$;

/**
 * Resolução humana: liberar ao professor (aula realizada) ou registrar reembolso devido (abre a
 * solicitação; nenhum estorno é executado). Aguardando confirmação só após a janela encerrar.
 */
create or replace function private.admin_lesson_resolve(p_actor uuid, p_lesson uuid, p_resolution text,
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
  v_result text;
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
  -- RESULTADO é texto final para o e-mail (nunca o código interno da resolução).
  v_result := case p_resolution
    when 'release_to_teacher' then 'A equipe EduSearch concluiu que a aula foi realizada.'
    else 'A equipe EduSearch concluiu que a aula não foi realizada. O reembolso ao aluno foi solicitado e será processado pela nossa equipe.'
  end;
  perform private.lesson_protection_notify(p_lesson, v.student_id, 'lesson.resolved', 'edusearch-aula-resolvida-v1',
    jsonb_build_object('RESULTADO', v_result));
  perform private.lesson_protection_notify(p_lesson, v.teacher_id, 'lesson.resolved', 'edusearch-aula-resolvida-v1',
    jsonb_build_object('RESULTADO', v_result));
  return jsonb_build_object('lesson_id', p_lesson, 'resolution', p_resolution);
end;
$$;

revoke all on function private.lesson_protection_sweep(integer) from public, anon, authenticated;
grant execute on function private.lesson_protection_sweep(integer) to edusearch_api;
revoke all on function private.admin_lesson_resolve(uuid, uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function private.admin_lesson_resolve(uuid, uuid, text, text, uuid) to edusearch_api;
