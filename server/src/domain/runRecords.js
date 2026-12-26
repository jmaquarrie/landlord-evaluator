// The recipe run a decision came from and the record that run is for, so Today and the Action window can
// show both and link to them (F-463).
import { activityType, activityTypes } from '../../../src/lib/activityTypes.js';
import { describeRecord } from './agentRecords.js';
import { getRecord } from './records.js';

const page = (path, id) => `#/${path}/${encodeURIComponent(id)}`;

/** { type, id, label, href } for the record a run or recipe is attached to. A deleted record keeps its type and has no link. */
export async function attachedRecord(db, recordType, recordId) {
  const type = activityType(String(recordType || '').toLowerCase());
  if (!type || !recordId) return null;
  const found = async () => {
    if (type === 'email') {
      const e = (await db.query('SELECT subject, from_name, from_address FROM emails WHERE id = $1', [recordId])).rows[0];
      return e && { label: e.subject || e.from_name || e.from_address, href: page('email', recordId) };
    }
    if (type === 'call') {
      const c = (await db.query(`SELECT c.direction, c.from_number, c.to_number, k.name FROM call_records c
        LEFT JOIN contacts k ON k.id = c.contact_id WHERE c.id = $1`, [recordId])).rows[0];
      return c && { label: c.name || (c.direction === 'outbound' ? c.to_number : c.from_number), href: page('calls', recordId) };
    }
    const row = await getRecord(db, activityTypes[type], recordId);
    const { label, path } = describeRecord(activityTypes[type], row);
    return { label, href: row.deleted_at ? null : path };
  };
  const record = await found().catch(() => null);
  return { type, id: recordId, label: record?.label || 'Deleted record', href: record?.href || null };
}

const runIdOf = (a) => (a.record_type === 'recipe_run' ? a.record_id : a.payload?.runId) || null;

/** Adds `run: { id, name, status, href, record }` to each decision that belongs to a recipe run. */
export async function withRuns(db, approvals) {
  const ids = [...new Set(approvals.map(runIdOf).filter(Boolean))];
  if (!ids.length) return approvals;
  const { rows } = await db.query(
    `SELECT r.id, r.status, r.dry_run, r.record_type, r.record_id, r.property_id, r.inputs, rec.name, r.item_label
       FROM recipe_runs r LEFT JOIN recipes rec ON rec.id = r.recipe_id WHERE r.id = ANY($1)`, [ids]);
  const runs = new Map(await Promise.all(rows.map(async (r) => [r.id, {
    id: r.id, name: [r.name || 'Deleted recipe', r.item_label].filter(Boolean).join(' · '), status: r.status, test: r.dry_run, href: page('recipes/runs', r.id),
    // A run started for a property may name only the property.
    record: await attachedRecord(db, r.record_type || r.inputs?.recordType, r.record_id || r.inputs?.recordId)
      || await attachedRecord(db, 'property', r.property_id),
  }])));
  return approvals.map((a) => (runs.has(runIdOf(a)) ? { ...a, run: runs.get(runIdOf(a)) } : a));
}
