// Calls to the owner's Telnyx number: they ring in every browser with NectarOS open, and go to the
// Vapi assistant when nobody answers. Telnyx asks /webhooks/telnyx/voice what to do with a call, and
// asks again when the ringing ends. If this server can't be reached Telnyx uses its own fallback
// instructions, so a call is never lost because NectarOS is off.
// https://developers.telnyx.com/docs/voice/programmable-voice/texml-verbs/dial
import { createPublicKey, verify } from 'node:crypto';
import { audit } from './audit.js';
import { directCallSettings, telnyxKey, telnyxLogin, telnyxToken, removeTelnyxLogin } from './directCalls.js';
import { badRequest, conflict, notFound } from './errors.js';
import { publishEvent } from './events.js';
import { newId } from './ids.js';
import { normalizePhone } from './phone.js';
import { publicUrl } from './publicUrl.js';
import { findContactByPhone } from './recipes/calls.js';
import { setting } from './settings.js';

export const INCOMING_KEY = 'incoming_calls';
const DEFAULTS = { on: false, seconds: 20, vapiAddress: '', publicKey: '' };
const VAPI = /^sip:[\w.+-]{1,100}@sip(\.eu)?\.vapi\.ai$/i;
const DEVICE = /^[\w-]{8,64}$/;
const HERE_SECONDS = 180; // a browser says it is there every 45 seconds, or every minute or two in the background
const SIGNED_WITHIN = 300;
const MAX_BROWSERS = 10;
const E164 = /^\+[1-9]\d{7,14}$/;

const esc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const xml = (inside) => `<?xml version="1.0" encoding="UTF-8"?>\n<Response>${inside}</Response>`;
const dial = (addresses, { from = null, seconds = null, action = null } = {}) => xml(
  `<Dial answerOnBridge="true"${seconds ? ` timeout="${seconds}"` : ''}${action ? ` method="POST" action="${esc(action)}"` : ''}${from ? ` callerId="${esc(from)}"` : ''}>${addresses.map((a) => `<Sip>${esc(a)}</Sip>`).join('')}</Dial>`);
const HANG_UP = xml('<Hangup/>');

const read = async (db) => ({ ...DEFAULTS, ...((await setting(db, INCOMING_KEY)) || {}) });

/** The settings, what is still missing, and what to paste into Telnyx. */
export async function incomingSettings(db, env = process.env) {
  const s = await read(db);
  const calls = await directCallSettings(db, env);
  const app = publicUrl(db, env);
  const missing = [
    !calls.hasKey && 'the Telnyx API key', !calls.connectionId && 'the connection ID',
    !s.publicKey && 'the Telnyx public key', !s.vapiAddress && 'your Vapi SIP address',
    !app.startsWith('https://') && 'an https address in Settings › Domain',
  ].filter(Boolean);
  return {
    ...s, missing, ready: !missing.length,
    smsWebhook: app ? `${app}/webhooks/sms/telnyx` : '',
    smsNumber: calls.fromNumber,
    webhook: app ? `${app}/webhooks/telnyx/voice` : '',
    fallback: s.vapiAddress ? dial([s.vapiAddress]) : '',
  };
}

export async function saveIncomingSettings(db, body = {}, { actor, env = process.env }) {
  const before = await read(db);
  const typed = String(body.vapiAddress ?? before.vapiAddress).trim();
  const vapiAddress = typed && !/^sip:/i.test(typed) ? `sip:${typed}` : typed;
  if (vapiAddress && !VAPI.test(vapiAddress)) throw badRequest('The Vapi SIP address looks like sip:your-name@sip.vapi.ai.');
  const publicKey = String(body.publicKey ?? before.publicKey).trim();
  if (publicKey && Buffer.from(publicKey, 'base64').length !== 32) throw badRequest('That is not a Telnyx public key. Copy it from Keys & Credentials, Public Key.');
  const seconds = Math.round(Number(body.seconds ?? before.seconds));
  if (!(seconds >= 5 && seconds <= 45)) throw badRequest('Ring for between 5 and 45 seconds.');
  const after = { on: Boolean(body.on ?? before.on), seconds, vapiAddress, publicKey };
  // Once a number points here, turning this off still has to send the caller somewhere.
  if (before.vapiAddress && !vapiAddress) throw badRequest('Keep the Vapi SIP address. Calls go there when this is off.');
  await db.query(`INSERT INTO settings (key, effective_from, value) VALUES ($1, '1900-01-01', $2)
    ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [INCOMING_KEY, JSON.stringify(after)]);
  await audit(db, { actor, action: 'update', recordType: 'settings', recordId: INCOMING_KEY, before, after });
  return incomingSettings(db, env);
}

/** Whether Telnyx sent this. The signature covers the time and the body exactly as they arrived. */
export async function fromTelnyx(db, req, now = new Date()) {
  const { publicKey } = await read(db);
  const time = String(req.headers['telnyx-timestamp'] || '');
  const signature = Buffer.from(String(req.headers['telnyx-signature-ed25519'] || ''), 'base64');
  if (!publicKey || signature.length !== 64 || !/^\d+$/.test(time) || Math.abs(now.getTime() / 1000 - Number(time)) > SIGNED_WITHIN) return false;
  try {
    const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKey, 'base64')]), format: 'der', type: 'spki' });
    return verify(null, Buffer.from(`${time}|${req.rawBody || ''}`), key, signature);
  } catch { return false; }
}

// ---------------------------------------------------------------- What Telnyx asks

/** A call has come in: ring the browsers that are open, or go straight to Vapi when there are none. */
export async function routeIncoming(db, body = {}, { env = process.env, now = new Date() } = {}) {
  const s = await incomingSettings(db, env);
  if (!s.vapiAddress) return HANG_UP;
  const normal = normalizePhone(body.From);
  const from = E164.test(normal) ? normal : null; // a withheld number has none to show
  const to = normalizePhone(body.To) || null;
  const lines = s.on && s.ready ? (await db.query(`SELECT p.device, p.sip_username FROM phone_lines p JOIN settings d ON d.key = 'direct_calls'
    WHERE p.seen_at > $1 AND p.connection_id = d.value->>'connectionId' ORDER BY p.seen_at DESC LIMIT ${MAX_BROWSERS}`, [new Date(now.getTime() - HERE_SECONDS * 1000).toISOString()])).rows : [];
  // Telnyx sends the same call again if the first answer was slow.
  const { rows: [call] } = await db.query(`INSERT INTO incoming_calls (id, call_sid, from_number, to_number, devices, ring_seconds, state, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    ON CONFLICT (call_sid) DO UPDATE SET devices = EXCLUDED.devices RETURNING id`,
  [newId(), String(body.CallSid || newId()).slice(0, 200), from, to, lines.map((l) => l.device), lines.length ? s.seconds : 0, lines.length ? 'ringing' : 'passed', now.toISOString()]);
  if (!lines.length) return dial([s.vapiAddress], { from });
  return dial(lines.map((l) => `sip:${l.sip_username}@sip.telnyx.com`), { from, seconds: s.seconds, action: `${s.webhook}/${call.id}` });
}

/** The ringing, or the call that followed it, is over. Only the browser says whether someone picked up:
 *  Telnyx's docs don't promise what an unanswered call is called here. */
export async function routeAfterRinging(db, id, body = {}) {
  const { vapiAddress } = await read(db);
  const { rows: [call] } = await db.query(`UPDATE incoming_calls SET dial_status = $2, state = CASE WHEN state = 'answered' THEN state ELSE 'passed' END
    WHERE id = $1 RETURNING state, from_number`, [id, String(body.DialCallStatus || '').slice(0, 40) || null]);
  if (call?.state === 'answered' || !vapiAddress) return HANG_UP;
  return dial([vapiAddress], { from: call?.from_number });
}

// ---------------------------------------------------------------- What the browser asks

const deviceOf = (body) => {
  const device = String(body?.device || '');
  if (!DEVICE.test(device)) throw badRequest('This browser gave no name for itself.');
  return device;
};

/** Signs one browser in, so calls can ring in it. */
export async function joinLine(db, body, { userId = null, env = process.env, fetchImpl = fetch }) {
  const device = deviceOf(body);
  const s = await incomingSettings(db, env);
  if (!s.on || !s.ready) throw badRequest(s.on ? `Incoming calls still need ${s.missing.join(', ')}.` : 'Ringing in the browser is off.');
  const [key, { connectionId }] = [await telnyxKey(db, env), await directCallSettings(db, env)];
  const row = (await db.query('SELECT * FROM phone_lines WHERE device = $1 AND connection_id = $2', [device, connectionId])).rows[0];
  let token = row ? await telnyxToken(row.credential_id, { key, fetchImpl }) : null;
  if (!token) {
    const login = await telnyxLogin({ key, connectionId, name: 'NectarOS incoming calls', fetchImpl });
    if (!login.sipUsername) throw badRequest('Telnyx gave this browser no address to ring. Try again.');
    await db.query(`INSERT INTO phone_lines (device, user_id, connection_id, credential_id, sip_username) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (device) DO UPDATE SET user_id = EXCLUDED.user_id, connection_id = EXCLUDED.connection_id, credential_id = EXCLUDED.credential_id, sip_username = EXCLUDED.sip_username, seen_at = NULL`,
    [device, userId, connectionId, login.id, login.sipUsername]);
    token = await telnyxToken(login.id, { key, fetchImpl });
    if (!token) throw badRequest('Telnyx did not give a sign-in for incoming calls. Try again.');
  }
  return { token };
}

/** The browser is signed in to Telnyx and can ring. */
export async function lineIsHere(db, body, now = new Date()) {
  const { on } = await read(db);
  const done = on ? await db.query('UPDATE phone_lines SET seen_at = $2 WHERE device = $1', [deviceOf(body), now.toISOString()]) : { rowCount: 0 };
  return { on, known: Boolean(done.rowCount ?? done.affectedRows) };
}

/** Who is ringing this browser now. */
export async function ringingNow(db, body, now = new Date()) {
  const device = deviceOf(body);
  const from = normalizePhone(body.from) || null;
  const { rows } = await db.query(`SELECT * FROM incoming_calls WHERE state = 'ringing' AND $1 = ANY(devices) AND created_at > $2 ORDER BY created_at DESC`,
    [device, new Date(now.getTime() - 90000).toISOString()]);
  const call = rows.find((r) => r.from_number === from) || rows[0];
  if (!call) throw notFound('That call is no longer ringing.');
  const contact = await findContactByPhone(db, call.from_number);
  return { id: call.id, from: call.from_number, contactId: contact?.id || null, who: contact?.name || call.from_number || 'Number withheld', company: contact?.company || null };
}

/** Someone picked up in this browser. Keeps the call in Calls and stops it going on to Vapi. */
export async function answerIncoming(db, id, body, { actor }) {
  const device = deviceOf(body);
  const callId = newId();
  // One statement, so two browsers can't both take the call.
  const { rows: [call] } = await db.query(`UPDATE incoming_calls SET state = 'answered', call_id = $3
    WHERE id = $1 AND $2 = ANY(devices) AND state <> 'answered' RETURNING *`, [id, device, callId]);
  if (!call) throw conflict('That call was already answered.');
  const contact = await findContactByPhone(db, call.from_number);
  await db.query(`INSERT INTO call_records (id, direction, provider, provider_call_id, from_number, to_number, contact_id, company_id, initiated_by, started_at, status, summary, inbox_state)
    VALUES ($1, 'inbound', 'telnyx', $2, $3, $4, $5, $6, 'Inbound caller', now(), 'queued', 'Call in progress', 'read')`,
  [callId, `incoming-${call.id}`, call.from_number, call.to_number, contact?.id || null, contact?.company_id || null]);
  await audit(db, { actor, action: 'create', recordType: 'calls', recordId: callId, after: { provider: 'telnyx', direction: 'inbound', phone: call.from_number, contact_id: contact?.id || null } });
  publishEvent('call', { resource: 'calls', id: callId, status: 'queued' }, { ownerOnly: false });
  return { id: callId };
}

// ---------------------------------------------------------------- Looking after it

/** Someone rang off before it was answered or passed on: keep it, so they can be rung back. */
export async function keepMissedCalls(db, now = new Date()) {
  const { rows } = await db.query(`UPDATE incoming_calls SET state = 'missed' WHERE state = 'ringing' AND created_at < $1::timestamptz - make_interval(secs => ring_seconds + 30) RETURNING *`, [now.toISOString()]);
  for (const call of rows) {
    const contact = await findContactByPhone(db, call.from_number);
    const id = newId();
    await db.query(`INSERT INTO call_records (id, direction, provider, provider_call_id, from_number, to_number, contact_id, company_id, initiated_by, started_at, status, summary, inbox_state)
      VALUES ($1, 'inbound', 'telnyx', $2, $3, $4, $5, $6, 'Inbound caller', $7, 'no_answer', 'They rang and it was not answered in the browser.', 'new')`,
    [id, `incoming-${call.id}`, call.from_number, call.to_number, contact?.id || null, contact?.company_id || null, call.created_at]);
    await db.query('UPDATE incoming_calls SET call_id = $2 WHERE id = $1', [call.id, id]);
    publishEvent('call', { resource: 'calls', id, status: 'no_answer' }, { ownerOnly: false });
  }
  return rows.length;
}

/** Forgets browsers not used for a month, here and at Telnyx, and old routing notes. */
export async function tidyLines(db, { env = process.env, fetchImpl = fetch, now = new Date() } = {}) {
  const old = new Date(now.getTime() - 30 * 86400000).toISOString();
  await db.query('DELETE FROM incoming_calls WHERE created_at < $1', [old]);
  const { rows } = await db.query('SELECT device, credential_id FROM phone_lines WHERE coalesce(seen_at, created_at) < $1', [old]);
  const key = rows.length ? await telnyxKey(db, env) : null;
  for (const line of rows) {
    if (key) await removeTelnyxLogin(line.credential_id, { key, fetchImpl });
    await db.query('DELETE FROM phone_lines WHERE device = $1', [line.device]);
  }
}

/** Vapi sees a passed-on call arrive at its SIP address, so it doesn't know which number was rung. */
export async function numberRung(db, { fromNumber, startedAt }) {
  const from = normalizePhone(fromNumber);
  if (!from) return null;
  const at = new Date(startedAt || Date.now()).getTime();
  const { rows } = await db.query(`SELECT to_number FROM incoming_calls WHERE from_number = $1 AND state = 'passed' AND created_at BETWEEN $2 AND $3 ORDER BY created_at DESC LIMIT 1`,
    [from, new Date(at - 3 * 3600000).toISOString(), new Date(at + 60000).toISOString()]);
  return rows[0]?.to_number || null;
}
