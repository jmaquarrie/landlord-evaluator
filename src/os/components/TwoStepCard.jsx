// Two-step sign-in for your own account: a code from an authenticator app after the password.
import { useState } from 'react';
import qrcode from 'qrcode-generator';
import { Button, Card, Modal, Notice, Tag, TextInput } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';

function Qr({ text }) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) if (qr.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  // Black on white in dark mode too, or phones can't read it.
  return <svg role="img" aria-label="Code to scan" viewBox={`0 0 ${n + 8} ${n + 8}`} className="h-48 w-48 rounded-lg" shapeRendering="crispEdges"><path fill="#fff" d={`M0 0h${n + 8}v${n + 8}H0z`} /><path fill="#000" d={d} /></svg>;
}

export default function TwoStepCard() {
  const status = useLoad(() => api.get('/api/auth/two-step'), 'two-step');
  const [step, setStep] = useState(''); // password | scan | codes | off
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState(null);
  const [codes, setCodes] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const open = (next) => { setPassword(''); setCode(''); setSetup(null); setCodes([]); setError(null); setStep(next); };
  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const begin = () => run(async () => { setSetup(await api.post('/api/auth/two-step/begin', { password })); setPassword(''); setStep('scan'); });
  const confirm = () => run(async () => { setCodes((await api.post('/api/auth/two-step/confirm', { code })).recovery); setStep('codes'); status.reload(); });
  const off = () => run(async () => { await api.post('/api/auth/two-step/off', { password, code }); setStep(''); status.reload(); });
  const s = status.data;
  const save = () => {
    const url = URL.createObjectURL(new Blob([`NectarOS recovery codes. Each works once.\n\n${codes.join('\n')}\n`], { type: 'text/plain' }));
    Object.assign(document.createElement('a'), { href: url, download: 'nectaros-recovery-codes.txt' }).click();
    URL.revokeObjectURL(url);
  };
  const forms = {
    password: { title: 'Turn on two-step sign-in', go: begin, label: 'Next', ready: password },
    scan: { title: 'Scan this code', go: confirm, label: 'Turn on', ready: code.trim().length >= 6 },
    codes: { title: 'Keep these recovery codes', label: 'I have saved them', ready: true },
    off: { title: 'Turn off two-step sign-in', go: off, label: 'Turn off', ready: password && code.trim(), danger: true },
  };
  const form = forms[step];
  return (
    <Card title="Two-step sign-in" info="After your password, NectarOS asks for a code from an app on your phone. A stolen password is then not enough to get in.">
      <ErrorNotice error={status.error} onRetry={status.reload} />
      {!s ? !status.error && <Loading /> : (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Tag tone={s.on ? 'success' : 'warning'}>{s.on ? 'On' : 'Off'}</Tag>
          <span className="min-w-0 flex-1 basis-60">{s.on ? `${s.recoveryLeft} recovery ${s.recoveryLeft === 1 ? 'code' : 'codes'} left.${s.recoveryLeft < 3 ? ' Turn it off and on again for new ones.' : ''} A passkey signs you in without a code.` : 'Anyone with your password can sign in as you.'}</span>
          <Button size="sm" variant={s.on ? undefined : 'primary'} onClick={() => open(s.on ? 'off' : 'password')}>{s.on ? 'Turn off' : 'Turn on'}</Button>
        </div>
      )}
      {form && (
        <Modal open title={form.title} onClose={() => open('')}
          footer={<>
            <Button onClick={form.go ? () => open('') : save}>{form.go ? 'Cancel' : 'Download'}</Button>
            <Button type="submit" form="two-step-form" variant={form.danger ? 'danger' : 'primary'} disabled={busy || !form.ready}>{form.label}</Button>
          </>}>
          <form id="two-step-form" className="space-y-3 text-sm" onSubmit={(e) => { e.preventDefault(); if (!form.ready || busy) return; if (form.go) form.go(); else open(''); }}>
            <ErrorNotice error={error} />
            {step === 'scan' && setup && <>
              <p>Open an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password, and add an account by scanning this.</p>
              <Qr text={setup.uri} />
              <p className="text-xs text-muted">On this phone, <a className="text-brand hover:underline" href={setup.uri}>open it in your app</a>. Or type this key: <code className="break-all rounded-md bg-paper px-1">{setup.key.match(/.{1,4}/g).join(' ')}</code></p>
            </>}
            {(step === 'password' || step === 'off') && <TextInput label="Your password" type="password" autoComplete="current-password" value={password} onChange={setPassword} />}
            {step === 'scan' && <TextInput label="Six-digit code from the app" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={setCode} />}
            {step === 'off' && <TextInput label="Code from the app, or a recovery code" autoComplete="one-time-code" value={code} onChange={setCode} />}
            {step === 'codes' && <>
              <Notice tone="success">Two-step sign-in is on. Your other devices have been signed out.</Notice>
              <p>If you lose your phone, each of these signs you in once. Keep them somewhere safe, away from your password. They aren’t shown again.</p>
              <ul className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-paper p-3 font-mono">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
            </>}
          </form>
        </Modal>
      )}
    </Card>
  );
}
