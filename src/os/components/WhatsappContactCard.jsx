// Compact WhatsApp thread summary shown on a contact's record page.
import { useState } from 'react';
import { Button, Card, Tag, TextArea } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { showToast } from '../toast.js';
import { AsksFirstHint, saySent, useAsksFirst } from './AsksFirst.jsx';

export default function WhatsappContactCard({ contact }) {
  const threads = useLoad(
    () => (contact?.id ? api.get('/api/whatsapp/threads', { contact_id: contact.id }) : Promise.resolve([])),
    `wa-contact:${contact?.id || ''}`,
  );
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const asks = useAsksFirst('direct_whatsapp');

  const phone = threads.data?.[0]?.thread_phone || contact?.phone || '';
  if (!phone) return null;

  const send = async () => {
    if (!body.trim()) return;
    setSending(true);
    try {
      const res = await api.post('/api/whatsapp/reply', {
        to_phone: phone,
        body: body.trim(),
        contact_id: contact.id,
      });
      setBody('');
      saySent(res, 'WhatsApp sent.');
      threads.reload();
    } catch (err) {
      showToast(err?.message || 'Could not send your message.', { tone: 'danger' });
    } finally {
      setSending(false);
    }
  };

  const t = threads.data?.[0];

  return (
    <Card
      title="WhatsApp"
      actions={t ? <a href={`#/whatsapp/${encodeURIComponent(t.thread_phone)}`} className="text-xs font-medium text-brand hover:underline">Open thread</a> : null}
    >
      <div className="space-y-3">
        {t ? (
          <div className="space-y-1 text-sm">
            <div className="flex items-center gap-2">
              <span className="font-medium text-ink">{t.thread_phone}</span>
              {t.unread_count > 0 && <Tag tone="brand">{t.unread_count} unread</Tag>}
            </div>
            <p className="text-muted">{t.last_message || '(no text)'}</p>
          </div>
        ) : (
          <p className="text-sm text-muted">No WhatsApp messages logged for {phone} yet.</p>
        )}
        <TextArea label="WhatsApp message" hint={asks ? <AsksFirstHint /> : undefined} value={body} onChange={setBody} rows={2} placeholder="Write a message" />
        <Button disabled={sending || !body.trim()} onClick={send}>
          {sending ? 'Sending…' : asks ? 'Send for approval' : 'Send'}
        </Button>
      </div>
    </Card>
  );
}
