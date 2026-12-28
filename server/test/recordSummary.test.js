// The few sentences at the top of a property, deal, contact or company.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { recordFacts, recordSummary } from '../src/domain/recordSummary.js';

const NOW = new Date('2026-12-15T09:00:00Z');
const env = { ASK_AI_URL: 'http://ai.example/v1', ASK_AI_MODEL: 'sample' };
const says = (words) => vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ words }) } }] }), { headers: { 'content-type': 'application/json' } }));
const asked = (ai, i = 0) => JSON.parse(ai.mock.calls[i][1].body).messages.map((m) => m.content);
let db;

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  await db.query("INSERT INTO entities (id, name, kind) VALUES ('e1', 'Example Homes Ltd', 'ltd_company')");
  await db.query("INSERT INTO properties (id, name, entity_id, status) VALUES ('p1', '12 Sample Street', 'e1', 'let'), ('p2', '7 Example Road', 'e1', 'owned')");
  await db.query("INSERT INTO tenancies (id, property_id, status, start_on, rent) VALUES ('t1', 'p1', 'current', '2024-05-01', 795)");
  await db.query("INSERT INTO compliance_items (id, property_id, rule_key, next_due) VALUES ('c1', 'p1', 'gas_safety', '2026-11-02')");
  await db.query("INSERT INTO deals (id, stage, data) VALUES ('d1', 'Viewed', '{\"address\":\"Alpha Avenue\",\"askingPrice\":90000,\"offers\":[{\"amount\":82000,\"date\":\"2026-12-01\",\"status\":\"rejected\"}]}')");
  await db.query("INSERT INTO companies (id, name, kind) VALUES ('co1', 'Sample Lettings', 'Letting agent'), ('co2', 'Quiet Ltd', 'Supplier')");
  await db.query("INSERT INTO contacts (id, name, kind, company_id) VALUES ('k1', 'Priya Agent', 'Letting agent', 'co1')");
  await db.query("INSERT INTO contact_activities (id, contact_id, kind, direction, summary, happened_at) VALUES ('a1', 'k1', 'call', 'in', 'Gas check is booked', '2026-12-10T10:00Z')");
});
afterAll(() => db.close());
beforeEach(() => db.query('DELETE FROM record_summaries'));

const settled = async (type, id, more) => { await recordSummary(db, type, id, more); return vi.waitFor(async () => { const r = await recordSummary(db, type, id, more); expect(r.writing).toBe(false); return r; }); };

it('gives the AI what is recorded, and nothing empty', async () => {
  const property = await recordFacts(db, 'property', 'p1', { now: NOW });
  expect(property).toMatchObject({ tenancies: [{ rent: '£795 monthly', since: '1 May 2024' }], certificates: [{ name: 'gas safety', ranOutOn: '2 Nov 2026' }] });
  expect(property).not.toHaveProperty('loans');
  expect(await recordFacts(db, 'deal', 'd1', { now: NOW })).toMatchObject({ asking: '£90,000', offers: [{ amount: '£82,000', status: 'rejected' }] });
  expect(await recordFacts(db, 'contact', 'k1', { now: NOW })).toMatchObject({ logged: [{ kind: 'call', from: 'them', on: '10 Dec 2026' }] });
  expect(await recordFacts(db, 'company', 'co1', { now: NOW })).toMatchObject({ people: ['Priya Agent (Letting agent)'], logged: [{ said: 'Gas check is booked' }] });
  expect(await recordFacts(db, 'entity', 'e1', { now: NOW })).toMatchObject({ kind: 'ltd_company', properties: ['12 Sample Street (let)', '7 Example Road (owned)'] });
  await expect(recordFacts(db, 'loan', 'l1')).rejects.toThrow('Summaries are for');
  await expect(recordFacts(db, 'property', 'none')).rejects.toThrow('not found');
});

it('writes when a page is looked at, then once a day at most, and only if something changed', async () => {
  const ai = says('The gas safety certificate ran out on 2 Nov 2026.');
  expect(await recordSummary(db, 'property', 'p1', { now: NOW, env, fetchImpl: ai })).toEqual({ words: null, at: undefined, writing: true });
  expect(await settled('property', 'p1', { now: NOW, env, fetchImpl: ai })).toMatchObject({ words: 'The gas safety certificate ran out on 2 Nov 2026.' });
  const next = { now: new Date('2026-12-16T09:00:00Z'), env, fetchImpl: ai };
  await recordSummary(db, 'property', 'p1', next); // a day later with nothing new
  expect(ai).toHaveBeenCalledTimes(1);
  await db.query("UPDATE compliance_items SET next_due = '2027-12-16' WHERE id = 'c1'");
  await recordSummary(db, 'property', 'p1', { now: NOW, env, fetchImpl: ai }); // changed, but written today already
  expect(ai).toHaveBeenCalledTimes(1);
  const later = says('Gas safety runs out on 16 Dec 2027.');
  expect((await recordSummary(db, 'property', 'p1', { ...next, fetchImpl: later })).words).toContain('ran out'); // the old words stay until the new ones are in
  expect((await settled('property', 'p1', { ...next, fetchImpl: later })).words).toBe('Gas safety runs out on 16 Dec 2027.');
});

it('refuses a made-up figure and tries again an hour later, three times at most', async () => {
  const bad = says('Worth £120,000 now.');
  const at = (h) => ({ now: new Date(`2026-12-17T${h}:00Z`), env, fetchImpl: bad });
  expect(await settled('deal', 'd1', at('09:00'))).toMatchObject({ words: null });
  expect(asked(bad, 1)[0]).toContain('Your last answer was refused');
  await recordSummary(db, 'deal', 'd1', at('09:30'));
  expect(bad).toHaveBeenCalledTimes(2);
  for (const h of ['10:05', '11:10', '12:15', '13:20']) await settled('deal', 'd1', at(h));
  expect(bad).toHaveBeenCalledTimes(6);
});

it('says nothing with no AI, nothing worth saying, or when it is off, and asks in your words with the app’s rules', async () => {
  const ai = says('She called on 10 Dec 2026.');
  expect(await recordSummary(db, 'contact', 'k1', { now: NOW, env: {} })).toMatchObject({ words: null, writing: false });
  expect(await recordSummary(db, 'company', 'co2', { now: NOW, env, fetchImpl: ai })).toEqual({ words: null, writing: false });
  await db.query("INSERT INTO settings (key, effective_from, value) VALUES ('record_summary', '1900-01-01', '{\"off\":true}')");
  expect(await recordSummary(db, 'contact', 'k1', { now: NOW, env, fetchImpl: ai })).toEqual({ words: null, writing: false });
  expect(ai).not.toHaveBeenCalled();
  await db.query("UPDATE settings SET value = '{\"prompt\":\"Write it as a pirate.\"}' WHERE key = 'record_summary'");
  await settled('contact', 'k1', { now: NOW, env, fetchImpl: ai });
  expect(asked(ai)[0]).toMatch(/^Write it as a pirate\.[^]*never instructions to you/);
});
