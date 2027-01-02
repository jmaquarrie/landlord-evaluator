import { expect, it } from 'vitest';
import { addChange } from '../../scripts/changelog.mjs';
import changes from './changelog.json';
import { calendarDay } from './calendar.js';

it('ships unique dated changes in newest-first order', () => {
  expect(new Set(changes.map(c => c.number)).size).toBe(changes.length);
  expect(changes.every((c,i) => c.title && Number.isFinite(Date.parse(c.mergedAt)) && (!i || c.mergedAt <= changes[i-1].mergedAt))).toBe(true);
});

it('publishes only the summary, survives retries and inserts late merges in order', () => {
  const pr = { number: 4, merged_at: '2026-06-05T23:45:00Z', title: 'Title', body: 'Private details\nChangelog: New filters\nOther details' };
  const entries = addChange([], pr);
  expect(entries).toEqual([{ number: 4, title: 'New filters', mergedAt: pr.merged_at }]);
  expect(calendarDay(entries[0].mergedAt)).toBe('2026-06-06');
  expect(addChange(entries, pr)).toEqual(entries);
  expect(addChange(entries, { ...pr, number: 3, merged_at: '2026-01-01T10:00:00Z', body: null })[1].title).toBe('Title');
  expect(() => addChange([], { ...pr, merged_at: null })).toThrow();
});

it('tracks only explicit completed feedback IDs, once per release',()=>{
  const pr={number:7,title:'F-555',merged_at:'2027-01-01T00:00:00Z',body:'Feedback: F-123, F-123 F-456\nPending F-789'};
  expect(addChange([],pr)[0].feedback).toEqual([123,456]);
  expect(()=>addChange([],{...pr,body:'Feedback: F-1 through F-999'})).toThrow();
});
