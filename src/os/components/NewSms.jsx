import { PhoneContact } from './PhoneConversation.jsx';
import { useSession } from '../session.jsx';
import { useState, useRef } from 'react';
import { Modal, Button, TextArea } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { normalizePhone } from '../../lib/phoneNumber.js';
import CallContacts from './CallContacts.jsx';
export default function NewSms({ contactId, phone, close }) {
  const session = useSession();
  const [draft, setDraft] = useState(phone),
    [create, showCreate] = useState(false);
  const load = useLoad(
    () => Promise.all([api.get('/api/settings/direct-calls'), api.get('/api/contacts', { fields: 'summary', limit: 5000, sort: 'name' })]),
    'sms-picker',
  );
  const [line, contacts = []] = load.data || [];
  const [id, pick] = useState(contactId),
    [text, set] = useState(''),
    [busy, wait] = useState(false),
    [error, fail] = useState('');
  const pending = useRef(null);
  const c = contacts.find((x) => x.id === id),
    number = normalizePhone(c?.phone);
  async function send() {
    if (busy || pending.current?.busy) return;
    const body = { text, phone: number, contactId: id, from: line.fromNumber };
    const signature = JSON.stringify(body);
    const requestId = pending.current?.signature === signature ? pending.current.requestId : crypto.randomUUID();
    pending.current = { signature, requestId, busy: true };
    wait(true);
    fail('');
    try {
      const result = await api.post('/api/calls/new-sms', { ...body, requestId });
      if (result.status === 'rejected') {
        pending.current = null;
        fail('Telnyx rejected this message. Check the number and messaging profile.');
        return;
      }
      close();
      window.location.hash = '#/calls/' + result.id;
    } catch (e) {
      fail(e.message);
    } finally {
      if (pending.current) pending.current.busy = false;
      wait(false);
    }
  }
  return (
    <Modal
      open
      title="New SMS"
      onClose={() => !busy && close()}
      footer={
        <Button
          disabled={busy || !number || c?.do_not_call || !line?.hasKey || !line.fromNumber || !text.trim() || text.length > 1600}
          onClick={send}
        >
          {busy ? 'Sending…' : 'Send SMS'}
        </Button>
      }
    >
      <ErrorNotice error={load.error || (error ? new Error(error) : null)} />
      {load.loading ? (
        <Loading />
      ) : (
        line && (
          <div className="space-y-3">
            <p>
              {line.hasKey && line.fromNumber
                ? 'From ' + line.fromNumber
                : 'Set your Telnyx API key and number in Phone and messaging first.'}
            </p>
            <CallContacts contacts={contacts} picked={c} onPick={(x) => pick(x?.id)} number={phone} onNumber={setDraft} />
            {!c &&
              session.can('contacts') &&
              /^\+[1-9]\d{7,14}$/.test(normalizePhone(draft)) &&
              !contacts.some((x) => normalizePhone(x.phone) === normalizePhone(draft)) && (
                <Button onClick={() => showCreate(true)}>Create contact for {draft}</Button>
              )}
            {create && (
              <PhoneContact
                phone={draft}
                onClose={() => showCreate(false)}
                onSaved={(saved) => {
                  pick(saved.id);
                  load.reload();
                  showCreate(false);
                }}
              />
            )}
            {c?.do_not_call && <p>Contact marked Do not call.</p>}
            <TextArea label="Message" rows={5} value={text} onChange={set} />
            <p className="text-xs text-muted">{text.length} / 1600</p>
          </div>
        )
      )}
    </Modal>
  );
}
