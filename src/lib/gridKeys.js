// Pure helpers for spreadsheet-like grid keyboard navigation and column reordering.

const SPECIAL_START = new Set(['select', 'tick', 'check']);
const SPECIAL_END = new Set(['actions', 'action', 'menu']);

/** True when the user is currently typing in a field or working inside a modal dialog. */
export function isTypingTarget(el) {
  if (!el || typeof el !== 'object') return false;
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  if (typeof el.closest === 'function') {
    if (el.closest('[contenteditable="true"], [role="dialog"], [aria-modal="true"]')) return true;
  }
  return false;
}

/** Step the focused row index for j/k/ArrowDown/ArrowUp/Home/End. Returns null when key is unrelated. */
export function nextGridIndex(current, key, total) {
  if (!total || total <= 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return total - 1;
  if (key === 'j' || key === 'ArrowDown') {
    if (current == null || current < 0) return 0;
    return Math.min(total - 1, current + 1);
  }
  if (key === 'k' || key === 'ArrowUp') {
    if (current == null || current < 0) return total - 1;
    return Math.max(0, current - 1);
  }
  return null;
}

/** Move `fromKey` to the position of `toKey` inside an ordered array of column keys. */
export function reorderColumns(order, fromKey, toKey) {
  if (!Array.isArray(order) || !fromKey || !toKey || fromKey === toKey) return order || [];
  const from = order.indexOf(fromKey);
  const to = order.indexOf(toKey);
  if (from === -1 || to === -1) return order;
  const next = [...order];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** Apply a saved key order while keeping selection checkboxes first, the primary name column next, and actions last. */
export function applyColumnOrder(columns, order) {
  if (!Array.isArray(columns) || columns.length <= 2 || !Array.isArray(order) || !order.length) return columns || [];
  const lead = [];
  const tail = [];
  const middle = [];
  for (const col of columns) {
    if (SPECIAL_START.has(col.key)) lead.push(col);
    else if (SPECIAL_END.has(col.key)) tail.push(col);
    else middle.push(col);
  }
  if (middle.length <= 1) return columns;
  // Keep the first data column pinned as the frozen row label.
  const [pinned, ...movable] = middle;
  const rank = new Map(order.map((k, i) => [k, i]));
  movable.sort((a, b) => {
    const ra = rank.has(a.key) ? rank.get(a.key) : Number.MAX_SAFE_INTEGER;
    const rb = rank.has(b.key) ? rank.get(b.key) : Number.MAX_SAFE_INTEGER;
    return ra - rb;
  });
  return [...lead, pinned, ...movable, ...tail];
}
