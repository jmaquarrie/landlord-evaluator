// Presentation only. Page permissions are always checked separately.
export const goals = [
  ['rentals', 'Manage rental properties', 'portfolio rental-rules owners tenant-projects maintenance finance', 'finance', 'FreeAgent'],
  ['invest', 'Find investment opportunities', 'deal-inbox areas deals strategy', 'deals', 'Property search'],
  ['build', 'Manage refurbishments', 'projects maintenance portfolio', 'calendar', 'Calendar'],
  [
    'money',
    'Manage finances',
    'finance finance-transactions finance-suppliers finance-invoices finance-borrowing finance-reports portfolio',
    'finance',
    'FreeAgent',
  ],
  ['messages', 'Automate communications', 'email whatsapp calls recipes one-shots queue lists', 'email', 'Email'],
];
export function workspacePages(selection) {
  const chosen = goals.filter(([id]) => selection?.includes(id));
  if (!chosen.length) return null;
  return new Set([
    'today',
    ...chosen.flatMap(([, , pages]) => pages.split(' ')),
    'viewings',
    'contacts',
    'companies',
    'email',
    'dashboards',
    'data-automation',
    'tables',
    'chat',
    'ask',
  ]);
}
export function inWorkspace(selection, id) {
  return workspacePages(selection)?.has(id) ?? true;
}
export function mobileDefaults(selection) {
  if (!workspacePages(selection)) return undefined;
  return [
    ...new Set([
      'today',
      ...goals.filter(([id]) => selection.includes(id)).map(([, , pages]) => pages.split(' ')[0]),
      'email',
      'viewings',
      'contacts',
    ]),
  ].slice(0, 4);
}

// Optional entry points only. Bookmarked reports and access checks are unchanged.
export const workspaceTools = {
  strategy: 'HMO and serviced accommodation modelling',
  'long-term': 'Index fund comparisons',
  capital: 'Equity release',
  incorporation: 'Incorporation modelling',
  'lender-pack': 'Lender pack',
  workshop: 'Agent workshop',
};
export function showTool(prefs,id,active) {
 return id===active || !Object.hasOwn(workspaceTools,id) || !!prefs?.workspaceTools?.includes(id);
}
