import { calendarDay } from '../../../src/lib/calendar.js';
// Unified Notification Center domain logic.
// Aggregates items needing attention across NectarOS in reverse chronological order
// (most recent first), filters by per-user disabled types and hide-only dismissals,
// and enforces per-entity access control.
import {
  NOTIFICATION_TYPE_BY_ID,
  NOTIFICATION_TYPE_SET,
  availableNotificationTypes,
  normalizeDisabledNotificationTypes,
} from '../../../src/lib/notifications.js';
import { audit } from './audit.js';
import { expireOld } from './approvals.js';
import { badRequest } from './errors.js';
import { today } from './ids.js';
import { followUps } from './prospecting.js';
import { latestSettings, setting } from './settings.js';

const MAX_LIMIT = 200;

function toIso(value, fallback = null) {
  if (!value) return fallback;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? fallback : value.toISOString();
  const s = String(value).trim();
  if (!s) return fallback;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T09:00:00.000Z`;
  const ts = Date.parse(s);
  return Number.isFinite(ts) ? new Date(ts).toISOString() : fallback;
}

function datePart(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const s = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

function addDaysIso(dateStr, days) {
  const ts = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(ts)) return dateStr;
  return new Date(ts + days * 86400000).toISOString().slice(0, 10);
}

function diffDays(dateStr, baseDateStr) {
  const a = Date.parse(`${dateStr}T00:00:00Z`);
  const b = Date.parse(`${baseDateStr}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((a - b) / 86400000);
}

function clampToNow(iso, nowMs) {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return new Date(nowMs).toISOString();
  return new Date(Math.min(ts, nowMs)).toISOString();
}

function recentEventTime(candidates, nowMs) {
  let best = 0;
  for (const c of candidates) {
    if (!c) continue;
    const ts = Date.parse(c);
    if (Number.isFinite(ts)) {
      const capped = Math.min(ts, nowMs);
      if (capped > best) best = capped;
    }
  }
  return new Date(best || nowMs).toISOString();
}

function duePhrase(dueOn, todayStr) {
  if (!dueOn) return '';
  const d = diffDays(dueOn, todayStr);
  if (d === null) return dueOn;
  if (d < -1) return `${Math.abs(d)} days overdue`;
  if (d === -1) return '1 day overdue';
  if (d === 0) return 'Due today';
  if (d === 1) return 'Due tomorrow';
  return `Due in ${d} days`;
}

export function userKeyOf(access, user = null) {
  if (user?.id) return String(user.id);
  if (access?.userId) return String(access.userId);
  return 'owner';
}

/** Reads the current user's notification preferences ({ disabledTypes }). */
export async function getNotificationSettings(db, { access, user = null } = {}) {
  let prefs = null;
  if (user?.id) {
    const row = (await db.query('SELECT preferences FROM users WHERE id = $1', [user.id])).rows[0];
    prefs = row?.preferences || {};
  } else {
    prefs = (await setting(db, 'owner_account_preferences')) || {};
  }
  const raw = prefs && typeof prefs === 'object' && !Array.isArray(prefs) ? prefs.notifications : null;
  const disabledTypes = normalizeDisabledNotificationTypes(raw?.disabledTypes);
  const available = availableNotificationTypes(Boolean(access?.isOwner));
  const allowedIds = new Set(available.map((t) => t.id));
  return {
    disabledTypes: disabledTypes.filter((id) => allowedIds.has(id)),
    types: available.map((t) => ({
      ...t,
      enabled: !disabledTypes.includes(t.id),
    })),
  };
}

/** Saves the current user's disabled notification types into account preferences. */
export async function saveNotificationSettings(db, body = {}, { access, user = null } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw badRequest('Settings payload must be a JSON object');
  }
  if (!Array.isArray(body.disabledTypes)) {
    throw badRequest('disabledTypes must be an array of notification type IDs');
  }
  for (const item of body.disabledTypes) {
    if (typeof item !== 'string' || !NOTIFICATION_TYPE_SET.has(item)) {
      throw badRequest(`Unknown notification type: ${String(item)}`);
    }
  }
  const disabledTypes = normalizeDisabledNotificationTypes(body.disabledTypes);
  const notificationsPref = { disabledTypes };

  if (user?.id) {
    const beforeRow = (await db.query('SELECT preferences FROM users WHERE id = $1', [user.id])).rows[0];
    const before = beforeRow?.preferences?.notifications || { disabledTypes: [] };
    await db.query(
      `UPDATE users
          SET preferences = jsonb_set(COALESCE(preferences, '{}'::jsonb), '{notifications}', $2::jsonb, true),
              updated_at = now()
        WHERE id = $1`,
      [user.id, JSON.stringify(notificationsPref)],
    );
    await audit(db, {
      actor: access?.actor || user.email || 'user',
      action: 'update',
      recordType: 'notification_settings',
      recordId: user.id,
      before,
      after: notificationsPref,
    });
  } else {
    if (!access?.isOwner) {
      throw badRequest('Sign in to an account to save notification preferences');
    }
    const current = (await setting(db, 'owner_account_preferences')) || {};
    const before = current?.notifications || { disabledTypes: [] };
    const nextPrefs = {
      ...(typeof current === 'object' && !Array.isArray(current) ? current : {}),
      notifications: notificationsPref,
    };
    await db.query(
      `INSERT INTO settings (key, effective_from, value) VALUES ('owner_account_preferences', '1900-01-01', $1)
       ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify(nextPrefs)],
    );
    await audit(db, {
      actor: access?.actor || 'owner',
      action: 'update',
      recordType: 'notification_settings',
      recordId: 'owner',
      before,
      after: notificationsPref,
    });
  }

  return getNotificationSettings(db, { access, user });
}

/** Dismisses one or more notification items for this user (hides only). */
export async function dismissNotifications(db, itemKeys, { access, user = null } = {}) {
  const list = (Array.isArray(itemKeys) ? itemKeys : [itemKeys])
    .map((k) => String(k || '').trim())
    .filter((k) => k.length > 0 && k.length <= 200);
  if (!list.length) throw badRequest('Provide item_key or item_keys to dismiss');
  const unique = [...new Set(list)].slice(0, 200);
  const uKey = userKeyOf(access, user);
  for (const key of unique) {
    await db.query(
      `INSERT INTO notification_dismissals (user_key, item_key)
       VALUES ($1, $2)
       ON CONFLICT (user_key, item_key) DO NOTHING`,
      [uKey, key],
    );
  }
  await audit(db, {
    actor: access?.actor || 'owner',
    action: 'dismiss',
    recordType: 'notifications',
    recordId: unique.length === 1 ? unique[0] : `bulk:${unique.length}`,
    after: { user_key: uKey, item_keys: unique },
  });
  return { ok: true, dismissed: unique };
}

/** Restores a single dismissed notification (or all dismissed notifications when itemKey is null). */
export async function restoreNotifications(db, itemKey = null, { access, user = null } = {}) {
  const uKey = userKeyOf(access, user);
  if (itemKey) {
    const key = String(itemKey).trim();
    if (!key) throw badRequest('item_key is required');
    const res = await db.query(
      'DELETE FROM notification_dismissals WHERE user_key = $1 AND item_key = $2 RETURNING item_key',
      [uKey, key],
    );
    await audit(db, {
      actor: access?.actor || 'owner',
      action: 'restore',
      recordType: 'notifications',
      recordId: key,
      after: { user_key: uKey, restored: res.rows.length },
    });
    return { ok: true, restored: res.rows.length };
  }
  const res = await db.query(
    'DELETE FROM notification_dismissals WHERE user_key = $1 RETURNING item_key',
    [uKey],
  );
  await audit(db, {
    actor: access?.actor || 'owner',
    action: 'restore',
    recordType: 'notifications',
    recordId: 'all',
    after: { user_key: uKey, restored: res.rows.length },
  });
  return { ok: true, restored: res.rows.length };
}

function approvalHref(a) {
  if (a.record_type === 'recipe_run' && a.record_id) return `#/recipes/runs/${encodeURIComponent(a.record_id)}`;
  if (a.record_type === 'email' && a.record_id) return `#/email/${encodeURIComponent(a.record_id)}`;
  if (a.record_type === 'property' && a.record_id) return `#/property/${encodeURIComponent(a.record_id)}`;
  if (a.record_type === 'project' && a.record_id) return `#/project/${encodeURIComponent(a.record_id)}`;
  if (a.record_type === 'contact' && a.record_id) return `#/contact/${encodeURIComponent(a.record_id)}`;
  return '#/';
}

function canWriteEntity(access, entityId) {
  if (!access) return false;
  if (access.isOwner) return true;
  return Boolean(entityId && access.write?.has(entityId));
}

function makeItem(typeId, fields) {
  const def = NOTIFICATION_TYPE_BY_ID[typeId];
  return {
    type: typeId,
    label: def?.shortLabel || typeId,
    tone: def?.tone || 'neutral',
    ...fields,
  };
}

/**
 * Builds the time-ordered notification feed (most recent first) for the current user.
 */
export async function listNotifications(
  db,
  { access, user = null, entityId = null, includeDismissed = false, limit = 100, now = new Date() } = {},
) {
  const isOwner = Boolean(access?.isOwner);
  const uKey = userKeyOf(access, user);
  const nowMs = now instanceof Date ? now.getTime() : Date.now();
  const todayStr = today(now);
  const todayStartIso = `${todayStr}T00:00:00.000Z`;
  const cappedLimit = Math.max(1, Math.min(MAX_LIMIT, Number(limit) || 100));

  // Determine entity scope (mirrors server/src/routes/reports.js)
  let scopedEntityIds = entityId ? [String(entityId)] : null;
  if (!isOwner) {
    const readable = [...(access?.read || [])];
    scopedEntityIds = scopedEntityIds
      ? scopedEntityIds.filter((id) => access.read?.has(id))
      : readable;
  }

  const [prefsResult, dismissalsRes, cfg] = await Promise.all([
    getNotificationSettings(db, { access, user }),
    db.query('SELECT item_key FROM notification_dismissals WHERE user_key = $1', [uKey]),
    latestSettings(db),
  ]);

  const disabledSet = new Set(prefsResult.disabledTypes);
  const dismissedSet = new Set(dismissalsRes.rows.map((r) => r.item_key));
  const enabled = (typeId) => {
    const def = NOTIFICATION_TYPE_BY_ID[typeId];
    if (!def) return false;
    if (def.ownerOnly && !isOwner) return false;
    return !disabledSet.has(typeId);
  };

  const rawItems = [];

  // 1. Pending approvals (owner only)
  if (enabled('approval')) {
    await expireOld(db);
    const params = [];
    const where = ["status = 'pending'", '(expires_at IS NULL OR expires_at > now())'];
    if (scopedEntityIds) {
      params.push(scopedEntityIds);
      where.push(`(entity_id IS NULL OR entity_id = ANY($${params.length}))`);
    }
    const { rows } = await db.query(
      `SELECT id, kind, title, summary, payload, record_type, record_id, entity_id, created_at
         FROM approvals
        WHERE ${where.join(' AND ')}
        ORDER BY created_at DESC
        LIMIT 50`,
      params,
    );
    for (const a of rows) {
      const hasOptions = Array.isArray(a.payload?.options) && a.payload.options.length > 0;
      const href = approvalHref(a);
      const actions = [];
      if (!access?.automation) {
        if (hasOptions) {
          actions.push({ id: 'open', label: 'Choose option', kind: 'navigate', href: '#/', variant: 'primary' });
        } else {
          actions.push({
            id: 'approve',
            label: a.payload?.action === 'send_email' ? 'Send' : 'Approve',
            kind: 'api',
            variant: 'primary',
          });
        }
        actions.push({ id: 'reject', label: 'Reject', kind: 'api', variant: 'secondary' });
      }
      if (href !== '#/' || !actions.length) {
        actions.push({ id: 'open', label: 'Open', kind: 'navigate', href });
      }
      rawItems.push(makeItem('approval', {
        id: `approval:${a.id}`,
        title: a.title,
        subtitle: a.kind ? `Approval · ${a.kind}` : 'Approval needed',
        detail: a.payload?.question || a.summary || '',
        occurred_at: toIso(a.created_at, now.toISOString()),
        due_on: null,
        href,
        record_type: 'approval',
        record_id: a.id,
        entity_id: a.entity_id || null,
        can_write: isOwner && !access?.automation,
        meta: { kind: a.kind, hasOptions, action: a.payload?.action || null },
        actions,
      }));
    }
  }

  // 2 & 3. Urgent emails and emails needing reply (owner only)
  if (enabled('email_urgent') || enabled('email_attention') || enabled('email_reminder')) {
    const params = [];
    const where = [
      "e.direction = 'in'",
      "e.status NOT IN ('done', 'ignored')",
      '(e.needs_attention = true OR e.remind_at IS NOT NULL)',
      '(e.remind_at IS NULL OR e.remind_at <= now())',
    ];
    if (scopedEntityIds) {
      params.push(scopedEntityIds);
      where.push(`(p.entity_id IS NULL OR p.entity_id = ANY($${params.length}))`);
    }
    const { rows } = await db.query(
      `SELECT e.id, e.subject, e.from_address, e.from_name, e.received_at, e.created_at,
              e.needs_attention, e.attention_level, e.attention_reason, e.remind_at, e.summary, e.property_id, e.contact_id,
              p.name AS property_name, p.entity_id AS property_entity_id
         FROM emails e
         LEFT JOIN properties p ON p.id = e.property_id
        WHERE ${where.join(' AND ')}
        ORDER BY coalesce(e.remind_at, e.received_at) DESC
        LIMIT 60`,
      params,
    );
    for (const e of rows) {
      const typeId = !e.needs_attention ? 'email_reminder' : e.attention_level === 'urgent' ? 'email_urgent' : 'email_attention';
      if (!enabled(typeId)) continue;
      const sender = e.from_name || e.from_address;
      const href = `#/email/${encodeURIComponent(e.id)}`;
      rawItems.push(makeItem(typeId, {
        id: `${typeId}:${e.id}`,
        title: e.subject || '(no subject)',
        subtitle: [sender, e.property_name].filter(Boolean).join(' · '),
        detail: e.attention_reason || e.summary || '',
        occurred_at: toIso(e.remind_at || e.received_at || e.created_at, now.toISOString()),
        due_on: null,
        href,
        record_type: 'email',
        record_id: e.id,
        entity_id: e.property_entity_id || null,
        can_write: isOwner,
        meta: {
          subject: e.subject || '(no subject)',
          from_address: e.from_address,
          from_name: e.from_name,
          property_id: e.property_id,
          property_name: e.property_name,
          contact_id: e.contact_id,
          attention_level: e.attention_level,
        },
        actions: [
          { id: 'open', label: 'Open email', kind: 'navigate', href, variant: 'primary' },
          { id: 'email_done', label: 'Archive', kind: 'api', variant: 'secondary' },
          { id: 'email_task', label: 'Create task', kind: 'modal', variant: 'ghost' },
        ],
      }));
    }
  }

  // 4 & 5. Calls needing action & new call transcripts (owner only)
  if (enabled('call_action') || enabled('call_transcript')) {
    const params = [];
    const where = ["c.inbox_state = 'new'"];
    if (scopedEntityIds) {
      params.push(scopedEntityIds);
      where.push(`(p.entity_id IS NULL OR p.entity_id = ANY($${params.length}))`);
    }
    const { rows } = await db.query(
      `SELECT c.id, c.direction, c.status, c.from_number, c.to_number, c.contact_id,
              c.property_id, c.started_at, c.created_at, c.updated_at, c.duration_sec,
              c.transcript, c.summary, c.action_items, c.triage,
              ct.name AS contact_name, p.name AS property_name, p.entity_id AS property_entity_id
         FROM call_records c
         LEFT JOIN contacts ct ON ct.id = c.contact_id
         LEFT JOIN properties p ON p.id = c.property_id
        WHERE ${where.join(' AND ')}
        ORDER BY c.started_at DESC
        LIMIT 60`,
      params,
    );
    for (const c of rows) {
      const actionItems = Array.isArray(c.action_items) ? c.action_items : [];
      const transcript = Array.isArray(c.transcript) ? c.transcript : [];
      const urgency = c.triage?.urgency || 'normal';
      const needsAction =
        urgency === 'urgent' ||
        actionItems.length > 0 ||
        ['voicemail', 'no_answer', 'failed'].includes(c.status);
      const hasTranscript = transcript.length > 0;

      let typeId = null;
      if (needsAction && enabled('call_action')) typeId = 'call_action';
      else if (hasTranscript && enabled('call_transcript')) typeId = 'call_transcript';
      if (!typeId) continue;

      const who = c.contact_name || (c.direction === 'outbound' ? c.to_number : c.from_number) || 'Unknown caller';
      const href = `#/calls/${encodeURIComponent(c.id)}`;
      const firstAction = actionItems[0];
      const firstActionText = typeof firstAction === 'string'
        ? firstAction
        : (firstAction?.title || firstAction?.text || firstAction?.name || '');

      const isActionType = typeId === 'call_action';
      rawItems.push(makeItem(typeId, {
        id: `${typeId}:${c.id}`,
        tone: isActionType ? (urgency === 'urgent' ? 'danger' : 'warning') : 'accent',
        title: isActionType
          ? `${who}${c.status === 'voicemail' ? ' · Voicemail' : urgency === 'urgent' ? ' · Urgent call' : ''}`
          : `Transcript ready · ${who}`,
        subtitle: [
          c.direction === 'outbound' ? 'Outbound call' : 'Inbound call',
          c.property_name,
          hasTranscript ? `${transcript.length} turn${transcript.length === 1 ? '' : 's'}` : null,
        ].filter(Boolean).join(' · '),
        detail: firstActionText || c.summary || '',
        occurred_at: toIso(c.started_at || c.created_at, now.toISOString()),
        due_on: null,
        href,
        record_type: 'call',
        record_id: c.id,
        entity_id: c.property_entity_id || null,
        can_write: isOwner,
        meta: {
          contact_name: c.contact_name,
          from_number: c.from_number,
          to_number: c.to_number,
          property_id: c.property_id,
          property_name: c.property_name,
          summary: c.summary,
          action_items: actionItems,
          has_transcript: hasTranscript,
        },
        actions: isActionType
          ? [
              { id: 'open', label: 'Open call', kind: 'navigate', href, variant: 'primary' },
              { id: 'call_read', label: 'Mark read', kind: 'api', variant: 'secondary' },
              { id: 'call_task', label: 'Create task', kind: 'modal', variant: 'ghost' },
              { id: 'call_archive', label: 'Archive', kind: 'api', variant: 'ghost' },
            ]
          : [
              { id: 'open', label: 'View transcript', kind: 'navigate', href, variant: 'primary' },
              { id: 'call_read', label: 'Mark read', kind: 'api', variant: 'secondary' },
              { id: 'call_task', label: 'Create task', kind: 'modal', variant: 'ghost' },
            ],
      }));
    }
  }

  // 6. Tasks due today & overdue (entity-scoped; available to owners & members)
  if (enabled('task_due') && (isOwner || (scopedEntityIds && scopedEntityIds.length > 0))) {
    const params = [todayStr];
    const where = ['t.done_at IS NULL', 't.due_on IS NOT NULL', 't.due_on <= $1::date'];
    if (scopedEntityIds) {
      params.push(scopedEntityIds);
      where.push(`p.entity_id = ANY($${params.length})`);
    }
    const { rows } = await db.query(
      `SELECT t.id, t.project_id, t.name, t.due_on, t.priority, t.created_at, t.updated_at,
              p.name AS project_name, p.entity_id
         FROM tasks t
         JOIN projects p ON p.id = t.project_id AND p.deleted_at IS NULL
        WHERE ${where.join(' AND ')}
        ORDER BY t.due_on DESC, t.updated_at DESC
        LIMIT 80`,
      params,
    );
    for (const t of rows) {
      const due = datePart(t.due_on);
      const isOverdue = due && due < todayStr;
      const writable = canWriteEntity(access, t.entity_id);
      const href = `#/tasks/${encodeURIComponent(t.project_id)}/${encodeURIComponent(t.id)}`;
      const occurred = recentEventTime([
        toIso(t.updated_at),
        toIso(t.created_at),
        due === todayStr ? todayStartIso : toIso(due),
      ], nowMs);
      const actions = [];
      if (writable) actions.push({ id: 'task_done', label: 'Mark done', kind: 'api', variant: 'primary' });
      actions.push({ id: 'open', label: 'Open task', kind: 'navigate', href, variant: writable ? 'secondary' : 'primary' });
      rawItems.push(makeItem('task_due', {
        id: `task_due:${t.id}`,
        tone: isOverdue ? 'danger' : 'warning',
        title: t.name,
        subtitle: [t.project_name, duePhrase(due, todayStr)].filter(Boolean).join(' · '),
        detail: t.priority && t.priority !== 'normal' ? `Priority: ${t.priority}` : '',
        occurred_at: occurred,
        due_on: due,
        href,
        record_type: 'task',
        record_id: t.id,
        entity_id: t.entity_id || null,
        can_write: writable,
        meta: { project_id: t.project_id, project_name: t.project_name, priority: t.priority },
        actions,
      }));
    }
  }

  // 7. Upcoming viewings & calendar events (today + next 48 hours, owner only)
  if (enabled('viewing_upcoming')) {
    const startWindow = new Date(nowMs - 2 * 3600000).toISOString();
    const endWindow = new Date(nowMs + 48 * 3600000).toISOString();
    const params = [startWindow, endWindow];
    const where = [
      "v.status = 'scheduled'",
      'v.scheduled_for >= $1::timestamptz',
      'v.scheduled_for <= $2::timestamptz',
    ];
    if (scopedEntityIds) {
      params.push(scopedEntityIds);
      where.push(`(p.entity_id IS NULL OR p.entity_id = ANY($${params.length}))`);
    }
    const { rows } = await db.query(
      `SELECT v.id, v.title, v.address, v.postcode, v.scheduled_for, v.event_type,
              v.property_id, v.created_at, v.updated_at, p.entity_id AS property_entity_id
         FROM viewings v
         LEFT JOIN properties p ON p.id = v.property_id
        WHERE ${where.join(' AND ')}
        ORDER BY v.scheduled_for ASC
        LIMIT 30`,
      params,
    );
    for (const v of rows) {
      const schedIso = toIso(v.scheduled_for, now.toISOString());
      const schedDate = calendarDay(schedIso);
      const timeText = new Date(schedIso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
      const delta = diffDays(schedDate, calendarDay(now));
      const day = delta === 0 ? 'Today' : delta === 1 ? 'Tomorrow' :
        new Date(schedIso).toLocaleDateString('en-GB', { weekday:'short', day:'numeric', month:'short', timeZone:'Europe/London' });
      const whenLabel = day + ' at ' + timeText;
      const href = `#/viewings/${encodeURIComponent(v.id)}`;
      rawItems.push(makeItem('viewing_upcoming', {
        id: `viewing_upcoming:${v.id}`,
        title: v.title,
        subtitle: [v.event_type === 'event' ? 'Event' : 'Viewing', whenLabel, v.address].filter(Boolean).join(' · '),
        detail: '',
        occurred_at: recentEventTime([toIso(v.updated_at), toIso(v.created_at), schedDate === todayStr ? todayStartIso : null], nowMs),
        due_on: schedDate,
        href,
        record_type: 'viewing',
        record_id: v.id,
        entity_id: v.property_entity_id || null,
        can_write: isOwner,
        meta: { scheduled_for: schedIso, event_type: v.event_type },
        actions: [
          { id: 'open', label: 'Open event', kind: 'navigate', href, variant: 'primary' },
          { id: 'viewing_done', label: 'Mark completed', kind: 'api', variant: 'secondary' },
        ],
      }));
    }
  }

  // 8. Contact follow-ups due today or overdue (shared resource; omitted when filtered to a single entity)
  if (enabled('follow_up') && !entityId) {
    const dueContacts = await followUps(db, { on: todayStr, withinDays: 0 });
    const writable = isOwner || (access?.write?.size > 0);
    for (const f of dueContacts.slice(0, 40)) {
      const href = `#/contact/${encodeURIComponent(f.contact_id)}`;
      const actions = [{ id: 'open', label: 'Open contact', kind: 'navigate', href, variant: 'primary' }];
      if (writable) actions.push({ id: 'followup_snooze', label: 'Snooze 7d', kind: 'api', variant: 'secondary' });
      rawItems.push(makeItem('follow_up', {
        id: `follow_up:${f.contact_id}`,
        tone: f.overdue ? 'warning' : 'neutral',
        title: `Follow up · ${f.name}`,
        subtitle: [f.kind, f.company, duePhrase(f.due, todayStr)].filter(Boolean).join(' · '),
        detail: '',
        occurred_at: clampToNow(toIso(f.due, todayStartIso), nowMs),
        due_on: f.due,
        href,
        record_type: 'contact',
        record_id: f.contact_id,
        entity_id: null,
        can_write: writable,
        meta: { contact_id: f.contact_id, due: f.due },
        actions,
      }));
    }
  }

  // 9. Recipe runs needing review (owner only)
  if (enabled('recipe_attention')) {
    const params = [];
    const where = [
      "rr.status NOT IN ('cancelled', 'expired')",
      "(rr.status = 'awaiting_approval' OR (rr.ai_review->>'important') = 'true')",
    ];
    if (scopedEntityIds) {
      params.push(scopedEntityIds);
      where.push(`(p.entity_id IS NULL OR p.entity_id = ANY($${params.length}))`);
    }
    const { rows } = await db.query(
      `SELECT rr.id, rr.status, rr.ai_review, rr.property_id, rr.started_at, rr.updated_at,
              r.name AS recipe_name, p.name AS property_name, p.entity_id AS property_entity_id
         FROM recipe_runs rr
         LEFT JOIN recipes r ON r.id = rr.recipe_id
         LEFT JOIN properties p ON p.id = rr.property_id
        WHERE ${where.join(' AND ')}
        ORDER BY rr.updated_at DESC
        LIMIT 30`,
      params,
    );
    for (const r of rows) {
      const href = `#/recipes/runs/${encodeURIComponent(r.id)}`;
      rawItems.push(makeItem('recipe_attention', {
        id: `recipe_attention:${r.id}`,
        title: `${r.recipe_name || 'Recipe run'}${r.property_name ? ` · ${r.property_name}` : ''}`,
        subtitle: r.status === 'awaiting_approval' ? 'Awaiting approval' : 'Flagged by AI review',
        detail: r.ai_review?.summary || r.ai_review?.recommendation || '',
        occurred_at: toIso(r.updated_at || r.started_at, now.toISOString()),
        due_on: null,
        href,
        record_type: 'recipe_run',
        record_id: r.id,
        entity_id: r.property_entity_id || null,
        can_write: isOwner,
        meta: { status: r.status },
        actions: [{ id: 'open', label: 'Review run', kind: 'navigate', href, variant: 'primary' }],
      }));
    }
  }

  // 10. Compliance due within 30 days or missing (entity-scoped)
  if (enabled('compliance') && (isOwner || (scopedEntityIds && scopedEntityIds.length > 0))) {
    const horizon = addDaysIso(todayStr, 30);
    const params = [horizon];
    const where = [
      "c.status <> 'not_needed'",
      "(c.status = 'missing' OR (c.next_due IS NOT NULL AND c.next_due <= $1::date))",
    ];
    if (scopedEntityIds) {
      params.push(scopedEntityIds);
      where.push(`p.entity_id = ANY($${params.length})`);
    }
    const { rows } = await db.query(
      `SELECT c.id, c.property_id, c.rule_key, c.next_due, c.status, c.created_at, c.updated_at,
              p.name AS property_name, p.entity_id
         FROM compliance_items c
         JOIN properties p ON p.id = c.property_id
        WHERE ${where.join(' AND ')}
        ORDER BY c.updated_at DESC
        LIMIT 50`,
      params,
    );
    const rules = Object.fromEntries((cfg.compliance_rules || []).map((r) => [r.key, r.label]));
    for (const c of rows) {
      const due = datePart(c.next_due);
      const isUrgent = c.status === 'missing' || (due && due < todayStr);
      const href = `#/property/${encodeURIComponent(c.property_id)}/compliance`;
      const label = rules[c.rule_key] || String(c.rule_key || '').replace(/_/g, ' ');
      rawItems.push(makeItem('compliance', {
        id: `compliance:${c.id}`,
        tone: isUrgent ? 'danger' : 'warning',
        title: `${label} · ${c.property_name}`,
        subtitle: c.status === 'missing'
          ? 'Certificate missing'
          : [c.status === 'requested' ? 'Requested' : 'Certificate due', duePhrase(due, todayStr)].filter(Boolean).join(' · '),
        detail: '',
        occurred_at: recentEventTime([toIso(c.updated_at), toIso(c.created_at), due ? toIso(due) : null], nowMs),
        due_on: due,
        href,
        record_type: 'compliance',
        record_id: c.id,
        entity_id: c.entity_id || null,
        can_write: canWriteEntity(access, c.entity_id),
        meta: { property_id: c.property_id, rule_key: c.rule_key, status: c.status },
        actions: [{ id: 'open', label: 'Open compliance', kind: 'navigate', href, variant: 'primary' }],
      }));
    }
  }

  // 11. Letting agent draft statements awaiting review (owner only)
  if (enabled('statement_draft')) {
    const { rows } = await db.query(
      `SELECT s.id, s.filename, s.period_start, s.period_end, s.received_on, s.stated_payout,
              s.created_at, s.updated_at, ct.name AS agent_name
         FROM statements s
         LEFT JOIN contacts ct ON ct.id = s.agent_contact_id
        WHERE s.status = 'draft'
        ORDER BY s.created_at DESC
        LIMIT 30`,
    );
    for (const s of rows) {
      const href = `#/statement/${encodeURIComponent(s.id)}`;
      const payout = s.stated_payout != null ? `£${Number(s.stated_payout).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : null;
      rawItems.push(makeItem('statement_draft', {
        id: `statement_draft:${s.id}`,
        title: `Statement to review${s.agent_name ? ` · ${s.agent_name}` : ''}`,
        subtitle: [s.filename, payout].filter(Boolean).join(' · ') || 'Draft letting agent statement',
        detail: '',
        occurred_at: toIso(s.updated_at || s.created_at, now.toISOString()),
        due_on: datePart(s.received_on),
        href,
        record_type: 'statement',
        record_id: s.id,
        entity_id: null,
        can_write: isOwner,
        meta: { filename: s.filename },
        actions: [{ id: 'open', label: 'Review statement', kind: 'navigate', href, variant: 'primary' }],
      }));
    }
  }

  // 12. Renewals & filings: loans, insurance, company filings, tenancy deposit/term alerts (entity-scoped)
  if (enabled('renewal_due') && (isOwner || (scopedEntityIds && scopedEntityIds.length > 0))) {
    const loanHorizon = addDaysIso(todayStr, 90);
    const insHorizon = addDaysIso(todayStr, 30);
    const accountsHorizon = addDaysIso(todayStr, Number(cfg.company_alerts?.accountsDays) || 30);
    const confHorizon = addDaysIso(todayStr, Number(cfg.company_alerts?.confirmationDays) || 14);
    const entityClause = scopedEntityIds ? 'AND entity_id = ANY($2)' : '';
    const loanParams = scopedEntityIds ? [loanHorizon, scopedEntityIds] : [loanHorizon];
    const insParams = scopedEntityIds ? [insHorizon, scopedEntityIds] : [insHorizon];
    const entParams = scopedEntityIds ? [accountsHorizon, confHorizon, scopedEntityIds] : [accountsHorizon, confHorizon];
    const tenHorizon = addDaysIso(todayStr, 30);
    const tenParams = scopedEntityIds ? [tenHorizon, scopedEntityIds] : [tenHorizon];

    const [loansRes, insRes, entRes, tenRes] = await Promise.all([
      db.query(
        `SELECT l.id, l.entity_id, l.property_id, l.lender, l.fixed_until, l.term_end, l.created_at, l.updated_at,
                p.name AS property_name
           FROM loans l
           LEFT JOIN properties p ON p.id = l.property_id
          WHERE ((l.fixed_until IS NOT NULL AND l.fixed_until <= $1::date)
             OR (l.term_end IS NOT NULL AND l.term_end <= $1::date))
            ${entityClause.replace('entity_id', 'l.entity_id')}
          LIMIT 30`,
        loanParams,
      ),
      db.query(
        `SELECT i.id, i.entity_id, i.property_id, i.insurer, i.renews_on, i.created_at, i.updated_at,
                p.name AS property_name
           FROM insurance_policies i
           LEFT JOIN properties p ON p.id = i.property_id
          WHERE i.renews_on IS NOT NULL AND i.renews_on <= $1::date
            ${entityClause.replace('entity_id', 'i.entity_id')}
          LIMIT 30`,
        insParams,
      ),
      db.query(
        `SELECT id, name, accounts_due, confirmation_due, created_at, updated_at
           FROM entities
          WHERE archived_at IS NULL
            AND ((accounts_due IS NOT NULL AND accounts_due <= $1::date)
              OR (confirmation_due IS NOT NULL AND confirmation_due <= $2::date))
            ${scopedEntityIds ? 'AND id = ANY($3)' : ''}
          LIMIT 20`,
        entParams,
      ),
      db.query(
        `SELECT t.id, t.property_id, t.start_on, t.fixed_term_end, t.deposit, t.deposit_protected_on,
                t.created_at, t.updated_at, p.name AS property_name, p.entity_id
           FROM tenancies t
           JOIN properties p ON p.id = t.property_id
          WHERE t.status <> 'ended'
            AND ((t.fixed_term_end IS NOT NULL AND t.fixed_term_end <= $1::date)
              OR (t.deposit IS NOT NULL AND t.deposit > 0 AND t.deposit_protected_on IS NULL))
            ${scopedEntityIds ? 'AND p.entity_id = ANY($2)' : ''}
          LIMIT 30`,
        tenParams,
      ),
    ]);

    for (const l of loansRes.rows) {
      const fixed = datePart(l.fixed_until);
      const term = datePart(l.term_end);
      const due = (fixed && fixed <= loanHorizon) ? fixed : term;
      const isFixed = due === fixed;
      const href = l.property_id ? `#/property/${encodeURIComponent(l.property_id)}/loans` : '#/finance/loans';
      rawItems.push(makeItem('renewal_due', {
        id: `renewal_loan:${l.id}`,
        tone: due && due < todayStr ? 'danger' : 'warning',
        title: `${isFixed ? 'Fixed rate ends' : 'Loan term ends'} · ${l.lender}`,
        subtitle: [l.property_name, duePhrase(due, todayStr)].filter(Boolean).join(' · '),
        detail: '',
        occurred_at: recentEventTime([toIso(l.updated_at), toIso(l.created_at), due ? toIso(due) : null], nowMs),
        due_on: due,
        href,
        record_type: 'loan',
        record_id: l.id,
        entity_id: l.entity_id,
        can_write: canWriteEntity(access, l.entity_id),
        meta: { property_id: l.property_id },
        actions: [{ id: 'open', label: 'Open loan', kind: 'navigate', href, variant: 'primary' }],
      }));
    }

    for (const i of insRes.rows) {
      const due = datePart(i.renews_on);
      const href = i.property_id ? `#/property/${encodeURIComponent(i.property_id)}/insurance` : '#/finance/insurance';
      rawItems.push(makeItem('renewal_due', {
        id: `renewal_insurance:${i.id}`,
        tone: due && due < todayStr ? 'danger' : 'warning',
        title: `Insurance renewal · ${i.insurer}`,
        subtitle: [i.property_name, duePhrase(due, todayStr)].filter(Boolean).join(' · '),
        detail: '',
        occurred_at: recentEventTime([toIso(i.updated_at), toIso(i.created_at), due ? toIso(due) : null], nowMs),
        due_on: due,
        href,
        record_type: 'insurance',
        record_id: i.id,
        entity_id: i.entity_id,
        can_write: canWriteEntity(access, i.entity_id),
        meta: { property_id: i.property_id },
        actions: [{ id: 'open', label: 'Open policy', kind: 'navigate', href, variant: 'primary' }],
      }));
    }

    for (const e of entRes.rows) {
      const accDue = datePart(e.accounts_due);
      const confDue = datePart(e.confirmation_due);
      const href = `#/entity/${encodeURIComponent(e.id)}`;
      if (accDue && accDue <= accountsHorizon) {
        rawItems.push(makeItem('renewal_due', {
          id: `renewal_entity_accounts:${e.id}`,
          tone: accDue < todayStr ? 'danger' : 'warning',
          title: `Company accounts due · ${e.name}`,
          subtitle: ['Companies House / HMRC', duePhrase(accDue, todayStr)].filter(Boolean).join(' · '),
          detail: '',
          occurred_at: recentEventTime([toIso(e.updated_at), toIso(e.created_at), toIso(accDue)], nowMs),
          due_on: accDue,
          href,
          record_type: 'entity',
          record_id: e.id,
          entity_id: e.id,
          can_write: canWriteEntity(access, e.id),
          meta: {},
          actions: [{ id: 'open', label: 'Open entity', kind: 'navigate', href, variant: 'primary' }],
        }));
      }
      if (confDue && confDue <= confHorizon) {
        rawItems.push(makeItem('renewal_due', {
          id: `renewal_entity_conf:${e.id}`,
          tone: confDue < todayStr ? 'danger' : 'warning',
          title: `Confirmation statement due · ${e.name}`,
          subtitle: ['Companies House', duePhrase(confDue, todayStr)].filter(Boolean).join(' · '),
          detail: '',
          occurred_at: recentEventTime([toIso(e.updated_at), toIso(e.created_at), toIso(confDue)], nowMs),
          due_on: confDue,
          href,
          record_type: 'entity',
          record_id: e.id,
          entity_id: e.id,
          can_write: canWriteEntity(access, e.id),
          meta: {},
          actions: [{ id: 'open', label: 'Open entity', kind: 'navigate', href, variant: 'primary' }],
        }));
      }
    }

    for (const t of tenRes.rows) {
      const termEnd = datePart(t.fixed_term_end);
      const unprotected = Number(t.deposit) > 0 && !t.deposit_protected_on;
      const href = `#/property/${encodeURIComponent(t.property_id)}/tenancy`;
      rawItems.push(makeItem('renewal_due', {
        id: `renewal_tenancy:${t.id}`,
        tone: unprotected || (termEnd && termEnd < todayStr) ? 'danger' : 'warning',
        title: unprotected ? `Unprotected deposit · ${t.property_name}` : `Fixed term ending · ${t.property_name}`,
        subtitle: unprotected ? 'Record deposit protection details' : duePhrase(termEnd, todayStr),
        detail: '',
        occurred_at: recentEventTime([toIso(t.updated_at), toIso(t.created_at), termEnd ? toIso(termEnd) : null], nowMs),
        due_on: unprotected ? null : termEnd,
        href,
        record_type: 'tenancy',
        record_id: t.id,
        entity_id: t.entity_id,
        can_write: canWriteEntity(access, t.entity_id),
        meta: { property_id: t.property_id },
        actions: [{ id: 'open', label: 'Open tenancy', kind: 'navigate', href, variant: 'primary' }],
      }));
    }
  }

  // 13. New deal opportunities (owner only, recent 15)
  if (enabled('opportunity_new') && !entityId) {
    const { rows } = await db.query(
      `SELECT id, listing, first_seen_at
         FROM deal_candidates
        WHERE status = 'new'
        ORDER BY first_seen_at DESC
        LIMIT 15`,
    );
    for (const c of rows) {
      const l = c.listing || {};
      const title = l.address || l.title || 'New property opportunity';
      const price = l.price ? `£${Number(l.price).toLocaleString('en-GB')}` : null;
      const href = `#/deal-inbox/${encodeURIComponent(c.id)}`;
      rawItems.push(makeItem('opportunity_new', {
        id: `opportunity_new:${c.id}`,
        title,
        subtitle: [price, l.postcode, l.beds ? `${l.beds} bed` : null].filter(Boolean).join(' · ') || 'New opportunity',
        detail: l.source || '',
        occurred_at: toIso(c.first_seen_at, now.toISOString()),
        due_on: null,
        href,
        record_type: 'deal_candidate',
        record_id: c.id,
        entity_id: null,
        can_write: isOwner && !access?.automation,
        meta: { listing: l },
        actions: [
          { id: 'open', label: 'Review', kind: 'navigate', href, variant: 'primary' },
          ...(access?.automation ? [] : [{ id: 'opportunity_shortlist', label: 'Shortlist', kind: 'api', variant: 'secondary' }]),
        ],
      }));
    }
  }

  // Sort strictly by occurred_at descending (top = most recent).
  rawItems.sort((a, b) => {
    const diff = Date.parse(b.occurred_at || 0) - Date.parse(a.occurred_at || 0);
    if (diff !== 0) return diff;
    return String(a.id).localeCompare(String(b.id));
  });

  let activeCount = 0;
  let dismissedCount = 0;
  const annotated = [];
  for (const item of rawItems) {
    const isDismissed = dismissedSet.has(item.id);
    if (isDismissed) dismissedCount += 1;
    else activeCount += 1;
    if (!isDismissed || includeDismissed) {
      annotated.push({ ...item, dismissed: isDismissed });
    }
  }

  const urgentCount = annotated.filter((i) => !i.dismissed && i.tone === 'danger').length;

  return {
    items: annotated.slice(0, cappedLimit),
    total: activeCount,
    urgentCount,
    dismissedCount,
    disabledTypes: prefsResult.disabledTypes,
    generatedAt: now.toISOString(),
  };
}
