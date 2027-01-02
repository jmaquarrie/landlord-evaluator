import { createContext, useContext, useMemo, useState } from 'react';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice } from '../components.jsx';
import { IconButton } from '../../components/ui.jsx';
import { normalizePhone } from '../../lib/phoneNumber.js';
const Context = createContext(null);
export const useImportant = () => useContext(Context);
export function ImportantContacts({ children }) {
  const session = useSession();
  const allowed = session.status === 'ready' && session.canOpen('contacts');
  const load = useLoad(() => (allowed ? api.get('/api/contacts', { fields: 'summary', limit: 5000 }) : Promise.resolve([])), 'channel-contacts-' + allowed, {
    topics: ['contacts'],
  });
  const [error, fail] = useState('');
  const value = useMemo(() => {
    const ids = new Map(),
      phones = new Map();
    for (const c of load.data || []) {
      ids.set(c.id, c);
      const n = normalizePhone(c.phone);
      if (n) phones.set(n, phones.has(n) ? null : c);
    }
    const find = (r) =>
      ids.get(r?.known_contact?.id || r?.contact_id || r?.matched_contact_id) ||
      phones.get(
        normalizePhone(r?.thread_phone || r?.contact_phone || r?.phone || (r?.direction === 'outbound' ? r.to_number : r?.from_number)),
      );
    const rank = (r) => Number(!!find(r)?.important);
    return {
      find,
      order: (rows) => [...rows].sort((a, b) => rank(b) - rank(a)),
      highlight: (r) => (rank(r) ? '!bg-amber-400/15' : ''),
      toggle: async (c) => {
        fail('');
        try {
          await api.patch('/api/contacts/' + c.id, { important: !c.important });
          load.reload();
        } catch (e) {
          fail(e);
        }
      },
    };
  }, [load.data, load.reload]);
  return (
    <Context.Provider value={value}>
      <ErrorNotice error={error} />
      {children}
    </Context.Provider>
  );
}
export function ContactStar({ row }) {
  const ctx = useImportant(),
    c = ctx?.find(row);
  const session = useSession();
  if (!c || !session.can('contacts')) return null;
  return (
    <IconButton
      icon="star"
      className={c.important ? 'text-amber-500 [&_svg]:fill-current' : ''}
      label={c.important ? 'Remove important flag' : 'Mark contact important'}
      onClick={() => ctx.toggle(c)}
    />
  );
}
