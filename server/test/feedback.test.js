// Feedback left on screens, and the Settings > Enhancements export.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

const TOKEN = 'tok';
let db;
let app;
const call = async (method, url, payload) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${TOKEN}` } });
  const json = (res.headers['content-type'] || '').includes('json');
  return { status: res.statusCode, body: json ? JSON.parse(res.body) : res.body, headers: res.headers };
};

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, apiToken: TOKEN, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null, agent: { notify: null } });
});
afterAll(async () => {
  await app?.close();
});

describe('feedback', () => {
  it('saves, edits and deletes items per page, with a short number', async () => {
    const a = await call('POST', '/api/feedback', { page: '#/deals', page_title: 'Deals › Pipeline', route: '#/deals', body: 'Show yield on cards' });
    expect(a.status).toBe(201);
    expect(a.body.status).toBe('open');
    expect(a.body.number).toBeGreaterThan(0);
    const b = (await call('POST', '/api/feedback', { page: '#/property/:id/money', page_title: 'Property › Money', route: '#/property/abc/money', context: '12 Sample Street', body: 'Split costs by year\nand by category' })).body;
    expect(b.number).toBe(a.body.number + 1);
    expect((await call('POST', '/api/feedback', { page: '#/deals' })).status).toBe(400);
    expect((await call('PATCH', `/api/feedback/${a.body.id}`, { status: 'later' })).status).toBe(400);
    const done = await call('PATCH', `/api/feedback/${a.body.id}`, { status: 'done', body: 'Show yield and ROI on cards' });
    expect(done.body.status).toBe('done');
    const onDeals = (await call('GET', '/api/feedback?page=%23%2Fdeals')).body;
    expect(onDeals.map((x) => x.body)).toEqual(['Show yield and ROI on cards']);
    const c = (await call('POST', '/api/feedback', { page: '#/deals', body: 'Delete me' })).body;
    expect((await call('DELETE', `/api/feedback/${c.id}`)).status).toBe(200);
    expect((await call('GET', '/api/feedback')).body).toHaveLength(2);
  });

  it('exports Markdown grouped by page and JSON for an agent', async () => {
    const md = await call('GET', '/api/feedback/export');
    expect(md.status).toBe(200);
    expect(md.headers['content-type']).toContain('text/markdown');
    const text = md.body;
    expect(text).toContain('# NectarOS enhancements');
    expect(text).toContain('2 items: 1 open, 1 done, 0 dropped');
    expect(text).toContain('## Deals › Pipeline — `#/deals`');
    expect(text).toMatch(/### F-\d+ · open · \d{4}-\d\d-\d\d · On: 12 Sample Street at `#\/property\/abc\/money`/);
    expect(text).toContain('Split costs by year\nand by category');
    // Pages sort by address, so the property page comes after deals.
    expect(text.indexOf('#/deals')).toBeLessThan(text.indexOf('#/property/:id/money'));

    const json = (await call('GET', '/api/feedback/export?format=json&status=open')).body;
    expect(json.items).toHaveLength(1);
    expect(json.items[0]).toMatchObject({ status: 'open', page: '#/property/:id/money', context: '12 Sample Street', text: 'Split costs by year\nand by category' });
    expect(json.items[0].id).toMatch(/^F-\d+$/);
    expect((await call('GET', '/api/feedback/export?format=pdf')).status).toBe(400);
  });
});
it('completes only open items in the confirmed batch and records the change once', async () => {
  const add = async (body) => (await call('POST', '/api/feedback', { page: '#/projects', body })).body;
  const a = await add('Task dates');
  const b = await add('Close project');
  const c = await add('New request');
  await call('PATCH', '/api/feedback/' + b.id, { status: 'dropped' });
  const mark = () => call('POST', '/api/feedback/complete', { ids: [a.id, b.id, a.id] });
  expect((await call('POST', '/api/feedback/complete', {})).status).toBe(400);
  expect((await mark()).body.completed).toBe(1);
  expect((await mark()).body.completed).toBe(0);
  for (const [row, expected] of [[a, 'done'], [b, 'dropped'], [c, 'open']]) {
    expect((await call('GET', '/api/feedback/' + row.id)).body.status).toBe(expected);
  }
  expect((await db.query("SELECT * FROM audit_log WHERE record_type='feedback' AND record_id='bulk'")).rows).toHaveLength(1);
});
it('keeps workflow credentials and executable URLs out of editor settings', async () => {
  const owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Owner', password: 'long-enough-password' })).body.token;
  const save = async url => ({ status: (await app.inject({ method: 'PUT', url: '/api/config/settings/workflows', payload: { value: { url } }, headers: { authorization: `Bearer ${owner}` } })).statusCode });
  expect((await call('GET','/api/config/settings')).body.workflows.url).toBe('http://localhost:5678');
  for (const url of ['https://name:password@invalid.example','javascript:alert(1)','https://example.test/?token=key','file:///tmp/private']) {
    expect((await save(url)).status).toBe(400);
  }
  expect((await save('https://example.test/n8n/')).status).toBe(200);
});

it('exports UAT notes, holds failures and finishes a passed batch',async()=>{
  const {body:a}=await call('POST','/api/feedback',{page:'#/tasks',body:'Test view'});
  const batch=stage=>call('POST','/api/feedback/complete',{stage,ids:[a.id]});
  expect((await batch('uat')).body.completed).toBe(1);
  expect((await batch('finish')).status).toBe(400);
  await call('PATCH','/api/feedback/'+a.id,{uat_result:'fail',uat_comment:'Repeat on mobile'});
  expect((await call('GET','/api/feedback/export?status=uat')).body).toContain('UAT · fail\nRepeat on mobile');
  expect((await batch('finish')).status).toBe(400);
  await call('PATCH','/api/feedback/'+a.id,{uat_result:'pass'});
  expect((await batch('finish')).body.completed).toBe(1);
  expect((await call('GET','/api/feedback/'+a.id)).body).toMatchObject({status:'done',uat_result:'pass',uat_comment:'Repeat on mobile'});
});
