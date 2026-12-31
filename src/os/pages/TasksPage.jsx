import EventLink from '../components/EventLink.jsx';
import { BlockedBy, offerMove } from '../components/TaskChain.jsx';
import { blockersOf, waitingIds } from '../../lib/taskChain.js';
import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Avatar, Button, Card, EmptyState, IconButton, TextButton, cx, BackLink, Heading, Caret, Glyph, Tag } from '../../components/ui.jsx';
import { navigate, useNewLink } from '../../router.js';
import { rememberSequence } from '../../lib/recordSequence.js';
import { generalId, isGeneral } from '../../lib/generalProject.js';
import { chooseOneShot } from '../components/OneShotChooser.jsx';
import { useStore } from '../../state/store.jsx';
import { api, loadAll, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { ErrorNotice, PageHeader, RequireServer, ActionsMenu, SkeletonList } from '../components.jsx';
import { dayMonth, daysUntil } from '../format.js';
import { projectProgress } from '../summaries.js';
import { useKept, useKeptSet } from '../../lib/remembered.js';
import { rankOf } from '../../lib/reorder.js';
import {assigneeTop,assigneeValue, states, priorities, groupBy, outline, statusOf, statusPatch } from '../../lib/taskWorkspace.js';
import ListBar, { ListFrame } from '../components/ListBar.jsx';
import RecordDrawer from '../components/RecordDrawer.jsx';
import SortableTaskRows from '../components/SortableTaskRows.jsx';
import TaskField, { StatusBox } from '../components/TaskField.jsx';
import { PROJECT_KINDS, isProjectOfKind, latestDue, templatesOfKind } from '../../lib/projectKinds.js';
import { evaluateFilterRules, groupListRows } from '../../lib/filterEngine.js';
import { EMPTY_RULE_FILTER } from '../components/FilterBuilder.jsx';
import { useSavedViews } from '../useSavedViews.js';
import { promptDialog } from '../ConfirmDialog.jsx';
import { useUndo } from '../components/UndoBar.jsx';

import { money } from '../fields.js';

const named = (load, key) => lazy(() => load().then((m) => ({ default: m[key] })));
const NewProjectModal = named(() => import('./ProjectsPage.jsx'), 'NewProjectModal');
const ProjectsCalendar = named(() => import('./ProjectsPage.jsx'), 'ProjectsCalendar');
const GanttChart = lazy(() => import('../components/GanttChart.jsx'));
const TaskBoard = lazy(() => import('../components/TaskBoard.jsx'));
const TaskEditorModal = lazy(() => import('../components/TaskEditorModal.jsx'));
const PAGE_SIZE = 50;

const flags = {urgent:'text-rose-700',high:'text-amber-700',normal:'text-muted',low:'text-muted'};
const KIND_PATH = { '': '/tasks', tenant: '/tenant-projects', maintenance: '/maintenance' };
const KIND_TAG = { tenant: 'Tenant', maintenance: 'Maintenance' };
const path = id => id ? '/tasks/'+encodeURIComponent(id) : '/tasks';
const COL_DEFS = [
  { key: 'status', label: 'Status', icon: 'check', width: '130px' },
  { key: 'assignee', label: 'Assignee', icon: 'people', width: '130px' },
  { key: 'due_on', label: 'Due date', icon: 'calendar', width: '100px' },
  { key: 'priority', label: 'Priority', icon: 'flag', width: '100px' },
];
const grid = 'grid grid-cols-[minmax(0,1fr)_3rem_2rem] items-center gap-2 px-3 sm:px-5 md:grid-cols-[var(--task-cols)] md:items-stretch md:gap-0';
const lined = 'hidden min-w-0 items-center border-l border-line px-2.5 md:flex';
const VIEWS = { List: 'list', Board: 'board', Calendar: 'calendar', Gantt: 'gantt' };
const SORTS = [{ value: 'mine', label: 'My order' }, { value: 'created', label: 'Oldest first' }, { value: 'due', label: 'Due date' }, { value: 'priority', label: 'Priority' }];
const shapes = {
  Child:'M5 4v11h14m-5-5 5 5-5 5',
  Folder:'M3 6h7l2 2h9v12H3z',
  Flag:'M5 21V4c5-4 9 4 15 0v10c-6 4-10-4-15 0',
};
function Icon({name}) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" fill={name==='Flag'?'currentColor':'none'} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={shapes[name]}/></svg>;
}

function TaskAddMenu({ taskName, canSubtask, canOneShot, onSubtask, onOneShot }) {
  if (!canSubtask && !canOneShot) return null;
  return <ActionsMenu icon="add" label={`Add to ${taskName}`} items={[
    canSubtask && { label: 'Add subtask', onClick: onSubtask },
    canOneShot && { label: 'Enrol in a one-shot', onClick: onOneShot },
  ]} />;
}

// Property groups below the fold skip layout and paint until they are scrolled near, which
// keeps a long task list quick to open.
const OFFSCREEN = { contentVisibility: 'auto', containIntrinsicSize: 'auto 640px' };

export default function TasksPage(props) {
  const session = useSession();
  return <RequireServer title="Tasks"><Workspace key={JSON.stringify([session.me?.user?.id,session.entityId,session.property?.id,props.projectId])} {...props}/></RequireServer>;
}

function Workspace({projectId,taskId,only}) {
  const session = useSession();
  const {syncNow} = useStore();
  const filter = {...entityFilter(session),property_id:session.property?.id};
  const projects = useLoad(()=>loadAll('projects',filter),'projects');
  const templates = useLoad(()=>api.get('/api/config/templates',{kind:'project'}).catch(()=>[]),'project-templates');
  const propertiesLoad = useLoad(()=>loadAll('properties',{...entityFilter(session),sort:'name'}),'properties');
  const tasks = useLoad(()=>loadAll('tasks',projectId ? {project_id:projectId} : {}),'tasks');
  const contacts = useLoad(()=>loadAll('contacts',{sort:'name'}),'contacts');
  const projectCosts = useLoad(() => (session.can('finance') || session.isOwner ? api.get('/api/reports/project-costs', filter).catch(() => null) : Promise.resolve(null)), 'task-project-costs:' + JSON.stringify(filter));
  const [savedView,saveView] = useKept('tasks:view','List');
  const setView = next => {
    if (taskId) navigate(path(projectId));
    saveView(next);
  };
  const view = taskId ? 'List' : savedView;
  const [cols,setCols] = useKept('tasks:columns',{status:true,assignee:true,due_on:true,priority:true});
  const [search,setSearch] = useState('');
  const [hideDone,setHideDone] = useKept('tasks:hideDone',true);
  const [every,setEvery] = useKept('tasks:everyTask',false); // or only the tasks that can be started
  const [restOpen,setRestOpen] = useState(()=>new Set()); // projects showing their waiting tasks too
  const [status,setStatus] = useState('');
  const [owner,setOwner] = useState('');
  const [project,setProject] = useState('');
  const [ruleFilter,setRuleFilter] = useState(EMPTY_RULE_FILTER);
  const [groupByKey,setGroupByKey] = useKept('tasks:groupBy','');
  const [activeViewName,setActiveViewName] = useState('');
  const taskSavedViews = useSavedViews('tasks');
  const [showArchived,setShowArchived] = useState(false);
  const [visibleLimit,setVisibleLimit] = useState(PAGE_SIZE);
  const archive = useLoad(()=> (showArchived ? loadAll('projects',{...filter,archived:'true'}) : Promise.resolve(null)),'archived-projects-' + showArchived);
  const [sort,setSort] = useKept('tasks:sort','mine');
  useEffect(() => { setVisibleLimit(PAGE_SIZE); }, [search, status, owner, project, hideDone, groupByKey, sort, every, ruleFilter]);
  const [collapsed,setCollapsed] = useKeptSet('tasks:closedTasks');
  const [collapsedProjects,setCollapsedProjects] = useKeptSet('tasks:closedProjects');
  const [editor,setEditor] = useState(null);
  const [creating,setCreating] = useState(null); // null or { property_id, entity_id }
  const [asked,setAsked] = useState(false); // a new task was asked for before the projects had loaded
  useNewLink('task', ()=>setAsked(true));
  useNewLink('project', ({ property, entity })=>setCreating({ property_id: property || session.property?.id || '', entity_id: entity || session.entity?.id || '' }));
  const setOneShotTask=task=>chooseOneShot({ type:'task', id:task.id, name:task.name });
  const [error,setError] = useState(null);
  const [busy,setBusy] = useState(false);
  const [peekProjectId,setPeekProjectId] = useState(null);
  const [undoBar,offerUndo] = useUndo();
  const people = useMemo(()=>new Map((contacts.data || []).map(c=>[c.id,c.name])),[contacts.data]);
  const propById = useMemo(()=>new Map((propertiesLoad.data || []).map(pr=>[pr.id,pr])),[propertiesLoad.data]);
  const kindOf = p => Object.keys(PROJECT_KINDS).find(k=>isProjectOfKind(k,p,templates.data || []));
  const all = (projects.data || []).filter(p=>!only || kindOf(p)===only);
  const current = all.find(p=>p.id===projectId);
  const scope = projectId ? all.filter(p=>p.id===projectId) : all;
  const byProject = new Map(scope.map(p=>[p.id,p]));
  const writable = scope.filter(p=>session.canWrite(p.entity_id));
  const entities = session.entities.filter(e=>session.canWrite(e.id));
  const rows = (tasks.data || []).filter(t=>byProject.has(t.project_id));
  const byId = new Map(rows.map(t=>[t.id,t]));
  const waiting = waitingIds(rows,byId);
  const due = t => t.due_on && !t.done_at && daysUntil(t.due_on)<0;
  const person = t => people.get(t.owner_contact_id) || t.data?.owner;
  const taskFilterFields = useMemo(() => [
    { key: 'name', label: 'Task', type: 'text' },
    { key: 'status', label: 'Status', type: 'select', get: (t) => statusOf(t), options: Object.entries(states).map(([value, label]) => ({ value, label })) },
    { key: 'priority', label: 'Priority', type: 'select', options: Object.entries(priorities).map(([value, label]) => ({ value, label })) },
    { key: 'due_on', label: 'Due date', type: 'date' },
    { key: 'stage', label: 'Stage', type: 'text' },
    { key: 'assignee', label: 'Assignee', type: 'text', get: (t) => person(t) || '' },
  ], [people]);
  const baseMatches = rows.filter(t=>
    (!project || t.project_id===project) &&
    (t.id === taskId || !hideDone || !t.done_at) &&
    (!status || (status==='late' ? due(t) : status==='open' ? !t.done_at : statusOf(t)===status)) &&
    (!owner || (owner==='none' ? !t.owner_contact_id && !t.data?.owner : assigneeValue(t,session.me?.user)===owner)) &&
    [t.name,t.stage,t.description,person(t),byProject.get(t.project_id).name,...(t.tags||[])].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const matches = evaluateFilterRules(baseMatches, ruleFilter, taskFilterFields);
  if (sort==='mine') matches.sort((a,b)=>rankOf(a)-rankOf(b));
  if (sort==='created') matches.sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
  if (sort==='due') matches.sort((a,b)=>(a.due_on||'9').localeCompare(b.due_on||'9'));
  if (sort==='priority') matches.sort((a,b)=>Object.keys(priorities).indexOf(a.priority)-Object.keys(priorities).indexOf(b.priority));
  const filtered = Boolean(search || status || owner || project || ruleFilter?.rules?.length);
  const groups = groupBy(matches,'project_id');
  const totals = groupBy(rows,'project_id');
  const cards = scope.map(p=>({p,tasks:groups.get(p.id)||[],prog:projectProgress(totals.get(p.id)||[])})).filter(c=>!filtered || c.tasks.length || c.p.id===project);

  // Hierarchical grouping: Property -> Projects -> Tasks
  const propertyBuckets = useMemo(() => {
    const map = new Map();
    for (const c of cards) {
      const pid = c.p.property_id && propById.has(c.p.property_id) ? c.p.property_id : '__unassigned__';
      if (!map.has(pid)) map.set(pid, []);
      map.get(pid).push(c);
    }
    if (!filtered && session.property?.id && propById.has(session.property.id) && !map.has(session.property.id)) {
      map.set(session.property.id, []);
    }
    const entries = [...map.entries()].map(([pid, projCards]) => ({
      pid,
      property: pid === '__unassigned__' ? null : propById.get(pid),
      cards: projCards,
    }));
    entries.sort((a, b) => {
      if (a.pid === '__unassigned__') return 1;
      if (b.pid === '__unassigned__') return -1;
      return String(a.property?.name || '').localeCompare(String(b.property?.name || ''));
    });
    return entries;
  }, [cards, propById, filtered, session.property?.id]);

  const edit = editor;
  const linked = byId.has(taskId);
  useEffect(() => {
    if (linked) document.getElementById('linked-task-' + taskId)?.scrollIntoView({ block: 'center' });
  }, [taskId, linked]);
  const close = () => {setEditor(null); if (taskId) navigate(path(projectId));};
  // Offer General immediately, but only materialise it when a task is saved.
  const owners=entities.filter(e=>!session.entity || e.id===session.entity.id);
  const general = !projectId && !only ? owners.map(e=>({
    id:generalId(e.id),entity_id:e.id,name:owners.length>1?'General · '+e.name:'General',stage:'Tasks'
  })) : [];
  const choices=[...general,...writable.filter(p=>!general.some(g=>g.id===p.id))];
  const defaultProject=current || choices.find(p=>p.id===project) || choices[0];
  function add(target=defaultProject, parent=null, state='todo', dates={}) {
    if(!target)return;
    setEditor({project_id:target.id,parent_id:parent?.id || null,stage:parent?.stage || target.stage || 'Tasks',work_state:state,...dates});
  }
  useEffect(()=>{
    if (!asked || !projects.data || !tasks.data) return;
    setAsked(false);
    if (defaultProject) add();
  });
  function replace(t) {
    if (projectId && t.project_id !== projectId) return tasks.setData(list=>list.filter(x=>x.id!==t.id));
    tasks.setData(list=>list.some(x=>x.id===t.id) ? list.map(x=>x.id===t.id ? t : x) : [t,...list]);
  }
  async function save(task,patch) {
    const saved = task.id ? await api.patch('/api/tasks/'+task.id,patch) : await api.post('/api/tasks',patch);
    if(!task.id && isGeneral(saved.project_id) && !byProject.has(saved.project_id)){
      if(session.property)session.setPropertyId(null);
      await projects.reload();
    }
    replace(saved);
    // Not awaited: the task's own popup closes first, then the question shows.
    if (task.id) offerMove(task,saved,rows,replace).catch(setError);
    if (saved.done_at && session.isOwner && ['completion','refi','refi-complete'].includes(saved.data?.key)) syncNow().catch(()=>{});
    if (!task.id) {
      setCollapsed(prev=>{const next=new Set(prev);next.delete(saved.parent_id);return next;});
      setCollapsedProjects(prev=>{const next=new Set(prev);next.delete(saved.project_id);return next;});
      setStatus(''); setOwner(''); setSearch('');
    }
  }
  async function saveField(t,patch) {
    if (!t || busy || !session.canWrite(byProject.get(t.project_id).entity_id)) return;
    const prev = t;
    setBusy(true);setError(null);
    replace({ ...t, ...patch });
    try {
      await save(t,patch);
      if (patch.done_at) offerUndo(`“${t.name}” is done.`,()=>saveField(t,statusPatch(t,t.work_state || 'todo')));
    } catch(e){
      replace(prev);
      setError(e);
    } finally {setBusy(false);}
  }
  const change = (t,state) => t && statusOf(t)!==state && saveField(t,statusPatch(t,state));
  const toggleProjectCollapse = (pid) => {
    setCollapsedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(pid)) next.delete(pid);
      else next.add(pid);
      return next;
    });
  };
  if (projects.loading || tasks.loading) return <SkeletonList rows={5} />;
  if (projects.error || tasks.error) return <ErrorNotice error={projects.error || tasks.error} onRetry={()=>{projects.reload();tasks.reload();}}/>;
  if (projectId && !current) return <Card>Project unavailable in this workspace. <a className="text-ink underline decoration-edge underline-offset-2" href="#/tasks">All tasks</a></Card>;

  const badge = t => <StatusBox task={t} disabled={busy || !session.canWrite(byProject.get(t.project_id).entity_id)} onChange={next=>change(t,next)} className="w-full" />;
  const avatar = t => <span title={person(t) || 'Unassigned'} className="flex min-w-0 items-center gap-1.5 text-xs">
    <Avatar name={person(t)} />
    <span className="truncate">{person(t)?.split(' ')[0] || 'Unassigned'}</span></span>;
  const date = t => <span className={cx('text-xs',due(t)?'font-semibold text-rose-700':'text-muted')}>{!t.due_on?'—':daysUntil(t.due_on)===0?'Today':dayMonth(t.due_on)}</span>;
  // On a phone the date is a narrow column of its own, so always dd/mm (F-370).
  const shortDate = t => <span className={cx('text-xs tabular-nums',due(t)?'font-semibold text-rose-700':'text-muted')}>{t.due_on ? t.due_on.slice(8,10)+'/'+t.due_on.slice(5,7) : '—'}</span>;
  const flag = t => <span className={cx('flex items-center gap-1 text-xs font-medium',flags[t.priority])}><Icon name="Flag"/>{priorities[t.priority]}</span>;
  const cell = (field,t,shown) => <TaskField field={field} task={t} people={people} onSave={saveField}
    canWrite={session.canWrite(byProject.get(t.project_id).entity_id)}>{shown}</TaskField>;
  // Nothing at all when there is nothing to say, so the name stays level with its box.
  const hints = t => (blockersOf(t, byId).length || t.checklist?.length || t.tags?.length) > 0 && <span className="inline-flex max-w-full flex-wrap items-center gap-1 text-2xs font-normal text-muted md:ml-2">
    <BlockedBy task={t} byId={byId}/>
    {t.checklist?.length>0 && <span><Glyph name="check" className="mr-0.5 inline !h-3 !w-3" />{t.checklist.filter(c=>c.done).length}/{t.checklist.length}</span>}
    {t.tags?.map(tag=><span key={tag} className="rounded-md bg-paper px-1.5 py-0.5 text-ink/80">{tag}</span>)}
  </span>;

  const newProject = () => setCreating({ property_id: session.property?.id || '', entity_id: session.entity?.id || '' });
  const overdue = rows.filter(due).length;
  const facts = [`${rows.filter(t=>!t.done_at).length} open`, `${overdue} overdue`, `${rows.filter(t=>t.done_at).length} done`].join(' · ');
  const assignees = [{ value: '', label: 'Everyone' }, { value: 'none', label: 'Unassigned' }, ...assigneeTop(session.me?.user).filter(o=>o.value),
    ...[...new Set(rows.map(t=>t.owner_contact_id).filter(id=>id && id!==session.me?.user?.contact_id))].map(id=>({ value: id, label: people.get(id)||'Contact' }))];
  const costByProject = new Map((projectCosts.data?.projects || []).map((c) => [c.id, c]));
  const shownCols = COL_DEFS.filter((c) => cols[c.key] !== false);
  const taskColsCss = ['minmax(0,1fr)', ...shownCols.map((c) => c.width), '44px'].join(' ');
  const toggleCol = (key) => setCols((prev) => ({ ...prev, [key]: prev[key] === false }));
  const saveTaskView = async () => {
    const name = await promptDialog({ title: 'Save this view', label: 'View name', value: activeViewName, confirmLabel: 'Save view' });
    if (!name) return;
    await taskSavedViews.save(name, { view, sort, status, owner, project, hideDone, ruleFilter, groupBy: groupByKey, cols });
    setActiveViewName(name);
  };
  const applyTaskView = (v) => {
    const cfg = v.config || {};
    if (cfg.view) setView(cfg.view);
    if (cfg.sort) setSort(cfg.sort);
    setStatus(cfg.status || '');
    setOwner(cfg.owner || '');
    setProject(cfg.project || '');
    if (typeof cfg.hideDone === 'boolean') setHideDone(cfg.hideDone);
    setRuleFilter(cfg.ruleFilter || EMPTY_RULE_FILTER);
    setGroupByKey(cfg.groupBy || '');
    if (cfg.cols && typeof cfg.cols === 'object') setCols(cfg.cols);
    setActiveViewName(v.name);
  };
  const flatTaskGroups = (() => { // not a hook: it comes after the page's early returns
    if (taskId || !groupByKey) return null;
    const getter = groupByKey === 'status'
      ? (t) => statusOf(t)
      : groupByKey === 'priority'
        ? (t) => t.priority || 'normal'
        : (t) => person(t) || '';
    const labelFor = (val) => {
      if (groupByKey === 'status') return states[val] || val;
      if (groupByKey === 'priority') return priorities[val] || val;
      return val;
    };
    return groupListRows(matches, getter, { labelFor, emptyLabel: 'Unassigned' });
  })();
  let totalMatchingTasks = 0;
  let totalVisibleTasks = 0;
  const pagedFlatGroups = (() => {
    if (!flatTaskGroups) return null;
    let remaining = taskId ? Infinity : visibleLimit;
    const out = [];
    for (const bucket of flatTaskGroups) {
      totalMatchingTasks += bucket.rows.length;
      if (remaining <= 0) continue;
      const slice = bucket.rows.slice(0, remaining);
      remaining -= slice.length;
      totalVisibleTasks += slice.length;
      out.push({ ...bucket, totalRows: bucket.rows.length, rows: slice });
    }
    return out;
  })();
  const pagedPropertyBuckets = (() => {
    if (flatTaskGroups) return [];
    let remaining = taskId ? Infinity : visibleLimit;
    const out = [];
    for (const b of propertyBuckets) {
      const nextCards = [];
      for (const c of b.cards) {
        const isCollapsed = !taskId && collapsedProjects.has(c.p.id);
        const held = every || filtered ? [] : c.tasks.filter((t) => waiting.has(t.id));
        const showRest = !!taskId || restOpen.has(c.p.id);
        const eligible = isCollapsed ? [] : (showRest ? c.tasks : c.tasks.filter((t) => !held.includes(t)));
        totalMatchingTasks += eligible.length;
        if (!eligible.length) {
          if (remaining > 0 || isCollapsed) nextCards.push({ ...c, held, showRest, shownTasks: [] });
          continue;
        }
        if (remaining <= 0) continue;
        const shownTasks = eligible.slice(0, remaining);
        remaining -= shownTasks.length;
        totalVisibleTasks += shownTasks.length;
        nextCards.push({ ...c, held, showRest, shownTasks });
      }
      if (nextCards.length || (!b.cards.length && remaining > 0)) {
        out.push({ ...b, cards: nextCards });
      }
    }
    return out;
  })();
  return <>
    {undoBar}
    <PageHeader title={only ? PROJECT_KINDS[only].title : 'Projects & tasks'}
      menu={[choices.length > 0 && { label: 'New task', icon: 'add', onClick: () => add() }]}
      main={!!entities.length && { label: 'New project', onClick: newProject }}/>
    {current && <div className="mb-2 flex items-center justify-between gap-3 text-xs font-medium text-ink">
      <BackLink href="#/tasks">Projects & tasks</BackLink>
      <a href={'#/project/'+current.id} className="hover:underline">Project details</a>
    </div>}
    <ErrorNotice error={error || contacts.error || propertiesLoad.error}/>
    <ListFrame>
    {projects.data.length>0 && <ListBar first={!current} onSave={saveTaskView}
      onDelete={activeViewName && taskSavedViews.views.some((v) => v.name === activeViewName) && (() => { taskSavedViews.remove(activeViewName); setActiveViewName(''); })}
      view={{ title: 'View', label: activeViewName || view, icon: VIEWS[view], items: [
        ...Object.entries(VIEWS).map(([v,icon])=>({ label: v, icon, selected: !activeViewName && v===view, onClick: ()=>{ setActiveViewName(''); setView(v); } })),
        ...(taskSavedViews.views.length ? ['divider', ...taskSavedViews.views.map((v)=>({ label: v.name, icon: 'eye', selected: activeViewName===v.name, onClick: ()=>applyTaskView(v) }))] : []),
      ] }}
      settings={[
        { label: hideDone ? 'Show completed tasks' : 'Hide completed tasks', icon: 'check', onClick: ()=>{setHideDone(!hideDone); if(status==='done') setStatus('');} },
        view==='List' && { label: every ? 'Show only tasks that are ready' : 'Show waiting tasks', icon: 'clock', onClick: ()=>{setEvery(!every); setRestOpen(new Set());} },
        ...(view==='List' ? ['divider', ...COL_DEFS.map((c) => ({
          label: `${cols[c.key] === false ? 'Show' : 'Hide'} ${c.label.toLowerCase()} column`,
          icon: cols[c.key] === false ? 'eye' : 'check',
          onClick: () => toggleCol(c.key),
        }))] : []),
        session.isAdmin && { label: 'Project templates', icon: 'folder', onClick: ()=>navigate('/settings/templates') },
      ]}
      sort={{ label: 'Sort tasks', value: sort, options: SORTS, onChange: setSort }}
      groupBy={view==='List' && {
        label: 'Group tasks by',
        value: groupByKey,
        onChange: setGroupByKey,
        options: [
          { value: '', label: 'Property & project' },
          { value: 'status', label: 'Status' },
          { value: 'priority', label: 'Priority' },
          { value: 'assignee', label: 'Assignee' },
        ],
      }}
      filters={[
        !projectId && { key: 'kind', label: 'Kind of project', value: only || '', onChange: v=>navigate(KIND_PATH[v]), options: [{ value: '', label: 'All work' }, ...Object.entries(PROJECT_KINDS).map(([k,{title}])=>({ value: k, label: title }))] },
        !projectId && scope.length>1 && { key: 'project', label: 'Project', value: project, onChange: setProject, options: [{ value: '', label: 'All projects' }, ...[...scope].sort((a,b)=>a.name.localeCompare(b.name)).map(p=>({ value: p.id, label: p.name+(propById.get(p.property_id) ? ` · ${propById.get(p.property_id).name}` : '') }))] },
        { key: 'status', label: 'Status', value: status, onChange: v=>{setStatus(v); if(v==='done') setHideDone(false);}, options: [{ value: '', label: 'All statuses' }, { value: 'open', label: 'Open' }, { value: 'late', label: 'Overdue' }, ...Object.entries(states).map(([value,label])=>({ value, label }))] },
        { key: 'assignee', label: 'Assignee', value: owner, onChange: setOwner, options: assignees },
      ]}
      ruleFilter={{ fields: taskFilterFields, value: ruleFilter, onChange: setRuleFilter }}
      search={{ label: 'Search tasks', placeholder: 'Search tasks, tags or people', value: search, onChange: setSearch }}
      onClear={()=>{setSearch('');setOwner('');setStatus('');setProject('');setRuleFilter(EMPTY_RULE_FILTER);}}
      facts={facts}/>}
    {!scope.length ? <div className="p-3 sm:p-5"><EmptyState title={only ? PROJECT_KINDS[only].empty : 'Start your first project'} body={entities.length?'Create a blank project or use a template to schedule your tasks.':'A project needs an owning entity with write access.'}
      action={entities.length ? <Button onClick={newProject}>New project</Button> : session.can('owners') && session.isOwner && <a href="#/owners" className="text-ink underline decoration-edge underline-offset-2">Manage entities</a>}/></div> :
    filtered && !matches.length && !project ? <div className="p-3 sm:p-5"><EmptyState title="No matching tasks" body="Try another search or clear the filters."/></div> :
    view==='Gantt' ? <div className="p-3 sm:p-5"><Suspense fallback={<SkeletonList rows={6} />}><GanttChart
      cards={cards}
      people={people}
      singleProject={Boolean(projectId)}
      canWriteProject={(proj) => session.canWrite(proj.entity_id)}
      onTaskClick={setEditor}
      onUpdateTask={(task, patch) => save(task, patch)}
      onAddTask={writable.length ? (proj, dates) => add(proj, null, 'todo', dates) : null}
    /></Suspense></div> :
    view==='Calendar' ? <div className="p-3 sm:p-5"><Suspense fallback={<SkeletonList rows={6} />}><ProjectsCalendar cards={cards} onTask={setEditor}/></Suspense></div> :
    view==='Board' ? <Suspense fallback={<SkeletonList rows={6} />}><TaskBoard
      tasks={matches}
      propertyById={propById}
      allTasks={rows}
      projectById={byProject}
      people={people}
      canWriteProject={(proj) => session.canWrite(proj.entity_id)}
      busy={busy}
      onTaskClick={setEditor}
      onStatusChange={change}
      onAddTask={choices.length ? (stateKey) => add(defaultProject, null, stateKey) : null}
      renderTaskMenu={(t, proj) => (
        <TaskAddMenu
          taskName={t.name}
          canSubtask={proj ? session.canWrite(proj.entity_id) : false}
          canOneShot={session.isOwner && session.can('recipes')}
          onSubtask={() => add(proj, t)}
          onOneShot={() => setOneShotTask(t)}
        />
      )}
    /></Suspense> :
    <div style={{ '--task-cols': taskColsCss }}>
      {/* The names of the columns, once: every project under them uses the same ones. */}
      <div className={cx(grid,'h-9 border-b border-line text-xs font-medium text-muted')}>
        <span className="flex items-center gap-1.5"><Glyph name="check" />Task</span><span className="md:hidden">Due</span>
        {shownCols.map((c) => <span key={c.key} className={cx(lined,'gap-1.5')}><Glyph name={c.icon} />{c.label}</span>)}
        <span className="hidden border-l border-line md:block" />
      </div>
      {pagedFlatGroups ? pagedFlatGroups.map((bucket) => (
        <section key={bucket.id}>
          <header className="flex min-h-[36px] items-center gap-2 border-b border-line bg-paper/70 px-3 py-1 sm:px-5">
            <Heading as="h2" className="truncate">{bucket.label}</Heading>
            <span className="shrink-0 text-xs tabular-nums text-muted">{bucket.totalRows}</span>
          </header>
          {bucket.rows.map((t) => {
            const p = byProject.get(t.project_id);
            const canWrite = p ? session.canWrite(p.entity_id) : false;
            return (
              <div key={t.id} className={cx(grid, 'border-b border-line text-sm max-md:py-2 hover:bg-paper/60')}>
                <div className="flex min-w-0 items-center gap-1.5 md:min-h-[42px] md:py-1.5 md:pr-2">
                  <input type="checkbox" aria-label={'Complete ' + t.name} checked={!!t.done_at} disabled={!canWrite || busy} className="h-4 w-4 shrink-0 accent-brand"
                    onChange={() => change(t, t.done_at ? 'todo' : 'done')} />
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setEditor(t)}>
                    <span className={cx('font-medium max-md:block max-md:truncate md:break-words', t.done_at && 'text-muted line-through')}>{t.name}</span>
                    {p && <span className="ml-2 text-2xs text-muted">{p.name}</span>}
                  </button>
                </div>
                <div className="min-w-0 md:hidden"><button type="button" aria-label={'Open ' + t.name + ' to change its date'} onClick={() => setEditor(t)}>{shortDate(t)}</button></div>
                {cols.status !== false && <div className={lined}>{badge(t)}</div>}
                {cols.assignee !== false && <div className={lined}>{cell('assignee', t, avatar(t))}</div>}
                {cols.due_on !== false && <div className={lined}>{cell('due_on', t, date(t))}</div>}
                {cols.priority !== false && <div className={lined}>{cell('priority', t, flag(t))}</div>}
                <div className="flex items-center justify-end border-line md:border-l md:pl-1">
                  {p && <TaskAddMenu taskName={t.name} canSubtask={canWrite} canOneShot={session.isOwner && session.can('recipes')} onSubtask={() => add(p, t)} onOneShot={() => setOneShotTask(t)} />}
                </div>
              </div>
            );
          })}
        </section>
      )) : pagedPropertyBuckets.map(({ pid, property, cards: propCards }) => {
        const openCount = propCards.reduce((s, c) => s + (c.prog.total - c.prog.done), 0);
        return (
          <section key={pid} style={OFFSCREEN}>
            <header className="flex min-h-[36px] items-center gap-2 border-b border-line bg-paper/70 px-3 py-1 sm:px-5">
              <Glyph name={property ? 'home' : 'folder'} className="text-muted" />
              <Heading as="h2" className="shrink-0 truncate max-sm:shrink">
                {property ? <a href={`#/property/${property.id}`} className="hover:underline">{property.name}</a> : 'Unassigned / General'}
              </Heading>
              <p className="min-w-0 flex-1 truncate text-xs text-muted">
                {[property ? [property.address, property.postcode].filter(Boolean).join(' · ') || 'Property' : 'Not linked to a property', `${propCards.length} ${propCards.length === 1 ? 'project' : 'projects'}`, `${openCount} open`].join(' · ')}
              </p>
              {!!entities.length && <TextButton onClick={() => setCreating({ property_id: property?.id || '', entity_id: property?.entity_id || session.entity?.id || '' })} className="shrink-0">New project</TextButton>}
            </header>
            <div>
              {propCards.map(({ p, tasks: group, prog, held, showRest, shownTasks }) => {
                const canWrite = session.canWrite(p.entity_id);
                const isProjectCollapsed = !taskId && collapsedProjects.has(p.id);
                const heldLate = held.filter(due).length;
                const cost = !isGeneral(p.id) && costByProject.get(p.id);
                return (
                  <section key={p.id}>
                    {/* One height for every project: a line on a computer, two on a phone. What doesn't fit is cut short. */}
                    <div onClick={e=>{if(!e.target.closest('a,button')) toggleProjectCollapse(p.id);}} className="flex h-12 cursor-pointer items-center gap-2 border-b border-line px-1 hover:bg-paper/60 sm:h-10 sm:px-3">
                      <button
                        type="button"
                        aria-expanded={!isProjectCollapsed}
                        aria-label={`${isProjectCollapsed ? 'Expand' : 'Collapse'} project ${p.name}`}
                        onClick={() => toggleProjectCollapse(p.id)}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted hover:text-ink"
                      >
                        <Caret open={!isProjectCollapsed} />
                      </button>
                      <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-2">
                        <div className="flex min-w-0 items-center gap-2 sm:max-w-[65%] sm:shrink-0">
                          <Heading className="min-w-0 truncate"><a href={'#/project/'+p.id} title={p.name} onClick={() => rememberSequence('project', scope.map((x) => x.id))} className="hover:underline">{p.name}</a></Heading>
                          <span className="shrink-0 text-xs tabular-nums text-muted">{filtered ? `${group.length} shown` : `${prog.done}/${prog.total}`}</span>
                          {!only && kindOf(p) && <Tag soft tone="info" className="shrink-0">{KIND_TAG[kindOf(p)]}</Tag>}
                        </div>
                        <p className="min-w-0 truncate text-xs text-muted sm:flex-1">{[session.entityById[p.entity_id]?.name, latestDue(totals.get(p.id)||[]) && `Last due ${dayMonth(latestDue(totals.get(p.id)))}`].filter(Boolean).join(' · ')}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 pr-2 text-xs text-muted">
                        {cost && (
                          <span className="hidden text-xs tabular-nums text-muted sm:inline" title={`Spent ${money(cost.spent)} of ${money(cost.estimate)} planned`}>
                            <span className={cost.estimate > 0 && cost.spent > cost.estimate ? 'font-medium text-rose-700' : 'text-ink'}>{money(cost.spent)}</span>
                            {' / '}
                            {money(cost.estimate)}
                          </span>
                        )}
                        <div className="hidden h-1 w-20 rounded-full bg-ink/10 sm:block">
                          <div className="h-full rounded-full bg-emerald-600" style={{width:(prog.total ? prog.done/prog.total*100 : 0)+'%'}}/>
                        </div>
                        <IconButton icon="eye" label={`Quick peek ${p.name}`} onClick={() => setPeekProjectId(p.id)} />
                      </div>
                    </div>

                    {!isProjectCollapsed && (
                      <>
                        <SortableTaskRows rows={outline(shownTasks,taskId || filtered?new Set():collapsed)} canMove={canWrite && sort==='mine'}
                          onUpdateTask={save} onError={setError} rowClass={t=>cx(grid,t.id === taskId && 'bg-brand-soft ring-2 ring-inset ring-brand','border-b border-line text-sm max-md:py-2 hover:bg-paper/60')}
                          renderRow={({task:t,depth,count},handle)=><>
                            <div className="flex min-w-0 items-center md:min-h-[42px] md:py-1.5 md:pr-2" style={{paddingLeft:Math.min(depth,4)*18}}>
                              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                                {handle}
                                <input type="checkbox" aria-label={'Complete '+t.name} checked={!!t.done_at} disabled={!canWrite || busy} className="h-4 w-4 shrink-0 accent-brand"
                                  onChange={()=>change(t,t.done_at?'todo':'done')}/>
                                {count && !filtered ? <button aria-expanded={!collapsed.has(t.id)} aria-label={'Toggle subtasks of '+t.name} className="w-5 shrink-0 text-muted"
                                  onClick={()=>{const next=new Set(collapsed);next.has(t.id)?next.delete(t.id):next.add(t.id);setCollapsed(next);}}><Caret open={!collapsed.has(t.id)} /></button> :
                                  t.parent_id && <span className="shrink-0 text-muted"><Icon name="Child"/></span>}
                                <button id={'linked-task-' + t.id} className="min-w-0 flex-1 text-left" onClick={()=>setEditor(t)}>
                                  <span className={cx('font-medium max-md:block max-md:truncate md:break-words',t.done_at && 'text-muted line-through')}>{t.name}</span>
                                  {count>0 && <span className="mr-2 rounded-md bg-paper px-1.5 py-0.5 text-xs text-muted md:ml-2 md:mr-0">{count} {count===1?'subtask':'subtasks'}</span>}
                                  {hints(t)}
                                </button>
                              </div>

                            </div>
                            <div className="min-w-0 md:hidden"><button type="button" aria-label={'Open '+t.name+' to change its date'} onClick={()=>setEditor(t)}>{shortDate(t)}</button></div>
                            {cols.status !== false && <div className={lined}>{badge(t)}</div>}
                            {cols.assignee !== false && <div className={lined}>{cell('assignee',t,avatar(t))}</div>}
                            {cols.due_on !== false && <div className={lined}>{cell('due_on',t,date(t))}</div>}
                            {cols.priority !== false && <div className={lined}>{cell('priority',t,flag(t))}</div>}
                            <div className="flex items-center justify-end border-line md:border-l md:pl-1">
                              <TaskAddMenu
                                taskName={t.name}
                                canSubtask={canWrite}
                                canOneShot={session.isOwner && session.can('recipes')}
                                onSubtask={() => add(p, t)}
                                onOneShot={() => setOneShotTask(t)}
                              />
                            </div>
                          </>}/>
                        {held.length>0 && <div className="border-b border-line px-3 py-1 sm:px-5"><TextButton tone="muted" aria-expanded={showRest} className="inline-flex items-center gap-1.5 py-1.5"
                          onClick={()=>setRestOpen(prev=>{const next=new Set(prev);if(!next.delete(p.id)) next.add(p.id);return next;})}>
                          <Caret open={showRest}/> {held.length} waiting for another task{heldLate>0 && `, ${heldLate} late`}</TextButton></div>}
                        {canWrite ? (
                          <div className="flex items-center gap-2 border-b border-line px-3 py-1 sm:px-5"><TextButton tone="muted" onClick={()=>add(p)} className="inline-flex items-center gap-1.5 py-1.5"><Glyph name="add" />Add task</TextButton><EventLink text className="py-1.5" /></div>
                        ) : (
                          !group.length && <p className="border-b border-line px-5 py-3 text-sm text-muted">No tasks yet.</p>
                        )}
                      </>
                    )}
                  </section>
                );
              })}
            </div>

          </section>
        );
      })}
      {totalVisibleTasks < totalMatchingTasks && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2.5 sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}>Show more tasks</Button>
            <TextButton onClick={() => setVisibleLimit(totalMatchingTasks)}>Show all ({totalMatchingTasks})</TextButton>
          </div>
          <span className="text-xs tabular-nums text-muted" role="status">Showing {totalVisibleTasks} of {totalMatchingTasks} tasks</span>
        </div>
      )}
      <p className="px-3 py-2 text-xs tabular-nums text-muted sm:px-5" role="status">{facts}</p>
    </div>}
    </ListFrame>
    {!only && <details className="mt-3 text-sm" onToggle={(e) => { if (e.currentTarget.open) setShowArchived(true); }}>
      <summary>Archived projects{archive.data ? ` (${archive.data.length})` : ''}</summary>
      {archive.loading && !archive.data ? <p className="p-2 text-xs text-muted">Loading archived projects…</p>
        : archive.data?.length ? archive.data.map(p=><a key={p.id} className="block p-2 text-ink underline decoration-edge underline-offset-2" href={'#/project/'+p.id}>{p.name}</a>)
        : showArchived && <p className="p-2 text-xs text-muted">No archived projects.</p>}
    </details>}
    {creating && <Suspense fallback={null}><NewProjectModal entities={entities} defaultEntity={creating.entity_id || entities.find(e=>e.id===session.entity?.id)?.id}
      defaults={{...(creating.property_id && { property_id: creating.property_id }), ...(only && { template_id: templatesOfKind(only,templates.data || [])[0]?.id || '' })}} onClose={()=>setCreating(null)}
      onSaved={()=>{setCreating(null); projects.reload();}}/></Suspense>}
    {edit && <Suspense fallback={null}><TaskEditorModal key={edit.id||'new'} task={edit} projects={edit.id?scope:choices} rows={rows} people={people}
      canWrite={session.canWrite((byProject.get(edit.project_id)||choices.find(p=>p.id===edit.project_id))?.entity_id)} isOwner={session.isOwner}
      onOneShot={edit.id && session.can('recipes') ? () => setOneShotTask(edit) : null}
      onClose={close}
      onSave={async patch=>{if (Object.keys(patch).length) await save(edit,patch);close();}}
      onDelete={async()=>{await api.del('/api/tasks/'+edit.id);tasks.setData(list=>list.filter(t=>t.id!==edit.id));close();}}
      onComment={replace} onMoved={()=>tasks.reload()}/></Suspense>}
    <RecordDrawer
      type="project"
      id={peekProjectId}
      ids={scope.map((p) => p.id)}
      onClose={() => setPeekProjectId(null)}
      onPickId={setPeekProjectId}
      onSaved={() => projects.reload()}
    />
  </>;
}
