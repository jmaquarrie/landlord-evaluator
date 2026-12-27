// "Enrol in a one-shot" from anywhere: search your recipes and the Marketplace, see what one would do, then use
// it for this record, or start an empty one (F-561). chooseOneShot() opens it from anywhere.
import { useEffect, useMemo, useState } from 'react';
import { Button, Heading, Input, Modal, Segmented, Tag } from '../../components/ui.jsx';
import { eventType } from '../../lib/recipeStarts.js';
import { canonicalType, summariseStep } from '../../lib/recipeSteps.js';
import { chooserRows } from '../../lib/oneShotChoices.js';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';

let open = null;
const newAddress = (target, from) => `/recipes/new?once=${encodeURIComponent(target?.type || 'new')}${target?.id ? `&target=${encodeURIComponent(target.id)}` : ''}${from ? `&from=${encodeURIComponent(from)}` : ''}`;

/** @param {{ type: string, id: string, name?: string, record?: object, inputs?: object }} [target] the record it is for */
export function chooseOneShot(target = null) {
  if (open) open({ target });
  else navigate(newAddress(target));
}

const starts = { event: 'when something happens', schedule: 'on a schedule', relativeDate: 'before a date', inboundCall: 'when a call comes in', inboundEmail: 'when an email comes in' };
const asks = (steps) => steps.some((s) => s.type === 'approval.ask');
const contacts = (steps) => steps.some((s) => ['email.send', 'sms.send', 'call.place'].includes(canonicalType(s.type)));

function Chooser({ target, onClose }) {
  const [search, setSearch] = useState('');
  const [where, setWhere] = useState('all');
  const [seen, setSeen] = useState(null);
  const mine = useLoad(() => api.get('/api/recipes'), 'one-shot-mine');
  const market = useLoad(() => api.get('/api/recipes/marketplace'), 'one-shot-market');
  const [running, setRunning] = useState(null);
  const rows = useMemo(() => chooserRows({ mine: mine.data, market: market.data, search, where, type: target?.type }), [mine.data, market.data, search, where, target]);
  const loading = (mine.loading && !mine.data) || (market.loading && !market.data);

  const use = (row) => {
    if (row.from === 'market') { onClose(); navigate(newAddress(target, row.key)); return; }
    setRunning(row);
  };
  if (running) return <RunRecipe recipeId={running.key} target={target} onClose={onClose} />;

  if (seen) {
    const extra = seen.steps.length - 30;
    return (
      <Modal open wide title={seen.name} onClose={onClose}
        footer={<><Button onClick={() => setSeen(null)}>Back</Button><Button variant="primary" onClick={() => use(seen)}>Use this</Button></>}>
        <div className="space-y-3 text-sm sm:space-y-4">
          <p>{seen.about}</p>
          {seen.setup && <p className="text-muted">{seen.setup}</p>}
          <div>
            <Heading size="label">What would happen{target?.name ? ` for ${target.name}` : ''}</Heading>
            <ol className="mt-1.5 space-y-1.5">
              {seen.steps.slice(0, 30).map((s, i) => (
                <li key={s.id || i} className="panel-inset flex items-start gap-2.5 px-3 py-2">
                  <span className="chip shrink-0 tabular-nums">{i + 1}</span>
                  <div className="min-w-0">
                    <div className="font-semibold">{s.name || s.label || s.type}</div>
                    <div className="break-words text-xs text-muted">{summariseStep(s, seen.steps, { inputs: seen.inputs, recordType: target?.type, name: target?.name })}</div>
                  </div>
                </li>
              ))}
            </ol>
            {extra > 0 && <p className="mt-1.5 text-xs text-muted">And {extra} more steps.</p>}
          </div>
          <p className="text-xs text-muted">
            Nothing starts yet. {contacts(seen.steps) ? (asks(seen.steps) ? 'It stops for your approval where a step says so. ' : 'It sends messages or makes calls, so check each one first. ') : 'It doesn’t contact anyone. '}
            Next you check the details and can try it with nothing sent.
          </p>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open wide title={target?.name ? `Enrol in a one-shot · ${target.name}` : 'New one-shot'} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => { onClose(); navigate(newAddress(target)); }}>Create new</Button></>}>
      <div className="space-y-3 sm:space-y-4">
        <ErrorNotice error={mine.error || market.error} />
        <div className="flex flex-wrap items-center gap-2">
          <Input type="search" aria-label="Find a recipe" placeholder="Find a recipe" value={search} onChange={(e) => setSearch(e.target.value)} className="min-w-0 flex-1" />
          <Segmented size="sm" label="Where to look" value={where} onChange={setWhere} options={[{ value: 'all', label: 'All' }, { value: 'mine', label: 'Mine' }, { value: 'market', label: 'Marketplace' }]} />
        </div>
        {loading ? <Loading /> : (
          <ul className="panel-inset divide-y divide-line">
            {rows.map((r) => (
              <li key={`${r.from}:${r.key}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 sm:flex-nowrap">
                <div className="min-w-0 basis-full sm:basis-auto sm:flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">{r.name} {r.from === 'mine' && <Tag tone="accent">Mine</Tag>}</div>
                  <p className="line-clamp-2 text-xs text-muted">{r.about}{starts[r.trigger?.kind] && r.from === 'market' ? ` Usually starts ${(eventType(r.trigger.event)?.label || '').toLowerCase() || starts[r.trigger.kind]}; here it runs once.` : ''}</p>
                </div>
                <Button size="sm" aria-label={`Preview ${r.name}`} onClick={() => setSeen(r)}>Preview</Button>
                <Button size="sm" aria-label={`Use ${r.name}`} onClick={() => use(r)}>Use</Button>
              </li>
            ))}
            {!rows.length && <li className="px-3 py-4 text-sm text-muted">Nothing matches. Try another word, or create a new one.</li>}
          </ul>
        )}
      </div>
    </Modal>
  );
}

/** The usual Run window, which fills in the record's details and offers a dry run. */
function RunRecipe({ recipeId, target, onClose }) {
  const [Run, setRun] = useState(null);
  useEffect(() => { import('../pages/RecipesPage.jsx').then((m) => setRun(() => m.StartRunModal)); }, []);
  if (!Run) return null;
  return <Run recipeId={recipeId} record={target?.record} recordType={target?.type || null} initialInputs={{ ...(target?.inputs || {}), ...(target?.id ? { recordType: target.type, recordId: target.id } : {}) }} onClose={onClose} />;
}

/** Sits once at the top of the app. */
export function OneShotHost() {
  const [asked, setAsked] = useState(null);
  useEffect(() => { open = setAsked; return () => { open = null; }; }, []);
  return asked ? <Chooser key={asked.target?.id || 'new'} target={asked.target} onClose={() => setAsked(null)} /> : null;
}
