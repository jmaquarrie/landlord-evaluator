# Running the server

How to install, update, back up and restore Property OS on your own machine (for example a
Proxmox LXC with Docker). Everything here costs nothing beyond the machine.

## Install

```bash
git clone https://github.com/jmaquarrie/landlord-evaluator.git /opt/property-os
cd /opt/property-os
cp .env.example .env
#   set POSTGRES_PASSWORD to a long random string
#   set API_TOKEN to another long random string (for n8n / Hermes; keep it secret)
docker compose up -d --build
```

Open `http://<machine>:8787`, go to **Settings > Server and data**, and create the owner account.
Until an owner account exists, anyone who can reach the server has full access, so do this
straight away. After that, every person signs in.

Your existing deals: open the app in the browser you've been using. Under **Settings > Server**
enter `same-origin` (when the server serves the app) and sign in. The first connection uploads
the deals and assumptions from that browser. Other devices then sign in and get the same data.

### Reaching it from outside your home

Don't expose port 8787 to the internet directly. Use one of:
- Tailscale (free for personal use) on the LXC and your phone, or
- Cloudflare Tunnel (free) with Cloudflare Access in front.

## People and access

**Settings > People and access** (owners only):
- **Owner**: everything, including settings, the audit log and the Deal Finder.
- **Member**: only the entities you tick, either *Can view* or *Can edit*. Contacts are shared
  with every account. Good for a spouse (edit their joint holding), an accountant (view the
  company) or a broker (view one entity).

Disabling a person or resetting their password signs them out everywhere.

## Automation token

`API_TOKEN` in `.env` is for machines (n8n, Hermes), not people. Calls with
`Authorization: Bearer <API_TOKEN>` act as an owner. Always send `X-Actor: n8n` (or `hermes`) so
the audit log shows who made each change.

## Backups

`scripts/backup.sh` dumps the database and all documents into one dated archive in `./backups`,
optionally encrypts it with [age](https://github.com/FiloSottile/age) and copies it off-site
with [rclone](https://rclone.org) (both free; Google Drive or Backblaze B2's free tier work).

One-off setup on the server:

```bash
apt install age rclone            # or your distro's equivalent
age-keygen -o ~/property-os-backup.key
#   copy the "public key: age1..." line into .env as AGE_RECIPIENT
#   store ~/property-os-backup.key somewhere safe OFF this machine (password manager)
rclone config                     # create a remote, e.g. "gdrive"
#   set RCLONE_REMOTE=gdrive:property-os-backups in .env
crontab -e
#   15 2 * * * cd /opt/property-os && ./scripts/backup.sh >> backups/backup.log 2>&1
```

Local archives older than `KEEP_DAYS` (default 30) are deleted. Off-site copies are kept until
you delete them (set a lifecycle rule on the bucket if you want).

## Restore (test this every few months)

Restore into an empty database. To test without touching the live system, start a throwaway
Postgres and point `DATABASE_URL` at it:

```bash
docker run -d --name restore-test -e POSTGRES_PASSWORD=test -p 5433:5432 postgres:16-alpine
sleep 5
AGE_IDENTITY=~/property-os-backup.key \
DATABASE_URL=postgres://postgres:test@localhost:5433/postgres \
ATTACHMENTS_DIR=/tmp/restore-test-files \
  ./scripts/restore.sh backups/property-os-<date>.tar.gz.age
docker exec restore-test psql -U postgres -c "select count(*) from properties"
docker rm -f restore-test
```

For a real restore after losing the server: install as above, `docker compose up -d`, stop the
app container (`docker compose stop app`), drop and recreate the empty database, run
`USE_COMPOSE=1 ./scripts/restore.sh <archive>`, then `docker compose start app`.

## Updating

```bash
cd /opt/property-os
./scripts/backup.sh               # always back up first
git pull
docker compose up -d --build      # database migrations run automatically on start
```

## Without Docker

Node 20+ and Postgres 16:

```bash
npm ci && npm run build
DATABASE_URL=postgres://... API_TOKEN=... ATTACHMENTS_DIR=/var/lib/property-os/files node server/src/index.js
```

Leaving `DATABASE_URL` unset runs an in-memory database: fine for trying it out, but everything
is lost when it stops.

For text from photos and scanned PDFs (Ask, search), install the free OCR tools:
`apt install tesseract-ocr poppler-utils` (the Docker image already has them). Settings >
Assistant shows whether they were found; `OCR_COMMAND` and `PDFTOPPM_COMMAND` override the paths.
