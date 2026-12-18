import { detectSignals } from '../../../src/lib/signals.js';
import { audit } from './audit.js';
import { badRequest, conflict, notFound } from './errors.js';
import { newId } from './ids.js';
import { addressKey, listingKey } from './researchRules.js';
import { createRecord } from './records.js';

// Only compare strong identifiers. The same street name is not enough.
async function dealLookup(db) {
  const index = new Map();
  const { rows } = await db.query(`SELECT id,listing_key,data->>'url' AS url,data->>'listingUrl' AS listing_url,
    data->>'address' AS address,data->>'postcode' AS postcode FROM deals WHERE data->>'sample' IS DISTINCT FROM 'true'`);
  for (const d of rows)
    for (const k of [d.listing_key, listingKey(d.listing_url), listingKey(d.url), addressKey(d)])
      if (k) index.set(k, d.id);
  return (keys, address) => [...keys, address].map((k) => index.get(k)).find(Boolean);
}

export async function storeMatches(tx, job, matches, actor, at) {
  if (!matches.length) return;
  // Serialise just the short persistence step. Network work happens outside.
  await tx.query('LOCK TABLE deal_candidates IN SHARE ROW EXCLUSIVE MODE');
  const existing = await dealLookup(tx);
  for (const { listing, site, ignored, report } of matches) {
    const key = listingKey(listing.url);
    const address = addressKey(listing);
    if (existing([key], address)) {
      report.inPipeline++;
      continue;
    }
    const before = (
      await tx.query(
        `SELECT * FROM deal_candidates WHERE $1=ANY(listing_keys) OR address_key=$2
      ORDER BY first_seen_at LIMIT 1 FOR UPDATE`,
        [key, address],
      )
    ).rows[0];
    if (before && ['dismissed', 'converted'].includes(before.status)) {
      report.reviewed++;
      continue;
    }
    const match = {
      searchId: job.id,
      name: job.config.name,
      postcode: job.config.postcode,
      version: job.version,
      site,
      url: listing.url,
      at,
      ignored,
      rules: job.config.rules,
      distance: listing.distance,
      distanceSource: listing.distanceSource,
      distanceText: listing.distanceText,
      radius: job.config.rules.distance.max,
    };
    const linked = { ...before?.matches, [job.id]: match };
    const keys = [...new Set([...(before?.listing_keys || []), key])];
    const history = [...(before?.price_history || [])];
    const was = before?.listing.askingPrice;
    if (was && listing.askingPrice && was !== listing.askingPrice)
      history.push({ on: at.slice(0, 10), was, price: listing.askingPrice });
    const id = before?.id || newId();
    await tx.query(
      `INSERT INTO deal_candidates (id,listing_keys,address_key,listing,matches,price_history,first_seen_at,last_seen_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$7) ON CONFLICT(id) DO UPDATE SET listing_keys=EXCLUDED.listing_keys,
      address_key=COALESCE(deal_candidates.address_key,EXCLUDED.address_key), listing=EXCLUDED.listing,
      matches=EXCLUDED.matches,price_history=EXCLUDED.price_history,last_seen_at=EXCLUDED.last_seen_at,updated_at=now()`,
      [id, keys, address, JSON.stringify(listing), JSON.stringify(linked), JSON.stringify(history.slice(-30)), at],
    );
    await audit(tx, {
      actor,
      action: before ? 'refresh' : 'discover',
      recordType: 'deal_candidates',
      recordId: id,
      before: before ? { price: was } : null,
      after: { match, price: listing.askingPrice },
    });
    if (before) report.repeated++;
    else report.added++;
  }
}

export async function researchSummary(db) {
  const counts = (
    await db.query(`SELECT count(*) FILTER (WHERE status='new')::int AS "newCount",
    count(*) FILTER (WHERE status='shortlisted')::int AS shortlisted FROM deal_candidates`)
  ).rows[0];
  const jobs = (
    await db.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE enabled)::int AS scheduled,
    count(*) FILTER (WHERE running_id IS NOT NULL)::int AS running,
    count(*) FILTER (WHERE (SELECT status FROM deal_search_runs r WHERE r.search_id=j.id AND r.version=j.version
      ORDER BY started_at DESC LIMIT 1) IN ('failed','partial'))::int AS attention
    FROM deal_searches j WHERE NOT archived`)
  ).rows[0];
  return { ...counts, ...jobs };
}

export async function inbox(db, { status = 'new', search, offset = '0', item } = {}) {
  if (!['new', 'shortlisted', 'dismissed', 'converted'].includes(status)) throw badRequest('Check the inbox status.');
  if (!/^\d{1,7}$/.test(offset)) throw badRequest('Check the inbox page.');
  const { rows } = await db.query(
    `SELECT id,listing,matches,status,deal_id,price_history,first_seen_at,last_seen_at,updated_at
    FROM deal_candidates WHERE (CASE WHEN $4::text IS NULL THEN status=$1 AND ($2::text IS NULL OR matches ? $2) ELSE id=$4 END)
    ORDER BY first_seen_at DESC,id LIMIT 40 OFFSET $3`,
    [status, search || null, Number(offset), item || null],
  );
  const counts = (
    await db.query(
      'SELECT status,count(*)::int AS n FROM deal_candidates WHERE ($1::text IS NULL OR matches ? $1) GROUP BY status',
      [search || null],
    )
  ).rows;
  return { items: rows, counts: Object.fromEntries(counts.map((r) => [r.status, r.n])) };
}

// A deliberate owner action turns a candidate into a normal Lead. Never modify a
// deal that arrived via the extension, another tab or email intake in the meantime.
async function promote(tx, c, access) {
  await tx.query('LOCK TABLE deals IN SHARE ROW EXCLUSIVE MODE');
  const existing = (await dealLookup(tx))(c.listing_keys, c.address_key);
  if (existing) return { deal_id: existing, alreadyExists: true };
  const l = c.listing,
    id = newId();
  const d = {
    id,
    stage: 'Lead',
    source: l.website,
    listingKey: listingKey(l.url),
    listingUrl: l.url,
    url: l.url,
    createdAt: new Date().toISOString(),
    address: l.address,
    postcode: l.postcode || '',
    askingPrice: l.askingPrice,
    purchasePrice: l.askingPrice,
    propertyType: l.propertyType,
    beds: l.beds,
    baths: l.baths,
    epc: l.epc,
    agent: l.agent,
    listedOn: l.listedOn,
    firstSeenOn: new Date(c.first_seen_at).toISOString().slice(0, 10),
    lastSeenOn: new Date(c.last_seen_at).toISOString().slice(0, 10),
    priceHistory: c.price_history,
    research: {
      id: c.id,
      point: l.point,
      searches: Object.values(c.matches).map((m) => m.name),
      quote: l.quote,
      daysOnMarket: l.daysOnMarket,
    },
    signals: detectSignals(l.quote),
    notes: '',
    offers: [],
    refurbItems: [],
    rent: null,
    arv: null,
    refurbCost: null,
    ...(l.nation ? { nation: l.nation } : {}),
  };
  await createRecord(tx, 'deals', { id, stage: d.stage, data: d }, { access });
  await tx.query('UPDATE deals SET listing_key=$2 WHERE id=$1', [id, d.listingKey]);
  return { deal_id: id, alreadyExists: false };
}

export async function reviewCandidate(db, id, { status, updated_at }, access) {
  if (!['new', 'shortlisted', 'dismissed', 'converted'].includes(status)) throw badRequest('Choose a review action.');
  return db.transaction(async (tx) => {
    const c = (await tx.query('SELECT * FROM deal_candidates WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!c) throw notFound('Inbox item not found.');
    if (c.status === 'converted') {
      if (status === 'converted' && c.deal_id) return { deal_id: c.deal_id, alreadyExists: true };
      throw conflict('This listing has already been converted.');
    }
    if (!updated_at || new Date(c.updated_at).getTime() !== Date.parse(updated_at))
      throw conflict('The listing has changed. Reload before reviewing it.');
    if (c.status === 'dismissed' && status !== 'new') throw conflict('Restore this listing before reviewing it.');
    const result = status === 'converted' ? await promote(tx, c, access) : {};
    await tx.query('UPDATE deal_candidates SET status=$2,deal_id=$3,updated_at=now() WHERE id=$1', [
      id,
      status,
      result.deal_id || null,
    ]);
    await audit(tx, {
      actor: access.actor,
      action: status,
      recordType: 'deal_candidates',
      recordId: id,
      before: { status: c.status },
      after: { status, ...result },
    });
    return { id, status, ...result };
  });
}
