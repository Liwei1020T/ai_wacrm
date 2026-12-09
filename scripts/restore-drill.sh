#!/bin/sh
# Proves a backup restores: loads it into a throwaway database container (no
# ports, no network) and compares row counts. Never touches the live database.
# Usage: BACKUP_PASSPHRASE=... scripts/restore-drill.sh <backup-directory>
set -eu
src=${1:?usage: restore-drill.sh <backup-directory>}
: "${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE}"
project=${COMPOSE_PROJECT:-artsport-v4}
(cd "$src" && shasum -a 256 -c SHA256SUMS >/dev/null)
open() { openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$1"; }
name="restore-drill-$$"
image=$(docker inspect -f '{{.Config.Image}}' "$project-db-1")
trap 'docker rm -fv "$name" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$name" --network none -e POSTGRES_PASSWORD=drill "$image" >/dev/null
# The image restarts once after initialisation; wait for the final server.
i=0
until docker exec "$name" psql -h 127.0.0.1 -U supabase_admin -d postgres -c 'select 1' >/dev/null 2>&1; do
  i=$((i + 1)); [ $i -lt 90 ] || { echo 'database did not start' >&2; exit 1; }; sleep 2
done
docker exec "$name" psql -q -h 127.0.0.1 -U supabase_admin -d postgres -c 'create database drill template template0'
open "$src/database.dump.enc" | docker exec -i "$name" pg_restore -h 127.0.0.1 -U supabase_admin -d drill --no-owner 2>"/tmp/$name.log" || true
count="select string_agg(t || '=' || (xpath('/row/c/text()', query_to_xml('select count(*) c from ' || t, false, true, '')))[1]::text, ' ' order by t)
from unnest(array['auth.users','public.accounts','public.contacts','public.messages','public.class_sessions','public.trial_bookings','app_private.ai_reply_outbox']) t"
live=$(docker exec "$project-db-1" psql -XAt -U postgres -d postgres -c "$count")
restored=$(docker exec "$name" psql -XAt -h 127.0.0.1 -U supabase_admin -d drill -c "$count")
echo "live:     $live"
echo "restored: $restored"
echo "pg_restore messages: $(grep -c 'error:' "/tmp/$name.log" || true)"
open "$src/storage.tar.gz.enc" | tar -tzf - >/dev/null
rm -f "/tmp/$name.log"
[ "$live" = "$restored" ] && echo 'RESTORE DRILL PASSED'
