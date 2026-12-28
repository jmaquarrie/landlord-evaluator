import { expect, it } from 'vitest';
import { waitingIds } from './taskChain.js';

const t = (id, more = {}) => ({ id, ...more });

it('knows which open tasks have to wait', () => {
  const tasks = [
    t('a'), t('b', { depends_on: ['a'] }), t('b1', { parent_id: 'b' }), // part of a task that waits
    t('done', { done_at: '2026-12-01' }), t('c', { depends_on: ['done'] }), // what it waited for is finished
    t('d', { depends_on: ['deleted'] }), t('e', { depends_on: ['a'], done_at: '2026-12-02' }),
  ];
  expect([...waitingIds(tasks)]).toEqual(['b', 'b1']);
});

it('is not caught out by two tasks that are part of each other', () => {
  expect([...waitingIds([t('a', { parent_id: 'b' }), t('b', { parent_id: 'a' })])]).toEqual([]);
});
