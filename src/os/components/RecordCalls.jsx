import useMessagePages from './useMessagePages.js';
// The calls about one deal (F-503). Each opens on the Calls page, with its transcript and recording.
import { Button, Card, Tag } from '../../components/ui.jsx';
import { ErrorNotice, Loading } from '../components.jsx';
import { DirectionIcon, formatCallShortTime, formatDuration } from './CallsInbox.jsx';

export default function RecordCalls({ query, empty, actions }) {
  const calls = useMessagePages('/api/calls', { ...query, sort: 'recent' });
  const rows = calls.data;
  return (
    <Card title={calls.data ? `Calls (${rows.length}${calls.more ? '+' : ''})` : 'Calls'} actions={actions}>
      <ErrorNotice error={calls.error} onRetry={calls.reload} />
      {calls.loading ? <Loading /> : !rows.length ? !calls.error && <p className="text-sm text-muted">{empty}</p> : (
        <ul className="divide-y divide-line">
          {rows.map((c) => (
            <li key={c.id}>
              <a href={`#/calls/${encodeURIComponent(c.id)}`} className="group -mx-1 flex min-h-[44px] items-start gap-2.5 rounded-lg px-1 py-2 hover:bg-paper/70">
                <span className="mt-0.5 shrink-0"><DirectionIcon direction={c.direction} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink group-hover:text-brand">
                    {c.contact_name || (c.direction === 'inbound' ? c.from_number : c.to_number) || 'Unknown number'}
                  </span>
                  {c.summary && <span className="line-clamp-2 text-xs text-muted">{c.summary}</span>}
                </span>
                <span className="shrink-0 text-right text-2xs tabular-nums text-muted">
                  <span className="block">{formatCallShortTime(c.started_at || c.created_at)}</span>
                  {c.duration_sec > 0 && <span className="block">{formatDuration(c.duration_sec)}</span>}
                </span>
                {c.inbox_state === 'unread' && <Tag tone="accent">New</Tag>}
              </a>
            </li>
          ))}
        </ul>
      )}
      {calls.more && <Button disabled={calls.busy} onClick={calls.next}>Show more</Button>}
    </Card>
  );
}
