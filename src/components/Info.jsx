import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const WIDTH = 260;

/**
 * An (i) icon that shows a short explanation on hover, focus or tap. Use it for "how this works"
 * text so pages stay clean; keep anything the owner must act on (errors, missing setup) visible.
 * `trigger` shows something else in place of the (i), such as the deal score.
 */
export function Info({ children, label = 'More information', trigger = null, width: wanted = WIDTH }) {
  const id = useId();
  const button = useRef(null);
  const tip = useRef(null);
  const timer = useRef(null);
  const [at, setAt] = useState(null);

  const show = () => {
    clearTimeout(timer.current);
    const r = button.current.getBoundingClientRect();
    const width = Math.min(wanted, window.innerWidth - 16);
    const below = r.bottom < window.innerHeight * 0.7;
    setAt({
      width,
      left: Math.max(8, Math.min(r.left + r.width / 2 - width / 2, window.innerWidth - width - 8)),
      ...(below ? { top: r.bottom + 6 } : { bottom: window.innerHeight - r.top + 6 }),
    });
  };
  const hide = () => { clearTimeout(timer.current); setAt(null); };
  const hideSoon = () => { clearTimeout(timer.current); timer.current = setTimeout(hide, 120); };

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!at) return undefined;
    const onPointer = (e) => { if (!button.current?.contains(e.target) && !tip.current?.contains(e.target)) hide(); };
    // Capture, so Escape closes the hint and not the dialog behind it.
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); hide(); } };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [at]);

  if (!children) return null;
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-describedby={at ? id : undefined}
        onPointerEnter={(e) => { if (e.pointerType === 'mouse') show(); }}
        onPointerLeave={(e) => { if (e.pointerType === 'mouse') hideSoon(); }}
        onFocus={(e) => { if (e.target.matches(':focus-visible')) show(); }}
        onBlur={hide}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); if (at) hide(); else show(); }}
        className={trigger ? 'inline-flex shrink-0 rounded-full' : 'info-dot relative z-[1] -m-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full align-middle text-muted transition hover:text-brand no-print'}
      >
        {trigger || <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
          <circle cx="8" cy="8" r="6.3" /><path d="M8 7.4v3.4M8 5.1v.1" />
        </svg>}
      </button>
      {at && createPortal(
        <div
          ref={tip}
          id={id}
          role="tooltip"
          style={at}
          onPointerEnter={() => clearTimeout(timer.current)}
          onPointerLeave={hideSoon}
          className="fixed z-[130] rounded-lg bg-solid px-2.5 py-2 text-left text-xs font-normal normal-case leading-snug tracking-normal text-white shadow-float"
        >
          {children}
        </div>,
        document.body,
      )}
    </>
  );
}
