import { linkEmail } from './recordEmails.js';
import {agentFields, website} from './researchRules.js';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectSignals, isAuction } from '../../../src/lib/signals.js';
import { audit } from './audit.js';
import { badRequest, conflict, notFound } from './errors.js';
import { newId } from './ids.js';
import { addressKey, isPostcodeExcluded, listingKey, normalizePostcodeChars, postcodePrefix } from './researchRules.js';
import { createRecord } from './records.js';
import { setting } from './settings.js';

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const MAX_PHOTOS_PER_LISTING = 5;
const UNDO_MINUTES = 30;
const DISMISS_RETENTION_DAYS = 90;

const looseAddressKey = (row) => {
  const raw = String(row?.address || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  // Require at least a leading house/flat number + street name so bare streets never collide.
  return /\d/.test(raw) && raw.split(' ').length >= 3 ? `addr:${raw}` : null;
};

export function resolveAttachmentsDir(attachmentsDir, env = process.env) {
  if (attachmentsDir) return attachmentsDir;
  if (env?.ATTACHMENTS_DIR) return env.ATTACHMENTS_DIR;
  if (process.env.VITEST) return path.join(tmpdir(), 'nectaros-vitest-attachments');
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data/attachments');
}

const safeSegment = (v) => path.basename(String(v || '')).replace(/[^\w-]/g, '_') || 'unknown';

export async function deleteCandidatePhotos(candidateId, { attachmentsDir, env } = {}) {
  const base = resolveAttachmentsDir(attachmentsDir, env);
  await rm(path.join(base, 'deal-photos', safeSegment(candidateId)), { recursive: true, force: true }).catch(() => {});
}

function extFromContentType(ct, url) {
  const clean = String(ct || '').split(';')[0].trim().toLowerCase();
  if (clean === 'image/png') return '.png';
  if (clean === 'image/webp') return '.webp';
  if (clean === 'image/gif') return '.gif';
  if (clean === 'image/avif') return '.avif';
  if (clean === 'image/jpeg' || clean === 'image/jpg') return '.jpg';
  const uExt = path.extname(new URL(url).pathname).toLowerCase();
  if (['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'].includes(uExt)) return uExt === '.jpeg' ? '.jpg' : uExt;
  return '.jpg';
}

export async function fetchPhotoBuffers(photoUrls, { fetchImpl = fetch, signal } = {}) {
  if (!Array.isArray(photoUrls) || !photoUrls.length) return [];
  const out = [];
  for (const url of photoUrls.slice(0, MAX_PHOTOS_PER_LISTING)) {
    try {
      const timeout = AbortSignal.timeout(8000);
      const reqSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
      // Listing photos are named by a web page, so each step must be a public site, never something on this network.
      let at = website(url)?.href;
      let res = null;
      for (let hop = 0; at && hop < 4; hop++) {
        res = await fetchImpl(at, { signal: reqSignal, redirect: 'manual' });
        const next = [301, 302, 303, 307, 308].includes(res?.status) && res.headers?.get?.('location');
        if (!next) break;
        at = URL.canParse(next, at) ? website(new URL(next, at).href)?.href : null;
        res = null;
      }
      if (!res?.ok) continue;
      const ct = String(res.headers?.get?.('content-type') || '').toLowerCase();
      if (ct && !ct.startsWith('image/')) continue;
      const lenHeader = Number(res.headers?.get?.('content-length'));
      if (Number.isFinite(lenHeader) && lenHeader > MAX_PHOTO_BYTES) continue;
      const ab = await res.arrayBuffer();
      const buf = Buffer.from(ab);
      if (!buf.length || buf.length > MAX_PHOTO_BYTES) continue;
      const ext = extFromContentType(ct, url);
      const mime = ct.startsWith('image/') ? ct.split(';')[0].trim() : ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      out.push({ filename: `photo-${out.length + 1}${ext}`, mime, size: buf.length, sourceUrl: url, buf });
    } catch {
      // Skip unreachable or failing photo URLs gracefully (e.g. offline/tests).
    }
  }
  return out;
}

async function savePhotoBuffers(candidateId, buffers, { attachmentsDir, env } = {}) {
  if (!Array.isArray(buffers) || !buffers.length) return [];
  const base = resolveAttachmentsDir(attachmentsDir, env);
  const dir = path.join(base, 'deal-photos', safeSegment(candidateId));
  await mkdir(dir, { recursive: true });
  const meta = [];
  for (const item of buffers) {
    const filename = path.basename(item.filename).replace(/[^\w.-]/g, '_');
    await writeFile(path.join(dir, filename), item.buf);
    meta.push({ filename, mime: item.mime, size: item.size, sourceUrl: item.sourceUrl });
  }
  return meta;
}

// Only compare strong identifiers (listing URL/id, postcode+address, or numbered full address).
async function dealLookup(db) {
  const index = new Map();
  const { rows } = await db.query(`SELECT id,listing_key,data->>'url' AS url,data->>'listingUrl' AS listing_url,
    data->>'address' AS address,data->>'postcode' AS postcode FROM deals WHERE data->>'sample' IS DISTINCT FROM 'true'`);
  for (const d of rows)
    for (const k of [d.listing_key, listingKey(d.listing_url), listingKey(d.url), addressKey(d), looseAddressKey(d)])
      if (k) index.set(k, d.id);
  return (keys, address, loose) => [...keys, address, loose].filter(Boolean).map((k) => index.get(k)).find(Boolean);
}

export async function storeMatches(tx, job, matches, actor, at, opts = {}) {
  if (!matches.length) return;
  // Serialise just the short persistence step. Network work happens outside.
  await tx.query('LOCK TABLE deal_candidates IN SHARE ROW EXCLUSIVE MODE');
  const existing = await dealLookup(tx);
  const defaults = (await setting(tx, 'deal_research')) || {};
  const excludedPostcodes = [
    ...(Array.isArray(defaults.blacklistedPostcodes) ? defaults.blacklistedPostcodes : []),
    ...(Array.isArray(job.config?.excludedPostcodes) ? job.config.excludedPostcodes : []),
  ];
  const recentDismissedByAddr = new Map();
  const dismissedRows = (
    await tx.query(
      `SELECT id, address_key, listing->>'address' AS address, listing->>'postcode' AS postcode
       FROM deal_candidates
       WHERE status = 'dismissed' AND (dismissed_at IS NULL OR dismissed_at >= now() - interval '90 days')`,
    )
  ).rows;
  for (const row of dismissedRows) {
    for (const k of [row.address_key, addressKey(row), looseAddressKey(row)]) {
      if (k) recentDismissedByAddr.set(k, row.id);
    }
  }
  for (const { listing, site, ignored, report, photoBuffers } of matches) {
    if (isPostcodeExcluded(listing.postcode, excludedPostcodes)) {
      report.filtered++;
      continue;
    }
    const key = listingKey(listing.url);
    const address = addressKey(listing);
    const loose = looseAddressKey(listing);
    if (existing([key], address, loose)) {
      report.inPipeline++;
      continue;
    }
    if ((address && recentDismissedByAddr.has(address)) || (loose && recentDismissedByAddr.has(loose))) {
      report.reviewed++;
      continue;
    }
    const before = (
      await tx.query(
        `SELECT * FROM deal_candidates WHERE $1=ANY(listing_keys) OR ($2::text IS NOT NULL AND address_key=$2)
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
    let photos = Array.isArray(before?.photos) ? before.photos : [];
    if (Array.isArray(photoBuffers) && photoBuffers.length) {
      photos = await savePhotoBuffers(id, photoBuffers, opts);
    }
    await tx.query(
      `INSERT INTO deal_candidates (id,listing_keys,address_key,listing,matches,price_history,photos,first_seen_at,last_seen_at,found_run)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9) ON CONFLICT(id) DO UPDATE SET listing_keys=EXCLUDED.listing_keys,
      address_key=COALESCE(deal_candidates.address_key,EXCLUDED.address_key), listing=EXCLUDED.listing,
      matches=EXCLUDED.matches,price_history=EXCLUDED.price_history,photos=EXCLUDED.photos,last_seen_at=EXCLUDED.last_seen_at,updated_at=now()`,
      [id, keys, address, JSON.stringify(listing), JSON.stringify(linked), JSON.stringify(history.slice(-30)), JSON.stringify(photos), at, job.running_id || null],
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

export async function purgeExpiredDismissed(db, opts = {}) {
  const cutoff = new Date(Date.now() - DISMISS_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { rows } = await db.query(
    "SELECT id FROM deal_candidates WHERE status = 'dismissed' AND dismissed_at IS NOT NULL AND dismissed_at < $1",
    [cutoff],
  );
  if (!rows.length) return { purged: 0 };
  for (const r of rows) await deleteCandidatePhotos(r.id, opts);
  await db.query('DELETE FROM deal_candidates WHERE id = ANY($1)', [rows.map((r) => r.id)]);
  return { purged: rows.length };
}

export async function researchSummary(db, opts = {}) {
  await purgeExpiredDismissed(db, opts);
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

/**
 * How many active opportunities are waiting (new and shortlisted only, F-544).
 */
export async function propertiesFound(db, search = null) {
  const { rows } = await db.query(
    `SELECT count(*)::int AS n FROM deal_candidates
      WHERE status IN ('new', 'shortlisted')
        AND ($1::text IS NULL OR matches ? $1)`,
    [search || null],
  );
  return rows[0].n;
}

export async function inbox(db, { status = 'new', search, run, offset = '0', item } = {}, opts = {}) {
  if (!['new', 'shortlisted', 'dismissed', 'converted'].includes(status)) throw badRequest('Check the inbox status.');
  if (!/^\d{1,7}$/.test(offset)) throw badRequest('Check the inbox page.');
  await purgeExpiredDismissed(db, opts);
  const { rows } = await db.query(
    `SELECT id,listing,matches,status,deal_id,price_history,photos,dismissed_at,dismiss_batch_id,first_seen_at,last_seen_at,updated_at
    FROM deal_candidates WHERE (CASE WHEN $4::text IS NULL THEN status=$1 AND ($2::text IS NULL OR matches ? $2) AND ($5::text IS NULL OR found_run=$5) ELSE id=$4 END)
    ORDER BY first_seen_at DESC,id LIMIT 40 OFFSET $3`,
    [status, search || null, Number(offset), item || null, run || null],
  );
  const counts = (
    await db.query(
      'SELECT status,count(*)::int AS n FROM deal_candidates WHERE ($1::text IS NULL OR matches ? $1) AND ($2::text IS NULL OR found_run=$2) GROUP BY status',
      [search || null, run || null],
    )
  ).rows;
  const countsMap = Object.fromEntries(counts.map((r) => [r.status, r.n]));
  const foundRun = run
    ? (await db.query(`SELECT r.id, r.started_at, j.config->>'name' AS name FROM deal_search_runs r
        JOIN deal_searches j ON j.id=r.search_id WHERE r.id=$1`, [run])).rows[0] || null
    : null;
  const cutoff = new Date(Date.now() - UNDO_MINUTES * 60 * 1000).toISOString();
  const batch = (
    await db.query(
      `SELECT dismiss_batch_id AS "batchId", count(*)::int AS count, max(dismissed_at) AS "dismissedAt"
       FROM deal_candidates
       WHERE status = 'dismissed' AND dismiss_batch_id IS NOT NULL AND dismissed_at >= $1
       GROUP BY dismiss_batch_id
       ORDER BY max(dismissed_at) DESC LIMIT 1`,
      [cutoff],
    )
  ).rows[0] || null;
  const recentDismissBatch = batch
    ? { ...batch, expiresAt: new Date(new Date(batch.dismissedAt).getTime() + UNDO_MINUTES * 60 * 1000).toISOString() }
    : null;
  return { items: rows, counts: countsMap, run: foundRun, found: (countsMap.new || 0) + (countsMap.shortlisted || 0), recentDismissBatch };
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
    agent: l.agent, ...agentFields(l),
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
    signals: [...new Set([...detectSignals(l.quote).filter((s) => s !== 'auction'), ...(isAuction(l) ? ['auction'] : [])])],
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
  // Emails about the listing follow it to the deal.
  for (const mail of (await tx.query('SELECT id FROM emails WHERE candidate_id = $1', [c.id])).rows) await linkEmail(tx, { type: 'deals', id, emailId: mail.id });
  return { deal_id: id, alreadyExists: false };
}

export async function reviewCandidate(db, id, { status, updated_at }, access, opts = {}) {
  if (!['new', 'shortlisted', 'dismissed', 'converted'].includes(status)) throw badRequest('Choose a review action.');
  const res = await db.transaction(async (tx) => {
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
    if (status === 'dismissed') {
      await tx.query(
        "UPDATE deal_candidates SET status='dismissed',deal_id=NULL,dismissed_at=now(),dismiss_batch_id=NULL,photos='[]'::jsonb,updated_at=now() WHERE id=$1",
        [id],
      );
    } else if (status === 'new') {
      await tx.query(
        "UPDATE deal_candidates SET status='new',deal_id=NULL,dismissed_at=NULL,dismiss_batch_id=NULL,updated_at=now() WHERE id=$1",
        [id],
      );
    } else {
      await tx.query(
        'UPDATE deal_candidates SET status=$2,deal_id=$3,dismissed_at=NULL,dismiss_batch_id=NULL,updated_at=now() WHERE id=$1',
        [id, status, result.deal_id || null],
      );
    }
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
  if (status === 'dismissed') await deleteCandidatePhotos(id, opts);
  return res;
}

export async function dismissAllCandidates(db, { search = null, run = null } = {}, access, opts = {}) {
  await purgeExpiredDismissed(db, opts);
  const { batchId, ids } = await db.transaction(async (tx) => {
    const batch = newId();
    const { rows } = await tx.query(
      `UPDATE deal_candidates
       SET status = 'dismissed', dismissed_at = now(), dismiss_batch_id = $1, photos = '[]'::jsonb, updated_at = now()
       WHERE status = 'new' AND ($2::text IS NULL OR matches ? $2) AND ($3::text IS NULL OR found_run = $3)
       RETURNING id`,
      [batch, search || null, run || null],
    );
    if (rows.length) {
      await audit(tx, {
        actor: access.actor,
        action: 'dismiss_all',
        recordType: 'deal_candidates',
        recordId: batch,
        after: { count: rows.length, search: search || null, ...(run ? { run } : {}) },
      });
    }
    return { batchId: batch, ids: rows.map((r) => r.id) };
  });
  for (const id of ids) await deleteCandidatePhotos(id, opts);
  return {
    dismissedCount: ids.length,
    batchId: ids.length ? batchId : null,
    expiresAt: ids.length ? new Date(Date.now() + UNDO_MINUTES * 60 * 1000).toISOString() : null,
  };
}

export async function undoDismissBatch(db, { batchId = null } = {}, access, opts = {}) {
  await purgeExpiredDismissed(db, opts);
  const cutoff = new Date(Date.now() - UNDO_MINUTES * 60 * 1000).toISOString();
  return db.transaction(async (tx) => {
    let targetBatch = batchId;
    if (!targetBatch) {
      const latest = (
        await tx.query(
          `SELECT dismiss_batch_id FROM deal_candidates
           WHERE status = 'dismissed' AND dismiss_batch_id IS NOT NULL AND dismissed_at >= $1
           ORDER BY dismissed_at DESC LIMIT 1`,
          [cutoff],
        )
      ).rows[0];
      targetBatch = latest?.dismiss_batch_id || null;
    }
    if (!targetBatch) return { restoredCount: 0, batchId: null };
    const { rows } = await tx.query(
      `UPDATE deal_candidates
       SET status = 'new', dismissed_at = NULL, dismiss_batch_id = NULL, updated_at = now()
       WHERE status = 'dismissed' AND dismiss_batch_id = $1 AND dismissed_at >= $2
       RETURNING id`,
      [targetBatch, cutoff],
    );
    if (rows.length) {
      await audit(tx, {
        actor: access.actor,
        action: 'undo_dismiss',
        recordType: 'deal_candidates',
        recordId: targetBatch,
        after: { count: rows.length },
      });
    }
    return { restoredCount: rows.length, batchId: targetBatch };
  });
}

export async function blacklistPostcodePrefix(db, { postcode, prefix, candidateId = null } = {}, access, opts = {}) {
  const norm = postcodePrefix(prefix || postcode);
  if (norm.length < 2) throw badRequest('Enter a valid UK postcode or prefix (at least 2 characters).');
  const { blacklistedPostcodes, dismissedIds } = await db.transaction(async (tx) => {
    const current = (await setting(tx, 'deal_research')) || {};
    const existingList = Array.isArray(current.blacklistedPostcodes) ? current.blacklistedPostcodes : [];
    const nextList = [...new Set([...existingList.map(normalizePostcodeChars).filter(Boolean), norm])];
    const nextValue = { ...current, blacklistedPostcodes: nextList };
    await tx.query(
      `INSERT INTO settings (key, effective_from, value) VALUES ('deal_research', '1900-01-01', $1)
       ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(nextValue)],
    );
    const { rows } = await tx.query(
      `SELECT id, status, listing->>'postcode' AS postcode FROM deal_candidates
       WHERE status = 'new' OR ($1::text IS NOT NULL AND id = $1 AND status = 'shortlisted')`,
      [candidateId || null],
    );
    const toDismiss = rows
      .filter((r) => isPostcodeExcluded(r.postcode, [norm]) || (candidateId && r.id === candidateId && !r.postcode))
      .map((r) => r.id);
    if (toDismiss.length) {
      await tx.query(
        `UPDATE deal_candidates
         SET status = 'dismissed', dismissed_at = now(), dismiss_batch_id = NULL, photos = '[]'::jsonb, updated_at = now()
         WHERE id = ANY($1)`,
        [toDismiss],
      );
    }
    await audit(tx, {
      actor: access.actor,
      action: 'blacklist_postcode',
      recordType: 'settings',
      recordId: 'deal_research@1900-01-01',
      after: { prefix: norm, dismissedCount: toDismiss.length },
    });
    return { blacklistedPostcodes: nextList, dismissedIds: toDismiss };
  });
  for (const id of dismissedIds) await deleteCandidatePhotos(id, opts);
  return { prefix: norm, blacklistedPostcodes, dismissedCount: dismissedIds.length };
}

export async function removeBlacklistedPostcode(db, rawPrefix, access) {
  const norm = normalizePostcodeChars(rawPrefix);
  if (!norm) throw badRequest('Enter a postcode prefix to remove.');
  return db.transaction(async (tx) => {
    const current = (await setting(tx, 'deal_research')) || {};
    const existingList = Array.isArray(current.blacklistedPostcodes) ? current.blacklistedPostcodes : [];
    const nextList = existingList.map(normalizePostcodeChars).filter((p) => p && p !== norm);
    const nextValue = { ...current, blacklistedPostcodes: nextList };
    await tx.query(
      `INSERT INTO settings (key, effective_from, value) VALUES ('deal_research', '1900-01-01', $1)
       ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(nextValue)],
    );
    await audit(tx, {
      actor: access.actor,
      action: 'unblacklist_postcode',
      recordType: 'settings',
      recordId: 'deal_research@1900-01-01',
      after: { removed: norm },
    });
    return { prefix: norm, blacklistedPostcodes: nextList };
  });
}

export async function candidatePhotoPath(db, id, filename, opts = {}) {
  if (typeof filename !== 'string' || !/^[a-zA-Z0-9._-]{1,120}$/.test(filename) || filename.includes('..')) {
    throw badRequest('Invalid photo filename.');
  }
  const row = (await db.query('SELECT id, photos FROM deal_candidates WHERE id = $1', [id])).rows[0];
  if (!row) throw notFound('Inbox item not found.');
  const meta = Array.isArray(row.photos) ? row.photos.find((p) => p?.filename === filename) : null;
  const base = resolveAttachmentsDir(opts.attachmentsDir, opts.env);
  const filePath = path.join(base, 'deal-photos', safeSegment(id), filename);
  try {
    await stat(filePath);
  } catch {
    throw notFound('Photo not found.');
  }
  return { filePath, mime: meta?.mime || 'image/jpeg' };
}
