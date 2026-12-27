// "For each": the same steps for every person or thing in a list, in one run.
//
// Each item gets a branch, which is a run of its own under the run that started it, from the same version of the
// recipe. So a branch waits, asks and fails by itself, and one person who never replies holds nobody else up.
// The steps stay in one flat list: `start` is a branch's first step, and "__end__" finishes the branch.
import { MAX_LIST } from '../../../../src/lib/recipeLimits.js';
import { badRequest } from '../errors.js';
import { newId } from '../ids.js';
import { getTable, tableByName, tableRows } from '../dataTables.js';

export const FINISHED = ['completed', 'failed', 'cancelled', 'expired'];
export const rootId = (run) => run.parent_run_id || run.id;
const stop = (message) => Object.assign(badRequest(message), { noRetry: true });
const nameOf = (item, i) => String((item && typeof item === 'object' ? item.name || item.label || item.company || item.title || item.email : item) || `Item ${i + 1}`).slice(0, 200);
const sameAs = (item) => (item && typeof item === 'object' ? String(item.email || item.phone || item.id || '').trim().toLowerCase() || JSON.stringify(item) : `=${item}`);

/** The list, and whether anybody could have seen it before now. */
async function itemsFor(db, { steps, step, cfg, run }) {
  if (cfg.table) {
    const table = await tableByName(db, cfg.table) || await getTable(db, cfg.table).catch(() => null);
    if (!table) throw stop(`There is no table called “${cfg.table}”.`);
    const rows = await tableRows(db, table.id);
    return { unseen: rows.some((r) => r.source?.kind !== 'hand'), items: rows.map((r) => ({ id: r.id, name: r.label, ...r.values, ...(r.values?.name ? {} : { name: r.label }) })) };
  }
  const given = cfg.items;
  const items = Array.isArray(given) ? given : given ? [given] : [];
  const [, root, id] = /^\s*\{\{\s*(\w+)\.([\w-]+)/.exec(String(step.config?.items ?? '')) || [];
  const from = root === 'steps' ? steps.find((s) => s.id === id)?.type : null;
  return { unseen: !(root === 'inputs' || root === undefined || from === 'research.find') || Boolean(run.context?.list?.unseen), items };
}

export async function startBranches(db, { run, stepRun, step, steps, cfg, now }) {
  if (run.parent_run_id) throw stop('A “For each” step can’t be inside another one.');
  const start = steps.find((s) => s.id === step.config?.start);
  if (!start) throw stop('Choose the first step to do for each one.');
  const { items: given, unseen } = await itemsFor(db, { steps, step, cfg, run });
  // Someone listed twice is contacted once.
  const seen = new Set();
  const items = given.filter((i) => i !== null && i !== undefined && i !== '').filter((i) => { const k = sameAs(i); return seen.has(k) ? false : seen.add(k); });
  if (!items.length) throw stop('There was nobody in the list.');
  if (items.length > MAX_LIST) throw stop(`The list has ${items.length} in it. Use up to ${MAX_LIST}.`);
  const as = String(step.config?.as || '').trim();
  for (const [index, item] of items.entries()) {
    const id = newId();
    // A saved contact with nothing else attached gets the run on its own timeline.
    const contact = !run.record_id && item?.id ? (await db.query('SELECT * FROM contacts WHERE id = $1 AND deleted_at IS NULL', [String(item.id)])).rows[0] : null;
    const context = { ...(run.context || {}), item, ...(as ? { [as]: item } : {}), ...(contact ? { record: contact } : {}), list: { step: step.id, index, of: items.length, unseen } };
    await db.query(
      `INSERT INTO recipe_runs (id, recipe_id, recipe_version, dry_run, mock_scenario, inputs, limits, status, current_step_id, context, property_id,
         record_type, record_id, one_shot, expires_at, started_at, created_by, parent_run_id, parent_step_run_id, item_label)
       SELECT $1, recipe_id, recipe_version, dry_run, mock_scenario, inputs, limits, 'running', $3, $4, property_id,
         coalesce(record_type, $5), coalesce(record_id, $6), false, expires_at, $7, created_by, id, $8, $9 FROM recipe_runs WHERE id = $2`,
      [id, run.id, start.id, JSON.stringify(context), contact ? 'contact' : null, contact?.id || null, now.toISOString(), stepRun.id, nameOf(item, index)],
    );
    await db.query("INSERT INTO recipe_step_runs (id, run_id, step_id, status, attempt, idempotency_key) VALUES ($1, $2, $3, 'pending', 1, $4)",
      [newId(), id, start.id, `${id}:${start.id}:1:root`]);
  }
  return items;
}

/** What each branch did, for the steps after. A branch still open counts as finished only when it is. */
export async function branchResults(db, stepRunId) {
  const { rows } = await db.query(
    `SELECT r.id, r.status, r.item_label, r.context, EXISTS (SELECT 1 FROM recipe_step_runs s WHERE s.run_id = r.id AND s.status = 'succeeded'
       AND s.output->>'which' = 'event') AS replied
     FROM recipe_runs r WHERE r.parent_step_run_id = $1 ORDER BY (r.context->'list'->>'index')::int`, [stepRunId]);
  const results = rows.map((r) => ({
    runId: r.id, name: r.item_label, item: r.context?.item ?? null, status: r.status, replied: r.replied,
    steps: Object.fromEntries(Object.entries(r.context?.steps || {}).map(([k, s]) => [k, s?.output ?? null])),
  }));
  const done = results.filter((r) => FINISHED.includes(r.status));
  const words = (r) => `${r.name}: ${r.replied ? 'replied' : 'no reply'}${r.status === 'failed' ? ', stopped with a problem' : FINISHED.includes(r.status) ? '' : ', still going'}`;
  return {
    items: results.map((r) => r.item), results, count: results.length, finished: done.length, replied: results.filter((r) => r.replied).length,
    missing: results.filter((r) => !r.replied).map((r) => r.name), summary: results.map(words).join('\n'),
  };
}

export const branchesReady = (out, until) => out.results.every((r) => FINISHED.includes(r.status) || (until === 'replied' && r.replied));

/** When a run stops, so do its branches. */
export async function stopBranches(db, { parentId = null, now = new Date() } = {}) {
  const { rows } = await db.query(
    `UPDATE recipe_runs c SET status = CASE WHEN p.status = 'expired' THEN 'expired' ELSE 'cancelled' END, finished_at = $1, updated_at = $1
     FROM recipe_runs p WHERE p.id = c.parent_run_id AND p.status IN ('cancelled', 'expired', 'failed') AND NOT (c.status = ANY($2))
       AND ($3::text IS NULL OR p.id = $3) RETURNING c.id`, [now.toISOString(), FINISHED, parentId]);
  if (rows.length) {
    await db.query("UPDATE recipe_step_runs SET status = 'skipped', finished_at = $2, updated_at = $2 WHERE run_id = ANY($1) AND status IN ('pending', 'waiting', 'running')",
      [rows.map((r) => r.id), now.toISOString()]);
  }
  return rows.length;
}

export const openBranches = async (db, runId) => (await db.query(
  'SELECT count(*)::int AS n FROM recipe_runs WHERE parent_run_id = $1 AND NOT (status = ANY($2))', [runId, FINISHED])).rows[0].n;

/** For the run page: each branch and where it has got to. */
export async function listBranches(db, runId) {
  return (await db.query(
    `SELECT r.id, r.item_label, r.status, r.current_step_id, r.started_at, r.finished_at, r.parent_step_run_id,
       (SELECT s.error FROM recipe_step_runs s WHERE s.run_id = r.id AND s.error IS NOT NULL ORDER BY s.updated_at DESC LIMIT 1) AS error,
       (SELECT min(s.wake_at) FROM recipe_step_runs s WHERE s.run_id = r.id AND s.status IN ('pending', 'waiting')) AS next_at
     FROM recipe_runs r WHERE r.parent_run_id = $1 ORDER BY r.started_at, (r.context->'list'->>'index')::int`, [runId])).rows;
}
