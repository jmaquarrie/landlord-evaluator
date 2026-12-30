// End-to-end check of the extension against a local NectarOS server and two sample agent pages.
// Needs Playwright with Chromium (not a project dependency). From the repo root:
//   npm run server &            # API on :8787, in-memory database
//   node extension/test/e2e.mjs
// Two-step sign-in gets switched on for the test account, so start a fresh server for each run.
// It loads a copy of the extension with a fixed id and access to every site, signs in, reads each
// sample page through the real popup and saves it, then checks the deal on the server.
import { createRequire } from 'node:module';
import { createServer, request } from 'node:http';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { generateKeyPairSync, createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright'); // works with a global install too
const here = path.dirname(fileURLToPath(import.meta.url));
const API = process.env.NECTAROS_URL || 'http://127.0.0.1:8787';
const EMAIL = 'owner@example.test';
const PASSWORD = 'e2e-test-password-1';
const { codeAt } = await import('../../server/src/domain/twoStep.js');
const assert = (ok, msg) => { if (!ok) throw new Error(`FAIL: ${msg}`); console.log(`ok - ${msg}`); };

// Owner account (two-step sign-in must be off, so a new server).
await fetch(`${API}/api/auth/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD, name: 'Test Owner' }) });

// Sample pages on a local port.
const pages = createServer(async (req, res) => {
  try { res.end(await readFile(path.join(here, path.basename(req.url)))); } catch { res.statusCode = 404; res.end(); }
}).listen(8099);

// NectarOS behind a sign-in page on another site, as Cloudflare Access does it: no pass, no entry.
const target = new URL(API);
const GATE = 'http://localhost:8098';
const gate = createServer((req, res) => {
  if (!/PASS=yes/.test(req.headers.cookie || '')) { res.writeHead(302, { location: 'https://login.example.invalid/' }); res.end(); return; }
  req.pipe(request({ host: target.hostname, port: target.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }));
}).listen(8098);

// Copy of the extension with a fixed id and every host allowed (no permission prompts in a test).
const dir = await mkdtemp(path.join(tmpdir(), 'nectaros-ext-'));
await cp(path.join(here, '..'), dir, { recursive: true, filter: (p) => !p.includes(`${path.sep}test`) });
const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const der = publicKey.export({ type: 'spki', format: 'der' });
const id = [...createHash('sha256').update(der).digest('hex').slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
manifest.key = der.toString('base64');
manifest.host_permissions = ['http://127.0.0.1/*', 'http://localhost/*', 'https://mail.google.com/*', 'https://api.postcodes.io/*'];
await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest));

const ctx = await chromium.launchPersistentContext('', {
  headless: true, channel: 'chromium',
  args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
});
try {
  const options = await ctx.newPage();
  await options.goto(`chrome-extension://${id}/options.html`);
  await options.fill('#server', API);
  await options.click('#save-server');
  await options.waitForSelector('#status.ok, #status.bad');
  assert(/Connected/.test(await options.textContent('#status')), `options page reaches the server (${await options.textContent('#status')})`);
  await options.fill('#email', EMAIL);
  await options.fill('#password', PASSWORD);
  await options.click('#sign-in');
  await options.waitForFunction(() => /Signed in/.test(document.getElementById('status').textContent));
  assert(true, 'signs in');

  // Two-step sign-in, through the sign-in page. The app is open in the same browser throughout.
  const post = async (url, body, bearer) => (await fetch(`${API}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body) })).json();
  const said = async (re) => {
    await options.waitForFunction((x) => new RegExp(x).test(document.getElementById('status').textContent), re.source, { timeout: 8000 })
      .catch(async () => { throw new Error(`FAIL: wanted ${re}, got "${await options.textContent('#status')}"`); });
    assert(true, `says "${(await options.textContent('#status')).trim()}"`);
  };
  const appSession = (await post('/api/auth/login', { email: EMAIL, password: PASSWORD })).token;
  const { key } = await post('/api/auth/two-step/begin', { password: PASSWORD }, appSession);
  const step = Math.floor(Date.now() / 30000);
  const { recovery } = await post('/api/auth/two-step/confirm', { code: codeAt(key, step - 1) }, appSession);
  assert(recovery?.length === 8, 'two-step sign-in is on for the account');
  await options.click('#sign-out');
  await said(/Signed out/);
  await options.fill('#server', GATE);
  await options.click('#save-server');
  await said(/has its own sign-in page/);
  assert(await options.getAttribute('#status a', 'href') === GATE, 'links to the sign-in page');
  if (process.env.SHOTS) await options.screenshot({ path: path.join(process.env.SHOTS, 'sign-in-page.png') });
  await ctx.addCookies([
    { name: 'PASS', value: 'yes', url: GATE, httpOnly: true, sameSite: 'Lax' },
    { name: 'nectar_session', value: appSession, url: GATE, httpOnly: true, sameSite: 'Lax' },
  ]);
  await options.click('#save-server');
  await said(/Connected\. Now sign in/);
  await options.fill('#email', EMAIL);
  await options.fill('#password', PASSWORD);
  assert(await options.isHidden('#code'), 'no code box until it is needed');
  await options.click('#sign-in');
  await said(/Enter the code from your authenticator app/);
  if (process.env.SHOTS) await options.screenshot({ path: path.join(process.env.SHOTS, 'code.png') });
  await options.fill('#code', '000000');
  await options.press('#code', 'Enter');
  await said(/That code is wrong/);
  await options.fill('#code', codeAt(key, Math.floor(Date.now() / 30000)));
  await options.click('#sign-in');
  await said(/^Signed in\./);
  assert((await ctx.cookies(GATE)).find((c) => c.name === 'nectar_session')?.value === appSession, 'the app stays signed in as it was');

  const token = (await options.evaluate(() => chrome.storage.local.get('token'))).token;
  const read = async (file) => {
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:8099/${file}`);
    const tabId = await options.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0].id, page.url());
    const popup = await ctx.newPage();
    await popup.goto(`chrome-extension://${id}/popup.html?tab=${tabId}`);
    await popup.waitForSelector('#form:not(.hidden)');
    await popup.waitForSelector('#status.info, #status.warn, #status.bad');
    const values = await popup.evaluate(() => Object.fromEntries([...document.querySelectorAll('input,select,textarea')].map((e) => [e.id, e.value])));
    return { popup, values };
  };

  const a = await read('agent-site.html');
  assert(a.values.address === '12 Sample Street, Sampletown', `agent site address (${a.values.address})`);
  assert(a.values.postcode === 'CF10 1AA', 'agent site postcode');
  assert(a.values.price === '95000', 'agent site price');
  assert(a.values.beds === '3', 'agent site beds');
  assert(a.values.propertyType === 'terraced', `agent site type (${a.values.propertyType})`);
  assert(a.values.tenure === 'freehold' && a.values.epc === 'E' && a.values.floorArea === '84', `agent site tenure/EPC/area (${a.values.tenure}/${a.values.epc}/${a.values.floorArea})`);
  assert(a.values.agent === 'Example Estates', 'agent site agent');
  if (process.env.SHOTS) await a.popup.locator('body').screenshot({ path: path.join(process.env.SHOTS, 'popup.png') });
  await a.popup.selectOption('#nation', 'wales');
  await a.popup.click('#save');
  await a.popup.waitForSelector('#status.ok');
  assert(/new Lead/.test(await a.popup.textContent('#status')), 'saves a new Lead');
  if (process.env.SHOTS) await a.popup.locator('body').screenshot({ path: path.join(process.env.SHOTS, 'popup-saved.png') });
  const dealId = await a.popup.getAttribute('#status a[data-open]', 'data-open').then((u) => decodeURIComponent(u.split('/deal/')[1]));
  const deal = await (await fetch(`${API}/api/deals/${dealId}`, { headers: { Authorization: `Bearer ${token}` } })).json();
  assert(deal.data.askingPrice === 95000 && deal.data.nation === 'wales' && deal.data.source === 'extension', 'deal on the server has the reviewed fields');
  assert(deal.data.signals.includes('modernisation') && deal.data.signals.includes('no-chain'), 'signals detected from the description');

  const again = await read('agent-site.html');
  assert(/Already in NectarOS/.test(await again.popup.textContent('#status')), 'second visit says it is already saved');

  const p = await read('plain-site.html');
  assert(p.values.address === 'Flat 4, 9 Example Road, Sampletown', `plain page address (${p.values.address})`);
  assert(p.values.postcode === 'AB1 2CD' && p.values.price === '120000' && p.values.beds === '2', 'plain page postcode, price, beds');
  assert(p.values.propertyType === 'flat' && p.values.tenure === 'leasehold' && p.values.leaseYears === '89' && p.values.floorArea === '58', 'plain page type, lease, area');
  // Gmail: a cut-down conversation served at mail.google.com.
  await ctx.route('https://mail.google.com/**', async (route) => route.fulfill({ contentType: 'text/html', body: await readFile(path.join(here, 'gmail.html')) }));
  const mail = await ctx.newPage();
  await mail.goto('https://mail.google.com/mail/u/0/#inbox/FMfcgzQ');
  const mailTab = await options.evaluate(async () => (await chrome.tabs.query({ url: 'https://mail.google.com/*' }))[0].id);
  const g = await ctx.newPage();
  await g.goto(`chrome-extension://${id}/popup.html?tab=${mailTab}`);
  await g.waitForSelector('#gmail-form:not(.hidden)');
  await g.waitForFunction(() => /Check the details|Already a contact/.test(document.getElementById('status').textContent));
  const gv = await g.evaluate(() => Object.fromEntries([...document.querySelectorAll('input,select,textarea')].map((e) => [e.id, e.type === 'checkbox' ? e.checked : e.value])));
  assert(gv['g-email'] === 'jane.doe@acme-lettings.co.uk' && gv['g-name'] === 'Jane Doe', `Gmail picks the newest other sender (${gv['g-email']})`);
  assert(gv['g-phone'] === '07700 900123' && gv['g-job'] === 'Senior Lettings Negotiator', `Gmail reads phone and job title (${gv['g-phone']} / ${gv['g-job']})`);
  assert(gv['g-co-name'] === 'Acme Lettings Ltd' && gv['g-co-address'] === '1 Sample Road, Leeds LS1 1AA' && gv['g-co-phone'] === '0113 496 0000', `Gmail reads the company (${gv['g-co-name']} / ${gv['g-co-address']})`);
  const options2 = await g.$$eval('#g-person option', (o) => o.map((x) => x.textContent));
  assert(options2.length === 2 && options2.some((t) => /bob\.builder@gmail\.com/.test(t)) && !options2.some((t) => /me@example/.test(t)), `offers the other people, not me (${options2.join(' | ')})`);
  if (process.env.SHOTS) await g.locator('body').screenshot({ path: path.join(process.env.SHOTS, 'gmail.png') });
  await g.click('#gmail-save');
  await g.waitForSelector('#status.ok, #status.bad');
  const gs = await g.textContent('#status');
  assert(/Contact added, company added, email saved/.test(gs), `pushes contact, company and email (${gs})`);
  if (process.env.SHOTS) await g.locator('body').screenshot({ path: path.join(process.env.SHOTS, 'gmail-saved.png') });
  const contactId = await g.getAttribute('#status a[data-open*="/contact/"]', 'data-open').then((u) => decodeURIComponent(u.split('/contact/')[1]));
  const contact = await (await fetch(`${API}/api/contacts/${contactId}`, { headers: { Authorization: `Bearer ${token}` } })).json();
  assert(contact.company === 'Acme Lettings Ltd' && contact.company_id && contact.phone === '07700 900123', 'contact on the server is linked to the company');

  // A personal address: no company offered.
  await g.selectOption('#g-person', '1');
  await g.waitForFunction(() => /personal email provider/.test(document.getElementById('g-company-off').textContent));
  assert(await g.isHidden('#g-company-box'), 'no company for a gmail.com address');
  assert(await g.isHidden('#g-save-email'), 'recipient has no message of their own to save');
  if (process.env.SHOTS) await g.locator('body').screenshot({ path: path.join(process.env.SHOTS, 'gmail-personal.png') });
  console.log('\nAll extension checks passed');
} finally {
  await ctx.close();
  pages.close();
  gate.close();
}
