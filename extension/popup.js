// The popup: read the page, let the owner check the fields, then save a Lead deal in NectarOS.
import { api, errorHtml, hasServerPermission, loadSettings, originPattern } from './settings.js';
import { readContact } from './signature.js';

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
let gPerson = null; // the person picked in the Gmail view
const companyUrl = (id) => `${settings.server}/#/company/${encodeURIComponent(id)}`;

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

// Gmail: the people in the open email, newest sender first. Picking one reads their signature
// from their newest message and asks NectarOS what it already has for them.
function gmailPeople(g) {
  const people = (g.people || []).length ? g.people : (g.senderEmail ? [{ name: g.senderName, email: g.senderEmail, role: 'from' }] : []);
  return people.map((p) => {
    const msg = [...(g.messages || [])].reverse().find((m) => m.from?.email === p.email);
    return { ...p, bodyText: msg?.bodyText || '', messageId: msg?.messageId || null, receivedAt: msg?.receivedAt || null };
  });
}

function setBlank(id) { $(id).classList.toggle('blank', !$(id).value.trim()); }

async function pickGmailPerson(p) {
  gPerson = p;
  const read = readContact(p);
  $('g-name').value = read.name || '';
  $('g-email').value = read.email || '';
  $('g-phone').value = read.phone || '';
  $('g-job').value = read.jobTitle || '';
  $('g-notes').value = '';
  $('g-co-name').value = read.company?.name || '';
  $('g-co-website').value = read.company?.website || '';
  $('g-co-phone').value = read.company?.phone || '';
  $('g-co-address').value = read.company?.address || '';
  gPerson.extra = { otherPhone: read.otherPhone, linkedin: read.linkedin };
  ['g-name', 'g-phone', 'g-email'].forEach(setBlank);
  $('g-save-email').closest('label').classList.toggle('hidden', !p.bodyText);
  $('g-save-email').checked = !!p.bodyText;
  $('gmail-push-future').closest('label').classList.toggle('hidden', !p.bodyText);
  $('gmail-save').disabled = false;
  $('gmail-save').textContent = 'Push to NectarOS';
  await lookupGmailPerson(read.email);
}

function companyMode(free, domain) {
  // Personal address (gmail.com...): no company unless the owner asks for one.
  $('g-company-box').classList.toggle('hidden', free);
  $('g-company-off').classList.toggle('hidden', !free);
  if (free) {
    $('g-company-on').checked = false;
    $('g-company-off').innerHTML = `${esc(domain)} is a personal email provider, so there's no company to add. <button type="button" class="ghost" id="g-add-co">Add one anyway</button>`;
    $('g-add-co').addEventListener('click', () => {
      ['g-co-name', 'g-co-website', 'g-co-phone', 'g-co-address'].forEach((id) => { $(id).value = ''; });
      $('g-company-on').checked = true;
      $('g-company-box').classList.remove('hidden');
      $('g-company-fields').classList.remove('hidden');
      $('g-company-off').classList.add('hidden');
    });
  } else {
    $('g-company-on').checked = true;
  }
  $('g-company-fields').classList.toggle('hidden', !$('g-company-on').checked);
}

function stateTag(id, record, url, label) {
  const el = $(id);
  el.classList.remove('hidden');
  el.classList.toggle('new', !record);
  el.innerHTML = record ? `In NectarOS · <a href="#" data-open="${esc(url)}">${esc(label)}</a>` : 'New';
}

async function lookupGmailPerson(email) {
  if (!email) {
    companyMode(false, '');
    show('info', 'Open an email in Gmail, or type the person\'s email address.');
    return;
  }
  let r;
  try {
    r = await api(settings, 'GET', `/api/email/capture-contact?email=${encodeURIComponent(email)}`);
  } catch (e) {
    show('bad', errorHtml(e, settings.server));
    companyMode(false, email.split('@')[1] || '');
    return;
  }
  if (r.freeDomain) {
    // The server's list is the one in Settings: trust it over the reader's guess.
    companyMode(true, r.domain);
  } else {
    companyMode(false, r.domain);
    if (!$('g-co-name').value && !r.company) {
      const read = readContact({ ...gPerson, email }, { freeDomains: [] });
      $('g-co-name').value = read.company?.name || '';
      $('g-co-website').value = $('g-co-website').value || read.company?.website || '';
    }
  }
  stateTag('g-contact-state', r.contact, r.contact ? contactUrl(r.contact.id) : '', 'open');
  if (r.company) {
    stateTag('g-company-state', r.company, companyUrl(r.company.id), r.company.name);
    $('g-co-name').value = r.company.name;
  } else {
    stateTag('g-company-state', null);
  }
  ['g-co-name'].forEach(setBlank);
  show('info', r.contact
    ? 'Already a contact: pushing fills in anything they\'re missing and links the company.'
    : 'Check the details read from the email, then push them to NectarOS.');
}

function fillGmail(g) {
  const people = gmailPeople(g);
  const sel = $('g-person');
  sel.innerHTML = people.map((p, i) => `<option value="${i}">${esc(p.name ? `${p.name} <${p.email}>` : p.email)}${p.role === 'to' ? ' (recipient)' : ''}</option>`).join('');
  $('g-person-row').classList.toggle('hidden', people.length < 2);
  sel.onchange = () => pickGmailPerson(people[Number(sel.value)]);
  $('g-company-on').onchange = () => $('g-company-fields').classList.toggle('hidden', !$('g-company-on').checked);
  $('g-email').onchange = () => { setBlank('g-email'); lookupGmailPerson($('g-email').value.trim().toLowerCase()); };
  return pickGmailPerson(people[0] || { name: '', email: '', bodyText: '' });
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
    show('bad', errorHtml(e, settings.server));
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
    show('bad', errorHtml(err, settings.server));
    $('save').disabled = false;
  }
});

$('gmail-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('g-email').value.trim().toLowerCase();
  if (!email) { show('bad', 'Enter their email address first.'); return; }
  const t = (id) => $(id).value.trim() || null;
  const withCompany = $('g-company-on').checked && !$('g-company-box').classList.contains('hidden');
  if (withCompany && !t('g-co-name')) { show('bad', 'Add the company name, or untick Company.'); return; }
  $('gmail-save').disabled = true;
  try {
    const r = await api(settings, 'POST', '/api/email/capture-contact', {
      contact: { name: t('g-name'), email, phone: t('g-phone'), jobTitle: t('g-job'), notes: t('g-notes'), ...(gPerson?.extra || {}) },
      company: withCompany ? { name: t('g-co-name'), website: t('g-co-website'), phone: t('g-co-phone'), address: t('g-co-address') } : null,
    });
    const links = [`<a href="#" data-open="${esc(contactUrl(r.contact_id))}">${r.contact_added ? 'New contact' : 'Open contact'}</a>`];
    if (r.company_id) links.push(`<a href="#" data-open="${esc(companyUrl(r.company_id))}">${esc(r.company_name)}</a>${r.company_added ? ' (new)' : ''}`);
    const done = [r.contact_added ? 'Contact added' : (r.contact_updated.length ? `Contact updated (${r.contact_updated.join(', ').replace('company_id', 'company link')})` : 'Contact already up to date')];
    if (withCompany) done.push(r.company_added ? 'company added' : (r.company_updated.length ? `company updated (${r.company_updated.join(', ')})` : 'linked to the company'));

    if ($('g-save-email').checked && gPerson?.bodyText) {
      try {
        const c = await api(settings, 'POST', '/api/email/clip', {
          senderName: t('g-name'), senderEmail: email, company: withCompany ? t('g-co-name') : null,
          subject: gmailClip.subject || null, bodyText: gPerson.bodyText, messageId: gPerson.messageId || null,
          threadRef: gmailClip.threadRef || null, receivedAt: gPerson.receivedAt || null, url: gmailClip.url || null,
          pushFuture: $('gmail-push-future').checked,
        });
        done.push(c.duplicate ? 'email was already saved' : 'email saved');
        if (c.id) links.push(`<a href="#" data-open="${esc(emailUrl(c.id))}">Open email</a>`);
        if (c.pushed_future) done.push('future emails will come in');
      } catch (err) {
        done.push(`email not saved: ${err.message}`);
      }
    } else if ($('gmail-push-future').checked) {
      done.push('tick "Also save this email" to follow their future emails');
    }
    show('ok', `${esc(done.join(', '))}. ${links.join(' · ')}`);
    $('gmail-save').textContent = 'Pushed';
  } catch (err) {
    show('bad', errorHtml(err, settings.server));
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
    document.querySelector('.bar h1').textContent = 'Contact to NectarOS';
    $('form').classList.add('hidden');
    try {
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: scrapeGmail });
      gmailClip = res?.result || {};
    } catch (e) {
      show('bad', `Couldn't read Gmail: ${esc(e.message)}`);
      return;
    }
    $('gmail-form').classList.remove('hidden');
    await fillGmail(gmailClip);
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
