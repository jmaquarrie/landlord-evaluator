import { approvedToSend } from './approved.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { authorizeGoogleUrl, completeGoogleAuth, rotatePubSubSecret, sendDirectGmail, syncDirectGmail } from '../src/domain/googleDirect.js';

describe('Direct Google OAuth (Gmail & Calendar) and Pub/Sub webhook', () => {
  let db, app, dir;
  const env = {
    GOOGLE_CLIENT_ID: '123456-test.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'test-client-secret',
    PUBLIC_URL: 'https://app.example.test',
    APP_SECRET: 'test-app-secret-for-sealing-32bytes!',
  };

  const fakeFetch = async (url) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) {
      return { ok: true, json: async () => ({ access_token: 'acc-tok', refresh_token: 'ref-tok' }) };
    }
    if (u.includes('oauth2/v2/userinfo')) {
      return { ok: true, json: async () => ({ email: 'landlord@example.test' }) };
    }
    if (u.includes('/messages/send')) {
      return { ok: true, json: async () => ({ id: 'gm-sent-1', threadId: 'th-1' }) };
    }
    if (u.includes('/messages?')) {
      return { ok: true, json: async () => ({ messages: [{ id: 'gm-1' }] }) };
    }
    if (u.includes('/messages/gm-1')) {
      const body = Buffer.from('Hello landlord, certificate attached.').toString('base64url');
      return {
        ok: true,
        json: async () => ({
          id: 'gm-1',
          threadId: 'th-99',
          internalDate: String(Date.now()),
          labelIds: ['INBOX'],
          payload: {
            mimeType: 'text/plain',
            headers: [
              { name: 'Message-ID', value: '<gm-1@example.test>' },
              { name: 'From', value: 'agent@example.test' },
              { name: 'To', value: 'landlord@example.test' },
              { name: 'Subject', value: 'Gas Safety Renewal' },
            ],
            body: { data: body },
          },
        }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nectar-google-'));
    db = await connectMemory();
    await migrate(db);
    await db.query("INSERT INTO settings (key, effective_from, value) VALUES ('email', CURRENT_DATE, $1)", [
      JSON.stringify({ domains: [{ domain: 'example.test', type: 'Letting agent' }], accounts: [{ address: 'landlord@example.test' }] }),
    ]);
    app = await buildApp({ db, attachmentsDir: dir, apiToken: 'tok-google', fetchImpl: fakeFetch, agent: { env } });
  });

  afterAll(async () => {
    await app?.close();
    await db?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('completes OAuth URL, state check, token exchange, Gmail send & sync', async () => {
    const { url } = await authorizeGoogleUrl(db, env);
    const parsed = new URL(url);
    expect(parsed.searchParams.get('redirect_uri')).toBe('https://app.example.test/api/google/callback');
    const state = parsed.searchParams.get('state');

    // Wrong state fails
    await expect(completeGoogleAuth(db, env, { code: 'abc', state: 'wrong' }, { fetchImpl: fakeFetch })).rejects.toThrow();

    // Valid state succeeds
    const auth2 = new URL((await authorizeGoogleUrl(db, env)).url);
    const done = await completeGoogleAuth(db, env, { code: 'code123', state: auth2.searchParams.get('state') }, { fetchImpl: fakeFetch });
    expect(done.email).toBe('landlord@example.test');
    expect(state).toBeTruthy();

    // Send direct Gmail returns rfcMessageId
    const sent = await sendDirectGmail(db, env, { to: 'agent@example.test', subject: 'Hello', body: 'Test body', clearance: await approvedToSend(db, { channel: 'email', to: 'agent@example.test', subject: 'Hello', body: 'Test body' }) }, { fetchImpl: fakeFetch });
    expect(sent.threadId).toBe('th-1');
    expect(sent.rfcMessageId).toMatch(/^<nectaros-.+@nectaros\.local>$/);

    // Sync imports message once
    const s1 = await syncDirectGmail(db, env, { fetchImpl: fakeFetch });
    expect(s1.imported).toBe(1);
    const s2 = await syncDirectGmail(db, env, { fetchImpl: fakeFetch });
    expect(s2.imported).toBe(0);
  });

  it('protects Gmail Pub/Sub webhook with secret', async () => {
    const bad = await app.inject({ method: 'POST', url: '/webhooks/google/gmail', payload: {} });
    expect(bad.statusCode).toBe(401);

    const { secret } = await rotatePubSubSecret(db);
    const ok = await app.inject({
      method: 'POST',
      url: '/webhooks/google/gmail',
      headers: { 'x-webhook-secret': secret },
      payload: {},
    });
    expect(ok.statusCode).toBe(200);
  });
});
