// Whose record it is: one of the accounts that can sign in. A list for the top of a popup or page, and a mark for a table
// or a calendar entry. With nobody signed in to a server there are no accounts, and none of this shows.
import { useState } from 'react';
import { Glyph, Picker, cx } from '../../components/ui.jsx';
import { OWNED_ELSEWHERE, initialsOf, ownerChoices } from '../../lib/recordOwners.js';
import { api } from '../api.js';
import { useSession } from '../session.jsx';
import { showToast, toastSaved } from '../toast.js';

const WHY_LOCKED = 'Your account can’t give records to someone else. The owner can switch that on in Settings.';

/** Their initials in a circle. */
const Initials = ({ name, big }) => (
  <span aria-hidden="true" className={cx('inline-flex shrink-0 items-center justify-center rounded-full bg-ink/10 font-semibold text-ink', big ? 'h-7 w-7 text-xs' : 'h-4 min-w-4 px-1 text-2xs')}>{initialsOf(name)}</span>
);

/**
 * Who a record belongs to, chosen from a list: the word Owner until someone is chosen, then their initials in a circle
 * (F-604). In the top bar of a popup, and with `named` at the top of a page. `value` is undefined for a new record,
 * which then starts as yours.
 */
export function OwnerPick({ value, onChange, named = false, disabled = false }) {
  const session = useSession();
  const { accounts, me } = session;
  if (!accounts.length) return null;
  const whose = value === undefined ? me?.user?.id ?? null : value;
  const name = ownerName(session, whose);
  const locked = disabled || !me?.canChangeOwner;
  const says = `Owner: ${name || 'nobody yet'}`;
  return (
    <span className="relative inline-flex h-9 min-w-9 shrink-0 items-center justify-center sm:h-8" title={me?.canChangeOwner ? says : `${says}. ${WHY_LOCKED}`}>
      <Picker look="bare" aria-label={says} value={whose || ''} disabled={locked} onChange={(e) => onChange(e.target.value || null)}
        className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default">
        {ownerChoices(accounts, whose).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </Picker>
      <span aria-hidden="true" className="pointer-events-none inline-flex items-center gap-1.5 rounded-lg px-1 text-xs font-medium text-ink peer-hover:bg-paper peer-focus-visible:ring-2 peer-focus-visible:ring-brand/40">
        {name && <Initials name={name} big />}
        {named && name && <span className="max-sm:hidden">{name}</span>}
        {!name && <>Owner{!locked && <Glyph name="down" className="text-muted" />}</>}
      </span>
    </span>
  );
}

export const ownerName = (session, id) => session.accounts.find((a) => a.id === id)?.name || null;

/** Only where it tells you something: with one account, everything is theirs. */
export function OwnerMark({ id, className }) {
  const session = useSession();
  const name = ownerName(session, id);
  if (!name || session.accounts.length < 2) return null;
  return <span role="img" title={`Owner: ${name}`} aria-label={`Owner: ${name}`} className={cx('inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-ink/10 px-1 text-2xs font-semibold text-ink', className)}>{initialsOf(name)}</span>;
}

/** The owner at the top of a record's page. Choosing someone else saves it. `path` is the record's address under /api. */
export default function RecordOwner({ path, id, owner, onSaved, canWrite = true }) {
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const change = async (next) => {
    // With no id it isn't saved yet, so the choice only goes to onSaved.
    if (!next || next === owner) return;
    if (!id) { onSaved?.(next); return; }
    setBusy(true);
    const elsewhere = OWNED_ELSEWHERE.includes(path);
    try {
      await (elsewhere ? api.put : api.patch)(`${elsewhere ? '/api/record-owners' : '/api'}/${path}/${encodeURIComponent(id)}`, { owner_user_id: next });
      toastSaved();
      onSaved?.(next);
    } catch (e) {
      showToast(e?.message || 'The owner could not be changed.', { tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  return <OwnerPick named value={id || owner ? owner : session.me?.user?.id} onChange={change} disabled={busy || !canWrite} />;
}
