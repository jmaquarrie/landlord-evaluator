// Ringing someone yourself (F-565): in the browser over your Telnyx number, recorded or not, or from
// your phone. The window sits at the top of the app, so a call goes on while you use other pages.
import { useEffect, useRef, useState } from 'react';
import { Button, Modal, Notice, Segmented, Select, Tag, TextArea, TextInput } from '../../components/ui.jsx';
import { cannotCall, placeBrowserCall } from '../../lib/browserPhone.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import CallContacts from './CallContacts.jsx';
import { confirmDialog } from '../ConfirmDialog.jsx';
import IncomingCalls from './IncomingCalls.jsx';

let open = null;
let callsOn = 0;
/** Whether someone is on a call here, so another caller isn't put through on top of it. */
export const onACall = () => callsOn > 0;
/** `who`: { contactId?, name?, phone?, propertyId?, dealId?, source?: { type: 'email'|'call', id }, onEnded? }.
 *  A call being answered (IncomingCalls.jsx) comes with `answer` and `record` too. Leave it out to choose. */
export const startCall = (who = {}) => open?.(who);

const onPhone = () => window.matchMedia?.('(hover: none) and (pointer: coarse)').matches;
const clock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
const STAGE = { connecting: ['Connecting', 'neutral'], ringing: ['Ringing', 'warning'], active: ['On the call', 'success'] };
const RESULTS = [
  { value: 'completed', label: 'We spoke' }, { value: 'no_answer', label: 'No answer' }, { value: 'voicemail', label: 'Voicemail' },
  { value: 'busy', label: 'Busy' }, { value: 'failed', label: 'It did not connect' },
];

function CallWindow({ who, onClose }) {
  const data = useLoad(async () => {
    if (who.answer) return { line: null, contacts: [] };
    const [line, contacts] = await Promise.all([api.get('/api/settings/direct-calls'), api.get('/api/contacts', { limit: 5000, sort: 'name' })]);
    return { line, contacts };
  }, 'direct-call');
  const mobile = onPhone();
  const [by, setBy] = useState(mobile && !who.answer ? 'phone' : 'browser');
  const [record, setRecord] = useState(who.record ? 'yes' : 'no');
  const [contactId, setContactId] = useState(who.contactId || '');
  const [phone, setPhone] = useState(who.phone || '');
  const [stage, setStage] = useState(who.answer ? 'connecting' : 'setup'); // setup, connecting, ringing, active, ended
  const [call, setCall] = useState(who.answer ? { who: who.name, to: who.phone } : null);
  const [seconds, setSeconds] = useState(0);
  const [muted, setMuted] = useState(false);
  const [keys, setKeys] = useState(false);
  const [status, setStatus] = useState('completed');
  const [notes, setNotes] = useState('');
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [problem, setProblem] = useState(null);
  const line = useRef(null);
  const sound = useRef(null);
  const lost = useRef(null); // a recording that has not reached the server yet

  const { line: settings, contacts = [] } = data.data || {};
  const contact = contacts.find((c) => c.id === contactId);
  const number = contactId ? contact?.phone || phone : phone;
  const name = contact?.name || who.name || phone;
  const choosing = !who.contactId && !who.name && !who.phone; // opened from Calls, with nobody in mind
  const blocked = by === 'browser' ? cannotCall() : null;
  const live = ['connecting', 'ringing', 'active'].includes(stage);

  useEffect(() => {
    if (stage !== 'active') return undefined;
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.round((Date.now() - started) / 1000)), 500);
    return () => clearInterval(timer);
  }, [stage]);
  useEffect(() => { if (!live) return undefined; callsOn += 1; return () => { callsOn -= 1; }; }, [live]);
  // Closing the page would cut the call off, or lose a recording still being saved.
  useEffect(() => {
    if (!live && !busy) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [live, busy]);
  useEffect(() => () => line.current?.hangUp(), []);
  // Picking up: the call is kept from the moment it connects, which is also what stops it going on to Vapi.
  useEffect(() => {
    if (!who.answer) return undefined;
    const timer = setTimeout(() => {
      let kept = null;
      const keep = () => { kept ||= who.answered().then((c) => { setCall((now) => ({ ...now, ...c })); return c; }); return kept; };
      line.current = who.answer({
        record: record === 'yes', audioElement: sound.current, onProblem: setProblem,
        onState: async (next, detail) => {
          if (next === 'active') keep().catch(setError);
          if (next !== 'ended') { setStage(next === 'ringing' ? 'connecting' : next); return; }
          if (!kept) { setStatus(detail.status); setStage('ended'); return; }
          try { await finished((await keep()).id, detail); } catch (e) { setSeconds(detail.durationSec); setStage('ended'); setError(e); }
        },
      });
    });
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveSound = async (id, blob) => {
    const form = new FormData();
    form.append('file', blob, 'call');
    lost.current = { id, blob };
    await api.post(`/api/direct-calls/${id}/recording`, form);
    lost.current = null;
    setSaved('Recording saved in Calls.');
  };
  const finished = async (id, { status: how, durationSec, recording }) => {
    setStatus(how);
    setSeconds(durationSec);
    setStage('ended');
    setBusy(true);
    try {
      await api.post(`/api/direct-calls/${id}/finish`, { status: how, durationSec });
      if (recording) await saveSound(id, recording);
      who.onEnded?.();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const start = async () => {
    setBusy(true);
    setError(null);
    setProblem(null);
    try {
      const made = await api.post('/api/direct-calls', {
        ...(contactId ? { contactId } : {}), phone: number, name: who.name, by, record: record === 'yes',
        propertyId: who.propertyId, dealId: who.dealId, source: who.source,
      });
      setCall(made);
      if (by === 'phone') {
        setStage('ended');
        window.location.href = `tel:${made.to}`;
        who.onEnded?.();
        return;
      }
      line.current = placeBrowserCall({
        token: made.token, from: made.from, to: made.to, record: record === 'yes', audioElement: sound.current, onProblem: setProblem,
        onState: (next, detail) => (next === 'ended' ? finished(made.id, detail) : setStage(next)),
      });
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (lost.current) await saveSound(lost.current.id, lost.current.blob);
      await api.post(`/api/direct-calls/${call.id}/finish`, { status, notes });
      who.onEnded?.();
      onClose();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const close = async () => {
    if (live) {
      if (await confirmDialog({ title: 'Hang up?', message: 'Closing this window ends the call. Use the arrow at the top to keep the call going out of the way.', confirmLabel: 'Hang up' })) line.current?.hangUp();
      return;
    }
    if (busy) return;
    onClose();
  };

  const ready = E164ish(number) && !contact?.do_not_call && !blocked && (by === 'phone' || settings?.ready);
  const footer = stage === 'setup' ? <>
    <Button onClick={onClose}>Cancel</Button>
    <Button variant="primary" disabled={!ready || busy} onClick={start}>{busy ? 'Starting' : 'Call'}</Button>
  </> : live ? <>
    {stage === 'active' && <Button aria-pressed={keys} onClick={() => setKeys((k) => !k)}>Keypad</Button>}
    {stage === 'active' && <Button aria-pressed={muted} onClick={() => { line.current?.mute(!muted); setMuted(!muted); }}>{muted ? 'Unmute' : 'Mute'}</Button>}
    <Button variant="danger" onClick={() => line.current?.hangUp()}>Hang up</Button>
  </> : <>
    <Button disabled={busy} onClick={onClose}>Close</Button>
    {call?.id && <Button variant="primary" disabled={busy} onClick={save}>{busy ? 'Saving' : 'Save'}</Button>}
  </>;

  return (
    <Modal open title={live || stage === 'ended' ? `Call ${who.answer ? 'from' : 'to'} ${call?.who || name}` : name ? `Call ${name}` : 'New call'} onClose={close} footer={footer}>
      <audio ref={sound} autoPlay className="hidden" />
      <div className="space-y-3">
        <ErrorNotice error={error || data.error} />
        {problem && <Notice tone="warning">{problem}</Notice>}
        {stage === 'setup' && (data.loading && !data.data ? <Loading /> : <>
          {choosing ? <CallContacts contacts={contacts} picked={contact} onPick={(c) => { setContactId(c?.id || ''); if (c) setPhone(''); }} number={phone} onNumber={setPhone} />
            : (!contactId || !contact?.phone) && <TextInput label="Phone number" type="tel" value={phone} onChange={setPhone} />}
          {!choosing && contact?.phone && <p className="text-sm text-muted">{contact.phone}</p>}
          {contact?.do_not_call && <Notice tone="danger">{contact.name} is marked do not call.</Notice>}
          {mobile && <Segmented label="How to call" value={by} onChange={setBy} options={[{ value: 'phone', label: 'With this phone' }, { value: 'browser', label: 'In the browser' }]} />}
          {by === 'browser' && <Segmented label="Record the call" value={record} onChange={setRecord} options={[{ value: 'no', label: 'Do not record' }, { value: 'yes', label: 'Record call' }]} />}
          {by === 'browser' && record === 'yes' && <Notice>Tell them at the start that you are recording.</Notice>}
          {blocked ? <Notice tone="warning">{blocked}</Notice> : by === 'browser' && settings && !settings.ready && (
            <Notice tone="warning">Calls in the browser still need {settings.missing.join(', ')}. <a className="font-medium text-ink underline decoration-edge underline-offset-2" href="#/settings/recipes" onClick={onClose}>Add it in Settings</a>.</Notice>
          )}
        </>)}
        {live && (
          <div className="flex flex-col items-center gap-2 py-4" role="status">
            <Tag tone={STAGE[stage][1]}>{STAGE[stage][0]}</Tag>
            <span className="font-display text-xl font-semibold tabular-nums text-ink">{clock(seconds)}</span>
            <span className="text-xs text-muted">{call?.to}{record === 'yes' && stage === 'active' ? ' · Recording' : ''}</span>
            {keys && <div className="grid grid-cols-3 gap-2 pt-2">
              {[...'123456789*0#'].map((d) => <Button key={d} aria-label={`Press ${d}`} onClick={() => line.current?.key(d)}>{d}</Button>)}
            </div>}
          </div>
        )}
        {stage === 'ended' && <>
          {by === 'browser' && <p className="text-sm text-muted">Call ended · {clock(seconds)}{busy ? ' · saving' : ''}</p>}
          {saved && <Notice tone="success">{saved}</Notice>}
          {(call?.id || !who.answer) && <>
            <Select label="How it went" value={status} onChange={setStatus} options={RESULTS} />
            <TextArea label="Notes" rows={4} value={notes} onChange={setNotes} />
          </>}
        </>}
      </div>
    </Modal>
  );
}

const E164ish = (n) => String(n || '').replace(/[^\d]/g, '').length >= 10;

/** Sits once at the top of the app. */
export function DirectCallHost() {
  const [who, setWho] = useState(null);
  // A call that is on stays: a second one waits until it is over.
  useEffect(() => { open = (next) => setWho((now) => now || { ...next, key: Date.now() }); return () => { open = null; }; }, []);
  const [answered, setAnswered] = useState(null);
  return <>
    {who && <CallWindow key={who.key} who={who} onClose={() => setWho(null)} />}
    {answered && <CallWindow key={answered.key} who={answered} onClose={() => setAnswered(null)} />}
    <IncomingCalls busy={onACall} onAnswer={(next) => setAnswered({ ...next, key: Date.now() })} />
  </>;
}
