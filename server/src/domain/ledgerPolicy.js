// Shared read policy. Keep imports of provider sync and the AI tool graph out of financial reports.
/** Is this line income? FreeAgent's category decides; without one, money in is income. */
export const isIncome = (l) => (l.flow ? l.flow === 'income' : Number(l.amount) >= 0);

// Signed rent postings include refunds. A linked rent schedule is not a second receipt.
export const isRentPosting = l => l.capital_or_revenue !== 'capital' && isIncome(l)
  && (l.rent_category ?? /\brent(?:al|s)?\b/i.test(l.category || ''));

/** Money borrowed or paid back. FreeAgent has it beside what was spent on a property, but it is not spending. */
export const isBorrowing = (l) => /\b(loan|mortgage)s?\b/i.test(l.category || '');

/** Entities whose money comes from FreeAgent: their hand-made ledger lines are left out of reports. */
export async function booksEntities(db) {
  return new Set((await db.query('SELECT entity_id FROM freeagent_connections')).rows.map((r) => r.entity_id));
}

/** Keep FreeAgent lines for connected entities and all lines for the rest. */
export function booksLines(lines, connected) {
  return lines.filter((l) => !connected.has(l.entity_id) || l.source === 'freeagent');
}

/** The same rule as SQL, for queries that add up money in the database. */
export function booksWhere(alias) {
  return `(${alias}.source = 'freeagent' OR ${alias}.entity_id NOT IN (SELECT entity_id FROM freeagent_connections))`;
}

// Both Today and its drill-down must select precisely the same postings.
export const performanceLine = (line, metric) => metric === 'rent'
  ? line.source === 'freeagent' && isRentPosting(line)
  : metric === 'profit' && line.capital_or_revenue !== 'capital';
