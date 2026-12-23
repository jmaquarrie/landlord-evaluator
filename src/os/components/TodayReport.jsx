// A report added to Today from Finance, a dashboard or the report builder (F-397). Each loads its own
// figures, for the owner or entity chosen in the menu and the period last picked in Finance.
import { Suspense, lazy } from 'react';
import { Card, Heading, TextButton } from '../../components/ui.jsx';
import { customReportId } from '../../lib/todayCards.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { useSession } from '../session.jsx';

const ReportChart = lazy(() => import('./ReportChart.jsx'));
const FinanceReport = lazy(() => import('../pages/FinancePage.jsx').then((m) => ({ default: m.FinanceReport })));
const DashboardReport = lazy(() => import('../pages/DashboardsPage.jsx').then((m) => ({ default: m.DashboardReport })));

function CustomReport({ id }) {
  const session = useSession();
  const entityId = session.entity?.id || null;
  const run = useLoad(() => api.post(`/api/report-builder/reports/${encodeURIComponent(id)}/run`, { entity_id: entityId }), `today-report-${id}-${entityId}`);
  const { report, result } = run.data || {};
  return (
    <Card title={report?.name || 'Custom report'} subtitle={result && `${result.objectLabel} · ${(result.totals?.totalRecords ?? 0).toLocaleString('en-GB')} records`}
      actions={report && <TextButton href={`#/reports/${encodeURIComponent(id)}`}>Open</TextButton>}>
      {run.error?.status === 404 ? <p className="text-sm text-muted">This report has been deleted.</p> : <ErrorNotice error={run.error} onRetry={run.reload} />}
      {run.loading && !result ? <Loading /> : result && <ReportChart result={result} height={230} compact />}
    </Card>
  );
}

export default function TodayReport({ card }) {
  const custom = customReportId(card.id);
  const report = custom ? <CustomReport id={custom} /> : card.id.startsWith('finance:') ? <FinanceReport id={card.id} /> : <DashboardReport id={card.id} />;
  return (
    <Suspense fallback={<Card title={card.title}><Loading /></Card>}>
      {card.bare ? <div><Heading as="h2" className="mb-2">{card.title}</Heading>{report}</div> : report}
    </Suspense>
  );
}
