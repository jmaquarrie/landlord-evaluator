// What a recipe step does, in words. Shared by the recipe pages and the one-shot chooser.
import { RESULT_WAITS } from './recipeStarts.js';
import { repeatText } from './recipeRepeat.js';
import { canonicalType } from './recipeTypes.js';
import { plainCheck, plainDetails, stepName } from './recipeDetails.js';
import { peopleText } from './recipePeople.js';
import { deadline, lengthText, waitLength } from './recipeTiming.js';
import { OPERATIONS, SOURCES } from './workflowSteps.js';

export { canonicalType };

/** What an "If" rule can do by itself when it matches. */
export const IF_ACTIONS = [
  { value: 'custom', label: 'Nothing extra', short: '' },
  { value: 'notify_owner', label: 'Tell me', short: 'tell me' },
  { value: 'update_calendar_viewing', label: 'Put the viewing in my calendar', short: 'put the viewing in my calendar' },
  { value: 'attach_invoice_to_property', label: 'Save the invoice to the property', short: 'save the invoice to the property' },
  { value: 'draft_reply_to_drafts', label: 'Write a reply for me to check', short: 'write a reply for me to check' },
];
export const ruleAction = (rule) => IF_ACTIONS.find((a) => a.value === rule?.action)?.short || '';
/** What an "If" rule looks for. An exact check wins over plain words, as it does when the recipe runs. */
export const ruleWords = (rule, recipe) => (rule.when ? plainCheck(rule.when, recipe) : plainDetails(rule.condition || rule.if || rule.label || '', recipe))
  || (rule.field ? `${rule.field} ${rule.op || '=='} ${rule.value ?? ''}` : '');

const short = (text, max = 90) => (text.length > max ? `${text.slice(0, max).trim()}…` : text);

/** One line for a step card. `name` stands in for the record’s own name where it is known. */
export function summariseStep(step, steps = [], { inputs = [], recordType = null, name } = {}) {
  const cfg = step.config || {};
  const recipe = { steps: steps || [], inputs };
  const say = (text) => plainDetails(text, recipe, name).replace(/\s+/g, ' ').trim();
  const quote = (text) => (say(text) ? `“${short(say(text))}”` : '');
  const list = cfg.forEach || step.forEach;
  const who = () => peopleText(step, steps || [], { inputs, recordType }) || 'nobody chosen yet';
  switch (canonicalType(step.type)) {
    case 'research.find':
      return `Finds up to ${cfg.count || 3} of your contacts${say(cfg.trade || cfg.query) ? ` who match ${quote(cfg.trade || cfg.query)}` : ''}`;
    case 'research.web':
      return say(cfg.what) ? `Looks online for ${quote(cfg.what)}${say(cfg.near) ? ` near ${say(cfg.near)}` : ''}, best ${cfg.count || 5}` : 'Say what to look for';
    case 'for_each':
      return cfg.table ? `Everyone in the table “${cfg.table}”` : say(cfg.items) ? `Everyone in ${quote(cfg.items)}` : 'Choose the list';
    case 'wait.all': {
      const each = (steps || []).find((s) => s.id === cfg.for);
      return each ? `Up to ${lengthText(deadline(cfg)) || 'no time at all'} for everyone in “${stepName(each)}” to ${cfg.until === 'replied' ? 'reply' : 'finish'}` : 'Choose who to wait for';
    }
    case 'ask.choice':
      return `Asks you ${quote(cfg.title || stepName(step))} and waits until you ${cfg.options?.length ? 'choose' : 'answer'}`;
    case 'table.write':
      return cfg.table ? `Writes ${Object.keys(cfg.row || {}).slice(0, 4).join(', ') || 'nothing yet'} in “${cfg.table}”` : 'Name the table';
    case 'email.send':
    case 'sms.send':
      return `To ${who()}${quote(cfg.subject || cfg.body) ? ` · ${quote(cfg.subject || cfg.body)}` : ' · nothing written yet'}`;
    case 'call.place':
      return `Calls ${who()}${quote(cfg.brief || cfg.goal || cfg.purpose) ? ` · ${quote(cfg.brief || cfg.goal || cfg.purpose)}` : ''}`;
    case 'notify':
      return `${{ today: 'On Today', both: 'On your phone and Today' }[cfg.where] || 'On your phone'} · ${quote(cfg.title || cfg.message) || 'nothing written yet'}`;
    case 'wait.duration': {
      if (cfg.until) return `Until ${say(cfg.until)}${Number(cfg.offsetDays) ? ` ${Number(cfg.offsetDays) > 0 ? 'plus' : 'minus'} ${lengthText({ amount: Math.abs(cfg.offsetDays), unit: 'days' })}` : ''}`;
      const length = waitLength(cfg);
      return length.amount === '' ? 'Choose how long' : `For ${say(lengthText(length))}`;
    }
    case 'wait.event': {
      const result = RESULT_WAITS.find((w) => w.key === cfg.kind);
      const what = result ? `until ${result.label.replace(/^(A|The)\b/, (w) => w.toLowerCase())}`
        : Number(cfg.atLeast) > 1 ? `for ${cfg.atLeast} email replies`
          : { 'sms.inbound': 'for a text back', 'call.completed': 'for the call to finish', 'email.reply': 'for an email reply' }[cfg.kind || cfg.eventKind] || 'for a reply or a call';
      const time = lengthText(deadline(cfg));
      return `Waits ${time ? `up to ${time} ` : ''}${cfg.saveTo && !Number(cfg.atLeast) ? 'for email replies' : what}${cfg.saveTo ? ` and saves each one to ${cfg.saveToName ? `“${cfg.saveToName}”` : 'a table'}` : ''}`;
    }
    case 'if':
    case 'branch': {
      const rules = (cfg.rules || []).filter((r) => ruleWords(r, recipe));
      return rules.length ? `If ${short(ruleWords(rules[0], recipe))}${rules.length > 1 ? `, or ${rules.length - 1} more` : ''}` : 'Choose what to look for';
    }
    case 'approval.ask':
      return `Asks you ${quote(cfg.title || stepName(step))} and waits for your answer`;
    case 'calendar.add':
      return `${cfg.tentative === false || step.type === 'calendar.confirm' ? 'Books' : 'Pencils in'} ${quote(cfg.title) || 'an event'} on your ${cfg.calendar || 'work'} calendar`;
    case 'log':
      return quote(cfg.text) || 'Nothing written yet';
    case 'table.add':
      return cfg.tableId ? `Adds a row to ${cfg.tableName ? `“${cfg.tableName}”` : 'a table'}` : 'Choose a table';
    case 'task.add':
      return `${quote(cfg.name) || 'No name yet'}${cfg.dueInDays !== '' && cfg.dueInDays != null ? ` · due in ${lengthText({ amount: cfg.dueInDays, unit: 'days' })}` : ''}`;
    case 'record.update': {
      const items = Array.isArray(cfg.updates) && cfg.updates.length ? cfg.updates : [{ field: cfg.field, value: cfg.value, clear: cfg.clear }];
      const first = items[0];
      if (!first.field) return 'Choose what to change';
      const field = String(first.field).replaceAll('_', ' ');
      return `${first.clear ? `Empties ${field}` : `Changes ${field} to ${quote(String(first.value ?? '')) || '…'}`}${items.length > 1 ? `, and ${items.length - 1} more` : ''}`;
    }
    case 'file.save':
      return `Saves attached files to the property${cfg.tag ? `, tagged ${cfg.tag}` : ''}`;
    case 'recipe.start':
      return cfg.recipeId ? `Starts ${cfg.recipeName ? `“${cfg.recipeName}”` : 'another recipe'}` : 'Choose the recipe to start';
    case 'ai.decide':
      return quote(cfg.prompt) || 'Nothing asked yet';
    case 'data.read':
      return (cfg.sources || []).map((k) => SOURCES[k] || k).join(', ') || 'Choose what to look up';
    case 'data.process':
      return `${OPERATIONS[cfg.operation] || 'Choose what to do'}${quote(cfg.value) ? ` · ${quote(cfg.value)}` : ''}`;
    default:
      return list ? repeatText(list, steps) : stepName(step);
  }
}
