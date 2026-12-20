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
