// What is on each big page: at most six tabs, and everything else is a section inside one of them
// (docs/ui/STYLE-GUIDE.md, "Finding your way"). A section's id is also its address, so
// #/finance/capital opens the right tab with Equity release open, and old links never break.
// What the tab is for comes first, already showing. The closed rows sit under it.
//   area  hidden from a manager without it (areas.js)     adminOnly  only an owner, never a manager
//   main  always showing     open  starts open     hint  shown while closed

export const MAX_TABS = 6;
// Insurance and borrowing have independent pages (F-691); Property has dedicated Projects and Signatures tabs (F-693, F-694).
export const FINANCE_TAB_LIMIT = 7;
export const PROPERTY_TAB_LIMIT = 8;

/** What is showing first, then the closed rows, each in the order written here (Josh, 27 December). */
const mainFirst = (sections) => [...sections.filter((s) => s.main || s.open), ...sections.filter((s) => !s.main && !s.open)];
const ordered = (tabs) => tabs.map((t) => ({ ...t, sections: mainFirst(t.sections) }));

export const PROPERTY_TABS = ordered([
  { id: 'overview', icon: 'eye', label: 'Overview', sections: [
    { id: 'overview', label: 'Overview', main: true },
    { id: 'floor-plan', label: 'Floor plan', hint: 'Rooms, sizes and condition' },
    { id: 'area', label: 'Area', hint: 'Prices, rents and local rules' },
    { id: 'activity', label: 'Activity', hint: 'Everything that happened here', ownerOnly: true, adminOnly: true },
  ] },
  { id: 'tenancy', icon: 'people', label: 'Tenancy', sections: [
    { id: 'tenancy', label: 'Tenancy', main: true },
    { id: 'compliance', label: 'Compliance', hint: 'Gas, electrics, EPC and other certificates', open: true },
  ] },
  { id: 'projects', icon: 'check', area: 'work', label: 'Projects', sections: [{ id: 'projects', label: 'Projects', main: true }] },
  { id: 'maintenance', icon: 'settings', area: 'work', label: 'Repairs', sections: [{ id: 'maintenance', label: 'Repairs', main: true }] },
  { id: 'finances', icon: 'money', area: 'finance', label: 'Money', sections: [
    { id: 'sell', label: 'What to do', hint: 'Keep, raise the rent, refinance, sell or move to a company', ownerOnly: true },
    { id: 'value', label: 'Value', hint: 'Valuations, equity and base cost' },
    { id: 'loans', label: 'Loans', hint: 'Rates and when they end' },
    { id: 'insurance', label: 'Insurance', hint: 'Policies and renewals' },
    { id: 'service-charges', label: 'Service charges', hint: 'Demands, due dates and their papers' },
    { id: 'invoices', label: 'Invoices', hint: 'Sent and owed' },
    { id: 'returns', label: 'Returns', hint: 'Yield, cash on cash, ROI, IRR and NPV', open: true },
    { id: 'money', label: 'Income and costs', hint: 'What came in and went out', open: true },
  ] },
  { id: 'messages', icon: 'mail', label: 'Messages', ownerOnly: true, sections: [
    { id: 'emails', area: 'email', label: 'Emails', main: true },
    { id: 'calls', area: 'calls', label: 'Calls & SMS', main: true },
    { id: 'whatsapp', area: 'email', label: 'WhatsApp', main: true },
    { id: 'message-history', anyArea: ['email', 'calls'], label: 'Combined timeline' },
  ] },
  { id: 'documents', icon: 'clip', label: 'Files', sections: [
    { id: 'documents', label: 'Files', main: true },
    { id: 'file-invoices', area: 'finance', ownerOnly: true, label: 'Invoices' },
    { id: 'file-bills', area: 'finance', ownerOnly: true, label: 'Bills' },
    { id: 'linked', label: 'Linked records', hint: 'People, projects, deals, events and recipes', main: true },
  ] },
  { id: 'signatures', icon: 'edit', label: 'Signatures', sections: [{ id: 'signatures', label: 'Signatures', main: true }] },
]);

export const DEAL_TABS = ordered([
  { id: 'numbers', icon: 'chart', label: 'Numbers', sections: [
    { id: 'numbers', label: 'Numbers', main: true }, // the answer and its figures
    { id: 'brr', label: 'Inputs and BRR', hint: 'Price, works, rent and mortgage, with the stress test' },
    { id: 'cashflow', label: 'Monthly cashflow', hint: 'Rent against costs each month' },
    { id: 'long-term', label: 'Long-term vs index fund', hint: 'Against investing the money instead' },
    { id: 'evidence', label: 'Evidence', hint: 'Sold prices, rents and the area' },
  ] },
  { id: 'options', icon: 'cards', label: 'Options', sections: [
    { id: 'value-add', label: 'Value-add options', hint: 'Works that could raise the value' },
    { id: 'who-buys', label: 'Which entity buys', hint: 'Compare owners after tax' },
    { id: 'strategy', label: 'Strategy (HMO / SA)', hint: 'Other ways to let it', open: true },
  ] },
  { id: 'viewing', icon: 'camera', label: 'Viewing', sections: [{ id: 'viewing', label: 'Viewing', main: true }] },
  { id: 'messages', icon: 'mail', label: 'Messages', sections: [
    { id: 'emails', area: 'email', label: 'Emails', main: true },
    { id: 'calls', area: 'calls', label: 'Calls', main: true },
  ] },
  { id: 'notes', icon: 'note', label: 'Notes', sections: [{ id: 'notes', label: 'Notes and offers', main: true }] },
  { id: 'files', icon: 'clip', label: 'Files', sections: [{ id: 'files', label: 'Files', main: true }] },
]);

// Finance's tabs are in the bar at the top of the page (sectionNav.js) and in the main menu.
/** One contact, and one company. On every record emails, calls and WhatsApp are under Messages, and papers under Files. */
export const CONTACT_TABS = [
  { id: 'overview', icon: 'eye', label: 'Overview' },
  { id: 'linked', icon: 'link', label: 'Works on' },
  { id: 'recipes', icon: 'play', label: 'Recipes', area: 'recipes', ownerOnly: true },
  { id: 'messages', icon: 'mail', label: 'Messages', ownerOnly: true },
  { id: 'files', icon: 'clip', label: 'Files' },
].map((t) => ({ ...t, sections: t.id === 'messages' ? [
  { id: 'emails', area: 'email', label: 'Emails', main: true }, { id: 'calls', area: 'calls', label: 'Calls', main: true }, { id: 'whatsapp', area: 'email', label: 'WhatsApp', main: true },
] : [{ id: t.id, label: t.label, main: true }] }));
export const COMPANY_TABS = [
  { id: 'overview', icon: 'people', label: 'People' },
  { id: 'notes', icon: 'note', label: 'Notes' },
  { id: 'files', icon: 'clip', label: 'Files' },
  { id: 'activity', icon: 'clock', label: 'Activity', adminOnly: true, ownerOnly: true },
].map((t) => ({ ...t, sections: [{ id: t.id, label: t.label, main: true, adminOnly: t.adminOnly }] }));

export const PROJECT_TABS = [
  { id: 'tasks', icon: 'check', label: 'Tasks' },
    { id: 'messages', icon: 'mail', label: 'Messages' },
  { id: 'budget', icon: 'money', label: 'Budget' },
  { id: 'files', icon: 'clip', label: 'Files' },
  { id: 'review', icon: 'chart', label: 'Review' },
].map((t) => ({ ...t, sections: [{ id: t.id, label: t.label, main: true }] }));

export const FINANCE_TABS = ordered([
  { id: 'overview', nav: 'finance', label: 'Overview', sections: [
    { id: 'goals', label: 'Goals', hint: 'Targets, and whether you are on pace' },
    { id: 'overview', label: 'Overview', main: true },
  ] },
  { id: 'transactions', nav: 'finance-transactions', label: 'Transactions', sections: [
    { id: 'rent-ledger', label: 'Rent ledger', hint: 'Expected rent vs statements and bank' },
    { id: 'bank', label: 'Bank', hint: 'Did each agent payment arrive?' },
    { id: 'transactions', label: 'Transactions', main: true },
  ] },
  // Each of these is a page of its own, not a row that opens (FinanceReports.jsx).
  { id: 'reports', nav: 'finance-reports', label: 'Reports', sections: [
    { id: 'pnl', label: 'Profit and loss', hint: 'By property, owner and person', main: true },
    { id: 'cashflow', label: 'Cashflow', hint: 'What is coming in and going out' },
    { id: 'balance-sheet', label: 'Balance sheet', hint: 'What you own and owe, and your net worth' },
  ] },
  { id: 'borrowing', nav: 'finance-borrowing', label: 'Borrowing', sections: [
    { id: 'capital', label: 'Equity release', hint: 'What refinancing could free up' },
    { id: 'incorporation', label: 'Incorporation', hint: 'Personal names against a company' },
    { id: 'loans', label: 'Loans and guarantees', hint: 'Rates, end dates and who guarantees them', open: true },
  ] },
  { id: 'insurance', nav: 'finance-insurance', label: 'Insurance', sections: [
    { id: 'insurance', label: 'Insurance', main: true },
  ] },
  { id: 'invoices', nav: 'finance-invoices', label: 'Invoices', sections: [{ id: 'invoices', label: 'Invoices', main: true }] },
  { id: 'suppliers', nav: 'finance-suppliers', label: 'Agents', sections: [
    { id: 'agents', label: 'Letting agents', hint: 'Questions to ask them, fees and performance' },
    { id: 'statements', label: 'Agent statements', hint: 'Upload and check', open: true },
  ] },
]);

export const RENTAL_RULES_SECTIONS = mainFirst([
  { id: 'requests', label: 'Rent and pets', hint: 'Rent increases and pet requests' },
  { id: 'papers', label: 'Tenant papers', hint: 'What each tenant must be given' },
  { id: 'ending', label: 'Ending a tenancy', hint: 'Grounds and notice' },
  { id: 'register', label: 'Register', hint: 'Landlord and property registration', open: true },
]);

export const OWNERS_SECTIONS = mainFirst([
  { id: 'entities', label: 'Owning entities', main: true },
  { id: 'people', label: 'People', hint: 'Who owns what, and their other income', open: true },
]);

/** Finance › Capital and growth, a page of its own. */
export const GROWTH_SECTIONS = mainFirst([
  { id: 'purchases', label: '12-month purchase plan', hint: 'What to buy, when, and with what' },
  { id: 'portfolio', label: 'Portfolio and delivery', hint: 'Property health and preferences' },
  { id: 'planner', label: 'Capital planner', hint: 'Cash and equity over the years ahead', open: true },
]);

const ALIASES = { performance: 'overview', timeline: 'activity', paperwork: 'notes', ledger: 'transactions', guarantees: 'loans', networth: 'balance-sheet' };

/** The tabs this person (the session) sees, without the sections they may not. */
export function tabsFor(tabs, { isOwner, isAdmin, can }) {
  const shown = (x) => (isOwner || !x.ownerOnly) && (isAdmin || !x.adminOnly) && (!x.area || can(x.area)) && (!x.anyArea || x.anyArea.some(a => can(a)));
  return tabs.filter(shown).map((t) => ({ ...t, sections: t.sections.filter(shown) })).filter((t) => t.sections.length);
}

/**
 * Which tab an address means, and which of its sections was asked for by name (null for the tab
 * itself, or a section that always shows). Anything unknown is the first tab.
 */
export function findSection(tabs, id) {
  const wanted = ALIASES[id] || id;
  const own = tabs.find((t) => t.id === wanted);
  if (own) return { tab: own, section: null };
  for (const tab of tabs) {
    const s = tab.sections.find((x) => x.id === wanted);
    if (s) return { tab, section: s.main ? null : s.id };
  }
  return { tab: tabs[0], section: null };
}

/** Sections that search can jump straight to. */
export const SECTION_LINKS = [
  { id: 'lender-pack', title: 'Lender pack', sub: 'Finance › Borrowing', path: '/lender-pack', nav: 'finance-borrowing' },
  ...FINANCE_TABS.flatMap((t) => t.sections.map((s) => ({ id: `finance:${s.id}`, title: s.label, sub: `Finance › ${t.label}`, path: `/finance/${s.id}`, nav: t.nav, main: s.main }))),
  ...RENTAL_RULES_SECTIONS.map((s) => ({ id: `rules:${s.id}`, title: s.label, sub: 'Portfolio › Rental rules', path: `/rental-rules/${s.id}`, nav: 'rental-rules' })),
  ...OWNERS_SECTIONS.map((s) => ({ id: `owners:${s.id}`, title: s.label, sub: 'Portfolio › Owners', path: `/owners/${s.id}`, nav: 'owners' })),
].filter((s) => !s.main || s.path.startsWith('/owners'));
