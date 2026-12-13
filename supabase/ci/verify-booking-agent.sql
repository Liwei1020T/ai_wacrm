-- Rolled-back acceptance fixture: booking transactions, confirmation, handoff, notifications.
begin;
do $$
declare
  u uuid := gen_random_uuid(); acc uuid;
  area uuid; venue uuid; class uuid; sched uuid; s1 uuid; s2 uuid; coach uuid;
  contact uuid; conv uuid; job record; ctx jsonb; n record; booking public.trial_bookings%rowtype;
  d public.students%rowtype; result text; turn jsonb; wa_id int := 0; pending_id uuid;

  procedure_ok boolean;
begin
  insert into auth.users(id, email, raw_app_meta_data) values (u, u || '@example.invalid', '{"invite_exempt":true}');
  select account_id into strict acc from public.profiles where user_id = u;
  insert into public.areas(account_id, code, name) values (acc, 'PG', 'Penang') returning id into area;
  insert into public.venues(account_id, area_id, name) values (acc, area, 'Hall A') returning id into venue;
  insert into public.class_types(account_id, name) values (acc, 'Basic') returning id into class;
  insert into public.schedules(account_id, venue_id, class_type_id, weekday, start_time, end_time, trial_available)
  values (acc, venue, class, extract(dow from (now() at time zone 'Asia/Kuala_Lumpur')::date + 2), '13:00', '15:00', true)
  returning id into sched;
  if public.generate_class_sessions(acc, 20) < 2 or public.generate_class_sessions(acc, 20) <> 0 then
    raise exception 'Session generation is not idempotent';
  end if;
  select id into s1 from public.class_sessions where account_id = acc order by start_at limit 1;
  select id into s2 from public.class_sessions where account_id = acc order by start_at offset 1 limit 1;
  if (select to_char(start_at at time zone 'Asia/Kuala_Lumpur', 'HH24:MI') from public.class_sessions where id = s1) <> '13:00' then
    raise exception 'Session time is not Kuala Lumpur local time';
  end if;
  insert into public.coaches(account_id, name, phone, notify_opt_in) values (acc, 'Coach', '+60111111111', true) returning id into coach;
  insert into public.coach_assignments(account_id, coach_id, schedule_id) values (acc, coach, sched);
  insert into public.business_settings(account_id, new_conversation_mode) values (acc, 'AI');

  insert into public.contacts(user_id, account_id, phone) values (u, acc, '+60123456789') returning id into contact;
  insert into public.conversations(user_id, account_id, contact_id) values (u, acc, contact) returning id into conv;
  if (select handling_mode from public.conversations where id = conv) <> 'AI' then
    raise exception 'New conversation did not follow the account setting';
  end if;

  -- Turn 1: customer asks, the server queues a confirmation summary.
  insert into public.messages(conversation_id, sender_type, content_type, content_text, message_id)
  values (conv, 'customer', 'text', 'I want a trial', 'w1') returning id into pending_id;
  insert into app_private.inbound_processing_events(message_id, conversation_id, account_id, received_at)
  values (pending_id, conv, acc, now() - interval '1 minute');
  select * into strict job from public.claim_conversation_work();
  ctx := public.get_agent_context(conv);
  if jsonb_array_length(ctx->'sessions') < 2 or ctx->>'phone' <> '+60123456789' then
    raise exception 'Agent context is incomplete: %', ctx;
  end if;
  if not public.agent_lease_valid(conv,job.lease_token,job.message_revision)
    or public.agent_lease_valid(conv,job.lease_token,job.message_revision+1)
    or public.agent_lease_valid(conv,gen_random_uuid(),job.message_revision) then
    raise exception 'Lease watchdog incorrectly accepted or refused a worker';
  end if;
  -- The model quotes these times to parents, so they must be Kuala Lumpur wall-clock times.
  if ctx->'sessions'->0->>'startAt' not like '%+08:00' then
    raise exception 'Session times are not in Kuala Lumpur time: %', ctx->'sessions'->0;
  end if;
  turn := jsonb_build_object('reply', 'summary', 'language', 'en', 'draft', jsonb_build_object(
    'action', 'CREATE', 'ready', true, 'successText', 'booked', 'fields', jsonb_build_object(
      'studentName', 'Ali', 'studentAge', 9, 'parentName', 'Siti', 'contactPhone', '+60123456789', 'sessionId', s1)));
  if not public.apply_agent_turn(conv, job.lease_token, job.message_revision, turn) then
    raise exception 'Turn was not applied';
  end if;
  if exists (select from public.trial_bookings where account_id = acc) then
    raise exception 'Booked without confirmation';
  end if;
  select * into strict n from public.claim_ai_dispatch_work();
  if not public.finish_ai_dispatch_work(n.id, n.dispatch_token, 'SENT', 'out-1') then
    raise exception 'Summary was not recorded as sent';
  end if;
  if not exists (select from public.messages where conversation_id = conv and sender_type = 'bot' and message_id = 'out-1') then
    raise exception 'AI reply is missing from CRM history';
  end if;

  if not exists(select from public.agent_attempts a where account_id=acc and conversation_id=conv
     and purpose='dispatch' and a.result='SENT' and context_ms is not null and first_reply and review_flags is not null and total_ms>=59000 and worker_wait_ms is not null and transport_ms is not null) then
    raise exception 'Dispatch timing missing';
  end if;
  set local role authenticated;
  perform set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
  if public.reception_detail(conv)->'draft'->>'action' is distinct from 'CREATE'
    or public.reception_conversion(acc)->>'booked' is distinct from '0' then raise exception 'Missing staff context'; end if;
  insert into public.reply_reviews(account_id,attempt_id,category,correction)
    select acc,a.id,'Correct','' from public.agent_attempts a where conversation_id=conv and purpose='dispatch';
  if not found then raise exception 'No review saved'; end if;
  if not exists(select from public.reception_trends(acc) where reviewed=1 and sent=1 and corrections=0)
    then raise exception 'Daily review totals'; end if;
  perform set_config('request.jwt.claims',json_build_object('sub',gen_random_uuid(),'role','authenticated')::text,true);
  if exists(select from public.reception_trends(acc)) or public.reception_detail(conv) is not null or public.reception_conversion(acc) is not null
    or exists(select from public.reply_reviews where account_id=acc) then raise exception 'Review scope'; end if;
  reset role;
  -- A reminder and the actual reply can have the same revision. Each has its own receipt.
  begin
    insert into app_private.ai_reply_outbox(account_id,conversation_id,message_revision,ownership_version,
      reply_text,status,kind)
    select acc,conv,message_revision,ownership_version,'reminder','PENDING','TRIAL_REMINDER'
      from app_private.ai_reply_outbox where id=n.id returning id into pending_id;
    update app_private.ai_reply_outbox set status='PROCESSING' where id=pending_id;
    update app_private.ai_reply_outbox set status='SENT',sent_at=clock_timestamp() where id=pending_id;
    update app_private.ai_reply_outbox set status='DELIVERED' where id=pending_id;
    if (select count(*) from public.agent_attempts where conversation_id=conv and receipt_status='DELIVERED')<>1
      then raise exception 'Reminder receipt applied to another message'; end if;
    perform set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
    if not exists(select from public.agent_attempts a where a.conversation_id=conv and a.outbox_id=pending_id
      and a.receipt_status='DELIVERED' and public.reception_detail(conv,a.id)->>'reply'='reminder')
      or not exists(select from public.agent_attempts a where a.conversation_id=conv and a.outbox_id=n.id
      and a.receipt_status is null and public.reception_detail(conv,a.id)->>'reply'='summary')
      then raise exception 'Wrong review or receipt for shared revision'; end if;
    raise exception using errcode='Z0001';
  exception when sqlstate 'Z0001' then null;
  end;
  update app_private.ai_reply_outbox set offered_sessions='[{"id":"slot","class":"Basic","venue":"Hall"}]' where id=n.id;
  if public.agent_offers(conv)#>>'{0,id}' is distinct from 'slot' then raise exception 'Offer not visible'; end if;
  begin
    insert into app_private.ai_reply_outbox(account_id,conversation_id,message_revision,ownership_version,
      reply_text,status,sent_at,quoted_plan)
    select acc,conv,9999,ownership_version,'fees','SENT',clock_timestamp(),'{"class":"Basic","venue":"Hall"}'
      from app_private.ai_reply_outbox where id=n.id;
    if public.agent_offers(conv)#>>'{0,id}' is distinct from 'slot' then raise exception 'Quote lost original choices'; end if;
    update app_private.ai_reply_outbox set quoted_plan='{"class":"Other","venue":"Hall"}'
      where conversation_id=conv and message_revision=9999;
    if public.agent_offers(conv) is not null then raise exception 'Unrelated quote retained old choices'; end if;
    raise exception using errcode='Z0001';
  exception when sqlstate 'Z0001' then null;
  end;
  update app_private.ai_reply_outbox set offered_sessions=null where id=n.id;
  -- A confirmation carrying a change must not commit.
  insert into public.messages(conversation_id, sender_type, content_type, content_text, message_id)
  values (conv, 'customer', 'text', 'confirm but change the time', 'w2') returning id into pending_id;
  insert into app_private.inbound_processing_events(message_id, conversation_id, account_id, received_at)
  values (pending_id, conv, acc, clock_timestamp());
  update app_private.conversation_pending set next_run_at = now() - interval '1 second' where conversation_id = conv;
  select * into strict job from public.claim_conversation_work();
  if public.try_confirm_draft(conv, job.lease_token, job.message_revision) <> 'NONE' then
    raise exception 'A modified confirmation was accepted';
  end if;
  -- Model re-proposes; the summary is sent again.
  perform public.apply_agent_turn(conv, job.lease_token, job.message_revision, turn);
  select * into strict n from public.claim_ai_dispatch_work();
  perform public.finish_ai_dispatch_work(n.id, n.dispatch_token, 'SENT', 'out-2');

  insert into public.messages(conversation_id, sender_type, content_type, content_text, message_id)
  values (conv, 'customer', 'text', '好的', 'w3') returning id into pending_id;
  insert into app_private.inbound_processing_events(message_id, conversation_id, account_id, received_at)
  values (pending_id, conv, acc, clock_timestamp());
  -- Thanks sent separately after the yes must not undo it.
  insert into public.messages(conversation_id, sender_type, content_type, content_text, message_id)
  values (conv, 'customer', 'text', '谢谢', 'w3b') returning id into pending_id;
  insert into app_private.inbound_processing_events(message_id, conversation_id, account_id, received_at)
  values (pending_id, conv, acc, clock_timestamp());
  update app_private.conversation_pending set next_run_at = now() - interval '1 second' where conversation_id = conv;
  update public.business_settings set daily_ai_turn_limit=1 where account_id=acc;
  select count(*) into wa_id from app_private.ai_turn_log where account_id=acc;
  select * into strict job from public.claim_agent_work();
  result := job.confirmation;
  if wa_id <> (select count(*) from app_private.ai_turn_log where account_id=acc) then
    raise exception 'Confirmation consumed inference quota';
  end if;
  update public.business_settings set daily_ai_turn_limit=null where account_id=acc;
  if result <> 'COMMITTED' then raise exception 'Confirmation failed: %', result; end if;
  if public.try_confirm_draft(conv, job.lease_token, job.message_revision) <> 'NONE'
    or (select count(*) from public.trial_bookings where account_id = acc) <> 1 then
    raise exception 'Confirmation is not idempotent';
  end if;
  select * into strict booking from public.trial_bookings where account_id = acc;
  update public.students set preferred_area='Penang', preferred_time='Saturday' where id=booking.student_id;
  ctx := public.get_agent_context(conv);
  if ctx #>> '{students,0,preferredTime}' is distinct from 'Saturday' or ctx #>> '{students,0,preferenceUpdated}' is null then
    raise exception 'Student preference missing';
  end if;
  if not exists (select from app_private.ai_reply_outbox o where o.conversation_id = conv
    and to_jsonb(o)::text like '%' || booking.reference || '%') then raise exception 'Missing booking reference'; end if;
  if (select count(*) from public.coach_notifications where booking_id = booking.id and event = 'TRIAL_CREATED') <> 1 then
    raise exception 'Coach notification missing';
  end if;
  select * into strict d from public.students where id = booking.student_id;

  begin
    perform public.admin_create_booking(acc, u, d.id, s2, null);
    raise exception 'Second active booking was allowed';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.admin_change_booking(acc, u, booking.id, 99, 'CANCEL', null, 'x');
    raise exception 'Stale revision was accepted';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.admin_change_booking(acc, u, booking.id, booking.revision, 'COMPLETE', null, 'x');
    raise exception 'Result recorded before class';
  exception when sqlstate 'PT409' then null;
  end;
  perform public.admin_change_booking(acc, u, booking.id, booking.revision, 'RESCHEDULE', s2, 'family asked');
  if not exists (select from public.coach_notifications where booking_id = booking.id and event = 'TRIAL_CREATED' and status = 'SKIPPED')
    or not exists (select from public.coach_notifications where booking_id = booking.id and event = 'TRIAL_RESCHEDULED' and status = 'PENDING') then
    raise exception 'Reschedule notifications are wrong';
  end if;

  update public.class_sessions set status = 'CANCELLED', exception_reason = 'rain' where id = s2;
  if not exists (select from public.action_items where account_id = acc and kind = 'SESSION_CHANGED') then
    raise exception 'Booked session change raised no action';
  end if;

  select * into strict n from public.claim_coach_notification();
  if n.provider is not null then raise exception 'Unconfigured coach channel was routed'; end if;
  perform public.finish_coach_notification(n.id, n.dispatch_token, 'UNKNOWN', null);
  if exists (select from public.claim_coach_notification()) then raise exception 'UNKNOWN was resent'; end if;
  if not exists (select from public.trial_bookings where id = booking.id and status = 'CONFIRMED') then
    raise exception 'Failed notification cancelled the booking';
  end if;

  -- Handoff queues one notice and stops AI; reopen follows the stored policy.
  insert into public.messages(conversation_id,sender_type,content_type,content_text,message_id)
    values(conv,'customer','text','妹妹9岁','family') returning id into pending_id;
  insert into app_private.inbound_processing_events(message_id,conversation_id,account_id,received_at)
    values(pending_id,conv,acc,now()-interval '1 minute');
  select * into strict job from public.claim_conversation_work();
  if not public.apply_agent_turn(conv,job.lease_token,job.message_revision,
    '{"language":"zh","handoff":"CUSTOMER_REQUEST","staffBrief":"Staff only"}') then raise exception 'No handoff'; end if;
  perform set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
  if public.reception_detail(conv)->>'brief' is distinct from 'Staff only'
   or public.get_agent_context(conv)#>>'{familyHistory,-1,words}' is distinct from '妹妹9岁'
   or public.get_agent_context(conv)::text like '%Staff only%' then raise exception 'Brief isolation'; end if;
  if app_private.request_handoff(conv, 'AGAIN') then raise exception 'Second handoff'; end if;
  if (select count(*) from app_private.ai_reply_outbox where conversation_id = conv and kind = 'HANDOFF_NOTICE') <> 1 then
    raise exception 'Handoff notice count is wrong';
  end if;
  insert into public.messages(conversation_id,sender_type,content_type,content_text,message_id,created_at)
    select conv,'customer','text','哥哥星期六','synthetic-'||i,clock_timestamp()+i*interval '1 second' from generate_series(1,25) i;
  if not (public.get_agent_context(conv)->'familyHistory' @> '[{"words":"妹妹9岁"}]'::jsonb) then
   raise exception 'Another sibling crowded out a prior age'; end if;
  perform public.resolve_conversation(acc, conv, u,
    (select ownership_version from public.conversations where id = conv), 'AI');
  if (select handling_mode from public.conversations where id = conv) <> 'HUMAN' then
    raise exception 'Resolve changed ownership too early';
  end if;
  update public.conversations set status = 'open' where id = conv;
  if (select handling_mode from public.conversations where id = conv) <> 'AI' then
    raise exception 'Reopen ignored the resume policy';
  end if;

  update public.conversations set handling_mode = 'HUMAN' where id = conv;
  update public.conversations set status = 'closed' where id = conv;
  update public.conversations set status = 'open' where id = conv;
  if (select handling_mode from public.conversations where id = conv) <> 'HUMAN' then
    raise exception 'An ordinary close and reopen returned the thread to AI';
  end if;

  -- Coach messages never reach the support agent.
  insert into public.contacts(user_id, account_id, phone) values (u, acc, '+60111111111') returning id into contact;
  insert into public.conversations(user_id, account_id, contact_id) values (u, acc, contact) returning id into conv;
  if (select handling_mode from public.conversations where id = conv) <> 'HUMAN' then
    raise exception 'Coach conversation went to AI';
  end if;

  -- Budget exhaustion hands off without another model call.
  update public.business_settings set daily_ai_turn_limit = 0 where account_id = acc;
  insert into public.contacts(user_id, account_id, phone) values (u, acc, '+60199999999') returning id into contact;
  insert into public.conversations(user_id, account_id, contact_id) values (u, acc, contact) returning id into conv;
  insert into public.messages(conversation_id, sender_type, content_type, content_text, message_id)
  values (conv, 'customer', 'text', 'hi', 'w9') returning id into pending_id;
  insert into app_private.inbound_processing_events(message_id, conversation_id, account_id, received_at)
  values (pending_id, conv, acc, now() - interval '1 minute');
  if exists (select from public.claim_agent_work())
    or (select handoff_reason from public.conversations where id = conv) <> 'AI_BUDGET' then
    raise exception 'Budget limit did not hand off';
  end if;

  -- Browser roles cannot write business data or read another account.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  if exists (select from public.students) or exists (select from public.trial_bookings) then
    raise exception 'Cross-account read';
  end if;
  begin
    insert into public.areas(account_id, code, name) values (acc, 'X', 'X');
    raise exception 'Browser write was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.try_confirm_draft(conv, gen_random_uuid(), 1);
    raise exception 'Browser could call the confirm function';
  exception when insufficient_privilege then null;
  end;
  reset role;
end $$;
rollback;
