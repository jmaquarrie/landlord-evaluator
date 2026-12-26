// Knowing when the server itself has a problem.
//
// Backups: scripts/backup.sh notes each finished backup in `server_marks`. When the last one is too old,
// Today and the bell say so.
// Server stopped: the app can't warn anyone while it is off. If the owner gives an address from a
// monitoring service, the app opens it every few minutes, and that service warns them when it goes quiet.
// The address is opened with nothing added: no names, figures or records.
import { audit } from './audit.js';
import { badRequest } from './errors.js';
import { open, seal } from './secrets.js';

const SECRET = 'heartbeat_url';
export const HEARTBEAT_MINUTES = 5;
const last = new WeakMap(); // db -> { at, ok, problem }

const saved = async (db) => {
  const value = (await db.query('SELECT value FROM app_secrets WHERE name = $1', [SECRET])).rows[0]?.value;
  return value ? open(value) : null;
};

export async function lastBackup(db) {
  return (await db.query("SELECT at, detail FROM server_marks WHERE name = 'backup'")).rows[0] || null;
}

/** What to say about backups, or null. `days` 0 switches it off. A database kept in memory has nothing to back up. */
export async function backupProblem(db, { days, now = Date.now() }) {
  if (!(days > 0)) return null;
  const mark = await lastBackup(db);
  if (!mark) return db.kind === 'postgres' ? { at: null, detail: 'No backup has been recorded. Set one up, or it can’t be restored if the server fails' } : null;
  const old = (Number(now) - new Date(mark.at).getTime()) / 86400000;
  if (old <= days && /^skipped/.test(mark.detail)) return { at: mark.at, title: 'Backups aren’t leaving the server', detail: 'They aren’t encrypted, so no copy was made elsewhere. Set AGE_RECIPIENT on the server' };
  return old > days ? { at: mark.at, detail: `The last one was ${Math.floor(old)} days ago. Check the backup job on the server` } : null;
}

export async function serverWatch(db) {
  const url = await saved(db).catch(() => null);
  const beat = last.get(db) || null;
  return { backup: await lastBackup(db), heartbeat: { host: url ? new URL(url).host : null, last: beat, minutes: HEARTBEAT_MINUTES } };
}

/** Open the address once. Nothing about this server is in the request. */
export async function beat(db, { fetchImpl = fetch } = {}) {
  let url;
  const note = (result) => { last.set(db, { at: new Date().toISOString(), ...result }); return last.get(db); };
  try {
    url = await saved(db);
    if (!url) { last.delete(db); return null; }
    const res = await fetchImpl(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(10000) });
    return note(res.ok ? { ok: true } : { ok: false, problem: `It answered ${res.status}` });
  } catch {
    return note({ ok: false, problem: url ? 'It couldn’t be reached' : 'The saved address can’t be read. Add it again' });
  }
}

export async function setHeartbeat(db, url, { actor, fetchImpl }) {
  const text = String(url || '').trim();
  if (text) {
    if (text.length > 500 || !URL.canParse(text) || new URL(text).protocol !== 'https:') throw badRequest('Paste the full address from your monitoring service. It starts with https://');
    await db.query('INSERT INTO app_secrets (name, value) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = now()', [SECRET, seal(text)]);
  } else await db.query('DELETE FROM app_secrets WHERE name = $1', [SECRET]);
  last.delete(db);
  await audit(db, { actor, action: 'update', recordType: 'server', recordId: 'heartbeat', after: { host: text ? new URL(text).host : null } });
  if (text) await beat(db, { fetchImpl });
  return serverWatch(db);
}
