// Styled NectarOS confirmation modal: hook (useConfirm) and imperative confirmDialog().
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../components/ui.jsx';

const ConfirmContext = createContext(null);
let imperativeHandler = null;

function normalizeOptions(opts) {
  if (typeof opts === 'string') return { message: opts };
  return opts || {};
}

export function confirmDialog(options) {
  const opts = normalizeOptions(options);
  if (imperativeHandler) return imperativeHandler(opts);
  return Promise.resolve(window.confirm(opts.message || opts.title || 'Are you sure?'));
}

export function ConfirmProvider({ children }) {
  const [queue, setQueue] = useState([]);
  const dialogRef = useRef(null);
  const current = queue[0] || null;

  const openConfirm = useCallback((options) => {
    const opts = normalizeOptions(options);
    return new Promise((resolve) => {
      setQueue((q) => [
        ...q,
        {
          title: opts.title ?? 'Confirm',
          message: opts.message ?? '',
          confirmLabel: opts.confirmLabel ?? 'Delete',
          cancelLabel: opts.cancelLabel ?? 'Cancel',
          danger: opts.danger ?? true,
          resolve,
        },
      ]);
    });
  }, []);

  useEffect(() => {
    imperativeHandler = openConfirm;
    return () => {
      if (imperativeHandler === openConfirm) imperativeHandler = null;
    };
  }, [openConfirm]);

  const finish = useCallback((answer) => {
    setQueue((q) => {
      const [head, ...rest] = q;
      if (head) head.resolve(answer);
      return rest;
    });
  }, []);

  useEffect(() => {
    if (!current) return undefined;
    dialogRef.current?.querySelector('[data-confirm-cancel]')?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation?.();
        finish(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [current, finish]);

  return (
    <ConfirmContext.Provider value={openConfirm}>
      {children}
      {/* In the body and above every other popup, so a question asked from a popup is never behind it. */}
      {current && createPortal(
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center overflow-y-auto bg-ink/40 p-4"
          onMouseDown={() => finish(false)}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={current.title}
            className="w-full max-w-md rounded-lg border border-line bg-white shadow-xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <header className="flex items-center justify-between border-b border-line px-4 py-3">
              <h2 className="font-display text-base font-semibold text-ink">{current.title}</h2>
              <button
                type="button"
                onClick={() => finish(false)}
                className="rounded-md px-2 py-1 text-muted hover:bg-paper hover:text-ink"
                aria-label="Close"
              >
                ✕
              </button>
            </header>
            {current.message && (
              <div className="px-4 py-3.5 text-sm leading-relaxed text-ink/90 whitespace-pre-line">
                {current.message}
              </div>
            )}
            <footer className="flex flex-wrap justify-end gap-2 border-t border-line bg-paper/40 px-4 py-2.5 rounded-b-lg">
              <Button data-confirm-cancel onClick={() => finish(false)}>
                {current.cancelLabel}
              </Button>
              <Button
                variant={current.danger ? 'danger' : 'primary'}
                className={current.danger ? '!border-rose-600 !bg-rose-600 !text-white hover:!bg-rose-700' : undefined}
                onClick={() => finish(true)}
              >
                {current.confirmLabel}
              </Button>
            </footer>
          </div>
        </div>,
        document.body,
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  return ctx || confirmDialog;
}
