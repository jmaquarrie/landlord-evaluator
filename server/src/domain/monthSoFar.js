// The month so far, in three lines at most, beside the greeting on Today (F-603). AI writes it once a day from
// 6am London time, from what happened, how recipes went, the books and new opportunities. How it is asked is
// yours to change (setting month_note). The app's own rules always follow, and words with a figure it wasn't given
// are refused. Fixed wording shows until the AI has answered, or when it can't.
import { calendarDay } from '../../../src/lib/calendar.js';
import { MONTH_PROMPT, MONTH_PROMPT_MOST } from '../../../src/lib/monthNote.js';
import { chatJson } from './ai.js';
import { setting } from './settings.js';
import { monthlyPerformanceMetrics, normalizeScope, resolveSummaryAi } from './review.js';

const MOST = 170; // characters. It is asked for 130, about three lines on a phone
const TRIES = 3; // answers that failed before the day keeps its fixed wording
const HOUR = 60 * 60 * 1000;
const SIX_HOURS = 6 * 60 * 60 * 1000;

/** The day whose words are showing: a new day starts at 6am. */
export const noteDay = (now = new Date()) => {
  const day = calendarDay(now);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hourCycle: 'h23' }).format(now));
  return hour >= 6 ? day : calendarDay(new Date(now.getTime() - SIX_HOURS));
};

const pounds = (n) => `${n < 0 ? '−' : ''}£${Math.abs(Math.round(n)).toLocaleString('en-GB')}`;
const many = (n, one, more = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : more}`;

/** What happened from the 1st up to now, for everyone or for one owner or property. */
export async function monthFacts(db, { now = new Date(), day = noteDay(now), ...asked } = {}) {
  const { scopeType, scopeId } = normalizeScope(asked.scopeType, asked.scopeId);
  const metrics = await monthlyPerformanceMetrics(db, { on: day, scopeType, scopeId });
  const from = `${day.slice(0, 7)}-01`;
  // Recipes and calendar entries belong to an owner through their property.
  const owns = { all: 'true', entity: 'p.entity_id = $3', property: 'p.id = $3' }[scopeType];
  const params = [from, now.toISOString(), ...(scopeType === 'all' ? [] : [scopeId])];
  const since = "($1::date::timestamp AT TIME ZONE 'Europe/London') AND $2::timestamptz";
  const one = async (sql) => (await db.query(sql, params)).rows[0];
  const events = await one(`SELECT count(*)::int AS n, count(*) FILTER (WHERE v.event_type = 'viewing')::int AS viewings
    FROM viewings v LEFT JOIN properties p ON p.id = v.property_id WHERE v.status <> 'cancelled' AND v.scheduled_for BETWEEN ${since} AND ${owns}`);
  const tasks = await one(`SELECT count(*)::int AS n FROM tasks t JOIN projects j ON j.id = t.project_id AND j.deleted_at IS NULL LEFT JOIN properties p ON p.id = j.property_id
    WHERE t.done_at BETWEEN ${since} AND ${scopeType === 'entity' ? 'j.entity_id = $3' : owns}`);
  const recipes = await one(`SELECT count(*) FILTER (WHERE r.status = 'completed')::int AS finished, count(*) FILTER (WHERE r.status IN ('failed', 'expired'))::int AS failed
    FROM recipe_runs r LEFT JOIN properties p ON p.id = r.property_id WHERE NOT r.dry_run AND r.parent_run_id IS NULL AND r.started_at BETWEEN ${since} AND ${owns}`);
  // Opportunities have no owner until one is bought.
  const found = scopeType === 'all' ? await one(`SELECT count(*)::int AS n FROM deal_candidates WHERE first_seen_at BETWEEN ${since}`) : { n: 0 };
  return {
    month: new Date(`${from}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' }),
    moneyIn: pounds(metrics.income), costs: pounds(metrics.costs), profit: pounds(metrics.net), booked: Boolean(metrics.income || metrics.costs),
    viewings: events.viewings, otherEvents: events.n - events.viewings, tasksDone: tasks.n,
    recipesFinished: recipes.finished, recipesFailed: recipes.failed, newOpportunities: found.n,
  };
}

/** The same facts in fixed wording, short enough for three lines on a phone. */
export function plainWords(f) {
  const did = [
    f.viewings && many(f.viewings, 'viewing'), f.otherEvents && many(f.otherEvents, 'other event'), f.tasksDone && `${many(f.tasksDone, 'task')} done`,
    f.recipesFinished && `${many(f.recipesFinished, 'recipe run')} finished`, f.recipesFailed && `${f.recipesFinished ? f.recipesFailed.toLocaleString('en-GB') : many(f.recipesFailed, 'recipe run')} failed`,
    f.newOpportunities && many(f.newOpportunities, 'new opportunity', 'new opportunities'),
  ].filter(Boolean);
  if (!f.booked && !did.length) return `Nothing recorded for ${f.month} yet.`;
  const loss = f.profit.startsWith('−');
  return [
    f.booked ? `${f.month}: ${f.moneyIn} in, ${f.costs} out, ${loss ? f.profit.slice(1) : f.profit} ${loss ? 'loss' : 'profit'}.` : `Nothing is in the books for ${f.month} yet.`,
    did.length && `${did.join(', ')}.`,
  ].filter(Boolean).join(' ');
}

const numbers = (s) => (String(s).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => n.replace(/,/g, ''));

/** The AI's words if they are short enough and every figure in them is one it was given, or else null. */
export function checkedWords(words, facts, most = MOST) {
  const text = typeof words === 'string' ? words.replace(/\s+/g, ' ').trim() : '';
  const given = new Set(numbers(JSON.stringify(facts)));
  return text && text.length <= most && numbers(text).every((n) => given.has(n)) ? text : null;
}

const RULES = 'Rules that always apply: use only the supplied facts for this month so far. Copy figures exactly as digits and never work out, round or invent one. '
  + 'Plain UK English in one or two short sentences, 130 characters at most. Return JSON {"words":"..."}.';

/** The AI's words, or why there are none. An answer that breaks a rule is sent back once. */
async function aiWords(db, facts, { env, fetchImpl, actor }) {
  const ai = await resolveSummaryAi(db, env, 'month_note');
  if (!ai) return { problem: 'No AI is set up. Choose an agent for Month so far under AI agents by function.' };
  const saved = (await setting(db, 'month_note'))?.prompt;
  const prompt = (typeof saved === 'string' && saved.trim().slice(0, MONTH_PROMPT_MOST)) || MONTH_PROMPT;
  const { booked, ...given } = facts;
  const user = JSON.stringify(booked ? given : { ...given, moneyIn: undefined, costs: undefined, profit: undefined, books: 'nothing booked yet' });
  let refused = '';
  for (let i = 0; i < 2; i++) {
    try {
      const { words } = await chatJson({ db, ai, fetchImpl, actor, job: 'month-so-far', maxTokens: 400, system: `${prompt}\n\n${RULES}${refused}`, user }) || {};
      const good = checkedWords(words, facts);
      if (good) return { words: good };
      refused = `\nYour last answer was refused because it was longer than ${MOST} characters, empty, or had a figure that is not in the facts.`;
    } catch (e) {
      return { problem: e.message || 'The AI did not answer.' };
    }
  }
  return { problem: 'The AI’s answer was too long or had a figure it wasn’t given, so it wasn’t used.' };
}

const find = async (db, day, { scopeType, scopeId }) => (await db.query('SELECT * FROM month_notes WHERE day = $1 AND scope_type = $2 AND scope_id = $3', [day, scopeType, scopeId])).rows[0];
/** Nothing yet, or an answer that failed over an hour ago. */
const due = (note, now) => !note || (!note.by_ai && note.tries < TRIES && now - new Date(note.written_at) >= HOUR);

/** Writes the day's words if they are due. `force` writes them again now, and keeps the old ones if the AI can't. */
export async function writeMonthNote(db, { now = new Date(), env = process.env, fetchImpl = fetch, scopeType, scopeId, force = false, actor = 'scheduler' } = {}) {
  const day = noteDay(now);
  const scope = normalizeScope(scopeType, scopeId);
  const before = await find(db, day, scope);
  if (!force && !due(before, now)) return before;
  const facts = await monthFacts(db, { now, day, ...scope });
  const plain = plainWords(facts);
  const quiet = plain.startsWith('Nothing recorded');
  const { words, problem = null } = quiet ? { problem: null } : await aiWords(db, facts, { env, fetchImpl, actor });
  if (problem && before?.by_ai) return { ...before, problem };
  return (await db.query(
    `INSERT INTO month_notes (day, scope_type, scope_id, words, by_ai, tries, problem, written_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (day, scope_type, scope_id) DO UPDATE SET words = EXCLUDED.words, by_ai = EXCLUDED.by_ai, tries = EXCLUDED.tries, problem = EXCLUDED.problem, written_at = EXCLUDED.written_at
     RETURNING *`,
    [day, scope.scopeType, scope.scopeId, words || plain, Boolean(words), problem ? (before?.tries || 0) + 1 : 0, problem, now.toISOString()])).rows[0];
}

/** Writes it again now, after its prompt changed. Owners and properties are written again when next looked at. */
export async function rewriteMonthNote(db, { now = new Date(), ...rest } = {}) {
  await db.query("DELETE FROM month_notes WHERE day = $1 AND scope_type <> 'all'", [noteDay(now)]);
  return writeMonthNote(db, { ...rest, now, force: true });
}

const writing = new WeakMap(); // per database: the notes being written now

/** What Today shows. `writing` says the AI is still at it, so ask again in a few seconds. Owners are never mixed: each has its own. */
export async function monthNote(db, { now = new Date(), env = process.env, fetchImpl = fetch, onError = () => {}, ...asked } = {}) {
  const day = noteDay(now);
  const scope = normalizeScope(asked.scopeType, asked.scopeId);
  const note = await find(db, day, scope);
  if (!due(note, now)) return { words: note.words, by_ai: note.by_ai, writing: false };
  const busy = writing.get(db) || writing.set(db, new Map()).get(db);
  const key = `${day}/${scope.scopeType}/${scope.scopeId}`;
  if (!busy.has(key)) busy.set(key, writeMonthNote(db, { now, env, fetchImpl, ...scope, actor: 'app' }).catch(onError).finally(() => busy.delete(key)));
  return { words: note?.words || plainWords(await monthFacts(db, { now, day, ...scope })), by_ai: false, writing: true };
}
