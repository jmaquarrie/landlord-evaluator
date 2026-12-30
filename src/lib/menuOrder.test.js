import { expect, it } from 'vitest';
import { menuOrder } from './menuOrder.js';
import { menuIcon } from './menuIcons.js';

const go = (label, danger) => ({ label, danger });
const said = (items) => menuOrder(items).map((x) => x.label || '-').join(' ');

it('puts red choices last, with one line above them (F-507)', () => {
  expect(said([go('Edit'), 'divider', go('Delete', true)])).toBe('Edit - Delete');
  expect(said([go('Delete', true), go('Edit'), null, go('Copy')])).toBe('Edit Copy - Delete');
  expect(said([go('Edit'), 'divider', go('Delete', true), go('Copy')])).toBe('Edit - Copy - Delete');
  expect(said([false, 'divider', go('Edit'), 'divider', null, 'divider'])).toBe('Edit');
});

it('ends every menu with Ignore, Activity, Delete in that order (F-514)', () => {
  expect(said([go('Delete', true), go('Activity'), go('Ignore'), go('Edit')])).toBe('Edit - Ignore Activity Delete');
  expect(said([go('Remind me next week'), go('Ignore'), 'divider', go('Not useful')])).toBe('Remind me next week - Ignore Not useful');
});

it('gives every menu choice a picture, the same one for the same action (F-514)', () => {
  const drawn = Object.fromEntries(['Delete', 'Delete recipe', 'Remove', 'Ignore', 'Activity', 'Archive', 'Edit details', 'Duplicate', 'Attach recipe',
    'New task', 'New event or viewing', 'AI call', 'Reply to this email', 'Export CSV', 'Print', 'Save as PDF', 'Ask AI', 'Something nobody thought of'].map((l) => [l, menuIcon(l)]));
  expect(drawn).toEqual({ Delete: 'bin', 'Delete recipe': 'bin', Remove: 'bin', Ignore: 'ban', Activity: 'clock', Archive: 'archive', 'Edit details': 'edit',
    Duplicate: 'copy', 'Attach recipe': 'play', 'New task': 'add', 'New event or viewing': 'calendar', 'AI call': 'phone', 'Reply to this email': 'mail',
    'Export CSV': 'download', Print: 'print', 'Save as PDF': 'download', 'Ask AI': 'ai', 'Something nobody thought of': 'note' });
});
