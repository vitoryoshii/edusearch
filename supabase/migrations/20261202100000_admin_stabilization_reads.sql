-- Admin V2.1: read contracts only. Review and apply separately; no financial data changes.
create function private.admin_teachers_v2(p_actor uuid,p_limit integer,p_offset integer,p_status text)
returns jsonb language plpgsql security definer set search_path='' stable as $$
begin
  if not private.admin_has_permission(p_actor,'teachers.read') then raise exception 'admin_forbidden' using errcode='42501'; end if;
  return (select jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb),'limit',p_limit,'offset',p_offset) from (
    select p.id,p.display_name,p.status::text as account_status,tp.verification_status::text,
      tp.is_published,tp.price_cents,tp.created_at,coalesce(v.status::text,'not_started') as credential_status,
      (v.status='approved' and tp.verification_status='pending' and private.admin_has_permission(p_actor,'teachers.approve')) is true as can_approve
    from public.teacher_profiles tp join public.profiles p on p.id=tp.user_id
    left join private.teacher_verifications v on v.teacher_id=tp.user_id
    where p_status is null or tp.verification_status::text=p_status
    order by tp.created_at desc,p.id limit least(greatest(p_limit,1),100) offset greatest(p_offset,0)
  ) t);
end $$;

create function private.admin_dashboard_v2(p_actor uuid,p_since timestamptz,p_environment text)
returns jsonb language plpgsql security definer set search_path='' stable as $$
declare v_base jsonb; v_finance jsonb;
begin
  if not private.admin_has_permission(p_actor,'dashboard.read') then raise exception 'admin_forbidden' using errcode='42501'; end if;
  if p_environment not in ('production','sandbox') or p_environment is null then raise exception 'admin_environment_invalid' using errcode='22023'; end if;
  v_base := private.admin_dashboard(p_actor,p_since) - array['payments_paid','payments_pending','confirmed_volume_cents','platform_commission_cents'];
  if private.admin_has_permission(p_actor,'payments.read') then
    select jsonb_build_object(
      'payments_paid',count(*) filter(where status='paid'),
      'payments_pending',count(*) filter(where status='pending'),
      'transacted_volume_cents',coalesce(sum(amount_cents) filter(where paid_at is not null),0),
      'platform_commission_cents',coalesce(sum(commission_cents) filter(where paid_at is not null),0),
      'gateway_fees_cents',coalesce(sum(gateway_fee_cents) filter(where paid_at is not null),0),
      'fees_unknown_count',count(*) filter(where paid_at is not null and gateway_fee_cents is null),
      'refunds_cents',coalesce(sum(amount_cents) filter(where status='refunded'),0),
      'refunded_commission_cents',coalesce(sum(commission_cents) filter(where status='refunded'),0),
      'disputed_count',count(*) filter(where status='under_dispute'),
      'net_revenue_cents',case when count(*) filter(where paid_at is not null and (gateway_fee_cents is null or status='under_dispute'))=0
        then coalesce(sum(case when status='refunded' then -coalesce(gateway_fee_cents,0) else commission_cents-coalesce(gateway_fee_cents,0) end) filter(where paid_at is not null),0) else null end
    ) into v_finance from public.payment_intents where environment::text=p_environment and created_at>=p_since;
  end if;
  return v_base || jsonb_build_object('financial_environment',p_environment,'finance_available',v_finance is not null,'finance',v_finance);
end $$;

create function private.admin_financial_list_v2(p_actor uuid,p_kind text,p_limit integer,p_offset integer,p_environment text)
returns jsonb language plpgsql security definer set search_path='' stable as $$
declare v_items jsonb;
begin
  if not private.admin_has_permission(p_actor,'payments.read') then raise exception 'admin_forbidden' using errcode='42501'; end if;
  if p_limit not between 1 and 100 or p_offset<0 or p_environment not in ('production','sandbox') or p_environment is null then raise exception 'admin_filter_invalid' using errcode='22023'; end if;
  if p_kind='payments' then
    select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) into v_items from (
      select id,gateway_charge_id,status::text,amount_cents,commission_cents,teacher_share_cents,gateway_fee_cents,environment::text,split_status::text,created_at,paid_at,refunded_at
      from public.payment_intents where environment::text=p_environment order by created_at desc,id limit p_limit offset p_offset
    ) t;
  elsif p_kind='payout_accounts' then
    select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) into v_items from (
      select a.teacher_id,p.display_name,a.sub_account_id,a.tax_id_last4,a.environment::text,a.status,a.updated_at
      from public.teacher_payout_accounts a join public.profiles p on p.id=a.teacher_id
      where a.environment::text=p_environment order by a.updated_at desc,a.teacher_id limit p_limit offset p_offset
    ) t;
  else raise exception 'admin_filter_invalid' using errcode='22023'; end if;
  return jsonb_build_object('items',v_items,'limit',p_limit,'offset',p_offset,'environment',p_environment);
end $$;

revoke all on function private.admin_teachers_v2(uuid,integer,integer,text),private.admin_dashboard_v2(uuid,timestamptz,text),private.admin_financial_list_v2(uuid,text,integer,integer,text) from public,anon,authenticated;
grant execute on function private.admin_teachers_v2(uuid,integer,integer,text),private.admin_dashboard_v2(uuid,timestamptz,text),private.admin_financial_list_v2(uuid,text,integer,integer,text) to edusearch_api;
