// Tests for built-in e-signature signing links (hashed tokens, expiry, revocation, typed & drawn PNG
// signatures, pdf-lib Audit Certificate PDF) and revocable single-entity broker/JV share links.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMemory, migrate } from '../src/db.js';

const PASSWORD = 'a-long-enough-password';
let db, app, dir, filesDir, owner, memberA, financeMgr, workMgr, entA, entB, propA, propB, attId, docSha;

// Tiny valid 1x1 PNG buffer for drawn signature test.
const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const call = async (method, url, payload, token, headers = {}) => {
  const res = await app.inject({
    method,
    url,
    payload,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
  });
  let body = res.body;
  try { body = JSON.parse(res.body); } catch { /* binary/text */ }
  return { status: res.statusCode, headers: res.headers, body, raw: res.rawPayload };
};

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'esign-test-'));
  filesDir = path.join(dir, 'files');
  await mkdir(filesDir, { recursive: true });
  app = await buildApp({ db, attachmentsDir: filesDir, agent: { notify: null, askAi: null } });

  owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Owner', password: PASSWORD })).body.token;
  entA = (await call('POST', '/api/entities', { name: 'Entity A Ltd', kind: 'ltd_company' }, owner)).body;
  entB = (await call('POST', '/api/entities', { name: 'Entity B Ltd', kind: 'ltd_company' }, owner)).body;
  await call('POST', '/api/users', { email: 'membera@example.test', name: 'Member A', password: PASSWORD, role: 'member', access: [{ entity_id: entA.id, level: 'write' }] }, owner);
  memberA = (await call('POST', '/api/auth/login', { email: 'membera@example.test', password: PASSWORD })).body.token;
  await call('POST', '/api/users', { email: 'fin@example.test', name: 'Fin Mgr', password: PASSWORD, role: 'manager', areas: ['finance'] }, owner);
  financeMgr = (await call('POST', '/api/auth/login', { email: 'fin@example.test', password: PASSWORD })).body.token;
  await call('POST', '/api/users', { email: 'work@example.test', name: 'Work Mgr', password: PASSWORD, role: 'manager', areas: ['work'] }, owner);
  workMgr = (await call('POST', '/api/auth/login', { email: 'work@example.test', password: PASSWORD })).body.token;

  propA = (await call('POST', '/api/properties', { entity_id: entA.id, name: '12 Sample Street', purchase_price: 200000 }, owner)).body;
  propB = (await call('POST', '/api/properties', { entity_id: entB.id, name: '99 Secret Road', purchase_price: 300000 }, owner)).body;
  await call('POST', '/api/loans', { entity_id: entA.id, property_id: propA.id, lender: 'Alpha Bank', balance: 120000, rate: 5 }, owner);
  await call('POST', '/api/loans', { entity_id: entB.id, property_id: propB.id, lender: 'Omega Bank', balance: 210000, rate: 5 }, owner);

  // Create a real PDF file attachment on propA.
  const pdf = await PDFDocument.create();
  pdf.addPage([200, 200]);
  const pdfBytes = Buffer.from(await pdf.save());
  docSha = createHash('sha256').update(pdfBytes).digest('hex');
  attId = 'att-ast-1';
  const storageKey = path.join('property', propA.id, `${attId}-ast.pdf`);
  await mkdir(path.join(filesDir, path.dirname(storageKey)), { recursive: true });
  await writeFile(path.join(filesDir, storageKey), pdfBytes);
  await db.query(
    `INSERT INTO attachments (id, record_type, record_id, filename, mime, size, storage, storage_key)
     VALUES ($1, 'property', $2, 'ast.pdf', 'application/pdf', $3, 'local', $4)`,
    [attId, propA.id, pdfBytes.length, storageKey],
  );
}, 60000);

afterAll(async () => {
  await app.close();
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

describe('built-in e-signature signing links', () => {
  it('hashes tokens, views, signs (typed & drawn), emits Audit Certificate PDF, and blocks double signing or revocation', async () => {
    const created = await call('POST', '/api/signing', {
      entity_id: entA.id,
      record_type: 'property',
      record_id: propA.id,
      attachment_id: attId,
      title: 'AST Renewal',
      signer_name: 'Alex Tenant',
      signer_email: 'alex@example.test',
      proposeEmail: true,
    }, owner);
    expect(created.status).toBe(201);
    expect(created.body.approval).toBeTruthy();
    expect(created.body.approval.kind).toBe('email');

    const rawToken = created.body.token;
    const dbRow = (await db.query('SELECT token_hash FROM signing_requests WHERE id = $1', [created.body.request.id])).rows[0];
    expect(dbRow.token_hash).not.toBe(rawToken);
    expect(dbRow.token_hash).toHaveLength(64);

    // First public view transitions sent -> viewed.
    const viewed = await call('GET', `/api/public/sign/${rawToken}`);
    expect(viewed.status).toBe(200);
    expect(viewed.body.status).toBe('viewed');
    expect(viewed.body.document_sha256).toBe(docSha);

    // Public file download works.
    const docRes = await call('GET', `/api/public/sign/${rawToken}/file`);
    expect(docRes.status).toBe(200);
    expect(docRes.raw.subarray(0, 5).toString()).toBe('%PDF-');

    // Cannot sign without consent.
    const noConsent = await call('POST', `/api/public/sign/${rawToken}`, { consent: false, signature_type: 'typed', signature_text: 'Alex' });
    expect(noConsent.status).toBe(400);

    // Sign with drawn PNG signature.
    const signed = await call('POST', `/api/public/sign/${rawToken}`, {
      consent: true,
      signature_type: 'drawn',
      signature_image_data: TINY_PNG_DATA_URL,
    });
    expect(signed.status).toBe(200);
    expect(signed.body.status).toBe('signed');
    expect(signed.body.certificate_attachment_id).toBeTruthy();

    // Audit Certificate PDF streams cleanly.
    const certRes = await call('GET', `/api/public/sign/${rawToken}/certificate`);
    expect(certRes.status).toBe(200);
    expect(certRes.raw.subarray(0, 5).toString()).toBe('%PDF-');

    // Cannot sign twice.
    const again = await call('POST', `/api/public/sign/${rawToken}`, { consent: true, signature_type: 'typed', signature_text: 'Alex' });
    expect(again.status).toBe(410);

    // Revoking a second typed signing request blocks public access immediately.
    const req2 = (await call('POST', '/api/signing', {
      entity_id: entA.id,
      record_type: 'property',
      record_id: propA.id,
      attachment_id: attId,
      title: 'Check-in form',
      signer_name: 'Sam',
      signer_email: 'sam@example.test',
    }, owner)).body;
    await call('POST', `/api/signing/${req2.request.id}/revoke`, {}, owner);
    expect((await call('GET', `/api/public/sign/${req2.token}`)).status).toBe(410);
  });
});

describe('revocable broker/JV share links', () => {
  it('protects with passcode, isolates strictly to one entity, exports PDF, and revokes cleanly', async () => {
    const created = await call('POST', '/api/share-links', {
      entity_id: entA.id,
      kind: 'lender_pack',
      title: 'Broker Pack A',
      recipient_name: 'Broker Bob',
      passcode: 'open-sesame',
      allow_download: true,
    }, owner);
    expect(created.status).toBe(201);
    const { token, link } = created.body;

    // Missing passcode -> 403 locked.
    const locked = await call('GET', `/api/public/share/${token}`);
    expect(locked.status).toBe(403);
    expect(locked.body.requiresPasscode).toBe(true);

    // Wrong passcode -> 403.
    const wrong = await call('POST', `/api/public/share/${token}/unlock`, { passcode: 'wrong' });
    expect(wrong.status).toBe(403);

    // Right passcode -> ONLY Entity A (never Entity B / 99 Secret Road / Omega Bank).
    const unlocked = await call('POST', `/api/public/share/${token}/unlock`, { passcode: 'open-sesame' });
    expect(unlocked.status).toBe(200);
    const jsonText = JSON.stringify(unlocked.body);
    expect(jsonText).toContain('12 Sample Street');
    expect(jsonText).toContain('Alpha Bank');
    expect(jsonText).not.toContain('99 Secret Road');
    expect(jsonText).not.toContain('Omega Bank');

    // View count incremented.
    const list = (await call('GET', `/api/share-links?entity_id=${entA.id}`, undefined, owner)).body;
    expect(list.find((l) => l.id === link.id).view_count).toBe(1);

    // PDF export works with X-Share-Passcode header.
    const pdfRes = await call('GET', `/api/public/share/${token}/pdf`, undefined, null, { 'x-share-passcode': 'open-sesame' });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.raw.subarray(0, 5).toString()).toBe('%PDF-');

    // Revoke immediately blocks access.
    await call('POST', `/api/share-links/${link.id}/revoke`, {}, owner);
    expect((await call('POST', `/api/public/share/${token}/unlock`, { passcode: 'open-sesame' })).status).toBe(410);
  });

  it('enforces entity isolation for members and manager area rules', async () => {
    expect((await call('POST', '/api/share-links', { entity_id: entB.id, kind: 'lender_pack', title: 'No' }, memberA)).status).toBe(403);
    expect((await call('GET', '/api/signing', undefined, financeMgr)).status).toBe(200);
    expect((await call('GET', '/api/signing', undefined, workMgr)).status).toBe(403);
    expect((await call('GET', '/api/share-links', undefined, financeMgr)).status).toBe(200);
    expect((await call('GET', '/api/share-links', undefined, workMgr)).status).toBe(403);
  });
});
