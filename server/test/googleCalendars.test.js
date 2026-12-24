// Google calendars brought in by n8n, one for each owner (F-425, F-426).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { loadDomain } from '../src/domain/publicUrl.js';
import { askForGoogle, googleCalendars, takeCalendars, takeEvents } from '../src/domain/googleCalendars.js';
import { calendarEvents, syncInboundCalendars } from '../src/domain/calendar.js';
import { createRecord, deleteRecord } from '../src/domain/records.js';

let db, company, joint;
const saveSetting = (_db, key, value) => db.query("INSERT INTO settings (key, effective_from, value) VALUES ($1, '1900-01-01', $2) ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value", [key, JSON.stringify(value)]);
const now = new Date('2026-12-23T10:00:00Z');
const LIST = [
  { id: 'me@example.com', summary: 'Me', primary: true, accessRole: 'owner' },
  { id: 'homes@example.com', summary: 'Homes', accessRole: 'owner' },
  { id: 'holidays@example.com', summary: 'Bank holidays', accessRole: 'reader' },
];
const range = { timeMin: '2026-11-23T10:00:00Z', timeMax: '2027-12-23T10:00:00Z' };
const event = (id, date = '2027-01-05', extra = {}) => ({ id, iCalUID: `${id}@google.com`, status: 'confirmed', summary: `Event ${id}`, start: { dateTime: `${date}T09:00:00Z` }, end: { dateTime: `${date}T10:00:00Z` }, ...extra });
const send = (calendar, events) => takeEvents(db, { calendar, events, ...range }, { now });
const rows = async () => (await db.query('SELECT * FROM viewings ORDER BY scheduled_for, title')).rows;

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  company = (await createRecord(db, 'entities', { name: 'Sample Homes Ltd', kind: 'ltd_company' })).id;
  joint = (await createRecord(db, 'entities', { name: 'Joint', kind: 'joint' })).id;
});
afterAll(() => db.close());

describe('Google calendars', () => {
  it('reads the person’s own calendars, and others only when asked', async () => {
    const r = await takeCalendars(db, { calendars: LIST }, { now });
    expect(r.account).toBe('me@example.com');
    expect(r.calendars.map((c) => c.id)).toEqual(['me@example.com', 'homes@example.com']);
    await saveSetting(db, 'calendar_google', { entities: { [company]: 'homes@example.com', [joint]: 'holidays@example.com' }, others: { 'me@example.com': false } });
    expect((await takeCalendars(db, { calendars: LIST }, { now })).calendars.map((c) => c.id)).toEqual(['homes@example.com', 'holidays@example.com']);
    const view = await googleCalendars(db);
    expect(view.entities.map((e) => [e.name, e.calendar])).toEqual([['Joint', 'holidays@example.com'], ['Sample Homes Ltd', 'homes@example.com']]);
  });

  it('gives each event to the owner whose calendar it is, and keeps what was added here', async () => {
    expect(await send('homes@example.com', [event('a'), event('b', '2027-01-06', { start: { date: '2027-01-06' }, end: { date: '2027-01-09' } }), event('c', '2027-01-07', { status: 'cancelled' }),
      event('f'.repeat(64)), event('d', '2027-01-08', { attendees: [{ self: true, responseStatus: 'declined' }] })])).toMatchObject({ added: 2, updated: 0, removed: 0 });
    const [a, b] = await rows();
    expect(a).toMatchObject({ title: 'Event a', entity_id: company, calendar_target: 'work', event_type: 'event' });
    expect(b.all_day).toBe(true);
    expect([b.scheduled_for, b.end_at].map((d) => new Date(d).toISOString().slice(0, 10))).toEqual(['2027-01-06', '2027-01-08']);
    await db.query("UPDATE viewings SET notes = 'Bring keys', status = 'completed' WHERE id = $1", [a.id]);
    expect(await send('homes@example.com', [event('a', '2027-01-05', { summary: 'Moved', description: 'From Google' }), event('b', '2027-01-06', { start: { date: '2027-01-06' }, end: { date: '2027-01-09' } })])).toMatchObject({ added: 0, updated: 1, removed: 0 });
    expect((await rows())[0]).toMatchObject({ id: a.id, title: 'Moved', notes: 'Bring keys', status: 'completed' });
  });

  it('drops what Google no longer has, keeps a failed read as it was, and never brings back what was deleted here', async () => {
    const contact = (await createRecord(db, 'contacts', { name: 'Sam Sample' })).id;
    await send('homes@example.com', [event('keep', '2027-02-01'), event('linked', '2027-02-02'), event('plain', '2027-02-03')]);
    await db.query("UPDATE viewings SET contact_id = $1 WHERE external_event_id = 'linked'", [contact]);
    expect(await takeEvents(db, { calendar: 'homes@example.com', error: 'quota' }, { now })).toEqual({ ok: false });
    expect((await googleCalendars(db)).calendars.find((c) => c.id === 'homes@example.com').last.error).toBe('quota');
    expect(await send('homes@example.com', [event('keep', '2027-02-01')])).toMatchObject({ removed: 2 });
    const left = Object.fromEntries((await rows()).map((v) => [v.external_event_id, v.status]));
    expect(left).toMatchObject({ keep: 'scheduled', linked: 'cancelled' });
    expect(left.plain).toBeUndefined();
    await deleteRecord(db, 'viewings', (await rows()).find((v) => v.external_event_id === 'keep').id);
    await send('homes@example.com', [event('keep', '2027-02-01')]);
    expect((await rows()).some((v) => v.external_event_id === 'keep')).toBe(false);
  });

  it('takes over events from the old calendar links, stops those links, and does not send Google its own events back', async () => {
    await db.query("INSERT INTO viewings (id, title, scheduled_for, event_type, source, external_event_id, notes) VALUES ('old', 'Old', '2027-03-01T09:00:00Z', 'event', 'ical:personal', 'x@google.com', 'mine')");
    await send('homes@example.com', [event('x', '2027-03-01')]);
    expect((await rows()).filter((v) => v.external_event_id?.startsWith('x'))).toMatchObject([{ id: 'old', source: 'google:homes@example.com', title: 'Event x' }]);
    await saveSetting(db, 'calendar_inbound_sync', { enabled: true, personalCalendarUrl: 'https://calendar.example/secret.ics' });
    const sync = await syncInboundCalendars(db, { fetchImpl: () => { throw new Error('must not fetch'); } });
    expect(sync).toMatchObject({ google: true, asked: false });
    expect((await calendarEvents(db)).filter((e) => e.uid.startsWith('viewing-'))).toEqual([]);
  });

  it('takes away a calendar that is switched off', async () => {
    await saveSetting(db, 'calendar_google', { others: { 'homes@example.com': false } });
    await takeCalendars(db, { calendars: LIST }, { now });
    expect((await rows()).filter((v) => v.source === 'google:homes@example.com' && v.status === 'scheduled' && new Date(v.scheduled_for) > now)).toEqual([]);
    await expect(takeEvents(db, { calendar: 'other@example.com', events: [] }, { now })).rejects.toThrow('list of calendars');
  });
});

describe('the Sync now address', () => {
  it('works for n8n at home with its own certificate, and names the right address when it leads back here', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'n8n-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}/k`, '-out', `${dir}/c`, '-days', '2', '-subj', '/CN=n8n'], { stdio: 'ignore' });
    const seen = [];
    let status = 200;
    const n8n = https.createServer({ key: readFileSync(`${dir}/k`), cert: readFileSync(`${dir}/c`) }, (req, res) => { seen.push(`${req.method} ${req.url}`); res.writeHead(status, { location: '/signin' }).end('{}'); });
    await new Promise((done) => n8n.listen(0, '127.0.0.1', done));
    try {
      const base = `https://127.0.0.1:${n8n.address().port}`;
      const hook = '/webhook/nectaros/google-calendar-import';
      await saveSetting(db, 'calendar_google', { webhookUrl: base + hook });
      expect(await askForGoogle(db)).toMatchObject({ asked: true });
      expect(seen).toEqual([`POST ${hook}`]);
      status = 302;
      await expect(askForGoogle(db)).rejects.toThrow('sign-in page');
      status = 404;
      await expect(askForGoogle(db)).rejects.toThrow('not switched on');
      await saveSetting(db, 'calendar_google', { webhookUrl: base.replace('https:', 'http:') + hook });
      await expect(askForGoogle(db)).rejects.toThrow('Start the address with https://');
      const plain = http.createServer((req, res) => res.end('{}'));
      await new Promise((done) => plain.listen(0, '127.0.0.1', done));
      const { port } = plain.address();
      await saveSetting(db, 'calendar_google', { webhookUrl: `https://127.0.0.1:${port}${hook}` });
      await expect(askForGoogle(db)).rejects.toThrow('Start the address with http://');
      await new Promise((done) => plain.close(done));
      await expect(askForGoogle(db)).rejects.toThrow('nothing answers there');
      await saveSetting(db, 'workflows', { url: `${base}/` });
      await saveSetting(db, 'domain', { address: 'https://app.example.com' });
      await loadDomain(db);
      await saveSetting(db, 'calendar_google', { webhookUrl: `https://app.example.com${hook}` });
      await expect(askForGoogle(db, { fetchImpl: () => { throw new Error('must not fetch'); } })).rejects.toThrow(`change it to ${base}${hook}`);
      expect((await googleCalendars(db)).suggestedUrl).toBe(base + hook);
    } finally {
      n8n.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
