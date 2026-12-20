import { useState } from 'react';
import { useStore } from '../../state/store.jsx';
import { money } from '../fields.js';
import { Button, Modal, Segmented, Select, Tag, TextInput, cx } from '../../components/ui.jsx';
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
  const [view, setView] = useState('board');
  const templates = useLoad(() => api.get('/api/config/templates', { kind: 'project', all: 'true' }), 'tpl-all');
  const writable = session.entities.filter((e) => session.canWrite(e.id));
  // A project's type is its template's name (Maintenance, BRR purchase to let, HMO conversion...).
  const typeOf = (p) => templates.data?.find((t) => t.id === p.template_id)?.name || 'Other';
  const all = data.data?.projects || [];
  const types = [...new Set(all.map(typeOf))].sort();

  const cards = all.filter((p) => !type || typeOf(p) === type).map((p) => {
    const pTasks = (data.data?.tasks || []).filter((t) => t.project_id === p.id);
    return { p, tasks: pTasks, prog: projectProgress(pTasks) };
  });
  const stages = [...new Set(cards.map((c) => c.prog.stage))];

  return (
    <>
      <a href="#/tasks" className="text-sm font-medium text-teal">← Tasks</a>
      <PageHeader
        title="Projects"
        subtitle="Purchases, refurbs and maintenance"
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <Segmented
              size="sm"
              label="Project view"
              value={view}
              onChange={setView}
              options={[
                { value: 'board', label: 'Board' },
                { value: 'calendar', label: 'Calendar' },
              ]}
            />
            {writable.length > 0 && <Button size="sm" variant="primary" onClick={() => setAdding(true)}>+ New project</Button>}
          </div>
        }
      />
      <ErrorNotice error={data.error} onRetry={data.reload} />
      {types.length > 1 && (
        <div className="no-scrollbar mb-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5" role="group" aria-label="Project type">
          {['', ...types].map((t) => (
            <button
              key={t || 'all'}
              type="button"
              aria-pressed={type === t}
              onClick={() => setType(t)}
              className={cx(
                'shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium transition',
                type === t ? 'border-ink bg-ink text-white shadow-card' : 'border-line bg-white text-muted hover:text-ink',
              )}
            >
              {t || 'All'}
            </button>
          ))}
        </div>
      )}
      {data.loading ? <Loading /> : cards.length === 0 ? (
        <SectionEmpty title="No projects yet" body="Start with a blank project or choose a template with scheduled tasks." action={writable.length > 0 && <Button variant="primary" onClick={() => setAdding(true)}>New project</Button>} />
      ) : view === 'calendar' ? (
        <ProjectsCalendar cards={cards} />
      ) : (
        <div className="flex snap-x snap-mandatory gap-2 overflow-x-auto pb-2 sm:snap-none">
          {stages.map((stage) => {
            const stageCards = cards.filter((c) => c.prog.stage === stage);
            const isCompleteStage = stage === 'Complete';
            return (
              <section key={stage} className="w-[84vw] max-w-[300px] shrink-0 snap-start rounded-xl border border-line bg-paper/70 p-2.5 sm:w-[285px]">
                <header className="mb-2 flex items-center justify-between gap-2 px-0.5">
                  <h2 className="truncate text-xs font-semibold uppercase tracking-wide text-ink">{stage}</h2>
                  <Tag tone={isCompleteStage ? 'success' : 'neutral'} className="px-1.5 py-0 text-[10.5px] tabular-nums">{stageCards.length}</Tag>
                </header>
                <div className="space-y-2">
                  {stageCards.map(({ p, prog }) => {
                    const pct = prog.total ? Math.round((prog.done / prog.total) * 100) : 0;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => navigate(`/project/${p.id}`)}
                        className="block w-full rounded-xl border border-line bg-white p-2.5 text-left shadow-card transition hover:border-teal/40 hover:shadow-card-hover"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="min-w-0 text-[13px] font-semibold leading-snug text-ink">{p.name}</h3>
                          {p.entity_id && <EntityChip id={p.entity_id} />}
                        </div>
                        <div className="mt-2 flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-paper ring-1 ring-inset ring-line/60">
                            <div
                              className={cx('h-full rounded-full transition-all', pct === 100 ? 'bg-emerald-600' : 'bg-teal')}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="shrink-0 text-[11px] font-semibold tabular-nums text-muted">
                            {prog.done}/{prog.total}
                          </span>
                        </div>
                        {prog.next && (
                          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11.5px] text-muted">
                            <span className="min-w-0 truncate">Next: <span className="font-medium text-ink">{prog.next.name}</span></span>
                            {prog.next.due_on && <span className="shrink-0 tabular-nums">{dayMonth(prog.next.due_on)}</span>}
                          </div>
                        )}
                        {prog.behind > 0 && (
                          <div className="mt-1.5">
                            <Tag tone="warning" className="px-1.5 py-0 text-[10px] tabular-nums">{prog.behind}d behind plan</Tag>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
      {session.isOwner && <div className="mt-3"><RefurbHistoryCard /></div>}
      {adding && <NewProjectModal entities={writable} defaultEntity={session.entity?.id} onClose={() => setAdding(false)} onSaved={(p) => navigate(`/tasks/${p.id}`)} />}
    </>
  );
}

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
    <div className="rounded-xl border border-line bg-white p-2.5 shadow-card sm:p-3">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" onClick={() => shiftMonth(-1)} aria-label="Previous month">←</Button>
          <h2 className="min-w-[136px] text-center font-display text-sm font-semibold text-ink sm:text-[15px]">{monthLabel}</h2>
          <Button size="sm" onClick={() => shiftMonth(1)} aria-label="Next month">→</Button>
          <Button size="sm" variant="ghost" onClick={() => setCalMonth({ year: now.getFullYear(), month: now.getMonth() })}>Today</Button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex cursor-pointer items-center gap-1.5 font-medium text-ink">
            <input
              type="checkbox"
              checked={showProjects}
              onChange={(e) => setShowProjects(e.target.checked)}
              className="h-4 w-4 accent-teal"
            />
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-teal" aria-hidden="true" />
            Projects
          </label>
          <label className="flex cursor-pointer items-center gap-1.5 font-medium text-ink">
            <input
              type="checkbox"
              checked={showTasks}
              onChange={(e) => setShowTasks(e.target.checked)}
              className="h-4 w-4 accent-teal"
            />
            <span className="inline-block h-2.5 w-2.5 rounded-sm border border-amber-400 bg-lime" aria-hidden="true" />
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
            <div className="grid grid-cols-7 border-b border-line bg-paper/70 text-center text-[10.5px] font-semibold uppercase tracking-wide text-muted">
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
                      !cell.inMonth && 'bg-paper/45 text-muted/70',
                      isToday && 'bg-teal-soft/25',
                    )}
                  >
                    <div className="mb-0.5 flex items-center justify-between">
                      <span
                        className={cx(
                          'inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 text-[10.5px] font-semibold tabular-nums',
                          isToday ? 'bg-teal text-white' : cell.inMonth ? 'text-ink' : 'text-muted',
                        )}
                      >
                        {cell.day}
                      </span>
                      {cell.items.length > 0 && (
                        <span className="text-[10px] font-medium tabular-nums text-muted">{cell.items.length}</span>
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
                            'block w-full truncate rounded border px-1 py-0.5 text-left text-[10.5px] leading-tight transition',
                            item.kind === 'project'
                              ? 'border-teal/30 bg-teal-soft font-medium text-teal hover:bg-teal/15'
                              : item.done
                                ? 'border-line bg-paper text-muted line-through hover:bg-line/40'
                                : item.overdue
                                  ? 'border-amber-400 bg-amber-100 font-medium text-amber-950 hover:bg-amber-200'
                                  : 'border-lime bg-lime/45 font-medium text-ink hover:bg-lime/70',
                          )}
                        >
                          {item.label}
                          {item.sublabel && (
                            <span className="ml-1 font-normal opacity-75">· {item.sublabel}</span>
                          )}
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
  const team=useLoad(()=>defaults.investment?api.get('/api/contacts',{limit:5000,sort:'name'}):Promise.resolve([]),'team');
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
          data:{startOn:form.start_on},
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
    <Modal open title={deal ? 'Start purchase' : 'New project'} onClose={busy ? () => {} : onClose} footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" onClick={save} disabled={busy || !form.name.trim() || (!!defaults.investment && !tplId) || !form.start_on || !form.entity_id || (!!form.property_id && !linked)}>{busy ? 'Creating…' : 'Create project'}</Button></>}>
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
        {defaults.investment && <details><summary className="cursor-pointer text-sm font-medium">Assign the purchase team</summary>
          <ErrorNotice error={team.error}/>
          {roles.map(role=><Select key={role} label={role} value={form.team?.[role]||''} onChange={v=>set({team:{...form.team,[role]:v}})}
            options={[{value:'',label:'Choose later'},...(team.data||[]).map(c=>({value:c.id,label:c.name}))]}/>)}
        </details>}
        <TextInput label="Start date" type="date" hint={deal ? "Usually the day the offer was accepted" : undefined} value={form.start_on} onChange={(v) => set({ start_on: v })} />
        <Select label={deal ? 'Already completed on a property?' : 'Property (optional)'} disabled={!!defaults.property_id} value={form.property_id} onChange={(v) => set({ property_id: v })} options={[{ value: '', label: 'Not added yet' }, ...(props.data || []).map((p) => ({ value: p.id, label: p.name }))]} />
        {deal && linked && <div className="text-sm text-muted">Link to {linked.name} · {linked.acquired_on || 'Check completion date'} · {money(linked.purchase_price)}. This will also mark completion on the project.</div>}
      </div>
    </Modal>
  );
}
