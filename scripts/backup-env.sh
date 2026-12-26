# Shared by backup.sh and restore.sh. Read only the settings these scripts need.
# The environment takes precedence over the file, including an explicit empty
# value. Never run shell commands or expand variables from an application .env.
umask 077
read_backup_settings() {
  local file="$1" key value
  if [[ ! -f "$file" ]]; then
    if [[ -n "${NECTAROS_ENV_FILE:-}" ]]; then
      echo 'The selected NECTAROS_ENV_FILE is missing.' >&2
      return 1
    fi
    return 0
  fi
  while IFS='=' read -r key value || [[ -n "$key" ]]; do
    case "$key" in
      DATABASE_URL|ATTACHMENTS_DIR|BACKUP_DIR|KEEP_DAYS|AGE_RECIPIENT|AGE_IDENTITY|RCLONE_REMOTE|RCLONE_ENCRYPTED) ;;
      *) continue ;;
    esac
    [[ -z "${!key+x}" ]] || continue
    value=${value%$'\r'}
    case "$value" in
      \"*\"|\'*\') value=${value:1:${#value}-2} ;;
    esac
    printf -v "$key" '%s' "$value"
  done < "$file"
}

read_backup_settings "${NECTAROS_ENV_FILE:-.env}"
if [[ "${USE_COMPOSE:-0}" != 1 ]]; then
  if [[ -z "${DATABASE_URL:-}" || "$DATABASE_URL" == memory || -z "${ATTACHMENTS_DIR:-}" ]]; then
    echo 'Set DATABASE_URL to a persistent database and ATTACHMENTS_DIR to the files directory.' >&2
    exit 1
  fi
fi
