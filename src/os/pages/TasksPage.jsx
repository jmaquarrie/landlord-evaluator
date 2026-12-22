import EventLink from '../components/EventLink.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, EmptyState, Notice, Segmented, cx } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { useStore } from '../../state/store.jsx';
import { api, loadAll, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { dayMonth, daysUntil, initials } from '../format.js';
import { NewProjectModal, ProjectsCalendar, projectProgress } from './ProjectsPage.jsx';
import { rankOf } from '../../lib/reorder.js';
import { states, priorities, groupBy, outline, statusOf, statusPatch } from '../../lib/taskWorkspace.js';
import GanttChart from '../components/GanttChart.jsx';
import SortableTaskRows from '../components/SortableTaskRows.jsx';
import TaskBoard from '../components/TaskBoard.jsx';
import TaskEditorModal from '../components/TaskEditorModal.jsx';

const tones = {
  todo:'bg-slate-100 text-slate-600', active:'bg-sky-100 text-sky-800',
  waiting:'bg-amber-100 text-amber-900', done:'bg-emerald-50 text-emerald-700',
};
const flags = {urgent:'text-rose-600',high:'text-orange-600',normal:'text-sky-700',low:'text-muted'};
const path = id => id ? '/tasks/'+encodeURIComponent(id) : '/tasks';
const box = 'h-9 min-w-0 rounded-md border border-line bg-white px-2.5 text-sm focus:border-brand';
const grid = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 md:grid-cols-[minmax(0,1fr)_115px_110px_88px_85px_auto]';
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
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  if (!canSubtask && !canOneShot) return null;
  return (
    <div ref={ref} className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Add to ${taskName}`}
        title="Add subtask or one-shot recipe"
        onClick={() => setOpen((o) => !o)}
        className="flex h-7 w-7 items-center justify-center rounded-md text-lg leading-none text-brand hover:bg-brand-soft"
      >
        +
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-44 rounded-lg border border-line bg-white py-1 text-left text-xs shadow-float">
          {canSubtask && (
            <button
              type="button"
              role="menuitem"
              onClick={() => { setOpen(false); onSubtask(); }}
              className="block w-full px-3 py-1.5 text-left font-medium text-ink hover:bg-paper"
            >
              Add subtask
            </button>
          )}
          {canOneShot && (
            <button
              type="button"
              role="menuitem"
              onClick={() => { setOpen(false); onOneShot(); }}
              className="block w-full px-3 py-1.5 text-left font-medium text-ink hover:bg-paper"
            >
              Add one-shot recipe
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// Property groups below the fold skip layout and paint until they are scrolled near, which
// keeps a long task list quick to open.
const OFFSCREEN = { contentVisibility: 'auto', containIntrinsicSize: 'auto 640px' };

export default function TasksPage(props) {
  const session = useSession();
  return <RequireServer title="Tasks"><Workspace key={JSON.stringify([session.me?.user?.id,session.entityId,session.property?.id,props.projectId])} {...props}/></RequireServer>;
}

function Workspace({projectId,taskId}) {
  const session = useSession();
  const {syncNow} = useStore();
  const filter = {...entityFilter(session),property_id:session.property?.id};
  const projects = useLoad(()=>loadAll('projects',filter),'projects');
  const propertiesLoad = useLoad(()=>loadAll('properties',{...entityFilter(session),sort:'name'}),'properties');
  const tasks = useLoad(()=>loadAll('tasks',projectId ? {project_id:projectId} : {}),'tasks');
  const contacts = useLoad(()=>loadAll('contacts',{sort:'name'}),'contacts');
  const [view,setView] = useState(()=>sessionStorage.getItem('nectar:taskView') || 'List');
  const [search,setSearch] = useState('');
  const [hideDone,setHideDone] = useState(true);
  const [status,setStatus] = useState('');
  const [owner,setOwner] = useState('');
  const archive = useLoad(()=>loadAll('projects',{...filter,archived:'true'}),'archived-projects');
  const [sort,setSort] = useState('mine');
  const [collapsed,setCollapsed] = useState(new Set());
  const [collapsedProjects,setCollapsedProjects] = useState(new Set());
  const [editor,setEditor] = useState(null);
  const [creating,setCreating] = useState(null); // null or { property_id, entity_id }
  const setOneShotTask=task=>navigate('/recipes/new?once=task&target='+encodeURIComponent(task.id));
  const [error,setError] = useState(null);
  const [busy,setBusy] = useState(false);
  const people = useMemo(()=>new Map((contacts.data || []).map(c=>[c.id,c.name])),[contacts.data]);
  const propById = useMemo(()=>new Map((propertiesLoad.data || []).map(pr=>[pr.id,pr])),[propertiesLoad.data]);
  const all = projects.data || [];
  const current = all.find(p=>p.id===projectId);
  const scope = projectId ? all.filter(p=>p.id===projectId) : all;
  const byProject = new Map(scope.map(p=>[p.id,p]));
  const writable = scope.filter(p=>session.canWrite(p.entity_id));
  const entities = session.entities.filter(e=>session.canWrite(e.id));
  const rows = (tasks.data || []).filter(t=>byProject.has(t.project_id));
  const byId = new Map(rows.map(t=>[t.id,t]));
  const due = t => t.due_on && !t.done_at && daysUntil(t.due_on)<0;
  const person = t => people.get(t.owner_contact_id) || t.data?.owner;
  const blocked = t => t.depends_on?.some(id=>!byId.get(id)?.done_at);
  const matches = rows.filter(t=>
    (!hideDone || !t.done_at) &&
    (!status || (status==='late' ? due(t) : status==='open' ? !t.done_at : statusOf(t)===status)) &&
    (!owner || (owner==='me' ? !!session.me?.user?.id && t.data?.ownerUserId===session.me.user.id : owner==='none' ? !t.owner_contact_id && !t.data?.owner : t.owner_contact_id===owner)) &&
    [t.name,t.stage,t.description,person(t),byProject.get(t.project_id).name,...(t.tags||[])].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  if (sort==='mine') matches.sort((a,b)=>rankOf(a)-rankOf(b));
  if (sort==='created') matches.sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
  if (sort==='due') matches.sort((a,b)=>(a.due_on||'9').localeCompare(b.due_on||'9'));
  if (sort==='priority') matches.sort((a,b)=>Object.keys(priorities).indexOf(a.priority)-Object.keys(priorities).indexOf(b.priority));
  const filtered = Boolean(search || status || owner);
  const groups = groupBy(matches,'project_id');
  const totals = groupBy(rows,'project_id');
  const cards = scope.map(p=>({p,tasks:groups.get(p.id)||[],prog:projectProgress(totals.get(p.id)||[])})).filter(c=>!filtered || c.tasks.length);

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
  function replace(t) {
    if (projectId && t.project_id !== projectId) return tasks.setData(list=>list.filter(x=>x.id!==t.id));
    tasks.setData(list=>list.some(x=>x.id===t.id) ? list.map(x=>x.id===t.id ? t : x) : [t,...list]);
  }
  async function save(task,patch) {
    const saved = task.id ? await api.patch('/api/tasks/'+task.id,patch) : await api.post('/api/tasks',patch);
    replace(saved);
    if (saved.done_at && session.isOwner && ['completion','refi','refi-complete'].includes(saved.data?.key)) syncNow().catch(()=>{});
    if (!task.id) {
      setCollapsed(prev=>{const next=new Set(prev);next.delete(saved.parent_id);return next;});
      setCollapsedProjects(prev=>{const next=new Set(prev);next.delete(saved.project_id);return next;});
      setStatus(''); setOwner(''); setSearch('');
    }
  }
  async function change(t,state) {
    if (!t || busy || !session.canWrite(byProject.get(t.project_id).entity_id) || statusOf(t)===state) return;
    setBusy(true);setError(null);
    try { await save(t,statusPatch(t,state)); } catch(e){setError(e);} finally {setBusy(false);}
  }
  const toggleProjectCollapse = (pid) => {
    setCollapsedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(pid)) next.delete(pid);
      else next.add(pid);
      return next;
    });
  };
  if (projects.loading || tasks.loading) return <Loading/>;
  if (projects.error || tasks.error) return <ErrorNotice error={projects.error || tasks.error} onRetry={()=>{projects.reload();tasks.reload();}}/>;
  if (projectId && !current) return <Card>Project unavailable in this workspace. <a className="text-brand underline" href="#/tasks">All tasks</a></Card>;

  const badge = t => <select aria-label={'Status of '+t.name} disabled={busy || !session.canWrite(byProject.get(t.project_id).entity_id)}
    className={cx('max-w-full rounded-md px-1.5 py-1 text-xs font-semibold',tones[statusOf(t)])}
    value={statusOf(t)} onChange={e=>change(t,e.target.value)}>
    {Object.entries(states).map(([key,name])=><option className="bg-white text-ink" key={key} value={key}>{name}</option>)}
  </select>;
  const avatar = t => <span title={person(t) || 'Unassigned'} className="flex min-w-0 items-center gap-1.5 text-xs">
    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-soft text-[10px] font-bold text-brand">{person(t)?initials(person(t)):'–'}</span>
    <span className="truncate">{person(t)?.split(' ')[0] || 'Unassigned'}</span></span>;
  const date = t => <span className={cx('text-xs',due(t)?'font-semibold text-rose-700':'text-muted')}>{daysUntil(t.due_on)===0?'Today':dayMonth(t.due_on)}</span>;
  const flag = t => <span className={cx('flex items-center gap-1 text-xs font-medium',flags[t.priority])}><Icon name="Flag"/>{priorities[t.priority]}</span>;
  const hints = t => <span className="inline-flex flex-wrap items-center gap-1 text-[11px] font-normal text-muted">
    {blocked(t) && !t.done_at && <span className="text-amber-800">Blocked</span>}
    {t.checklist?.length>0 && <span>☑ {t.checklist.filter(c=>c.done).length}/{t.checklist.length}</span>}
    {t.tags?.map(tag=><span key={tag} className="rounded bg-violet-50 px-1.5 py-0.5 text-violet-800">{tag}</span>)}
  </span>;

  return <div className="space-y-2 md:space-y-3">
    <PageHeader title="Projects & tasks" actions={<>
      <span className="hidden text-xs tabular-nums text-muted lg:inline">{rows.filter(t=>!t.done_at).length} open · {rows.filter(due).length} overdue · {rows.filter(t=>t.done_at).length} done</span>
      <Segmented size="sm" label="View" value={view} onChange={v=>{setView(v);sessionStorage.setItem('nectar:taskView',v);}}
        options={['List','Board','Calendar','Gantt'].map(v=>({value:v,label:<span className="inline-flex items-center gap-1"><Icon name={v}/><span className="sr-only sm:not-sr-only">{v}</span></span>}))}/>
      {!!entities.length && <Button size="sm" variant="primary" onClick={()=>setCreating({ property_id: session.property?.id || '', entity_id: session.entity?.id || '' })}>+ New project</Button>}
    </>}/>
    {current && <div className="flex items-center justify-between gap-3 text-xs font-medium text-brand">
      <a href="#/tasks" className="hover:underline">← All projects</a>
      <a href={'#/project/'+current.id} className="hover:underline">Project details →</a>
    </div>}
    <ErrorNotice error={error || contacts.error || propertiesLoad.error}/>
    {scope.length>0 && <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={hideDone} onChange={e=>{setHideDone(e.target.checked); if(status==='done') setStatus('');}}/>Hide completed</label>
      <input className={box+' flex-1 basis-full md:basis-48'} type="search" aria-label="Search tasks" placeholder="Search tasks, tags or people" value={search} onChange={e=>setSearch(e.target.value)}/>
      <select className={box+' flex-1 md:flex-none'} aria-label="Filter status" value={status} onChange={e=>{setStatus(e.target.value); if(e.target.value==='done') setHideDone(false);}}>
        <option value="">All statuses</option><option value="open">Open</option><option value="late">Overdue</option>
        {Object.entries(states).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select>
      <select className={box+' flex-1 md:max-w-[180px] md:flex-none'} aria-label="Filter assignee" value={owner} onChange={e=>setOwner(e.target.value)}>
        <option value="">All assignees</option>{session.me?.user?.id && <option value="me">Me</option>}<option value="none">Unassigned</option>
        {[...new Set(rows.map(t=>t.owner_contact_id).filter(Boolean))].map(id=><option key={id} value={id}>{people.get(id)||'Contact'}</option>)}
      </select>
      <select className={box} aria-label="Sort tasks" value={sort} onChange={e=>setSort(e.target.value)}>
        <option value="mine">My order</option><option value="created">Oldest first</option><option value="due">Due date</option><option value="priority">Priority</option>
      </select>
      {filtered && <Button onClick={()=>{setSearch('');setOwner('');setStatus('');}}>Clear</Button>}
    </div>}
    {!scope.length ? <EmptyState title="Start your first project" body={entities.length?'Create a blank project or use a template to schedule your tasks.':'A project needs an owning entity with write access.'}
      action={entities.length ? <Button variant="primary" onClick={()=>setCreating({ property_id: session.property?.id || '', entity_id: session.entity?.id || '' })}>New project</Button> : session.isOwner && <a href="#/settings/entities" className="text-brand underline">Manage entities</a>}/> :
    filtered && !matches.length ? <EmptyState title="No matching tasks" body="Try another search or clear the filters."/> :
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
          canOneShot={session.isOwner}
          onSubtask={() => add(proj, t)}
          onOneShot={() => setOneShotTask(t)}
        />
      )}
    /> :
    <div className="space-y-4">
      {propertyBuckets.map(({ pid, property, cards: propCards }) => {
        const openCount = propCards.reduce((s, c) => s + (c.prog.total - c.prog.done), 0);
        return (
          <section key={pid} className="rounded-xl border border-line bg-paper/45 p-2.5 sm:p-3" style={OFFSCREEN}>
            <header className="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex min-w-0 items-center gap-2">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-ink text-xs font-bold text-white" aria-hidden="true">
                  {property ? 'P' : 'G'}
                </span>
                <div className="min-w-0">
                  <h2 className="truncate font-display text-sm font-bold text-ink sm:text-[15px]">
                    {property ? (
                      <a href={`#/property/${property.id}`} className="hover:text-brand hover:underline">
                        {property.name}
                      </a>
                    ) : (
                      'Unassigned / General'
                    )}
                  </h2>
                  <p className="truncate text-[11px] text-muted">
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
                  <section key={p.id} className="overflow-hidden rounded-xl border border-line bg-white shadow-card">
                    <div onClick={e=>{if(!e.target.closest('a,button')) toggleProjectCollapse(p.id);}} className="flex cursor-pointer flex-wrap items-center gap-2.5 border-b border-line px-3 py-2.5 sm:px-4">
                      <button
                        type="button"
                        aria-expanded={!isProjectCollapsed}
                        aria-label={`${isProjectCollapsed ? 'Expand' : 'Collapse'} project ${p.name}`}
                        onClick={() => toggleProjectCollapse(p.id)}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-2xl text-muted hover:bg-paper hover:text-ink"
                      >
                        {isProjectCollapsed ? '▸' : '▾'}
                      </button>
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand"><Icon name="Folder"/></span>
                      <h3 className="min-w-0 break-words font-display text-sm font-semibold">
                        <a href={'#/project/'+p.id} className="hover:text-brand hover:underline">{p.name}</a>
                      </h3>
                      <span className="inline-flex h-5 items-center rounded-full border border-line bg-paper px-2 text-[11px] font-semibold tabular-nums text-muted">
                        {filtered ? `${group.length} shown` : `${prog.done}/${prog.total}`}
                      </span>
                      <span className="text-xs text-muted">{session.entityById[p.entity_id]?.name}</span>
                      <div className="ml-auto flex items-center gap-2 text-xs text-muted">
                        <div className="hidden h-1.5 w-20 rounded-full bg-paper sm:block">
                          <div className="h-full rounded-full bg-brand" style={{width:(prog.total ? prog.done/prog.total*100 : 0)+'%'}}/>
                        </div>
                        <a href={'#/project/'+p.id} className="text-xs font-medium text-brand hover:underline">Details</a>
                      </div>
                    </div>

                    {!isProjectCollapsed && (
                      <>
                        {group.length>0 && <div className={cx(grid,'border-b border-line bg-paper/50 py-1.5 text-xs font-medium text-muted')}>
                          <span className="pl-7">Task</span><span className="hidden md:block">Status</span><span className="hidden md:block">Assignee</span>
                          <span className="hidden md:block">Due date</span><span className="hidden md:block">Priority</span><span className="hidden md:block" />
                        </div>}
                        <SortableTaskRows rows={outline(group,filtered?new Set():collapsed)} canMove={canWrite && sort==='mine'}
                          onUpdateTask={save} onError={setError} rowClass={cx(grid,'border-b border-line py-2 text-sm last:border-0')}
                          renderRow={({task:t,depth,count},handle)=><>
                            <div className="min-w-0" style={{paddingLeft:Math.min(depth,4)*18}}>
                              <div className="flex items-center gap-2">
                                {handle}
                                {count && !filtered ? <button aria-expanded={!collapsed.has(t.id)} aria-label={'Toggle subtasks of '+t.name} className="w-5 shrink-0 text-muted"
                                  onClick={()=>{const next=new Set(collapsed);next.has(t.id)?next.delete(t.id):next.add(t.id);setCollapsed(next);}}>{collapsed.has(t.id)?'▸':'▾'}</button> :
                                  <span className="w-5 shrink-0 text-center text-muted">{t.parent_id && <Icon name="Child"/>}</span>}
                                <input type="checkbox" aria-label={'Complete '+t.name} checked={!!t.done_at} disabled={!canWrite || busy} className="h-4 w-4 shrink-0 accent-brand"
                                  onChange={()=>change(t,t.done_at?'todo':'done')}/>
                                <button className="min-w-0 flex-1 truncate text-left md:whitespace-normal" onClick={()=>setEditor(t)}>
                                  <span className={cx('break-words font-medium',t.done_at && 'text-muted line-through')}>{t.name}</span>
                                  {count>0 && <span className="ml-2 rounded bg-paper px-1.5 py-0.5 text-xs text-muted">{count} {count===1?'subtask':'subtasks'}</span>}
                                  <span className="ml-2">{hints(t)}</span>
                                </button>
                              </div>

                            </div>
                            <div className="hidden md:block">{badge(t)}</div><div className="hidden md:block">{avatar(t)}</div>
                            <div className="hidden md:block">{date(t)}</div><div className="hidden md:block">{flag(t)}</div>
                            <div className="flex items-center justify-end gap-1">
                              <TaskAddMenu
                                taskName={t.name}
                                canSubtask={canWrite}
                                canOneShot={session.isOwner}
                                onSubtask={() => add(p, t)}
                                onOneShot={() => setOneShotTask(t)}
                              />
                            </div>
                          </>}/>
                        {canWrite ? (
                          <div className="flex items-center pr-2"><button
                            type="button"
                            className="flex-1 border-t border-line/70 px-4 py-2 text-left text-xs font-semibold text-brand hover:bg-brand-soft/40"
                            onClick={()=>add(p)}
                          >
                            + Task
                          </button><EventLink/></div>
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
                  + Project
                </Button>
              </div>
            )}
          </section>
        );
      })}
    </div>}
    {!!archive.data?.length && <details className="text-sm"><summary className="cursor-pointer">Archived projects ({archive.data.length})</summary>
      {archive.data.map(p=><a key={p.id} className="block p-2 text-brand" href={'#/project/'+p.id}>{p.name}</a>)}</details>}
    {creating && <NewProjectModal entities={entities} defaultEntity={creating.entity_id || entities.find(e=>e.id===session.entity?.id)?.id}
      defaults={creating.property_id ? { property_id: creating.property_id } : {}} onClose={()=>setCreating(null)}
      onSaved={()=>{setCreating(null); projects.reload();}}/>}
    {edit && <TaskEditorModal key={edit.id||'new'} task={edit} projects={edit.id?scope:writable} rows={rows} people={people}
      canWrite={session.canWrite(byProject.get(edit.project_id).entity_id)} isOwner={session.isOwner}
      onOneShot={edit.id ? () => setOneShotTask(edit) : null}
      onClose={close}
      onSave={async patch=>{if (Object.keys(patch).length) await save(edit,patch);close();}}
      onDelete={async()=>{await api.del('/api/tasks/'+edit.id);tasks.setData(list=>list.filter(t=>t.id!==edit.id));close();}}
      onComment={replace} onMoved={()=>tasks.reload()}/>}
  </div>;
}
