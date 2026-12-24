// The reports on a project page that can be hidden, each on its own (F-466). Kept with the project.
export const PROJECT_REPORTS = [
  { id: 'budget', title: 'Budget vs actual' },
  { id: 'lines', title: 'Budget lines' },
  { id: 'review', title: 'Review: plan vs what happened' },
];
const IDS = PROJECT_REPORTS.map((r) => r.id);

/** The ids hidden on this project. Before they could be hidden one by one, one switch covered both budget reports. */
export function hiddenReports(data) {
  if (Array.isArray(data?.hiddenReports)) return IDS.filter((id) => data.hiddenReports.includes(id));
  return [...(data?.hideBudget ? ['budget', 'lines'] : []), ...(data?.hideReview ? ['review'] : [])];
}

/** The project's data with one report hidden or shown. */
export function withReport(data, id, show) {
  const { hideBudget: _b, hideReview: _r, ...rest } = data || {};
  const hidden = hiddenReports(data).filter((x) => x !== id);
  return { ...rest, hiddenReports: show ? hidden : [...hidden, id] };
}
