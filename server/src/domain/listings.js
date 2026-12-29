import { enterFirstStage } from './dealStage.js';
import { NEW_DEAL_PLAN } from '../../../src/lib/defaults.js';
import {agentFields} from './researchRules.js';
// Listing intake (portal alert emails -> deals) and rent comparables (to-let alerts).
// n8n forwards each alert email to POST /api/intake/listings or /api/intake/rents, either as the
// email ({subject, text, html}) for the built-in reader, or as listings it already pulled out.
import { detectSignals } from '../../../src/lib/signals.js';
import { postcodeSector } from '../../../src/lib/evidence.js';
import { audit } from './audit.js';
import { newId, today } from './ids.js';
import { setting } from './settings.js';
import { chatJson } from './ai.js';

const PORTALS = [
  { portal: 'rightmove', re: /https?:\/\/(?:www\.)?rightmove\.co\.uk\/properties\/(\d{6,12})[^\s"'<>\])]*/gi },
  { portal: 'zoopla', re: /https?:\/\/(?:www\.)?zoopla\.co\.uk\/(?:for-sale|to-rent|new-homes)\/details\/(\d{5,12})[^\s"'<>\])]*/gi },
  { portal: 'onthemarket', re: /https?:\/\/(?:www\.)?onthemarket\.com\/details\/(\d{5,12})[^\s"'<>\])]*/gi },
];
const POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;
const STREET = /\b(road|street|avenue|lane|close|drive|way|terrace|grove|place|crescent|gardens|court|row|walk|hill|park|square|view|rise|mews)\b/i;

/** Email HTML to text, keeping link targets as [url] so listings can be found next to them. */
export function emailText({ text = '', html = '' } = {}) {
  if (!html) return String(text);
  const body = String(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>/gi, ' [$1] ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d|table)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&pound;/g, '£').replace(/&#163;/g, '£').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  return `${body}\n${text || ''}`;
}

const tidy = (s) => s.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
const money = (s) => Number(String(s).replace(/[£,\s]/g, ''));
function propertyType(t) {
  if (/semi[-\s]?detached/i.test(t)) return 'semi-detached';
  if (/\bdetached/i.test(t)) return 'detached';
  if (/terrace/i.test(t)) return 'terraced';
  if (/\b(flat|apartment|maisonette|studio)\b/i.test(t)) return 'flat';
  if (/bungalow/i.test(t)) return 'bungalow';
  return undefined;
}
function addressIn(block) {
  const lines = block.split('\n').map((l) => l.replace(/\[[^\]]*\]/g, '').trim()).filter(Boolean);
  return lines.find((l) => POSTCODE.test(l) && l.length < 140)
    || lines.find((l) => l.includes(',') && STREET.test(l) && l.length < 140)
    || lines.find((l) => STREET.test(l) && !/£/.test(l) && l.length < 100)
    || null;
}

/**
 * Finds listings in an alert email: one per portal link, with the text around it.
 * kind 'sale' reads asking prices; 'rent' reads rents (pcm, or pw turned into a month).
 */
export function parseAlertEmail(email, { kind = 'sale' } = {}) {
  const text = emailText(email);
  const hits = [];
  for (const { portal, re } of PORTALS) {
    for (const m of text.matchAll(re)) hits.push({ portal, id: m[1], url: m[0].replace(/[).,]+$/, ''), at: m.index, end: m.index + m[0].length });
  }
  hits.sort((a, b) => a.at - b.at);
  // Most alerts put the details after the link; some put a "view" link after the details.
  const PRICE = /£\s?\d/;
  const detailsBefore = hits.length > 0 && PRICE.test(text.slice(Math.max(0, hits[0].at - 600), hits[0].at))
    && !PRICE.test(text.slice(hits[hits.length - 1].end, hits[hits.length - 1].end + 600));
  const seen = new Map();
  hits.forEach((h, i) => {
    const from = detailsBefore ? (i > 0 ? hits[i - 1].end : Math.max(0, h.at - 600)) : h.at;
    const to = detailsBefore ? h.end : i < hits.length - 1 ? hits[i + 1].at : Math.min(text.length, h.end + 600);
    const key = `${h.portal}:${h.id}`;
    const block = (seen.get(key)?.block || '') + text.slice(from, to);
    seen.set(key, { ...h, block: tidy(block) });
  });
  const out = [];
  for (const h of seen.values()) {
    const b = h.block;
    const pc = b.match(POSTCODE);
    const beds = b.match(/(\d{1,2})\s*(?:-|\s)?bed(?:room)?s?\b/i) || (/\bstudio\b/i.test(b) ? [null, '0'] : null);
    const item = {
      portal: h.portal, listingId: h.id, url: h.url.split('?')[0],
      address: addressIn(b), postcode: pc ? `${pc[1]} ${pc[2]}`.toUpperCase() : null,
      beds: beds ? Number(beds[1]) : null, propertyType: propertyType(b) || null,
    };
    if (kind === 'rent') {
      const pcm = b.match(/£\s?([\d,]{3,6}(?:\.\d{2})?)\s*(?:pcm|per calendar month|a month|per month|pm\b)/i);
      const pw = b.match(/£\s?([\d,]{2,5}(?:\.\d{2})?)\s*(?:pw|per week|a week)/i);
      item.rentMonthly = pcm ? money(pcm[1]) : pw ? Math.round((money(pw[1]) * 52) / 12) : null;
      item.letAgreed = /let agreed/i.test(b);
    } else {
      const price = b.match(/£\s?([\d,]{5,11})(?!\s*(?:pcm|pw|per|a month|a week))/i);
      item.price = price ? money(price[1]) : null;
      item.reduced = /reduced|price cut|price reduction|now only/i.test(b);
      item.signals = detectSignals(b);
      item.description = b.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').slice(0, 600);
    }
    out.push(item);
  }
  return out;
}

const cleanStr = (v, n = 300) => (v === null || v === undefined || v === '' ? null : String(v).slice(0, n));
const cleanNum = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const normAddress = (a, pc) => `${String(a || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').slice(0, 4).join(' ')}|${String(pc || '').toUpperCase().replace(/\s+/g, '')}`;

/**
 * Creates a Lead deal for each new listing; for one already seen, records a new asking price.
 * A listing matches an existing deal by portal + id, else by the start of the address and postcode.
 */
export async function ingestListings(db, listings, { actor = 'intake', via = 'email' } = {}) {
  const counts = { created: 0, priceChanged: 0, unchanged: 0, skipped: 0 };
  const deals = [];
  const existing = (await db.query('SELECT id, listing_key, data FROM deals')).rows;
  const byAddress = new Map(existing.filter((d) => d.data?.address && d.data?.postcode).map((d) => [normAddress(d.data.address, d.data.postcode), d]));
  const day = today();
  for (const raw of Array.isArray(listings) ? listings.slice(0, 200) : []) {
    const l = {
      portal: cleanStr(raw.portal, 30), listingId: cleanStr(raw.listingId ?? raw.id, 40), url: cleanStr(raw.url, 500),
      address: cleanStr(raw.address, 200), postcode: cleanStr(raw.postcode, 10)?.toUpperCase() || null,
      price: cleanNum(raw.price ?? raw.askingPrice), beds: cleanNum(raw.beds), propertyType: cleanStr(raw.propertyType, 30),
      signals: Array.isArray(raw.signals) ? raw.signals.map((s) => String(s).slice(0, 40)).slice(0, 20) : [],
      description: cleanStr(raw.description, 2000), listedOn: /^\d{4}-\d{2}-\d{2}$/.test(raw.listedOn || '') ? raw.listedOn : null,
      reduced: !!raw.reduced, agent: cleanStr(raw.agent, 120), ...agentFields(raw),
      tenure: ['freehold', 'leasehold', 'share-of-freehold'].includes(raw.tenure) ? raw.tenure : null,
      leaseYears: cleanNum(raw.leaseYears), floorArea: cleanNum(raw.floorArea), epc: /^[A-G]$/i.test(raw.epc || '') ? raw.epc.toUpperCase() : null,
      notes: cleanStr(raw.notes, 4000),
      nation: ['england', 'scotland', 'wales'].includes(raw.nation) ? raw.nation : null,
    };
    const key = l.portal && l.listingId ? `${l.portal}:${l.listingId}` : null;
    if (!l.url && !l.address && !key) { counts.skipped++; continue; }
    const match = (key && existing.find((d) => d.listing_key === key))
      || (l.address && l.postcode ? byAddress.get(normAddress(l.address, l.postcode)) : null);
    if (match) {
      const data = match.data || {};
      const was = Number(data.askingPrice) || null;
      if (l.price && was && l.price !== was) {
        const history = [...(data.priceHistory || []), { on: day, price: l.price, was }].slice(-20);
        const signals = l.price < was ? [...new Set([...(data.signals || []), 'price-cut'])] : data.signals || [];
        const next = { ...data, askingPrice: l.price, priceHistory: history, signals, lastSeenOn: day };
        await db.query('UPDATE deals SET data = $2, listing_key = COALESCE(listing_key, $3), updated_at = now() WHERE id = $1', [match.id, JSON.stringify(next), key]);
        await audit(db, { actor, action: 'update', recordType: 'deals', recordId: match.id, before: { askingPrice: was }, after: { askingPrice: l.price } });
        match.data = next;
        counts.priceChanged++;
        deals.push({ id: match.id, change: l.price < was ? 'reduced' : 'increased', was, price: l.price });
      } else {
        await db.query("UPDATE deals SET data = jsonb_set(data, '{lastSeenOn}', to_jsonb($2::text)) WHERE id = $1", [match.id, day]);
        counts.unchanged++;
        deals.push({ id: match.id, change: 'unchanged', price: l.price });
      }
      continue;
    }
    if (!l.url && !l.address) { counts.skipped++; continue; }
    const id = newId();
    const data = {
      id, createdAt: new Date().toISOString(), stage: 'Lead', source: l.portal || via, url: l.url, listingKey: key,
      address: l.address || l.url, postcode: l.postcode || '', propertyType: l.propertyType || 'terraced', beds: l.beds ?? 3,
      askingPrice: l.price || 0, purchasePrice: l.price || 0, refurbCost: 0, arv: 0, rent: 0,
      signals: [...new Set([...l.signals, ...(l.reduced ? ['price-cut'] : []), ...detectSignals(l.description || '')])],
      listedOn: l.listedOn || day, firstSeenOn: day, lastSeenOn: day, agent: l.agent, ...agentFields(l),
      notes: l.notes ?? (l.description ? (via === 'email' ? `From ${l.portal || 'alert'} email: ${l.description}` : `From the ${l.portal || 'agent'} page: ${l.description}`) : ''),
      offers: [], refurbItems: [], ...NEW_DEAL_PLAN, serviceCharge: 0, nation: l.nation || 'england', tenure: l.tenure || 'freehold', priceHistory: [],
      ...(l.leaseYears ? { leaseYears: l.leaseYears } : {}), ...(l.floorArea ? { floorArea: l.floorArea } : {}), ...(l.epc ? { epc: l.epc } : {}),
    };
    const { rows } = await db.query('INSERT INTO deals (id, stage, data, listing_key, owner_user_id) VALUES ($1, $2, $3, $4, owner_user_for($5)) RETURNING *', [id, 'Lead', JSON.stringify(data), key, actor]);
    await audit(db, { actor, action: 'create', recordType: 'deals', recordId: id, after: rows[0] });
    await enterFirstStage(db,rows[0]);
    existing.push(rows[0]);
    if (l.address && l.postcode) byAddress.set(normAddress(l.address, l.postcode), rows[0]);
    counts.created++;
    deals.push({ id, change: 'new', price: l.price });
  }
  return { ...counts, deals };
}

/** The deal a listing already became, matched as ingestListings does (portal + id, then address + postcode). */
export async function findListingDeal(db, { portal, listingId, url, address, postcode } = {}) {
  const key = portal && listingId ? `${String(portal).slice(0, 30)}:${String(listingId).slice(0, 40)}` : null;
  const rows = (await db.query('SELECT id, stage, listing_key, data FROM deals')).rows;
  const cleanUrl = url ? String(url).split(/[?#]/)[0] : null;
  const hit = (key && rows.find((d) => d.listing_key === key))
    || (cleanUrl && rows.find((d) => d.data?.url && String(d.data.url).split(/[?#]/)[0] === cleanUrl))
    || (address && postcode && rows.find((d) => d.data?.address && d.data?.postcode && normAddress(d.data.address, d.data.postcode) === normAddress(address, postcode)));
  return hit ? { id: hit.id, stage: hit.stage || hit.data?.stage || null, address: hit.data?.address || null, askingPrice: hit.data?.askingPrice ?? null } : null;
}

/** Saves asking rents; the same listing seen again updates its rent and date. */
export async function ingestRents(db, items, { actor = 'intake', source = 'email' } = {}) {
  const counts = { saved: 0, skipped: 0 };
  for (const raw of Array.isArray(items) ? items.slice(0, 500) : []) {
    const rent = cleanNum(raw.rentMonthly ?? raw.rent);
    if (!rent || rent <= 0 || rent > 50000) { counts.skipped++; continue; }
    const postcode = cleanStr(raw.postcode, 10)?.toUpperCase() || null;
    const key = raw.portal && (raw.listingId ?? raw.id) ? `${String(raw.portal).slice(0, 30)}:${String(raw.listingId ?? raw.id).slice(0, 40)}` : null;
    const row = [cleanStr(raw.url, 500), cleanStr(raw.address, 200), postcode, postcode ? postcodeSector(postcode) : null,
      cleanNum(raw.beds), cleanStr(raw.propertyType, 30), rent, /^\d{4}-\d{2}-\d{2}$/.test(raw.seenOn || '') ? raw.seenOn : today(), !!raw.letAgreed];
    const { rows } = await db.query(
      `INSERT INTO rent_comparables (id, source, listing_key, url, address, postcode, sector, beds, property_type, rent_monthly, seen_on, let_agreed)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (listing_key) DO UPDATE SET rent_monthly = EXCLUDED.rent_monthly, seen_on = EXCLUDED.seen_on, let_agreed = EXCLUDED.let_agreed, updated_at = now()
       RETURNING id`,
      [newId(), source, key, ...row],
    );
    counts.saved++;
    if (counts.saved <= 50) await audit(db, { actor, action: 'upsert', recordType: 'rent-comparables', recordId: rows[0].id, after: { rent, postcode } });
  }
  return counts;
}

/** Median asking rent for a sector and bed count over the last N months; null with too few. */
export async function rentEstimate(db, { postcode, beds }, cfg = null) {
  const c = cfg || (await setting(db, 'listing_intake')) || {};
  const sector = postcodeSector(postcode || '');
  if (!sector) return null;
  const months = Number(c.rentCompMonths) || 12;
  const since = new Date(Date.now() - months * 30.44 * 86400000).toISOString().slice(0, 10);
  const params = [sector, since];
  let sql = 'SELECT rent_monthly FROM rent_comparables WHERE sector = $1 AND seen_on >= $2';
  if (beds !== null && beds !== undefined) { sql += ' AND beds = $3'; params.push(Number(beds)); }
  const rents = (await db.query(sql, params)).rows.map((r) => Number(r.rent_monthly)).sort((a, b) => a - b);
  if (rents.length < (Number(c.minRentComps) || 3)) return { sector, beds, count: rents.length, median: null };
  const mid = Math.floor(rents.length / 2);
  const median = rents.length % 2 ? rents[mid] : (rents[mid - 1] + rents[mid]) / 2;
  return { sector, beds, count: rents.length, median: Math.round(median), low: rents[0], high: rents[rents.length - 1] };
}

/**
 * For alert emails the built-in reader can't read (a new layout, tracked links): ask the AI model
 * for the listings. Only used when the built-in reader finds none and an AI model is set up.
 */
export async function parseAlertWithAi(email, { ai, db, fetchImpl, kind = 'sale', actor = 'intake' }) {
  const text = emailText(email).slice(0, 30000);
  if (!text.trim()) return [];
  const json = await chatJson({
    ai, db, fetchImpl, actor, job: 'alert_email', maxTokens: 3000,
    system: 'You read UK property portal alert emails. Reply with JSON only.',
    user: `List every ${kind === 'rent' ? 'property to rent' : 'property for sale'} in this email as JSON {"listings": [{"portal": "rightmove|zoopla|onthemarket|other", "listingId": string|null, "url": string|null, "address": string, "postcode": string|null, "price": number|null (${kind === 'rent' ? 'rent per month' : 'asking price'} in pounds), "beds": number|null, "propertyType": "terraced|semi|detached|flat|bungalow|other"|null, "reduced": boolean, "description": string|null,"agent":string|null,"agentName":string|null,"agentPhone":string|null,"agentEmail":string|null,"agentAddress":string|null,"agentWebsite":string|null}]}. Use only what the email says; null when not given.\n\nSubject: ${email.subject || ''}\n\n${text}`,
  });
  const list = Array.isArray(json?.listings) ? json.listings : [];
  return list.filter((l) => l && (l.url || l.address)).slice(0, 100).map((l) => (kind === 'rent' ? { ...l, rent: l.price } : l));
}
