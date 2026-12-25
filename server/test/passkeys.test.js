import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { decodeCbor } from '../src/domain/cbor.js';

function cborBytes(buf) {
  const b = Buffer.from(buf);
  if (b.length < 24) return Buffer.concat([Buffer.from([0x40 | b.length]), b]);
  return Buffer.concat([Buffer.from([0x58, b.length]), b]);
}
function cborText(str) {
  const b = Buffer.from(str, 'utf8');
  if (b.length < 24) return Buffer.concat([Buffer.from([0x60 | b.length]), b]);
  return Buffer.concat([Buffer.from([0x78, b.length]), b]);
}
function cborInt(n) {
  if (n >= 0) return n < 24 ? Buffer.from([n]) : Buffer.from([0x18, n]);
  const v = -1 - n;
  return v < 24 ? Buffer.from([0x20 | v]) : Buffer.from([0x38, v]);
}
function cborMap(entries) {
  return Buffer.concat([Buffer.from([0xa0 | entries.length]), ...entries.flatMap(([k, v]) => [k, v])]);
}

describe('Passkeys (WebAuthn ES256), HSTS, Secure Session Cookie & CSRF', () => {
  let db, app, dir;
  const origin = 'https://app.example.test';
  const rpId = 'app.example.test';

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nectar-passkey-'));
    db = await connectMemory();
    await migrate(db);
    await db.query("INSERT INTO settings (key, effective_from, value) VALUES ('domain', CURRENT_DATE, $1)", [JSON.stringify({ address: origin, localAddress: '' })]);
    app = await buildApp({ db, attachmentsDir: dir });
  });

  afterAll(async () => {
    await app?.close();
    await db?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('decodes CBOR maps and values', () => {
    const encoded = cborMap([[cborText('fmt'), cborText('none')], [cborInt(-7), cborBytes(Buffer.from('abc'))]]);
    const { value } = decodeCbor(encoded);
    expect(value.get('fmt')).toBe('none');
    expect(value.get(-7).toString()).toBe('abc');
  });

  it('completes full ES256 P-256 registration, login, replay check, cookie auth, CSRF block, and HSTS', async () => {
    // 1. Setup owner account
    const setupRes = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: { 'x-forwarded-proto': 'https', host: rpId },
      payload: { name: 'Owner Test', email: 'owner@example.test', password: 'StrongPassword123!' },
    });
    expect(setupRes.statusCode).toBe(201);
    expect(setupRes.headers['strict-transport-security']).toContain('max-age=31536000');
    const setCookie = [].concat(setupRes.headers['set-cookie']).find((c) => c.startsWith('nectar_session='));
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Lax');
    const { token } = setupRes.json();

    // 2. Cookie-authenticated GET works; cross-origin cookie POST is blocked (403)
    const cookieHeader = setCookie.split(';')[0];
    const meOk = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: cookieHeader, host: rpId } });
    expect(meOk.statusCode).toBe(200);
    const csrfBlocked = await app.inject({
      method: 'POST',
      url: '/api/auth/passkeys/register/options',
      headers: { cookie: cookieHeader, host: rpId, origin: 'https://evil.example.net' },
      payload: {},
    });
    expect(csrfBlocked.statusCode).toBe(403);

    // 3. Generate real P-256 keypair and perform WebAuthn registration
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = publicKey.export({ format: 'jwk' });
    const x = Buffer.from(jwk.x, 'base64url');
    const y = Buffer.from(jwk.y, 'base64url');
    const coseKey = cborMap([
      [cborInt(1), cborInt(2)],   // kty: EC2
      [cborInt(3), cborInt(-7)],  // alg: ES256
      [cborInt(-1), cborInt(1)],  // crv: P-256
      [cborInt(-2), cborBytes(x)],
      [cborInt(-3), cborBytes(y)],
    ]);

    const regOptsRes = await app.inject({
      method: 'POST',
      url: '/api/auth/passkeys/register/options',
      headers: { authorization: `Bearer ${token}`, origin, host: rpId },
      payload: {},
    });
    const regOpts = regOptsRes.json();
    const credId = randomBytes(16);
    const rpIdHash = createHash('sha256').update(rpId).digest();
    const flags = Buffer.from([0x41]); // UP + AT
    const signCountBuf = Buffer.alloc(4);
    signCountBuf.writeUInt32BE(1, 0);
    const aaguid = Buffer.alloc(16);
    const credLenBuf = Buffer.alloc(2);
    credLenBuf.writeUInt16BE(credId.length, 0);
    const authData = Buffer.concat([rpIdHash, flags, signCountBuf, aaguid, credLenBuf, credId, coseKey]);
    const attObj = cborMap([[cborText('fmt'), cborText('none')], [cborText('authData'), cborBytes(authData)]]);
    const regClientData = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: regOpts.challenge, origin }));

    const regVerify = await app.inject({
      method: 'POST',
      url: '/api/auth/passkeys/register/verify',
      headers: { authorization: `Bearer ${token}`, origin, host: rpId },
      payload: {
        label: 'Test Phone',
        credential: {
          id: credId.toString('base64url'),
          response: {
            clientDataJSON: regClientData.toString('base64url'),
            attestationObject: attObj.toString('base64url'),
            transports: ['internal'],
          },
        },
      },
    });
    expect(regVerify.statusCode).toBe(200);
    expect(regVerify.json().label).toBe('Test Phone');

    // 4. Sign in with passkey (signCount = 2)
    const loginOptsRes = await app.inject({
      method: 'POST',
      url: '/api/auth/passkeys/login/options',
      headers: { origin, host: rpId },
      payload: { email: 'owner@example.test' },
    });
    const loginOpts = loginOptsRes.json();
    const loginClientData = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: loginOpts.challenge, origin }));
    const sc2 = Buffer.alloc(4); sc2.writeUInt32BE(2, 0);
    const loginAuthData = Buffer.concat([rpIdHash, Buffer.from([0x01]), sc2]);
    const signedData = Buffer.concat([loginAuthData, createHash('sha256').update(loginClientData).digest()]);
    const sig = cryptoSign('sha256', signedData, privateKey);

    const loginVerify = await app.inject({
      method: 'POST',
      url: '/api/auth/passkeys/login/verify',
      headers: { origin, host: rpId },
      payload: {
        credential: {
          id: credId.toString('base64url'),
          response: {
            clientDataJSON: loginClientData.toString('base64url'),
            authenticatorData: loginAuthData.toString('base64url'),
            signature: sig.toString('base64url'),
          },
        },
      },
    });
    expect(loginVerify.statusCode).toBe(200);
    expect(loginVerify.json().token).toBeTruthy();

    // 5. Replaying lower/equal signCount must be rejected
    const replayOpts = (await app.inject({ method: 'POST', url: '/api/auth/passkeys/login/options', headers: { origin, host: rpId }, payload: {} })).json();
    const replayCd = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: replayOpts.challenge, origin }));
    const replayData = Buffer.concat([loginAuthData, createHash('sha256').update(replayCd).digest()]);
    const replaySig = cryptoSign('sha256', replayData, privateKey);
    const replayRes = await app.inject({
      method: 'POST',
      url: '/api/auth/passkeys/login/verify',
      headers: { origin, host: rpId },
      payload: {
        credential: {
          id: credId.toString('base64url'),
          response: {
            clientDataJSON: replayCd.toString('base64url'),
            authenticatorData: loginAuthData.toString('base64url'),
            signature: replaySig.toString('base64url'),
          },
        },
      },
    });
    expect(replayRes.statusCode).toBe(401);
  });
});
