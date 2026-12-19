// The popup: read the page, let the owner check the fields, then save a Lead deal in NectarOS.
import { api, hasServerPermission, loadSettings, originPattern } from './settings.js';

const $ = (id) => document.getElementById(id);
const FIELDS = ['address', 'postcode', 'price', 'beds', 'propertyType', 'nation', 'tenure', 'leaseYears', 'floorArea', 'agent', 'epc', 'notes', 'url'];
let settings;
let listing = {};
let existing = null;

function show(kind, html) {
  const el = $('status');
  el.className = `note ${kind}`;
  el.innerHTML = html;
  el.classList.remove('hidden');
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const gbp = (n) => (Number.isFinite(Number(n)) && n !== null ? `£${Number(n).toLocaleString('en-GB')}` : '—');
const openTab = (url) => chrome.tabs.create({ url });
const dealUrl = (id) => `${settings.server}/#/deal/${encodeURIComponent(id)}`;
const emailUrl = (id) => `${settings.server}/#/email/${encodeURIComponent(id)}`;
const contactUrl = (id) => `${settings.server}/#/contact/${encodeURIComponent(id)}`;
let gmailClip = {};

$('open-settings').addEventListener('click', (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-open]');
  if (a) { e.preventDefault(); openTab(a.dataset.open); }
});

function notesFrom(l) {
  const parts = [];
  if (l.priceQualifier) parts.push(`Price: ${l.priceQualifier}`);
  if (l.features?.length) parts.push(`Key features: ${l.features.join('; ')}`);
  if (l.councilTax) parts.push(`Council tax band ${l.councilTax}`);
  if (l.bathrooms) parts.push(`${l.bathrooms} bathroom${l.bathrooms > 1 ? 's' : ''}`);
  if (l.description) parts.push(l.description.slice(0, 1500));
  return parts.join('\n');
}

function fill(l) {
  const v = {
    address: l.address || '', postcode: l.postcode || '', price: l.price ?? '', beds: l.beds ?? '', propertyType: l.propertyType || '',
    nation: 'england', tenure: l.tenure || '', leaseYears: l.leaseYears ?? '', floorArea: l.floorArea ?? '', agent: l.agent || '',
    epc: l.epc || '', notes: notesFrom(l), url: l.url || '',
  };
  for (const k of FIELDS) $(k).value = v[k];
  // Highlight what the page didn't give us, so it's obvious what to check or fill in.
  for (const k of ['address', 'postcode', 'price', 'beds', 'propertyType', 'tenure']) $(k).classList.toggle('blank', !$(k).value || (k === 'postcode' && l.postcodePartial));
  $('signals').innerHTML = [l.reduced ? 'Price reduced' : null, ...(l.features || []).filter((f) => /chain|cash|auction|modernis|refurb|investor|tenant/i.test(f)).slice(0, 4)]
    .filter(Boolean).map((s) => `<span class="chip">${esc(s)}</span>`).join('');
  const readers = (l.readers || []).filter((r) => r !== 'page');
  const NAMES = { rightmove: 'Rightmove\'s listing data', zoopla: 'Zoopla\'s listing data', onthemarket: 'OnTheMarket\'s listing data', 'json-ld': 'the page\'s structured data' };
  $('readers').textContent = readers.length ? `Read from ${readers.map((r) => NAMES[r] || r).join(' and ')}, plus the page text.` : 'No listing data on this page: read from the visible text, so check every field.';
  if (l.reduced) $('price-hint').textContent = 'Marked as reduced on the listing';
  $('price-hint').classList.toggle('hidden', !l.reduced);
}

function fillGmail(g) {
  $('gmail-sender-name').value = g.senderName || '';
  $('gmail-sender-email').value = g.senderEmail || '';
  $('gmail-company').value = g.company || '';
  $('gmail-subject').value = g.subject || '';
  $('gmail-body').value = g.bodyText || '';
  $('gmail-sender-email').classList.toggle('blank', !g.senderEmail);
}

async function postcodeHelp(l) {
  const hint = $('postcode-hint');
  // A full postcode: look up which nation it's in (stamp duty differs in Wales and Scotland).
  const full = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i.test($('postcode').value.trim());
  try {
    if (full) {
      const r = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent($('postcode').value.trim())}`).then((x) => x.json());
      const c = String(r?.result?.country || '').toLowerCase();
      if (['england', 'wales', 'scotland'].includes(c)) $('nation').value = c;
      return;
    }
    if (l.lat && l.lon) {
      const r = await fetch(`https://api.postcodes.io/postcodes?lon=${l.lon}&lat=${l.lat}&limit=1&radius=300`).then((x) => x.json());
      const near = r?.result?.[0];
      if (!near) return;
      hint.innerHTML = `The listing hides the full postcode. Nearest to the map pin: <b>${esc(near.postcode)}</b> <button type="button" class="ghost" id="use-pc">use it</button> (an estimate: check it)`;
      hint.classList.remove('hidden');
      $('use-pc').addEventListener('click', () => {
        $('postcode').value = near.postcode;
        $('postcode').classList.remove('blank');
        const c = String(near.country || '').toLowerCase();
        if (['england', 'wales', 'scotland'].includes(c)) $('nation').value = c;
        hint.innerHTML = 'Estimated from the map pin: check it before you offer.';
      });
    } else if (l.postcodePartial) {
      hint.textContent = 'Only the first half of the postcode is on the listing.';
      hint.classList.remove('hidden');
    }
  } catch { /* postcodes.io unreachable: leave the field as it is */ }
}

async function checkExisting(l) {
  const q = new URLSearchParams();
  for (const k of ['portal', 'listingId', 'url', 'address', 'postcode']) if (l[k] && !(k === 'postcode' && l.postcodePartial)) q.set(k, l[k]);
  try {
    existing = (await api(settings, 'GET', `/api/intake/listings/match?${q}`)).deal;
  } catch (e) {
    show('bad', esc(e.message));
    return false;
  }
  if (existing) {
    show('warn', `Already in NectarOS${existing.stage ? ` (${esc(existing.stage)})` : ''}, asking ${gbp(existing.askingPrice)}. <a href="#" data-open="${esc(dealUrl(existing.id))}">Open the deal</a>. Saving again records a new asking price if it has changed.`);
    $('save').textContent = 'Update asking price';
  } else {
    show('info', 'Check the fields, then save. Blank or yellow fields weren\'t on the page.');
  }
  return true;
}

function payload() {
  const n = (k) => { const v = $(k).value.replace(/[£,\s]/g, ''); return v === '' ? null : Number(v); };
  const t = (k) => $(k).value.trim() || null;
  return {
    portal: listing.portal || null, listingId: listing.listingId || null, url: t('url'),
    address: t('address'), postcode: t('postcode'), price: n('price'), beds: n('beds'), propertyType: t('propertyType'),
    tenure: t('tenure'), leaseYears: n('leaseYears'), floorArea: n('floorArea'), epc: t('epc'), nation: t('nation'),
    agent: t('agent'), notes: t('notes'), description: (listing.description || '').slice(0, 2000) || null,
    listedOn: listing.listedOn || null, reduced: !!listing.reduced,
  };
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = payload();
  if (!body.address) { show('bad', 'Add an address first.'); return; }
  if (body.price !== null && !Number.isFinite(body.price)) { show('bad', 'The asking price should be a number.'); return; }
  $('save').disabled = true;
  try {
    const r = await api(settings, 'POST', '/api/intake/listings', { via: 'extension', listings: [body] });
    const d = r.deals?.[0];
    if (!d) { show('bad', 'NectarOS skipped this listing: it needs at least an address or a link.'); return; }
    const link = `<a href="#" data-open="${esc(dealUrl(d.id))}">Open the deal</a>`;
    if (d.change === 'new') show('ok', `Saved as a new Lead. ${link}`);
    else if (d.change === 'reduced' || d.change === 'increased') show('ok', `Asking price ${d.change} from ${gbp(d.was)} to ${gbp(d.price)}. ${link}`);
    else show('ok', `Already saved and the price hasn't changed. ${link}`);
    $('save').textContent = 'Saved';
  } catch (err) {
    show('bad', esc(err.message));
    $('save').disabled = false;
  }
});

$('gmail-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const senderEmail = $('gmail-sender-email').value.trim();
  if (!senderEmail) { show('bad', 'Enter a sender email address first.'); return; }
  $('gmail-save').disabled = true;
  try {
    const r = await api(settings, 'POST', '/api/email/clip', {
      senderName: $('gmail-sender-name').value.trim() || null,
      senderEmail,
      company: $('gmail-company').value.trim() || null,
      subject: $('gmail-subject').value.trim() || null,
      bodyText: $('gmail-body').value.trim() || '',
      messageId: gmailClip.messageId || null,
      threadRef: gmailClip.threadRef || null,
      receivedAt: gmailClip.receivedAt || null,
      url: gmailClip.url || null,
      pushFuture: $('gmail-push-future').checked,
    });
    const emailLink = r.id ? `<a href="#" data-open="${esc(emailUrl(r.id))}">Open email</a>` : '';
    const contactLink = r.contact_id ? `<a href="#" data-open="${esc(contactUrl(r.contact_id))}">${r.contact_added ? 'New contact' : 'Open contact'}</a>` : '';
    const futureMsg = r.pushed_future ? ' Future emails from this sender will be followed.' : '';
    show('ok', `${r.duplicate ? 'Already saved in NectarOS.' : 'Saved email & contact to NectarOS.'}${futureMsg} ${[emailLink, contactLink].filter(Boolean).join(' · ')}`);
    $('gmail-save').textContent = 'Saved';
  } catch (err) {
    show('bad', esc(err.message));
    $('gmail-save').disabled = false;
  }
});

async function start() {
  settings = await loadSettings();
  if (!settings.server) {
    show('warn', 'Set your NectarOS address first. <a href="#" id="go-settings">Open settings</a>');
    $('go-settings').addEventListener('click', (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });
    return;
  }
  if (!(await hasServerPermission(settings.server))) {
    show('warn', `Chrome needs your OK to reach ${esc(settings.server)}. <button type="button" class="ghost" id="allow">Allow</button>`);
    $('allow').addEventListener('click', async () => {
      if (await chrome.permissions.request({ origins: [originPattern(settings.server)] })) start();
    });
    return;
  }
  // ?tab=<id> lets the end-to-end check (test/e2e.mjs) open the popup as a page; normally it's the active tab.
  const forced = Number(new URLSearchParams(location.search).get('tab'));
  const [tab] = forced ? [await chrome.tabs.get(forced)] : await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:/.test(tab.url || '')) { show('warn', 'Open a property listing or Gmail thread, then click the NectarOS button again.'); return; }

  const isGmail = /^https:\/\/mail\.google\.com\//i.test(tab.url || '');
  if (isGmail) {
    document.querySelector('.bar h1').textContent = 'Gmail Contact & Email';
    $('form').classList.add('hidden');
    try {
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: scrapeGmail });
      gmailClip = res?.result || {};
    } catch (e) {
      show('bad', `Couldn't read Gmail: ${esc(e.message)}`);
      return;
    }
    fillGmail(gmailClip);
    $('gmail-form').classList.remove('hidden');
    show('info', gmailClip.senderEmail ? 'Check the contact & email details, then save to NectarOS.' : 'Open an email message in Gmail, or fill in the sender email below.');
    return;
  }

  try {
    // MAIN world so the scraper can read the portal's own page data (window.__PAGE_MODEL and friends).
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: scrapeListing });
    listing = res?.result || {};
  } catch (e) {
    show('bad', `Couldn't read this page: ${esc(e.message)}`);
    return;
  }
  fill(listing);
  $('form').classList.remove('hidden');
  postcodeHelp(listing);
  await checkExisting(listing);
}

start();
