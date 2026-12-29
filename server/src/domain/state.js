import { enterFirstStage, recordDealEdit } from './dealStage.js';
// Bridges the browser app (one JSON state object) and the database.
// Deals go to the deals table (the whole deal object in `data`); everything else to app_state.
import { audit } from './audit.js';
import { ownerForNew } from './recordOwners.js';

import { DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX, DEFAULT_SETTINGS, mergeAssumptions } from '../../../src/lib/defaults.js';
import { badRequest, conflict } from './errors.js';
import { STATE_KEYS, LINK_KEYS, applyChanges, same } from '../../../src/state/changes.js';
export { STATE_KEYS };

function browserDeal(d) {
  const buyerId = d.entity_id || d.project_buyer || d.property_buyer;
  const propertyId = d.property_id || d.project_property || d.data.propertyId;
  return {
    ...d.data,
    id: d.id,
    stage: d.stage,
    ...(d.owner_user_id ? { ownerId: d.owner_user_id } : {}),
    ...(buyerId ? { buyerId } : {}),
    ...(d.project_id ? { projectId: d.project_id } : {}),
    ...(propertyId ? { propertyId } : {}),
    ...(propertyId && d.project_id && !d.project_property ? { needsPropertyLink: true } : {}),
  };
}

const dealsSql = `SELECT d.*, p.id AS project_id, p.entity_id AS project_buyer,
    p.property_id AS project_property, prop.entity_id AS property_buyer
  FROM deals d
  LEFT JOIN LATERAL (SELECT id,entity_id,property_id FROM projects WHERE deal_id = d.id
    ORDER BY (id=d.data->>'projectId') DESC,created_at,id LIMIT 1) p ON true
  LEFT JOIN properties prop ON prop.id=COALESCE(d.property_id,d.data->>'propertyId',p.property_id)`;

export async function readState(db) {
  const deals = (await db.query(dealsSql + ' ORDER BY d.created_at DESC,d.id')).rows;
  const kv = (await db.query('SELECT key, value FROM app_state')).rows;
  const state = { deals: deals.map(browserDeal), serverTime: (await db.query('SELECT now() AS t')).rows[0].t };
  for (const { key, value } of kv) if (STATE_KEYS.includes(key)) state[key] = value;
  return state;
}

// Save a browser's edits, leaving server changes on other fields intact. Lock in
// a consistent order and commit or reject the whole edit, including settings.
export async function saveEdits(db, changes, actor, access = {}) {
  const valid = (edits) =>
    Array.isArray(edits) &&
    edits.every((e) => typeof e?.key === 'string' && !['__proto__', 'constructor', 'prototype'].includes(e.key));
  if (
    !Array.isArray(changes?.deals) ||
    !changes.values ||
    typeof changes.values !== 'object' ||
    !Object.entries(changes.values).every(([key, v]) => STATE_KEYS.includes(key) && valid(v))
  )
    throw badRequest('Send deal and settings edits.');
  const ids = new Set();
  for (const change of changes.deals) {
    const { id, create, remove, edits } = change || {};
    if (
      typeof id !== 'string' ||
      !id ||
      ids.has(id) ||
      [create, remove, edits].filter(Boolean).length !== 1 ||
      (create && create.id !== id) ||
      (remove && remove.id !== id) ||
      (edits && (!valid(edits) || edits.some((e) => ['id', ...LINK_KEYS].includes(e.key))))
    )
      throw badRequest('Check the deal edits.');
    ids.add(id);
  }
  if (!ids.size && !Object.keys(changes.values).length) return readState(db);
  return db.transaction(async (tx) => {
    await tx.query('SELECT id FROM deals WHERE id=ANY($1) ORDER BY id FOR UPDATE', [[...ids]]);
    if (Object.keys(changes.values).length) {
      await tx.query('LOCK TABLE app_state IN SHARE ROW EXCLUSIVE MODE');
    }
    const current = await readState(tx);
    current.assumptions = mergeAssumptions(DEFAULT_ASSUMPTIONS, current.assumptions);
    current.settings = { ...DEFAULT_SETTINGS, ...current.settings };
    current.buyBox = { ...DEFAULT_BUY_BOX, ...current.buyBox };
    const next = applyChanges(current, changes, (field) => {
      throw conflict('Another edit changed ' + field + '. Copy your changes before reloading to compare them.');
    });
    const patch = { deals: next.deals.filter((d) => ids.has(d.id)) };
    for (const key of Object.keys(changes.values)) patch[key] = next[key];
    await writeState(tx, patch, { actor, access, mode: 'patch', ids });
    return readState(tx);
  });
}

/**
 * Saves a browser state object.
 * mode 'replace': deals missing from `state.deals` are deleted (normal sync).
 * mode 'merge':   nothing is deleted (importing a backup into existing data).
 * pulledAt: when the browser last read the server. Deals the server created after that (listing
 * intake, another device) are kept and returned in `newDeals` for the browser to add.
 */
export async function writeState(db, state, { actor = 'owner', access = {}, mode = 'replace', pulledAt = null, ids = null } = {}) {
  const counts = { created: 0, updated: 0, deleted: 0, unchanged: 0 };
  const incoming = (Array.isArray(state.deals) ? state.deals : []).filter((d) => d && d.id);
  const existing = new Map(
    (
      await db.query(
        dealsSql + (ids ? ' WHERE d.id=ANY($1)' : '') + ' ORDER BY d.id FOR UPDATE OF d',
        ids ? [[...ids]] : [],
      )
    ).rows.map((d) => [d.id, d]),
  );
  for (const raw of incoming) {
    const before = existing.get(raw.id);
    // Canonical links are managed by the purchase transaction, never by a
    // background sync. Keep legacy browser links on older backups.
    const deal = { ...raw };
    for (const key of LINK_KEYS) {
      if (before?.data[key] != null) deal[key] = before.data[key];
      else if (mode !== 'merge' || !['propertyId', 'projectId'].includes(key)) delete deal[key];
    }
    const stage = deal.stage || 'Lead';
    if (
      before &&
      mode === 'replace' &&
      pulledAt &&
      new Date(before.updated_at) > new Date(pulledAt) &&
      (!same(before.data, deal) || before.stage !== stage)
    ) {
      throw conflict('A newer copy of this deal is available. Reload before saving.');
    }
    if (!before) {
      // A backup can name an account that isn't on this server, so what it brings belongs to whoever imports it.
      const owner = await ownerForNew(db, access, mode === 'merge' ? null : raw.ownerId);
      const { rows } = await db.query(
        'INSERT INTO deals (id, stage, data, created_at, owner_user_id) VALUES ($1, $2, $3, COALESCE($4::timestamptz, now()), COALESCE($5, first_owner_user())) RETURNING *',
        // Normal sync stamps server time, so "created after the browser's last pull" means created elsewhere.
        [deal.id, stage, JSON.stringify(deal), mode === 'merge' ? deal.createdAt || null : null, owner ?? null],
      );
      await audit(db, { actor, action: 'create', recordType: 'deals', recordId: deal.id, after: rows[0] });
      if (mode !== 'merge') await enterFirstStage(db, rows[0]);
      counts.created++;
    } else if (!same(before.data, deal) || before.stage !== stage) {
      const { rows } = await db.query(
        'UPDATE deals SET stage = $2, data = $3, updated_at = now() WHERE id = $1 RETURNING *',
        [deal.id, stage, JSON.stringify(deal)],
      );
      await recordDealEdit(db, actor, before, rows[0], { importing: mode === 'merge' });
      counts.updated++;
    } else {
      counts.unchanged++;
    }
  }
  const newDeals = [];
  if (mode !== 'merge') {
    const keep = new Set(incoming.map((d) => d.id));
    const cutoff = pulledAt ? new Date(pulledAt) : null;
    for (const [id, before] of existing) {
      if (keep.has(id)) continue;
      if (before.property_id || before.project_id || before.data?.propertyId || before.data?.projectId) {
        if (mode === 'patch')
          throw conflict('This deal is linked to a property or project. Keep it for the purchase history.');
        newDeals.push(browserDeal(before));
        continue;
      }
      if (cutoff && !Number.isNaN(cutoff.getTime()) && new Date(before.updated_at) > cutoff) {
        newDeals.push(browserDeal(before));
        continue;
      }
      await db.query('DELETE FROM deals WHERE id = $1', [id]);
      await audit(db, { actor, action: 'delete', recordType: 'deals', recordId: id, before });
      counts.deleted++;
    }
  }
  for (const key of STATE_KEYS) {
    if (state[key] === undefined) continue;
    const previous = (await db.query('SELECT value FROM app_state WHERE key=$1', [key])).rows[0];
    if (same(previous?.value, state[key])) continue;
    await db.query(
      `INSERT INTO app_state (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, JSON.stringify(state[key])],
    );
    await audit(db, {
      actor,
      action: previous ? 'update' : 'create',
      recordType: 'app_state',
      recordId: key,
      before: previous?.value,
      after: state[key],
    });
  }
  return { ...counts, kept: newDeals.length, newDeals, serverTime: (await db.query('SELECT now() AS t')).rows[0].t };
}
