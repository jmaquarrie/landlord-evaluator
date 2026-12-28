// The popup behind Companies House in Settings › Connections: the free key that fills in each company's filing dates.
import { useState } from 'react';
import { Button, Notice, TextInput } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { toastSaved } from '../toast.js';
import FormModal from './FormModal.jsx';

const SOURCES = {
  settings: 'Saved. Paste a new key to replace it',
  server: 'Set on the server. A key pasted here is used instead',
  unreadable: 'The saved key can no longer be read. Paste it again',
};

export default function CompaniesHouseKey({ onClose, onSaved }) {
  const status = useLoad(() => api.get('/api/companies-house/key'), 'companies-house-key');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [refused, setRefused] = useState(null);
  // A new key is tried straight away, so a wrong one is found here and not on a company's page.
  const save = async (value) => {
    setBusy(true); setError(null); setRefused(null);
    try {
      status.setData(await api.put('/api/companies-house/key', { key: value }));
      setKey('');
      onSaved();
      const tried = value ? await api.post('/api/companies-house/key/check') : { ok: true };
      if (!tried.ok) { setRefused(tried.message); return; }
      toastSaved(value ? 'Key saved. Companies House accepted it' : 'Key removed');
      onClose();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const source = status.data?.source;
  return (
    <FormModal title="Companies House" onClose={onClose} save={() => save(key.trim())} saveLabel="Save key" busy={busy} error={error} needs={!key.trim() && 'the key'}
      left={['settings', 'unreadable'].includes(source) && <Button variant="danger" disabled={busy} onClick={() => save('')}>Remove key</Button>}>
      {status.loading ? <Loading /> : <ErrorNotice error={status.error} onRetry={status.reload} />}
      {refused && <Notice tone="warning">{refused}</Notice>}
      <TextInput type="password" autoComplete="off" label="API key" value={key} onChange={setKey} placeholder={SOURCES[source] || 'Paste your key'} hint="Kept on your server and never shown again" />
      <a className="text-sm font-medium text-ink hover:underline" href="https://developer.company-information.service.gov.uk/manage-applications" target="_blank" rel="noreferrer">Get a free key ↗</a>
    </FormModal>
  );
}
