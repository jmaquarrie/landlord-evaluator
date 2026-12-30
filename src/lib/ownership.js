// Ownership maths. Pure functions, no database: easy to test and to reuse in the browser.
//
// shares: rows from entity_shares { person_id, share, kind, effective_from, effective_to, form17_signed_on }
// entity: { kind, married_couple }

const within = (row, date) =>
  row.effective_from <= date && (!row.effective_to || row.effective_to >= date);

/** Shares in force on `date` (YYYY-MM-DD). */
export function sharesAt(shares, date) {
  return shares.filter((s) => within(s, date)).map((s) => ({ ...s, share: Number(s.share) }));
}

/** Checks the shares in force on `date` add up to 100%. Returns a list of problems. */
export function validateShares(shares, date) {
  const live = sharesAt(shares, date);
  if (live.length === 0) return [`No shares in force on ${date}`];
  const total = live.reduce((t, s) => t + s.share, 0);
  return Math.abs(total - 1) > 0.000001 ? [`Shares on ${date} add up to ${(total * 100).toFixed(2)}%, not 100%`] : [];
}

/**
 * How property income for this entity splits between people for income tax on `date`.
 * - Companies: income is the company's, not the shareholders' (returns []).
 * - Married couple holding jointly: 50/50 unless a Form 17 was signed on or before `date`,
 *   in which case the beneficial shares are used. (HMRC must receive Form 17 within 60 days
 *   of the declaration; it can't be backdated. The app records the signed date only.)
 * - Everyone else: beneficial shares.
 * Returns [{ person_id, share, basis }].
 */
export function incomeTaxSplit(entity, shares, date) {
  if (['ltd_company', 'llp'].includes(entity.kind)) {
    return entity.kind === 'llp'
      ? sharesAt(shares, date).map((s) => ({ person_id: s.person_id, share: s.share, basis: 'llp_members' }))
      : [];
  }
  const live = sharesAt(shares, date);
  if (entity.married_couple && live.length === 2) {
    const form17 = live.every((s) => s.form17_signed_on && s.form17_signed_on <= date);
    if (!form17) return live.map((s) => ({ person_id: s.person_id, share: 0.5, basis: 'married_50_50' }));
    return live.map((s) => ({ person_id: s.person_id, share: s.share, basis: 'form17' }));
  }
  return live.map((s) => ({ person_id: s.person_id, share: s.share, basis: 'beneficial' }));
}

/** Economic (look-through) share: what each person owns, companies included. */
export function lookThrough(shares, date) {
  return sharesAt(shares, date).map((s) => ({ person_id: s.person_id, share: s.share }));
}

/** Splits an amount by a split list; pennies left over from rounding go to the largest share. */
export function splitAmount(amount, split) {
  if (split.length === 0) return [];
  const pence = Math.round(amount * 100);
  const parts = split.map((s) => ({ ...s, pence: Math.floor(pence * s.share) }));
  const rest = pence - parts.reduce((t, p) => t + p.pence, 0);
  const biggest = parts.reduce((a, b) => (b.share > a.share ? b : a));
  biggest.pence += rest;
  return parts.map(({ pence: p, ...s }) => ({ ...s, amount: p / 100 }));
}
