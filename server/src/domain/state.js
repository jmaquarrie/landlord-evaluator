// Bridges the browser app (one JSON state object) and the database.
// Deals go to the deals table (the whole deal object in `data`); everything else to app_state.
import { audit } from './audit.js';

// jsonb stores object keys in its own order, so compare with keys sorted.
const canon = (v) =>
  Array.isArray(v) ? v.map(canon)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]))
      : v;
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

export const STATE_KEYS = ['assumptions', 'buyBox', 'settings', 'areaRents'];

export async function readState(db) {
  const deals = (await db.query('SELECT d.id,d.stage,d.data,d.property_id,d.created_at,(SELECT p.id FROM projects p WHERE p.deal_id=d.id ORDER BY p.created_at LIMIT 1) AS project_id FROM deals d ORDER BY d.created_at DESC,d.id')).rows;
  const kv = (await db.query('SELECT key, value FROM app_state')).rows;
  const state = { deals: deals.map((d) => ({ ...d.data, ...(d.project_id ? {projectId:d.project_id}:{}), ...(d.property_id ? { propertyId: d.property_id } : {}), id: d.id, stage: d.stage })), serverTime: (await db.query('SELECT now() AS t')).rows[0].t };
  for (const { key, value } of kv) if (STATE_KEYS.includes(key)) state[key] = value;
  return state;
}

/**
 * Saves a browser state object.
 * mode 'replace': deals missing from `state.deals` are deleted (normal sync).
 * mode 'merge':   nothing is deleted (importing a backup into existing data).
 * pulledAt: when the browser last read the server. Deals the server created after that (listing
 * intake, another device) are kept and returned in `newDeals` for the browser to add.
 */
export async function writeState(db, state, { actor = 'owner', mode = 'replace', pulledAt = null } = {}) {
  const counts = { created: 0, updated: 0, deleted: 0, unchanged: 0 };
  const incoming = (Array.isArray(state.deals) ? state.deals : []).filter((d) => d && d.id);
  const existing = new Map((await db.query('SELECT * FROM deals')).rows.map((d) => [d.id, d]));
  for (const deal of incoming) {
    const stage = deal.stage || 'Lead';
    const before = existing.get(deal.id);
    if (!before) {
      const { rows } = await db.query(
        'INSERT INTO deals (id, stage, data, created_at) VALUES ($1, $2, $3, COALESCE($4::timestamptz, now())) RETURNING *',
        // Normal sync stamps server time, so "created after the browser's last pull" means created elsewhere.
        [deal.id, stage, JSON.stringify(deal), mode === 'merge' ? deal.createdAt || null : null],
      );
      await audit(db, { actor, action: 'create', recordType: 'deals', recordId: deal.id, after: rows[0] });
      counts.created++;
    } else if (!same(before.data, deal) || before.stage !== stage) {
      const { rows } = await db.query(
        'UPDATE deals SET stage = $2, data = $3, updated_at = now() WHERE id = $1 RETURNING *',
        [deal.id, stage, JSON.stringify(deal)],
      );
      await audit(db, { actor, action: 'update', recordType: 'deals', recordId: deal.id, before, after: rows[0] });
      counts.updated++;
    } else {
      counts.unchanged++;
    }
  }
  const newDeals = [];
  if (mode === 'replace') {
    const keep = new Set(incoming.map((d) => d.id));
    const cutoff = pulledAt ? new Date(pulledAt) : null;
    for (const [id, before] of existing) {
      if (keep.has(id)) continue;
      if (cutoff && !Number.isNaN(cutoff.getTime()) && new Date(before.created_at) > cutoff) {
        newDeals.push({ ...before.data, id, stage: before.stage });
        continue;
      }
      await db.query('DELETE FROM deals WHERE id = $1', [id]);
      await audit(db, { actor, action: 'delete', recordType: 'deals', recordId: id, before });
      counts.deleted++;
    }
  }
  for (const key of STATE_KEYS) {
    if (state[key] === undefined) continue;
    await db.query(
      `INSERT INTO app_state (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, JSON.stringify(state[key])],
    );
  }
  return { ...counts, kept: newDeals.length, newDeals, serverTime: (await db.query('SELECT now() AS t')).rows[0].t };
}
