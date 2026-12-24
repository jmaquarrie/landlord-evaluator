// The plus after the last figure on Today: pick another figure to show there (F-456).
import { useState } from 'react';
import { Button, Glyph, Heading, Modal } from '../../components/ui.jsx';
import { boxesToAdd } from '../../lib/todayBoxes.js';
import { useSession } from '../session.jsx';

export default function AddBox({ added, onAdd }) {
  const [open, setOpen] = useState(false);
  const { isOwner } = useSession();
  const groups = boxesToAdd(added, isOwner);
  if (!groups.length && !open) return null;
  return (
    <>
      <button type="button" aria-label="Add a figure" title="Add a figure" onClick={() => setOpen(true)}
        className="hidden min-h-[4rem] w-14 items-center justify-center rounded-xl border-2 border-dashed border-line text-muted transition hover:border-brand hover:text-brand sm:flex">
        <Glyph name="add" className="!h-5 !w-5" />
      </button>
      {open && (
        <Modal open title="Add a figure to Today" onClose={() => setOpen(false)}>
          <div className="space-y-3">
            {groups.map(([group, boxes]) => (
              <section key={group}>
                <Heading size="label">{group}</Heading>
                <ul className="divide-y divide-line">
                  {boxes.map((b) => (
                    <li key={b.id} className="flex items-center justify-between gap-3 py-2">
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-ink">{b.label}</span>
                        <span className="block text-2xs text-muted">{b.hint}</span>
                      </span>
                      <Button size="sm" aria-label={`Add ${b.label}`} onClick={() => { onAdd(b.id); setOpen(false); }}>Add</Button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
