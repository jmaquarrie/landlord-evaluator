// The month so far, beside the greeting on Today (F-603).
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { checkedWords, monthFacts, monthNote, noteDay, plainWords, rewriteMonthNote, writeMonthNote } from '../src/domain/monthSoFar.js';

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
  expect(await monthFacts(db, { now: NOW, scopeType: 'property', scopeId: 'p2' })).toMatchObject({ viewings: 1 });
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

const good = 'You went to 2 viewings in December.';
const prompts = (ai) => ai.mock.calls.map(([, o]) => JSON.parse(o.body).messages[0].content);

it('writes once a day, and asks the AI once', async () => {
  const ai = says(good);
  for (let i = 0; i < 2; i++) expect(await writeMonthNote(db, { now: NOW, env, fetchImpl: ai })).toMatchObject({ by_ai: true, words: good });
  expect(ai).toHaveBeenCalledTimes(1);
  expect(await monthNote(db, { now: NOW, env, fetchImpl: ai })).toEqual({ words: good, by_ai: true, writing: false });
});

it('refuses a made-up figure, says why, and tries again an hour later, three times at most', async () => {
  const at = (h) => new Date(`2026-12-16T${h}:00:00Z`);
  const bad = says('Profit is up 40%.');
  expect(await writeMonthNote(db, { now: at('09'), env, fetchImpl: bad })).toMatchObject({ by_ai: false, tries: 1, words: 'Nothing is in the books for December yet. 2 viewings.' });
  expect(prompts(bad)[1]).toContain('Your last answer was refused');
  await writeMonthNote(db, { now: new Date('2026-12-16T09:30:00Z'), env, fetchImpl: bad });
  expect(bad).toHaveBeenCalledTimes(2);
  for (const h of ['10', '11', '12', '13']) await writeMonthNote(db, { now: at(h), env, fetchImpl: bad });
  expect(bad).toHaveBeenCalledTimes(6);
});

it('writes one owner’s when it is looked at, from that owner’s figures', async () => {
  const ai = says('One viewing so far.');
  const asked = { now: NOW, env, fetchImpl: ai, scopeType: 'entity', scopeId: 'e1' };
  expect(await monthNote(db, asked)).toEqual({ words: 'Nothing is in the books for December yet. 1 viewing.', by_ai: false, writing: true });
  await monthNote(db, asked); // a second look while it is being written doesn't ask twice
  await vi.waitFor(async () => expect(await monthNote(db, asked)).toMatchObject({ by_ai: true, words: 'One viewing so far.' }));
  expect(ai).toHaveBeenCalledTimes(1);
  expect((await monthNote(db, { now: NOW, env })).words).toBe(good);
});

it('asks in your words, always with the app’s rules, and keeps the old words if the AI fails', async () => {
  await db.query("INSERT INTO settings (key, effective_from, value) VALUES ('month_note', '1900-01-01', '{\"prompt\":\"Write it as a pirate.\"}')");
  const ai = says('Arr, 2 viewings.');
  expect(await rewriteMonthNote(db, { now: NOW, env, fetchImpl: ai })).toMatchObject({ by_ai: true, words: 'Arr, 2 viewings.' });
  expect(prompts(ai)[0]).toMatch(/^Write it as a pirate\.\n\nRules that always apply/);
  const down = vi.fn(async () => new Response('{}', { status: 500 }));
  expect(await rewriteMonthNote(db, { now: NOW, env, fetchImpl: down })).toMatchObject({ words: 'Arr, 2 viewings.', problem: expect.stringContaining('500') });
  expect((await rewriteMonthNote(db, { now: NOW, env: {} })).problem).toContain('No AI is set up');
});
