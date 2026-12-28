// History › Logs (#/history/logs): everything the app and the server did in the last 24 hours, for
// finding faults. Each line opens to show its details. Older lines are deleted (server/src/domain/logs.js).
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Caret, EmptyState, Notice, Tag, cx } from '../../components/ui.jsx';
import { api } from '../api.js';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import ListBar, { ListFrame } from '../components/ListBar.jsx';
import { useSession } from '../session.jsx';
import { formatFullTime } from './HistoryPage.jsx';

const SOURCES = { app: 'App', server: 'Server', job: 'Background', service: 'Other service', mcp: 'Outside agent', change: 'Change', ai: 'AI' };
const OPTIONS = [{ value: '', label: 'Everything' }, { value: 'app', label: 'In the app' }, { value: 'server', label: 'Server requests' }, { value: 'job', label: 'Background jobs' },
  { value: 'service', label: 'Other services' }, { value: 'mcp', label: 'Outside agents' }, { value: 'change', label: 'Saved changes' }, { value: 'ai', label: 'AI calls' }];
const LEVEL_OPTIONS = [{ value: '', label: 'All levels' }, { value: 'problems', label: 'Problems only' }];
const time = (at) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const label = (k) => { const s = k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, (_, a, b) => `${a} ${b.toLowerCase()}`); return s[0].toUpperCase() + s.slice(1); };
const text = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v, null, 2) : String(v));
const took = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`);

export default function LogsPage() {
  return <RequireServer title="Logs"><Logs /></RequireServer>;
}

function Logs() {
  const { isOwner } = useSession();
  const [filter, setFilter] = useState({ source: '', level: '', q: '' });
  const [typed, setTyped] = useState('');
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(() => new Set());
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setFilter((f) => (f.q === typed.trim() ? f : { ...f, q: typed.trim() })), 300);
    return () => clearTimeout(t);
  }, [typed]);

  const load = useCallback(async (before) => {
    const mine = ++turn.current;
    setBusy(true);
    setError(null);
    try {
      const r = await api.get('/api/logs', { ...filter, before });
      if (mine === turn.current) setData((d) => (before ? { ...r, items: [...d.items, ...r.items] } : r));
    } catch (e) {
      if (mine === turn.current) setError(e);
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  }, [filter]);
  useEffect(() => { if (isOwner) load(); }, [isOwner, load]);

  if (!isOwner) return <><PageHeader title="Logs" /><Notice>Only an owner can see the logs.</Notice></>;
  const items = data?.items || [];
  const toggle = (id) => setOpen((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const hasFilters = Boolean(filter.source || filter.level || typed.trim());

  return (
    <>
      <PageHeader title="Logs" info="Everything the app and the server did in the last 24 hours. Older lines are deleted automatically. What you type is never logged, only which fields were sent. Saved changes stay in Activity for good."
        refresh={{ busy, onClick: () => load() }}
        menu={[{ label: open.size ? 'Close all' : 'Open all', disabled: !items.length, onClick: () => setOpen(open.size ? new Set() : new Set(items.map((i) => i.id))) }]} />
      <ListFrame>
        <ListBar
          filters={[
            { key: 'source', label: 'Source', value: filter.source, off: '', options: OPTIONS, onChange: (source) => setFilter((f) => ({ ...f, source })) },
            { key: 'level', label: 'Level', value: filter.level, off: '', options: LEVEL_OPTIONS, onChange: (level) => setFilter((f) => ({ ...f, level })) },
          ]}
          search={{ label: 'Search logs', placeholder: 'Search logs', value: typed, onChange: setTyped }}
          onClear={hasFilters ? () => { setTyped(''); setFilter({ source: '', level: '', q: '' }); } : undefined}
          facts={`${items.length} ${items.length === 1 ? 'line' : 'lines'}`}
        />
        {error && <div className="border-b border-line px-3 py-2 sm:px-5"><ErrorNotice error={error} onRetry={() => load()} /></div>}
        {!data ? !error && <div className="p-4"><Loading /></div> : items.length === 0 ? (
          <div className="px-3 py-8 sm:px-5">
            <EmptyState title="Nothing logged" body={filter.source || filter.level || filter.q ? 'Try fewer filters.' : 'Lines appear here as you use the app.'} />
          </div>
        ) : (
          <div className="divide-y divide-line border-b border-line">
            {items.map((i) => <Row key={i.id} item={i} open={open.has(i.id)} onToggle={() => toggle(i.id)} />)}
          </div>
        )}
        {data?.next && <div className="py-4 text-center"><Button disabled={busy} onClick={() => load(data.next)}>{busy ? 'Loading…' : 'Show older'}</Button></div>}
      </ListFrame>
    </>
  );
}

function Row({ item, open, onToggle }) {
  const [copied, setCopied] = useState(false);
  const facts = { time: formatFullTime(item.at), by: item.actor, took: item.ms === null ? null : took(item.ms), ...item.details };
  const shown = Object.entries(facts).filter(([, v]) => v !== null && v !== undefined && v !== '');
  const copy = async () => {
    try { await navigator.clipboard.writeText([item.message, ...shown.map(([k, v]) => `${label(k)}: ${text(v)}`)].join('\n')); setCopied(true); } catch { setCopied(false); }
  };
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={onToggle} className={cx('flex w-full flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-left transition hover:bg-paper/60 sm:flex-nowrap sm:px-5', open && 'bg-paper/40')}>
        <Caret open={open} />
        <span className="shrink-0 font-mono text-2xs tabular-nums text-muted">{time(item.at)}</span>
        <Tag className="shrink-0">{SOURCES[item.source]}</Tag>
        {item.level !== 'info' && <Tag tone={item.level === 'error' ? 'danger' : 'warning'} className="shrink-0">{item.level === 'error' ? 'Error' : 'Warning'}</Tag>}
        <span className={cx('min-w-0 basis-full text-sm sm:flex-1 sm:basis-0', open ? 'break-words' : 'truncate')}>{item.message}</span>
        <span className="hidden shrink-0 text-xs tabular-nums text-muted sm:inline">{[item.actor, item.ms !== null && took(item.ms)].filter(Boolean).join(' · ')}</span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-line bg-paper/40 px-3 py-3 text-xs sm:px-5">
          <dl className="space-y-1.5">
            {shown.map(([k, v]) => (
              <div key={k} className="sm:flex sm:gap-3">
                <dt className="shrink-0 text-muted sm:w-28">{label(k)}</dt>
                <dd className="min-w-0 flex-1">{typeof v === 'object' || String(v).includes('\n')
                  ? <pre tabIndex={0} className="max-h-80 overflow-auto whitespace-pre-wrap break-words panel-inset p-2 font-mono text-2xs">{text(v)}</pre>
                  : <span className="break-words">{text(v)}</span>}</dd>
              </div>
            ))}
          </dl>
          <div className="flex justify-end"><Button onClick={copy}>{copied ? 'Copied' : 'Copy details'}</Button></div>
        </div>
      )}
    </div>
  );
}
