// Half or full width for a report on Today and on dashboards (F-590). Saved by the report's id: 1 is half, 2 is full.

const SWAP = 0.25; // how far towards the other size before letting go changes it

/** Whether a report is full width: what you chose, or else how it starts. */
export const isWide = (widths, id, start = false) => (widths?.[id] ? widths[id] === 2 : start);

/**
 * Where the outline is while the corner is dragged, and the size it would become. `box` and `row` are the places of the
 * report and of the row it sits in. A full report can only get smaller. A half one can only get bigger, and the one on
 * the right grows to the left, whichever way it is dragged, as there is no room on its right.
 */
export function widthAfterDrag({ box, row, wide, by }) {
  const other = row.width / 2;
  if (wide) {
    const width = Math.min(box.width, Math.max(other, box.width + by));
    return { left: box.left, width, wide: box.width - width < (box.width - other) * SWAP };
  }
  const spare = row.width - box.width;
  const onRight = box.left - row.left > row.width / 4;
  const grown = Math.min(spare, Math.max(0, onRight ? Math.abs(by) : by));
  return { left: onRight ? box.left - grown : box.left, width: box.width + grown, wide: grown >= spare * SWAP };
}
