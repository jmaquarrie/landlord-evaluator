// End-to-end check of the extension against a local NectarOS server and two sample agent pages.
// Needs Playwright with Chromium (not a project dependency). From the repo root:
//   npm run server &            # API on :8787, in-memory database
//   node extension/test/e2e.mjs
// It loads a copy of the extension with a fixed id and access to every site, signs in, reads each
// sample page through the real popup and saves it, then checks the deal on the server.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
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
const assert = (ok, msg) => { if (!ok) throw new Error(`FAIL: ${msg}`); console.log(`ok - ${msg}`); };

// Owner account (first run only; a second run just signs in).
await fetch(`${API}/api/auth/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD, name: 'Test Owner' }) });

// Sample pages on a local port.
const pages = createServer(async (req, res) => {
  try { res.end(await readFile(path.join(here, path.basename(req.url)))); } catch { res.statusCode = 404; res.end(); }
}).listen(8099);

// Copy of the extension with a fixed id and every host allowed (no permission prompts in a test).
const dir = await mkdtemp(path.join(tmpdir(), 'nectaros-ext-'));
await cp(path.join(here, '..'), dir, { recursive: true, filter: (p) => !p.includes(`${path.sep}test`) });
const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const der = publicKey.export({ type: 'spki', format: 'der' });
const id = [...createHash('sha256').update(der).digest('hex').slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
manifest.key = der.toString('base64');
manifest.host_permissions = ['<all_urls>'];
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
  console.log('\nAll extension checks passed');
} finally {
  await ctx.close();
  pages.close();
}
