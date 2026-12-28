// The one shape for a popup you fill in: what it is about, only the boxes most people need, everything else in
// closed rows (`More`), then Cancel and one orange button. docs/ui/STYLE-GUIDE.md, "Popups".
import { useId, useRef } from 'react';
import { Button, Caret, Modal, cx } from '../../components/ui.jsx';
import { useKept } from '../../lib/remembered.js';
import { filledIn, stillNeeds } from '../../lib/formWords.js';
import { ErrorNotice } from '../components.jsx';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import { OwnerPick } from './RecordOwner.jsx';

/** Two boxes to a line on a computer, one on a phone. */
export const Fields = ({ className, children }) => <div className={cx('grid gap-3 sm:grid-cols-2', className)}>{children}</div>;

/**
 * save: what the orange button does. needs: what is still missing, as ['a name', !date && 'a date']. While anything
 * is, the button is off and the popup says why. error: shows beside the buttons, so it is never scrolled out of sight.
 * left: Delete, or an Actions menu. more: a second button, before Cancel. enter: pressing Enter in a box saves; pass
 * false where the button sends, calls or spends. dirty: pass it when some boxes save by themselves, otherwise typing
 * in any box counts. Closing with something typed, or following a link, asks first; Cancel doesn't. owner: { value, onChange }
 * for a record that belongs to someone, chosen in the top bar beside the close button.
 */
export default function FormModal({ title, onClose, save, saveLabel = 'Save', busyLabel = 'Saving…', cancelLabel = 'Cancel', busy = false, disabled = false, needs, error, left, more, enter = true, dirty, owner, canWrite = true, children, ...modal }) {
  const id = useId();
  const typed = useRef(false);
  const missing = stillNeeds(needs);
  const off = !!busy || disabled || !!missing;
  // A popup opened from this one is inside it as far as React knows, and [data-saves-itself] is anything with its own
  // button, such as a comment box or a list you search. Neither is part of what Save keeps.
  const mine = (e) => e.currentTarget.contains(e.target) && !e.target.closest?.('[data-saves-itself]');
  const note = (e) => { if (e.target.type !== 'search' && mine(e)) typed.current = true; };
  const unsaved = () => canWrite && (dirty ?? typed.current);
  const leave = () => confirmDialog({ title: 'Leave without saving?', message: 'What you changed here will be lost.', confirmLabel: 'Leave', cancelLabel: 'Keep editing' });
  const close = async () => {
    if (busy || (unsaved() && !(await leave()))) return;
    onClose();
  };
  const follow = async (e) => {
    const link = e.target.closest?.('a[href^="#"]');
    if (!link || link.target || e.metaKey || e.ctrlKey || e.shiftKey || !unsaved()) return;
    e.preventDefault();
    e.stopPropagation();
    if (!(await leave())) return;
    onClose();
    window.location.hash = link.getAttribute('href');
  };
  const Body = enter ? 'form' : 'div'; // a plain box can hold small forms of its own
  return (
    <Modal open title={title} onClose={close} {...modal}
      corner={owner && <OwnerPick value={owner.value} disabled={!canWrite || !!busy} onChange={(v) => { typed.current = true; owner.onChange(v); }} />}
      footer={<>
      {error && <div className="w-full basis-full text-left"><ErrorNotice error={error} /></div>}
      {left && <div className="mr-auto flex items-center gap-2">{left}</div>}
      {canWrite && missing && <span role="status" className="min-w-0 flex-1 basis-40 self-center text-left text-xs leading-snug text-muted sm:text-right">{missing}</span>}
      {more}
      <Button disabled={!!busy} onClick={onClose}>{canWrite ? cancelLabel : 'Close'}</Button>
      {canWrite && <Button variant="primary" type={enter ? 'submit' : 'button'} form={enter ? id : undefined} disabled={off} onClick={enter ? undefined : () => save()}>{busy ? busyLabel : saveLabel}</Button>}
    </>}>
      <Body {...(enter && { id, noValidate: true })} className="space-y-3 text-left sm:space-y-4" onChange={note} onClickCapture={follow}
        onClick={(e) => { if (e.target.closest?.('[aria-pressed]')) note(e); }}
        onSubmit={(e) => { e.preventDefault(); if (e.target === e.currentTarget && enter && canWrite && !off) save(); }}
        onKeyDown={(e) => { if (enter && e.key === 'Enter' && e.target.tagName === 'INPUT' && (e.target.type === 'search' || !mine(e))) e.preventDefault(); }}>
        {children}
      </Body>
    </Modal>
  );
}

/** Closed rows sit together at the foot of the form, with no gaps between them. */
export const Rows = ({ children }) => <div className="empty:hidden">{children}</div>;

/**
 * A closed row in a popup, for boxes most people leave alone. `hint` names what is in there, or what is already set.
 * `values` are what the boxes hold: it says how many are filled in, so nothing is hidden without a trace.
 * It stays as you left it, and `startOpen` opens it until then. `name` keeps it apart from the others.
 */
export function More({ name, label = 'More details', hint, values, startOpen = false, children }) {
  const [open, setOpen] = useKept(`more:${name}`, startOpen);
  const count = filledIn(values);
  return (
    <section aria-label={label} className="border-t border-line">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-[44px] w-full items-center gap-2 py-1.5 text-left sm:min-h-[36px]">
        <Caret open={open} />
        <span className="shrink-0 text-sm font-medium leading-snug text-ink">{label}</span>
        {!open && <span className="min-w-0 truncate text-xs leading-snug text-muted">{[count > 0 && `${count} filled in`, hint].filter(Boolean).join(' · ')}</span>}
      </button>
      {open && <div className="space-y-3 pb-2.5 pt-1">{children}</div>}
    </section>
  );
}
