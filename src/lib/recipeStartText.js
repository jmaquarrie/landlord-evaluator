// What starts a recipe, as the end of "When: …".
import { summariseEnrolment } from './recipeEnrolment.js';
import { eventType } from './recipeStarts.js';
import { timetableText } from './recipeTiming.js';
import { registerDates } from './sequence.js';

const spaced = (text) => String(text || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase();

export function summariseTrigger(trigger) {
  const extras = Array.isArray(trigger?.triggers) ? trigger.triggers.length : 0;
  return `${startText(trigger)}${extras ? `, or ${extras} other thing${extras === 1 ? '' : 's'}` : ''}`;
}

function startText(trigger) {
  switch (trigger?.kind || 'manual') {
    case 'manual':
      return 'I press Run';
    case 'schedule': {
      const text = timetableText(trigger.cron);
      return text.replace(/^./, (c) => c.toUpperCase());
    }
    case 'relativeDate': {
      const days = Number(trigger.offsetDays ?? 0);
      const date = registerDates[trigger.source]?.toLowerCase() || spaced(trigger.field) || 'a date you choose';
      return days ? `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ${days < 0 ? 'before' : 'after'} ${date}` : `On ${date}`;
    }
    case 'inboundCall':
      return `Someone calls${trigger.match?.intent ? ` about ${spaced(trigger.match.intent)}` : ''}`;
    case 'inboundEmail':
      return `An email arrives${trigger.match?.subjectContains ? ` about “${trigger.match.subjectContains}”` : ''}`;
    case 'event': {
      const event = eventType(trigger.event);
      const scope = event?.recordScoped && trigger.recordType ? ` (${spaced(trigger.recordType)})` : '';
      const rules = summariseEnrolment(trigger.enrolment);
      return `${event?.label || 'Choose what starts it'}${scope}${rules ? ` · ${rules}` : ''}`;
    }
    default:
      return String(trigger.kind);
  }
}
