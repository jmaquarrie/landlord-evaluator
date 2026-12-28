// Compact WhatsApp thread summary shown on a contact's record page.
import { useState } from 'react';
import { Button, Card, Field, Tag, TextArea } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { showToast } from '../toast.js';

export default function WhatsappContactCard({ contact }) {
  const threads = useLoad(
    () => (contact?.id ? api.get('/api/whatsapp/threads', { contact_id: contact.id }) : Promise.resolve([])),
    `wa-contact:${contact?.id || ''}`,
  );
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);

  const phone = threads.data?.[0]?.thread_phone || contact?.phone || '';
  if (!phone) return null;

  const queue = async () => {
    if (!body.trim()) return;
    setSending(true);
    try {
      await api.post('/api/whatsapp/reply', {
        to_phone: phone,
        body: body.trim(),
        contact_id: contact.id,
      });
      setBody('');
      showToast('WhatsApp reply queued in Approvals.', { tone: 'ok' });
      threads.reload();
    } catch (err) {
      showToast(err?.message || 'Could not queue WhatsApp reply.', { tone: 'danger' });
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
        <Field label="Quick WhatsApp reply" hint="Queued in Approvals before sending.">
          <TextArea value={body} onChange={(e) => setBody(e.target.value)} rows={2} placeholder="Draft a WhatsApp message…" />
        </Field>
        <div className="flex justify-end">
          <Button disabled={sending || !body.trim()} onClick={queue}>
            {sending ? 'Queuing…' : 'Queue reply'}
          </Button>
        </div>
      </div>
    </Card>
  );
}
