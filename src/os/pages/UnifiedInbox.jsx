import { useState } from 'react';
import { RefreshButton, Card, Select, TextInput, Tag } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading, PageHeader } from '../components.jsx';

export default function UnifiedInbox() {
  const session = useSession();
  const [channel, setChannel] = useState('');
  const [q, setQ] = useState('');
  const email = useLoad(() => api.get('/api/email', { conversations: 'true', limit: 100 }), 'feed-email', { topics: ['email'] });
  const phone = useLoad(
    () => (session.isOwner && session.can('calls') ? api.get('/api/calls', { media: 'all', limit: 100 }) : Promise.resolve([])),
    'feed-phone',
    { topics: ['calls'] },
  );
  const wa = useLoad(
    () => (session.isOwner && session.canOpen('whatsapp') ? api.get('/api/whatsapp/threads', { limit: 100 }) : Promise.resolve([])),
    'feed-wa',
    { topics: ['whatsapp'] },
  );
  const sources = [email, phone, wa];
  const rows = [
    ...(email.data || []).map((e) => ({
      kind: 'Email',
      at: e.received_at,
      name: e.known_contact?.name || (e.direction === 'out' ? e.to_addresses?.join(', ') : e.from_name || e.from_address),
      text: e.subject,
      href: '#/email/' + e.id,
    })),
    ...(phone.data || []).map((c) => ({
      kind: c.media === 'sms' ? 'SMS' : 'Calls',
      at: c.started_at,
      name: c.contact_name || c.contact_phone || (c.direction === 'outbound' ? c.to_number : c.from_number),
      text: c.summary || c.status,
      href: '#/calls/' + c.id,
    })),
    ...(wa.data || []).map((t) => ({
      kind: 'WhatsApp',
      at: t.last_at,
      name: t.contact_name || t.sender_name || t.thread_phone,
      text: t.last_message,
      href: '#/whatsapp/' + encodeURIComponent(t.thread_phone),
    })),
  ]
    .filter((r) => (!channel || channel === r.kind) && [r.name, r.text].join(' ').toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return (
    <div className="space-y-3">
      <PageHeader title="All messages" />
      <Card title="Recent conversations and calls" actions={<RefreshButton onClick={() => sources.forEach((s) => s.reload())} />}>
        <div className="grid gap-2 sm:grid-cols-2">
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
          <a key={r.href} href={r.href} className="flex items-center gap-3 border-t border-line py-3 text-sm hover:bg-paper">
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
  );
}
