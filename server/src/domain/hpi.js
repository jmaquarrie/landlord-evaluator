// Free HM Land Registry UK House Price Index client, DB caching, and property valuation estimate.
import { audit } from './audit.js';
import { forbidden } from './access.js';
import { badRequest, notFound } from './errors.js';
import { newId, today } from './ids.js';
import { setting } from './settings.js';
import { estimateHpiValue } from '../../../src/lib/finance/amortisation.js';

export const HPI_REGIONS = [
  { slug: 'united-kingdom', label: 'United Kingdom' },
  { slug: 'england', label: 'England' },
  { slug: 'scotland', label: 'Scotland' },
  { slug: 'wales', label: 'Wales' },
  { slug: 'northern-ireland', label: 'Northern Ireland' },
];

const NATION_REGION = {
  england: 'england',
  scotland: 'scotland',
  wales: 'wales',
  northern_ireland: 'northern-ireland',
  'northern-ireland': 'northern-ireland',
};

const cleanRegion = (raw) => {
  const s = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
  return s || 'united-kingdom';
};

/** Query HM Land Registry's free Linked Data UK HPI endpoint (no API key required). */
export async function fetchUkHpiSeries(region = 'united-kingdom', { fetchImpl = fetch } = {}) {
  const slug = cleanRegion(region);
  const url = `https://landregistry.data.gov.uk/data/ukhpi/region/${encodeURIComponent(slug)}.json?_pageSize=60&_sort=-refMonth`;
  try {
    const res = await fetchImpl(url, { headers: { accept: 'application/json' } });
    if (!res.ok) return { ok: false, error: `HM Land Registry UK HPI returned ${res.status}` };
    const json = await res.json();
    const rawItems = Array.isArray(json?.result?.items) ? json.result.items : [];
    const items = rawItems
      .map((item) => {
        const month = String(item.refMonth || '').slice(0, 7);
        const indexValue = Number(item.housePriceIndex ?? item.housePriceIndexSA ?? item.averagePriceIndex);
        const avgPrice = item.averagePrice != null ? Number(item.averagePrice) : null;
        if (!/^\d{4}-\d{2}$/.test(month) || !Number.isFinite(indexValue) || indexValue <= 0) return null;
        return { month, index_value: indexValue, average_price: Number.isFinite(avgPrice) ? avgPrice : null };
      })
      .filter(Boolean)
      .sort((a, b) => a.month.localeCompare(b.month));
    if (!items.length) return { ok: false, error: 'HM Land Registry UK HPI returned no usable monthly index points.' };
    return { ok: true, region: slug, items };
  } catch {
    return { ok: false, error: 'HM Land Registry UK HPI is currently unreachable.' };
  }
}

/** Return cached UK HPI series for a region, refreshing from HM Land Registry when stale or requested. */
export async function getRegionHpi(db, region = 'united-kingdom', { fetchImpl = fetch, refresh = false } = {}) {
  const cfg = { enabled: true, defaultRegion: 'united-kingdom', cacheHours: 168, ...((await setting(db, 'hpi')) || {}) };
  const slug = cleanRegion(region || cfg.defaultRegion);
  const cached = (await db.query(
    'SELECT region, month, index_value, average_price, fetched_at FROM hpi_indices WHERE region = $1 ORDER BY month ASC',
    [slug],
  )).rows.map((r) => ({
    month: r.month,
    index_value: Number(r.index_value),
    average_price: r.average_price != null ? Number(r.average_price) : null,
    fetched_at: r.fetched_at,
  }));

  const latestFetchMs = cached.length ? Math.max(...cached.map((r) => new Date(r.fetched_at).getTime())) : 0;
  const stale = !cached.length || Date.now() - latestFetchMs > Number(cfg.cacheHours || 168) * 3600 * 1000;

  if (!cfg.enabled) {
    return { region: slug, series: cached, ok: cached.length > 0, warning: cached.length ? null : 'UK HPI lookup is disabled in Settings.' };
  }
  if (!refresh && !stale) {
    return { region: slug, series: cached, ok: true, cached: true };
  }

  const fetched = await fetchUkHpiSeries(slug, { fetchImpl });
  if (!fetched.ok) {
    return { region: slug, series: cached, ok: cached.length > 0, warning: fetched.error, cached: cached.length > 0 };
  }

  for (const pt of fetched.items) {
    await db.query(
      `INSERT INTO hpi_indices (region, month, index_value, average_price, source, fetched_at)
       VALUES ($1, $2, $3, $4, 'hm_land_registry', now())
       ON CONFLICT (region, month) DO UPDATE SET
         index_value = EXCLUDED.index_value,
         average_price = EXCLUDED.average_price,
         fetched_at = now()`,
      [slug, pt.month, pt.index_value, pt.average_price],
    );
  }
  return { region: slug, series: fetched.items, ok: true, cached: false };
}

/** Build an HPI-indexed valuation estimate for one property, clearly marked as an estimate. */
export async function propertyHpiEstimate(db, propertyId, { region = null, refresh = false, fetchImpl = fetch, access } = {}) {
  const prop = (await db.query('SELECT * FROM properties WHERE id = $1', [propertyId])).rows[0];
  if (!prop) throw notFound('Property not found');
  if (access && !access.isOwner && !access.read.has(prop.entity_id)) throw forbidden();

  const anchorVal = (await db.query(
    `SELECT amount, valued_on, source FROM valuations
      WHERE property_id = $1 AND source <> 'index'
      ORDER BY valued_on DESC LIMIT 1`,
    [propertyId],
  )).rows[0];

  const anchorValue = anchorVal ? Number(anchorVal.amount) : (prop.purchase_price != null ? Number(prop.purchase_price) : null);
  const anchorDate = anchorVal ? anchorVal.valued_on : prop.acquired_on;
  const anchorSource = anchorVal ? anchorVal.source : (anchorValue != null ? 'purchase price' : null);

  const chosenRegion = cleanRegion(region || NATION_REGION[String(prop.nation || '').toLowerCase()] || 'united-kingdom');
  const hpi = await getRegionHpi(db, chosenRegion, { fetchImpl, refresh });
  const estimate = estimateHpiValue({
    baseValue: anchorValue,
    baseMonth: anchorDate,
    targetMonth: today(),
    series: hpi.series,
  });

  return {
    property_id: prop.id,
    region: chosenRegion,
    regions: HPI_REGIONS,
    source: 'HM Land Registry UK HPI',
    isEstimate: true,
    anchorValue,
    anchorDate,
    anchorSource,
    warning: hpi.warning || null,
    cached: Boolean(hpi.cached),
    series: hpi.series.slice(-24).map((p) => ({ month: p.month, index_value: p.index_value })),
    ...estimate,
  };
}

/** Save the current HPI estimate as a valuations row with source = 'index', audited. */
export async function saveHpiValuation(db, propertyId, { region = null, fetchImpl = fetch, actor = 'owner', access } = {}) {
  const prop = (await db.query('SELECT id, entity_id FROM properties WHERE id = $1', [propertyId])).rows[0];
  if (!prop) throw notFound('Property not found');
  if (access && !access.isOwner && !access.write.has(prop.entity_id)) throw forbidden();

  const est = await propertyHpiEstimate(db, propertyId, { region, fetchImpl, access });
  if (est.unavailable || !est.estimatedValue) throw badRequest(est.reason || 'No UK HPI estimate is available to save.');

  const id = newId();
  const valuedOn = `${est.latestMonthUsed}-01`;
  const notes = `Estimate from HM Land Registry UK HPI (${est.region}): ${est.anchorSource || 'anchor'} £${Math.round(est.anchorValue).toLocaleString('en-GB')} (${est.baseMonthUsed}) indexed by ${est.changePct >= 0 ? '+' : ''}${est.changePct}% to ${est.latestMonthUsed}.`;
  const { rows } = await db.query(
    `INSERT INTO valuations (id, property_id, valued_on, amount, source, notes)
     VALUES ($1, $2, $3, $4, 'index', $5) RETURNING *`,
    [id, propertyId, valuedOn, est.estimatedValue, notes],
  );
  await audit(db, { actor, action: 'create', recordType: 'valuations', recordId: id, after: rows[0] });
  return rows[0];
}
