// The cards on Today: which ones there are, their order, and what an account has hidden or added
// (F-397, F-401). Saved as preferences.todayCards; the server keeps the lists as they are.

/** Cards everyone starts with. `id` is also the name a folded card is saved under, so it never changes. */
export const DEFAULT_CARDS = [
  { id: 'figures', title: 'Headline figures', wide: true },
  { id: 'Do these first', title: 'Requires your attention' },
  { id: 'From your recipes', title: 'From your recipes' },
  { id: 'Coming up', title: 'Tasks' },
  { id: 'Calendar', title: 'Calendar', area: 'calendar', after: 'Coming up' }, // until 27 Dec one card with Tasks, so an order saved before then doesn't name it
  { id: 'Business briefing', title: 'Business briefing', wide: true, ownerOnly: true, area: 'finance' },
];

/** Nothing starts hidden; Business briefing loads from one fast endpoint. */
export const HIDDEN_AT_FIRST = [];

/** Reports that can be added from Finance and Dashboards. Your own are `custom:<report id>`. */
export const REPORTS = {
  'finance:figures': { title: 'Finance figures', wide: true, bare: true },
  'finance:months': { title: 'Money in and out by month' },
  'finance:properties': { title: 'Profit by property' },
  'finance:costs': { title: 'Biggest costs' },
  'finance:vacancies': { title: 'Vacancy report', wide: true },
  'finance:projects': { title: 'Estimated costs by project', wide: true },
  'finance:cashflow': { title: 'Cashflow', wide: true, bare: true }, // every owner's, for anyone who added it before F-605
  'dashboard:pipeline': { title: 'Sales & pipeline completion' },
  'dashboard:deals': { title: 'Deal performance' },
  'dashboard:cashflow': { title: 'Rental cashflow' },
  'dashboard:freeagent': { title: 'Profit and loss in FreeAgent', wide: true },
};

/** The cards inside the longer Finance reports, each added by itself (F-605). One for each owner has the owner's id after it. */
const PARTS = {
  'finance:performance': {
    overall: { title: 'Total return', wide: true, bare: true },
    properties: { title: 'Returns by property', wide: true },
    growing: { title: 'Is it growing?' },
    safe: { title: 'Is it safe?' },
    moves: { title: 'What would move it most?' },
  },
  'finance:balance-sheet': {
    figures: { title: 'Net worth in figures', wide: true, bare: true },
    'by-quarter': { title: 'Net worth by quarter' },
    'by-month': { title: 'Net worth by month' },
    statement: { title: 'Balance sheet', wide: true },
    entities: { title: 'Net worth by entity', wide: true },
    properties: { title: 'Property assets', wide: true },
    loans: { title: 'Loans and liabilities' },
    people: { title: 'Net worth by person' },
  },
  'finance:cashflow': { entity: { title: 'Cashflow for one owner', wide: true } },
  'finance:pnl': {
    freeagent: { title: 'FreeAgent check', wide: true },
    figures: { title: 'Profit in figures', wide: true, bare: true },
    breakdown: { title: 'Profit by month' },
    entity: { title: 'Profit and loss for one owner', wide: true },
    people: { title: 'Profit per person', wide: true },
    mtd: { title: 'Making Tax Digital', wide: true },
  },
};

/** Every ready-made card's id, for the library (reportLibrary.js). */
export const ALL_CARDS = [...Object.keys(REPORTS), ...Object.entries(PARTS).flatMap(([report, of]) => Object.keys(of).map((part) => `${report}/${part}`))];

const partOf = (id) => { const [report, part] = id.split('/'); return part ? PARTS[report]?.[part] : null; };
export const isBarePart = (id) => Boolean(partOf(id)?.bare);
/** The longer report a card is part of, or the report itself. */
export const wholeReport = (id) => id.split('/')[0];

export const customReportId = (id) => (id.startsWith('custom:') ? id.slice(7) : null);
export const reportCard = (id) => (REPORTS[id] || partOf(id) ? { id, added: true, ...(REPORTS[id] || partOf(id)) } : customReportId(id) ? { id, added: true, title: 'Custom report' } : null);

const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
// Reports that became one, and whole reports that are now added a card at a time: the card that answers it stays.
const MERGED = {
  'finance:networth': 'finance:balance-sheet/figures', 'finance:balance-sheet': 'finance:balance-sheet/figures',
  'finance:pnl': 'finance:pnl/figures', 'finance:performance': 'finance:performance/overall',
};
const renamed = (map) => Object.fromEntries(Object.entries(map).map(([id, v]) => [MERGED[id] || id, v]));
const places = (v) => [...new Set(list(v).map((id) => MERGED[id] || id))];

const RETIRED = new Set(['weekly']);
const keep = (v) => v.filter((x) => !RETIRED.has(x));

/** Saved choices with every list present. `removed` starts as HIDDEN_AT_FIRST until something is hidden or shown. */
export function readCards(saved) {
  return {
    folded: keep(list(saved?.hidden)),
    removed: Array.isArray(saved?.removed) ? keep(list(saved.removed)) : HIDDEN_AT_FIRST,
    reports: places(saved?.reports),
    order: keep(places(saved?.order)),
    boxes: list(saved?.boxes), // figures added (todayBoxes.js)
    figures: list(saved?.figures), // the order of the headline figures (F-570)
    widths: saved?.widths && typeof saved.widths === 'object' ? renamed(saved.widths) : {}, // reportWidths.js
    filters: saved?.filters && typeof saved.filters === 'object' ? renamed(saved.filters) : {}, // reportFilters.js
  };
}

/** The cards this person (the session) can have. */
export const cardsFor = ({ isOwner, can }) => DEFAULT_CARDS.filter((c) => (isOwner || !c.ownerOnly) && (!c.area || can(c.area)));

/** Every card in the order to show it, hidden ones included. Anything not placed yet goes at the end. */
export function cardsInOrder({ order, reports }, session) {
  const all = [...cardsFor(session), ...(session.can('finance') ? reports.map(reportCard).filter(Boolean) : [])];
  const place = (c) => { const i = order.indexOf(c.id); return i >= 0 ? i : c.after ? place({ id: c.after }) : order.length; };
  return all.map((c, i) => [c, i]).sort(([a, i], [b, j]) => place(a) - place(b) || i - j).map(([c]) => c);
}

/** Moves `id` to where `over` is; the cards between them close up. */
export function moveCard(ids, id, over) {
  const from = ids.indexOf(id);
  const to = ids.indexOf(over);
  if (from < 0 || to < 0 || from === to) return ids;
  const out = ids.filter((x) => x !== id);
  out.splice(to, 0, id);
  return out;
}

export const without = (ids, id) => ids.filter((x) => x !== id);
export const withId = (ids, id) => (ids.includes(id) ? ids : [...ids, id]);

/** Items in the saved order of their ids. Ones not placed yet keep their own order at the end. */
export function inOrder(items, order, idOf) {
  const place = (x) => { const i = order.indexOf(idOf(x)); return i < 0 ? order.length : i; };
  return items.map((x, i) => [x, i]).sort(([a, i], [b, j]) => place(a) - place(b) || i - j).map(([x]) => x);
}
