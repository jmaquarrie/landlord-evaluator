// In-app panel for requesting built-in e-signatures on attachments (Property › Documents).
import { useState } from 'react';
import { Button, Card, Field, Input, Modal, Picker, Tag, TextArea, Toggle } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { showToast } from '../toast.js';
import { isWaiting } from './AsksFirst.jsx';

const STATUS_TONE = {
  sent: 'check',
  viewed: 'check',
  signed: 'success',
  revoked: 'danger',
  expired: 'neutral',
  declined: 'danger',
};

export default function SigningPanel({ entityId, recordType, recordId, canWrite = true }) {
  const [open, setOpen] = useState(false);
  const [attachmentId, setAttachmentId] = useState('');
  const [title, setTitle] = useState('');
  const [signerName, setSignerName] = useState('');
  const [signerEmail, setSignerEmail] = useState('');
  const [message, setMessage] = useState('');
  const [proposeEmail, setProposeEmail] = useState(true);
  const [saving, setSaving] = useState(false);
  const [lastUrl, setLastUrl] = useState('');

  const reqs = useLoad(
    () => (recordId ? api.get('/api/signing', { record_type: recordType, record_id: recordId }) : Promise.resolve([])),
    `signing:${recordType}:${recordId || ''}`,
  );
  const attachments = useLoad(
    () => (open && recordId ? api.get(`/api/attachments/${recordType}/${recordId}`) : Promise.resolve([])),
    `signing-atts:${open}:${recordType}:${recordId || ''}`,
  );

  const create = async () => {
    setSaving(true);
    try {
      const res = await api.post('/api/signing', {
        entity_id: entityId,
        record_type: recordType,
        record_id: recordId,
        attachment_id: attachmentId,
        title: title.trim(),
        signer_name: signerName.trim(),
        signer_email: signerEmail.trim(),
        message: message.trim() || null,
        proposeEmail,
      });
      const fullUrl = `${window.location.origin}${window.location.pathname}${res.signPath}`;
      setLastUrl(fullUrl);
      navigator.clipboard?.writeText(fullUrl);
      showToast(!proposeEmail ? 'Signing link copied.' : isWaiting(res) ? 'Signing link copied. The email goes when you approve it on Today.' : 'Signing link copied. The email is on its way.', { tone: 'ok' });
      reqs.reload();
    } catch (err) {
      showToast(err?.message || 'Could not create signing request.', { tone: 'danger' });
    } finally {
      setSaving(false);
    }
  };

  const revoke = async (id) => {
    try {
      await api.post(`/api/signing/${id}/revoke`, {});
      showToast('Signing link revoked.', { tone: 'ok' });
      reqs.reload();
    } catch (err) {
      showToast(err?.message || 'Could not revoke request.', { tone: 'danger' });
    }
  };

  const fileChoices = (attachments.data || []).filter((a) => a.storage !== 'link');

  return (
    <Card
      title="E-signatures"
      info="Built-in signing links with SHA-256 document hashing and an Audit Certificate PDF."
      actions={canWrite ? <Button onClick={() => { setLastUrl(''); setOpen(true); }}>Request signature</Button> : null}
    >
      <ErrorNotice error={reqs.error} onRetry={reqs.reload} />
      {reqs.loading ? <Loading /> : (reqs.data || []).length === 0 ? (
        <p className="text-sm text-muted">No signature requests yet.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {reqs.data.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-ink">{r.title}</span>
                  <Tag tone={STATUS_TONE[r.status] || 'neutral'}>{r.status}</Tag>
                </div>
                <p className="text-xs text-muted">
                  {r.signer_name} ({r.signer_email}) · {r.filename}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {r.certificate_attachment_id && (
                  <Button href={`/api/attachments/${r.certificate_attachment_id}`} target="_blank" rel="noreferrer">
                    Certificate
                  </Button>
                )}
                {canWrite && ['sent', 'viewed'].includes(r.status) && (
                  <Button onClick={() => revoke(r.id)}>Revoke</Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Request e-signature"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{lastUrl ? 'Done' : 'Cancel'}</Button>
            {!lastUrl && (
              <Button variant="primary" disabled={saving || !attachmentId || !title.trim() || !signerName.trim() || !signerEmail.trim()} onClick={create}>
                {saving ? 'Creating…' : 'Create signing link'}
              </Button>
            )}
          </>
        }
      >
        {lastUrl ? (
          <div className="space-y-3">
            <p className="text-sm text-ink">Copy this signing link now — only its SHA-256 hash is stored on the server.</p>
            <div className="flex items-center gap-2">
              <Input readOnly value={lastUrl} aria-label="Created signing link" />
              <Button onClick={() => { navigator.clipboard?.writeText(lastUrl); showToast('Copied.'); }}>Copy</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <Field label="Document">
              <Picker value={attachmentId} onChange={(e) => setAttachmentId(e.target.value)}>
                <option value="">Select an uploaded file…</option>
                {fileChoices.map((a) => <option key={a.id} value={a.id}>{a.filename}</option>)}
              </Picker>
            </Field>
            <Field label="Title">
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. AST renewal agreement" />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Signer name">
                <Input value={signerName} onChange={(e) => setSignerName(e.target.value)} />
              </Field>
              <Field label="Signer email">
                <Input type="email" value={signerEmail} onChange={(e) => setSignerEmail(e.target.value)} />
              </Field>
            </div>
            <TextArea label="Message" value={message} onChange={setMessage} rows={2} />
            <Toggle checked={proposeEmail} onChange={setProposeEmail} label="Queue invite email in Approvals" />
          </div>
        )}
      </Modal>
    </Card>
  );
}
