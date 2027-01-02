import { Suspense, lazy, useState } from 'react';
import { Avatar, BackLink, Button, EmptyState, Glyph, RefreshButton, Tag, TextButton, cx } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, SkeletonDetail, SkeletonList } from '../components.jsx';
import { ListFrame } from '../components/ListBar.jsx';
import InboxBar, { InboxCount, withCount } from '../components/InboxBar.jsx';
import { useImportant } from '../components/ImportantContacts.jsx';
import { CommsNewMenu, CommsObjectActions } from '../components/CommsActions.jsx';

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
  const [needsAttention, setNeedsAttention] = useState(false);
  const [q, setQ] = useState('');
  const [checked, setChecked] = useState(() => new Set());
  const [archivedKeys, setArchivedKeys] = useState(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkErr, setBulkErr] = useState(null);

  const [limit, setLimit] = useState(100);
  const email = useLoad(() => api.get('/api/email', { status: 'open', conversations: 'true', limit }), 'feed-email-' + limit, { topics: ['email'] });
  const phone = useLoad(
    () =>
      session.isOwner && session.can('calls')
        ? api.get('/api/calls', { media: 'all', inbox: 'new,read', limit })
        : Promise.resolve([]),
    'feed-phone-' + limit,
    { topics: ['calls'] },
  );
  const wa = useLoad(
    () => (session.isOwner && session.canOpen('whatsapp') ? api.get('/api/whatsapp/threads', { archived: 'false', limit }) : Promise.resolve([])),
    'feed-wa-' + limit,
    { topics: ['whatsapp'] },
  );

  const sources = [email, phone, wa];
  const reloadAll = () => sources.forEach((s) => s.reload());
  const { order, highlight } = useImportant();

  const Detail =
    source === 'email'
      ? Email
      : source && session.isOwner && session.canOpen(source) && (source === 'calls' ? Calls : source === 'whatsapp' ? Whatsapp : null);

  const allItems = order(
    [
      ...(email.data || []).map((e) => ({
        ...e,
        key: `email:${e.id}`,
        src: 'email',
        rawId: e.id,
        kind: 'Email',
        at: e.received_at,
        name: e.known_contact?.name || (e.direction === 'out' ? e.to_addresses?.join(', ') : e.from_name || e.from_address),
        contactId: e.known_contact?.id || e.contact_id || null,
        contactEmail: e.known_contact?.email || (e.direction === 'out' ? e.to_addresses?.[0] : e.from_address) || '',
        contactPhone: e.known_contact?.phone || '',
        text: e.subject || '(no subject)',
        preview: [e.subject, e.snippet].filter(Boolean).join(' — '),
        unread: e.status === 'new',
        attention: Boolean(e.attention || e.status === 'new'),
        href: '#/inbox/email/' + e.id,
      })),
      ...(phone.data || []).map((c) => ({
        ...c,
        key: `calls:${c.id}`,
        src: 'calls',
        rawId: c.id,
        kind: c.media === 'sms' ? 'SMS' : 'Calls',
        at: c.started_at,
        name: c.contact_name || c.contact_phone || (c.direction === 'outbound' ? c.to_number : c.from_number),
        contactId: c.contact_id || null,
        contactEmail: c.contact_email || '',
        contactPhone: c.contact_phone || (c.direction === 'outbound' ? c.to_number : c.from_number) || '',
        text: c.summary || c.status || (c.media === 'sms' ? 'Text message' : 'Phone call'),
        preview: c.summary || c.transcript || c.status || (c.media === 'sms' ? 'Text message' : 'Phone call'),
        unread: c.inbox === 'new',
        attention: c.inbox === 'new',
        href: '#/inbox/calls/' + c.id,
      })),
      ...(wa.data || []).map((t) => ({
        ...t,
        key: `whatsapp:${t.thread_phone}`,
        src: 'whatsapp',
        rawId: t.thread_phone,
        kind: 'WhatsApp',
        at: t.last_at,
        name: t.contact_name || t.sender_name || t.thread_phone,
        contactId: t.contact_id || null,
        contactEmail: t.contact_email || '',
        contactPhone: t.thread_phone || '',
        text: t.last_message || 'WhatsApp message',
        preview: t.last_message || 'WhatsApp message',
        unread: Number(t.unread_count || 0) > 0,
        attention: Number(t.unread_count || 0) > 0,
        href: '#/inbox/whatsapp/' + encodeURIComponent(t.thread_phone),
      })),
    ]
      .filter((r) => !archivedKeys.has(r.key))
      .sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0)),
  );

  const rows = allItems.filter(
    (r) =>
      (!channel || channel === r.kind) &&
      (!needsAttention || r.attention) &&
      (!q.trim() || [r.name, r.preview, r.kind].join(' ').toLowerCase().includes(q.trim().toLowerCase())),
  );

  const tabs = [{ value: '', label: withCount('Active', allItems.length) }];

  const loading = sources.some((s) => s.loading && !s.data);
  const currentHash = source && selected ? `#/inbox/${source}/${source === 'whatsapp' ? encodeURIComponent(selected) : selected}` : '';
  const activeItem = allItems.find((r) => r.href === currentHash || (source && selected && r.src === source && String(r.rawId) === String(selected))) || null;

  const toggleOne = (key) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const allChecked = rows.length > 0 && rows.every((r) => checked.has(r.key));
  const toggleAll = () => {
    if (allChecked) setChecked(new Set());
    else setChecked(new Set(rows.map((r) => r.key)));
  };

  const bulkArchive = async () => {
    const picked = rows.filter((r) => checked.has(r.key));
    if (!picked.length) return;
    setBulkBusy(true);
    setBulkErr(null);
    const keys = picked.map((r) => r.key);
    setArchivedKeys((prev) => new Set([...prev, ...keys]));
    setChecked(new Set());
    try {
      const emailIds = picked.filter((r) => r.src === 'email').map((r) => r.rawId);
      const callIds = picked.filter((r) => r.src === 'calls').map((r) => r.rawId);
      const waPhones = picked.filter((r) => r.src === 'whatsapp').map((r) => r.rawId);
      await Promise.all([
        emailIds.length ? api.post('/api/email/bulk', { ids: emailIds, action: 'archive' }) : Promise.resolve(),
        ...callIds.map((id) => api.patch(`/api/calls/${encodeURIComponent(id)}`, { inbox: 'archived' }).catch(() => null)),
        ...waPhones.map((p) => api.post(`/api/whatsapp/threads/${encodeURIComponent(p)}/archive`, {}).catch(() => null)),
      ]);
      reloadAll();
    } catch (e) {
      setArchivedKeys((prev) => {
        const next = new Set(prev);
        keys.forEach((k) => next.delete(k));
        return next;
      });
      setBulkErr(e);
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <InboxBar
        name="All Messages"
        show={{ value: channel, options: tabs, onChange: setChannel }}
        chips={[{ label: 'Needs attention', active: needsAttention, count: allItems.filter((r) => r.attention).length, onClick: () => setNeedsAttention((v) => !v) }]}
        search={{ label: 'Search all messages', value: q, onChange: setQ }}
        onClear={q || needsAttention ? () => { setQ(''); setNeedsAttention(false); } : undefined}
        hideOnPhone={Boolean(selected)}
      >
        <RefreshButton onClick={reloadAll} />
      </InboxBar>

      {bulkErr && <ErrorNotice error={bulkErr} />}
      {sources.map((s, i) => (
        <ErrorNotice key={i} error={s.error} onRetry={s.reload} />
      ))}

      <ListFrame>
        <div className="grid min-h-[calc(100dvh-165px)] lg:grid-cols-[minmax(310px,35%)_minmax(0,1fr)]">
          {/* Left pane: unified chronological comms list with checkboxes & 2-line previews */}
          <div
            className={cx(
              'min-w-0 lg:max-h-[calc(100dvh-165px)] lg:overflow-y-auto lg:border-r lg:border-line',
              selected ? 'max-lg:hidden' : '',
            )}
          >
            {checked.size > 0 ? (
              <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-line bg-paper px-3 py-2 text-xs">
                <label className="flex items-center gap-2 font-medium text-ink">
                  <input type="checkbox" checked={allChecked} onChange={toggleAll} className="accent-brand" />
                  {checked.size} selected
                </label>
                <div className="flex items-center gap-2">
                  <Button disabled={bulkBusy} onClick={bulkArchive}>
                    {bulkBusy ? 'Archiving…' : 'Archive'}
                  </Button>
                  <TextButton onClick={() => setChecked(new Set())}>Clear</TextButton>
                </div>
              </div>
            ) : (
              <InboxCount n={rows.length} one="message" />
            )}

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
                  const isChecked = checked.has(r.key);
                  return (
                    <li
                      key={r.href}
                      className={cx(
                        'flex items-start gap-2 px-3 py-2.5 transition hover:bg-paper/70',
                        (active || isChecked) && 'bg-brand-soft/45 shadow-[inset_2px_0_0_rgb(var(--brand))]',
                        highlight(r),
                      )}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.name || r.kind}`}
                        checked={isChecked}
                        onChange={() => toggleOne(r.key)}
                        className="mt-1.5 shrink-0 accent-brand"
                      />
                      <a
                        href={r.href}
                        aria-current={active ? 'page' : undefined}
                        className="flex min-w-0 flex-1 items-start gap-2.5 text-sm"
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
                          </div>
                          <p className={cx('mt-1 line-clamp-2 text-xs leading-snug', r.unread ? 'font-medium text-ink' : 'text-muted')}>
                            {r.preview}
                          </p>
                        </div>
                      </a>
                    </li>
                  );
                })}
                {sources.some(s=>s.data?.length>=limit)&&<li className="p-2 text-xs text-muted">{limit<500?<Button disabled={sources.some(s=>s.loading)} onClick={()=>setLimit(n=>n+100)}>Load older messages</Button>:'Showing up to 500 per channel. Open the individual channel for earlier history.'}</li>}
              </ul>
            )}
          </div>

          {/* Right pane: full native viewer + smart follow-up Actions button */}
          <div className={cx('min-w-0 lg:max-h-[calc(100dvh-165px)] lg:overflow-y-auto', !selected ? 'max-lg:hidden' : '')}>
            {selected && Detail ? (
              <div className="p-3 sm:p-4">
                <div className="mb-2 flex items-center justify-between gap-2 border-b border-line pb-2">
                  <div className="flex items-center gap-2">
                    <span className="lg:hidden">
                      <BackLink href="#/inbox">Inbox</BackLink>
                    </span>
                    {activeItem && (
                      <span className="text-xs font-medium text-muted">
                        {activeItem.kind} · {activeItem.name || 'Unknown'}
                      </span>
                    )}
                  </div>
                  {activeItem && (
                    <CommsObjectActions
                      contactId={activeItem.contactId}
                      name={activeItem.name || ''}
                      email={activeItem.contactEmail || ''}
                      phone={activeItem.contactPhone || ''}
                      onDone={reloadAll}
                    />
                  )}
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
