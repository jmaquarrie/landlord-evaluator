// Two-step sign-in with an authenticator app (TOTP, RFC 6238: SHA-1, six digits, 30 seconds).
// A stolen password is then not enough to sign in. Passkeys are already tied to a device, so they
// don't ask for a code. Each code works once, and so does each recovery code.
import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import { HttpError } from './errors.js';
import { open, seal } from './secrets.js';
import { clearLoginFailures, takeTry } from './auth.js';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const EASY = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no letters that look like numbers
const STEP_MS = 30000;
const RECOVERY_CODES = 8;
const hash = (s) => createHash('sha256').update(s).digest('hex');

function toBase32(buf) {
  let bits = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  return bits.match(/.{1,5}/g).map((x) => ALPHABET[parseInt(x.padEnd(5, '0'), 2)]).join('');
}
function fromBase32(text) {
  const bits = [...text].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from(bits.match(/.{8}/g).map((x) => parseInt(x, 2)));
}

/** The code for one 30-second step. */
export function codeAt(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const at = mac[19] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1e6).padStart(6, '0');
}

const rowOf = async (db, userId) => (await db.query('SELECT * FROM user_two_step WHERE user_id = $1', [userId])).rows[0] || null;

/** Uses up a code, or returns false. One update decides, so the same code sent twice at once works once. */
async function useCode(db, row, typed, { recovery = true, now = Date.now() } = {}) {
  const code = String(typed || '').replace(/[\s-]/g, '').toUpperCase();
  if (/^\d{6}$/.test(code)) {
    let secret;
    // The encryption key was changed: only a recovery code can work now.
    try { secret = open(row.secret); } catch { return false; }
    const current = Math.floor(now / STEP_MS);
    // One step either side, for a phone whose clock is a little out.
    for (const step of [current, current - 1, current + 1]) {
      if (codeAt(secret, step) !== code) continue;
      return (await db.query('UPDATE user_two_step SET last_step = $2 WHERE user_id = $1 AND last_step < $2 RETURNING user_id', [row.user_id, step])).rows.length > 0;
    }
    return false;
  }
  if (!recovery || code.length !== 10) return false;
  return (await db.query('UPDATE user_two_step SET recovery = array_remove(recovery, $2) WHERE user_id = $1 AND $2 = ANY(recovery) RETURNING user_id', [row.user_id, hash(code)])).rows.length > 0;
}

export async function twoStepStatus(db, userId) {
  const row = await rowOf(db, userId);
  return { on: Boolean(row?.enabled_at), since: row?.enabled_at || null, recoveryLeft: row?.enabled_at ? row.recovery.length : 0 };
}

/** After the right password or link: passes when two-step is off, or the code is right. Otherwise refuses and says a code is needed. */
export async function checkSecondStep(db, user, code) {
  const row = await rowOf(db, user.id);
  if (!row?.enabled_at) return;
  const ask = (message) => { throw new HttpError(401, message, { twoStep: true }); };
  if (!String(code || '').trim()) ask('Enter the code from your authenticator app.');
  const tries = `code:${user.id}`;
  if (!takeTry(tries)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
  if (!(await useCode(db, row, code))) ask('That code is wrong or has been used. Try the next one.');
  clearLoginFailures(tries);
}

/** Makes a new key to scan. Nothing changes at sign-in until a code from it is checked. */
export async function beginTwoStep(db, user) {
  const secret = toBase32(randomBytes(20));
  const { rows } = await db.query(
    `INSERT INTO user_two_step (user_id, secret) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET secret = EXCLUDED.secret, last_step = 0, created_at = now()
       WHERE user_two_step.enabled_at IS NULL RETURNING user_id`, [user.id, seal(secret)]);
  if (!rows.length) throw new HttpError(409, 'Two-step sign-in is already on.');
  const label = encodeURIComponent(`NectarOS:${user.email}`);
  return { key: secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=NectarOS` };
}

/** Switches it on once a code proves the app is set up. The recovery codes are shown this once. */
export async function confirmTwoStep(db, user, code) {
  const row = await rowOf(db, user.id);
  if (!row || row.enabled_at) throw new HttpError(409, row ? 'Two-step sign-in is already on.' : 'Start again to get a new code to scan.');
  const tries = `code:${user.id}`;
  if (!takeTry(tries)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
  if (!(await useCode(db, row, code, { recovery: false }))) throw new HttpError(400, 'That code is wrong. Check the time on your phone is right, then try the next code.');
  clearLoginFailures(tries);
  const codes = Array.from({ length: RECOVERY_CODES }, () => Array.from({ length: 10 }, () => EASY[randomInt(EASY.length)]).join(''));
  const { rows } = await db.query('UPDATE user_two_step SET enabled_at = now(), recovery = $2 WHERE user_id = $1 AND secret = $3 AND enabled_at IS NULL RETURNING user_id', [user.id, codes.map(hash), row.secret]);
  if (!rows.length) throw new HttpError(409, 'Start again to get a new code to scan.');
  return { recovery: codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`) };
}

export const removeTwoStep = async (db, userId) => (await db.query('DELETE FROM user_two_step WHERE user_id = $1 AND enabled_at IS NOT NULL RETURNING user_id', [userId])).rows.length > 0;
