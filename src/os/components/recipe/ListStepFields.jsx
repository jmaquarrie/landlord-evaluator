// The settings for steps that work through a list, look online, fill in a table by hand, or ask you to choose.
import { useState } from 'react';
import { Button, IconButton, Select, TextInput, Toggle } from '../../../components/ui.jsx';
import { COLUMN_TYPES, MAX_COLUMNS } from '../../../lib/dataTables.js';
import { stepName } from '../../../lib/recipeDetails.js';
import { canonicalType } from '../../../lib/recipeTypes.js';
import DetailField from '../DetailField.jsx';

export const LIST_STEPS = ['research.web', 'for_each', 'wait.all', 'ask.choice', 'table.write'];
const kind = (s) => canonicalType(s.type);

/** The lists a step can work through or offer as choices: questions that ask for people, searches and earlier lists. */
const listsFrom = (earlier, inputs) => [
  ...inputs.filter((i) => i.type === 'contacts').map((i) => ({ value: `{{inputs.${i.key}}}`, label: `Everyone in “${i.label || i.key}”` })),
  ...earlier.filter((s) => ['research.find', 'research.web'].includes(kind(s))).map((s) => ({ value: `{{steps.${s.id}.output.items}}`, label: `Everyone found by “${stepName(s)}”` })),
  ...earlier.filter((s) => ['for_each', 'wait.all'].includes(kind(s))).map((s) => ({ value: `{{steps.${s.id}.output.items}}`, label: `Everyone in “${stepName(s)}”` })),
];
const withOther = (options, value) => (value && !options.some((o) => o.value === value) ? [...options, { value, label: 'Set another way' }] : options);

function ForEach({ cfg, setAll, setCfg, earlier, steps, inputs, tables, step }) {
  const table = '__table__';
  const lists = listsFrom(earlier, inputs).filter((l) => !/Everyone in “/.test(l.label) || l.value.startsWith('{{inputs.'));
  const value = cfg.table ? `${table}${cfg.table}` : cfg.items || '';
  const pick = (v) => setAll(({ items: _items, table: _table, ...c }) => (v.startsWith(table) ? { ...c, table: v.slice(table.length) } : { ...c, items: v }));
  return (
    <>
      <Select label="Which list?" value={value} onChange={pick} hint={lists.length ? undefined : 'To choose people each time you run it, add a question that asks for several contacts.'}
        options={withOther([{ value: '', label: 'Choose a list' }, ...lists, ...tables.map((t) => ({ value: `${table}${t.name}`, label: `Every row in the table “${t.name}”` }))], value)} />
      <Select label="First step for each person" value={cfg.start || ''} onChange={(v) => setCfg('start', v)} hint="Add steps straight after this one and they are done for each person."
        options={[{ value: '', label: 'Choose a step' }, ...steps.filter((s) => s.id !== step.id && !['for_each', 'wait.all'].includes(kind(s))).map((s) => ({ value: s.id, label: stepName(s) }))]} />
      <Toggle label="Wait for everyone before carrying on" info="Turn this off to carry on at once. Add “Wait for everyone” later to bring them back together." checked={cfg.waitForAll !== false} onChange={(v) => setCfg('waitForAll', v)} />
    </>
  );
}

function WaitAll({ cfg, setCfg, earlier }) {
  return (
    <>
      <Select label="Wait for whom?" value={cfg.for || ''} onChange={(v) => setCfg('for', v)}
        options={[{ value: '', label: 'Choose a list' }, ...earlier.filter((s) => kind(s) === 'for_each').map((s) => ({ value: s.id, label: `Everyone in “${stepName(s)}”` }))]} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Until they have all" value={cfg.until || 'finished'} onChange={(v) => setCfg('until', v)} options={[{ value: 'replied', label: 'Replied' }, { value: 'finished', label: 'Finished their steps' }]} />
        <TextInput label="Carry on anyway after, in days" type="number" min="1" value={cfg.timeoutDays ?? ''} onChange={(v) => setCfg('timeoutDays', v === '' ? '' : Number(v))} />
      </div>
      <p className="text-xs text-muted">Anyone who hasn’t answered by then keeps their own steps going, and the recipe carries on without them.</p>
    </>
  );
}

function AskChoice({ cfg, setAll, setCfg, earlier, inputs }) {
  const written = Array.isArray(cfg.options);
  const lists = listsFrom(earlier, inputs);
  const value = written ? 'written' : cfg.options || '';
  return (
    <>
      <DetailField label="What should it ask you?" value={cfg.title || ''} onChange={(v) => setCfg('title', v)} placeholder="Who won the job?" />
      <DetailField label="What do you need to know to decide?" rows={3} value={cfg.summary || ''} onChange={(v) => setCfg('summary', v)} />
      <Select label="What do you choose from?" value={value} onChange={(v) => setAll((c) => ({ ...c, options: v === 'written' ? [''] : v, ...(v ? {} : { allowText: true }) }))}
        options={withOther([{ value: '', label: 'Nothing, I type an answer' }, ...lists, { value: 'written', label: 'Choices I write here' }], value)} />
      {written && <DetailField label="The choices, one on each line" rows={4} value={cfg.options.join('\n')} onChange={(v) => setCfg('options', v.split('\n'))} />}
      {value !== '' && <Toggle label="Let me type an answer instead" checked={cfg.allowText === true} onChange={(v) => setCfg('allowText', v)} />}
      <TextInput className="sm:w-48" label="Remind me every, in days" type="number" min="0" hint="0 for never" value={cfg.remindEveryDays ?? 7} onChange={(v) => setCfg('remindEveryDays', v === '' ? '' : Number(v))} />
    </>
  );
}

/** A table row written by hand: a column and what goes in it. The table is made the first time. */
function TableWrite({ cfg, setAll, setCfg, tables }) {
  const known = tables.find((t) => t.name.toLowerCase() === String(cfg.table || '').trim().toLowerCase());
  const typeOf = (label) => (cfg.columns || []).find((c) => c.label === label)?.type || known?.columns.find((c) => c.label === label)?.type || 'text';
  const [lines, setLines] = useState(() => { const list = Object.entries(cfg.row || {}).map(([label, value]) => ({ label, value: String(value ?? ''), type: typeOf(label) })); return list.length ? list : [{ label: '', value: '', type: 'text' }]; });
  const change = (next) => {
    setLines(next);
    const named = next.filter((l) => l.label.trim());
    setAll((c) => ({ ...c, row: Object.fromEntries(named.map((l) => [l.label.trim(), l.value])), columns: named.map((l) => ({ label: l.label.trim(), type: l.type })), ...(named.some((l) => l.label.trim() === c.key) ? {} : { key: '' }) }));
  };
  const patch = (i, p) => change(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));
  return (
    <>
      <TextInput label="Name of the table" value={cfg.table || ''} onChange={(v) => setCfg('table', v)} hint={known ? 'Adds to the table you have.' : cfg.table ? 'Made the first time this runs.' : undefined} placeholder="Rewire quotes" />
      <div className="space-y-2.5" role="group" aria-label="Columns">
        {lines.map((l, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-line bg-paper/40 p-2.5">
            <div className="flex items-end gap-2">
              <TextInput className="min-w-0 flex-1" label="Column" value={l.label} onChange={(label) => patch(i, { label })} placeholder="Status" />
              <Select className="w-32" label="Holds" value={l.type} onChange={(type) => patch(i, { type })} options={COLUMN_TYPES} />
              <IconButton icon="close" label={`Remove ${l.label || 'column'}`} disabled={lines.length === 1} onClick={() => change(lines.filter((_, j) => j !== i))} />
            </div>
            <DetailField label="What goes in it" value={l.value} onChange={(value) => patch(i, { value })} />
          </div>
        ))}
        <Button size="sm" disabled={lines.length >= MAX_COLUMNS} onClick={() => change([...lines, { label: '', value: '', type: 'text' }])}>Add column</Button>
      </div>
      <Select label="Which column tells one row from another?" value={cfg.key || ''} onChange={(v) => setCfg('key', v)} hint="A later step with the same value in it updates that row."
        options={[{ value: '', label: 'None, always add a new row' }, ...Object.keys(cfg.row || {}).map((k) => ({ value: k, label: k }))]} />
    </>
  );
}

function FindOnline({ cfg, setCfg }) {
  const number = (key) => (v) => setCfg(key, v === '' ? '' : Number(v));
  return (
    <>
      <DetailField label="Who are you looking for?" value={cfg.what || ''} onChange={(v) => setCfg('what', v)} placeholder="electrician for a full house rewire" hint="Your research agent looks online. It can take a few minutes, and needs web search or a browser." />
      <div className="grid gap-3 sm:grid-cols-3">
        <DetailField label="Near this postcode" value={cfg.near || ''} onChange={(v) => setCfg('near', v)} placeholder="LS1 1AA" />
        <TextInput label="Within, in miles" type="number" min="1" value={cfg.withinMiles ?? ''} onChange={number('withinMiles')} />
        <TextInput label="How many?" type="number" min="1" max="20" value={cfg.count ?? 5} onChange={number('count')} />
      </div>
      <Toggle label="Save them to my contacts" checked={cfg.saveAsContacts === true} onChange={(v) => setCfg('saveAsContacts', v)} />
      <Toggle label="Only ones with an email address" checked={cfg.needEmail !== false} onChange={(v) => setCfg('needEmail', v)} />
    </>
  );
}

export default function ListStepFields({ type, ...rest }) {
  if (type === 'research.web') return <FindOnline {...rest} />;
  if (type === 'for_each') return <ForEach {...rest} />;
  if (type === 'wait.all') return <WaitAll {...rest} />;
  if (type === 'ask.choice') return <AskChoice {...rest} />;
  return <TableWrite {...rest} />;
}
