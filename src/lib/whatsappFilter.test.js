import { describe, expect, it } from 'vitest';
import { filterThreads, needsReply } from './whatsappFilter.js';

const threads = [
  { thread_phone: '+447700900001', contact_id: 'c1', contact_name: 'Jo Tenant', property_id: 'p1', property_name: '12 Sample Street', last_message: 'The boiler is off', last_direction: 'in', status: 'new', unread_count: 2 },
  { thread_phone: '+447700900002', contact_id: 'c2', contact_name: 'Tom Sparks', property_id: null, last_message: 'See you at ten', last_direction: 'out', status: 'replied', unread_count: 0 },
  { thread_phone: '+447700900003', contact_id: null, sender_name: 'Sam', property_id: null, last_message: 'Hello', last_direction: 'in', status: 'archived', unread_count: 0 },
];
const show = (f) => filterThreads(threads, f).map((t) => t.thread_phone.slice(-1)).join('');

describe('WhatsApp filters', () => {
  it('starts on everything that is not archived', () => expect(show()).toBe('12'));
  it('shows each kind', () => expect(['unread', 'replied', 'archived', 'all'].map((s) => show({ show: s }))).toEqual(['1', '2', '3', '123']));
  it('needs a reply when they wrote last and it is not archived', () => {
    expect(threads.map(needsReply)).toEqual([true, false, false]);
    expect(show({ show: 'all', replyOnly: true })).toBe('1');
  });
  it('narrows by contact, property and words', () => {
    expect(show({ show: 'all', who: 'unknown' })).toBe('3');
    expect(show({ who: 'known' })).toBe('12');
    expect(show({ property: 'p1' })).toBe('1');
    expect(show({ show: 'all', property: 'none' })).toBe('23');
    expect(show({ show: 'all', q: ' BOILER ' })).toBe('1');
  });
});

it('returns reminders to Active when due', () => {
  const items = [{...threads[0], remind_at:'2099-01-01T12:00:00Z'}];
  expect(filterThreads(items)).toEqual([]);
  expect(filterThreads(items,{show:'later'})).toHaveLength(1);
  items[0].remind_at = '2020-01-01T12:00:00Z';
  expect(filterThreads(items)).toHaveLength(1);
});
