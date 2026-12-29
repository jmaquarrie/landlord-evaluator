// The finished emails a step would send, and whether everyone's can be shown for approval together.
// One approval covers the messages shown, in that run. Every run asks again (decision 246).
import { resolveTemplates } from './validation.js';

const FILL_INS = /\{\{\s*([^}]+?)\s*\}\}/g;
// What the owner typed or saved. An attached email or call isn't here: somebody else wrote it.
const OWN_WORDS = new Set(['inputs', 'item', 'contact', 'company', 'property', 'deal', 'project', 'owner', 'josh', 'now']);

const fillIns = (...parts) => parts.flatMap((p) => [...String(p ?? '').matchAll(FILL_INS)].map((m) => m[1]));
const bodyOf = (cfg) => cfg.body || cfg.message || '';
const aliases = (steps) => new Set(steps.filter((s) => s.type === 'for_each').map((s) => s.config?.as).filter(Boolean));

/** Why this email's words aren't known until it runs, or null when they are. */
export function asksEachTime(steps, step) {
  const cfg = step.config || {};
  if (cfg.channel && cfg.channel !== 'email') return 'It can choose to text or ring instead.';
  const [, from] = /\{\{\s*steps\.([\w-]+)/.exec(String(cfg.forEach ?? step.forEach ?? '')) || [];
  if (from && !['research.find', 'wait.event'].includes(steps.find((s) => s.id === from)?.type)) return 'The recipe works out who it goes to, so you check them each time.';
  const known = aliases(steps);
  for (const path of fillIns(cfg.to, cfg.subject, bodyOf(cfg), cfg.account)) {
    const [root, id, , field] = path.split(/[.[\]]+/);
    if (root === 'inputs' && id === 'record_last_call') return 'It quotes a call, so it is different each time.';
    if (OWN_WORDS.has(root) || known.has(root)) continue;
    // Something you picked or typed when the recipe asked you.
    if (root === 'steps' && ['choice', 'label', 'text'].includes(field) && steps.find((s) => s.id === id)?.type === 'ask.choice') continue;
    return 'Part of it is written while the recipe runs, so it is different each time.';
  }
  if (bodyOf(cfg).replace(FILL_INS, '').trim().length < 20) return 'Most of the message is filled in when it runs.';
  return null;
}

/** The finished message, exactly as it would go. */
export function finishedEmail(step, ctx) {
  const cfg = resolveTemplates(step.config || {}, ctx);
  return { to: [cfg.to || ctx.item?.email].flat().filter(Boolean).map(String), subject: String(cfg.subject || 'Update'), body: String(bodyOf(cfg)), account: cfg.account ? String(cfg.account) : null };
}
