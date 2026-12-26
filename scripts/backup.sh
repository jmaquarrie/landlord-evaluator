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
#                     An archive that isn't encrypted is never copied off this server.
#   RCLONE_ENCRYPTED  set to 1 if that remote encrypts files itself (an rclone crypt remote)
#   DATABASE_URL      direct PostgreSQL connection for pg_dump
#   ATTACHMENTS_DIR   local directory containing uploaded files
#   NECTAROS_ENV_FILE optional settings path instead of .env
#   USE_COMPOSE       set to 1 only for a Compose deployment
set -euo pipefail
cd "$(dirname "$0")/.."
. ./scripts/backup-env.sh
if [[ "${USE_COMPOSE:-0}" != 1 && ! -d "$ATTACHMENTS_DIR" ]]; then
  echo 'Cannot back up a missing attachments directory. Check ATTACHMENTS_DIR.' >&2
  exit 1
fi

BACKUP_DIR=${BACKUP_DIR:-./backups}
KEEP_DAYS=${KEEP_DAYS:-30}
if [[ ! "$KEEP_DAYS" =~ ^[0-9]+$ ]]; then
  echo 'KEEP_DAYS must be a non-negative whole number.' >&2
  exit 1
fi
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$BACKUP_DIR"
if [[ "${USE_COMPOSE:-0}" != 1 ]]; then
  files=$(cd "$ATTACHMENTS_DIR" && pwd -P)
  destination=$(cd "$BACKUP_DIR" && pwd -P)
  if [[ "$destination/" == "$files/"* ]]; then
    echo 'Keep BACKUP_DIR outside ATTACHMENTS_DIR.' >&2
    exit 1
  fi
fi

echo "[$STAMP] dumping database"
if [[ "${USE_COMPOSE:-0}" != 1 ]]; then
  pg_dump --format=custom --no-owner --file="$WORK/db.dump" "$DATABASE_URL"
else
  docker compose exec -T db pg_dump --format=custom --no-owner -U property property > "$WORK/db.dump"
fi

echo "[$STAMP] copying attachments"
if [[ "${USE_COMPOSE:-0}" != 1 ]]; then
  tar -C "$ATTACHMENTS_DIR" -cf "$WORK/attachments.tar" .
else
  docker compose exec -T app tar -C /data/attachments -cf - . > "$WORK/attachments.tar"
fi

# Publish only the finished artifact. A failed encrypt must not leave an
# unencrypted archive in a directory that might be copied off-site.
NAME="nectaros-$STAMP.tar.gz"
tar -C "$WORK" -czf "$WORK/$NAME" db.dump attachments.tar
if [ -n "${AGE_RECIPIENT:-}" ]; then
  age -r "$AGE_RECIPIENT" -o "$WORK/$NAME.age" "$WORK/$NAME"
  NAME="$NAME.age"
fi
ARCHIVE="$BACKUP_DIR/$NAME"
if [[ -e "$ARCHIVE" ]]; then
  echo 'There is already a backup with this timestamp. Retry in a moment.' >&2
  exit 1
fi
mv "$WORK/$NAME" "$ARCHIVE"
echo "[$STAMP] wrote $ARCHIVE ($(du -h "$ARCHIVE" | cut -f1))"

LOCK=plain
[ -n "${AGE_RECIPIENT:-}" ] && LOCK=encrypted
WHERE=local
if [ -n "${RCLONE_REMOTE:-}" ]; then
  # Everything about the properties and tenants is in here. It doesn't leave this server readable.
  if [[ "$LOCK" == encrypted || "${RCLONE_ENCRYPTED:-0}" == 1 ]]; then
    rclone copy "$ARCHIVE" "$RCLONE_REMOTE"
    WHERE=copied
    echo "[$STAMP] copied to $RCLONE_REMOTE"
  else
    WHERE=skipped
    echo "[$STAMP] NOT copied off this server: set AGE_RECIPIENT to encrypt backups first (docs/OPERATIONS.md)" >&2
  fi
fi

# Tell the app a backup finished, so it can warn when one is late. This never fails the backup.
MARK="INSERT INTO server_marks (name, detail) VALUES ('backup', '$WHERE $LOCK')
  ON CONFLICT (name) DO UPDATE SET at = now(), detail = EXCLUDED.detail"
if [[ "${USE_COMPOSE:-0}" != 1 ]]; then
  psql -X -q -v ON_ERROR_STOP=1 --dbname="$DATABASE_URL" -c "$MARK" || echo 'The backup is fine, but the app could not be told about it.' >&2
else
  docker compose exec -T db psql -X -q -v ON_ERROR_STOP=1 -U property -d property -c "$MARK" || echo 'The backup is fine, but the app could not be told about it.' >&2
fi

find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'nectaros-*.tar.gz*' -o -name 'property-os-*.tar.gz*' \) -mtime +"$KEEP_DAYS" -print -delete
