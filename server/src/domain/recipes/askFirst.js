// Nothing reaches another person without the owner's say-so.
//   askFirst()              puts an approval, showing the real message, before every email, text or call
//   contactsWithoutAsking() the calls and texts a recipe could make with nobody asked
import { retryText } from '../../../../src/lib/callRetries.js';
import { badRequest } from '../errors.js';
import { canonicalStepType, getStepTransitions } from './validation.js';

const OUTWARD = ['email.send', 'sms.send', 'call.place'];
const typeOf = (step) => canonicalStepType(step?.type);
const ROUTES = ['onSuccess', 'onFailure', 'onTimeout', 'onExpired', 'else', 'default'];

/** Point every route that led to `from` at `to` instead. */
function rewire(steps, from, to) {
  for (const s of steps) {
    if (s.next === from) s.next = to;
    else if (s.next && typeof s.next === 'object') for (const k of ROUTES) if (s.next[k] === from) s.next[k] = to;
    const cfg = s.config || {};
    for (const rule of cfg.rules || []) for (const k of ['goto', 'next', 'target']) if (rule?.[k] === from) rule[k] = to;
    if (cfg.start === from && s.type === 'for_each') cfg.start = to;
    for (const k of ['else', 'defaultNext']) if (cfg[k] === from) cfg[k] = to;
  }
}

/** The approval text is written from the step itself, so it can't say one thing and send another. */
export function approvalText(step) {
  const c = step.config || {};
  const to = c.to || c.phone || 'the contact';
  const text = c.body || c.message || c.brief || c.goal || c.script || '';
  const type = typeOf(step);
  if (type === 'email.send') return { title: `Email ${to}`, summary: `${c.subject || '(no subject)'}\n\n${text}` };
  return { title: `${type === 'call.place' ? 'Call' : 'Text'} ${to}`, summary: [text, type === 'call.place' && retryText(c)].filter(Boolean).join('\n\n') };
}

export function askFirst(recipe) {
  const out = structuredClone(recipe);
  out.steps = Array.isArray(out.steps) ? out.steps : [];
  for (const step of out.steps.filter((s) => OUTWARD.includes(typeOf(s)))) {
    step.config = step.config || {};
    if (step.forEach || step.config.forEach) throw badRequest(`Step "${step.id}" contacts several people at once. Use one step for each person, so each message can be checked.`);
    // Let the step choose its own channel and an approved email could become a call.
    delete step.config.channel;
    const at = out.steps.indexOf(step);
    const before = out.steps.flatMap((s, i) => getStepTransitions(s, i, out.steps).filter((t) => t.target === step.id).map(() => s));
    let ask = at > 0 && before.length && before.every((s) => s === before[0]) && typeOf(before[0]) === 'approval.ask' ? before[0] : null;
    if (!ask) {
      let id = `ask_${step.id}`;
      for (let n = 2; out.steps.some((s) => s.id === id); n++) id = `ask_${step.id}_${n}`;
      rewire(out.steps, step.id, id);
      ask = { id, type: 'approval.ask', next: {} };
      out.steps.splice(at, 0, ask);
    }
    // Saying no goes where the message step goes when it can't be sent, unless the approval says otherwise.
    const from = (s, k) => (s.next && typeof s.next === 'object' && s.next[k] && s.next[k] !== step.id && s.next[k] !== ask.id ? s.next[k] : null);
    const no = (k) => from(ask, k) || from(step, k) || (k === 'onExpired' ? from(step, 'onFailure') : null);
    ask.next = { onSuccess: step.id, onFailure: no('onFailure'), onExpired: no('onExpired') };
    ask.name = `Ask me: ${step.name || approvalText(step).title}`;
    // An email's approval shows the finished message, and once given it can cover everyone and later runs.
    ask.config = { ...approvalText(step), expiresInHours: 72, ...(typeOf(step) === 'email.send' ? { approves: step.id } : {}) };
  }
  return out;
}

/** Calls and texts reachable from the start with no approval on the way. Emails usually queue their own, so they count only when asked for. */
export function contactsWithoutAsking(recipe, { from = null, emails = false } = {}) {
  const steps = Array.isArray(recipe?.steps) ? recipe.steps : [];
  const seen = new Set();
  const queue = from ? [from] : steps[0]?.id ? [steps[0].id] : [];
  const found = [];
  while (queue.length) {
    const id = queue.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    const i = steps.findIndex((s) => s.id === id);
    if (i < 0) continue;
    const type = typeOf(steps[i]);
    if (type === 'approval.ask') {
      // Only the approved route is covered; a refusal or no answer must not lead to a call.
      const yes = steps[i].next && typeof steps[i].next === 'object' ? steps[i].next.onSuccess : undefined;
      for (const t of getStepTransitions(steps[i], i, steps)) if (/onFailure|onExpired|onTimeout/.test(t.via) && t.target !== yes) queue.push(t.target);
      continue;
    }
    if (type === 'sms.send' || type === 'call.place' || (type === 'email.send' && (emails || (steps[i].config?.channel && steps[i].config.channel !== 'email')))) found.push(id);
    for (const t of getStepTransitions(steps[i], i, steps)) queue.push(t.target);
  }
  return found;
}

/** The same, as this server is set up: emails wait for the owner unless a mail address is set that sends at once. */
export const sendsWithoutAsking = (recipe) => contactsWithoutAsking(recipe, { emails: Boolean(process.env.MAIL_WEBHOOK_URL) }).length > 0;
