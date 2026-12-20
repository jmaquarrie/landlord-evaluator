// Free area data for a property or deal: EPC certificates from the government register, planning
// constraints from planning.data.gov.uk, and ONS private rents by area (imported from the ONS
// download). Lookups are cached in area_lookups for `cacheDays` (Settings > Rules: area_data).
//
// - EPC: the register's developer API (free; sign up at get-energy-performance-data.communities.gov.uk
//   and put the token in EPC_API_KEY). The older epc.opendatacommunities.org API also works with
//   EPC_LEGACY_EMAIL and EPC_LEGACY_KEY. Response fields differ between the two, so both are read.
// - Planning: no key. Coverage depends on councils publishing data, so "none found" means none recorded.
// - Location: postcodes.io (no key) for latitude, longitude and the local authority.
import { csvObjects, money, pickHeader, ukDate } from '../../../src/lib/csv.js';
import { postcodeSector } from '../../../src/lib/evidence.js';
import { audit } from './audit.js';
import { badRequest } from './errors.js';
import { newId, today } from './ids.js';
import { setting } from './settings.js';

const UA = 'NectarOS (self-hosted)';
const LEGACY = 'https://epc.opendatacommunities.org/api/v1/domestic/search';
const PLANNING = 'https://www.planning.data.gov.uk/entity.json';
const POSTCODES = 'https://api.postcodes.io/postcodes/';

export const normalisePostcode = (pc) => {
  const t = String(pc || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/.test(t) ? `${t.slice(0, -3)} ${t.slice(-3)}` : null;
};

/**
 * Parse a full postcode (FY3 7AA), sector (FY3 7), district/outcode (FY3), or area (FY).
 * Returns null if the input does not resemble a UK postcode or prefix.
 */
export function parsePostcodeQuery(input) {
  const raw = String(input || '').toUpperCase().trim().replace(/\s+/g, ' ');
  const compact = raw.replace(/[^A-Z0-9]/g, '');
  if (!compact) return null;
  const full = /^([A-Z]{1,2}\d[A-Z\d]?)(\d)([A-Z]{2})$/.exec(compact);
  if (full) {
    const area = /^[A-Z]{1,2}/.exec(full[1])[0];
    return {
      kind: 'full',
      normalized: `${full[1]} ${full[2]}${full[3]}`,
      sector: `${full[1]} ${full[2]}`,
      sectorDigit: full[2],
      outcode: full[1],
      area,
    };
  }
  const sectorSpaced = /^([A-Z]{1,2}\d[A-Z\d]?)\s+(\d)$/.exec(raw);
  const sectorCompact = /^([A-Z]{1,2}\d[A-Z\d]?)(\d)$/.exec(compact);
  const sec = sectorSpaced || sectorCompact;
  if (sec) {
    const area = /^[A-Z]{1,2}/.exec(sec[1])[0];
    return {
      kind: 'sector',
      normalized: `${sec[1]} ${sec[2]}`,
      sector: `${sec[1]} ${sec[2]}`,
      sectorDigit: sec[2],
      outcode: sec[1],
      area,
    };
  }
  const district = /^([A-Z]{1,2}\d[A-Z\d]?)$/.exec(compact);
  if (district) {
    const area = /^[A-Z]{1,2}/.exec(district[1])[0];
    return {
      kind: 'district',
      normalized: district[1],
      sector: null,
      sectorDigit: null,
      outcode: district[1],
      area,
    };
  }
  const areaMatch = /^([A-Z]{1,2})$/.exec(compact);
  if (areaMatch) {
    return {
      kind: 'area',
      normalized: areaMatch[1],
      sector: null,
      sectorDigit: null,
      outcode: null,
      area: areaMatch[1],
    };
  }
  return null;
}

export function matchesPostcodePrefix(postcode, parsed) {
  if (!parsed) return false;
  const compact = String(postcode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!compact) return false;
  if (parsed.kind === 'full') return compact === parsed.normalized.replace(/\s+/g, '');
  if (parsed.kind === 'sector') {
    return new RegExp(`^${parsed.outcode}${parsed.sectorDigit}(?:[A-Z]{0,2})?$`).test(compact);
  }
  if (parsed.kind === 'district') {
    return new RegExp(`^${parsed.outcode}(?:\\d[A-Z]{0,2})?$`).test(compact);
  }
  if (parsed.kind === 'area') {
    return new RegExp(`^${parsed.area}(?:\\d|$)`).test(compact);
  }
  return false;
}

async function cached(db, key, source, maxDays, load) {
  const row = (await db.query('SELECT data, fetched_at FROM area_lookups WHERE key = $1', [key])).rows[0];
  if (row && Date.now() - new Date(row.fetched_at).getTime() < maxDays * 86400000) return { ...row.data, cached: true };
  const data = await load();
  await db.query(
    `INSERT INTO area_lookups (key, source, data) VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, source = EXCLUDED.source, fetched_at = now()`,
    [key, source, JSON.stringify(data)],
  );
  return data;
}

// ---------------------------------------------------------------- EPC

const pick = (o, ...keys) => {
  for (const k of keys) if (o?.[k] !== undefined && o[k] !== null && o[k] !== '') return o[k];
  return null;
};
const addYears = (iso, n) => (iso ? `${Number(iso.slice(0, 4)) + n}${iso.slice(4, 10)}` : null);

/** One certificate from either API, in one shape. */
export function normaliseEpc(r) {
  const lodged = ukDate(String(pick(r, 'registrationDate', 'lodgementDate', 'lodgement-date', 'inspection-date', 'inspectionDate') || '').slice(0, 10));
  const address = pick(r, 'address')
    || [pick(r, 'addressLine1', 'address1'), pick(r, 'addressLine2', 'address2'), pick(r, 'addressLine3', 'address3'), pick(r, 'addressLine4')].filter(Boolean).join(', ')
    || null;
  const band = String(pick(r, 'currentEnergyEfficiencyBand', 'currentEnergyRating', 'current-energy-rating', 'energyRating', 'currentBand') || '').toUpperCase() || null;
  return {
    certificate: pick(r, 'certificateNumber', 'lmk-key', 'rrn', 'certificate-hash'),
    address: address ? [address, pick(r, 'postTown', 'posttown')].filter(Boolean).join(', ') : null,
    postcode: pick(r, 'postcode'),
    band: /^[A-G]$/.test(band) ? band : null,
    score: Number(pick(r, 'currentEnergyEfficiency', 'current-energy-efficiency', 'currentEnergyEfficiencyRating')) || null,
    potentialBand: String(pick(r, 'potentialEnergyEfficiencyBand', 'potential-energy-rating') || '').toUpperCase() || null,
    floorArea: Number(pick(r, 'totalFloorArea', 'total-floor-area')) || null,
    propertyType: pick(r, 'propertyType', 'property-type', 'builtForm', 'built-form'),
    lodged,
    expires: ukDate(String(pick(r, 'expiryDate', 'validUntil') || '').slice(0, 10)) || addYears(lodged, 10),
  };
}

export function epcConfigured(env = process.env) {
  return !!env.EPC_API_KEY || !!(env.EPC_LEGACY_EMAIL && env.EPC_LEGACY_KEY);
}

export async function epcByPostcode(db, postcode, { fetchImpl = fetch, env = process.env } = {}) {
  const pc = normalisePostcode(postcode);
  if (!pc) throw badRequest('That postcode does not look right');
  if (!epcConfigured(env)) return { configured: false, certificates: [] };
  const cfg = (await setting(db, 'area_data')) || {};
  return cached(db, `epc:${pc}`, 'epc', Number(cfg.cacheDays) || 30, async () => {
    let rows;
    if (env.EPC_API_KEY) {
      const base = String(cfg.epcApiUrl || 'https://api.get-energy-performance-data.communities.gov.uk').replace(/\/$/, '');
      const res = await fetchImpl(`${base}/api/domestic/search?${new URLSearchParams({ postcode: pc })}`, {
        headers: { authorization: `Bearer ${env.EPC_API_KEY}`, accept: 'application/json', 'user-agent': UA },
        signal: AbortSignal.timeout(15000),
      });
      if (res.status === 401 || res.status === 403) throw new Error('the EPC register refused the key (EPC_API_KEY)');
      if (res.status === 404) rows = [];
      else if (!res.ok) throw new Error(`the EPC register replied ${res.status}`);
      else {
        const body = await res.json();
        rows = Array.isArray(body) ? body : body.data || body.rows || body.results || body.certificates || [];
      }
    } else {
      const auth = Buffer.from(`${env.EPC_LEGACY_EMAIL}:${env.EPC_LEGACY_KEY}`).toString('base64');
      const res = await fetchImpl(`${LEGACY}?${new URLSearchParams({ postcode: pc, size: '100' })}`, {
        headers: { authorization: `Basic ${auth}`, accept: 'application/json', 'user-agent': UA },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok && res.status !== 404) throw new Error(`the EPC register replied ${res.status}`);
      const text = res.status === 404 ? '' : await res.text();
      rows = text ? JSON.parse(text).rows || [] : [];
    }
    const certificates = rows.map(normaliseEpc).filter((c) => c.certificate || c.address)
      .sort((a, b) => String(b.lodged || '').localeCompare(String(a.lodged || '')));
    return { configured: true, postcode: pc, certificates };
  });
}

const tokens = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);

/** The newest certificate whose address matches the property's (house number and street words). */
export function matchEpc(certificates, address) {
  const want = tokens(address);
  const number = want.find((t) => /^\d+[a-z]?$/.test(t));
  const words = want.filter((t) => !/^\d/.test(t) && t.length > 2);
  let best = null;
  for (const c of certificates) {
    const have = tokens(c.address);
    if (number && !have.includes(number)) continue;
    const score = words.filter((w) => have.includes(w)).length + (number ? 2 : 0);
    if (score > (best?.score ?? 0) || (score === best?.score && String(c.lodged) > String(best.c.lodged))) best = { c, score };
  }
  return best && best.score >= 2 ? best.c : null;
}

// ---------------------------------------------------------------- location and planning

export async function locate(db, postcode, { fetchImpl = fetch } = {}) {
  const pc = normalisePostcode(postcode);
  if (!pc) throw badRequest('That postcode does not look right');
  return cached(db, `pc:${pc}`, 'postcodes.io', 365, async () => {
    const res = await fetchImpl(`${POSTCODES}${encodeURIComponent(pc.replace(' ', ''))}`, { headers: { accept: 'application/json', 'user-agent': UA }, signal: AbortSignal.timeout(10000) });
    if (res.status === 404) return { postcode: pc, found: false };
    if (!res.ok) throw new Error(`postcodes.io replied ${res.status}`);
    const r = (await res.json()).result || {};
    return {
      postcode: pc, found: true, lat: r.latitude, lon: r.longitude,
      district: r.admin_district, districtCode: r.codes?.admin_district || null,
      ward: r.admin_ward, region: r.region, country: r.country,
    };
  });
}

const DATASET_LABELS = {
  'article-4-direction-area': 'Article 4 direction',
  'conservation-area': 'Conservation area',
  'listed-building-outline': 'Listed building',
  'listed-building': 'Listed building',
  'flood-risk-zone': 'Flood risk zone',
  'tree-preservation-zone': 'Tree preservation order',
};

export async function planningAt(db, { lat, lon }, { fetchImpl = fetch } = {}) {
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon))) throw badRequest('Need a location');
  const cfg = (await setting(db, 'area_data')) || {};
  const datasets = Array.isArray(cfg.planningDatasets) && cfg.planningDatasets.length ? cfg.planningDatasets : Object.keys(DATASET_LABELS);
  const key = `planning:${Number(lat).toFixed(5)},${Number(lon).toFixed(5)}:${datasets.join(',')}`;
  return cached(db, key, 'planning.data.gov.uk', Number(cfg.cacheDays) || 30, async () => {
    const q = new URLSearchParams({ latitude: String(lat), longitude: String(lon), limit: '100', exclude_field: 'geometry' });
    for (const d of datasets) q.append('dataset', d);
    const res = await fetchImpl(`${PLANNING}?${q}`, { headers: { accept: 'application/json', 'user-agent': UA }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`planning.data.gov.uk replied ${res.status}`);
    const body = await res.json();
    const list = (Array.isArray(body) ? body : body.entities || []).filter((e) => !e['end-date']);
    const constraints = list.map((e) => ({
      dataset: e.dataset,
      label: DATASET_LABELS[e.dataset] || e.dataset,
      name: e.name || e.reference || null,
      reference: e.reference || null,
      // Class L is the house (C3) to small HMO (C4) change of use.
      blocksHmo: e.dataset === 'article-4-direction-area' && /(^|[^0-9])3L|class l|c4|hmo/i.test(`${e['permitted-development-rights'] || ''} ${e.name || ''} ${e.description || ''}`),
      level: e['flood-risk-level'] || null,
    }));
    return { datasets, constraints };
  });
}

// ---------------------------------------------------------------- ONS rents

/**
 * ONS Price Index of Private Rents, saved from the ONS spreadsheet as CSV. Columns are found by name:
 * area (or local authority) name, area code, month/date, bedrooms (optional) and rent.
 */
export async function importOnsRents(db, text, { preview = true } = {}) {
  const { headers, rows } = csvObjects(text);
  const col = {
    name: pickHeader(headers, ['Area name', 'Local authority name', 'Region or country name', 'Area', 'Local authority']),
    code: pickHeader(headers, ['Area code', 'Local authority code', 'Code']),
    month: pickHeader(headers, ['Time period', 'Month', 'Date', 'Period']),
    beds: pickHeader(headers, ['Bedrooms', 'Number of bedrooms', 'Property type']),
    rent: pickHeader(headers, ['Rental price', 'Average rent', 'Mean rent', 'Rent', 'Price']),
  };
  if (!col.name || !col.month || !col.rent) throw badRequest('Need columns for the area name, the month and the rent', { headers });
  const parsed = [];
  const skipped = [];
  rows.forEach((r, i) => {
    const m = String(r[col.month] || '').trim();
    const month = ukDate(m) || (/^\d{4}-\d{2}$/.test(m) ? `${m}-01` : null) || monthWords(m);
    const rent = money(r[col.rent]);
    if (!r[col.name] || !month || !(rent > 0)) { skipped.push(i + 2); return; }
    const beds = col.beds ? String(r[col.beds] || '').trim().toLowerCase() || 'all' : 'all';
    parsed.push({ area_name: r[col.name].trim(), area_code: col.code ? r[col.code] || null : null, month: `${month.slice(0, 7)}-01`, bedrooms: bedsKey(beds), rent });
  });
  if (preview) return { columns: col, rows: parsed.slice(0, 20), count: parsed.length, skipped };
  let added = 0;
  for (const p of parsed) {
    const r = await db.query(
      `INSERT INTO area_rents (id, area_code, area_name, month, bedrooms, rent, source) VALUES ($1, $2, $3, $4, $5, $6, 'ONS')
       ON CONFLICT (area_name, month, bedrooms, source) DO UPDATE SET rent = EXCLUDED.rent, area_code = coalesce(EXCLUDED.area_code, area_rents.area_code)`,
      [newId(), p.area_code, p.area_name, p.month, p.bedrooms, p.rent],
    );
    added += r.rowCount || 0;
  }
  return { columns: col, count: parsed.length, saved: added, skipped };
}

function monthWords(s) {
  const m = /^([A-Za-z]{3})[a-z]*[\s-]+(\d{4})$/.exec(String(s).trim());
  if (!m) return null;
  const mo = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[1].toLowerCase()) + 1;
  return mo ? `${m[2]}-${String(mo).padStart(2, '0')}-01` : null;
}

function bedsKey(s) {
  if (/all|overall|^$/.test(s)) return 'all';
  if (/studio|^0/.test(s)) return '0';
  const word = { one: '1', two: '2', three: '3', four: '4', five: '5' }[/\b(one|two|three|four|five)\b/.exec(s)?.[1]];
  const n = /(\d)/.exec(s)?.[1] || word;
  if (!n) return s.slice(0, 20);
  return Number(n) >= 4 || /\+|more/.test(s) ? '4+' : n;
}

/** Latest ONS rent for an area (by code, else name) and a bedroom count, with the all-homes figure. */
export async function onsRent(db, { code = null, name = null, beds = null }) {
  if (!code && !name) return null;
  const key = beds == null ? null : Number(beds) >= 4 ? '4+' : String(Number(beds));
  const rows = (await db.query(
    `SELECT DISTINCT ON (bedrooms) area_name, area_code, month, bedrooms, rent FROM area_rents
      WHERE ${code ? 'area_code = $1' : 'lower(area_name) = lower($1)'} ORDER BY bedrooms, month DESC`,
    [code || name],
  )).rows.map((r) => ({ ...r, rent: Number(r.rent) }));
  if (!rows.length) return null;
  return { area: rows[0].area_name, all: rows.find((r) => r.bedrooms === 'all') || null, beds: key ? rows.find((r) => r.bedrooms === key) || null : null, byBeds: rows };
}

export async function onsAreas(db) {
  return (await db.query(
    'SELECT area_name, area_code, max(month) AS latest, count(*)::int AS rows FROM area_rents GROUP BY area_name, area_code ORDER BY area_name',
  )).rows;
}

// ---------------------------------------------------------------- everything for one place

export async function areaReport(db, { postcode, address = null, beds = null }, { fetchImpl = fetch, env = process.env } = {}) {
  const errors = [];
  const out = { postcode: normalisePostcode(postcode), checked_at: new Date().toISOString() };
  if (!out.postcode) throw badRequest('That postcode does not look right');
  try { out.location = await locate(db, out.postcode, { fetchImpl }); } catch (e) { errors.push({ source: 'postcodes.io', error: e.message }); }
  try {
    const epc = await epcByPostcode(db, out.postcode, { fetchImpl, env });
    out.epc = { configured: epc.configured, count: epc.certificates.length, match: address ? matchEpc(epc.certificates, address) : null, certificates: epc.certificates.slice(0, 30) };
  } catch (e) { errors.push({ source: 'EPC register', error: e.message }); }
  if (out.location?.found) {
    try { out.planning = await planningAt(db, out.location, { fetchImpl }); } catch (e) { errors.push({ source: 'planning.data.gov.uk', error: e.message }); }
    out.rents = await onsRent(db, { code: out.location.districtCode, beds }) || await onsRent(db, { name: out.location.district, beds });
  }
  out.errors = errors;
  return out;
}

// ---------------------------------------------------------------- public UK rent lookup (ONS / VOA)

const ONS_PIPR_PERIOD = '2026-10';
const ONS_PIPR_URL = 'https://www.ons.gov.uk/economy/inflationandpriceindices/bulletins/privaterentandhousepricesuk/november2026';

// Published ONS Price Index of Private Rents (Oct 2026) average monthly rents (£/month)
const ONS_REGION_RENTS = {
  London: 2350,
  'South East': 1448,
  'East of England': 1302,
  'South West': 1254,
  'West Midlands': 983,
  'North West': 979,
  'East Midlands': 928,
  'Yorkshire and The Humber': 872,
  'North East': 793,
};
const ONS_COUNTRY_RENTS = {
  England: 1472,
  Scotland: 1015,
  Wales: 849,
  'Northern Ireland': 876,
  UK: 1411,
};
// Published ONS PIPR (Oct 2026) UK averages by bedroom count and property type relative to UK overall (£1,411)
const ONS_BED_RATIO = {
  0: 950 / 1411,
  1: 1145 / 1411,
  2: 1293 / 1411,
  3: 1443 / 1411,
  4: 2097 / 1411,
};
const ONS_TYPE_RATIO = {
  detached: 1603 / 1411,
  'semi-detached': 1406 / 1411,
  terraced: 1399 / 1411,
  flat: 1377 / 1411,
  maisonette: 1377 / 1411,
  bungalow: 1406 / 1411,
};

async function locatePrefix(db, parsed, { fetchImpl = fetch } = {}) {
  if (parsed.kind === 'full') return locate(db, parsed.normalized, { fetchImpl });
  return cached(db, `pc-prefix:${parsed.kind}:${parsed.normalized}`, 'postcodes.io', 90, async () => {
    const districts = new Set();
    const districtCodes = new Set();
    const regions = new Set();
    const countries = new Set();
    let lat = null;
    let lon = null;

    if (parsed.outcode) {
      try {
        const res = await fetchImpl(`https://api.postcodes.io/outcodes/${encodeURIComponent(parsed.outcode)}`, {
          headers: { accept: 'application/json', 'user-agent': UA },
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) {
          const r = (await res.json()).result;
          if (r) {
            lat = r.latitude ?? lat;
            lon = r.longitude ?? lon;
            for (const d of Array.isArray(r.admin_district) ? r.admin_district : [r.admin_district]) {
              if (d) districts.add(d);
            }
            for (const c of Array.isArray(r.country) ? r.country : [r.country]) {
              if (c) countries.add(c);
            }
          }
        }
      } catch {
        // Fallback to postcode prefix search below
      }
    }

    try {
      const qVal = parsed.kind === 'sector' ? parsed.normalized : parsed.outcode || parsed.area;
      const res = await fetchImpl(`https://api.postcodes.io/postcodes?q=${encodeURIComponent(qVal)}&limit=25`, {
        headers: { accept: 'application/json', 'user-agent': UA },
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const list = (await res.json()).result;
        if (Array.isArray(list)) {
          const matched = list.filter((r) => matchesPostcodePrefix(r.postcode, parsed));
          const pool = matched.length ? matched : list;
          for (const r of pool) {
            if (lat == null && r.latitude != null) lat = r.latitude;
            if (lon == null && r.longitude != null) lon = r.longitude;
            if (r.admin_district) districts.add(r.admin_district);
            if (r.codes?.admin_district) districtCodes.add(r.codes.admin_district);
            if (r.region) regions.add(r.region);
            if (r.country) countries.add(r.country);
          }
        }
      }
    } catch {
      // Rely on outcode data if available
    }

    const found = districts.size > 0 || regions.size > 0 || countries.size > 0 || (lat != null && lon != null);
    return {
      postcode: parsed.normalized,
      found,
      lat,
      lon,
      district: [...districts][0] || null,
      districts: [...districts],
      districtCode: [...districtCodes][0] || null,
      districtCodes: [...districtCodes],
      region: [...regions][0] || null,
      regions: [...regions],
      country: [...countries][0] || null,
      countries: [...countries],
    };
  });
}

function medianOf(nums) {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
}

export async function rentLookup(db, { postcode, beds = null, propertyType = null }, { fetchImpl = fetch, actor = 'owner' } = {}) {
  const parsed = parsePostcodeQuery(postcode);
  if (!parsed) throw badRequest('Enter a UK postcode, sector (e.g. FY3 7), district (FY3), or area (FY)');
  const loc = await locatePrefix(db, parsed, { fetchImpl });

  const bedsInt = beds != null && beds !== '' && Number.isFinite(Number(beds)) ? Math.max(0, Math.round(Number(beds))) : null;
  const pt = propertyType ? String(propertyType).trim().toLowerCase() : null;

  // Aggregate existing saved rent comparables and portfolio properties matching this postcode/prefix
  const likePrefix = `${parsed.normalized.replace(/\s+/g, '')}%`;
  const compRows = (await db.query(
    `SELECT id, postcode, sector, beds, property_type, rent_monthly
       FROM rent_comparables
      WHERE upper(replace(coalesce(postcode, ''), ' ', '')) LIKE $1`,
    [likePrefix],
  )).rows.filter((r) => matchesPostcodePrefix(r.postcode, parsed) && (bedsInt === null || Number(r.beds) === bedsInt) && (!pt || String(r.property_type || '').toLowerCase() === pt));

  const propRows = (await db.query(
    `SELECT p.id, p.name, p.postcode, t.rent, t.rent_frequency
       FROM properties p
       LEFT JOIN tenancies t ON t.property_id = p.id AND t.status = 'current'
      WHERE upper(replace(coalesce(p.postcode, ''), ' ', '')) LIKE $1`,
    [likePrefix],
  )).rows.filter((r) => matchesPostcodePrefix(r.postcode, parsed));

  const compRents = compRows.map((r) => Number(r.rent_monthly)).filter((n) => n > 0).sort((a, b) => a - b);
  const propRents = propRows
    .map((r) => {
      const amt = Number(r.rent);
      if (!(amt > 0)) return 0;
      if (r.rent_frequency === 'weekly') return Math.round((amt * 52) / 12);
      if (r.rent_frequency === 'fortnightly') return Math.round((amt * 26) / 12);
      if (r.rent_frequency === 'annual' || r.rent_frequency === 'yearly') return Math.round(amt / 12);
      return Math.round(amt);
    })
    .filter((n) => n > 0);
  const uniquePropIds = new Set(propRows.map((r) => r.id));

  // Prefer imported ONS local authority dataset when available in area_rents
  let localOns = null;
  const candidateCodes = loc?.districtCodes?.length ? loc.districtCodes : loc?.districtCode ? [loc.districtCode] : [];
  const candidateDistricts = loc?.districts?.length ? loc.districts : loc?.district ? [loc.district] : [];
  const candidateRegions = loc?.regions?.length ? loc.regions : loc?.region ? [loc.region] : [];

  for (const code of candidateCodes) {
    localOns = await onsRent(db, { code, beds: bedsInt });
    if (localOns) break;
  }
  if (!localOns) {
    for (const name of candidateDistricts) {
      localOns = await onsRent(db, { name, beds: bedsInt });
      if (localOns) break;
    }
  }
  if (!localOns) {
    for (const name of candidateRegions) {
      localOns = await onsRent(db, { name, beds: bedsInt });
      if (localOns) break;
    }
  }

  let estimatedRent;
  let benchmarkSource;
  let period;
  let areaLabel;

  if (localOns?.beds?.rent || localOns?.all?.rent) {
    const picked = localOns.beds || localOns.all;
    const base = Number(picked.rent);
    const bedFactor = !localOns.beds && bedsInt != null ? (ONS_BED_RATIO[Math.min(4, bedsInt)] || 1) : 1;
    estimatedRent = Math.round(base * bedFactor);
    benchmarkSource = localOns.beds
      ? 'ONS local authority dataset (imported)'
      : 'ONS local authority dataset (scaled by ONS bedroom ratio)';
    period = String(picked.month || '').slice(0, 7) || ONS_PIPR_PERIOD;
    areaLabel = localOns.area;
  } else if (loc?.found) {
    const regionPool = candidateRegions
      .map((r) => ONS_REGION_RENTS[r])
      .filter((v) => Number.isFinite(v));
    const regionRent = regionPool.length
      ? regionPool.reduce((s, v) => s + v, 0) / regionPool.length
      : ONS_COUNTRY_RENTS[loc.country] ?? ONS_COUNTRY_RENTS.UK;
    const bedFactor = bedsInt != null ? (ONS_BED_RATIO[Math.min(4, bedsInt)] ?? 1) : 1;
    const typeFactor = pt && ONS_TYPE_RATIO[pt] ? (bedsInt != null ? 1 : ONS_TYPE_RATIO[pt]) : 1;
    estimatedRent = Math.round(regionRent * bedFactor * typeFactor);
    benchmarkSource = 'ONS/VOA Private Rental Market Statistics (Oct 2026 regional benchmark)';
    period = ONS_PIPR_PERIOD;
    areaLabel = candidateRegions.join(', ') || loc.country || 'UK';
  } else if (compRents.length || propRents.length) {
    const combined = [...compRents, ...propRents];
    estimatedRent = medianOf(combined);
    benchmarkSource = 'Aggregated saved comparables & portfolio rents';
    period = today().slice(0, 7);
    areaLabel = parsed.normalized;
  } else {
    throw badRequest('Postcode or area prefix not found on postcodes.io');
  }

  const sector = parsed.sector || parsed.normalized;
  const keyScope = loc?.districtCode || areaLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const key = `ons-voa:${parsed.kind}:${parsed.normalized.replace(/\s+/g, '')}:${keyScope}:${bedsInt ?? 'all'}:${pt || 'any'}`;
  const locSummary = [candidateDistricts.join(', ') || loc?.district, areaLabel].filter(Boolean).join(', ');
  const address = `ONS/VOA benchmark · ${locSummary || parsed.normalized}`;
  const notes = [
    `Public ONS/VOA benchmark estimate (${period}, not a live asking rent listing).`,
    `Query: ${parsed.normalized} (${parsed.kind}).`,
    loc?.found ? `Location: ${[candidateDistricts.join(', '), candidateRegions.join(', '), loc.country].filter(Boolean).join(', ')}.` : null,
    `Source: ${benchmarkSource}.`,
  ].filter(Boolean).join(' ');

  const { rows } = await db.query(
    `INSERT INTO rent_comparables (id, source, listing_key, url, address, postcode, sector, beds, property_type, rent_monthly, seen_on, let_agreed, notes)
     VALUES ($1, 'portal', $2, $3, $4, $5, $6, $7, $8, $9, $10, false, $11)
     ON CONFLICT (listing_key) DO UPDATE SET
       rent_monthly = EXCLUDED.rent_monthly,
       seen_on = EXCLUDED.seen_on,
       notes = EXCLUDED.notes,
       updated_at = now()
     RETURNING *`,
    [newId(), key, ONS_PIPR_URL, address.slice(0, 200), parsed.normalized, sector, bedsInt, pt, estimatedRent, today(), notes],
  );
  const savedComparable = rows[0];
  await audit(db, {
    actor,
    action: 'upsert',
    recordType: 'rent-comparables',
    recordId: savedComparable.id,
    after: { postcode: parsed.normalized, queryKind: parsed.kind, rent_monthly: estimatedRent, benchmark: true },
  });

  return {
    postcode: parsed.normalized,
    queryKind: parsed.kind,
    sector,
    location: {
      district: candidateDistricts.join(', ') || loc?.district || null,
      districts: candidateDistricts,
      districtCode: loc?.districtCode || null,
      region: candidateRegions.join(', ') || loc?.region || null,
      country: loc?.country || null,
    },
    beds: bedsInt,
    propertyType: pt,
    estimatedRent,
    estimate: true,
    benchmarkSource,
    period,
    referenceUrl: ONS_PIPR_URL,
    comparablesSummary: {
      count: compRents.length,
      median: medianOf(compRents),
      low: compRents[0] ?? null,
      high: compRents[compRents.length - 1] ?? null,
      matchingProperties: uniquePropIds.size,
      portfolioRentMedian: medianOf(propRents),
    },
    savedComparable,
  };
}
