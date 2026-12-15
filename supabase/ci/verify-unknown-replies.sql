-- 138: an UNKNOWN reply shows in the chat as 'unknown'; WAHA's echo of the same text settles it once
-- (outbox SENT with the real id, message 'sent', action resolved). Different text or a used echo never does.
begin;
insert into auth.users(id, email, raw_app_meta_data)
values ('f0000000-0000-4000-8000-000000000138','unknown-replies@example.invalid','{"invite_exempt":true}');
insert into app_private.waha_connections(session_name,account_id,enabled)
select 'unknown-fixture',id,true from public.accounts where owner_user_id='f0000000-0000-4000-8000-000000000138';
set local role service_role;
select public.record_waha_webhook_event('{"session":"unknown-fixture","providerMessageId":"false_60222@c.us_in1","kind":"inbound","chatId":"60222@c.us","text":"Price for kids class?","timestamp":1800000400}');
reset role;

do $$
declare conv uuid; acc uuid; d record; first_id uuid; second_id uuid; third_id uuid;
  echo text := '{"session":"unknown-fixture","kind":"outbound","source":"API","chatId":"60222@c.us","timestamp":1800000500';
begin
  select c.id, c.account_id into strict conv, acc from public.conversations c
  join app_private.waha_contacts w on w.contact_id=c.contact_id where w.session_name='unknown-fixture';
  update public.conversations set handling_mode='AI' where id=conv;

  -- 1. Timeout: placeholder and action, then the echo arrives and settles it.
  insert into app_private.ai_reply_outbox(account_id,conversation_id,message_revision,ownership_version,reply_text)
  select account_id,id,1,ownership_version,'Kids class is RM40 per class.' from public.conversations where id=conv
  returning id into first_id;
  select * into strict d from public.claim_ai_dispatch_work();
  if not public.finish_ai_dispatch_work(d.id,d.dispatch_token,'UNKNOWN',null) then raise exception 'finish refused'; end if;
  if not exists (select from public.messages where conversation_id=conv and message_id='unknown:'||first_id
      and status='unknown' and sender_type='bot' and content_text='Kids class is RM40 per class.')
    or not exists (select from public.action_items where kind='REPLY_UNKNOWN' and ref_id=first_id and resolved_at is null) then
    raise exception 'UNKNOWN reply is not visible in the chat or has no action item';
  end if;
  -- A different text and an echo in another chat do not settle it.
  perform public.record_waha_webhook_event((echo||',"providerMessageId":"true_60222@c.us_other","text":"Something else"}')::jsonb);
  if (select status from app_private.ai_reply_outbox where id=first_id) <> 'UNKNOWN' then raise exception 'Different text settled the reply'; end if;
  perform public.record_waha_webhook_event((echo||',"providerMessageId":"true_60222@c.us_e1","text":"  Kids class is  RM40 per class. "}')::jsonb);
  if not exists (select from app_private.ai_reply_outbox where id=first_id and status='SENT'
      and provider_message_id='true_60222@c.us_e1' and receipt_waha_session='unknown-fixture')
    or not exists (select from public.messages where conversation_id=conv and message_id='true_60222@c.us_e1' and status='sent')
    or exists (select from public.messages where conversation_id=conv and message_id='unknown:'||first_id)
    or exists (select from public.action_items where kind='REPLY_UNKNOWN' and ref_id=first_id and resolved_at is null) then
    raise exception 'Echo did not settle the UNKNOWN reply';
  end if;
  if (select count(*) from public.messages where conversation_id=conv and sender_type='bot') <> 1 then
    raise exception 'Settling duplicated the reply';
  end if;

  -- 2. The echo arrives while the send is still PROCESSING; UNKNOWN then settles at once. A used echo is not reused.
  update app_private.conversation_pending set message_revision=2 where conversation_id=conv;
  insert into app_private.ai_reply_outbox(account_id,conversation_id,message_revision,ownership_version,reply_text)
  select account_id,id,2,ownership_version,'See you on Saturday!' from public.conversations where id=conv
  returning id into second_id;
  select * into strict d from public.claim_ai_dispatch_work();
  perform public.record_waha_webhook_event((echo||',"providerMessageId":"true_60222@c.us_e2","text":"See you on Saturday!"}')::jsonb);
  perform public.finish_ai_dispatch_work(d.id,d.dispatch_token,'UNKNOWN',null);
  if (select provider_message_id from app_private.ai_reply_outbox where id=second_id) is distinct from 'true_60222@c.us_e2' then
    raise exception 'An echo that arrived first did not settle the reply';
  end if;

  -- 3. Worker stopped mid-send: the expired lease turns UNKNOWN with the placeholder; no echo, so it stays unknown.
  update app_private.conversation_pending set message_revision=3 where conversation_id=conv;
  insert into app_private.ai_reply_outbox(account_id,conversation_id,message_revision,ownership_version,reply_text)
  select account_id,id,3,ownership_version,'See you on Saturday!' from public.conversations where id=conv
  returning id into third_id;
  select * into strict d from public.claim_ai_dispatch_work();
  update app_private.ai_reply_outbox set dispatch_until=now()-interval '1 second' where id=third_id;
  perform public.claim_ai_dispatch_work();
  if not exists (select from app_private.ai_reply_outbox where id=third_id and status='UNKNOWN')
    or not exists (select from public.messages where message_id='unknown:'||third_id and status='unknown')
    or not exists (select from public.action_items where kind='REPLY_UNKNOWN' and ref_id=third_id and resolved_at is null) then
    raise exception 'Expired send is not shown as unknown (the earlier echo must not be reused)';
  end if;
end $$;
rollback;
