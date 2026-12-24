// Free area data for a property or deal: EPC certificates from the government register, planning
// constraints from planning.data.gov.uk, and ONS private rents by area (imported from the ONS
// download). Lookups are cached in area_lookups for `cacheDays` (Settings > Rules: area_data).
//
// - EPC: the register's developer API (free; sign up at get-energy-performance-data.communities.gov.uk
//   and paste the token in Settings > Property data, or put it in EPC_API_KEY). The older epc.opendatacommunities.org API also works with
//   EPC_LEGACY_EMAIL and EPC_LEGACY_KEY. Response fields differ between the two, so both are read.
// - Planning: no key. Coverage depends on councils publishing data, so "none found" means none recorded.
// - Location: postcodes.io (no key) for latitude, longitude and the local authority.
import { csvObjects, money, pickHeader, ukDate } from '../../../src/lib/csv.js';
import { postcodeSector } from '../../../src/lib/evidence.js';
import { propertyKind } from '../../../src/lib/research.js';
import { audit } from './audit.js';
import { badRequest } from './errors.js';
import { newId, today } from './ids.js';
import { open, seal } from './secrets.js';
import { setting } from './settings.js';
import { monthlyRent } from './tenancies.js';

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

const EPC_SECRET = 'epc:key';
const SAMPLE_POSTCODE = 'SW1A 2AA'; // a public building, only used to try a key

/** The key to use and where it came from. One saved in Settings wins over the server's own. */
async function epcKey(db, env = process.env) {
  const row = (await db.query('SELECT value FROM app_secrets WHERE name = $1', [EPC_SECRET])).rows[0];
  if (row) {
    try {
      return { key: open(row.value), source: 'settings' };
    } catch {
      return { key: null, source: 'unreadable' }; // APP_SECRET changed since it was saved
    }
  }
  if (env.EPC_API_KEY) return { key: env.EPC_API_KEY, source: 'server' };
  if (env.EPC_LEGACY_EMAIL && env.EPC_LEGACY_KEY) return { key: null, source: 'legacy' };
  return { key: null, source: null };
}

/** { configured, source } and never the key itself. source: settings | server | legacy | unreadable | null */
export async function epcStatus(db, env = process.env) {
  const { source } = await epcKey(db, env);
  return { configured: ['settings', 'server', 'legacy'].includes(source), source };
}

async function searchEpc(db, key, pc, fetchImpl) {
  const cfg = (await setting(db, 'area_data')) || {};
  const base = String(cfg.epcApiUrl || 'https://api.get-energy-performance-data.communities.gov.uk').replace(/\/$/, '');
  const res = await fetchImpl(`${base}/api/domestic/search?${new URLSearchParams({ postcode: pc })}`, {
    headers: { authorization: `Bearer ${key}`, accept: 'application/json', 'user-agent': UA },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 401 || res.status === 403) throw new Error('the EPC register refused the key. Check it in Settings › Property data');
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`the EPC register replied ${res.status}`);
  const body = await res.json();
  return Array.isArray(body) ? body : body.data || body.rows || body.results || body.certificates || [];
}

/** Save the key from Settings, encrypted, or remove it with an empty one. The key never goes in the history. */
export async function saveEpcKey(db, key, { actor, env = process.env } = {}) {
  const value = String(key ?? '').trim();
  if (/\s/.test(value) || value.length > 4000) throw badRequest('That does not look like an EPC key. Paste the key on its own.');
  await db.transaction(async (tx) => {
    if (value) {
      await tx.query(`INSERT INTO app_secrets (name, value) VALUES ($1, $2)
        ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [EPC_SECRET, seal(value)]);
    } else await tx.query('DELETE FROM app_secrets WHERE name = $1', [EPC_SECRET]);
    await audit(tx, { actor, action: 'update', recordType: 'settings', recordId: 'epc_key', after: { saved: !!value } });
  });
  return epcStatus(db, env);
}

/** Try the key in use on the register: { ok, message }. */
export async function checkEpcKey(db, { fetchImpl = fetch, env = process.env } = {}) {
  const { key, source } = await epcKey(db, env);
  if (!key) return { ok: false, message: source === 'legacy' ? 'The older email and key on the server are in use. Add a key here to replace them.' : 'Add a key first.' };
  try {
    await searchEpc(db, key, SAMPLE_POSTCODE, fetchImpl);
    return { ok: true, message: 'The EPC register accepted the key.' };
  } catch (err) {
    const text = err?.message?.startsWith('the EPC register') ? err.message : 'the EPC register could not be reached from this server';
    return { ok: false, message: `${text[0].toUpperCase()}${text.slice(1)}.` };
  }
}

export async function epcByPostcode(db, postcode, { fetchImpl = fetch, env = process.env } = {}) {
  const pc = normalisePostcode(postcode);
  if (!pc) throw badRequest('That postcode does not look right');
  const { key, source } = await epcKey(db, env);
  if (!key && source !== 'legacy') return { configured: false, certificates: [] };
  const cfg = (await setting(db, 'area_data')) || {};
  return cached(db, `epc:${pc}`, 'epc', Number(cfg.cacheDays) || 30, async () => {
    let rows;
    if (key) {
      rows = await searchEpc(db, key, pc, fetchImpl);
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

/** What homes with this property's bedrooms let for, from the ONS file in Settings. Never a guess: `missing` says what is needed. */
export async function propertyRents(db, p, { fetchImpl = fetch } = {}) {
  const beds = p.beds == null ? null : Number(p.beds);
  const pc = normalisePostcode(p.postcode);
  if (!pc) return { beds, rents: null, missing: 'postcode' };
  if (!(await db.query('SELECT 1 FROM area_rents LIMIT 1')).rows.length) return { beds, rents: null, missing: 'file' };
  let place = p.area_data?.postcode === pc && p.area_data.location?.found ? p.area_data.location : null;
  if (!place) {
    try { place = await locate(db, pc, { fetchImpl }); } catch { return { beds, rents: null, missing: 'location' }; }
  }
  const rents = place.found ? await onsRent(db, { code: place.districtCode, beds }) || await onsRent(db, { name: place.district, beds }) : null;
  return { beds, district: place.district || null, rents, missing: !rents ? 'area' : beds == null ? 'beds' : !rents.beds ? 'size' : null };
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

/** The published average for the place, never a particular home: { estimatedRent, benchmarkSource, period, areaLabel }, or null. */
async function areaAverageRent(db, loc, bedsInt, pt) {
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

  if (localOns?.beds?.rent || localOns?.all?.rent) {
    const picked = localOns.beds || localOns.all;
    const base = Number(picked.rent);
    const bedFactor = !localOns.beds && bedsInt != null ? (ONS_BED_RATIO[Math.min(4, bedsInt)] || 1) : 1;
    const estimatedRent = Math.round(base * bedFactor);
    const benchmarkSource = localOns.beds
      ? 'ONS local authority dataset (imported)'
      : 'ONS local authority dataset (scaled by ONS bedroom ratio)';
    const period = String(picked.month || '').slice(0, 7) || ONS_PIPR_PERIOD;
    const areaLabel = localOns.area;
    return { estimatedRent, benchmarkSource, period, areaLabel };
  }
  if (loc?.found) {
    const regionPool = candidateRegions
      .map((r) => ONS_REGION_RENTS[r])
      .filter((v) => Number.isFinite(v));
    const regionRent = regionPool.length
      ? regionPool.reduce((s, v) => s + v, 0) / regionPool.length
      : ONS_COUNTRY_RENTS[loc.country] ?? ONS_COUNTRY_RENTS.UK;
    const bedFactor = bedsInt != null ? (ONS_BED_RATIO[Math.min(4, bedsInt)] ?? 1) : 1;
    const typeFactor = pt && ONS_TYPE_RATIO[pt] ? (bedsInt != null ? 1 : ONS_TYPE_RATIO[pt]) : 1;
    const estimatedRent = Math.round(regionRent * bedFactor * typeFactor);
    const benchmarkSource = 'ONS/VOA Private Rental Market Statistics (Oct 2026 regional benchmark)';
    const period = ONS_PIPR_PERIOD;
    const areaLabel = candidateRegions.join(', ') || loc.country || 'UK';
    return { estimatedRent, benchmarkSource, period, areaLabel };
  }
  return null;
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

  const candidateDistricts = loc?.districts?.length ? loc.districts : loc?.district ? [loc.district] : [];
  const candidateRegions = loc?.regions?.length ? loc.regions : loc?.region ? [loc.region] : [];
  let average = await areaAverageRent(db, loc, bedsInt, pt);
  if (!average && (compRents.length || propRents.length)) {
    average = {
      estimatedRent: medianOf([...compRents, ...propRents]),
      benchmarkSource: 'Aggregated saved comparables & portfolio rents',
      period: today().slice(0, 7),
      areaLabel: parsed.normalized,
    };
  }
  if (!average) throw badRequest('Postcode or area prefix not found on postcodes.io');
  const { estimatedRent, benchmarkSource, period, areaLabel } = average;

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

/**
 * What a home might let for, from homes nearby (F-469): saved asking rents and your own current tenancies with
 * the same number of bedrooms. Looks in the postcode sector first, then the wider district, and at the same type
 * of home first. With too few homes there is no middle rent, only the published average, which is marked as one.
 * Reads only: nothing is saved.
 */
export async function rentAnalysis(db, { postcode, beds, propertyType = null, excludePropertyId = null }, { fetchImpl = fetch, on = today() } = {}) {
  const pc = normalisePostcode(postcode);
  if (!pc) throw badRequest('Add a full postcode to the deal first');
  if (!Number.isInteger(beds) || beds < 0 || beds > 20) throw badRequest('Enter the number of bedrooms first');
  const kind = propertyKind(propertyType);
  const cfg = (await setting(db, 'listing_intake')) || {};
  const need = Number(cfg.minRentComps) || 3;
  const months = Number(cfg.rentCompMonths) || 12;
  const since = new Date(Date.parse(`${on}T00:00:00Z`) - months * 30.44 * 86400000).toISOString().slice(0, 10);
  const sector = postcodeSector(pc);
  const district = pc.split(' ')[0];

  // Saved rents are often typed in with part of a postcode ("AA1" or "AA1 1"), so the area comes from what
  // was typed, not only from the sector stored with full postcodes. Rents that can't be counted are still
  // returned with the reason, or a rent someone has just added would seem to have vanished (F-502).
  const saved = (await db.query(
    `SELECT id, url, address, postcode, sector, beds, property_type, rent_monthly, seen_on::text AS seen_on, let_agreed,
            COALESCE(listing_key, '') LIKE 'ons-voa:%' AS average FROM rent_comparables
      WHERE rent_monthly > 0 AND (replace(upper(postcode), ' ', '') LIKE $1 OR upper(sector) LIKE $1 OR (coalesce(postcode, '') = '' AND upper(address) LIKE $2))
      ORDER BY seen_on DESC, id`, [`${district}%`, `%${district}%`])).rows
    .map((r) => ({ ...r, ...rentArea(r, district) })).filter((r) => r.district === district);
  const whyNot = (r) => (r.average ? 'Area average, not a home'
    : r.beds === null ? 'No bedrooms entered'
      : r.beds !== beds ? `${r.beds} bedroom${r.beds === 1 ? '' : 's'}`
        : r.seen_on < since ? `Seen over ${months} months ago` : null);
  const listed = saved.map((r) => ({
    id: r.id, from: r.average ? 'average' : 'advert', let_agreed: r.let_agreed, url: r.url, address: r.address, postcode: r.postcode, sector: r.sector,
    type: propertyKind(r.property_type), rent: Number(r.rent_monthly), on: r.seen_on, why: whyNot(r),
  }));
  const adverts = listed.filter((r) => !r.why);
  const left = listed.filter((r) => r.why);
  const own = (await db.query(
    `SELECT p.id, p.name, p.postcode, p.property_type, t.rent, t.rent_frequency, t.start_on FROM properties p JOIN tenancies t ON t.property_id = p.id
      WHERE p.status <> 'sold' AND p.beds = $1 AND t.rent > 0 AND t.status <> 'ended' AND (t.start_on <= $2 OR (t.start_on IS NULL AND t.status <> 'upcoming'))
        AND (t.ended_on IS NULL OR t.ended_on >= $2) AND p.id IS DISTINCT FROM $3 ORDER BY p.name`, [beds, on, excludePropertyId])).rows
    .map((r) => ({ id: r.id, from: 'own', address: r.name, postcode: normalisePostcode(r.postcode), type: propertyKind(r.property_type), rent: Math.round(monthlyRent(r)), on: r.start_on }))
    .filter((r) => r.postcode?.split(' ')[0] === district)
    .map((r) => ({ ...r, sector: postcodeSector(r.postcode) }));
  const homes = [...adverts, ...own];

  const near = homes.filter((h) => h.sector === sector);
  const alike = (list) => (kind ? list.filter((h) => h.type === kind) : []);
  const pools = [
    { area: sector, sameType: true, list: alike(near) }, { area: sector, sameType: false, list: near },
    { area: district, sameType: true, list: alike(homes) }, { area: district, sameType: false, list: homes },
  ];
  const pool = pools.find((p) => p.list.length >= need);
  const used = new Set(pool?.list);
  const rents = (pool?.list || []).map((h) => h.rent);
  const loc = await locate(db, pc, { fetchImpl }).catch(() => null);
  const average = await areaAverageRent(db, loc, beds, null);
  return {
    postcode: pc, beds, propertyType: kind, need, months, on,
    basis: pool ? { area: pool.area, sameType: pool.sameType, wider: pool.area === district } : null,
    count: rents.length, middle: medianOf(rents), low: rents.length ? Math.min(...rents) : null, high: rents.length ? Math.max(...rents) : null,
    // One or two homes are too few for a fair figure, but they are what there is: offered, and marked as such.
    guide: !pool && homes.length ? { count: homes.length, middle: medianOf(homes.map((h) => h.rent)) } : null,
    average: average && { rent: average.estimatedRent, area: average.areaLabel, period: average.period, source: average.benchmarkSource },
    homes: homes.map((h) => ({ ...h, used: used.has(h) })).sort((x, y) => y.used - x.used || String(y.on || '').localeCompare(String(x.on || ''))).slice(0, 60),
    found: homes.length,
    // The nearest reasons first: a missing bedroom count can be put right, another size of home can't.
    left: left.sort((x, y) => (x.why === 'No bedrooms entered' ? 0 : 1) - (y.why === 'No bedrooms entered' ? 0 : 1)).slice(0, 30),
    leftOut: left.length,
  };
}

/** Where a saved rent is: its district, and its sector when enough was typed to know it. */
function rentArea(r, district) {
  // "AB12" is a district, or sector 2 of AB1 typed without its space. The district asked about wins.
  if (String(r.postcode || '').replace(/\s/g, '').toUpperCase() === district) return { district, sector: null };
  const p = parsePostcodeQuery(r.postcode) || parsePostcodeQuery(r.sector) || parsePostcodeQuery(String(r.address || '').toUpperCase().match(/\b[A-Z]{1,2}\d[A-Z\d]?(?: ?\d[A-Z]{2})?(?=\W*$)/)?.[0]);
  return { district: p?.outcode || null, sector: r.sector || p?.sector || null };
}
