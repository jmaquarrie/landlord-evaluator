// The plus beside the headline figures' cross and handle on Today: pick another figure to show (F-456).
import { useState } from 'react';
import { Button, Heading, IconButton, Modal } from '../../components/ui.jsx';
import { boxesToAdd } from '../../lib/todayBoxes.js';
import { useSession } from '../session.jsx';

export default function AddBox({ added, onAdd, className }) {
  const [open, setOpen] = useState(false);
  const { isOwner } = useSession();
  const groups = boxesToAdd(added, isOwner);
  if (!groups.length && !open) return null;
  return (
    <>
      <IconButton icon="add" label="Add a figure" onClick={() => setOpen(true)} className={className} />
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
