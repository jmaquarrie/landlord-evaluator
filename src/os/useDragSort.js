// Drag to reorder with a live preview: the dragged item follows the pointer and its neighbours
// move aside to show where it will land. Works with mouse, touch and pen. The caller gives the
// resting position of each item when the drag starts, so rows can be any size.
import { useCallback, useEffect, useRef, useState } from 'react';
import { dropIndex, makeRoom } from '../lib/reorder.js';
import { afterHold } from '../lib/holdToDrag.js';

const THRESHOLD = 4; // pixels before a press counts as a drag
const EDGE = 40; // scroll when the pointer is this close to the scroller's edge

/** Resting blocks of a set of elements, along one axis. */
export function measure(elements, axis = 'y') {
  return elements.map((el) => {
    const r = el.getBoundingClientRect();
    return axis === 'x' ? { start: r.left, size: r.width } : { start: r.top, size: r.height };
  });
}

/**
 * @param {object} options
 * @param {'x'|'y'} options.axis
 * @param {(from: number, to: number, ids: string[]) => void} options.onDrop
 * @returns {{ drag: object|null, start: Function, shift: Function }}
 *   start(event, { ids, id, blocks, scroller }) begins on pointerdown, or once a finger has held on;
 *   drag is { id, ids, blocks, from, to, delta } once the item has moved, else null;
 *   shift(id) is the pixel offset to draw an item at.
 */
export function useDragSort({ axis = 'y', onDrop }) {
  const [drag, setDrag] = useState(null);
  const cleanup = useRef(null);
  const drop = useRef(onDrop);
  drop.current = onDrop;
  useEffect(() => () => cleanup.current?.(), []);

  const start = useCallback((event, { ids, id, blocks, scroller = null }) => {
    if (event.button) return;
    const from = ids.indexOf(id);
    if (from < 0 || ids.length < 2) return;
    event.preventDefault();
    cleanup.current?.();
    cleanup.current = null;
    // A finger has to hold the handle for a second first (F-554).
    const giveUp = afterHold(event, (begun) => {
      const pos = (e) => (axis === 'x' ? e.clientX : e.clientY);
      const key = axis === 'x' ? 'scrollLeft' : 'scrollTop';
      const origin = axis === 'x' ? begun.x : begun.y;
      const scrolledFrom = scroller?.[key] || 0;
      let at = origin;
      let state = null;
      let frame = 0;
      const update = () => {
        const delta = at - origin + ((scroller?.[key] || 0) - scrolledFrom);
        if (!state && Math.abs(delta) < THRESHOLD) return;
        state = { id, ids, blocks, from, to: dropIndex(blocks, from, delta), delta };
        setDrag(state);
      };
      const edgeScroll = () => {
        frame = requestAnimationFrame(edgeScroll);
        if (!scroller || !state) return;
        const r = scroller.getBoundingClientRect();
        const [low, high] = axis === 'x' ? [r.left, r.right] : [r.top, r.bottom];
        const by = at < low + EDGE ? -8 : at > high - EDGE ? 8 : 0;
        const before = scroller[key];
        if (by) scroller[key] += by;
        if (scroller[key] !== before) update();
      };
      const onMove = (e) => { if (e.pointerId === event.pointerId) { at = pos(e); update(); } };
      const end = (commit) => {
        cleanup.current?.();
        setDrag(null);
        if (commit && state && state.to !== state.from) drop.current(state.from, state.to, ids);
      };
      const onUp = (e) => { if (e.pointerId === event.pointerId) end(true); };
      const onCancel = (e) => { if (e.pointerId === event.pointerId) end(false); };
      const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); end(false); } };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKey, true);
      if (scroller) frame = requestAnimationFrame(edgeScroll);
      cleanup.current = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('keydown', onKey, true);
        cancelAnimationFrame(frame);
        cleanup.current = null;
      };
      if (event.pointerType === 'touch') { // lift it, so you can see it has been picked up
        state = { id, ids, blocks, from, to: from, delta: 0 };
        setDrag(state);
      }
    });
    cleanup.current ||= giveUp; // a mouse has already begun, and has its own
  }, [axis]);

  const shift = (id) => {
    if (!drag) return 0;
    if (id === drag.id) return drag.delta;
    const i = drag.ids.indexOf(id);
    return i < 0 ? 0 : makeRoom(drag.blocks, drag.from, drag.to, i);
  };
  return { drag, start, shift };
}
