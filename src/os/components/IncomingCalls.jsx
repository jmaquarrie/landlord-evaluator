// Calls to your Telnyx number ring here before they go to the AI assistant. One tab in each browser
// keeps the line open, whichever page it is on. Leave it ringing, or send it on, and Vapi takes the call.
import { useEffect, useRef, useState } from 'react';
import { Button, Heading, Toggle } from '../../components/ui.jsx';
import { cannotCall, openPhoneLine, ringTone } from '../../lib/browserPhone.js';
import { api } from '../api.js';
import { useSession } from '../session.jsx';
import { showToast } from '../toast.js';

const HERE_EVERY = 45000;
const NEW_LINE_AFTER = 20 * 3600000; // a Telnyx sign-in lasts a day
export const INCOMING_CHANGED = 'nectar:incoming-calls';

let ready = false;
const listeners = new Set();
const setReady = (on) => { if (on !== ready) { ready = on; listeners.forEach((f) => f(on)); } };
/** Whether this tab is signed in to Telnyx, for Settings. */
export function useLineReady() {
  const [on, setOn] = useState(ready);
  useEffect(() => { listeners.add(setOn); setOn(ready); return () => { listeners.delete(setOn); }; }, []);
  return on;
}

function deviceName() {
  const key = 'nectar_phone_line';
  try {
    const kept = localStorage.getItem(key);
    if (kept) return kept;
    const made = crypto.randomUUID();
    localStorage.setItem(key, made);
    return made;
  } catch { return null; }
}

/** Runs `work` in one tab at a time. It moves to another tab when this one closes. */
function inOneTab(work) {
  const stop = new AbortController();
  let release = () => {};
  if (!navigator.locks) { work(); return () => {}; }
  navigator.locks.request('nectar-phone-line', { signal: stop.signal }, () => { work(); return new Promise((done) => { release = done; }); }).catch(() => {});
  return () => { stop.abort(); release(); };
}

function keepLineOpen({ device, busy, onRing }) {
  let line = null;
  let openedAt = 0;
  let stopped = false;
  let working = false;
  const here = () => api.post('/api/incoming-calls/line/here', { device });
  const check = async () => {
    if (stopped || working || busy()) return;
    working = true;
    try {
      if (line?.ready() && Date.now() - openedAt < NEW_LINE_AFTER) {
        const r = await here();
        if (r.on && r.known) { setReady(true); return; }
        if (!r.on) { line.close(); line = null; setReady(false); return; }
      }
      line?.close();
      line = null;
      setReady(false);
      const { token } = await api.post('/api/incoming-calls/line', { device });
      if (stopped) return;
      openedAt = Date.now();
      line = openPhoneLine({ token, busy, onRing, onReady: () => { here().then(() => setReady(true)).catch(() => {}); } });
    } catch { /* tried again at the next check. Until then calls go to Vapi */ } finally { working = false; }
  };
  check();
  const timer = setInterval(check, HERE_EVERY);
  return () => { stopped = true; clearInterval(timer); line?.close(); setReady(false); };
}

export default function IncomingCalls({ busy, onAnswer }) {
  const session = useSession();
  const [on, setOn] = useState(false);
  const [caller, setCaller] = useState(null);
  const [record, setRecord] = useState(false);
  const now = useRef(null); // the caller on screen, for the phone line's own callbacks
  const allowed = session.status === 'ready' && session.isOwner;

  useEffect(() => {
    if (!allowed || cannotCall()) { setOn(false); return undefined; }
    const load = () => api.get('/api/settings/incoming-calls').then((s) => setOn(s.on && s.ready)).catch(() => {});
    load();
    window.addEventListener(INCOMING_CHANGED, load);
    return () => window.removeEventListener(INCOMING_CHANGED, load);
  }, [allowed]);

  useEffect(() => {
    const device = on && deviceName();
    if (!device) return undefined;
    let close = () => {};
    const show = (next) => { now.current = next; setCaller(next); };
    const onRing = (ringing) => {
      const mine = { ringing, device, phone: ringing.number, name: ringing.number || 'Number withheld' };
      const still = () => now.current?.ringing === ringing;
      setRecord(false);
      show(mine);
      ringing.onGone = () => { if (still()) { showToast(`The call from ${now.current.name} stopped ringing here.`); show(null); } };
      mine.details = api.post('/api/incoming-calls/ringing', { device, from: ringing.number });
      mine.details.then((d) => { if (still()) show({ ...now.current, name: d.who, phone: d.from || '', company: d.company, contactId: d.contactId }); }).catch(() => {});
    };
    const leave = inOneTab(() => { close = keepLineOpen({ device, busy: () => busy() || Boolean(now.current), onRing }); });
    return () => { leave(); close(); show(null); };
  }, [on, busy]);

  const ringing = caller?.ringing;
  const name = caller?.name;
  useEffect(() => (ringing ? ringTone() : undefined), [ringing]);
  // A tab you aren't looking at also shows it on the computer, when you have allowed notifications.
  useEffect(() => {
    if (!ringing || !document.hidden || window.Notification?.permission !== 'granted') return undefined;
    let note = null;
    try {
      note = new window.Notification('Incoming call', { body: name, tag: 'nectar-call', requireInteraction: true });
      note.onclick = () => { window.focus(); note.close(); };
    } catch { /* phones don't allow this from a page */ }
    return () => note?.close();
  }, [ringing, name]);

  if (!caller) return null;
  const done = () => { now.current = null; setCaller(null); };
  const answer = () => {
    done();
    onAnswer({
      name, phone: caller.phone, contactId: caller.contactId, record, answer: ringing.answer,
      answered: async () => {
        const { id } = await caller.details.catch(() => api.post('/api/incoming-calls/ringing', { device: caller.device, from: ringing.number }));
        return api.post(`/api/incoming-calls/${id}/answer`, { device: caller.device });
      },
    });
  };
  // It never takes the keyboard, so typing when a call comes in can't answer it or turn it away.
  return (
    <div role="alertdialog" aria-label={`Incoming call from ${name}`} className="panel-pop fixed inset-x-3 top-[calc(0.75rem+env(safe-area-inset-top))] z-[130] mx-auto max-w-sm space-y-3 p-4 no-print">
      <div aria-live="assertive">
        <p className="text-xs text-muted">Incoming call</p>
        <Heading as="h2" size="title" className="truncate">{name}</Heading>
        <p className="text-sm text-muted">{[caller.company, caller.phone !== name && caller.phone].filter(Boolean).join(' · ')}</p>
      </div>
      <Toggle label="Record this call" hint={record ? 'Tell them at the start that you are recording.' : undefined} checked={record} onChange={setRecord} />
      <div className="flex justify-end gap-2">
        <Button size="md" onClick={() => { ringing.decline(); done(); }}>Send to assistant</Button>
        <Button size="md" variant="primary" onClick={answer}>Answer</Button>
      </div>
    </div>
  );
}
