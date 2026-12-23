import { useState } from 'react';
import { Button, Card, Notice, TextButton, TextInput } from '../../components/ui.jsx';
import { DEFAULT_WORKFLOW_URL, workflowUrl } from '../../lib/workflowUrl.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { useSession } from '../session.jsx';
import { tellWorkflowAddress } from '../workflowLink.js';

function useWorkflows() {
  return useLoad(async () => (await api.get('/api/config/settings')).workflows || {}, 'workflows');
}

const NewTab = ({ url, ...props }) => <Button href={url} target="_blank" rel="noopener noreferrer" {...props}>Open n8n</Button>;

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
      tellWorkflowAddress(url);
      setStatus('Saved');
    } catch (e) {
      setError(e);
    }
  }
  return (
    <Card title="n8n editor" info="Workflows in the menu opens this address in a new tab">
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
        <div className="flex items-center gap-3">
          <span role="status" className="text-xs text-brand">
            {status}
          </span>
          {workflowUrl(value) && <NewTab url={workflowUrl(value)} />}
          <Button variant="primary" disabled={!config.data} onClick={save}>
            Save
          </Button>
        </div>
      </div>
    </Card>
  );
}

/** Links to Workflows open n8n straight away. This is for a bookmark, or when the address could not be read. */
function OpenEditor() {
  const cfg = useWorkflows();
  const url = workflowUrl(cfg.data?.url) || DEFAULT_WORKFLOW_URL;
  if (cfg.loading) return <Loading />;
  return (
    <Card title="n8n editor">
      <div className="space-y-3">
        <ErrorNotice error={cfg.error} onRetry={cfg.reload} />
        <p className="break-words text-sm text-muted">Your workflows open in their own tab, at {url}</p>
        <div className="flex flex-wrap items-center gap-3">
          <TextButton href="#/settings/workflows">Change the address</TextButton>
          <NewTab url={url} variant="primary" />
        </div>
      </div>
    </Card>
  );
}

export default function WorkflowsPage() {
  const s = useSession();
  return (
    <RequireServer title="Workflows">
      <PageHeader title="Workflows" />
      {s.isOwner ? <OpenEditor /> : <Notice>Only an owner can open the workflow editor.</Notice>}
    </RequireServer>
  );
}
