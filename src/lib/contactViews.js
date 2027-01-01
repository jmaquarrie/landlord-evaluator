// The ways to look at Contacts that sit along its top bar: the standard ones, your saved ones (kept in this
// browser), then companies and smart lists. One list, so each has an address and can be pinned or shared.
const KEY = 'property-os:contact-views';
const PROFESSIONALS = ['Solicitor', 'Broker', 'Accountant', 'Surveyor', 'Lender'];

export const DEFAULT_VIEW = { name: 'All', columns: ['kind', 'trades', 'company', 'phone', 'updated_at'], sort: 'name', dir: 'asc', filter: {} };
export const PRESET_VIEWS = [
  DEFAULT_VIEW,
  { ...DEFAULT_VIEW, name: 'Core team', filter: { core: true } },
  { ...DEFAULT_VIEW, name: 'Tenants', filter: { kinds: ['Tenant'] } },
  { ...DEFAULT_VIEW, name: 'Trades', filter: { kinds: ['Tradesperson'] } },
  { ...DEFAULT_VIEW, name: 'Professionals', filter: { kinds: PROFESSIONALS } },
  { ...DEFAULT_VIEW, name: 'Estate agents', filter: { kinds: ['Estate agent', 'Letting agent'] } },
];

const listeners = new Set();
let counts = {}; // how many people are in each standard view, once Contacts has loaded them
const tell = () => listeners.forEach((fn) => fn());
export const watchViews = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export function savedViews() {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(all) ? all.filter((v) => v?.name) : [];
  } catch {
    return [];
  }
}
const store = (views) => { localStorage.setItem(KEY, JSON.stringify(views)); tell(); };
export const replaceSavedViews = (views) => {
  if (Array.isArray(views)) store(views.filter((v) => v?.name));
};
export const saveView = (view) => store([...savedViews().filter((v) => v.name !== view.name), view]);
export const deleteView = (name) => store(savedViews().filter((v) => v.name !== name));

export const viewCounts = () => counts;
/** Counts the people in each standard view, for the bar. */
export function countViews(contacts) {
  counts = Object.fromEntries(PRESET_VIEWS.map((v) => [v.name, contacts.filter((c) => inView(c, v)).length]));
  tell();
}

export const inView = (contact, { filter = {} }) => (!filter.core || contact.core_team) && (!filter.kinds || filter.kinds.includes(contact.kind));
export const viewHref = (name) => (name === DEFAULT_VIEW.name ? '#/contacts' : `#/contacts?view=${encodeURIComponent(name)}`);
/** The view an address asks for. One that has been deleted, or saved in another browser, is All. */
export const viewNamed = (name) => (name && [...savedViews(), ...PRESET_VIEWS].find((v) => v.name === name)) || DEFAULT_VIEW;
