import { useState } from 'react';
import { Button, Card, DataTable, Notice, Tag } from '../../components/ui.jsx';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { dayMonth } from '../format.js';

export default function UploadLinksCard() {
  const portals = useLoad(() => api.get('/api/portals'), 'portal-links');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState(null);

  const revokePortal = async (id) => {
    if (!await confirmDialog({ title: 'Turn off this upload link?', message: 'It stops working straight away for anyone who has it.', confirmLabel: 'Turn off', danger: true })) return;
    setBusy(`revoke:${id}`);
    setError(null);
    setMessage('');
    try {
      await api.del(`/api/portals/${id}`);
      portals.reload();
      setMessage('Upload link revoked.');
    } catch (e) {
      setError(e);
    } finally {
      setBusy('');
    }
  };

  return (
    <Card padded={false} title="Active upload links" subtitle="Shared with contractors, tenants and agents" info="Each link expires by itself. Turn one off here.">
      {(error || message) && (
        <div className="space-y-2 p-3 sm:p-4">
          <ErrorNotice error={error} />
          {message && <Notice tone="success">{message}</Notice>}
        </div>
      )}
      {portals.loading ? <div className="p-4"><Loading /></div> : (
        <DataTable>
          <thead>
            <tr>
              <th>Portal</th>
              <th>Property / Job</th>
              <th>Uses</th>
              <th>Expires</th>
              <th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {(portals.data || []).length === 0 ? (
              <tr><td colSpan={5} className="text-center text-xs text-muted">No upload links created yet.</td></tr>
            ) : (portals.data || []).map((p) => (
              <tr key={p.id}>
                <td>
                  <div className="font-semibold text-ink">{p.title || p.kind}</div>
                  <div className="text-2xs text-muted">{p.kind.replace(/_/g, ' ')}{p.recipient_name ? ` · ${p.recipient_name}` : ''}</div>
                </td>
                <td className="text-xs text-muted">{p.property_name || p.project_name || '—'}</td>
                <td className="text-xs tabular-nums">{p.submissions_count} / {p.max_submissions}</td>
                <td className="text-xs text-muted">
                  {p.revoked_at ? <Tag tone="neutral">Revoked</Tag> : dayMonth(p.expires_at)}
                </td>
                <td className="text-right">
                  {!p.revoked_at && (
                    <Button variant="danger" disabled={Boolean(busy)} onClick={() => revokePortal(p.id)}>
                      Revoke
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </Card>
  );
}
