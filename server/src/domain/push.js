// Phone alerts, sent straight from this server to the phone's own push service (Apple, Google, Mozilla
// or Microsoft) with Web Push. What is sent is encrypted for that phone, so the push service can't read it.
//
// Alerts only ever go to the signed-in person's own devices, which they switched on themselves. This is
// not a way to contact anyone else, so it doesn't go through approvals. No email address or name is
// sent to the push services.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import * as webpush from 'web-push';
import { calendarDay } from '../../../src/lib/calendar.js';
import { accessFor } from './auth.js';
import { audit } from './audit.js';
import { FULL_ACCESS } from './access.js';
import { KIND_LABELS, briefConfig, buildBrief, sentences } from './brief.js';
import { HttpError, badRequest, notFound } from './errors.js';
import { newId } from './ids.js';
import { duePhrase, userKeyOf, getNotificationSettings } from './notifications.js';
import { open, seal } from './secrets.js';
import { latestSettings } from './settings.js';

const pushActionSecret = () => process.env.APP_SECRET || process.env.API_TOKEN || 'nectaros-push-action-local';

export function signPushAction({ approvalId, action, userId = null, ttlMs = 24 * 3600 * 1000 }) {
  const payload = Buffer.from(JSON.stringify({
    approvalId: String(approvalId),
    action: String(action),
    userId: userId || null,
    exp: Date.now() + ttlMs,
  }), 'utf8').toString('base64url');
  const sig = createHmac('sha256', pushActionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyPushAction(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = createHmac('sha256', pushActionSecret()).update(payload).digest();
  const actual = Buffer.from(sig, 'base64url');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data?.approvalId || !data?.action || !data?.exp || Date.now() > Number(data.exp)) return null;
    if (!['approve', 'cancel', 'snooze'].includes(data.action)) return null;
    return data;
  } catch {
    return null;
  }
}

const KEY = 'push:vapid';
const CHOICES = ['brief', 'urgent', 'decisions', 'details'];
const MAX_DEVICES = 10;
const BRIEF_HOURS = 4; // a server that was off sends the brief late, but not in the afternoon
// The server posts to the address a browser gives it, so only the real push services are allowed.
const SERVICES = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const ukTime = (now) => clock.format(new Date(now));
/** Between `from` and `to`, which may run past midnight. The same time twice means no quiet hours. */
export const isQuiet = (time, { quietFrom, quietTo }) => (quietFrom <= quietTo ? time >= quietFrom && time < quietTo : time >= quietFrom || time < quietTo);

/** This server's own key pair, made once. A device only accepts alerts signed with the key it joined with. */
export async function pushKeys(db) {
  const read = async () => (await db.query('SELECT value FROM app_secrets WHERE name = $1', [KEY])).rows[0]?.value;
  let stored = await read();
  if (!stored) {
    await db.query('INSERT INTO app_secrets (name, value) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING', [KEY, seal(JSON.stringify(webpush.generateVAPIDKeys()))]);
    stored = await read();
  }
  try {
    return JSON.parse(open(stored));
  } catch {
    throw new HttpError(409, 'The key for phone alerts can’t be read. Check that APP_SECRET on the server has not changed.');
  }
}

const view = ({ id, label, brief, urgent, decisions, details, last_sent_at, stopped_at, created_at }) => ({ id, label, brief, urgent, decisions, details, last_sent_at, stopped_at, created_at });

export async function listDevices(db, who) {
  return (await db.query('SELECT * FROM push_devices WHERE user_key = $1 ORDER BY created_at', [userKeyOf(who.access, who.user)])).rows.map(view);
}

async function own(db, id, who) {
  const row = (await db.query('SELECT * FROM push_devices WHERE id = $1 AND user_key = $2', [id, userKeyOf(who.access, who.user)])).rows[0];
  if (!row) throw notFound('That device was not found.');
  return row;
}

function readSubscription(s) {
  let url;
  try { url = new URL(s?.endpoint); } catch { throw badRequest('This browser gave no address for alerts.'); }
  if (url.protocol !== 'https:' || url.port || url.username || !SERVICES.some((r) => r.test(url.hostname))) throw badRequest('This browser’s alert service is not supported.');
  const key = (v, bytes) => typeof v === 'string' && /^[\w-]+={0,2}$/.test(v) && Buffer.from(v, 'base64url').length === bytes;
  if (!key(s.keys?.p256dh, 65) || !key(s.keys?.auth, 16)) throw badRequest('This browser gave no key for alerts.');
  return { endpoint: url.href, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } };
}

const claim = async (db, userKey, key) => (await db.query('INSERT INTO push_sent (user_key, item_key) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING item_key', [userKey, key])).rows.length > 0;
const urgentKey = (i, day) => `urgent:${i.key}:${i.due_on && i.due_on < day ? 'late' : 'soon'}:${i.due_on || ''}`;
const decisionKey = (d) => `decision:${d.id}:${d.put_off_until ? new Date(d.put_off_until).toISOString() : ''}`;

export async function addDevice(db, body, who) {
  const sub = readSubscription(body?.subscription);
  const { access, user, actor } = who;
  const userKey = userKeyOf(access, user);
  const hash = createHash('sha256').update(sub.endpoint).digest('hex');
  const label = String(body.label || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'This device';
  const { rows: active } = await db.query('SELECT endpoint_hash FROM push_devices WHERE user_key = $1 AND stopped_at IS NULL', [userKey]);
  if (active.length >= MAX_DEVICES && !active.some((d) => d.endpoint_hash === hash)) throw badRequest(`Alerts can go to ${MAX_DEVICES} devices. Remove one first.`);
  // What is already on the list is not news. Only what comes up from now on is.
  if (!active.length) {
    const b = await buildBrief(db, { access, user, quick: true });
    for (const k of [...b.all.filter((i) => i.urgent).map((i) => urgentKey(i, b.day)), ...b.decisions.map(decisionKey)]) await claim(db, userKey, k);
  }
  // One browser has one address: if someone else signs in on it, it becomes theirs.
  const { rows: [row] } = await db.query(
    `INSERT INTO push_devices (id, user_key, user_id, endpoint_hash, subscription, label) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (endpoint_hash) DO UPDATE SET subscription = EXCLUDED.subscription, label = EXCLUDED.label, stopped_at = NULL, updated_at = now(),
       brief = CASE WHEN push_devices.user_key = EXCLUDED.user_key THEN push_devices.brief ELSE true END,
       urgent = CASE WHEN push_devices.user_key = EXCLUDED.user_key THEN push_devices.urgent ELSE true END,
       decisions = CASE WHEN push_devices.user_key = EXCLUDED.user_key THEN push_devices.decisions ELSE true END,
       details = push_devices.details AND push_devices.user_key = EXCLUDED.user_key,
       user_key = EXCLUDED.user_key, user_id = EXCLUDED.user_id
     RETURNING *`, [newId(), userKey, user?.id || null, hash, seal(JSON.stringify(sub)), label]);
  await audit(db, { actor, action: 'create', recordType: 'push_devices', recordId: row.id, after: view(row) });
  return view(row);
}

export async function editDevice(db, id, body, who) {
  const before = await own(db, id, who);
  const patch = Object.fromEntries(CHOICES.filter((k) => typeof body?.[k] === 'boolean').map((k) => [k, body[k]]));
  if (!Object.keys(patch).length) throw badRequest('Nothing to change.');
  const next = { ...before, ...patch };
  const { rows: [row] } = await db.query('UPDATE push_devices SET brief = $2, urgent = $3, decisions = $4, details = $5, updated_at = now() WHERE id = $1 RETURNING *',
    [id, next.brief, next.urgent, next.decisions, next.details]);
  await audit(db, { actor: who.actor, action: 'update', recordType: 'push_devices', recordId: id, before: view(before), after: view(row) });
  return view(row);
}

export async function removeDevice(db, id, who) {
  const before = await own(db, id, who);
  await db.query('DELETE FROM push_devices WHERE id = $1', [id]);
  await audit(db, { actor: who.actor, action: 'delete', recordType: 'push_devices', recordId: id, before: view(before) });
  return { ok: true };
}

/** Sends one alert to one device. True when the push service took it. */
async function send(db, device, message, { fetchImpl, urgency = 'normal', ttl = 12 * 3600 }) {
  const keys = await pushKeys(db);
  let sub;
  try { sub = JSON.parse(open(device.subscription)); } catch { throw new HttpError(409, 'This device’s address can’t be read. Turn alerts off and on again on it.'); }
  const { endpoint, headers, body } = webpush.generateRequestDetails(sub, JSON.stringify({ ...message, body: String(message.body).slice(0, 500) }), {
    // The push services want a contact. PUSH_CONTACT is optional so nobody's details are sent by default.
    vapidDetails: { subject: process.env.PUSH_CONTACT || 'mailto:alerts@example.com', ...keys }, TTL: ttl, urgency,
  });
  delete headers['Content-Length'];
  const res = await fetchImpl(endpoint, { method: 'POST', headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, String(v)])), body, redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (res.ok) await db.query('UPDATE push_devices SET last_sent_at = now() WHERE id = $1', [device.id]);
  // Gone for good: the person removed the app or took back permission.
  else if ([404, 410].includes(res.status)) await db.query('UPDATE push_devices SET stopped_at = now() WHERE id = $1', [device.id]);
  return { ok: res.ok, status: res.status };
}

export async function testDevice(db, id, who, { fetchImpl = fetch } = {}) {
  const device = await own(db, id, who);
  let r;
  try {
    r = await send(db, device, { title: 'NectarOS', body: 'Alerts are working on this device.', href: '#/settings/notifications', tag: 'test' }, { fetchImpl, urgency: 'high', ttl: 300 });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, 'The server could not reach the phone’s alert service. Check that it can connect to the internet.');
  }
  if (!r.ok) throw new HttpError(502, [404, 410].includes(r.status) ? 'This device no longer accepts alerts. Turn them on again on it.' : `The phone’s alert service refused the test (${r.status}).`);
  return { ok: true };
}

const unique = (xs) => [...new Set(xs)];

/** Words for the morning alert. Names and addresses only when the person asked for them on that device. */
export function briefMessage(b, details) {
  const legal = b.items.filter((i) => i.legal).length;
  const waiting = b.decisions.length ? `${plural(b.decisions.length, 'decision')} waiting for you.` : '';
  const title = b.items.length ? `${plural(b.items.length, 'thing')} to look at today` : 'Decisions waiting for you';
  const body = details && b.items.length
    ? [...b.items.slice(0, 3).map((i) => i.title), b.items.length > 3 && `and ${b.items.length - 3} more`, waiting].filter(Boolean).join('\n')
    : [legal && `${legal} with a legal rule or deadline.`, waiting].filter(Boolean).join(' ') || 'Open NectarOS to see them.';
  return { title, body, href: '#/', tag: `brief-${b.day}` };
}

export function alertMessage({ urgent, decisions }, details, day, { userId = null } = {}) {
  const one = urgent.length + decisions.length === 1 ? urgent[0] || decisions[0] : null;
  if (one && urgent.length) {
    return details ? { title: one.title, body: sentences(duePhrase(one.due_on, day), one.why), href: one.action.href, tag: one.key.slice(0, 100) }
      : { title: 'Something needs you now', body: `${KIND_LABELS[one.kind]}. Open NectarOS to see it.`, href: one.action.href, tag: one.key.slice(0, 100) };
  }
  if (one) {
    if(one.way==='assistant')return {title:'Maestro needs your approval',body:'Review the draft in NectarOS.',href:'#/today/maestro',tag:'maestro-review'};
    const approvalId = one.id || (String(one.key || '').startsWith('decision:') ? String(one.key).slice(9) : null);
    const isUndo = one.autonomy_tier === 'undo' || Boolean(one.auto_approve_at);
    const actions = approvalId
      ? (isUndo
        ? [{ action: 'cancel', title: 'Cancel send' }, { action: 'approve', title: 'Send now' }]
        : [{ action: 'approve', title: 'Approve' }, { action: 'snooze', title: 'Snooze 1d' }])
      : [];
    const actionTokens = approvalId
      ? Object.fromEntries(actions.map((a) => [a.action, signPushAction({ approvalId, action: a.action, userId })]))
      : null;
    return {
      title: isUndo ? 'Auto-sending soon' : 'A decision is waiting',
      body: details ? one.title : 'Open NectarOS to approve or reject it.',
      href: '#/',
      tag: isUndo ? `undo-${approvalId}` : 'decisions',
      ...(actions.length ? { actions, actionTokens } : {}),
    };
  }
  const parts = [urgent.length && `${unique(urgent.map((i) => KIND_LABELS[i.kind])).join(', ')}.`, decisions.length && `${plural(decisions.length, 'decision')} waiting for you.`].filter(Boolean);
  return {
    title: urgent.length ? `${plural(urgent.length, 'thing needs', 'things need')} you now` : `${decisions.length} decisions are waiting`,
    body: details ? [...urgent, ...decisions].slice(0, 4).map((i) => i.title).join('\n') : urgent.length ? parts.join(' ') : 'Open NectarOS to approve or reject them.',
    href: '#/', tag: urgent.length ? 'urgent' : 'decisions',
  };
}

/** Sends what is due now to everyone who asked for alerts. Runs every minute; safe to run twice at once. */
export async function runAlerts(db, { now = new Date(), fetchImpl = fetch, log = null } = {}) {
  const { rows: devices } = await db.query('SELECT * FROM push_devices WHERE stopped_at IS NULL ORDER BY user_key, created_at');
  const out = { sent: 0, failed: 0 };
  if (!devices.length) return out;
  const cfg = briefConfig(await latestSettings(db));
  const time = ukTime(now);
  const day = calendarDay(now);
  const until = `${String(Number(cfg.briefAt.slice(0, 2)) + BRIEF_HOURS).padStart(2, '0')}${cfg.briefAt.slice(2)}`;
  const morning = time >= cfg.briefAt && time < until;
  const quiet = isQuiet(time, cfg);
  if (quiet && !morning) return out;
  const usersExist = (await db.query('SELECT 1 FROM users LIMIT 1')).rows.length > 0;

  const deliver = async (list, message, urgency) => {
    let ok = 0;
    for (const d of list) {
      try {
        const r = await send(db, d, message(d), { fetchImpl, urgency });
        if (r.ok) ok += 1; else { out.failed += 1; log?.warn({ device: d.id, status: r.status }, 'phone alert refused'); }
      } catch (err) {
        out.failed += 1;
        log?.warn({ device: d.id, err: err.message }, 'phone alert not sent');
      }
    }
    out.sent += ok;
    return ok > 0;
  };

  for (const userKey of unique(devices.map((d) => d.user_key))) {
    const mine = devices.filter((d) => d.user_key === userKey);
    let who = { access: FULL_ACCESS, user: null };
    if (mine[0].user_id) {
      const user = (await db.query('SELECT * FROM users WHERE id = $1 AND NOT disabled', [mine[0].user_id])).rows[0];
      if (!user) continue;
      who = { access: await accessFor(db, user), user };
    } else if (usersExist) continue; // switched on before there were accounts, so nobody's now
    const release = (keys) => db.query('DELETE FROM push_sent WHERE user_key = $1 AND item_key = ANY($2)', [userKey, keys]);

    if (morning && mine.some((d) => d.brief) && await claim(db, userKey, `brief:${day}`)) {
      const b = await buildBrief(db, { ...who, now });
      if (b.items.length || b.decisions.length) {
        if (!await deliver(mine.filter((d) => d.brief), (d) => briefMessage(b, d.details), 'normal')) { await release([`brief:${day}`]); continue; }
        // The brief covers these, so they don't arrive again on their own a minute later.
        for (const k of [...b.items.filter((i) => i.urgent).map((i) => urgentKey(i, day)), ...b.decisions.map(decisionKey)]) await claim(db, userKey, k);
      }
    }
    if (quiet) continue;
    // SMS shares the immediate-alert switch. Never put the sender or message on a lock screen.
    const phones = mine.filter(d => d.urgent);
    if (phones.length && who.access.isOwner && (await getNotificationSettings(db,who)).types.some(t=>t.id==='sms_new'&&t.enabled)) {
      const since = new Date(Math.max(now.getTime()-86400000,Math.min(...phones.map(d=>Date.parse(d.created_at)))));
      const {rows: texts}=await db.query(
        `SELECT id,sent_at FROM vapi_sms WHERE direction='inbound' AND inbox_state='new'
          AND sent_at > $1 AND sent_at <= $2 AND (remind_at IS NULL OR remind_at <= $2)
          AND 'sms_new:' || id NOT IN (SELECT item_key FROM notification_dismissals WHERE user_key=$3 AND (snoozed_until IS NULL OR snoozed_until > $2))
          AND 'sms_new:' || id NOT IN (SELECT item_key FROM push_sent WHERE user_key=$3)
          ORDER BY sent_at DESC LIMIT 50`, [since,now,userKey]);
      const pending=[];
      for(const text of texts) if(await claim(db,userKey,'sms_new:'+text.id)) pending.push(text);
      if(pending.length){
        const targets=phones.filter(d=>Date.parse(d.created_at)<Date.parse(pending[0].sent_at));
        const ok=await deliver(targets,()=>({title:'New SMS',body:'Open NectarOS to read your messages.',
          href:pending.length===1?'#/calls/'+encodeURIComponent(pending[0].id):'#/calls',tag:'sms'}),'high');
        if(!ok)await release(pending.map(t=>'sms_new:'+t.id));
      }
    }
    const b = await buildBrief(db, { ...who, now, quick: true });
    const fresh = { urgent: [], decisions: [], keys: [] };
    const take = async (kind, item, key) => { if (await claim(db, userKey, key)) { fresh[kind].push(item); fresh.keys.push(key); } };
    for (const i of b.all) if (i.urgent) await take('urgent', i, urgentKey(i, day));
    for (const d of b.decisions) await take('decisions', d, decisionKey(d));
    if (!fresh.keys.length) continue;
    const parts = (d) => ({ urgent: d.urgent ? fresh.urgent : [], decisions: d.decisions ? fresh.decisions : [] });
    const wanting = mine.filter((d) => parts(d).urgent.length + parts(d).decisions.length);
    if (wanting.length && !await deliver(wanting, (d) => alertMessage(parts(d), d.details, day, { userId: who.user?.id || null }), 'high')) await release(fresh.keys);
  }
  return out;
}
