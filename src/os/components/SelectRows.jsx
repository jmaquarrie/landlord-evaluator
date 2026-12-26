// Tick boxes on a list of cards, and the bar that acts on what is ticked (F-495).
import { useRef, useState } from 'react';
import { Button } from '../../components/ui.jsx';
import { toggleSelection } from '../../lib/selection.js';

/** `ids` are the rows on screen, in order. Rows that leave the list stop counting as ticked. */
export function useTicked(ids) {
  const [ticked, setTicked] = useState(new Set());
  const anchor = useRef(null);
  return {
    ids: ids.filter((id) => ticked.has(id)),
    has: (id) => ticked.has(id),
    toggle: (id, shift) => { setTicked((now) => toggleSelection(now, ids, id, { shift, anchor: anchor.current })); anchor.current = id; },
    set: (list) => setTicked(new Set(list)),
    all: () => setTicked(new Set(ids)),
    clear: () => setTicked(new Set()),
  };
}

export function RowTick({ ticked, id, name }) {
  return <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-brand" aria-label={`Select ${name}`}
    checked={ticked.has(id)} onChange={(e) => ticked.toggle(id, e.nativeEvent.shiftKey)} />;
}

/** `children` are the choices for the ticked rows; `onDelete` adds the usual red one last. */
export function TickedBar({ ticked, busy, total, onDelete, children }) {
  const n = ticked.ids.length;
  if (!n) return null;
  return (
    <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-lg bg-solid px-3 py-2">
      <span role="status" className="mr-1 text-xs font-semibold text-brand-bright">{n} selected</span>
      {n < total && <Button size="sm" variant="inverse" onClick={ticked.all}>Select all {total}</Button>}
      <Button size="sm" variant="inverse" onClick={ticked.clear}>Clear</Button>
      {children}
      {onDelete && <Button size="sm" variant="danger" disabled={busy} onClick={onDelete}>{busy ? 'Deleting…' : 'Delete selected'}</Button>}
    </div>
  );
}
