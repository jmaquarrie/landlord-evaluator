// HubSpot-style cross-object Custom Report Builder (#/reports, #/reports/new, #/reports/:id).
// Supports all NectarOS object types, dynamic custom fields, associated object joins,
// typed filters, date bucketing, multi-metric aggregation, 9 visualisations, CSV export,
// saved report CRUD, starter templates, and pinning directly to Dashboards.
import { useReport } from '../components/ReportMenu.jsx';
import OnToday from '../components/OnToday.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, CornerControls, Notice, Segmented, Select, Tag, TextInput, cx, Chip, TextButton, BackLink, Heading, Input, Advanced, Buttons } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { apiBase, getServerConfig } from '../../state/sync.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ActionsMenu, ErrorNotice, Loading, PageHeader, RequireServer, PageActions, TableHeader } from '../components.jsx';
import { useSession } from '../session.jsx';
import { hashQuery, navigate } from '../../router.js';
import { withMeasure } from '../../lib/reportMeasure.js';
import { ReportWithRecords } from '../components/Behind.jsx';
import ColumnEditor from '../components/ColumnEditor.jsx';
import ReportChart, { formatReportValue } from '../components/ReportChart.jsx';
import { AddToDashboardModal } from '../components/CustomDashboardModals.jsx';

const CHART_OPTIONS = [
  { id: 'bar', label: 'Bar', icon: 'M4 18h16M6 18V9h3v9M11 18V5h3v13M16 18v-6h3v6' },
  { id: 'hbar', label: 'Sideways', icon: 'M5 4v16M5 7h10v3H5M5 12h14v3H5M5 17h7v2H5' },
  { id: 'stacked_bar', label: 'Stacked', icon: 'M4 18h16M6 18v-5h3v5M6 13V8h3v5M11 18v-8h3v8M11 10V4h3v6M16 18v-4h3v4' },
  { id: 'line', label: 'Line', icon: 'M4 18h16M5 14l4-4 4 3 6-7' },
  { id: 'area', label: 'Area', icon: 'M4 18h16M5 18v-4l4-4 4 3 6-7v12z' },
  { id: 'donut', label: 'Donut', icon: 'M12 4a8 8 0 1 0 8 8 8 8 0 0 0-8-8Zm0 4a4 4 0 1 1-4 4 4 4 0 0 1 4-4Z' },
  { id: 'kpi', label: 'Figures', icon: 'M4 7h16v10H4zM8 12h4M15 11v2' },
  { id: 'table', label: 'Table', icon: 'M4 5h16v14H4zM4 9h16M9 9v10M15 9v10' },
  { id: 'pivot', label: 'Pivot', icon: 'M4 5h16v14H4zM4 9h16M10 5v14M10 14h10' },
];

const TYPE_BADGE = {
  currency: { glyph: '£', cls: 'bg-emerald-50 text-emerald-700' },
  number: { glyph: '#', cls: 'bg-sky-50 text-sky-700' },
  percent: { glyph: '%', cls: 'bg-indigo-50 text-indigo-700' },
  date: { glyph: 'D', cls: 'bg-amber-50 text-amber-800' },
  boolean: { glyph: '✓', cls: 'bg-purple-50 text-purple-700' },
  select: { glyph: '▾', cls: 'bg-brand-soft text-brand' },
  array: { glyph: '[]', cls: 'bg-paper text-ink/70' },
  text: { glyph: 'T', cls: 'bg-paper text-muted' },
};

const DEFAULT_CONFIG = (obj) => ({
  chartType: 'bar',
  groupBy: obj?.fields?.find((f) => f.type === 'select' && f.source === 'core')?.key || obj?.defaultDate || null,
  dateBucket: 'month',
  breakDownBy: null,
  breakDownBucket: 'month',
  metrics: [{ field: 'id', agg: 'count', label: obj ? `Count of ${obj.label}` : 'Count' }],
  columns: (obj?.fields || []).filter((f) => f.source === 'core' && f.key !== 'id').slice(0, 6).map((f) => f.key),
  filters: [],
  dateRange: { preset: 'all_time', field: obj?.defaultDate || 'created_at', from: '', to: '' },
  sortBy: 'metric_0',
  sortDir: 'desc',
  limit: 50,
});

/** The records behind the chart. Its columns are saved with the report, and are what a click on the chart lists (F-585). */
function RecordsPreview({ config, fields, run, scope, onColumns }) {
  const [editing, setEditing] = useState(false);
  const { chartType, metrics, sortBy, sortDir, limit, ...asked } = config; // these change the picture, not the records
  const load = useLoad(() => run({ limit: 10 }), `records-${scope}-${JSON.stringify(asked)}`);
  const total = load.data?.totals?.totalRecords ?? 0;
  const standard = fields.filter((f) => f.source === 'core' && f.key !== 'id').slice(0, 6).map((f) => f.key);
  return (
    <Card padded={false} className="no-print">
      <TableHeader title="Records" subtitle={load.data && `First ${Math.min(10, total)} of ${total.toLocaleString('en-GB')}`} info="A click on the chart lists its records with these columns."
        actions={<Button size="sm" onClick={() => setEditing(true)}>Edit columns</Button>} />
      <div className="px-3 sm:px-4"><ErrorNotice error={load.error} onRetry={load.reload} /></div>
      {load.data ? <ReportChart result={{ ...load.data, totals: null }} /> : load.loading && <Loading />}
      {editing && <ColumnEditor all={fields.map(({ key, label }) => ({ key, label }))} shown={(config.columns || []).filter((k) => fields.some((f) => f.key === k))} standard={standard}
        ownFields={false} most={16} none="Pick at least one, or the standard ones are used." onClose={() => setEditing(false)} onSave={(keys) => onColumns(keys?.length ? keys : null)} />}
    </Card>
  );
}

function ChartIcon({ path, className = 'h-3.5 w-3.5' }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

function chartMeta(id) {
  return CHART_OPTIONS.find((c) => c.id === id) || CHART_OPTIONS[0];
}

async function downloadReportCsv({ name, objectType, config, entityId }) {
  const cfg = getServerConfig();
  const res = await fetch(`${apiBase(cfg.url)}/api/report-builder/export.csv`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}),
    },
    body: JSON.stringify({ name, object_type: objectType, config, entity_id: entityId }),
  });
  if (!res.ok) throw new Error(`Export failed (${res.status})`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(name || objectType || 'report').toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'report'}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export default function ReportBuilderPage({ id }) {
  return (
    <RequireServer title="Custom reports">
      <ReportBuilderRouter id={id} />
    </RequireServer>
  );
}

function ReportBuilderRouter({ id }) {
  const schemaLoad = useLoad(() => api.get('/api/report-builder/schema'), 'rb-schema');
  const dashboardsLoad = useLoad(() => api.get('/api/report-builder/dashboards').catch(() => []), 'rb-dashboards');
  const [templateDraft, setTemplateDraft] = useState(null);

  if (schemaLoad.loading && !schemaLoad.data) return <><PageHeader title="Custom reports" /><Loading /></>;
  if (schemaLoad.error) return <><PageHeader title="Custom reports" /><ErrorNotice error={schemaLoad.error} onRetry={schemaLoad.reload} /></>;

  const schema = schemaLoad.data;
  const dashboards = dashboardsLoad.data || [];
  const reloadDashboards = () => dashboardsLoad.reload();

  if (id === 'new') {
    const queryDashId = hashQuery().dashboard || '';
    return (
      <ReportStudio
        key={`${templateDraft?.id || 'blank'}-${queryDashId}`}
        schema={schema}
        dashboards={dashboards}
        reloadDashboards={reloadDashboards}
        initialReport={templateDraft}
        initialDashboardId={queryDashId || null}
        onClearDraft={() => setTemplateDraft(null)}
      />
    );
  }
  if (id) {
    return (
      <SavedReportEditor
        key={id}
        id={id}
        schema={schema}
        dashboards={dashboards}
        reloadDashboards={reloadDashboards}
      />
    );
  }
  return (
    <ReportsLibrary
      schema={schema}
      dashboards={dashboards}
      reloadDashboards={reloadDashboards}
      onUseTemplate={(tpl) => {
        setTemplateDraft({
          id: null,
          name: tpl.name,
          description: tpl.description || '',
          object_type: tpl.object_type,
          dashboards: [],
          config: tpl.config,
        });
        navigate('/reports/new');
      }}
      onStartBlank={() => {
        setTemplateDraft(null);
        navigate('/reports/new');
      }}
    />
  );
}

function SavedReportEditor({ id, schema, dashboards, reloadDashboards }) {
  const load = useLoad(() => api.get(`/api/report-builder/reports/${encodeURIComponent(id)}`), `rb-rep-${id}`);
  if (load.loading && !load.data) return <><PageHeader title="Report" /><Loading /></>;
  if (load.error) {
    return (
      <div className="space-y-3">
        <PageHeader title="Custom report" actions={<BackLink onClick={() => navigate('/reports')}>All reports</BackLink>} />
        <ErrorNotice error={load.error} onRetry={load.reload} />
      </div>
    );
  }
  return (
    <ReportStudio
      schema={schema}
      dashboards={dashboards}
      reloadDashboards={reloadDashboards}
      initialReport={load.data}
      onSaved={() => {
        load.reload();
        reloadDashboards();
      }}
    />
  );
}

// ================================================================= Library & Templates

function ReportsLibrary({ schema, dashboards, reloadDashboards, onUseTemplate, onStartBlank }) {
  const session = useSession();
  const reportsLoad = useLoad(() => api.get('/api/report-builder/reports'), 'rb-reports');
  const [search, setSearch] = useState('');
  const [objFilter, setObjFilter] = useState('');
  const [dashFilter, setDashFilter] = useState('');
  const [assignReport, setAssignReport] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [err, setErr] = useState(null);

  const objById = useMemo(() => Object.fromEntries(schema.objects.map((o) => [o.id, o])), [schema.objects]);
  const objectOptions = useMemo(() => [
    { value: '', label: 'All records' },
    ...schema.objects.map((o) => ({ value: o.id, label: o.label, group: o.group })),
  ], [schema.objects]);

  const dashboardFilterOptions = useMemo(() => [
    { value: '', label: 'All dashboards' },
    { value: '__none__', label: 'Not on a dashboard' },
    ...(dashboards || []).map((d) => ({ value: d.id, label: d.name, group: 'Custom dashboards' })),
  ], [dashboards]);

  const saved = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (reportsLoad.data || []).filter((r) => {
      if (objFilter && r.object_type !== objFilter) return false;
      const memberIds = (r.dashboards || []).map((d) => d.id);
      if (dashFilter === '__none__' && memberIds.length > 0) return false;
      if (dashFilter && dashFilter !== '__none__' && !memberIds.includes(dashFilter)) return false;
      if (q && !`${r.name} ${r.description || ''} ${objById[r.object_type]?.label || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [reportsLoad.data, search, objFilter, dashFilter, objById]);

  const templates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (schema.templates || []).filter((t) => {
      if (objFilter && t.object_type !== objFilter) return false;
      if (q && !`${t.name} ${t.description || ''} ${objById[t.object_type]?.label || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [schema.templates, search, objFilter, objById]);

  const duplicate = async (r) => {
    setBusyId(r.id);
    setErr(null);
    try {
      const copy = await api.post(`/api/report-builder/reports/${encodeURIComponent(r.id)}/duplicate`, {});
      reportsLoad.reload();
      navigate(`/reports/${copy.id}`);
    } catch (e) {
      setErr(e);
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (r) => {
    const ok = await confirmDialog({
      title: `Delete "${r.name}"?`,
      message: 'This permanently deletes the saved report and removes it from any custom dashboards.',
      confirmLabel: 'Delete report',
      tone: 'danger',
    });
    if (!ok) return;
    setBusyId(r.id);
    setErr(null);
    try {
      await api.del(`/api/report-builder/reports/${encodeURIComponent(r.id)}`);
      reportsLoad.reload();
      reloadDashboards?.();
    } catch (e) {
      setErr(e);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Custom reports"
        info={`Charts, tables and pivots across ${schema.objects.length} kinds of record.`}
        main={session.isOwner && { label: 'New report', onClick: onStartBlank }}
      />

      <ErrorNotice error={err || reportsLoad.error} />

      <div className="panel flex flex-wrap items-center gap-2 p-2.5">
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search reports and templates…"
          aria-label="Search reports and templates"
          className="min-w-0 w-full sm:min-w-[200px] sm:flex-1"
        />
        <div className="min-w-0 flex-1 sm:w-52 sm:flex-none">
          <Select value={objFilter} onChange={setObjFilter} aria-label="Filter by kind of record" options={objectOptions} />
        </div>
        <div className="min-w-0 flex-1 sm:w-52 sm:flex-none">
          <Select value={dashFilter} onChange={setDashFilter} aria-label="Filter by dashboard" options={dashboardFilterOptions} />
        </div>
      </div>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <Heading as="h2" size="label">
            Saved reports ({saved.length})
          </Heading>
        </div>
        {reportsLoad.loading ? <Loading /> : saved.length === 0 ? (
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 py-2">
              <div>
                <p className="text-sm font-medium text-ink">{reportsLoad.data?.length ? 'No saved reports match' : 'No saved reports yet'}</p>
                <p className="text-xs text-muted">Start a new one, or pick a template below.</p>
              </div>
              {session.isOwner && (
                <Button size="sm" onClick={onStartBlank}>New report</Button>
              )}
            </div>
          </Card>
        ) : (
          <div className="grid gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {saved.map((r) => {
              const obj = objById[r.object_type];
              const cm = chartMeta(r.config?.chartType);
              const memberDashboards = r.dashboards || [];
              return (
                <OnToday key={r.id} id={`custom:${r.id}`}><div
                  className="panel group flex h-full flex-col justify-between p-3.5 transition hover:border-brand/40 hover:shadow-card-hover"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <a
                        href={`#/reports/${r.id}`}
                        className="line-clamp-1 font-display text-sm font-bold text-ink group-hover:text-brand"
                      >
                        {r.name}
                      </a>
                      <div className="-mr-1.5 -mt-1 flex shrink-0 items-center">
                        <CornerControls />
                        {session.isOwner && (
                          <ActionsMenu icon="more" label={`Actions for ${r.name}`} disabled={busyId === r.id} items={[
                            { label: 'Dashboards', onClick: () => setAssignReport(r) },
                            { label: 'Duplicate', onClick: () => duplicate(r) },
                            { label: 'Delete', danger: true, onClick: () => remove(r) },
                          ]} />
                        )}
                      </div>
                    </div>
                    {r.description && <p className="mt-1 line-clamp-2 text-xs text-muted">{r.description}</p>}
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <Tag tone="neutral">{obj?.label || r.object_type}</Tag>
                      <Tag tone="info">
                        <ChartIcon path={cm.icon} className="h-3 w-3" />
                        {cm.label}
                      </Tag>
                      {memberDashboards.map((d) => (
                        <a
                          key={d.id}
                          href={`#/dashboards/${encodeURIComponent(d.id)}`}
                          onClick={(e) => e.stopPropagation()}
                          className="chip bg-brand-soft text-brand hover:bg-brand/15"
                        >
                          {d.name}
                        </a>
                      ))}
                    </div>
                  </div>
                </div></OnToday>
              );
            })}
          </div>
        )}
      </section>

      <section className="space-y-2">
        <Heading as="h2" size="label">
          Starter templates ({templates.length})
        </Heading>
        <div className="grid gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {templates.map((t) => {
            const obj = objById[t.object_type];
            const cm = chartMeta(t.config?.chartType);
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onUseTemplate(t)}
                className="panel flex flex-col items-start p-3 text-left transition hover:border-brand/50 hover:bg-paper/40"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-brand-soft text-brand">
                    <ChartIcon path={cm.icon} className="h-4 w-4" />
                  </span>
                  <Tag tone="neutral">{obj?.label || t.object_type}</Tag>
                </div>
                <div className="mt-2 text-sm font-semibold text-ink">{t.name}</div>
                <div className="mt-0.5 line-clamp-2 text-2xs leading-snug text-muted">{t.description}</div>
              </button>
            );
          })}
        </div>
      </section>

      <AddToDashboardModal
        open={Boolean(assignReport)}
        report={assignReport}
        dashboards={dashboards}
        isSaved
        onClose={() => setAssignReport(null)}
        onDashboardsReload={reloadDashboards}
        onSaved={() => {
          reportsLoad.reload();
          reloadDashboards?.();
        }}
      />
    </div>
  );
}

// ================================================================= Report Builder Studio

function ReportStudio({ schema, dashboards = [], reloadDashboards = null, initialReport = null, initialDashboardId = null, onSaved = null, onClearDraft = null }) {
  const session = useSession();
  const objById = useMemo(() => Object.fromEntries(schema.objects.map((o) => [o.id, o])), [schema.objects]);
  const defaultObjId = initialReport?.object_type && objById[initialReport.object_type]
    ? initialReport.object_type
    : (objById.deals ? 'deals' : schema.objects[0]?.id);

  const [reportId, setReportId] = useState(initialReport?.id || null);
  const [name, setName] = useState(initialReport?.name || 'Untitled report');
  const [description, setDescription] = useState(initialReport?.description || '');
  const [selectedDashboardIds, setSelectedDashboardIds] = useState(() => {
    if (Array.isArray(initialReport?.dashboards) && initialReport.dashboards.length) {
      return initialReport.dashboards.map((d) => d.id);
    }
    return initialDashboardId ? [initialDashboardId] : [];
  });
  const [dashModalOpen, setDashModalOpen] = useState(false);
  const [objectType, setObjectType] = useState(defaultObjId);
  const [config, setConfig] = useState(() => ({
    ...DEFAULT_CONFIG(objById[defaultObjId]),
    ...(initialReport?.config || {}),
  }));

  const [fieldQuery, setFieldQuery] = useState('');
  const [rightTab, setRightTab] = useState('configure');
  const [mobilePane, setMobilePane] = useState('preview');
  const [viewMode, setViewMode] = useState('chart');

  const [result, setResult] = useState(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const runSeq = useRef(0);

  const activeObj = objById[objectType] || schema.objects[0];
  const fieldsByKey = useMemo(() => Object.fromEntries((activeObj?.fields || []).map((f) => [f.key, f])), [activeObj]);
  const numericFields = useMemo(() => (activeObj?.fields || []).filter((f) => ['number', 'currency', 'percent'].includes(f.type)), [activeObj]);
  const dateFields = useMemo(() => (activeObj?.fields || []).filter((f) => f.type === 'date'), [activeObj]);

  const objectOptions = useMemo(() => schema.objects.map((o) => ({ value: o.id, label: o.label, group: o.group })), [schema.objects]);

  const groupedFields = useMemo(() => {
    const q = fieldQuery.trim().toLowerCase();
    const groups = new Map();
    for (const f of activeObj?.fields || []) {
      if (q && !`${f.label} ${f.key} ${f.group}`.toLowerCase().includes(q)) continue;
      if (!groups.has(f.group)) groups.set(f.group, []);
      groups.get(f.group).push(f);
    }
    return [...groups.entries()];
  }, [activeObj, fieldQuery]);

  const ask = (drill) => api.post('/api/report-builder/run', { object_type: objectType, config, entity_id: session.entity?.id || null, drill });
  const runNow = async (obj = objectType, cfg = config) => {
    const seq = ++runSeq.current;
    setRunning(true);
    setRunError(null);
    try {
      const data = await api.post('/api/report-builder/run', {
        object_type: obj,
        config: cfg,
        entity_id: session.entity?.id || null,
      });
      if (seq === runSeq.current) setResult(data);
    } catch (e) {
      if (seq === runSeq.current) setRunError(e);
    } finally {
      if (seq === runSeq.current) setRunning(false);
    }
  };

  // Debounced auto-preview on every configuration change.
  useEffect(() => {
    const t = setTimeout(() => runNow(objectType, config), 220);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectType, config, session.entity?.id]);

  const flash = (msg) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  };

  const changeObject = (nextObjId) => {
    const nextObj = objById[nextObjId];
    if (!nextObj) return;
    setObjectType(nextObjId);
    setConfig(DEFAULT_CONFIG(nextObj));
    setResult(null);
  };

  const updateConfig = (patch) => setConfig((prev) => ({ ...prev, ...patch }));

  const addMetric = (fieldKey = 'id', agg = null) => {
    const field = fieldsByKey[fieldKey];
    const resolvedAgg = agg || (field && ['number', 'currency', 'percent'].includes(field.type) ? 'sum' : 'count');
    setConfig((prev) => {
      if ((prev.metrics || []).length >= 5) return prev;
      return { ...prev, metrics: [...(prev.metrics || []), { field: fieldKey, agg: resolvedAgg, label: '' }] };
    });
    setRightTab('configure');
  };

  const updateMetric = (idx, patch) => {
    setConfig((prev) => {
      const next = [...(prev.metrics || [])];
      next[idx] = { ...next[idx], ...patch };
      // If user switches to a non-numeric field while agg is sum/avg/min/max, auto-fallback to count.
      const f = fieldsByKey[next[idx].field];
      if (f && !['number', 'currency', 'percent'].includes(f.type) && ['sum', 'avg', 'min', 'max'].includes(next[idx].agg)) {
        next[idx].agg = 'count';
      }
      return { ...prev, metrics: next };
    });
  };

  const removeMetric = (idx) => {
    setConfig((prev) => {
      if ((prev.metrics || []).length <= 1) return prev;
      return { ...prev, metrics: prev.metrics.filter((_, i) => i !== idx) };
    });
  };

  const addFilter = (fieldKey = null) => {
    const fk = fieldKey || activeObj?.fields?.find((f) => f.key !== 'id')?.key || 'id';
    const field = fieldsByKey[fk];
    const ops = schema.operators?.[field?.type] || schema.operators?.text || [{ id: 'eq' }];
    setConfig((prev) => ({
      ...prev,
      filters: [...(prev.filters || []), { field: fk, op: ops[0].id, value: '', valueTo: '' }],
    }));
    setRightTab('filters');
    setMobilePane('filters');
  };

  const updateFilter = (idx, patch) => {
    setConfig((prev) => {
      const next = [...(prev.filters || [])];
      const merged = { ...next[idx], ...patch };
      if (patch.field && patch.field !== next[idx].field) {
        const f = fieldsByKey[patch.field];
        const ops = schema.operators?.[f?.type] || schema.operators?.text || [{ id: 'eq' }];
        merged.op = ops[0].id;
        merged.value = '';
        merged.valueTo = '';
      }
      next[idx] = merged;
      return { ...prev, filters: next };
    });
  };

  const removeFilter = (idx) => {
    setConfig((prev) => ({ ...prev, filters: (prev.filters || []).filter((_, i) => i !== idx) }));
  };

  const toggleColumn = (key) => {
    setConfig((prev) => {
      const cur = prev.columns || [];
      const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
      return { ...prev, columns: next.length ? next : cur };
    });
  };

  const saveReport = async ({ asNew = false } = {}) => {
    const trimmed = name.trim();
    if (!trimmed) {
      setRunError(new Error('Give your report a name before saving.'));
      return;
    }
    setSaving(true);
    setRunError(null);
    try {
      if (reportId && !asNew) {
        await api.patch(`/api/report-builder/reports/${encodeURIComponent(reportId)}`, {
          name: trimmed,
          description: description.trim() || null,
          object_type: objectType,
          dashboard_ids: selectedDashboardIds,
          pinned_to_dashboard: selectedDashboardIds.length > 0,
          config,
        });
        flash('Report saved');
        await reloadDashboards?.();
        onSaved?.();
      } else {
        const created = await api.post('/api/report-builder/reports', {
          name: asNew ? `${trimmed} (copy)` : trimmed,
          description: description.trim() || null,
          object_type: objectType,
          dashboard_ids: asNew ? [] : selectedDashboardIds,
          pinned_to_dashboard: asNew ? false : selectedDashboardIds.length > 0,
          config,
        });
        setReportId(created.id);
        setName(created.name);
        if (asNew) setSelectedDashboardIds([]);
        await reloadDashboards?.();
        onClearDraft?.();
        flash(asNew ? 'Saved as new report' : 'Report created');
        navigate(`/reports/${created.id}`);
      }
    } catch (e) {
      setRunError(e);
    } finally {
      setSaving(false);
    }
  };

  const exportCsv = async () => {
    try {
      await downloadReportCsv({ name, objectType, config, entityId: session.entity?.id || null });
      flash('CSV exported');
    } catch (e) {
      setRunError(e);
    }
  };

  const report = useReport({ title: name.trim() || 'Custom report', disabled: running || !result, before: () => setMobilePane('preview') });

  const isGroupedFieldDate = config.groupBy && fieldsByKey[config.groupBy]?.type === 'date';
  const isBreakFieldDate = config.breakDownBy && fieldsByKey[config.breakDownBy]?.type === 'date';
  const showGroupings = config.chartType !== 'table' && config.chartType !== 'kpi';
  const showBreakdown = showGroupings && config.chartType !== 'donut';

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Top Studio Bar */}
      <Heading as="h1" className="sr-only">{name || 'Custom report'}</Heading>
      <div className="panel flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex w-full min-w-0 sm:w-auto sm:flex-1 flex-wrap items-center gap-2">
          <BackLink onClick={() => navigate('/reports')}>Reports</BackLink>
          <Input size="title" look="quiet"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="Report name"
            className="min-w-0 flex-1 sm:min-w-[180px] sm:max-w-sm"
          />
          <Tag tone="neutral">{activeObj?.label}</Tag>
          {session.entity && <Tag tone="accent">For {session.entity.name}</Tag>}
          {toast && <Tag tone="success">{toast}</Tag>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Buttons size="sm">
            <PageActions
              refresh={{ busy: running, onClick: () => runNow() }}
              menu={[
                session.isOwner && { label: selectedDashboardIds.length > 0 ? `Change dashboards (${selectedDashboardIds.length})` : 'Add to dashboard', onClick: () => setDashModalOpen(true) },
                selectedDashboardIds.length > 0 && { label: 'Open dashboard', onClick: () => navigate(`/dashboards/${encodeURIComponent(selectedDashboardIds[0])}`) },
                ...report.items,
                { label: 'Export CSV', onClick: exportCsv },
                session.isOwner && reportId && { label: 'Save as a copy', icon: 'copy', disabled: saving, onClick: () => saveReport({ asNew: true }) },
              ]}
              main={session.isOwner && { label: saving ? 'Saving…' : 'Save', disabled: saving, onClick: () => saveReport() }}
            />
          </Buttons>
        </div>
      </div>

      {/* Mobile Pane Switcher */}
      <div className="xl:hidden">
        <Segmented
          label="Builder panes"
          value={mobilePane}
          onChange={setMobilePane}
          options={[
            { value: 'preview', label: 'Preview' },
            { value: 'fields', label: 'Fields' },
            { value: 'configure', label: 'Configure' },
            { value: 'filters', label: `Filters${config.filters?.length ? ` (${config.filters.length})` : ''}` },
          ]}
        />
      </div>

      <ErrorNotice error={runError} onRetry={() => runNow()} />

      {/* 3-Pane HubSpot Studio Layout */}
      <div className="grid gap-3 xl:grid-cols-[260px_minmax(0,1fr)_310px]">
        {/* LEFT PANE: Object & Field Browser */}
        <aside className={cx('panel flex flex-col gap-2.5 p-3 xl:max-h-[calc(100vh-148px)]', mobilePane !== 'fields' && 'hidden xl:flex')}>
          <Select
            label="Records"
            value={objectType}
            onChange={changeObject}
            options={objectOptions}
          />
          <Input size="sm"
            type="search"
            value={fieldQuery}
            onChange={(e) => setFieldQuery(e.target.value)}
            placeholder="Search fields…"
            aria-label="Search fields"
          />
          <div className="no-scrollbar flex-1 space-y-3 overflow-y-auto pr-0.5">
            {groupedFields.map(([groupLabel, fields]) => (
              <div key={groupLabel}>
                <div className="mb-1 text-2xs font-semibold uppercase tracking-wider text-muted">{groupLabel}</div>
                <ul className="space-y-1">
                  {fields.map((field) => {
                    const badge = TYPE_BADGE[field.type] || TYPE_BADGE.text;
                    const inGroup = config.groupBy === field.key;
                    const inBreak = config.breakDownBy === field.key;
                    const inCol = config.columns?.includes(field.key);
                    const inMetric = config.metrics?.some((m) => m.field === field.key);
                    return (
                      <li
                        key={field.key}
                        className={cx(
                          'rounded-lg border py-0.5 pl-2 pr-0.5 transition',
                          inGroup || inBreak || inMetric ? 'border-brand/40 bg-brand-soft/25' : 'border-line/70 bg-paper/30 hover:border-line hover:bg-paper/70',
                        )}
                      >
                        <div className="flex items-center gap-1.5">
                          <span className={cx('inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-md text-2xs font-bold', badge.cls)}>
                            {badge.glyph}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink" title={field.label}>
                            {field.label}
                          </span>
                          {inGroup && <Tag tone="accent">X-axis</Tag>}
                          {inBreak && <Tag tone="accent">Split</Tag>}
                          {inMetric && config.chartType !== 'table' && <Tag tone="accent">{showGroupings ? 'Y-axis' : 'Figure'}</Tag>}
                          {inCol && config.chartType === 'table' && <Tag tone="accent">Column</Tag>}
                          <ActionsMenu icon="add" label={`Use ${field.label}`} items={[
                            showGroupings && { label: 'X-axis', hint: 'group by', selected: inGroup, icon: 'right', onClick: () => updateConfig({ groupBy: field.key, dateBucket: field.type === 'date' ? 'month' : config.dateBucket }) },
                            showBreakdown && { label: 'Split by', hint: 'a colour each', selected: inBreak, icon: 'note', onClick: () => updateConfig({ breakDownBy: inBreak ? null : field.key }) },
                            config.chartType !== 'table' && { label: showGroupings ? 'Y-axis' : 'Figure', hint: 'measure', selected: inMetric, icon: 'up', onClick: () => setConfig((prev) => withMeasure(prev, field)) },
                            config.chartType === 'table' && { label: 'Column', selected: inCol, icon: 'note', onClick: () => toggleColumn(field.key) },
                            { label: 'Filter', icon: 'settings', onClick: () => addFilter(field.key) },
                          ].filter(Boolean)} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {groupedFields.length === 0 && (
              <p className="py-4 text-center text-xs text-muted">No fields match “{fieldQuery}”.</p>
            )}
          </div>
        </aside>

        {/* CENTRE PANE: Visualisation Picker & Live Canvas */}
        <section ref={report.area} className={cx('flex min-w-0 flex-col gap-3 sm:gap-4', mobilePane !== 'preview' && 'hidden xl:flex')}>
          {/* Chart Picker Bar */}
          <div className="panel flex flex-wrap items-center justify-between gap-2 px-2.5 py-2">
            <div className="flex flex-wrap gap-1" role="group" aria-label="Chart type">
              {CHART_OPTIONS.map((opt) => {
                const active = config.chartType === opt.id;
                return (
                  <Chip key={opt.id} active={active}
                    onClick={() => {
                      const patch = { chartType: opt.id };
                      if (opt.id === 'table' && config.sortBy?.startsWith('metric_')) patch.sortBy = activeObj?.defaultDate || 'id';
                      if (opt.id !== 'table' && config.chartType === 'table') patch.sortBy = 'metric_0';
                      updateConfig(patch);
                      setViewMode('chart');
                    }}>
                    <ChartIcon path={opt.icon} />
                    <span>{opt.label}</span>
                  </Chip>
                );
              })}
            </div>
            {showGroupings && (
              <Segmented
                size="sm"
                label="Preview mode"
                value={viewMode}
                onChange={setViewMode}
                options={[
                  { value: 'chart', label: 'Chart' },
                  { value: 'data', label: 'Data' },
                ]}
              />
            )}
          </div>

          {/* Totals Summary Strip */}
          {result && (
            <div className={cx('grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4', config.chartType === 'kpi' && 'no-print')}>
              <div data-figure="" className="panel px-3 py-2">
                <div className="text-2xs font-semibold uppercase tracking-wide text-muted">Matching records</div>
                <div className="font-display text-lg font-bold tabular-nums text-ink">
                  {(result.totals?.totalRecords ?? 0).toLocaleString('en-GB')}
                </div>
              </div>
              {(result.metrics || []).slice(0, 3).map((m) => (
                <div key={m.key} data-figure="" className="panel px-3 py-2">
                  <div className="truncate text-2xs font-semibold uppercase tracking-wide text-muted">{m.label}</div>
                  <div className="font-display text-lg font-bold tabular-nums text-brand">
                    {formatReportValue(result.totals?.[m.key] ?? 0, m.format)}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Main Chart / Table Preview Card */}
          {description.trim() && <p data-print="" hidden>{description}</p>}
          <Card
            title={name || 'Preview'}
            subtitle={result
              ? `${activeObj?.label}${result.groupBy ? ` · Grouped by ${result.groupBy.label}` : ''}${result.breakDownBy ? ` / ${result.breakDownBy.label}` : ''}${result.dateWindow?.from || result.dateWindow?.to ? ` · ${result.dateWindow.from || '…'} to ${result.dateWindow.to || '…'}` : ''}`
              : 'Building preview…'}
            actions={running ? <Tag tone="info">Updating…</Tag> : null}
          >
            {!result && running ? (
              <Loading />
            ) : result ? (
              <ReportWithRecords
                run={ask}
                result={result}
                chartTypeOverride={viewMode === 'data' && showGroupings ? 'pivot' : null}
                height={360}
              />
            ) : (
              <Notice tone="info">Choose fields on the left or pick a chart type above to preview your report.</Notice>
            )}
            {/* Nobody can point at a chart on paper, so its figures go under it. */}
            {result && showGroupings && config.chartType !== 'pivot' && viewMode !== 'data' && result.rows?.length > 0 && (
              <div data-print="" hidden><ReportChart result={result} chartTypeOverride="pivot" /></div>
            )}
          </Card>

          {config.chartType !== 'table' && result && (
            <RecordsPreview key={objectType} config={config} fields={activeObj?.fields || []} run={ask} scope={`${objectType}-${session.entity?.id || ''}`}
              onColumns={(columns) => updateConfig({ columns: columns || DEFAULT_CONFIG(activeObj).columns })} />
          )}

          {/* Optional Description */}
          <div className="panel px-3 py-2">
            <TextInput
              label="Description (optional)"
              value={description}
              onChange={setDescription}
              placeholder="What this report shows"
            />
          </div>
        </section>

        {/* RIGHT PANE: Configure & Filters */}
        <aside className={cx('panel flex flex-col gap-3 p-3 xl:max-h-[calc(100vh-148px)] xl:overflow-y-auto', !['configure', 'filters'].includes(mobilePane) && 'hidden xl:flex')}>
          <div className="hidden xl:block">
            <Segmented
              label="Settings panel"
              value={rightTab}
              onChange={setRightTab}
              options={[
                { value: 'configure', label: 'Configure' },
                { value: 'filters', label: `Filters${config.filters?.length ? ` (${config.filters.length})` : ''}` },
              ]}
            />
          </div>

          {(rightTab === 'configure' || mobilePane === 'configure') && mobilePane !== 'filters' && (
            <div className="space-y-3">
              {showGroupings && (
                <div className="space-y-2 rounded-lg border border-line bg-paper/40 p-2.5">
                  <Select
                    label="X-axis (group by)"
                    value={config.groupBy || ''}
                    onChange={(val) => {
                      const f = fieldsByKey[val];
                      updateConfig({
                        groupBy: val || null,
                        ...(f?.type === 'date' ? { dateBucket: 'month', sortBy: 'dimension', sortDir: 'asc' } : {}),
                      });
                    }}
                    options={[
                      { value: '', label: 'None (single total)' },
                      ...(activeObj?.fields || []).map((f) => ({ value: f.key, label: f.label, group: f.group })),
                    ]}
                  />
                  {isGroupedFieldDate && (
                    <Select
                      label="Date grouping"
                      value={config.dateBucket || 'month'}
                      onChange={(val) => updateConfig({ dateBucket: val })}
                      options={(schema.dateBuckets || []).map((b) => ({ value: b.id, label: b.label }))}
                    />
                  )}
                </div>
              )}

              {showBreakdown && (
                <div className="space-y-2 rounded-lg border border-line bg-paper/40 p-2.5">
                  <Select
                    label="Split by"
                    info="Splits each bar or line into one colour for each value, such as income split by property. Choose None for one plain bar or line."
                    value={config.breakDownBy || ''}
                    onChange={(val) => updateConfig({ breakDownBy: val || null })}
                    options={[
                      { value: '', label: 'None' },
                      ...(activeObj?.fields || []).filter((f) => f.key !== config.groupBy).map((f) => ({ value: f.key, label: f.label, group: f.group })),
                    ]}
                  />
                  {isBreakFieldDate && (
                    <Select
                      label="Split dates by"
                      value={config.breakDownBucket || 'month'}
                      onChange={(val) => updateConfig({ breakDownBucket: val })}
                      options={(schema.dateBuckets || []).map((b) => ({ value: b.id, label: b.label }))}
                    />
                  )}
                </div>
              )}

              {config.chartType !== 'table' && (
                <div className="space-y-2 rounded-lg border border-line bg-paper/40 p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-2xs font-semibold uppercase tracking-wide text-muted">{showGroupings ? 'Y-axis (what to measure)' : 'Figures'}</span>
                    <TextButton
                      onClick={() => addMetric(numericFields[0]?.key || 'id', numericFields[0] ? 'sum' : 'count')}
                      disabled={(config.metrics || []).length >= 5}
                    >
                      Add figure
                    </TextButton>
                  </div>
                  {(config.metrics || []).map((m, idx) => {
                    const f = fieldsByKey[m.field];
                    const isNum = f && ['number', 'currency', 'percent'].includes(f.type);
                    const aggOpts = (schema.aggregations || []).filter((a) => isNum || ['count', 'count_distinct'].includes(a.id));
                    return (
                      <div key={idx} className="panel-inset space-y-1.5 p-2">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-2xs font-semibold uppercase text-muted">Figure {idx + 1}</span>
                          {config.metrics.length > 1 && (
                            <TextButton tone="danger" onClick={() => removeMetric(idx)}>
                              Remove
                            </TextButton>
                          )}
                        </div>
                        <div className="grid grid-cols-[100px_minmax(0,1fr)] gap-1.5">
                          <Select
                            aria-label={`Figure ${idx + 1}: how to work it out`}
                            value={m.agg}
                            onChange={(val) => updateMetric(idx, { agg: val })}
                            options={aggOpts.map((a) => ({ value: a.id, label: a.label }))}
                          />
                          <Select
                            aria-label={`Figure ${idx + 1}: field`}
                            value={m.field}
                            onChange={(val) => updateMetric(idx, { field: val })}
                            options={(activeObj?.fields || []).map((fld) => ({ value: fld.key, label: fld.label, group: fld.group }))}
                          />
                        </div>
                        <TextInput
                          placeholder="Custom label (optional)"
                          value={m.label || ''}
                          onChange={(val) => updateMetric(idx, { label: val })}
                        />
                      </div>
                    );
                  })}
                  {config.breakDownBy && (config.metrics || []).length > 1 && (
                    <p className="text-2xs text-muted">With Split by on, the chart shows Figure 1 only.</p>
                  )}
                </div>
              )}

              {config.chartType === 'table' && (
                <div className="space-y-2 rounded-lg border border-line bg-paper/40 p-2.5">
                  <div className="text-2xs font-semibold uppercase tracking-wide text-muted">
                    Visible columns ({config.columns?.length || 0})
                  </div>
                  <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                    {(activeObj?.fields || []).map((f) => (
                      <label key={f.key} className="flex items-center gap-2 rounded-md px-1 py-0.5 text-xs hover:bg-surface">
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5 accent-brand"
                          checked={config.columns?.includes(f.key) || false}
                          onChange={() => toggleColumn(f.key)}
                        />
                        <span className="min-w-0 flex-1 truncate">{f.label}</span>
                        {f.source !== 'core' && <span className="text-2xs text-muted">{f.source}</span>}
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <Advanced name="report-order" hint="Order and row limit">
                <div className="grid grid-cols-2 gap-1.5">
                  <Select
                    label="Sort by"
                    value={config.sortBy || (config.chartType === 'table' ? activeObj?.defaultDate : 'metric_0')}
                    onChange={(val) => updateConfig({ sortBy: val })}
                    options={
                      config.chartType === 'table'
                        ? (activeObj?.fields || []).map((f) => ({ value: f.key, label: f.label }))
                        : [
                            { value: 'metric_0', label: 'Figure 1' },
                            { value: 'dimension', label: 'Group name' },
                          ]
                    }
                  />
                  <Select
                    label="Order"
                    value={config.sortDir || 'desc'}
                    onChange={(val) => updateConfig({ sortDir: val })}
                    options={[
                      { value: 'desc', label: 'High to low' },
                      { value: 'asc', label: 'Low to high' },
                    ]}
                  />
                </div>
                <Select
                  label="Row limit"
                  value={String(config.limit || 50)}
                  onChange={(val) => updateConfig({ limit: Number(val) })}
                  options={[10, 25, 50, 100, 250, 500].map((n) => ({ value: String(n), label: `Top ${n}` }))}
                />
              </Advanced>
            </div>
          )}

          {(rightTab === 'filters' || mobilePane === 'filters') && mobilePane !== 'configure' && (
            <div className="space-y-3">
              {/* Date Range Card */}
              <div className="space-y-2 rounded-lg border border-line bg-paper/40 p-2.5">
                <div className="text-2xs font-semibold uppercase tracking-wide text-muted">Date range</div>
                <Select
                  label="Date field"
                  value={config.dateRange?.field || activeObj?.defaultDate || ''}
                  onChange={(val) => updateConfig({ dateRange: { ...config.dateRange, field: val } })}
                  options={dateFields.map((f) => ({ value: f.key, label: f.label, group: f.group }))}
                />
                <Select
                  label="Dates"
                  value={config.dateRange?.preset || 'all_time'}
                  onChange={(val) => updateConfig({ dateRange: { ...config.dateRange, preset: val } })}
                  options={(schema.datePresets || []).map((p) => ({ value: p.id, label: p.label }))}
                />
                {config.dateRange?.preset === 'custom' && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <TextInput
                      label="From"
                      type="date"
                      value={config.dateRange?.from || ''}
                      onChange={(val) => updateConfig({ dateRange: { ...config.dateRange, from: val } })}
                    />
                    <TextInput
                      label="To"
                      type="date"
                      value={config.dateRange?.to || ''}
                      onChange={(val) => updateConfig({ dateRange: { ...config.dateRange, to: val } })}
                    />
                  </div>
                )}
              </div>

              {/* Field Filter Rules */}
              <div className="space-y-2 rounded-lg border border-line bg-paper/40 p-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-2xs font-semibold uppercase tracking-wide text-muted">Filters (all must match)</span>
                  <TextButton onClick={() => addFilter()}>
                    Add filter
                  </TextButton>
                </div>
                {!(config.filters || []).length && (
                  <p className="text-xs text-muted">No filters. Every record in these dates is shown.</p>
                )}
                {(config.filters || []).map((flt, idx) => {
                  const field = fieldsByKey[flt.field];
                  const fType = field?.type || 'text';
                  const ops = schema.operators?.[fType] || schema.operators?.text || [];
                  const needsValue = !['is_empty', 'is_not_empty', 'is_true', 'is_false'].includes(flt.op);
                  const isBetween = flt.op === 'between';
                  return (
                    <div key={idx} className="panel-inset space-y-1.5 p-2">
                      <div className="flex items-center justify-between">
                        <span className="text-2xs font-semibold uppercase text-muted">Rule {idx + 1}</span>
                        <TextButton tone="danger" onClick={() => removeFilter(idx)}>
                          Remove
                        </TextButton>
                      </div>
                      <Select
                        aria-label={`Filter ${idx + 1} field`}
                        value={flt.field}
                        onChange={(val) => updateFilter(idx, { field: val })}
                        options={(activeObj?.fields || []).map((fld) => ({ value: fld.key, label: fld.label, group: fld.group }))}
                      />
                      <Select
                        aria-label={`Filter ${idx + 1} operator`}
                        value={flt.op}
                        onChange={(val) => updateFilter(idx, { op: val })}
                        options={ops.map((o) => ({ value: o.id, label: o.label }))}
                      />
                      {needsValue && (
                        field?.options?.length && flt.op !== 'in' ? (
                          <Select
                            aria-label={`Filter ${idx + 1} value`}
                            value={flt.value ?? ''}
                            onChange={(val) => updateFilter(idx, { value: val })}
                            options={[{ value: '', label: 'Select value…' }, ...field.options]}
                          />
                        ) : isBetween ? (
                          <div className="grid grid-cols-2 gap-1.5">
                            <TextInput
                              type={fType === 'date' ? 'date' : 'number'}
                              placeholder="Min"
                              value={flt.value ?? ''}
                              onChange={(val) => updateFilter(idx, { value: val })}
                            />
                            <TextInput
                              type={fType === 'date' ? 'date' : 'number'}
                              placeholder="Max"
                              value={flt.valueTo ?? ''}
                              onChange={(val) => updateFilter(idx, { valueTo: val })}
                            />
                          </div>
                        ) : (
                          <TextInput
                            type={fType === 'date' ? 'date' : ['number', 'currency', 'percent'].includes(fType) ? 'number' : 'text'}
                            placeholder={flt.op === 'in' ? 'Comma-separated values…' : 'Value…'}
                            value={flt.value ?? ''}
                            onChange={(val) => updateFilter(idx, { value: val })}
                          />
                        )
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </aside>
      </div>

      <AddToDashboardModal
        open={dashModalOpen}
        report={reportId ? { id: reportId, name, dashboards: selectedDashboardIds.map((did) => ({ id: did })) } : null}
        selectedIds={selectedDashboardIds}
        dashboards={dashboards}
        isSaved={Boolean(reportId)}
        onClose={() => setDashModalOpen(false)}
        onChangeIds={(ids) => setSelectedDashboardIds(ids)}
        onDashboardsReload={reloadDashboards}
        onSaved={() => {
          flash('Dashboards updated');
          reloadDashboards?.();
          onSaved?.();
        }}
      />
    </div>
  );
}
