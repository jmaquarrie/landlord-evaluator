// Dropping a deal asks why, wherever it is dropped from: the deal page or the board (F-506). The reason
// goes in the deal's history of decisions, so a home that comes back later explains itself.
import { promptDialog } from './ConfirmDialog.jsx';

export const DROP_REASONS = [
  'Price too high / vendor won’t budge',
  'Yield too low',
  'Refurb cost too high',
  'Survey or structural issues',
  'Lost to another buyer',
  'Chain fell through',
  'Area or demand concerns',
  'Finance not available',
  'Already sold / withdrawn',
];

/** The change to save, or null when cancelled. The reason can be left blank. */
export async function dropPatch(deal) {
  const reason = await promptDialog({
    title: 'Drop this deal',
    label: 'Why are you dropping it?',
    message: deal.address,
    optional: true,
    confirmLabel: 'Drop deal',
    choices: DROP_REASONS,
    hint: 'Pick a common reason or choose Other to type your own.',
  });
  return reason === null ? null : { stage: 'Dropped', dropReason: reason };
}

export async function editDropReason(deal) {
  const reason = await promptDialog({
    title: 'Reason for dropping',
    label: 'Why did you drop it?',
    value: deal.dropReason || '',
    optional: true,
    choices: DROP_REASONS,
    hint: 'Pick a common reason or choose Other to type your own.',
  });
  if (reason === null) return null;
  const last = (deal.decisions || []).findLastIndex((d) => d.to === 'Dropped');
  return { dropReason: reason, ...(last >= 0 && { decisions: deal.decisions.map((d, i) => (i === last ? { ...d, reason } : d)) }) };
}
