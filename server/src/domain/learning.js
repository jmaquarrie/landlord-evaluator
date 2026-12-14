// Statement wording learned from corrections. When you change a line's category, or pick the
// property for a line the reader couldn't place, the wording is remembered. A phrase is used by
// the free reader once you accept it, or by itself after the same correction is made
// `autoAcceptAfter` times (setting `statement_learning`). Rejected phrases are never used.
import { newId } from './ids.js';
import { setting } from './settings.js';
import { phraseOf } from './statementParser.js';

export { phraseOf };

async function remember(db, { kind, phrase, category = null, capital_or_revenue = null, property_id = null }) {
  const found = (await db.query('SELECT * FROM learned_wording WHERE kind = $1 AND phrase = $2', [kind, phrase])).rows[0];
  if (!found) {
    await db.query(
      'INSERT INTO learned_wording (id, kind, phrase, category, capital_or_revenue, property_id) VALUES ($1, $2, $3, $4, $5, $6)',
      [newId(), kind, phrase, category, capital_or_revenue, property_id],
    );
    return;
  }
  if (found.status === 'rejected') return;
  const same = kind === 'category' ? found.category === category : found.property_id === property_id;
  // A different answer for the same words starts the count again.
  await db.query(
    `UPDATE learned_wording SET category = $2, capital_or_revenue = $3, property_id = $4, times = $5,
       status = CASE WHEN $6 THEN status ELSE 'suggested' END, last_seen = now(), updated_at = now() WHERE id = $1`,
    [found.id, category, capital_or_revenue, property_id, same ? found.times + 1 : 1, same],
  );
}

/** Called when a statement line is changed by a person. */
export async function learnFromCorrection(db, before, after) {
  const phrase = phraseOf(after.description ?? before.description);
  if (after.category && after.category !== before.category && phrase) {
    await remember(db, { kind: 'category', phrase, category: after.category, capital_or_revenue: after.capital_or_revenue ?? before.capital_or_revenue ?? null });
  }
  if (after.property_id && !before.property_id && before.property_hint) {
    const hint = phraseOf(before.property_hint, 6);
    if (hint) await remember(db, { kind: 'property', phrase: hint, property_id: after.property_id });
  }
}

/** Phrases the reader may use now. */
export async function activeWording(db) {
  const cfg = (await setting(db, 'statement_learning')) || {};
  const auto = Number(cfg.autoAcceptAfter) || 0;
  const rows = (await db.query("SELECT * FROM learned_wording WHERE status <> 'rejected' ORDER BY length(phrase) DESC")).rows;
  return rows.filter((r) => r.status === 'accepted' || (auto > 0 && r.times >= auto));
}

/** For the parser: category keywords first (longest phrase first), then property aliases. */
export function applyWording(rules, properties, wording) {
  const learned = wording.filter((w) => w.kind === 'category').map((w) => ({ match: w.phrase, category: w.category, capital_or_revenue: w.capital_or_revenue || undefined, learned: true }));
  const aliases = new Map();
  for (const w of wording.filter((x) => x.kind === 'property')) aliases.set(w.property_id, [...(aliases.get(w.property_id) || []), w.phrase]);
  return {
    rules: { ...rules, keywords: [...learned, ...(rules.keywords || [])] },
    properties: properties.map((p) => (aliases.has(p.id) ? { ...p, aliases: aliases.get(p.id) } : p)),
  };
}

export async function listWording(db) {
  const cfg = (await setting(db, 'statement_learning')) || {};
  const rows = (await db.query(
    'SELECT w.*, p.name AS property_name FROM learned_wording w LEFT JOIN properties p ON p.id = w.property_id ORDER BY w.status, w.last_seen DESC',
  )).rows;
  const auto = Number(cfg.autoAcceptAfter) || 0;
  return rows.map((r) => ({ ...r, active: r.status === 'accepted' || (r.status !== 'rejected' && auto > 0 && r.times >= auto) }));
}
