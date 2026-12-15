begin;
do $$
declare
  u uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); acc uuid; other_acc uuid;
  ct uuid; conv uuid; msg uuid; o uuid; reminder uuid; anchor bigint; reminder_event bigint; legacy bigint;
  data jsonb; run uuid:=gen_random_uuid(); model_event bigint; j record;
begin
  insert into auth.users(id,email,raw_app_meta_data) values
    (u,u||'@example.invalid','{"invite_exempt":true}'),(v,v||'@example.invalid','{"invite_exempt":true}');
  select account_id into strict acc from public.profiles where user_id=u;
  select account_id into strict other_acc from public.profiles where user_id=v;
  insert into public.business_settings(account_id,new_conversation_mode,daily_ai_turn_limit) values(acc,'AI',30);
  insert into public.contacts(user_id,account_id,phone) values(u,acc,'+60100000003') returning id into ct;
  insert into public.conversations(user_id,account_id,contact_id) values(u,acc,ct) returning id into conv;
  insert into public.messages(conversation_id,sender_type,content_type,content_text,message_id)
    values(conv,'customer','text','private words','op-1') returning id into msg;
  insert into app_private.inbound_processing_events(message_id,conversation_id,account_id,received_at)
    values(msg,conv,acc,now()-interval '2 minutes');
  if has_function_privilege('authenticated','public.worker_pulse(text,boolean)','execute')
    or has_function_privilege('anon','public.reception_health(uuid)','execute')
    or has_function_privilege('anon','public.reception_timeline(uuid,bigint)','execute')
    or has_function_privilege('anon','public.queue_reception_checks(uuid,uuid)','execute')
    then raise exception 'Unexpected metrics access'; end if;
  set local role service_role;
  perform public.worker_pulse('conversation',true);
  perform public.worker_pulse('dispatch',true);
  reset role;
  perform set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
  set local role authenticated;
  data:=public.reception_health(acc);
  if not (data @> '{"queued":1,"working":0,"dispatchEnabled":true,"dailyLimit":30}') or
    (data->>'oldestDueSeconds')::int<110 or data#>>'{pulseSeconds,conversation}' is null
    or public.reception_health(other_acc) is not null then raise exception 'Incorrect queue scope %',data; end if;
  reset role;

  select * into strict j from public.claim_agent_work();
  if not (public.reception_health(acc) @> '{"queued":0,"working":1,"oldestDueSeconds":0,"today":1}')
    then raise exception 'Lease counted as a waiting job'; end if;
  insert into public.agent_attempts(account_id,conversation_id,revision,purpose,result,policy,elapsed_ms)
    values(acc,conv,j.message_revision,'voice','transcribed','voice-v1',200),
          (acc,conv,j.message_revision,'auto','rejected: Not JSON','v4',800),
          (acc,conv,100,'draft','returned','v4',230);
  insert into public.agent_attempts(account_id,conversation_id,revision,purpose,result,policy,elapsed_ms)
    values(acc,conv,j.message_revision,'auto','returned','v4-retry',1800) returning id into model_event;
  if not public.apply_agent_turn(conv,j.lease_token,j.message_revision,'{"reply":"private reply","language":"en"}')
    then raise exception 'Could not stage fixture'; end if;
  select id into strict o from app_private.ai_reply_outbox where conversation_id=conv;
  if not (public.reception_health(acc) @> '{"replies":1,"working":0}') then raise exception 'Queued reply missing'; end if;
  insert into app_private.ai_reply_outbox(account_id,conversation_id,message_revision,ownership_version,reply_text,kind)
    select acc,conv,j.message_revision,ownership_version,'private reminder','TRIAL_REMINDER'
    from public.conversations where id=conv returning id into reminder;
  -- One row per chat may be PROCESSING at a time.
  update app_private.ai_reply_outbox set status='PROCESSING' where id=o;
  update app_private.ai_reply_outbox set status='SENT',sent_at=clock_timestamp() where id=o;
  update app_private.ai_reply_outbox set status='PROCESSING' where id=reminder;
  update app_private.ai_reply_outbox set status='SENT',sent_at=clock_timestamp() where id=reminder;
  update app_private.ai_reply_outbox set status='DELIVERED' where id=reminder;
  update app_private.ai_reply_outbox set status='FAILED' where id=o;
  select id into strict anchor from public.agent_attempts where outbox_id=o;
  select id into strict reminder_event from public.agent_attempts where outbox_id=reminder;
  insert into public.agent_attempts(account_id,conversation_id,revision,purpose,result,policy,elapsed_ms)
    values(acc,conv,j.message_revision,'dispatch','SENT','v1',800) returning id into legacy;
  set local role authenticated;
  data:=public.reception_timeline(conv,anchor);
  if data is null or data->>'status'<>'FAILED' or jsonb_array_length(data->'events')<>5
    or data->>'received' is null or data->>'claimed' is null or data::text like '%private%'
    or data::text like '%DELIVERED%' or public.reception_timeline(conv) is distinct from data
    or public.reception_timeline(conv,model_event) is distinct from data then raise exception 'Bad reply timeline %',data; end if;
  data:=public.reception_timeline(conv,reminder_event);
  if jsonb_array_length(data->'events')<>1 or data->>'received' is not null or data->>'status'<>'DELIVERED'
    or data#>>'{events,0,receiptMs}' is not null then raise exception 'Reminder borrowed the reply clock'; end if;
  data:=public.reception_timeline(conv,legacy);
  if jsonb_array_length(data->'events')<>1 or data->>'unlinked'<>'true' then raise exception 'Guessed legacy link'; end if;

  perform public.queue_reception_checks(acc,run);
  perform public.queue_reception_checks(acc,run);
  if (select count(*) from public.ai_test_questions where check_run=run and conversation_id is null)<>6
    or not (public.reception_health(acc) @> '{"tests":6,"drafts":0}') then raise exception 'Test batch duplicated or attached to chat'; end if;
  begin
    perform public.queue_reception_checks(acc,gen_random_uuid());
    raise exception 'Overlapping run accepted';
  exception when sqlstate 'PT409' then null; end;
  begin
    insert into public.ai_test_questions(account_id,question,check_run,check_case)
      values(acc,'not a check',gen_random_uuid(),'staff_ms');
    raise exception 'Forged case accepted';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',json_build_object('sub',v,'role','authenticated')::text,true);
  if public.reception_health(acc) is not null or public.reception_timeline(conv,anchor) is not null
    or exists(select from public.ai_test_questions where check_run=run) then raise exception 'Cross-account read'; end if;
  begin
    perform public.queue_reception_checks(acc,gen_random_uuid());
    raise exception 'Cross-account checks accepted';
  exception when insufficient_privilege then null; end;
  reset role;
  update public.ai_test_questions set status='DONE',answered_at=now() where check_run=run;
  insert into public.ai_test_questions(account_id,created_by,question,status) select acc,u,'test','DONE' from generate_series(1,89);
  perform set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
  set local role authenticated;
  begin
    perform public.queue_reception_checks(acc,gen_random_uuid());
    raise exception 'Quota exceeded';
  exception when sqlstate 'PT429' then null; end;
  if (select count(*) from public.ai_test_questions where account_id=acc)<>95 then raise exception 'Partial batch'; end if;
  reset role;
end $$;
rollback;
