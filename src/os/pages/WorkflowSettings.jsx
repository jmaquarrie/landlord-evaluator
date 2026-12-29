// Settings > n8n: where your n8n editor is, and the way in. n8n refuses to be shown inside another page (F-421).
import { useState } from 'react';
import { safeUrl } from '../../lib/safeUrl.js';
import { Button, Card, TextInput } from '../../components/ui.jsx';
import { DEFAULT_WORKFLOW_URL, workflowUrl } from '../../lib/workflowUrl.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice } from '../components.jsx';

function useWorkflows() {
  return useLoad(async () => (await api.get('/api/config/settings')).workflows || {}, 'workflows');
}

const NewTab = ({ url, ...props }) => {
  const href = safeUrl(url);
  return href ? <Button href={href} target="_blank" rel="noopener noreferrer" {...props}>Open n8n</Button> : null;
};

export function WorkflowSettings() {
  const config = useWorkflows();
  const [input, setInput] = useState(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState(null);
  const value = input ?? config.data?.url ?? DEFAULT_WORKFLOW_URL;
  async function save() {
    setError(null);
    try {
      const url = workflowUrl(value);
      if (!url)
        throw new Error(
          'Enter the editor address starting with http:// or https:// without a password, query or fragment.',
        );
      await api.put('/api/config/settings/workflows', { value: { ...config.data, url } });
      setInput(url);
      setStatus('Saved');
    } catch (e) {
      setError(e);
    }
  }
  return (
    <Card title="n8n editor" info="Your workflows open in their own tab, at this address" actions={workflowUrl(value) && <NewTab url={workflowUrl(value)} />}>
      <div className="space-y-3">
        <ErrorNotice error={error || config.error} />
        <TextInput
          label="Editor address"
          value={value}
          onChange={(v) => {
            setInput(v);
            setStatus('');
          }}
          hint={`Default: ${DEFAULT_WORKFLOW_URL}. An address on your home network only opens while you are on it. Leave out API keys.`}
        />
        <div className="flex items-center gap-2">
          <span role="status" className="text-xs text-brand empty:hidden">
            {status}
          </span>
          <Button variant="primary" disabled={!config.data} onClick={save}>
            Save
          </Button>
        </div>
      </div>
    </Card>
  );
}
