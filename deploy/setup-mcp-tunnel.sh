#!/usr/bin/env bash
# Puts the read-only MCP port online at https://mcp.YOUR-DOMAIN/mcp through a Cloudflare Tunnel, and
# nothing else. Run it as root on the Debian machine or container that runs NectarOS:
#
#   bash setup-mcp-tunnel.sh your-domain.com      set up, repair, or update cloudflared
#   bash setup-mcp-tunnel.sh --off                take it offline again
#
# The domain must already be on Cloudflare. No router port is opened. The NectarOS settings file is not
# edited: the three MCP settings go in /etc/nectaros-tunnel/mcp.env. See docs/MCP.md.
# If NectarOS runs under another service name: NECTAROS_SERVICE=name bash setup-mcp-tunnel.sh ...
set -euo pipefail
umask 077

DIR=/etc/nectaros-tunnel
BIN=/usr/local/lib/nectaros-tunnel/cloudflared
UNIT=nectaros-tunnel
ACCOUNT=nectaros-tunnel
VERSION=2026.12.2
PORT=${MCP_PORT:-8790}
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
stop() { printf '\n\033[31mStopped:\033[0m %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || stop 'run this as root.'
[[ $# -eq 1 ]] || stop 'give your domain, for example: bash setup-mcp-tunnel.sh your-domain.com'
for c in curl systemctl sha256sum useradd ss awk; do command -v "$c" >/dev/null || stop "$c is missing. Try: apt install curl iproute2 passwd"; done

# --- Find NectarOS -----------------------------------------------------------------------------------
service=${NECTAROS_SERVICE:-}
if [[ -z $service ]]; then
  mapfile -t found < <(grep -lsE '^ExecStart=.*server/src/index\.js' /etc/systemd/system/*.service /lib/systemd/system/*.service | xargs -r -n1 basename | sort -u)
  if [[ ${#found[@]} -gt 1 ]]; then stop "several services look like NectarOS: ${found[*]}. Run again with NECTAROS_SERVICE=the-right-one in front."; fi
  service=${found[0]:-nectaros.service}
fi
service=${service%.service}.service
[[ $(systemctl show "$service" -p LoadState --value) == loaded ]] || stop "NectarOS isn't a service on this machine ($service not found). Run this inside the container that runs NectarOS. If it runs in Docker, this script doesn't fit."
DROPIN=/etc/systemd/system/$service.d/60-mcp.conf

restart_app() {
  systemctl daemon-reload
  systemctl restart "$service"
}

if [[ $1 == --off ]]; then
  systemctl disable --now "$UNIT" 2>/dev/null || true
  rm -f "$DROPIN"
  restart_app
  say 'Offline. Nothing on this machine is reachable through the tunnel any more.'
  echo "To tidy up, delete the tunnel and its mcp DNS record in the Cloudflare dashboard, then the folder $DIR."
  exit 0
fi

domain=${1,,}
[[ $domain =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || stop "\"$1\" isn't a domain. Give it without https:// or mcp."
host=mcp.$domain
url=https://$host/mcp

# --- Checks before anything changes ------------------------------------------------------------------
[[ $(systemctl is-active "$service") == active ]] || stop "$service isn't running. Get NectarOS working first."
dir=$(systemctl show "$service" -p WorkingDirectory --value)
[[ -f $dir/server/src/mcp/gateway.js ]] || stop "the NectarOS version in ${dir:-its folder} is too old for this. Update NectarOS first."
[[ $PORT =~ ^[0-9]+$ ]] || stop 'MCP_PORT must be a number.'
pid=$(systemctl show "$service" -p MainPID --value)
app_port=$(tr '\0' '\n' < "/proc/$pid/environ" | sed -n 's/^PORT=//p' | tail -1)
[[ $PORT != "${app_port:-8787}" ]] || stop 'the MCP port must differ from the port NectarOS uses.'
if [[ ! -f $DROPIN && -n $(ss -Hltn "sport = :$PORT") ]] && [[ $(curl -s -m 5 -X POST "http://127.0.0.1:$PORT/mcp") != *'A valid key is needed'* ]]; then
  stop "something else already uses port $PORT. Run again with MCP_PORT=8791 in front."
fi
curl -fsS -m 15 -H 'accept: application/dns-json' "https://cloudflare-dns.com/dns-query?name=$domain&type=NS" -o "$TMP/ns" || stop "can't reach the internet from this machine."
grep -q 'ns\.cloudflare\.com' "$TMP/ns" || stop "$domain isn't on Cloudflare yet. At dash.cloudflare.com choose Add a domain (the Free plan is enough), then at the company you bought it from replace the nameservers with the two Cloudflare gives you. It can take a few hours. Then run this again."

say "This will put $url online"
cat <<T
  - Only the read-only MCP port ($PORT) is reachable. The app, its API and the database are not.
  - NectarOS ($service) restarts once.
  - A separate service, $UNIT, keeps the tunnel open and starts with the machine.
T
read -r -p 'Go ahead? [y/N] ' ok < /dev/tty
[[ $ok == [yY]* ]] || stop 'nothing was changed.'

# --- cloudflared, a fixed version from Cloudflare's releases. To update, change VERSION and both checksums ---
say 'Getting cloudflared'
case $(uname -m) in
  x86_64) arch=amd64 want=758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2 ;;
  aarch64) arch=arm64 want=4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947 ;;
  *) stop "no cloudflared for $(uname -m)." ;;
esac
if [[ ! -x $BIN || $(sha256sum < "$BIN" | cut -d' ' -f1) != "$want" ]]; then
  curl -fL --progress-bar "https://github.com/cloudflare/cloudflared/releases/download/$VERSION/cloudflared-linux-$arch" -o "$TMP/cloudflared"
  [[ $(sha256sum < "$TMP/cloudflared" | cut -d' ' -f1) == "$want" ]] || stop "cloudflared didn't match its checksum, so it was not installed."
  install -D -m 0755 "$TMP/cloudflared" "$BIN"
  chmod 0755 "$(dirname "$BIN")"
fi
"$BIN" --version

# --- The tunnel and its DNS record -------------------------------------------------------------------
id "$ACCOUNT" >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin "$ACCOUNT"
install -d -m 0750 -o root -g "$ACCOUNT" "$DIR"
if [[ ! -s $DIR/tunnel.json || $(cat "$DIR/host" 2>/dev/null) != "$host" ]]; then
  say 'Sign in to Cloudflare'
  echo "Open the link below on any device, sign in, and choose $domain. This window carries on by itself."
  # The sign-in file can change your Cloudflare account, so it lives in a temporary folder and is deleted at the end.
  HOME=$TMP "$BIN" tunnel login
  cert=$TMP/.cloudflared/cert.pem
  [[ -s $cert ]] || stop "the Cloudflare sign-in didn't finish. Run this again."
  if [[ ! -s $DIR/tunnel.json ]]; then
    HOME=$TMP "$BIN" tunnel --origincert "$cert" create --credentials-file "$TMP/tunnel.json" "nectaros-mcp-$(date +%Y%m%d-%H%M%S)"
    install -m 0640 -o root -g "$ACCOUNT" "$TMP/tunnel.json" "$DIR/tunnel.json"
  fi
  id=$(sed -nE 's/.*"TunnelID" *: *"([^"]+)".*/\1/p' "$DIR/tunnel.json")
  HOME=$TMP "$BIN" tunnel --origincert "$cert" route dns "$id" "$host" 2>&1 | tee "$TMP/route" \
    || stop "couldn't add the address. If $host already has a DNS record in Cloudflare, check you don't need it, delete it there and run this again."
  if grep -qF "$host." "$TMP/route"; then stop "a different domain was chosen at sign-in. Delete the odd mcp record it just made in Cloudflare, then run this again and choose $domain."; fi
  rm -rf "$TMP/.cloudflared"
  echo "$host" > "$DIR/host"
fi
id=$(sed -nE 's/.*"TunnelID" *: *"([^"]+)".*/\1/p' "$DIR/tunnel.json")
[[ -n $id ]] || stop "$DIR/tunnel.json is damaged. Move it away and run this again."

cat > "$DIR/config.yml" <<T
# Only https://$host/mcp goes anywhere. Everything else gets a 404 before it reaches NectarOS.
tunnel: $id
credentials-file: $DIR/tunnel.json
ingress:
  - hostname: $host
    path: ^/mcp\$
    service: http://127.0.0.1:$PORT
  - service: http_status:404
T
chown root:"$ACCOUNT" "$DIR/config.yml"
chmod 0640 "$DIR/config.yml"
"$BIN" tunnel --config "$DIR/config.yml" ingress validate

# --- Switch on the MCP port --------------------------------------------------------------------------
say 'Switching on the MCP port'
printf 'MCP_PORT=%s\nMCP_HOST=127.0.0.1\nMCP_PUBLIC_URL=%s\n' "$PORT" "$url" > "$DIR/mcp.env"
install -d -m 0755 "$(dirname "$DROPIN")"
printf '# Added by setup-mcp-tunnel.sh\n[Service]\nEnvironmentFile=%s/mcp.env\n' "$DIR" > "$DROPIN"
chmod 0644 "$DROPIN"
undo() { rm -f "$DROPIN"; restart_app || true; stop "$1 NectarOS was put back as it was. Look at: journalctl -u $service -n 60"; }
restart_app || undo "NectarOS didn't restart."

try() { # try CODE URL [curl options]: waits up to 90 seconds for that answer
  local code='' want=$1 to=$2; shift 2
  for _ in $(seq 30); do
    code=$(curl -s -m 10 -o /dev/null -w '%{http_code}' "$@" "$to" || true)
    [[ $code == "$want" ]] && return 0
    sleep 3
  done
  echo "  $to answered $code, expected $want" >&2
  return 1
}
try 401 "http://127.0.0.1:$PORT/mcp" -X POST || undo "The MCP port didn't start."

# --- The tunnel service ------------------------------------------------------------------------------
cat > "/etc/systemd/system/$UNIT.service" <<T
[Unit]
Description=Cloudflare Tunnel for NectarOS outside agents (MCP only)
After=network-online.target $service
Wants=network-online.target

[Service]
Type=notify
User=$ACCOUNT
Group=$ACCOUNT
ExecStart=$BIN --no-autoupdate --config $DIR/config.yml tunnel run
TimeoutStartSec=60
Restart=always
RestartSec=10s
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
T
chmod 0644 "/etc/systemd/system/$UNIT.service"
systemctl daemon-reload
systemctl enable "$UNIT"
systemctl restart "$UNIT" || stop "the tunnel didn't start. Look at: journalctl -u $UNIT -n 60"

# --- Prove it from the outside -----------------------------------------------------------------------
say 'Checking from the internet side'
doh=(--doh-url https://cloudflare-dns.com/dns-query)
try 401 "$url" -X POST "${doh[@]}" || stop "the tunnel is running but $url doesn't answer as it should. A new address can take a few minutes: run this again. A 403 usually means a Cloudflare security setting is blocking it."
echo "  $url asks for a key: good"
for path in / /api/health /login /mcp/x; do
  try 404 "https://$host$path" "${doh[@]}" || { systemctl disable --now "$UNIT"; stop "https://$host$path should be closed but isn't, so the tunnel was switched off."; }
done
echo '  The app and its API are not reachable: good'

say 'Ready. Now connect Claude'
cat <<T
  1. In NectarOS, open Settings > Outside agents. Switch on "Allow outside agents", make a key and copy it.
  2. In Claude, open Settings > Connectors > Add > Add custom connector.
  3. Address:  $url
  4. Under Request headers add  Authorization  with the value  Bearer YOUR_KEY
     (if it asks "Send as", choose "Authorization: Bearer" and paste the key alone).
  5. In a chat, switch the connector on and ask: "What can you see in NectarOS?"

To take it offline:  bash setup-mcp-tunnel.sh --off
T
