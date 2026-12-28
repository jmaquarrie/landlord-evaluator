// Keys for outside services pasted in Settings. Kept encrypted in app_secrets, never sent back, and never in the history.
import { audit } from './audit.js';
import { badRequest } from './errors.js';
import { open, seal } from './secrets.js';

/** { key, source }: the one saved in Settings, or else the server's own. source: settings | server | unreadable | null */
export async function savedKey(db, name, serverKey) {
  const row = (await db.query('SELECT value FROM app_secrets WHERE name = $1', [name])).rows[0];
  if (row) {
    try {
      return { key: open(row.value), source: 'settings' };
    } catch {
      return { key: null, source: 'unreadable' }; // APP_SECRET changed since it was saved
    }
  }
  return serverKey ? { key: serverKey, source: 'server' } : { key: null, source: null };
}

/** Save a key, or remove it with an empty one. `history` is its name in the history, `what` how a refusal calls it. */
export async function saveKey(db, { name, history, what }, key, { actor } = {}) {
  const value = String(key ?? '').trim();
  if (/\s/.test(value) || value.length > 4000) throw badRequest(`That does not look like ${what}. Paste the key on its own.`);
  await db.transaction(async (tx) => {
    if (value) {
      await tx.query(`INSERT INTO app_secrets (name, value) VALUES ($1, $2)
        ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [name, seal(value)]);
    } else await tx.query('DELETE FROM app_secrets WHERE name = $1', [name]);
    await audit(tx, { actor, action: 'update', recordType: 'settings', recordId: history, after: { saved: !!value } });
  });
}
