-- Lets the server route an admin's reply to the same WAHA chat the customer used.
begin;
create function public.get_waha_target(p_account_id uuid, p_contact_id uuid)
returns table (session_name text, chat_id text, enabled boolean)
language sql stable security definer set search_path = '' as $$
  select w.session_name, w.chat_id, b.enabled
  from app_private.waha_contacts w
  join app_private.waha_connections b on b.session_name = w.session_name and b.account_id = p_account_id
  join public.contacts c on c.id = w.contact_id and c.account_id = p_account_id
  where w.contact_id = p_contact_id;
$$;
revoke all on function public.get_waha_target(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_waha_target(uuid, uuid) to service_role;
notify pgrst, 'reload schema';
commit;
