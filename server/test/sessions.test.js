import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { describeUserAgent } from '../src/domain/auth.js';
import { publishEvent } from '../src/domain/events.js';

describe('Active sessions, cookie-only password change, passkey rate limit & SSE events', () => {
  let db, app, dir;
  const host = 'app.example.test';
  const origin = `https://${host}`;
  let ownerEmail = 'owner@example.test';
  let ownerPassword = 'InitialPassword123!';
  let session1Cookie;
  let session2Token;
  let session3Token;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nectar-sessions-'));
    db = await connectMemory();
    await migrate(db);
    await db.query(
      "INSERT INTO settings (key, effective_from, value) VALUES ('domain', CURRENT_DATE, $1)",
      [JSON.stringify({ address: origin, localAddress: '' })],
    );
    app = await buildApp({ db, attachmentsDir: dir });

    // Create owner account (session 1)
    const setupRes = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: {
        'x-forwarded-proto': 'https',
        host,
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
      },
      payload: { name: 'Owner Test', email: ownerEmail, password: ownerPassword },
    });
    expect(setupRes.statusCode).toBe(201);
    const setCookie = [].concat(setupRes.headers['set-cookie']).find((c) => c.startsWith('nectar_session='));
    session1Cookie = setCookie.split(';')[0];

    // Login session 2
    const login2 = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: {
        host,
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      },
      payload: { email: ownerEmail, password: ownerPassword },
    });
    expect(login2.statusCode).toBe(200);
    session2Token = login2.json().token;

    // Login session 3
    const login3 = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: {
        host,
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/131.0.0.0',
      },
      payload: { email: ownerEmail, password: ownerPassword },
    });
    expect(login3.statusCode).toBe(200);
    session3Token = login3.json().token;
  });

  afterAll(async () => {
    await app?.close();
    await db?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('describes common browser and OS user agents clearly', () => {
    expect(describeUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1')).toMatch(/Safari.*iPhone|iPhone.*Safari/i);
    expect(describeUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0 Safari/537.36')).toMatch(/Chrome/i);
    expect(describeUserAgent('')).toBeTruthy();
  });

  it('lists active sessions with current device marked and revokes single session', async () => {
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { authorization: `Bearer ${session2Token}`, host },
    });
    expect(listRes.statusCode).toBe(200);
    const sessions = listRes.json();
    expect(sessions.length).toBe(3);
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    const target = sessions.find((s) => !s.current && /Edge/i.test(s.device || '')) || sessions.find((s) => !s.current);
    expect(target).toBeTruthy();

    const revokeRes = await app.inject({
      method: 'DELETE',
      url: `/api/auth/sessions/${encodeURIComponent(target.id)}`,
      headers: { authorization: `Bearer ${session2Token}`, host },
    });
    expect(revokeRes.statusCode).toBe(200);

    const after = await app.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { authorization: `Bearer ${session2Token}`, host },
    });
    expect(after.statusCode).toBe(200);
    expect(after.json().length).toBe(2);
  });

  it('changes password using cookie-only auth without crashing and keeps current cookie valid', async () => {
    const newPassword = 'UpdatedPassword456!';
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/password',
      headers: { cookie: session1Cookie, host, origin },
      payload: { current: ownerPassword, next: newPassword },
    });
    expect(res.statusCode).toBe(200);
    ownerPassword = newPassword;

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: session1Cookie, host },
    });
    expect(meRes.statusCode).toBe(200);
  });

  it('revokes all other devices while keeping the calling session active', async () => {
    // Re-login to create another session
    const extra = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host, 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile Safari/537.36' },
      payload: { email: ownerEmail, password: ownerPassword },
    });
    expect(extra.statusCode).toBe(200);
    const extraToken = extra.json().token;

    const revokeOthers = await app.inject({
      method: 'POST',
      url: '/api/auth/sessions/revoke-others',
      headers: { authorization: `Bearer ${extraToken}`, host },
      payload: {},
    });
    expect(revokeOthers.statusCode).toBe(200);
    expect(revokeOthers.json().revoked).toBeGreaterThanOrEqual(1);

    const listAfter = await app.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { authorization: `Bearer ${extraToken}`, host },
    });
    expect(listAfter.statusCode).toBe(200);
    expect(listAfter.json()).toHaveLength(1);
    expect(listAfter.json()[0].current).toBe(true);

    // Save for SSE test
    session3Token = extraToken;
  });

  it('gates /api/events with 401 when unauthenticated and streams live events when authenticated', async () => {
    const unauth = await app.inject({ method: 'GET', url: '/api/events', headers: { host } });
    expect(unauth.statusCode).toBe(401);

    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const ac = new AbortController();
    const res = await fetch(`${address}/api/events`, {
      signal: ac.signal,
      headers: { authorization: `Bearer ${session3Token}`, host, accept: 'text/event-stream' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    // Read initial ready event
    while (!text.includes('event: ready')) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    expect(text).toContain('event: ready');

    // Publish an approval event and confirm delivery
    publishEvent('approval', { id: 'apr_test_1' });
    while (!text.includes('event: approval')) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    expect(text).toContain('event: approval');
    expect(text).toContain('apr_test_1');

    ac.abort();
  });

  it('rate-limits passkey login options after 30 requests from the same IP', async () => {
    let lastStatus = 200;
    for (let i = 0; i < 31; i += 1) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/passkeys/login/options',
        headers: { host, origin },
        remoteAddress: '198.51.100.77',
        payload: {},
      });
      lastStatus = res.statusCode;
      if (lastStatus === 429) break;
    }
    expect(lastStatus).toBe(429);
  });
});
