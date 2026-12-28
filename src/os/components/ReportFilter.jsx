// A report over the page, to try other dates and filters on it. Save keeps them. Closing puts it back as it was.
import { useContext, useEffect, useState } from 'react';
import { CornerDone, Notice } from '../../components/ui.jsx';
import { addRule, changeRule, cleanFilter } from '../../lib/reportFilters.js';
import { customReportId, reportCard } from '../../lib/todayCards.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { useSession } from '../session.jsx';
import { showToast } from '../toast.js';
import { useTodayCards } from '../useTodayCards.js';
import { ReportWithRecords } from './Behind.jsx';
import FormModal, { Fields } from './FormModal.jsx';
import { FilterFields, PageDates, TriedFilter, followsPage } from './ReportEdit.jsx';
import { NoReportMenu } from './ReportMenu.jsx';
import { DatesBlank, Rules } from './ReportSentence.jsx';
import TodayReport from './TodayReport.jsx';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The window both kinds share. Closing never asks: nothing is lost that was meant to be kept. */
const Shell = ({ title, children, ...form }) => (
  <FormModal wide enter={false} dirty={false} title={title} saveLabel="Save to report" cancelLabel="Close" {...form}><CornerDone>{children}</CornerDone></FormModal>
);

export default function ReportFilter({ id, ...rest }) {
  const custom = customReportId(id);
  return custom ? <OwnReport id={custom} {...rest} /> : <ReadyMade id={id} {...rest} />;
}

/** The dashboard's dates are in charge until they are taken off, so a saved date would seem to do nothing. */
const UnderPageDates = () => <Notice>This dashboard sets the dates for every report on it. Dates you save here show once it is back on Own dates.</Notice>;

/** One of the app's own: its dates and owner, kept with your account. */
function ReadyMade({ id, title, onClose }) {
  const cards = useTodayCards();
  const page = useContext(PageDates);
  const saved = cards.filters[id] || {};
  const follows = followsPage(id, page);
  const [changed, setChanged] = useState({});
  const next = cleanFilter(id, { ...saved, ...changed });
  const tried = cleanFilter(id, { ...saved, ...(follows && { period: '' }), ...changed }) || {}; // what is on the dashboard now, then what you change
  const save = () => { cards.setFilter(id, next); showToast('Report saved'); onClose(); };
  return (
    <Shell title={title} onClose={onClose} save={save} disabled={same(next, cleanFilter(id, saved))}>
      <Fields><FilterFields id={id} draft={tried} usual={follows ? `The dashboard’s: ${page.label}` : undefined} onChange={(patch) => setChanged((c) => ({ ...c, ...patch }))} /></Fields>
      {follows && changed.period && <UnderPageDates />}
      <TriedFilter.Provider value={tried}>
        <NoReportMenu.Provider value><TodayReport card={{ ...reportCard(id), title }} /></NoReportMenu.Provider>
      </TriedFilter.Provider>
    </Shell>
  );
}

/** One of your own: its dates and its "only where" lines, kept in the report, so they change wherever it is shown. */
function OwnReport({ id, title, dates, onClose, onSaved }) {
  const session = useSession();
  const load = useLoad(() => Promise.all([api.get(`/api/report-builder/reports/${encodeURIComponent(id)}`), api.get('/api/report-builder/schema')]), `try-report-${id}`);
  const [report, schema] = load.data || [];
  const [changed, setChanged] = useState({}); // { dateRange?, filters? }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const config = report && { ...report.config, ...changed };
  // The dates on the dashboard now, until you pick others here.
  const tried = config && { ...config, dateRange: changed.dateRange || { ...config.dateRange, ...dates } };
  const settled = useSettled(tried);
  const entityId = session.entity?.id || null;
  const ask = (drill) => api.post('/api/report-builder/run', { object_type: report.object_type, config: settled, entity_id: entityId, drill });
  const run = useLoad(() => (settled ? ask() : Promise.resolve(null)), `try-run-${id}-${entityId}-${JSON.stringify(settled)}`);
  const [last, setLast] = useState(null); // stays while the next one is worked out
  useEffect(() => { if (run.data) setLast(run.data); }, [run.data]);

  const object = schema?.objects.find((o) => o.id === report.object_type);
  const book = { fields: object?.fields, operators: schema?.operators };
  const setFilters = (change) => setChanged((c) => ({ ...c, filters: change(c.filters || report.config.filters || []) }));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/report-builder/reports/${encodeURIComponent(id)}`, { config });
      showToast('Report saved');
      if (onSaved) onSaved(); else window.dispatchEvent(new Event('nectar:refresh'));
      onClose();
    } catch (e) { setError(e); setBusy(false); }
  };
  return (
    <Shell title={title} onClose={onClose} save={save} busy={busy} error={error} canWrite={session.isOwner} disabled={!report || same(config, report.config)}>
      <ErrorNotice error={load.error} onRetry={load.reload} />
      {report && (
        <div role="group" aria-label="Filters" className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 text-sm">
            <span>Show {object?.label.toLowerCase() || 'records'} for</span>
            <DatesBlank schema={schema} dates={tried.dateRange} onChange={(dateRange) => setChanged((c) => ({ ...c, dateRange }))} />
          </div>
          <Rules schema={schema} object={object} filters={tried.filters} onAdd={() => setFilters((f) => addRule(f, book))}
            onChange={(i, patch) => setFilters((f) => changeRule(f, i, patch, book))} onRemove={(i) => setFilters((f) => f.filter((_, n) => n !== i))} />
        </div>
      )}
      {dates && changed.dateRange && session.isOwner && <UnderPageDates />}
      <ErrorNotice error={run.error} onRetry={run.reload} />
      {last ? <ReportWithRecords run={ask} result={last} height={280} /> : !load.error && !run.error && <Loading />}
    </Shell>
  );
}

/** The value once it has stopped changing for a moment, so typing doesn't ask the server at every letter. */
function useSettled(value) {
  const key = JSON.stringify(value);
  const [settled, setSettled] = useState(key);
  useEffect(() => {
    const t = setTimeout(() => setSettled(key), 250);
    return () => clearTimeout(t);
  }, [key]);
  return settled && JSON.parse(settled);
}
