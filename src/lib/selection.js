// Tick boxes in a list, with shift to pick a run of rows.

/**
 * @param {Set<string>} selected ids ticked now
 * @param {string[]} order ids as shown on screen
 * @param {string} id the row just clicked
 * @param {{ shift?: boolean, anchor?: string|null }} [opts] anchor is the row clicked before
 * @returns {Set<string>} the new selection
 */
export function toggleSelection(selected, order, id, { shift = false, anchor = null } = {}) {
  const next = new Set(selected);
  const on = !next.has(id);
  const from = shift && anchor ? order.indexOf(anchor) : -1;
  const to = order.indexOf(id);
  const run = from >= 0 && to >= 0 ? order.slice(Math.min(from, to), Math.max(from, to) + 1) : [id];
  for (const x of run) {
    if (on) next.add(x);
    else next.delete(x);
  }
  return next;
}
