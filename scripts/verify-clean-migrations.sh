#!/bin/sh
# Replays every migration, then the SQL fixtures, on an empty throwaway database
# (no ports, no network). Auth and Storage tables are owned by their services, so
# their schema is copied from the running local stack. Never writes to it.
set -eu
cd "$(dirname "$0")/.."
run_psql() { docker exec -i "$name" psql -h 127.0.0.1 -U postgres -d postgres "$@"; }
sql() { run_psql -Xq -v ON_ERROR_STOP=1 >/dev/null; }
if [ "${1:-}" = --supabase-ci ]; then
  [ "${GITHUB_ACTIONS:-}" = true ] || { echo 'CI mode requires a disposable GitHub runner' >&2; exit 1; }
  name=supabase_db_wacrm
  run_psql() { docker exec -i "$name" psql -U postgres -d postgres "$@"; }
else
  project=${COMPOSE_PROJECT:-artsport-v4}
  name="clean-migrations-$$"
  trap 'docker rm -fv "$name" >/dev/null 2>&1 || true' EXIT
  docker run -d --name "$name" --network none -e POSTGRES_PASSWORD=drill \
    "$(docker inspect -f '{{.Config.Image}}' "$project-db-1")" >/dev/null
  i=0
  until docker exec "$name" psql -h 127.0.0.1 -U supabase_admin -d postgres -c 'select 1' >/dev/null 2>&1; do
    i=$((i + 1)); [ $i -lt 90 ] || { echo 'database did not start' >&2; exit 1; }; sleep 2
  done
  {
    echo 'drop schema if exists auth cascade; drop schema if exists storage cascade;'
    docker exec "$project-db-1" pg_dump -U postgres -d postgres --schema-only -n auth -n storage
  } | docker exec -i "$name" psql -Xq -h 127.0.0.1 -U supabase_admin -d postgres >/dev/null 2>&1
  for file in supabase/migrations/*.sql; do
    run_psql -Xq -v ON_ERROR_STOP=1 < "$file" || { echo "FAILED: $file" >&2; exit 1; }
  done
  echo "migrations: $(ls supabase/migrations/*.sql | wc -l | tr -d ' ') applied"
  # Opt-in only on the disposable, isolated database. Never run burst fixtures on a linked stack.
  if [ "${1:-}" = --queue-burst ]; then
    . ./scripts/queue-burst.sh
    exit 0
  fi
fi
for file in supabase/ci/*.sql; do
  sql < "$file" || { echo "FAILED: $file" >&2; exit 1; }
  echo "passed: $file"
done

# Two connections booking the same student at once must produce one booking.
sql <<'SQL'
do $$
declare u uuid := '00000000-0000-4000-8000-000000000001'; acc uuid; area uuid; venue uuid; class uuid; contact uuid;
begin
  insert into auth.users(id, email, raw_app_meta_data) values (u, 'race@example.invalid', '{"invite_exempt":true}');
  select account_id into strict acc from public.profiles where user_id = u;
  insert into public.areas(account_id, code, name) values (acc, 'PG', 'Penang') returning id into area;
  insert into public.venues(account_id, area_id, name) values (acc, area, 'Hall') returning id into venue;
  insert into public.class_types(account_id, name) values (acc, 'Basic') returning id into class;
  insert into public.schedules(account_id, venue_id, class_type_id, weekday, start_time, end_time, trial_available)
  values (acc, venue, class, extract(dow from (now() at time zone 'Asia/Kuala_Lumpur')::date + 2), '13:00', '15:00', true);
  perform public.generate_class_sessions(acc, 10);
  insert into public.contacts(user_id, account_id, phone) values (u, acc, '+60120000000') returning id into contact;
  insert into public.students(account_id, contact_id, name, age, parent_name, contact_phone) values (acc, contact, 'Race', 9, 'Parent', '+60123456789');
end $$;
SQL
book="select public.admin_create_booking(s.account_id, '00000000-0000-4000-8000-000000000001', s.id,
  (select id from public.class_sessions c where c.account_id = s.account_id order by start_at limit 1), null)
  from public.students s where s.name = 'Race'"
echo "begin; $book; select pg_sleep(3); commit;" | sql &
first=$!
sleep 1
if echo "$book;" | sql 2>/dev/null; then echo 'FAILED: concurrent booking accepted' >&2; exit 1; fi
wait $first
made=$(run_psql -XAt -c "select count(*) from public.trial_bookings b join public.students s on s.id = b.student_id where s.name = 'Race'")
[ "$made" = 1 ] || { echo "FAILED: $made bookings after race" >&2; exit 1; }
echo 'passed: concurrent booking race'

# Two workers claiming at once under a limit of one AI turn must start one turn.
sql <<'SQL'
do $$
declare u uuid := '00000000-0000-4000-8000-000000000002'; acc uuid; contact uuid; conv uuid; m uuid;
begin
  insert into auth.users(id, email, raw_app_meta_data) values (u, 'budget@example.invalid', '{"invite_exempt":true}');
  select account_id into strict acc from public.profiles where user_id = u;
  insert into public.business_settings(account_id, new_conversation_mode, daily_ai_turn_limit) values (acc, 'AI', 1);
  for i in 1..2 loop
    insert into public.contacts(user_id, account_id, phone) values (u, acc, '+6013000000' || i) returning id into contact;
    insert into public.conversations(user_id, account_id, contact_id) values (u, acc, contact) returning id into conv;
    insert into public.messages(conversation_id, sender_type, content_type, content_text, message_id)
    values (conv, 'customer', 'text', 'hi', 'budget' || i) returning id into m;
    insert into app_private.inbound_processing_events(message_id, conversation_id, account_id, received_at)
    values (m, conv, acc, now() - interval '1 minute');
  end loop;
end $$;
SQL
claims() { run_psql -XAtq -v ON_ERROR_STOP=1; }
budget_output=$(mktemp /tmp/artsport-budget.XXXXXX)
echo "begin; select count(*) from public.claim_agent_work(); select pg_sleep(3); commit;" | claims > "$budget_output" &
first=$!
sleep 1
second=$(echo "select count(*) from public.claim_agent_work();" | claims)
wait $first
started=$(( $(head -1 "$budget_output") + second )); rm -f "$budget_output"
[ "$started" = 1 ] || { echo "FAILED: $started AI turns started under a limit of 1" >&2; exit 1; }
echo 'passed: concurrent AI turn budget'
