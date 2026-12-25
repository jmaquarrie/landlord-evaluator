// Following a repair from report to paid invoice (domain/maintenance.js). The project's own stages show
// how far it has got (F-338), so this adds only what needs the owner, and the choices in the Actions menu.
import { useState } from 'react';
import { Button, Modal, Notice, TextInput, Toggle } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice } from '../components.jsx';
import PortalLinkButton from './PortalLinkButton.jsx';
import VoiceNoteButton from './VoiceNoteButton.jsx';

/** The job's state and how to change it. `on` is false for a project that is not a repair. */
export function useRepair(projectId, { on, revision, onChange }) {
  const job = useLoad(() => (on ? api.get(`/api/maintenance/${projectId}`) : Promise.resolve(null)), `maintenance-${on}-${projectId}-${revision}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [asking, setAsking] = useState(null); // 'quote' or 'invoice'
  const send = async (method, body) => {
    setBusy(true);
    setError(null);
    try {
      job.setData(await api[method](`/api/maintenance/${projectId}`, body));
      setAsking(null);
      onChange?.();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return { job: job.data, busy, error: error || (on ? job.error : null), send, asking, setAsking, projectId };
}

/** Choices for the project's Actions menu. */
export function repairActions({ job, busy, send, setAsking, projectId }) {
  if (!job) return null;
  if (!job.following) return <Button disabled={busy} title="Reads the agent's emails and drafts the quote request, go-ahead and chasers for you to approve" onClick={() => send('post', {})}>Follow repair by email</Button>;
  if (job.closed_at) return null;
  return <>
    {!job.accepted && <Button onClick={() => setAsking('quote')}>{job.quote ? 'Change quote' : 'Record quote'}</Button>}
    {projectId && <PortalLinkButton kind="contractor_job" projectId={projectId} label="Contractor link" />}
    {projectId && <VoiceNoteButton contextType="maintenance" contextLabel="Repair" label="Voice note" onResult={(res) => {
      if (res?.summary) api.post('/api/maintenance/' + projectId + '/note', { note: res.notes || res.summary }).catch(() => {});
    }} />}
    <Button disabled={busy} onClick={() => send('patch', { paused: !job.paused })}>{job.paused ? 'Resume chasing the agent' : 'Pause chasing the agent'}</Button>
  </>;
}

/** Only what needs an answer: nothing shows when the job is running by itself. */
export function RepairNeeds({ job, busy, error, send, asking, setAsking }) {
  const open = job?.following && !job.closed_at;
  const waiting = open ? job.pending : [];
  const differs = open && /^Invoice is/.test(job.needs || '');
  return <>
    <ErrorNotice error={error} />
    {open && (job.needs || waiting.length > 0) && (
      <div className="mb-2.5"><Notice tone="warning">
        <div className="space-y-2">
          {job.needs && <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 flex-1 basis-48">{job.needs}</span>
            {differs && <Button size="sm" disabled={busy} onClick={() => send('patch', { acceptInvoice: true })}>Accept invoice amount</Button>}
            {job.invoice?.unclear && <Button size="sm" onClick={() => setAsking('invoice')}>Enter total</Button>}
            {job.unclear && !job.quote && <Button size="sm" onClick={() => setAsking('quote')}>Enter quote</Button>}
          </div>}
          {waiting.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 flex-1 basis-48 break-words">To approve: {p.title}</span>
              <Button size="sm" href="#/today">Review</Button>
            </div>
          ))}
        </div>
      </Notice></div>
    )}
    {asking && <AmountModal what={asking} busy={busy} onClose={() => setAsking(null)} onSave={(body) => send('patch', body)} />}
  </>;
}

function AmountModal({ what, busy, onClose, onSave }) {
  const [amount, setAmount] = useState('');
  const [plusVat, setPlusVat] = useState(false);
  const quote = what === 'quote';
  return (
    <Modal open title={quote ? 'Record quote' : 'Invoice total'} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || !(amount > 0)} onClick={() => onSave(quote ? { quote: amount, plusVat } : { invoice: amount })}>Save</Button></>}>
      <div className="space-y-3">
        <TextInput label={quote ? 'Quote (£)' : 'Invoice total (£)'} type="number" min="0.01" step="0.01" value={amount} onChange={setAmount} autoFocus />
        {quote && <Toggle label="Plus VAT" checked={plusVat} onChange={setPlusVat} />}
      </div>
    </Modal>
  );
}
