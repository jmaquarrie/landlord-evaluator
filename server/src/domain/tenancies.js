// Tenancy helpers shared by statements, Today and the property page.
const PER_MONTH = { weekly: 52 / 12, four_weekly: 13 / 12, monthly: 1, quarterly: 1 / 3, annual: 1 / 12 };

/** Rent as a monthly amount, whatever the frequency. */
export function monthlyRent(t) {
  if (t?.rent === null || t?.rent === undefined) return null;
  return Math.round(Number(t.rent) * (PER_MONTH[t.rent_frequency] ?? 1) * 100) / 100;
}

/** Tenancies live on `date`: started, not ended. */
export function liveOn(tenancies, date) {
  return tenancies.filter((t) => t.status !== 'ended' && (!t.start_on || t.start_on <= date) && (!t.ended_on || t.ended_on >= date));
}

const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/**
 * Rent on a statement vs what the tenancies say. Only for statements covering about a month.
 * rentByProperty: { property_id: amount received }. agentPropertyIds: properties this agent manages
 * (so a property with no rent line at all is noticed).
 */
export function rentChecks({ statement, rentByProperty, tenancies, propertyNames, agentPropertyIds = [], toleranceGbp = 1 }) {
  const problems = [];
  if (!statement.period_start || !statement.period_end) return problems;
  const span = days(statement.period_start, statement.period_end);
  if (span < 25 || span > 35) return problems;
  const ids = new Set([...Object.keys(rentByProperty), ...agentPropertyIds]);
  for (const id of ids) {
    const live = liveOn(tenancies.filter((t) => t.property_id === id), statement.period_end);
    if (!live.length) continue;
    const expected = live.reduce((s, t) => s + (monthlyRent(t) || 0), 0);
    if (!expected) continue;
    const got = rentByProperty[id] || 0;
    const weekly = live.some((t) => ['weekly', 'four_weekly'].includes(t.rent_frequency));
    const slack = weekly ? Math.max(toleranceGbp, expected * 0.15) : toleranceGbp;
    if (got === 0) {
      problems.push({ level: 'warning', code: 'rent_missing', property_id: id, message: `${propertyNames[id] || 'A property'}: no rent on this statement, but the tenancy says £${expected.toFixed(2)} a month. Arrears?` });
    } else if (got < expected - slack) {
      problems.push({ level: 'warning', code: 'rent_short', property_id: id, message: `${propertyNames[id] || 'A property'}: rent received £${got.toFixed(2)}, tenancy says £${expected.toFixed(2)} a month.` });
    }
  }
  return problems;
}
