# Sourced only from the isolated branch of verify-clean-migrations.sh --queue-burst.
# Four connections, one claim per transaction, matching the four conversation polling loops.
[ "${name:-}" = "clean-migrations-$$" ] || exit 1
sql <<'SQL'
do $$
declare u uuid := gen_random_uuid(); acc uuid; contact uuid; conv uuid; m uuid;
begin
  insert into auth.users(id,email,raw_app_meta_data) values (u,u || '@example.invalid','{"invite_exempt":true}');
  select account_id into strict acc from public.profiles where user_id=u;
  insert into public.business_settings(account_id,new_conversation_mode) values(acc,'AI');
  for i in 1..200 loop
    insert into public.contacts(user_id,account_id,phone)
      values(u,acc,'+6010000'||lpad(i::text,4,'0')) returning id into contact;
    insert into public.conversations(user_id,account_id,contact_id) values(u,acc,contact) returning id into conv;
    insert into public.messages(conversation_id,sender_type,content_type,content_text,message_id)
      values(conv,'customer','text','hello','burst-'||i) returning id into m;
    insert into app_private.inbound_processing_events(message_id,conversation_id,account_id,received_at)
      values(m,conv,acc,now()-interval '1 minute');
  end loop;
end $$;
create table app_private.claim_samples(id uuid primary key, started timestamptz, duration_ms numeric);
create function app_private.sample_claim() returns void language plpgsql as $$
declare started timestamptz := clock_timestamp(); job record;
begin
  select * into strict job from public.claim_agent_work();
  if job.confirmation <> 'NONE' then raise exception 'unexpected decision'; end if;
  insert into app_private.claim_samples values(job.conversation_id,started,extract(epoch from clock_timestamp()-started)*1000);
end $$;
SQL
pids=''
for client in 1 2 3 4; do
  # psql runs each statement in autocommit mode.
  awk 'BEGIN { for (i=0;i<50;i++) print "select app_private.sample_claim();" }' | sql &
  pids="$pids $!"
done
for pid in $pids; do wait "$pid"; done
run_psql -Xq -v ON_ERROR_STOP=1 <<'SQL'
do $$
begin
  if (select count(*) from app_private.claim_samples) <> 200 or
     (select count(*) from app_private.conversation_pending where attempt_count=1 and lease_token is not null) <> 200
  then raise exception 'lost or duplicate claim'; end if;
end $$;
select count(*) as unique_claims,
  round(percentile_disc(0.5) within group (order by duration_ms),2) as p50_ms,
  round(percentile_disc(0.95) within group (order by duration_ms),2) as p95_ms,
  round(max(duration_ms),2) as max_ms,
  round(extract(epoch from max(started+duration_ms*interval '1 millisecond')-min(started))*1000,2) as span_ms
from app_private.claim_samples;
SQL
