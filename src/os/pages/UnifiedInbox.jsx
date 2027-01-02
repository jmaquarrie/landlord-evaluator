import { useImportant } from '../components/ImportantContacts.jsx';
import { lazy } from 'react';
const Email = lazy(() => import('./EmailPage.jsx'));
const Calls = lazy(() => import('./CallsInboxPage.jsx'));
const Whatsapp = lazy(() => import('./WhatsappPage.jsx'));
import { useState } from 'react';
import { RefreshButton, Card, Select, TextInput, Tag } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading, PageHeader } from '../components.jsx';

export default function UnifiedInbox({ source, selected }) {
  const session = useSession();
  const [channel, setChannel] = useState('');
  const [q, setQ] = useState('');
  const email = useLoad(() => api.get('/api/email', { conversations: 'true', limit: 100 }), 'feed-email', { topics: ['email'] });
  const phone = useLoad(
    () =>
      session.isOwner && session.can('calls')
        ? api.get('/api/calls', { media: 'all', inbox: 'new,read,forwarded,actioned', limit: 100 })
        : Promise.resolve([]),
    'feed-phone',
    { topics: ['calls'] },
  );
  const wa = useLoad(
    () => (session.isOwner && session.canOpen('whatsapp') ? api.get('/api/whatsapp/threads', { limit: 100 }) : Promise.resolve([])),
    'feed-wa',
    { topics: ['whatsapp'] },
  );
  const sources = [email, phone, wa];
  const { order, highlight } = useImportant();
  const Detail =
    source === 'email'
      ? Email
      : source && session.isOwner && session.canOpen(source) && (source === 'calls' ? Calls : source === 'whatsapp' ? Whatsapp : null);
  const rows = order(
    [
      ...(email.data || []).map((e) => ({
        ...e,
        kind: 'Email',
        at: e.received_at,
        name: e.known_contact?.name || (e.direction === 'out' ? e.to_addresses?.join(', ') : e.from_name || e.from_address),
        text: e.subject,
        href: '#/inbox/email/' + e.id,
      })),
      ...(phone.data || []).map((c) => ({
        ...c,
        kind: c.media === 'sms' ? 'SMS' : 'Calls',
        at: c.started_at,
        name: c.contact_name || c.contact_phone || (c.direction === 'outbound' ? c.to_number : c.from_number),
        text: c.summary || c.status,
        href: '#/inbox/calls/' + c.id,
      })),
      ...(wa.data || []).map((t) => ({
        ...t,
        kind: 'WhatsApp',
        at: t.last_at,
        name: t.contact_name || t.sender_name || t.thread_phone,
        text: t.last_message,
        href: '#/inbox/whatsapp/' + encodeURIComponent(t.thread_phone),
      })),
    ]
      .filter((r) => (!channel || channel === r.kind) && [r.name, r.text].join(' ').toLowerCase().includes(q.trim().toLowerCase()))
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
  );
  return (
    <div className="space-y-3">
      {!selected && <PageHeader title="Inbox" />}
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(275px,30%)_minmax(0,1fr)]">
        <div className={'min-w-0 lg:max-h-[calc(100dvh-145px)] lg:overflow-y-auto ' + (selected ? 'max-lg:hidden' : '')}>
          <Card title="Inbox" actions={<RefreshButton onClick={() => sources.forEach((s) => s.reload())} />}>
            <div className="grid gap-2 grid-cols-1">
              <TextInput label="Search recent items" value={q} onChange={setQ} />
              <Select
                label="Channel"
                value={channel}
                onChange={setChannel}
                options={[
                  { value: '', label: 'All channels' },
                  ...['Email', 'WhatsApp', 'Calls', 'SMS']
                    .filter((x) => x === 'Email' || (session.isOwner && session.canOpen(x === 'WhatsApp' ? 'whatsapp' : 'calls')))
                    .map((label) => ({ value: label, label })),
                ]}
              />
            </div>
            <p className="my-2 text-xs text-muted">
              Across all properties · Latest 100 email conversations, 100 WhatsApp chats and 100 calls or texts
            </p>
            {sources.map((s, i) => (
              <ErrorNotice key={i} error={s.error} onRetry={s.reload} />
            ))}
            {sources.some((s) => s.loading) ? <Loading /> : !rows.length && <p>No matching items.</p>}
            {rows.map((r) => (
              <a
                key={r.href}
                href={r.href}
                aria-current={r.href === window.location.hash ? 'page' : undefined}
                className={
                  'flex items-center gap-2 border-t border-line p-2 text-sm hover:bg-paper aria-[current=page]:bg-brand-soft aria-[current=page]:shadow-[inset_2px_0_0_rgb(var(--brand))] ' +
                  highlight(r)
                }
              >
                <Tag>{r.kind}</Tag>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{r.name || 'Unknown'}</span>
                  <span className="block truncate text-muted">{r.text}</span>
                </span>
                <span className="text-xs text-muted">
                  {r.at && new Date(r.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                </span>
              </a>
            ))}
          </Card>
        </div>
        <div className="min-w-0">
          {selected && Detail ? (
            <>
              <a href="#/inbox" className="text-sm text-brand">
                ‹ Inbox
              </a>
              <Detail embedded key={source + selected} id={selected} />
            </>
          ) : (
            <p className="hidden p-6 text-sm text-muted lg:block">Select a message or call.</p>
          )}
        </div>
      </div>
    </div>
  );
}
