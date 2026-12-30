// What protects the data here, said plainly: how people sign in, what is encrypted and what isn't.
// Only what the app can really see is called good. Nothing here returns a key or an address.
import { open, seal } from './secrets.js';
import { lastBackup } from './serverWatch.js';

const STORES = [['app_secrets', 'name', ['value'], "AND name <> 'n8n:left-off'"], ['freeagent_connections', 'entity_id', ['access_token', 'refresh_token']], ['push_devices', 'id', ['subscription']]];
// (n8n:left-off is a list of paused workflows, not a secret, and is read as it is.)
const SHORT = 24;
const GUESSED = ['', 'change-me', 'changeme', 'password', 'postgres', 'property', 'nectaros'];

/** Keys saved before APP_SECRET was set are encrypted when the server next starts. */
export async function sealStored(db, secret = process.env.APP_SECRET) {
  if (!secret) return 0;
  let n = 0;
  for (const [table, id, columns, only = ''] of STORES) for (const col of columns) {
    const { rows } = await db.query(`SELECT ${id} AS id, ${col} AS value FROM ${table} WHERE ${col} <> '' AND ${col} NOT LIKE 'enc:v1:%' ${only}`);
    // Only if it hasn't changed since it was read: a fresh token must not be put back to an old one.
    for (const r of rows) n += (await db.query(`UPDATE ${table} SET ${col} = $2 WHERE ${id} = $1 AND ${col} = $3 RETURNING 1`, [r.id, seal(r.value, secret), r.value])).rows.length;
  }
  return n;
}

async function storedKeys(db, secret) {
  let plain = 0; let locked = 0; let unreadable = 0;
  for (const [table, , columns, only = ''] of STORES) for (const col of columns) {
    for (const { value } of (await db.query(`SELECT ${col} AS value FROM ${table} WHERE ${col} <> '' ${only}`)).rows) {
      if (!value.startsWith('enc:v1:')) { plain += 1; continue; }
      try { open(value, secret); locked += 1; } catch { unreadable += 1; }
    }
  }
  return { plain, locked, unreadable };
}

const isLocal = (host) => /^(localhost|127\.|::1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);

/** state: good | warn (worth doing) | bad (do this) | unknown (the app can't see it) */
export async function protection(db, { userId, env = process.env, https = false, host = '', mcp = {} } = {}) {
  const list = [];
  const add = (key, label, state, detail, href) => list.push({ key, label, state, detail, ...(href ? { href } : {}) });
  const people = (await db.query(`SELECT u.id, u.name, u.role, (t.enabled_at IS NOT NULL) AS two_step FROM users u LEFT JOIN user_two_step t ON t.user_id = u.id
    WHERE NOT u.disabled ORDER BY u.role DESC, u.created_at`)).rows;
  const without = people.filter((p) => !p.two_step).map((p) => p.name);
  if (!people.length) add('sign_in', 'Signing in', 'bad', 'There are no accounts, so anyone who can reach this address can open everything.', '#/settings/server');
  else if (without.length) {
    const mine = people.find((p) => p.id === userId);
    const others = people.filter((p) => !p.two_step && p.id !== userId);
    const detail = [
      mine && (mine.two_step ? 'Two-step sign-in is on for your account.' : 'Turn on two-step sign-in in My account.'),
      others.length && 'Still using password only: ' + others.map((p) => p.name + ' (' + p.role + ')').join(', ') + '. Each person must enable it in their own account.',
    ].filter(Boolean).join(' ');
    add('sign_in', 'Signing in', people.some((p) => p.role === 'owner' && !p.two_step) ? 'bad' : 'warn', detail, mine?.two_step ? '#/settings/users' : '#/settings/account');
  }
  else add('sign_in', 'Signing in', 'good', 'Everyone needs a code from their phone as well as a password.');

  const name = String(host).replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (https) add('connection', 'Your connection', 'good', 'You are connected over https, so nobody on the way can read it.');
  else if (/^(localhost|127\.|::1)/.test(name)) add('connection', 'Your connection', 'good', 'You are on the server itself.');
  else add('connection', 'Your connection', isLocal(name) || !name.includes('.') ? 'warn' : 'bad', 'You are not on https. Someone on the same network could read your password. Open NectarOS at an https address.', '#/settings/domain');

  const secret = env.APP_SECRET;
  const keys = await storedKeys(db, secret);
  if (!secret) add('keys', 'Saved keys and sign-ins', keys.plain ? 'bad' : 'warn', `${keys.plain ? `${keys.plain} ${keys.plain === 1 ? 'is' : 'are'} saved as plain text.` : 'None are saved yet.'} Set APP_SECRET on the server and restart, and they are encrypted for you.`);
  else if (keys.unreadable) add('keys', 'Saved keys and sign-ins', 'warn', `${keys.unreadable} can’t be read: APP_SECRET has been changed. Put the old one back, or connect those services again.`);
  else if (keys.plain) add('keys', 'Saved keys and sign-ins', 'warn', `${keys.plain} still to encrypt. It happens when the server next starts.`);
  else if (secret.length < SHORT) add('keys', 'Saved keys and sign-ins', 'warn', 'They are encrypted, but APP_SECRET is short enough to guess. Changing it means connecting each service again.');
  else add('keys', 'Saved keys and sign-ins', 'good', 'Encrypted. The key is kept apart from the database and backups.');

  const mark = await lastBackup(db);
  const [where, lock] = String(mark?.detail || '').split(' ');
  if (!mark) add('backups', 'Backups', 'warn', 'None recorded. After a break-in or a failure, a backup kept elsewhere is how you get everything back.', '#/settings/server');
  else if (lock === 'encrypted') add('backups', 'Backups', where === 'copied' ? 'good' : 'warn', where === 'copied' ? 'Encrypted, with a copy kept elsewhere.' : 'Encrypted, but kept on this server only.');
  else if (lock === 'plain') add('backups', 'Backups', 'bad', `${where === 'copied' ? 'The copy elsewhere is encrypted, but the one on this server isn’t.' : 'Not encrypted: anyone with the file can read everything.'} Set AGE_RECIPIENT on the server.${where === 'skipped' ? ' Until then, no copy leaves this server.' : ''}`);
  else add('backups', 'Backups', 'unknown', 'The last one didn’t say whether it was encrypted. The next one will.');

  const url = env.DATABASE_URL && URL.canParse(env.DATABASE_URL) ? new URL(env.DATABASE_URL) : null;
  if (url?.hostname && url.password !== undefined) {
    const over = !isLocal(url.hostname) && url.hostname.includes('.') && !/sslmode=(require|verify-ca|verify-full)/.test(url.search);
    const weak = GUESSED.includes(decodeURIComponent(url.password).toLowerCase());
    if (over) add('database', 'Database connection', 'bad', 'The database is on another machine and the connection to it isn’t set to be encrypted. Add sslmode=require to DATABASE_URL.');
    else if (weak && url.password) add('database', 'Database password', 'bad', 'It is one people guess first. Change it in Postgres and in DATABASE_URL.');
  }
  if (env.API_TOKEN && env.API_TOKEN.length < SHORT) add('token', 'Automation token', 'bad', 'API_TOKEN is short enough to guess. Use at least 32 random characters, and change it in n8n too.');

  const agents = (await db.query('SELECT count(*)::int AS n FROM mcp_keys WHERE revoked_at IS NULL AND expires_at > now()')).rows[0].n;
  if (mcp.running) add('agents', 'Outside agents', 'good', agents ? `${agents} key${agents === 1 ? '' : 's'} can reach the records you chose. Remove any you don’t use.` : 'Switched on, but no key works.', '#/settings/mcp');

  add('disk', 'Database and uploaded files', 'unknown', 'NectarOS doesn’t encrypt these, and can’t see whether the disk is encrypted. Without that, someone who takes the server or its disk can read them.');
  return { checks: list, todo: list.filter((c) => c.state === 'bad').length };
}
