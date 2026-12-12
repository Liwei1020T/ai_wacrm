#!/bin/bash
# Dumps the database and Storage objects of the local stack into one directory.
# Usage: BACKUP_PASSPHRASE=... scripts/backup.sh /path/to/backups
# Secrets (.env) are not included: keep them in your password manager.
set -euo pipefail
umask 077
dest=${1:?usage: backup.sh <directory>}
: "${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE}"
project=${COMPOSE_PROJECT:-artsport-v4}
replica=${BACKUP_REPLICA_DIR:-}
mkdir -p "$dest"
stage=$(mktemp -d "$dest/.artsport-backup.XXXXXX")
replica_stage=
cleanup() {
  # These paths come only from this run's mktemp calls.
  [ -z "$stage" ] || rm -rf -- "$stage"
  [ -z "$replica_stage" ] || rm -rf -- "$replica_stage"
}
trap cleanup EXIT
backup_name="$(date -u +%Y%m%dT%H%M%SZ)-${stage##*.}"
seal() { openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "$1"; }

docker exec "$project-db-1" pg_dump -U postgres -d postgres -Fc | seal "$stage/database.dump.enc"
docker exec "$project-storage-1" tar -C /var/lib/storage -czf - . | seal "$stage/storage.tar.gz.enc"
if docker volume inspect "${project}_waha-sessions" >/dev/null 2>&1; then
  docker run --rm --network none -v "${project}_waha-sessions:/data:ro" --entrypoint tar \
    "$(docker inspect -f '{{.Config.Image}}' "$project-db-1")" -C /data -czf - . | seal "$stage/waha-sessions.tar.gz.enc"
fi
# A real database dump is never tiny; an empty one would still look like a valid backup.
[ "$(wc -c < "$stage/database.dump.enc")" -gt 1024 ] || { echo "database backup is empty" >&2; exit 1; }
(cd "$stage" && shasum -a 256 ./*.enc > SHA256SUMS)
mv -- "$stage" "$dest/$backup_name"
stage=
if [ -n "$replica" ]; then
  [ -d "$replica" ] || { echo 'Backup replica directory is unavailable' >&2; exit 1; }
  [ "$(cd "$replica" && pwd -P)" != "$(cd "$dest" && pwd -P)" ] || {
    echo 'Backup replica directory must be separate' >&2; exit 1;
  }
  replica_stage=$(mktemp -d "$replica/.artsport-backup.XXXXXX")
  cp -- "$dest/$backup_name/"*.enc "$dest/$backup_name/SHA256SUMS" "$replica_stage/"
  (cd "$replica_stage" && shasum -a 256 -c SHA256SUMS >/dev/null)
  mv -- "$replica_stage" "$replica/$backup_name"
  replica_stage=
fi
echo "$dest/$backup_name"
