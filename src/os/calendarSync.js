import { api } from './api.js';

// Only retry the status read. The webhook may already have sent calendar changes.
export async function syncCalendar(direction, options = {}) {
  let state;
  const unknown = 'Calendar sync could not be confirmed. Check the last n8n execution and refresh the calendar before trying again.';
  try {
    state = await api.post('/api/calendar/sync-' + direction, { ...options, background: true });
  } catch (error) {
    if ([502, 503, 504].includes(error.status) || !error.status) throw new Error(unknown);
    throw error;
  }
  if (!state.job) return state;
  const job = state.job;
  // A change may be waiting behind an in-progress outbound snapshot.
  const attempts = direction === 'outbound' && options.changed ? 110 : 60;
  for (let i = 0; i < attempts; i++) {
    await new Promise((resolve) => setTimeout(resolve, i ? 1000 : 300));
    try {
      state = await api.get('/api/calendar/sync-status/' + job);
    } catch (error) {
      if ([502, 503, 504].includes(error.status) || !error.status) continue;
      throw error;
    }
    if (state.failure) throw new Error(state.failure);
    if (!state.pending) return state.result;
  }
  throw new Error(unknown);
}

// A local save can succeed while its calendar delivery fails.
export async function syncCalendarEdit() {
  const result = await syncCalendar('outbound', { changed: true });
  if (result?.skipped) throw new Error(result.reason || 'Calendar sync is off.');
  if (!result?.ok) throw new Error('Check the last calendar execution in n8n before trying again.');
}
