import { useEffect, useRef, useState } from 'react';
import { Button, Glyph, IconButton, Input } from '../../components/ui.jsx';
import { api } from '../api.js';

function inOneHourIso() {
  return new Date(Date.now() + 60 * 60 * 1000).toISOString();
}

function tomorrowNineAmIso() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d.toISOString();
}

function defaultCustomLocal() {
  const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function SendLaterButton({ disabled, payload, onScheduled, onError }) {
  const [open, setOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [customAt, setCustomAt] = useState(defaultCustomLocal);
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (ref.current && !ref.current.contains(e.target)) {
        setOpen(false);
        setCustomOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const scheduleAt = async (iso) => {
    setBusy(true);
    try {
      const res = await api.post('/api/email/schedule', { ...payload, sendAt: iso });
      window.dispatchEvent(new Event('nectar:queue'));
      setOpen(false);
      setCustomOpen(false);
      onScheduled?.(res.scheduled);
    } catch (e) {
      onError?.(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={ref} className="relative inline-flex">
      <IconButton
        boxed
        icon="clock"
        label="Send later"
        disabled={disabled || busy}
        onClick={() => setOpen((v) => !v)}
      />
      {open && (
        <div className="absolute bottom-full right-0 z-40 mb-1.5 w-60 rounded-lg border border-edge bg-surface p-1.5 shadow-lg">
          <div className="px-2 py-1 text-xs font-medium uppercase tracking-wide text-muted">
            Send later
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => scheduleAt(inOneHourIso())}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-ink hover:bg-paper"
          >
            <Glyph name="clock" className="h-3.5 w-3.5 text-muted" />
            In 1 hour
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => scheduleAt(tomorrowNineAmIso())}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-ink hover:bg-paper"
          >
            <Glyph name="calendar" className="h-3.5 w-3.5 text-muted" />
            Tomorrow (9:00)
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setCustomOpen((v) => !v)}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-ink hover:bg-paper"
          >
            <Glyph name="edit" className="h-3.5 w-3.5 text-muted" />
            Other…
          </button>
          {customOpen && (
            <div className="mt-1.5 space-y-2 border-t border-edge/60 p-2">
              <Input
                type="datetime-local"
                value={customAt}
                onChange={(e) => setCustomAt(e.target.value)}
              />
              <Button
                variant="primary"
                disabled={busy || !customAt}
                onClick={() => scheduleAt(new Date(customAt).toISOString())}
                className="w-full justify-center"
              >
                {busy ? 'Scheduling…' : 'Schedule send'}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
