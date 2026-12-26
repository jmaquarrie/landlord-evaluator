// Windows folded down beside the Ask button (F-562). A page with one stays loaded behind the page you
// go to, so what you typed is still there when you open the window again.
import { createContext, useSyncExternalStore } from 'react';

/** The page a window belongs to: its key in App.jsx. */
export const PageOwner = createContext(null);

const docked = new Map(); // window id -> page key
const listeners = new Set();
let owners = '';
const changed = () => {
  owners = JSON.stringify([...new Set(docked.values())].filter(Boolean));
  listeners.forEach((f) => f());
};
/** @returns {() => void} takes it off again */
export function dock(id, owner) {
  docked.set(id, owner);
  changed();
  return () => { docked.delete(id); changed(); };
}
const subscribe = (f) => { listeners.add(f); return () => listeners.delete(f); };
/** Keys of the pages that have a folded window. */
export const usePagesWithDocked = () => JSON.parse(useSyncExternalStore(subscribe, () => owners) || '[]');

/** The row of folded windows, made when first needed. */
export function dockRow() {
  let row = document.getElementById('modal-dock');
  if (!row) {
    row = document.createElement('div');
    row.id = 'modal-dock';
    row.className = 'modal-dock no-print';
    document.body.append(row);
  }
  return row;
}
