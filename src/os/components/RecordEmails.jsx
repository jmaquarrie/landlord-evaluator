// The emails about one record, with a preview in place. Used on a property and on a deal.
import { useMemo, useState } from 'react';
import { Button, Card, Input, Segmented, Tag, cx } from '../../components/ui.jsx';
import { emailText } from '../../lib/emailView.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';

export const emailWhen = (ts) => new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' });

export default function RecordEmails({ query, name, empty = 'No emails linked to this property yet.', actions }) {
  const emails = useLoad(() => api.get('/api/email', { ...query, limit: 200 }), `record-emails:${JSON.stringify(query)}`);
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [expanded, setExpanded] = useState({});
  const [bodies, setBodies] = useState({});

  const rows = useMemo(() => {
    const list = emails.data || [];
    const term = q.trim().toLowerCase();
    return list.filter((e) => {
      if (filter === 'in' && e.direction === 'out') return false;
      if (filter === 'out' && e.direction !== 'out') return false;
      if (filter === 'attention' && !(e.needs_attention && !e.resolved)) return false;
      if (term) {
        const hay = [
          e.subject,
          e.from_name,
          e.from_address,
          ...(e.to_addresses || []),
          e.snippet,
          ...(e.tags || []),
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [emails.data, filter, q]);

  const toggleExpand = async (e) => {
    const next = !expanded[e.id];
    setExpanded((prev) => ({ ...prev, [e.id]: next }));
    if (next && !bodies[e.id]) {
      try {
        const detail = await api.get(`/api/email/${e.id}`);
        setBodies((prev) => ({ ...prev, [e.id]: detail?.email?.body_text ?? e.snippet ?? '' }));
      } catch {
        setBodies((prev) => ({ ...prev, [e.id]: e.snippet ?? '' }));
      }
    }
  };

  return (
    <Card
      padded={false}
      className="[&>header]:px-4 [&>header]:pt-3"
      title="Emails"
      subtitle={name ? `Linked to ${name}` : undefined}
      actions={actions || <a href="#/email" className="text-xs font-medium text-brand hover:underline">Open Email</a>}
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 sm:px-4">
        <Input
          type="search"
          value={q}
          onChange={(ev) => setQ(ev.target.value)}
          placeholder="Search these emails"
          aria-label="Search these emails"
          className="min-w-[180px] flex-1"
        />
        <Segmented
          size="sm"
          label="Email filter"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'in', label: 'Received' },
            { value: 'out', label: 'Sent' },
            { value: 'attention', label: 'Needs attention' },
          ]}
        />
      </div>
      <div className="px-3 sm:px-4"><ErrorNotice error={emails.error} onRetry={emails.reload} /></div>
      {emails.loading ? (
        <Loading />
      ) : rows.length === 0 ? (
        <p className="p-4 text-center text-sm text-muted">
          {(emails.data || []).length ? 'No emails match these filters.' : empty}
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((e) => {
            const isOpen = !!expanded[e.id];
            const attentionActive = Boolean(e.needs_attention && !e.resolved);
            const urgent = attentionActive && e.attention_level === 'urgent';
            return (
              <li key={e.id} className={cx('px-3 py-2.5 sm:px-4', urgent ? 'border-l-4 border-l-rose-500 bg-rose-50/30' : attentionActive ? 'border-l-4 border-l-amber-400 bg-amber-50/20' : '')}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <button type="button" onClick={() => toggleExpand(e)} aria-expanded={isOpen} className="min-w-0 flex-1 text-left">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-ink">{e.subject || '(no subject)'}</span>
                      <Tag tone={e.direction === 'out' ? 'accent' : 'neutral'}>{e.direction === 'out' ? 'Sent' : 'Received'}</Tag>
                      {attentionActive && (
                        <Tag tone={urgent ? 'danger' : 'warning'} title={e.attention_reason || ''}>
                          {urgent ? 'Urgent' : 'Needs attention'}
                        </Tag>
                      )}
                      {e.status === 'done' && <Tag tone="success">Done</Tag>}
                      {e.files > 0 && <Tag>{e.files} file{e.files === 1 ? '' : 's'}</Tag>}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-muted">
                      {e.direction === 'out' ? `To ${(e.to_addresses || []).join(', ')}` : (e.from_name || e.from_address)}
                      {' · '}{emailWhen(e.received_at)}
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button size="sm" variant="ghost" onClick={() => toggleExpand(e)}>
                      {isOpen ? 'Hide' : 'Preview'}
                    </Button>
                    <a href={`#/email/${e.id}`} className="text-xs font-medium text-brand hover:underline">
                      Open
                    </a>
                  </div>
                </div>
                {isOpen && (
                  <div className="mt-2 rounded-lg border border-line bg-paper p-2.5 text-xs text-ink">
                    <p className="whitespace-pre-wrap break-words leading-relaxed">
                      {emailText(bodies[e.id] ?? e.snippet) || '(no message text)'}
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
