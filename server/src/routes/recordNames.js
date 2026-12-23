// GET /api/record-names: the names of records this person may open, so summaries can link to them.
import { FULL_ACCESS } from '../domain/access.js';
import { listRecords } from '../domain/records.js';
import { accessOf } from './records.js';

const TYPES = { entities: 'entity', properties: 'property', projects: 'project', contacts: 'contact', companies: 'company' };

export default async function recordNameRoutes(app, { db }) {
  app.get('/api/record-names', async (req) => {
    const access = accessOf(req) || FULL_ACCESS;
    const lists = await Promise.all(Object.entries(TYPES).map(async ([path, type]) =>
      (await listRecords(db, path, { limit: 5000 }, { access })).map(({ id, name }) => ({ type, id, name }))));
    if (access.isOwner) {
      lists.push((await db.query("SELECT 'deal' AS type, id, data->>'address' AS name FROM deals WHERE coalesce(data->>'address', '') <> ''")).rows);
      lists.push((await db.query("SELECT 'recipe' AS type, id, name FROM recipes WHERE NOT coalesce(is_one_shot, false)")).rows);
    }
    return lists.flat();
  });
}
