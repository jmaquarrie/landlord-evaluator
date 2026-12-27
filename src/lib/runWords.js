// What a recipe run is doing, in everyday words. The run page, the lists of runs and a recipe's history all read
// these, so a status is never shown as the word the database keeps.
import { plainName } from './recipeDetails.js';
import { getStepTransitions, listAround } from './recipeLists.js';
import { canonicalType } from './recipeTypes.js';
import { describeStepRun } from './stepSummary.js';

export const RUN_FINISHED = ['completed', 'failed', 'cancelled', 'expired'];
export const isFinished = (run) => RUN_FINISHED.includes(run?.status);

const RUN_WORDS = {
  running: ['Working', 'info'],
  waiting: ['Waiting', 'neutral'],
  awaiting_approval: ['Needs you', 'warning'],
  paused: ['Paused', 'warning'],
  completed: ['Finished', 'success'],
  failed: ['Went wrong', 'danger'],
  cancelled: ['Stopped', 'neutral'],
  expired: ['Ran out of time', 'danger'],
};
const STEP_WORDS = {
  pending: ['Next', 'neutral'],
  running: ['Working', 'info'],
  waiting: ['Waiting', 'neutral'],
  succeeded: ['Done', 'success'],
  failed: ['Went wrong', 'danger'],
  skipped: ['Skipped', 'neutral'],
};
const said = ([label, tone]) => ({ label, tone });
const other = (status) => [String(status || 'Not started').replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase()), 'neutral'];

/** { label, tone } for a run's status. */
export const runState = (status) => said(RUN_WORDS[status] || other(status));
/** { label, tone } for one step of a run. A step that waits for your answer needs you. */
export const stepState = (sr) => said(sr?.status === 'waiting' && sr.waiting_for?.approvalId ? RUN_WORDS.awaiting_approval : STEP_WORDS[sr?.status] || other(sr?.status));

/** The filters above a list of runs, in the order they matter. */
export const RUN_FILTERS = [
  { value: '', label: 'All' },
  { value: 'awaiting_approval', label: 'Needs you' },
  { value: 'failed,expired', label: 'Went wrong' },
  { value: 'running,waiting,paused', label: 'Still going' },
  { value: 'completed,cancelled', label: 'Finished' },
];

export function londonTime(iso, opts = {}) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-GB', {
    timeZone: 'Europe/London', weekday: opts.weekday ?? 'short', day: 'numeric', month: 'short',
    ...(opts.year ? { year: 'numeric' } : {}), hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

const RECIPES = { href: '#/settings/recipes', label: 'Open call and text settings' };
// What an error says → what it means and what to do. The first that fits is used. `edit` offers the recipe itself.
const PROBLEMS = [
  [/kill switch|automations are paused/i, 'All automations are paused.', 'Turn them back on at the top of the Recipes page, then try again.', { link: { href: '#/recipes', label: 'Open Recipes' } }],
  [/do_not_call|do not call|do-not-call/i, 'This person is marked “do not call”, so nobody was contacted.', 'Run it for someone else. If they are happy to hear from you, change it on their contact page and try again.', { edit: true }],
  [/run call limit/i, 'It has made as many calls as one run is allowed.', 'Raise “Most calls” in the recipe’s limits, then run it again.', { edit: true }],
  [/daily outbound call cap/i, 'Today’s calls are used up.', 'Try again tomorrow, or raise the daily limit in Settings.', { link: RECIPES }],
  [/per-contact call limit/i, 'This person has already been called as often as you allow in a day.', 'Try again tomorrow, or raise the limit in Settings.', { link: RECIPES }],
  [/named recipient|did not originate/i, 'It didn’t know who to contact.', 'Open the recipe, find this step and choose someone under “Who gets it?”. Then run it again.', { edit: true }],
  [/payments and card/i, 'It was asked to handle a payment or card details, which recipes never do.', 'Take that out of the step, then run it again.', { edit: true }],
  [/uncertain|did not (return|report)|check call history/i, 'It may have gone out, but nobody could confirm it.', 'Check your sent emails or calls first, so they aren’t contacted twice. Try again if it didn’t arrive.', {}],
  [/(vapi|phoneNumberId).*(not configured|required)|calls? .*not set up/i, 'Calls aren’t set up yet.', 'Add your calling account in Settings, then try again.', { link: RECIPES }],
  [/twilio.*(not configured|required)/i, 'Texts aren’t set up yet.', 'Add your texting account in Settings, then try again.', { link: RECIPES }],
  [/telegram/i, 'The alert couldn’t be sent to your phone.', 'Check your alert settings, then try again.', { link: { href: '#/settings/notifications', label: 'Open alert settings' } }],
  [/vapi/i, 'The calling service refused the call.', 'Check the account and phone number in Settings, then try again.', { link: RECIPES }],
  [/twilio/i, 'The texting service refused the message.', 'Check the person’s mobile number and your account in Settings, then try again.', { link: RECIPES }],
  [/hermes mail|email was not sent|smtp|mailbox/i, 'The email wasn’t sent.', 'Check your email account in Settings, then try again.', { link: { href: '#/settings/email', label: 'Open email settings' } }],
  [/no ai (summary|agent|model)|ask ai|\bai\b.*(not configured|unavailable|not set|failed)|recipe decision agent/i, 'AI didn’t give an answer.', 'Check that an AI model is set up, then try again.', { link: { href: '#/settings/ai', label: 'Open AI settings' } }],
  [/this step has run \d+ times/i, 'It kept going round in a circle, so it was stopped.', 'Open the recipe and look for a step that leads back to this one.', { edit: true }],
  [/not found in recipe snapshot|unsupported step type/i, 'This step no longer exists in the recipe.', 'Open the recipe, check its steps and run it again.', { edit: true }],
  [/fetch failed|econn|etimedout|enotfound|timed? ?out|network|socket|\b50[0-4]\b|\b429\b/i, 'Another service didn’t answer.', 'This usually passes. Wait a few minutes, then try again.', {}],
];

/**
 * What went wrong in a step and how to put it right.
 * `more` is the original message when it says something the plain words don't.
 * @returns {{ what: string, fix: string, more: string|null, link: {href: string, label: string}|null, edit: boolean }}
 */
export function explainProblem(error) {
  const text = String(error || '').trim();
  const known = PROBLEMS.find(([test]) => test.test(text));
  if (known) {
    const [, what, fix, { link = null, edit = false }] = known;
    return { what, fix, link, edit, more: text };
  }
  return { what: text || 'This step didn’t work, and it didn’t say why.', fix: 'Try it again. If it still won’t work, change the step in the recipe.', link: null, edit: true, more: null };
}

/** Is this step held until later, with nothing wrong? */
export const isHeld = (sr, now = Date.now()) => sr?.status === 'pending' && Boolean(sr.wake_at) && Date.parse(sr.wake_at) > now + 20000;
/** A step that failed once and is about to have another go by itself. */
export const isRetrying = (sr) => sr?.status === 'pending' && !sr.defer_reason && Boolean(sr.error);

/** What describeStepRun needs to know to say it in words. */
export const stepWords = (sr, { recipe, run, emails = [], calls = [] }) => {
  const steps = recipe?.steps || [];
  const step = steps.find((s) => s.id === sr.step_id);
  return describeStepRun(sr, { stepType: canonicalType(step?.type), stepName: plainName(step || { id: sr.step_id }, steps), emails, calls, dryRun: Boolean(run?.dry_run),
    nameOf: (id) => plainName(steps.find((s) => s.id === id) || { id }, steps) });
};

/** One or two sentences at the top of a run: where it has got to and what happens next. */
export function runHeadline({ run, recipe, stepRuns = [], branches = [] }) {
  const steps = recipe?.steps || [];
  const nameOf = (id) => plainName(steps.find((s) => s.id === id) || { id }, steps);
  const failed = stepRuns.findLast((sr) => sr.status === 'failed');
  switch (run?.status) {
    case 'completed':
      return run.dry_run ? 'The test is finished. Nothing was really sent and nobody was called.' : 'All done. There is nothing left for it to do.';
    case 'failed':
      return failed ? `It stopped at “${nameOf(failed.step_id)}” because something went wrong.` : 'It stopped because something went wrong.';
    case 'cancelled':
      return 'It was stopped before the end. Nothing more will happen.';
    case 'expired':
      return 'It waited as long as it was allowed to, so it stopped.';
    case 'paused':
      return 'Paused. Nothing more happens until you press Carry on.';
    case 'awaiting_approval':
      return 'It needs your answer before it can carry on.';
    default: {
      const going = branches.filter((b) => !isFinished(b)).length;
      if (going) return `Still going for ${going} of ${branches.length} people.`;
      const active = stepRuns.findLast((sr) => ['running', 'waiting', 'pending'].includes(sr.status));
      if (!active) return 'Getting started.';
      if (isRetrying(active)) return `“${nameOf(active.step_id)}” didn’t work the first time. It tries again by itself ${londonTime(active.wake_at)}.`;
      if (active.status === 'pending' && active.error) return `${active.error}${isHeld(active) ? ` “${nameOf(active.step_id)}” starts by itself ${londonTime(active.wake_at)}.` : ''}`;
      if (active.status === 'pending') return `Next: “${nameOf(active.step_id)}”${isHeld(active) ? `, ${londonTime(active.wake_at)}` : ', in a moment'}.`;
      return stepWords(active, { recipe, run });
    }
  }
}

/** The steps still ahead of a run, in order. `sure` is false when some may be left out, depending on what happens. */
export function stepsToCome({ run, recipe, stepRuns = [] }) {
  const none = { steps: [], sure: true };
  const steps = recipe?.steps || [];
  const last = stepRuns.at(-1);
  if (!run || isFinished(run) || !steps.length || !last) return none;
  const at = new Map(steps.map((s, i) => [s.id, i]));
  const done = new Set(stepRuns.map((sr) => sr.step_id));
  const mine = listAround(steps, last.step_id)?.id;
  const seen = new Set();
  const queue = [last.step_id];
  let sure = true;
  while (queue.length) {
    const id = queue.shift();
    if (!at.has(id) || seen.has(id)) continue;
    seen.add(id);
    const on = new Set(getStepTransitions(steps[at.get(id)], at.get(id), steps).filter((t) => t.via !== 'for_each.start').map((t) => t.target));
    if (on.size !== 1 && at.get(id) < steps.length - 1) sure = false;
    queue.push(...on);
  }
  return { steps: steps.filter((s) => seen.has(s.id) && !done.has(s.id) && listAround(steps, s.id)?.id === mine), sure };
}
