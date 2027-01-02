import {ContactStar} from './ImportantContacts.jsx';
import { lazy, Suspense, useState, useRef, useEffect } from 'react';
import { Button, TextArea, Notice, cx } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, useFieldDefs } from '../components.jsx';
import { useSession } from '../session.jsx';
const ContactModal = lazy(() => import('../pages/ContactsPage.jsx').then((m) => ({ default: m.ContactModal })));

export function PhoneContact({ id, phone, name, onSaved, onClose }) {
  const defs = useFieldDefs('contact');
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const person = useLoad(
    () => (id ? api.get('/api/contacts/' + encodeURIComponent(id)) : Promise.resolve({ phone, name: name || '' })),
    'phone-contact:' + (id || phone),
  );
  const error = person.error || defs.error || lists.error;
  if (error)
    return (
      <>
        <ErrorNotice error={error} />
        <Button onClick={onClose}>Close</Button>
      </>
    );
  if (!person.data || defs.loading || lists.loading) return <Loading />;
  return (
    <Suspense fallback={<Loading />}>
      <ContactModal
        contact={person.data}
        defs={(defs.data || []).filter((d) => !d.archived)}
        lists={lists.data}
        onClose={onClose}
        onSaved={onSaved}
      />
    </Suspense>
  );
}

export default function PhoneConversation({ path, changed, selected }) {
  const session = useSession();
  const thread = useLoad(() => api.get(path + '/texts'), path + '/texts', { topics: ['calls'] });
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const pending = useRef(null);
  const list = useRef(null);
  const data = thread.data;
  useEffect(() => {
    const box = list.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [data?.messages.at(-1)?.id]);
  if (!data) return thread.error ? <ErrorNotice error={thread.error} onRetry={thread.reload} /> : <Loading />;
  const send = async () => {
    if (!draft.trim() || busy || data.reason) return;
    setBusy(true);
    setError(null);
    setNotice('');
    try {
      pending.current ||= crypto.randomUUID();
      const result = await api.post(path + '/reply', { text: draft, requestId: pending.current, from: data.from });
      if (result.status === 'accepted') {
        setDraft('');
        pending.current = null;
      } else if (result.status === 'rejected') {
        setNotice('Telnyx rejected this reply. Check your messaging profile before retrying.');
        pending.current = null;
      } else setNotice('Delivery is uncertain. Check Telnyx before sending another reply.');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
      thread.reload();
      changed();
    }
  };
  return (
    <div className="my-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <ContactStar row={data}/>{data.contact_id && (
            <a className="block font-semibold text-brand" href={'#/contact/' + data.contact_id}>
              {data.contact_name}
            </a>
          )}
          <span className="block">{data.messages.find(m=>m.id===selected)?.direction==='outbound'?'To':'From'} {data.phone}</span>
        </div>
        {session.can('contacts') && !data.ambiguous && (!data.blocked || data.contact_id) && (
          <Button onClick={() => setEdit(true)}>{data.contact_id ? 'Edit contact' : 'Create contact'}</Button>
        )}
      </div>
      {data.ambiguous && <Notice tone="info">Several contacts share this number. Review them in Contacts.</Notice>}
      {edit && (
        <PhoneContact
          id={data.contact_id}
          phone={data.phone}
          onClose={() => setEdit(false)}
          onSaved={() => {
            setEdit(false);
            thread.reload();
            changed();
          }}
        />
      )}
      <div ref={list} role="log" aria-label="SMS conversation" className="max-h-[45vh] space-y-2 overflow-y-auto p-1">
        {data.messages.map((m) => (
          <div
            key={m.id}
            className={cx(
              'w-fit max-w-[85%] rounded-xl px-3 py-2 text-sm',
              m.direction === 'outbound' ? 'ml-auto bg-brand-soft' : 'bg-paper',
              m.id === selected && 'ring-1 ring-edge',
            )}
          >
            <p className="whitespace-pre-wrap break-words">{m.summary}</p>
            <p className="mt-1 text-xs text-muted">
              {m.direction === 'outbound' ? 'You' : 'Received'} · {new Date(m.started_at).toLocaleString('en-GB')} · {m.provider}
              {m.send_status ? ' · ' + m.send_status : ''}
            </p>
          </div>
        ))}
      </div>
      <ErrorNotice error={error || thread.error} />
      {notice && <Notice tone="info">{notice}</Notice>}
      {data.reason ? (
        <Notice tone="info">{data.reason}</Notice>
      ) : (
        <>
          <TextArea
            label={'Reply via Telnyx from ' + data.from + ' to ' + data.phone}
            rows={3}
            maxLength={1600}
            disabled={busy}
            value={draft}
            onChange={(v) => {
              setDraft(v);
              pending.current = null;
            }}
          />
          <div className="flex justify-end">
            <Button variant="primary" disabled={busy || !draft.trim()} onClick={send}>
              {busy ? 'Sending…' : 'Send SMS'}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
