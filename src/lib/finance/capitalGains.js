// Tax on selling a home you own yourself, with Private Residence Relief for the time it was your own home.
// The base cost stays at what you paid: HMRC takes no notice of the value on the day it was first let. Instead the
// whole gain is spread evenly over the time you owned it. The time each owner lived there, and the last few months
// of ownership (9 since April 2020), are exempt. Sources: gov.uk/tax-sell-home/let-out-part-of-home, HMRC helpsheet HS283.
// Left out: other absences that can count, letting relief for a lodger, disability and transfers between owners.
import { addMonths } from '../rentalLaw.js';

const DAY = 86400000;
const at = (iso) => Date.parse(`${iso}T00:00:00Z`);
const num = (v) => Number(v) || 0;
const BASIC_UP_TO = 50270; // income that still leaves some of the basic rate band

/** The part of the gain (0 to 1) that is exempt for someone who lived there for `stays` ([{ from, to }], `to` empty while still there). */
export function exemptShare({ ownedFrom, soldOn, stays = [], finalMonths = 9 }) {
  if (!ownedFrom || !(soldOn > ownedFrom)) return 0;
  const [start, end] = [at(ownedFrom), at(soldOn)];
  const clip = (from, to) => [Math.max(start, from), Math.min(end, to)];
  const lived = stays.map((s) => clip(at(s.from), s.to ? at(s.to) : end)).filter(([a, b]) => b > a);
  if (!lived.length) return 0; // the final months only count for somewhere that was your home
  const spans = [...lived, clip(at(addMonths(soldOn, -finalMonths)), end)].sort((a, b) => a[0] - b[0]);
  let covered = 0; let reached = start;
  for (const [a, b] of spans) { covered += Math.max(0, b - Math.max(a, reached)); reached = Math.max(reached, b); }
  return Math.min(1, Math.round(covered / DAY) / Math.round((end - start) / DAY));
}

/** The exempt part for each owner. `residence` is { ownedFrom, finalMonths, owners: [{ person_id, share, stays }] }. */
export const ownersExempt = (residence, soldOn) => (residence?.owners || []).map((o) => ({
  person_id: o.person_id, share: o.share, exempt: exemptShare({ ownedFrom: residence.ownedFrom, finalMonths: residence.finalMonths, soldOn, stays: o.stays }),
}));

/** The exempt part of the whole gain, all owners together (0 to 1). */
export const gainExempt = (residence, soldOn) => ownersExempt(residence, soldOn).reduce((t, o) => t + o.share * o.exempt, 0);

/**
 * Capital gains tax for the people who own it. `owners` are [{ person_id, share, otherIncome }], `cfg` is the
 * `sell_vs_hold` setting. Returns the tax, and how much of the gain was exempt.
 */
export function personalGainsTax(gain, owners, cfg, residence, soldOn) {
  if (!(gain > 0)) return { tax: 0, exempt: 0 };
  const rows = ownersExempt(residence, soldOn);
  return owners.reduce((t, o) => {
    const mine = gain * o.share;
    const exempt = mine * (rows.find((r) => r.person_id === o.person_id)?.exempt || 0);
    const taxable = Math.max(0, mine - exempt - num(cfg.cgtAllowanceGbp));
    const atBasic = Math.min(taxable, Math.max(0, BASIC_UP_TO - num(o.otherIncome)));
    return { tax: t.tax + (atBasic * num(cfg.cgtBasicPercent) + (taxable - atBasic) * num(cfg.cgtHigherPercent)) / 100, exempt: t.exempt + exempt };
  }, { tax: 0, exempt: 0 });
}
