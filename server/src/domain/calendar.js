// Calendar feed (iCalendar): every dated thing the app tracks, as all-day events, for Google
// Calendar, Apple Calendar or Outlook to subscribe to. The feed address carries a secret token
// (calendar apps can't sign in); rotate it from Settings to cut off an old link.
import { createHash, randomBytes } from 'node:crypto';
import { latestSettings, setting } from './settings.js';
import { audit } from './audit.js';
import { badRequest, HttpError } from './errors.js';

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

/** Everything with a date: [{ uid, date, title, description, url }] */
export async function calendarEvents(db, { baseUrl = '' } = {}) {
  const settings = await latestSettings(db);
  const rules = Object.fromEntries((settings.compliance_rules || []).map((r) => [r.key, r.label]));
  const q = async (sql) => (await db.query(sql)).rows;
  const link = (path) => (baseUrl ? `${baseUrl}/#${path}` : '');
  const ev = [];
  for (const c of await q("SELECT c.*, p.name AS pname FROM compliance_items c JOIN properties p ON p.id = c.property_id WHERE c.next_due IS NOT NULL AND c.status <> 'not_needed' AND p.status <> 'sold'")) {
    ev.push({ uid: `compliance-${c.id}`, date: c.next_due, title: `${rules[c.rule_key] || c.rule_key} due · ${c.pname}`, url: link(`/property/${c.property_id}/compliance`) });
  }
  for (const l of await q('SELECT l.*, p.name AS pname FROM loans l LEFT JOIN properties p ON p.id = l.property_id WHERE l.fixed_until IS NOT NULL')) {
    ev.push({ uid: `fix-${l.id}`, date: l.fixed_until, title: `Fixed rate ends · ${l.lender}${l.pname ? ` · ${l.pname}` : ''}`, description: 'Speak to your broker about 3 to 6 months before.', url: link('/finance/loans') });
  }
  for (const i of await q('SELECT i.*, p.name AS pname FROM insurance_policies i LEFT JOIN properties p ON p.id = i.property_id WHERE i.renews_on IS NOT NULL')) {
    ev.push({ uid: `ins-${i.id}`, date: i.renews_on, title: `Insurance renews · ${i.insurer}${i.pname ? ` · ${i.pname}` : ''}`, url: link('/finance/insurance') });
  }
  for (const e of await q('SELECT * FROM entities WHERE archived_at IS NULL')) {
    if (e.accounts_due) ev.push({ uid: `accounts-${e.id}`, date: e.accounts_due, title: `Company accounts due · ${e.name}`, url: link(`/entity/${e.id}`) });
    if (e.confirmation_due) ev.push({ uid: `confirmation-${e.id}`, date: e.confirmation_due, title: `Confirmation statement due · ${e.name}`, url: link(`/entity/${e.id}`) });
  }
  for (const t of await q("SELECT t.*, p.name AS pname FROM tenancies t JOIN properties p ON p.id = t.property_id WHERE t.fixed_term_end IS NOT NULL AND t.status <> 'ended'")) {
    ev.push({ uid: `term-${t.id}`, date: t.fixed_term_end, title: `Fixed term ends · ${t.pname}`, url: link(`/property/${t.property_id}/tenancy`) });
  }
  for (const t of await q('SELECT t.*, pr.name AS project FROM tasks t JOIN projects pr ON pr.id = t.project_id WHERE t.due_on IS NOT NULL AND t.done_at IS NULL')) {
    ev.push({ uid: `task-${t.id}`, date: t.due_on, title: `${t.name} · ${t.project}`, url: link(`/project/${t.project_id}`) });
  }
  for (const c of await q('SELECT id, name, next_follow_up_on FROM contacts WHERE next_follow_up_on IS NOT NULL AND deleted_at IS NULL')) {
    ev.push({ uid: `followup-${c.id}`, date: c.next_follow_up_on, title: `Follow up · ${c.name}`, url: link(`/contact/${c.id}`) });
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
      `SELECT v.*, p.name AS property_name, c.name AS contact_name, co.name AS company_name
         FROM viewings v
         LEFT JOIN properties p ON p.id = v.property_id
         LEFT JOIN contacts c ON c.id = v.contact_id
         LEFT JOIN companies co ON co.id = v.company_id
        WHERE ($1 OR v.status = 'scheduled')
          AND v.scheduled_for >= now() - interval '1 day'
          AND v.scheduled_for <= now() + ($2 || ' days')::interval
        ORDER BY v.scheduled_for ASC`,
      [includeCompleted, String(windowDays)],
    )).rows;
    for (const v of vRows) {
      const start = isoStr(v.scheduled_for);
      viewings.push({
        uid: `viewing-${v.id}@nectaros`,
        type: 'viewing',
        id: v.id,
        title: v.title,
        start,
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
        notes: v.notes || null,
        url: link(v.deal_id ? `/deal/${v.deal_id}` : v.property_id ? `/property/${v.property_id}` : '/deals'),
      });
    }
  }

  const tasks = [];
  if (syncTasks) {
    const todayStr = new Date().toISOString().slice(0, 10);
    const maxDate = new Date(Date.now() + windowDays * 86400000).toISOString().slice(0, 10);
    const tRows = (await db.query(
      `SELECT t.*, pr.name AS project_name, pr.property_id, p.name AS property_name, c.name AS owner_name
         FROM tasks t
         JOIN projects pr ON pr.id = t.project_id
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
    res = await fetchImpl(parsed.href, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-nectaros-actor': actor },
      body: JSON.stringify({ event: 'calendar.sync', ...payload }),
      signal: AbortSignal.timeout(15000),
      redirect: 'error',
    });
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
