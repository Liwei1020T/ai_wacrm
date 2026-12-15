select jsonb_build_object(
 'today', (now() at time zone 'Asia/Kuala_Lumpur')::date,
 'sessions', coalesce((select jsonb_agg(x order by x->>'startAt') from (
   select jsonb_build_object('id', cs.id, 'startAt', to_char(cs.start_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'), 'endAt', to_char(cs.end_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'), 'class', k.name,
     'minAge', k.min_age, 'maxAge', k.max_age, 'venue', v.name, 'area', a.name, 'address', v.address, 'maps', v.maps_url,
     -- As get_agent_test_context (128) gives it, without the phone: the model only ever sees the coach's name.
     'coach', (select jsonb_build_object('name', co.name)
       from public.coach_assignments ca join public.coaches co on co.id = ca.coach_id and co.active
       where ca.session_id = cs.id or (ca.session_id is null and ca.schedule_id = cs.schedule_id)
       order by ca.session_id is not null desc, ca.priority, co.name limit 1)) as x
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
     and (p.effective_to is null or p.effective_to >= (now() at time zone 'Asia/Kuala_Lumpur')::date)), '[]'),
 -- For a run without the API: the enabled knowledge in the worker's order, and the chosen model.
 'knowledge', coalesce((select jsonb_agg(jsonb_build_object('content', c.content, 'title', d.title) order by c.document_id, c.chunk_index)
   from public.ai_knowledge_chunks c join public.ai_knowledge_documents d on d.id = c.document_id and d.enabled
   where c.account_id = :'acct'), '[]'),
 'model', (select jsonb_strip_nulls(jsonb_build_object('model', b.agent_model, 'instructions', b.agent_instructions))
   from public.business_settings b where b.account_id = :'acct'));
