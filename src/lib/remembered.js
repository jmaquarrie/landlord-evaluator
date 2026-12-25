// What you opened, closed or chose on a screen, kept in this browser so it is the same next time (F-373).
// Only layout goes here, never records or figures. Without storage (private browsing) it lasts until reload.
import { useState } from 'react';

const PREFIX = 'nectar:kept:';
const memory = new Map();

export function readKept(key, fallback = null) {
  if (memory.has(key)) return memory.get(key);
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function keep(key, value) {
  memory.set(key, value);
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage is full or switched off: memory still has it until the app is reloaded.
  }
}

/** useState that is still there next time. */
export function useKept(key, fallback) {
  const [value, setValue] = useState(() => readKept(key, fallback));
  const set = (next) => setValue((prev) => {
    const now = typeof next === 'function' ? next(prev) : next;
    keep(key, now);
    return now;
  });
  return [value, set];
}

const MOST = 500; // ids of finished projects and tasks fall off the end

/** The same for a set of ids, such as the projects you closed. Returns [set, change]. */
export function useKeptSet(key) {
  const [list, setList] = useKept(key, []);
  const change = (next) => setList((prev) => [...(typeof next === 'function' ? next(new Set(prev)) : next)].slice(-MOST));
  return [new Set(Array.isArray(list) ? list : []), change];
}

const OPEN_CARD = 'nectar:open-card';

/** Opens a folded card by its title, whether or not it is on the screen yet. */
export function openCard(title) {
  keep(`card:${title}`, true);
  window.dispatchEvent(new CustomEvent(OPEN_CARD, { detail: title }));
}

/** Calls `open` with the title of each card openCard() asks for. Returns the way to stop. */
export function onOpenCard(open) {
  const heard = (e) => open(e.detail);
  window.addEventListener(OPEN_CARD, heard);
  return () => window.removeEventListener(OPEN_CARD, heard);
}
