// WebAuthn / Passkey registration and authentication (ES256 P-256 & RS256).
// Zero external dependencies: uses Node 22 node:crypto + domain/cbor.js.
import { createHash, createPublicKey, randomBytes, verify as cryptoVerify } from 'node:crypto';
import { audit } from './audit.js';
import { createSession } from './auth.js';
import { decodeCbor } from './cbor.js';
import { badRequest, notFound, unauthorized } from './errors.js';
import { newId } from './ids.js';
import { publicUrl } from './publicUrl.js';

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const sha256 = (data) => createHash('sha256').update(data).digest();
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s || ''), 'base64url');

export function rpConfig(db, env = process.env, req = null) {
  const pub = publicUrl(db, env);
  let origin = pub || '';
  if (!origin && req?.headers?.origin) origin = String(req.headers.origin);
  if (!origin && req?.headers?.host) {
    const proto = req.headers['x-forwarded-proto'] === 'https' || req.protocol === 'https' ? 'https' : 'http';
    origin = `${proto}://${req.headers.host}`;
  }
  if (!origin) origin = 'http://localhost:8787';
  const url = new URL(origin);
  return {
    rpId: url.hostname,
    rpName: 'NectarOS',
    origin: url.origin,
  };
}

function parseClientData(clientDataJSONB64u) {
  const raw = fromB64u(clientDataJSONB64u).toString('utf8');
  try { return JSON.parse(raw); } catch { throw badRequest('Invalid WebAuthn clientDataJSON'); }
}

function parseAuthenticatorData(authData) {
  const buf = Buffer.isBuffer(authData) ? authData : Buffer.from(authData);
  if (buf.length < 37) throw badRequest('Invalid authenticatorData length');
  const rpIdHash = buf.subarray(0, 32);
  const flags = buf[32];
  const signCount = buf.readUInt32BE(33);
  const userPresent = Boolean(flags & 0x01);
  const attested = Boolean(flags & 0x40);
  let out = { rpIdHash, flags, signCount, userPresent, attested };
  if (attested) {
    if (buf.length < 55) throw badRequest('Truncated attested credential data');
    const credIdLen = buf.readUInt16BE(53);
    const credIdEnd = 55 + credIdLen;
    if (buf.length <= credIdEnd) throw badRequest('Missing credential public key');
    const credentialId = buf.subarray(55, credIdEnd);
    const { value: coseKey } = decodeCbor(buf, credIdEnd);
    out = { ...out, credentialId, coseKey };
  }
  return out;
}

/** Convert a decoded COSE key Map into DER SPKI + algorithm integer. */
export function coseToSpki(cose) {
  if (!(cose instanceof Map)) throw badRequest('Invalid COSE public key');
  const kty = cose.get(1);
  const alg = cose.get(3);
  if (kty === 2 && alg === -7 && cose.get(-1) === 1) {
    const x = cose.get(-2);
    const y = cose.get(-3);
    if (!Buffer.isBuffer(x) || !Buffer.isBuffer(y)) throw badRequest('Invalid EC2 key coordinates');
    const keyObj = createPublicKey({
      key: { kty: 'EC', crv: 'P-256', x: b64u(x), y: b64u(y) },
      format: 'jwk',
    });
    return { alg: -7, spkiDer: keyObj.export({ type: 'spki', format: 'der' }) };
  }
  if (kty === 3 && alg === -257) {
    const n = cose.get(-1);
    const e = cose.get(-2);
    if (!Buffer.isBuffer(n) || !Buffer.isBuffer(e)) throw badRequest('Invalid RSA key parameters');
    const keyObj = createPublicKey({
      key: { kty: 'RSA', n: b64u(n), e: b64u(e) },
      format: 'jwk',
    });
    return { alg: -257, spkiDer: keyObj.export({ type: 'spki', format: 'der' }) };
  }
  throw badRequest(`Unsupported passkey algorithm: ${String(alg)}`);
}

async function consumeChallenge(db, kind, challenge, userId = null) {
  await db.query('DELETE FROM webauthn_challenges WHERE expires_at < now()');
  const { rows } = await db.query(
    `DELETE FROM webauthn_challenges
      WHERE kind = $1 AND challenge = $2 AND expires_at >= now()
        AND ($3::text IS NULL OR user_id = $3)
      RETURNING *`,
    [kind, challenge, userId],
  );
  if (!rows[0]) throw badRequest('Passkey challenge expired or invalid. Try again.');
  return rows[0];
}

export async function beginRegistration(db, user, rp) {
  const challenge = b64u(randomBytes(32));
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString();
  await db.query(
    'INSERT INTO webauthn_challenges (id, kind, user_id, challenge, expires_at) VALUES ($1,$2,$3,$4,$5::timestamptz)',
    [newId(), 'register', user.id, challenge, expiresAt],
  );
  const existing = (await db.query('SELECT credential_id, transports FROM passkeys WHERE user_id = $1', [user.id])).rows;
  return {
    challenge,
    rp: { id: rp.rpId, name: rp.rpName },
    user: { id: b64u(Buffer.from(user.id, 'utf8')), name: user.email, displayName: user.name || user.email },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    timeout: 60000,
    attestation: 'none',
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
    excludeCredentials: existing.map((p) => ({
      type: 'public-key',
      id: p.credential_id,
      ...(Array.isArray(p.transports) && p.transports.length ? { transports: p.transports } : {}),
    })),
  };
}

export async function finishRegistration(db, user, credential, rp, { label = 'Passkey' } = {}) {
  const resp = credential?.response;
  if (!resp?.clientDataJSON || !resp?.attestationObject) throw badRequest('Incomplete passkey registration response');
  const clientData = parseClientData(resp.clientDataJSON);
  if (clientData.type !== 'webauthn.create') throw badRequest('Unexpected WebAuthn ceremony type');
  if (clientData.origin !== rp.origin) throw badRequest(`Origin mismatch: expected ${rp.origin}`);
  await consumeChallenge(db, 'register', clientData.challenge, user.id);

  const { value: attObj } = decodeCbor(fromB64u(resp.attestationObject));
  if (!(attObj instanceof Map)) throw badRequest('Invalid attestationObject');
  const authDataRaw = attObj.get('authData');
  if (!Buffer.isBuffer(authDataRaw)) throw badRequest('Missing authData in attestationObject');
  const authData = parseAuthenticatorData(authDataRaw);
  if (!authData.rpIdHash.equals(sha256(rp.rpId))) throw badRequest('RP ID mismatch');
  if (!authData.userPresent) throw badRequest('User presence check failed');
  if (!authData.attested || !authData.coseKey) throw badRequest('Missing attested credential data');

  const { alg, spkiDer } = coseToSpki(authData.coseKey);
  const credentialId = b64u(authData.credentialId);
  const transports = Array.isArray(resp.transports) ? resp.transports.map((t) => String(t).slice(0, 32)).slice(0, 8) : [];
  const id = newId();
  const cleanLabel = String(label || 'Passkey').trim().slice(0, 80) || 'Passkey';
  const { rows } = await db.query(
    `INSERT INTO passkeys (id, user_id, credential_id, public_key_spki, alg, sign_count, transports, label)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING id, label, alg, sign_count, transports, last_used_at, created_at`,
    [id, user.id, credentialId, spkiDer.toString('base64'), alg, authData.signCount, JSON.stringify(transports), cleanLabel],
  );
  await audit(db, { actor: user.email, action: 'create', recordType: 'passkeys', recordId: id, after: { label: cleanLabel } });
  return rows[0];
}

export async function beginLogin(db, { email = null } = {}, rp) {
  const challenge = b64u(randomBytes(32));
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString();
  let allowCredentials = [];
  let userId = null;
  if (email) {
    const user = (await db.query('SELECT id FROM users WHERE email = $1 AND NOT disabled', [String(email).trim().toLowerCase()])).rows[0];
    if (user) {
      userId = user.id;
      const rows = (await db.query('SELECT credential_id, transports FROM passkeys WHERE user_id = $1', [user.id])).rows;
      allowCredentials = rows.map((p) => ({
        type: 'public-key',
        id: p.credential_id,
        ...(Array.isArray(p.transports) && p.transports.length ? { transports: p.transports } : {}),
      }));
    }
  }
  await db.query(
    'INSERT INTO webauthn_challenges (id, kind, user_id, challenge, expires_at) VALUES ($1,$2,$3,$4,$5::timestamptz)',
    [newId(), 'login', userId, challenge, expiresAt],
  );
  return {
    challenge,
    rpId: rp.rpId,
    timeout: 60000,
    userVerification: 'preferred',
    ...(allowCredentials.length ? { allowCredentials } : {}),
  };
}

export async function finishLogin(db, credential, rp, meta = {}) {
  const resp = credential?.response;
  const credId = String(credential?.id || '');
  if (!credId || !resp?.clientDataJSON || !resp?.authenticatorData || !resp?.signature) {
    throw badRequest('Incomplete passkey assertion');
  }
  const clientDataRaw = fromB64u(resp.clientDataJSON);
  let clientData;
  try { clientData = JSON.parse(clientDataRaw.toString('utf8')); } catch { throw badRequest('Invalid clientDataJSON'); }
  if (clientData.type !== 'webauthn.get') throw badRequest('Unexpected WebAuthn ceremony type');
  if (clientData.origin !== rp.origin) throw badRequest('Origin mismatch');
  await consumeChallenge(db, 'login', clientData.challenge);

  const passkey = (await db.query(
    `SELECT pk.*, u.email, u.name, u.role, u.disabled
       FROM passkeys pk JOIN users u ON u.id = pk.user_id
      WHERE pk.credential_id = $1`,
    [credId],
  )).rows[0];
  if (!passkey || passkey.disabled) throw unauthorized('Passkey not recognised');

  const authDataBuf = fromB64u(resp.authenticatorData);
  const authData = parseAuthenticatorData(authDataBuf);
  if (!authData.rpIdHash.equals(sha256(rp.rpId))) throw badRequest('RP ID mismatch');
  if (!authData.userPresent) throw badRequest('User presence check failed');

  const signedData = Buffer.concat([authDataBuf, sha256(clientDataRaw)]);
  const signature = fromB64u(resp.signature);
  const spkiDer = Buffer.from(passkey.public_key_spki, 'base64');
  const ok = cryptoVerify('sha256', signedData, { key: spkiDer, format: 'der', type: 'spki' }, signature);
  if (!ok) throw unauthorized('Invalid passkey signature');

  // Enforce monotonic sign counter when authenticators track it.
  if (Number(passkey.sign_count) > 0 || authData.signCount > 0) {
    if (authData.signCount <= Number(passkey.sign_count)) {
      throw unauthorized('Passkey counter did not advance (possible cloned authenticator).');
    }
  }
  await db.query('UPDATE passkeys SET sign_count = $2, last_used_at = now() WHERE id = $1', [passkey.id, authData.signCount]);
  const token = await createSession(db, passkey.user_id, meta);
  await audit(db, { actor: passkey.email, action: 'login_passkey', recordType: 'passkeys', recordId: passkey.id });
  return {
    token,
    user: { id: passkey.user_id, email: passkey.email, name: passkey.name, role: passkey.role },
  };
}

export async function listPasskeys(db, userId) {
  return (await db.query(
    'SELECT id, label, alg, sign_count, transports, last_used_at, created_at FROM passkeys WHERE user_id = $1 ORDER BY created_at DESC',
    [userId],
  )).rows;
}

export async function deletePasskey(db, userId, id, { actor }) {
  const { rows } = await db.query('DELETE FROM passkeys WHERE id = $1 AND user_id = $2 RETURNING id, label', [id, userId]);
  if (!rows[0]) throw notFound('Passkey not found');
  await audit(db, { actor, action: 'delete', recordType: 'passkeys', recordId: id, before: rows[0] });
  return { ok: true };
}
