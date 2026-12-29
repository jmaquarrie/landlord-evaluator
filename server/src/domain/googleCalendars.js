// Calendars from the owner's Google account, brought in by the n8n workflow
// connectors/hermes-workshop/n8n-google-calendar-import.json (F-425, F-426).
//
// n8n holds the Google sign-in. Every few minutes it posts the list of calendars here, is told which
// ones to read and for what dates, and posts back what is in each. NectarOS decides everything else:
//   settings.calendar_google = { entities: { [entityId]: calendarId }, others: { [calendarId]: bool }, webhookUrl }
//   app_state 'google_calendars' = { accounts: { [email]: { seen_at, calendars: [...] } }, runs: { [calendarId]: {...} } }
// Google is the original: an event is read again each time, so a change made there shows here.
import { audit } from './audit.js';
import { badRequest, HttpError } from './errors.js';
import { newId } from './ids.js';
import { postWebhook } from './lanRequest.js';
import { machineUrl, publicUrl } from './publicUrl.js';
import { removedAmong } from './removedImports.js';
import { setting } from './settings.js';
import { DEFAULT_WORKFLOW_URL, workflowUrl } from '../../../src/lib/workflowUrl.js';

const STATE = 'google_calendars';
const DAY = 86400000;
const BACK = 30;
const AHEAD = 365;
const COMPANY = new Set(['ltd_company', 'llp', 'partnership']);
const clip = (v, n) => (v == null ? null : String(v).slice(0, n) || null);

const readState = async (db) => ({ accounts: {}, runs: {}, ...(await db.query('SELECT value FROM app_state WHERE key = $1', [STATE])).rows[0]?.value });
const saveState = (db, value) => db.query(
  'INSERT INTO app_state (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()', [STATE, JSON.stringify(value)]);

const config = async (db) => ({ entities: {}, others: {}, webhookUrl: '', ...((await setting(db, 'calendar_google')) || {}) });
const entityFor = (cfg, id) => Object.entries(cfg.entities || {}).find(([, calendar]) => calendar === id)?.[0] || null;
/** Read a calendar when an owner uses it, or when it is the person's own and not switched off. */
const wanted = (cfg, c) => !!entityFor(cfg, c.id) || (cfg.others?.[c.id] ?? c.own);

function readCalendars(list) {
  if (!Array.isArray(list)) throw badRequest('calendars must be the list Google returned');
  const seen = new Set();
  return list.slice(0, 250).filter((c) => c && typeof c.id === 'string' && c.id && !seen.has(c.id) && seen.add(c.id)).map((c) => ({
    id: c.id.slice(0, 300), name: clip(c.summaryOverride || c.summary, 200) || c.id.slice(0, 200), primary: c.primary === true, own: c.accessRole === 'owner',
  }));
}

/** An event nobody has added anything to can go when Google no longer has it. Anything else is only cancelled. */
const PLAIN = `contact_id IS NULL AND company_id IS NULL AND deal_id IS NULL AND property_id IS NULL AND (custom - 'google') = '{}'::jsonb
  AND NOT EXISTS (SELECT 1 FROM record_emails r WHERE r.record_type = 'viewings' AND r.record_id = viewings.id)
  AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.record_type = 'viewing' AND a.record_id = viewings.id)`;
async function drop(db, where, params) {
  const gone = await db.query(`DELETE FROM viewings WHERE ${where} AND ${PLAIN} RETURNING id`, params);
  const cancelled = await db.query(`UPDATE viewings SET status = 'cancelled', updated_at = now() WHERE ${where} AND status = 'scheduled' RETURNING id`, params);
  return gone.rows.length + cancelled.rows.length;
}

/** Step 1: n8n says which calendars the account has. Returns the ones to read. */
export async function takeCalendars(db, body, { now = new Date() } = {}) {
  const calendars = readCalendars(body?.calendars);
  if (!calendars.length) throw badRequest('Google returned no calendars. Check the sign-in on the Google steps in n8n.');
  const account = (calendars.find((c) => c.primary) || calendars[0]).id;
  const state = await readState(db);
  const cfg = await config(db);
  state.accounts[account] = { seen_at: now.toISOString(), calendars };
  await saveState(db, state);
  const off = calendars.filter((c) => !wanted(cfg, c)).map((c) => `google:${c.id}`);
  if (off.length) await drop(db, 'source = ANY($1) AND scheduled_for > now()', [off]);
  return {
    account,
    calendars: calendars.filter((c) => wanted(cfg, c)).map((c) => ({
      id: c.id, name: c.name, timeMin: new Date(now.getTime() - BACK * DAY).toISOString(), timeMax: new Date(now.getTime() + AHEAD * DAY).toISOString(),
    })),
  };
}

const own = /^[0-9a-f]{64}$/; // events NectarOS put in Google itself (calendarSyncPayload)

function readEvent(e) {
  if (!e || typeof e.id !== 'string' || e.status === 'cancelled' || own.test(e.id) || ['workingLocation', 'birthday'].includes(e.eventType)) return null;
  if ((e.attendees || []).some((a) => a?.self && a.responseStatus === 'declined')) return null;
  const allDay = /^\d{4}-\d{2}-\d{2}$/.test(e.start?.date || '');
  // Midday keeps an all-day event on its own date in any time zone. Google's end date is the day after.
  const start = allDay ? Date.parse(`${e.start.date}T12:00:00Z`) : Date.parse(e.start?.dateTime);
  const end = allDay ? Date.parse(`${e.end?.date}T12:00:00Z`) - DAY : Date.parse(e.end?.dateTime);
  if (!Number.isFinite(start)) return null;
  return {
    id: e.id.slice(0, 300), uid: clip(e.iCalUID, 300), title: clip(e.summary, 300) || 'Busy', address: clip(e.location, 500), notes: clip(e.description, 4000),
    start: new Date(start).toISOString(), end: end > start ? new Date(end).toISOString() : null, allDay, link: /^https:\/\//.test(e.htmlLink || '') ? clip(e.htmlLink, 1000) : null,
  };
}

/** Step 2: everything in one calendar for the dates asked for. What is no longer there goes from here too. */
export async function takeEvents(db, body, { actor = 'n8n', now = new Date() } = {}) {
  const state = await readState(db);
  const cfg = await config(db);
  const id = String(body?.calendar || '');
  const calendar = Object.values(state.accounts).flatMap((a) => a.calendars).find((c) => c.id === id);
  if (!calendar) throw badRequest('Send the list of calendars first.');
  const note = async (run) => {
    const latest = await readState(db);
    latest.runs[id] = { at: now.toISOString(), ...run };
    await saveState(db, latest);
  };
  if (body.error) {
    await note({ error: clip(body.error, 300), events: state.runs[id]?.events ?? null });
    return { ok: false };
  }
  if (!wanted(cfg, calendar)) return { ok: true, skipped: true };
  if (!Array.isArray(body.events)) throw badRequest('events must be a list');
  const source = `google:${id}`;
  const entityId = entityFor(cfg, id);
  const kind = entityId && (await db.query('SELECT kind FROM entities WHERE id = $1', [entityId])).rows[0]?.kind;
  const target = COMPANY.has(kind) ? 'work' : 'personal';
  const removed = await removedAmong(db, 'event', body.events.map((e) => e?.id && `${source}:${e.id}`));
  const events = [...new Map(body.events.map(readEvent).filter((e) => e && !removed.has(`${source}:${e.id}`)).map((e) => [e.id, e])).values()];

  const result = await db.transaction(async (tx) => {
    const known = new Set((await tx.query('SELECT external_event_id FROM viewings WHERE source = $1', [source])).rows.map((r) => r.external_event_id));
    // The same event may be here already from the calendar links used before. Take it over, with anything added to it.
    const old = new Map((await tx.query("SELECT id, external_event_id FROM viewings WHERE source LIKE 'ical:%' AND external_event_id = ANY($1)", [events.map((e) => e.uid).filter(Boolean)])).rows.map((r) => [r.external_event_id, r.id]));
    let added = 0;
    let updated = 0;
    for (const e of events) {
      if (!known.has(e.id) && old.has(e.uid)) {
        await tx.query('UPDATE viewings SET source = $2, external_event_id = $3 WHERE id = $1', [old.get(e.uid), source, e.id]);
        old.delete(e.uid);
      }
      const { rows } = await tx.query(
        `INSERT INTO viewings (id, title, address, scheduled_for, end_at, all_day, event_type, calendar_target, entity_id, external_event_id, source, status, notes, checklist, custom)
         VALUES ($1,$2,$3,$4,$5,$6,'event',$7,$8,$9,$10,'scheduled',$11,'{}'::jsonb,$12)
         ON CONFLICT (external_event_id, source) WHERE external_event_id IS NOT NULL DO UPDATE SET
           title = EXCLUDED.title, address = EXCLUDED.address, scheduled_for = EXCLUDED.scheduled_for, end_at = EXCLUDED.end_at, all_day = EXCLUDED.all_day,
           calendar_target = EXCLUDED.calendar_target, entity_id = EXCLUDED.entity_id,
           -- Something ticked off here stays so, and so do notes written here in place of Google's.
           status = CASE WHEN viewings.status = 'cancelled' THEN 'scheduled' ELSE viewings.status END,
           notes = CASE WHEN viewings.notes IS NOT DISTINCT FROM (viewings.custom->'google'->>'notes') OR NOT viewings.custom ? 'google' THEN EXCLUDED.notes ELSE viewings.notes END,
           custom = viewings.custom || EXCLUDED.custom, updated_at = now()
         WHERE (viewings.title, viewings.address, viewings.scheduled_for, viewings.end_at, viewings.all_day, viewings.calendar_target, viewings.entity_id, viewings.custom->'google')
             IS DISTINCT FROM (EXCLUDED.title, EXCLUDED.address, EXCLUDED.scheduled_for, EXCLUDED.end_at, EXCLUDED.all_day, EXCLUDED.calendar_target, EXCLUDED.entity_id, EXCLUDED.custom->'google')
           OR viewings.status = 'cancelled'
         RETURNING (xmax = 0) AS fresh`,
        [newId(), e.title, e.address, e.start, e.end, e.allDay, target, entityId, e.id, source, e.notes, JSON.stringify({ google: { notes: e.notes, link: e.link } })]);
      if (rows[0]) { if (rows[0].fresh) added += 1; else updated += 1; }
    }
    const from = Date.parse(body.timeMin);
    const to = Date.parse(body.timeMax);
    const gone = Number.isFinite(from) && Number.isFinite(to)
      ? await drop(tx, "source = $1 AND NOT external_event_id = ANY($2) AND scheduled_for > $3 AND scheduled_for < $4 AND status = 'scheduled'", [source, events.map((e) => e.id), new Date(from + DAY).toISOString(), new Date(to - DAY).toISOString()])
      : 0;
    return { added, updated, removed: gone };
  });
  await note({ events: events.length });
  // It runs every few minutes: only a run that changed something is worth a line in the history.
  if (result.added || result.updated || result.removed) await audit(db, { actor, action: 'calendar-inbound-sync', recordType: 'calendar', recordId: clip(calendar.name, 100), after: result });
  return { ok: true, events: events.length, ...result };
}

/** For Calendar sync: every owner with its calendar, and the calendars no owner uses. */
export async function googleCalendars(db) {
  const [state, cfg] = [await readState(db), await config(db)];
  const { rows: entities } = await db.query('SELECT id, name FROM entities WHERE archived_at IS NULL ORDER BY name');
  const accounts = Object.entries(state.accounts).map(([account, a]) => ({ account, seen_at: a.seen_at }));
  const calendars = [...new Map(Object.values(state.accounts).flatMap((a) => a.calendars).map((c) => [c.id, c])).values()]
    .map((c) => ({ ...c, on: !!wanted(cfg, c), entity_id: entityFor(cfg, c.id), last: state.runs[c.id] || null }));
  return { accounts, calendars, entities: entities.map((e) => ({ ...e, calendar: cfg.entities?.[e.id] || null })), webhookUrl: cfg.webhookUrl || '', suggestedUrl: await n8nCalendarAddress(db) };
}

/** A failed connection in words that say what to change. */
function whyNot(e, url) {
  const code = e?.cause?.code || e?.code || '';
  const text = `${e?.message || ''} ${e?.cause?.message || ''}`;
  if (/redirect|another page/i.test(text)) return 'it sent NectarOS to another page, such as a sign-in page. Use the address n8n has on your home network.';
  if (/^(ECONNREFUSED|EHOSTUNREACH|ENETUNREACH)$/.test(code)) return 'nothing answers there. Check that n8n is running, and the number and port.';
  if (/^(ENOTFOUND|EAI_AGAIN)$/.test(code)) return 'that name was not found. Use its number, such as 192.168.1.20.';
  if (code === 'EPROTO' || /wrong version number/i.test(text)) return 'it does not use https. Start the address with http://.';
  if (url.protocol === 'http:' && /^(ECONNRESET|UND_ERR_SOCKET)$/.test(code)) return 'it closed the connection, which n8n does when it uses https. Start the address with https://.';
  if (/CERT|SELF_SIGNED|ERR_TLS/.test(code)) return 'its certificate is not trusted.';
  if (/time(d )?out|abort/i.test(text)) return 'it took too long to answer.';
  return 'check the address in Calendar sync.';
}

/** The import workflow's Sync now address on the n8n in Settings > Workflows. */
async function n8nCalendarAddress(db, given = null) {
  const editor = workflowUrl((await setting(db, 'workflows'))?.url) || DEFAULT_WORKFLOW_URL;
  return new URL(given ? given.pathname : '/webhook/nectaros/google-calendar-import', editor).href;
}

/** Asks n8n to read Google now, if its address is set. It reads by itself every few minutes anyway. */
export async function askForGoogle(db, { fetchImpl = fetch } = {}) {
  const [state, cfg] = [await readState(db), await config(db)];
  const inUse = Object.keys(state.accounts).length > 0;
  const url = URL.canParse(cfg.webhookUrl || '') ? new URL(cfg.webhookUrl) : null;
  if (!url || !['http:', 'https:'].includes(url.protocol)) return { inUse, asked: false };
  // n8n shows its webhooks at whatever WEBHOOK_URL says, so with that set to this app's domain the address leads back here.
  if ([publicUrl(db), machineUrl(db)].some((own) => URL.canParse(own) && new URL(own).origin === url.origin)) {
    throw badRequest(`The Sync now address leads to NectarOS, not n8n. In Calendar sync, change it to ${await n8nCalendarAddress(db, url)}`);
  }
  let res;
  try {
    res = await postWebhook(url, '{}', { fetchImpl, timeoutMs: 45000 });
  } catch (e) {
    throw new HttpError(502, `NectarOS could not reach n8n at ${url.origin}: ${whyNot(e, url)}`);
  }
  if (res.status === 404) throw new HttpError(502, `n8n answered at ${url.origin}, but the Google calendar workflow is not switched on there. Switch it on in n8n, and use its Production URL, not its Test URL.`);
  if (!res.ok) throw new HttpError(502, `n8n answered ${res.status}. Open the Google calendar workflow in n8n and look at its last run.${url.protocol === 'http:' ? ' If you open n8n with https, use https here too.' : ''}`);
  return { inUse, asked: true };
}
