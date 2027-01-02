import {closedByDefault} from '../../lib/dealRetention.js';
// Dashboards: the ones you make from saved reports, and Sales. The money is on Finance › Overview.
import { Fragment, useCallback, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Modal, Button, Card, Notice, Select, Tabs, Tag, cx, TextButton, IconButton, DataTable, Input, TextInput, TextArea, Caret, CardCorner, FigureRow, Stat } from '../../components/ui.jsx';
import { MAX_PINNED, pinnedFor, togglePin } from '../../lib/pinned.js';
import { showToast } from '../toast.js';
import { ChartTooltip } from '../../components/ChartTooltip.jsx';
import { dealStages } from '../../lib/defaults.js';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import { ActionsMenu, ErrorNotice, Loading, PageHeader, RequireServer, SkeletonCards, SkeletonStats } from '../components.jsx';
import { gbp, taxYears } from './Books.jsx';
import { reportSize } from '../../lib/reportWidths.js';
import { CashflowReport, FreeAgentReport, useReportWidths } from '../components/MoneyReports.jsx';
import { DefaultDatesModal } from '../components/FinancePeriod.jsx';
import { DealList, ReportWithRecords } from '../components/Behind.jsx';
import { NoReportMenu, useReport } from '../components/ReportMenu.jsx';
import OnToday from '../components/OnToday.jsx';
import ReportEdit, { PageDates, useReportFilter } from '../components/ReportEdit.jsx';
import { DEFAULT_DATES, defaultPeriod, presetPeriod } from '../../lib/financePeriods.js';
import { todayIso } from '../format.js';
import { AddReportsToDashboardModal, DashboardFormModal } from '../components/CustomDashboardModals.jsx';
import { navigate } from '../../router.js';
import { readyMadeHref } from '../../lib/reportLibrary.js';
import { reportCard } from '../../lib/todayCards.js';
import TodayReport from '../components/TodayReport.jsx';
import { CHART, SERIES } from '../../lib/chartColours.js';

const AXIS = { fontSize: 12, fill: CHART.axis };

export function SalesPipelineCard({ compact = false, dealStageMeta: propMeta = null, entityId }) {
  const session = useSession();
  const owner = entityId || session.entity?.id;
  const { deals, settings: storeSettings } = useStore();
  const metaLoad = useLoad(
    () => (propMeta ? Promise.resolve(propMeta) : api.get('/api/config/settings').then((all) => all.deal_stage_meta || {}).catch(() => ({}))),
    `sales-stage-meta-${propMeta ? 'prop' : 'fetch'}`,
  );

  const [stage, setStage] = useState(null); // whose deals are open over the page
  const close = useCallback(() => setStage(null), []);
  const metaMap = propMeta || metaLoad.data || {};
  const stages = dealStages(storeSettings);
  const nonClosedCount = Math.max(1, stages.filter((s) => s !== 'Dropped').length - 1);

  const metaFor = (stageName) => {
    const idx = stages.indexOf(stageName);
    const raw = metaMap[stageName] || metaMap[String(stageName || '').toLowerCase()] || {};
    const defaultPct = stageName === 'Dropped' ? 0 : idx >= 0 ? Math.round((idx / nonClosedCount) * 100) : 0;
    const completionPct = raw.completionPct != null && Number.isFinite(Number(raw.completionPct))
      ? Math.max(0, Math.min(100, Number(raw.completionPct)))
      : defaultPct;
    const closed = raw.closed !== undefined ? Boolean(raw.closed) : closedByDefault(stageName);
    const won = raw.won !== undefined ? Boolean(raw.won) : stageName === 'Refinanced';
    return { completionPct, closed, won };
  };

  const realDeals = deals.filter((d) => !d.sample);
  const scopedDeals = (realDeals.length || session.status === 'ready' ? realDeals : deals)
    .filter((d) => !owner || !d.buyerId || d.buyerId === owner);

  let activeCount = 0;
  let closedCount = 0;
  let wonCount = 0;
  let weightedValue = 0;
  let rawActiveValue = 0;

  const byStage = new Map(stages.map((s) => [s, { stage: s, count: 0, value: 0, weighted: 0, ...metaFor(s) }]));
  for (const d of scopedDeals) {
    const s = d.stage || 'Lead';
    if (!byStage.has(s)) byStage.set(s, { stage: s, count: 0, value: 0, weighted: 0, ...metaFor(s) });
    const row = byStage.get(s);
    const price = Number(d.purchasePrice) || Number(d.askingPrice) || 0;
    const w = price * (row.completionPct / 100);
    row.count += 1;
    row.value += price;
    row.weighted += w;
    if (row.closed) closedCount += 1;
    else {
      activeCount += 1;
      rawActiveValue += price;
      weightedValue += w;
    }
    if (row.won) wonCount += 1;
  }

  const rows = [...byStage.values()];
  const maxDeals = Math.max(1, ...rows.map((r) => r.count));

  return (
    <Card
      title="Sales & pipeline completion"
      subtitle={rawActiveValue > 0 ? `Weighted against ${gbp(rawActiveValue)} active gross value` : 'Weighted by stage completion %'}
      actions={<a href="#/deals" className="no-print text-xs font-medium text-ink hover:underline">Pipeline</a>}
    >
      <FigureRow label="Pipeline figures">
        <Stat label="Active deals" value={activeCount} />
        <Stat label="Weighted pipeline" value={gbp(weightedValue)} tone="accent" />
        <Stat label="Closed deals" value={closedCount} />
        <Stat label="Won deals" value={wonCount} tone="success" />
      </FigureRow>

      <ul className={cx('-mx-2 mt-2.5 space-y-1 border-t border-line pt-2', compact && 'text-xs')}>
        {rows.map((r) => {
          const widthPct = r.count > 0 ? Math.max(4, Math.round((r.count / maxDeals) * 100)) : 0;
          return (
            <li key={r.stage}><button type="button" data-reads="" disabled={!r.count} onClick={() => setStage(r.stage)} className="block w-full space-y-1 rounded-lg px-2 py-1.5 text-left transition enabled:hover:bg-paper">
              <div data-line="" className="flex items-center justify-between gap-2 text-xs leading-snug">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate font-medium text-ink">{r.stage}</span>
                  <span className="shrink-0 text-2xs tabular-nums text-muted">{r.completionPct}%</span>
                  {r.won && <Tag tone="success">Won</Tag>}
                  {!r.won && r.closed && <Tag tone="neutral">Closed</Tag>}
                </div>
                <span className="shrink-0 tabular-nums text-muted">
                  <strong className="font-semibold text-ink">{r.count}</strong>
                  {r.value > 0 ? ` · ${gbp(r.value)}` : ''}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full border border-line bg-paper">
                <div
                  className={cx(
                    'h-full rounded-full transition-all',
                    r.won ? 'bg-emerald-600' : r.closed ? 'bg-muted/40' : 'bg-brand',
                  )}
                  style={{ width: `${widthPct}%` }}
                />
              </div>
            </button></li>
          );
        })}
      </ul>
      {stage && <DealList title={stage} deals={scopedDeals.filter((d) => (d.stage || 'Lead') === stage)} onClose={close} />}
    </Card>
  );
}

const DATE_OVERRIDE_OPTIONS = [
  { value: '', label: 'Own dates' },
  { value: 'last_7_days', label: 'Last 7 days' },
  { value: 'last_30_days', label: 'Last 30 days' },
  { value: 'last_90_days', label: 'Last 90 days' },
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'this_quarter', label: 'This quarter' },
  { value: 'this_year', label: 'This year' },
  { value: 'uk_tax_year', label: 'UK tax year' },
  { value: 'all_time', label: 'All time' },
];

export default function DashboardsPage({ id = null }) {
  return (
    <RequireServer title="Dashboards">
      <DashboardsRouter id={id} />
    </RequireServer>
  );
}

function DashboardsRouter({ id }) {
  const session = useSession();
  const dashListLoad = useLoad(() => api.get('/api/report-builder/dashboards'), 'custom-dashboards-list');
  const [createOpen, setCreateOpen] = useState(false);

  const customDashboards = dashListLoad.data || [];
  const defaultCustom = customDashboards.find((d) => d.is_default) || null;

  let activeMode = 'sales';
  let activeCustomId = null;
  if (id && id !== 'sales') {
    activeMode = 'custom';
    activeCustomId = id;
  } else if (!id && defaultCustom) {
    activeMode = 'custom';
    activeCustomId = defaultCustom.id;
  }

  const missingCustom = activeMode === 'custom'
    && !dashListLoad.loading
    && !dashListLoad.error
    && !customDashboards.some((d) => d.id === activeCustomId);

  const handleCreated = (created) => {
    dashListLoad.reload();
    if (created?.id) navigate(`/dashboards/${encodeURIComponent(created.id)}`);
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      <DashboardSwitcherBar
        customDashboards={customDashboards}
        activeMode={activeMode}
        activeCustomId={activeCustomId}
        isOwner={session.isOwner}
        onNewDashboard={() => setCreateOpen(true)}
      />

      <ErrorNotice error={dashListLoad.error} onRetry={dashListLoad.reload} />
      {activeMode === 'sales' && <SalesDashboardView />}
      {activeMode === 'custom' && missingCustom && (
        <Notice tone="warning">
          This custom dashboard could not be found (it may have been deleted).{' '}
          <a href="#/dashboards/sales" className="font-medium underline">Go to Sales</a>
          {session.isOwner && (
            <>
              {' · '}
              <TextButton tone="inherit" onClick={() => setCreateOpen(true)}>
                Create a new dashboard
              </TextButton>
            </>
          )}
        </Notice>
      )}
      {activeMode === 'custom' && !missingCustom && activeCustomId && (
        <CustomDashboardView
          key={activeCustomId}
          dashboardId={activeCustomId}
          onListChanged={() => dashListLoad.reload()}
          onOpenCreate={() => setCreateOpen(true)}
        />
      )}

      <DashboardFormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSaved={handleCreated}
      />
    </div>
  );
}

/** Every dashboard by name in one row, which slides sideways when they don't all fit (F-497). */
function DashboardSwitcherBar({ customDashboards, activeMode, activeCustomId, isOwner, onNewDashboard }) {
  const tabs = [
    { id: 'sales', label: 'Sales' },
    ...customDashboards.map((d) => ({ id: d.id, label: d.name })),
  ];
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <Tabs tabs={tabs} label="Dashboards" active={activeMode === 'custom' ? activeCustomId : activeMode} onChange={(id) => navigate(`/dashboards/${encodeURIComponent(id)}`)} />
      </div>
      {isOwner && activeMode !== "custom" && <IconButton boxed icon="add" label="New dashboard" onClick={onNewDashboard} />}
    </div>
  );
}

function SalesDashboardView() {
  const sized = useReportWidths();
  const allSettings = useLoad(() => api.get('/api/config/settings').catch(() => ({})), 'dash-sales-cfg');
  const report = useReport({ title: 'Sales dashboard' });
  if (allSettings.loading && !allSettings.data) return <><PageHeader title="Sales dashboard" /><div className="space-y-4"><SkeletonStats count={3} /><SkeletonCards count={3} /></div></>;
  const meta = allSettings.data?.deal_stage_meta || {};
  return (
    <div ref={report.area}>
      <PageHeader title="Sales dashboard" menu={report.items} />
      <div className="report-grid report-xl">
        <OnToday editable {...sized('dashboard:pipeline', true)}><SalesPipelineCard dealStageMeta={meta} /></OnToday>
        <OnToday editable {...sized('dashboard:deals', true)}><MonthlySales meta={meta} /></OnToday>
      </div>
    </div>
  );
}

/** A dashboard card by itself, on Today (F-397). */
export function DashboardReport({ id }) {
  const { filter, period, months, entityId } = useReportFilter(id);
  if (id === 'dashboard:pipeline') return <SalesPipelineCard compact entityId={entityId} />;
  if (id === 'dashboard:cashflow') return <CashflowReport filter={filter} months={months || 12} />;
  if (id === 'dashboard:freeagent') return <FreeAgentReport filter={filter} year={period?.key || taxYears()[0].value} />;
  return <DealsReport months={months || 12} entityId={entityId} />;
}

function DealsReport(props) {
  const all = useLoad(() => api.get('/api/config/settings').catch(() => ({})), 'dash-sales-cfg');
  return <MonthlySales meta={all.data?.deal_stage_meta || {}} {...props} />;
}

const monthName = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const shortMonth = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });

function MonthlySales({meta, months=12, entityId}) {
  const [open,setOpen]=useState(()=>new Set()); // months showing their deals (F-482)
  const [picked,setPicked]=useState(null); // the bar whose deals are open over the page
  const close=useCallback(()=>setPicked(null),[]);
  const bar=(what)=>({maxBarSize:24,radius:[4,4,0,0],isAnimationActive:false,cursor:'pointer',onClick:(d)=>setPicked({what,month:d.month || d.payload?.month})});
  const toggle=(m)=>setOpen(now=>{const next=new Set(now);if(!next.delete(m)) next.add(m);return next;});
  const {deals}=useStore();
  const session=useSession();
  const owner=entityId || session.entity?.id;
  const now=new Date();
  const data=Array.from({length:months},(_,i)=>{
    const date=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-months+1+i,1));
    return {month:date.toISOString().slice(0,7),added:0,won:0,lost:0,value:0,deals:[]};
  });
  for (const d of deals) {
    if(d.sample || (owner && d.buyerId!==owner)) continue;
    const created=data.find(m=>d.createdAt?.startsWith(m.month));
    const note=(row,what)=>{const seen=row.deals.find(x=>x.id===d.id);if(seen) seen.what.push(what);else row.deals.push({id:d.id,name:d.address || d.postcode || 'Unnamed deal',what:[what]});};
    if(created) { created.added++;note(created,'New'); }
    const decisions=d.decisions?.length ? d.decisions : [{to:d.stage,at:d.createdAt}];
    for(const row of data) {
      const last=decisions.filter(x=>x.at?.startsWith(row.month)).at(-1);
      if(!last)continue;
      const stage=meta[last.to] || {};
      if(stage.won ?? last.to==='Refinanced') { row.won++;note(row,'Won');row.value+=Number(d.purchasePrice || d.askingPrice || 0); }
      else if(stage.closed ?? closedByDefault(last.to)) { row.lost++;note(row,'Lost'); }
    }
  }
  return <Card title="Deal performance" info={`Last ${months} months · Last stage change per deal each month. Won value uses purchase price or asking price.`}>
    <div className="h-56" role="img" aria-label="New, won and lost deals each month, as in the table below"><ResponsiveContainer width="100%" height="100%"><BarChart data={data} barGap={2} margin={{top:8,right:8,left:0,bottom:0}}>
      <CartesianGrid stroke={CHART.grid} vertical={false}/><XAxis dataKey="month" tickFormatter={shortMonth} tick={AXIS} axisLine={{stroke:CHART.grid}} tickLine={false}/><YAxis allowDecimals={false} tick={AXIS} axisLine={false} tickLine={false} width={32}/>
      <Tooltip content={<ChartTooltip labelFormatter={monthName} />} cursor={{fill:CHART.hover}}/><Legend iconType="square" iconSize={10} wrapperStyle={{fontSize:12,color:CHART.ink}}/>
      <Bar dataKey="added" name="New" fill={SERIES[1]} {...bar('New')}/><Bar dataKey="won" name="Won" fill={CHART.in} {...bar('Won')}/><Bar dataKey="lost" name="Lost" fill={CHART.badText} {...bar('Lost')}/>
    </BarChart></ResponsiveContainer></div>
    {picked && <DealList title={`${picked.what} deals, ${monthName(picked.month)}`} onClose={close}
      deals={deals.filter(d=>data.find(m=>m.month===picked.month)?.deals.some(x=>x.id===d.id && x.what.includes(picked.what)))}/>}
    <div className="overflow-x-auto"><DataTable flush><thead><tr>{['Month','New','Won','Lost','Win rate','Won value'].map((h,i)=><th key={h} className={i ? 'text-right' : undefined}>{h}</th>)}</tr></thead>
    <tbody>{[...data].reverse().map(r=><Fragment key={r.month}><tr>
      <td className="whitespace-nowrap">{r.deals.length ? <button type="button" aria-expanded={open.has(r.month)} onClick={()=>toggle(r.month)} className="flex items-center gap-1.5 text-left font-medium text-ink"><Caret open={open.has(r.month)}/>{monthName(r.month)}</button>
        : <span className="pl-5">{monthName(r.month)}</span>}</td>
      {[r.added,r.won,r.lost,r.won+r.lost ? Math.round(100*r.won/(r.won+r.lost))+'%' : '—',gbp(r.value)].map((v,i)=><td className="text-right tabular-nums" key={i}>{v}</td>)}
    </tr>{open.has(r.month) && <tr><td colSpan={6}><ul className="space-y-1.5 pl-5">
      {r.deals.map(d=><li key={d.id} className="flex flex-wrap items-center gap-2"><a className="font-medium text-ink hover:underline" href={'#/deal/'+encodeURIComponent(d.id)}>{d.name}</a>
        {d.what.map(w=><Tag key={w} tone={w==='Won' ? 'success' : w==='Lost' ? 'danger' : 'neutral'}>{w}</Tag>)}</li>)}
    </ul></td></tr>}</Fragment>)}</tbody></DataTable></div>
  </Card>;
}

function CustomDashboardView({ dashboardId, onListChanged, onOpenCreate }) {
  const session = useSession();
  const dashLoad = useLoad(
    () => api.get(`/api/report-builder/dashboards/${encodeURIComponent(dashboardId)}`),
    `custom-dash-${dashboardId}`,
  );
  const savedDates = DEFAULT_DATES.find((d) => d.value === session.preferences?.reportDates) || null;
  const [picked, setDatePreset] = useState(null); // null: the saved default, or else each report's own dates
  const datePreset = picked ?? (savedDates ? 'mine' : '');
  const mine = savedDates && defaultPeriod(savedDates.value, todayIso());
  const [datesOpen, setDatesOpen] = useState(false);
  const [editingLayout, setEditingLayout] = useState(false);
  const [inlineRenaming, setInlineRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [addReportsOpen, setAddReportsOpen] = useState(false);
  const [textModal, setTextModal] = useState(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const report = useReport({
    title: dashLoad.data?.name,
    about: datePreset === 'mine' ? savedDates.label : DATE_OVERRIDE_OPTIONS.find((o) => o.value && o.value === datePreset)?.label,
    disabled: !dashLoad.data?.reports?.length,
  });
  if (dashLoad.loading && !dashLoad.data) return <><PageHeader title="Custom dashboard" /><div className="space-y-4"><SkeletonStats count={3} /><SkeletonCards count={3} /></div></>;
  if (dashLoad.error) {
    return (
      <div className="space-y-3">
        <PageHeader title="Custom dashboard" />
        <ErrorNotice error={dashLoad.error} onRetry={dashLoad.reload} />
      </div>
    );
  }

  const dashboard = dashLoad.data;
  if (!dashboard) return null;
  const reports = dashboard.reports || [];

  const reloadAll = async () => {
    await dashLoad.reload();
    await onListChanged?.();
  };

  const commitInlineRename = async () => {
    const trimmed = renameDraft.trim();
    if (!trimmed || trimmed === dashboard.name) {
      setInlineRenaming(false);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/report-builder/dashboards/${encodeURIComponent(dashboard.id)}`, { name: trimmed });
      setInlineRenaming(false);
      await reloadAll();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const toggleDefault = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/report-builder/dashboards/${encodeURIComponent(dashboard.id)}`, {
        is_default: !dashboard.is_default,
      });
      await reloadAll();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const duplicateDashboard = async () => {
    setBusy(true);
    setError(null);
    try {
      const copy = await api.post(`/api/report-builder/dashboards/${encodeURIComponent(dashboard.id)}/duplicate`, {});
      await onListChanged?.();
      if (copy?.id) navigate(`/dashboards/${encodeURIComponent(copy.id)}`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const deleteDashboard = async () => {
    const ok = await confirmDialog({
      title: `Delete "${dashboard.name}"?`,
      message: 'This removes the dashboard only. All saved custom reports will remain available in Reports.',
      confirmLabel: 'Delete dashboard',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await api.del(`/api/report-builder/dashboards/${encodeURIComponent(dashboard.id)}`);
      await onListChanged?.();
      navigate('/dashboards/sales');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const persistLayout = async (nextReports) => {
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/report-builder/dashboards/${encodeURIComponent(dashboard.id)}/layout`, {
        items: nextReports.map((r, idx) => ({
          report_id: r.id,
          position: idx,
          grid_size: r.grid_size,
          width: Number(r.width) === 2 ? 2 : 1,
        })),
      });
      await dashLoad.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const moveTile = async (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= reports.length) return;
    const next = [...reports];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    await persistLayout(next);
  };

  const setTileWidth = async (index, size) => {
    const next = reports.map((r, i) => i === index ? { ...r, width: size.columns === 12 ? 2 : 1, grid_size: size } : r);
    dashLoad.setData((d) => ({ ...d, reports: next })); // at once; saved behind
    await persistLayout(next);
  };

  const removeTile = async (reportId) => {
    setBusy(true);
    setError(null);
    try {
      await api.del(`/api/report-builder/dashboards/${encodeURIComponent(dashboard.id)}/reports/${encodeURIComponent(reportId)}`);
      await reloadAll();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const dashPath = `/dashboards/${dashboard.id}`;
  const pinnedList = pinnedFor(session.preferences?.pinned);
  const isPinned = pinnedList.some((p) => p.path === dashPath);
  const onTogglePin = () => {
    if (!isPinned && pinnedList.length >= MAX_PINNED) { showToast(`You can pin ${MAX_PINNED}. Take one off first.`); return; }
    session.updatePreferences({ pinned: togglePin(pinnedList, { path: dashPath, label: dashboard.name || 'Dashboard' }) })
      .then(() => showToast(isPinned ? 'Taken off the menu' : 'Pinned to the menu'))
      .catch((e) => showToast(e.message));
  };

  const allNotesMap = session.preferences?.dashboardNotes || {};
  const textBoxes = Array.isArray(allNotesMap[dashboard.id]) ? allNotesMap[dashboard.id] : [];
  const saveTextBoxes = async (next) => {
    setBusy(true);
    setError(null);
    try {
      await session.updatePreferences({ dashboardNotes: { ...allNotesMap, [dashboard.id]: next } });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const submitTextBox = async (e) => {
    e.preventDefault();
    if (!textModal?.body?.trim() && !textModal?.title?.trim()) return;
    const item = { id: textModal.id || `txt-${Date.now()}`, title: (textModal.title || '').trim(), body: (textModal.body || '').trim() };
    const next = textModal.id ? textBoxes.map((b) => (b.id === textModal.id ? item : b)) : [...textBoxes, item];
    await saveTextBoxes(next);
    setTextModal(null);
  };
  const removeTextBox = (id) => saveTextBoxes(textBoxes.filter((b) => b.id !== id));

  const titleNode = inlineRenaming ? (
    <form
      className="inline-flex flex-wrap items-center gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        commitInlineRename();
      }}
    >
      <Input size="title"
        type="text"
        value={renameDraft}
        onChange={(e) => setRenameDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setInlineRenaming(false);
        }}
        autoFocus
        aria-label="Dashboard name"
        className="min-w-0 w-full sm:w-auto sm:min-w-[200px]"
      />
      <Button onClick={() => setInlineRenaming(false)}>Cancel</Button>
      <Button variant="primary" type="submit" disabled={busy || !renameDraft.trim()}>Save</Button>
    </form>
  ) : (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span>{dashboard.name}</span>
      {dashboard.is_default && <Tag tone="accent">Default</Tag>}
      <button
        type="button"
        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-paper hover:text-ink"
        title={isPinned ? 'Unpin dashboard' : 'Pin dashboard to menu'}
        aria-label={isPinned ? 'Unpin dashboard' : 'Pin dashboard to menu'}
        aria-pressed={isPinned}
        onClick={onTogglePin}
      >
        <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" fill={isPinned ? 'currentColor' : 'none'} strokeWidth="1.7" strokeLinejoin="round"><path d="M14 3l7 7-3 1-4 4-1 5-9-9 5-1 4-4zM8.5 15.5 3 21" /></svg>
      </button>
      {session.isOwner && (
        <IconButton icon="edit" label="Rename dashboard" onClick={() => { setRenameDraft(dashboard.name); setInlineRenaming(true); }} />
      )}
    </span>
  );

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title={titleNode}
        subtitle={dashboard.description || `${reports.length} ${reports.length === 1 ? 'report' : 'reports'}`}
        actions={(
          <>
            <div className="w-36 shrink-0 sm:w-44">
              <Select
                value={datePreset}
                onChange={setDatePreset}
                aria-label="Dates for every report"
                options={[...(savedDates ? [{ value: 'mine', label: `Default: ${savedDates.label}` }] : []), ...DATE_OVERRIDE_OPTIONS]}
              />
            </div>
            {!session.isOwner && <ActionsMenu items={report.items} />}
            {session.isOwner && (
              <>
                {editingLayout && <Button onClick={() => setEditingLayout(false)}>Done</Button>}
                <ActionsMenu
                  items={[
                    ...report.items,
                    { label: 'Refresh', onClick: () => setRefreshNonce((n) => n + 1) },
                    ...(reports.length > 0 && !editingLayout ? [{ label: 'Edit layout', onClick: () => setEditingLayout(true) }] : []),
                    { label: 'Add text box', onClick: () => setTextModal({ id: null, title: '', body: '' }) },
                    { label: 'Edit details', onClick: () => setEditModalOpen(true) },
                    { label: 'Default dates', onClick: () => setDatesOpen(true) },
                    { label: 'Duplicate dashboard', onClick: duplicateDashboard },
                    { label: dashboard.is_default ? 'Unset default' : 'Set as default', onClick: toggleDefault },
                    { label: 'New report', onClick: () => navigate(`/reports/new?dashboard=${encodeURIComponent(dashboard.id)}`) },

                    'divider',
                    { label: 'Delete dashboard', danger: true, onClick: deleteDashboard },
                  ]}
                />
                <Button onClick={onOpenCreate} disabled={busy}>Add dashboard</Button>
                <Button onClick={() => setAddReportsOpen(true)} disabled={busy}>
                  Add report
                </Button>
              </>
            )}
          </>
        )}
      />

      <ErrorNotice error={error} />

      {editingLayout && reports.length > 0 && (
        <Notice tone="info">
          Drag a bottom corner to resize. Use arrow keys on the corner for precise changes or press Enter for automatic height.
        </Notice>
      )}

      {reports.length === 0 && textBoxes.length === 0 ? (
        <Card>
          <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
            <div className="max-w-md space-y-1">
              <p className="font-display text-base font-semibold text-ink">No reports on this dashboard yet</p>
              <p className="text-xs text-muted">
                Add one of yours or one the app comes with, or add a text box.
              </p>
            </div>
            {session.isOwner && (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button onClick={() => setAddReportsOpen(true)}>Add existing report</Button>
                <Button onClick={() => setTextModal({ id: null, title: '', body: '' })}>Add text box</Button>
                <Button onClick={() => navigate(`/reports/new?dashboard=${encodeURIComponent(dashboard.id)}`)}>
                  New report
                </Button>
              </div>
            )}
          </div>
        </Card>
      ) : (
        <div ref={report.area} className="report-grid report-xl">
          {textBoxes.map((box) => (
            <div key={box.id} className="report-slot" style={{ '--report-columns': 6 }}>
              <Card
                title={box.title || undefined}
                actions={session.isOwner && (
                  <ActionsMenu
                    icon="more"
                    label="Text box actions"
                    items={[
                      { label: 'Edit', onClick: () => setTextModal(box) },
                      { label: 'Remove', danger: true, onClick: () => removeTextBox(box.id) },
                    ]}
                  />
                )}
              >
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{box.body}</p>
              </Card>
            </div>
          ))}
          {reports.map((rep, idx) => (
            <CustomDashboardTile
              key={rep.id}
              report={rep}
              dates={datePreset === 'mine' ? { preset: 'custom', ...mine } : datePreset ? { preset: datePreset } : null}
              refreshNonce={refreshNonce}
              editingLayout={editingLayout}
              isOwner={session.isOwner}
              isFirst={idx === 0}
              isLast={idx === reports.length - 1}
              busy={busy}
              onMoveLeft={() => moveTile(idx, -1)}
              onMoveRight={() => moveTile(idx, 1)}
              onWide={(wide) => setTileWidth(idx, wide)}
              onRemove={() => removeTile(rep.id)}
            />
          ))}
        </div>
      )}

      {textModal && (
        <Modal title={textModal.id ? 'Edit text box' : 'Add text box'} onClose={() => setTextModal(null)}>
          <form className="space-y-3" onSubmit={submitTextBox}>
            <TextInput
              label="Heading (optional)"
              placeholder="e.g. Q1 portfolio notes"
              value={textModal.title}
              onChange={(title) => setTextModal((m) => ({ ...m, title }))}
            />
            <TextArea
              label="Text"
              rows={5}
              placeholder="Write notes, context or targets for this dashboard…"
              value={textModal.body}
              onChange={(body) => setTextModal((m) => ({ ...m, body }))}
            />
            <div className="flex justify-end gap-2 pt-1">
              <Button onClick={() => setTextModal(null)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy || (!textModal.body?.trim() && !textModal.title?.trim())}>
                {textModal.id ? 'Save' : 'Add'}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {datesOpen && <DefaultDatesModal onClose={() => setDatesOpen(false)} onSaved={() => setDatePreset(null)} />}
      <DashboardFormModal
        open={editModalOpen}
        dashboard={dashboard}
        onClose={() => setEditModalOpen(false)}
        onSaved={() => reloadAll()}
      />
      <AddReportsToDashboardModal
        open={addReportsOpen}
        dashboard={dashboard}
        onClose={() => setAddReportsOpen(false)}
        onSaved={() => reloadAll()}
      />
    </div>
  );
}

/** A tile of a dashboard: one of your own reports, or one the app comes with. */
function CustomDashboardTile(props) {
  const [draft, setDraft] = useState(null);
  const Tile = props.report.ready_made ? ReadyMadeTile : OwnTile;
  const labels = {3:'Quarter',4:'One third',6:'Half',8:'Two thirds',9:'Three quarters',12:'Full'};
  return <>
    <Tile {...props} onResize={() => setDraft(reportSize(props.report.grid_size || props.report.width))} />
    {draft && <Modal open title="Resize report" onClose={() => setDraft(null)}>
      <div className="space-y-3">
        <Select label="Width" value={String(draft.columns)} onChange={v=>setDraft({...draft,columns:Number(v)})}
          options={Array.from({length:10},(_,i)=>({value:String(i+3),label:(labels[i+3] ? labels[i+3]+' · ' : '')+(i+3)+' of 12 columns'}))}/>
        <Select label="Height" value={String(draft.rows)} onChange={v=>setDraft({...draft,rows:Number(v)})}
          options={[{value:'0',label:'Fit content'},...Array.from({length:58},(_,i)=>({value:String(i+3),label:(i+3)+' rows'}))]}/>
        <Button disabled={props.busy} onClick={()=>{props.onWide(draft);setDraft(null);}}>Apply size</Button>
      </div>
    </Modal>}
  </>;
}

/** The arrows and buttons on a tile while the layout is being changed, or its menu. */
function TileControls({ report, open, editingLayout, isOwner, isFirst, isLast, busy, onMoveLeft, onMoveRight, onResize, onRemove }) {
  if (editingLayout) return (
    <div className="flex flex-wrap items-center gap-1">
      <IconButton icon="left" label="Move earlier" disabled={busy || isFirst} onClick={onMoveLeft} />
      <IconButton icon="right" label="Move later" disabled={busy || isLast} onClick={onMoveRight} />
      <Button variant="secondary" disabled={busy} onClick={onResize}>Resize</Button>
      <Button variant="danger" disabled={busy} onClick={onRemove}>Remove</Button>
    </div>
  );
  if (!isOwner) return <a href={`#${open.path}`} className="no-print text-xs font-medium text-ink hover:underline">Open</a>;
  return (
    <ActionsMenu icon="more" label={`Actions for ${report.name}`} items={[
      { label: open.label, onClick: () => navigate(open.path) },
      ...(open.more || []),
      { label: 'Resize report', onClick: onResize },
      ...(!isFirst ? [{ label: 'Move earlier', onClick: onMoveLeft }] : []),
      ...(!isLast ? [{ label: 'Move later', onClick: onMoveRight }] : []),
      { label: 'Remove from dashboard', danger: true, onClick: onRemove },
    ]} />
  );
}

/** One of the app's own reports, drawn as on Today. Its dates and owner can be set here when the dashboard's don't suit. */
function ReadyMadeTile({ refreshNonce, ...props }) {
  const { report, dates, isOwner, onWide, editingLayout } = props;
  const card = { ...reportCard(report.id), title: report.name };
  const page = !dates ? null : dates.key ? dates : presetPeriod(dates.preset, todayIso(), DATE_OVERRIDE_OPTIONS.find((o) => o.value === dates.preset)?.label);
  const controls = (
    <div className="report-panel-heading flex items-center">
      {!editingLayout && <ReportEdit id={report.id} title={report.name} />}
      <TileControls {...props} open={{ label: 'Open in full', path: readyMadeHref(report.id).slice(1) }} />
    </div>
  );
  return (
    <OnToday id={report.id} title={report.name} size={reportSize(report.grid_size || report.width)} wide={Number(report.width) === 2} onWide={isOwner ? onWide : undefined}>
      <PageDates.Provider value={page}>
        <CardCorner.Provider value={controls}>
          <NoReportMenu.Provider value><TodayReport key={refreshNonce} card={card} /></NoReportMenu.Provider>
        </CardCorner.Provider>
      </PageDates.Provider>
    </OnToday>
  );
}

function OwnTile({ report, dates, refreshNonce, isOwner, onWide, ...controls }) {
  const session = useSession();
  const entityId = session.entity?.id || null;
  const isFull = Number(report.width) === 2;
  const run = (drill) => api.post(`/api/report-builder/reports/${encodeURIComponent(report.id)}/run`, {
    entity_id: entityId, drill, ...(dates ? { dateRangeOverride: { preset: dates.preset, from: dates.from, to: dates.to } } : {}),
  });
  const runLoad = useLoad(
    () => run(),
    `cd-rep-${report.id}-${entityId || 'all'}-${dates ? JSON.stringify(dates) : 'default'}-${refreshNonce}`,
  );
  const result = runLoad.data?.result;

  return (
    <OnToday id={`custom:${report.id}`} title={report.name} size={reportSize(report.grid_size || report.width)} wide={isFull} onWide={isOwner ? onWide : undefined}>
      <Card
        title={report.name}
        subtitle={result ? `${result.objectLabel} · ${(result.totals?.totalRecords ?? 0).toLocaleString('en-GB')} ${result.totals?.totalRecords === 1 ? 'record' : 'records'}` : undefined}
        actions={<div className="report-panel-heading flex items-center">
          {!controls.editingLayout && <ReportEdit id={`custom:${report.id}`} title={report.name} dates={dates} onSaved={runLoad.reload} />}
          <TileControls {...controls} report={report} isOwner={isOwner} onWide={onWide} open={{ label: 'Edit report', path: `/reports/${encodeURIComponent(report.id)}` }} />
        </div>}
      >
        {runLoad.loading && !result ? (
          <Loading />
        ) : runLoad.error ? (
          <ErrorNotice error={runLoad.error} onRetry={runLoad.reload} />
        ) : (
          <ReportWithRecords run={async (drill) => (await run(drill)).result} result={result} height={isFull ? 280 : 230} compact={!isFull} />
        )}
        {report.description?.trim() && (
          <p className="mt-2.5 border-t border-line pt-2.5 text-xs leading-snug text-muted">
            {report.description}
          </p>
        )}
      </Card>
    </OnToday>
  );
}

