// The daily brief and phone alerts: fixed ranking, what a person said about it, and who gets what.
import { createECDH, randomBytes } from 'node:crypto';
import ece from 'http_ece';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMemory, migrate } from '../src/db.js';
import { FULL_ACCESS } from '../src/domain/access.js';
import { portfolioAdvice } from '../src/domain/advice.js';
import { createApproval } from '../src/domain/approvals.js';
import { answerItem, answerProject, briefConfig, buildBrief, learned, pickTop, scoreItem, takeBack } from '../src/domain/brief.js';
import { addDevice, editDevice, isQuiet, listDevices, removeDevice, runAlerts, testDevice, ukTime } from '../src/domain/push.js';
import { createRecord, listRecords, restoreRecord, deleteRecord, purgeArchived, updateRecord } from '../src/domain/records.js';
import { latestSettings } from '../src/domain/settings.js';

const NOW = new Date('2026-06-15T09:00:00Z'); // 10:00 in the UK
const at = (time, day = '2026-06-15') => new Date(`${day}T${time}:00+01:00`);
const inDays = (n) => new Date(NOW.getTime() + n * 86400000).toISOString().slice(0, 10);
const me = { access: FULL_ACCESS, user: null, actor: 'owner' };

let db, add, co, other, house;
beforeEach(async () => {
  db = await connectMemory();
  await migrate(db);
  add = (resource, row) => createRecord(db, resource, row);
  co = await add('entities', { name: 'Sample Homes Ltd', kind: 'ltd_company' });
  other = await add('entities', { name: 'Sample Personal', kind: 'sole' });
  house = await add('properties', { name: '12 Sample Street', entity_id: co.id, status: 'let' });
  await db.query("UPDATE compliance_items SET status = 'not_needed'");
});
const cert = (rule, next_due, status = 'valid', property = house) => db.query('INSERT INTO compliance_items (id, property_id, rule_key, next_due, status) VALUES ($1, $2, $3, $4, $5)', [`${property.id}-${rule}`, property.id, rule, next_due, status]);
const email = (id, level, subject = `Subject ${id}`) => db.query(
  `INSERT INTO emails (id, message_id, direction, from_address, to_addresses, subject, received_at, needs_attention, attention_level, attention_reason, status)
   VALUES ($1, $1, 'in', 'sam@example.test', '{me@example.test}', $2, $3, true, $4, 'The boiler has failed', 'new')`, [id, subject, NOW.toISOString(), level]);
const brief = (opts = {}) => buildBrief(db, { ...me, now: NOW, ...opts });

describe('daily brief', () => {
  it('keeps only urgent and high tasks in Today priorities and recommends reconciliation on rent day', async () => {
    const project = await add('projects', { name:'Repair', entity_id:co.id, property_id:house.id });
    for(const priority of ['normal','high']) await add('tasks',{project_id:project.id,name:priority,priority,due_on:inDays(0)});
    await add('tenancies',{property_id:house.id,status:'periodic',rent:750,rent_due_day:15,start_on:inDays(-80)});
    const b=await brief({priorities:true});
    expect(b.items.filter(i=>i.kind==='task').map(i=>i.title)).toEqual(['high']);
    expect(b.items.some(i=>i.key.startsWith('rent-review:'))).toBe(true);
    const tomorrow=await brief({priorities:true,now:at('09:00',inDays(1))});
    expect(tomorrow.items.some(i=>i.key.startsWith('rent-review:'))).toBe(false);
  });

  it('scopes Works on and preserves archived contacts until restored', async () => {
    const c=await add('contacts',{name:'Pat',kind:'Tenant'});
    await db.query("INSERT INTO record_links (id,contact_id,record_type,record_id,role) VALUES ('l',$1,'property',$2,'Tenant')",[c.id,house.id]);
    const list=access=>listRecords(db,'contacts',{works_on:'true'},{access});
    expect((await list(FULL_ACCESS))[0].works_on).toBe(house.name);
    expect((await list({...FULL_ACCESS,isOwner:false,read:new Set([other.id])}))[0].works_on).toBeFalsy();
    await deleteRecord(db,'contacts',c.id,{keep:true});
    expect(await list(FULL_ACCESS)).toHaveLength(0);
    await expect(updateRecord(db,'contacts',c.id,{name:'Other'})).rejects.toThrow(/Restore/);
    await purgeArchived(db,{now:new Date('2040-01-01')});
    await restoreRecord(db,'contacts',c.id);
    expect((await list(FULL_ACCESS))[0].keep_archived).toBe(false);
  });

  it('puts legal, late and expensive things first, and says why', async () => {
    await cert('gas_safety', inDays(-12));
    await cert('eicr', null, 'missing');
    const project = await add('projects', { name: 'Sample repair', entity_id: co.id, property_id: house.id });
    for (let i = 0; i < 4; i++) await add('tasks', { project_id: project.id, name: `Task ${i}`, due_on: inDays(-i) });
    await add('insurance', { property_id: house.id, entity_id: co.id, insurer: 'Sample Cover', renews_on: inDays(2) });
    await email('e1', 'urgent');
    const b = await brief();
    expect(b.items).toHaveLength(5);
    expect(b.items[0]).toMatchObject({ kind: 'compliance', legal: true, urgent: true, due_on: inDays(-12), action: { href: `#/property/${house.id}/compliance` } });
    expect(b.items[0].title).toBe('EICR and gas safety certificate · 12 Sample Street');
    expect(b.items[0].why).toBe('Legal check. 1 with no certificate recorded. Gas safety certificate: 12 days overdue.');
    expect(b.items.map((i) => i.kind).slice(0, 3)).toEqual(['compliance', 'email_urgent', 'insurance']);
    expect(b.items.some((i) => i.kind === 'email_urgent' && i.urgent)).toBe(true);
    // Four late tasks don't fill the list: two show.
    expect(b.items.filter((i) => i.kind === 'task')).toHaveLength(2);
    expect(b.total).toBeGreaterThan(5);
    for (const i of b.items) { expect(i.why).toBeTruthy(); expect(i.action.href).toMatch(/^#\//); }
    expect(new Set(b.all.map((i) => i.key)).size).toBe(b.all.length);
  });

  it('puts a whole project off with one of its tasks, and back again (F-584)', async () => {
    const project = await add('projects', { name: 'Sample repair', entity_id: co.id, property_id: house.id });
    const task = (name, more) => add('tasks', { project_id: project.id, name, due_on: inDays(-1), ...more });
    const parent = await task('Parent');
    const child = await task('Child', { parent_id: parent.id });
    await task('Finished', { done_at: NOW.toISOString() });
    const elsewhere = await add('projects', { name: 'Another', entity_id: co.id });
    await add('tasks', { project_id: elsewhere.id, name: 'Unrelated', due_on: inDays(-1) });
    const tasks = async () => (await brief()).all.filter((i) => i.kind === 'task').map((i) => i.title).sort();
    const said = await answerItem(db, { key: `task_due:${child.id}`, choice: 'month' }, { ...me, now: NOW });
    expect(said.project).toEqual({ id: project.id, name: 'Sample repair', tasks: 1 });
    expect(await tasks()).toEqual(['Parent', 'Unrelated']);
    expect(await answerProject(db, said.id, me)).toMatchObject({ whole: 2, until: said.until });
    expect(await tasks()).toEqual(['Unrelated']);
    await takeBack(db, { id: said.id, project: true }, me);
    expect(await tasks()).toEqual(['Child', 'Parent', 'Unrelated']);
    // Nothing else to ask about: one open task, or an answer that isn't "later".
    const alone = (await brief()).all.find((i) => i.title === 'Unrelated');
    expect((await answerItem(db, { key: alone.key, choice: 'week' }, { ...me, now: NOW })).project).toBeNull();
    expect((await answerItem(db, { key: `task_due:${child.id}`, choice: 'ignore' }, { ...me, now: NOW })).project).toBeNull();
  });

  it('scores the same way every time', async () => {
    const points = (await latestSettings(db)).daily_brief.points;
    const s = (item, lessons) => scoreItem(item, { points, day: '2026-06-15', lessons });
    expect(s({ kind: 'compliance', due_on: '2026-06-14' })).toBe(70);
    expect(s({ kind: 'compliance', missing: true, due_on: null })).toBe(70);
    expect(s({ kind: 'loan', due_on: '2026-06-18' })).toBe(45);
    expect(s({ kind: 'loan', due_on: '2026-09-18' })).toBe(25);
    expect(s({ kind: 'payment_missing', due_on: '2026-06-01', money: 1200 })).toBe(70);
    // Not useful lowers a kind, up to a point, and never a legal one.
    expect(s({ kind: 'agent_watch' }, { agent_watch: 1 })).toBe(7);
    expect(s({ kind: 'agent_watch' }, { agent_watch: 9 })).toBe(-9);
    expect(s({ kind: 'deposit' }, { deposit: 9 })).toBe(45);
  });

  it('fills spare places with more of a kind, and never holds back legal ones', () => {
    const items = (kind, n) => Array.from({ length: n }, (_, i) => ({ kind, key: `${kind}${i}` }));
    expect(pickTop(items('task', 6), 5)).toHaveLength(5);
    expect(pickTop([...items('task', 6), ...items('scan', 1)], 3).map((i) => i.kind)).toEqual(['task', 'task', 'scan']);
    expect(pickTop([...items('compliance', 4), ...items('scan', 1)], 4).map((i) => i.kind)).toEqual(Array(4).fill('compliance'));
  });

  it('notices what is not recorded', async () => {
    await add('loans', { property_id: house.id, entity_id: co.id, lender: 'Sample Bank', balance: 90000 });
    const i = (await brief()).all.find((x) => x.kind === 'details');
    expect(i.title).toBe('Details missing · 12 Sample Street');
    expect(i.why).toMatch(/an insurance policy, the date the mortgage deal ends/);
    expect(i.parts).not.toContain('the rent');
    expect(i.action.href).toBe(`#/property/${house.id}/insurance`);
    expect(i.urgent).toBe(false);
  });

  it('does not ask for rent between tenancies, even if the property still says let', async () => {
    await db.query('UPDATE properties SET purchase_price = 120000 WHERE id = $1', [house.id]);
    await add('insurance', { property_id: house.id, entity_id: co.id, insurer: 'Example', renews_on: inDays(180) });
    await add('tenancies', { property_id: house.id, start_on: '2024-01-01', status: 'ended', rent: 1400 });
    await add('tenancies', { property_id: house.id, start_on: inDays(10), status: 'upcoming' });
    const result = await brief({ propertyId: house.id });
    expect(result.all.filter(x => x.kind === 'details')).toEqual([]);
    const [forecast] = await portfolioAdvice(db, { on: result.day });
    expect(forecast.pick).toBeNull();
    expect(forecast.missing).toContain('the rent (add the tenancy)');
  });

  it('points to the tenancy when live rent is blank and clears it once recorded, before any payment', async () => {
    await db.query('UPDATE properties SET purchase_price = 120000 WHERE id = $1', [house.id]);
    await add('insurance', { property_id: house.id, entity_id: co.id, insurer: 'Example', renews_on: inDays(180) });
    const tenancy = await add('tenancies', { property_id: house.id, status: 'periodic', start_on: inDays(-30) });
    const details = async () => (await brief()).all.find(x => x.kind === 'details');
    const gap = await details();
    expect(gap.why).toContain('the rent on the current tenancy');
    expect(gap.parts).toEqual(['the rent']);
    expect(gap.action.href).toBe(`#/property/${house.id}/tenancy`);
    await db.query('UPDATE tenancies SET rent = 1400 WHERE id = $1', [tenancy.id]);
    expect(await details()).toBeUndefined();
  });

  it('keeps other reminders but skips rent for a void, an expired tenancy or explicit zero rent', async () => {
    await db.query("UPDATE properties SET status = 'void' WHERE id = $1", [house.id]);
    await add('tenancies', { property_id: house.id, status: 'current', start_on: inDays(-30) });
    const expired = await add('properties', { name: 'Expired', entity_id: co.id, status: 'let' });
    await add('tenancies', { property_id: expired.id, status: 'current', ended_on: inDays(-1) });
    const free = await add('properties', { name: 'Rent free', entity_id: co.id, status: 'let' });
    await add('tenancies', { property_id: free.id, status: 'current', rent: 0 });
    const gaps = (await brief()).all.filter(x => x.kind === 'details');
    expect(gaps).toHaveLength(3);
    for (const gap of gaps) {
      expect(gap.why).toContain('an insurance policy');
      expect(gap.why).not.toContain('the rent');
    }
  });

  it('puts things off, learns what is not useful, and takes both back', async () => {
    await email('e1', 'normal');
    await email('e2', 'normal');
    const score = async (id) => (await brief()).all.find((i) => i.key === `email:${id}`)?.score;
    const before = await score('e2');
    const a = await answerItem(db, { key: 'email:e1', choice: 'not_useful' }, { ...me, now: NOW });
    expect(await score('e1')).toBeUndefined();
    expect(await score('e2')).toBe(before - 8);
    expect(await learned(db, { ...me, now: NOW })).toEqual([{ kind: 'email', count: 1, label: 'Emails' }]);
    // Someone else's list is their own.
    const user = { id: 'u2', email: 'second@example.test' };
    expect((await brief({ user })).all.some((i) => i.key === 'email:e1')).toBe(true);
    await expect(takeBack(db, { id: a.id }, { access: FULL_ACCESS, user })).rejects.toThrow('Nothing to undo');
    await takeBack(db, { id: a.id }, me);
    expect(await score('e2')).toBe(before);

    const later = await answerItem(db, { key: 'email:e2', choice: 'week' }, { ...me, now: NOW });
    expect(later.until).toBe(inDays(7));
    expect(await score('e2')).toBeUndefined();
    expect((await brief({ now: new Date(NOW.getTime() + 7 * 86400000) })).all.some((i) => i.key === 'email:e2')).toBe(true);
    expect((await db.query("SELECT action FROM audit_log WHERE record_type = 'brief' ORDER BY id")).rows.map((r) => r.action)).toEqual(['not_useful', 'restore', 'put_off']);
  });

  it('reminds next week, month or year, and says when a legal deadline comes first (F-481)', async () => {
    await cert('gas_safety', inDays(2));
    const key = `compliance:${house.id}:gas_safety`;
    await expect(answerItem(db, { key, choice: 'not_useful' }, { ...me, now: NOW })).rejects.toThrow('legal deadline');
    expect(await answerItem(db, { key, choice: 'week' }, { ...me, now: NOW })).toMatchObject({ until: inDays(7), deadline: inDays(2) });
    const on = (iso) => ({ ...me, now: new Date(`${iso}T09:00:00Z`) });
    await db.query('DELETE FROM brief_feedback');
    expect((await answerItem(db, { key, choice: 'month' }, on('2027-01-31'))).until).toBe('2027-02-28');
    await db.query('DELETE FROM brief_feedback');
    expect((await answerItem(db, { key, choice: 'year' }, on('2027-03-10'))).until).toBe('2028-03-10');
    await expect(answerItem(db, { key: 'made:up', choice: 'week' }, { ...me, now: NOW })).rejects.toThrow('no longer');
    for (const choice of ['delete', 'later', 'constructor']) await expect(answerItem(db, { key, choice }, { ...me, now: NOW })).rejects.toThrow();
  });

  it('keeps an ignored item away until there is more to it', async () => {
    const shown = async (now = NOW) => (await brief({ now })).all.filter((i) => i.kind === 'compliance').map((i) => i.key);
    await cert('gas_safety', inDays(2));
    await cert('eicr', inDays(3));
    const [both] = await shown();
    expect(both).toContain('+');
    const { id } = await answerItem(db, { key: both, choice: 'ignore' }, { ...me, now: NOW });
    expect(await shown()).toEqual([]);
    expect(await shown(new Date(NOW.getTime() + 86400000))).toEqual([]);
    // One of the two is dealt with: fewer than before, so still quiet.
    await db.query("UPDATE compliance_items SET next_due = $1 WHERE rule_key = 'eicr'", [inDays(900)]);
    expect(await shown()).toEqual([]);
    // It is due again on a new date, which is something new.
    await db.query("UPDATE compliance_items SET next_due = $1 WHERE rule_key = 'eicr'", [inDays(4)]);
    expect((await shown()).length).toBe(1);
    await takeBack(db, { id }, me);
  });

  it('shows a member only what they can read, and nothing from the inbox', async () => {
    await cert('gas_safety', inDays(-1));
    await email('e1', 'urgent');
    await createApproval(db, { kind: 'other', title: 'Sample decision' });
    const member = (id) => ({ access: { isOwner: false, actor: 'm', userId: 'm', read: new Set([id]), write: new Set() }, user: { id: 'm' } });
    const theirs = await brief(member(co.id));
    expect(theirs.all.map((i) => i.kind)).toEqual(['compliance']);
    expect(theirs.decisions).toEqual([]);
    expect((await brief(member(other.id))).all).toEqual([]);
    expect((await brief({ entityId: other.id })).all.some((i) => i.kind === 'compliance')).toBe(false);
  });

  it('puts unusable settings right', () => {
    expect(briefConfig({ daily_brief: { items: 900, briefAt: '7am', quietTo: '25:00' } })).toMatchObject({ items: 10, briefAt: '07:30', quietTo: '07:30', urgentDays: 3 });
  });
});

// ------------------------------------------------------------------ phone alerts

/** A stand-in phone: real keys, so what the server sends can be decrypted and read. */
function phone(name = 'phone-1', host = 'web.push.apple.com') {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const endpoint = `https://${host}/${name}`;
  return {
    endpoint, body: { subscription: { endpoint, keys: { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') } }, label: name },
    read: (buf) => JSON.parse(ece.decrypt(buf, { version: 'aes128gcm', privateKey: ecdh, authSecret: auth.toString('base64url') }).toString()),
  };
}
function service() {
  const calls = [];
  const s = { calls, status: 201, fetchImpl: async (url, o) => { calls.push({ url, ...o }); if (s.status === 0) throw new Error('offline'); return { ok: s.status < 300, status: s.status }; } };
  return s;
}

describe('phone alerts', () => {
  let p, s;
  const warnings = [];
  const run = (now) => runAlerts(db, { now, fetchImpl: s.fetchImpl, log: { warn: (x) => warnings.push(x) } });
  const messages = () => s.calls.splice(0).map((c) => p.read(c.body));
  beforeEach(async () => { p = phone(); s = service(); });

  it('knows UK time and quiet hours, including past midnight', () => {
    expect(ukTime(NOW)).toBe('10:00');
    expect(ukTime(new Date('2026-12-15T09:00:00Z'))).toBe('09:00');
    const night = { quietFrom: '21:00', quietTo: '07:30' };
    expect(['20:59', '21:00', '03:00', '07:29', '07:30'].map((t) => isQuiet(t, night))).toEqual([false, true, true, true, false]);
    expect(isQuiet('13:00', { quietFrom: '12:00', quietTo: '14:00' })).toBe(true);
    expect(isQuiet('13:00', { quietFrom: '09:00', quietTo: '09:00' })).toBe(false);
  });

  it('pushes new SMS once without the sender or message and respects disabled SMS alerts', async()=>{
    await addDevice(db,p.body,me);
    await db.query('UPDATE push_devices SET created_at=$1',[at('11:00')]);
    const inbound=id=>db.query("INSERT INTO vapi_sms (id,session_id,phone,direction,body,sent_at,inbox_state) VALUES ($1,'test','+447700900000','inbound','Private text',$2,'new')",[id,at('12:00')]);
    await inbound('sms-test');
    expect((await run(at('13:00'))).sent).toBe(1);
    expect(messages()[0]).toMatchObject({title:'New SMS',href:'#/calls/sms-test',body:'Open NectarOS to read your messages.'});
    expect((await run(at('13:01'))).sent).toBe(0);
    const {saveNotificationSettings}=await import('../src/domain/notifications.js');
    await saveNotificationSettings(db,{disabledTypes:['sms_new']},me);
    await inbound('sms-another');
    expect((await run(at('13:02'))).sent).toBe(0);
  });

  it('sends an encrypted alert that gives away no names, and only once', async () => {
    const d = await addDevice(db, p.body, me);
    await cert('gas_safety', inDays(1));
    expect(await run(at('13:00'))).toEqual({ sent: 1, failed: 0 });
    expect(warnings).toEqual([]);
    const [call] = s.calls;
    expect(call).toMatchObject({ url: p.endpoint, method: 'POST', redirect: 'error' });
    expect(Buffer.from(call.body).toString('latin1')).not.toMatch(/NectarOS|Sample/);
    const claims = JSON.parse(Buffer.from(call.headers.Authorization.match(/t=([^,]+)/)[1].split('.')[1], 'base64url'));
    expect(claims).toMatchObject({ aud: 'https://web.push.apple.com', sub: 'mailto:alerts@example.com' });
    const [m] = messages();
    expect(m).toMatchObject({ title: 'Something needs you now', body: 'Certificates. Open NectarOS to see it.', href: `#/property/${house.id}/compliance` });
    expect(await run(at('13:01'))).toEqual({ sent: 0, failed: 0 });
    // Missing the date is news. Names show only when asked for.
    await editDevice(db, d.id, { details: true }, me);
    await run(at('13:00', inDays(2)));
    await run(at('13:01', inDays(2)));
    expect(messages()).toMatchObject([{ title: 'Gas safety certificate · 12 Sample Street', body: '1 day overdue. Legal check.' }]);
  });

  it('does not send what was already there when alerts were switched on', async () => {
    await email('old', 'urgent');
    await addDevice(db, p.body, me);
    await run(at('12:00'));
    expect(s.calls).toHaveLength(0);
    await email('new', 'urgent', 'Boiler');
    await createApproval(db, { kind: 'other', title: 'Sample decision' });
    await run(at('12:01'));
    expect(messages()).toMatchObject([{ title: '1 thing needs you now', body: 'Urgent emails. 1 decision waiting for you.' }]);
  });

  it('stays silent at night, then covers it in one brief', async () => {
    const d = await addDevice(db, p.body, me);
    await editDevice(db, d.id, { details: true }, me);
    await email('night', 'urgent', 'Water leak');
    await run(at('23:30', '2026-06-14'));
    await run(at('06:00'));
    expect(s.calls).toHaveLength(0);
    await run(at('07:30'));
    await run(at('07:31'));
    const sent = messages();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ href: '#/', tag: 'brief-2026-06-15' });
    expect(sent[0].body).toContain('Water leak');
    await run(at('07:32', '2026-06-16'));
    expect(messages()).toHaveLength(1);
    // A server that was off all morning doesn't send a morning brief at tea time.
    await run(at('16:00', '2026-06-17'));
    expect(s.calls).toHaveLength(0);
  });

  it('sends nothing when there is nothing to say', async () => {
    await db.query('UPDATE properties SET status = $1', ['sold']);
    await addDevice(db, p.body, me);
    expect(await run(at('07:30'))).toEqual({ sent: 0, failed: 0 });
  });

  it('follows each device’s choices', async () => {
    const d = await addDevice(db, p.body, me);
    await editDevice(db, d.id, { urgent: false, brief: false }, me);
    await email('e', 'urgent');
    await run(at('07:30'));
    await run(at('09:00'));
    expect(s.calls).toHaveLength(0);
    await createApproval(db, { kind: 'other', title: 'Sample decision' });
    await run(at('09:01'));
    expect(messages()).toMatchObject([{ title: 'A decision is waiting', body: 'Open NectarOS to approve or reject it.' }]);
  });

  it('tries again after a failure, and stops when the phone has gone', async () => {
    const d = await addDevice(db, p.body, me);
    await email('e', 'urgent');
    s.status = 0;
    expect(await run(at('12:00'))).toEqual({ sent: 0, failed: 1 });
    s.status = 500;
    expect((await run(at('12:01'))).failed).toBe(1);
    s.status = 201;
    expect((await run(at('12:02'))).sent).toBe(1);
    s.status = 410;
    await expect(testDevice(db, d.id, me, s)).rejects.toThrow('no longer accepts');
    expect((await listDevices(db, me))[0].stopped_at).toBeTruthy();
    s.calls.length = 0;
    await email('e2', 'urgent');
    await run(at('12:03'));
    expect(s.calls).toHaveLength(0);
    // Switching it on again brings the same device back.
    await addDevice(db, p.body, me);
    expect((await listDevices(db, me)).map((x) => [x.id, x.stopped_at])).toEqual([[d.id, null]]);
  });

  it('only posts to real push services', async () => {
    const at = (endpoint) => addDevice(db, { ...p.body, subscription: { ...p.body.subscription, endpoint } }, me);
    for (const bad of ['http://web.push.apple.com/x', 'https://localhost/x', 'https://192.168.1.2/x', 'https://web.push.apple.com.example.test/x', 'https://web.push.apple.com:8443/x', 'https://a@web.push.apple.com/x', 'nonsense'])
      await expect(at(bad)).rejects.toThrow();
    await expect(addDevice(db, { subscription: { endpoint: p.endpoint, keys: { p256dh: 'AAAA', auth: 'AAAA' } } }, me)).rejects.toThrow('key');
    for (const host of ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'wns2-db5p.notify.windows.com']) await addDevice(db, phone('x', host).body, me);
    expect(await listDevices(db, me)).toHaveLength(3);
    expect(JSON.stringify((await db.query("SELECT after FROM audit_log WHERE record_type = 'push_devices'")).rows)).not.toContain('https://');
  });
});

describe('who can use them', () => {
  it('keeps devices to their person, and automations out', async () => {
    const s = service();
    const app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), apiToken: 'automation-secret', fetchImpl: s.fetchImpl });
    const call = async (method, url, payload, token) => {
      const r = await app.inject({ method, url, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
      return { status: r.statusCode, body: r.json() };
    };
    try {
      // Alerts from before there were accounts belong to nobody once there are.
      await addDevice(db, phone('before').body, me);
      const owner = (await call('POST', '/api/auth/setup', { name: 'Sam', email: 'sam@example.test', password: 'a-long-password' }, 'automation-secret')).body.token;
      await call('POST', '/api/users', { name: 'Mo', email: 'mo@example.test', password: 'a-long-password', role: 'member', access: [{ entity_id: other.id, level: 'read' }] }, owner);
      const member = (await call('POST', '/api/auth/login', { email: 'mo@example.test', password: 'a-long-password' })).body.token;
      expect(member).toBeTruthy();
      for (const [method, url] of [['GET', '/api/brief'], ['GET', '/api/push']]) expect((await call(method, url)).status).toBe(401);
      for (const [method, url, body] of [['GET', '/api/push'], ['POST', '/api/push/devices', phone().body], ['POST', '/api/brief/answer', { key: 'x', choice: 'later' }], ['DELETE', '/api/brief/learned/email']])
        expect((await call(method, url, body, 'automation-secret')).status).toBe(403);
      expect((await call('GET', '/api/brief', undefined, 'automation-secret')).status).toBe(200);

      const mine = phone('owner-phone'), theirs = phone('member-phone');
      const { body: d } = await call('POST', '/api/push/devices', mine.body, owner);
      expect(d).not.toHaveProperty('subscription');
      await call('POST', '/api/push/devices', theirs.body, member);
      expect((await call('GET', '/api/push', undefined, member)).body.devices.map((x) => x.label)).toEqual(['member-phone']);
      for (const [method, suffix, body] of [['PATCH', '', { details: true }], ['DELETE', ''], ['POST', '/test']]) expect((await call(method, `/api/push/devices/${d.id}${suffix}`, body, member)).status).toBe(404);
      expect((await call('POST', `/api/push/devices/${d.id}/test`, undefined, owner)).status).toBe(200);
      expect(s.calls.map((c) => c.url)).toEqual([mine.endpoint]);

      s.calls.length = 0;
      await cert('gas_safety', inDays(-1));
      await email('e', 'urgent');
      await runAlerts(db, { now: at('12:00'), fetchImpl: s.fetchImpl });
      expect(s.calls.map((c) => c.url)).toEqual([mine.endpoint]); // the member can't read this company
      const m = (await call('GET', '/api/brief', undefined, member)).body;
      expect(m).toMatchObject({ items: [], decisions: 0 });

      // A closed account hears nothing more.
      s.calls.length = 0;
      await db.query("UPDATE users SET disabled = true WHERE email = 'sam@example.test'");
      await email('e3', 'urgent');
      await runAlerts(db, { now: at('12:05'), fetchImpl: s.fetchImpl });
      expect(s.calls).toHaveLength(0);
      const other2 = await db.query('SELECT id FROM users WHERE email = $1', ['mo@example.test']);
      await removeDevice(db, (await db.query('SELECT id FROM push_devices WHERE user_id = $1', [other2.rows[0].id])).rows[0].id, { access: { userId: other2.rows[0].id, read: new Set(), write: new Set() }, user: other2.rows[0], actor: 'mo' });
    } finally { await app.close(); }
  });
});
