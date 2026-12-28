// Pages that start empty (WhatsApp, Calls, Scans, Opportunities, Outreach) wait under More until something arrives.
// The server remembers which have ever held anything (server/src/domain/pagesInUse.js, decision 221).
import { useEffect, useMemo, useRef } from 'react';
import { keep, readKept } from '../lib/remembered.js';
import { api, useLoad } from './api.js';
import { useSession } from './session.jsx';

const KEPT = 'pages-in-use';

/** The pages to keep under More, as a Set. Empty until it is known, so nothing vanishes by mistake. `page` is where you are. */
export function useUnusedPages(page) {
  const session = useSession();
  const ready = session.status === 'ready';
  const load = useLoad(async () => {
    if (!ready) return null;
    const found = await api.get('/api/pages-in-use');
    keep(KEPT, found);
    return found;
  }, `pages-in-use-${ready}`);
  const known = ready ? load.data || readKept(KEPT, {}) : {};
  const waiting = Object.keys(known).filter((id) => known[id] === false).join(' ');
  const { reload } = load;
  const last = useRef(page);
  // Look again when you move, but only while something is still waiting.
  useEffect(() => { if (last.current !== page) { last.current = page; if (waiting) reload(); } }, [page, waiting, reload]);
  return useMemo(() => new Set(waiting ? waiting.split(' ') : []), [waiting]);
}
