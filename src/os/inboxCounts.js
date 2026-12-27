// How much waits in Inbox, for the menu (F-586): emails under To do, and calls nobody has opened.
import { useEffect, useRef } from 'react';
import { api, useLoad } from './api.js';
import { useSession } from './session.jsx';

const CHANGED = 'nectar:inbox-counts';
/** Say this after an email or a call is dealt with, so the menu catches up at once. */
export const inboxChanged = () => window.dispatchEvent(new Event(CHANGED));

/** `page` is the page you are on: the numbers are read again when you move. */
export function useInboxCounts(page) {
  const session = useSession();
  const ready = session.status === 'ready' && session.isOwner; // a manager counts as one inside their areas
  const [email, calls] = [ready && session.can('email'), ready && session.can('calls')];
  const counts = useLoad(async () => {
    const [e, c] = await Promise.all([
      email ? api.get('/api/email/counts').catch(() => null) : null,
      calls ? api.get('/api/calls/summary').catch(() => null) : null,
    ]);
    return { email: e?.open || 0, calls: c?.unread || 0 };
  }, `inbox-counts-${email}-${calls}`);
  const { reload } = counts;
  const last = useRef(page);
  useEffect(() => { if (last.current !== page) { last.current = page; reload(); } }, [page, reload]);
  useEffect(() => {
    const look = () => { if (!document.hidden) reload(); };
    const every = setInterval(look, 60000);
    window.addEventListener(CHANGED, look);
    document.addEventListener('visibilitychange', look);
    return () => { clearInterval(every); window.removeEventListener(CHANGED, look); document.removeEventListener('visibilitychange', look); };
  }, [reload]);
  return counts.data || { email: 0, calls: 0 };
}
