import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { createApproval } from '../src/domain/approvals.js';
import { signPushAction, verifyPushAction } from '../src/domain/push.js';

describe('Push Notification Actions & PWA Share Target', () => {
  let db, app, dir, ownerToken;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nectar-push-'));
    db = await connectMemory();
    await migrate(db);
    app = await buildApp({ db, attachmentsDir: dir });
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { name: 'Owner', email: 'owner@example.test', password: 'StrongPassword123!' },
    });
    ownerToken = setup.json().token;
  });

  afterAll(async () => {
    await app?.close();
    await db?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('signs and verifies push action tokens and rejects tampered/expired ones', () => {
    const tok = signPushAction({ approvalId: 'ap-1', action: 'approve', userId: 'u-1' });
    expect(verifyPushAction(tok)).toMatchObject({ approvalId: 'ap-1', action: 'approve', userId: 'u-1' });
    expect(verifyPushAction(`${tok}x`)).toBeNull();

    const expired = signPushAction({ approvalId: 'ap-1', action: 'approve', ttlMs: -1000 });
    expect(verifyPushAction(expired)).toBeNull();
  });

  it('executes approve, cancel, and snooze via POST /api/push/action', async () => {
    const a1 = await createApproval(db, { kind: 'email', title: 'Approve me', payload: {} });
    const tApprove = signPushAction({ approvalId: a1.id, action: 'approve' });
    const r1 = await app.inject({ method: 'POST', url: '/api/push/action', headers: { authorization: `Bearer ${ownerToken}` }, payload: { token: tApprove } });
    expect(r1.statusCode).toBe(200);
    expect((await db.query('SELECT status FROM approvals WHERE id = $1', [a1.id])).rows[0].status).toBe('approved');

    const a2 = await createApproval(db, { kind: 'email', title: 'Cancel me', payload: {} });
    const tCancel = signPushAction({ approvalId: a2.id, action: 'cancel' });
    const r2 = await app.inject({ method: 'POST', url: '/api/push/action', headers: { authorization: `Bearer ${ownerToken}` }, payload: { token: tCancel } });
    expect(r2.statusCode).toBe(200);
    expect((await db.query('SELECT status FROM approvals WHERE id = $1', [a2.id])).rows[0].status).toBe('rejected');

    const a3 = await createApproval(db, { kind: 'email', title: 'Snooze me', payload: {} });
    const tSnooze = signPushAction({ approvalId: a3.id, action: 'snooze' });
    const r3 = await app.inject({ method: 'POST', url: '/api/push/action', headers: { authorization: `Bearer ${ownerToken}` }, payload: { token: tSnooze } });
    expect(r3.statusCode).toBe(200);
    expect(r3.json().action).toBe('snooze');
  });

  it('routes PWA share-target URLs to Deal Inbox and files to Scans', async () => {
    const boundary = '----sharetarget123';
    const urlPayload = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\n3 Bed Semi\r\n`
      + `--${boundary}\r\nContent-Disposition: form-data; name="url"\r\n\r\nhttps://www.rightmove.co.uk/properties/12345\r\n`
      + `--${boundary}--\r\n`,
    );
    const rUrl = await app.inject({
      method: 'POST',
      url: '/api/share-target',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: urlPayload,
    });
    expect(rUrl.statusCode).toBe(302);
    expect(rUrl.headers.location).toContain('/#/deal-inbox?clipUrl=');

    const filePayload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="cert.pdf"\r\nContent-Type: application/pdf\r\n\r\n`),
      Buffer.from('%PDF-1.4 fake'),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const rFile = await app.inject({
      method: 'POST',
      url: '/api/share-target',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: filePayload,
    });
    expect(rFile.statusCode).toBe(302);
    expect(rFile.headers.location).toMatch(/^\/#\/scan\/.+$/);
  });
});
