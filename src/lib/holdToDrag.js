// On a phone, dragging starts only once the dotted handle has been held for a whole second, so a
// swipe down the page never moves anything (F-554). A mouse starts at once.
export const HOLD = 1000; // milliseconds
const SLIP = 10; // pixels a finger may wander while holding

/**
 * @param {PointerEvent} event the press on the handle
 * @param {(at: { x: number, y: number }) => void} begin called once the drag may start
 * @returns {() => void} gives up waiting
 */
export function afterHold(event, begin) {
  let at = { x: event.clientX, y: event.clientY };
  if (event.pointerType !== 'touch') { begin(at); return () => {}; }
  const from = at;
  const mine = (e) => e.pointerId === event.pointerId;
  const move = (e) => {
    if (!mine(e)) return;
    at = { x: e.clientX, y: e.clientY };
    if (Math.hypot(at.x - from.x, at.y - from.y) > SLIP) stop();
  };
  const up = (e) => { if (mine(e)) stop(); };
  const menu = (e) => e.preventDefault(); // a long press would open the browser's own menu
  const timer = setTimeout(() => {
    stop();
    navigator.vibrate?.(15);
    begin(at);
  }, HOLD);
  function stop() {
    clearTimeout(timer);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    window.removeEventListener('contextmenu', menu);
  }
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  window.addEventListener('contextmenu', menu);
  return stop;
}

/** Whole cards can be dragged with a mouse only; on a phone there is no handle on them to hold. */
export const canDragCards = () => typeof window === 'undefined' || !window.matchMedia?.('(hover: none) and (pointer: coarse)').matches;
