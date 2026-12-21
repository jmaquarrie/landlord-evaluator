// System-wide Activity History (#/history).
// Shows every recorded action and AI call across NectarOS as scannable 1-liners,
// filterable by category, AI usage, status, date range, and search query, with
// expandable verbose descriptions, field diffs, AI token/cost stats, and record links.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Notice, Segmented, Select, Tag, cx } from '../../components/ui.jsx';
import { api } from '../api.js';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { useSession } from '../session.jsx';

const CATEGORY_META = {
  ai: { short: 'AI', label: 'AI calls', cls: 'bg-violet-50 text-violet-700 border-violet-200/80' },
  records: { short: 'Records', label: 'Records & CRM', cls: 'bg-slate-100 text-slate-700 border-slate-200/80' },
  comms: { short: 'Comms', label: 'Calls & Email', cls: 'bg-sky-50 text-sky-700 border-sky-200/80' },
  automation: { short: 'Auto', label: 'Recipes & Approvals', cls: 'bg-amber-50 text-amber-800 border-amber-200/80' },
  finance: { short: 'Finance', label: 'Finance & Books', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200/80' },
  analytics: { short: 'Reports', label: 'Reports & Dashboards', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200/80' },
  system: { short: 'System', label: 'Settings & Auth', cls: 'bg-stone-100 text-stone-700 border-stone-200/80' },
};

const AI_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'ai_only', label: 'AI used' },
  { value: 'ai_calls', label: 'AI calls' },
  { value: 'non_ai', label: 'Manual' },
];

const DAYS_OPTIONS = [
  { value: '', label: 'All time' },
  { value: '1', label: 'Last 24 hours' },
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
];

const csvCell = (v) => {
  if (typeof v === 'number') return String(v);
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s)
    ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`
    : s;
};

function formatTokens(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 10_000) return `${(num / 1_000).toFixed(1)}k`;
  return num.toLocaleString('en-GB');
}

function formatTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function formatFullTime(iso) {
  try {
    return new Date(iso).toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return String(iso || '');
  }
}

function dayKey(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown date';
  return d.toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
}

function dayHeading(key) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
  const yesterdayDate = new Date(Date.now() - 86400 * 1000);
  const yesterday = yesterdayDate.toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
  if (key === today) return 'Today';
  if (key === yesterday) return 'Yesterday';
  const parsed = new Date(`${key}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return key;
  return parsed.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/London',
  });
}

function exportHistoryCsv(items) {
  const headers = [
    'Timestamp',
    'Category',
    'Action',
    'Uses AI',
    'Actor',
    'Status',
    'Summary',
    'Model',
    'Tokens',
    'Cost GBP',
    'Description',
  ];
  const rows = [
    headers,
    ...items.map((item) => [
      item.at,
      item.categoryLabel || item.category,
      item.action,
      item.usesAi ? 'Yes' : 'No',
      item.actor,
      item.ok ? 'OK' : 'Failed',
      item.summary,
      item.ai?.model || '',
      item.ai?.totalTokens ?? '',
      item.ai?.costGbp != null ? item.ai.costGbp.toFixed(4) : '',
      item.verbose?.description || '',
    ]),
  ];
  const csv = rows.map((r) => r.map(csvCell).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `nectaros-history-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export default function HistoryPage() {
  return (
    <RequireServer title="History">
      <HistoryView />
    </RequireServer>
  );
}

function HistoryView() {
  const session = useSession();
  const [category, setCategory] = useState('all');
  const [ai, setAi] = useState('all');
  const [status, setStatus] = useState('all');
  const [days, setDays] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');

  const [items, setItems] = useState([]);
  const [stats, setStats] = useState({ matched: 0, aiCount: 0, aiCallCount: 0, aiTokens: 0, aiCostGbp: 0, errorCount: 0, byCategory: {} });
  const [categories, setCategories] = useState(() => Object.entries(CATEGORY_META).map(([id, m]) => ({ id, label: m.label })));
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const seqRef = useRef(0);

  // Debounce search input so typing feels responsive without hammering the API.
  useEffect(() => {
    const t = setTimeout(() => setQuery(searchInput.trim()), 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const fetchHistory = async ({ append = false, cursor = null } = {}) => {
    if (!session.isOwner) return;
    const seq = ++seqRef.current;
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const params = {
        limit: 100,
        category,
        ai,
        status,
        ...(days ? { days } : {}),
        ...(query ? { q: query } : {}),
        ...(append && cursor ? { before: cursor } : {}),
      };
      const res = await api.get('/api/history', params);
      if (seq !== seqRef.current) return;
      const incoming = res.items || [];
      if (append) {
        setItems((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          return [...prev, ...incoming.filter((x) => !seen.has(x.id))];
        });
      } else {
        setItems(incoming);
        setExpandedIds(new Set());
      }
      setHasMore(Boolean(res.hasMore));
      setNextBefore(res.nextBefore || null);
      if (res.stats) setStats(res.stats);
      if (Array.isArray(res.categories) && res.categories.length) setCategories(res.categories);
    } catch (e) {
      if (seq === seqRef.current) setError(e);
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  };

  useEffect(() => {
    fetchHistory({ append: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.isOwner, category, ai, status, days, query]);

  const grouped = useMemo(() => {
    const map = new Map();
    for (const item of items) {
      const dk = dayKey(item.at);
      if (!map.has(dk)) map.set(dk, []);
      map.get(dk).push(item);
    }
    return [...map.entries()];
  }, [items]);

  const hasActiveFilters = category !== 'all' || ai !== 'all' || status !== 'all' || Boolean(days) || Boolean(query);
  const allExpanded = items.length > 0 && items.every((i) => expandedIds.has(i.id));

  const toggleRow = (id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleExpandAll = () => {
    if (allExpanded) setExpandedIds(new Set());
    else setExpandedIds(new Set(items.map((i) => i.id)));
  };

  const resetFilters = () => {
    setCategory('all');
    setAi('all');
    setStatus('all');
    setDays('');
    setSearchInput('');
    setQuery('');
  };

  if (!session.isOwner) {
    return (
      <div className="space-y-3">
        <PageHeader eyebrow="Activity Log" title="History" subtitle="System-wide action and AI usage audit trail" />
        <Notice tone="info">The system-wide History log is only available to account owners.</Notice>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <PageHeader
        eyebrow="Activity Log"
        title="History"
        subtitle="Every action, automation, and AI call across NectarOS"
        actions={(
          <>
            <Button size="sm" onClick={() => fetchHistory({ append: false })} disabled={loading}>
              {loading ? 'Refreshing…' : 'Refresh'}
            </Button>
            {items.length > 0 && (
              <Button size="sm" onClick={toggleExpandAll}>
                {allExpanded ? 'Collapse all' : 'Expand all'}
              </Button>
            )}
            <Button size="sm" variant="secondary" disabled={!items.length} onClick={() => exportHistoryCsv(items)}>
              Export CSV
            </Button>
          </>
        )}
      />

      {/* Compact KPI / Summary Strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-xl border border-line bg-white px-3 py-2 shadow-card">
          <div className="text-[11px] font-medium text-muted">Events shown</div>
          <div className="font-display text-lg font-bold leading-tight tabular-nums text-ink">
            {items.length.toLocaleString('en-GB')}{hasMore ? '+' : ''}
          </div>
          <div className="text-[10.5px] text-muted">{stats.matched.toLocaleString('en-GB')} matched in window</div>
        </div>
        <div className="rounded-xl border border-line bg-white px-3 py-2 shadow-card">
          <div className="text-[11px] font-medium text-muted">AI actions</div>
          <div className="font-display text-lg font-bold leading-tight tabular-nums text-violet-700">
            {(stats.aiCount || 0).toLocaleString('en-GB')}
          </div>
          <div className="text-[10.5px] text-muted">{(stats.aiCallCount || 0).toLocaleString('en-GB')} model calls</div>
        </div>
        <div className="rounded-xl border border-line bg-white px-3 py-2 shadow-card">
          <div className="text-[11px] font-medium text-muted">AI usage</div>
          <div className="font-display text-lg font-bold leading-tight tabular-nums text-ink">
            {formatTokens(stats.aiTokens)} <span className="text-xs font-medium text-muted">tokens</span>
          </div>
          <div className="text-[10.5px] text-muted">£{(stats.aiCostGbp || 0).toFixed(4)} est. spend</div>
        </div>
        <button
          type="button"
          onClick={() => setStatus((s) => (s === 'failed' ? 'all' : 'failed'))}
          className={cx(
            'rounded-xl border px-3 py-2 text-left shadow-card transition',
            status === 'failed'
              ? 'border-rose-300 bg-rose-50'
              : 'border-line bg-white hover:border-rose-200',
          )}
        >
          <div className="text-[11px] font-medium text-muted">Issues</div>
          <div className={cx('font-display text-lg font-bold leading-tight tabular-nums', stats.errorCount > 0 ? 'text-rose-700' : 'text-ink')}>
            {(stats.errorCount || 0).toLocaleString('en-GB')}
          </div>
          <div className="text-[10.5px] text-muted">{status === 'failed' ? 'Showing failures only' : 'Click to filter failures'}</div>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="space-y-2 rounded-2xl border border-line bg-white p-2.5 shadow-card">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search actions, records, actors, AI models…"
            aria-label="Search history"
            className="h-8 min-w-[200px] flex-1 rounded-lg border border-line bg-paper/60 px-2.5 text-[13px] text-ink placeholder:text-muted/70 focus:border-teal focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-soft"
          />
          <Segmented
            size="sm"
            label="Filter by AI usage"
            value={ai}
            onChange={setAi}
            options={AI_OPTIONS}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0">
            <button
              type="button"
              onClick={() => setCategory('all')}
              className={cx(
                'inline-flex h-7 shrink-0 items-center rounded-full border px-2.5 text-xs font-medium transition',
                category === 'all'
                  ? 'border-teal bg-teal-soft text-teal'
                  : 'border-line bg-white text-muted hover:text-ink',
              )}
            >
              All types
            </button>
            {categories.map((cat) => {
              const active = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={cx(
                    'inline-flex h-7 shrink-0 items-center rounded-full border px-2.5 text-xs font-medium transition',
                    active
                      ? 'border-teal bg-teal-soft text-teal'
                      : 'border-line bg-white text-muted hover:text-ink',
                  )}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <div className="w-36">
              <Select
                value={days}
                onChange={setDays}
                aria-label="Date range"
                options={DAYS_OPTIONS}
              />
            </div>
            <button
              type="button"
              aria-pressed={status === 'failed'}
              onClick={() => setStatus((s) => (s === 'failed' ? 'all' : 'failed'))}
              className={cx(
                'inline-flex h-8 shrink-0 items-center rounded-lg border px-2.5 text-xs font-medium transition',
                status === 'failed'
                  ? 'border-rose-300 bg-rose-50 text-rose-700'
                  : 'border-line bg-white text-muted hover:text-ink',
              )}
            >
              Errors only
            </button>
            {hasActiveFilters && (
              <Button size="sm" variant="ghost" onClick={resetFilters}>Reset</Button>
            )}
          </div>
        </div>
      </div>

      <ErrorNotice error={error} onRetry={() => fetchHistory({ append: false })} />

      {loading && !items.length ? (
        <Card><Loading /></Card>
      ) : items.length === 0 ? (
        <Card>
          <div className="py-8 text-center">
            <p className="font-display text-sm font-bold text-ink">No matching history events</p>
            <p className="mt-1 text-xs text-muted">
              {hasActiveFilters
                ? 'Try widening the date range or clearing your filters.'
                : 'Actions, automations, and AI calls will appear here as you use NectarOS.'}
            </p>
            {hasActiveFilters && (
              <div className="mt-3">
                <Button size="sm" onClick={resetFilters}>Reset filters</Button>
              </div>
            )}
          </div>
        </Card>
      ) : (
        <div className="space-y-3">
          {grouped.map(([dk, rows]) => (
            <section key={dk} className="space-y-1">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  {dayHeading(dk)}
                </h2>
                <span className="text-[11px] tabular-nums text-muted">
                  {rows.length} {rows.length === 1 ? 'event' : 'events'}
                </span>
              </div>
              <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-card">
                {rows.map((item) => {
                  const isOpen = expandedIds.has(item.id);
                  const meta = CATEGORY_META[item.category] || CATEGORY_META.records;
                  return (
                    <div key={item.id} className="border-b border-line/70 last:border-0">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => toggleRow(item.id)}
                        className={cx(
                          'flex w-full items-center gap-2 px-3 py-2 text-left transition hover:bg-paper/60',
                          isOpen && 'bg-paper/50',
                        )}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          className={cx('h-3.5 w-3.5 shrink-0 text-muted transition-transform', isOpen && 'rotate-90 text-ink')}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="m9 6 6 6-6 6" />
                        </svg>
                        <span
                          className="w-11 shrink-0 font-mono text-[11px] tabular-nums text-muted"
                          title={formatFullTime(item.at)}
                        >
                          {formatTime(item.at)}
                        </span>
                        <span className={cx('hidden shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold sm:inline-flex', meta.cls)}>
                          {meta.short}
                        </span>
                        {item.usesAi && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">
                            <span aria-hidden="true">✦</span> AI
                          </span>
                        )}
                        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">
                          {item.summary}
                        </span>
                        {!item.ok && (
                          <Tag tone="danger" className="shrink-0 py-0 text-[10px]">Failed</Tag>
                        )}
                        {item.ai?.model && (
                          <span className="hidden max-w-[140px] truncate rounded bg-paper px-1.5 py-0.5 font-mono text-[10px] text-muted md:inline">
                            {item.ai.model}
                          </span>
                        )}
                        <span className="hidden max-w-[130px] shrink-0 truncate text-right text-xs text-muted sm:inline">
                          {item.actor}
                        </span>
                      </button>

                      {isOpen && (
                        <div className="space-y-3 border-t border-line/60 bg-paper/55 px-4 py-3 text-xs">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <p className="max-w-3xl text-[13px] leading-relaxed text-ink">
                              {item.verbose?.description || item.summary}
                            </p>
                            {item.recordHref && (
                              <a
                                href={item.recordHref}
                                className="shrink-0 rounded-lg border border-teal/30 bg-white px-2.5 py-1 text-xs font-medium text-teal hover:bg-teal-soft"
                              >
                                Open record →
                              </a>
                            )}
                          </div>

                          {item.ai && (
                            <div className="grid grid-cols-2 gap-2 rounded-xl border border-violet-200/70 bg-violet-50/40 p-2.5 sm:grid-cols-4 lg:grid-cols-7">
                              <div>
                                <div className="text-[10px] font-medium uppercase tracking-wide text-muted">Job</div>
                                <div className="truncate font-medium text-ink">{item.ai.jobLabel}</div>
                              </div>
                              <div>
                                <div className="text-[10px] font-medium uppercase tracking-wide text-muted">Model</div>
                                <div className="truncate font-mono text-ink">{item.ai.model || '—'}</div>
                              </div>
                              <div>
                                <div className="text-[10px] font-medium uppercase tracking-wide text-muted">Provider</div>
                                <div className="truncate text-ink">{item.ai.provider || '—'}</div>
                              </div>
                              <div>
                                <div className="text-[10px] font-medium uppercase tracking-wide text-muted">Prompt</div>
                                <div className="tabular-nums text-ink">{item.ai.promptTokens.toLocaleString('en-GB')}</div>
                              </div>
                              <div>
                                <div className="text-[10px] font-medium uppercase tracking-wide text-muted">Completion</div>
                                <div className="tabular-nums text-ink">{item.ai.completionTokens.toLocaleString('en-GB')}</div>
                              </div>
                              <div>
                                <div className="text-[10px] font-medium uppercase tracking-wide text-muted">Total tokens</div>
                                <div className="font-semibold tabular-nums text-ink">{item.ai.totalTokens.toLocaleString('en-GB')}</div>
                              </div>
                              <div>
                                <div className="text-[10px] font-medium uppercase tracking-wide text-muted">Cost (£)</div>
                                <div className="font-semibold tabular-nums text-ink">£{item.ai.costGbp.toFixed(4)}</div>
                              </div>
                            </div>
                          )}

                          {item.verbose?.changes?.length > 0 && (
                            <div className="overflow-x-auto rounded-xl border border-line bg-white">
                              <table className="w-full text-left text-xs">
                                <thead>
                                  <tr className="border-b border-line bg-paper/70 text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                                    <th className="px-3 py-1.5">Field</th>
                                    <th className="px-3 py-1.5">Before</th>
                                    <th className="px-3 py-1.5">After</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-line/60">
                                  {item.verbose.changes.map((c) => (
                                    <tr key={c.field}>
                                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11px] font-medium text-ink">{c.field}</td>
                                      <td className="max-w-[260px] break-words bg-rose-50/40 px-3 py-1.5 text-rose-800">{c.before}</td>
                                      <td className="max-w-[260px] break-words bg-emerald-50/40 px-3 py-1.5 text-emerald-800">{c.after}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}

                          {item.verbose?.metadata?.length > 0 && (
                            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-xl border border-line/70 bg-white/80 px-3 py-2 sm:grid-cols-3 lg:grid-cols-4">
                              {item.verbose.metadata.map((m) => (
                                <div key={m.label} className="min-w-0">
                                  <dt className="text-[10px] font-medium uppercase tracking-wide text-muted">{m.label}</dt>
                                  <dd className="truncate font-medium text-ink" title={String(m.value)}>{String(m.value)}</dd>
                                </div>
                              ))}
                            </dl>
                          )}

                          {item.verbose?.payload && (
                            <details className="rounded-xl border border-line/70 bg-white/80">
                              <summary className="cursor-pointer px-3 py-1.5 text-[11px] font-medium text-muted hover:text-ink">
                                Show raw details (JSON)
                              </summary>
                              <pre className="max-h-72 overflow-auto border-t border-line/60 p-3 font-mono text-[11px] leading-relaxed text-ink">
                                {JSON.stringify(item.verbose.payload, null, 2)}
                              </pre>
                            </details>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}

          {hasMore && (
            <div className="flex justify-center pt-1">
              <Button
                size="sm"
                variant="secondary"
                disabled={loadingMore}
                onClick={() => fetchHistory({ append: true, cursor: nextBefore })}
              >
                {loadingMore ? 'Loading older events…' : 'Load older history'}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
