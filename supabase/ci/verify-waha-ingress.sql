begin;

insert into auth.users(id, email, raw_app_meta_data)
values ('f0000000-0000-4000-8000-000000000001','waha-crm@example.invalid', '{"invite_exempt":true}');
insert into public.contacts(user_id,account_id,phone)
select user_id,account_id,'+15551230000' from public.profiles
where user_id='f0000000-0000-4000-8000-000000000001';
insert into app_private.waha_connections(session_name,account_id,enabled)
select 'waha-crm-fixture',id,true from public.accounts
where owner_user_id='f0000000-0000-4000-8000-000000000001';

set local role service_role;
select public.record_waha_webhook_event('{"session":"waha-crm-fixture","providerMessageId":"false_15551230000@c.us_fixture","kind":"inbound","chatId":"15551230000@c.us","text":"hello","timestamp":1800000000}');
select public.record_waha_webhook_event('{"session":"waha-crm-fixture","providerMessageId":"false_15551230000@c.us_fixture","kind":"inbound","chatId":"15551230000@c.us","text":"hello","timestamp":1800000000}');
select public.record_waha_webhook_event('{"session":"waha-crm-fixture","providerMessageId":"true_15551230000@c.us_echo","kind":"outbound","source":"API","chatId":"15551230000@c.us"}');
reset role;

do $$
declare
  fixture_conversation uuid;
  dispatch record;
  lease uuid := gen_random_uuid();
  phone_reply jsonb := '{"session":"waha-crm-fixture","providerMessageId":"true_15551230000@c.us_manual","kind":"outbound","source":"APP","chatId":"15551230000@c.us"}';
begin
  if (select count(*) from public.contacts where user_id='f0000000-0000-4000-8000-000000000001') <> 2 then
    raise exception 'WAHA and Meta contacts were not isolated';
  end if;
  if (select count(*) from public.messages m
      join app_private.inbound_processing_events e on e.message_id=m.id
      join app_private.conversation_pending p on p.conversation_id=m.conversation_id
      join public.conversations c on c.id=m.conversation_id
      join app_private.waha_contacts w on w.contact_id=c.contact_id
      where w.session_name='waha-crm-fixture' and m.content_text='hello'
        and p.message_revision=1 and c.unread_count=1 and c.handling_mode='HUMAN') <> 1 then
    raise exception 'WAHA CRM message, queue revision or unread count did not match';
  end if;
  if exists (select from public.messages where message_id='true_15551230000@c.us_echo') then
    raise exception 'WAHA outbound echo entered CRM inbound';
  end if;

  select c.id into strict fixture_conversation from public.conversations c
  join app_private.waha_contacts w on w.contact_id=c.contact_id
  where w.session_name='waha-crm-fixture';
  update public.conversations set handling_mode='AI' where id=fixture_conversation;
  insert into app_private.ai_reply_outbox(account_id,conversation_id,message_revision,ownership_version,reply_text)
  select account_id,id,1,ownership_version,'fixture reply' from public.conversations where id=fixture_conversation;
  select * into strict dispatch from public.claim_ai_dispatch_work();
  if dispatch.provider is distinct from 'WAHA' or dispatch.waha_session is distinct from 'waha-crm-fixture'
    or dispatch.waha_chat_id is distinct from '15551230000@c.us' then
    raise exception 'Expected the WAHA route for the bound conversation';
  end if;
  insert into app_private.waha_connections(session_name,account_id,enabled)
  values ('other-waha-fixture',dispatch.account_id,true);
  perform public.record_waha_webhook_event('{"session":"other-waha-fixture","providerMessageId":"true_15551230000@c.us_reply","kind":"delivery","status":"READ"}');
  perform public.record_waha_webhook_event('{"session":"waha-crm-fixture","providerMessageId":"true_15551230000@c.us_reply","kind":"delivery","status":"SENT"}');
  if not public.finish_ai_dispatch_work(dispatch.id,dispatch.dispatch_token,'SENT',
    'true_15551230000@c.us_reply',dispatch.waha_session) then
    raise exception 'Dispatch could not persist its receipt';
  end if;
  perform public.claim_ai_dispatch_work();
  if (select status from app_private.ai_reply_outbox where id=dispatch.id) <> 'SENT' then
    raise exception 'A foreign session receipt changed the reply status';
  end if;
  perform public.record_waha_webhook_event('{"session":"waha-crm-fixture","providerMessageId":"true_15551230000@c.us_reply","kind":"delivery","status":"READ"}');
  perform public.claim_ai_dispatch_work();
  if (select status from app_private.ai_reply_outbox where id=dispatch.id) <> 'DELIVERED' then
    raise exception 'WAHA read receipt was not reconciled';
  end if;
  update app_private.waha_connections set enabled=false where session_name='waha-crm-fixture';
  update app_private.conversation_pending set message_revision=2 where conversation_id=fixture_conversation;
  insert into app_private.ai_reply_outbox(account_id,conversation_id,message_revision,ownership_version,reply_text)
  select account_id,id,2,ownership_version,'fixture retry' from public.conversations where id=fixture_conversation;
  select * into strict dispatch from public.claim_ai_dispatch_work();
  if dispatch.provider is not null then
    raise exception 'Disabled WAHA route fell back to another provider';
  end if;

  update app_private.waha_connections set enabled=true where session_name='waha-crm-fixture';
  update app_private.conversation_pending set lease_token=lease, lease_until=now()+interval '60 seconds'
  where conversation_id=fixture_conversation;
  set local role service_role;
  perform public.record_waha_webhook_event(
    '{"session":"waha-crm-fixture","providerMessageId":"true_15551230000@c.us_ai","kind":"outbound","source":"API","chatId":"15551230000@c.us"}'
  );
  reset role;
  if (select handling_mode from public.conversations where id=fixture_conversation) <> 'AI' then
    raise exception 'API echo triggered takeover';
  end if;
  set local role service_role;
  perform public.record_waha_webhook_event(phone_reply);
  reset role;
  if not exists (select from public.conversations where id=fixture_conversation
      and handling_mode='HUMAN' and ai_autoreply_disabled)
    or not exists (select from app_private.conversation_pending where conversation_id=fixture_conversation
      and lease_token is null and message_revision=2)
    or not exists (select from app_private.conversation_ownership_audit where conversation_id=fixture_conversation
      and source='WAHA_APP' and actor_id is null and provider_message_id=phone_reply->>'providerMessageId') then
    raise exception 'Phone reply did not take over, revoke the lease and record the source';
  end if;

  update public.conversations set handling_mode='AI' where id=fixture_conversation;
  set local role service_role;
  perform public.record_waha_webhook_event(phone_reply);
  reset role;
  if (select handling_mode from public.conversations where id=fixture_conversation) <> 'AI' then
    raise exception 'Duplicate phone echo overrode a later ownership change';
  end if;
end;
$$;

-- 117: sender name and phone fill empty contact fields; a copied attachment is stored as media.
do $$
declare
  acct uuid := (select account_id from app_private.waha_connections where session_name='waha-crm-fixture');
  lid_contact uuid;
  shared_contact uuid;
  media_row record;
begin
  if public.waha_session_account('waha-crm-fixture') is distinct from acct then
    raise exception 'waha_session_account did not resolve the bound account';
  end if;
  set local role service_role;
  perform public.record_waha_webhook_event(jsonb_build_object(
    'session','waha-crm-fixture','providerMessageId','false_777@lid_m1','kind','inbound','chatId','777@lid',
    'text','[Attachment - open WhatsApp to view] court?','caption','court?','timestamp',1800000100,
    'pushName','Mei Ling','phone','60123456789',
    'mediaUrl','/api/whatsapp/chat-media/account-' || acct || '/inbound/m1-image-1800000100.jpg',
    'mediaType','image/jpeg','contentType','image'));
  -- A foreign account's object is ignored and the text placeholder is kept.
  perform public.record_waha_webhook_event(jsonb_build_object(
    'session','waha-crm-fixture','providerMessageId','false_777@lid_m2','kind','inbound','chatId','777@lid',
    'text','[Attachment - open WhatsApp to view]','timestamp',1800000200,'pushName','Someone Else',
    'mediaUrl','/api/whatsapp/chat-media/account-00000000-0000-4000-8000-000000000000/inbound/x.jpg',
    'mediaType','image/jpeg','contentType','image'));
  -- A number that another contact already has is not copied (unique phone per account).
  perform public.record_waha_webhook_event(jsonb_build_object(
    'session','waha-crm-fixture','providerMessageId','false_888@lid_m3','kind','inbound','chatId','888@lid',
    'text','hi','timestamp',1800000300,'phone','15551230000'));
  reset role;

  select contact_id into strict lid_contact from app_private.waha_contacts where chat_id='777@lid';
  if not exists (select from public.contacts where id=lid_contact and name='Mei Ling' and phone='60123456789') then
    raise exception 'Sender name or phone was not stored, or a later name overwrote it';
  end if;
  select m.content_type, m.content_text, m.media_url, m.media_type into strict media_row from public.messages m
  where m.message_id='false_777@lid_m1';
  if media_row.content_type <> 'image' or media_row.content_text <> 'court?' or media_row.media_type <> 'image/jpeg'
    or media_row.media_url not like '/api/whatsapp/chat-media/account-%' then
    raise exception 'Copied attachment was not stored as an image message';
  end if;
  if (select content_type from public.messages where message_id='false_777@lid_m2') <> 'text' then
    raise exception 'A foreign chat-media object was accepted';
  end if;
  select contact_id into strict shared_contact from app_private.waha_contacts where chat_id='888@lid';
  if (select phone from public.contacts where id=shared_contact) <> '' then
    raise exception 'A phone owned by another contact was copied';
  end if;
end;
$$;

rollback;
