// The cards on Today: which ones there are, their order, and what an account has hidden or added
// (F-397, F-401). Saved as preferences.todayCards; the server keeps the lists as they are.

/** Cards everyone starts with. `id` is also the name a folded card is saved under, so it never changes. */
export const DEFAULT_CARDS = [
  { id: 'figures', title: 'Headline figures', wide: true },
  { id: 'Do these first', title: 'Requires your attention' },
  { id: 'From your recipes', title: 'From your recipes' },
  { id: 'Coming up', title: 'Tasks' },
  { id: 'Calendar', title: 'Calendar', area: 'calendar', after: 'Coming up' }, // until 27 Dec one card with Tasks, so an order saved before then doesn't name it
  { id: 'Business briefing', title: 'Business briefing', ownerOnly: true, area: 'finance' },
  { id: 'weekly', title: 'AI weekly performance summary', ownerOnly: true, area: 'finance' },
];

/** Hidden until you show them: they take a while to load and not everyone wants them. */
export const HIDDEN_AT_FIRST = ['Business briefing', 'weekly'];

/** Reports that can be added from Finance and Dashboards. Your own are `custom:<report id>`. */
export const REPORTS = {
  'finance:performance': { title: 'Performance', wide: true, bare: true },
  'finance:figures': { title: 'Finance figures', wide: true, bare: true },
  'finance:months': { title: 'Money in and out by month' },
  'finance:properties': { title: 'Profit by property' },
  'finance:costs': { title: 'Biggest costs' },
  'finance:vacancies': { title: 'Vacancy report', wide: true },
  'finance:balance-sheet': { title: 'Balance sheet', wide: true, bare: true },
  'finance:cashflow': { title: 'Cashflow', wide: true, bare: true },
  'finance:pnl': { title: 'Profit and loss', wide: true, bare: true },
  'dashboard:pipeline': { title: 'Sales & pipeline completion' },
  'dashboard:deals': { title: 'Deal performance' },
  'dashboard:cashflow': { title: 'Rental cashflow' },
  'dashboard:freeagent': { title: 'Profit and loss in FreeAgent', wide: true },
};

export const customReportId = (id) => (id.startsWith('custom:') ? id.slice(7) : null);
export const reportCard = (id) => (REPORTS[id] ? { id, added: true, ...REPORTS[id] } : customReportId(id) ? { id, added: true, title: 'Custom report' } : null);

const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
const MERGED = { 'finance:networth': 'finance:balance-sheet' }; // reports that became one
const places = (v) => [...new Set(list(v).map((id) => MERGED[id] || id))];

/** Saved choices with every list present. `removed` starts as HIDDEN_AT_FIRST until something is hidden or shown. */
export function readCards(saved) {
  return {
    folded: list(saved?.hidden),
    removed: Array.isArray(saved?.removed) ? list(saved.removed) : HIDDEN_AT_FIRST,
    reports: places(saved?.reports),
    order: places(saved?.order),
    boxes: list(saved?.boxes), // figures added (todayBoxes.js)
    figures: list(saved?.figures), // the order of the headline figures (F-570)
    widths: saved?.widths && typeof saved.widths === 'object' ? saved.widths : {}, // reportWidths.js
    filters: saved?.filters && typeof saved.filters === 'object' ? saved.filters : {}, // reportFilters.js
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
