// Put several records into one recipe at once. Opened from the recipe builder, the recipe list, a record's
// Actions menu, or rows ticked in a list. Every record gets its own run with its own approvals.
import { useMemo, useState } from 'react';
import { Button, Input, Modal, Notice, Select, Tag, TextInput } from '../../components/ui.jsx';
import { activityTypes } from '../../lib/activityTypes.js';
import { recordOptionLabel } from '../../lib/recordLabel.js';
import { toggleSelection } from '../../lib/selection.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';

const MAX = 100;
const SHOWN = 200;
const plural = { company: 'companies', property: 'properties', compliance: 'certificates', tenancy: 'tenancies', person: 'people', entity: 'entities', insurance: 'insurance policies', ledger: 'ledger lines', feedback: 'feedback', 'contact-activity': 'contact activities' };
const namesOf = (type) => plural[type] || `${type.replaceAll('-', ' ')}s`;
const count = (n, type) => `${n} ${n === 1 ? type.replaceAll('-', ' ') : namesOf(type)}`;
const TYPES = Object.keys(activityTypes).map((value) => ({ value, label: namesOf(value).replace(/^./, (c) => c.toUpperCase()) }));
const STATUS = {
  ready: ['Ready', 'info'], started: ['Started', 'success'], running: ['Already in this recipe', 'neutral'],
  missing: ['Details missing', 'warning'], gone: ['No longer there', 'neutral'], failed: ['Not started', 'danger'],
};

/**
 * @param {{ id: string, name: string, attached_record_type?: string }} [props.recipe] fixed when opened from a recipe
 * @param {string} [props.recordType] fixed when opened from a record or a list
 * @param {string[]} [props.recordIds] ticked to begin with
 */
export default function EnrolRecords({ recipe, recordType, recordIds = [], onClose, onDone }) {
  const [recipeId, setRecipeId] = useState(recipe?.id || '');
  const [type, setType] = useState(recordType || recipe?.attached_record_type || 'contact');
  const [chosen, setChosen] = useState(() => new Set(recordIds.length ? recordIds : recipe?.attached_record_ids || []));
  const [anchor, setAnchor] = useState(null);
  const [search, setSearch] = useState('');
  const [answers, setAnswers] = useState({});
  const [checked, setChecked] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const recipes = useLoad(() => (recipe ? Promise.resolve([]) : api.get('/api/recipes')), 'enrol-recipes');
  const list = useLoad(() => api.get(`/api/${type === 'email' ? 'email' : activityTypes[type]}`, { limit: 1000 }), `enrol:${type}`);
  const rows = useMemo(() => (Array.isArray(list.data) ? list.data : list.data?.rows || []).map((r) => ({ id: r.id, name: String(recordOptionLabel(type, r) || r.id) })), [list.data, type]);
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = rows.filter((r) => words.every((w) => r.name.toLowerCase().includes(w)));
  const shown = matches.slice(0, SHOWN);
  const usable = (recipes.data || []).filter((r) => r.enabled && !r.is_one_shot && !r.is_example && !r.agent_key_id);
  const done = checked?.started !== undefined;

  const send = async (check) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post(`/api/recipes/${encodeURIComponent(recipeId)}/enrol`, { record_type: type, record_ids: [...chosen], inputs: answers, check });
      setChecked(res);
      if (!check) onDone?.(res);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const tick = (id, shift) => { setChosen((now) => toggleSelection(now, shown.map((r) => r.id), id, { shift, anchor })); setAnchor(id); };

  return (
    <Modal open wide title={recipe ? `Run for several · ${recipe.name}` : 'Enrol in a recipe'} onClose={onClose}
      footer={done ? <Button variant="primary" onClick={onClose}>Close</Button> : <>
        <Button onClick={checked ? () => setChecked(null) : onClose} disabled={busy}>{checked ? 'Back' : 'Cancel'}</Button>
        {checked && checked.ask.length > 0 && <Button onClick={() => send(true)} disabled={busy}>Check again</Button>}
        {checked
          ? <Button variant="primary" onClick={() => send(false)} disabled={busy || !checked.ready}>{busy ? 'Starting…' : `Start ${checked.ready}`}</Button>
          : <Button variant="primary" onClick={() => send(true)} disabled={busy || !recipeId || !chosen.size || chosen.size > MAX}>{busy ? 'Checking…' : 'Next'}</Button>}
      </>}>
      <div className="space-y-3 sm:space-y-4">
        <ErrorNotice error={error || recipes.error || list.error} />
        {checked ? <>
          <Notice tone={done && checked.started ? 'success' : 'neutral'}>
            {done ? `${count(checked.started, type)} started. Each has its own run in Recipes › All runs.`
              : `${count(checked.ready, type)} ready to start.${(checked.recipe?.contacts) ? ' Messages wait for your approval, one for each record.' : ''}`}
          </Notice>
          {!done && checked.ask.map((q) => (
            <TextInput key={q.key} label={`${q.label} (for all that need it)`} type={['number', 'date', 'url', 'email'].includes(q.type) ? q.type : 'text'}
              value={answers[q.key] ?? ''} onChange={(v) => setAnswers((a) => ({ ...a, [q.key]: v }))} />
          ))}
          <ul className="panel-inset max-h-96 divide-y divide-line overflow-y-auto">
            {checked.records.map((r) => {
              const [label, tone] = STATUS[r.status] || STATUS.failed;
              return (
                <li key={r.id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <div className="break-words">{r.run_id ? <a className="text-ink hover:underline" href={`#/recipes/runs/${r.run_id}`}>{r.name}</a> : r.name}</div>
                    {r.reason && <div className="text-xs text-muted">{r.reason}</div>}
                  </div>
                  <Tag tone={tone}>{label}</Tag>
                </li>
              );
            })}
          </ul>
        </> : <>
          <div className="grid gap-3 sm:grid-cols-2">
            {!recipe && <Select label="Recipe" value={recipeId} onChange={setRecipeId}
              options={[{ value: '', label: recipes.loading ? 'Loading…' : usable.length ? 'Choose a recipe' : 'No recipes are turned on' }, ...usable.map((r) => ({ value: r.id, label: r.name }))]} />}
            {!recordType && <Select label="Kind of record" value={type} onChange={(v) => { setType(v); setChosen(new Set()); setSearch(''); }} options={TYPES} />}
          </div>
          <Input type="search" aria-label="Find records" placeholder={`Find ${namesOf(type)}`} value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="flex flex-wrap items-center gap-2">
            <span role="status" className="mr-auto text-xs text-muted">{count(chosen.size, type)} chosen{chosen.size > MAX ? `. Start up to ${MAX} at a time.` : ''}</span>
            {shown.length > 0 && <Button onClick={() => setChosen((now) => new Set([...now, ...shown.map((r) => r.id)].slice(0, MAX)))}>Select all shown</Button>}
            {chosen.size > 0 && <Button onClick={() => setChosen(new Set())}>Clear</Button>}
          </div>
          {list.loading ? <Loading /> : (
            <ul className="panel-inset max-h-80 divide-y divide-line overflow-y-auto">
              {shown.map((r) => (
                <li key={r.id}>
                  <label className="flex cursor-pointer items-start gap-2.5 px-3 py-2 text-sm hover:bg-paper">
                    <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-brand" checked={chosen.has(r.id)} onChange={(e) => tick(r.id, e.nativeEvent.shiftKey)} />
                    <span className="min-w-0 break-words">{r.name}</span>
                  </label>
                </li>
              ))}
              {!shown.length && <li className="px-3 py-4 text-sm text-muted">Nothing matches.</li>}
            </ul>
          )}
          {matches.length > SHOWN && <p className="text-xs text-muted">Showing the first {SHOWN} of {matches.length}. Type a name to find others.</p>}
        </>}
      </div>
    </Modal>
  );
}
