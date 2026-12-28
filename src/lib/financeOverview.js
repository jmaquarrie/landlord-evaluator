// The reports on Finance › Overview, and which of them are showing. Saved in the setting `dashboards`.

export const OVERVIEW_REPORTS = [
  { id: 'kpis', label: 'Headline figures' },
  { id: 'performance', label: 'Return on your money' },
  { id: 'pnl_months', label: 'Money in and out by month' },
  { id: 'cashflow', label: 'Rental cashflow, next 12 months' },
  { id: 'rent_by_property', label: 'Profit by property' },
  { id: 'costs_by_category', label: 'Biggest costs' },
  { id: 'vacancies', label: 'Vacancy report' },
  { id: 'project_costs', label: 'Estimated costs by project' },
  { id: 'freeagent_pnl', label: 'Profit and loss in FreeAgent' },
];
// These came from the Finance dashboard, so one that was switched off there stays off here.
const FROM_DASHBOARD = ['cashflow', 'freeagent_pnl'];

/** The ids that are hidden. `widgets` is what the dashboard saved, before there was one Finance page. */
export function hiddenReports(saved) {
  if (Array.isArray(saved?.hidden)) return saved.hidden;
  return Array.isArray(saved?.widgets) ? FROM_DASHBOARD.filter((id) => !saved.widgets.includes(id)) : [];
}

export function toggleReport(saved, id) {
  const hidden = hiddenReports(saved);
  return { ...saved, hidden: hidden.includes(id) ? hidden.filter((x) => x !== id) : [...hidden, id] };
}
