import { BlockedBy, offerMove } from '../components/TaskChain.jsx';
import SourceEmails from '../components/SourceEmails.jsx';
import EventLink from '../components/EventLink.jsx';
import RecordRecipe from '../components/RecordRecipe.jsx';
import { chooseOneShot } from '../components/OneShotChooser.jsx';
import { useStore } from '../../state/store.jsx';
import { hashQuery, navigate } from '../../router.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, CardCorner, IconButton, Modal, Notice, Segmented, Select, Tag, TextArea, TextInput, cx, BackLink, Heading, Caret, TextBox, Glyph, Answer, LinePicture, Stat } from '../../components/ui.jsx';
import { toastSaved } from '../toast.js';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import RecordOwner, { OwnerField } from '../components/RecordOwner.jsx';
import { EntityChip, ErrorNotice, RecordError, Loading, PageHeader, RequireServer } from '../components.jsx';
import DriveFiles from '../DriveFiles.jsx';
import { RecordSection } from '../records.jsx';
import { money } from '../fields.js';
import { dayMonth, daysUntil, dueLabel } from '../format.js';
import { statusOf, statusPatch } from '../../lib/taskWorkspace.js';
import { useKept } from '../../lib/remembered.js';
import { ProjectsCalendar, projectProgress } from './ProjectsPage.jsx';
import { ProjectReview } from './ReviewPage.jsx';
import GanttChart from '../components/GanttChart.jsx';
import { RepairNeeds, repairActions, useRepair } from '../components/MaintenanceJob.jsx';
import TaskField, { StatusBox } from '../components/TaskField.jsx';
import { useUndo } from '../components/UndoBar.jsx';
import TaskBoard from '../components/TaskBoard.jsx';
import TaskEditorModal from '../components/TaskEditorModal.jsx';
import { measure, useDragSort } from '../useDragSort.js';
import { moveItem } from '../../lib/reorder.js';
import { moveStage, projectStages, stageLabel } from '../../lib/projectStages.js';
import HiddenReports from '../components/HiddenReports.jsx';
import { PROJECT_REPORTS, hiddenReports, withReport } from '../../lib/projectReports.js';
import { CHART } from '../../lib/chartColours.js';

export default function ProjectPage({ id }) {
  return (
    <RequireServer title="Project">
      <Project id={id} />
    </RequireServer>
  );
}

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function Project({ id }) {
  const session = useSession();
  const { syncNow } = useStore();
  const project = useLoad(() => api.get(`/api/projects/${id}`), id);
  const hidden = hiddenReports(project.data?.data);
  const budgetId = project.data && !project.data.deleted_at && !(hidden.includes('budget') && hidden.includes('lines')) ? id : null;
  const budget = useLoad(() => budgetId ? api.get(`/api/projects/${budgetId}/budget`) : null, budgetId);
  const tasks = useLoad(() => api.get('/api/tasks', { project_id: id, sort: 'created_at', dir:'asc' }), id);
  const template = useLoad(() => (project.data?.template_id ? api.get(`/api/config/templates/${project.data.template_id}`) : Promise.resolve(null)), project.data?.template_id);
  const contacts = useLoad(() => api.get('/api/contacts', { sort: 'name', limit: 2000, fields: 'summary' }), 'contacts');
  const [revision,refresh]=useState(0);
  const [editingTask, setEditingTask] = useState(null);
  const [editingProject, setEditingProject] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState({});
  const [stageFolds, setStageFolds] = useKept(`project:${id}:stages`, {}); // what you opened or closed yourself
  const [autoInitKey, setAutoInitKey] = useState(null);
  const [taskView, setTaskView] = useKept('project:view', 'list');
  const people = useMemo(() => new Map((contacts.data || []).map((c) => [c.id, c.name])), [contacts.data]);

  useEffect(() => {
    if (!tasks.data || autoInitKey === id) return;
    const targetTaskId = hashQuery().task;
    const names = [...new Set([...(template.data?.body?.stages?.map((s) => s.name) || []), ...tasks.data.map(stageLabel)])];
    const initial = {};
    for (const s of names) {
      const ts = tasks.data.filter((t) => stageLabel(t) === s);
      const allDone = ts.length > 0 && ts.every((t) => t.done_at);
      const hasTarget = targetTaskId && ts.some((t) => t.id === targetTaskId);
      if (!hasTarget && (stageFolds[s] ?? allDone)) initial[s] = true;
    }
    setCollapsed(initial);
    setAutoInitKey(id);
  }, [tasks.data, template.data, id, autoInitKey]);

  // Stages can be dragged in the strip at the top and in the task list. Both save the same order.
  const stripRef = useRef(null);
  const sectionsRef = useRef(null);
  const stageDrop = useRef(null);
  const onStageDrop = (from, to, shown) => stageDrop.current?.(from, to, shown);
  const strip = useDragSort({ axis: 'x', onDrop: onStageDrop });
  const sections = useDragSort({ axis: 'y', onDrop: onStageDrop });
  const [undoBar, offerUndo] = useUndo();
  const repair = useRepair(id, {
    on: project.data?.data?.type === 'maintenance' && !!project.data.property_id,
    revision: (tasks.data || []).filter((t) => t.done_at).length, onChange: tasks.reload,
  });

  if (project.loading) return <Loading />;
  if (project.error) return <RecordError error={project.error} name="Project" onRetry={project.reload} back={{ label: 'projects', href: '#/tasks' }} />;
  const p = project.data;
  const canWrite = session.canWrite(p.entity_id);
  const list = [...(tasks.data || [])].sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
  const archive = async permanent => {
    if (!await confirmDialog({title:permanent?'Delete permanently':'Archive project',
      message:permanent?'Permanently delete this project, tasks and budgets? This cannot be undone.':'Hide this project and its tasks until restored?',
      confirmLabel:permanent?'Delete permanently':'Archive',danger:true})) return;
    setBusy(true);
    try {
      await api.del('/api/projects/'+id+(permanent?'?permanent=true':''));
      navigate('/tasks');
    } catch(e){ setError(e); } finally { setBusy(false); }
  };
  if (p.deleted_at) return <Card title={p.name+' · Archived'}>
    <ErrorNotice error={error}/>
    {canWrite && <Button disabled={busy} onClick={async()=>{try {await api.post('/api/projects/'+id+'/restore');project.reload();tasks.reload();} catch(e){setError(e);}}}>Restore project</Button>}
    {session.isOwner && <Button variant="danger" disabled={busy} onClick={()=>archive(true)}>Delete permanently</Button>}
  </Card>;
  const prog = projectProgress(list);
  const overallPct = prog.total ? Math.round((prog.done / prog.total) * 100) : 0;
  const original=p.data?.baseline?.brr;
  const monthlyCarry=original?.months?(original.bridgeInterest+original.holding)/original.months:null;
  const stageNames = projectStages({ order: p.data?.stageOrder, template: template.data, tasks: list.map((t) => ({ stage: stageLabel(t) })) });
  const listedStages = stageNames.filter((s) => list.some((t) => stageLabel(t) === s));
  const saveStageOrder = async (from, to, shown) => {
    const stageOrder = moveStage(stageNames, shown, from, to);
    const data = { ...(p.data || {}), stageOrder };
    setError(null);
    project.setData((now) => ({ ...now, data }));
    try {
      const saved = await api.patch(`/api/projects/${p.id}`, { data });
      project.setData((now) => ({ ...now, data: saved.data }));
    } catch (e) {
      setError(e);
      project.setData((now) => ({ ...now, data: { ...now.data, stageOrder: p.data?.stageOrder } }));
    }
  };
  stageDrop.current = saveStageOrder;
  const startStageDrag = (event, sort, ref, axis, shown, name) => {
    const items = [...ref.current.querySelectorAll('[data-stage]')];
    sort.start(event, { ids: shown, id: name, blocks: measure(items, axis), scroller: axis === 'x' ? ref.current : null });
  };
  const nudgeStage = (event, shown, name, back, forward) => {
    const step = { [back]: -1, [forward]: 1 }[event.key];
    const from = shown.indexOf(name);
    if (!step || !shown[from + step]) return;
    event.preventDefault();
    saveStageOrder(from, from + step, shown);
  };
  const stageState = (name) => {
    const ts = list.filter((t) => stageLabel(t) === name);
    if (ts.length && ts.every((t) => t.done_at)) return 'Done';
    if (ts.some((t) => t.done_at) || prog.stage === name) return 'In progress';
    return 'Next';
  };
  const contactName = (cid) => contacts.data?.find((c) => c.id === cid)?.name;
  const toggleStage = (s) => {
    setStageFolds((prev) => ({ ...prev, [s]: !collapsed[s] }));
    setCollapsed((prev) => ({ ...prev, [s]: !prev[s] }));
  };

  const replaceTask = (saved) => {
    if (saved.project_id !== p.id) return tasks.setData((l) => (l || []).filter((x) => x.id !== saved.id));
    tasks.setData((l) => (l?.some((x) => x.id === saved.id) ? l.map((x) => (x.id === saved.id ? saved : x)) : [...(l || []), saved]));
  };

  const saveTask = async (task, patch) => {
    setError(null);
    const saved = task.id
      ? await api.patch(`/api/tasks/${task.id}`, patch)
      : await api.post('/api/tasks', { project_id: p.id, ...patch });
    if (session.isOwner && p.deal_id && saved.done_at && ['completion','refi-complete','refi'].includes(saved.data?.key))
      syncNow().catch(() => {});
    replaceTask(saved);
    // Not awaited: the task's own popup closes first, then the question shows.
    if (task.id) offerMove(task, saved, list, replaceTask).catch(setError);
    return saved;
  };

  const saveField = async (t, patch) => {
    if (!t || busy || !canWrite) return;
    setBusy(true);
    setError(null);
    try {
      await saveTask(t, patch);
      if (patch.done_at) offerUndo(`“${t.name}” is done.`, () => saveField(t, statusPatch(t, t.work_state || 'todo')));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const toggle = (t) => saveField(t, statusPatch(t, t.done_at ? 'todo' : 'done'));
  const changeTaskStatus = (t, next) => t && statusOf(t) !== next && saveField(t, statusPatch(t, next));

  // Each report shows or hides for this project, whichever view its tasks are in (F-333, F-337, F-466).
  const showReport = async (key, show) => {
    setError(null);
    const was = p.data;
    const data = withReport(was, key, show);
    project.setData((now) => ({ ...now, data }));
    try {
      const saved = await api.patch(`/api/projects/${p.id}`, { data });
      project.setData((now) => ({ ...now, data: saved.data }));
    } catch (e) {
      setError(e);
      project.setData((now) => ({ ...now, data: was }));
    }
  };
  /** A report with its ✕, or nothing once it is hidden. */
  const report = (key, body) => !hidden.includes(key) && (
    <CardCorner.Provider value={canWrite ? <IconButton icon="close" label={`Hide ${PROJECT_REPORTS.find((r) => r.id === key).title}`} onClick={() => showReport(key, false)} /> : null}>
      {body}
    </CardCorner.Provider>
  );

  const finished = prog.total > 0 && prog.done === prog.total;
  const startOn = p.data?.startOn;
  const finishOn = list.map((t) => t.due_on).filter(Boolean).sort().at(-1);
  const length = startOn && finishOn ? daysUntil(finishOn) - daysUntil(startOn) : 0;
  const timePct = length > 0 ? Math.max(0, Math.min(100, Math.round((-daysUntil(startOn) / length) * 100))) : null;
  const carry = monthlyCarry > 0 && !p.data?.review?.refinancedOn ? money(monthlyCarry * prog.behind / 30.44) : null;
  const standing = finished ? { tone: 'success', figure: 'Finished', title: 'Every task is done' }
    : prog.behind > 0 ? {
      tone: 'warning', figure: prog.behind, unit: `day${prog.behind === 1 ? '' : 's'} behind`, title: `${prog.late} task${prog.late === 1 ? ' is' : 's are'} late`,
      body: carry && `If the bridge runs on for as long, the original finance and holding assumptions imply ${carry} extra.`,
    } : { tone: 'success', figure: 'On time', title: 'Nothing is late' };

  const projectMap = new Map([[p.id, p]]);
  const projectCard = [{ p, tasks: list, prog }];

  return (
    <>
      {undoBar}
      {editingProject && <EditProjectModal project={p} onClose={() => setEditingProject(false)} onSaved={(saved) => { project.setData(saved); setEditingProject(false); }} />}
      <BackLink className="lg:hidden" href="#/tasks">Projects & tasks</BackLink>
      <PageHeader
        title={p.name}
        subtitle={`Started ${dayMonth(p.data?.startOn)}${template.data ? ` · template "${template.data.name}" v${template.data.version}` : ''}`}
        switcher={false}
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            {p.entity_id && <EntityChip id={p.entity_id} />}
            <RecordOwner path="projects" id={p.id} owner={p.owner_user_id} canWrite={canWrite} onSaved={project.reload} />
            <RecordRecipe type="project" record={p}>
              {canWrite && <EventLink />}
              {canWrite && <Button onClick={() => setEditingProject(true)}>Edit project</Button>}
              {session.isOwner && repairActions(repair)}
            </RecordRecipe>
            {canWrite && <Button onClick={() => setEditingTask({ project_id: p.id, stage: prog.next?.stage || stageNames[0] || 'Tasks', work_state: 'todo' })}>Add task</Button>}
          </div>
        }
      />
      <div className="mb-3 sm:mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-brand">
        <a className="font-medium hover:underline" href={'#/tasks/'+id}>Tasks and subtasks</a>
        {p.deal_id && <a className="font-medium hover:underline" href={'#/deal/'+p.deal_id}>Original deal</a>}
        {p.deal_id && !p.property_id && <a href={'#/deal/'+p.deal_id+'?complete=1'} className="font-semibold underline">Record completion</a>}
        {p.property_id && <a className="font-medium hover:underline" href={'#/property/'+p.property_id}>Property</a>}
        <SourceEmails type="projects" id={p.id} />
        {p.data?.baseline && <span className="text-muted">Appraisal saved {dayMonth(p.data.baseline.on)} · {money(p.data.baseline.brr.cashIn)} required · {p.data.baseline.monthly == null ? 'Rent or valuation missing' : money(p.data.baseline.monthly)+'/mo estimated'}</span>}
      </div>
      {session.isOwner && <RepairNeeds {...repair} />}
      {list.length > 0 && (
        <div className="mb-3 sm:mb-4">
          <Answer label="Against the plan" {...standing}
            picture={!finished && <LinePicture max={100} fill={overallPct}
              says={`${overallPct}% of the tasks are done${timePct == null ? '' : ` and ${timePct}% of the time has gone`}.`}
              marks={[timePct != null && { at: timePct, label: 'Time gone', value: `${timePct}%` }, { at: overallPct, label: 'Tasks done', value: `${overallPct}%`, below: true }].filter(Boolean)} />}
            figures={<>
              <Stat label="Tasks done" value={`${prog.done} of ${prog.total}`} hint={prog.late ? `${prog.late} late` : null} />
              {!hidden.includes('budget') && <Stat label="Spent" value={money(budget.data?.totals?.actual || 0)} hint={budget.data?.totals?.budget ? `of ${money(budget.data.totals.budget)}` : 'No budget set'}
                tone={budget.data?.totals?.budget && budget.data.totals.actual > budget.data.totals.budget ? 'danger' : 'neutral'} />}
              <Stat label="Started" value={dayMonth(startOn)} />
              <Stat label="Planned finish" value={dayMonth(finishOn)} hint={!finished && finishOn && daysUntil(finishOn) <= 60 ? dueLabel(finishOn) : null} />
            </>}>
            {prog.next && (
              <div className="flex items-center justify-between gap-3 border-t border-line bg-surface px-3 py-2 sm:px-4">
                <button type="button" onClick={() => setEditingTask(prog.next)} className="group min-w-0 flex-1 text-left">
                  <span className="block text-xs text-muted">Next</span>
                  <span className="block break-words text-sm font-semibold text-ink group-hover:text-brand">{prog.next.name}</span>
                  <span className="block text-xs text-muted">{[prog.next.stage, prog.next.due_on && dayMonth(prog.next.due_on), contactName(prog.next.owner_contact_id) || prog.next.data?.owner].filter(Boolean).join(' · ')}</span>
                </button>
                {canWrite && <Button size="sm" disabled={busy} aria-label={`Mark ${prog.next.name} done`} onClick={() => toggle(prog.next)}>Mark done</Button>}
              </div>
            )}
          </Answer>
        </div>
      )}
      {stageNames.length > 0 && (
        <section className="panel mb-3 sm:mb-4 p-2.5">
          <ol ref={stripRef} className={cx('no-scrollbar -m-1 grid gap-2 overflow-x-auto p-1', strip.drag && 'select-none')} style={{ gridTemplateColumns: `repeat(${Math.max(stageNames.length, 1)}, minmax(92px, 1fr))` }}>
            {stageNames.map((s) => {
              const place = (strip.drag ? moveItem(stageNames, strip.drag.from, strip.drag.to) : stageNames).indexOf(s) + 1;
              const st = stageState(s);
              const dragged = strip.drag?.id === s;
              const movable = canWrite && stageNames.length > 1;
              return (
                <li key={s} data-stage={s}
                  onPointerDown={movable ? (e) => { if (e.pointerType === 'mouse') startStageDrag(e, strip, stripRef, 'x', stageNames, s); } : undefined}
                  style={{ transform: strip.drag ? `translateX(${strip.shift(s)}px)` : undefined }}
                  className={cx('min-w-0 rounded-md bg-surface', movable && (dragged ? 'cursor-grabbing' : 'cursor-grab'),
                    dragged ? 'relative z-10 shadow-float ring-2 ring-brand' : strip.drag && 'transition-transform duration-150')}>
                  <div className={cx('h-1.5 rounded-full', st === 'Done' ? 'bg-emerald-600' : st === 'In progress' ? 'bg-brand' : 'bg-line')} />
                  <div className="mt-1.5 flex items-start gap-1">
                    <div className="min-w-0 flex-1">
                      <div title={s} className="truncate text-2xs font-semibold leading-tight text-ink">{place}. {s}</div>
                      <div className={cx('text-2xs font-medium', st === 'Done' ? 'text-emerald-700' : st === 'In progress' ? 'text-brand' : 'text-muted')}>{st}</div>
                    </div>
                    {movable && (
                      <button type="button" aria-label={`Move stage ${s}`} title="Drag to move this stage (or use the left and right keys)"
                        className="shrink-0 cursor-[inherit] touch-none rounded-md px-1 text-xs leading-none text-muted hover:text-ink"
                        onKeyDown={(e) => nudgeStage(e, stageNames, s, 'ArrowLeft', 'ArrowRight')}
                        onPointerDown={(e) => { if (e.pointerType !== 'mouse') startStageDrag(e, strip, stripRef, 'x', stageNames, s); }}><Glyph name="grip" /></button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      )}
      <ErrorNotice error={error || tasks.error} />

      {/* Task view switcher (List / Kanban / Calendar / Gantt) */}
      <div className="mb-3 sm:mb-4 flex flex-wrap items-center justify-between gap-2">
        <Segmented
          size="sm"
          label="Project tasks view"
          value={taskView}
          onChange={setTaskView}
          options={[
            { value: 'list', label: 'List' },
            { value: 'kanban', label: 'Board' },
            { value: 'calendar', label: 'Calendar' },
            { value: 'gantt', label: 'Gantt' },
          ]}
        />
      </div>

      {taskView !== 'list' && (
        <div className="mb-3">
          {taskView === 'kanban' ? (
            <TaskBoard
              tasks={list}
              allTasks={list}
              projectById={projectMap}
              people={people}
              canWriteProject={() => canWrite}
              busy={busy}
              onTaskClick={(t) => setEditingTask(t)}
              onStatusChange={changeTaskStatus}
              onAddTask={
                canWrite
                  ? (workState) =>
                      setEditingTask({
                        project_id: p.id,
                        stage: prog.next?.stage || stageNames[0] || 'Tasks',
                        work_state: workState,
                      })
                  : null
              }
            />
          ) : taskView === 'calendar' ? (
            <ProjectsCalendar cards={projectCard} onTask={(t) => setEditingTask(t)} />
          ) : (
            <GanttChart
              cards={projectCard}
              people={people}
              singleProject
              canWriteProject={() => canWrite}
              onTaskClick={(t) => setEditingTask(t)}
              onUpdateTask={(task, patch) => saveTask(task, patch)}
              onAddTask={
                canWrite
                  ? (_project, dates) =>
                      setEditingTask({
                        project_id: p.id,
                        stage: prog.next?.stage || stageNames[0] || 'Tasks',
                        work_state: 'todo',
                        ...dates,
                      })
                  : null
              }
            />
          )}
        </div>
      )}

      <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-3 sm:space-y-4">
          {taskView === 'list' && listedStages.length > 0 && <div ref={sectionsRef} className="space-y-3 sm:space-y-4">{listedStages.map((s) => {
            const ts = list.filter((t) => stageLabel(t) === s);
            const doneCount = ts.filter((t) => t.done_at).length;
            const pct = Math.round((doneCount / ts.length) * 100);
            const isCollapsed = !!collapsed[s];
            return (
              <section key={s} data-stage={s}
                style={{ transform: sections.drag ? `translateY(${sections.shift(s)}px)` : undefined }}
                className={cx('overflow-hidden rounded-lg border bg-surface',
                  sections.drag?.id === s ? 'relative z-20 border-brand shadow-float ring-2 ring-brand/60' : 'border-line shadow-card',
                  sections.drag && 'select-none', sections.drag && sections.drag.id !== s && 'transition-transform duration-150')}>
                <div className={cx('flex items-stretch', !isCollapsed && 'border-b border-line bg-paper/35')}>
                {canWrite && listedStages.length > 1 && (
                  <button type="button" aria-label={`Move stage ${s} in the list`} title="Drag to move this stage (or use the up and down keys)"
                    className={cx('shrink-0 touch-none pl-2 pr-0.5 text-muted hover:text-ink', sections.drag?.id === s ? 'cursor-grabbing' : 'cursor-grab')}
                    onKeyDown={(e) => nudgeStage(e, listedStages, s, 'ArrowUp', 'ArrowDown')}
                    onPointerDown={(e) => startStageDrag(e, sections, sectionsRef, 'y', listedStages, s)}><Glyph name="grip" /></button>
                )}
                <button
                  type="button"
                  onClick={() => toggleStage(s)}
                  aria-expanded={!isCollapsed}
                  className="flex min-w-0 flex-1 items-center justify-between gap-2 px-3 py-2 text-left transition hover:bg-paper/60"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="w-3 shrink-0 text-2xs text-muted" aria-hidden="true">
                      <Caret open={!isCollapsed} />
                    </span>
                    <Heading as="h2" className="truncate">{s}</Heading>
                    <span className="chip shrink-0 bg-paper tabular-nums text-muted ring-1 ring-inset ring-line">
                      {doneCount}/{ts.length}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <div className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-paper ring-1 ring-inset ring-line/70 sm:block">
                      <div className={cx('h-full rounded-full transition-all', pct === 100 ? 'bg-emerald-600' : 'bg-brand')} style={{ width: `${pct}%` }} />
                    </div>
                    {pct === 100 ? (
                      <Tag tone="success">Complete</Tag>
                    ) : (
                      <Tag tone={pct> 0 ? 'accent' : 'neutral'} className="tabular-nums">{pct}%</Tag>
                    )}
                  </div>
                </button>
                </div>
                {!isCollapsed && (
                  <ul className="divide-y divide-line/80">
                    {ts.map((t) => {
                      const late = !t.done_at && t.due_on && daysUntil(t.due_on) < 0;
                      const dueSoon = !t.done_at && !late && t.due_on && daysUntil(t.due_on) <= 3;
                      const isNext = !t.done_at && prog.next?.id === t.id;
                      const assignee = t.owner_contact_id ? contactName(t.owner_contact_id) : t.data?.owner;
                      return (
                        <li
                          key={t.id}
                          ref={el=>{if(el && hashQuery().task===t.id)el.scrollIntoView({block:'center'});}}
                          className={cx(
                            'flex items-center gap-2 px-3 py-1.5 transition',
                            late ? 'bg-rose-50 hover:bg-rose-100/70' : 'hover:bg-paper/45',
                            hashQuery().task===t.id && 'bg-brand-soft/50',
                          )}
                        >
                          <label className="flex h-7 w-6 shrink-0 cursor-pointer items-center justify-center sm:h-5 sm:w-5">
                            <input
                              type="checkbox"
                              checked={!!t.done_at}
                              disabled={!canWrite}
                              onChange={() => toggle(t)}
                              aria-label={`Done: ${t.name}`}
                              className="h-4 w-4 cursor-pointer rounded-md accent-brand"
                            />
                          </label>
                          <button type="button" onClick={() => setEditingTask(t)} className="min-w-0 flex-1 py-0.5 text-left">
                            <div className={cx('truncate text-sm font-medium leading-snug', t.done_at ? 'text-muted line-through' : 'text-ink')}>{t.name}</div>
                            <BlockedBy task={t} byId={new Map(list.map((x) => [x.id, x]))} />
                            {t.data?.evidence?.length > 0 && <div className="truncate text-2xs text-muted">Needs: {t.data.evidence.join(', ')}</div>}
                          </button>
                          <StatusBox task={t} disabled={!canWrite||busy} onChange={(next)=>changeTaskStatus(t,next)} className="w-[76px] shrink-0 sm:w-[104px]" />
                          <span className="hidden w-[130px] shrink-0 md:block">
                            <TaskField field="assignee" task={t} people={people} canWrite={canWrite} onSave={saveField}>
                              <span title={assignee || 'Unassigned'} className="inline-flex min-w-0 items-center gap-1.5 text-2xs font-medium text-muted">
                                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-soft text-2xs font-bold text-brand ring-1 ring-brand/15">
                                  {assignee ? initials(assignee) : '–'}
                                </span>
                                <span className="max-w-[96px] truncate">{assignee || 'Unassigned'}</span>
                              </span>
                            </TaskField>
                          </span>
                          <span className="w-[92px] shrink-0"><TaskField field="due_on" task={t} canWrite={canWrite} onSave={saveField}>
                          <span
                            className={cx(
                              'inline-flex w-[78px] shrink-0 whitespace-nowrap items-center justify-center rounded-md px-1.5 py-0.5 text-2xs font-medium tabular-nums',
                              late
                                ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-500/20'
                                : dueSoon
                                  ? 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-500/20'
                                  : t.done_at
                                    ? 'bg-paper text-muted'
                                    : 'bg-paper text-ink ring-1 ring-inset ring-line',
                            )}
                          >
                            {t.due_on ? dayMonth(t.due_on) : 'No date'}
                          </span></TaskField></span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}</div>}
          {report('budget', <Budget budget={budget} changed={()=>refresh(v=>v+1)} p={p} onLinked={project.reload} />)}
          {report('lines', <BudgetLines budget={budget} p={p} canWrite={canWrite} />)}
          {report('review', <ProjectReview key={revision} p={p} canWrite={canWrite} onSaved={project.reload} />)}
        </div>
        <div className="space-y-3 sm:space-y-4">
          {report('budget', <ProjectBudgetDonut budget={budget} />)}
          <ProjectNotes key={p.id + (p.updated_at || '')} project={p} canWrite={canWrite} reload={project.reload}/>
          <DriveFiles recordType="project" recordId={p.id} canWrite={canWrite} title="Photos and evidence" compact />
        </div>
      </div>
      {canWrite && (
        <div className="mt-3 space-y-3 sm:mt-4 sm:space-y-4">
          <HiddenReports reports={PROJECT_REPORTS.filter((r) => hidden.includes(r.id))} onShow={(key) => showReport(key, true)} />
          <Button disabled={busy} onClick={()=>archive(false)}>Archive project</Button>
        </div>
      )}
      {editingTask && (
        <TaskEditorModal
          key={editingTask.id || 'new'}
          task={editingTask}
          projects={[p]}
          rows={list}
          people={people}
          canWrite={canWrite}
          isOwner={session.isOwner}
          onOneShot={editingTask.id && session.can('recipes') ? () => chooseOneShot({ type: 'task', id: editingTask.id, name: editingTask.name }) : null}
          onClose={() => setEditingTask(null)}
          onSave={async (patch) => {
            if (Object.keys(patch).length) await saveTask(editingTask, patch);
            setEditingTask(null);
          }}
          onDelete={async () => {
            await api.del(`/api/tasks/${editingTask.id}`);
            tasks.setData((l) => (l || []).filter((t) => t.id !== editingTask.id));
            setEditingTask(null);
          }}
          onComment={replaceTask}
          onMoved={() => tasks.reload()}
        />
      )}
    </>
  );
}

function ProjectBudgetDonut({ budget }) {
  if (budget.loading && !budget.data) {
    return <Card title="Budget vs actual"><Loading /></Card>;
  }
  if (budget.error || !budget.data) return null;
  const { rows = [], totals = {} } = budget.data;
  const totalBudget = Number(totals.budget) || 0;
  const totalActual = Number(totals.actual) || 0;
  const hasData = totalBudget > 0 || totalActual > 0;
  const pct = totalBudget > 0 ? Math.round((totalActual / totalBudget) * 100) : totalActual > 0 ? 100 : 0;
  const clamped = Math.max(0, Math.min(100, pct));
  const r = 36;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped / 100);
  const stroke = pct > 100 ? '#E11D48' : pct > 85 ? '#F59E0B' : '#059669';

  return (
    <Card title="Budget vs actual">
      {!hasData ? (
        <p className="text-xs text-muted">Add budget lines below to track spend vs budget.</p>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-2">
            <div>
              <div className="text-2xs font-medium uppercase tracking-wide text-muted">Total budget</div>
              <div className="font-display text-base font-bold leading-tight tabular-nums text-ink">{money(totalBudget)}</div>
            </div>
            <div>
              <div className="text-2xs font-medium uppercase tracking-wide text-muted">Spent to date</div>
              <div className={cx('font-display text-base font-bold leading-tight tabular-nums', pct > 100 ? 'text-rose-700' : 'text-ink')}>
                {money(totalActual)}
              </div>
            </div>
            {rows.slice(0, 2).map((row) => (
              <div key={row.category} className="flex items-center justify-between gap-1 text-2xs">
                <span className="truncate text-muted">{row.category}</span>
                <span className="shrink-0 font-medium tabular-nums text-ink">
                  {money(row.actual)} / {money(row.budget)}
                </span>
              </div>
            ))}
          </div>
          <div className="relative flex h-[92px] w-[92px] shrink-0 items-center justify-center">
            <svg viewBox="0 0 88 88" className="h-[92px] w-[92px] -rotate-90" aria-hidden="true">
              <circle cx="44" cy="44" r={r} fill="none" stroke={CHART.grid} strokeWidth="8.5" />
              <circle
                cx="44"
                cy="44"
                r={r}
                fill="none"
                stroke={stroke}
                strokeWidth="8.5"
                strokeLinecap="round"
                strokeDasharray={circ}
                strokeDashoffset={offset}
              />
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className={cx('font-display text-base font-bold leading-none tabular-nums', pct > 100 ? 'text-rose-700' : 'text-ink')}>
                {pct}%
              </span>
              <span className="mt-0.5 text-2xs font-medium leading-none tabular-nums text-muted">
                {pct > 100 ? 'over' : 'spent'}
              </span>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

function BudgetLines({ budget, p, canWrite }) {
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const catOptions = [{ value: '', label: 'Choose…' }, ...(lists.data?.cost_categories || []).map((c) => ({ value: c, label: c }))];
  return (
    <RecordSection title="Budget lines" path="project-budget" query={{ project_id: p.id, sort: 'position' }}
      fields={[
        { key: 'category', label: 'Category', type: 'select', required: true, options: catOptions },
        { key: 'description', label: 'What for', hint: 'e.g. kitchen, rewire, skip hire' },
        { key: 'amount', label: 'Budget (£)', type: 'money', required: true },
        { key: 'capital_or_revenue', label: 'Capital or revenue', type: 'select', options: [{ value: '', label: 'Not set' }, { value: 'capital', label: 'Capital' }, { value: 'revenue', label: 'Revenue' }] },
      ]}
      defaults={{ project_id: p.id }} canWrite={canWrite} addLabel="Add budget line" onChange={budget.reload}
      columns={[
        { key: 'category', label: 'Category' },
        { wrap: true, className: 'min-w-[200px]', key: 'description', label: 'What for', render: (b) => b.description || '—' },
        { key: 'amount', label: 'Budget', align: 'right', render: (b) => money(b.amount) },
      ]} />
  );
}

// Allocation changes the local project reference only.
function Budget({ budget, p, changed, onLinked }) {
  const [adding, setAdding] = useState(false);
  const {isOwner, can} = useSession();
  const [problem,setProblem] = useState(null);
  const [busy,setBusy] = useState(false);
  const [selectedPropId, setSelectedPropId] = useState('');
  const [linkingProp, setLinkingProp] = useState(false);
  const needsPropLink = adding && !(p.property_id || budget.data?.property_id) && !p.data?.baseline;
  const entityProps = useLoad(
    () => (needsPropLink ? api.get('/api/properties', { entity_id: p.entity_id, sort: 'name' }) : Promise.resolve([])),
    `${p.entity_id}-${needsPropLink}`,
  );
  const linkProperty = async () => {
    if (!selectedPropId) return;
    setLinkingProp(true);
    setProblem(null);
    try {
      await api.patch(`/api/projects/${p.id}`, { property_id: selectedPropId });
      setSelectedPropId('');
      await Promise.all([budget.reload(), onLinked?.()]);
    } catch (e) {
      setProblem(e);
    } finally {
      setLinkingProp(false);
    }
  };
  async function allocate(line) {
    const refund = !line.project_id && line.amount > 0;
    if (refund && !(await confirmDialog({
      title: 'Confirm refund',
      message: `Confirm ${money(line.amount)} is a refund for this project. It will reduce the recorded spend.`,
      confirmLabel: 'Confirm',
      cancelLabel: 'Cancel',
      danger: false,
    }))) return;
    setBusy(true);
    setProblem(null);
    try {
      await api.post('/api/investor/allocate',{project:p.id,line:line.id,remove:!!line.project_id,refund});
      await budget.reload();changed();
    } catch(e) { setProblem(e); } finally { setBusy(false); }
  }
  if (budget.loading && !budget.data) return <Loading />;
  if (budget.error) return <ErrorNotice error={budget.error} onRetry={budget.reload} />;
  const { rows, totals, ledger, property: linkedProperty, freeagentConnected } = budget.data;
  const effectivePropertyId = p.property_id || budget.data.property_id;
  const payments = [...(budget.data.available || []), ...ledger.filter(l=>l.source==="freeagent")];
  const pct = (r) => Math.max(0, Math.min(100, r.budget ? (r.actual / r.budget) * 100 : r.actual > 0 ? 100 : 0));
  return (
    <>
      <Card title="Budget vs actual" subtitle={`Spent ${money(totals.actual)} of ${money(totals.budget)}${totals.contingency ? `, plus ${money(totals.contingency)} contingency` : ''}`}
        actions={isOwner && can('finance') && <Button onClick={() => setAdding(!adding)}>{adding ? "Close payments" : "Allocate payments"}</Button>}>
        {totals.overWithContingency && <div className="mb-2.5"><Notice tone="danger">Over budget, even after contingency, by {money(totals.actual - totals.budget - totals.contingency)}.</Notice></div>}
        {!totals.overWithContingency && totals.overBudget && <div className="mb-2.5"><Notice tone="warning">Over the budget by {money(totals.actual - totals.budget)}, inside the contingency.</Notice></div>}
        {rows.length === 0 ? <p className="text-xs text-muted">Set a budget below, then allocate payments from FreeAgent.</p> : (
          <ul className="space-y-2.5">
            {rows.map((r) => (
              <li key={r.category}>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="font-medium text-ink">{r.category}{r.unbudgeted && <span className="ml-2 text-2xs font-normal text-amber-700">not in budget</span>}</span>
                  <span className="tabular-nums"><span className={r.over ? 'font-semibold text-rose-700' : ''}>{money(r.actual)}</span><span className="text-muted"> / {money(r.budget)}</span></span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-paper ring-1 ring-inset ring-line/60">
                  <div className={cx('h-1.5 rounded-full', r.over ? 'bg-rose-600' : pct(r) > 85 ? 'bg-amber-500' : 'bg-emerald-600')} style={{ width: `${pct(r)}%` }} />
                </div>
                <div className="mt-0.5 text-2xs text-muted">{r.over ? `${money(-r.remaining)} over` : `${money(r.remaining)} left`}{r.lines ? ` · ${r.lines} payment${r.lines === 1 ? '' : 's'}` : ''}</div>
              </li>
            ))}
          </ul>
        )}
        {ledger.length > 0 && (
          <details className="mt-2.5 text-xs">
            <summary>Payments ({ledger.length})</summary>
            <ul className="mt-1.5 divide-y divide-line/80">
              {ledger.map((l) => (
                <li key={l.id} className="flex justify-between gap-2 py-1">
                  <span className="min-w-0 truncate text-ink">{dayMonth(l.date)} · {l.description || l.category}</span>
                  <span className="shrink-0 tabular-nums font-medium">{money(-l.amount)}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>
      {adding && <Card title="Allocate FreeAgent payments" info="Select only costs and refunds for this project. Amounts stay in FreeAgent.">
        <ErrorNotice error={problem} />
        {!effectivePropertyId && (
          p.data?.baseline && p.deal_id ? (
            <p className="text-xs text-muted">
              This purchase project isn&apos;t linked to a portfolio property yet.{' '}
              <a href={`#/deal/${p.deal_id}?complete=1`} className="font-medium text-brand underline">
                Record completion &amp; link a property
              </a>
            </p>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-muted">Link this project to a property to see its FreeAgent payments:</p>
              <div className="flex flex-wrap items-end gap-2">
                <Select
                  label="Property"
                  className="min-w-[220px]"
                  value={selectedPropId}
                  onChange={setSelectedPropId}
                  options={[
                    { value: '', label: entityProps.loading ? 'Loading properties…' : 'Select property…' },
                    ...(entityProps.data || []).map((pr) => ({ value: pr.id, label: pr.name })),
                  ]}
                />
                <Button size="sm" variant="primary" disabled={!selectedPropId || linkingProp} onClick={linkProperty}>
                  {linkingProp ? 'Linking…' : 'Link property'}
                </Button>
              </div>
              {!entityProps.loading && (entityProps.data || []).length === 0 && (
                <p className="text-xs text-muted">
                  No properties found in this buyer yet.{' '}
                  <a href="#/portfolio/properties" className="text-brand underline">Add a property</a>
                </p>
              )}
            </div>
          )
        )}
        {effectivePropertyId && !freeagentConnected && (
          <p className="text-xs text-muted">
            FreeAgent is not connected for this buyer yet.{' '}
            <a href="#/settings/freeagent" className="text-brand underline">Connect FreeAgent in settings</a>
          </p>
        )}
        {effectivePropertyId && freeagentConnected && linkedProperty && !linkedProperty.freeagent_ref && (
          <p className="text-xs text-muted">
            Property <strong>{linkedProperty.name}</strong> is linked to this project, but needs a FreeAgent property/project reference.{' '}
            <a href="#/settings/freeagent" className="text-brand underline">Map it in FreeAgent settings</a>
          </p>
        )}
        {effectivePropertyId && freeagentConnected && (!linkedProperty || linkedProperty.freeagent_ref) && !payments.length && (
          <p className="text-xs text-muted">
            No unallocated FreeAgent payments found for {linkedProperty?.name || 'this property'}. Explain transactions to it in FreeAgent and sync in{' '}
            <a href="#/settings/freeagent" className="text-brand underline">FreeAgent settings</a>.
          </p>
        )}
        {payments.map(l=><div key={l.id} className="flex items-center gap-2 border-b border-line/80 py-1.5 text-xs last:border-b-0">
          <span className="min-w-0 flex-1 truncate">{l.date} · {l.description || l.category}</span>
          <span className="shrink-0 tabular-nums font-medium">{money(l.amount)}</span>
          <Button size="sm" disabled={busy} onClick={()=>allocate(l)}>{l.project_id ? 'Unlink' : l.amount > 0 ? 'Apply refund' : 'Allocate'}</Button>
        </div>)}
      </Card>}
    </>
  );
}

function ProjectNotes({project,canWrite,reload}) {
  const {isOwner, can} = useSession();
  const [description,setDescription]=useState(project.data?.description || '');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(null);
  async function submit(ai) {
    setBusy(true);setError(null);
    try {
      if(ai) setDescription((await api.post('/api/recipes/project-description',{name:project.name,description})).description);
      else {await api.patch('/api/projects/'+project.id,{data:{...project.data,description}});reload();}
    } catch(e){setError(e);} finally{setBusy(false);}
  }
  if(!canWrite && !description) return null;
  return <Card title="Project description">
    <ErrorNotice error={error}/>
    <TextBox disabled={!canWrite || busy} aria-label="Project description" rows={5} className="w-full" value={description} onChange={e=>setDescription(e.target.value)}/>
    {canWrite && <>
      <div className="mt-2 flex gap-2">{isOwner && <Button size="sm" disabled={busy} onClick={()=>submit(true)}>Help me draft</Button>}<Button size="sm" disabled={busy} onClick={()=>submit(false)}>Save</Button></div>
    </>}
  </Card>;
}

/** Actions > Edit project: rename it and change its details (F-251). The owning entity stays fixed. */
function EditProjectModal({ project, onClose, onSaved }) {
  const session = useSession();
  const [form, setForm] = useState({
    name: project.name || '',
    stage: project.stage || '',
    startOn: project.data?.startOn || '',
    property_id: project.property_id || '',
    description: project.data?.description || '',
    owner_user_id: project.owner_user_id ?? null,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const properties = (session.properties || []).filter((x) => x.entity_id === project.entity_id);
  const save = async () => {
    if (!form.name.trim()) return setError({ message: 'Give the project a name.' });
    setBusy(true);
    setError(null);
    try {
      const saved = await api.patch(`/api/projects/${project.id}`, {
        name: form.name.trim(),
        stage: form.stage.trim() || null,
        property_id: form.property_id || null,
        owner_user_id: form.owner_user_id,
        data: { ...project.data, startOn: form.startOn || null, description: form.description },
      });
      toastSaved();
      onSaved(saved);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open title="Edit project" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save project'}</Button></>}>
      <div className="space-y-3">
        <ErrorNotice error={error} />
        <TextInput label="Project name" value={form.name} onChange={set('name')} autoFocus />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Stage" value={form.stage} onChange={set('stage')} placeholder="e.g. Refurb" />
          <TextInput label="Start date" type="date" value={form.startOn} onChange={set('startOn')} />
        </div>
        <Select label="Property" value={form.property_id} onChange={set('property_id')}
          options={[{ value: '', label: 'No property yet' }, ...properties.map((x) => ({ value: x.id, label: x.name }))]} />
        <OwnerField value={form.owner_user_id} onChange={set('owner_user_id')} />
        <TextArea label="Description" rows={4} value={form.description} onChange={set('description')} />
      </div>
    </Modal>
  );
}
