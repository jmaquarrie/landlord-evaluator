import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api.js';
import { syncCalendar, syncCalendarEdit } from './calendarSync.js';

vi.mock('./api.js', () => ({ api: { post: vi.fn(), get: vi.fn() } }));
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks(); });

it('recovers from a gateway failure while checking progress without repeating the sync', async () => {
  vi.useFakeTimers();
  api.post.mockResolvedValue({ job: 'example', pending: true });
  api.get.mockRejectedValueOnce({ status: 502 }).mockResolvedValueOnce({ pending: true })
    .mockResolvedValueOnce({ pending: false, result: { asked: true } });
  const result = syncCalendar('inbound');
  await vi.runAllTimersAsync();
  expect(await result).toEqual({ asked: true });
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.get).toHaveBeenCalledTimes(3);
});

it('does not report success or retry if the initial response was lost', async () => {
  api.post.mockRejectedValueOnce({ status: 502 });
  await expect(syncCalendar('outbound')).rejects.toThrow('Check the last n8n execution');
  expect(api.post).toHaveBeenCalledTimes(1);
});

it('uses a background receipt for calendar edits and reports a rejected webhook', async () => {
  api.post.mockResolvedValueOnce({ ok: false, status: 502 });
  await expect(syncCalendarEdit()).rejects.toThrow('n8n');
  expect(api.post).toHaveBeenCalledWith('/api/calendar/sync-outbound', { background: true, changed: true });
  expect(api.post).toHaveBeenCalledOnce();
});
