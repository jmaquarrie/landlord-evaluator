// The month so far, beside the greeting on Today (F-603).
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { checkedWords, monthFacts, monthNote, noteDay, plainWords, writeMonthNote } from '../src/domain/monthSoFar.js';

const NOW = new Date('2026-12-15T09:00:00Z');
const env = { ASK_AI_URL: 'http://ai.example/v1', ASK_AI_MODEL: 'sample' };
const says = (words) => vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ words }) } }] }), { headers: { 'content-type': 'application/json' } }));
let db;

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  await db.query("INSERT INTO entities (id, name, kind) VALUES ('e1', 'Example Homes Ltd', 'ltd_company'), ('e2', 'Joint A and B', 'joint')");
  await db.query("INSERT INTO properties (id, name, entity_id) VALUES ('p1', '12 Sample Street', 'e1'), ('p2', '7 Example Road', 'e2')");
  await db.query(`INSERT INTO viewings (id, title, scheduled_for, event_type, property_id, status) VALUES
    ('v1', 'Seen', '2026-12-03T10:00Z', 'viewing', 'p1', 'completed'), ('v2', 'Off', '2026-12-04T10:00Z', 'viewing', 'p1', 'cancelled'),
    ('v3', 'To come', '2026-12-20T10:00Z', 'viewing', 'p1', 'scheduled'), ('v4', 'Last month', '2026-11-20T10:00Z', 'viewing', 'p1', 'completed'), ('v5', 'Theirs', '2026-12-05T10:00Z', 'viewing', 'p2', 'completed')`);
});
afterAll(() => db.close());

it('starts a new day at 6am in London, summer and winter', () => {
  expect(['2026-12-15T05:59:00Z', '2026-12-15T06:00:00Z', '2026-07-15T04:59:00Z', '2026-07-15T05:00:00Z'].map((t) => noteDay(new Date(t))))
    .toEqual(['2026-12-14', '2026-12-15', '2026-07-14', '2026-07-15']);
});

it('counts what has happened this month, and never mixes owners', async () => {
  expect(await monthFacts(db, { now: NOW })).toMatchObject({ month: 'December', viewings: 2, booked: false });
  expect(await monthFacts(db, { now: NOW, scopeType: 'entity', scopeId: 'e1' })).toMatchObject({ viewings: 1 });
  expect((await monthNote(db, { now: NOW, scopeType: 'property', scopeId: 'p2' })).words).toBe('Nothing is in the books for December yet. 1 viewing.');
});

it('says it plainly without AI', () => {
  const none = { month: 'December', moneyIn: '£0', costs: '£0', profit: '£0', booked: false, viewings: 0, otherEvents: 0, tasksDone: 0, recipesFinished: 0, recipesFailed: 0, newOpportunities: 0 };
  expect(plainWords(none)).toBe('Nothing recorded for December yet.');
  expect(plainWords({ ...none, booked: true, moneyIn: '£1,600', costs: '£400', profit: '£1,200', viewings: 2, tasksDone: 1, recipesFailed: 1, newOpportunities: 3 }))
    .toBe('December: £1,600 in, £400 out, £1,200 profit. 2 viewings, 1 task done, 1 recipe run failed, 3 new opportunities.');
  expect(plainWords({ ...none, booked: true, costs: '£400', profit: '−£400', recipesFinished: 9, recipesFailed: 2 })).toBe('December: £0 in, £400 out, £400 loss. 9 recipe runs finished, 2 failed.');
});

it('uses the AI’s words only when every figure was given to it', () => {
  const facts = { profit: '£1,200', viewings: 2 };
  expect(checkedWords('Profit is £1,200 after 2 viewings.', facts)).toBe('Profit is £1,200 after 2 viewings.');
  for (const bad of ['Profit is £1,300.', 'word '.repeat(60), '', null, { words: 'x' }]) expect(checkedWords(bad, facts)).toBeNull();
});

it('writes once a day, asks the AI once, and keeps its own words if the AI makes a figure up', async () => {
  const good = says('You went to 2 viewings in December.');
  expect(await writeMonthNote(db, { now: NOW, env, fetchImpl: good })).toMatchObject({ by_ai: true, words: 'You went to 2 viewings in December.' });
  expect(await writeMonthNote(db, { now: NOW, env, fetchImpl: good })).toBeNull();
  expect(good).toHaveBeenCalledTimes(1);
  expect(await monthNote(db, { now: NOW })).toMatchObject({ words: 'You went to 2 viewings in December.' });
  const next = new Date('2026-12-16T09:00:00Z');
  expect(await writeMonthNote(db, { now: next, env, fetchImpl: says('Profit is up 40%.') })).toMatchObject({ by_ai: false, words: 'Nothing is in the books for December yet. 2 viewings.' });
});
