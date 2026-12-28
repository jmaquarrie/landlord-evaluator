export const states = {todo:'To do',active:'In progress',waiting:'Waiting',done:'Done'};
export const priorities = {urgent:'Urgent',high:'High',normal:'Normal',low:'Low'};
export const statusOf = t => t.done_at ? 'done' : t.work_state || 'todo';
export const statusPatch = (task, status) => status === 'done'
  ? {done_at:task.done_at || new Date().toISOString()}
  : {done_at:null,work_state:status};

export function groupBy(items, field) {
  const groups = new Map();
  for (const item of items) {
    if (!groups.has(item[field])) groups.set(item[field], []);
    groups.get(item[field]).push(item);
  }
  return groups;
}

// A filtered child still appears when the parent does not match the search.
export function outline(tasks, collapsed) {
  const ids = new Set(tasks.map(t => t.id));
  const children = groupBy(tasks,'parent_id');
  const stack = tasks.filter(t => !ids.has(t.parent_id)).reverse().map(task => ({task,depth:0}));
  const rows = [];
  while (stack.length) {
    const row = stack.pop();
    const nested = children.get(row.task.id) || [];
    rows.push({...row,count:nested.length});
    if (collapsed.has(row.task.id)) continue;
    for (let i=nested.length-1;i>=0;i--) stack.push({task:nested[i],depth:row.depth+1});
  }
  return rows;
}

/** The colours a task's status has on every screen. */
// A task's status is a grey box with a dot in one of these colours, the same on every screen.
export const statusDot = { todo: 'neutral', active: 'info', waiting: 'warning', done: 'success' };

// Who a task is for when it is not yet a named person (F-516). Project templates use the same words.
export const ASSIGNEE_ROLES = ['Letting agent', 'Tradesperson', 'Broker'];
const ROLE = 'role:';

/** The choices above the list of contacts: nobody, you, then the roles. `me` is the signed-in user. */
export const assigneeTop = (me) => [
  { value: '', label: 'Unassigned' },
  ...(me?.id ? [{ value: 'me', label: 'Me' }] : []),
  ...ASSIGNEE_ROLES.map((r) => ({ value: ROLE + r, label: r })),
];

/** The choice a task has now: 'me', 'role:Broker', a contact id, or '' for nobody. */
export function assigneeValue(task, me) {
  if (me?.id && (task.data?.ownerUserId === me.id || (me.contact_id && task.owner_contact_id === me.contact_id))) return 'me';
  if (task.owner_contact_id) return task.owner_contact_id;
  return ASSIGNEE_ROLES.includes(task.data?.owner) ? ROLE + task.data.owner : '';
}

/** What to save for a choice. Yours is also tied to your own contact, when you have one with your email address. */
export function assigneePatch(task, value, me) {
  const role = value?.startsWith(ROLE) ? value.slice(ROLE.length) : null;
  const patch = { owner_contact_id: value === 'me' ? me.contact_id || null : role ? null : value || null };
  const data = task.data || {};
  if (value === 'me') patch.data = { ...data, ownerUserId: me.id, owner: me.name || me.email || 'Me' };
  else if (role) patch.data = { ...data, ownerUserId: null, owner: role };
  else if (data.ownerUserId || data.owner) patch.data = { ...data, ownerUserId: null, owner: '' };
  return patch;
}

/** A new start or due date. The other date moves with it when they would otherwise be the wrong way round. */
export function datePatch(task, field, value) {
  const patch = { [field]: value || null };
  const other = field === 'due_on' ? 'start_on' : 'due_on';
  if (value && task[other] && (field === 'due_on' ? value < task[other] : value > task[other])) patch[other] = value;
  return patch;
}
