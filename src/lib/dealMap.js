import { postcodeOf, pointValid } from './research.js';

// Return approximate postcode centres. Never send an address, notes, ownership
// or financial information to a map or geocoding service.
export async function mapLocations(deals, { fetchImpl = fetch, signal } = {}) {
  const known = new Map();
  const codes = new Set();
  for (const d of deals) {
    const pc = postcodeOf(d.postcode);
    if (!pc) continue;
    const point = d.research?.point;
    if (pointValid(point) && postcodeOf(point.postcode) === pc) known.set(pc, point);
    codes.add(pc);
  }
  const pending = [...codes].filter((pc) => !known.has(pc));
  let failed = false;
  for (let i = 0; i < pending.length; i += 100) {
    const postcodes = pending.slice(i, i + 100);
    try {
      const res = await fetchImpl('https://api.postcodes.io/postcodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postcodes }),
        credentials: 'omit',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
      });
      if (!res.ok) throw new Error('Postcode lookup failed');
      const { result } = await res.json();
      if (!Array.isArray(result)) throw new Error('Invalid postcode results');
      for (const r of result) {
        const pc = postcodeOf(r.query);
        const point = { lat: r.result?.latitude, lon: r.result?.longitude };
        if (postcodes.includes(pc) && pointValid(point)) known.set(pc, point);
      }
    } catch {
      if (signal?.aborted) break;
      failed = true;
    }
  }
  return { known, failed };
}

export function groupLocations(rows, positions) {
  const groups = new Map(),
    missing = [];
  for (const row of rows) {
    const point = positions.get(postcodeOf(row.deal.postcode));
    if (!pointValid(point)) {
      missing.push(row);
      continue;
    }
    const key = point.lat + ',' + point.lon;
    if (!groups.has(key)) groups.set(key, { key, point, rows: [] });
    groups.get(key).rows.push(row);
  }
  return { groups: [...groups.values()], missing };
}

// A fixed symbol for standard milestones and a stable label for custom stages.
const icons = {
  Lead: ['#1855a5', 'M12 5v14M5 12h14'],
  Viewed: ['#6b44ac', 'M2 12Q12 -1 22 12Q12 25 2 12ZM15 12a3 3 0 1 0 -6 0a3 3 0 1 0 6 0'],
  Offered: ['#a8500a', 'M3 4h10l8 8-9 9-9-9zM8 8h.1'],
  Accepted: ['#087861', 'M4 13l5 5L20 6'],
  Refurb: ['#ae3932', 'M4 20l9-9M7 7l4-4 10 10-4 4z'],
  Refinanced: ['#172d26', 'M18 6c-1-5-11-4-10 3l1 6-3 5h13M5 12h10'],
  Dropped: ['#5b6660', 'M5 5l14 14M19 5 5 19'],
};
export function stageIcon(stage) {
  if (Object.hasOwn(icons, stage)) return icons[stage];
  const label = String(stage || 'Lead').trim();
  const hue = Array.from(label).reduce((h, c) => (h * 31 + c.codePointAt(0)) % 360, 0);
  return ['hsl(' + hue + ' 58% 34%)', null, Array.from(label.toUpperCase())[0] || '?'];
}
