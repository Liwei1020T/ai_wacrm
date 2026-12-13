select jsonb_build_object(
 'today', (now() at time zone 'Asia/Kuala_Lumpur')::date,
 'sessions', coalesce((select jsonb_agg(x order by x->>'startAt') from (
   select jsonb_build_object('id', cs.id, 'startAt', to_char(cs.start_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'), 'endAt', to_char(cs.end_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'), 'class', k.name,
     'minAge', k.min_age, 'maxAge', k.max_age, 'venue', v.name, 'area', a.name) as x
   from public.class_sessions cs
   join public.class_types k on k.id = cs.class_type_id and k.active
   join public.venues v on v.id = cs.venue_id and v.active
   join public.areas a on a.id = v.area_id and a.active
   where cs.account_id = :'acct' and cs.status = 'SCHEDULED' and cs.trial_available
     and cs.start_at > now() and cs.start_at < now() + interval '60 days'
   order by cs.start_at limit 1800) rows), '[]'),
 'pricing', coalesce((select jsonb_agg(jsonb_build_object('class', k.name, 'venue', v.name, 'amount', p.amount,
     'currency', p.currency, 'cycle', p.billing_cycle))
   from public.pricing_plans p join public.class_types k on k.id = p.class_type_id
   left join public.venues v on v.id = p.venue_id
   where p.account_id = :'acct' and p.active
     and p.effective_from <= (now() at time zone 'Asia/Kuala_Lumpur')::date
     and (p.effective_to is null or p.effective_to >= (now() at time zone 'Asia/Kuala_Lumpur')::date)), '[]'));
