#!/usr/bin/env bash
# Sets up Property Maestro's local speech worker (Kokoro + Faster Whisper) directly on a
# Proxmox LXC Debian container with no Docker required. Run as root inside the NectarOS LXC:
#
#   sudo bash deploy/setup-voice-lxc.sh           install, verify models, start service and wire NectarOS
#   sudo bash deploy/setup-voice-lxc.sh --off     stop the worker and disconnect MAESTRO_LOCAL_URL
#
# Optional overrides:
#   NECTAROS_SERVICE=nectaros   systemd unit name if different from auto-detected service
#   VOICE_PORT=8091             loopback port for the private speech worker
#   VOICE_THREADS=4             CPU threads for Kokoro and Whisper
set -euo pipefail
umask 022

VOICE_DIR=/opt/nectaros-voice
VENV=$VOICE_DIR/venv
MODELS=$VOICE_DIR/models
UNIT=nectaros-voice.service
UNIT_FILE=/etc/systemd/system/$UNIT
PORT=${VOICE_PORT:-8091}
THREADS=${VOICE_THREADS:-4}

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
stop() { printf '\n\033[31mStopped:\033[0m %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || stop 'run this as root (sudo bash deploy/setup-voice-lxc.sh).'
[[ $PORT =~ ^[0-9]+$ ]] && (( PORT >= 1024 && PORT <= 65535 )) || stop "VOICE_PORT must be 1024-65535 (got $PORT)."
[[ $THREADS =~ ^[0-9]+$ ]] && (( THREADS >= 1 && THREADS <= 64 )) || stop "VOICE_THREADS must be 1-64 (got $THREADS)."

# --- Find NectarOS service ---------------------------------------------------------------------------
service=${NECTAROS_SERVICE:-}
if [[ -z $service ]]; then
  mapfile -t found < <(grep -lsE '^ExecStart=.*server/src/index\.js' /etc/systemd/system/*.service /lib/systemd/system/*.service 2>/dev/null | xargs -r -n1 basename | sort -u)
  if [[ ${#found[@]} -gt 1 ]]; then
    stop "several services look like NectarOS: ${found[*]}. Re-run with NECTAROS_SERVICE=the-right-one."
  fi
  service=${found[0]:-nectaros.service}
fi
service=${service%.service}.service
[[ $(systemctl show "$service" -p LoadState --value) == loaded ]] || stop "NectarOS service ($service) not found. Run this inside the Debian LXC that runs NectarOS."

DROPIN=/etc/systemd/system/$service.d/60-maestro-voice.conf

if [[ ${1:-} == --off ]]; then
  systemctl disable --now "$UNIT" 2>/dev/null || true
  rm -f "$DROPIN"
  systemctl daemon-reload
  systemctl restart "$service"
  say 'Local speech worker stopped and disconnected.'
  echo "Models and virtualenv remain in $VOICE_DIR if you want to turn it back on later."
  exit 0
fi

[[ $# -eq 0 ]] || stop "unknown argument: $1 (use no args to install, or --off to disable)."

workdir=$(systemctl show "$service" -p WorkingDirectory --value)
app_user=$(systemctl show "$service" -p User --value)
app_group=$(systemctl show "$service" -p Group --value)
[[ -n $workdir && -f $workdir/voice/server.py && -f $workdir/voice/models.sha256 ]] || stop "could not find voice/server.py in $workdir. Pull the latest NectarOS first."
[[ -n $app_user ]] || app_user=nectaros
[[ -n $app_group ]] || app_group=$(id -gn "$app_user")

# --- Check resources & install Debian packages -------------------------------------------------------
say 'Checking system packages'
if ! dpkg -s python3-venv libgomp1 curl ca-certificates >/dev/null 2>&1; then
  apt-get update
  apt-get install -y --no-install-recommends python3-venv libgomp1 curl ca-certificates
fi

for c in python3 curl sha256sum systemctl; do
  command -v "$c" >/dev/null || stop "$c is missing."
done

# --- Python venv + speech packages -------------------------------------------------------------------
say "Preparing Python environment in $VENV"
mkdir -p "$MODELS/whisper"
if [[ ! -x $VENV/bin/python ]]; then
  python3 -m venv "$VENV"
fi
"$VENV/bin/pip" install --upgrade pip >/dev/null
"$VENV/bin/pip" install --no-cache-dir kokoro-onnx==0.4.9 faster-whisper==1.2.1

# --- Download & verify models (~500 MB) --------------------------------------------------------------
say "Downloading and verifying model files in $MODELS"
cp "$workdir/voice/models.sha256" "$MODELS/models.sha256"
(
  cd "$MODELS"
  while read -r digest file; do
    [[ -n ${digest:-} && -n ${file:-} ]] || continue
    if [[ -f $file ]] && echo "$digest  $file" | sha256sum -c --status -; then
      echo "Already verified: $file"
      continue
    fi
    case "$file" in
      whisper/*) url="https://huggingface.co/Systran/faster-whisper-base.en/resolve/main/${file#whisper/}" ;;
      *) url="https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/$file" ;;
    esac
    echo "Fetching: $file"
    curl -fSL --retry 3 -o "$file.tmp" "$url"
    mv "$file.tmp" "$file"
  done < models.sha256
  sha256sum -c models.sha256
)

# Make venv and models readable by the NectarOS service account only.
chown -R "root:$app_group" "$VOICE_DIR"
chmod -R u+rwX,g+rX,g-w,o-rwx "$VOICE_DIR"

# --- Install systemd unit for the private loopback worker --------------------------------------------
say "Installing $UNIT_FILE (loopback 127.0.0.1:$PORT)"
cat > "$UNIT_FILE" <<EOF
[Unit]
Description=NectarOS local speech worker (Kokoro and Faster Whisper)
After=network-online.target
Wants=network-online.target

[Service]
Type=exec
User=$app_user
Group=$app_group
Environment=VOICE_HOST=127.0.0.1
Environment=VOICE_PORT=$PORT
Environment=MODELS=$MODELS
Environment=HF_HUB_OFFLINE=1
Environment=OMP_NUM_THREADS=$THREADS
Environment=PYTHONDONTWRITEBYTECODE=1
ExecStartPre=/usr/bin/test -r $MODELS/kokoro-v1.0.onnx
ExecStart=$VENV/bin/python $workdir/voice/server.py
Restart=on-failure
RestartSec=10s
TimeoutStopSec=30s
UMask=0077
PrivateTmp=true
NoNewPrivileges=true
ProtectHome=true
ProtectSystem=full

[Install]
WantedBy=multi-user.target
EOF
chmod 0644 "$UNIT_FILE"

if command -v systemd-analyze >/dev/null; then
  systemd-analyze verify "$UNIT_FILE" || true
fi

# --- Wire NectarOS via drop-in (leaves /etc/nectaros/nectaros.env untouched) -------------------------
say "Wiring MAESTRO_LOCAL_URL=http://127.0.0.1:$PORT into $service"
mkdir -p "/etc/systemd/system/$service.d"
cat > "$DROPIN" <<EOF
[Service]
Environment=MAESTRO_LOCAL_URL=http://127.0.0.1:$PORT
EOF
chmod 0644 "$DROPIN"

systemctl daemon-reload
systemctl enable --now "$UNIT"

say 'Waiting for speech worker to finish loading models'
ok=0
for _ in $(seq 1 45); do
  if curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then
    ok=1
    break
  fi
  sleep 2
done
[[ $ok -eq 1 ]] || stop "worker did not respond on http://127.0.0.1:$PORT/health. Check: journalctl -u $UNIT -n 60 --no-pager"

systemctl restart "$service"
say 'Done!'
echo "Local speech worker is healthy on http://127.0.0.1:$PORT (loopback only)."
echo "NectarOS ($service) has been restarted with MAESTRO_LOCAL_URL set."
echo "Open Talk to Property Maestro or Settings > AI and Hermes > Property Maestro and pick George, Lewis, Daniel or Fable."
