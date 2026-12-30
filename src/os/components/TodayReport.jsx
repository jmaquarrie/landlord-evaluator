// A report added to Today from Finance, a dashboard or the report builder (F-397). Each loads its own
// figures, for the owner or entity chosen in the menu and the period last picked in Finance.
import { Suspense, lazy, useContext } from 'react';
import { Card, Caret, CornerControls, CornerDone, Heading, TextButton, TodayCardFold } from '../../components/ui.jsx';
import { customReportId } from '../../lib/todayCards.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { useSession } from '../session.jsx';

const ReportWithRecords = lazy(() => import('./Behind.jsx').then((m) => ({ default: m.ReportWithRecords })));
const FinanceReport = lazy(() => import('../pages/FinancePage.jsx').then((m) => ({ default: m.FinanceReport })));
const DashboardReport = lazy(() => import('../pages/DashboardsPage.jsx').then((m) => ({ default: m.DashboardReport })));

function CustomReport({ id }) {
  const session = useSession();
  const entityId = session.entity?.id || null;
  const ask = (drill) => api.post(`/api/report-builder/reports/${encodeURIComponent(id)}/run`, { entity_id: entityId, drill });
  const run = useLoad(() => ask(), `today-report-${id}-${entityId}`);
  const { report, result } = run.data || {};
  return (
    <Card title={report?.name || 'Custom report'} subtitle={result && `${result.objectLabel} · ${(result.totals?.totalRecords ?? 0).toLocaleString('en-GB')} records`}
      actions={report && <TextButton href={`#/reports/${encodeURIComponent(id)}`}>Open</TextButton>}>
      {run.error?.status === 404 ? <p className="text-sm text-muted">This report has been deleted.</p> : <ErrorNotice error={run.error} onRetry={run.reload} />}
      {run.loading && !result ? <Loading /> : result && <ReportWithRecords run={async (drill) => (await ask(drill)).result} result={result} height={230} compact />}
    </Card>
  );
}

export default function TodayReport({ card }) {
  const fold = useContext(TodayCardFold);
  const custom = customReportId(card.id);
  const report = custom ? <CustomReport id={custom} /> : card.id.startsWith('finance:') ? <FinanceReport id={card.id} /> : <DashboardReport id={card.id} />;
  const closed = Boolean(fold?.closed);
  return (
    <Suspense fallback={<Card title={card.title}><Loading /></Card>}>
      {card.bare ? (
        <div>
          <header className="mb-2 flex min-h-[28px] items-center justify-between gap-2">
            {fold ? (
              <button type="button" aria-expanded={!closed} onClick={fold.toggle} className="flex min-h-6 min-w-0 flex-1 items-center gap-2 text-left">
                <span className="flex w-4 shrink-0 items-center justify-center"><Caret open={!closed} /></span>
                <Heading as="h2" className="truncate">{card.title}</Heading>
              </button>
            ) : <Heading as="h2">{card.title}</Heading>}
            <CornerControls />
          </header>
          {!closed && (
            <TodayCardFold.Provider value={null}>
              <CornerDone>{report}</CornerDone>
            </TodayCardFold.Provider>
          )}
        </div>
      ) : closed ? <Card title={card.title} /> : report}
    </Suspense>
  );
}
