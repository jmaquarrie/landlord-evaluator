import { filterSummary } from '../../lib/research.js';
// The log of one property search run: what was asked, what came back and where it went wrong (F-458).
import { useState } from 'react';
import { Button, Modal, Notice, Tag, Heading, cx } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { siteName } from '../research.js';
import { logText } from '../../lib/researchLog.js';

const TONES = { failed: 'danger', partial: 'warning', complete: 'success' };
const clock = (at) => new Date(at).toLocaleTimeString('en-GB');

export default function ResearchRunLog({ runId, onClose }) {
  const load = useLoad(() => api.get(`/api/research/runs/${runId}/log`), `research-log:${runId}`);
  const [copied, setCopied] = useState('');
  const run = load.data;
  const copy = async () => {
    try { await navigator.clipboard.writeText(logText(run)); setCopied('Copied'); } catch { setCopied('Could not copy. Select the text instead.'); }
  };
  const failed = (run?.report.sites || []).filter((s) => s.error);
  return (
    <Modal open wide title={run ? `Log · ${run.search}` : 'Log'} onClose={onClose} footer={<>
      {copied && <span role="status" className="mr-auto text-xs text-muted">{copied}</span>}
      <Button disabled={!run} onClick={copy}>Copy log</Button>
      <Button variant="primary" onClick={onClose}>Close</Button>
    </>}>
      {load.error ? <ErrorNotice error={load.error} onRetry={load.reload} /> : !run ? <Loading /> : (
        <div className="space-y-4 text-sm">
          <p className="flex flex-wrap items-center gap-2 text-muted">
            <Tag tone={TONES[run.status] || 'neutral'}>{run.status}</Tag>
            {new Date(run.started_at).toLocaleString('en-GB')} · {run.trigger} · version {run.version}
          </p>
          {run.report.sites?.filter(s => s.filtered > 0).map(s => (
            <p key={s.site} className="text-sm"><strong>{siteName(s.site)}</strong> · {s.filtered} filtered out · {filterSummary(s)}</p>
          ))}
          {run.report.error && <Notice tone="danger">{run.report.error}</Notice>}
          {run.setup && (
            <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
              {[['Agent', run.setup.agent], ['Model', run.setup.model], ['Provider', run.setup.provider], ['Gateway', run.setup.gateway], ['Connection', run.report.transport], ['Saved time limit per site', run.report.timeoutMinutes && `${run.report.timeoutMinutes} min`]]
                .filter(([, v]) => v).map(([k, v]) => <div key={k} className="flex min-w-0 gap-2"><dt className="shrink-0 text-muted">{k}</dt><dd className="min-w-0 break-words text-ink">{v}</dd></div>)}
            </dl>
          )}
          {failed.map((s) => (
            <div key={s.site} className="panel-inset space-y-1 p-3">
              <Heading>{siteName(s.site)}</Heading>
              <p className="text-rose-700">{s.error}</p>
              {s.diagnostic && <p className="break-words text-xs text-muted">{Object.entries(s.diagnostic).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · ')}</p>}
              {s.reply && <details className="text-xs"><summary>What the agent answered</summary><pre tabIndex={0} className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono">{s.reply}</pre></details>}
            </div>
          ))}
          {run.detailed ? (
            <ol className="panel-inset max-h-[50vh] space-y-1 overflow-auto p-3 font-mono text-xs">
              {run.log.map((l, i) => (
                <li key={i} className={cx('break-words', l.level === 'error' ? 'text-rose-700' : l.level === 'warning' ? 'text-amber-700' : 'text-ink')}>
                  <span className="text-muted">{clock(l.at)}{l.until && `–${clock(l.until)}`}</span>{' '}
                  {l.level !== 'info' && `${l.level}: `}{l.site && `${siteName(l.site)}: `}{l.text}{l.times > 1 && ` (${l.times} times)`}
                  {l.more?.map((m, n) => <span key={n} className="block pl-4">{m}</span>)}
                </li>
              ))}
            </ol>
          ) : <p className="text-muted">This run is from before step by step logs were kept, so only its summary is here. Run the search again for a full log.</p>}
        </div>
      )}
    </Modal>
  );
}
