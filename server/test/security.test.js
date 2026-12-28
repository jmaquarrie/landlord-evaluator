// Ways in that must stay shut: getting past sign-in, approving without the owner, and files that run code.
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { createApproval } from '../src/domain/approvals.js';
import { createSignedApprovalLinks } from '../src/domain/recipes/engine.js';
import { MockNotifyProvider, saveProviderSecrets } from '../src/domain/recipes/providers.js';
import { fetchPhotoBuffers } from '../src/domain/researchInbox.js';

const PASSWORD = 'a-long-enough-password';
const ROBOT = 'test-automation-token';
let db, app, dir, owner, member, n8n;
const posted = [];
const env = { SIGN_IN_WEBHOOK_URL: 'https://hook.example.test/in' };
const call = async (method, url, payload, token, headers = {}) => {
  const res = await app.inject({ method, url, payload, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });
  let body = res.body;
  try { body = JSON.parse(res.body); } catch { /* a page */ }
  return { status: res.statusCode, headers: res.headers, body };
};
const statusOf = async (id) => (await db.query('SELECT status FROM approvals WHERE id = $1', [id])).rows[0].status;
const ask = () => createApproval(db, { kind: 'other', title: 'Email <b>Sam</b>', summary: 'About the boiler' }, { actor: 'test' });

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'security-'));
  await mkdir(path.join(dir, 'dist'));
  await writeFile(path.join(dir, 'dist/index.html'), '<!doctype html><html><head><script>var a = 1;</script></head><body>App</body></html>');
  app = await buildApp({ db, attachmentsDir: path.join(dir, 'files'), staticDir: path.join(dir, 'dist'), apiToken: ROBOT, agent: { notify: null, askAi: null, env },
    fetchImpl: async (url, init) => { posted.push({ url: String(url), body: init?.body }); return new Response('{}'); } });
  owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Owner', password: PASSWORD })).body.token;
  await call('POST', '/api/users', { email: 'member@example.test', name: 'Member', password: PASSWORD, role: 'member' }, owner);
  member = (await call('POST', '/api/auth/login', { email: 'member@example.test', password: PASSWORD })).body.token;
  n8n = http.createServer((req, res) => res.end('the editor'));
  await new Promise((done) => n8n.listen(0, '127.0.0.1', done));
}, 60000);
afterAll(async () => { await app.close(); await db.close(); n8n.close(); await rm(dir, { recursive: true, force: true }); });

describe('signing in', () => {
  it('can’t be skipped by writing the address another way', async () => {
    for (const url of ['/api/users', '/%61pi/users', '/ap%69/users', '/%61%70%69/users', '/api%2Fusers', '/API/users', '//api/users', '/./api/users', '/x/../api/users', '/api/health/../users', '/api/calendar/feed/../../users',
      '/api/users;x', '/api/approvals/signed/%2e%2e/users', '/%61pi/config/export', '/api/%75sers', 'http://x/api/users', '/api/users?/api/health'])
      expect([400, 401, 403, 404], url).toContain((await call('GET', url)).status);
    expect((await call('GET', '/%61pi/users', undefined, member)).status).not.toBe(200);
    for (const url of ['/%61pi/statements', '/%61pi/emails', '/%61pi/freeagent/status', '/api/%65mails', '/api/stat%65ments']) expect([401, 403, 404], url).toContain((await call('GET', url, undefined, member)).status);
    expect((await call('GET', '/api/users', undefined, owner)).status).toBe(200);
  });

  it('is needed by every route except the few that check something else', async () => {
    const open = ['/api/health', '/api/auth/status', '/api/auth/setup', '/api/auth/login', '/api/auth/link', '/api/auth/link/redeem', '/api/auth/passkeys/login/options', '/api/auth/passkeys/login/verify', '/api/freeagent/callback', '/api/storage/gdrive/callback', '/api/google/callback', '/api/recipes/webhooks/telegram',
      '/api/calendar/feed/:file', '/api/approvals/signed/:token', '/api/whatsapp/webhook', '/api/public/sign/:token', '/api/public/sign/:token/file', '/api/public/sign/:token/certificate', '/api/public/share/:token', '/api/public/share/:token/unlock', '/api/public/share/:token/pdf', '/webhooks/calls/:provider', '/webhooks/sms/:provider'];
    const at = [];
    let checked = 0;
    for (const line of app.printRoutes({ commonPrefix: false }).split('\n')) {
      const m = line.match(/^([│ ]*)(?:├──|└──) (.*?)(?: \(([^)]*)\))?\s*$/);
      if (!m) continue;
      at.length = m[1].length / 4;
      at.push(m[2]);
      const url = at.join('');
      if (!/^\/(api|webhooks|dev)\//.test(url) || open.includes(url)) continue;
      for (const method of (m[3] || '').split(', ').filter((x) => ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(x))) {
        expect((await call(method, url.replace(/:\w+/g, 'x').replace('*', '/x'), method === 'GET' ? undefined : {})).status, `${method} ${url}`).toBe(401);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(350);
  });

  it('refuses unknown emails and wrong passwords alike, and a new password signs other devices out', async () => {
    const wrong = await call('POST', '/api/auth/login', { email: 'member@example.test', password: 'not-the-password' });
    const none = await call('POST', '/api/auth/login', { email: 'nobody@example.test', password: 'not-the-password' });
    expect([wrong.status, wrong.body]).toEqual([none.status, none.body]);
    const other = (await call('POST', '/api/auth/login', { email: 'member@example.test', password: PASSWORD })).body.token;
    expect((await call('POST', '/api/auth/password', { current: 'wrong', next: PASSWORD }, member)).status).toBe(401);
    expect((await call('POST', '/api/auth/password', { current: PASSWORD, next: PASSWORD }, member)).status).toBe(200);
    expect((await call('GET', '/api/auth/me', undefined, other)).status).toBe(401);
    expect((await call('GET', '/api/auth/me', undefined, member)).status).toBe(200);
  });

  it('never emails a sign-in link that points where the request says', async () => {
    await call('PUT', '/api/config/settings/sign_in', { value: { magicLinks: true } }, owner);
    const bad = () => call('POST', '/api/auth/link', { email: 'owner@example.test' }, null, { origin: 'https://evil.example.test' });
    expect((await bad()).status).toBe(404);
    env.PUBLIC_URL = 'https://home.example.test';
    try {
      expect((await bad()).status).toBe(200);
      const sent = posted.find((p) => p.url === env.SIGN_IN_WEBHOOK_URL);
      expect(JSON.parse(sent.body).url).toMatch(/^https:\/\/home\.example\.test\/#/);
    } finally { delete env.PUBLIC_URL; }
  });
});

describe('approving needs the owner', () => {
  it('the automation token can’t make itself an owner or take over the approval keys', async () => {
    const id = (await call('GET', '/api/users', undefined, ROBOT)).body.find((u) => u.role === 'owner').id;
    expect((await call('POST', '/api/users', { email: 'x@example.test', name: 'X', password: PASSWORD, role: 'owner' }, ROBOT)).status).toBe(403);
    expect((await call('PATCH', `/api/users/${id}`, { password: PASSWORD }, ROBOT)).status).toBe(403);
    expect((await call('DELETE', `/api/users/${id}`, undefined, ROBOT)).status).toBe(403);
    expect((await call('PUT', '/api/settings/providers', { telegramWebhookSecret: 'mine' }, ROBOT)).status).toBe(403);
    expect((await call('PUT', '/api/config/settings/workflows', { value: { url: 'https://evil.example.test' } }, ROBOT)).status).toBe(403);
    expect((await call('POST', '/api/config/import', { format: 'nectaros-config', settings: [{ key: 'recipe_providers', value: {} }] }, ROBOT)).status).toBe(403);
  });

  it('opening a link only shows it, and pressing the button answers', async () => {
    const a = await ask();
    const { links } = await createSignedApprovalLinks(db, a.id);
    const at = `/api/approvals/signed/${links[0].token}`;
    for (const accept of ['text/html', 'application/json', '*/*']) {
      const seen = await call('GET', at, undefined, null, { accept });
      expect(seen.status).toBe(200);
      if (accept === 'text/html') { expect(seen.body).toContain('Email &lt;b&gt;Sam'); expect(seen.body).toContain('<form method="post">'); }
    }
    expect(await statusOf(a.id)).toBe('pending');
    const done = await app.inject({ method: 'POST', url: at, headers: { accept: 'text/html', 'content-type': 'application/x-www-form-urlencoded' }, payload: '' });
    expect(done.statusCode).toBe(200);
    expect(await statusOf(a.id)).toBe('approved');
    expect((await call('GET', at)).status).toBe(410);
  });

  it('Telegram buttons do nothing until there is a secret', async () => {
    const a = await ask();
    const press = (headers) => call('POST', '/api/recipes/webhooks/telegram', { callback_query: { id: 'c', data: `ap:${a.id}:approve`, message: { chat: { id: 1 } } } }, null, headers);
    expect((await press()).status).toBe(403);
    await saveProviderSecrets(db, { telegramWebhookSecret: 'tg-secret' });
    expect((await press()).status).toBe(403);
    expect(await statusOf(a.id)).toBe('pending');
    expect((await press({ 'x-telegram-bot-api-secret-token': 'tg-secret' })).status).toBe(200);
    expect(await statusOf(a.id)).toBe('approved');
  });

  it('practice calls and texts can’t come from outside', async () => {
    for (const url of ['/webhooks/calls/mock', '/webhooks/sms/mock']) {
      expect((await call('POST', url, { from: '07700900123' })).status).toBe(401);
      expect((await call('POST', url, { from: '07700900123' }, member)).status).toBe(403);
    }
  });

  it('approval links are never written to a recipe’s log', async () => {
    await new MockNotifyProvider({ db }).push({ title: 'T', message: 'M', actions: [{ label: 'Approve', decision: 'approve', token: 'RAW-TOKEN', url: 'https://x.example.test/RAW-TOKEN' }] });
    expect(JSON.stringify((await db.query('SELECT detail FROM recipe_audit_events')).rows)).not.toContain('RAW-TOKEN');
  });
});

describe('pages and files', () => {
  it('a file that could run code is saved, never opened', async () => {
    const property = (await call('POST', '/api/entities', { name: 'Sample Homes Ltd', kind: 'ltd' }, owner)).body;
    const send = async (name, type) => {
      const res = await app.inject({ method: 'POST', url: `/api/attachments/entity/${property.id}`, headers: { authorization: `Bearer ${owner}`, 'content-type': 'multipart/form-data; boundary=xx' },
        payload: `--xx\r\ncontent-disposition: form-data; name="file"; filename="${name}"\r\ncontent-type: ${type}\r\n\r\n<script>1</script>\r\n--xx--\r\n` });
      return call('GET', `/api/attachments/file/${res.json()[0].id}`, undefined, owner);
    };
    for (const [name, type] of [['a.html', 'text/html'], ['a.svg', 'image/svg+xml'], ['a.xml', 'application/xhtml+xml'], ['a.pdf', 'text/html;application/pdf']]) {
      const { headers } = await send(name, type);
      expect(headers['content-type'], type).toBe('application/octet-stream');
      expect(headers['content-disposition']).toMatch(/^attachment/);
    }
    const pdf = (await send('a.pdf', 'application/pdf')).headers;
    expect(pdf['content-type']).toBe('application/pdf');
    expect(pdf['content-disposition']).toMatch(/^inline/);
  });

  it('the page only runs its own scripts and can’t be shown inside another site', async () => {
    const { headers } = await call('GET', '/');
    expect(headers['content-security-policy']).toMatch(/script-src 'self' 'sha256-[\w+/=]+' https:\/\/apis\.google\.com;/);
    expect(headers['content-security-policy']).toContain("frame-ancestors 'self'");
    expect(headers['x-frame-options']).toBe('SAMEORIGIN');
    expect((await call('GET', '/api/health')).headers['x-content-type-options']).toBe('nosniff');
  });

  it('the workflow editor address only ever reaches the editor', async () => {
    await call('PUT', '/api/config/settings/workflows', { value: { url: `http://127.0.0.1:${n8n.address().port}/` } }, owner);
    expect((await call('GET', '/api/hermes/n8n-proxy/rest/x', undefined, owner)).body).toBe('the editor');
    for (const to of ['https://evil.example.test/x', 'http://169.254.169.254/x', 'http:%2F%2Fevil.example.test/x', '%5C%5Cevil.example.test/x', '%09//evil.example.test/x'])
      expect((await call('GET', `/api/hermes/n8n-proxy/${to}`, undefined, owner)).status, to).toBe(400);
  });

  it('private calendar addresses stay with the owner', async () => {
    await call('PUT', '/api/config/settings/calendar_inbound_sync', { value: { personalCalendarUrl: 'https://cal.example.test/SECRET' } }, owner);
    for (const url of ['/api/config/settings', '/api/config/settings?history=true']) {
      expect(JSON.stringify((await call('GET', url, undefined, member)).body)).not.toContain('SECRET');
      expect(JSON.stringify((await call('GET', url, undefined, owner)).body)).toContain('SECRET');
    }
  });

  it('listing photos never come from inside the home network', async () => {
    const asked = [];
    const photo = () => new Response('abc', { headers: { 'content-type': 'image/jpeg' } });
    const fetchImpl = async (url) => {
      asked.push(url);
      if (url.endsWith('/moved')) return new Response(null, { status: 302, headers: { location: 'http://192.168.1.1/admin' } });
      if (url.endsWith('/cdn')) return new Response(null, { status: 302, headers: { location: 'https://img.example.com/2.jpg' } });
      return photo();
    };
    const got = await fetchPhotoBuffers(['https://a.example.com/1.jpg', 'https://a.example.com/moved', 'https://a.example.com/cdn', 'http://127.0.0.1/x'], { fetchImpl });
    expect(got).toHaveLength(2);
    expect(asked.some((u) => /192\.168|127\.0/.test(u))).toBe(false);
  });
});
