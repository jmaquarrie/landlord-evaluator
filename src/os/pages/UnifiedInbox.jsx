import { Suspense, lazy, useState } from 'react';
import { Avatar, BackLink, EmptyState, Glyph, RefreshButton, Tag, cx } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, SkeletonDetail, SkeletonList } from '../components.jsx';
import { ListFrame } from '../components/ListBar.jsx';
import InboxBar, { withCount } from '../components/InboxBar.jsx';
import { useImportant } from '../components/ImportantContacts.jsx';

const Email = lazy(() => import('./EmailPage.jsx'));
const Calls = lazy(() => import('./CallsInboxPage.jsx'));
const Whatsapp = lazy(() => import('./WhatsappPage.jsx'));

const CHANNEL_META = {
  Email: { icon: 'mail', tone: 'info' },
  WhatsApp: { icon: 'chat', tone: 'success' },
  SMS: { icon: 'chat', tone: 'warning' },
  Calls: { icon: 'phone', tone: 'accent' },
};

const formatAt = (v) =>
  v ? new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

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

  const allItems = order(
    [
      ...(email.data || []).map((e) => ({
        ...e,
        kind: 'Email',
        at: e.received_at,
        name: e.known_contact?.name || (e.direction === 'out' ? e.to_addresses?.join(', ') : e.from_name || e.from_address),
        text: e.subject || '(no subject)',
        snippet: e.snippet || '',
        unread: e.status === 'new',
        href: '#/inbox/email/' + e.id,
      })),
      ...(phone.data || []).map((c) => ({
        ...c,
        kind: c.media === 'sms' ? 'SMS' : 'Calls',
        at: c.started_at,
        name: c.contact_name || c.contact_phone || (c.direction === 'outbound' ? c.to_number : c.from_number),
        text: c.summary || c.status || (c.media === 'sms' ? 'Text message' : 'Phone call'),
        snippet: '',
        unread: c.inbox === 'new',
        href: '#/inbox/calls/' + c.id,
      })),
      ...(wa.data || []).map((t) => ({
        ...t,
        kind: 'WhatsApp',
        at: t.last_at,
        name: t.contact_name || t.sender_name || t.thread_phone,
        text: t.last_message || 'WhatsApp message',
        snippet: '',
        unread: Number(t.unread_count || 0) > 0,
        href: '#/inbox/whatsapp/' + encodeURIComponent(t.thread_phone),
      })),
    ].sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0)),
  );

  const counts = {
    all: allItems.length,
    Email: allItems.filter((r) => r.kind === 'Email').length,
    WhatsApp: allItems.filter((r) => r.kind === 'WhatsApp').length,
    SMS: allItems.filter((r) => r.kind === 'SMS').length,
    Calls: allItems.filter((r) => r.kind === 'Calls').length,
  };

  const rows = allItems.filter(
    (r) =>
      (!channel || channel === r.kind) &&
      (!q.trim() || [r.name, r.text, r.snippet, r.kind].join(' ').toLowerCase().includes(q.trim().toLowerCase())),
  );

  const tabs = [
    { value: '', label: withCount('All', counts.all) },
    { value: 'Email', label: withCount('Email', counts.Email) },
    ...(session.isOwner && session.canOpen('whatsapp') ? [{ value: 'WhatsApp', label: withCount('WhatsApp', counts.WhatsApp) }] : []),
    ...(session.isOwner && session.canOpen('calls')
      ? [
          { value: 'SMS', label: withCount('SMS', counts.SMS) },
          { value: 'Calls', label: withCount('Calls', counts.Calls) },
        ]
      : []),
  ];

  const loading = sources.some((s) => s.loading && !s.data);
  const currentHash = source && selected ? `#/inbox/${source}/${source === 'whatsapp' ? encodeURIComponent(selected) : selected}` : '';

  return (
    <div className="space-y-3">
      <InboxBar
        name="Inbox"
        show={{ value: channel, options: tabs, onChange: setChannel }}
        search={{ label: 'Search email, WhatsApp, SMS and calls', value: q, onChange: setQ }}
        onClear={q || channel ? () => { setQ(''); setChannel(''); } : undefined}
        hideOnPhone={Boolean(selected)}
      >
        <RefreshButton onClick={() => sources.forEach((s) => s.reload())} />
      </InboxBar>

      {sources.map((s, i) => (
        <ErrorNotice key={i} error={s.error} onRetry={s.reload} />
      ))}

      <ListFrame>
        <div className="grid min-h-[calc(100dvh-165px)] lg:grid-cols-[minmax(300px,34%)_minmax(0,1fr)]">
          {/* Left pane: unified chronological comms list */}
          <div
            className={cx(
              'min-w-0 lg:max-h-[calc(100dvh-165px)] lg:overflow-y-auto lg:border-r lg:border-line',
              selected ? 'max-lg:hidden' : '',
            )}
          >
            {loading ? (
              <div className="p-3">
                <SkeletonList rows={8} />
              </div>
            ) : !rows.length ? (
              <div className="p-6">
                <EmptyState
                  title="All done"
                  body="No matching emails, WhatsApp chats, SMS messages, or calls."
                />
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {rows.map((r) => {
                  const meta = CHANNEL_META[r.kind] || CHANNEL_META.Email;
                  const active = r.href === currentHash || r.href === window.location.hash;
                  return (
                    <li key={r.href} className={highlight(r)}>
                      <a
                        href={r.href}
                        aria-current={active ? 'page' : undefined}
                        className={cx(
                          'flex items-start gap-2.5 px-3 py-2.5 text-sm transition hover:bg-paper/70',
                          active && 'bg-brand-soft/45 shadow-[inset_2px_0_0_rgb(var(--brand))]',
                        )}
                      >
                        <Avatar name={r.name || '?'} size="sm" className="mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className={cx('truncate text-sm text-ink', r.unread ? 'font-semibold' : 'font-medium')}>
                              {r.name || 'Unknown'}
                            </span>
                            <span className="shrink-0 text-xs tabular-nums text-muted">{formatAt(r.at)}</span>
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5">
                            <Tag tone={meta.tone} soft className="shrink-0">
                              <Glyph name={meta.icon} className="!h-3 !w-3" />
                              {r.kind}
                            </Tag>
                            <span className={cx('min-w-0 truncate text-xs', r.unread ? 'font-medium text-ink' : 'text-muted')}>
                              {r.text}
                            </span>
                          </div>
                        </div>
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Right pane: full native viewer for Email, WhatsApp, SMS or Call */}
          <div className={cx('min-w-0 lg:max-h-[calc(100dvh-165px)] lg:overflow-y-auto', !selected ? 'max-lg:hidden' : '')}>
            {selected && Detail ? (
              <div className="p-3 sm:p-4">
                <div className="mb-2 lg:hidden">
                  <BackLink href="#/inbox">Inbox</BackLink>
                </div>
                <Suspense fallback={<SkeletonDetail />}>
                  <Detail embedded key={`${source}:${selected}`} id={selected} />
                </Suspense>
              </div>
            ) : (
              <div className="hidden h-full items-center justify-center p-8 lg:flex">
                <EmptyState
                  title="Select a conversation"
                  body="Choose any email, WhatsApp chat, SMS, or call on the left to read and reply."
                />
              </div>
            )}
          </div>
        </div>
      </ListFrame>
    </div>
  );
}
