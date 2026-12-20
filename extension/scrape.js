// Reads the listing on the current page. The popup runs scrapeListing() inside the page (MAIN
// world, so it can see the portal's own data), so this function must stay self-contained:
// no imports and no outside variables. It never changes the page.
//
// Order of trust: the portal's own page data (Rightmove, Zoopla, OnTheMarket), then schema.org
// JSON-LD, then Open Graph / meta tags, then the visible text. Anything not found stays null so
// the popup can show it as blank rather than guess.

/* eslint-disable no-unused-vars */
function scrapeListing() {
  const POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;
  const out = {
    portal: null, listingId: null, url: location.href.split('#')[0].split('?')[0], address: null, postcode: null,
    postcodePartial: false, price: null, priceQualifier: null, beds: null, bathrooms: null, propertyType: null,
    tenure: null, leaseYears: null, floorArea: null, epc: null, agent: null, description: null, listedOn: null,
    reduced: false, lat: null, lon: null, features: [], councilTax: null, readers: [],
  };
  const str = (v) => (v === null || v === undefined ? '' : String(v)).replace(/\s+/g, ' ').trim();
  const num = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const m = str(v).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    return m ? Number(m[0]) : null;
  };
  const stripHtml = (h) => {
    const d = document.createElement('div');
    d.innerHTML = String(h || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|li|div)>/gi, '\n');
    return (d.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  };
  const set = (k, v) => { if ((out[k] === null || out[k] === '' || out[k] === undefined) && v !== null && v !== undefined && v !== '' && !(typeof v === 'number' && !Number.isFinite(v))) out[k] = v; };
  const type = (t) => {
    t = str(t).toLowerCase();
    if (!t) return null;
    if (/semi[-\s]?detached/.test(t)) return 'semi-detached';
    if (/end[-\s]of[-\s]terrace|mid[-\s]terrace|terrace|town ?house|cottage/.test(t)) return 'terraced';
    if (/bungalow/.test(t)) return 'bungalow';
    if (/\bdetached/.test(t)) return 'detached';
    if (/flat|apartment|maisonette|studio|penthouse|duplex/.test(t)) return 'flat';
    return null;
  };
  const tenure = (t) => {
    t = str(t).toLowerCase();
    if (/share of freehold/.test(t)) return 'share-of-freehold';
    if (/leasehold/.test(t)) return 'leasehold';
    if (/freehold/.test(t)) return 'freehold';
    return null;
  };
  const sqftToM2 = (v) => (v ? Math.round(v * 0.092903) : null);
  const setPostcode = (pc) => {
    const m = str(pc).match(POSTCODE);
    if (m) { if (!out.postcode || out.postcodePartial) { out.postcode = `${m[1]} ${m[2]}`.toUpperCase(); out.postcodePartial = false; } return true; }
    return false;
  };
  const setOutcode = (oc) => { const o = str(oc).toUpperCase(); if (o && !out.postcode && /^[A-Z]{1,2}\d[A-Z\d]?$/.test(o)) { out.postcode = o; out.postcodePartial = true; } };
  const ukDate = (s) => { const m = str(s).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; };
  const host = location.hostname.replace(/^www\./, '');

  // ---------- Rightmove: window.__PAGE_MODEL (flattened JSON) or the older window.PAGE_MODEL ----------
  if (/(^|\.)rightmove\.co\.uk$/.test(host)) {
    out.portal = 'rightmove';
    out.listingId = (location.pathname.match(/\/properties\/(\d{6,12})/) || [])[1] || null;
    if (out.listingId) out.url = `https://www.rightmove.co.uk/properties/${out.listingId}`;
    let pd = null;
    try {
      const pm = window.__PAGE_MODEL;
      if (pm && typeof pm.data === 'string') {
        const arr = JSON.parse(pm.data);
        const memo = new Map();
        const h = (i) => {
          if (typeof i !== 'number') return i;
          if (i < 0) return null;
          if (memo.has(i)) return memo.get(i);
          const v = arr[i];
          let o;
          if (Array.isArray(v)) { o = []; memo.set(i, o); v.forEach((x) => o.push(h(x))); } else if (v && typeof v === 'object') { o = {}; memo.set(i, o); for (const k of Object.keys(v)) o[k] = h(v[k]); } else { o = v; memo.set(i, o); }
          return o;
        };
        pd = h(0)?.propertyData || null;
      } else if (pm?.propertyData) pd = pm.propertyData;
      if (!pd && window.PAGE_MODEL?.propertyData) pd = window.PAGE_MODEL.propertyData;
    } catch (e) { /* fall through to the generic readers */ }
    if (pd) {
      out.readers.push('rightmove');
      const a = pd.address || {};
      set('address', str(a.displayAddress));
      if (a.outcode && a.incode) setPostcode(`${a.outcode} ${a.incode}`); else setOutcode(a.outcode);
      set('price', num(pd.prices?.primaryPrice));
      set('priceQualifier', str(pd.prices?.displayPriceQualifier) || null);
      set('beds', num(pd.bedrooms));
      set('bathrooms', num(pd.bathrooms));
      set('propertyType', type(pd.propertySubType));
      set('tenure', tenure(pd.tenure?.tenureType));
      if (Number(pd.tenure?.yearsRemainingOnLease) > 0) set('leaseYears', Number(pd.tenure.yearsRemainingOnLease));
      const sizing = (pd.sizings || []).find((s) => /sqm|m2/i.test(s.unit)) || (pd.sizings || []).find((s) => /sqft|ft/i.test(s.unit));
      if (sizing) set('floorArea', /sqm|m2/i.test(sizing.unit) ? Math.round(num(sizing.minimumSize ?? sizing.maximumSize)) : sqftToM2(num(sizing.minimumSize ?? sizing.maximumSize)));
      set('agent', str(pd.customer?.branchDisplayName || pd.customer?.companyName) || null);
      set('description', stripHtml(pd.text?.description));
      out.features = (pd.keyFeatures || []).map(str).filter(Boolean);
      const upd = str(pd.listingHistory?.listingUpdateReason);
      if (/reduced/i.test(upd)) out.reduced = true;
      if (/added/i.test(upd)) set('listedOn', ukDate(upd));
      set('councilTax', str(pd.livingCosts?.councilTaxBand) || null);
      set('lat', num(pd.location?.latitude));
      set('lon', num(pd.location?.longitude));
    }
  }

  // ---------- Zoopla: JSON in the page's scripts (Next.js stream) ----------
  if (/(^|\.)zoopla\.co\.uk$/.test(host)) {
    out.portal = 'zoopla';
    out.listingId = (location.pathname.match(/\/details\/(?:\w+\/)?(\d{5,12})/) || [])[1] || null;
    if (out.listingId) out.url = `https://www.zoopla.co.uk/for-sale/details/${out.listingId}/`;
    const all = [...document.scripts].filter((s) => !s.type || s.type === 'text/javascript').map((s) => s.textContent).join('\n').replace(/\\"/g, '"');
    // Only read the block about this listing: the page also holds nearby places with postcodes.
    const pick = (re) => { const m = all.match(re); return m ? m[1] : null; };
    const t = pick(/"tenure":"([a-z_ -]+)"/i);
    if (t || all.includes('"numBedrooms"')) out.readers.push('zoopla');
    set('tenure', tenure(t?.replace(/_/g, ' ')));
    set('beds', num(pick(/"numBedrooms":(\d+)/)));
    set('bathrooms', num(pick(/"numBathrooms":(\d+)/)));
    set('agent', pick(/"branchName":"([^"]{2,120})"/));
    const sqft = num(pick(/"sizeSqft":(\d+)/));
    if (sqft) set('floorArea', sqftToM2(sqft));
    const epc = pick(/"epcRating":"([A-G])"/i);
    if (epc) set('epc', epc.toUpperCase());
    set('lat', num(pick(/"location":\{"coordinates":\{"latitude":(-?[\d.]+)/)));
    set('lon', num(pick(/"location":\{"coordinates":\{"latitude":-?[\d.]+,"longitude":(-?[\d.]+)/)));
    const oc = pick(/"location":\{"coordinates":\{[^{}]*\},"outcode":"([A-Z0-9]{2,4})"/i);
    const addrEl = document.querySelector('address');
    if (addrEl) set('address', str(addrEl.innerText || addrEl.textContent));
    if (oc) setOutcode(oc);
    else setOutcode((str(out.address).match(/\b([A-Z]{1,2}\d[A-Z\d]?)$/) || [])[1]);
    const lease = (document.body.innerText.match(/leasehold[^\n]{0,40}?(\d{2,4})\s*years? (?:remaining|left)/i) || [])[1];
    if (lease) set('leaseYears', Number(lease));
    const bullets = pick(/"features":\{"bullets":(\[[^\]]*\])/);
    try { if (bullets) out.features = JSON.parse(bullets).map(str).filter(Boolean).slice(0, 20); } catch (e) { /* ignore */ }
    if (/"chainFree":true/.test(all) && !out.features.some((f) => /chain/i.test(f))) out.features.push('Chain free');
  }

  // ---------- OnTheMarket: __NEXT_DATA__ redux state ----------
  if (/(^|\.)onthemarket\.com$/.test(host)) {
    out.portal = 'onthemarket';
    out.listingId = (location.pathname.match(/\/details\/(\d{5,12})/) || [])[1] || null;
    if (out.listingId) out.url = `https://www.onthemarket.com/details/${out.listingId}/`;
    try {
      const pr = JSON.parse(document.getElementById('__NEXT_DATA__').textContent).props.pageProps.initialReduxState.property;
      if (pr && pr.id) {
        out.readers.push('onthemarket');
        set('address', str(pr.displayAddress));
        set('price', num(pr.priceRaw) || num(pr.price));
        set('priceQualifier', str(pr.priceQualifier) || null);
        set('beds', num(pr.bedrooms));
        set('bathrooms', num(pr.bathrooms));
        set('propertyType', type(pr.humanisedPropertyType || pr.propertyTitle));
        const ten = (pr.keyInfo || []).find((k) => /tenure/i.test(k.title))?.value;
        set('tenure', tenure(ten));
        const left = str(ten).match(/(\d{2,4})\s*yrs?\s*left/i);
        if (left) set('leaseYears', Number(left[1]));
        const ct = (pr.keyInfo || []).find((k) => /council tax/i.test(k.title))?.value;
        if (ct) set('councilTax', str(ct).replace(/^band\s*/i, ''));
        if (/^[A-G]$/i.test(pr.epc?.rating || '')) set('epc', pr.epc.rating.toUpperCase());
        set('agent', str(pr.agent?.name || pr.agent?.companyName) || null);
        set('description', stripHtml(pr.description || pr.summary));
        out.features = (pr.features || []).map((f) => str(f.feature || f)).filter(Boolean);
        if (/reduced/i.test(str(pr.daysSinceAddedReduced))) out.reduced = true;
        set('lat', num(pr.location?.lat));
        set('lon', num(pr.location?.lon));
        if (pr.postcode) setPostcode(pr.postcode);
      }
    } catch (e) { /* generic readers below */ }
  }

  // ---------- schema.org JSON-LD (most agent sites and Zoopla) ----------
  const LISTING_TYPES = /RealEstateListing|Residence|House|SingleFamilyResidence|Apartment|Accommodation|Place|Offer|Product|Bungalow|Flat/i;
  const nodes = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    nodes.push(n);
    if (n['@graph']) walk(n['@graph']);
    for (const k of ['mainEntity', 'itemOffered', 'about', 'containsPlace']) if (n[k]) walk(n[k]);
  };
  document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => { try { walk(JSON.parse(s.textContent)); } catch (e) { /* bad JSON on page */ } });
  for (const n of nodes) {
    const ty = [].concat(n['@type'] || []).join(' ');
    if (!LISTING_TYPES.test(ty)) continue;
    const offers = [].concat(n.offers || [])[0];
    const price = num(offers?.price ?? offers?.priceSpecification?.price ?? n.price);
    const addr = n.address || n.itemOffered?.address || n.location?.address;
    // Skip the site describing itself (e.g. a Product called "OnTheMarket.com" with no price or address).
    if (!price && !addr && !n.numberOfRooms && !n.numberOfBedrooms && !n.additionalProperty) continue;
    out.readers.includes('json-ld') || out.readers.push('json-ld');
    set('price', price);
    if (addr && typeof addr === 'object') {
      set('address', [addr.streetAddress, addr.addressLocality].map(str).filter(Boolean).join(', ') || null);
      if (!setPostcode(addr.postalCode)) setOutcode(addr.postalCode);
    } else if (typeof addr === 'string') set('address', str(addr));
    const extra = [].concat(n.additionalProperty || []);
    const prop = (re) => extra.find((p) => re.test(str(p.name)))?.value;
    set('beds', num(n.numberOfBedrooms ?? prop(/bed/i) ?? n.numberOfRooms));
    set('bathrooms', num(n.numberOfBathroomsTotal ?? prop(/bath/i)));
    set('floorArea', n.floorSize ? (/(FTK|sq ?ft)/i.test(str(n.floorSize.unitCode || n.floorSize.unitText)) ? sqftToM2(num(n.floorSize.value)) : num(n.floorSize.value)) : null);
    set('tenure', tenure(prop(/tenure/i)));
    set('propertyType', type(prop(/type/i) || ty.replace(/RealEstateListing|Offer|Product|Place|Residence|Accommodation/g, '') || n.name));
    set('description', stripHtml(n.description));
    if (n.datePosted) set('listedOn', str(n.datePosted).slice(0, 10));
    set('lat', num(n.geo?.latitude ?? n.location?.geo?.latitude));
    set('lon', num(n.geo?.longitude ?? n.location?.geo?.longitude));
    const seller = offers?.seller || offers?.offeredBy || n.provider || n.broker;
    if (seller?.name) set('agent', str(seller.name));
    if (!out.address && n.name) {
      const nm = str(n.name).replace(/^.*?\bfor (sale|rent)\b\s*(in\s*)?/i, '');
      if (nm && nm !== str(n.name)) set('address', nm);
    }
  }

  // ---------- Open Graph, meta tags and the title ----------
  const meta = (k) => document.querySelector(`meta[property="${k}"],meta[name="${k}"]`)?.content || '';
  const ogTitle = str(meta('og:title') || document.title);
  const ogDesc = str(meta('og:description') || meta('description'));
  const headline = `${ogTitle} ${ogDesc}`;
  if (!out.price) { const m = headline.match(/£\s?([\d,]{5,11})(?!\s*(?:pcm|pw|per|a month|a week))/i); if (m) set('price', num(m[1])); }
  if (out.beds === null) { const m = headline.match(/(\d{1,2})\s*(?:-|\s)?bed(?:room)?s?\b/i); if (m) set('beds', Number(m[1])); else if (/\bstudio\b/i.test(headline)) set('beds', 0); }
  set('propertyType', type(headline));
  if (!out.agent) { const m = ogDesc.match(/\bfrom ([A-Z][^.]{2,80})\./); if (m) set('agent', str(m[1])); }
  if (!out.address) {
    // "2 bed flat for sale in Amory Close, Oxford OX4" or "Amory Close, Oxford OX4, 2 bed flat for sale, £200,000"
    const m = ogTitle.match(/for sale (?:in|at) ([^£|–-]{5,120}?)(?:\s*[,|–-]\s*£|\s*\||\s*-\s*[A-Z]|$)/i) || ogTitle.match(/^([^£|]{5,120}?),\s*\d+\s*bed/i);
    if (m) set('address', str(m[1]).replace(/,\s*$/, ''));
  }

  // ---------- Visible page text (last resort; agent sites) ----------
  const text = (document.querySelector('main') || document.body)?.innerText || '';
  if (!out.postcode || out.postcodePartial) {
    // Prefer a postcode next to the address, then one in the title or heading.
    const h1 = str(document.querySelector('h1')?.innerText);
    if (!setPostcode(out.address) && !setPostcode(h1) && !setPostcode(ogTitle) && !out.postcode) {
      const m = text.slice(0, 4000).match(POSTCODE);
      if (m) setPostcode(m[0]);
    }
  }
  if (!out.address) {
    const h1 = str(document.querySelector('h1')?.innerText);
    if (h1 && h1.length < 160 && !/£/.test(h1)) set('address', h1);
  }
  if (!out.price) { const m = text.match(/(?:guide price|offers (?:in excess of|over|in the region of)|asking price|price)?\s*£\s?([\d,]{5,11})(?!\s*(?:pcm|pw|per|a month|a week))/i); if (m) set('price', num(m[1])); }
  if (out.beds === null) { const m = text.match(/(\d{1,2})\s*(?:-|\s)?bed(?:room)?s?\b/i); if (m) set('beds', Number(m[1])); }
  if (!out.tenure) set('tenure', tenure((text.match(/\b(share of freehold|leasehold|freehold)\b/i) || [])[0]));
  if (out.tenure === 'leasehold' && !out.leaseYears) { const m = text.match(/(\d{2,4})\s*years?\s*(?:remaining|left|unexpired)/i); if (m) set('leaseYears', Number(m[1])); }
  if (!out.floorArea) {
    const m2 = text.match(/([\d,.]{2,7})\s*(?:sq\.?\s*m\b|m²|square met(?:re|er)s)/i);
    const ft = text.match(/([\d,]{3,6})\s*(?:sq\.?\s*ft|ft²|square feet)/i);
    if (m2) set('floorArea', Math.round(num(m2[1]))); else if (ft) set('floorArea', sqftToM2(num(ft[1])));
  }
  if (!out.epc) { const m = text.match(/\bEPC(?:\s*rating)?\s*(?:[:\-–]|is)?\s*([A-G])\b/i); if (m) set('epc', m[1].toUpperCase()); }
  if (!out.councilTax) { const m = text.match(/council tax(?:\s*band)?\s*[:\-–]?\s*(?:band\s*)?([A-H])\b/i); if (m) set('councilTax', m[1].toUpperCase()); }
  if (!out.description) set('description', str(ogDesc) || null);
  if (!out.propertyType) set('propertyType', type(text.slice(0, 3000)));
  if (/\b(reduced|price cut|price reduction|now only)\b/i.test(`${headline} ${(out.features || []).join(' ')}`)) out.reduced = true;
  if (out.address && out.postcode) {
    // Keep the postcode in its own field: drop it (or its first half) from the end of the address.
    const [oc, ic] = out.postcode.split(' ');
    out.address = out.address.replace(new RegExp(`,?\\s*${oc}${ic ? `(\\s*${ic})?` : ''}\\s*$`, 'i'), '').trim() || out.address;
  }
  if (!out.portal) out.portal = null;
  out.readers.push('page');
  out.pageTitle = ogTitle.slice(0, 200);
  if (out.description) out.description = out.description.slice(0, 4000);
  return out;
}

function scrapeGmail() {
  // Reads the open Gmail conversation: each expanded message (sender, recipients, date, text) and
  // the signed-in account, so the popup can offer every other person in it as a contact.
  // Self-contained (runs in the page). Gmail's class names: .adn = an expanded message,
  // .gD = sender, .g2 = recipient, .a3s = body, h2.hP = subject, .g3 = date.
  const str = (v) => (v === null || v === undefined ? '' : String(v)).replace(/\s+/g, ' ').trim();
  const EMAIL = /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i;
  const out = {
    senderName: '', senderEmail: '', company: '', subject: '', bodyText: '',
    messageId: null, threadRef: null, receivedAt: null, url: location.href,
    account: '', messages: [], people: [],
  };

  // The signed-in address: in the title ("Inbox - me@x.com - Gmail") or the account button.
  out.account = (str(document.title).match(EMAIL)?.[1]
    || str(document.querySelector('a[aria-label*="@"][href*="accounts.google.com"], a[aria-label*="Google Account"]')?.getAttribute('aria-label')).match(EMAIL)?.[1]
    || '').toLowerCase();

  const h2 = document.querySelector('h2.hP, [data-thread-perm-id] h2, .ha h2');
  out.subject = str(h2?.innerText || h2?.textContent || '');

  const person = (el) => {
    const email = str(el.getAttribute('email') || el.getAttribute('data-hovercard-id') || '').toLowerCase();
    if (!EMAIL.test(email)) return null;
    let name = str(el.getAttribute('name') || el.innerText || el.textContent || '');
    if (name.toLowerCase() === email) name = '';
    return { name, email };
  };

  const nodes = [...document.querySelectorAll('.adn')].filter((m) => m.offsetParent !== null);
  for (const m of nodes) {
    const from = m.querySelector('.gD[email]') ? person(m.querySelector('.gD[email]')) : null;
    if (!from) continue;
    const to = [...m.querySelectorAll('.g2[email], .hb [email]')].map(person).filter(Boolean);
    const bodyEl = m.querySelector('.a3s.aiL') || m.querySelector('.a3s');
    const dateEl = m.querySelector('span.g3[title], .g3');
    const rawDate = dateEl?.getAttribute('title') || dateEl?.getAttribute('aria-label') || '';
    const idNode = m.querySelector('[data-legacy-message-id], [data-message-id]') || m.closest('[data-legacy-message-id], [data-message-id]');
    out.messages.push({
      from, to,
      bodyText: (bodyEl?.innerText || bodyEl?.textContent || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 6000),
      receivedAt: rawDate && !Number.isNaN(Date.parse(rawDate)) ? new Date(rawDate).toISOString() : null,
      messageId: idNode?.getAttribute('data-legacy-message-id') || idNode?.getAttribute('data-message-id') || null,
    });
  }
  // Collapsed messages still show their sender.
  const seen = new Map();
  const add = (p, role) => {
    if (!p || p.email === out.account) return;
    const was = seen.get(p.email);
    if (!was) seen.set(p.email, { ...p, role });
    else if (!was.name && p.name) was.name = p.name;
  };
  for (const m of [...out.messages].reverse()) add(m.from, 'from');
  for (const el of document.querySelectorAll('[role="main"] .gD[email], [role="main"] .zF[email], [role="main"] .yP[email]')) add(person(el), 'from');
  for (const m of out.messages) for (const p of m.to) add(p, 'to');
  out.people = [...seen.values()];

  // The default: the newest message someone else sent.
  const last = [...out.messages].reverse().find((m) => m.from.email !== out.account) || out.messages[out.messages.length - 1];
  if (last) {
    out.senderName = last.from.name;
    out.senderEmail = last.from.email;
    out.bodyText = last.bodyText.slice(0, 4000);
    out.messageId = last.messageId;
    out.receivedAt = last.receivedAt;
  } else if (out.people[0]) {
    out.senderName = out.people[0].name;
    out.senderEmail = out.people[0].email;
  }
  const threadNode = document.querySelector('[data-legacy-thread-id], [data-thread-perm-id]');
  out.threadRef = threadNode?.getAttribute('data-legacy-thread-id') || threadNode?.getAttribute('data-thread-perm-id') || (location.hash.split('/').pop() || null);
  return out;
}

if (typeof module !== 'undefined') module.exports = { scrapeListing, scrapeGmail };
