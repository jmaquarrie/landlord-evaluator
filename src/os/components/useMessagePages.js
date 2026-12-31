import { useState } from 'react';
import { api, useLoad } from '../api.js';

// Fetch one extra row to know when to hide Show more, without a separate count.
export default function useMessagePages(path, query) {
  const key = path + JSON.stringify(query);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const page = (offset) => path ? api.get(path, { ...query, offset, limit: 11 }) : [];
  const fetchPage = async (offset) => {
    const data = await page(offset);
    return { rows: data.slice(0, 10), more: data.length > 10 };
  };
  const load = useLoad(() => fetchPage(0), key);
  const rows = load.data?.rows || [];
  const more = load.data?.more;
  const next = async () => {
    if (busy || !more) return;
    setBusy(true);
    setFailure(null);
    try {
      const extra = await fetchPage(rows.length);
      load.setData((current) => {
        if (current !== load.data) return current;
        return { ...extra, rows: [...rows, ...extra.rows] };
      });
    } catch (error) { setFailure({ key, error }); }
    finally { setBusy(false); }
  };
  return { ...load, data: rows, more, next, busy, error: load.error || (failure?.key === key && failure.error) };
}
