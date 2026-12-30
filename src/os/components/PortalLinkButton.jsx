import { useState } from 'react';
import { Button, Modal, Notice, TextArea, TextInput } from '../../components/ui.jsx';
import { apiBase, getServerConfig } from '../../state/sync.js';
import { api } from '../api.js';
import { dayMonth } from '../format.js';
import { useSession } from '../session.jsx';
import FormModal, { Fields } from './FormModal.jsx';

const KIND_LABELS = {
  contractor_job: 'Contractor upload link',
  tenant_repair: 'Tenant repair link',
  compliance_upload: 'Certificate upload link',
};

export default function PortalLinkButton({
  kind = 'contractor_job',
  propertyId = null,
  projectId = null,
  complianceId = null,
  contactId = null,
  title = '',
  recipientName = '',
  label = null,
  size = 'sm',
}) {
  const { role } = useSession();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [instructions, setInstructions] = useState('');
  const [recipient, setRecipient] = useState(recipientName || '');
  const [days, setDays] = useState(kind === 'tenant_repair' ? '180' : '14');
  const [created, setCreated] = useState(null);
  const [copied, setCopied] = useState(false);

  const create = async () => {
    setBusy(true);
    setError('');
    setCreated(null);
    try {
      const res = await api.post('/api/portals', {
        kind,
        property_id: propertyId,
        project_id: projectId,
        compliance_id: complianceId,
        contact_id: contactId,
        title: title || undefined,
        recipient_name: recipient || undefined,
        instructions: instructions || undefined,
        expiresInDays: Number(days) || 14,
      });
      const url = new URL(res.url, apiBase(getServerConfig().url) || window.location.origin);
      setCreated({ ...res, url: url.href });
      if (url.origin === window.location.origin) {
        try {
          const check = await fetch(url.href, { credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer' });
          if (!check.ok || !(await check.text()).includes(url.pathname + '/submit')) throw new Error();
        } catch {
          setCreated((current) => current?.token === res.token ? { ...current, blocked: true } : current);
        }
      }
    } catch (e) {
      setError(e?.message || 'Could not create link.');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!created?.url) return;
    try {
      await window.navigator.clipboard.writeText(created.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  if (role === 'manager') return null; // anyone with the link gets in, so only an owner makes one
  return (
    <>
      <Button onClick={() => { setOpen(true); setCreated(null); setError(''); }}>
        {label || KIND_LABELS[kind] || 'Share upload link'}
      </Button>
      {open && created && (
        <Modal open title="Link ready" onClose={() => setOpen(false)}
          footer={<><Button onClick={() => setOpen(false)}>Close</Button><Button variant="primary" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</Button></>}>
          <div className="space-y-3">
            {created.blocked ? <Notice tone="warning">The signed-out link check failed. Check public access to /portal/* in the domain proxy before sharing.</Notice>
              : <Notice tone="success">Copy this private link now. It is only shown once.</Notice>}
            <a className="text-sm underline" href={created.url} target="_blank" rel="noreferrer">Open link in a new tab</a>
            <div className="panel-inset break-all p-3 font-mono text-xs text-ink">{created.url}</div>
            <p className="text-xs text-muted">Works until {dayMonth(created.expires_at)}. Turn it off sooner in <a className="text-ink underline decoration-edge underline-offset-2" href="#/settings/drive">Settings › Files and scans</a>.</p>
          </div>
        </Modal>
      )}
      {open && !created && (
        <FormModal title={KIND_LABELS[kind] || 'Upload link'} onClose={() => setOpen(false)} save={create} saveLabel="Create link" busyLabel="Creating…" busy={busy} error={error && new Error(error)}>
          <Fields>
            <TextInput label="Who it is for" info="They can send you files without an account" value={recipient} onChange={setRecipient} placeholder="Name or company" />
            <TextInput label="Works for (days)" type="number" min="1" max="365" value={days} onChange={setDays} />
          </Fields>
          <TextArea label="Note to them" rows={2} value={instructions} onChange={setInstructions} placeholder="Shown on the upload page" />
        </FormModal>
      )}
    </>
  );
}
