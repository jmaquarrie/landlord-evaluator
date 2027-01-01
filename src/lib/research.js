// Shared, deterministic rules. The model finds potential listings. NectarOS
// decides whether each one qualifies, including when a source omits a field.
import { isValidPostcode } from './data/postcodes.js';

export const filters = [
  { key: 'distance', label: 'Distance from postcode', unit: 'miles' },
  { key: 'askingPrice', label: 'Asking price', unit: '£' },
  { key: 'propertyType', label: 'Property type', choices: true },
  { key: 'beds', label: 'Bedrooms' },
  { key: 'baths', label: 'Bathrooms' },
  { key: 'daysOnMarket', label: 'Time on market', unit: 'days' },
  { key: 'epc', label: 'EPC rating', choices: true },
];

export function postcodeOf(value) {
  if (typeof value !== 'string' || !isValidPostcode(value)) return null;
  const pc = value.toUpperCase().replace(/\s+/g, '');
  return pc.slice(0, -3) + ' ' + pc.slice(-3);
}

export function propertyKind(value) {
  if (typeof value !== 'string') return null;
  const v = value.toLowerCase().replace(/[–—]/g, '-').trim().replace(/\s+/g, ' ');
  if (!v || /^(unknown|not (?:known|given|listed|stated|specified|available)|n\/?a|unspecified|tbc|-)$/.test(v))
    return null;
  if (/\b(?:static )?caravan\b/.test(v)) return 'caravan';
  if (/\bbungalow\b/.test(v)) return 'bungalow';
  if (/\bsemi[- ]?detached\b/.test(v) || v === 'semi') return 'semi-detached';
  if (/\bdetached\b/.test(v)) return 'detached';
  if (/\bterrac(?:e|ed)\b/.test(v)) return 'terraced';
  if (/\bstudio\b/.test(v)) return 'studio';
  if (/\bmaisonette\b/.test(v)) return 'maisonette';
  if (/\b(flat|apartment)\b/.test(v)) return 'flat';
  return v.slice(0, 60);
}

export function pointValid(p) {
  return Number.isFinite(p?.lat) && Number.isFinite(p?.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
}

export function distanceMiles(a, b) {
  if (!pointValid(a) || !pointValid(b)) return null;
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return (6371.0088 / 1.609344) * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}

/**
 * How long a listing has been up, in days: from the day it was listed, or the days the site gave when it was last
 * read, or else since research first found it, when `atLeast` is true.
 */
export function listingAge(listing, found, on) {
  const since = (at) => { const day = at && new Date(at).toISOString().slice(0, 10); return day && day <= on ? Math.round((Date.parse(on) - Date.parse(day)) / 86400000) : 0; };
  const listed = marketAge(listing.listedOn, on);
  if (listed != null) return { days: listed, atLeast: false };
  if (listing.daysOnMarket != null) return { days: Number(listing.daysOnMarket) + since(found.last), atLeast: false };
  return found.first ? { days: since(found.first), atLeast: true } : null;
}

/** "Listed today", "Listed 12 days ago" or, when the site never said, "Listed over 12 days ago". */
export function listingAgeLabel(age) {
  if (!age) return 'Listing date unknown';
  if (!age.days) return age.atLeast ? 'Found today' : 'Listed today';
  return `Listed ${age.atLeast ? 'over ' : ''}${age.days} ${age.days === 1 ? 'day' : 'days'} ago`;
}

export function marketAge(date, on) {
  if (
    typeof date !== 'string' ||
    !/^\d{4}-\d\d-\d\d$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date ||
    date > on
  )
    return null;
  return Math.round((Date.parse(on) - Date.parse(date)) / 86400000);
}

export function evaluateListing(rules, listing) {
  const failed = [],
    missing = [],
    ignored = [];
  for (const { key, choices } of filters) {
    const rule = rules[key];
    if (!rule || (choices ? !rule.values?.length : rule.min == null && rule.max == null)) continue;
    const v = listing[key];
    if (v == null || v === '' || (!choices && !Number.isFinite(v))) {
      (rule.allowMissing ? ignored : missing).push(key);
    } else if (
      choices ? !rule.values.includes(v) : (rule.min != null && v < rule.min) || (rule.max != null && v > rule.max)
    ) {
      failed.push(key);
    }
  }
  return { ok: failed.length === 0 && missing.length === 0, failed, missing, ignored };
}

export const filterName = (key) => filters.find((f) => f.key === key)?.label || key;

export function summariseRules(rules) {
  return filters.flatMap(({ key, label, unit, choices }) => {
    const rule = rules[key];
    if (!rule) return [];
    if (choices) return rule.values?.length ? [label + ' · ' + rule.values.join(', ')] : [];
    if (rule.min == null && rule.max == null) return [];
    const num = (n) => (unit === '£' ? '£' : '') + Number(n).toLocaleString('en-GB', { maximumFractionDigits: 3 });
    const range =
      rule.min == null
        ? '≤ ' + num(rule.max)
        : rule.max == null
          ? '≥ ' + num(rule.min)
          : rule.min === rule.max
            ? num(rule.min)
            : num(rule.min) + '–' + num(rule.max);
    return [label + ' ' + range + (unit && unit !== '£' ? ' ' + unit : '')];
  });
}

// A longer limit is opt-in, only for sites that timed out on the preceding attempt.
export function retryMinutes(site, savedLimit) {
  const timeout = site.diagnostic?.phase === 'timeout' || site.diagnostic?.name === 'TimeoutError';
  return timeout ? Math.min(30, (savedLimit || 3) * 2) : savedLimit;
}

export function filterSummary(site) {
  return Object.entries(site.reasons || {}).map(([key, count]) => {
    const base = key.split(':').at(-1);
    const label = base === 'excludedPostcode' ? 'Excluded postcode' : filterName(base);
    return (key.startsWith('missing:') ? 'Missing ' : '') + label + ' · ' + count;
  }).join(' / ');
}
