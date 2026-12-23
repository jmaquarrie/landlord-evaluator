import { expect, it } from 'vitest';
import { matchPayments } from './bankMatch.js';

const pay = (id, amount, date, entity_id = 'a') => ({ id, amount, date, entity_id });

it('matches the same company, amount to the penny and a sensible date, nearest first', () => {
  const list = [pay('late', -145.5, '2026-12-20'), pay('near', -145.5, '2026-11-03'), pay('penny', -145.49, '2026-11-03'), pay('in', 145.5, '2026-11-03'),
    pay('other', -145.5, '2026-11-03', 'b'), pay('before', -145.5, '2026-10-01'), pay('old', -145.5, '2027-03-01')];
  expect(matchPayments(list, { amount: 145.5, date: '2026-11-01', entityId: 'a' }).map((p) => p.id)).toEqual(['near', 'late']);
  expect(matchPayments(list, { amount: '', date: '2026-11-01', entityId: 'a' })).toEqual([]);
  expect(matchPayments(list, { amount: 145.5, date: '', entityId: 'a' })).toEqual([]);
  expect(matchPayments(list, { amount: 145.5, date: '2026-11-01', entityId: null })).toEqual([]);
});
