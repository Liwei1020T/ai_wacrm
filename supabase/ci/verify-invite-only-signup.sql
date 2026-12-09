-- Rolled-back fixture: sign-up needs a pending invitation token (migration 097).
begin;
do $$
declare
  owner uuid := gen_random_uuid(); acc uuid; u uuid; meta jsonb;
begin
  insert into auth.users(id, email, raw_app_meta_data) values (owner, owner || '@example.invalid', '{"invite_exempt":true}');
  select account_id into strict acc from public.profiles where user_id = owner;
  insert into public.account_invitations(account_id, token_hash, role, expires_at)
  values (acc, encode(extensions.digest('good-token', 'sha256'), 'hex'), 'admin', now() + interval '1 day'),
         (acc, encode(extensions.digest('old-token', 'sha256'), 'hex'), 'admin', now() - interval '1 minute');

  begin
    insert into auth.users(id, email) values (gen_random_uuid(), 'nobody@example.invalid');
    raise exception 'sign-up without an invitation was accepted';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into auth.users(id, email, raw_user_meta_data) values (gen_random_uuid(), 'bad@example.invalid', '{"invite_token":"wrong"}');
    raise exception 'sign-up with an unknown token was accepted';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into auth.users(id, email, raw_user_meta_data) values (gen_random_uuid(), 'old@example.invalid', '{"invite_token":"old-token"}');
    raise exception 'sign-up with an expired token was accepted';
  exception when insufficient_privilege then null;
  end;

  -- app_metadata is service-role only; user_metadata cannot grant the exemption.
  begin
    insert into auth.users(id, email, raw_user_meta_data) values (gen_random_uuid(), 'sneaky@example.invalid', '{"invite_exempt":"true"}');
    raise exception 'user_metadata exemption was accepted';
  exception when insufficient_privilege then null;
  end;

  u := gen_random_uuid();
  insert into auth.users(id, email, raw_user_meta_data) values (u, 'invited@example.invalid', '{"invite_token":"good-token","full_name":"Invited"}');
  select raw_user_meta_data into meta from auth.users where id = u;
  if meta ? 'invite_token' or meta->>'full_name' <> 'Invited' then
    raise exception 'invite token not stripped from metadata: %', meta;
  end if;
  update auth.users set raw_user_meta_data = raw_user_meta_data || '{"invite_token":"good-token"}' where id = u;
  if (select raw_user_meta_data ? 'invite_token' from auth.users where id = u) then
    raise exception 'invite token kept after a metadata update';
  end if;
  if (select signup_user_id from public.account_invitations where token_hash = encode(extensions.digest('good-token', 'sha256'), 'hex')) <> u then
    raise exception 'invitation not reserved by the first sign-up';
  end if;
  begin
    insert into auth.users(id, email, raw_user_meta_data) values (gen_random_uuid(), 'second@example.invalid', '{"invite_token":"good-token"}');
    raise exception 'a second sign-up reused the invitation';
  exception when insufficient_privilege then null;
  end;
  if not exists (select 1 from public.profiles where user_id = u) then
    raise exception 'invited user got no profile';
  end if;
end $$;
rollback;
