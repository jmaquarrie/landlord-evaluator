import { useEffect, useState } from 'react';
import { Button, Card, Notice, TextInput, Toggle } from '../../components/ui.jsx';
import { DEFAULT_WORKFLOW_URL, workflowUrl } from '../../lib/workflowUrl.js';
import { apiBase, getServerConfig } from '../../state/sync.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, RequireServer } from '../components.jsx';
import { useSession } from '../session.jsx';

function useWorkflows() {
  return useLoad(async () => (await api.get('/api/config/settings')).workflows || {}, 'workflows');
}

export function WorkflowSettings() {
  const config = useWorkflows();
  const [input, setInput] = useState(null);
  const [proxy, setProxy] = useState(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState(null);
  const value = input ?? config.data?.url ?? DEFAULT_WORKFLOW_URL;
  const useProxy = proxy ?? Boolean(config.data?.proxy);
  async function save() {
    setError(null);
    try {
      const url = workflowUrl(value);
      if (!url)
        throw new Error(
          'Enter the editor address starting with http:// or https:// without a password, query or fragment.',
        );
      await api.put('/api/config/settings/workflows', { value: { ...config.data, url, proxy: useProxy } });
      setInput(url);
      setStatus('Saved');
    } catch (e) {
      setError(e);
    }
  }
  return (
    <Card title="n8n editor" subtitle="Open your existing n8n editor from Workflows">
      <div className="space-y-3">
        <ErrorNotice error={error || config.error} />
        {value.startsWith('http://') && <Notice tone="warning">For Safari and remote access, serve n8n and NectarOS over HTTPS. Open the editor directly to sign in if Safari blocks embedded cookies. Secure cookies are configured on the n8n host.</Notice>}
        <TextInput
          label="Editor address"
          value={value}
          onChange={(v) => {
            setInput(v);
            setStatus('');
          }}
          hint={`Default: ${DEFAULT_WORKFLOW_URL}. Use a trusted address reachable from this browser. Leave out API keys.`}
        />
        <Toggle
          label="Use built-in reverse proxy (/api/hermes/n8n-proxy/)"
          hint="Strips X-Frame-Options and CSP frame-ancestors headers and accepts self-signed LAN TLS certificates."
          checked={useProxy}
          onChange={(v) => {
            setProxy(v);
            setStatus('');
          }}
        />
        <div className="rounded-lg border border-line bg-paper p-3 text-xs text-muted space-y-1.5">
          <div className="font-semibold text-ink">If the embedded n8n iframe is blocked or shows a TLS warning</div>
          <p>1. Self-signed LAN HTTPS (<code>https://192.168.1.152:5678/</code>): open n8n once in a new tab and accept the certificate, or enable the built-in reverse proxy above.</p>
          <p>2. Direct framing on n8n: set <code>N8N_EDITOR_BASE_URL={value || DEFAULT_WORKFLOW_URL}</code> and remove <code>X-Frame-Options</code> / allow <code>Content-Security-Policy: frame-ancestors &apos;self&apos; *</code> in your reverse proxy (Caddy/Nginx).</p>
        </div>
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
  const directUrl = workflowUrl(cfg.data?.url) || DEFAULT_WORKFLOW_URL;
  const [proxied, setProxied] = useState(null);
  const [revision, setRevision] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [iframeFailed, setIframeFailed] = useState(false);
  const [proxySession, setProxySession] = useState({ status: 'idle', error: null, revision: -1 });

  const useProxy = proxied ?? Boolean(cfg.data?.proxy);
  const serverBase = apiBase(getServerConfig().url) || '';
  const proxySrc = `${serverBase}/api/hermes/n8n-proxy/`;
  const src = useProxy ? proxySrc : directUrl;

  useEffect(() => {
    if (cfg.loading || !useProxy) return undefined;
    let active = true;
    setProxySession({ status: 'loading', error: null, revision });
    api.post('/api/hermes/n8n-proxy/session', {})
      .then(() => {
        if (active) setProxySession({ status: 'ready', error: null, revision });
      })
      .catch((e) => {
        if (active) setProxySession({ status: 'error', error: e, revision });
      });
    return () => { active = false; };
  }, [cfg.loading, useProxy, revision]);

  if (cfg.loading) {
    return (
      <div className="fixed inset-0 top-12 z-[25] flex items-center justify-center bg-paper lg:left-[224px] lg:top-0">
        <Loading />
      </div>
    );
  }

  const proxyReady = !useProxy || (proxySession.status === 'ready' && proxySession.revision === revision);

  return (
    <div className="fixed inset-0 top-12 z-[25] bg-white lg:left-[224px] lg:top-0">
      {cfg.error && (
        <div className="p-3">
          <ErrorNotice error={cfg.error} onRetry={cfg.reload} />
        </div>
      )}
      {useProxy && !proxyReady ? (
        <div className="flex h-full items-center justify-center bg-paper p-4">
          {proxySession.status === 'error' ? (
            <div className="max-w-md space-y-3 rounded-xl border border-line bg-white p-4 shadow-card">
              <h2 className="text-sm font-semibold text-ink">Could not start n8n proxy session</h2>
              <ErrorNotice error={proxySession.error} onRetry={() => setRevision((r) => r + 1)} />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="primary" onClick={() => setRevision((r) => r + 1)}>Retry</Button>
                <a
                  className="inline-flex h-7 items-center rounded-md border border-line bg-white px-2.5 text-xs font-medium text-teal hover:bg-paper"
                  href={directUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open n8n directly ↗
                </a>
              </div>
            </div>
          ) : (
            <Loading />
          )}
        </div>
      ) : (
        <iframe
          key={`${revision}:${src}`}
          src={src}
          title="n8n workflow editor"
          referrerPolicy="no-referrer"
          allow="clipboard-read; clipboard-write"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
          onLoad={() => setIframeFailed(false)}
          onError={() => setIframeFailed(true)}
          className="h-full w-full border-0 bg-white"
        />
      )}

      {(!useProxy ? directUrl.startsWith('http://') : location.protocol==='http:') &&
        <div className="absolute bottom-3 left-3 max-w-[60%] rounded-lg border border-line bg-white p-2 text-xs shadow">
          Cookie error? <a className="text-teal underline" href={directUrl} target="_blank" rel="noreferrer">Open n8n</a> or <a className="text-teal underline" href="#/settings/workflows">set an HTTPS address</a>.
        </div>}
      {/* Tiny floating corner button for reload / proxy / troubleshooting */}
      <div className="fixed bottom-3 right-3 lg:right-44 z-30 flex flex-col items-end gap-2">
        {(menuOpen || iframeFailed) && (
          <div className="w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-line bg-white p-3 text-xs shadow-lg space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-ink">n8n connection</span>
              <button
                type="button"
                onClick={() => { setMenuOpen(false); setIframeFailed(false); }}
                className="text-muted hover:text-ink"
                aria-label="Close n8n options"
              >
                ✕
              </button>
            </div>
            {iframeFailed && (
              <Notice tone="warning">
                The iframe could not load directly. Try proxied mode or open n8n in a new tab to trust the LAN TLS certificate.
              </Notice>
            )}
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" onClick={() => setRevision((r) => r + 1)}>Reload</Button>
              <Button
                size="sm"
                variant={useProxy ? 'accent' : 'secondary'}
                onClick={() => { setProxied(!useProxy); setRevision((r) => r + 1); }}
              >
                {useProxy ? 'Using proxy' : 'Try built-in proxy'}
              </Button>
              <a
                className="inline-flex h-7 items-center rounded-md border border-line bg-white px-2.5 text-xs font-medium text-teal hover:bg-paper"
                href={directUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open tab ↗
              </a>
            </div>
            <div className="rounded bg-paper p-2 text-[11px] text-muted space-y-1">
              <div><strong className="text-ink">Target:</strong> <span className="break-all">{directUrl}</span></div>
              <div>If blocked by <code>X-Frame-Options</code> / <code>CSP</code> or self-signed cert: open in a new tab once to accept the LAN certificate, or configure <code>N8N_EDITOR_BASE_URL</code> and strip frame headers on n8n&apos;s reverse proxy.</div>
            </div>
            <div className="flex justify-between items-center pt-1 border-t border-line">
              <a href="#/settings/workflows" className="text-teal underline">Settings › Workflows</a>
              <span className="text-[11px] text-muted">{useProxy ? 'Proxied' : 'Direct'}</span>
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={() => setMenuOpen((o) => !o)}
          title="n8n editor options"
          aria-label="n8n editor options"
          className="flex h-8 items-center gap-1.5 rounded-full border border-line bg-white/90 px-2.5 text-xs font-medium text-ink shadow-sm backdrop-blur hover:bg-white"
        >
          <span className="h-2 w-2 rounded-full bg-teal" />
          n8n
        </button>
      </div>
    </div>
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
