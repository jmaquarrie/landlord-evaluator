// Whose record it is: one of the accounts that can sign in. A box for forms, and a chip for the top of a page
// or a calendar entry. With nobody signed in to a server there are no accounts, and none of this shows.
import { useState } from 'react';
import { Button, Modal, Select, cx } from '../../components/ui.jsx';
import { OWNED_ELSEWHERE, initialsOf, ownerChoices } from '../../lib/recordOwners.js';
import { api } from '../api.js';
import { ErrorNotice } from '../components.jsx';
import { useSession } from '../session.jsx';
import { toastSaved } from '../toast.js';

const WHY_LOCKED = 'Your account can’t give records to someone else. The owner can switch that on in Settings.';

/** `value` is undefined for a new record, which then starts as yours. */
export function OwnerField({ value, onChange, label = 'Record owner', className }) {
  const { accounts, me } = useSession();
  if (!accounts.length) return null;
  const mine = value === undefined ? me?.user?.id ?? null : value;
  const locked = !me?.canChangeOwner;
  return <Select className={className} label={label} info={locked ? WHY_LOCKED : 'Whose this is, from the people who can sign in'} disabled={locked}
    value={mine || ''} onChange={onChange} options={ownerChoices(accounts, mine)} />;
}

export const ownerName = (session, id) => session.accounts.find((a) => a.id === id)?.name || null;

/** Only where it tells you something: with one account, everything is theirs. */
export function OwnerMark({ id, className }) {
  const session = useSession();
  const name = ownerName(session, id);
  if (!name || session.accounts.length < 2) return null;
  return <span role="img" title={`Owner: ${name}`} aria-label={`Owner: ${name}`} className={cx('inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-ink/10 px-1 text-2xs font-semibold text-ink', className)}>{initialsOf(name)}</span>;
}

/** The owner's name, and a press to change it. `path` is the record's address under /api. With no `id` it isn't saved
 *  yet, so the choice only goes to `onSaved`. */
export default function RecordOwner({ path, id, owner, onSaved, canWrite = true }) {
  const session = useSession();
  const [picking, setPicking] = useState(false);
  if (!session.accounts.length) return null;
  const whose = id || owner ? owner : session.me?.user?.id;
  const name = ownerName(session, whose) || 'Nobody';
  return (
    <>
      <Button size="sm" onClick={() => setPicking(true)} aria-label={`Record owner: ${name}`} disabled={!canWrite || !session.me?.canChangeOwner} title={session.me?.canChangeOwner ? 'Change who owns this record' : WHY_LOCKED}>
        <span aria-hidden="true" className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-ink/10 px-1 text-2xs font-semibold">{initialsOf(name)}</span>
        {name}
      </Button>
      {picking && <PickOwner path={path} id={id} owner={whose} onClose={() => setPicking(false)} onSaved={(next) => { setPicking(false); onSaved?.(next); }} />}
    </>
  );
}

function PickOwner({ path, id, owner, onClose, onSaved }) {
  const [next, setNext] = useState(owner || null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const save = async () => {
    if (!id) return onSaved(next);
    setBusy(true);
    setError(null);
    const url = `${OWNED_ELSEWHERE.includes(path) ? '/api/record-owners' : '/api'}/${path}/${encodeURIComponent(id)}`;
    try {
      await (OWNED_ELSEWHERE.includes(path) ? api.put : api.patch)(url, { owner_user_id: next });
      toastSaved();
      onSaved(next);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  return (
    <Modal open title="Record owner" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || !next || next === owner} onClick={save}>Save</Button></>}>
      <div className="space-y-3">
        <ErrorNotice error={error} />
        <OwnerField value={next} onChange={setNext} label="Who owns this" />
      </div>
    </Modal>
  );
}
