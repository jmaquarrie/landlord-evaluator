// The month so far, in three lines at most, beside the greeting on Today (F-603). Written once a day at
// 6am London time from what happened, how recipes went, the books and new opportunities. AI words it when a
// model is set up; fixed wording is used when there is none, when it fails, or when it states a figure it wasn't given.
import { calendarDay } from '../../../src/lib/calendar.js';
import { chatJson } from './ai.js';
import { monthlyPerformanceMetrics, normalizeScope, resolveSummaryAi } from './review.js';

const MOST = 140; // characters: about three lines on a phone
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
export function checkedWords(words, facts) {
  const text = typeof words === 'string' ? words.replace(/\s+/g, ' ').trim() : '';
  const given = new Set(numbers(JSON.stringify(facts)));
  return text && text.length <= MOST && numbers(text).every((n) => given.has(n)) ? text : null;
}

async function aiWords(db, facts, { env, fetchImpl }) {
  const ai = await resolveSummaryAi(db, env);
  if (!ai) return null;
  const { booked, ...given } = facts;
  const result = await chatJson({
    db, ai, fetchImpl, actor: 'scheduler', job: 'month-so-far', maxTokens: 200,
    system: 'You tell a UK landlord how the month has gone so far, in one or two short plain sentences of UK English, 20 words and 130 characters at most. '
      + 'Say what matters most first: the profit, anything that went wrong, then what was done and new opportunities. Leave out anything that is zero. '
      + 'Use only the supplied facts, copy figures exactly as digits, and never work out or invent one. No greeting and no advice. Return JSON {"words":"..."}.',
    user: JSON.stringify(booked ? given : { ...given, moneyIn: undefined, costs: undefined, profit: undefined, books: 'nothing booked yet' }),
  });
  return checkedWords(result?.words, facts);
}

/** Writes the day's words once, for the whole household. Nothing is asked of the AI twice in a day, even if it fails. */
export async function writeMonthNote(db, { now = new Date(), env = process.env, fetchImpl = fetch } = {}) {
  const day = noteDay(now);
  if ((await db.query('SELECT 1 FROM month_notes WHERE day = $1', [day])).rows.length) return null;
  const facts = await monthFacts(db, { now, day });
  const quiet = plainWords(facts);
  const worded = quiet.startsWith('Nothing recorded') ? null : await aiWords(db, facts, { env, fetchImpl }).catch(() => null);
  return (await db.query('INSERT INTO month_notes (day, words, by_ai) VALUES ($1, $2, $3) ON CONFLICT (day) DO NOTHING RETURNING *', [day, worded || quiet, Boolean(worded)])).rows[0] || null;
}

/** What Today shows. One owner or property gets fixed wording from its own figures, so owners are never mixed up. */
export async function monthNote(db, { now = new Date(), scopeType = 'all', scopeId = '' } = {}) {
  const day = noteDay(now);
  const scope = normalizeScope(scopeType, scopeId);
  const saved = scope.scopeType === 'all' ? (await db.query('SELECT words, by_ai FROM month_notes WHERE day = $1', [day])).rows[0] : null;
  return saved || { words: plainWords(await monthFacts(db, { now, day, ...scope })), by_ai: false };
}
