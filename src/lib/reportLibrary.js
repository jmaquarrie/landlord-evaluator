// Every report the app comes with, in the groups the Reports page lists them in. Each is a card id from
// todayCards.js, so any of them can go on Today or on a dashboard. Your own reports are listed beside them.
import { reportCard, wholeReport } from './todayCards.js';

const parts = (report, ...names) => names.map((n) => `${report}/${n}`);

/** `href` is the page that shows them in full. */
const GROUPS = [
  { id: 'performance', label: 'Performance', href: '#/finance/performance', ids: parts('finance:performance', 'overall', 'properties', 'growing', 'safe', 'moves') },
  { id: 'overview', label: 'Money this year', href: '#/finance', ids: ['finance:figures', 'finance:months', 'finance:properties', 'finance:costs', 'finance:vacancies', 'finance:projects', 'dashboard:freeagent'] },
  { id: 'pnl', label: 'Profit and loss', href: '#/finance/pnl', ids: parts('finance:pnl', 'figures', 'breakdown', 'people', 'freeagent', 'mtd') },
  { id: 'balance-sheet', label: 'Balance sheet', href: '#/finance/balance-sheet', ids: parts('finance:balance-sheet', 'figures', 'by-quarter', 'by-month', 'statement', 'entities', 'properties', 'loans', 'people') },
  { id: 'cashflow', label: 'Cashflow', href: '#/finance/cashflow', ids: ['finance:cashflow', 'dashboard:cashflow'] },
  { id: 'deals', label: 'Deals', href: '#/dashboards/sales', ids: ['dashboard:pipeline', 'dashboard:deals'] },
];

export const READY_MADE = GROUPS.flatMap(({ ids, ...group }) => ids.map((id) => ({ id, name: reportCard(id).title, group: group.label, href: group.href })));

/** Where a ready-made report is shown in full, one owner's card included. */
export const readyMadeHref = (id) => (READY_MADE.find((r) => r.id === id) || READY_MADE.find((r) => wholeReport(r.id) === wholeReport(id)))?.href || '#/finance';

/** [[group, reports]] in the order given. */
export function byGroup(reports) {
  const groups = new Map();
  for (const r of reports) groups.set(r.group, [...(groups.get(r.group) || []), r]);
  return [...groups];
}
