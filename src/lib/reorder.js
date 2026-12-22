// Drag to reorder: where a dragged item lands, and what to save. Pure, shared by the Gantt rows
// and the project stages (src/os/useDragSort.js).

/** Where a task sits in the owner's own order: where it was dragged to, else when it was made. */
export const rankOf = (task) => task.data?.ganttOrder ?? Date.parse(task.created_at);

/** Moves one item of a list to another index. Returns a new list. */
export function moveItem(list, from, to) {
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

/**
 * The index a dragged block would take if it were dropped now. Blocks are { start, size } in
 * their resting order; the dragged one has moved by delta pixels. A neighbour gives way once the
 * dragged block's leading edge passes its middle.
 */
export function dropIndex(blocks, from, delta) {
  const me = blocks[from];
  if (!me) return from;
  const top = me.start + delta;
  const bottom = top + me.size;
  let to = from;
  for (let i = from + 1; i < blocks.length && bottom > blocks[i].start + blocks[i].size / 2; i += 1) to = i;
  for (let i = from - 1; i >= 0 && top < blocks[i].start + blocks[i].size / 2; i -= 1) to = i;
  return to;
}

/** How far each resting block moves to make room while item `from` hovers over index `to`. */
export function makeRoom(blocks, from, to, index) {
  if (index === from || from === to) return 0;
  const gap = from + 1 < blocks.length
    ? blocks[from + 1].start - blocks[from].start - blocks[from].size
    : blocks[from].start - blocks[from - 1].start - blocks[from - 1].size;
  const step = blocks[from].size + gap;
  if (index > from && index <= to) return -step;
  if (index < from && index >= to) return step;
  return 0;
}

/**
 * New ranks after moving item `from` to `to`, as a Map of index -> rank for the items to save.
 * Usually only the moved one. Tasks made from a template share a creation time, which leaves no
 * number between two neighbours: then the whole list is numbered again.
 */
export function reorderRanks(ranks, from, to) {
  if (from === to || !(from in ranks) || !(to in ranks)) return new Map();
  const order = moveItem(ranks.map((rank, index) => ({ rank, index })), from, to);
  const prev = order[to - 1]?.rank;
  const next = order[to + 1]?.rank;
  const rank = prev === undefined ? next - 1000 : next === undefined ? prev + 1000 : (prev + next) / 2;
  if ((prev === undefined || rank > prev) && (next === undefined || rank < next)) return new Map([[from, rank]]);
  const base = Math.min(...ranks);
  return new Map(order.map((o, i) => [o.index, base + i * 1000]));
}
