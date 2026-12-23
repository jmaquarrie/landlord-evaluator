// Settings › Rules: what a small, medium and big fix usually costs, for a whole section or one item.
import { useState } from 'react';
import { Button, Card, Heading, Input } from '../../components/ui.jsx';
import { FIX_SIZES, startingCost, viewingChecklist } from '../../lib/viewing.js';
import { useStore } from '../../state/store.jsx';

export default function ViewingCosts() {
  const { settings, setSettings } = useStore();
  const list = viewingChecklist(settings);
  const saved = settings.viewingCosts || {};
  const [draft, setDraft] = useState(saved);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const sections = [...new Set(list.map((q) => q.section || 'Checks'))];

  const set = (group, key, size, text) => setDraft((d) => {
    const row = { ...d[group]?.[key] };
    const clean = text.replace(/[^0-9]/g, '').slice(0, 7);
    if (clean === '') delete row[size]; else row[size] = Number(clean);
    const rows = { ...d[group], [key]: row };
    if (!Object.keys(row).length) delete rows[key];
    return { ...d, [group]: rows };
  });
  const row = (group, key, label, start) => (
    <div key={group + key} className="grid grid-cols-3 items-center gap-2 py-1.5 sm:grid-cols-[minmax(0,1fr)_6rem_6rem_6rem]">
      <span className="col-span-3 text-sm sm:col-span-1">{label}</span>
      {FIX_SIZES.map((s) => (
        <Input key={s.value} size="sm" inputMode="numeric" className="w-full" aria-label={`${s.label} fix, ${label} (£)`}
          placeholder={start(s.value)} value={draft[group]?.[key]?.[s.value] ?? ''} onChange={(e) => set(group, key, s.value, e.target.value)} />
      ))}
    </div>
  );
  const hint = (n) => (n == null ? 'Not set' : String(n));

  return (
    <Card title="Viewing repair costs" info="Used to estimate the renovation cost on a viewing."
      actions={dirty && <Button variant="primary" onClick={() => setSettings({ viewingCosts: draft })}>Save costs</Button>}>
      <p className="text-sm text-muted">
        In pounds, for a small, medium or big fix. A cost for the whole section covers every item in it unless the item has its own.
        Grey figures are what is used if you leave a box empty: starting estimates, worked out for a 70 m² home. Enter 0 if something costs nothing.
      </p>
      <div className="sticky top-0 mt-3 grid grid-cols-3 gap-2 bg-surface py-1 text-xs font-medium text-muted sm:grid-cols-[minmax(0,1fr)_6rem_6rem_6rem]">
        <span className="hidden sm:block" />{FIX_SIZES.map((s) => <span key={s.value}>{s.value} {s.label}</span>)}
      </div>
      <div className="space-y-3">
        {sections.map((name) => (
          <section key={name} aria-label={name}>
            <Heading size="label">{name}</Heading>
            <div className="divide-y divide-line">
              {row('sections', name, `All of ${name}`, () => 'Not set')}
              {list.filter((q) => (q.section || 'Checks') === name).map((q) => row('items', q.key, q.label,
                (size) => hint(draft.sections?.[name]?.[size] ?? startingCost(q, size, { regionFactor: settings.regionFactor }))))}
            </div>
          </section>
        ))}
      </div>
    </Card>
  );
}
