// Which property a FreeAgent line is for, when FreeAgent itself doesn't say (F-499). Many companies
// keep their books without a FreeAgent project per property, so "Rent 12 Sample St" would otherwise
// count for the company but show as £0 on the property.
//
// Only a description that names one property is matched, and only a property the line's entity owned on
// that date. General costs (software, mileage) stay untied. The owner can tie or untie any such line.
import { audit } from './audit.js';
import { badRequest, notFound } from './errors.js';

const words = (s) => String(s || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const MONTH = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)$/;
// "Flat 2, 14 High Street" is known by its building number, so the flat's own number is put aside first.
const UNIT = /\b(?:flat|apartment|apt|unit|room)\s+([a-z0-9]+)\b/;

/** What a description must contain to mean this property: "12 sample", or a whole name with no number in it. */
function namesOf(property) {
  const out = [];
  for (const raw of [property.address, property.name]) {
    const text = words(raw).replace(UNIT, ' ').trim();
    const m = text.match(/\b(\d+[a-z]?)\s+([a-z]+)(?:\s+([a-z]+))?/);
    if (m) {
      // "12 March Street" needs its second word, or every rent dated 12 March would match.
      if (!MONTH.test(m[2])) out.push(`${m[1]} ${m[2]}`);
      else if (m[3]) out.push(`${m[1]} ${m[2]} ${m[3]}`);
    } else if (raw === property.name && !/\d/.test(text) && text.includes(' ') && text.length >= 8) out.push(text);
  }
  return [...new Set(out)];
}
const unitOf = (text) => words(text).match(UNIT)?.[1] || null;

/** The one property a description names, or null when it names none or could mean more than one. */
export function propertyNamed(description, properties) {
  const text = ` ${words(description)} `;
  let found = properties.filter((p) => namesOf(p).some((n) => text.includes(` ${n} `)));
  const unit = unitOf(description);
  // The description says which flat: it must be that one. A flat with no number given could be any of several.
  if (unit) found = found.filter((p) => { const own = unitOf(p.address) || unitOf(p.name); return !own || own === unit; });
  return found.length === 1 ? found[0] : null;
}

/** Tie an entity's lines that FreeAgent leaves without a property to the one their description names. */
export async function matchLinesByName(db, entityId) {
  const lines = (await db.query(
    `SELECT l.id, l.date::text AS date, l.description, l.property_id, l.property_by FROM ledger_lines l
      WHERE l.source = 'freeagent' AND l.entity_id = $1 AND l.property_by IS DISTINCT FROM 'hand'
        AND NOT EXISTS (SELECT 1 FROM properties p WHERE p.freeagent_ref = l.external_target AND p.entity_id = l.entity_id)`,
    [entityId],
  )).rows;
  if (!lines.length) return 0;
  const owned = (await db.query(
    `SELECT p.id, p.name, p.address, o.owned_from::text AS owned_from, o.owned_to::text AS owned_to
       FROM property_ownership o JOIN properties p ON p.id = o.property_id WHERE o.entity_id = $1`,
    [entityId],
  )).rows;
  const changes = new Map(); // property id, or '' for none -> line ids
  for (const l of lines) {
    const then = owned.filter((p) => p.owned_from <= l.date && (!p.owned_to || p.owned_to >= l.date));
    const id = propertyNamed(l.description, then)?.id || null;
    if (id === l.property_id && (id ? 'match' : null) === l.property_by) continue;
    changes.set(id || '', [...(changes.get(id || '') || []), l.id]);
  }
  let tied = 0;
  for (const [id, ids] of changes) {
    await db.query(
      `UPDATE ledger_lines SET property_id = $2, property_by = $3, project_id = CASE WHEN property_id IS DISTINCT FROM $2 THEN NULL ELSE project_id END, updated_at = now()
        WHERE id = ANY($1)`,
      [ids, id || null, id ? 'match' : null],
    );
    if (id) tied += ids.length;
  }
  return tied;
}

/**
 * The owner says which property lines are for (`propertyId`), or that they are for no single one (null).
 * A line FreeAgent ties to a property itself is changed there, not here.
 */
export async function tieLines(db, { ids, propertyId = null }, { actor }) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 1000 || ids.some((id) => typeof id !== 'string')) throw badRequest('Choose at least one line');
  return db.transaction(async (tx) => {
    const lines = (await tx.query(
      `SELECT l.id, l.entity_id, l.date::text AS date, l.property_id, l.property_by, l.project_id,
              EXISTS (SELECT 1 FROM properties p WHERE p.freeagent_ref = l.external_target AND p.entity_id = l.entity_id) AS linked
         FROM ledger_lines l WHERE l.id = ANY($1) AND l.source = 'freeagent' FOR UPDATE OF l`,
      [[...new Set(ids)]],
    )).rows;
    if (lines.length !== new Set(ids).size) throw notFound('One of those lines is no longer in FreeAgent. Reload the page.');
    if (lines.some((l) => l.linked)) throw badRequest('FreeAgent already says which property this line is for. Change it there.');
    if (propertyId) {
      const spans = (await tx.query('SELECT entity_id, owned_from::text AS f, owned_to::text AS t FROM property_ownership WHERE property_id = $1', [propertyId])).rows;
      if (!spans.length) throw notFound('Property not found');
      for (const l of lines) {
        if (!spans.some((s) => s.entity_id === l.entity_id && s.f <= l.date && (!s.t || s.t >= l.date))) throw badRequest(`The company or person whose books hold the line of ${l.date} didn't own this property then.`);
      }
    }
    for (const l of lines) {
      const after = { property_id: propertyId, property_by: 'hand' };
      await tx.query(
        `UPDATE ledger_lines SET property_id = $2, property_by = 'hand', project_id = CASE WHEN property_id IS DISTINCT FROM $2 THEN NULL ELSE project_id END, updated_at = now() WHERE id = $1`,
        [l.id, propertyId],
      );
      await audit(tx, { actor, action: 'line-property', recordType: 'ledger', recordId: l.id, before: { property_id: l.property_id, property_by: l.property_by }, after });
    }
    return { changed: lines.length };
  });
}

// ---- Suggestions for lines with no property (nothing is tied until the owner agrees) ----

/** A description without what changes from one payment to the next: numbers, dates and months. */
const payeeOf = (description) => words(description).split(' ').filter((w) => w.length > 1 && !/\d/.test(w) && !MONTH.test(w)).join(' ');
/** "sample" from "12 Sample Street". Only used when one property of that owner has it. */
const streetOf = (p) => namesOf(p).map((n) => n.split(' ').slice(1).join(' ')).filter((s) => s.length >= 5);

/**
 * FreeAgent lines nobody has put with a property, each with the property it is probably for and why.
 * Fixed rules only, in order: what the owner chose for the same payee, a street name, then the only
 * property that owner had on the date. Payees the owner has put down as "not for one property" get none.
 */
export async function untiedLines(db, { entityId = null, limit = 200 } = {}) {
  const params = entityId ? [entityId] : [];
  const mine = entityId ? 'AND l.entity_id = $1' : '';
  const cap = Math.min(500, Math.max(1, Math.trunc(Number(limit)) || 200));
  const [lines, chosen, owned] = await Promise.all([
    db.query(`SELECT l.id, l.entity_id, l.date::text AS date, l.description, l.category, l.amount, e.name AS entity_name, count(*) OVER ()::int AS total FROM ledger_lines l JOIN entities e ON e.id = l.entity_id
      WHERE l.source = 'freeagent' AND l.property_id IS NULL AND l.property_by IS DISTINCT FROM 'hand' ${mine}
        AND EXISTS (SELECT 1 FROM property_ownership o WHERE o.entity_id = l.entity_id AND o.owned_from <= l.date AND (o.owned_to IS NULL OR o.owned_to >= l.date))
      ORDER BY l.date DESC, l.id LIMIT ${cap}`, params),
    db.query(`SELECT l.entity_id, l.property_id, l.description FROM ledger_lines l WHERE l.source = 'freeagent' AND l.property_by = 'hand' ${mine}`, params),
    db.query(`SELECT o.entity_id, o.owned_from::text AS f, o.owned_to::text AS t, p.id, p.name, p.address FROM property_ownership o JOIN properties p ON p.id = o.property_id
      ${entityId ? 'WHERE o.entity_id = $1' : ''}`, params),
  ]);
  const before = new Map(); // owner and payee -> the properties chosen for it (null: none)
  for (const c of chosen.rows) {
    const payee = payeeOf(c.description);
    if (!payee) continue;
    const key = `${c.entity_id}|${payee}`;
    before.set(key, (before.get(key) || new Set()).add(c.property_id));
  }
  return {
    total: lines.rows[0]?.total || 0,
    lines: lines.rows.map(({ total: _n, ...l }) => {
      const then = new Map(owned.rows.filter((o) => o.entity_id === l.entity_id && o.f <= l.date && (!o.t || o.t >= l.date)).map((o) => [o.id, o]));
      const homes = [...then.values()];
      const text = ` ${words(l.description)} `;
      const past = before.get(`${l.entity_id}|${payeeOf(l.description)}`);
      const streets = homes.filter((p) => streetOf(p).some((s) => text.includes(` ${s} `)));
      let suggestion = null;
      let why = null;
      if (past) {
        const [id] = past;
        if (past.size === 1 && then.has(id)) { suggestion = id; why = 'You chose this for the same payee before'; }
      } else if (streets.length === 1) { suggestion = streets[0].id; why = 'The description has the street name'; }
      else if (homes.length === 1) { suggestion = homes[0].id; why = 'The only property this owner had then'; }
      return { ...l, amount: Number(l.amount), properties: homes.map(({ id, name }) => ({ id, name })), suggestion, why };
    }),
  };
}
