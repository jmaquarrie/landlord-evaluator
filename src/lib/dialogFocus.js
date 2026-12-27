// Where the keyboard goes when a panel opens, while it is open, and when it closes.
import { useEffect, useRef } from 'react';

const CAN_FOCUS = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
const FIELD = 'input:not([disabled]):not([readonly]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="range"]):not([type="color"]), textarea:not([disabled]):not([readonly])';
const seen = (el) => el.getClientRects().length > 0 && window.getComputedStyle(el).visibility !== 'hidden';
const stops = (panel) => [...panel.querySelectorAll(CAN_FOCUS)].filter(seen);

/** The next stop when Tab would leave the panel, or null when the browser should carry on by itself. */
export function wrapTab(list, active, back) {
  if (!list.length) return null;
  const at = list.indexOf(active);
  if (back) return at <= 0 ? list[list.length - 1] : null;
  return at === list.length - 1 || active === null ? list[0] : null;
}

/** Only the panel in front holds the keyboard. The assistant is not one: it sits beside the page. */
const inFront = (panel) => {
  const open = [...document.querySelectorAll('[role="dialog"]:not([data-assistant])')];
  return open[open.length - 1] === panel;
};

/**
 * Moves the cursor into an open panel, keeps Tab inside it, and gives focus back when it closes.
 * field: start in the first box you can type in, `within` that part of the panel. Not on a touch screen,
 * where it would bring the keyboard up over the form. trap: false for a panel that sits beside the page.
 * back: what gets focus when the button that opened it has gone.
 */
export function useDialogFocus(panel, open, { field = false, within = '', trap = true, back = null } = {}) {
  const wants = useRef();
  wants.current = { field, within, trap, back };
  useEffect(() => {
    if (!open || !panel.current) return undefined;
    const previous = document.activeElement;
    if (!panel.current.contains(previous)) {
      const typing = wants.current.field && !window.matchMedia?.('(pointer: coarse)').matches;
      const root = (within && panel.current.querySelector(within)) || panel.current;
      const first = typing ? [...root.querySelectorAll(FIELD)].find(seen) : null;
      (first || panel.current).focus({ preventScroll: true });
    }
    const onKey = (e) => {
      if (e.key !== 'Tab' || e.defaultPrevented || !wants.current.trap || !panel.current || !inFront(panel.current)) return;
      const active = document.activeElement;
      const lost = !active || active === document.body;
      if (!lost && !panel.current.contains(active)) return; // a menu of the panel's, drawn on the page itself
      const next = wrapTab(stops(panel.current), lost ? null : active, e.shiftKey);
      if (next) { e.preventDefault(); next.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      // Leave it alone when something else has already taken the keyboard, such as the page a link opened.
      const now = document.activeElement;
      if (!now || now === document.body || !now.isConnected) (previous?.isConnected && previous !== document.body ? previous : wants.current.back?.current)?.focus?.({ preventScroll: true });
    };
  }, [open, panel, within]);
}
