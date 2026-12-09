#!/bin/bash
# Dumps the database and Storage objects of the local stack into one directory.
# Usage: BACKUP_PASSPHRASE=... scripts/backup.sh /path/to/backups
# Secrets (.env) are not included: keep them in your password manager.
set -euo pipefail
umask 077
dest=${1:?usage: backup.sh <directory>}
: "${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE}"
project=${COMPOSE_PROJECT:-artsport-v4}
out="$dest/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$out"
# Never leave an unencrypted dump behind, even when a step fails.
trap 'rm -f "$out/.db.dump"' EXIT
seal() { openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "$1"; }

docker exec "$project-db-1" pg_dump -U postgres -d postgres -Fc > "$out/.db.dump"
seal "$out/database.dump.enc" < "$out/.db.dump"
docker exec "$project-storage-1" tar -C /var/lib/storage -czf - . | seal "$out/storage.tar.gz.enc"
if docker volume inspect "${project}_waha-sessions" >/dev/null 2>&1; then
  docker run --rm --network none -v "${project}_waha-sessions:/data:ro" --entrypoint tar \
    "$(docker inspect -f '{{.Config.Image}}' "$project-db-1")" -C /data -czf - . | seal "$out/waha-sessions.tar.gz.enc"
fi
# A real database dump is never tiny; an empty one would still look like a valid backup.
[ "$(wc -c < "$out/database.dump.enc")" -gt 1024 ] || { echo "database backup is empty" >&2; exit 1; }
(cd "$out" && shasum -a 256 ./*.enc > SHA256SUMS)
echo "$out"
