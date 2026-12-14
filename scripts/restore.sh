#!/usr/bin/env bash
# Restores a backup made by backup.sh into an EMPTY database and attachments folder.
#   ./scripts/restore.sh backups/property-os-20270101T021500Z.tar.gz[.age]
# Encrypted archives need AGE_IDENTITY (path to the age private key file).
# Uses DATABASE_URL and ATTACHMENTS_DIR when set; otherwise the docker compose services.
# Test it every few months against a scratch database (see docs/OPERATIONS.md).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && set -a && . ./.env && set +a
ARCHIVE=${1:?usage: restore.sh <archive>}
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

if [[ "$ARCHIVE" == *.age ]]; then
  age -d -i "${AGE_IDENTITY:?set AGE_IDENTITY to your age key file}" -o "$WORK/archive.tar.gz" "$ARCHIVE"
  ARCHIVE="$WORK/archive.tar.gz"
fi
tar -C "$WORK" -xzf "$ARCHIVE"

if [ -n "${DATABASE_URL:-}" ] && [ "${DATABASE_URL}" != "memory" ] && [ -z "${USE_COMPOSE:-}" ]; then
  pg_restore --no-owner --exit-on-error --dbname="$DATABASE_URL" "$WORK/db.dump"
else
  docker compose exec -T db pg_restore --no-owner --exit-on-error -U property -d property < "$WORK/db.dump"
fi

if [ -n "${ATTACHMENTS_DIR:-}" ] && [ -z "${USE_COMPOSE:-}" ]; then
  mkdir -p "$ATTACHMENTS_DIR"
  tar -C "$ATTACHMENTS_DIR" -xf "$WORK/attachments.tar"
else
  docker compose exec -T app sh -c 'mkdir -p /data/attachments && tar -C /data/attachments -xf -' < "$WORK/attachments.tar"
fi
echo "Restored $1"
