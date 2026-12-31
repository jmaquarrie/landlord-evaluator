import { useState } from 'react';
import { Button, Card } from '../../components/ui.jsx';
import useMessagePages from './useMessagePages.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { useSession } from '../session.jsx';

const titles = { calls: 'Calls & SMS', whatsapp: 'WhatsApp', all: 'Combined timeline' };

export default function PropertyMessages({ propertyId, channel }) {
  const session = useSession();
  const [count, setCount] = useState(10);
  const query = { property_id: propertyId };
  const mail = session.can('email');
  const phone = session.can('calls') && channel !== 'whatsapp';
  const emails = useMessagePages(mail && channel === 'all' && '/api/email', query);
  const calls = useMessagePages(phone && '/api/calls', { ...query, media: 'calls', sort: 'recent' });
  const sms = useMessagePages(phone && '/api/calls', { ...query, media: 'sms', sort: 'recent' });
  const texts = useMessagePages(mail && channel !== 'calls' && '/api/whatsapp/threads', { ...query, messages: 'true' });
  const sources = [emails, calls, sms, texts];
  const loading = sources.some(s => s.loading || s.busy);
  const failure = sources.find(s => s.error);
  const rows = [
    ...emails.data.map(e => ['Email', e.id, e.received_at, e.subject || e.from_address, 'email', e.id]),
    ...[...calls.data, ...sms.data].map(c => [c.media === 'sms' ? 'SMS' : 'Call', c.id, c.started_at || c.created_at,
      [c.contact_name || c.contact_phone, c.summary].filter(Boolean).join(' · ') || c.direction, 'calls', c.id]),
    ...texts.data.map(t => ['WhatsApp', t.id, t.received_at, t.body || t.thread_phone, 'whatsapp', t.thread_phone]),
  ].sort((a,b) => Date.parse(b[2]) - Date.parse(a[2]));
  // Fetch enough of each channel to guarantee the next ten are in time order.
  const pending = sources.filter(s => s.more);
  const visible = Math.min(count, ...pending.map(s => s.data.length));
  const more = () => {
    const target = visible + 10;
    setCount(target);
    pending.filter(s => s.data.length < target).forEach(s => s.next());
  };
  return <Card title={titles[channel]}>
    {failure && <ErrorNotice error={failure.error} onRetry={failure.reload} />}
    {loading && <Loading />}
    {!loading && !failure && !rows.length && <p className="text-sm text-muted">No linked messages yet.</p>}
    <ol className="divide-y divide-line">
      {rows.slice(0,visible).map(([kind,id,at,text,page,target]) => (
        <li key={kind + id}>
          <a className="block py-2 text-sm hover:text-brand" href={'#/' + page + '/' + encodeURIComponent(target)}>
            <span className="text-xs text-muted">{kind} · {new Date(at).toLocaleString('en-GB')}</span>
            <span className="line-clamp-2 break-words">{text}</span>
          </a>
        </li>
      ))}
    </ol>
    {(rows.length > visible || pending.length > 0) && <Button disabled={loading} onClick={more}>Show more</Button>}
  </Card>;
}
