// "From email: ..." on a record made from an email, with a link back to it (F-360).
import { Glyph } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { dayMonth } from '../format.js';
import { useSession } from '../session.jsx';

/** @param {{ type: string, id: string }} props  `type` is the resource name, such as 'deals' or 'viewings' */
export default function SourceEmails({ type, id, className = '' }) {
  const { isOwner, can, status } = useSession();
  const on = isOwner && can('email') && status === 'ready' && !!id;
  // Email is the owner's, and a deal can be open before it has reached the server: no link is not an error.
  const found = useLoad(() => (on ? api.get(`/api/email/from/${type}/${encodeURIComponent(id)}`).catch(() => null) : Promise.resolve(null)), `from-email-${on}-${type}-${id}`);
  const emails = found.data?.emails || [];
  if (!emails.length) return null;
  return (
    <p className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs ${className}`}>
      {emails.map((e) => (
        <a key={e.id} href={`#/email/${encodeURIComponent(e.id)}`} className="inline-flex min-w-0 max-w-full items-center gap-1.5 font-medium text-brand hover:underline">
          <Glyph name="mail" className="shrink-0" />
          <span className="truncate">From email: {e.subject || '(no subject)'}</span>
          <span className="shrink-0 font-normal text-muted">{dayMonth(e.received_at)}</span>
        </a>
      ))}
    </p>
  );
}
