// Hermes chat, FreeAgent categories and explanations, area data (EPC, planning, ONS rents),
// Google Drive storage, sign-in links and approval webhooks.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { apiBase, contextNote, parseAgent } from '../src/domain/hermes.js';
import { setKey } from '../src/domain/hermes.js';
import { matchEpc, normaliseEpc, normalisePostcode } from '../src/domain/areaData.js';

const TOKEN = 'tok';
const ENV = { HERMES_URL: 'http://hermes.test:8642', HERMES_KEY: 'hk', EPC_API_KEY: 'ek', SIGN_IN_WEBHOOK_URL: 'http://n8n.test/webhook/sign-in', PUBLIC_URL: 'https://app.example', GDRIVE_CLIENT_ID: 'gid', GDRIVE_CLIENT_SECRET: 'gsecret', GDRIVE_REDIRECT_URI: 'http://localhost/api/storage/gdrive/callback', GDRIVE_API_KEY: 'pk', GDRIVE_APP_ID: '1234' };
let db;
let app;
let dir;
const seen = [];
const routes = [];
const on = (test, handler) => routes.push({ test, handler });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fakeFetch = async (url, init = {}) => {
  seen.push({ url: String(url), init });
  const r = routes.find((x) => x.test(String(url), init));
  if (!r) return new Response('not found', { status: 404 });
  return r.handler(String(url), init);
};
const call = async (method, url, payload, headers = {}) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${TOKEN}`, ...headers } });
  const type = res.headers['content-type'] || '';
  return { status: res.statusCode, body: type.includes('json') ? JSON.parse(res.body) : res.body, headers: res.headers };
};
// Changing these needs a signed-in owner (security.test.js); here they are only the starting point.
const saved = (key, value) => db.query("INSERT INTO settings (key, effective_from, value) VALUES ($1, '1900-01-01', $2) ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value", [key, JSON.stringify(value)]);
const events = (text) => text.split('\n\n').filter(Boolean).map((block) => {
  const ev = /event: (\w+)/.exec(block)?.[1];
  const data = /data: (.*)/.exec(block)?.[1];
  return { event: ev, data: data ? JSON.parse(data) : null };
});

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'att-'));
  app = await buildApp({ db, apiToken: TOKEN, attachmentsDir: dir, statementAi: null, fetchImpl: fakeFetch, agent: { notify: null, askAi: null, env: ENV } });
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('Hermes chat', () => {
  it('reads agent ids and addresses', () => {
    expect(apiBase('http://h:8642')).toBe('http://h:8642/v1');
    expect(apiBase('http://h:8642/v1/')).toBe('http://h:8642/v1');
    expect(apiBase('h:8642')).toBe(null);
    expect(parseAgent('env::work')).toEqual({ connection: 'env', model: 'work' });
    expect(parseAgent('nope')).toBe(null);
    expect(contextNote({ page: '#/property/p1', recordType: 'property', recordId: 'p1', title: '12 Sample Street' })).toContain('12 Sample Street');
  });

  it('lists agents from every connection, with keys kept on the server', async () => {
    on((u) => u === 'http://hermes.test:8642/v1/models', (_u, init) =>
      init.headers.authorization === 'Bearer hk' ? json({ object: 'list', data: [{ id: 'hermes-agent' }] }) : json({ error: 'no' }, 401));
    on((u) => u === 'http://work.test:8643/v1/models', (_u, init) =>
      init.headers.authorization === 'Bearer wk' ? json({ data: [{ id: 'work' }] }) : json({ error: 'no' }, 401));
    await saved('hermes_chat', { connections: [{ id: 'work', label: 'Work profile', url: 'http://work.test:8643' }], agent: null, historyMessages: 4, sendPageContext: true, systemPrompt: 'Be brief.' });
    let cfg = (await call('GET', '/api/hermes/config')).body;
    expect(cfg.connections.map((c) => [c.id, c.hasKey])).toEqual([['env', true], ['work', false]]);
    let agents = (await call('GET', '/api/hermes/agents')).body;
    expect(agents.agents.map((a) => a.id)).toEqual(['env::hermes-agent']);
    expect(agents.errors[0].error).toMatch(/key was refused/);
    expect((await call('PUT', '/api/hermes/connections/work/key', { key: 'wk' })).status).toBe(403); // a person's job
    await setKey(db, 'work', 'wk');
    agents = (await call('GET', '/api/hermes/agents')).body;
    expect(agents.agents.map((a) => a.id)).toEqual(['env::hermes-agent', 'work::work']);
    cfg = (await call('GET', '/api/hermes/config')).body;
    expect(JSON.stringify(cfg)).not.toContain('wk');
    await expect(setKey(db, 'env', 'x')).rejects.toThrow(/server settings/);
  });

  it('streams an answer, keeps the conversation and sends history and page context', async () => {
    const bodies = [];
    on((u) => u === 'http://work.test:8643/v1/chat/completions', (_u, init) => {
      bodies.push(JSON.parse(init.body));
      const chunks = ['data: {"choices":[{"delta":{"content":"You have "}}]}\n\n', 'data: {"choices":[{"delta":{"content":"2 properties."}}]}\n\n',
        'data: {"choices":[],"usage":{"prompt_tokens":30,"completion_tokens":5}}\n\n', 'data: [DONE]\n\n'];
      const stream = new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(new TextEncoder().encode(x)); c.close(); } });
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });
    expect((await call('POST', '/api/hermes/chat', { message: 'hi' })).body).toContain('Pick a Hermes agent');
    const cfg = (await call('GET', '/api/config/settings')).body;
    void cfg;
    await saved('hermes_chat', { connections: [{ id: 'work', label: 'Work profile', url: 'http://work.test:8643' }], agent: 'work::work', historyMessages: 4, sendPageContext: true, systemPrompt: 'Be brief.' });
    const r = await call('POST', '/api/hermes/chat', { message: 'How many properties?', context: { page: '#/portfolio', title: 'Portfolio' } });
    expect(r.status).toBe(200);
    const ev = events(r.body);
    expect(ev.map((e) => e.event)).toEqual(['start', 'delta', 'delta', 'done']);
    expect(ev[3].data.message.content).toBe('You have 2 properties.');
    expect(bodies[0].model).toBe('work');
    expect(bodies[0].stream).toBe(true);
    expect(bodies[0].messages[0].role).toBe('system');
    expect(bodies[0].messages[0].content).toContain('Be brief.');
    expect(bodies[0].messages[0].content).toContain('Portfolio');
    const convoId = ev[0].data.conversationId;
    await call('POST', '/api/hermes/chat', { conversationId: convoId, message: 'And loans?' });
    expect(bodies[1].messages.filter((m) => m.role !== 'system').map((m) => m.content)).toEqual(['How many properties?', 'You have 2 properties.', 'And loans?']);
    const convo = (await call('GET', `/api/hermes/conversations/${convoId}`)).body;
    expect(convo.messages).toHaveLength(4);
    expect(convo.agent).toBe('work::work');
    const usage = (await db.query("SELECT * FROM ai_usage WHERE job = 'chat'")).rows;
    expect(usage[0].prompt_tokens).toBe(30);
    expect((await call('GET', '/api/hermes/conversations')).body[0].messages).toBe(4);
  });

  it('saves a clear message when Hermes is down, and members cannot chat', async () => {
    on((u) => u === 'http://hermes.test:8642/v1/chat/completions', () => { throw new Error('connect ECONNREFUSED'); });
    const r = await call('POST', '/api/hermes/chat', { message: 'hello', agent: 'env::hermes-agent' });
    const ev = events(r.body);
    expect(ev.at(-1).data.message.ok).toBe(false);
    expect(ev.at(-1).data.message.content).toMatch(/Couldn't reach Hermes/);
    const setup = (await call('GET', '/api/hermes/setup')).body;
    expect(setup.mcp).toContain('connectors/hermes-mcp/index.js');
    expect(setup.env).toContain('API_SERVER_ENABLED=true');
  });
});

describe('area data: EPC, planning, ONS rents', () => {
  let prop;
  beforeAll(async () => {
    const co = (await call('POST', '/api/entities', { name: 'Company B Ltd', kind: 'ltd_company' })).body;
    prop = (await call('POST', '/api/properties', { entity_id: co.id, name: '12 Sample Street', address: '12 Sample Street, Sampletown', postcode: 'ab12cd', acquired_on: '2024-01-01' })).body;
    expect(prop.id).toBeTruthy();
    on((u) => u.startsWith('https://api.postcodes.io/postcodes/AB12CD'), () => json({ result: { latitude: 53.1, longitude: -1.5, admin_district: 'Sample District', codes: { admin_district: 'E07000001' } } }));
    on((u) => u.startsWith('https://www.planning.data.gov.uk/entity.json'), (u) => {
      const q = new URL(u).searchParams;
      expect(q.getAll('dataset')).toContain('article-4-direction-area');
      return json({ entities: [
        { dataset: 'article-4-direction-area', name: 'Sample HMO Article 4', 'permitted-development-rights': '3L' },
        { dataset: 'conservation-area', name: 'Old Town' },
        { dataset: 'conservation-area', name: 'Gone', 'end-date': '2020-01-01' },
      ] });
    });
    on((u) => u.startsWith('https://api.get-energy-performance-data.communities.gov.uk/api/domestic/search'), (_u, init) =>
      init.headers.authorization === 'Bearer ek' ? json({ data: [
        { certificateNumber: '0000-1111', addressLine1: '12 Sample Street', postTown: 'Sampletown', postcode: 'AB1 2CD', currentEnergyEfficiencyBand: 'D', registrationDate: '2019-05-01' },
        { certificateNumber: '0000-2222', addressLine1: '12 Sample Street', postTown: 'Sampletown', postcode: 'AB1 2CD', currentEnergyEfficiencyBand: 'C', registrationDate: '2023-03-10' },
        { certificateNumber: '0000-3333', addressLine1: '14 Sample Street', postTown: 'Sampletown', postcode: 'AB1 2CD', currentEnergyEfficiencyBand: 'E', registrationDate: '2024-01-01' },
      ] }) : json({}, 401));
  });

  it('reads both EPC formats and matches the right house', () => {
    expect(normalisePostcode('ab12cd')).toBe('AB1 2CD');
    expect(normalisePostcode('nope')).toBe(null);
    const legacy = normaliseEpc({ 'lmk-key': 'x', address: '3 Old Road', 'current-energy-rating': 'c', 'lodgement-date': '2020-02-03', 'total-floor-area': '71' });
    expect(legacy).toMatchObject({ certificate: 'x', band: 'C', lodged: '2020-02-03', expires: '2030-02-03', floorArea: 71 });
    const certs = [{ address: '14 Sample Street', lodged: '2024-01-01' }, { address: '12 Sample Street', lodged: '2023-03-10' }];
    expect(matchEpc(certs, '12 Sample Street').lodged).toBe('2023-03-10');
    expect(matchEpc(certs, '99 Other Road')).toBe(null);
  });

  it('imports ONS rents from CSV', async () => {
    const csv = 'Time period,Area code,Area name,Bedrooms,Rental price\nOct 2026,E07000001,Sample District,All,900\nNov 2026,E07000001,Sample District,All,925\nNov 2026,E07000001,Sample District,Three bedrooms,1010\n,,,,\nbad,E07000001,Sample District,All,x';
    const preview = (await call('POST', '/api/area/rents/import', { text: csv })).body;
    expect(preview.count).toBe(3);
    expect(preview.rows[2]).toMatchObject({ bedrooms: '3', month: '2026-11-01', rent: 1010 });
    const saved = (await call('POST', '/api/area/rents/import', { text: csv, preview: false })).body;
    expect(saved.saved).toBe(3);
    expect((await call('GET', '/api/area/rents')).body[0]).toMatchObject({ area_name: 'Sample District', rows: 3 });
  });

  it('looks up a property and records its EPC as a compliance check', async () => {
    const r = await call('POST', `/api/properties/${prop.id}/area-data`, { beds: 3 });
    expect(r.status).toBe(200);
    expect(r.body.location).toMatchObject({ district: 'Sample District' });
    expect(r.body.epc.match).toMatchObject({ certificate: '0000-2222', band: 'C', expires: '2033-03-10' });
    expect(r.body.planning.constraints.map((c) => c.label)).toEqual(['Article 4 direction', 'Conservation area']);
    expect(r.body.planning.constraints[0].blocksHmo).toBe(true);
    expect(r.body.rents.beds).toMatchObject({ rent: 1010, bedrooms: '3' });
    expect(r.body.rents.all.rent).toBe(925);
    expect(r.body.errors).toEqual([]);
    const before = seen.length;
    await call('GET', '/api/area?postcode=AB1%202CD&address=12%20Sample%20Street');
    expect(seen.length).toBe(before); // cached
    const c = await call('POST', `/api/properties/${prop.id}/epc-compliance`, { certificate: '0000-2222' });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ rule_key: 'epc', last_done: '2023-03-10', next_due: '2033-03-10' });
  });

  it('says when a source is down rather than inventing data', async () => {
    on((u) => u.startsWith('https://api.postcodes.io/postcodes/ZZ99ZZ'), () => json({ error: 'down' }, 503));
    const r = (await call('GET', '/api/area?postcode=ZZ9%209ZZ')).body;
    expect(r.errors.map((e) => e.source)).toContain('postcodes.io');
    expect(r.planning).toBeUndefined();
  });
});

describe('Google Drive storage', () => {
  const driveFiles = new Map();
  let entityId;
  beforeAll(async () => {
    entityId = (await call('POST', '/api/entities', { name: 'Joint A', kind: 'joint' })).body.id;
    on((u) => u === 'https://oauth2.googleapis.com/token', (_u, init) => {
      const b = new URLSearchParams(init.body);
      if (b.get('client_secret') !== 'gsecret') return json({}, 401);
      if (b.get('grant_type') === 'authorization_code') return json({ access_token: 'ga1', refresh_token: 'gr1', expires_in: 3600 });
      return json({ access_token: 'ga2', expires_in: 3600 });
    });
    on((u, init) => u === 'https://www.googleapis.com/drive/v3/files' && init.method === 'POST', () => json({ id: 'folder1' }));
    on((u) => u.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart'), (_u, init) => {
      const id = `f${driveFiles.size + 1}`;
      const raw = Buffer.from(init.body).toString('utf8');
      expect(raw).toContain('"parents":["folder1"]');
      driveFiles.set(id, raw.split('\r\n\r\n')[2].split('\r\n--')[0]);
      return json({ id });
    });
    on((u) => /\/drive\/v3\/files\/f\d+\?alt=media$/.test(u), (u) => {
      const id = /files\/(f\d+)/.exec(u)[1];
      return driveFiles.has(id) ? new Response(driveFiles.get(id), { status: 200 }) : json({}, 404);
    });
    on((u, init) => /\/drive\/v3\/files\/f\d+$/.test(u) && init.method === 'DELETE', (u) => { driveFiles.delete(/files\/(f\d+)/.exec(u)[1]); return new Response(null, { status: 204 }); });
  });

  const upload = async (name, text) => {
    const boundary = 'xyz';
    const payload = `--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="${name}"\r\ncontent-type: text/plain\r\n\r\n${text}\r\n--${boundary}--\r\n`;
    const res = await app.inject({ method: 'POST', url: `/api/attachments/entity/${entityId}`, payload, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': `multipart/form-data; boundary=${boundary}` } });
    return JSON.parse(res.body)[0];
  };

  it('signs in with the narrow drive.file scope and only through its own state', async () => {
    expect((await call('GET', '/api/storage/status')).body).toMatchObject({ configured: true, connected: false, mode: 'local' });
    const { url } = (await call('POST', '/api/storage/gdrive/connect')).body;
    const q = new URL(url).searchParams;
    expect(q.get('scope')).toBe('https://www.googleapis.com/auth/drive.file');
    expect(q.get('access_type')).toBe('offline');
    const bad = await app.inject({ method: 'GET', url: '/api/storage/gdrive/callback?code=c&state=nope' });
    expect(bad.headers.location).toMatch(/drive_error=/);
    const ok = await app.inject({ method: 'GET', url: `/api/storage/gdrive/callback?code=c&state=${q.get('state')}` });
    expect(ok.headers.location).toBe('/#/settings/drive=connected');
    const stored = (await db.query("SELECT value FROM app_secrets WHERE name = 'gdrive:refresh'")).rows[0].value;
    expect(stored).toBeTruthy();
  });

  it('keeps files local until Drive is switched on, then copies, drops local copies and reads them back', async () => {
    const a = await upload('before.txt', 'kept locally');
    expect(a.storage).toBe('local');
    await call('PUT', '/api/config/settings/storage', { value: { mode: 'gdrive', keepLocalCopy: false, folderName: 'NectarOS' } });
    const b = await upload('after.txt', 'boiler service notes');
    expect(b).toMatchObject({ storage: 'gdrive', drive_file_id: 'f1' });
    const row = (await db.query('SELECT local_copy FROM attachments WHERE id = $1', [b.id])).rows[0];
    expect(row.local_copy).toBe(false);
    const file = await app.inject({ method: 'GET', url: `/api/attachments/file/${b.id}`, headers: { authorization: `Bearer ${TOKEN}` } });
    expect(file.body).toBe('boiler service notes');
    const pushed = (await call('POST', '/api/storage/gdrive/push')).body;
    expect(pushed).toMatchObject({ copied: 1, failed: 0 });
    expect((await call('GET', '/api/storage/status')).body).toMatchObject({ connected: true, in_drive: 2 });
    await call('DELETE', `/api/attachments/file/${b.id}`);
    expect(driveFiles.has('f1')).toBe(false);
    const found = (await call('GET', '/api/documents/search?q=boiler')).body;
    expect(Array.isArray(found) ? found.length : found.results?.length ?? 0).toBe(0);
  });

  it('lets an owner change or reset a Picker key and browse granted files through OAuth alone', async () => {
    const url='/api/storage/gdrive/picker';
    const apiKey='example-key-for-browser-only';
    expect((await call('PUT',url,{apiKey,appId:'abc'})).status).toBe(400);
    expect((await call('PUT',url,{apiKey:'  "'+apiKey+'"  ',appId:'1234'})).status).toBe(200);
    expect((await call('GET',url)).body.apiKey).toBe(apiKey);
    expect(JSON.stringify((await call('GET','/api/storage/status')).body)).not.toContain(apiKey);
    expect(JSON.stringify((await db.query("select * from audit_log where record_id='gdrive:picker'")).rows)).not.toContain(apiKey);
    on((u)=>u.startsWith('https://www.googleapis.com/drive/v3/files?') && u.includes('orderBy='), (u,init)=>{
      expect(init.headers.authorization).toMatch(/^Bearer ga/);
      expect(u).not.toContain(apiKey);
      expect(new URL(u).searchParams.get('q')).toContain('name contains');
      return json({ files:[{id:'pickedfile123',name:'Gas cert',private:'omit'}],nextPageToken:'example' });
    });
    const files=await call('GET','/api/storage/gdrive/files?q=Gas');
    expect(files.body).toEqual({files:[{id:'pickedfile123',name:'Gas cert'}],nextPageToken:'example'});
    await call('PUT',url,{useServer:true});
    expect((await call('GET',url)).body.apiKey).toBe('pk');
  });

  it('attaches a file picked in Drive, reads its text, and never deletes it from Drive', async () => {
    let deleted = 0;
    on((u) => u.startsWith('https://www.googleapis.com/drive/v3/files/pickedfile123?fields='), () => json({ id: 'pickedfile123', name: 'Gas cert 2026.txt', mimeType: 'text/plain', size: '22' }));
    on((u) => u === 'https://www.googleapis.com/drive/v3/files/pickedfile123?alt=media', () => new Response('gas safety record CP12', { status: 200 }));
    on((u, init) => u === 'https://www.googleapis.com/drive/v3/files/pickedfile123' && init.method === 'DELETE', () => { deleted++; return new Response(null, { status: 204 }); });
    expect((await call('GET', '/api/storage/status')).body.picker).toBe(true);
    expect((await call('GET', '/api/storage/gdrive/picker')).body).toMatchObject({ apiKey: 'pk', appId: '1234' });
    expect((await call('POST', `/api/attachments/entity/${entityId}/drive`, { files: [{ id: '../etc' }] })).status).toBe(400);
    const r = await call('POST', `/api/attachments/entity/${entityId}/drive`, { files: [{ id: 'pickedfile123' }] });
    expect(r.status).toBe(201);
    expect(r.body[0]).toMatchObject({ filename: 'Gas cert 2026.txt', storage: 'gdrive-link', drive_file_id: 'pickedfile123', text_status: 'ok' });
    const found = (await call('GET', '/api/documents/search?q=CP12')).body;
    expect(JSON.stringify(found)).toContain('Gas cert 2026.txt');
    await call('DELETE', `/api/attachments/file/${r.body[0].id}`);
    expect(deleted).toBe(0);
  });

  it('keeps the files it can read when Google refuses one, and waits for a slow grant (F-435)', async () => {
    let asked = 0;
    on((u) => u.startsWith('https://www.googleapis.com/drive/v3/files/slowgrant123?fields='), () => (asked++ ? json({ id: 'slowgrant123', name: 'Boiler.jpg', mimeType: 'application/vnd.google-apps.document' }) : json({}, 404)));
    on((u) => u.startsWith('https://www.googleapis.com/drive/v3/files/refused12345?fields='), () => json({}, 404));
    const url = `/api/attachments/entity/${entityId}/drive`;
    const r = await call('POST', url, { files: [{ id: 'refused12345', name: 'Meter.jpg' }, { id: 'slowgrant123', name: 'Boiler.jpg' }] });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/^1 attached\. Meter\.jpg could not be attached\./);
    expect((await call('GET', `/api/attachments/entity/${entityId}`)).body.map((a) => a.filename)).toContain('Boiler.jpg');
  });

  it('gives the picker the project the sign-in belongs to, whatever was typed (F-435)', async () => {
    const { driveConfig, createStorage } = await import('../src/domain/storage.js');
    const env = { ...ENV, GDRIVE_CLIENT_ID: '123456789012-abc.apps.googleusercontent.com' };
    expect(driveConfig(env).project).toBe('123456789012');
    expect(await createStorage({ db, dir: '/tmp', env, fetchImpl: async () => json({ access_token: 'x', expires_in: 3600 }) }).pickerConfig()).toMatchObject({ appId: '123456789012', previews: false });
    const wide = await createStorage({ db, dir: '/tmp', env }).connectUrl({ previews: true });
    expect(new URL(wide).searchParams.get('scope')).toContain('drive.readonly');
    expect(new URL(await createStorage({ db, dir: '/tmp', env }).connectUrl()).searchParams.get('scope')).toBe('https://www.googleapis.com/auth/drive.file');
  });
});

describe('sign-in links and approval webhooks', () => {
  const mails = [];
  beforeAll(() => {
    on((u) => u === 'http://n8n.test/webhook/sign-in', (_u, init) => { mails.push(JSON.parse(init.body)); return json({ ok: true }); });
  });
  const publicCall = async (method, url, payload) => {
    const res = await app.inject({ method, url, payload });
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };

  it('are off until switched on, never say whether an email exists, and work once', async () => {
    await publicCall('POST', '/api/auth/setup', { email: 'owner@example.com', name: 'Owner', password: 'long-enough-pw' });
    expect((await publicCall('GET', '/api/auth/status')).body.magicLinks).toBe(false);
    expect((await publicCall('POST', '/api/auth/link', { email: 'owner@example.com' })).status).toBe(404);
    await saved('sign_in', { magicLinks: true, linkMinutes: 15 });
    expect((await publicCall('GET', '/api/auth/status')).body.magicLinks).toBe(true);
    const unknown = await publicCall('POST', '/api/auth/link', { email: 'nobody@example.com' });
    const known = await publicCall('POST', '/api/auth/link', { email: 'Owner@Example.com' });
    expect(unknown.body).toEqual(known.body);
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ event: 'sign_in.link', email: 'owner@example.com' });
    expect(mails[0].url.startsWith('https://app.example/#/sign-in-link?token=')).toBe(true);
    const token = new URL(mails[0].url.replace('#/', '')).searchParams.get('token');
    const stored = (await db.query('SELECT token_hash FROM sign_in_links')).rows[0].token_hash;
    expect(stored).not.toBe(token);
    const first = await publicCall('POST', '/api/auth/link/redeem', { token });
    expect(first.status).toBe(200);
    expect(first.body.user.email).toBe('owner@example.com');
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: `Bearer ${first.body.token}` } });
    expect(me.statusCode).toBe(200);
    expect((await publicCall('POST', '/api/auth/link/redeem', { token })).status).toBe(401);
  });

  it('only owners chat with Hermes', async () => {
    const owner = (await call('POST', '/api/auth/login', { email: 'owner@example.com', password: 'long-enough-pw' })).body.token;
    await call('POST', '/api/users', { email: 'member@example.com', name: 'Member', password: 'long-enough-pw', role: 'member', access: [] }, { authorization: `Bearer ${owner}` });
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'member@example.com', password: 'long-enough-pw' } });
    const t = JSON.parse(login.body).token;
    for (const [method, url] of [['GET', '/api/hermes/config'], ['POST', '/api/hermes/chat'], ['GET', '/api/storage/status'], ['POST', '/api/area/rents/import']]) {
      const r = await app.inject({ method, url, payload: { message: 'hi', text: 'x' }, headers: { authorization: `Bearer ${t}` } });
      expect(r.statusCode, url).toBe(403);
    }
  });

  it('posts new approvals to a webhook with the address to decide them', async () => {
    const { webhookNotifier, combineNotifiers } = await import('../src/domain/approvals.js');
    const got = [];
    const n = webhookNotifier({ url: 'http://n8n.test/approvals', appUrl: 'https://app.example/', secret: 's', fetchImpl: async (u, init) => { got.push({ u, init }); return new Response('{}', { status: 200 }); } });
    const both = combineNotifiers(null, n, async () => { throw new Error('down'); });
    expect(await both({ id: 'a1', kind: 'email', title: 'Chase gas safety' })).toBe(true);
    const body = JSON.parse(got[0].init.body);
    expect(got[0].init.headers['x-webhook-secret']).toBe('s');
    expect(body.decide.url).toBe('https://app.example/api/approvals/a1/decide');
    expect(webhookNotifier({ url: '' })).toBe(null);
  });
});
