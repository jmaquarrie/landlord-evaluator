// Calls you make yourself (F-565): in the browser over your Telnyx number, or from your phone.
// Telnyx carries the sound straight between the browser and the other person. This only checks who may
// be rung, gives the browser a short-lived sign-in and keeps the call in Calls. The Telnyx key never
// leaves the server. https://developers.telnyx.com/docs/voice/webrtc/telephony-credentials-and-tokens
import { createReadStream } from 'node:fs';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { audit } from './audit.js';
import { badRequest, conflict, HttpError, notFound } from './errors.js';
import { publishEvent } from './events.js';
import { newId } from './ids.js';
import { normalizePhone } from './phone.js';
import { findContactByPhone } from './recipes/calls.js';
import { open, seal } from './secrets.js';
import { setting } from './settings.js';

const API = 'https://api.telnyx.com/v2/telephony_credentials';
const SETTING = 'direct_calls';
const KEY = 'telnyx:apiKey';
const LOGIN = 'telnyx:login'; // the sign-in made for the browser: "<connection> <credential>"
const E164 = /^\+[1-9]\d{7,14}$/;
const RESULTS = ['completed', 'no_answer', 'voicemail', 'busy', 'failed'];
const SOUND = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg' };

const text = (v, max) => String(v ?? '').trim().slice(0, max);
const secret = async (db, name) => {
  const row = (await db.query('SELECT value FROM app_secrets WHERE name = $1', [name])).rows[0];
  return row ? open(row.value) : null;
};
const keep = (db, name, value) => db.query(
  'INSERT INTO app_secrets (name, value) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = now()', [name, seal(value)]);

export const telnyxKey = async (db, env) => (await secret(db, KEY)) || env.TELNYX_API_KEY || null;

/** Whether calls can be made in the browser, and what is still to be filled in. Never the key itself. */
export async function directCallSettings(db, env = process.env) {
  const s = (await setting(db, SETTING)) || {};
  const hasKey = Boolean(await telnyxKey(db, env));
  const missing = [!hasKey && 'the Telnyx API key', !s.connectionId && 'the connection ID', !s.fromNumber && 'your Telnyx number'].filter(Boolean);
  return { connectionId: s.connectionId || '', fromNumber: s.fromNumber || '', hasKey, ready: !missing.length, missing };
}

export async function saveDirectCallSettings(db, body = {}, { actor, env = process.env }) {
  const connectionId = text(body.connectionId, 60);
  if (connectionId && !/^\d{5,30}$/.test(connectionId)) throw badRequest('The connection ID is a long number, shown on the SIP connection in Telnyx.');
  const fromNumber = normalizePhone(body.fromNumber);
  if (fromNumber && !E164.test(fromNumber)) throw badRequest('Enter your Telnyx number in full, such as +441234567890.');
  if (text(body.apiKey, 300)) {
    await keep(db, KEY, text(body.apiKey, 300));
    await db.query('DELETE FROM app_secrets WHERE name = $1', [LOGIN]); // it may belong to another account
  }
  await db.query(`INSERT INTO settings (key, effective_from, value) VALUES ($1, '1900-01-01', $2)
    ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [SETTING, JSON.stringify({ connectionId, fromNumber })]);
  await audit(db, { actor, action: 'update', recordType: 'settings', recordId: SETTING, after: { connectionId, fromNumber, keyChanged: Boolean(text(body.apiKey, 300)) } });
  return directCallSettings(db, env);
}

async function telnyx(url, key, body, fetchImpl, method = 'POST') {
  let res;
  try {
    res = await fetchImpl(url, {
      method, signal: AbortSignal.timeout(15000),
      headers: { authorization: `Bearer ${key}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new HttpError(502, 'Could not reach Telnyx. Try again.');
  }
  const said = await res.text();
  if (res.ok) return { said };
  if (res.status === 404) return { missing: true };
  if (res.status === 401 || res.status === 403) throw badRequest('Telnyx refused the API key. Check it in Settings › Recipes & calls.');
  let why = '';
  try { why = JSON.parse(said).errors?.[0]?.detail || ''; } catch { /* not JSON */ }
  throw badRequest(`Telnyx would not start a call (${res.status}).${why ? ` It said: ${text(why, 200)}` : ''}`);
}

/** A token for a saved sign-in, good for up to a day, or null when Telnyx no longer has that sign-in. */
export async function telnyxToken(credentialId, { key, fetchImpl }) {
  const out = await telnyx(`${API}/${encodeURIComponent(credentialId)}/token`, key, null, fetchImpl);
  return out.missing ? null : out.said.trim();
}

/** Makes a sign-in on the connection. `sipUsername` is where it can be rung. */
export async function telnyxLogin({ key, connectionId, name, fetchImpl }) {
  const made = await telnyx(API, key, { connection_id: connectionId, name }, fetchImpl);
  let data = null;
  try { data = JSON.parse(made.said).data; } catch { /* below */ }
  if (made.missing || !data?.id) throw badRequest('Telnyx does not know that connection. Check the connection ID in Settings › Recipes & calls.');
  return { id: data.id, sipUsername: data.sip_username || null };
}

export const removeTelnyxLogin = (id, { key, fetchImpl }) => telnyx(`${API}/${encodeURIComponent(id)}`, key, null, fetchImpl, 'DELETE').catch(() => null);

/** A sign-in for calls out. */
async function browserToken(db, { key, connectionId, fetchImpl }) {
  const [connection, saved] = String((await secret(db, LOGIN)) || '').split(' ');
  const token = saved && connection === connectionId ? await telnyxToken(saved, { key, fetchImpl }) : null;
  if (token) return token;
  const { id } = await telnyxLogin({ key, connectionId, name: 'NectarOS browser calls', fetchImpl });
  await keep(db, LOGIN, `${connectionId} ${id}`);
  const fresh = await telnyxToken(id, { key, fetchImpl });
  if (!fresh) throw badRequest('Telnyx did not give a sign-in for the call. Try again.');
  return fresh;
}

/** Checks who is being rung, saves the call and, for a call in the browser, gives what it needs to dial. */
export async function startDirectCall(db, body = {}, { actor, env = process.env, fetchImpl = fetch }) {
  const by = body.by === 'phone' ? 'phone' : 'browser';
  const contact = body.contactId ? (await db.query('SELECT id, name, phone, company_id, do_not_call FROM contacts WHERE id = $1 AND deleted_at IS NULL', [text(body.contactId, 80)])).rows[0] : null;
  if (body.contactId && !contact) throw notFound('That contact was not found.');
  const to = normalizePhone(body.phone || contact?.phone);
  if (!E164.test(to)) throw badRequest('Enter a full phone number, such as 07700 900100.');
  const restricted=await db.query('SELECT phone FROM contacts WHERE phone IS NOT NULL AND (deleted_at IS NOT NULL OR do_not_call)');
  if (restricted.rows.some(row=>normalizePhone(row.phone)===to)) throw badRequest('This number is archived or marked do not call.');
  const known = contact || await findContactByPhone(db, to);
  if (known?.do_not_call) throw badRequest(`${known.name} is marked do not call.`);
  const has = async (table, id) => (id && (await db.query(`SELECT id FROM ${table} WHERE id = $1`, [text(id, 80)])).rows[0]?.id) || null;
  const [propertyId, dealId] = [await has('properties', body.propertyId), await has('deals', body.dealId)];

  let line = null;
  if (by === 'browser') {
    const s = await directCallSettings(db, env);
    if (!s.ready) throw badRequest(`Calls in the browser need ${s.missing.join(', ')}. Add it in Settings › Recipes & calls.`);
    line = { token: await browserToken(db, { key: await telnyxKey(db, env), connectionId: s.connectionId, fetchImpl }), from: s.fromNumber };
  }
  const id = newId();
  const who = known?.name || text(body.name, 120) || to;
  await db.query(`INSERT INTO call_records (id, direction, provider, provider_call_id, from_number, to_number, contact_id, property_id, deal_id, company_id, initiated_by, started_at, status, summary, inbox_state)
    VALUES ($1, 'outbound', $2, $3, $4, $5, $6, $7, $8, $9, $10, now(), $11, $12, 'read')`,
  [id, by === 'browser' ? 'telnyx' : 'device', `direct-${id}`, line?.from || null, to, known?.id || null, propertyId, dealId, known?.company_id || null, actor,
    by === 'browser' ? 'queued' : 'completed', by === 'browser' ? 'Call in progress' : `Called ${who} from your phone.`]);
  await audit(db, { actor, action: 'create', recordType: 'calls', recordId: id, after: { provider: by === 'browser' ? 'telnyx' : 'device', phone: to, contact_id: known?.id || null, recorded: by === 'browser' && body.record === true } });
  publishEvent('call', { resource: 'calls', id, status: by === 'browser' ? 'queued' : 'completed' }, { ownerOnly: false });
  const from = { email: ['emails', 'emails'], call: ['call_records', 'calls'] }[body.source?.type];
  if (from && await has(from[0], body.source.id)) {
    await audit(db, { actor, action: 'direct-call', recordType: from[1], recordId: text(body.source.id, 80), after: { call_id: id, who } });
  }
  return { id, to, who, ...(line || {}) };
}

const mine = async (db, id) => {
  const call = (await db.query("SELECT * FROM call_records WHERE id = $1 AND provider IN ('telnyx', 'device')", [id])).rows[0];
  if (!call) throw notFound('That call was not found.');
  return call;
};

/** How the call went, and your notes. Can be sent again to add notes. */
export async function finishDirectCall(db, id, body = {}, { actor }) {
  const call = await mine(db, id);
  const status = RESULTS.includes(body.status) ? body.status : call.status === 'queued' ? 'completed' : call.status;
  const seconds = body.durationSec === undefined ? call.duration_sec : Math.min(86400, Math.max(0, Math.round(Number(body.durationSec) || 0)));
  const notes = text(body.notes, 4000);
  const plain = call.direction === 'inbound' ? (status === 'completed' ? 'They called and you spoke.' : 'They called. The call did not connect.') : { completed: 'You called and spoke.', no_answer: 'You called. No answer.', voicemail: 'You called and got voicemail.', busy: 'You called. The line was busy.', failed: 'The call did not connect.' }[status];
  const { rows } = await db.query('UPDATE call_records SET status = $2, duration_sec = $3, summary = $4, updated_at = now() WHERE id = $1 RETURNING *',
    [id, status, seconds, notes || (call.status === 'queued' || body.status ? plain : call.summary)]);
  await audit(db, { actor, action: 'update', recordType: 'calls', recordId: id, before: { status: call.status, duration_sec: call.duration_sec }, after: { status, duration_sec: seconds, ...(notes ? { notes } : {}) } });
  publishEvent('call', { resource: 'calls', id, status }, { ownerOnly: false });
  return rows[0];
}

const soundFile = (dir, call) => path.join(dir, 'calls', path.basename(String(call.recording_url || '').replace(/^stored:/, '')));

/** Keeps the sound the browser recorded, for as long as Settings says recordings are kept. */
export async function saveDirectRecording(db, id, { buffer, mime }, { dir, actor, now = new Date() }) {
  const call = await mine(db, id);
  if (call.provider !== 'telnyx') throw badRequest('Only calls made in the browser can be recorded.');
  if (call.recording_url) throw conflict('This call already has its recording.');
  const kind = SOUND[String(mime || '').split(';')[0].trim().toLowerCase()];
  if (!kind || !buffer?.length) throw badRequest('That is not a recording NectarOS can keep.');
  const days = Number((await setting(db, 'recipe_limits'))?.recordingRetentionDays ?? 90) || 90;
  await mkdir(path.join(dir, 'calls'), { recursive: true });
  await writeFile(path.join(dir, 'calls', `${id}.${kind}`), buffer);
  await db.query('UPDATE call_records SET recording_url = $2, recording_expires_at = $3, updated_at = now() WHERE id = $1',
    [id, `stored:${id}.${kind}`, new Date(now.getTime() + days * 86400000).toISOString()]);
  await audit(db, { actor, action: 'record', recordType: 'calls', recordId: id, after: { bytes: buffer.length } });
  return { saved: true };
}

/** The kept sound, or null when this call's recording is held elsewhere (Vapi). */
export async function openDirectRecording(call, { dir, now = new Date() }) {
  if (!String(call.recording_url || '').startsWith('stored:')) return null;
  if (call.recording_expires_at && new Date(call.recording_expires_at) <= now) throw notFound('This recording is past the time you chose to keep recordings.');
  const file = soundFile(dir, call);
  const info = await stat(file).catch(() => null);
  if (!info) throw notFound('The recording is missing from the server.');
  const type = Object.keys(SOUND).find((k) => file.endsWith(`.${SOUND[k]}`)) || 'audio/webm';
  return { type, size: info.size, stream: createReadStream(file) };
}

export const removeDirectRecording = (call, { dir }) => (String(call?.recording_url || '').startsWith('stored:') ? unlink(soundFile(dir, call)).catch(() => {}) : null);

/** Deletes sound past its date, and closes calls whose page was shut before it could say how they ended. */
export async function tidyDirectCalls(db, { dir, now = new Date() }) {
  const { rows } = await db.query("SELECT id, recording_url FROM call_records WHERE recording_url LIKE 'stored:%' AND recording_expires_at <= $1", [now.toISOString()]);
  for (const call of rows) await removeDirectRecording(call, { dir });
  await db.query("UPDATE call_records SET status = 'failed', summary = 'The page closed before the call was finished.', updated_at = now() WHERE provider = 'telnyx' AND status = 'queued' AND started_at < $1", [new Date(now.getTime() - 6 * 3600000).toISOString()]);
}
