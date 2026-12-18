import { useState } from 'react';
import { useStore } from '../../state/store.jsx';
import { money } from '../fields.js';
import { Button, Modal, Select, TextInput } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { RefurbHistoryCard } from './ReviewPage.jsx';
import { EntityChip, ErrorNotice, Loading, PageHeader, RequireServer, SectionEmpty } from '../components.jsx';
import { dayMonth, daysUntil, todayIso } from '../format.js';

export default function ProjectsPage() {
  return (
    <RequireServer title="Projects">
      <Projects />
    </RequireServer>
  );
}

/** Progress summary for a project from its tasks. */
export function projectProgress(tasks) {
  const total = tasks.length;
  const done = tasks.filter((t) => t.done_at).length;
  const open = tasks.filter((t) => !t.done_at).sort((a, b) => (a.due_on || '9').localeCompare(b.due_on || '9'));
  const next = open.find(t=>!(t.depends_on||[]).some(id=>open.some(d=>d.id===id))) || open[0] || null;
  const late = open.filter((t) => t.due_on && daysUntil(t.due_on) < 0);
  const behind = late.length ? Math.max(...late.map((t) => -daysUntil(t.due_on))) : 0;
  return { total, done, next, late: late.length, behind, stage: next?.stage ?? (total ? 'Complete' : '—') };
}

function Projects() {
  const session = useSession();
  const filter = { ...entityFilter(session), property_id: session.property?.id };
  const data = useLoad(async () => {
    const [projects, tasks] = await Promise.all([api.get('/api/projects', filter), api.get('/api/tasks', { limit: 5000 })]);
    return { projects, tasks };
  }, JSON.stringify(filter));
  const [adding, setAdding] = useState(false);
  const [type, setType] = useState('');
  const templates = useLoad(() => api.get('/api/config/templates', { kind: 'project', all: 'true' }), 'tpl-all');
  const writable = session.entities.filter((e) => session.canWrite(e.id));
  // A project's type is its template's name (Maintenance, BRR purchase to let, HMO conversion...).
  const typeOf = (p) => templates.data?.find((t) => t.id === p.template_id)?.name || 'Other';
  const all = data.data?.projects || [];
  const types = [...new Set(all.map(typeOf))].sort();

  const cards = all.filter((p) => !type || typeOf(p) === type).map((p) => ({ p, prog: projectProgress(data.data.tasks.filter((t) => t.project_id === p.id)) }));
  const stages = [...new Set(cards.map((c) => c.prog.stage))];

  return (
    <>
      <PageHeader title="Projects" subtitle="Purchases, refurbs and maintenance" actions={writable.length > 0 && <Button variant="primary" onClick={() => setAdding(true)}>New project</Button>} />
      <ErrorNotice error={data.error} onRetry={data.reload} />
      {types.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Project type">
          {['', ...types].map((t) => (
            <button key={t || 'all'} type="button" aria-pressed={type === t} onClick={() => setType(t)}
              className={`rounded-full border px-3 py-1 text-xs font-medium ${type === t ? 'border-ink bg-ink text-white' : 'border-line bg-white'}`}>{t || 'All'}</button>
          ))}
        </div>
      )}
      {data.loading ? <Loading /> : cards.length === 0 ? (
        <SectionEmpty title="No projects yet" body="Start one from a template when an offer is accepted. Tasks and due dates are laid out for you, and you can change the template in Settings." action={writable.length > 0 && <Button variant="primary" onClick={() => setAdding(true)}>New project</Button>} />
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-2">
          {stages.map((stage) => (
            <section key={stage} className="w-[300px] shrink-0">
              <h2 className="mb-2 px-1 text-sm font-semibold text-ink">{stage} <span className="text-muted">{cards.filter((c) => c.prog.stage === stage).length}</span></h2>
              <div className="space-y-3">
                {cards.filter((c) => c.prog.stage === stage).map(({ p, prog }) => (
                  <button key={p.id} type="button" onClick={() => navigate(`/project/${p.id}`)} className="block w-full rounded-lg border border-line bg-white p-4 text-left hover:border-ink/30">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-semibold text-ink">{p.name}</h3>
                      {p.entity_id && <EntityChip id={p.entity_id} />}
                    </div>
                    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-paper">
                      <div className="h-full rounded-full bg-teal" style={{ width: `${prog.total ? (prog.done / prog.total) * 100 : 0}%` }} />
                    </div>
                    <div className="mt-2 text-xs text-muted">{prog.done} of {prog.total} tasks done</div>
                    {prog.next && <div className="mt-1 text-xs">Next: {prog.next.name} · {dayMonth(prog.next.due_on)}</div>}
                    {prog.behind > 0 && <div className="mt-1 text-xs font-medium text-orange-700">{prog.behind} days behind plan</div>}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
      {session.isOwner && <div className="mt-4"><RefurbHistoryCard /></div>}
      {adding && <NewProjectModal entities={writable} defaultEntity={session.entity?.id} onClose={() => setAdding(false)} onSaved={(p) => navigate(`/project/${p.id}`)} />}
    </>
  );
}

export function NewProjectModal({ entities, defaultEntity, onClose, onSaved, defaults = {} }) {
  const { syncNow } = useStore();
  const [busy, setBusy] = useState(false);
  const templates = useLoad(() => api.get('/api/config/templates', { kind: 'project' }), 'tpl');
  const [form, setForm] = useState({ template_id: '', name: '', start_on: todayIso(), entity_id: defaultEntity || entities[0]?.id || '', property_id: '', ...defaults });
  const props = useLoad(() => (form.entity_id ? api.get('/api/properties', { entity_id: form.entity_id, sort: 'name' }) : Promise.resolve([])), form.entity_id);
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const team=useLoad(()=>defaults.investment?api.get('/api/contacts',{limit:5000,sort:'name'}):Promise.resolve([]),'team');
  const deal = defaults.investment?.deal;
  const preferred = deal && templates.data?.find(t => t.name === (deal.strategy === 'hmo' ? 'HMO conversion' : 'BRR purchase to let'));
  const linked = props.data?.find(p => p.id === form.property_id);
  const tplId = form.template_id || preferred?.id || (defaults.investment ? '' : templates.data?.[0]?.id) || '';
  const roles=[...new Set(templates.data?.find(t=>t.id===tplId)?.body?.stages?.flatMap(s=>s.tasks?.map(t=>t.owner)||[]).filter(r=>r&&r!=='You')||[])];
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (deal) await syncNow(false);
      const res = await api.post(form.investment ? '/api/investor/start' : '/api/projects/from-template', { ...form, template_id: tplId, property_id: form.property_id || undefined });
      onSaved(res.project);
    } catch (e) {
      setBusy(false);
      setError(e);
    }
  };
  return (
    <Modal open title={deal ? 'Start purchase' : 'New project'} onClose={busy ? () => {} : onClose} footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" onClick={save} disabled={busy || !form.name.trim() || !tplId || !form.start_on || !form.entity_id || (!!form.property_id && !linked)}>{busy ? 'Creating…' : 'Create project'}</Button></>}>
      <div className="space-y-3">
        <ErrorNotice error={error || templates.error || props.error} />
        {deal && <div className="rounded-md bg-paper p-3 text-sm">
          <div className="font-semibold">{deal.address}</div>
          <div>{money(deal.purchasePrice || deal.askingPrice)} purchase · {money(deal.refurbCost)} works</div>
          <p className="mt-1 text-xs text-muted">This saves the appraisal for the buyer below, schedules tasks and adds the works estimate to the budget.</p>
        </div>}
        <Select label="Owning entity" disabled={!!(deal?.buyerId || defaults.property_id)} value={form.entity_id} onChange={(v) => set({ entity_id: v, property_id: '' })} options={entities.map((e) => ({ value: e.id, label: e.name }))} />
        <Select label="Template" value={tplId} onChange={(v) => set({ template_id: v, team:{} })} options={[{value:'',label:'Select template'},...(templates.data||[]).map(t=>({value:t.id,label:t.name+' (v'+t.version+')'}))]} />
        <TextInput label="Name" placeholder="12 Sample Street refurb" value={form.name} onChange={(v) => set({ name: v })} />
        {defaults.investment && <details><summary className="cursor-pointer text-sm font-medium">Assign the purchase team</summary>
          <ErrorNotice error={team.error}/>
          {roles.map(role=><Select key={role} label={role} value={form.team?.[role]||''} onChange={v=>set({team:{...form.team,[role]:v}})}
            options={[{value:'',label:'Choose later'},...(team.data||[]).map(c=>({value:c.id,label:c.name}))]}/>)}
        </details>}
        <TextInput label="Start date" type="date" hint="Usually the day the offer was accepted" value={form.start_on} onChange={(v) => set({ start_on: v })} />
        <Select label={deal ? 'Already completed on a property?' : 'Property (optional)'} disabled={!!defaults.property_id} value={form.property_id} onChange={(v) => set({ property_id: v })} options={[{ value: '', label: 'Not added yet' }, ...(props.data || []).map((p) => ({ value: p.id, label: p.name }))]} />
        {deal && linked && <div className="text-sm text-muted">Link to {linked.name} · {linked.acquired_on || 'Check completion date'} · {money(linked.purchase_price)}. This will also mark completion on the project.</div>}
      </div>
    </Modal>
  );
}
