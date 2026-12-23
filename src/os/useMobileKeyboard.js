// Detects whether a mobile virtual keyboard is likely open so fixed bottom chrome can hide cleanly.
import { useEffect, useState } from 'react';

const NON_TEXT_INPUTS = new Set([
  'checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'file', 'color', 'hidden', 'image',
]);

function isTextEntryElement(el) {
  if (!el || typeof el !== 'object') return false;
  if (el.isContentEditable) return true;
  const tag = String(el.tagName || '').toLowerCase();
  if (tag === 'textarea') return true;
  if (tag === 'input') return !NON_TEXT_INPUTS.has(String(el.type || 'text').toLowerCase());
  return false;
}

export function useMobileKeyboardOpen() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return undefined;
    let blurTimer = null;
    const isMobileViewport = () => window.innerWidth < 1024;
    const evaluate = () => {
      if (!isMobileViewport()) {
        setOpen(false);
        return;
      }
      const vv = window.visualViewport;
      const shrunk = vv ? window.innerHeight - vv.height > 140 : false;
      const focused = isTextEntryElement(document.activeElement);
      setOpen(shrunk || focused);
    };
    // Tapping a button while typing moves the focus before the tap has finished. Bringing the bottom
    // bar back at that moment puts it under the finger, and the bar gets the tap instead.
    const settle = () => {
      clearTimeout(blurTimer);
      blurTimer = setTimeout(evaluate, 350);
    };
    const onFocusIn = (e) => {
      if (!isTextEntryElement(e.target)) return settle();
      clearTimeout(blurTimer);
      return evaluate();
    };
    const onFocusOut = settle;

    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    window.visualViewport?.addEventListener('resize', evaluate);
    window.addEventListener('resize', evaluate);
    return () => {
      if (blurTimer) clearTimeout(blurTimer);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      window.visualViewport?.removeEventListener('resize', evaluate);
      window.removeEventListener('resize', evaluate);
    };
  }, []);

  return open;
}
