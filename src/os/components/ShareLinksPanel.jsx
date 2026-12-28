// In-app panel for creating, copying, tracking, and revoking broker/JV share links.
import { useState } from 'react';
import { Button, Card, Field, Input, Modal, Tag, Toggle } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { showToast } from '../toast.js';

export default function ShareLinksPanel({ entityId, kind = 'lender_pack', recordId = null, defaultTitle = 'Shared pack', canWrite = true }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(defaultTitle);
  const [recipientName, setRecipientName] = useState('');
  const [recipientEmail, setRecipientEmail] = useState('');
  const [passcode, setPasscode] = useState('');
  const [expiresInDays, setExpiresInDays] = useState('14');
  const [allowDownload, setAllowDownload] = useState(true);
  const [creating, setCreating] = useState(false);
  const [lastUrl, setLastUrl] = useState('');

  const links = useLoad(
    () => (entityId ? api.get('/api/share-links', { entity_id: entityId, kind, ...(recordId ? { record_id: recordId } : {}) }) : Promise.resolve([])),
    [entityId || '', kind, recordId || ''],
  );

  if (!entityId) return null;

  const create = async () => {
    setCreating(true);
    try {
      const res = await api.post('/api/share-links', {
        entity_id: entityId,
        kind,
        record_id: recordId,
        title: title.trim() || defaultTitle,
        recipient_name: recipientName.trim() || null,
        recipient_email: recipientEmail.trim() || null,
        passcode: passcode.trim(),
        allow_download: allowDownload,
        expiresInDays: Number(expiresInDays) || 14,
      });
      const fullUrl = `${window.location.origin}${window.location.pathname}${res.sharePath}`;
      setLastUrl(fullUrl);
      navigator.clipboard?.writeText(fullUrl);
      showToast('Share link created and copied.', { tone: 'ok' });
      setPasscode('');
      links.reload();
    } catch (err) {
      showToast(err?.message || 'Could not create share link.', { tone: 'danger' });
    } finally {
      setCreating(false);
    }
  };

  const revoke = async (id) => {
    try {
      await api.post(`/api/share-links/${id}/revoke`, {});
      showToast('Share link revoked.', { tone: 'ok' });
      links.reload();
    } catch (err) {
      showToast(err?.message || 'Could not revoke link.', { tone: 'danger' });
    }
  };

  return (
    <Card
      title="Share links"
      info="Time-limited, revocable read-only links scoped strictly to this owning entity."
      actions={canWrite ? <Button size="sm" onClick={() => { setLastUrl(''); setOpen(true); }}>Create share link</Button> : null}
    >
      <ErrorNotice error={links.error} onRetry={links.reload} />
      {links.loading ? <Loading /> : (links.data || []).length === 0 ? (
        <p className="text-sm text-muted">No share links created yet.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {links.data.map((l) => {
            const revoked = Boolean(l.revoked_at);
            const expired = !revoked && new Date(l.expires_at).getTime() < Date.now();
            return (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-ink">{l.title}</span>
                    {revoked ? <Tag tone="danger">Revoked</Tag> : expired ? <Tag tone="neutral">Expired</Tag> : <Tag tone="success">Active</Tag>}
                    {l.has_passcode && <Tag tone="neutral">Passcode</Tag>}
                  </div>
                  <p className="text-xs text-muted">
                    {l.view_count} view{l.view_count === 1 ? '' : 's'} · expires {String(l.expires_at).slice(0, 10)}
                    {l.recipient_name ? ` · ${l.recipient_name}` : ''}
                  </p>
                </div>
                {canWrite && !revoked && (
                  <Button size="sm" onClick={() => revoke(l.id)}>Revoke</Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Create share link"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{lastUrl ? 'Done' : 'Cancel'}</Button>
            {!lastUrl && (
              <Button variant="primary" disabled={creating || !title.trim()} onClick={create}>
                {creating ? 'Creating…' : 'Create link'}
              </Button>
            )}
          </>
        }
      >
        {lastUrl ? (
          <div className="space-y-3">
            <p className="text-sm text-ink">Copy this link now — for security, the raw token is not stored and cannot be shown again.</p>
            <div className="flex items-center gap-2">
              <Input readOnly value={lastUrl} aria-label="Created share link" />
              <Button onClick={() => { navigator.clipboard?.writeText(lastUrl); showToast('Copied.'); }}>Copy</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <Field label="Title">
              <Input value={title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Recipient name">
                <Input value={recipientName} onChange={(e) => setRecipientName(e.target.value)} placeholder="Broker or JV partner" />
              </Field>
              <Field label="Recipient email">
                <Input type="email" value={recipientEmail} onChange={(e) => setRecipientEmail(e.target.value)} />
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Passcode" hint="Stored as a salted hash.">
                <Input type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} placeholder="Leave blank for open link" />
              </Field>
              <Field label="Expires in (days)">
                <Input type="number" min="1" max="90" value={expiresInDays} onChange={(e) => setExpiresInDays(e.target.value)} />
              </Field>
            </div>
            <Toggle checked={allowDownload} onChange={setAllowDownload} label="Allow PDF schedule download" />
          </div>
        )}
      </Modal>
    </Card>
  );
}
