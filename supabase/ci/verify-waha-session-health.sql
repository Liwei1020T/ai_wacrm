-- WAHA session status (136): a session down for a minute raises one CHANNEL_DOWN item, is counted by the
-- monitoring metrics and shown to admins; WORKING resolves the item and clears both.
begin;
insert into auth.users(id, email, raw_app_meta_data)
values ('f0000000-0000-4000-8000-000000000136','session-health@example.invalid','{"invite_exempt":true}');
insert into app_private.waha_connections(session_name,account_id,enabled)
select 'session-health-fixture',id,true from public.accounts where owner_user_id='f0000000-0000-4000-8000-000000000136';

do $$
declare acc uuid; item_count int;
begin
  select account_id into strict acc from public.profiles where user_id='f0000000-0000-4000-8000-000000000136';
  if has_function_privilege('authenticated','public.record_waha_session_status(text,text)','execute')
    or has_function_privilege('anon','public.waha_session_names()','execute') then
    raise exception 'Session status functions must be service-role only';
  end if;
  if not 'session-health-fixture' = any(array(select public.waha_session_names())) then raise exception 'Enabled session not listed'; end if;

  perform public.record_waha_session_status('session-health-fixture','SCAN_QR_CODE');
  if exists (select from public.action_items where account_id=acc and kind='CHANNEL_DOWN') then
    raise exception 'A fresh outage must wait a minute before raising an item';
  end if;
  -- Pretend the outage began two minutes ago.
  update app_private.waha_connections set status_since=clock_timestamp()-interval '2 minutes' where session_name='session-health-fixture';
  perform public.record_waha_session_status('session-health-fixture','SCAN_QR_CODE');
  perform public.record_waha_session_status('session-health-fixture','SCAN_QR_CODE');
  select count(*) into item_count from public.action_items where account_id=acc and kind='CHANNEL_DOWN' and resolved_at is null;
  if item_count <> 1 then raise exception 'Expected one open CHANNEL_DOWN item, got %', item_count; end if;
  if (public.worker_queue_metrics()->>'channelDownCount')::int < 1 then raise exception 'Metrics miss the outage'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub','f0000000-0000-4000-8000-000000000136','role','authenticated')::text, true);
  set local role authenticated;
  if public.reception_health(acc)->>'channelDown' is distinct from 'SCAN_QR_CODE' then raise exception 'Admins do not see the outage'; end if;
  reset role;

  -- A status change restarts the clock: no second item while a new state is fresh.
  perform public.record_waha_session_status('session-health-fixture','WORKING');
  if exists (select from public.action_items where account_id=acc and kind='CHANNEL_DOWN' and resolved_at is null) then
    raise exception 'WORKING must resolve the item';
  end if;
  if (select session_status from app_private.waha_connections where session_name='session-health-fixture') <> 'WORKING' then
    raise exception 'Status not stored';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub','f0000000-0000-4000-8000-000000000136','role','authenticated')::text, true);
  set local role authenticated;
  if public.reception_health(acc)->>'channelDown' is not null then raise exception 'Recovered session still shown as down'; end if;
  reset role;

  -- Disabled sessions are neither listed nor updated.
  update app_private.waha_connections set enabled=false where session_name='session-health-fixture';
  perform public.record_waha_session_status('session-health-fixture','FAILED');
  if (select session_status from app_private.waha_connections where session_name='session-health-fixture') <> 'WORKING' then
    raise exception 'A disabled session was updated';
  end if;
end $$;
rollback;
