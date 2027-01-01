import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { EPC_BANDS } from '../../../src/lib/defaults.js';
import { filters, marketAge, postcodeOf, propertyKind } from '../../../src/lib/research.js';
import { badRequest } from './errors.js';
import { parseAgent } from './hermes.js';

const clean = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const cleanHost = (host) => host.replace(/^www\./, '');
const privateKeys = /^(?:key|api[-_]?key|token|access_token|auth|password|secret|session|signature)$/i;

// Research sends public search URLs to the selected agent. It never requests
// arbitrary listing URLs from this server or follows redirects on the owner's behalf.
export function website(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 1500 || /[\x00-\x1f\\]/.test(value)) return null;
  try {
    const input = value.trim();
    const u = new URL(/^[a-z]+:/i.test(input) ? input : 'https://' + input);
    if (
      u.protocol !== 'https:' ||
      u.port ||
      u.username ||
      u.password ||
      isIP(u.hostname.replace(/[\[\]]/g, '')) ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(u.hostname) ||
      /\.(?:local|localhost|internal|arpa|onion|lan|home|corp)$/i.test(u.hostname) ||
      [...u.searchParams.keys()].some((k) => privateKeys.test(k))
    )
      return null;
    u.hash = '';
    return u;
  } catch {
    return null;
  }
}

function number(v, label, { min = 0, max = 1000000000, decimal = false } = {}) {
  if (v == null || v === '') return null;
  if (
    (typeof v !== 'number' && (typeof v !== 'string' || !/^\d+(?:\.\d+)?$/.test(v))) ||
    !Number.isFinite(Number(v)) ||
    (!decimal && !Number.isSafeInteger(Number(v))) ||
    Number(v) < min ||
    Number(v) > max
  )
    throw badRequest(
      'Check ' +
        label +
        '. Enter ' +
        (decimal ? 'a number' : 'a whole number') +
        ' between ' +
        min +
        ' and ' +
        max +
        '.',
    );
  return Number(v);
}

// Only retain public business contact fields. Listing content is untrusted.
export function agentFields(raw={}) {
  const result={};
  for (const key of ['agentName','agentAddress','agentPhone','agentEmail','agentWebsite']) {
    let value=clean(raw?.[key],250);
    if (!value || /^(unknown|null|n\/a)$/i.test(value)) continue;
    if(key==='agentEmail' && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(value)) continue;
    if(key==='agentPhone' && !/^\+?[\d ()-]{7,25}$/.test(value)) continue;
    if(key==='agentWebsite') value=website(value)?.href;
    if(value) result[key]=value;
  }
  return result;
}

export function normalizePostcodeChars(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function postcodePrefix(value) {
  return normalizePostcodeChars(value).slice(0, 4);
}

export function isPostcodeExcluded(postcode, excludedList) {
  if (!postcode || !Array.isArray(excludedList) || !excludedList.length) return false;
  const norm = normalizePostcodeChars(postcode);
  if (!norm) return false;
  return excludedList.some((p) => {
    const prefix = normalizePostcodeChars(p);
    return prefix.length >= 2 && norm.startsWith(prefix);
  });
}

export function searchConfig(input, {preview=false}={}) {
  const name = clean(input?.name, 120);
  const postcode = postcodeOf(input?.postcode);
  if (!name || !postcode) throw badRequest('Name the search and enter a full UK postcode.');
  const agent = clean(input.agent, 300),
    parsed = parseAgent(agent);
  if (!preview && (!parsed?.model || /[\r\n]/.test(agent))) throw badRequest('Choose a Hermes research agent.');
  if (!Array.isArray(input.websites) || !input.websites.length || input.websites.length > 20)
    throw badRequest('Choose between 1 and 20 websites.');
  const websites = [
    ...new Set(
      input.websites.map((s) => {
        const u = website(s);
        if (!u) throw badRequest('Use public HTTPS websites without sign-in details or private keys.');
        return u.href;
      }),
    ),
  ];
  const intervalMinutes = number(input.intervalMinutes, 'repeat interval in minutes', { min: 15, max: 525600 });
  const resultsPerSite = number(input.resultsPerSite, 'results per site', { min: 1, max: 50 });
  if (!intervalMinutes || !resultsPerSite)
    throw badRequest('Choose a repeat interval and a maximum number of results per site.');
  const rules = {};
  for (const { key, label, choices } of filters) {
    const raw = input.rules?.[key] || {};
    if (raw.allowMissing != null && typeof raw.allowMissing !== 'boolean')
      throw badRequest('Check which missing details to ignore.');
    const allowMissing = raw.allowMissing === true;
    if (choices) {
      const list = raw.values ?? [];
      if (!Array.isArray(list) || list.length > 100) throw badRequest('Check ' + label.toLowerCase() + ' choices.');
      const values = list.map((s) => (key === 'epc' ? clean(s, 20).toUpperCase() : propertyKind(s)));
      if (values.some((v) => !v || (key === 'epc' && !EPC_BANDS.includes(v))))
        throw badRequest('Check ' + label.toLowerCase() + ' choices.');
      rules[key] = { values: [...new Set(values)], allowMissing };
    } else {
      const limits =
        key === 'distance'
          ? { decimal: true, max: 2000 }
          : key === 'askingPrice'
            ? {}
            : { max: key === 'daysOnMarket' ? 100000 : 1000 };
      const min = number(raw.min, label, limits),
        max = number(raw.max, label, limits);
      if (key === 'distance' && !(max > 0)) throw badRequest('Enter a radius in miles greater than zero.');
      if (min != null && max != null && min > max) throw badRequest(label + ' minimum exceeds the maximum.');
      rules[key] = { min, max, allowMissing };
    }
  }
  const timeoutMinutes = number(input.timeoutMinutes ?? 3, 'time per website in minutes', { min: 1, max: 30 });
  if (!timeoutMinutes) throw badRequest('Enter a time limit for each website.');
  const rawExcluded = Array.isArray(input.excludedPostcodes)
    ? input.excludedPostcodes
    : typeof input.excludedPostcodes === 'string'
      ? input.excludedPostcodes.split(/[\s,;]+/)
      : [];
  if (rawExcluded.length > 200) throw badRequest('Enter at most 200 excluded postcode prefixes.');
  const excludedPostcodes = [];
  for (const item of rawExcluded) {
    const trimmed = String(item || '').trim();
    if (!trimmed) continue;
    const norm = normalizePostcodeChars(trimmed);
    if (norm.length < 2 || norm.length > 8)
      throw badRequest('Check excluded postcodes. Enter prefixes such as FY69 or FY6.');
    if (!excludedPostcodes.includes(norm)) excludedPostcodes.push(norm);
  }
  return { ...(clean(input.recipeId,100)?{recipeId:clean(input.recipeId,100)}:{}), ...(input.notify===false?{notify:false}:{}), ...Object.fromEntries(["location","keywords","instructions"].filter(k=>clean(input[k],1500)).map(k=>[k,clean(input[k],1500)])), name, postcode, agent, websites, intervalMinutes, resultsPerSite, timeoutMinutes, excludedPostcodes, rules };
}

function listingURL(value, site) {
  const u = website(value),
    start = website(site);
  if (!u || !start || !/^https:\/\//i.test(value.trim()) || cleanHost(u.hostname) !== cleanHost(start.hostname))
    return null;
  for (const url of [u, start]) {
    for (const key of [...url.searchParams.keys()])
      if (/^(utm_|gclid$|fbclid$|ref$|referrer$|tracking|source$)/i.test(key)) url.searchParams.delete(key);
    url.searchParams.sort();
  }
  if ((u.pathname === '/' && !u.search) || u.pathname + u.search === start.pathname + start.search) return null;
  return u;
}

const hash = (s) => createHash('sha256').update(s).digest('hex');
export function listingKey(url) {
  const u = website(url);
  if (!u) return null;
  const host = cleanHost(u.hostname);
  const portal = {
    'rightmove.co.uk': ['rightmove', /^\/properties\/(\d+)/],
    'zoopla.co.uk': ['zoopla', /^\/(?:for-sale|new-homes)\/details\/(\d+)/],
    'onthemarket.com': ['onthemarket', /^\/details\/(\d+)/],
  }[host];
  const id = portal && u.pathname.match(portal[1])?.[1];
  if (id) return portal[0] + ':' + id;
  for (const k of [...u.searchParams.keys()])
    if (/^(utm_|gclid$|fbclid$|ref$|referrer$|tracking|source$)/i.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  return 'listing:' + hash(host + u.pathname.replace(/\/+$/, '') + u.search);
}

// A street or postcode by itself is not a unique home. Retain unit/house numbers.
export function addressKey({ address, postcode }) {
  const pc = postcodeOf(postcode);
  if (!pc || !address) return null;
  const s = String(address)
    .toLowerCase()
    .replace(/\b[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return /^(?:(?:flat|unit|apartment|plot) )?\d+[a-z]? \S/.test(s) ? hash(pc + '|' + s) : null;
}

// Missing and malformed are different. An ambiguous number must not become
// an "ignore if not found" match, particularly for a maximum price.
function unknown(v) {
  return (
    v == null ||
    (typeof v === 'string' &&
      /^(?:|n\/?a|unknown|not (?:known|given|listed|stated|specified|available|found)|tbc|poa|price on application|exempt|-)$/i.test(
        v.trim(),
      ))
  );
}
function reported(value, max = 1000, money = false) {
  if (unknown(value)) return null;
  if (typeof value === 'string') {
    let s = value.trim();
    if (money) s = s.replace(/^£\s*/, '');
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?$/.test(s)) return NaN;
    value = Number(s.replaceAll(',', ''));
  }
  return Number.isSafeInteger(value) && value >= 0 && value <= max ? value : NaN;
}

export function listingFrom(raw, site, on) {
  const url = listingURL(raw?.url, site);
  const quote = clean(raw?.quote, 600);
  const address = clean(raw?.address, 200);
  if (
    !url ||
    !quote ||
    !address ||
    raw.forSale === false ||
    /\b(?:sold|sstc|under offer|sale agreed|withdrawn|off market|let agreed|to rent|for rent|let only|to let|rented|unavailable)\b/i.test(
      raw.status || '',
    )
  )
    return null;
  const pc = postcodeOf(raw.postcode) || postcodeOf(address.match(/\b[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}\b/i)?.[0]);
  const age = marketAge(raw.listedOn, on);
  const band = clean(raw.epc, 60)
    .toUpperCase()
    .match(/^(?:EPC\s*)?(?:(?:RATING|BAND)\s*)?[:\-]?\s*([A-G])(?:\s*\(\d+\))?$/)?.[1];
  if (!unknown(raw.epc) && !EPC_BANDS.includes(band)) return null;
  const askingPrice = reported(raw.askingPrice ?? raw.price, 1000000000, true);
  const beds = reported(raw.beds),
    baths = reported(raw.baths ?? raw.bathrooms);
  const daysOnMarket = age ?? reported(raw.daysOnMarket, 100000);
  if ([askingPrice, beds, baths, daysOnMarket].some(Number.isNaN) || (!unknown(raw.listedOn) && age == null))
    return null;
  if (raw.propertyType != null && typeof raw.propertyType !== 'string') return null;
  const rawPhotos = Array.isArray(raw.photos) ? raw.photos : Array.isArray(raw.images) ? raw.images : [];
  const photoUrls = [...new Set(rawPhotos.map((u) => website(u)?.href).filter(Boolean))].slice(0, 6);
  const rawScore = Number(raw.buyBoxScore ?? raw.score);
  const buyBoxScore = Number.isFinite(rawScore) && rawScore >= 0 && rawScore <= 100 ? Math.round(rawScore) : null;
  const buyBoxReason = clean(raw.buyBoxReason, 220) || null;
  return {
    url: url.href,
    website: cleanHost(url.hostname),
    address,
    postcode: pc,
    askingPrice: askingPrice || null,
    beds,
    baths,
    propertyType: propertyKind(raw.propertyType),
    epc: band || null,
    listedOn: age == null ? null : raw.listedOn,
    daysOnMarket,
    quote,
    agent: clean(raw.agent, 120) || null, ...agentFields(raw),
    ...(photoUrls.length ? { photoUrls } : {}),
    ...(buyBoxScore != null ? { buyBoxScore } : {}),
    ...(buyBoxReason ? { buyBoxReason } : {}),
    // Only what the listing says: true, false, or nothing at all.
    ...(raw.auction === true || /\bauction\b/i.test(raw.status || '') ? { auction: true } : raw.auction === false ? { auction: false } : {}),
  };
}

// The excerpt must identify a search origin. Distances to nearby transport,
// schools and shops are frequently shown more prominently than the radius.
export function portalDistance(raw, postcode) {
  const excerpt = clean(raw?.distanceText, 150);
  const m = excerpt.match(/^(\d+(?:\.\d+)?)\s*(?:miles?|mi)\s+from\s+(.+?)\.?$/i);
  if (!m || postcodeOf(raw.distanceFrom) !== postcode) return null;
  const from = m[2];
  if (
    postcodeOf(from) !== postcode &&
    !/^(?:(?:the|your) )?(?:selected postcode|search (?:centre|center|location|postcode)|centre of search)$/i.test(from)
  )
    return null;
  const distance = Number(m[1]);
  if (!Number.isFinite(distance)) return null;
  return { distance, distanceText: excerpt, distanceSource: 'website' };
}

// These are navigation hints for the browser agent, never evidence of a match.
// Leave user-provided results URLs and resolved templates alone.
export function portalStart(site, postcode, miles) {
  const url = website(site);
  if (!url || url.pathname !== '/' || url.search) return site;
  const host = cleanHost(url.hostname);
  const radius = [0.25, 0.5, 1, 3, 5, 10, 15, 20, 30, 40].find(n => n >= miles);
  if (!radius) return site;
  if (host === 'rightmove.co.uk') {
    url.pathname = '/property-for-sale/find.html';
    url.searchParams.set('searchLocation', postcode);
    url.searchParams.set('useLocationIdentifier', 'false');
    url.searchParams.set('sortType', '6');
  } else if (host === 'zoopla.co.uk' || host === 'onthemarket.com') {
    url.pathname = '/for-sale/property/' + postcode.toLowerCase().replace(/\s+/g, '-') + '/';
  } else return site;
  url.searchParams.set('radius', String(radius));
  return url.href;
}
