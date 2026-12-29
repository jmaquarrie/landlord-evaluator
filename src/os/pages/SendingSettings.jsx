// Settings › Message approval: which messages ask you first, one switch for each way of sending (decision 246).
// The rows come from lib/messageApproval.js, the same list the server checks before anything leaves.
import { useState } from 'react';
import { Button, Card, Modal, Notice, Select, Tag, Toggle } from '../../components/ui.jsx';
import { PLACES, WAY_GROUPS, modeOf } from '../../lib/messageApproval.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { useSession } from '../session.jsx';
import { toastSaved } from '../toast.js';

const LIST = '-mx-3 -mb-3 divide-y divide-line border-t border-line sm:-mx-4 sm:-mb-4';
const ROW = 'flex items-center gap-3 px-3 py-2.5 sm:px-4';

function State({ mode, mine, minutes }) {
  if (mode === 'ask') return <Tag tone="success">Waits for you</Tag>;
  if (mine) return <Tag>Goes when you send</Tag>;
  return <Tag tone="warning">{mode === 'undo' ? `Goes after ${minutes} minutes` : 'Goes straight out'}</Tag>;
}

const Words = ({ label, hint, children }) => (
  <div className="min-w-0 flex-1">
    <div className="text-sm font-medium text-ink">{label}</div>
    {hint && <div className="text-xs leading-snug text-muted">{hint}</div>}
    {children}
  </div>
);

export default function SendingSettings() {
  const session = useSession();
  const load = useLoad(() => api.get('/api/message-approval'), 'message-approval-settings');
  const [asking, setAsking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (load.loading && !load.data) return <Loading />;
  if (!load.data) return <ErrorNotice error={load.error} onRetry={load.reload} />;
  const cfg = load.data;
  const locked = busy || !session.isOwner;

  const save = async (patch) => {
    setBusy(true);
    setError(null);
    try {
      load.setData({ ...cfg, ...await api.put('/api/message-approval', patch) });
      window.dispatchEvent(new Event('nectar:approvals'));
      toastSaved();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const flip = (way, ask) => { if (locked) return; if (ask) save({ ways: { [way.key]: 'ask' } }); else setAsking(way); };
  const hintOf = (way) => (way.key === 'auto_quotes' ? (cfg.limit > 0 ? `Only quotes up to your limit of £${cfg.limit}` : 'Set a limit in Autopilot & rules first. Until then every quote asks') : way.hint);

  return (
    <>
      <Notice>With <b className="font-semibold">Ask me first</b> on, nothing goes until you approve that exact message. Only you can change this page, signed in.</Notice>
      <ErrorNotice error={error || load.error} />
      {WAY_GROUPS.map((g) => (
        <Card key={g.id} title={g.title} subtitle={g.hint} actions={<span className="text-xs font-medium text-muted">Ask me first</span>}>
          <ul className={LIST}>
            {g.ways.map((way) => {
              const mode = modeOf(cfg, way.key);
              const state = <State mode={mode} mine={g.id === 'direct'} minutes={cfg.minutes} />;
              return (
                <li key={way.key} className={ROW}>
                  <Words label={way.label} hint={hintOf(way)}>
                    {way.timed && mode !== 'ask' && (
                      <div className="mt-1.5 max-w-[18rem]">
                        <Select aria-label={`When it goes: ${way.label}`} value={mode} disabled={locked} onChange={(v) => save({ ways: { [way.key]: v } })}
                          options={[{ value: 'undo', label: `After ${cfg.minutes} minutes, unless I stop it` }, { value: 'send', label: 'Straight away' }]} />
                      </div>
                    )}
                    <div className="mt-1 sm:hidden">{state}</div>
                  </Words>
                  <div className="hidden w-52 shrink-0 sm:block">{state}</div>
                  <div className="flex w-24 shrink-0 justify-end">
                    {way.fixed ? <span className="text-sm text-muted">Always asks</span>
                      : <Toggle checked={mode === 'ask'} onChange={(v) => flip(way, v)} label={<span className="sr-only">Ask me first: {way.label}</span>} />}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
      <Card title="Where you can approve" subtitle="Turn off any place you don’t use" info="This is for messages. You can always say no from any of them.">
        <ul className={LIST}>
          {PLACES.map((p) => (
            <li key={p.key} className={ROW}>
              <Words label={p.label} hint={p.hint} />
              <div className="flex w-24 shrink-0 justify-end">
                {p.fixed ? <span className="text-sm text-muted">Always on</span>
                  : <Toggle checked={cfg.places[p.key]} onChange={(v) => !locked && save({ places: { [p.key]: v } })} label={<span className="sr-only">Approve from: {p.label}</span>} />}
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <Modal open={!!asking} title={`Send without asking: ${asking?.label || ''}`} onClose={() => setAsking(null)}
        footer={<>
          <Button onClick={() => setAsking(null)}>Keep asking me</Button>
          <Button variant="primary" onClick={() => { save({ ways: { [asking.key]: asking.timed ? 'undo' : 'send' } }); setAsking(null); }}>Send without asking</Button>
        </>}>
        <div className="space-y-2 text-sm">
          <p>{asking?.timed ? `NectarOS will send these by itself after ${cfg.minutes} minutes, unless you stop one. You can then choose to send them straight away.`
            : asking?.key.startsWith('direct_') ? 'These will go as soon as you press Send.' : 'These will go as soon as they are ready. You won’t see them first.'}</p>
          <p className="text-muted">Messages already waiting for you keep waiting. Every message sent is still kept in Activity.</p>
        </div>
      </Modal>
    </>
  );
}
