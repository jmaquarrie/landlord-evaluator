import { expect, it } from 'vitest';
import { menuOrder } from './menuOrder.js';

const go = (label, danger) => ({ label, danger });
const said = (items) => menuOrder(items).map((x) => x.label || '-').join(' ');

it('puts red choices last, with one line above them (F-507)', () => {
  expect(said([go('Edit'), 'divider', go('Delete', true)])).toBe('Edit - Delete');
  expect(said([go('Delete', true), go('Edit'), null, go('Copy')])).toBe('Edit Copy Delete');
  expect(said([go('Edit'), 'divider', go('Delete', true), go('Copy')])).toBe('Edit - Copy - Delete');
  expect(said([false, 'divider', go('Edit'), 'divider'])).toBe('Edit');
});
