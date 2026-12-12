-- 125_waha_typing_target (owner decision, 12 December 2026)
--
-- The worker shows "typing…" to a WhatsApp customer while the AI works out the answer. This returns the
-- session and chat for a conversation the AI is answering, and nothing for staff-handled or Meta chats.

begin;

create function public.waha_typing_target(p_conversation_id uuid)
returns table(waha_session text, waha_chat_id text)
language sql stable security definer set search_path = '' as $$
  select w.session_name, w.chat_id
  from public.conversations c
  join app_private.waha_contacts w on w.contact_id = c.contact_id
  join app_private.waha_connections binding
    on binding.session_name = w.session_name and binding.enabled and binding.account_id = c.account_id
  where c.id = p_conversation_id and c.handling_mode = 'AI';
$$;

revoke all on function public.waha_typing_target(uuid) from public, anon, authenticated;
grant execute on function public.waha_typing_target(uuid) to service_role;
notify pgrst, 'reload schema';

commit;
