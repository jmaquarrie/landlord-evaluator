// The advanced search that opened the record on screen, so it can be changed and run again from there (F-411).
// It is forgotten as soon as you go to another page.
import { useEffect, useState } from 'react';

let last = null; // { page, search }
const listeners = new Set();
const tell = () => listeners.forEach((l) => l());

/** The page an address belongs to: its tabs and ?task= are still the same record. */
export const pageOf = (path) => String(path || '').replace(/^#?\/?/, '').split('?')[0].split('/').slice(0, 2).join('/');

/** Keeps `search` for the record at `path`, or for the page you are on when the result opens in its own tab. */
export function rememberSearch(search, path) {
  last = { page: pageOf(path || window.location.hash), search };
  tell();
}
/** @returns {object|null} the search, while `hash` is still the record it opened */
export function searchFor(hash) {
  if (last && last.page !== pageOf(hash)) last = null;
  return last?.search || null;
}

export function useLastSearch() {
  const [, redraw] = useState(0);
  useEffect(() => {
    const change = () => redraw((n) => n + 1);
    listeners.add(change);
    window.addEventListener('hashchange', change);
    return () => { listeners.delete(change); window.removeEventListener('hashchange', change); };
  }, []);
  // Until the address catches up with a result just picked, the last page is still showing.
  return last && last.page === pageOf(window.location.hash) ? last.search : null;
}
if (typeof window !== 'undefined') window.addEventListener('hashchange', () => searchFor(window.location.hash));
