// The records that say whose they are, by the name of their address under /api. The owner is one of the
// accounts that can sign in, not the person or company that owns a property.

/** Saved through the shared record routes. */
export const OWNED_RECORDS = ['people', 'entities', 'properties', 'deals', 'companies', 'contacts', 'viewings', 'projects', 'tasks',
  'loans', 'insurance', 'compliance', 'tenancies', 'service-charges', 'goals', 'outreach-campaigns'];
/** Saved by their own screens. Their owner is changed on its own. */
export const OWNED_ELSEWHERE = ['recipes', 'tables'];

export const hasOwner = (path) => OWNED_RECORDS.includes(path) || OWNED_ELSEWHERE.includes(path);

/** May this account give a record to someone else? `access` is the server's, or the session's `me`. */
export const mayChangeOwner = (access) => Boolean(access?.manager || !access?.isOwner ? access?.canChangeOwner : access?.isOwner);

export const initialsOf = (name) => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

/** Who a record can be given to. Someone who can't sign in any more stays only where they already are. */
export function ownerChoices(accounts, current) {
  const list = accounts.filter((a) => !a.disabled || a.id === current).map((a) => ({ value: a.id, label: a.name }));
  return current && list.some((o) => o.value === current) ? list : [{ value: '', label: 'Nobody' }, ...list];
}
