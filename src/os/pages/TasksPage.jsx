import { BlockedBy, offerMove } from '../components/TaskChain.jsx';
import EventLink from '../components/EventLink.jsx';
import { useEffect, useMemo, useState } from 'react';
import { Button, Card, EmptyState, Segmented, cx, BackLink, Heading, Caret, Input, Picker, Glyph, Tag } from '../../components/ui.jsx';
import { navigate, useNewLink } from '../../router.js';
import { noticeDialog } from '../ConfirmDialog.jsx';
import { chooseOneShot } from '../components/OneShotChooser.jsx';
import { useStore } from '../../state/store.jsx';
import { api, loadAll, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { ErrorNotice, PageHeader, RequireServer, ActionsMenu, SkeletonList } from '../components.jsx';
import { dayMonth, daysUntil, initials } from '../format.js';
import { NewProjectModal, ProjectsCalendar, projectProgress } from './ProjectsPage.jsx';
import { useKept, useKeptSet } from '../../lib/remembered.js';
import { rankOf } from '../../lib/reorder.js';
import {assigneeTop,assigneeValue, states, priorities, groupBy, outline, statusOf, statusPatch, statusTone } from '../../lib/taskWorkspace.js';
import GanttChart from '../components/GanttChart.jsx';
import SortableTaskRows from '../components/SortableTaskRows.jsx';
import TaskBoard from '../components/TaskBoard.jsx';
import TaskEditorModal from '../components/TaskEditorModal.jsx';
import TaskField from '../components/TaskField.jsx';
import { PROJECT_KINDS, isProjectOfKind, latestDue, templatesOfKind } from '../../lib/projectKinds.js';
import { useUndo } from '../components/UndoBar.jsx';

const flags = {urgent:'text-rose-700',high:'text-amber-700',normal:'text-sky-700',low:'text-muted'};
const KIND_PATH = { '': '/tasks', tenant: '/tenant-projects', maintenance: '/maintenance' };
const KIND_TAG = { tenant: 'Tenant', maintenance: 'Maintenance' };
const path = id => id ? '/tasks/'+encodeURIComponent(id) : '/tasks';
const grid = 'grid grid-cols-[minmax(0,1fr)_3rem_2rem] items-center gap-2 px-3 md:grid-cols-[minmax(0,1fr)_115px_110px_88px_85px_auto]';
const shapes = {
  List:'M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1',
  Board:'M3 4h5v16H3zM11 4h4v10h-4zM18 4h4v13h-4z',
  Calendar:'M3 5h18v16H3zM7 3v5M17 3v5M3 10h18',
  Gantt:'M3 5h8v3H3zM7 11h10v3H7zM12 17h9v3h-9z',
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
  return <RequireServer title="Tasks"><Workspace key={JSON.stringify([session.me?.user?.id,session.entityId,session.property?.id,props.projectId,props.only])} {...props}/></RequireServer>;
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
  const [view,setView] = useKept('tasks:view','List');
  const [search,setSearch] = useState('');
  const [hideDone,setHideDone] = useKept('tasks:hideDone',true);
  const [status,setStatus] = useState('');
  const [owner,setOwner] = useState('');
  const [project,setProject] = useState('');
  const archive = useLoad(()=>loadAll('projects',{...filter,archived:'true'}),'archived-projects');
  const [sort,setSort] = useKept('tasks:sort','mine');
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
  const due = t => t.due_on && !t.done_at && daysUntil(t.due_on)<0;
  const person = t => people.get(t.owner_contact_id) || t.data?.owner;
  const matches = rows.filter(t=>
    (!project || t.project_id===project) &&
    (!hideDone || !t.done_at) &&
    (!status || (status==='late' ? due(t) : status==='open' ? !t.done_at : statusOf(t)===status)) &&
    (!owner || (owner==='none' ? !t.owner_contact_id && !t.data?.owner : assigneeValue(t,session.me?.user)===owner)) &&
    [t.name,t.stage,t.description,person(t),byProject.get(t.project_id).name,...(t.tags||[])].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  if (sort==='mine') matches.sort((a,b)=>rankOf(a)-rankOf(b));
  if (sort==='created') matches.sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
  if (sort==='due') matches.sort((a,b)=>(a.due_on||'9').localeCompare(b.due_on||'9'));
  if (sort==='priority') matches.sort((a,b)=>Object.keys(priorities).indexOf(a.priority)-Object.keys(priorities).indexOf(b.priority));
  const filtered = Boolean(search || status || owner || project);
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

  const edit = taskId ? byId.get(taskId) : editor;
  const close = () => {setEditor(null); if (taskId) navigate(path(projectId));};
  function add(project=writable[0], parent=null, state='todo', dates={}) {
    setEditor({project_id:project.id,parent_id:parent?.id || null, stage:parent?.stage || project.stage || 'Tasks', work_state:state, ...dates});
  }
  useEffect(()=>{
    if (!asked || !projects.data || !tasks.data) return;
    setAsked(false);
    // A task belongs to a project, so with none the first step is the project.
    if (writable.length) add();
    else if (entities.length) noticeDialog({title:'Start a project first',message:'A task belongs to a project. Create one, then add its tasks.'})
      .then(()=>setCreating({ property_id: session.property?.id || '', entity_id: session.entity?.id || '' }));
  });
  function replace(t) {
    if (projectId && t.project_id !== projectId) return tasks.setData(list=>list.filter(x=>x.id!==t.id));
    tasks.setData(list=>list.some(x=>x.id===t.id) ? list.map(x=>x.id===t.id ? t : x) : [t,...list]);
  }
  async function save(task,patch) {
    const saved = task.id ? await api.patch('/api/tasks/'+task.id,patch) : await api.post('/api/tasks',patch);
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

  const badge = t => <Picker look="bare" aria-label={'Status of '+t.name} disabled={busy || !session.canWrite(byProject.get(t.project_id).entity_id)}
    className={cx('max-w-full rounded-md px-1.5 py-1 text-xs font-semibold',statusTone[statusOf(t)])}
    value={statusOf(t)} onChange={e=>change(t,e.target.value)}>
    {Object.entries(states).map(([key,name])=><option className="bg-surface text-ink" key={key} value={key}>{name}</option>)}
  </Picker>;
  const avatar = t => <span title={person(t) || 'Unassigned'} className="flex min-w-0 items-center gap-1.5 text-xs">
    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-soft text-2xs font-bold text-brand">{person(t)?initials(person(t)):'–'}</span>
    <span className="truncate">{person(t)?.split(' ')[0] || 'Unassigned'}</span></span>;
  const date = t => <span className={cx('text-xs',due(t)?'font-semibold text-rose-700':'text-muted')}>{!t.due_on?'—':daysUntil(t.due_on)===0?'Today':dayMonth(t.due_on)}</span>;
  // On a phone the date is a narrow column of its own, so always dd/mm (F-370).
  const shortDate = t => <span className={cx('text-xs tabular-nums',due(t)?'font-semibold text-rose-700':'text-muted')}>{t.due_on ? t.due_on.slice(8,10)+'/'+t.due_on.slice(5,7) : '—'}</span>;
  const flag = t => <span className={cx('flex items-center gap-1 text-xs font-medium',flags[t.priority])}><Icon name="Flag"/>{priorities[t.priority]}</span>;
  const cell = (field,t,shown) => <TaskField field={field} task={t} people={people} onSave={saveField}
    canWrite={session.canWrite(byProject.get(t.project_id).entity_id)}>{shown}</TaskField>;
  const hints = t => <span className="inline-flex flex-wrap items-center gap-1 text-2xs font-normal text-muted">
    <BlockedBy task={t} byId={byId}/>
    {t.checklist?.length>0 && <span><Glyph name="check" className="mr-0.5 inline !h-3 !w-3" />{t.checklist.filter(c=>c.done).length}/{t.checklist.length}</span>}
    {t.tags?.map(tag=><span key={tag} className="rounded-md bg-violet-50 px-1.5 py-0.5 text-violet-800">{tag}</span>)}
  </span>;

  const newProject = () => setCreating({ property_id: session.property?.id || '', entity_id: session.entity?.id || '' });
  return <div className="space-y-2 md:space-y-3">
    {undoBar}
    <PageHeader title={only ? PROJECT_KINDS[only].title : 'Projects & tasks'} actions={<>
      <span className="hidden text-xs tabular-nums text-muted lg:inline">{rows.filter(t=>!t.done_at).length} open · {rows.filter(due).length} overdue · {rows.filter(t=>t.done_at).length} done</span>
      <Segmented size="sm" label="View" value={view} onChange={setView}
        options={['List','Board','Calendar','Gantt'].map(v=>({value:v,label:<span className="inline-flex items-center gap-1"><Icon name={v}/><span className="sr-only sm:not-sr-only">{v}</span></span>}))}/>
    </>} menu={[
      { label: hideDone ? 'Show completed tasks' : 'Hide completed tasks', onClick: ()=>{setHideDone(!hideDone); if(status==='done') setStatus('');} },
      session.isAdmin && { label: 'Project templates', onClick: ()=>navigate('/settings/templates') },
    ]} main={!!entities.length && { label: 'New project', onClick: newProject }}/>
    {current && <div className="flex items-center justify-between gap-3 text-xs font-medium text-brand">
      <BackLink href="#/tasks">Projects & tasks</BackLink>
      <a href={'#/project/'+current.id} className="hover:underline">Project details</a>
    </div>}
    <ErrorNotice error={error || contacts.error || propertiesLoad.error}/>
    {projects.data.length>0 && <div className="flex flex-col gap-1.5 md:flex-row md:items-center md:gap-2">
      <div className="flex flex-nowrap items-center gap-1.5 md:min-w-0 md:flex-1">
        <Input className="min-w-0 flex-1" type="search" aria-label="Search tasks" placeholder="Search tasks, tags or people" value={search} onChange={e=>setSearch(e.target.value)}/>
        {filtered && <Button size="sm" onClick={()=>{setSearch('');setOwner('');setStatus('');setProject('');}}>Clear</Button>}
      </div>
      <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto md:overflow-visible">
        {!projectId && <Picker className="min-w-0 shrink-0" aria-label="Kind of project" value={only || ''} onChange={e=>navigate(KIND_PATH[e.target.value])}>
          <option value="">All work</option>{Object.entries(PROJECT_KINDS).map(([k,{title}])=><option key={k} value={k}>{title}</option>)}
        </Picker>}
        {!projectId && scope.length>1 && <Picker className="min-w-0 max-w-[180px] shrink-0" aria-label="Filter project" value={project} onChange={e=>setProject(e.target.value)}>
          <option value="">All projects</option>
          {[...scope].sort((a,b)=>a.name.localeCompare(b.name)).map(p=><option key={p.id} value={p.id}>{p.name}{propById.get(p.property_id) ? ` · ${propById.get(p.property_id).name}` : ''}</option>)}
        </Picker>}
        <Picker className="min-w-0 shrink-0" aria-label="Filter status" value={status} onChange={e=>{setStatus(e.target.value); if(e.target.value==='done') setHideDone(false);}}>
          <option value="">All statuses</option><option value="open">Open</option><option value="late">Overdue</option>
          {Object.entries(states).map(([k,v])=><option key={k} value={k}>{v}</option>)}
        </Picker>
        <Picker className="min-w-0 max-w-[160px] shrink-0" aria-label="Filter assignee" value={owner} onChange={e=>setOwner(e.target.value)}>
          <option value="">All assignees</option><option value="none">Unassigned</option>
          {assigneeTop(session.me?.user).filter(o=>o.value).map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
          {[...new Set(rows.map(t=>t.owner_contact_id).filter(id=>id && id!==session.me?.user?.contact_id))].map(id=><option key={id} value={id}>{people.get(id)||'Contact'}</option>)}
        </Picker>
        <Picker className="min-w-0 shrink-0" aria-label="Sort tasks" value={sort} onChange={e=>setSort(e.target.value)}>
          <option value="mine">My order</option><option value="created">Oldest first</option><option value="due">Due date</option><option value="priority">Priority</option>
        </Picker>
      </div>
    </div>}
    {!scope.length ? <EmptyState title={only ? PROJECT_KINDS[only].empty : 'Start your first project'} body={entities.length?'Create a blank project or use a template to schedule your tasks.':'A project needs an owning entity with write access.'}
      action={entities.length ? <Button onClick={newProject}>New project</Button> : session.can('owners') && session.isOwner && <a href="#/owners" className="text-ink underline decoration-edge underline-offset-2">Manage entities</a>}/> :
    filtered && !matches.length && !project ? <EmptyState title="No matching tasks" body="Try another search or clear the filters."/> :
    view==='Gantt' ? <GanttChart
      cards={cards}
      people={people}
      singleProject={Boolean(projectId)}
      canWriteProject={(proj) => session.canWrite(proj.entity_id)}
      onTaskClick={setEditor}
      onUpdateTask={(task, patch) => save(task, patch)}
      onAddTask={writable.length ? (proj, dates) => add(proj, null, 'todo', dates) : null}
    /> :
    view==='Calendar' ? <ProjectsCalendar cards={cards} onTask={setEditor}/> :
    view==='Board' ? <TaskBoard
      tasks={matches}
      propertyById={propById}
      allTasks={rows}
      projectById={byProject}
      people={people}
      canWriteProject={(proj) => session.canWrite(proj.entity_id)}
      busy={busy}
      onTaskClick={setEditor}
      onStatusChange={change}
      onAddTask={writable.length ? (stateKey) => add(writable[0], null, stateKey) : null}
      renderTaskMenu={(t, proj) => (
        <TaskAddMenu
          taskName={t.name}
          canSubtask={proj ? session.canWrite(proj.entity_id) : false}
          canOneShot={session.isOwner && session.can('recipes')}
          onSubtask={() => add(proj, t)}
          onOneShot={() => setOneShotTask(t)}
        />
      )}
    /> :
    <div className="space-y-4">
      {propertyBuckets.map(({ pid, property, cards: propCards }) => {
        const openCount = propCards.reduce((s, c) => s + (c.prog.total - c.prog.done), 0);
        return (
          <section key={pid} className="pt-2 first:pt-0" style={OFFSCREEN}>
            <header className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-sky-50 text-sky-800" aria-hidden="true"><Glyph name={property ? 'home' : 'check'} /></span>
                <div className="min-w-0">
                  <Heading as="h2" className="truncate">
                    {property ? (
                      <a href={`#/property/${property.id}`} className="hover:text-brand hover:underline">
                        {property.name}
                      </a>
                    ) : (
                      'Unassigned / General'
                    )}
                  </Heading>
                  <p className="truncate text-2xs text-muted">
                    {property ? [property.address, property.postcode].filter(Boolean).join(' · ') || 'Property' : 'Projects not linked to a property'}
                    {' · '}
                    {propCards.length} {propCards.length === 1 ? 'project' : 'projects'} · {openCount} open
                  </p>
                </div>
              </div>
            </header>

            <div className="space-y-2.5">
              {propCards.map(({ p, tasks: group, prog }) => {
                const canWrite = session.canWrite(p.entity_id);
                const isProjectCollapsed = collapsedProjects.has(p.id);
                return (
                  <section key={p.id} className="panel overflow-hidden">
                    <div onClick={e=>{if(!e.target.closest('a,button')) toggleProjectCollapse(p.id);}} className="flex cursor-pointer flex-wrap items-center gap-2.5 border-b border-line px-3 py-2.5 sm:px-4">
                      <button
                        type="button"
                        aria-expanded={!isProjectCollapsed}
                        aria-label={`${isProjectCollapsed ? 'Expand' : 'Collapse'} project ${p.name}`}
                        onClick={() => toggleProjectCollapse(p.id)}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-2xl text-muted hover:bg-paper hover:text-ink"
                      >
                        <Caret open={!isProjectCollapsed} />
                      </button>
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand"><Icon name="Folder"/></span>
                      <Heading>
                        <a href={'#/project/'+p.id} className="hover:text-brand hover:underline">{p.name}</a>
                      </Heading>
                      <span className="chip border border-line bg-paper tabular-nums text-muted">
                        {filtered ? `${group.length} shown` : `${prog.done}/${prog.total}`}
                      </span>
                      {!only && kindOf(p) && <Tag tone="info">{KIND_TAG[kindOf(p)]}</Tag>}
                      <span className="text-xs text-muted">{[session.entityById[p.entity_id]?.name, latestDue(totals.get(p.id)||[]) && `Last due ${dayMonth(latestDue(totals.get(p.id)))}`].filter(Boolean).join(' · ')}</span>
                      <div className="ml-auto flex items-center gap-2 text-xs text-muted">
                        <div className="hidden h-1.5 w-20 rounded-full bg-paper sm:block">
                          <div className="h-full rounded-full bg-brand" style={{width:(prog.total ? prog.done/prog.total*100 : 0)+'%'}}/>
                        </div>
                        <a href={'#/project/'+p.id} className="text-xs font-medium text-ink hover:underline">Details</a>
                      </div>
                    </div>

                    {!isProjectCollapsed && (
                      <>
                        {group.length>0 && <div className={cx(grid,'border-b border-line bg-paper/50 py-1.5 text-xs font-medium text-muted')}>
                          <span className="pl-6">Task</span><span className="md:hidden">Due</span><span className="hidden md:block">Status</span><span className="hidden md:block">Assignee</span>
                          <span className="hidden md:block">Due date</span><span className="hidden md:block">Priority</span><span className="hidden md:block" />
                        </div>}
                        <SortableTaskRows rows={outline(group,filtered?new Set():collapsed)} canMove={canWrite && sort==='mine'}
                          onUpdateTask={save} onError={setError} rowClass={t=>cx(grid,'border-b border-line py-2 text-sm last:border-0',due(t) ? 'bg-rose-50 hover:bg-rose-100/70' : 'hover:bg-paper/40')}
                          renderRow={({task:t,depth,count},handle)=><>
                            <div className="min-w-0" style={{paddingLeft:Math.min(depth,4)*18}}>
                              <div className="flex items-center gap-1.5">
                                {handle}
                                <input type="checkbox" aria-label={'Complete '+t.name} checked={!!t.done_at} disabled={!canWrite || busy} className="h-4 w-4 shrink-0 accent-brand"
                                  onChange={()=>change(t,t.done_at?'todo':'done')}/>
                                {count && !filtered ? <button aria-expanded={!collapsed.has(t.id)} aria-label={'Toggle subtasks of '+t.name} className="w-5 shrink-0 text-muted"
                                  onClick={()=>{const next=new Set(collapsed);next.has(t.id)?next.delete(t.id):next.add(t.id);setCollapsed(next);}}><Caret open={!collapsed.has(t.id)} /></button> :
                                  t.parent_id && <span className="shrink-0 text-muted"><Icon name="Child"/></span>}
                                <button className="min-w-0 flex-1 text-left" onClick={()=>setEditor(t)}>
                                  <span className={cx('font-medium max-md:block max-md:truncate md:break-words',t.done_at && 'text-muted line-through')}>{t.name}</span>
                                  {count>0 && <span className="mr-2 rounded-md bg-paper px-1.5 py-0.5 text-xs text-muted md:ml-2 md:mr-0">{count} {count===1?'subtask':'subtasks'}</span>}
                                  <span className="md:ml-2">{hints(t)}</span>
                                </button>
                              </div>

                            </div>
                            <div className="min-w-0 md:hidden"><button type="button" aria-label={'Open '+t.name+' to change its date'} onClick={()=>setEditor(t)}>{shortDate(t)}</button></div>
                            <div className="hidden md:block">{badge(t)}</div><div className="hidden min-w-0 md:block">{cell('assignee',t,avatar(t))}</div>
                            <div className="hidden min-w-0 md:block">{cell('due_on',t,date(t))}</div><div className="hidden min-w-0 md:block">{cell('priority',t,flag(t))}</div>
                            <div className="flex items-center justify-end gap-1">
                              <TaskAddMenu
                                taskName={t.name}
                                canSubtask={canWrite}
                                canOneShot={session.isOwner && session.can('recipes')}
                                onSubtask={() => add(p, t)}
                                onOneShot={() => setOneShotTask(t)}
                              />
                            </div>
                          </>}/>
                        {canWrite ? (
                          <div className="flex items-center gap-2 border-t border-line/70 px-3 py-2"><Button size="sm" onClick={()=>add(p)}>Add task</Button><EventLink/></div>
                        ) : (
                          !group.length && <p className="p-3 text-sm text-muted">No tasks yet.</p>
                        )}
                      </>
                    )}
                  </section>
                );
              })}
            </div>

            {!!entities.length && (
              <div className="mt-2.5 flex justify-start">
                <Button
                  size="sm"
                  onClick={() => setCreating({ property_id: property?.id || '', entity_id: property?.entity_id || session.entity?.id || '' })}
                >
                  New project
                </Button>
              </div>
            )}
          </section>
        );
      })}
    </div>}
    {!!archive.data?.length && !only && <details className="text-sm"><summary>Archived projects ({archive.data.length})</summary>
      {archive.data.map(p=><a key={p.id} className="block p-2 text-brand" href={'#/project/'+p.id}>{p.name}</a>)}</details>}
    {creating && <NewProjectModal entities={entities} defaultEntity={creating.entity_id || entities.find(e=>e.id===session.entity?.id)?.id}
      defaults={{...(creating.property_id && { property_id: creating.property_id }), ...(only && { template_id: templatesOfKind(only,templates.data || [])[0]?.id || '' })}} onClose={()=>setCreating(null)}
      onSaved={()=>{setCreating(null); projects.reload();}}/>}
    {edit && <TaskEditorModal key={edit.id||'new'} task={edit} projects={edit.id?scope:writable} rows={rows} people={people}
      canWrite={session.canWrite(byProject.get(edit.project_id).entity_id)} isOwner={session.isOwner}
      onOneShot={edit.id && session.can('recipes') ? () => setOneShotTask(edit) : null}
      onClose={close}
      onSave={async patch=>{if (Object.keys(patch).length) await save(edit,patch);close();}}
      onDelete={async()=>{await api.del('/api/tasks/'+edit.id);tasks.setData(list=>list.filter(t=>t.id!==edit.id));close();}}
      onComment={replace} onMoved={()=>tasks.reload()}/>}
  </div>;
}
