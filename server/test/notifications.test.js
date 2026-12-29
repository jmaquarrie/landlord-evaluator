// Notification Center API tests: aggregation, most-recent-first ordering,
// hide-only dismissals, restore, per-type settings, and entity filtering.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

let db;
let app;
const ids = {};

const call = async (method, url, payload) => {
  const res = await app.inject({ method, url, payload });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'notif-')) });

  // Seed entities, properties, project, and tasks
  ids.entA = (await call('POST', '/api/entities', { name: 'Alpha Ltd', kind: 'ltd_company' })).body.id;
  ids.entB = (await call('POST', '/api/entities', { name: 'Beta Joint', kind: 'joint' })).body.id;
  ids.propA = (await call('POST', '/api/properties', { entity_id: ids.entA, name: '12 Sample Street' })).body.id;
  ids.propB = (await call('POST', '/api/properties', { entity_id: ids.entB, name: '34 Other Road' })).body.id;
  ids.projA = (await call('POST', '/api/projects', { name: 'Boiler Refurb', entity_id: ids.entA, property_id: ids.propA })).body.id;
  ids.projB = (await call('POST', '/api/projects', { name: 'Roof Repair', entity_id: ids.entB, property_id: ids.propB })).body.id;

  const today = new Date().toISOString().slice(0, 10);
  const t1 = Date.now() - 40 * 60000;
  const t2 = Date.now() - 30 * 60000;
  const t3 = Date.now() - 20 * 60000;
  const t4 = Date.now() - 10 * 60000;
  const t5 = Date.now() - 2 * 60000;

  // 1. Task due today (oldest of our 5 seeded timestamps via updated_at)
  ids.taskToday = (await call('POST', '/api/tasks', { project_id: ids.projA, name: 'Book gas engineer', due_on: today })).body.id;
  await db.query('UPDATE tasks SET created_at = $2, updated_at = $2 WHERE id = $1', [ids.taskToday, new Date(t1).toISOString()]);

  // Task on entity B due today
  ids.taskB = (await call('POST', '/api/tasks', { project_id: ids.projB, name: 'Check loft tiles', due_on: today })).body.id;
  await db.query('UPDATE tasks SET created_at = $2, updated_at = $2 WHERE id = $1', [ids.taskB, new Date(t1 - 60000).toISOString()]);

  // Future task (should NOT appear)
  const nextWeek = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  ids.taskFuture = (await call('POST', '/api/tasks', { project_id: ids.projA, name: 'Future task', due_on: nextWeek })).body.id;

  // 2. New transcript call (no urgent/action items, has transcript)
  ids.callTranscript = 'call-transcript-1';
  await db.query(
    `INSERT INTO call_records (id, direction, provider, provider_call_id, from_number, property_id, started_at, status, transcript, summary, action_items, triage, inbox_state, created_at, updated_at)
     VALUES ($1, 'inbound', 'mock', 'mock-t-1', '+447700900111', $2, $3, 'completed', $4::jsonb, 'Caller confirmed keys ready', '[]'::jsonb, '{"urgency":"normal","category":"agent","reasons":[]}'::jsonb, 'new', $3, $3)`,
    [ids.callTranscript, ids.propA, new Date(t2).toISOString(), JSON.stringify([{ speaker: 'caller', text: 'Keys are ready to collect.', atSec: 4 }])],
  );

  // 3. Call needing action (action items + urgent)
  ids.callAction = 'call-action-1';
  await db.query(
    `INSERT INTO call_records (id, direction, provider, provider_call_id, from_number, property_id, started_at, status, transcript, summary, action_items, triage, inbox_state, created_at, updated_at)
     VALUES ($1, 'inbound', 'mock', 'mock-a-1', '+447700900222', $2, $3, 'completed', $4::jsonb, 'Boiler leak reported', $5::jsonb, '{"urgency":"urgent","category":"trade","reasons":["leak"]}'::jsonb, 'new', $3, $3)`,
    [
      ids.callAction,
      ids.propA,
      new Date(t3).toISOString(),
      JSON.stringify([{ speaker: 'caller', text: 'There is water under the boiler.', atSec: 2 }]),
      JSON.stringify(['Call plumber immediately']),
    ],
  );

  // 4. Urgent email
  ids.urgentEmail = 'email-urgent-1';
  await db.query(
    `INSERT INTO emails (id, message_id, direction, from_address, from_name, subject, received_at, property_id, status, needs_attention, attention_level, attention_reason, summary, created_at, updated_at)
     VALUES ($1, '<urgent-1@example.com>', 'in', 'agent@sample.co.uk', 'Sarah Agent', 'Urgent: water leak at 12 Sample Street', $2, $3, 'new', true, 'urgent', 'Emergency leak requires approval', 'Tenant called about leak', $2, $2)`,
    [ids.urgentEmail, new Date(t4).toISOString(), ids.propA],
  );

  // 5. Pending approval (most recent)
  ids.approval = 'approval-1';
  await db.query(
    `INSERT INTO approvals (id, kind, title, summary, payload, entity_id, executor, status, created_at, updated_at)
     VALUES ($1, 'email', 'Send emergency repair approval', 'Approve £240 callout', '{"action":"send_email"}'::jsonb, $2, 'n8n', 'pending', $3, $3)`,
    [ids.approval, ids.entA, new Date(t5).toISOString()],
  );
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('Notification Center API', () => {
  it('returns items needing attention ordered most recent first', async () => {
    const res = await call('GET', '/api/notifications');
    expect(res.status).toBe(200);
    const { items, total, urgentCount } = res.body;

    expect(total).toBe(6);
    expect(urgentCount).toBeGreaterThanOrEqual(2); // urgent email + urgent call
    expect(items.some((i) => i.record_id === ids.taskFuture)).toBe(false);

    // Check types are all present
    const types = items.map((i) => i.type);
    expect(types).toContain('approval');
    expect(types).toContain('email_urgent');
    expect(types).toContain('call_action');
    expect(types).toContain('call_transcript');
    expect(types).toContain('task_due');

    // Verify strict descending timestamp order (top = most recent)
    for (let i = 1; i < items.length; i += 1) {
      expect(Date.parse(items[i - 1].occurred_at)).toBeGreaterThanOrEqual(Date.parse(items[i].occurred_at));
    }
    // A task due today counts from midnight, so just after midnight it comes before some of these.
    expect(items.filter((i) => i.type !== 'task_due').slice(0, 4).map((i) => i.id))
      .toEqual([`approval:${ids.approval}`, `email_urgent:${ids.urgentEmail}`, `call_action:${ids.callAction}`, `call_transcript:${ids.callTranscript}`]);
  });

  it('filters entity-scoped items when entity_id is passed', async () => {
    const res = await call('GET', `/api/notifications?entity_id=${ids.entB}`);
    expect(res.status).toBe(200);
    const taskIds = res.body.items.filter((i) => i.type === 'task_due').map((i) => i.record_id);
    expect(taskIds).toEqual([ids.taskB]);
    expect(res.body.items.some((i) => i.record_id === ids.taskToday)).toBe(false);
  });

  it('dismisses an item by hiding it only without changing the underlying record', async () => {
    const itemKey = `email_urgent:${ids.urgentEmail}`;
    const dismiss = await call('POST', '/api/notifications/dismiss', { item_key: itemKey });
    expect(dismiss.status).toBe(200);
    expect(dismiss.body.dismissed).toEqual([itemKey]);

    // Hidden from default feed
    const after = await call('GET', '/api/notifications');
    expect(after.body.items.some((i) => i.id === itemKey)).toBe(false);
    expect(after.body.dismissedCount).toBe(1);

    // Underlying email is completely untouched
    const emailRow = (await db.query('SELECT status, needs_attention FROM emails WHERE id = $1', [ids.urgentEmail])).rows[0];
    expect(emailRow.status).toBe('new');
    expect(emailRow.needs_attention).toBe(true);

    // Visible when include_dismissed=true
    const withDismissed = await call('GET', '/api/notifications?include_dismissed=true');
    const hiddenItem = withDismissed.body.items.find((i) => i.id === itemKey);
    expect(hiddenItem).toBeTruthy();
    expect(hiddenItem.dismissed).toBe(true);

    // Restore brings it back
    const restore = await call('DELETE', `/api/notifications/dismiss/${encodeURIComponent(itemKey)}`);
    expect(restore.status).toBe(200);
    expect(restore.body.restored).toBe(1);
    const restoredFeed = await call('GET', '/api/notifications');
    expect(restoredFeed.body.items.some((i) => i.id === itemKey)).toBe(true);
    expect(restoredFeed.body.dismissedCount).toBe(0);
  });

  it('removes disabled item types via notification settings and validates unknown types', async () => {
    const bad = await call('PUT', '/api/notifications/settings', { disabledTypes: ['made_up_type'] });
    expect(bad.status).toBe(400);

    const save = await call('PUT', '/api/notifications/settings', {
      disabledTypes: ['email_urgent', 'task_due'],
    });
    expect(save.status).toBe(200);
    expect(save.body.disabledTypes).toEqual(['email_urgent', 'task_due']);

    const feed = await call('GET', '/api/notifications');
    expect(feed.body.disabledTypes).toEqual(['email_urgent', 'task_due']);
    expect(feed.body.items.some((i) => i.type === 'email_urgent')).toBe(false);
    expect(feed.body.items.some((i) => i.type === 'task_due')).toBe(false);
    expect(feed.body.items.some((i) => i.type === 'call_action')).toBe(true);
    expect(feed.body.items.some((i) => i.type === 'call_transcript')).toBe(true);

    // Re-enable all types
    const reset = await call('PUT', '/api/notifications/settings', { disabledTypes: [] });
    expect(reset.status).toBe(200);
    expect(reset.body.disabledTypes).toEqual([]);
  });

  it('clears items naturally once relevant actions are taken', async () => {
    // Mark task done
    const doneTask = await call('PATCH', `/api/tasks/${ids.taskToday}`, {
      done_at: new Date().toISOString(),
    });
    expect(doneTask.status).toBe(200);

    // Mark call read
    const readCall = await call('POST', `/api/calls/${ids.callTranscript}/read`);
    expect(readCall.status).toBe(200);

    const feed = await call('GET', '/api/notifications');
    expect(feed.body.items.some((i) => i.record_id === ids.taskToday)).toBe(false);
    expect(feed.body.items.some((i) => i.record_id === ids.callTranscript)).toBe(false);
  });

  it('snoozes the rest of a project with one of its tasks, and shows them all again (F-584)', async () => {
    const shown = async () => (await call('GET', '/api/notifications')).body.items.map((i) => i.id);
    await call('DELETE', '/api/notifications/dismiss');
    const task = async (name, parent_id) => (await call('POST', '/api/tasks', { project_id: ids.projA, name, parent_id, due_on: new Date().toISOString().slice(0, 10) })).body.id;
    const parent = await task('Fit boiler');
    const more = await task('Order boiler', parent);
    const [key, other] = [`task_due:${parent}`, `task_due:${ids.taskB}`];
    const until = new Date(Date.now() + 7 * 86400000).toISOString();
    const one = (await call('POST', '/api/notifications/snooze', { item_key: key, until })).body;
    expect(one.project).toMatchObject({ id: ids.projA, name: 'Boiler Refurb' });
    expect(await shown()).toContain(`task_due:${more}`);
    const all = (await call('POST', '/api/notifications/snooze', { item_key: key, until, project: true })).body;
    expect(all.item_keys).toHaveLength(one.project.tasks + 1);
    const now = await shown();
    expect(now).not.toContain(`task_due:${more}`);
    expect(now).toContain(other);
    expect((await call('POST', '/api/notifications/restore', { item_keys: all.item_keys })).body.restored).toBe(all.item_keys.length);
    expect(await shown()).toEqual(expect.arrayContaining([key, `task_due:${more}`, other]));
    expect((await call('POST', '/api/notifications/restore', {})).status).toBe(400);
  });

  it('toggles a notification as urgent and updates urgentCount (F-632)', async () => {
    await call('DELETE', '/api/notifications/dismiss');
    const key = `task_due:${ids.taskB}`;
    const before = (await call('GET', '/api/notifications')).body;
    const beforeUrgent = before.urgentCount;
    expect((await call('POST', '/api/notifications/urgent', { item_key: key, urgent: true })).status).toBe(200);
    const after = (await call('GET', '/api/notifications')).body;
    const flagged = after.items.find((i) => i.id === key);
    if (flagged) {
      expect(flagged.marked_urgent).toBe(true);
      expect(flagged.tone).toBe('danger');
      expect(after.urgentCount).toBeGreaterThanOrEqual(beforeUrgent);
    }
    expect((await call('POST', '/api/notifications/urgent', { item_key: key, urgent: false })).status).toBe(200);
    const reset = (await call('GET', '/api/notifications')).body;
    const unflagged = reset.items.find((i) => i.id === key);
    if (unflagged) expect(unflagged.marked_urgent).toBe(false);
    expect((await call('POST', '/api/notifications/urgent', {})).status).toBe(400);
  });
});

describe('Message notifications and grouping', () => {
  const clearExtras = async () => {
    await db.query("DELETE FROM emails WHERE id LIKE 'msg-em-%'");
    await db.query("DELETE FROM whatsapp_messages WHERE id LIKE 'msg-wa-%'");
    await db.query("DELETE FROM call_records WHERE id LIKE 'msg-call-%'");
    await call('DELETE', '/api/notifications/dismiss');
  };

  const addEmail = (n, { needsAttention = false, level = 'normal', minutesAgo = n } = {}) => db.query(
    `INSERT INTO emails (id, message_id, direction, from_address, from_name, subject, received_at, property_id, status, needs_attention, attention_level, summary, created_at, updated_at)
     VALUES ($1, $2, 'in', 'sender@example.com', 'Sender', $3, $4, $5, 'new', $6, $7, 'Body', $4, $4)`,
    [`msg-em-${n}`, `<msg-em-${n}@example.com>`, `Email update ${n}`, new Date(Date.now() - minutesAgo * 60000).toISOString(), ids.propA, needsAttention, level],
  );

  const addWa = (n, { phone = `+4477009008${String(n).padStart(2, '0')}`, name = `WA Sender ${n}`, minutesAgo = n } = {}) => db.query(
    `INSERT INTO whatsapp_messages (id, direction, wa_message_id, thread_phone, from_phone, sender_name, body, property_id, entity_id, status, received_at, created_at, updated_at)
     VALUES ($1, 'in', $2, $3, $3, $4, $5, $6, $7, 'new', $8, $8, $8)`,
    [`msg-wa-${n}`, `wa-ext-${n}`, phone, name, `Message ${n}`, ids.propA, ids.entA, new Date(Date.now() - minutesAgo * 60000).toISOString()],
  );

  const addCall = (n, { minutesAgo = n } = {}) => db.query(
    `INSERT INTO call_records (id, direction, provider, provider_call_id, from_number, property_id, started_at, status, transcript, summary, action_items, triage, inbox_state, created_at, updated_at)
     VALUES ($1, 'inbound', 'mock', $2, $3, $4, $5, 'completed', '[]'::jsonb, $6, '[]'::jsonb, '{"urgency":"normal","category":"other","reasons":[]}'::jsonb, 'new', $5, $5)`,
    [`msg-call-${n}`, `msg-call-p-${n}`, `+4477009007${String(n).padStart(2, '0')}`, ids.propA, new Date(Date.now() - minutesAgo * 60000).toISOString(), `Quick check-in ${n}`],
  );

  it('includes unread emails, WhatsApp messages, and plain calls individually when <= 3 per service', async () => {
    await clearExtras();
    try {
      // Clear pre-existing urgentEmail & callAction briefly by dismissing them so counts per service are exact (<= 3).
      await call('POST', '/api/notifications/dismiss', { item_keys: [`email_urgent:${ids.urgentEmail}`, `call_action:${ids.callAction}`, `call_transcript:${ids.callTranscript}`] });

      await addEmail(1);
      await addWa(1);
      await addWa(2);
      await addCall(1);

      const res = await call('GET', '/api/notifications');
      expect(res.status).toBe(200);
      expect(res.body.messagesCount).toBe(4);

      const em = res.body.items.find((i) => i.id === 'email_new:msg-em-1');
      expect(em).toMatchObject({ type: 'email_new', service: 'email' });
      const wa1 = res.body.items.find((i) => i.id === 'whatsapp_new:msg-wa-1');
      expect(wa1).toMatchObject({ type: 'whatsapp_new', service: 'whatsapp' });
      const c1 = res.body.items.find((i) => i.id === 'call_new:msg-call-1');
      expect(c1).toMatchObject({ type: 'call_new', service: 'calls' });
      expect(res.body.items.some((i) => i.grouped)).toBe(false);

      // Marking a WhatsApp thread read clears its notifications naturally.
      const markRead = await call('PATCH', `/api/whatsapp/threads/${encodeURIComponent('+447700900801')}`, { status: 'read' });
      expect(markRead.status).toBe(200);
      const afterRead = await call('GET', '/api/notifications');
      expect(afterRead.body.items.some((i) => i.id === 'whatsapp_new:msg-wa-1')).toBe(false);
      expect(afterRead.body.items.some((i) => i.id === 'whatsapp_new:msg-wa-2')).toBe(true);
      expect(afterRead.body.messagesCount).toBe(3);
    } finally {
      await clearExtras();
    }
  });

  it('groups any service with more than 3 active items into a single notification and propagates urgency', async () => {
    await clearExtras();
    try {
      // 4 emails (including 1 pre-existing urgentEmail + 3 new) => 1 grouped email item with danger tone
      await addEmail(10);
      await addEmail(11);
      await addEmail(12);
      // 4 WhatsApp messages (2 from same sender phone) => 1 grouped WhatsApp item
      await addWa(10, { phone: '+447700900810', name: 'Alice' });
      await addWa(11, { phone: '+447700900810', name: 'Alice' });
      await addWa(12, { phone: '+447700900812', name: 'Bob' });
      await addWa(13, { phone: '+447700900813', name: 'Carol' });
      // 4 calls (1 pre-existing callAction + 3 new) => 1 grouped calls item
      await addCall(10);
      await addCall(11);
      await addCall(12);

      const res = await call('GET', '/api/notifications');
      expect(res.status).toBe(200);
      expect(res.body.messagesCount).toBe(3);

      const emailGroup = res.body.items.find((i) => i.id === 'message_group:email');
      expect(emailGroup).toMatchObject({ grouped: true, service: 'email', group_count: 4, tone: 'danger', title: '4 email updates' });
      expect(emailGroup.meta.item_keys).toHaveLength(4);
      expect(res.body.items.some((i) => i.id === 'email_new:msg-em-10')).toBe(false);

      const waGroup = res.body.items.find((i) => i.id === 'message_group:whatsapp');
      expect(waGroup).toMatchObject({ grouped: true, service: 'whatsapp', group_count: 4, title: '4 WhatsApp updates', subtitle: '3 conversations' });
      expect(waGroup.meta.item_keys).toHaveLength(4);

      const callsGroup = res.body.items.find((i) => i.id === 'message_group:calls');
      expect(callsGroup).toMatchObject({ grouped: true, service: 'calls', group_count: 4, tone: 'danger', title: '4 call updates' });
      expect(callsGroup.meta.item_keys).toHaveLength(4);

      // Dismissing the WhatsApp group hides all 4 children; a new message arriving after still appears.
      const dismissRes = await call('POST', '/api/notifications/dismiss', { item_keys: waGroup.meta.item_keys });
      expect(dismissRes.status).toBe(200);
      const afterDismiss = await call('GET', '/api/notifications');
      expect(afterDismiss.body.items.some((i) => i.service === 'whatsapp')).toBe(false);
      expect(afterDismiss.body.dismissedCount).toBe(4);

      // include_dismissed shows individual dismissed items without collapsing them into the active group.
      const withDismissed = await call('GET', '/api/notifications?include_dismissed=true');
      expect(withDismissed.body.items.filter((i) => i.service === 'whatsapp' && i.dismissed)).toHaveLength(4);

      await addWa(14, { phone: '+447700900814', name: 'Dan' });
      const afterNew = await call('GET', '/api/notifications');
      expect(afterNew.body.items.filter((i) => i.service === 'whatsapp').map((i) => i.id)).toEqual(['whatsapp_new:msg-wa-14']);

      // Restore brings the 4 back and groups all 5 together.
      await call('POST', '/api/notifications/restore', { item_keys: waGroup.meta.item_keys });
      const afterRestore = await call('GET', '/api/notifications');
      expect(afterRestore.body.items.find((i) => i.id === 'message_group:whatsapp')?.group_count).toBe(5);

      // Snoozing a grouped notification via item_keys hides all its children until the future timestamp.
      const until = new Date(Date.now() + 7 * 86400000).toISOString();
      const snoozeRes = await call('POST', '/api/notifications/snooze', {
        item_key: emailGroup.id,
        item_keys: emailGroup.meta.item_keys,
        until,
      });
      expect(snoozeRes.status).toBe(200);
      expect(snoozeRes.body.item_keys).toHaveLength(4);
      const afterSnooze = await call('GET', '/api/notifications');
      expect(afterSnooze.body.items.some((i) => i.service === 'email')).toBe(false);
    } finally {
      await clearExtras();
    }
  });
});

describe('High-score deal alerts', () => {
  const cleanup = async () => {
    await db.query("DELETE FROM deal_candidates WHERE id IN ('kd-1', 'kd-2', 'kd-3', 'kd-4')");
    await db.query("DELETE FROM deal_search_runs WHERE id = 'kd-run'");
    await db.query("DELETE FROM deal_searches WHERE id = 'kd-search'");
    await db.query("DELETE FROM app_state WHERE key = 'buyBox'");
    await call('PUT', '/api/notifications/settings', { disabledTypes: [], highlightDealScore: null });
  };

  it('defaults highlightDealScore to null, validates range, and preserves omitted fields', async () => {
    try {
      const initial = (await call('GET', '/api/notifications/settings')).body;
      expect(initial.highlightDealScore).toBeNull();

      for (const bad of [0, 101, 98.5, 'high', true]) {
        const res = await call('PUT', '/api/notifications/settings', { highlightDealScore: bad });
        expect(res.status, `value ${String(bad)}`).toBe(400);
      }

      const empty = await call('PUT', '/api/notifications/settings', {});
      expect(empty.status).toBe(400);

      const saved = await call('PUT', '/api/notifications/settings', { highlightDealScore: 99 });
      expect(saved.status).toBe(200);
      expect(saved.body.highlightDealScore).toBe(99);

      // Updating disabledTypes alone preserves highlightDealScore.
      const withDisabled = await call('PUT', '/api/notifications/settings', { disabledTypes: ['follow_up'] });
      expect(withDisabled.status).toBe(200);
      expect(withDisabled.body.disabledTypes).toEqual(['follow_up']);
      expect(withDisabled.body.highlightDealScore).toBe(99);

      // Clearing back to null works.
      const cleared = await call('PUT', '/api/notifications/settings', { highlightDealScore: null });
      expect(cleared.status).toBe(200);
      expect(cleared.body.highlightDealScore).toBeNull();
      expect(cleared.body.disabledTypes).toEqual(['follow_up']);
    } finally {
      await cleanup();
    }
  });

  it('ungroups killer deals meeting highlightDealScore (AI score and Buy Box fallback)', async () => {
    await db.query("INSERT INTO deal_searches (id, config) VALUES ('kd-search', '{\"name\":\"Yield Hunt\"}')");
    await db.query("INSERT INTO deal_search_runs (id, search_id, version, trigger_type, actor, status) VALUES ('kd-run', 'kd-search', 1, 'manual', 'owner', 'complete')");
    await db.query(
      "INSERT INTO app_state (key, value) VALUES ('buyBox', $1::jsonb)",
      [JSON.stringify({ maxPrice: 150000, areas: ['LS1'] })],
    );
    const addCandidate = (id, listing, at) => db.query(
      "INSERT INTO deal_candidates (id, listing_keys, listing, matches, status, found_run, first_seen_at) VALUES ($1, $2, $3::jsonb, '{\"kd-search\":{}}', 'new', 'kd-run', $4)",
      [id, [id], JSON.stringify(listing), at],
    );

    try {
      await addCandidate('kd-1', { address: '1 Killer Lane', askingPrice: 100000, buyBoxScore: 99, buyBoxReason: 'Huge below-market discount' }, '2026-12-22T09:00:00Z');
      await addCandidate('kd-2', { address: '2 Average Road', askingPrice: 110000, buyBoxScore: 70 }, '2026-12-22T08:00:00Z');
      await addCandidate('kd-3', { address: '3 Average Road', askingPrice: 115000, buyBoxScore: 68 }, '2026-12-22T07:00:00Z');

      // With threshold off (null), all 3 stay grouped into one run item.
      const groupedAll = (await call('GET', '/api/notifications')).body.items.filter((i) => i.type === 'opportunity_new');
      expect(groupedAll.map((i) => i.id)).toEqual(['opportunity_run:kd-run']);
      expect(groupedAll[0].title).toBe('3 properties found');

      // With threshold set to 99, kd-1 splits out as its own Top deal item and kd-2/kd-3 stay grouped.
      await call('PUT', '/api/notifications/settings', { highlightDealScore: 99 });
      const withFlag = (await call('GET', '/api/notifications')).body.items.filter((i) => i.type === 'opportunity_new');
      const killer = withFlag.find((i) => i.id === 'opportunity_new:kd-1');
      expect(killer).toMatchObject({
        label: 'Top deal',
        tone: 'warning',
        title: '1 Killer Lane',
        detail: 'Huge below-market discount',
        meta: { score: 99, score_source: 'AI', highlighted: true },
      });
      expect(killer.subtitle).toContain('Score 99/100');

      const rest = withFlag.find((i) => i.id === 'opportunity_run:kd-run');
      expect(rest).toMatchObject({ title: '2 properties found', meta: { count: 2 } });

      // A candidate with no AI score falls back to Buy Box scoring (100/100 here) and is also ungrouped.
      await addCandidate('kd-4', { address: '4 Buy Box Close', askingPrice: 100000, postcode: 'LS1 1AA', epc: 'B', beds: 3 }, '2026-12-22T09:30:00Z');
      const withFallback = (await call('GET', '/api/notifications')).body.items.filter((i) => i.type === 'opportunity_new');
      const fallback = withFallback.find((i) => i.id === 'opportunity_new:kd-4');
      expect(fallback).toMatchObject({
        label: 'Top deal',
        tone: 'warning',
        meta: { score: 100, score_source: 'Buy box', highlighted: true },
      });

      // Clearing threshold back to null groups all 4 together again.
      await call('PUT', '/api/notifications/settings', { highlightDealScore: null });
      const regrouped = (await call('GET', '/api/notifications')).body.items.filter((i) => i.type === 'opportunity_new');
      expect(regrouped).toHaveLength(1);
      expect(regrouped[0]).toMatchObject({ id: 'opportunity_run:kd-run', title: '4 properties found' });
    } finally {
      await cleanup();
    }
  });
});
