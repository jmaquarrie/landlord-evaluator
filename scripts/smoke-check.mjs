#!/usr/bin/env node
// Zero-dependency production smoke check for a live NectarOS URL.
//
// Usage:
//   node scripts/smoke-check.mjs https://your-nectaros.example.com
//   node scripts/smoke-check.mjs https://your-nectaros.example.com --browser

const args = process.argv.slice(2);
const withBrowser = args.includes('--browser');
const target = args.find((a) => !a.startsWith('--'));

if (!target) {
  console.error('Usage: node scripts/smoke-check.mjs <base-url> [--browser]');
  process.exit(1);
}

const baseUrl = target.replace(/\/+$/, '');
const isHttps = baseUrl.startsWith('https://');
const failures = [];

function pass(label, detail = '') {
  console.log(`PASS  ${label}${detail ? ` — ${detail}` : ''}`);
}

function fail(label, detail = '') {
  console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  failures.push(`${label}${detail ? `: ${detail}` : ''}`);
}

async function check(label, fn) {
  try {
    await fn();
  } catch (e) {
    fail(label, e?.message || String(e));
  }
}

await check('GET /api/health', async () => {
  const res = await fetch(`${baseUrl}/api/health`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  if (!body?.ok) throw new Error(`Unexpected body: ${JSON.stringify(body)}`);
  pass('GET /api/health', body.version ? `v${String(body.version).replace(/^v/, '')}` : 'ok');

  const required = ['x-content-type-options', 'x-frame-options', 'content-security-policy'];
  if (isHttps) required.push('strict-transport-security');
  const missing = required.filter((h) => !res.headers.get(h));
  if (missing.length) fail('Security headers', `missing: ${missing.join(', ')}`);
  else pass('Security headers', required.join(', '));
});

await check('GET /manifest.webmanifest', async () => {
  const res = await fetch(`${baseUrl}/manifest.webmanifest`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const manifest = await res.json();
  const shortcuts = Array.isArray(manifest.shortcuts) ? manifest.shortcuts.length : 0;
  if (!manifest.name) throw new Error('missing manifest name');
  if (shortcuts < 1) throw new Error('missing PWA shortcuts');
  pass('GET /manifest.webmanifest', `${manifest.name}, ${shortcuts} shortcuts`);
});

await check('GET /sw.js', async () => {
  const res = await fetch(`${baseUrl}/sw.js`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (!text.length) throw new Error('empty service worker');
  pass('GET /sw.js', `${text.length} bytes`);
});

for (const protectedPath of ['/api/users', '/api/events']) {
  await check(`Auth gate ${protectedPath}`, async () => {
    const res = await fetch(`${baseUrl}${protectedPath}`);
    if (res.status !== 401) throw new Error(`expected 401, got ${res.status}`);
    pass(`Auth gate ${protectedPath}`, '401');
  });
}

if (withBrowser) {
  let playwright = null;
  try {
    playwright = await import('playwright');
  } catch {
    console.log('SKIP  Browser check — playwright is not installed (optional).');
  }
  if (playwright?.chromium) {
    const browser = await playwright.chromium.launch();
    try {
      for (const vp of [{ width: 390, height: 844, name: 'mobile' }, { width: 1440, height: 900, name: 'desktop' }]) {
        const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
        const errors = [];
        page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
        page.on('pageerror', (err) => errors.push(err.message));
        await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 30000 });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
        if (errors.length) fail(`Browser ${vp.name} console errors`, errors.join(' | '));
        else pass(`Browser ${vp.name} console`, 'no errors');
        if (overflow) fail(`Browser ${vp.name} overflow`, `horizontal scroll at ${vp.width}px`);
        else pass(`Browser ${vp.name} layout`, 'no horizontal overflow');
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }
}

if (failures.length) {
  console.error(`\nSmoke check failed (${failures.length}).`);
  process.exit(1);
}
console.log('\nAll smoke checks passed.');
