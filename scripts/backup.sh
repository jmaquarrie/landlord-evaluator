#!/usr/bin/env bash
# Backs up the database and attachments into one dated archive, optionally encrypted and
# copied off-site. Run nightly from cron on the server, e.g.:
#   15 2 * * * cd /opt/nectaros && ./scripts/backup.sh >> backups/backup.log 2>&1
#
# Settings (environment or .env):
#   BACKUP_DIR        where archives go (default ./backups)
#   KEEP_DAYS         delete local archives older than this (default 30)
#   AGE_RECIPIENT     an age public key (age1...): encrypt the archive (recommended off-site)
#   RCLONE_REMOTE     an rclone remote path (e.g. gdrive:property-backups): copy the archive there
#   DATABASE_URL      if set, dump with pg_dump directly; otherwise use the docker compose "db" service
#   ATTACHMENTS_DIR   if set, archive this folder; otherwise copy it out of the "app" container
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && set -a && . ./.env && set +a

BACKUP_DIR=${BACKUP_DIR:-./backups}
KEEP_DAYS=${KEEP_DAYS:-30}
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$BACKUP_DIR"

echo "[$STAMP] dumping database"
if [ -n "${DATABASE_URL:-}" ] && [ "${DATABASE_URL}" != "memory" ] && [ -z "${USE_COMPOSE:-}" ]; then
  pg_dump --format=custom --no-owner --file="$WORK/db.dump" "$DATABASE_URL"
else
  docker compose exec -T db pg_dump --format=custom --no-owner -U property property > "$WORK/db.dump"
fi

echo "[$STAMP] copying attachments"
if [ -n "${ATTACHMENTS_DIR:-}" ] && [ -d "${ATTACHMENTS_DIR}" ] && [ -z "${USE_COMPOSE:-}" ]; then
  tar -C "$ATTACHMENTS_DIR" -cf "$WORK/attachments.tar" .
else
  docker compose exec -T app tar -C /data/attachments -cf - . > "$WORK/attachments.tar"
fi

ARCHIVE="$BACKUP_DIR/nectaros-$STAMP.tar.gz"
tar -C "$WORK" -czf "$ARCHIVE" db.dump attachments.tar
if [ -n "${AGE_RECIPIENT:-}" ]; then
  age -r "$AGE_RECIPIENT" -o "$ARCHIVE.age" "$ARCHIVE"
  rm "$ARCHIVE"
  ARCHIVE="$ARCHIVE.age"
fi
echo "[$STAMP] wrote $ARCHIVE ($(du -h "$ARCHIVE" | cut -f1))"

if [ -n "${RCLONE_REMOTE:-}" ]; then
  rclone copy "$ARCHIVE" "$RCLONE_REMOTE"
  echo "[$STAMP] copied to $RCLONE_REMOTE"
fi

find "$BACKUP_DIR" \( -name 'nectaros-*.tar.gz*' -o -name 'property-os-*.tar.gz*' \) -mtime +"$KEEP_DAYS" -print -delete
