// Licensing and Article 4 areas: your own list (Settings › Portfolio > Licensing and Article 4),
// matched to a postcode. A rule's `match` holds one or more districts ("AB1"), sectors ("AB1 2")
// or full postcodes, split by commas. Councils draw these areas by ward, so `wards` can narrow the match.
// There is no national register, so the list is kept by hand from each council's website.
import { addMonths } from './rentalLaw.js';
import { ukToday } from './ukDate.js';

export const AREA_RULE_KINDS = [
  { value: 'selective_licensing', label: 'Selective licensing', tone: 'warning' },
  { value: 'additional_hmo', label: 'Additional HMO licensing', tone: 'warning' },
  { value: 'article4', label: 'Article 4 (no HMO conversion without planning)', tone: 'danger' },
  { value: 'other', label: 'Other local rule', tone: 'neutral' },
];
const LICENCES = ['selective_licensing', 'additional_hmo'];
export const isLicence = (kind) => LICENCES.includes(kind);

const norm = (s) => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();
const split = (s) => (Array.isArray(s) ? s : String(s || '').split(',')).map((x) => String(x).trim()).filter(Boolean);
const wardName = (s) => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').replace(/ ward$/, '').trim();
const today = () => ukToday();

function matches(postcode, match) {
  const pc = norm(postcode);
  if (!pc) return false;
  return split(match).map(norm).some((m) => (m.includes(' ') ? pc.startsWith(m) : pc.split(' ')[0] === m)); // district: AB1 must not match AB10
}

/** Does any area need the ward to answer for this postcode? Saves looking one up when it changes nothing. */
export const needsWard = (postcode, rules) => (Array.isArray(rules) ? rules : []).some((r) => r && split(r.wards).length && matches(postcode, r.match));

/**
 * Rules that apply to a postcode on a date (rules past their `until` date are left out).
 * An area with wards and no ward known is kept with `unsure`, so it is never quietly missed.
 */
export function areaFlags(postcode, rules = [], on = today(), ward = null) {
  return (Array.isArray(rules) ? rules : [])
    .filter((r) => r && matches(postcode, r.match) && (!r.until || r.until >= on))
    .filter((r) => !split(r.wards).length || !ward || split(r.wards).some((w) => wardName(w) === wardName(ward)))
    .map((r) => {
      const kind = AREA_RULE_KINDS.find((k) => k.value === r.kind);
      return { ...r, kindLabel: kind?.label || r.kind, tone: kind?.tone || 'neutral', ...(split(r.wards).length && !ward ? { unsure: true } : {}) };
    });
}

/** How many years a licence lasts there. The law allows five at most. */
export const licenceYears = (area) => (Number(area?.years) > 0 ? Number(area.years) : 5);
const gbp = (n) => `£${Number(n).toLocaleString('en-GB', { maximumFractionDigits: 2 })}`;
/** "£772 for up to 5 years" */
export function licencePrice(area, cost = null) {
  const fee = cost ?? area?.fee;
  const years = licenceYears(area);
  return `${fee == null || fee === '' ? 'Up to' : `${gbp(fee)} for up to`} ${years} year${years === 1 ? '' : 's'}`;
}

/**
 * When a licence granted on `granted` needs renewing: its full term, or the end of the council's scheme if that
 * comes first. Whether a licence outlives its scheme is for the council to say, so the earlier date is the safe one.
 */
export function licenceEnds(granted, area) {
  const full = addMonths(granted, Math.round(licenceYears(area) * 12));
  return area?.until && area.until > granted && area.until < full ? area.until : full;
}

/**
 * What a licence check costs. `perYear` spreads the fee over the time it really covers.
 * `payOn` is when the next fee falls due: now if there is no licence yet, or the renewal. It is null when the
 * scheme ends by then, because nobody knows yet whether there will be another.
 */
export function licenceCost(item, areas, on = today()) {
  const area = (Array.isArray(areas) ? areas : []).find((a) => a?.id && a.id === item.area_id);
  if (!area || item.status === 'not_needed') return null;
  const paid = item.cost ?? null;
  const fee = Number(paid ?? area.fee) || 0;
  const has = !['missing', 'requested'].includes(item.status);
  const held = has && item.next_due;
  const from = held && item.last_done ? item.last_done : on;
  const to = held && item.last_done ? item.next_due : licenceEnds(from, area);
  const years = Math.max((Date.parse(to) - Date.parse(from)) / (365.25 * 86400000), 1 / 12);
  const open = (day) => !area.until || area.until > day;
  return {
    area, fee, perYear: Math.round(fee / years),
    // What was paid last time may have had a discount, so a renewal goes by the council's fee.
    next: held ? Number(area.fee) || fee : fee,
    payOn: held ? (open(item.next_due) ? item.next_due : null) : !has && open(on) ? on : null,
  };
}
