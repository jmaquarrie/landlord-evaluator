// Encrypts stored tokens with APP_SECRET (AES-256-GCM). Without APP_SECRET they are stored as given:
// fine for a server only you can reach, but set APP_SECRET for anything else.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const keyOf = (secret) => createHash('sha256').update(String(secret)).digest();

export function seal(value, secret = process.env.APP_SECRET) {
  if (!secret) return value;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyOf(secret), iv);
  const enc = Buffer.concat([c.update(String(value), 'utf8'), c.final()]);
  return `enc:v1:${Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64')}`;
}

export function open(value, secret = process.env.APP_SECRET) {
  if (!String(value).startsWith('enc:v1:')) return value;
  if (!secret) throw new Error('Stored tokens are encrypted but APP_SECRET is not set');
  const raw = Buffer.from(String(value).slice(7), 'base64');
  const d = createDecipheriv('aes-256-gcm', keyOf(secret), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}
