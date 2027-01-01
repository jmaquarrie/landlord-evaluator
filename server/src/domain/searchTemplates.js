import { renderSites } from '../../../src/lib/searchTemplates.js';
import { website, searchConfig } from './researchRules.js';
import { audit } from './audit.js';
import { newId } from './ids.js';
import { badRequest, conflict } from './errors.js';

export async function templates(db) {
  return (await db.query('SELECT * FROM search_templates ORDER BY name')).rows;
}
export function resolveSearch(input, library, options) {
  const ids = input.templateIds || [];
  if (!Array.isArray(ids) || ids.length > 20 || !Array.isArray(input.websites))
    throw badRequest('Check the selected websites.');
  const manual = input.manualWebsites ?? input.websites;
  if (!Array.isArray(manual)) throw badRequest('Check website URLs.');
  const generated = ids.flatMap((id) => {
    const t = library.find((row) => row.id === id);
    if (!t) throw badRequest('Missing template. Reload the search.');
    try {
      return renderSites(t, input);
    } catch (e) {
      throw badRequest(e.message);
    }
  });
  const config = searchConfig({ ...input, websites: [...manual, ...generated] }, options);
  if (ids.length) Object.assign(config, { templateIds: ids, manualWebsites: manual });
  return config;
}
export async function saveTemplate(db, body, actor) {
  const { id, version, locations = {}, pattern, name } = body;
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 100 ||
    typeof pattern !== 'string' ||
    pattern.length > 1500 ||
    !locations ||
    typeof locations !== 'object' ||
    Array.isArray(locations) ||
    Object.values(locations).some((v) => typeof v !== 'string')
  )
    throw badRequest('Check the template name, URL and location IDs.');
  let sample;
  try {
    sample = renderSites(body, {}, true)[0];
  } catch (e) {
    throw badRequest(e.message);
  }
  if (!website(sample)) throw badRequest('Use a public HTTPS URL without credentials.');
  return db.transaction(async (tx) => {
    await tx.query('LOCK TABLE search_templates IN SHARE ROW EXCLUSIVE MODE');
    const before = (await templates(tx)).find((t) => t.id === id);
    if (id && (!before || before.version !== version)) throw conflict('Reload the template before editing.');
    if (id && body.remove === true) {
      const linked = await tx.query("SELECT id FROM deal_searches WHERE config->'templateIds' ? $1 LIMIT 1", [id]);
      if (linked.rows.length) throw conflict('Unlink the template from saved searches first.');
      await tx.query('DELETE FROM search_templates WHERE id=$1', [id]);
      await audit(tx, {actor, action:'delete', recordType:'search_templates', recordId:id, before});
      return before;
    }
    const args = [id || newId(), name.trim(), pattern, JSON.stringify(locations)];
    const after = (
      await tx.query(
        id
          ? 'UPDATE search_templates SET name=$2,pattern=$3,locations=$4,version=version+1 WHERE id=$1 RETURNING *'
          : 'INSERT INTO search_templates(id,name,pattern,locations) VALUES ($1,$2,$3,$4) RETURNING *',
        args,
      )
    ).rows[0];
    if (id) {
      const library = await templates(tx);
      const jobs = (await tx.query("SELECT * FROM deal_searches WHERE config->'templateIds' ? $1 FOR UPDATE", [id]))
        .rows;
      if (jobs.length !== body.usage) throw conflict('Search links changed. Reload before updating.');
      for (const job of jobs) {
        if (job.running_id) throw conflict('Wait for ' + job.config.name + ' to finish first.');
        const config = resolveSearch(job.config, library);
        await tx.query('UPDATE deal_searches SET config=$2,version=version+1,updated_at=now() WHERE id=$1', [
          job.id,
          JSON.stringify(config),
        ]);
      }
    }
    await audit(tx, {
      actor,
      action: id ? 'update' : 'create',
      recordType: 'search_templates',
      recordId: after.id,
      before,
      after,
    });
    return after;
  });
}
