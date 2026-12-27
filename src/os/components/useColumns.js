// Which columns a list or table shows, and their order, kept with your account (F-447).
import { useSession } from '../session.jsx';

export function useColumns(id, all, standard) {
  const session = useSession();
  const saved = session.preferences?.listColumns?.[id];
  const keys = (saved || standard).filter((k) => all.some((c) => c.key === k));
  const save = (next) => {
    const { [id]: _, ...rest } = session.preferences?.listColumns || {};
    return session.updatePreferences({ listColumns: next ? { ...rest, [id]: next } : rest });
  };
  return { keys, columns: keys.map((k) => all.find((c) => c.key === k)), save };
}
