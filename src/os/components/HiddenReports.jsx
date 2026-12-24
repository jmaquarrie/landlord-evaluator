// "Hidden reports (2)" at the foot of a page: what you hid with the ✕, and a button to bring each one back.
import { useState } from 'react';
import { Button, TextButton } from '../../components/ui.jsx';

export default function HiddenReports({ reports, onShow }) {
  const [open, setOpen] = useState(false);
  if (!reports.length) return null;
  return (
    <div className="text-center">
      <TextButton tone="muted" aria-expanded={open} onClick={() => setOpen(!open)}>Hidden reports ({reports.length})</TextButton>
      {open && (
        <ul className="panel mx-auto mt-2 max-w-md divide-y divide-line px-3 text-left">
          {reports.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 py-2 text-sm text-ink">
              {r.title}<Button size="sm" aria-label={`Show ${r.title}`} onClick={() => onShow(r.id)}>Show</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
