// FreeAgent lines with no property, each with a suggestion the owner agrees to or changes. Saving changes
// NectarOS only (server/src/domain/lineProperty.js). Nothing is tied until Save is pressed.
import { useState } from 'react';
import { Button, Card, Picker, cx } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice } from '../components.jsx';
import { money } from '../fields.js';
import { dayMonth } from '../format.js';

const NONE = 'none';
const FIRST = 8;

export function UntiedLines({ entityId, onSaved }) {
  const list = useLoad(() => api.get('/api/freeagent/lines/untied', { entity_id: entityId }), `untied-${entityId || 'all'}`);
  const [picks, setPicks] = useState({}); // line id -> property id, 'none', or '' to leave it
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const lines = list.data?.lines || [];
  if (!lines.length) return list.error ? <ErrorNotice error={list.error} onRetry={list.reload} /> : null;
  const shown = all ? lines : lines.slice(0, FIRST);
  const pickOf = (l) => picks[l.id] ?? l.suggestion ?? '';
  const ready = shown.filter((l) => pickOf(l));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const groups = new Map();
      for (const l of ready) groups.set(pickOf(l), [...(groups.get(pickOf(l)) || []), l.id]);
      for (const [to, ids] of groups) await api.put('/api/freeagent/lines/property', { ids, property_id: to === NONE ? null : to });
      onSaved?.();
    } catch (e) { setError(e); } finally {
      await list.reload();
      setBusy(false);
    }
  };
  return (
    <Card title="Which property are these for?" subtitle={`${list.data.total} line${list.data.total === 1 ? '' : 's'} with no property`}
      info="FreeAgent has no property on these, so no property’s profit counts them. Check each suggestion, then save. NectarOS remembers your choice for the same payee. FreeAgent is not changed."
      actions={<Button size="sm" variant="primary" disabled={busy || !ready.length} onClick={save}>{busy ? 'Saving…' : `Save ${ready.length}`}</Button>}>
      <ErrorNotice error={error} />
      <ul className="divide-y divide-line">
        {shown.map((l) => (
          <li key={l.id} className="grid gap-x-3 gap-y-1.5 py-2 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)] sm:items-center">
            <div className="flex min-w-0 items-start gap-3">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-ink">{l.description || l.category}</span>
                <span className="block text-2xs text-muted">{[dayMonth(l.date), l.category].filter(Boolean).join(' · ')}</span>
              </span>
              <span className={cx('shrink-0 tabular-nums', l.amount > 0 && 'text-brand')}>{money(l.amount)}</span>
            </div>
            <div className="min-w-0">
              <Picker className="w-full" aria-label={`Property for ${l.description || l.category}`} value={pickOf(l)} onChange={(e) => setPicks((now) => ({ ...now, [l.id]: e.target.value }))}>
                <option value="">Leave for now</option>
                {l.properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                <option value={NONE}>Not for one property</option>
              </Picker>
              {l.why && pickOf(l) === l.suggestion && <span className="mt-0.5 block text-2xs text-muted">{l.why}</span>}
            </div>
          </li>
        ))}
      </ul>
      {lines.length > shown.length && <Button size="sm" className="mt-2" onClick={() => setAll(true)}>Show {lines.length - shown.length} more</Button>}
    </Card>
  );
}
