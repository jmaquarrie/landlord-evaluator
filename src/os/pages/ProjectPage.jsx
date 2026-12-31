import { isGeneral } from '../../lib/generalProject.js';
import ComposeEmail from '../components/ComposeEmail.jsx';
import RecordEmails from '../components/RecordEmails.jsx';
import RecordCalls from '../components/RecordCalls.jsx';
import { BlockedBy, offerMove } from '../components/TaskChain.jsx';
import { waitingIds } from '../../lib/taskChain.js';
import { PROJECT_TABS, findSection } from '../../lib/pageSections.js';
import SourceEmails from '../components/SourceEmails.jsx';
import EventLink from '../components/EventLink.jsx';
import RecordRecipe from '../components/RecordRecipe.jsx';
import { chooseOneShot } from '../components/OneShotChooser.jsx';
import { useStore } from '../../state/store.jsx';
import { hashQuery, navigate } from '../../router.js';
import { useMemo, useRef, useState } from 'react';
import { Button, Card, CardCorner, IconButton, Notice, Segmented, Select, Tag, TextArea, TextInput, cx, Avatar, Row, Heading, Caret, TextBox, Glyph, Answer, LinePicture, Stat, TextButton } from '../../components/ui.jsx';
import { toastSaved } from '../toast.js';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import RecordPage, { Details, InlineRow } from '../components/RecordPage.jsx';
import RecordSummary from '../components/RecordSummary.jsx';
import QuickNote from '../components/QuickNote.jsx';
import RecordOwner from '../components/RecordOwner.jsx';
import { EntityChip, ErrorNotice, RecordError, Loading, RequireServer, SkeletonDetail } from '../components.jsx';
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
import FormModal, { Fields } from '../components/FormModal.jsx';

const SOON = 14; // days: a later stage opens by itself when something in it can start and is due by then

function ProjectWhatsApp({ id }) {
  const threads = useLoad(() => api.get('/api/whatsapp/threads', { project_id: id, limit: 1000 }), 'project-wa-' + id);
  if (threads.error) return <ErrorNotice error={threads.error} onRetry={threads.reload} />;
  if (!threads.data?.length) return null;
  return <Card title="WhatsApp"><ul className="divide-y divide-line">{threads.data.map((thread) => (
    <li key={thread.thread_phone} className="py-2">
      <a className="block truncate text-sm underline" href={'#/whatsapp/' + encodeURIComponent(thread.thread_phone)}>
        {thread.contact_name || thread.sender_name || thread.thread_phone} · {thread.last_message}
      </a>
    </li>
  ))}</ul></Card>;
}

export default function ProjectPage({ id, tab }) {
  return (
    <RequireServer title="Project">
      <Project id={id} address={tab} />
    </RequireServer>
  );
}

function Project({ id, address }) {
  const session = useSession();
  const { syncNow } = useStore();
  const [compose, setCompose] = useState(false);
  const project = useLoad(() => api.get(`/api/projects/${id}`), id);
  const hidden = hiddenReports(project.data?.data);
  const budgetId = !isGeneral(id) && project.data && !project.data.deleted_at && !(hidden.includes('budget') && hidden.includes('lines')) ? id : null;
  const budget = useLoad(() => budgetId ? api.get(`/api/projects/${budgetId}/budget`) : null, budgetId);
  const tasks = useLoad(() => api.get('/api/tasks', { project_id: id, sort: 'created_at', dir:'asc' }), id);
  const template = useLoad(() => (project.data?.template_id ? api.get(`/api/config/templates/${project.data.template_id}`) : Promise.resolve(null)), project.data?.template_id);
  const contacts = useLoad(() => api.get('/api/contacts', { sort: 'name', limit: 2000, fields: 'summary' }), 'contacts');
  const [revision,refresh]=useState(0);
  const [editingTask, setEditingTask] = useState(null);
  const [editingProject, setEditingProject] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pressed, setPressed] = useState({}); // stages opened or closed since the page opened
  const [restOpen, setRestOpen] = useState({}); // stages showing their waiting and finished tasks too
  const [every, setEvery] = useKept('project:every', false);
  const [stageFolds, setStageFolds] = useKept(`project:${id}:stages`, {}); // what you opened or closed yourself
  const [taskView, setTaskView] = useKept('project:view', 'list');
  const people = useMemo(() => new Map((contacts.data || []).map((c) => [c.id, c.name])), [contacts.data]);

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

  if (project.loading) return <SkeletonDetail />;
  if (project.error) return <RecordError error={project.error} name="Project" onRetry={project.reload} back={{ label: 'projects', href: '#/tasks' }} />;
  // The template gives the order of the stages. Without it the wrong one opens, then closes again.
  if (project.data.template_id && template.loading) return <SkeletonDetail />;
  const p = project.data;
  const canWrite = session.canWrite(p.entity_id);
  const list = [...(tasks.data || [])].sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
  const archive = async permanent => {
    if (!await confirmDialog({title:permanent ? 'Delete this project for good?' : 'Archive this project?',
      message:permanent ? 'Its tasks and budgets go too. You can’t undo this.' : 'It and its tasks are hidden until you bring them back.',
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
  // The stage you are in is open, and any later one with something to start soon. The rest are one line each.
  const waiting = waitingIds(list);
  const ready = (t) => !t.done_at && !waiting.has(t.id);
  const target = list.find((t) => t.id === hashQuery().task);
  const currentStage = listedStages.find((s) => list.some((t) => stageLabel(t) === s && !t.done_at));
  const startsOpen = (s) => s === currentStage || list.some((t) => stageLabel(t) === s && ready(t) && t.due_on && daysUntil(t.due_on) <= SOON);
  const isClosed = (s) => pressed[s] ?? (every || (target && stageLabel(target) === s) ? false : stageFolds[s] ?? !startsOpen(s));
  const toggleStage = (s) => {
    const closed = !isClosed(s);
    if (!every) setStageFolds((prev) => ({ ...prev, [s]: closed }));
    setPressed((prev) => ({ ...prev, [s]: closed }));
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

  const go = 'text-ink underline decoration-edge underline-offset-2';
  const row = (label, value) => value && <Row key={label} label={label} value={value} />;
  const property = session.properties?.find((x) => x.id === p.property_id)?.name;
  const base = p.data?.baseline;
  const tabs = PROJECT_TABS.filter(t=>!isGeneral(p.id)||t.id!=='budget').filter((t) => t.id !== 'messages' || (session.isOwner && (session.canOpen('email') || session.canOpen('calls')))).map((t) => (t.id === 'tasks' ? { ...t, count: list.filter((x) => !x.done_at).length || undefined } : t));
  const tab = findSection(tabs, address).tab.id;
  const hiddenHere = (ids) => canWrite && <HiddenReports reports={PROJECT_REPORTS.filter((x) => ids.includes(x.id) && hidden.includes(x.id))} onShow={(key) => showReport(key, true)} />;
  return (
    <RecordPage name={p.name} tabs={tabs} active={tab} onTab={(t) => navigate(`/project/${p.id}${t === 'tasks' ? '' : `/${t}`}`)}
      subtitle={`Started ${dayMonth(p.data?.startOn)}${template.data ? ` · template "${template.data.name}" v${template.data.version}` : ''}`}
      tags={p.entity_id && <EntityChip id={p.entity_id} />}
      actions={<>
        {canWrite && <Button onClick={() => setEditingTask({ project_id: p.id, stage: prog.next?.stage || stageNames[0] || 'Tasks', work_state: 'todo' })}>Add task</Button>}
        <QuickNote type="project" record={p} canWrite={canWrite} onSaved={() => { project.reload(); tasks.reload(); }} />
        <RecordRecipe type="project" record={p} last={canWrite && !isGeneral(p.id) && <Button variant="danger" disabled={busy} onClick={() => archive(false)}>Archive project</Button>}>
          {canWrite && !isGeneral(p.id) && <Button onClick={() => setEditingProject(true)}>Edit project</Button>}
          {canWrite && <EventLink />}
          {session.isOwner && repairActions(repair)}
        </RecordRecipe>
        <RecordOwner path="projects" id={p.id} owner={p.owner_user_id} canWrite={canWrite} onSaved={project.reload} />
      </>}
      note={<SourceEmails type="projects" id={p.id} />}
      details={<Details rows={[
          <InlineRow
            key="status"
            label="Status"
            field="status"
            type="select"
            options={[
              { value: 'active', label: 'Active' },
              { value: 'on_hold', label: 'On hold' },
              { value: 'completed', label: 'Completed' },
              { value: 'archived', label: 'Archived' },
            ]}
            value={p.status || 'active'}
            canEdit={canWrite}
            onSave={async (patch) => {
              const saved = await api.patch(`/api/projects/${p.id}`, patch);
              project.setData(saved);
              toastSaved('Project updated');
            }}
          />,
          <InlineRow
            key="target_end"
            label="Target finish"
            field="target_end"
            type="date"
            value={p.target_end || ''}
            display={p.target_end ? dayMonth(p.target_end) : '—'}
            canEdit={canWrite}
            onSave={async (patch) => {
              const saved = await api.patch(`/api/projects/${p.id}`, patch);
              project.setData(saved);
              toastSaved('Project updated');
            }}
          />,
          row('Property', p.property_id && <a className={go} href={'#/property/' + p.property_id}>{property || 'Property'}</a>),
          row('Bought from', p.deal_id && <a className={go} href={'#/deal/' + p.deal_id}>Original deal</a>),
          row('Purchase', p.deal_id && !p.property_id && <a className={go} href={'#/deal/' + p.deal_id + '?complete=1'}>Record completion</a>),
          row('Work', <a className={go} href={'#/tasks/' + id}>Tasks and subtasks</a>),
          row('Cash in when bought', base && money(base.brr.cashIn)),
          row('Cash a month when bought', base && (base.monthly == null ? 'Rent or valuation missing' : money(base.monthly))),
          row('Appraisal saved', base && dayMonth(base.on)),
        ]} />}>
      {undoBar}
      {editingProject && <EditProjectModal project={p} onClose={() => setEditingProject(false)} onSaved={(saved) => { project.setData(saved); setEditingProject(false); }} />}
      <ErrorNotice error={error || tasks.error} />
      {tab === 'tasks' && <>
      <RecordSummary type="project" id={p.id} />
      {session.isOwner && <RepairNeeds {...repair} />}
      {list.length > 0 && (
        <div>
          <Answer label="Against the plan" {...standing}
            picture={!finished && <LinePicture max={100} fill={overallPct}
              says={`${overallPct}% of the tasks are done${timePct == null ? '' : ` and ${timePct}% of the time has gone`}.`}
              marks={[timePct != null && { at: timePct, label: 'Time gone', value: `${timePct}%` }, { at: overallPct, label: 'Tasks done', value: `${overallPct}%`, below: true }].filter(Boolean)} />}
            figures={<>
              <Stat label="Tasks done" value={`${prog.done} of ${prog.total}`} hint={prog.late ? `${prog.late} late` : null} />
              {!isGeneral(p.id) && !hidden.includes('budget') && <Stat label="Spent" href={`#/project/${p.id}/budget`} value={money(budget.data?.totals?.actual || 0)} hint={budget.data?.totals?.budget ? `of ${money(budget.data.totals.budget)}` : 'No budget set'}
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
                {canWrite && <Button disabled={busy} aria-label={`Mark ${prog.next.name} done`} onClick={() => toggle(prog.next)}>Mark done</Button>}
              </div>
            )}
          </Answer>
        </div>
      )}
      {stageNames.length > 0 && (
        <section className="panel p-3 sm:p-4">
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
      {p.data?.description && (
        <details className="panel-inset px-3 py-2 text-sm">
          <summary className="cursor-pointer font-medium text-ink">Project notes</summary>
          <p className="mt-1.5 whitespace-pre-wrap text-muted">{p.data.description}</p>
        </details>
      )}
      {/* Task view switcher (List / Kanban / Calendar / Gantt) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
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
        {taskView === 'list' && list.some((t) => !ready(t)) && (
          <TextButton aria-pressed={every} onClick={() => { setEvery(!every); setPressed({}); setRestOpen({}); }}>{every ? 'Show what’s ready' : 'Show every task'}</TextButton>
        )}
      </div>

      {taskView !== 'list' && (
        <div>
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

      <div className="space-y-3 sm:space-y-4">
          {taskView === 'list' && listedStages.length > 0 && <div ref={sectionsRef} className="space-y-3 sm:space-y-4">{listedStages.map((s) => {
            const ts = list.filter((t) => stageLabel(t) === s);
            const doneCount = ts.filter((t) => t.done_at).length;
            const pct = Math.round((doneCount / ts.length) * 100);
            const isCollapsed = isClosed(s);
            const canStart = ts.filter(ready);
            const held = ts.filter((t) => waiting.has(t.id)).length;
            const showRest = every || (restOpen[s] ?? (!!target && ts.includes(target) && !ready(target)));
            const shown = showRest ? ts : canStart;
            return (
              <section key={s} data-stage={s}
                style={{ transform: sections.drag ? `translateY(${sections.shift(s)}px)` : undefined }}
                className={cx('overflow-hidden rounded-xl border bg-surface',
                  sections.drag?.id === s ? 'relative z-20 border-brand shadow-float ring-2 ring-brand/60' : 'border-line',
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
                    <div className="hidden h-1.5 w-14 overflow-hidden rounded-full border border-line bg-paper sm:block">
                      <div className={cx('h-full rounded-full transition-all', pct === 100 ? 'bg-emerald-600' : 'bg-brand')} style={{ width: `${pct}%` }} />
                    </div>
                    {pct === 100 ? (
                      <Tag tone="success">Complete</Tag>
                    ) : (
                      <Tag tone={canStart.length ? 'accent' : 'neutral'} className="tabular-nums">{canStart.length ? `${canStart.length} ready` : 'Waiting'}</Tag>
                    )}
                  </div>
                </button>
                </div>
                {!isCollapsed && (
                  <ul className="divide-y divide-line">
                    {shown.map((t) => {
                      const late = !t.done_at && t.due_on && daysUntil(t.due_on) < 0;
                      const dueSoon = !t.done_at && !late && t.due_on && daysUntil(t.due_on) <= 3;
                      const assignee = t.owner_contact_id ? contactName(t.owner_contact_id) : t.data?.owner;
                      return (
                        <li
                          key={t.id}
                          ref={el=>{if(el && hashQuery().task===t.id)el.scrollIntoView({block:'center'});}}
                          className={cx(
                            'flex items-center gap-2 px-3 py-1.5 transition',
                            'hover:bg-paper/60',
                            hashQuery().task===t.id && 'bg-paper',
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
                            <div className={cx('text-sm font-medium leading-snug sm:truncate', t.done_at ? 'text-muted line-through' : 'text-ink')}>{t.name}</div>
                            <BlockedBy task={t} byId={new Map(list.map((x) => [x.id, x]))} />
                            {t.data?.evidence?.length > 0 && <div className="truncate text-2xs text-muted">Needs: {t.data.evidence.join(', ')}</div>}
                          </button>
                          <StatusBox task={t} disabled={!canWrite||busy} onChange={(next)=>changeTaskStatus(t,next)} className="w-[76px] shrink-0 sm:w-[104px]" />
                          <span className="hidden w-[130px] shrink-0 md:block">
                            <TaskField field="assignee" task={t} people={people} canWrite={canWrite} onSave={saveField}>
                              <span title={assignee || 'Unassigned'} className="inline-flex min-w-0 items-center gap-1.5 text-xs text-ink">
                                <Avatar name={assignee} size="xs" />
                                <span className="max-w-[96px] truncate">{assignee || 'Unassigned'}</span>
                              </span>
                            </TaskField>
                          </span>
                          <span className="w-[92px] shrink-0"><TaskField field="due_on" task={t} canWrite={canWrite} onSave={saveField}>
                          <span className={cx('inline-flex w-[78px] whitespace-nowrap text-xs tabular-nums', late ? 'font-medium text-rose-700' : dueSoon ? 'font-medium text-amber-800' : t.due_on && !t.done_at ? 'text-ink' : 'text-muted')}>
                            {t.due_on ? dayMonth(t.due_on) : 'No date'}
                          </span></TaskField></span>
                        </li>
                      );
                    })}
                    {!every && canStart.length < ts.length && (
                      <li className="px-3 py-1.5">
                        <TextButton tone="muted" className="inline-flex items-center gap-1.5" aria-expanded={showRest} onClick={() => setRestOpen((prev) => ({ ...prev, [s]: !showRest }))}>
                          <Caret open={showRest} /> {[held && `${held} waiting for another task`, doneCount && `${doneCount} done`].filter(Boolean).join(' · ')}
                        </TextButton>
                      </li>
                    )}
                    {canWrite && (
                      <li className="px-3 py-1.5">
                        <TextButton tone="muted" className="inline-flex items-center gap-1.5" onClick={() => setEditingTask({ project_id: p.id, stage: s, work_state: 'todo' })}>
                          <Glyph name="add" />Add task
                        </TextButton>
                      </li>
                    )}
                  </ul>
                )}
              </section>
            );
          })}</div>}
      </div>
      </>}
      {tab === 'messages' && <>
        {session.canOpen('email') && <RecordEmails query={{ project_id: id }} name={p.name} empty="No linked project or task emails yet."
          actions={<Button onClick={() => setCompose(true)}>New email</Button>} />}
        {session.canOpen('calls') && <RecordCalls query={{ project_id: id }} empty="No project or task calls yet." />}
        {session.canOpen('whatsapp') && <ProjectWhatsApp id={id} />}
        {compose && <ComposeEmail projectId={id} startSubject={p.name} close={() => setCompose(false)} />}
      </>}
      {tab === 'budget' && <>
        {report('budget', <Budget budget={budget} changed={() => refresh((v) => v + 1)} p={p} onLinked={project.reload} />)}
        {report('lines', <BudgetLines budget={budget} p={p} canWrite={canWrite} />)}
        {hiddenHere(['budget', 'lines'])}
      </>}
      {/* Kept on the page while you look at another tab, so a half-written description isn't lost. */}
      <div hidden={tab !== 'files'} className="space-y-4">
        <ProjectNotes key={p.id + (p.updated_at || '')} project={p} canWrite={canWrite} reload={project.reload} />
        <DriveFiles recordType="project" recordId={p.id} canWrite={canWrite} title="Files" />
      </div>
      {tab === 'review' && <>
        {report('review', <ProjectReview key={revision} p={p} canWrite={canWrite} onSaved={project.reload} />)}
        {hiddenHere(['review'])}
      </>}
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
    </RecordPage>
  );
}

function BudgetLines({ budget, p, canWrite }) {
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const catOptions = [{ value: '', label: 'Choose…' }, ...(lists.data?.cost_categories || []).map((c) => ({ value: c, label: c }))];
  return (
    <RecordSection title="Budget lines" path="project-budget" query={{ project_id: p.id, sort: 'position' }}
      fields={[
        { key: 'category', label: 'Category', type: 'select', required: true, need: 'a category', options: catOptions },
        { key: 'description', label: 'What for', full: true, hint: 'e.g. kitchen, rewire, skip hire' },
        { key: 'amount', label: 'Budget (£)', type: 'money', required: true, need: 'an amount' },
        { key: 'capital_or_revenue', more: true, label: 'Capital or revenue', type: 'select', options: [{ value: '', label: 'Not set' }, { value: 'capital', label: 'Capital' }, { value: 'revenue', label: 'Revenue' }] },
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
      title: `Is ${money(line.amount)} a refund for this project?`,
      message: 'It comes off what the project has spent.',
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
                <div className="flex items-center justify-between gap-2 text-sm leading-snug">
                  <span className="font-medium text-ink">{r.category}{r.unbudgeted && <span className="ml-2 text-2xs font-normal text-amber-700">not in budget</span>}</span>
                  <span className="tabular-nums"><span className={r.over ? 'font-semibold text-rose-700' : ''}>{money(r.actual)}</span><span className="text-muted"> / {money(r.budget)}</span></span>
                </div>
                <div className="mt-1 h-1.5 rounded-full border border-line bg-paper">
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
            <ul className="mt-1.5 divide-y divide-line">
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
              <a href={`#/deal/${p.deal_id}?complete=1`} className="font-medium text-ink underline decoration-edge underline-offset-2">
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
                <Button variant="primary" disabled={!selectedPropId || linkingProp} onClick={linkProperty}>
                  {linkingProp ? 'Linking…' : 'Link property'}
                </Button>
              </div>
              {!entityProps.loading && (entityProps.data || []).length === 0 && (
                <p className="text-xs text-muted">
                  No properties found in this owner yet.{' '}
                  <a href="#/portfolio/properties" className="text-ink underline decoration-edge underline-offset-2">Add a property</a>
                </p>
              )}
            </div>
          )
        )}
        {effectivePropertyId && !freeagentConnected && (
          <p className="text-xs text-muted">
            FreeAgent is not connected for this owner yet.{' '}
            <a href="#/settings/freeagent" className="text-ink underline decoration-edge underline-offset-2">Connect FreeAgent in settings</a>
          </p>
        )}
        {effectivePropertyId && freeagentConnected && linkedProperty && !linkedProperty.freeagent_ref && (
          <p className="text-xs text-muted">
            Property <strong>{linkedProperty.name}</strong> is linked to this project, but needs a FreeAgent property/project reference.{' '}
            <a href="#/settings/freeagent" className="text-ink underline decoration-edge underline-offset-2">Map it in FreeAgent settings</a>
          </p>
        )}
        {effectivePropertyId && freeagentConnected && (!linkedProperty || linkedProperty.freeagent_ref) && !payments.length && (
          <p className="text-xs text-muted">
            No unallocated FreeAgent payments found for {linkedProperty?.name || 'this property'}. Explain transactions to it in FreeAgent and sync in{' '}
            <a href="#/settings/freeagent" className="text-ink underline decoration-edge underline-offset-2">FreeAgent settings</a>.
          </p>
        )}
        {payments.map(l=><div key={l.id} className="flex items-center gap-2 border-b border-line py-1.5 text-xs last:border-b-0">
          <span className="min-w-0 flex-1 truncate">{l.date} · {l.description || l.category}</span>
          <span className="shrink-0 tabular-nums font-medium">{money(l.amount)}</span>
          <Button disabled={busy} onClick={()=>allocate(l)}>{l.project_id ? 'Unlink' : l.amount > 0 ? 'Apply refund' : 'Allocate'}</Button>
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
  const notes = project.data?.notes; // from Add note at the top
  return <>
  {notes && <Card title="Notes"><p className="whitespace-pre-wrap text-sm">{notes}</p></Card>}
  {(canWrite || description) && <Card title="Project description">
    <ErrorNotice error={error}/>
    <TextBox disabled={!canWrite || busy} aria-label="Project description" rows={5} className="w-full" value={description} onChange={e=>setDescription(e.target.value)}/>
    {canWrite && <>
      <div className="mt-2 flex gap-2">{isOwner && <Button disabled={busy} onClick={()=>submit(true)}>Help me draft</Button>}<Button disabled={busy} onClick={()=>submit(false)}>Save</Button></div>
    </>}
  </Card>}
  </>;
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
    <FormModal title="Edit project" owner={{ value: form.owner_user_id, onChange: set('owner_user_id') }} onClose={onClose} save={save} busy={busy} error={error} needs={!form.name.trim() && 'a name'}>
      <TextInput label="Name" value={form.name} onChange={set('name')} autoFocus />
      <Fields>
        <TextInput label="Stage" value={form.stage} onChange={set('stage')} placeholder="Refurb" />
        <TextInput label="Start date" type="date" value={form.startOn} onChange={set('startOn')} />
      </Fields>
      <Select label="Property" value={form.property_id} onChange={set('property_id')}
        options={[{ value: '', label: 'No property yet' }, ...properties.map((x) => ({ value: x.id, label: x.name }))]} />
      <TextArea label="Description" rows={3} value={form.description} onChange={set('description')} />
    </FormModal>
  );
}
