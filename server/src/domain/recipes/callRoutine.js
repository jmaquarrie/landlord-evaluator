// F-437: how the owner wants every outgoing AI call handled, alongside the script of the one it is on.
// The safety rules always come first: this is guidance, and cannot switch off the AI disclosure, the
// payment rule or do-not-call.
import { CALL_ROUTINE } from '../../../../src/lib/callRoutine.js';
import { badRequest } from '../errors.js';
import { setting } from '../settings.js';
import { UNSAFE_DISCLOSURE_PHRASES, UNSAFE_PAYMENT_PHRASES } from './validation.js';

export const CALL_ROUTINE_KEY = 'recipe_call_routine';
const MAX = 1500;

/** Only the known fields, trimmed. Refuses text that would break the fixed safety rules. */
export function cleanCallRoutine(body = {}) {
  const out = {};
  for (const { key, label, max = MAX } of CALL_ROUTINE) {
    const text = String(body?.[key] ?? '').trim();
    if (text.length > max) throw badRequest(`Keep “${label}” under ${max.toLocaleString('en-GB')} characters.`);
    if (UNSAFE_DISCLOSURE_PHRASES.test(text)) throw badRequest(`“${label}” can’t ask the agent to hide that it is an AI.`);
    if (UNSAFE_PAYMENT_PHRASES.test(text)) throw badRequest(`“${label}” can’t ask for card or bank details.`);
    if (text) out[key] = text;
  }
  return out;
}

export const callRoutine = async (db) => (db && (await setting(db, CALL_ROUTINE_KEY))) || {};

/** The part of the agent's instructions that comes from Settings, or '' when nothing is written there. */
export function callRoutineText(routine = {}) {
  const lines = CALL_ROUTINE.filter(({ key }) => routine[key]).map(({ key, label }) => `${label}: ${routine[key]}`);
  if (!lines.length) return '';
  return ['HOW THE OWNER WANTS CALLS HANDLED (follow this on every call; the rules above win if they conflict):', ...lines].join('\n');
}
