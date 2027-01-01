import { useEffect, useState } from 'react';
import { Button, TextButton } from '../../components/ui.jsx';
import RemindMenu from './RemindMenu.jsx';
import { showToast } from '../toast.js';

export function SelectVisible({ ids, count, label, disabled, onChange }) {
  return <input type="checkbox" className="h-4 w-4 shrink-0 accent-brand" disabled={disabled} aria-label={label}
    checked={ids.length > 0 && count === ids.length}
    ref={el => { if (el) el.indeterminate = count > 0 && count < ids.length; }}
    onChange={event => onChange(event.target.checked ? ids : [])} />;
}

export function InboxActions({ busy, archive, label = 'Archive', remind, remindAt }) {
  return <>
    {archive && <Button disabled={busy} onClick={archive}>{label}</Button>}
    <RemindMenu disabled={busy} remindAt={remindAt} onPick={remind} />
  </>;
}

export function UndoStrip({ message, busy, onUndo }) {
  return <div role="status" className="flex items-center justify-between gap-2 border-b border-line bg-brand-soft px-3 py-1.5 text-xs text-ink">
    <span>{message}</span>
    <TextButton disabled={busy} onClick={onUndo}>Undo</TextButton>
  </div>;
}

// Email has a transactional bulk endpoint. Calls, SMS and WhatsApp update individual records.
export function useInboxBatch({ keyOf, write, checked, refresh, after }) {
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState(null);
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), 12000);
    return () => clearTimeout(timer);
  }, [undo]);
  async function run(rows, patch, restoring = false) {
    if (busy || !rows.length) return;
    setBusy(true);
    const failed = [], saved = [];
    try {
      for (const row of rows) {
        try {
          const previous = await write(row, patch(row));
          saved.push({ row, previous });
        } catch { failed.push(row); }
      }
      if (restoring) {
        setUndo(failed.length ? undo.filter(item => failed.includes(item.row)) : null);
      } else {
        checked(failed.map(keyOf));
        const reversible = saved.filter(item => item.previous);
        setUndo(reversible.length ? reversible : null);
        after?.(saved.map(item => item.row));
      }
      if (failed.length) showToast(failed.length + ' items could not be updated. Retry the failed items.', { tone: 'danger' });
      await refresh();
    } finally { setBusy(false); }
  }
  const bar = undo && <UndoStrip busy={busy} message={undo.length + ' updated'}
    onUndo={() => run(undo.map(item => item.row), row => undo.find(item => row === item.row).previous, true)} />;
  return { busy, run, bar };
}
