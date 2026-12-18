import { useState } from 'react';
import { Button, Card, Notice, TextInput } from '../../components/ui.jsx';
import { workflowUrl } from '../../lib/workflowUrl.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { useSession } from '../session.jsx';

function useWorkflows() {
  return useLoad(async () => (await api.get('/api/config/settings')).workflows || {}, 'workflows');
}

export function WorkflowSettings() {
  const config = useWorkflows();
  const [input, setInput] = useState(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState(null);
  const value = input ?? config.data?.url ?? '';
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
      setStatus('Address saved');
    } catch (e) {
      setError(e);
    }
  }
  return (
    <Card title="n8n editor" subtitle="Open your existing n8n editor from Workflows">
      <div className="space-y-3">
        <ErrorNotice error={error || config.error} />
        <TextInput
          label="Editor address"
          value={value}
          onChange={(v) => {
            setInput(v);
            setStatus('');
          }}
          hint="Use a trusted address reachable from this browser. On a phone, localhost refers to the phone. Leave out API keys."
        />
        <div className="flex items-center gap-3">
          <Button variant="primary" disabled={!config.data} onClick={save}>
            Save
          </Button>
          <a href="#/workflows" className="text-sm text-teal underline">
            Open Workflows
          </a>
          <span role="status" className="text-xs text-teal">
            {status}
          </span>
        </div>
      </div>
    </Card>
  );
}

function Editor() {
  const cfg = useWorkflows();
  const url = workflowUrl(cfg.data?.url);
  const [revision, setRevision] = useState(0);
  if (cfg.loading) return <Loading />;
  return (
    <>
      <PageHeader
        title="Workflows"
        subtitle="n8n editor"
        actions={
          <>
            <a className="text-sm text-teal underline" href="#/settings/workflows">
              Change address
            </a>
            {url && (
              <>
                <Button onClick={() => setRevision(revision + 1)}>Reload editor</Button>
                <a className="text-sm text-teal underline" href={url} target="_blank" rel="noopener noreferrer">
                  Open n8n in a new tab ↗
                </a>
              </>
            )}
          </>
        }
      />
      <ErrorNotice error={cfg.error} onRetry={cfg.reload} />
      {!url ? (
        <Notice>Set the editor address in Settings › Workflows.</Notice>
      ) : (
        <>
          <p className="mb-2 text-xs text-muted">
            If your browser or n8n blocks the embedded editor, open it in a new tab. Changes in the editor go directly
            to n8n.
          </p>
          <iframe
            key={revision}
            src={url}
            title="n8n workflow editor"
            referrerPolicy="no-referrer"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
            className="h-[calc(100dvh-13rem)] min-h-[440px] w-full rounded-lg border border-line bg-white"
          />
        </>
      )}
    </>
  );
}

export default function WorkflowsPage() {
  const s = useSession();
  return (
    <RequireServer title="Workflows">
      {s.isOwner ? <Editor /> : <Notice>Only an owner can open the workflow editor.</Notice>}
    </RequireServer>
  );
}
