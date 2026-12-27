// Parts shared by the projects and tasks screens: the month calendar and the New project window.
import { OwnerField } from '../components/RecordOwner.jsx';
import { useState } from 'react';
import { useStore } from '../../state/store.jsx';
import { money } from '../fields.js';
import { Button, Modal, Select, TextInput, cx, IconButton, Heading } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice } from '../components.jsx';
import { daysUntil, todayIso } from '../format.js';

/** Progress summary for a project from its tasks. */
export { projectProgress } from '../summaries.js';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function ProjectsCalendar({ cards, onTask }) {
  const today = todayIso();
  const now = new Date();
  const [calMonth, setCalMonth] = useState({ year: now.getFullYear(), month: now.getMonth() });
  const [showProjects, setShowProjects] = useState(true);
  const [showTasks, setShowTasks] = useState(true);

  const shiftMonth = (delta) => {
    setCalMonth(({ year, month }) => {
      const d = new Date(Date.UTC(year, month + delta, 1));
      return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
    });
  };

  const { year, month } = calMonth;
  const firstDay = new Date(Date.UTC(year, month, 1));
  const startOffset = (firstDay.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
  const monthLabel = firstDay.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  const byDate = new Map();
  const pushItem = (date, item) => {
    if (!date) return;
    const key = date.slice(0, 10);
    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key).push(item);
  };

  for (const { p, tasks, prog } of cards) {
    if (showProjects) {
      if (p.data?.startOn) {
        pushItem(p.data.startOn, {
          id: `proj-start-${p.id}`,
          kind: 'project',
          label: `Start: ${p.name}`,
          title: `${p.name} — Project start`,
          href: `/project/${p.id}`,
          done: prog.total > 0 && prog.done === prog.total,
        });
      }
      const lastDue = tasks.map((t) => t.due_on).filter(Boolean).sort().at(-1);
      if (lastDue && lastDue.slice(0, 10) !== p.data?.startOn?.slice(0, 10)) {
        pushItem(lastDue, {
          id: `proj-end-${p.id}`,
          kind: 'project',
          label: `Finish: ${p.name}`,
          title: `${p.name} — Planned finish (${prog.done}/${prog.total} done)`,
          href: `/project/${p.id}`,
          done: prog.total > 0 && prog.done === prog.total,
        });
      }
    }
    if (showTasks) {
      for (const t of tasks) {
        if (!t.due_on) continue;
        const overdue = !t.done_at && daysUntil(t.due_on) < 0;
        pushItem(t.due_on, {
          task: t,
          id: `task-${t.id}`,
          kind: 'task',
          label: t.name,
          sublabel: p.name,
          title: `${t.name} — ${p.name}${t.stage ? ` (${t.stage})` : ''}`,
          href: `/project/${p.id}?task=${encodeURIComponent(t.id)}`,
          done: !!t.done_at,
          overdue,
        });
      }
    }
  }

  const cells = [];
  for (let i = 0; i < totalCells; i++) {
    const d = new Date(Date.UTC(year, month, 1 - startOffset + i));
    const iso = d.toISOString().slice(0, 10);
    cells.push({
      iso,
      day: d.getUTCDate(),
      inMonth: d.getUTCMonth() === month,
      items: byDate.get(iso) || [],
    });
  }

  return (
    <div className="panel p-2.5 sm:p-3">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <IconButton icon="left" label="Previous month" onClick={() => shiftMonth(-1)} />
          <Heading as="h2" className="min-w-[136px] text-center">{monthLabel}</Heading>
          <IconButton icon="right" label="Next month" onClick={() => shiftMonth(1)} />
          <Button size="sm" onClick={() => setCalMonth({ year: now.getFullYear(), month: now.getMonth() })}>Today</Button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex cursor-pointer items-center gap-1.5 font-medium text-ink">
            <input
              type="checkbox"
              checked={showProjects}
              onChange={(e) => setShowProjects(e.target.checked)}
              className="h-4 w-4 accent-brand"
            />
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-brand" aria-hidden="true" />
            Projects
          </label>
          <label className="flex cursor-pointer items-center gap-1.5 font-medium text-ink">
            <input
              type="checkbox"
              checked={showTasks}
              onChange={(e) => setShowTasks(e.target.checked)}
              className="h-4 w-4 accent-brand"
            />
            <span className="inline-block h-2.5 w-2.5 rounded-sm border border-brand-bright bg-brand-bright/45" aria-hidden="true" />
            Tasks
          </label>
        </div>
      </div>

      {!showProjects && !showTasks ? (
        <p className="py-5 text-center text-xs text-muted">
          Tick Projects, Tasks, or both to show dates on the calendar.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <div className="min-w-[640px]">
            <div className="grid grid-cols-7 border-b border-line bg-paper/70 text-center text-2xs font-semibold uppercase tracking-wide text-muted">
              {WEEKDAYS.map((w) => (
                <div key={w} className="py-1">{w}</div>
              ))}
            </div>
            <div className="grid grid-cols-7">
              {cells.map((cell) => {
                const isToday = cell.iso === today;
                return (
                  <div
                    key={cell.iso}
                    className={cx(
                      'min-h-[76px] border-b border-r border-line p-1 align-top sm:min-h-[88px] [&:nth-child(7n)]:border-r-0',
                      !cell.inMonth && 'bg-paper/45 text-muted',
                      isToday && 'bg-brand-soft/25',
                    )}
                  >
                    <div className="mb-0.5 flex items-center justify-between">
                      <span
                        className={cx(
                          'inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 text-2xs font-semibold tabular-nums',
                          isToday ? 'bg-brand text-surface' : cell.inMonth ? 'text-ink' : 'text-muted',
                        )}
                      >
                        {cell.day}
                      </span>
                      {cell.items.length > 0 && (
                        <span className="text-2xs font-medium tabular-nums text-muted">{cell.items.length}</span>
                      )}
                    </div>
                    <div className="space-y-0.5">
                      {cell.items.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          title={item.title}
                          onClick={() => item.task && onTask ? onTask(item.task) : navigate(item.href)}
                          className={cx(
                            'block w-full truncate rounded-md border px-1 py-0.5 text-left text-2xs leading-tight transition',
                            item.kind === 'project'
                              ? 'border-brand/30 bg-brand-soft font-medium text-brand hover:bg-brand/15'
                              : item.done
                                ? 'border-line bg-paper text-muted line-through hover:bg-line/40'
                                : item.overdue
                                  ? 'border-amber-400 bg-amber-100 font-medium text-amber-950 hover:bg-amber-200'
                                  : 'border-brand-bright bg-brand-bright/45 font-medium text-ink hover:bg-brand-bright/70',
                          )}
                        >
                          {item.sublabel && <span className="block truncate font-normal opacity-70">{item.sublabel}</span>}
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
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
  const team=useLoad(()=>defaults.investment?api.get('/api/contacts',{limit:5000,sort:'name',fields:'summary'}):Promise.resolve([]),'team');
  const deal = defaults.investment?.deal;
  const preferred = deal && templates.data?.find(t => t.name === (deal.strategy === 'hmo' ? 'HMO conversion' : 'BRR purchase to let'));
  const linked = props.data?.find(p => p.id === form.property_id);
  const tplId = form.template_id || preferred?.id || '';
  const roles=[...new Set(templates.data?.find(t=>t.id===tplId)?.body?.stages?.flatMap(s=>s.tasks?.map(t=>t.owner)||[]).filter(r=>r&&r!=='You')||[])];
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!tplId && !defaults.investment) {
        const project = await api.post('/api/projects', {
          entity_id:form.entity_id, property_id:form.property_id || null, name:form.name.trim(),
          data:{startOn:form.start_on}, owner_user_id:form.owner_user_id,
        });
        return onSaved(project);
      }
      if (deal) await syncNow(false);
      const res = await api.post(form.investment ? '/api/investor/start' : '/api/projects/from-template', { ...form, template_id: tplId, property_id: form.property_id || undefined });
      onSaved(res.project);
    } catch (e) {
      setBusy(false);
      setError(e);
    }
  };
  return (
    <Modal open title={deal ? 'Start purchase' : 'New project'} onClose={busy ? () => {} : onClose} footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" onClick={save} disabled={busy || !form.name.trim() || (!!defaults.investment && !tplId) || !form.start_on || !form.entity_id || (!!form.property_id && !linked)}>{busy ? 'Saving…' : deal ? 'Start purchase' : 'Save'}</Button></>}>
      <div className="space-y-3">
        <ErrorNotice error={error || templates.error || props.error} />
        {deal && <div className="rounded-md bg-paper p-3 text-sm">
          <div className="font-semibold">{deal.address}</div>
          <div>{money(deal.purchasePrice || deal.askingPrice)} purchase · {money(deal.refurbCost)} works</div>
          <p className="mt-1 text-xs text-muted">This saves the appraisal for the buyer below, schedules tasks and adds the works estimate to the budget.</p>
        </div>}
        <Select label="Owning entity" disabled={!!(deal?.buyerId || defaults.property_id)} value={form.entity_id} onChange={(v) => set({ entity_id: v, property_id: '' })} options={entities.map((e) => ({ value: e.id, label: e.name }))} />
        <Select label="Template" value={tplId} onChange={(v) => set({ template_id: v, team:{} })} options={[{value:'',label:defaults.investment ? 'Select template' : 'Blank project'},...(templates.data||[]).map(t=>({value:t.id,label:t.name+' (v'+t.version+')'}))]} />
        <TextInput label="Name" placeholder="12 Sample Street refurb" value={form.name} onChange={(v) => set({ name: v })} />
        {defaults.investment && <details><summary className="text-sm">Assign the purchase team</summary>
          <ErrorNotice error={team.error}/>
          {roles.map(role=><Select key={role} label={role} value={form.team?.[role]||''} onChange={v=>set({team:{...form.team,[role]:v}})}
            options={[{value:'',label:'Choose later'},...(team.data||[]).map(c=>({value:c.id,label:c.name}))]}/>)}
        </details>}
        <TextInput label="Start date" type="date" hint={deal ? "Usually the day the offer was accepted" : undefined} value={form.start_on} onChange={(v) => set({ start_on: v })} />
        <Select label={deal ? 'Already completed on a property?' : 'Property (optional)'} disabled={!!defaults.property_id} value={form.property_id} onChange={(v) => set({ property_id: v })} options={[{ value: '', label: 'Not added yet' }, ...(props.data || []).map((p) => ({ value: p.id, label: p.name }))]} />
        <OwnerField value={form.owner_user_id} onChange={(v) => set({ owner_user_id: v })} />
        {deal && linked && <div className="text-sm text-muted">Link to {linked.name} · {linked.acquired_on || 'Check completion date'} · {money(linked.purchase_price)}. This will also mark completion on the project.</div>}
      </div>
    </Modal>
  );
}
