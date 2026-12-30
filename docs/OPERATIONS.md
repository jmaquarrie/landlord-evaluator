# Running NectarOS directly on Debian

The primary deployment is a Debian guest on Proxmox. Run the API and built React app
in one Node.js service with persistent PostgreSQL and a local uploads directory.
Run these commands in the Debian guest. Keep the Proxmox host separate.

If the app is already installed, use [Updating an existing installation](#updating-an-existing-installation).
The unit name, paths and account below are examples. Keep the working ones on your server.

## Updating an existing installation

1. Check the current service manager, service account, checkout, revision, database,
   attachment location and environment file. For an existing systemd service, inspect
   `systemctl show nectaros -p WorkingDirectory -p User -p FragmentPath`. Keep its
   settings and secret keys. Do not copy a fresh example over them. Review local changes
   before switching revisions.
2. Prepare and test a separate checkout of the reviewed version. As the build user, run
   `npm ci --include=dev`, `env -u TEST_DATABASE_URL npm test` and
   `VITE_API_URL=same-origin npm run build`. Keep live settings out of test processes.
   A test database, if explicitly set, must be disposable. Supply any custom Vite tile
   URL at build time too. Keep the full checkout for runtime since the API imports
   shared calculations and sync code from `src/`.
3. Schedule a quiet period. Stop writes from integrations. Pause searches or temporarily
   set `DEAL_RESEARCH_WORKER=off` in the service environment. Stop the app before the
   final backup so its files and database agree. Leave PostgreSQL running. Run the
   [backup](#backups) and verify it before proceeding. Keep the previous release available.
4. Switch to the tested checkout using your normal release method, or update the existing
   clean checkout to that reviewed revision while stopped and repeat the install and
   build there. Use the original service environment and persistent storage. Start the
   app. A normal restart after changing only environment values also reloads the file.

For a service named `nectaros` the checks after the update are

```bash
sudo systemctl start nectaros
sudo systemctl is-active nectaros
sudo journalctl -u nectaros -n 60 --no-pager
curl --fail --silent --show-error http://127.0.0.1:8787/api/health
```

Use your actual bind address and port. The health response should contain `"ok":true`.
Migrations run automatically at startup. The first update for deal research adds
`023_deal_research.sql`. The [email follow-up](INVESTOR.md#waiting-for-a-reply) settings
and thread index come from `024_email_follow_ups.sql`. Neither migration starts any
searches or enables sent-folder reads. Existing email settings are preserved. If the
service restarts unexpectedly, check the log and the saved configuration before trying again.

Sign in and confirm your entities, a deal, an existing project and an uploaded file.
Refresh other devices to pick up the matching front end. Restart the
[Hermes MCP connector](../connectors/hermes-mcp/README.md) on its own host if used.
Try [Deal research](RESEARCH.md) manually with a read-only profile before enabling
recurring checks. They run inside the API while the browser is closed. Changing the
worker flag requires a service restart. A due search can run as soon as it is enabled.

If a release fails, keep integrations paused. Use the previous build with a compatible
schema, or [restore](#restore-and-rehearsal) to fresh destinations, test the restored
data and point the previous release there. Preserve the failed installation for diagnosis.
A code rollback alone does not undo migrations or recover later changes.

## Fresh install

Use a supported Node.js release with npm (tested on Node 22) and PostgreSQL (tested
on version 16). Use matching PostgreSQL client tools for backups. Install Git, curl and
the distribution's PostgreSQL packages if needed. For OCR of photos and scanned PDFs
install `tesseract-ocr` and `poppler-utils`. **Settings › AI and Hermes** shows
availability. `OCR_COMMAND` and `PDFTOPPM_COMMAND` override executable paths.

Use a dedicated unprivileged service account and a separate account to build releases.
On a fresh machine, if these accounts, database and paths do not already exist, one
example is

```bash
sudo adduser --system --group --home /var/lib/nectaros nectaros
sudo install -d -m 0750 -o nectaros -g nectaros /var/lib/nectaros/files /var/backups/nectaros
sudo install -d -m 0750 -o root -g nectaros /etc/nectaros
sudo -u postgres createuser --pwprompt nectaros
sudo -u postgres createdb --owner=nectaros nectaros
sudo install -d -m 0755 -o "$(id -un)" /opt/nectaros
git clone https://github.com/jmaquarrie/landlord-evaluator.git /opt/nectaros
cd /opt/nectaros
node --version
command -v node
npm ci --include=dev
VITE_API_URL=same-origin npm run build
```

Use the reviewed revision containing the features you intend to run. The service user
needs read access to the checkout. Create `/etc/nectaros/nectaros.env` once, owned by
root with group `nectaros` and mode `0640`. Start with [the example](../.env.example).
Keep a separate secure copy of the actual settings, particularly `APP_SECRET`, the
database login, connector keys and encryption keys. The backup archive excludes them.

| Setting | Direct Debian example or action |
| --- | --- |
| `DATABASE_URL` | `postgresql://nectaros:REPLACE_ME@127.0.0.1:5432/nectaros`. Use a URL-encoded password. |
| `APP_SECRET` | Generate a long random value once and keep it stable for encrypted tokens. |
| `API_TOKEN` | Use a separate random value for the MCP connector or n8n. It grants broad access. |
| `HOST`, `PORT` | `127.0.0.1`, `8787` behind a local proxy or SSH tunnel. |
| `TRUST_PROXY` | `loopback` when behind a local reverse proxy (Nginx, Caddy, Cloudflare Tunnel on the same box) so sign-in limits count each visitor separately. Leave blank without a proxy. |
| `ATTACHMENTS_DIR` | `/var/lib/nectaros/files` |
| `BACKUP_DIR` | `/var/backups/nectaros` |
| `DEAL_RESEARCH_WORKER` | `off` to suspend automatic searches during a restore, otherwise `on`. |
| `ALERT_WORKER` | `off` on a restored or test copy, so it does not send alerts to real phones. Otherwise `on`. |
| `HERMES_URL`, `HERMES_KEY` | Optional server connection. Additional profiles can be configured under Settings › Hermes chat. |

The service loads the file with [systemd EnvironmentFile](https://manpages.debian.org/trixie/systemd/systemd.exec.5.en.html).
Use one literal `KEY=value` per line, without shell commands, interpolation or trailing
comments. Keep the Vite build separate. Only public configuration belongs in `VITE_*`.
The sample [systemd unit](../deploy/nectaros.service) expects `/usr/bin/node` and
`/opt/nectaros`. Adjust both paths if necessary. Check systemd support inside the
guest before installing the unit. Follow the [Debian service reference](https://manpages.debian.org/trixie/systemd/systemd.service.5.en.html)
if you use a different service layout.

```bash
sudo install -m 0644 deploy/nectaros.service /etc/systemd/system/nectaros.service
sudo systemd-analyze verify /etc/systemd/system/nectaros.service
sudo systemctl daemon-reload
sudo systemctl enable --now nectaros
curl --fail --silent --show-error http://127.0.0.1:8787/api/health
```

For a foreground test with a separate, disposable database and settings file, run
`NODE_ENV=production node --env-file=/path/to/test.env server/src/index.js` on
[Node 22](https://nodejs.org/api/cli.html#--env-filefile). Plain `node server/src/index.js`
uses its process environment. Outside production, no database URL or `memory` starts
a throwaway development database with the dev dependencies installed.

Keep access private during setup. Open the app through your local proxy or tunnel.
Create the owner under **Settings › Server and data** immediately. Before setup a
reachable server may be claimed by another visitor. On an empty installation, first
connect from the browser that holds the deals you want to import. The server address
is `same-origin` when the API serves the app. Sign in on other devices afterwards.

Use a private network or authenticated tunnel for access away from home. Keep
PostgreSQL and the app port off the public internet.
Outside AI agents have [their own port](MCP.md), the only one that may face the internet.

## Chrome extension: save listings as deals

The extension in `extension/` reads the Rightmove, Zoopla, OnTheMarket or estate agent page you're
looking at and saves it as a Lead deal after you check the fields. Install steps (load unpacked, set
the address, sign in): `extension/README.md`. It works with the home network
address or your own domain, including one behind Cloudflare Access, once you have signed in to the
domain in the same browser.

## People and access

**Settings > People and access** (owners only):
- **Owner**: everything, including settings, the audit log and the Deal Finder.
- **Manager**: works on every owner's records, in the areas you switch on (email, properties, work, finance and
  so on). Settings, people, keys, History, Chat and anything that reads across every area stay with an owner.
  The server refuses the rest, and menus, search, Today and alerts leave it out.
  *Can change who owns a record* is off to begin with: what they add is theirs, and stays theirs.
- **Member**: only the entities you tick, either *Can view* or *Can edit*. Contacts are shared
  with every account. Good for a spouse (edit their joint holding), an accountant (view the
  company) or a broker (view one entity).

Disabling a person or resetting their password signs them out everywhere.

## Automation token

`API_TOKEN` in `.env` is for machines (n8n, Hermes), not people. Calls with
`Authorization: Bearer <API_TOKEN>` have broad owner permissions. Research changes and approvals require separate authorisation. Send `X-Actor: n8n` (or `hermes`) so
the audit log shows who made each change.

## Backups

Run the script as a user who can read the database settings and uploaded files and
write to a separate, private backup directory. The example uses the new service paths.

```bash
cd /opt/nectaros
sudo -u nectaros env NECTAROS_ENV_FILE=/etc/nectaros/nectaros.env ./scripts/backup.sh
```

[pg_dump](https://www.postgresql.org/docs/16/app-pgdump.html) creates a custom-format
database dump. The dated archive contains `db.dump` and `attachments.tar`. This covers
local attachments. Check any external-only storage and backups separately. The scripts
load backup settings from `NECTAROS_ENV_FILE` or the checkout's `.env`. Explicit process
values take precedence. Keep authentication details private. A dedicated PostgreSQL
[password file](https://www.postgresql.org/docs/16/libpq-pgpass.html) with mode `0600`
lets you omit the password from the database URL for command-line backups.

Configure `AGE_RECIPIENT` with an [age](https://github.com/FiloSottile/age) public key
to encrypt archives, especially before storing them off-site. Keep its private key
separately. If configured, `RCLONE_REMOTE` copies the final archive using
[rclone](https://rclone.org) and the backup user's remote configuration. Local retention
is `KEEP_DAYS`, default 30. Off-site retention is separate. An existing timer or cron
entry can run this same command. No timer is installed
by the app.

A finished backup is noted in the database (`server_marks`), using `psql`. Settings › Server
shows it, and Today warns when it is older than the days set in Settings › Notifications (2 to start).

## Protecting the data

Settings › Server › **Is my data protected?** lists what is weak. In order of how much each one helps:

1. **Two-step sign-in** for every owner, in Settings › My account. Keep the recovery codes away
   from your password. If the only owner loses both their phone and the codes, whoever runs the
   server can turn it off: `DELETE FROM user_two_step USING users WHERE users.id = user_id AND users.email = 'you@example.org';`
2. **No open ports.** Only the outside agents' port should be reachable from the internet, through
   its tunnel ([MCP.md](MCP.md)). Never forward port 8787 on your router.
3. **https** at the address you open, so a password can't be read on the way.
4. **`APP_SECRET`** set to a long random value. Keys saved before it was set are encrypted at the next start.
5. **Encrypted backups**, below, with a copy elsewhere.
6. **An encrypted disk** on the machine that runs the server. This covers the database and uploaded
   files if the machine or its disk is stolen. It doesn't stop someone who is already signed in.

### Encrypting backups

An archive that isn't encrypted is never copied off the server. Make a key **on another computer**:

```bash
age-keygen -o nectaros-backup-key.txt
```

Put the `age1…` public key in `AGE_RECIPIENT` on the server. Keep the file itself off the server, in
two safe places: without it an encrypted backup can't be opened. If your rclone remote encrypts files
itself (a crypt remote), set `RCLONE_ENCRYPTED=1` instead.

## Being told the server has stopped

The app can't warn anyone while it is off. In Settings › Server, under **Warn me if this
server stops**, paste an https address from a monitoring service such as healthchecks.io.
The app opens it every 5 minutes with nothing added. The service warns you when it goes
quiet. Set it to expect a message every 5 minutes, with about 10 minutes' grace.

## Restore and rehearsal

Use only a trusted archive. Supply a **new empty database and a separate empty uploads
path together**. Use a unique name for each rehearsal. This example uses a temporary
database owned by the service role and a fresh directory. The example URL relies on
local PostgreSQL peer authentication for the matching Linux account. Adjust it for
the authentication your server uses.

```bash
cd /opt/nectaros
sudo -u postgres createdb --owner=nectaros nectaros_restore_test
sudo -u nectaros env NECTAROS_ENV_FILE=/etc/nectaros/nectaros.env \
  DATABASE_URL=postgresql:///nectaros_restore_test \
  ATTACHMENTS_DIR=/var/lib/nectaros/restore-test-files \
  ./scripts/restore.sh /var/backups/nectaros/nectaros-REPLACE_WITH_TIMESTAMP.tar.gz
sudo -u nectaros psql -X -d nectaros_restore_test -c 'SELECT count(*) FROM properties'
sudo -u nectaros psql -X -d nectaros_restore_test -c 'SELECT name FROM schema_migrations ORDER BY name DESC LIMIT 1'
```

For `.age` files include `AGE_IDENTITY=/secure/path/to/key` in the command. Compare
counts and open a restored document before relying on the archive. The direct path
refuses a database with existing user relations or a non-empty uploads directory.
[pg_restore](https://www.postgresql.org/docs/16/app-pgrestore.html) runs in one
transaction. Files are unpacked separately afterwards. If either step fails, keep the
originals intact and retry with fresh empty targets.

Isolate any test server from live integrations and set `DEAL_RESEARCH_WORKER=off`.
Restored data may include live API credentials, pending approvals, signed-in sessions
and enabled searches. For real recovery, stop the live service and writers, verify the
restored database and files, restore the matching secrets and update both settings
before startup. Check the log, health endpoint and owner sign-in before restarting
integrations.

## Other installations

The legacy Compose files remain available for separate deployments. Only those
deployments should set `USE_COMPOSE=1` when using the backup or restore scripts.
Direct Debian deployments use PostgreSQL client tools and the configured local
directory throughout.

## Opening the n8n editor

In **Settings › n8n**, enter the address of your n8n editor, without credentials. The default
is `https://192.168.1.152:5678/`. **Open n8n** on that page opens it in a new tab, for an owner. The
browser opens this address, so use one that this computer or phone can reach. It does not install n8n
or start a job, and you sign in to n8n separately.

## Google Drive and the document library

A successful Drive sign-in can coexist with a rejected Google Picker key. Under Settings › Google Drive,
expand **Google Picker**. Check that the Picker API is enabled in the OAuth project's Google Cloud
console. Enter the numeric project number and a browser API key restricted to Picker and your actual site
(the screen shows the site's origin). Save and open the contact again. Follow
[Google’s Picker setup](https://developers.google.com/workspace/drive/picker/guides/web-picker).
The owner can restore the server defaults `GDRIVE_APP_ID` and `GDRIVE_API_KEY` here. Keep the OAuth
client secret on Debian. Never paste it into the browser key field. Protect the database, backup and
encryption key as with Drive credentials.

**"That Drive file could not be read":** Google only lets NectarOS read a picked file when the Picker is
given the number of the same Google project as the sign-in. NectarOS now takes it from the OAuth client
ID and tries again for a few seconds, as Google can take a moment to grant a new file.

**No pictures in the Picker, only names:** the usual Drive sign-in only covers files you have picked, so
Google has no previews to show for the rest. To see them, switch on **Let NectarOS read my whole Drive** under Settings › Google Drive and sign in again. That lets NectarOS read, not change, all your
Drive files, and Google may warn that the app is not verified.

**Google Drive on an iPhone or iPad:** these block Google's own file window, whichever browser you use
and however often you sign in, so NectarOS shows its own list. Without **Let NectarOS read my whole
Drive** it holds only files NectarOS saved or that you picked on a computer. Choose **Show my whole
Drive** in that window, or switch it on under Settings › Google Drive, to see everything.

**Files shared with NectarOS** uses [Drive file listing](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list)
with the existing [per-file grant](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).
It works without the Picker key. To grant access to a new file, repair the key and use the Picker or upload
a copy. Ask Docs lists linked documents even when they have no searchable text. Google-native files open
in Drive, where the signed-in user also needs permission.

## Versioning from 0.1.1

The installation PR ships 0.1.1. Each subsequent PR merged into main
increments the patch version in package.json and package-lock.json, e.g.
0.1.2. For a larger release, apply the GitHub label `release:minor` (0.2.0)
or `release:major` (1.0.0) before merging. Major takes priority.
The Version merged PR workflow needs Actions enabled and permission to
push to main. A rerun recognises its previous release commit. Deploy the
release commit and restart the server to see the new version.

## Closed deals

Closed columns hide cards after 14 days. The server permanently removes
deal attachments only after 14 days in Lost, Closed Lost or Dropped
(case-insensitive). It skips stages marked open or won, purchases linked to
properties and deals with prior wins. Reopening a deal stops the countdown.
When the stage history is absent the last edit starts the grace period.
Cleanup runs at startup and every 12 hours, including for existing files.
Back up attachments before deployment. Linked Drive originals are retained.

## n8n secure cookies

Keep HTTPS and secure cookies on shared or remote installations. For an
isolated local HTTP test only, first ensure the editor is reachable exclusively
on loopback. For Docker, bind the published port to `127.0.0.1:5678:5678`
and remove any public proxy or tunnel.

To opt in, copy the setting from `deploy/n8n-local.env.example` into the
**n8n service** environment. For Compose use the service's `environment`
or `env_file` and recreate the n8n container. For a native process restart
n8n with that environment. Open http://localhost:5678 on the same machine.
This allows session cookies over HTTP and Safari may still block embedded
cookies. Remove the override and restart or recreate n8n before enabling
network access. NectarOS itself never disables n8n's cookie protections.

## Phone alerts

Each person switches alerts on for their own phone or computer in **Settings › Notifications**, then presses **Send a test**.

- NectarOS must be opened at an `https://` address. Alerts can't be switched on over plain `http://`.
- **iPhone and iPad** (iOS 16.4 or later): in Safari press Share, then Add to Home Screen. Open NectarOS from the new icon and switch alerts on there.
- **Android and computers:** switch them on in the browser.
- **Chrome on a Mac:** macOS hides Chrome's alerts unless both **Google Chrome** and **Google Chrome Helper (Alerts)** are allowed under System Settings › Notifications. Check that no Focus is on too. **Send a test** says whether the alert reached this computer, so if it did and nothing showed, look there.
- The server needs to reach `web.push.apple.com`, `fcm.googleapis.com`, `updates.push.services.mozilla.com` or `*.notify.windows.com` on port 443, depending on the device. Nothing needs to reach the server.
- Keep `APP_SECRET` the same. If it changes, delete the row `push:vapid` from `app_secrets` and switch alerts on again on each device.
- `ALERT_WORKER=off` stops all alerts, for example on a test copy of the server. A restored copy would otherwise send them too.

## Browser tests

`npm run test:e2e` builds the app, starts it on port 8797 with a database in memory and made-up records (`e2e/server.mjs`),
then opens every screen on a computer and a phone, light and dark. A screen fails if it has an error, is wider than the
window, or has something people can't read or reach (checked by axe). Run `npx playwright install chromium` once first.
It sends nothing out. One screen: `npm run test:e2e -- --project "phone dark" -g /finance`. Add a new page to the list in
`e2e/screens.e2e.js`.
