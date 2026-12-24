// Reads a task and an event out of a call for the forms that add them (F-442). Nothing is saved.
import { useEffect, useState } from 'react';
import { api } from './api.js';

/** Calls `fill(details)` once they are read. Returns 'reading', 'ai', 'summary' or null. */
export function useCallDetails(callId, about, fill) {
  const [state, setState] = useState(callId ? 'reading' : null);
  useEffect(() => {
    if (!callId) return undefined;
    let live = true;
    setState('reading');
    api.post(`/api/calls/${encodeURIComponent(callId)}/details`, about ? { about } : {})
      .then((d) => { if (live) { fill(d); setState(d.read_by); } })
      .catch(() => { if (live) setState(null); });
    return () => { live = false; };
  }, [callId, about]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

export const CALL_READ_NOTE = {
  reading: 'Reading the call for details…',
  ai: 'Filled in from the call by AI. Check it before you save.',
  summary: 'Filled in from the call summary.',
};
