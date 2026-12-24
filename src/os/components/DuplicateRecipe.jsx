// Copies a recipe or one-shot: one copy for each record picked, with the same steps (F-431).
// The record it last ran for comes first, and is already ticked when you start from a run (F-460).
import { useState } from 'react';
import { Button, Input, Modal, Notice, Select, Tag } from '../../components/ui.jsx';
import { activityTypes } from '../../lib/activityTypes.js';
import { cloneRecipe, startsByHand, stepsNaming } from '../duplicateRecipe.js';
import { recordOptionLabel } from '../../lib/recordLabel.js';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';

const pathOf = (type) => `/api/${type === 'email' ? 'email' : activityTypes[type]}`;
const SHOWN = 200;
const nameOf = (type) => type[0].toUpperCase() + type.slice(1).replaceAll('-', ' ');

export default function DuplicateRecipe({ recipe: given, recipeId, run = null, onClose, onDone }) {
  const load = useLoad(() => (given ? Promise.resolve(given) : api.get(`/api/recipes/${recipeId}`)), `duplicate:${given?.id || recipeId}`);
  const recipe = given || load.data;
  const ran = run?.record_id && activityTypes[run.record_type] ? { type: run.record_type, id: run.record_id } : null;
  const last = ran || (recipe?.attached_record_id && activityTypes[recipe.attached_record_type] ? { type: recipe.attached_record_type, id: recipe.attached_record_id } : null);
  const from = last?.type || null;
  const [picked, setPicked] = useState(null); // the type, once changed here
  const type = picked ?? from ?? (recipe?.is_one_shot ? 'contact' : '');
  const [chosen, setChosen] = useState(ran ? [ran.id] : []);
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const records = useLoad(() => (type ? api.get(pathOf(type), { limit: 5000 }) : Promise.resolve([])), `attach-records:${type || 'none'}`);
  const oldRecord = useLoad(() => (last ? api.get(`${pathOf(last.type)}/${last.id}`).catch(() => null) : Promise.resolve(null)), `duplicate-from:${last?.type}:${last?.id}`);

  const isLast = (r) => type === from && r.id === last?.id;
  const others = Array.isArray(records.data) ? records.data : [];
  const previous = type === from ? others.find(isLast) || oldRecord.data?.email || oldRecord.data : null;
  const rows = [...(previous?.id ? [previous] : []), ...others.filter((r) => !isLast(r))
    .sort((a, b) => recordOptionLabel(type, a).localeCompare(recordOptionLabel(type, b)))];
  const word = find.trim().toLowerCase();
  const shown = rows.filter((r) => !word || recordOptionLabel(type, r).toLowerCase().includes(word));
  const fixed = recipe && oldRecord.data && (type !== from || chosen.some((id) => id !== last.id)) ? stepsNaming(recipe, oldRecord.data) : [];
  const toggle = (id) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  const make = async () => {
    setBusy(true);
    setError(null);
    const left = [...chosen];
    const made = [];
    try {
      if (!type) made.push(await cloneRecipe(recipe, { name: `${recipe.name} (copy)`, type: null, id: null }));
      while (left.length) {
        const row = rows.find((r) => r.id === left[0]);
        made.push(await cloneRecipe(recipe, { name: isLast(row) ? `${recipe.name} (copy)` : `${recipe.name} · ${recordOptionLabel(type, row).split(' · ')[0]}`.slice(0, 200), type, id: left[0] }));
        left.shift();
      }
      onClose();
      if (made.length === 1) navigate(`/recipes/${made[0].id}`);
      else { onDone?.(); navigate(recipe.is_one_shot ? '/recipes/one-shots' : '/recipes'); }
    } catch (e) {
      setChosen(left); // the ones already made are not made twice
      if (made.length) onDone?.();
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title={recipe ? `Duplicate ${recipe.name}` : 'Duplicate'} onClose={onClose} footer={
      <>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" disabled={busy || !recipe || (!!type && !chosen.length)} onClick={make}>{busy ? 'Copying…' : chosen.length > 1 ? `Make ${chosen.length} copies` : 'Make copy'}</Button>
      </>
    }>
      <div className="space-y-4">
        <ErrorNotice error={error || load.error || records.error} />
        {!recipe ? !load.error && <Loading /> : (
          <>
            <p className="text-sm text-muted">Each record you pick gets its own copy with the same steps. {startsByHand(recipe) ? 'Nothing runs until you press Run.' : 'Copies start switched off, because this recipe runs by itself.'}</p>
            <Select label="Record type" value={type} onChange={(v) => { setPicked(v); setChosen([]); setFind(''); }}
              options={[...(recipe.is_one_shot ? [] : [{ value: '', label: 'No record' }]), ...Object.keys(activityTypes).map((value) => ({ value, label: nameOf(value) }))]} />
            {from && type && type !== from && <Notice tone="warning">The steps were written for a {nameOf(from).toLowerCase()}. Check what they fill in before you run the copy.</Notice>}
            {type && (
              <div className="space-y-2">
                <Input type="search" className="w-full" aria-label="Find a record" placeholder="Find a record" value={find} onChange={(e) => setFind(e.target.value)} />
                <div className="panel-inset max-h-64 overflow-y-auto p-1.5">
                  {records.loading ? <Loading /> : shown.length === 0 ? <p className="p-2 text-sm text-muted">Nothing matches.</p> : shown.slice(0, SHOWN).map((r) => (
                    <label key={r.id} className="flex min-h-[40px] cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-paper">
                      <input type="checkbox" className="accent-brand" checked={chosen.includes(r.id)} onChange={() => toggle(r.id)} />
                      <span className="min-w-0 break-words text-ink">{recordOptionLabel(type, r)}</span>
                      {isLast(r) && <Tag>{ran ? 'Last run' : 'Current'}</Tag>}
                    </label>
                  ))}
                  {shown.length > SHOWN && <p className="p-2 text-xs text-muted">Showing {SHOWN} of {shown.length}. Type a name to find the rest.</p>}
                </div>
              </div>
            )}
            {fixed.length > 0 && <Notice tone="warning">{fixed.join(', ')} {fixed.length === 1 ? 'has' : 'have'} the old record’s details typed in. Change {fixed.length === 1 ? 'it' : 'them'} in the copy, or it contacts the same person.</Notice>}
          </>
        )}
      </div>
    </Modal>
  );
}
