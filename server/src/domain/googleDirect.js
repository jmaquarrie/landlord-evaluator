// Direct Google OAuth for Gmail & Google Calendar (removes n8n dependency).
// Uses GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET, falling back to GDRIVE_CLIENT_ID / GDRIVE_CLIENT_SECRET.
// Tokens are sealed with APP_SECRET in app_secrets.
import { randomBytes } from 'node:crypto';
import { audit } from './audit.js';
import { sameSecret } from './auth.js';
import { useClearance } from './sendGate.js';
import { badRequest, HttpError } from './errors.js';
import { takeCalendars, takeEvents } from './googleCalendars.js';
import { ingestEmail } from './email.js';
import { publicUrl, withDomain } from './publicUrl.js';
import { open, seal } from './secrets.js';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';
const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const CAL_API = 'https://www.googleapis.com/calendar/v3';

const SECRET_TOKEN = 'google:direct:token';
const SECRET_META = 'google:direct:meta';
const SECRET_STATE = 'google:direct:state';
const SECRET_PUBSUB = 'google:pubsub_secret';

const SCOPE_MAP = {
  gmail: ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.send'],
  calendar: ['https://www.googleapis.com/auth/calendar.readonly', 'https://www.googleapis.com/auth/calendar.events'],
};

const readSecret = async (db, name) => {
  const row = (await db.query('SELECT value FROM app_secrets WHERE name = $1', [name])).rows[0];
  if (!row) return null;
  try { return open(row.value); } catch { return null; }
};

const writeSecret = (db, name, value) => db.query(
  `INSERT INTO app_secrets (name, value) VALUES ($1, $2)
   ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
  [name, seal(value)],
);

export function googleDirectConfig(db, env = process.env) {
  const clientId = String(env.GOOGLE_CLIENT_ID || env.GDRIVE_CLIENT_ID || '').trim();
  const clientSecret = String(env.GOOGLE_CLIENT_SECRET || env.GDRIVE_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) return null;
  const base = publicUrl(db, env) || String(env.GDRIVE_REDIRECT_URI || '').replace(/\/api\/storage\/gdrive\/callback.*$/, '');
  const redirectUri = base ? `${base.replace(/\/+$/, '')}/api/google/callback` : '';
  return withDomain(db, { clientId, clientSecret, redirectUri }, { secure: true });
}

export async function authorizeGoogleUrl(db, env = process.env, { scopes = ['gmail', 'calendar'] } = {}) {
  const cfg = googleDirectConfig(db, env);
  if (!cfg || !cfg.redirectUri) throw badRequest('Set GOOGLE_CLIENT_ID (or GDRIVE_CLIENT_ID) and your HTTPS Domain first.');
  const wanted = ['https://www.googleapis.com/auth/userinfo.email'];
  for (const s of Array.isArray(scopes) ? scopes : []) {
    if (SCOPE_MAP[s]) wanted.push(...SCOPE_MAP[s]);
  }
  const state = randomBytes(24).toString('base64url');
  await writeSecret(db, SECRET_STATE, JSON.stringify({ state, at: Date.now() }));
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: 'code',
    scope: [...new Set(wanted)].join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return { url: `${AUTH_URL}?${params.toString()}` };
}

export async function completeGoogleAuth(db, env = process.env, { code, state }, { fetchImpl = fetch, actor = 'owner' } = {}) {
  if (!code || !state) throw badRequest('Missing Google OAuth code or state.');
  const savedRaw = await readSecret(db, SECRET_STATE);
  await db.query('DELETE FROM app_secrets WHERE name = $1', [SECRET_STATE]);
  const saved = savedRaw ? JSON.parse(savedRaw) : null;
  if (!saved || !sameSecret(saved.state, state) || Date.now() - Number(saved.at) > 15 * 60000) {
    throw badRequest('Google sign-in session expired or did not match. Try again.');
  }
  const cfg = googleDirectConfig(db, env);
  if (!cfg) throw badRequest('Google OAuth credentials are not configured on the server.');

  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: String(code),
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: cfg.redirectUri,
      grant_type: 'authorization_code',
    }).toString(),
  });
  const tokens = await res.json().catch(() => ({}));
  if (!res.ok || !tokens.refresh_token) {
    throw new HttpError(502, tokens.error_description || 'Google did not return a refresh token. Disconnect and try again with consent.');
  }

  let email = null;
  try {
    const infoRes = await fetchImpl(USERINFO_URL, { headers: { authorization: `Bearer ${tokens.access_token}` } });
    if (infoRes.ok) email = (await infoRes.json())?.email || null;
  } catch { /* optional */ }

  await writeSecret(db, SECRET_TOKEN, JSON.stringify({
    refresh_token: tokens.refresh_token,
    scope: tokens.scope || '',
  }));
  await writeSecret(db, SECRET_META, JSON.stringify({
    email,
    scope: tokens.scope || '',
    connected_at: new Date().toISOString(),
  }));
  await audit(db, { actor, action: 'connect', recordType: 'settings', recordId: 'google_direct', after: { email } });
  return { email, scope: tokens.scope || '' };
}

export async function googleDirectStatus(db, env = process.env) {
  const cfg = googleDirectConfig(db, env);
  const metaRaw = await readSecret(db, SECRET_META);
  const tokenRaw = await readSecret(db, SECRET_TOKEN);
  const pubsub = await readSecret(db, SECRET_PUBSUB) || env.GOOGLE_PUBSUB_SECRET || null;
  const meta = metaRaw ? JSON.parse(metaRaw) : null;
  const base = publicUrl(db, env);
  return {
    configured: Boolean(cfg && cfg.redirectUri),
    connected: Boolean(tokenRaw),
    email: meta?.email || null,
    scope: meta?.scope || '',
    connectedAt: meta?.connected_at || null,
    redirectUri: cfg?.redirectUri || (base ? `${base}/api/google/callback` : ''),
    webhookUrl: base ? `${base}/webhooks/google/gmail` : '',
    hasPubsubSecret: Boolean(pubsub),
  };
}

export async function disconnectGoogleDirect(db, { actor = 'owner' } = {}) {
  await db.query('DELETE FROM app_secrets WHERE name = ANY($1)', [[SECRET_TOKEN, SECRET_META, SECRET_STATE]]);
  await audit(db, { actor, action: 'disconnect', recordType: 'settings', recordId: 'google_direct' });
  return { ok: true };
}

export async function rotatePubSubSecret(db, { actor = 'owner' } = {}) {
  const secret = randomBytes(24).toString('base64url');
  await writeSecret(db, SECRET_PUBSUB, secret);
  await audit(db, { actor, action: 'rotate_secret', recordType: 'settings', recordId: 'google_pubsub' });
  return { secret };
}

export async function verifyPubSubSecret(req, db, env = process.env) {
  const expected = (await readSecret(db, SECRET_PUBSUB)) || String(env.GOOGLE_PUBSUB_SECRET || '').trim();
  if (!expected) return false;
  const provided = String(req.headers['x-webhook-secret'] || req.query?.token || '').trim();
  return sameSecret(provided, expected);
}

async function getAccessToken(db, env, fetchImpl) {
  const cfg = googleDirectConfig(db, env);
  const tokenRaw = await readSecret(db, SECRET_TOKEN);
  if (!cfg || !tokenRaw) throw badRequest('Google Gmail & Calendar is not connected.');
  const { refresh_token } = JSON.parse(tokenRaw);
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token,
      grant_type: 'refresh_token',
    }).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new HttpError(502, 'Google sign-in expired or was revoked. Reconnect in Settings › Autopilot & Google.');
  }
  return data.access_token;
}

const decodeB64Url = (s) => Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const encodeB64Url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function headerVal(headers, name) {
  const target = name.toLowerCase();
  return (headers || []).find((h) => String(h?.name || '').toLowerCase() === target)?.value || '';
}

function extractParts(payload, out = { text: '', html: '', attachments: [] }) {
  if (!payload) return out;
  const mime = String(payload.mimeType || '').toLowerCase();
  if (payload.filename && payload.body?.attachmentId) {
    out.attachments.push({ filename: payload.filename, mime: payload.mimeType || 'application/octet-stream', attachmentId: payload.body.attachmentId, size: Number(payload.body.size || 0) });
  } else if (mime === 'text/plain' && payload.body?.data) {
    out.text += decodeB64Url(payload.body.data).toString('utf8');
  } else if (mime === 'text/html' && payload.body?.data) {
    out.html += decodeB64Url(payload.body.data).toString('utf8');
  }
  for (const part of payload.parts || []) extractParts(part, out);
  return out;
}

export async function syncDirectGmail(db, env = process.env, { fetchImpl = fetch, storage = null, actor = 'google', maxMessages = 25 } = {}) {
  const token = await getAccessToken(db, env, fetchImpl);
  const metaRaw = await readSecret(db, SECRET_META);
  const mailbox = metaRaw ? (JSON.parse(metaRaw)?.email || 'google') : 'google';
  const auth = { authorization: `Bearer ${token}` };

  const listRes = await fetchImpl(`${GMAIL_API}/messages?maxResults=${Math.min(50, maxMessages)}&q=${encodeURIComponent('newer_than:7d')}`, { headers: auth });
  if (!listRes.ok) throw new HttpError(502, `Gmail list failed (${listRes.status})`);
  const listData = await listRes.json();
  const messages = listData?.messages || [];
  let imported = 0;
  let skipped = 0;

  for (const m of messages) {
    const msgRes = await fetchImpl(`${GMAIL_API}/messages/${encodeURIComponent(m.id)}?format=full`, { headers: auth });
    if (!msgRes.ok) { skipped += 1; continue; }
    const msg = await msgRes.json();
    const hdrs = msg.payload?.headers || [];
    const rfcId = headerVal(hdrs, 'message-id') || `<gmail-${msg.id}@mail.gmail.com>`;
    const exists = (await db.query('SELECT 1 FROM emails WHERE message_id = $1 LIMIT 1', [rfcId])).rows.length > 0;
    if (exists) { skipped += 1; continue; }

    const parsed = extractParts(msg.payload);
    const labelIds = msg.labelIds || [];
    const direction = labelIds.includes('SENT') ? 'out' : 'in';
    const attachments = [];
    for (const att of parsed.attachments.slice(0, 5)) {
      if (att.size > 15 * 1024 * 1024) continue;
      const attRes = await fetchImpl(`${GMAIL_API}/messages/${encodeURIComponent(m.id)}/attachments/${encodeURIComponent(att.attachmentId)}`, { headers: auth });
      if (!attRes.ok) continue;
      const attJson = await attRes.json();
      if (attJson?.data) {
        attachments.push({
          filename: att.filename,
          content_type: att.mime,
          data_base64: decodeB64Url(attJson.data).toString('base64'),
        });
      }
    }

    try {
      const res = await ingestEmail(db, {
        message_id: rfcId,
        thread_ref: msg.threadId,
        mailbox,
        from: headerVal(hdrs, 'from'),
        to: headerVal(hdrs, 'to'),
        cc: headerVal(hdrs, 'cc') || undefined,
        subject: headerVal(hdrs, 'subject') || '(no subject)',
        text: parsed.text || '',
        html: parsed.html || undefined,
        received_at: msg.internalDate ? new Date(Number(msg.internalDate)).toISOString() : new Date().toISOString(),
        attachments,
        ...(direction === 'out' ? { sent_copy: true } : {}),
      }, { storage, actor, fetchImpl });
      if (res?.id && !res.ignored && !res.duplicate) imported += 1;
      else skipped += 1;
    } catch {
      skipped += 1;
    }
  }
  return { mailbox, scanned: messages.length, imported, skipped };
}

export async function sendDirectGmail(db, env = process.env, { to, cc, subject, body, html, inReplyTo, references, from, files = [], clearance }, { fetchImpl = fetch } = {}) {
  useClearance(clearance, { channel: 'email', to, subject, body });
  const token = await getAccessToken(db, env, fetchImpl);
  const metaRaw = await readSecret(db, SECRET_META);
  const mailbox = from || (metaRaw ? JSON.parse(metaRaw)?.email : '') || '';
  const toList = (Array.isArray(to) ? to : [to]).map((x) => String(x || '').trim()).filter(Boolean);
  if (!toList.length) throw badRequest('Recipient email address is required.');

  const rfcMessageId = `<nectaros-${randomBytes(12).toString('hex')}@nectaros.local>`;
  const edge = `nectaros_${randomBytes(12).toString('hex')}`;
  const wording = html ? 'Content-Type: text/html; charset=utf-8' : 'Content-Type: text/plain; charset=utf-8';
  const wrapped = (buf) => (buf.toString('base64').match(/.{1,76}/g) || []).join('\r\n');
  const headers = [
    mailbox ? `From: ${mailbox}` : null,
    `To: ${toList.join(', ')}`,
    cc ? `Cc: ${(Array.isArray(cc) ? cc : [cc]).filter(Boolean).join(', ')}` : null,
    `Subject: ${String(subject || '(no subject)').replace(/[\r\n]+/g, ' ')}`,
    `Message-ID: ${rfcMessageId}`,
    inReplyTo ? `In-Reply-To: ${String(inReplyTo).replace(/[\r\n]+/g, '')}` : null,
    references ? `References: ${String(references).replace(/[\r\n]+/g, ' ')}` : null,
    'MIME-Version: 1.0',
    files.length ? `Content-Type: multipart/mixed; boundary="${edge}"` : wording,
  ].filter(Boolean);

  const words = String(html || body || '');
  const rawMime = files.length
    ? [...headers, '', `--${edge}`, wording, 'Content-Transfer-Encoding: base64', '', wrapped(Buffer.from(words)), ...files.flatMap((f) => [`--${edge}`, `Content-Type: ${f.mime}`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${f.filename.replace(/[^\w.\- ]/g, '_')}"`, '', wrapped(f.data)]), `--${edge}--`, ''].join('\r\n')
    : `${headers.join('\r\n')}\r\n\r\n${words}`;
  const res = await fetchImpl(`${GMAIL_API}/messages/send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ raw: encodeB64Url(Buffer.from(rawMime, 'utf8')) }),
  });
  const sent = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, sent?.error?.message || `Gmail send failed (${res.status})`);
  return { mailbox, threadId: sent.threadId || null, rfcMessageId };
}

export async function syncDirectCalendar(db, env = process.env, { fetchImpl = fetch, actor = 'google' } = {}) {
  const token = await getAccessToken(db, env, fetchImpl);
  const auth = { authorization: `Bearer ${token}` };
  const listRes = await fetchImpl(`${CAL_API}/users/me/calendarList`, { headers: auth });
  if (!listRes.ok) throw new HttpError(502, `Google Calendar list failed (${listRes.status})`);
  const listJson = await listRes.json();
  const plan = await takeCalendars(db, { calendars: listJson?.items || [] });
  let syncedCalendars = 0;
  for (const cal of plan.calendars || []) {
    const params = new URLSearchParams({
      singleEvents: 'true',
      maxResults: '250',
      timeMin: cal.timeMin,
      timeMax: cal.timeMax,
    });
    const evRes = await fetchImpl(`${CAL_API}/calendars/${encodeURIComponent(cal.id)}/events?${params.toString()}`, { headers: auth });
    if (!evRes.ok) continue;
    const evJson = await evRes.json();
    await takeEvents(db, { calendarId: cal.id, events: evJson?.items || [] }, { actor });
    syncedCalendars += 1;
  }
  return { account: plan.account, calendars: syncedCalendars };
}
