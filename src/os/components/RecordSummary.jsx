// Where a record stands, in a few sentences by AI, at the top of its page. Nothing shows when there is nothing to say,
// no AI is set up, or it is off in Settings › AI.
import { useEffect, useRef } from 'react';
import { Glyph } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';

const LOOKS = 8; // how often to ask again while it is being written

export default function RecordSummary({ type, id }) {
  const session = useSession();
  const show = session.status === 'ready' && session.isOwner && session.isAdmin;
  const note = useLoad(() => (show ? api.get('/api/review/record-summary', { type, id }).catch(() => null) : Promise.resolve(null)), `record-summary-${type}-${id}-${show}`);
  const looked = useRef(0);
  const { data, reload } = note;
  useEffect(() => {
    if (!data?.writing || looked.current >= LOOKS) return undefined;
    const timer = setTimeout(() => { looked.current += 1; reload(); }, 3000);
    return () => clearTimeout(timer);
  }, [data, reload]);
  if (!data?.words && !(data?.writing && looked.current < LOOKS)) return null;
  return (
    <section aria-label="Summary" className="flex items-start gap-2.5">
      <Glyph name="ai" filled className="mt-0.5 !h-4 !w-4 shrink-0 text-brand" />
      <p className="max-w-3xl text-sm leading-relaxed text-ink">{data.words || <span className="text-muted">Summing this up…</span>}</p>
    </section>
  );
}
