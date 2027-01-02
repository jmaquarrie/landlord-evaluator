// The filter and the pencil on a report. The filter opens it over the page to try other dates and filters (ReportFilter.jsx).
// The pencil changes its date range and owner without opening it, or opens one of your own in the report builder (F-455).
import { Suspense, createContext, lazy, useContext, useState } from 'react';
import { IconButton, Select } from '../../components/ui.jsx';
import { financePeriods } from '../../lib/financePeriods.js';
import { MONTH_CHOICES, cleanFilter, dateChoice } from '../../lib/reportFilters.js';
import { customReportId } from '../../lib/todayCards.js';
import { todayIso } from '../format.js';
import { entityFilter, useSession } from '../session.jsx';
import { useTodayCards } from '../useTodayCards.js';
import FormModal from './FormModal.jsx';

const ReportFilter = lazy(() => import('./ReportFilter.jsx'));
const GROUPS = { years: 'Tax years', quarters: 'Tax quarters', months: 'Months' };

/** Dates picked for a whole dashboard. They win over a report's own, where its dates can be changed at all. */
export const PageDates = createContext(null);

/** Filters being tried in the popup. They win over the dashboard's dates and the saved ones, for the report inside it only. */
export const TriedFilter = createContext(null);
/** Whether dates picked for the whole dashboard change this report. */
export const followsPage = (id, page) => Boolean(page) && (dateChoice(id) === 'period' || (dateChoice(id) === 'year' && /^\d{4}$/.test(page.key)));

/** The filters saved for a report, ready to use: { filter, period, months, entityId }. period is null for the one picked in Finance. */
export function useReportFilter(id) {
  const session = useSession();
  const page = useContext(PageDates);
  const tried = useContext(TriedFilter);
  const saved = useTodayCards().filters[id];
  const own = tried || saved || {};
  const entity = own.entity && session.entityById[own.entity];
  const period = own.period ? Object.values(financePeriods(todayIso())).flat().find((p) => p.key === own.period) || null : null;
  return {
    filter: entity ? { entity_id: entity.id } : entityFilter(session),
    entityId: entity?.id || session.entity?.id || null,
    period: followsPage(id, page) && !(tried && period) ? page : period,
    months: own.months || null,
    netAxis: own.netAxis,
  };
}

/** `dates` are the dashboard's own, for one of your reports. `onSaved` lets it be read again. */
export default function ReportEdit({ id, title, dates, onSaved }) {
  const [open, setOpen] = useState(false);
  const [trying, setTrying] = useState(false);
  const filter = (
    <>
      <IconButton icon="expand" label={`Expand and filter ${title}`} onClick={() => setTrying(true)} />
      {trying && <Suspense fallback={null}><ReportFilter id={id} title={title} dates={dates} onSaved={onSaved} onClose={() => setTrying(false)} /></Suspense>}
    </>
  );
  const session = useSession();
  const { filters } = useTodayCards();
  const custom = customReportId(id);
  if (custom) return <>{filter}{session.isOwner && <IconButton className="report-edit" icon="edit" label={`Edit ${title}`} href={`#/reports/${encodeURIComponent(custom)}`} />}</>;
  const owner = session.entityById[filters[id]?.entity];
  return (
    <>
      {owner && <span className="mr-1 max-w-[9rem] truncate text-2xs text-muted">{owner.name}</span>}
      {filter}
      <IconButton className="report-edit" icon="edit" label={`Edit ${title}`} onClick={() => setOpen(true)} />
      {open && <EditDialog id={id} title={title} onClose={() => setOpen(false)} />}
    </>
  );
}

function EditDialog({ id, title, onClose }) {
  const cards = useTodayCards();
  const [draft, setDraft] = useState(cards.filters[id] || {});
  const save = () => { cards.setFilter(id, cleanFilter(id, draft)); onClose(); };
  return (
    <FormModal title={`Edit ${title}`} onClose={onClose} save={save}>
      <FilterFields id={id} draft={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} />
    </FormModal>
  );
}

/** The dates and the owner of one of the app's own reports. `usual` names the dates it has when none are picked. */
export function FilterFields({ id, draft, onChange, usual }) {
  const session = useSession();
  const set = (key) => (value) => onChange({ [key]: value });
  const kind = dateChoice(id);
  const groups = financePeriods(todayIso());
  return (
    <>
      {(kind === 'period' || kind === 'year') && (
        <Select label={kind === 'year' ? 'Tax year' : 'Date range'} value={draft.period || ''} onChange={set('period')} options={[
          { value: '', label: usual || (kind === 'year' ? 'This tax year' : 'The one picked in Finance') },
          ...Object.entries(groups).filter(([g]) => kind === 'period' || g === 'years')
            .flatMap(([g, list]) => list.map((p) => ({ value: p.key, label: p.label, group: GROUPS[g] }))),
        ]} />
      )}
      {kind === 'months' && (
        <Select label="Date range" value={String(draft.months || 12)} onChange={set('months')}
          options={MONTH_CHOICES.map((n) => ({ value: String(n), label: `${id === 'dashboard:deals' ? 'Last' : 'Next'} ${n} months` }))} />
      )}
      {['finance:months', 'dashboard:cashflow'].includes(id) &&
        <Select label="Net on right axis" value={draft.netAxis || ''} onChange={set('netAxis')}
          options={[{ value: '', label: 'Off' }, { value: 'line', label: 'Line' }, { value: 'bar', label: 'Bars' }, { value: 'cumulative', label: 'Cumulative line' }]} />}
      <Select label="Owner" info="Used for this report on Today and on dashboards" value={draft.entity || ''} onChange={set('entity')} options={[
        { value: '', label: 'The one picked in the menu' }, ...session.entities.map((e) => ({ value: e.id, label: e.name })),
      ]} />
    </>
  );
}
