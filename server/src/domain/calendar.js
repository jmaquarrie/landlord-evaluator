// Calendar feed (iCalendar): every dated thing the app tracks, as all-day events, for Google
// Calendar, Apple Calendar or Outlook to subscribe to. The feed address carries a secret token
// (calendar apps can't sign in); rotate it from Settings to cut off an old link.
import { createHash, randomBytes } from 'node:crypto';
import { latestSettings, setting } from './settings.js';
import { certificateCounts } from './certificates.js';
import { audit } from './audit.js';
import { badRequest, HttpError } from './errors.js';
import { askForGoogle } from './googleCalendars.js';
import { postWebhook } from './lanRequest.js';
import { newId, today } from './ids.js';

const KEY = 'calendar_token';

export async function calendarToken(db, { rotate = false } = {}) {
  if (!rotate) {
    const row = (await db.query('SELECT value FROM app_state WHERE key = $1', [KEY])).rows[0];
    if (row?.value?.token) return row.value.token;
  }
  const token = randomBytes(24).toString('base64url');
  await db.query(
    'INSERT INTO app_state (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()',
    [KEY, JSON.stringify({ token })],
  );
  return token;
}

export async function tokenMatches(db, token) {
  const row = (await db.query('SELECT value FROM app_state WHERE key = $1', [KEY])).rows[0];
  const want = row?.value?.token;
  if (!want || !token || want.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

/** Everything with a date: [{ uid, date, title, description, url, event_type, calendar_target }] */
export async function calendarEvents(db, { baseUrl = '' } = {}) {
  const settings = await latestSettings(db);
  const rules = Object.fromEntries((settings.compliance_rules || []).map((r) => [r.key, r.label]));
  const q = async (sql) => (await db.query(sql)).rows;
  const link = (path) => (baseUrl ? `${baseUrl}/#${path}` : '');
  const ev = [];
  for (const c of await q(`SELECT c.*, p.name AS pname, p.calendar_target FROM compliance_items c JOIN properties p ON p.id = c.property_id WHERE c.next_due IS NOT NULL AND c.status <> 'not_needed' AND p.status <> 'sold' AND ${certificateCounts('c')}`)) {
    ev.push({ uid: `compliance-${c.id}`, date: c.next_due, title: `${rules[c.rule_key] || c.rule_key} due · ${c.pname}`, url: link(`/property/${c.property_id}/compliance`), event_type: 'event', calendar_target: c.calendar_target || null });
  }
  for (const l of await q('SELECT l.*, p.name AS pname, p.calendar_target FROM loans l LEFT JOIN properties p ON p.id = l.property_id WHERE l.fixed_until IS NOT NULL')) {
    ev.push({ uid: `fix-${l.id}`, date: l.fixed_until, title: `Fixed rate ends · ${l.lender}${l.pname ? ` · ${l.pname}` : ''}`, description: 'Speak to your broker about 3 to 6 months before.', url: link('/finance/loans'), event_type: 'event', calendar_target: l.calendar_target || null });
  }
  for (const i of await q('SELECT i.*, p.name AS pname, p.calendar_target FROM insurance_policies i LEFT JOIN properties p ON p.id = i.property_id WHERE i.renews_on IS NOT NULL')) {
    ev.push({ uid: `ins-${i.id}`, date: i.renews_on, title: `Insurance renews · ${i.insurer}${i.pname ? ` · ${i.pname}` : ''}`, url: link('/finance/insurance'), event_type: 'event', calendar_target: i.calendar_target || null });
  }
  for (const e of await q('SELECT * FROM entities WHERE archived_at IS NULL')) {
    if (e.accounts_due) ev.push({ uid: `accounts-${e.id}`, date: e.accounts_due, title: `Company accounts due · ${e.name}`, url: link(`/entity/${e.id}`), event_type: 'event', calendar_target: null });
    if (e.confirmation_due) ev.push({ uid: `confirmation-${e.id}`, date: e.confirmation_due, title: `Confirmation statement due · ${e.name}`, url: link(`/entity/${e.id}`), event_type: 'event', calendar_target: null });
  }
  for (const t of await q("SELECT t.*, p.name AS pname, p.calendar_target FROM tenancies t JOIN properties p ON p.id = t.property_id WHERE t.fixed_term_end IS NOT NULL AND t.status <> 'ended' AND (p.nation <> 'england' OR t.fixed_term_end < '2026-05-01')")) {
    ev.push({ uid: `term-${t.id}`, date: t.fixed_term_end, title: `Fixed term ends · ${t.pname}`, url: link(`/property/${t.property_id}/tenancy`), event_type: 'event', calendar_target: t.calendar_target || null });
  }
  for (const t of await q('SELECT t.*, pr.name AS project, p.calendar_target FROM tasks t JOIN projects pr ON pr.id = t.project_id AND pr.deleted_at IS NULL LEFT JOIN properties p ON p.id = pr.property_id WHERE t.due_on IS NOT NULL AND t.done_at IS NULL')) {
    ev.push({ uid: `task-${t.id}`, date: t.due_on, title: `${t.name} · ${t.project}`, url: link(`/project/${t.project_id}`), event_type: 'event', calendar_target: t.calendar_target || null });
  }
  for (const c of await q('SELECT id, name, next_follow_up_on FROM contacts WHERE next_follow_up_on IS NOT NULL AND deleted_at IS NULL')) {
    ev.push({ uid: `followup-${c.id}`, date: c.next_follow_up_on, title: `Follow up · ${c.name}`, url: link(`/contact/${c.id}`), event_type: 'event', calendar_target: null });
  }
  for (const v of await q("SELECT v.*, p.calendar_target AS prop_calendar_target FROM viewings v LEFT JOIN properties p ON p.id = v.property_id WHERE v.status <> 'cancelled' AND COALESCE(v.source, 'nectaros') !~ '^(ical|google):'")) {
    const start = isoStr(v.scheduled_for);
    ev.push({
      uid: `viewing-${v.id}`,
      date: start.slice(0, 10),
      start,
      end: v.end_at ? isoStr(v.end_at) : null,
      title: v.title,
      description: [v.address, v.postcode, v.notes].filter(Boolean).join(' · ') || undefined,
      url: link(v.deal_id ? `/deal/${v.deal_id}` : v.property_id ? `/property/${v.property_id}` : `/viewings/${v.id}`),
      event_type: v.event_type || 'viewing',
      calendar_target: v.calendar_target || v.prop_calendar_target || null,
    });
  }
  return ev.sort((a, b) => a.date.localeCompare(b.date));
}

// RFC 5545: escape text, fold lines at 75 octets, CRLF endings.
const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function fold(line) {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const parts = [];
  let cur = '';
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch, 'utf8') > (parts.length ? 74 : 75)) { parts.push(cur); cur = ''; }
    cur += ch;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}
const ymd = (iso) => iso.replace(/-/g, '');
const nextDay = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

export function toIcs(events, { name = 'NectarOS', now = new Date() } = {}) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//NectarOS//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(name)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT6H'];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}@nectaros`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${ymd(e.date)}`, `DTEND;VALUE=DATE:${ymd(nextDay(e.date))}`, `SUMMARY:${esc(e.title)}`);
    if (e.description) lines.push(`DESCRIPTION:${esc(e.description)}`);
    if (e.url) lines.push(`URL:${e.url}`);
    lines.push('TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

const isoStr = (v) => (v instanceof Date ? v.toISOString() : String(v || ''));

/** F-90: Clean JSON payload of upcoming viewings and tasks for n8n calendar sync. */
export async function calendarSyncPayload(db, { baseUrl = '', days = 90, includeCompleted = false } = {}) {
  const cfg = (await setting(db, 'calendar_sync')) || { webhookUrl: '', enabled: false, syncViewings: true, syncTasks: true };
  const syncViewings = cfg.syncViewings !== false;
  const syncTasks = cfg.syncTasks !== false;
  const windowDays = Math.max(1, Math.min(365, Number(days) || 90));
  const link = (path) => (baseUrl ? `${baseUrl}/#${path}` : '');

  const viewings = [];
  if (syncViewings) {
    const vRows = (await db.query(
      `SELECT v.*, en.name AS entity_name, p.name AS property_name, p.calendar_target AS prop_calendar_target, c.name AS contact_name, co.name AS company_name
         FROM viewings v
         LEFT JOIN properties p ON p.id = v.property_id
         LEFT JOIN contacts c ON c.id = v.contact_id
         LEFT JOIN companies co ON co.id = v.company_id
         LEFT JOIN entities en ON en.id = v.entity_id
        WHERE ($1 OR v.status = 'scheduled')
          AND COALESCE(v.source, 'nectaros') !~ '^(ical|google):'
          AND v.scheduled_for >= now() - interval '1 day'
          AND v.scheduled_for <= now() + ($2 || ' days')::interval
        ORDER BY v.scheduled_for ASC`,
      [includeCompleted, String(windowDays)],
    )).rows;
    for (const v of vRows) {
      const start = isoStr(v.scheduled_for);
      viewings.push({
        uid: `viewing-${v.id}@nectaros`,
        type: v.event_type === 'event' ? 'event' : 'viewing',
        event_type: v.event_type || 'viewing',
        calendar_target: v.calendar_target || v.prop_calendar_target || null,
        id: v.id,
        title: v.title,
        start,
        end: v.end_at ? isoStr(v.end_at) : null,
        date: start.slice(0, 10),
        allDay: false,
        location: [v.address, v.postcode].filter(Boolean).join(', ') || null,
        address: v.address || null,
        postcode: v.postcode || null,
        status: v.status,
        property_id: v.property_id || null,
        property_name: v.property_name || null,
        deal_id: v.deal_id || null,
        contact_name: v.contact_name || null,
        company_name: v.company_name || null,
        entity_name: v.entity_name || null,
        notes: v.notes || null,
        url: link(v.deal_id ? `/deal/${v.deal_id}` : v.property_id ? `/property/${v.property_id}` : '/viewings'),
      });
    }
  }

  const tasks = [];
  if (syncTasks) {
    const todayStr = today();
    const maxDate = new Date(Date.now() + windowDays * 86400000).toISOString().slice(0, 10);
    const tRows = (await db.query(
      `SELECT t.*, pr.name AS project_name, pr.property_id, p.name AS property_name, c.name AS owner_name
         FROM tasks t
         JOIN projects pr ON pr.id = t.project_id AND pr.deleted_at IS NULL
         LEFT JOIN properties p ON p.id = pr.property_id
         LEFT JOIN contacts c ON c.id = t.owner_contact_id
        WHERE t.due_on IS NOT NULL
          AND ($1 OR t.done_at IS NULL)
          AND t.due_on >= $2
          AND t.due_on <= $3
        ORDER BY t.due_on ASC, t.id`,
      [includeCompleted, todayStr, maxDate],
    )).rows;
    for (const t of tRows) {
      tasks.push({
        uid: `task-${t.id}@nectaros`,
        type: 'task',
        id: t.id,
        title: `${t.name}${t.project_name ? ` · ${t.project_name}` : ''}`,
        task_name: t.name,
        project_id: t.project_id,
        project_name: t.project_name || null,
        property_id: t.property_id || null,
        property_name: t.property_name || null,
        stage: t.stage || null,
        owner_name: t.owner_name || null,
        start: t.due_on,
        date: t.due_on,
        allDay: true,
        done_at: t.done_at ? isoStr(t.done_at) : null,
        url: link(`/project/${t.project_id}`),
      });
    }
  }

  const syncBookings = cfg.syncBookings === true && cfg.enabled === true;
  const bookings = syncBookings ? (await db.query(`SELECT e.*,p.name AS property_name
    FROM recipe_calendar_events e JOIN recipe_runs r ON r.id=e.run_id
    LEFT JOIN properties p ON p.id=e.property_id
    WHERE NOT r.dry_run AND r.status NOT IN ('cancelled','expired','failed')
      AND NOT e.tentative AND e.sync_approved_at IS NOT NULL AND e.end_at>e.start_at
      AND e.end_at>now() AND e.start_at<=now()+($1 || ' days')::interval`,[String(windowDays)])).rows.map(e=>({
    uid:'booking-'+e.id+'@nectaros', type:'booking', id:e.id, title:e.title, calendar:e.calendar,
    start:isoStr(e.start_at), end:isoStr(e.end_at), date:isoStr(e.start_at).slice(0,10), allDay:false,
    property_id:e.property_id, property_name:e.property_name, url:link('/recipes/runs/'+e.run_id),
    ...(e.reminder_minutes?.length ? {reminders:{useDefault:false,overrides:e.reminder_minutes.map(minutes=>({method:'popup',minutes}))}} : {}),
  })) : [];
  const events = [...viewings, ...tasks, ...bookings].sort((a, b) => String(a.start).localeCompare(String(b.start)));
  for (const event of events) {
    // Google Calendar accepts base32hex IDs. Keep them stable on repeat sync.
    event.googleId = createHash('sha256').update(event.uid).digest('hex');
    const end = event.end || new Date(Date.parse(event.start)+3600000).toISOString();
    event.googleStart = event.allDay ? {date:event.date} : {dateTime:event.start};
    event.googleEnd = event.allDay ? {date:nextDay(event.date)} : {dateTime:end};
  }
  return {
    generatedAt: new Date().toISOString(),
    config: {
      enabled: !!cfg.enabled,
      syncViewings,
      syncTasks,
      syncBookings,
      hasWebhook: Boolean(cfg.webhookUrl),
    },
    viewings,
    tasks,
    bookings,
    events,
  };
}

/** Push upcoming viewings and tasks to settings.calendar_sync.webhookUrl (or explicit webhookUrl). */
export async function pushCalendarSync(db, { webhookUrl = null, baseUrl = '', days = 90, fetchImpl = fetch, actor = 'n8n' } = {}) {
  const cfg = (await setting(db, 'calendar_sync')) || {};
  const target = String(webhookUrl || cfg.webhookUrl || '').trim();
  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    parsed = null;
  }
  if (!parsed || !['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw badRequest('Configure a valid Calendar sync webhook URL in Settings › Calendar first.');
  }
  const payload = await calendarSyncPayload(db, { baseUrl, days });
  let res;
  try {
    res = await postWebhook(parsed, JSON.stringify({ event: 'calendar.sync', ...payload }), { fetchImpl, timeoutMs: 45000, headers: { 'x-nectaros-actor': actor } });
  } catch (err) {
    throw new HttpError(502, `Could not reach calendar webhook: ${err.message}`);
  }
  await audit(db, {
    actor,
    action: 'calendar-sync',
    recordType: 'calendar',
    recordId: 'n8n-sync',
    after: { webhook: parsed.origin + parsed.pathname, status: res.status, viewings: payload.viewings.length, tasks: payload.tasks.length },
  });
  return {
    ok: res.ok,
    status: res.status,
    viewings: payload.viewings.length,
    tasks: payload.tasks.length,
    bookings: payload.bookings.length,
    payload,
  };
}

function unescapeIcsText(val) {
  return String(val || '')
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function parseIcsDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  // YYYYMMDD (all-day)
  const dOnly = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dOnly) {
    const dt = new Date(`${dOnly[1]}-${dOnly[2]}-${dOnly[3]}T00:00:00Z`);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }
  // YYYYMMDDTHHMMSS(Z)
  const dtMatch = s.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (dtMatch) {
    const iso = `${dtMatch[1]}-${dtMatch[2]}-${dtMatch[3]}T${dtMatch[4]}:${dtMatch[5]}:${dtMatch[6]}Z`;
    const dt = new Date(iso);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

/** Lightweight RFC 5545 iCalendar (ICS) parser for VEVENT entries. */
export function parseIcsEvents(text) {
  const unfolded = String(text || '').replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);
  const events = [];
  let cur = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line === 'BEGIN:VEVENT') {
      cur = {};
      continue;
    }
    if (line === 'END:VEVENT') {
      if (cur && cur.uid && cur.startAt) {
        events.push({
          uid: cur.uid,
          title: cur.summary || 'Calendar event',
          startAt: cur.startAt,
          endAt: cur.endAt || null,
          location: cur.location || null,
          description: cur.description || null,
          status: cur.status === 'CANCELLED' ? 'cancelled' : 'scheduled',
        });
      }
      cur = null;
      continue;
    }
    if (!cur) continue;
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const keyPart = line.slice(0, colon);
    const valPart = line.slice(colon + 1);
    const key = keyPart.split(';')[0].toUpperCase();
    if (key === 'UID') cur.uid = unescapeIcsText(valPart);
    else if (key === 'SUMMARY') cur.summary = unescapeIcsText(valPart);
    else if (key === 'DTSTART') cur.startAt = parseIcsDate(valPart);
    else if (key === 'DTEND') cur.endAt = parseIcsDate(valPart);
    else if (key === 'LOCATION') cur.location = unescapeIcsText(valPart);
    else if (key === 'DESCRIPTION') cur.description = unescapeIcsText(valPart);
    else if (key === 'STATUS') cur.status = valPart.trim().toUpperCase();
  }
  return events;
}

function normalizeFeedUrl(raw) {
  const trimmed = String(raw || '').trim().replace(/^webcal:\/\//i, 'https://');
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw badRequest(`Invalid calendar feed URL: ${trimmed}`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw badRequest(`Calendar feed URL must be http(s) without embedded credentials: ${trimmed}`);
  }
  return parsed.href;
}

/** Fetch configured personal/work iCal feeds and upsert VEVENTs into viewings. */
export async function syncInboundCalendars(db, { fetchImpl = fetch, actor = 'owner' } = {}) {
  const google = await askForGoogle(db, { fetchImpl });
  if (google.inUse || google.asked) return { ok: true, enabled: true, google: true, asked: google.asked, synced: 0, personal: 0, work: 0, results: [] };
  // The two calendar links used before Google came in through n8n. They stop as soon as it does.
  const cfg = (await setting(db, 'calendar_inbound_sync')) || {};
  if (!cfg.enabled) {
    return { ok: true, enabled: false, skipped: 'disabled', synced: 0, personal: 0, work: 0, results: [] };
  }

  const targets = [
    { target: 'personal', url: normalizeFeedUrl(cfg.personalCalendarUrl) },
    { target: 'work', url: normalizeFeedUrl(cfg.workCalendarUrl) },
  ].filter((t) => t.url);

  const minMs = Date.now() - 30 * 86400000;
  const maxMs = Date.now() + 365 * 86400000;
  const counts = { personal: 0, work: 0 };
  const results = [];

  for (const { target, url } of targets) {
    let text = '';
    try {
      const res = await fetchImpl(url, {
        headers: { accept: 'text/calendar, text/plain, */*' },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        throw new HttpError(502, `Calendar feed (${target}) replied HTTP ${res.status}`);
      }
      text = await res.text();
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(502, `Could not fetch ${target} calendar feed: ${err.message}`);
    }

    const parsed = parseIcsEvents(text);
    const source = `ical:${target}`;
    let upserted = 0;

    for (const ev of parsed) {
      const startMs = Date.parse(ev.startAt);
      if (!Number.isFinite(startMs) || startMs < minMs || startMs > maxMs) continue;
      const endAt = ev.endAt && Date.parse(ev.endAt) > startMs ? ev.endAt : null;
      await db.query(
        `INSERT INTO viewings
           (id, title, address, scheduled_for, end_at, event_type, calendar_target, external_event_id, source, status, notes, checklist)
         VALUES ($1, $2, $3, $4, $5, 'event', $6, $7, $8, $9, $10, '{}'::jsonb)
         ON CONFLICT (external_event_id, source) WHERE external_event_id IS NOT NULL
         DO UPDATE SET
           title = EXCLUDED.title,
           address = EXCLUDED.address,
           scheduled_for = EXCLUDED.scheduled_for,
           end_at = EXCLUDED.end_at,
           calendar_target = EXCLUDED.calendar_target,
           status = CASE
             WHEN EXCLUDED.status = 'cancelled' THEN 'cancelled'
             WHEN viewings.status IN ('completed', 'cancelled') THEN viewings.status
             ELSE EXCLUDED.status
           END,
           notes = EXCLUDED.notes,
           updated_at = now()`,
        [
          newId(),
          String(ev.title || 'Calendar event').slice(0, 300),
          ev.location ? String(ev.location).slice(0, 500) : null,
          ev.startAt,
          endAt,
          target,
          String(ev.uid).slice(0, 300),
          source,
          ev.status,
          ev.description ? String(ev.description).slice(0, 4000) : null,
        ],
      );
      upserted += 1;
    }

    counts[target] = upserted;
    results.push({ target, totalParsed: parsed.length, synced: upserted });
  }

  const totalSynced = counts.personal + counts.work;
  await audit(db, {
    actor,
    action: 'calendar-inbound-sync',
    recordType: 'calendar',
    recordId: 'ical-inbound',
    after: { personal: counts.personal, work: counts.work, synced: totalSynced },
  });

  return {
    ok: true,
    enabled: true,
    synced: totalSynced,
    personal: counts.personal,
    work: counts.work,
    results,
  };
}

