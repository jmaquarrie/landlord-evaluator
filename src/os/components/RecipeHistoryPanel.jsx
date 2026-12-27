// HubSpot-style per-record action history and errors/blocked log panel for recipes and one-shots.
import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Chip,
  EmptyState,
  Glyph,
  Heading,
  Input,
  Notice,
  Select,
  Tag,
  TextButton,
  Toggle,
  cx,
} from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';

const STATUS_TONE = {
  succeeded: 'ok',
  completed: 'ok',
  running: 'info',
  waiting: 'info',
  awaiting_approval: 'warning',
  pending: 'neutral',
  skipped: 'neutral',
  paused: 'warning',
  failed: 'danger',
  blocked: 'danger',
  cancelled: 'warning',
  expired: 'warning',
  info: 'neutral',
};

const ERROR_FILTER_OPTIONS = [
  { key: 'all', label: 'All' },
  { key: 'error', label: 'Failed' },
  { key: 'blocked', label: 'Blocked' },
  { key: 'warning', label: 'Cancelled or expired' },
];

function fmtWhen(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function recordHref(type, id) {
  if (!type || !id) return null;
  const routes = {
    contact: `#/contact/${id}`,
    company: `#/company/${id}`,
    deal: `#/deal/${id}`,
    property: `#/property/${id}`,
    project: `#/project/${id}`,
    task: `#/tasks/${id}`,
    viewing: `#/viewings/${id}`,
    call: `#/calls/${id}`,
    email: `#/email/${id}`,
  };
  return routes[type] || null;
}

function prettyStatus(status) {
  const s = String(status || '').replaceAll('_', ' ');
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Recorded';
}

function TimelineEntry({ item, onOpenRun }) {
  const isErr = item.status === 'failed' || item.status === 'blocked';
  return (
    <li className={cx('space-y-1.5 border-l-2 pl-3 py-1.5', isErr ? 'border-rose-400' : item.status === 'succeeded' ? 'border-emerald-400' : 'border-line')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Tag tone={STATUS_TONE[item.status] || 'neutral'}>{prettyStatus(item.status)}</Tag>
          {item.dry_run && <Tag tone="info">Dry run</Tag>}
          <span className="text-xs font-semibold text-ink">
            {item.kind === 'step'
              ? (item.step_name || item.step_id)
              : item.kind === 'audit'
                ? String(item.event_type || 'audit').replace(/[._]/g, ' ')
                : 'Lifecycle'}
          </span>
          {item.step_type && <span className="text-2xs text-muted">{item.step_type}</span>}
          {item.attempt > 1 && <span className="text-2xs text-muted">Attempt {item.attempt}</span>}
          {item.actor && item.kind === 'audit' && <span className="text-2xs text-muted">by {item.actor}</span>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-2xs tabular-nums text-muted">{fmtWhen(item.at)}</span>
          {item.run_id && (
            <TextButton onClick={() => onOpenRun(item.run_id)}>Open run</TextButton>
          )}
        </div>
      </div>

      <p className={cx('text-xs leading-relaxed', isErr ? 'text-rose-800' : 'text-ink/85')}>
        {item.summary}
      </p>

      {(item.output || (item.detail && Object.keys(item.detail).length > 0)) && (
        <details className="text-2xs text-muted">
          <summary className="cursor-pointer select-none hover:text-ink">Show raw details</summary>
          <pre tabIndex={0} className="mt-1 max-h-48 overflow-auto rounded-lg border border-line bg-paper p-2 text-2xs text-ink">
            {JSON.stringify(item.output || item.detail, null, 2)}
          </pre>
        </details>
      )}
    </li>
  );
}

export default function RecipeHistoryPanel({
  recipeId,
  mode = 'history',
  onOpenRun,
  onCountsChange = null,
}) {
  const [includeDryRun, setIncludeDryRun] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [recordType, setRecordType] = useState('');
  const [errorFilter, setErrorFilter] = useState('all');
  const [expanded, setExpanded] = useState({});
  const [retryingId, setRetryingId] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [actionMsg, setActionMsg] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const load = useLoad(
    () => (recipeId
      ? api.get(`/api/recipes/${encodeURIComponent(recipeId)}/history`, {
        include_dry_run: includeDryRun ? 'true' : 'false',
        ...(recordType ? { record_type: recordType } : {}),
        ...(debouncedSearch ? { q: debouncedSearch } : {}),
        limit: 150,
      })
      : Promise.resolve(null)),
    `recipe-history:${recipeId}:${includeDryRun}:${recordType}:${debouncedSearch}`,
  );

  const data = load.data;
  const counts = data?.counts || { records: 0, runs: 0, actions: 0, failed: 0, blocked: 0, totalErrors: 0 };
  const records = data?.records || [];
  const allErrors = data?.errors || [];

  useEffect(() => {
    if (data?.counts && onCountsChange) {
      onCountsChange(data.counts);
    }
  }, [data?.counts, onCountsChange]);

  // Auto-expand when there is only one record (for example, a one-shot).
  const autoExpandSingle = records.length === 1;

  const availableRecordTypes = useMemo(() => {
    const types = new Set();
    for (const r of records) if (r.record_type) types.add(r.record_type);
    return [...types].sort();
  }, [records]);

  const filteredErrors = useMemo(() => {
    if (errorFilter === 'all') return allErrors;
    return allErrors.filter((e) => e.severity === errorFilter);
  }, [allErrors, errorFilter]);

  const toggleRecord = (key) => {
    setExpanded((prev) => ({ ...prev, [key]: !(prev[key] ?? autoExpandSingle) }));
  };

  const retryFailedStep = async (item) => {
    if (!item.run_id || !item.step_run_id) return;
    setRetryingId(item.step_run_id);
    setActionError(null);
    setActionMsg('');
    try {
      await api.post(`/api/runs/${encodeURIComponent(item.run_id)}/retry-step`, { stepRunId: item.step_run_id });
      setActionMsg(`Retried “${item.step_name || item.step_id}”.`);
      await load.reload();
    } catch (e) {
      setActionError(e);
    } finally {
      setRetryingId(null);
    }
  };

  if (!recipeId) {
    return (
      <div className="panel p-4">
        <EmptyState
          title="Save this first to track history"
          body="Once saved and run, every action on each record and any errors or blocked items will appear here."
        />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Compact metrics & toolbar */}
      <div className="panel space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Tag tone="neutral">{counts.records} record{counts.records === 1 ? '' : 's'}</Tag>
            <Tag tone="neutral">{counts.runs} run{counts.runs === 1 ? '' : 's'}</Tag>
            <Tag tone="neutral">{counts.actions} action{counts.actions === 1 ? '' : 's'}</Tag>
            <Tag tone={counts.failed > 0 ? 'danger' : 'neutral'}>{counts.failed} failed</Tag>
            <Tag tone={counts.blocked > 0 ? 'danger' : 'neutral'}>{counts.blocked} blocked</Tag>
          </div>
          <Button size="sm" disabled={load.loading} onClick={load.reload}>Refresh</Button>
        </div>

        <div className="flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar">
          <Input
            size="sm"
            aria-label="Search history"
            placeholder="Search records, steps or errors…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="min-w-[180px] flex-1"
          />
          {availableRecordTypes.length > 1 && (
            <div className="w-40 shrink-0">
              <Select
                aria-label="Filter by record type"
                value={recordType}
                onChange={setRecordType}
                options={[
                  { value: '', label: 'All record types' },
                  ...availableRecordTypes.map((t) => ({ value: t, label: t.replace(/^./, (c) => c.toUpperCase()) })),
                ]}
              />
            </div>
          )}
          <div className="shrink-0">
            <Toggle label="Include dry runs" checked={includeDryRun} onChange={setIncludeDryRun} />
          </div>
        </div>
      </div>

      <ErrorNotice error={load.error} onRetry={load.reload} />
      <ErrorNotice error={actionError} />
      {actionMsg && <Notice>{actionMsg}</Notice>}

      {load.loading && !data ? (
        <Loading />
      ) : mode === 'errors' ? (
        <div className="space-y-3">
          <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar">
            {ERROR_FILTER_OPTIONS.map((opt) => {
              const count = opt.key === 'all'
                ? allErrors.length
                : allErrors.filter((e) => e.severity === opt.key).length;
              return (
                <Chip
                  key={opt.key}
                  active={errorFilter === opt.key}
                  onClick={() => setErrorFilter(opt.key)}
                >
                  {opt.label} ({count})
                </Chip>
              );
            })}
          </div>

          {filteredErrors.length === 0 ? (
            <div className="panel p-4">
              <EmptyState
                title="No errors or blocked actions"
                body={includeDryRun
                  ? 'Everything recorded for this recipe (including dry runs) succeeded without blocks.'
                  : 'Everything recorded for this recipe ran cleanly. Toggle Include dry runs to check test runs too.'}
              />
            </div>
          ) : (
            <div className="space-y-2">
              {filteredErrors.map((item) => {
                const href = recordHref(item.record_type, item.record_id);
                const sevLabel = item.severity === 'blocked'
                  ? 'Blocked'
                  : item.kind === 'run_cancelled'
                    ? 'Cancelled'
                    : item.kind === 'run_expired'
                      ? 'Expired'
                      : 'Failed';
                return (
                  <div key={item.id} className="panel space-y-2 p-3 sm:p-4">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Tag tone={item.severity === 'warning' ? 'warning' : 'danger'}>{sevLabel}</Tag>
                          {item.dry_run && <Tag tone="info">Dry run</Tag>}
                          {item.record_type && <Tag tone="neutral">{item.record_type}</Tag>}
                          {href ? (
                            <a href={href} className="text-sm font-semibold text-ink hover:text-brand">{item.record_label}</a>
                          ) : (
                            <span className="text-sm font-semibold text-ink">{item.record_label}</span>
                          )}
                          {item.step_name && (
                            <span className="text-xs text-muted">· {item.step_name}</span>
                          )}
                        </div>
                        <p className="text-xs leading-relaxed text-rose-800">{item.message}</p>
                        <div className="text-2xs tabular-nums text-muted">
                          {fmtWhen(item.at)}{item.actor ? ` · by ${item.actor}` : ''}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-nowrap items-center justify-end gap-1.5 overflow-x-auto no-scrollbar">
                        {item.run_id && (
                          <Button size="sm" onClick={() => onOpenRun(item.run_id)}>Open run</Button>
                        )}
                        {item.can_retry && (
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={retryingId === item.step_run_id}
                            onClick={() => retryFailedStep(item)}
                          >
                            {retryingId === item.step_run_id ? 'Retrying…' : 'Retry step'}
                          </Button>
                        )}
                      </div>
                    </div>
                    {item.detail && Object.keys(item.detail).length > 0 && (
                      <details className="text-2xs text-muted">
                        <summary className="cursor-pointer select-none hover:text-ink">Show error details</summary>
                        <pre tabIndex={0} className="mt-1 max-h-48 overflow-auto rounded-lg border border-line bg-paper p-2 text-2xs text-ink">
                          {JSON.stringify(item.detail, null, 2)}
                        </pre>
                      </details>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : records.length === 0 ? (
        <div className="panel p-4">
          <EmptyState
            title="No history recorded yet"
            body={includeDryRun
              ? 'Run this recipe or enrol records to see a record-by-record action log here.'
              : 'No live runs yet. Toggle Include dry runs to inspect test runs.'}
          />
        </div>
      ) : (
        <div className="space-y-2.5">
          {records.map((rec) => {
            const isOpen = expanded[rec.key] ?? autoExpandSingle;
            const href = recordHref(rec.record_type, rec.record_id);
            return (
              <div key={rec.key} className="panel overflow-hidden">
                <div className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between sm:px-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {rec.record_type && <Tag tone="info">{rec.record_type}</Tag>}
                      {href ? (
                        <a href={href} className="text-sm font-semibold text-ink hover:text-brand">{rec.record_label}</a>
                      ) : (
                        <Heading as="h3" size="section">{rec.record_label}</Heading>
                      )}
                      <Tag tone={STATUS_TONE[rec.latest_status] || 'neutral'}>{prettyStatus(rec.latest_status)}</Tag>
                      {rec.error_count > 0 && (
                        <Tag tone="danger">{rec.error_count} error{rec.error_count === 1 ? '' : 's'}</Tag>
                      )}
                      {rec.blocked_count > 0 && (
                        <Tag tone="danger">{rec.blocked_count} blocked</Tag>
                      )}
                    </div>
                    <div className="text-2xs tabular-nums text-muted">
                      {rec.run_count} run{rec.run_count === 1 ? '' : 's'} · {rec.action_count} action{rec.action_count === 1 ? '' : 's'} · Latest {fmtWhen(rec.latest_at)}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-nowrap items-center justify-end gap-1.5 overflow-x-auto no-scrollbar">
                    {rec.runs[0]?.id && (
                      <Button size="sm" onClick={() => onOpenRun(rec.runs[0].id)}>Latest run</Button>
                    )}
                    <Button size="sm" onClick={() => toggleRecord(rec.key)}>
                      <Glyph name={isOpen ? 'up' : 'down'} className="!h-3.5 !w-3.5" />
                      {isOpen ? 'Hide log' : 'Show log'}
                    </Button>
                  </div>
                </div>

                {isOpen && (
                  <div className="border-t border-line bg-paper/30 px-3 py-3 sm:px-4">
                    <ul className="space-y-2">
                      {rec.timeline.map((item) => (
                        <TimelineEntry key={item.id} item={item} onOpenRun={onOpenRun} />
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
