// Past Area finder searches, kept in this browser so they can be opened again (F-257).
// Each: { id, input, months, type, sales, at }. Running the same search again moves it to the top.

export const AREA_SEARCHES_KEY = 'nectaros:areaSearches';
const MAX = 20;

const sameSearch = (a, b) => a.input === b.input && a.months === b.months && a.type === b.type;

function read(storage) {
  try {
    const list = JSON.parse(storage?.getItem(AREA_SEARCHES_KEY) || '[]');
    return Array.isArray(list) ? list.filter((x) => x && typeof x.input === 'string' && x.id) : [];
  } catch {
    return [];
  }
}

function write(storage, list) {
  try {
    storage?.setItem(AREA_SEARCHES_KEY, JSON.stringify(list));
  } catch {
    // Storage full or blocked: the list still shows for this visit.
  }
  return list;
}

const browserStorage = () => (typeof localStorage === 'undefined' ? null : localStorage);

export function readAreaSearches(storage = browserStorage()) {
  return read(storage);
}

/** Adds a search to the top of the list and returns the new list. */
export function addAreaSearch(search, { storage = browserStorage(), now = new Date() } = {}) {
  const entry = {
    id: `${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    input: String(search.input || '').trim().toUpperCase(),
    months: Number(search.months) || 24,
    type: search.type || 'both',
    sales: Number.isFinite(search.sales) ? search.sales : null,
    at: now.toISOString(),
  };
  if (!entry.input) return read(storage);
  const rest = read(storage).filter((x) => !sameSearch(x, entry));
  return write(storage, [entry, ...rest].slice(0, MAX));
}

export function removeAreaSearch(id, storage = browserStorage()) {
  return write(storage, read(storage).filter((x) => x.id !== id));
}
