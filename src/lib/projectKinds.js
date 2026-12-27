// The project pages that show one kind of project (F-567). A kind comes from the template a project
// was made with: its type, or its name for templates made before they had one.
export const PROJECT_KINDS = {
  maintenance: { title: 'Maintenance projects', empty: 'No maintenance projects', types: ['maintenance'] },
  tenant: { title: 'Tenant projects', empty: 'No tenant projects', types: ['move-in', 'move-out'], names: /^(new tenancy|tenant departure|move[ -]?(in|out))\b/i },
};

/** The templates of one kind, newest version of each only. */
export function templatesOfKind(kind, templates = []) {
  const { types, names } = PROJECT_KINDS[kind];
  const newest = new Map();
  for (const t of templates) {
    if (!types.includes(t.body?.type) && !names?.test(t.name)) continue;
    if (!newest.has(t.name) || newest.get(t.name).version < t.version) newest.set(t.name, t);
  }
  return [...newest.values()];
}

/** Whether a project is of a kind. `templates` holds every version, as a project keeps its own. */
export function isProjectOfKind(kind, project, templates = []) {
  const { types, names } = PROJECT_KINDS[kind];
  if (types.includes(project.data?.type)) return true;
  return Boolean(names && project.template_id && names.test(templates.find((t) => t.id === project.template_id)?.name || ''));
}

/** The latest due date among a project's open tasks, or null (F-578). */
export function latestDue(tasks) {
  return tasks.reduce((last, t) => (!t.done_at && t.due_on && (!last || t.due_on > last) ? t.due_on : last), null);
}
