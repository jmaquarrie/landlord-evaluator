// What this account has on Today, and how to change it. Shows a change at once and saves it behind.
import { useReducer, useState } from 'react';
import { calendarDay } from '../lib/calendar.js';
import { readCards, withId, without } from '../lib/todayCards.js';
import { useSession } from './session.jsx';

// Changes not saved yet, shared by every control on the page so two quick ones don't undo each other.
let pending = null;
let latest = 0;
let queue = Promise.resolve();

export function useTodayCards() {
  const session = useSession();
  const [, redraw] = useReducer((n) => n + 1, 0);
  const [error, setError] = useState(null);
  const user = session.me?.user?.id || '';
  const now = () => (pending?.user === user ? pending.cards : readCards(session.preferences?.todayCards));
  const change = async (patch) => {
    const cards = { ...now(), ...patch };
    const mine = ++latest;
    pending = { user, cards };
    setError(null);
    redraw();
    const { folded, ...lists } = cards;
    const save = queue.then(() => session.updatePreferences({ todayCards: { day: calendarDay(Date.now()), hidden: folded, ...lists } }));
    queue = save.catch(() => {});
    try { await save; } catch (e) { setError(e); } finally {
      if (mine === latest) pending = null;
      redraw();
    }
  };
  const cards = now();
  return {
    ...cards,
    error,
    toggleFold: (id) => change({ folded: now().folded.includes(id) ? without(now().folded, id) : [...now().folded, id] }),
    remove: (id) => change({ removed: withId(now().removed, id) }),
    show: (id) => change({ removed: without(now().removed, id) }),
    setWidth: (id, wide) => change({ widths: { ...now().widths, [id]: wide ? 2 : 1 } }),
    setOrder: (order) => change({ order }),
    setFigures: (figures) => change({ figures }),
    addReport: (id) => change({ reports: withId(now().reports, id), order: without(now().order, id) }),
    addBox: (id) => change({ boxes: withId(now().boxes, id) }),
    dropBox: (id) => change({ boxes: without(now().boxes, id), folded: without(now().folded, id) }),
    setFilter: (id, filter) => {
      const { [id]: _, ...filters } = now().filters;
      return change({ filters: filter ? { ...filters, [id]: filter } : filters });
    },
    dropReport: (id) => change({ reports: without(now().reports, id), order: without(now().order, id) }),
  };
}
