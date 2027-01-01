// Settings › Recipes & calls: answering your Telnyx number in the browser before Vapi takes the call.
import { useEffect, useState } from 'react';
import { Button, Card, Notice, Tag, TextInput, Toggle } from '../../components/ui.jsx';
import { cannotCall } from '../../lib/browserPhone.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { INCOMING_CHANGED, useLineReady } from './IncomingCalls.jsx';

function Copy({ label, value }) {
  const [done, setDone] = useState(false);
  if (!value) return null;
  return (
    <div className="panel-inset space-y-1 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted">{label}</span>
        <Button onClick={() => navigator.clipboard?.writeText(value).then(() => setDone(true)).catch(() => {})}>{done ? 'Copied' : 'Copy'}</Button>
      </div>
      <code className="block whitespace-pre-wrap break-all font-mono text-xs text-ink">{value}</code>
    </div>
  );
}

export default function IncomingCallsCard({ canEdit }) {
  const load = useLoad(() => api.get('/api/settings/incoming-calls'), 'incoming-calls-settings');
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const here = useLineReady();
  const s = load.data;
  useEffect(() => { if (s) setForm({ on: s.on, seconds: String(s.seconds), vapiAddress: s.vapiAddress, publicKey: s.publicKey }); }, [s]);
  const change = (key) => (v) => { setForm({ ...form, [key]: v }); setMessage(null); };
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const next = await api.put('/api/settings/incoming-calls', { ...form, seconds: Number(form.seconds) });
      load.setData(next);
      window.dispatchEvent(new Event(INCOMING_CHANGED));
      setMessage(next.ready ? ['success', next.on ? 'Saved. Calls ring here first once your number is pointed at NectarOS.' : 'Saved. Calls go straight to Vapi.'] : ['warning', `Saved. Still needed: ${next.missing.join(', ')}.`]);
    } catch (x) { setError(x); } finally { setBusy(false); }
  };
  const allow = async () => {
    setError(null);
    const blocked = cannotCall();
    if (blocked) { setMessage(['warning', blocked]); return; }
    try {
      (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
      const alerts = await window.Notification?.requestPermission?.();
      setMessage(['success', alerts === 'granted' ? 'This browser can use the microphone and show an alert when a call comes in.' : 'This browser can use the microphone. It won’t show an alert when NectarOS is behind another window.']);
    } catch { setMessage(['warning', 'The microphone is blocked for this site. Allow it in your browser, then try again.']); }
  };
  return (
    <Card title="Telnyx calls and incoming SMS" info="A call to your Telnyx number rings in every browser where you have NectarOS open. If nobody answers, or none is open, it goes to your Vapi assistant.">
      {!form ? <Loading /> : (
        <form onSubmit={save} className="space-y-3">
          <ErrorNotice error={error || load.error} />
          {message && <Notice tone={message[0]}>{message[1]}</Notice>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Toggle label="Ring in the browser first" checked={form.on} onChange={canEdit ? change('on') : () => {}} />
            {s.on && s.ready && <Tag tone={here ? 'success' : 'neutral'}>{here ? 'This tab is ready to ring' : 'Not ringing in this tab. Another open tab may be'}</Tag>}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <TextInput label="Ring for (seconds)" inputMode="numeric" disabled={!canEdit} value={form.seconds} onChange={change('seconds')} hint="5 to 45, then Vapi takes it." />
            <TextInput label="Vapi SIP address" placeholder="sip:your-name@sip.vapi.ai" disabled={!canEdit} value={form.vapiAddress} onChange={change('vapiAddress')} />
            <TextInput label="Telnyx public key" disabled={!canEdit} value={form.publicKey} onChange={change('publicKey')} hint="Proves a request came from Telnyx." />
          </div>
          <p className="text-sm">For SMS, assign {s.smsNumber || 'your saved Telnyx number'} to a messaging profile in Telnyx. Set its inbound webhook to the address below using API v2. Save the public key above. Browser ringing is optional.</p>
          <Copy label="SMS webhook" value={s.smsWebhook} />
          <details>
            <summary className="cursor-pointer text-sm font-semibold">Voice routing instructions</summary>
          <ol className="list-decimal space-y-1 pl-5 text-xs text-muted">
            <li>Fill in Calls you make in the browser first. Incoming calls use the same key and connection.</li>
            <li>In Vapi, under Phone Numbers, create a free SIP number, give it your inbound assistant, and copy its address here.</li>
            <li>In Telnyx, copy the public key from Keys & Credentials, then save this card.</li>
            <li>In Telnyx, open your SIP connection and let it receive SIP URI calls from your own connections.</li>
            <li>In Telnyx, create a TeXML Bin with the backup instructions below. It is used if NectarOS is off.</li>
            <li>In Telnyx, create a TeXML application. Use the webhook address below (method POST) and the bin’s address as the failover URL.</li>
            <li>Last, move your number to that TeXML application. Calls start coming this way straight away.</li>
          </ol>
          <Copy label="Voice webhook" value={s.webhook} />
          <Copy label="Backup instructions" value={s.fallback} />
          </details>
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={allow}>Allow microphone and alerts</Button>
            <Button type="submit" variant="primary" disabled={!canEdit || busy}>{busy ? 'Saving' : 'Save'}</Button>
          </div>
        </form>
      )}
    </Card>
  );
}
