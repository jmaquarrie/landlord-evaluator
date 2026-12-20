const recordRoutes = {
  'deal-inbox':'candidate', property:'property', deal:'deal', contact:'contact', company:'company',
  project:'project', entity:'entity', statement:'statement', email:'email', calendar:'viewing',
  viewings:'viewing', outreach:'campaign', recipes:'recipe',
};

// Only take recognised record coordinates. Never forward raw query strings or form values.
export function chatLocation(hash,entityId) {
  const [path,query] = hash.replace(/^#/,'').split('?');
  const [section,id,child] = path.split('/').filter(Boolean);
  let recordType = recordRoutes[section], recordId = id;
  if (section==='tasks') {
    recordType = child ? 'task' : 'project';
    recordId = child || id;
  }
  if (section==='project' && new URLSearchParams(query).get('task')) {
    recordType = 'task';
    recordId = new URLSearchParams(query).get('task');
  }
  if (section==='recipes' && ['one-shots','runs','automations'].includes(id)) {
    recordType = id==='runs' ? 'recipe run' : null;
    recordId = child;
  }
  const result = {page:'#'+(path || '/')};
  if (typeof recordType==='string' && recordId && recordId!=='new') {
    try { return {...result,recordType,recordId:decodeURIComponent(recordId)}; }
    catch { return result; }
  }
  if (entityId && section!=='growth') result.entityId=entityId;
  return result;
}
