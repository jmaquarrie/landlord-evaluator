#!/usr/bin/env bash
# Non-destructively verifies a NectarOS backup archive (latest in BACKUP_DIR by default,
# or pass a path as the first argument).
#
# Checks:
#   - Archive exists and (if *.age) decrypts cleanly using AGE_IDENTITY
#   - Outer gzip tarball lists db.dump and attachments.tar
#   - pg_restore --list succeeds and contains core tables (users, properties)
#   - attachments.tar reads cleanly and prints file count
#
# Usage:
#   ./scripts/verify-backup.sh
#   ./scripts/verify-backup.sh ./backups/nectaros-20261225T021500Z.tar.gz.age
set -euo pipefail
cd "$(dirname "$0")/.."

# Allow verifying offline archives without requiring DATABASE_URL/ATTACHMENTS_DIR.
if [[ "${USE_COMPOSE:-0}" != 1 ]]; then
  USE_COMPOSE=1 . ./scripts/backup-env.sh
else
  . ./scripts/backup-env.sh
fi

BACKUP_DIR=${BACKUP_DIR:-./backups}
ARCHIVE=${1:-}
if [[ -z "$ARCHIVE" ]]; then
  ARCHIVE=$(find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'nectaros-*.tar.gz*' -o -name 'property-os-*.tar.gz*' \) | sort | tail -n 1 || true)
fi

if [[ -z "$ARCHIVE" || ! -f "$ARCHIVE" ]]; then
  echo "No backup archive found to verify in $BACKUP_DIR." >&2
  exit 1
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

TARBALL="$ARCHIVE"
if [[ "$ARCHIVE" == *.age ]]; then
  if [[ -z "${AGE_IDENTITY:-}" || ! -f "$AGE_IDENTITY" ]]; then
    echo "Archive is encrypted; set AGE_IDENTITY to the private key file." >&2
    exit 1
  fi
  echo "Decrypting $ARCHIVE..."
  age -d -i "$AGE_IDENTITY" -o "$WORK/backup.tar.gz" "$ARCHIVE"
  TARBALL="$WORK/backup.tar.gz"
fi

echo "Checking archive integrity: $ARCHIVE"
CONTENTS=$(tar -tzf "$TARBALL")
for req in db.dump attachments.tar; do
  if ! printf '%s\n' "$CONTENTS" | grep -qx "$req"; then
    echo "Missing required entry '$req' in backup archive." >&2
    exit 1
  fi
done

tar -xzf "$TARBALL" -C "$WORK" db.dump attachments.tar

echo "Checking database dump table list..."
if command -v pg_restore >/dev/null 2>&1; then
  TOC=$(pg_restore --list "$WORK/db.dump")
elif [[ "${USE_COMPOSE:-0}" == 1 ]]; then
  TOC=$(docker compose exec -T db pg_restore --list < "$WORK/db.dump")
else
  echo "pg_restore is required (install postgresql-client or set USE_COMPOSE=1)." >&2
  exit 1
fi

for tbl in users properties; do
  if ! printf '%s\n' "$TOC" | grep -qE "TABLE .* public ${tbl} "; then
    echo "Database dump is missing expected table: $tbl" >&2
    exit 1
  fi
done
TABLE_COUNT=$(printf '%s\n' "$TOC" | grep -cE 'TABLE ' || true)

echo "Checking attachments tarball..."
ATT_COUNT=$(tar -tf "$WORK/attachments.tar" | grep -cv '/$' || true)

echo "OK: verified $ARCHIVE ($TABLE_COUNT table entries, $ATT_COUNT attachment files)."
