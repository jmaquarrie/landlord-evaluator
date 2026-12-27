import { useState } from 'react';
import { Button, Modal, Notice, TextArea, TextInput } from '../../components/ui.jsx';
import { api } from '../api.js';
import { dayMonth } from '../format.js';
import { useSession } from '../session.jsx';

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
      setCreated(res);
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
      <Button size={size} onClick={() => { setOpen(true); setCreated(null); setError(''); }}>
        {label || KIND_LABELS[kind] || 'Share upload link'}
      </Button>
      <Modal
        open={open}
        title={KIND_LABELS[kind] || 'Create upload link'}
        onClose={() => setOpen(false)}
        footer={created ? (
          <>
            <Button onClick={() => setOpen(false)}>Close</Button>
            <Button variant="primary" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</Button>
          </>
        ) : (
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" disabled={busy} onClick={create}>
              {busy ? 'Creating…' : 'Create link'}
            </Button>
          </>
        )}
      >
        <div className="space-y-3">
          <p className="text-xs text-muted">
            Creates a private expiring link so someone can upload directly to NectarOS without logging in.
          </p>
          {error && <Notice tone="danger">{error}</Notice>}
          {created ? (
            <div className="space-y-2">
              <Notice tone="success">Link created. Share this URL securely — it is only shown once.</Notice>
              <div className="panel-inset p-2.5 font-mono text-xs break-all text-ink">
                {created.url}
              </div>
              <p className="text-2xs text-muted">
                Expires {dayMonth(created.expires_at)}. You can revoke it any time in Settings › Autopilot &amp; rules.
              </p>
            </div>
          ) : (
            <>
              <TextInput label="Recipient (optional)" value={recipient} onChange={setRecipient} placeholder="Name or company" />
              <TextInput label="Expires in (days)" type="number" min="1" max="365" value={days} onChange={setDays} />
              <TextArea label="Instructions (optional)" rows={2} value={instructions} onChange={setInstructions} placeholder="Any details shown on the upload page…" />
            </>
          )}
        </div>
      </Modal>
    </>
  );
}
