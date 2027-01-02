import { listTexts } from './recipes/vapiSms.js';
import { otherTasks, projectOffer } from './projectReminders.js';
import { calendarDay } from '../../../src/lib/calendar.js';
import { decisionHref, decisionVerb } from '../../../src/lib/decisions.js';
// Unified Notification Center domain logic.
// Aggregates items needing attention across NectarOS in reverse chronological order
// (most recent first), filters by per-user disabled types and hide-only dismissals,
// and enforces per-entity access control.
import {
  MESSAGE_GROUP_THRESHOLD,
  NOTIFICATION_TYPE_BY_ID,
  NOTIFICATION_TYPE_SET,
  availableNotificationTypes,
  isMessageNotification,
  messageServiceOf,
  normalizeDisabledNotificationTypes,
} from '../../../src/lib/notifications.js';
import { getsAlert } from '../../../src/lib/areas.js';
import { approvalArea, can } from './areaRules.js';
import { audit } from './audit.js';
import { expireOld } from './approvals.js';
import { badRequest } from './errors.js';
import { attentionEmails, attentionRuns, dueItems } from './attention.js';
import { latestSettings, setting } from './settings.js';
import { DEFAULT_BUY_BOX } from '../../../src/lib/defaults.js';
import { buyBoxScoreOf, normalizeHighlightDealScore } from '../../../src/lib/candidateScore.js';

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

export function duePhrase(dueOn, todayStr) {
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

const allowedType = (access, type) => !access?.manager || getsAlert((area) => can(access, area), type);

/** Reads the current user's notification preferences ({ disabledTypes, highlightDealScore }). */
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
  const parsedScore = normalizeHighlightDealScore(raw?.highlightDealScore);
  const highlightDealScore = parsedScore === undefined ? null : parsedScore;
  const available = availableNotificationTypes(Boolean(access?.isOwner)).filter((t) => allowedType(access, t.id));
  const allowedIds = new Set(available.map((t) => t.id));
  return {
    disabledTypes: disabledTypes.filter((id) => allowedIds.has(id)),
    highlightDealScore,
    types: available.map((t) => ({
      ...t,
      enabled: !disabledTypes.includes(t.id),
    })),
  };
}

/** Saves the current user's notification preferences into account preferences. */
export async function saveNotificationSettings(db, body = {}, { access, user = null } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw badRequest('Settings payload must be a JSON object');
  }
  const hasDisabled = body.disabledTypes !== undefined;
  const hasScore = body.highlightDealScore !== undefined;
  if (!hasDisabled && !hasScore) {
    throw badRequest('Provide disabledTypes or highlightDealScore');
  }
  if (hasDisabled) {
    if (!Array.isArray(body.disabledTypes)) {
      throw badRequest('disabledTypes must be an array of notification type IDs');
    }
    for (const item of body.disabledTypes) {
      if (typeof item !== 'string' || !NOTIFICATION_TYPE_SET.has(item)) {
        throw badRequest(`Unknown notification type: ${String(item)}`);
      }
    }
  }
  let nextScore;
  if (hasScore) {
    nextScore = normalizeHighlightDealScore(body.highlightDealScore);
    if (nextScore === undefined) {
      throw badRequest('Deal score threshold must be a whole number between 1 and 100, or blank to turn off.');
    }
  }

  if (user?.id) {
    const beforeRow = (await db.query('SELECT preferences FROM users WHERE id = $1', [user.id])).rows[0];
    const rawBefore = beforeRow?.preferences?.notifications;
    const before = rawBefore && typeof rawBefore === 'object' && !Array.isArray(rawBefore) ? rawBefore : { disabledTypes: [], highlightDealScore: null };
    const beforeScore = normalizeHighlightDealScore(before.highlightDealScore);
    const notificationsPref = {
      disabledTypes: hasDisabled ? normalizeDisabledNotificationTypes(body.disabledTypes) : normalizeDisabledNotificationTypes(before.disabledTypes),
      highlightDealScore: hasScore ? nextScore : (beforeScore === undefined ? null : beforeScore),
    };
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
    const rawBefore = current?.notifications;
    const before = rawBefore && typeof rawBefore === 'object' && !Array.isArray(rawBefore) ? rawBefore : { disabledTypes: [], highlightDealScore: null };
    const beforeScore = normalizeHighlightDealScore(before.highlightDealScore);
    const notificationsPref = {
      disabledTypes: hasDisabled ? normalizeDisabledNotificationTypes(body.disabledTypes) : normalizeDisabledNotificationTypes(before.disabledTypes),
      highlightDealScore: hasScore ? nextScore : (beforeScore === undefined ? null : beforeScore),
    };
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
  await db.query(
    `INSERT INTO notification_dismissals (user_key, item_key, snoozed_until)
     SELECT $1, unnest($2::text[]), NULL
     ON CONFLICT (user_key, item_key) DO UPDATE SET snoozed_until = NULL, dismissed_at = now()`,
    [uKey, unique],
  );
  await audit(db, {
    actor: access?.actor || 'owner',
    action: 'dismiss',
    recordType: 'notifications',
    recordId: unique.length === 1 ? unique[0] : `bulk:${unique.length}`,
    after: { user_key: uKey, item_keys: unique },
  });
  return { ok: true, dismissed: unique };
}

/** Snoozes a notification item until a future timestamp (reappears automatically when due). */
export async function snoozeNotification(db, itemKey, until, { access, user = null, project: whole = false, itemKeys = null } = {}) {
  const iso = toIso(until, null);
  if (!iso || Date.parse(iso) <= Date.now()) {
    throw badRequest('until must be a valid future date or timestamp');
  }
  const uKey = userKeyOf(access, user);

  if (Array.isArray(itemKeys) && itemKeys.length) {
    const unique = [...new Set(itemKeys.map((k) => String(k || '').trim()).filter((k) => k.length > 0 && k.length <= 200))].slice(0, 200);
    if (!unique.length) throw badRequest('item_key is required');
    const key = String(itemKey || '').trim() || unique[0];
    await db.query(
      `INSERT INTO notification_dismissals (user_key, item_key, snoozed_until, dismissed_at)
       SELECT $1, unnest($2::text[]), $3, now()
       ON CONFLICT (user_key, item_key) DO UPDATE SET snoozed_until = EXCLUDED.snoozed_until, dismissed_at = now()`,
      [uKey, unique, iso],
    );
    await audit(db, {
      actor: access?.actor || 'owner',
      action: 'snooze',
      recordType: 'notifications',
      recordId: key,
      after: { user_key: uKey, item_key: key, snoozed_until: iso, item_keys: unique },
    });
    return { ok: true, item_key: key, snoozed_until: iso, item_keys: unique, project: null };
  }

  const key = String(itemKey || '').trim();
  if (!key || key.length > 200) throw badRequest('item_key is required');
  const project = await otherTasks(db, key, { access });
  if (whole && !project) throw badRequest('There is nothing else open in that project.');
  const keys = [key, ...(whole ? project.tasks.map((t) => t.key) : [])];
  await db.query(
    `INSERT INTO notification_dismissals (user_key, item_key, snoozed_until, dismissed_at)
     SELECT $1, unnest($2::text[]), $3, now()
     ON CONFLICT (user_key, item_key) DO UPDATE SET snoozed_until = EXCLUDED.snoozed_until, dismissed_at = now()`,
    [uKey, keys, iso],
  );
  await audit(db, {
    actor: access?.actor || 'owner',
    action: 'snooze',
    recordType: 'notifications',
    recordId: key,
    after: { user_key: uKey, item_key: key, snoozed_until: iso, ...(whole && { item_keys: keys }) },
  });
  return { ok: true, item_key: key, snoozed_until: iso, item_keys: keys, project: whole ? null : projectOffer(project) };
}

/** Restores one dismissed notification, several (an array), or all of them when itemKey is null. */
export async function restoreNotifications(db, itemKey = null, { access, user = null } = {}) {
  const uKey = userKeyOf(access, user);
  if (itemKey) {
    const keys = [itemKey].flat().map((k) => String(k).trim()).filter(Boolean);
    const key = keys[0];
    if (!key) throw badRequest('item_key is required');
    const res = await db.query(
      'DELETE FROM notification_dismissals WHERE user_key = $1 AND item_key = ANY($2) RETURNING item_key',
      [uKey, keys],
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

/** Marks or unmarks a notification item as urgent for this user (F-632). */
export async function setNotificationUrgent(db, itemKey, urgent = true, { access, user = null } = {}) {
  const key = String(itemKey || '').trim();
  if (!key || key.length > 200) throw badRequest('item_key is required');
  const uKey = userKeyOf(access, user);
  const flag = Boolean(urgent);
  if (flag) {
    await db.query(
      `INSERT INTO notification_urgent (user_key, item_key, marked_at)
       VALUES ($1, $2, now())
       ON CONFLICT (user_key, item_key) DO UPDATE SET marked_at = now()`,
      [uKey, key],
    );
  } else {
    await db.query('DELETE FROM notification_urgent WHERE user_key = $1 AND item_key = $2', [uKey, key]);
  }
  await audit(db, {
    actor: access?.actor || 'owner',
    action: flag ? 'mark_urgent' : 'unmark_urgent',
    recordType: 'notifications',
    recordId: key,
    after: { user_key: uKey, item_key: key, urgent: flag },
  });
  return { ok: true, item_key: key, urgent: flag };
}

const approvalHref = (a) => decisionHref(a) || '#/';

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
    service: fields.service ?? messageServiceOf(typeId),
    ...fields,
  };
}

function buildMessageGroup(service, children, { urgentSet, isOwner }) {
  const groupId = `message_group:${service}`;
  const count = children.length;
  const markedUrgent = urgentSet.has(groupId);
  const hasUrgent = markedUrgent || children.some((c) => c.tone === 'danger' || c.marked_urgent);
  const hasWarning = children.some((c) => c.tone === 'warning');
  const tone = hasUrgent ? 'danger' : hasWarning ? 'warning' : 'accent';
  const itemKeys = children.map((c) => c.id);
  const seenPreview = new Set();
  const previews = [];
  for (const c of children) {
    const label = String(c.title || '').trim();
    if (!label) continue;
    if (service === 'whatsapp') {
      if (seenPreview.has(label)) continue;
      seenPreview.add(label);
    }
    previews.push(label);
    if (previews.length >= 3) break;
  }
  const remaining = count - previews.length;
  const detail = previews.join(' · ') + (remaining > 0 && previews.length ? ` and ${remaining} more` : '');

  let type;
  let label;
  let title;
  let subtitle;
  let href;
  let recordType;
  let openLabel;

  if (service === 'email') {
    const urgentCount = children.filter((c) => c.type === 'email_urgent' || c.type === 'email_unsent').length;
    const replyCount = children.filter((c) => c.type === 'email_attention').length;
    type = urgentCount > 0 ? 'email_urgent' : replyCount > 0 ? 'email_attention' : 'email_new';
    label = 'Email';
    title = `${count} email updates`;
    const parts = [];
    if (urgentCount > 0) parts.push(`${urgentCount} urgent`);
    if (replyCount > 0) parts.push(`${replyCount} needing reply`);
    subtitle = parts.length ? parts.join(' · ') : 'Inbox updates';
    href = '#/email';
    recordType = 'email_group';
    openLabel = 'Open email';
  } else if(service==='sms'){
    type='sms_new';label='SMS';title=count+' new texts';subtitle='Unread SMS';href='#/calls';recordType='sms_group';openLabel='Open SMS';
  } else if (service === 'whatsapp') {
    const uniqueThreads = new Set(children.map((c) => c.meta?.thread_phone || c.record_id)).size;
    type = 'whatsapp_new';
    label = 'WhatsApp';
    title = `${count} WhatsApp updates`;
    subtitle = `${uniqueThreads} conversation${uniqueThreads === 1 ? '' : 's'}`;
    href = '#/whatsapp';
    recordType = 'whatsapp_group';
    openLabel = 'Open WhatsApp';
  } else {
    const actionCount = children.filter((c) => c.type === 'call_action').length;
    const transcriptCount = children.filter((c) => c.type === 'call_transcript').length;
    type = actionCount > 0 ? 'call_action' : transcriptCount > 0 ? 'call_transcript' : 'call_new';
    label = 'Calls';
    title = `${count} call updates`;
    const parts = [];
    if (actionCount > 0) parts.push(`${actionCount} needing action`);
    if (transcriptCount > 0) parts.push(`${transcriptCount} transcript${transcriptCount === 1 ? '' : 's'}`);
    subtitle = parts.length ? parts.join(' · ') : 'Calls Inbox';
    href = '#/calls';
    recordType = 'call_group';
    openLabel = 'Open calls';
  }

  return {
    id: groupId,
    type,
    label,
    tone,
    service,
    grouped: true,
    group_count: count,
    title,
    subtitle,
    detail,
    occurred_at: children[0].occurred_at,
    due_on: null,
    href,
    record_type: recordType,
    record_id: service,
    entity_id: null,
    can_write: isOwner,
    marked_urgent: markedUrgent,
    dismissed: false,
    meta: { service, count, item_keys: itemKeys },
    actions: [{ id: 'open', label: openLabel, kind: 'navigate', href, variant: 'primary' }],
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
  const todayStr = calendarDay(now);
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

  const [prefsResult, dismissalsRes, urgentRes, cfg] = await Promise.all([
    getNotificationSettings(db, { access, user }),
    db.query('SELECT item_key FROM notification_dismissals WHERE user_key = $1 AND (snoozed_until IS NULL OR snoozed_until > now())', [uKey]),
    db.query('SELECT item_key FROM notification_urgent WHERE user_key = $1', [uKey]),
    latestSettings(db),
  ]);

  const disabledSet = new Set(prefsResult.disabledTypes);
  const dismissedSet = new Set(dismissalsRes.rows.map((r) => r.item_key));
  const urgentSet = new Set(urgentRes.rows.map((r) => r.item_key));
  const enabled = (typeId) => {
    const def = NOTIFICATION_TYPE_BY_ID[typeId];
    if (!def) return false;
    if (def.ownerOnly && !isOwner) return false;
    if (!allowedType(access, typeId)) return false;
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
      if (!can(access, approvalArea(a))) continue;
      const href = approvalHref(a);
      const actions = [];
      if (!access?.automation) {
        actions.push({ id: 'act', label: decisionVerb(a), kind: 'modal', variant: 'primary' });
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
        meta: { kind: a.kind, hasOptions: Array.isArray(a.payload?.options) && a.payload.options.length > 0, action: a.payload?.action || null },
        actions,
      }));
    }
  }

  // 2 & 3. Urgent emails, emails needing reply, reminders, and unread emails (owner only)
  const seenEmailIds = new Set();
  if (enabled('email_urgent') || enabled('email_attention') || enabled('email_reminder')) {
    const rows = await attentionEmails(db, { ids: scopedEntityIds });
    for (const e of rows) {
      seenEmailIds.add(e.id);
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

  if (enabled('email_new')) {
    const params = [];
    const scope = scopedEntityIds
      ? ` AND e.property_id IN (SELECT id FROM properties WHERE entity_id = ANY($${params.push(scopedEntityIds)}))`
      : '';
    const { rows } = await db.query(
      `SELECT e.id, e.subject, e.from_address, e.from_name, e.received_at, e.created_at,
              e.summary, e.property_id, e.contact_id, p.name AS property_name, p.entity_id AS property_entity_id
         FROM emails e
         LEFT JOIN properties p ON p.id = e.property_id
        WHERE e.direction = 'in' AND e.status = 'new' AND NOT e.resolved
          AND NOT e.needs_attention AND e.remind_at IS NULL${scope}
        ORDER BY e.received_at DESC
        LIMIT 60`,
      params,
    );
    for (const e of rows) {
      if (seenEmailIds.has(e.id)) continue;
      const sender = e.from_name || e.from_address;
      const href = `#/email/${encodeURIComponent(e.id)}`;
      rawItems.push(makeItem('email_new', {
        id: `email_new:${e.id}`,
        title: e.subject || '(no subject)',
        subtitle: [sender, e.property_name].filter(Boolean).join(' · '),
        detail: e.summary || '',
        occurred_at: toIso(e.received_at || e.created_at, now.toISOString()),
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
        },
        actions: [
          { id: 'open', label: 'Open email', kind: 'navigate', href, variant: 'primary' },
          { id: 'email_done', label: 'Archive', kind: 'api', variant: 'secondary' },
          { id: 'email_task', label: 'Create task', kind: 'modal', variant: 'ghost' },
        ],
      }));
    }
  }

  // 3b. Unread incoming WhatsApp messages (owner only)
  if (enabled('whatsapp_new')) {
    const params = [];
    const scope = scopedEntityIds
      ? ` AND (COALESCE(m.entity_id, p.entity_id) IS NULL OR COALESCE(m.entity_id, p.entity_id) = ANY($${params.push(scopedEntityIds)}))`
      : '';
    const { rows } = await db.query(
      `SELECT m.id, m.thread_phone, m.from_phone, m.sender_name, m.body,
              m.contact_id, m.property_id, m.entity_id, m.received_at, m.created_at,
              c.name AS contact_name, p.name AS property_name, p.entity_id AS property_entity_id
         FROM whatsapp_messages m
         LEFT JOIN contacts c ON c.id = m.contact_id
         LEFT JOIN properties p ON p.id = m.property_id
        WHERE m.direction = 'in' AND m.status = 'new' AND (m.remind_at IS NULL OR m.remind_at<=now())${scope}
        ORDER BY m.received_at DESC, m.id DESC
        LIMIT 60`,
      params,
    );
    for (const m of rows) {
      const who = m.contact_name || m.sender_name || m.from_phone || m.thread_phone || 'WhatsApp contact';
      const href = `#/whatsapp/${encodeURIComponent(m.thread_phone)}`;
      rawItems.push(makeItem('whatsapp_new', {
        id: `whatsapp_new:${m.id}`,
        title: who,
        subtitle: ['WhatsApp', m.property_name].filter(Boolean).join(' · '),
        detail: m.body || '',
        occurred_at: toIso(m.received_at || m.created_at, now.toISOString()),
        due_on: null,
        href,
        record_type: 'whatsapp_message',
        record_id: m.id,
        entity_id: m.entity_id || m.property_entity_id || null,
        can_write: isOwner,
        meta: {
          thread_phone: m.thread_phone,
          contact_id: m.contact_id,
          property_id: m.property_id,
          property_name: m.property_name,
        },
        actions: [
          { id: 'open', label: 'Open chat', kind: 'navigate', href, variant: 'primary' },
          { id: 'whatsapp_read', label: 'Mark read', kind: 'api', variant: 'secondary' },
        ],
      }));
    }
  }

  if(enabled('sms_new') && isOwner){
    const messages=await listTexts(db,{media:'sms',direction:'inbound',inbox:'new',entity_id:entityId});
    for(const m of messages.slice(0,60)){
      const href='#/calls/'+encodeURIComponent(m.id);
      rawItems.push(makeItem('sms_new',{id:'sms_new:'+m.id,title:m.contact_phone,subtitle:'SMS',detail:m.summary,
        occurred_at:toIso(m.started_at,now.toISOString()),href,record_type:'sms',record_id:m.id,can_write:true,
        actions:[{id:'open',label:'Open SMS',kind:'navigate',href,variant:'primary'}]}));
    }
  }

  // 4 & 5. Calls needing action, new call transcripts & unread calls (owner only)
  if (enabled('call_action') || enabled('call_transcript') || enabled('call_new')) {
    const params = [];
    const where = ["c.inbox_state = 'new' AND (c.remind_at IS NULL OR c.remind_at <= now())"];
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
      if (needsAction) {
        if (enabled('call_action')) typeId = 'call_action';
      } else if (hasTranscript) {
        if (enabled('call_transcript')) typeId = 'call_transcript';
      } else if (enabled('call_new')) {
        typeId = 'call_new';
      }
      if (!typeId) continue;

      const who = c.contact_name || (c.direction === 'outbound' ? c.to_number : c.from_number) || 'Unknown caller';
      const href = `#/calls/${encodeURIComponent(c.id)}`;
      const firstAction = actionItems[0];
      const firstActionText = typeof firstAction === 'string'
        ? firstAction
        : (firstAction?.title || firstAction?.text || firstAction?.name || '');

      const isActionType = typeId === 'call_action';
      const isTranscriptType = typeId === 'call_transcript';
      rawItems.push(makeItem(typeId, {
        id: `${typeId}:${c.id}`,
        tone: isActionType ? (urgency === 'urgent' ? 'danger' : 'warning') : 'accent',
        title: isActionType
          ? `${who}${c.status === 'voicemail' ? ' · Voicemail' : urgency === 'urgent' ? ' · Urgent call' : ''}`
          : isTranscriptType
            ? `Transcript ready · ${who}`
            : `${who}${c.status === 'busy' ? ' · Busy' : ''}`,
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
          : isTranscriptType
            ? [
                { id: 'open', label: 'View transcript', kind: 'navigate', href, variant: 'primary' },
                { id: 'call_read', label: 'Mark read', kind: 'api', variant: 'secondary' },
                { id: 'call_task', label: 'Create task', kind: 'modal', variant: 'ghost' },
              ]
            : [
                { id: 'open', label: 'Open call', kind: 'navigate', href, variant: 'primary' },
                { id: 'call_read', label: 'Mark read', kind: 'api', variant: 'secondary' },
                { id: 'call_task', label: 'Create task', kind: 'modal', variant: 'ghost' },
              ],
      }));
    }
  }

  // 6. Dated work: tasks, follow-ups, certificates, renewals and missing payments. The rules are
  // shared with Today and the weekly review (attention.js); the bell shows what needs attention now.
  const dated = ['task_due', 'follow_up', 'compliance', 'renewal_due', 'maintenance', 'payment_missing', 'scan', 'rental_rule', 'agent_watch', 'empty_visit', 'email_unsent', 'backup_late'].filter(enabled);
  const due = dated.length ? await dueItems(db, { access, entityId, now, settings: cfg }) : [];
  for (const i of due) {
    if (!i.alert || !dated.includes(i.type)) continue;
    const writable = i.type === 'follow_up' ? isOwner || access?.write?.size > 0 : canWriteEntity(access, i.entity_id);
    const open = (label, variant = 'primary') => ({ id: 'open', label, kind: 'navigate', href: i.href, variant });
    const dueTime = !i.due_on ? null : i.due_on === todayStr ? todayStartIso : toIso(i.due_on);
    rawItems.push(makeItem(i.type, {
      id: i.key,
      tone: i.tone,
      title: i.title,
      subtitle: [i.detail, duePhrase(i.due_on, todayStr)].filter(Boolean).join(' · '),
      detail: i.priority && i.priority !== 'normal' ? `Priority: ${i.priority}` : '',
      occurred_at: i.type === 'follow_up'
        ? clampToNow(toIso(i.due_on, todayStartIso), nowMs)
        : recentEventTime([toIso(i.updated_at), toIso(i.created_at), dueTime], nowMs),
      due_on: i.due_on,
      href: i.href,
      record_type: i.record_type,
      record_id: i.record_id,
      entity_id: i.entity_id,
      can_write: writable,
      meta: {
        task_due: { project_id: i.project_id, project_name: i.project_name, priority: i.priority },
        follow_up: { contact_id: i.record_id, due: i.due_on },
        compliance: { property_id: i.property_id, rule_key: i.rule_key, status: i.status },
      }[i.type] || { property_id: i.property_id },
      actions: {
        task_due: [
          ...(writable ? [{ id: 'task_done', label: 'Mark done', kind: 'api', variant: 'primary' }] : []),
          open('Open task', writable ? 'secondary' : 'primary'),
        ],
        follow_up: [open('Open contact'), ...(writable ? [{ id: 'followup_snooze', label: 'Snooze 7d', kind: 'api', variant: 'secondary' }] : [])],
        compliance: [open('Open compliance')],
        payment_missing: [open('Open bank')],
      }[i.type] || [open(i.open || 'Open')],
    }));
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

  // 8. Recipe runs needing review (owner only)
  if (enabled('recipe_attention')) {
    const rows = await attentionRuns(db, { ids: scopedEntityIds });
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

  // 9. Letting agent draft statements awaiting review (owner only)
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

  // 10. New deal opportunities (owner only, recent 15). What one run of a search found is one item (F-490),
  // except candidates meeting highlightDealScore which are always listed on their own.
  if (enabled('opportunity_new') && !entityId) {
    const highlightScore = prefsResult.highlightDealScore;
    let buyBox = null;
    if (highlightScore != null) {
      const buyBoxRow = (await db.query("SELECT value FROM app_state WHERE key = 'buyBox'").catch(() => ({ rows: [] }))).rows[0];
      buyBox = { ...DEFAULT_BUY_BOX, ...(buyBoxRow?.value || {}) };
    }
    const { rows } = await db.query(
      `SELECT c.id, c.listing, c.first_seen_at, c.found_run, j.config->>'name' AS search_name
         FROM deal_candidates c
         LEFT JOIN deal_search_runs r ON r.id = c.found_run
         LEFT JOIN deal_searches j ON j.id = r.search_id
        WHERE c.status = 'new' AND (j.config->>'notify') IS DISTINCT FROM 'false'
        ORDER BY c.first_seen_at DESC, c.id ASC
        LIMIT 200`,
    );

    const pushSingleCandidate = (c, { scoreInfo = null, highlighted = false } = {}) => {
      const l = c.listing || {};
      const title = l.address || l.title || 'New property opportunity';
      const price = l.askingPrice ? `£${Number(l.askingPrice).toLocaleString('en-GB')}` : null;
      const href = `#/deal-inbox/${encodeURIComponent(c.id)}`;
      rawItems.push(makeItem('opportunity_new', {
        id: `opportunity_new:${c.id}`,
        ...(highlighted ? { label: 'Top deal', tone: 'warning' } : {}),
        title,
        subtitle: [
          highlighted && scoreInfo ? `Score ${scoreInfo.score}/100` : null,
          price,
          l.postcode,
          l.beds ? `${l.beds} bed` : null,
        ].filter(Boolean).join(' · ') || 'New opportunity',
        detail: highlighted && scoreInfo?.reason ? scoreInfo.reason : (l.website || ''),
        occurred_at: toIso(c.first_seen_at, now.toISOString()),
        due_on: null,
        href,
        record_type: 'deal_candidate',
        record_id: c.id,
        entity_id: null,
        can_write: isOwner && !access?.automation,
        meta: {
          listing: l,
          ...(scoreInfo ? { score: scoreInfo.score, score_source: scoreInfo.source } : {}),
          ...(highlighted ? { highlighted: true } : {}),
        },
        actions: [
          { id: 'open', label: 'Review', kind: 'navigate', href, variant: 'primary' },
          ...(access?.automation ? [] : [{ id: 'opportunity_shortlist', label: 'Shortlist', kind: 'api', variant: 'secondary' }]),
        ],
      }));
    };

    const highlightedList = [];
    const groupMap = new Map();
    for (const c of rows) {
      if (highlightScore != null) {
        const scoreInfo = buyBoxScoreOf(c, buyBox);
        if (scoreInfo && scoreInfo.score >= highlightScore) {
          if (highlightedList.length < 15) highlightedList.push({ c, scoreInfo });
          continue;
        }
      }
      const key = c.found_run ? `run:${c.found_run}` : `single:${c.id}`;
      const seenIso = toIso(c.first_seen_at, now.toISOString());
      if (!groupMap.has(key)) {
        groupMap.set(key, {
          runId: c.found_run || null,
          searchName: c.search_name || null,
          maxFirstSeenAt: seenIso,
          items: [],
        });
      }
      const group = groupMap.get(key);
      if (Date.parse(seenIso || 0) > Date.parse(group.maxFirstSeenAt || 0)) {
        group.maxFirstSeenAt = seenIso;
      }
      if (!group.searchName && c.search_name) group.searchName = c.search_name;
      group.items.push(c);
    }

    for (const { c, scoreInfo } of highlightedList) {
      pushSingleCandidate(c, { scoreInfo, highlighted: true });
    }

    const runGroups = [...groupMap.values()]
      .sort((a, b) => Date.parse(b.maxFirstSeenAt || 0) - Date.parse(a.maxFirstSeenAt || 0))
      .slice(0, 15);

    for (const group of runGroups) {
      group.items.sort((a, b) => String(a.id).localeCompare(String(b.id)));
      const runKey = `opportunity_run:${group.runId}`;
      // Clearing the group also clears the last one left in it, once the others have been dealt with.
      if (group.runId && (group.items.length > 1 || dismissedSet.has(runKey))) {
        const href = `#/deal-inbox?run=${encodeURIComponent(group.runId)}`;
        const addresses = group.items.map((item) => item.listing?.address).filter(Boolean);
        const named = addresses.slice(0, 3);
        rawItems.push(makeItem('opportunity_new', {
          id: runKey,
          title: `${group.items.length} ${group.items.length === 1 ? 'property' : 'properties'} found`,
          subtitle: group.searchName || 'Deal search',
          detail: named.join(' · ') + (group.items.length > named.length && named.length ? ` and ${group.items.length - named.length} more` : ''),
          occurred_at: group.maxFirstSeenAt,
          due_on: null,
          href,
          record_type: 'deal_search_run',
          record_id: group.runId,
          entity_id: null,
          can_write: isOwner && !access?.automation,
          meta: { count: group.items.length },
          actions: [{ id: 'open', label: 'Review', kind: 'navigate', href, variant: 'primary' }],
        }));
        continue;
      }
      pushSingleCandidate(group.items[0]);
    }
  }

  // Sort strictly by occurred_at descending (top = most recent).
  rawItems.sort((a, b) => {
    const diff = Date.parse(b.occurred_at || 0) - Date.parse(a.occurred_at || 0);
    if (diff !== 0) return diff;
    return String(a.id).localeCompare(String(b.id));
  });

  let dismissedCount = 0;
  const activeItems = [];
  const dismissedItems = [];
  for (const item of rawItems) {
    const isDismissed = dismissedSet.has(item.id);
    const isMarkedUrgent = urgentSet.has(item.id);
    const entry = {
      ...item,
      marked_urgent: isMarkedUrgent,
      tone: isMarkedUrgent ? 'danger' : item.tone,
      dismissed: isDismissed,
    };
    if (isDismissed) {
      dismissedCount += 1;
      if (includeDismissed) dismissedItems.push(entry);
    } else {
      activeItems.push(entry);
    }
  }

  // Group active message items whenever a single service exceeds MESSAGE_GROUP_THRESHOLD (3).
  const byService = new Map();
  const ungroupedActive = [];
  for (const item of activeItems) {
    if (item.service) {
      if (!byService.has(item.service)) byService.set(item.service, []);
      byService.get(item.service).push(item);
    } else {
      ungroupedActive.push(item);
    }
  }
  const groupedActive = [...ungroupedActive];
  for (const [service, list] of byService.entries()) {
    if (list.length > MESSAGE_GROUP_THRESHOLD) {
      groupedActive.push(buildMessageGroup(service, list, { urgentSet, isOwner }));
    } else {
      groupedActive.push(...list);
    }
  }

  const combined = includeDismissed ? [...groupedActive, ...dismissedItems] : groupedActive;
  combined.sort((a, b) => {
    const diff = Date.parse(b.occurred_at || 0) - Date.parse(a.occurred_at || 0);
    if (diff !== 0) return diff;
    return String(a.id).localeCompare(String(b.id));
  });

  const activeCount = groupedActive.length;
  const urgentCount = groupedActive.filter((i) => i.tone === 'danger' || i.marked_urgent).length;
  const messagesCount = groupedActive.filter((i) => isMessageNotification(i)).length;

  return {
    items: combined.slice(0, cappedLimit),
    total: activeCount,
    urgentCount,
    messagesCount,
    dismissedCount,
    disabledTypes: prefsResult.disabledTypes,
    generatedAt: now.toISOString(),
  };
}
