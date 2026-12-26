// What a recipe step does, in words. Shared by the recipe pages and the one-shot chooser.
import { RESULT_WAITS } from './recipeStarts.js';
import { repeatText } from './recipeRepeat.js';

const CANONICAL_STEP_MAP = {
  email: 'email.send',
  sms: 'sms.send',
  call: 'call.place',
  'call.outbound': 'call.place',
  'wait.delay': 'wait.duration',
  wait: 'wait.duration',
  'calendar.hold': 'calendar.add',
  'calendar.tentative': 'calendar.add',
  'calendar.book': 'calendar.add',
  'calendar.confirm': 'calendar.add',
  'property.log': 'log',
  'ai.extract': 'ai.decide',
};

export function canonicalType(type) {
  return CANONICAL_STEP_MAP[type] || type;
}

export function stepRefLabel(id, steps) {
  if(id==='__end__') return 'End recipe';
  if (!id) return null;
  const found = (steps || []).find((s) => s.id === id);
  return found ? (found.name || found.label || found.id) : `${id}`;
}

export function summariseStep(step, allSteps) {
  const cfg = step.config || {};
  const t = canonicalType(step.type);
  const forEachExpr = cfg.forEach || step.forEach;
  const loop = forEachExpr ? ` · ${repeatText(forEachExpr, allSteps)}` : '';
  switch (t) {
    case 'research.find':
      return `Count: ${cfg.count || 3} · Trade: ${cfg.trade || 'contacts'} · Extract business & contact info`;
    case 'email.send':
      return `${cfg.subject ? `Subject: "${cfg.subject}" · ` : ''}To: ${cfg.to || 'recipient'}${loop}`;
    case 'sms.send':
      return `SMS to ${cfg.to || 'recipient'}${loop}`;
    case 'call.place':
      return `Call ${cfg.contactName || cfg.to || 'contact'}${cfg.brief || cfg.goal || cfg.purpose ? ` · ${String(cfg.brief || cfg.goal || cfg.purpose).slice(0, 70)}` : ''}`;
    case 'notify':
      return `${{ today: 'Show on Today', both: 'Push and Today' }[cfg.where] || 'Notify owner'}: ${cfg.title || cfg.message || 'no text yet'}`;
    case 'wait.duration': {
      const mins = Number(cfg.minutes || 0);
      const hrs = Number(cfg.hours || 0);
      const days = Number(cfg.days || 0);
      if (cfg.until) return `Wait until promised date${cfg.offsetDays ? ` + ${cfg.offsetDays}d` : ''}`;
      if (days) return `Wait ${days} day${days === 1 ? '' : 's'}`;
      if (hrs) return `Wait ${hrs} hour${hrs === 1 ? '' : 's'}`;
      if (mins) return `Wait ${mins} minute${mins === 1 ? '' : 's'}`;
      return 'Wait before continuing';
    }
    case 'wait.event': {
      const dur = cfg.timeout
        ? cfg.timeout
        : cfg.timeoutDays
          ? `${cfg.timeoutDays} day${cfg.timeoutDays === 1 ? '' : 's'}`
          : cfg.timeoutHours
            ? `${cfg.timeoutHours} hours`
            : `${cfg.timeoutMinutes || 60} mins`;
      const result = RESULT_WAITS.find((w) => w.key === cfg.kind);
      if (result) return `Wait up to ${dur} until: ${result.label.toLowerCase()}`;
      if (Number(cfg.atLeast) > 1) return `Wait up to ${dur} for ${cfg.atLeast} email replies`;
      const kind = (cfg.kind || cfg.eventKind || 'email reply').replace(/[._]/g, ' ');
      return `Condition: Wait up to ${dur} for ${kind}`;
    }
    case 'if': {
      const count = (cfg.rules || []).length;
      const firstCond = cfg.rules?.[0]?.condition || cfg.rules?.[0]?.when;
      return firstCond
        ? `If ${firstCond}${count > 1 ? ` (+${count - 1} more)` : ''}`
        : `Evaluate ${count} AI condition rule${count === 1 ? '' : 's'}`;
    }
    case 'branch': {
      const count = (cfg.rules || []).length;
      return `Check ${count} branch rule${count === 1 ? '' : 's'} and route accordingly`;
    }
    case 'approval.ask':
      return `Ask owner in Today banner & Telegram (1-tap): "${cfg.title || step.name || step.label || 'Approve'}"`;
    case 'calendar.add':
      return `${cfg.tentative === false || step.type === 'calendar.confirm' ? 'Confirm' : 'Tentative'} ${cfg.calendar || 'work'} calendar${cfg.title ? `: "${cfg.title}"` : ''}`;
    case 'log':
      return `Log ${cfg.entryType || 'note'} to the record${cfg.text ? `: "${String(cfg.text).slice(0, 60)}"` : ''}`;
    case 'task.add':
      return `Add task: ${cfg.name || 'no name yet'}${cfg.dueInDays !== '' && cfg.dueInDays != null ? ` · due in ${cfg.dueInDays} day${Number(cfg.dueInDays) === 1 ? '' : 's'}` : ''}`;
    case 'record.update': {
      const items = Array.isArray(cfg.updates) && cfg.updates.length
        ? cfg.updates
        : (cfg.field ? [{ field: cfg.field, value: cfg.value, clear: cfg.clear }] : []);
      if (!items.length) return 'Choose what to change';
      const first = items[0];
      const desc = first.clear
        ? `Clear ${String(first.field || '').replaceAll('_', ' ')}`
        : `Set ${String(first.field || '').replaceAll('_', ' ')} to ${first.value || '…'}`;
      return items.length > 1 ? `${desc} (+${items.length - 1} more)` : desc;
    }
    case 'file.save':
      return `Save attached files to the property${cfg.tag ? ` · tag: ${cfg.tag}` : ''}`;
    case 'recipe.start':
      return cfg.recipeId ? `Add this record to ${cfg.recipeName ? `“${cfg.recipeName}”` : 'another recipe'}` : 'Choose the recipe to add it to';
    case 'ai.decide':
      return `AI Evaluation · ${cfg.prompt ? String(cfg.prompt).slice(0, 75) : 'Compare, extract & summarise'}`;
    default:
      return step.name || step.label || step.type;
  }
}
