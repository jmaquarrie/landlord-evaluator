import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

function multipartBody(fields = {}, files = []) {
  const boundary = '----nectarosportal1234';
  const chunks = [];
  for (const [k, v] of Object.entries(fields)) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  for (const f of files) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${f.filename}"\r\nContent-Type: ${f.mime}\r\n\r\n`));
    chunks.push(Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data));
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

describe('Magic-link portals (/portal/*)', () => {
  let db, app, dir;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nectar-portal-'));
    db = await connectMemory();
    await migrate(db);
    app = await buildApp({ db, attachmentsDir: dir, apiToken: 'tok-portal' });
    await db.query("INSERT INTO entities (id, name, kind) VALUES ('ent-1', 'Test Ltd', 'ltd_company')");
    await db.query("INSERT INTO properties (id, entity_id, name, address, postcode, status) VALUES ('prop-1', 'ent-1', '22 Elm Ave', '22 Elm Ave', 'LS2 2BB', 'let')");
    await db.query("INSERT INTO projects (id, entity_id, property_id, name, stage, data) VALUES ('proj-1', 'ent-1', 'prop-1', 'Fix tap', 'active', $1)", [JSON.stringify({ type: 'maintenance' })]);
  });

  afterAll(async () => {
    await app?.close();
    await db?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('rejects unknown tokens with 404 and strict headers', async () => {
    const res = await app.inject({ method: 'GET', url: '/portal/invalid-token-value-1234567890' });
    expect(res.statusCode).toBe(404);
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
  });

  it('supports contractor_job portal submit and maxSubmissions enforcement', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/portals',
      headers: { authorization: 'Bearer tok-portal' },
      payload: { kind: 'contractor_job', project_id: 'proj-1', maxSubmissions: 1, recipient_name: 'Sam Plumber' },
    });
    expect(createRes.statusCode).toBe(201);
    const { token, id } = createRes.json();

    const page = await app.inject({ method: 'GET', url: `/portal/${token}` });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Fix tap');

    const mp = multipartBody(
      { name: 'Sam Plumber', status: 'quote', amount: '125.00', note: 'Can fix Friday' },
      [{ filename: 'quote.pdf', mime: 'application/pdf', data: '%PDF-1.4 fake quote' }],
    );
    const sub = await app.inject({ method: 'POST', url: `/portal/${token}/submit`, ...mp });
    expect(sub.statusCode).toBe(200);
    expect(sub.body).toContain('Received');

    // Second submission exceeds maxSubmissions -> 404
    const again = await app.inject({ method: 'POST', url: `/portal/${token}/submit`, ...mp });
    expect(again.statusCode).toBe(404);

    // Log entry recorded
    const logs = (await db.query("SELECT text FROM property_log_entries WHERE property_id = 'prop-1'")).rows;
    expect(logs.some((l) => l.text.includes('£125.00'))).toBe(true);

    // Portal list shows submission count
    const list = await app.inject({ method: 'GET', url: '/api/portals', headers: { authorization: 'Bearer tok-portal' } });
    expect(list.json().find((p) => p.id === id).submissions_count).toBe(1);
  });

  it('supports tenant_repair portal creating a maintenance project and rejecting disallowed MIME', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/portals',
      headers: { authorization: 'Bearer tok-portal' },
      payload: { kind: 'tenant_repair', property_id: 'prop-1' },
    });
    const { token } = createRes.json();

    const bad = multipartBody(
      { issue: 'Bad file' },
      [{ filename: 'malware.exe', mime: 'application/x-msdownload', data: 'MZ' }],
    );
    const badRes = await app.inject({ method: 'POST', url: `/portal/${token}/submit`, ...bad });
    expect(badRes.statusCode).toBe(400);

    const ok = multipartBody(
      { name: 'Tenant A', issue: 'Dripping kitchen tap', urgency: 'normal', details: 'Available mornings' },
      [{ filename: 'tap.png', mime: 'image/png', data: 'fake-png-bytes' }],
    );
    const okRes = await app.inject({ method: 'POST', url: `/portal/${token}/submit`, ...ok });
    expect(okRes.statusCode).toBe(200);
    const proj = (await db.query("SELECT name FROM projects WHERE name LIKE 'Dripping kitchen tap%'")).rows[0];
    expect(proj).toBeTruthy();
  });

  it('supports compliance_upload and revoking links', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/portals',
      headers: { authorization: 'Bearer tok-portal' },
      payload: { kind: 'compliance_upload', property_id: 'prop-1' },
    });
    const { id, token } = createRes.json();

    const rev = await app.inject({ method: 'DELETE', url: `/api/portals/${id}`, headers: { authorization: 'Bearer tok-portal' } });
    expect(rev.statusCode).toBe(200);

    const after = await app.inject({ method: 'GET', url: `/portal/${token}` });
    expect(after.statusCode).toBe(404);
  });
});
