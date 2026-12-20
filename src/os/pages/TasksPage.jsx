import { useMemo, useState } from 'react';
import { Button, Card, EmptyState, Modal, Notice, Segmented, Select, TextArea, TextInput, Toggle, cx } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { AttachmentsPanel, ErrorNotice, Loading, RequireServer } from '../components.jsx';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { dayMonth, daysUntil, initials } from '../format.js';
import { NewProjectModal, ProjectsCalendar, projectProgress } from './ProjectsPage.jsx';
import { states, priorities, groupBy, outline, statusOf, statusPatch } from '../../lib/taskWorkspace.js';

const tones = {
  todo:'bg-slate-100 text-slate-600', active:'bg-sky-100 text-sky-800',
  waiting:'bg-amber-100 text-amber-900', done:'bg-teal-soft text-teal',
};
const flags = {urgent:'text-rose-600',high:'text-orange-600',normal:'text-sky-700',low:'text-muted'};
const options = obj => Object.entries(obj).map(([value,label]) => ({value,label}));
const path = id => id ? '/tasks/'+encodeURIComponent(id) : '/tasks';
const box = 'h-9 min-w-0 rounded-md border border-line bg-white px-2.5 text-sm focus:border-teal';
const grid = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 md:grid-cols-[minmax(0,1fr)_115px_110px_88px_85px_auto]';
const shapes = {
  List:'M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1',
  Board:'M3 4h5v16H3zM11 4h4v10h-4zM18 4h4v13h-4z',
  Calendar:'M3 5h18v16H3zM7 3v5M17 3v5M3 10h18',
  Child:'M5 4v11h14m-5-5 5 5-5 5',
  Folder:'M3 6h7l2 2h9v12H3z',
  Flag:'M5 21V4c5-4 9 4 15 0v10c-6 4-10-4-15 0',
};
function Icon({name}) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" fill={name==='Flag'?'currentColor':'none'} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={shapes[name]}/></svg>;
}

async function loadAll(resource, query={}) {
  const result = [];
  while (true) {
    const rows = await api.get('/api/'+resource,{...query,limit:5000,offset:result.length});
    result.push(...rows);
    if (rows.length < 5000) return result;
  }
}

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
  const [view,setView] = useState('List');
  const [search,setSearch] = useState('');
  const [status,setStatus] = useState('');
  const [owner,setOwner] = useState('');
  const [sort,setSort] = useState('created');
  const [collapsed,setCollapsed] = useState(new Set());
  const [collapsedProjects,setCollapsedProjects] = useState(new Set());
  const [editor,setEditor] = useState(null);
  const [creating,setCreating] = useState(null); // null or { property_id, entity_id }
  const [oneShotTask,setOneShotTask] = useState(null);
  const [recipeNotice,setRecipeNotice] = useState(null);
  const [error,setError] = useState(null);
  const [busy,setBusy] = useState(false);
  const [drag,setDrag] = useState(null);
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
  const children = groupBy(rows,'parent_id');
  const due = t => t.due_on && !t.done_at && daysUntil(t.due_on)<0;
  const person = t => people.get(t.owner_contact_id) || t.data?.owner;
  const blocked = t => t.depends_on?.some(id=>!byId.get(id)?.done_at);
  const matches = rows.filter(t=>
    (!status || (status==='late' ? due(t) : status==='open' ? !t.done_at : statusOf(t)===status)) &&
    (!owner || (owner==='none' ? !t.owner_contact_id : t.owner_contact_id===owner)) &&
    [t.name,t.stage,t.description,person(t),byProject.get(t.project_id).name,...(t.tags||[])].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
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
  function add(project=writable[0], parent=null, state='todo') {
    setEditor({project_id:project.id,parent_id:parent?.id || null, stage:parent?.stage || project.stage || 'Tasks', work_state:state});
  }
  function replace(t) {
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
  if (projectId && !current) return <Card>Project unavailable in this workspace. <a className="text-teal underline" href="#/tasks">All tasks</a></Card>;

  const badge = t => <select aria-label={'Status of '+t.name} disabled={busy || !session.canWrite(byProject.get(t.project_id).entity_id)}
    className={cx('max-w-full rounded-md px-1.5 py-1 text-xs font-semibold',tones[statusOf(t)])}
    value={statusOf(t)} onChange={e=>change(t,e.target.value)}>
    {Object.entries(states).map(([key,name])=><option className="bg-white text-ink" key={key} value={key}>{name}</option>)}
  </select>;
  const avatar = t => <span title={person(t) || 'Unassigned'} className="flex min-w-0 items-center gap-1.5 text-xs">
    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-teal-soft text-[10px] font-bold text-teal">{person(t)?initials(person(t)):'–'}</span>
    <span className="truncate">{person(t)?.split(' ')[0] || 'Unassigned'}</span></span>;
  const date = t => <span className={cx('text-xs',due(t)?'font-semibold text-rose-700':'text-muted')}>{daysUntil(t.due_on)===0?'Today':dayMonth(t.due_on)}</span>;
  const flag = t => <span className={cx('flex items-center gap-1 text-xs font-medium',flags[t.priority])}><Icon name="Flag"/>{priorities[t.priority]}</span>;
  const hints = t => <span className="inline-flex flex-wrap items-center gap-1 text-[11px] font-normal text-muted">
    {blocked(t) && !t.done_at && <span className="text-amber-800">Blocked</span>}
    {t.checklist?.length>0 && <span>☑ {t.checklist.filter(c=>c.done).length}/{t.checklist.length}</span>}
    {t.tags?.map(tag=><span key={tag} className="rounded bg-violet-50 px-1.5 py-0.5 text-violet-800">{tag}</span>)}
  </span>;

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight">Tasks</h1>
        <p className="text-sm text-muted">{rows.filter(t=>!t.done_at).length} open · {rows.filter(t=>t.done_at).length} completed · {rows.filter(due).length} overdue</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <a href="#/projects" className="flex items-center gap-1.5 px-2 text-sm font-medium text-teal"><Icon name="Folder"/>Projects</a>
        {!!entities.length && <Button onClick={()=>setCreating({ property_id: session.property?.id || '', entity_id: session.entity?.id || '' })}>+ New project</Button>}
        {!!writable.length && <Button variant="primary" onClick={()=>add()}>+ Add task</Button>}
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-3 border-b border-line">
      <select className={box+' mb-2 max-w-full font-semibold'} aria-label="Project" value={projectId||''} onChange={e=>navigate(path(e.target.value))}>
        <option value="">All projects</option>{all.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <div className="flex gap-1">{['List','Board','Calendar'].map(v=><button key={v} onClick={()=>setView(v)} aria-pressed={view===v}
        className={cx('flex items-center gap-1.5 border-b-2 px-3 py-3 text-sm font-medium',view===v?'border-teal text-teal':'border-transparent text-muted hover:text-ink')}><Icon name={v}/>{v}</button>)}</div>
      {current && <a href={'#/project/'+current.id} className="ml-auto mb-2 text-sm text-teal">Project details</a>}
    </div>
    <ErrorNotice error={error || contacts.error || propertiesLoad.error}/>
    {recipeNotice && (
      <Notice tone="success">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>
            1-shot recipe started for <strong>{recipeNotice.taskName}</strong>.
          </span>
          <div className="flex items-center gap-2">
            {recipeNotice.runId && (
              <a href={`#/recipes/runs/${encodeURIComponent(recipeNotice.runId)}`} className="font-semibold underline">
                Open recipe run →
              </a>
            )}
            <button type="button" onClick={() => setRecipeNotice(null)} className="text-xs underline">
              Dismiss
            </button>
          </div>
        </div>
      </Notice>
    )}
    {scope.length>0 && <div className="flex flex-wrap items-center gap-2">
      <input className={box+' flex-1 basis-48'} type="search" aria-label="Search tasks" placeholder="Search tasks, tags or people" value={search} onChange={e=>setSearch(e.target.value)}/>
      <select className={box} aria-label="Filter status" value={status} onChange={e=>setStatus(e.target.value)}>
        <option value="">All statuses</option><option value="open">Open</option><option value="late">Overdue</option>
        {Object.entries(states).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select>
      <select className={box+' max-w-[180px]'} aria-label="Filter assignee" value={owner} onChange={e=>setOwner(e.target.value)}>
        <option value="">All assignees</option><option value="none">Unassigned</option>
        {[...new Set(rows.map(t=>t.owner_contact_id).filter(Boolean))].map(id=><option key={id} value={id}>{people.get(id)||'Contact'}</option>)}
      </select>
      <select className={box} aria-label="Sort tasks" value={sort} onChange={e=>setSort(e.target.value)}>
        <option value="created">Newest first</option><option value="due">Due date</option><option value="priority">Priority</option>
      </select>
      {filtered && <Button onClick={()=>{setSearch('');setOwner('');setStatus('');}}>Clear</Button>}
    </div>}
    {!scope.length ? <EmptyState title="Start your first project" body={entities.length?'Create a blank project or use a template to schedule your tasks.':'A project needs an owning entity with write access.'}
      action={entities.length ? <Button variant="primary" onClick={()=>setCreating({ property_id: session.property?.id || '', entity_id: session.entity?.id || '' })}>New project</Button> : session.isOwner && <a href="#/settings/entities" className="text-teal underline">Manage entities</a>}/> :
    filtered && !matches.length ? <EmptyState title="No matching tasks" body="Try another search or clear the filters."/> :
    view==='Calendar' ? <ProjectsCalendar cards={cards} onTask={setEditor}/> :
    view==='Board' ? <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {Object.entries(states).map(([key,label])=>{
        const items=matches.filter(t=>statusOf(t)===key);
        return <section key={key} aria-label={label} onDragOver={e=>e.preventDefault()} onDrop={e=>{
          e.preventDefault(); change(byId.get(drag),key);setDrag(null);
        }} className={cx('min-h-32 rounded-xl bg-black/[.035] p-2',drag && 'ring-1 ring-teal/25')}>
          <div className="mb-2 flex items-center gap-2 p-1">
            <h2 className={cx('rounded-md px-2 py-1 text-xs font-semibold',tones[key])}>{label}</h2>
            <span className="text-xs text-muted">{items.length}</span>
            {writable.length>0 && key!=='done' && <button className="ml-auto px-2 text-lg text-muted" aria-label={'Add to '+label} onClick={()=>add(writable[0],null,key)}>+</button>}
          </div>
          {items.map(t=>{
            const project=byProject.get(t.project_id);
            const nested=children.get(t.id)||[];
            return <article key={t.id} draggable={session.canWrite(project.entity_id)}
              onDragStart={e=>{e.dataTransfer.setData('text/plain',t.id);setDrag(t.id);}} onDragEnd={()=>setDrag(null)}
              className="mb-2 rounded-lg border border-line bg-white p-3 shadow-sm hover:border-teal/50">
              <button className="block w-full space-y-2 text-left" onClick={()=>setEditor(t)}>
                <span className="block truncate text-xs text-muted">{byId.get(t.parent_id)?.name || project.name}</span>
                <span className="block break-words text-sm font-semibold">{t.name}</span>
                {hints(t)}
                {nested.length>0 && <span className="block text-xs text-muted">{nested.filter(x=>x.done_at).length}/{nested.length} subtasks</span>}
                <span className="flex items-center justify-between">{flag(t)}{date(t)}</span>
              </button>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-1 border-t border-line pt-2">{avatar(t)}
                <div className="flex items-center gap-1">
                  {session.isOwner && (
                    <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[11px] text-teal" onClick={()=>setOneShotTask(t)}>
                      + 1-shot recipe
                    </Button>
                  )}
                  {session.canWrite(project.entity_id) && <button className="px-2 text-lg text-teal" title="Add subtask" aria-label={'Add subtask to '+t.name} onClick={()=>add(project,t)}>+</button>}
                  {badge(t)}
                </div>
              </div>
            </article>;
          })}
          {!items.length && <p className="py-4 text-center text-xs text-muted">No tasks</p>}
        </section>;
      })}
    </div> :
    <div className="space-y-4">
      {propertyBuckets.map(({ pid, property, cards: propCards }) => {
        const openCount = propCards.reduce((s, c) => s + (c.prog.total - c.prog.done), 0);
        return (
          <section key={pid} className="rounded-xl border border-line bg-paper/45 p-2.5 sm:p-3">
            <header className="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex min-w-0 items-center gap-2">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-ink text-xs font-bold text-white" aria-hidden="true">
                  {property ? 'P' : 'G'}
                </span>
                <div className="min-w-0">
                  <h2 className="truncate font-display text-sm font-bold text-ink sm:text-[15px]">
                    {property ? (
                      <a href={`#/property/${property.id}`} className="hover:text-teal hover:underline">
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
                const isProjectCollapsed = !filtered && collapsedProjects.has(p.id);
                return (
                  <section key={p.id} className="overflow-hidden rounded-xl border border-line bg-white shadow-card">
                    <div className="flex flex-wrap items-center gap-2.5 border-b border-line px-3 py-2.5 sm:px-4">
                      <button
                        type="button"
                        aria-expanded={!isProjectCollapsed}
                        aria-label={`${isProjectCollapsed ? 'Expand' : 'Collapse'} project ${p.name}`}
                        onClick={() => toggleProjectCollapse(p.id)}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs text-muted hover:bg-paper hover:text-ink"
                      >
                        {isProjectCollapsed ? '▸' : '▾'}
                      </button>
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-teal-soft text-teal"><Icon name="Folder"/></span>
                      <h3 className="min-w-0 break-words font-display text-sm font-semibold">
                        <a href={'#'+path(p.id)} className="hover:text-teal hover:underline">{p.name}</a>
                      </h3>
                      <span className="inline-flex h-5 items-center rounded-full border border-line bg-paper px-2 text-[11px] font-semibold tabular-nums text-muted">
                        {filtered ? `${group.length} shown` : `${prog.done}/${prog.total}`}
                      </span>
                      <span className="text-xs text-muted">{session.entityById[p.entity_id]?.name}</span>
                      <div className="ml-auto flex items-center gap-2 text-xs text-muted">
                        <div className="hidden h-1.5 w-20 rounded-full bg-paper sm:block">
                          <div className="h-full rounded-full bg-teal" style={{width:(prog.total ? prog.done/prog.total*100 : 0)+'%'}}/>
                        </div>
                        <a href={'#/project/'+p.id} className="text-xs font-medium text-teal hover:underline">Details</a>
                      </div>
                    </div>

                    {!isProjectCollapsed && (
                      <>
                        {group.length>0 && <div className={cx(grid,'border-b border-line bg-paper/50 py-1.5 text-xs font-medium text-muted')}>
                          <span className="pl-7">Task</span><span className="hidden md:block">Status</span><span className="hidden md:block">Assignee</span>
                          <span className="hidden md:block">Due date</span><span className="hidden md:block">Priority</span><span className="hidden md:block" />
                        </div>}
                        {outline(group,filtered?new Set():collapsed).map(({task:t,depth,count})=>
                          <div key={t.id} className={cx(grid,'border-b border-line py-2 text-sm last:border-0 hover:bg-paper/40')}>
                            <div className="min-w-0" style={{paddingLeft:Math.min(depth,4)*18}}>
                              <div className="flex items-center gap-2">
                                {count && !filtered ? <button aria-expanded={!collapsed.has(t.id)} aria-label={'Toggle subtasks of '+t.name} className="w-5 shrink-0 text-muted"
                                  onClick={()=>{const next=new Set(collapsed);next.has(t.id)?next.delete(t.id):next.add(t.id);setCollapsed(next);}}>{collapsed.has(t.id)?'▸':'▾'}</button> :
                                  <span className="w-5 shrink-0 text-center text-muted">{t.parent_id && <Icon name="Child"/>}</span>}
                                <input type="checkbox" aria-label={'Complete '+t.name} checked={!!t.done_at} disabled={!canWrite || busy} className="h-4 w-4 shrink-0 accent-teal"
                                  onChange={()=>change(t,t.done_at?'todo':'done')}/>
                                <button className="min-w-0 flex-1 text-left" onClick={()=>setEditor(t)}>
                                  <span className={cx('break-words font-medium',t.done_at && 'text-muted line-through')}>{t.name}</span>
                                  {count>0 && <span className="ml-2 rounded bg-paper px-1.5 py-0.5 text-xs text-muted">{count} {count===1?'subtask':'subtasks'}</span>}
                                  <span className="ml-2">{hints(t)}</span>
                                </button>
                              </div>
                              <div className="ml-7 mt-1 flex flex-wrap items-center gap-2 md:hidden">{badge(t)}{date(t)}{flag(t)}{avatar(t)}</div>
                            </div>
                            <div className="hidden md:block">{badge(t)}</div><div className="hidden md:block">{avatar(t)}</div>
                            <div className="hidden md:block">{date(t)}</div><div className="hidden md:block">{flag(t)}</div>
                            <div className="flex items-center justify-end gap-1">
                              {session.isOwner && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2 text-xs text-teal"
                                  onClick={() => setOneShotTask(t)}
                                >
                                  + 1-shot recipe
                                </Button>
                              )}
                              {canWrite && <button type="button" title="Add subtask" aria-label={'Add subtask to '+t.name} className="h-7 w-7 rounded-md text-lg leading-none text-teal hover:bg-teal-soft" onClick={()=>add(p,t)}>+</button>}
                            </div>
                          </div>)}
                        {canWrite ? (
                          <button
                            type="button"
                            className="w-full border-t border-line/70 px-4 py-2 text-left text-xs font-semibold text-teal hover:bg-teal-soft/40"
                            onClick={()=>add(p)}
                          >
                            + Task
                          </button>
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
    {creating && <NewProjectModal entities={entities} defaultEntity={creating.entity_id || entities.find(e=>e.id===session.entity?.id)?.id}
      defaults={creating.property_id ? { property_id: creating.property_id } : {}} onClose={()=>setCreating(null)}
      onSaved={()=>{setCreating(null); projects.reload();}}/>}
    {edit && <TaskEditor key={edit.id||'new'} task={edit} projects={edit.id?scope:writable} rows={rows} people={people}
      canWrite={session.canWrite(byProject.get(edit.project_id).entity_id)} isOwner={session.isOwner}
      onOneShot={edit.id ? () => setOneShotTask(edit) : null}
      onClose={close}
      onSave={async patch=>{if (Object.keys(patch).length) await save(edit,patch);close();}}
      onDelete={async()=>{await api.del('/api/tasks/'+edit.id);tasks.setData(list=>list.filter(t=>t.id!==edit.id));close();}}
      onComment={replace}/>}
    {oneShotTask && (
      <OneShotRecipeModal
        task={oneShotTask}
        project={byProject.get(oneShotTask.project_id)}
        property={propById.get(byProject.get(oneShotTask.project_id)?.property_id)}
        contacts={contacts.data || []}
        onClose={() => setOneShotTask(null)}
        onStarted={(res) => {
          const runId = res?.run?.id || res?.id || null;
          setRecipeNotice({ taskName: oneShotTask.name, runId });
          setOneShotTask(null);
        }}
      />
    )}
  </div>;
}

function TaskEditor({task,projects,rows,people,canWrite,isOwner,onOneShot,onClose,onSave,onDelete,onComment}) {
  const [form,setForm] = useState({
    project_id:task.project_id, parent_id:task.parent_id||'', name:task.name||'', stage:task.stage||'',
    owner_contact_id:task.owner_contact_id||'', due_on:task.due_on||'', priority:task.priority||'normal',
    description:task.description||'', checklist:task.checklist||[], depends_on:task.depends_on||[],
    state:statusOf(task), tags:(task.tags||[]).join(', '),
  });
  const [comments,setComments] = useState(task.comments||[]);
  const [comment,setComment] = useState('');
  const [error,setError] = useState(null);
  const [busy,setBusy] = useState(false);
  const set = changes => setForm(f=>({...f,...changes}));
  const same = rows.filter(t=>t.project_id===form.project_id && t.id!==task.id);
  const field = key => ({value:form[key],onChange:value=>set({[key]:value})});
  async function act(fn) {
    setBusy(true);setError(null);
    try {await fn();} catch(e){setError(e);} finally {setBusy(false);}
  }
  function save() {
    const {state,tags,...values}=form;
    const patch = {...values, name:values.name.trim(), parent_id:values.parent_id||null,
      due_on:values.due_on||null,owner_contact_id:values.owner_contact_id||null,
      tags:[...new Set(tags.split(',').map(s=>s.trim()).filter(Boolean))],
      checklist:values.checklist.filter(c=>c.text.trim()),...statusPatch(task,state)};
    if (task.id) {
      delete patch.project_id;
      for (const key of Object.keys(patch)) {
        if (JSON.stringify(patch[key])===JSON.stringify(task[key])) delete patch[key];
      }
      if (state===statusOf(task)) {delete patch.work_state; delete patch.done_at;}
    }
    act(()=>onSave(patch));
  }
  async function remove() {
    if (await confirmDialog({title:'Delete task',message:'Delete “'+task.name+'” and its comments? This cannot be undone.'})) act(onDelete);
  }
  const close = () => {if(!busy) onClose();};
  return <Modal open wide title={task.id ? 'Task details' : form.parent_id ? 'New subtask' : 'New task'} onClose={close}
    footer={<>
      {task.id && canWrite && <Button className="mr-auto" variant="danger" disabled={busy} onClick={remove}>Delete</Button>}
      {task.id && isOwner && onOneShot && (
        <Button disabled={busy} onClick={() => { close(); onOneShot(); }}>
          + 1-shot recipe
        </Button>
      )}
      <Button onClick={close}>{canWrite?'Cancel':'Close'}</Button>
      {canWrite && <Button variant="primary" disabled={busy || !form.name.trim()} onClick={save}>{task.id?'Save changes':form.parent_id?'Create subtask':'Create task'}</Button>}
    </>}>
    <div className="space-y-4 text-left">
      <fieldset disabled={busy || !canWrite} className="min-w-0 space-y-3">
        <TextInput autoFocus label="Task name" placeholder="What needs doing?" {...field('name')}/>
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Project" value={form.project_id} disabled={!!task.id || !!task.parent_id}
            onChange={id=>set({project_id:id,parent_id:'',depends_on:[],stage:projects.find(p=>p.id===id)?.stage||'Tasks'})}
            options={projects.map(p=>({value:p.id,label:p.name}))}/>
          <Select label="Parent task" {...field('parent_id')} options={[{value:'',label:'Top level'},...same.map(t=>({value:t.id,label:t.name}))]}/>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Select label="Status" {...field('state')} options={options(states)}/>
          <Select label="Priority" {...field('priority')} options={options(priorities)}/>
          <Select label="Assignee" {...field('owner_contact_id')} options={[{value:'',label:task.data?.owner || 'Unassigned'},...[...people].map(([value,label])=>({value,label}))]}/>
          <TextInput label="Due date" type="date" {...field('due_on')}/>
        </div>
        <TextArea rows={2} label="Description" placeholder="Add notes or instructions…" {...field('description')}/>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Tags" placeholder="Separate with commas" {...field('tags')}/>
          <TextInput label="Project stage" {...field('stage')}/>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between text-sm font-semibold">
            Checklist · {form.checklist.filter(i=>i.done).length}/{form.checklist.length}
            {canWrite && <Button size="sm" onClick={()=>set({checklist:[...form.checklist,{text:'',done:false}]})}>+ Add item</Button>}
          </div>
          {form.checklist.map((item,i)=>{
            const change = patch=>set({checklist:form.checklist.map((v,j)=>i===j?{...v,...patch}:v)});
            return <div key={i} className="flex items-center gap-2">
              <input type="checkbox" aria-label={'Check item '+(i+1)} checked={item.done} onChange={e=>change({done:e.target.checked})}/>
              <input className={box+' flex-1'} aria-label={'Checklist item '+(i+1)} value={item.text} onChange={e=>change({text:e.target.value})}/>
              <Button variant="ghost" aria-label="Remove item" onClick={()=>set({checklist:form.checklist.filter((_,j)=>i!==j)})}>×</Button>
            </div>;
          })}
        </div>
        {same.length>0 && <details>
          <summary className="cursor-pointer text-sm font-semibold">Dependencies · {form.depends_on.length}</summary>
          <div className="mt-1 max-h-44 overflow-auto">
            {same.map(t=><label key={t.id} className="flex items-center gap-2 py-1 text-sm">
              <input type="checkbox" checked={form.depends_on.includes(t.id)} onChange={e=>set({depends_on:e.target.checked?[...form.depends_on,t.id]:form.depends_on.filter(id=>id!==t.id)})}/>
              {t.name} {t.done_at?'✓':''}
            </label>)}
          </div>
        </details>}
      </fieldset>
      {task.id && <>
        <section className="space-y-2 border-t border-line pt-3 text-sm">
          <h3 className="font-semibold">Comments</h3>
          {comments.map((c,i)=><div key={i} className="rounded-md bg-paper p-2">
            <p className="text-xs text-muted">{c.author} · {new Date(c.at).toLocaleString('en-GB')}</p>
            <p className="whitespace-pre-wrap break-words">{c.text}</p>
          </div>)}
          {canWrite && <div className="flex gap-2">
            <input className={box+' flex-1'} aria-label="Comment" placeholder="Write a comment…" value={comment} disabled={busy} onChange={e=>setComment(e.target.value)}/>
            <Button disabled={busy || !comment.trim()} onClick={()=>act(async()=>{
              const row=await api.post('/api/tasks/'+task.id+'/comments',{text:comment});
              onComment(row);setComments(row.comments);setComment('');
            })}>Post</Button>
          </div>}
        </section>
        <details><summary className="cursor-pointer text-sm font-semibold">Attachments</summary>
          <AttachmentsPanel recordType="task" recordId={task.id} canWrite={canWrite}/>
        </details>
      </>}
      <ErrorNotice error={error}/>
    </div>
  </Modal>;
}

function OneShotRecipeModal({ task, project, property, contacts, onClose, onStarted }) {
  const initialContact = contacts.find((c) => c.id === task.owner_contact_id) || null;
  const [contactId, setContactId] = useState(initialContact?.id || '');
  const [channel, setChannel] = useState(initialContact?.phone ? 'call.place' : 'email.send');
  const [name, setName] = useState(initialContact?.name || task.data?.owner || '');
  const [email, setEmail] = useState(initialContact?.email || '');
  const [phone, setPhone] = useState(initialContact?.phone || '');
  const [subject, setSubject] = useState(`${property ? `${property.name}: ` : ''}${task.name}`);
  const [goal, setGoal] = useState(
    `Following up on task "${task.name}"${project ? ` (${project.name})` : ''}${property ? ` at ${property.name}` : ''}. Please confirm status and next steps.`,
  );
  const [dryRun, setDryRun] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const pickContact = (id) => {
    setContactId(id);
    const c = contacts.find((x) => x.id === id);
    if (c) {
      setName(c.name || '');
      setEmail(c.email || '');
      setPhone(c.phone || '');
    }
  };

  const validDestination =
    channel === 'email.send' ? Boolean(email.trim()) : Boolean(phone.trim());
  const canSubmit = !busy && Boolean(name.trim()) && Boolean(goal.trim()) && validDestination && (channel !== 'email.send' || Boolean(subject.trim()));

  const submit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const actionStep =
        channel === 'email.send'
          ? {
              id: 'action0',
              type: 'email.send',
              label: `Email ${name.trim()}`,
              config: {
                to: '{{inputs.email}}',
                subject: subject.trim(),
                body: goal.trim(),
              },
            }
          : channel === 'sms.send'
            ? {
                id: 'action0',
                type: 'sms.send',
                label: `SMS ${name.trim()}`,
                config: {
                  to: '{{inputs.phone}}',
                  body: goal.trim(),
                },
              }
            : {
                id: 'action0',
                type: 'call.place',
                label: `Call ${name.trim()}`,
                config: {
                  to: '{{inputs.phone}}',
                  contactName: '{{inputs.name}}',
                  purpose: task.name,
                  goal: goal.trim(),
                  brief: goal.trim(),
                },
              };

      const steps = [
        {
          id: 'review0',
          type: 'approval.ask',
          label: `Approve 1-shot ${channel === 'email.send' ? 'email' : channel === 'sms.send' ? 'SMS' : 'call'}`,
          config: {
            title: `${channel === 'email.send' ? 'Email' : channel === 'sms.send' ? 'SMS' : 'Call'} ${name.trim()} — ${task.name}`,
            summary: channel === 'email.send' ? `${subject.trim()}\n\n${goal.trim()}` : goal.trim(),
            kind: 'recipe',
            timeoutHours: 48,
            options: [],
          },
          onSuccess: 'action0',
        },
        actionStep,
      ];

      const inputsList = [
        { key: 'name', label: 'Contact name', type: 'text', required: true },
        ...(channel === 'email.send'
          ? [{ key: 'email', label: 'Email', type: 'text', required: true }]
          : [{ key: 'phone', label: 'Phone', type: 'text', required: true }]),
      ];

      const recipePayload = {
        name: `1-shot: ${task.name}`.slice(0, 120),
        description: `Single-use recipe for task "${task.name}"`,
        enabled: true,
        is_one_shot: true,
        attached_record_type: 'task',
        attached_record_id: task.id,
        trigger: { kind: 'manual', builder: 'one-shot' },
        inputs: inputsList,
        limits: {
          mayCommit: false,
          maxSpendGBP: 0,
          maxCallsPerRun: 1,
          maxCallMinutes: 6,
          expiresAfterDays: 7,
        },
        steps,
        tags: ['one-shot', 'task'],
      };

      const created = await api.post('/api/recipes', recipePayload);
      const runPayload = {
        inputs: {
          recordType: 'task',
          recordId: task.id,
          taskId: task.id,
          taskName: task.name,
          projectId: project?.id || '',
          propertyId: property?.id || '',
          name: name.trim(),
          email: email.trim(),
          phone: phone.trim(),
        },
        dryRun,
        record_type: 'task',
        record_id: task.id,
        one_shot: true,
        ...(property?.id ? { propertyId: property.id } : {}),
      };
      const runRes = await api.post(`/api/recipes/${created.id}/runs`, runPayload);
      onStarted(runRes);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={`+ 1-shot recipe · ${task.name}`}
      onClose={() => !busy && onClose()}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!canSubmit} onClick={submit}>
            {busy ? 'Starting…' : dryRun ? 'Start dry run' : 'Create & run recipe'}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-3 text-left">
        <ErrorNotice error={error} />
        <p className="text-xs text-muted">
          Create and run a single-use outreach recipe linked to this task. Outbound steps pause for your approval first.
        </p>
        <div>
          <div className="mb-1 text-[11px] font-medium text-muted">Channel</div>
          <Segmented
            size="sm"
            label="Channel"
            value={channel}
            onChange={setChannel}
            options={[
              { value: 'call.place', label: 'AI Call' },
              { value: 'email.send', label: 'Email' },
              { value: 'sms.send', label: 'SMS' },
            ]}
          />
        </div>
        {contacts.length > 0 && (
          <Select
            label="Prefill from saved contact (optional)"
            value={contactId}
            onChange={pickContact}
            options={[
              { value: '', label: 'Manual entry…' },
              ...contacts.map((c) => ({
                value: c.id,
                label: `${c.name}${c.phone || c.email ? ` (${c.phone || c.email})` : ''}`,
              })),
            ]}
          />
        )}
        <div className="grid gap-2.5 sm:grid-cols-3">
          <TextInput label="Contact name *" value={name} onChange={setName} placeholder="Jane Smith" />
          <TextInput label={`Email${channel === 'email.send' ? ' *' : ''}`} type="email" value={email} onChange={setEmail} placeholder="jane@example.com" />
          <TextInput label={`Phone${channel !== 'email.send' ? ' *' : ''}`} value={phone} onChange={setPhone} placeholder="+447..." />
        </div>
        {channel === 'email.send' && (
          <TextInput label="Email subject *" value={subject} onChange={setSubject} />
        )}
        <TextArea
          rows={3}
          label={channel === 'email.send' ? 'Email message *' : channel === 'sms.send' ? 'SMS text *' : 'Call goal & brief *'}
          value={goal}
          onChange={setGoal}
        />
        <Toggle
          checked={dryRun}
          onChange={setDryRun}
          label="Simulate as dry run"
          hint="Test the sequence without sending a live call, email, or SMS."
        />
      </form>
    </Modal>
  );
}
