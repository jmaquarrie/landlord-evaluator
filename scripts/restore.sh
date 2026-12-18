#!/usr/bin/env bash
# Restores a backup made by backup.sh into an EMPTY database and attachments folder.
#   ./scripts/restore.sh backups/nectaros-20270101T021500Z.tar.gz[.age]
# Encrypted archives need AGE_IDENTITY (path to the age private key file).
# Set both DATABASE_URL and ATTACHMENTS_DIR for a direct restore.
# Set USE_COMPOSE=1 only for a Compose deployment.
# Test it every few months against a scratch database (see docs/OPERATIONS.md).
set -euo pipefail
cd "$(dirname "$0")/.."
# Do not mix a test database with the live attachments folder or vice versa.
if [[ "${USE_COMPOSE:-0}" != 1 && "${DATABASE_URL+x}" != "${ATTACHMENTS_DIR+x}" ]]; then
  echo 'Override both DATABASE_URL and ATTACHMENTS_DIR together for a restore.' >&2
  exit 1
fi
. ./scripts/backup-env.sh
ARCHIVE=${1:?usage: restore.sh <archive>}
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

if [[ "$ARCHIVE" == *.age ]]; then
  age -d -i "${AGE_IDENTITY:?set AGE_IDENTITY to your age key file}" -o "$WORK/archive.tar.gz" "$ARCHIVE"
  ARCHIVE="$WORK/archive.tar.gz"
fi
tar -C "$WORK" -xzf "$ARCHIVE" db.dump attachments.tar
tar -tf "$WORK/attachments.tar" >/dev/null

if [[ "${USE_COMPOSE:-0}" != 1 ]]; then
  if [[ -e "$ATTACHMENTS_DIR" ]]; then
    if [[ ! -d "$ATTACHMENTS_DIR" || ! -r "$ATTACHMENTS_DIR" || ! -w "$ATTACHMENTS_DIR" ]]; then
      echo 'The target attachments directory must be readable and writable.' >&2
      exit 1
    fi
    first=$(find "$ATTACHMENTS_DIR/." -mindepth 1 -print -quit)
    if [[ -n "$first" ]]; then
      echo 'The target attachments directory must be empty.' >&2
      exit 1
    fi
  fi
  tables=$(psql -X -v ON_ERROR_STOP=1 -Atq --dbname="$DATABASE_URL" -c "
    SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      AND c.relkind IN ('r','p','v','m','S','f')")
  if [[ "$tables" != 0 ]]; then
    echo 'The target database must be empty.' >&2
    exit 1
  fi
  mkdir -p "$ATTACHMENTS_DIR"
  pg_restore --no-owner --single-transaction --exit-on-error --dbname="$DATABASE_URL" "$WORK/db.dump"
  tar -C "$ATTACHMENTS_DIR" -xf "$WORK/attachments.tar"
else
  docker compose exec -T db pg_restore --no-owner --exit-on-error -U property -d property < "$WORK/db.dump"
  docker compose exec -T app sh -c 'mkdir -p /data/attachments && tar -C /data/attachments -xf -' < "$WORK/attachments.tar"
fi
echo "Restored $1"
