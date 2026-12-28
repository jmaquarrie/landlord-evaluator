// "Blocked by …" on a task, and the offer to move the tasks behind it when its due date changes (F-488).
import { Tag } from '../../components/ui.jsx';
import { blockersOf, daysMoved, movedDates, waitingOn } from '../../lib/taskChain.js';
import { api } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';

export function BlockedBy({ task, byId }) {
  const names = blockersOf(task, byId).map((t) => t.name);
  if (!names.length) return null;
  return <Tag tone="warning" className="max-w-full" title={names.join(', ')}>{`Blocked by ${names[0]}${names.length > 1 ? ` and ${names.length - 1} more` : ''}`}</Tag>;
}

/** Asks whether to move every task waiting for this one by the same number of days. onSaved(task) after each. */
export async function offerMove(before, after, tasks, onSaved) {
  const days = daysMoved(before, after);
  const waiting = days ? waitingOn(after.id, tasks) : [];
  if (!waiting.length) return;
  const names = waiting.slice(0, 5).map((t) => `“${t.name}”`).join(', ') + (waiting.length > 5 ? ` and ${waiting.length - 5} more` : '');
  const many = waiting.length > 1;
  const far = `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ${days > 0 ? 'later' : 'earlier'}`;
  if (!(await confirmDialog({
    title: many ? `Move ${waiting.length} waiting tasks too?` : 'Move the waiting task too?',
    message: `“${after.name}” is now due ${far}. ${names} ${many ? 'wait' : 'waits'} for it. Move ${many ? 'them' : 'it'} ${far} as well?`,
    confirmLabel: many ? 'Move them' : 'Move it', cancelLabel: 'Leave as they are', danger: false, mustAnswer: true,
  }))) return;
  for (const t of waiting) onSaved(await api.patch(`/api/tasks/${t.id}`, movedDates(t, days)));
}
