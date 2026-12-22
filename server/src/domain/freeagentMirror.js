// FreeAgent is the source of truth for money (DECISIONS #61). Each sync reads the entity's bank
// transaction explanations and mirrors them into ledger_lines with source = 'freeagent', so every
// report (P&L, cashflow, dashboards, per property) shows what the books say. Nothing is typed in
// here: change a line in FreeAgent and the next sync changes it here; delete it there and it goes.
//
// - Category: the FreeAgent category's name (read from /v2/categories, kept per entity).
// - Property: the explanation's `property` (landlord accounts) or `project` (companies), matched to
//   the property whose `freeagent_ref` holds that address (Settings > FreeAgent > Properties).
// - Transfers between accounts and money paid to or from a user aren't profit or loss: skipped.
// - Capital asset purchases are marked capital, so they add to the property's cost, not expenses.
// API: https://dev.freeagent.com/docs/bank_transaction_explanations
import { audit } from './audit.js';
import { newId } from './ids.js';
import { syncCategories } from './freeagentBooks.js';

const round2 = (n) => Math.round(n * 100) / 100;

/** Turns one FreeAgent explanation into a ledger line, or null when it isn't profit or loss. */
export function explanationToLine(x, categories) {
  if (!x?.url || !x.dated_on) return null;
  if (x.transfer_bank_account || x.paid_user) return null;
  const amount = round2(Number(x.gross_value));
  if (!Number.isFinite(amount) || amount === 0) return null;
  const cat = x.category ? categories.get(x.category) : null;
  let category = cat?.description || null;
  if (!category && x.paid_invoice) category = 'Invoice receipts';
  if (!category && x.paid_bill) category = 'Bill payments';
  if (!category) category = x.type || 'Uncategorised';
  // General (balance sheet) categories such as loans, VAT, drawings or dividends aren't P&L.
  const capital = Boolean(x.capital_asset) || (cat?.kind === 'general' && /capital|asset|improvement|equipment|property/i.test(cat.description));
  if (cat?.kind === 'general' && !capital) return null;
  return {
    external_ref: x.url,
    date: x.dated_on,
    amount,
    category,
    capital_or_revenue: capital ? 'capital' : 'revenue',
    description: x.description || null,
    external_target: x.property || x.project || null,
  };
}

/**
 * Mirror one entity's explanations from `from` to `to` (inclusive) into the ledger.
 * `accounts` are FreeAgent bank account objects (with url). Returns counts.
 */
export async function mirrorExplanations(db, client, entityId, { accounts, from, to, fetchImpl, cfg, actor = 'owner' }) {
  let cats = (await db.query('SELECT url, description, kind FROM freeagent_categories WHERE entity_id = $1', [entityId])).rows;
  if (!cats.length && cfg) {
    try {
      await syncCategories(db, cfg, entityId, { fetchImpl });
      cats = (await db.query('SELECT url, description, kind FROM freeagent_categories WHERE entity_id = $1', [entityId])).rows;
    } catch { /* names fall back to the explanation type */ }
  }
  const categories = new Map(cats.map((c) => [c.url, c]));
  const seen = new Set();
  const byTx = new Map(); // bank transaction url -> category names
  let added = 0;
  let updated = 0;
  for (const a of accounts) {
    const list = await client.all('/v2/bank_transaction_explanations', 'bank_transaction_explanations', { bank_account: a.url, from_date: from, to_date: to });
    for (const x of list) {
      if (x.bank_transaction) {
        const name = categories.get(x.category)?.description || (x.transfer_bank_account ? 'Transfer' : x.paid_invoice ? 'Invoice receipt' : x.paid_bill ? 'Bill payment' : x.type);
        if (name) byTx.set(x.bank_transaction, [...new Set([...(byTx.get(x.bank_transaction) || []), name])]);
      }
      const line = explanationToLine(x, categories);
      if (!line) continue;
      seen.add(line.external_ref);
      const r = await db.query(
        `INSERT INTO ledger_lines (id, entity_id, date, amount, category, capital_or_revenue, source, external_ref, description, external_target)
         VALUES ($1, $2, $3, $4, $5, $6, 'freeagent', $7, $8, $9)
         ON CONFLICT (source, external_ref) WHERE external_ref IS NOT NULL AND source = 'freeagent'
         DO UPDATE SET date = $3, amount = $4, category = $5, capital_or_revenue = $6, description = $8, external_target = $9, entity_id = $2, updated_at = now()
         RETURNING (xmax = 0) AS inserted`,
        [newId(), entityId, line.date, line.amount, line.category, line.capital_or_revenue, line.external_ref, line.description, line.external_target],
      );
      if (r.rows[0]?.inserted) added++;
      else updated++;
    }
  }
  // Lines deleted (or turned into transfers) in FreeAgent go here too.
  const stale = (await db.query(
    `SELECT id, external_ref FROM ledger_lines WHERE source = 'freeagent' AND entity_id = $1 AND date >= $2 AND date <= $3`,
    [entityId, from, to],
  )).rows.filter((l) => !seen.has(l.external_ref));
  if (stale.length) await db.query('DELETE FROM ledger_lines WHERE id = ANY($1)', [stale.map((l) => l.id)]);
  for (const [url, names] of byTx) {
    await db.query('UPDATE bank_transactions SET category = $2 WHERE external_url = $1', [url, names.join(', ')]);
  }
  const tagged = await retagProperties(db, entityId);
  await audit(db, { actor, action: 'freeagent-mirror', recordType: 'entity', recordId: entityId, after: { from, to, added, updated, removed: stale.length, tagged } });
  return { lines_added: added, lines_updated: updated, lines_removed: stale.length };
}

/** Point mirrored lines at the property linked to their FreeAgent property or project. */
export async function retagProperties(db, entityId) {
  const r = await db.query(
    `UPDATE ledger_lines l SET property_id = p.id, project_id = NULL, updated_at = now()
       FROM properties p
      WHERE l.source = 'freeagent' AND l.entity_id = $1 AND l.external_target IS NOT NULL
        AND p.freeagent_ref = l.external_target AND p.entity_id = l.entity_id
        AND l.property_id IS DISTINCT FROM p.id`,
    [entityId],
  );
  await db.query(
    `UPDATE ledger_lines l SET property_id = NULL, project_id = NULL, updated_at = now()
      WHERE l.source = 'freeagent' AND l.entity_id = $1 AND l.property_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM properties p WHERE p.id = l.property_id AND p.freeagent_ref = l.external_target)`,
    [entityId],
  );
  return r.rowCount || 0;
}

/** Entities whose money comes from FreeAgent: their hand-made ledger lines are left out of reports. */
export async function booksEntities(db) {
  return new Set((await db.query('SELECT entity_id FROM freeagent_connections')).rows.map((r) => r.entity_id));
}

/** Keep FreeAgent lines for connected entities and all lines for the rest. */
export function booksLines(lines, connected) {
  return lines.filter((l) => !connected.has(l.entity_id) || l.source === 'freeagent');
}

/** The same rule as SQL, for queries that add up money in the database. */
export const booksWhere = (alias) =>
  `(${alias}.source = 'freeagent' OR ${alias}.entity_id NOT IN (SELECT entity_id FROM freeagent_connections))`;

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** FreeAgent properties (landlord accounts) or projects (companies) to link to this app's properties. */
export async function freeagentTargets(db, client, entityId) {
  const conn = (await db.query('SELECT company_type FROM freeagent_connections WHERE entity_id = $1', [entityId])).rows[0];
  let targets = [];
  if (/landlord/i.test(conn?.company_type || '')) {
    try {
      targets = ((await client.get('/v2/properties')).properties || []).map((p) => ({ url: p.url, name: p.address1 || p.address || p.name || p.url, kind: 'property' }));
    } catch { targets = []; }
  }
  if (!targets.length) {
    targets = (await client.all('/v2/projects', 'projects', { view: 'active' })).map((p) => ({ url: p.url, name: p.name, kind: 'project' }));
  }
  const props = (await db.query('SELECT id, name, address, freeagent_ref FROM properties WHERE entity_id = $1 ORDER BY name', [entityId])).rows;
  return {
    targets,
    properties: props.map((p) => {
      const suggestion = p.freeagent_ref ? null : targets.find((t) => {
        const n = norm(t.name);
        const first = norm(String(p.address || '').split(',')[0]);
        return n && (n === norm(p.name) || (first && (n === first || n.startsWith(first) || first.startsWith(n))));
      });
      return { id: p.id, name: p.name, freeagent_ref: p.freeagent_ref, suggestion: suggestion || null };
    }),
  };
}
