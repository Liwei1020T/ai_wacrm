-- 137: a reply typed on the phone (outbound, source APP) is saved once as a staff message of a known chat;
-- API echoes, unknown chats and events without text save nothing.
begin;
insert into auth.users(id, email, raw_app_meta_data)
values ('f0000000-0000-4000-8000-000000000137','phone-replies@example.invalid','{"invite_exempt":true}');
insert into app_private.waha_connections(session_name,account_id,enabled)
select 'phone-replies-fixture',id,true from public.accounts where owner_user_id='f0000000-0000-4000-8000-000000000137';

do $$
declare conv uuid; acc uuid;
  reply jsonb := '{"session":"phone-replies-fixture","providerMessageId":"true_60111@c.us_p1","kind":"outbound","source":"APP","chatId":"60111@c.us","text":"Coach will call you tonight","timestamp":1800000500}';
begin
  select account_id into strict acc from public.profiles where user_id='f0000000-0000-4000-8000-000000000137';
  set local role service_role;
  perform public.record_waha_webhook_event('{"session":"phone-replies-fixture","providerMessageId":"false_60111@c.us_c1","kind":"inbound","chatId":"60111@c.us","text":"Any class on Saturday?","timestamp":1800000400}');
  perform public.record_waha_webhook_event(reply);
  perform public.record_waha_webhook_event(reply);
  -- Echo of a CRM or AI send, a chat the CRM never saw, and a phone event with no text.
  perform public.record_waha_webhook_event('{"session":"phone-replies-fixture","providerMessageId":"true_60111@c.us_api","kind":"outbound","source":"API","chatId":"60111@c.us","text":"from the CRM","timestamp":1800000600}');
  perform public.record_waha_webhook_event('{"session":"phone-replies-fixture","providerMessageId":"true_60999@c.us_p2","kind":"outbound","source":"APP","chatId":"60999@c.us","text":"hello stranger","timestamp":1800000600}');
  perform public.record_waha_webhook_event('{"session":"phone-replies-fixture","providerMessageId":"true_60111@c.us_p3","kind":"outbound","source":"APP","chatId":"60111@c.us"}');
  reset role;

  select c.id into strict conv from public.conversations c
  join app_private.waha_contacts w on w.contact_id=c.contact_id where w.session_name='phone-replies-fixture';
  if (select count(*) from public.messages where conversation_id=conv and sender_type='agent') <> 1
    or not exists (select from public.messages where conversation_id=conv and sender_type='agent'
      and content_text='Coach will call you tonight' and message_id='true_60111@c.us_p1' and status='sent'
      and created_at=to_timestamp(1800000500)) then
    raise exception 'Phone reply was not saved exactly once as a staff message';
  end if;
  if not exists (select from public.conversations where id=conv and handling_mode='HUMAN'
      and last_message_text='Coach will call you tonight' and last_message_at>=to_timestamp(1800000500)
      and last_reply_at>=to_timestamp(1800000500) and unread_count=1) then
    raise exception 'Conversation preview, reply time, unread count or takeover is wrong';
  end if;
  if exists (select from public.messages where message_id in ('true_60111@c.us_api','true_60999@c.us_p2','true_60111@c.us_p3')) then
    raise exception 'An API echo, unknown chat or empty phone event was saved';
  end if;
  if (select count(*) from public.contacts where account_id=acc) <> 1 then
    raise exception 'A phone reply to an unknown chat created a contact';
  end if;
end $$;
rollback;
