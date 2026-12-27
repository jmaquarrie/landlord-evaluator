// The Sync button in Email (F-492). n8n's mail triggers can't be started from outside. They do look at the
// mailbox as they are switched on, so each mail workflow that is on is switched off and straight on again.
import { audit } from './audit.js';
import { badRequest, HttpError } from './errors.js';
import { lanRequest } from './lanRequest.js';
import { open, seal } from './secrets.js';
import { workflowUrl } from '../../../src/lib/workflowUrl.js';

const SECRET = 'n8n:api';
const UNFINISHED = 'n8n:left-off'; // workflows switched off by a sync that has not put them back yet
const MAIL_TRIGGER = /\.(emailReadImap|gmailTrigger|microsoftOutlookTrigger)$/;
const PAUSE = 1500;

const read = async (db, name) => (await db.query('SELECT value FROM app_secrets WHERE name = $1', [name])).rows[0]?.value;
const write = (db, name, value) => db.query(`INSERT INTO app_secrets (name, value) VALUES ($1, $2)
  ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [name, value]);

async function connection(db) {
  const value = await read(db, SECRET);
  if (!value) return null;
  try {
    return JSON.parse(open(value));
  } catch {
    return { unreadable: true }; // APP_SECRET changed since it was saved
  }
}

/** { configured, url, unreadable } and never the key. */
export async function n8nStatus(db) {
  const c = await connection(db);
  return { configured: !!c?.key, url: c?.url || null, unreadable: !!c?.unreadable };
}

/** Saves the address and key together, so a key is only ever sent to the address it was typed in for. */
export async function saveN8n(db, { url, key } = {}, actor) {
  const secret = String(key ?? '').trim();
  if (secret) {
    const address = workflowUrl(String(url ?? ''));
    if (!address) throw badRequest('Enter the n8n address starting with http:// or https://.');
    if (/\s/.test(secret) || secret.length > 4000) throw badRequest('That does not look like an n8n API key. Paste the key on its own.');
    await write(db, SECRET, seal(JSON.stringify({ url: address, key: secret })));
  } else await db.query('DELETE FROM app_secrets WHERE name = $1', [SECRET]);
  await audit(db, { actor, action: 'update', recordType: 'settings', recordId: 'n8n_api', after: { saved: !!secret } });
  return n8nStatus(db);
}

async function client(db) {
  const c = await connection(db);
  if (c?.unreadable) throw badRequest('The saved n8n key can no longer be read, because APP_SECRET on the server has changed. Add it again in Settings › Workflows.');
  if (!c) throw badRequest('Add your n8n API key in Settings › Workflows first.');
  return async (method, path, body) => {
    const target = new URL(`api/v1/${path}`, c.url.endsWith('/') ? c.url : `${c.url}/`);
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    let res;
    try {
      res = await lanRequest(target, method, {
        'x-n8n-api-key': c.key, accept: 'application/json',
        ...(payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {}),
      }, payload);
    } catch {
      throw new HttpError(502, 'NectarOS could not reach n8n. Check it is running, and its address in Settings › Workflows.');
    }
    if (res.status === 401 || res.status === 403) throw new HttpError(502, 'n8n refused the key. It needs to list, activate and deactivate workflows. Check it in Settings › Workflows.');
    if (res.status < 200 || res.status > 299) throw new HttpError(502, `n8n replied ${res.status}. Check its address in Settings › Workflows.`, { status: res.status });
    try {
      return JSON.parse(res.body.toString('utf8') || '{}');
    } catch {
      throw new HttpError(502, 'That address did not answer like n8n. Check it in Settings › Workflows.');
    }
  };
}

/** The workflows that are on, start from a mailbox and hand what they find to NectarOS. */
async function mailWorkflows(call) {
  const found = [];
  let cursor = '';
  do {
    const page = await call('GET', `workflows?active=true&limit=100${cursor && `&cursor=${encodeURIComponent(cursor)}`}`);
    if (!Array.isArray(page.data)) throw new HttpError(502, 'That address did not answer like n8n. Check it in Settings › Workflows.');
    for (const w of page.data) {
      const nodes = (w.nodes || []).filter((n) => !n.disabled);
      if (w.active && !w.isArchived && nodes.some((n) => MAIL_TRIGGER.test(n.type)) && JSON.stringify(nodes).includes('/api/email/')) {
        found.push({ id: String(w.id), name: w.name, version: w.activeVersionId || null });
      }
    }
    cursor = page.nextCursor || '';
  } while (cursor && found.length < 50);
  return found;
}

export async function checkN8n(db) {
  try {
    const names = (await mailWorkflows(await client(db))).map((w) => w.name);
    return names.length
      ? { ok: true, message: `Connected. Sync will run: ${names.join(', ')}.` }
      : { ok: false, message: 'Connected, but no workflow that is on reads a mailbox and sends it to NectarOS.' };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}

/** Switch on the version that was running, not a half-finished edit. Three tries, because off means no email. */
async function switchOn(call, w) {
  for (let left = 2; ; left--) {
    try {
      return await call('POST', `workflows/${encodeURIComponent(w.id)}/activate`, w.version ? { versionId: w.version } : undefined);
    } catch (e) {
      if (!left) throw e;
      await new Promise((r) => setTimeout(r, PAUSE));
    }
  }
}

let current = null; // one at a time: two people pressing Sync share the same run
export function runMailWorkflows(db, actor, opts = {}) {
  current ??= run(db, actor, opts).finally(() => { current = null; });
  return current;
}

async function run(db, actor, { logger }) {
  const call = await client(db);
  // Anything a stopped server left switched off comes first, as it is no longer in the list of what is on.
  const leftOff = JSON.parse((await read(db, UNFINISHED)) || '[]');
  const stillOff = [];
  const done = [];
  const failed = [];
  const save = (list) => (list.length ? write(db, UNFINISHED, JSON.stringify(list)) : db.query('DELETE FROM app_secrets WHERE name = $1', [UNFINISHED]));
  const on = async (w) => {
    try {
      await switchOn(call, w);
      done.push(w.name);
    } catch (e) {
      if (e.details?.status === 404) return; // deleted in n8n since
      logger?.error({ workflow: w.id, err: e.message }, 'n8n mail workflow left off');
      stillOff.push(w);
    }
  };
  for (const w of leftOff) await on(w);
  const list = await mailWorkflows(call);
  for (const w of list) {
    if (leftOff.some((x) => x.id === w.id)) continue;
    await save([...stillOff, w]);
    try {
      await call('POST', `workflows/${encodeURIComponent(w.id)}/deactivate`);
    } catch (e) {
      failed.push(w.name);
      logger?.error({ workflow: w.id, err: e.message }, 'n8n mail workflow not restarted');
    }
    await on(w); // even when switching off failed: it may have happened and only the answer was lost
  }
  await save(stillOff);
  await audit(db, { actor, action: 'run', recordType: 'mail_sync', recordId: 'n8n', after: { workflows: done, failed, left_off: stillOff.map((w) => w.name) } });
  if (stillOff.length) {
    throw new HttpError(502, `n8n did not switch ${stillOff.map((w) => `“${w.name}”`).join(', ')} back on, so new email will not arrive. Press Refresh again, or switch it on in n8n.`);
  }
  if (failed.length) throw new HttpError(502, `n8n would not restart ${failed.map((n) => `“${n}”`).join(', ')}. Open n8n and check it.`);
  if (!done.length) throw badRequest('No n8n workflow that is on reads a mailbox and sends it to NectarOS. Switch yours on in n8n.');
  return { workflows: done };
}
