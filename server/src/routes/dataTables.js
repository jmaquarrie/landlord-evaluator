import { addRow, createTable, deleteRow, deleteTable, getTable, listTables, readAgain, tableRows, updateRow, updateTable } from '../domain/dataTables.js';
import { accessOf, actorOf } from './records.js';
import { createOwned } from '../domain/recordOwners.js';

const base = '/api/tables';

/** Data tables belong to a signed-in owner, like the recipes that fill them. */
export function tableRoutes(app, { db, personOnly }) {
  const owned = (handler) => async (req, reply) => { personOnly(req); return handler(req, { actor: actorOf(req) }, reply); };
  app.get(base, owned(() => listTables(db)));
  app.post(base, owned(async (req, who, reply) => { reply.code(201); return createOwned(db, 'tables', accessOf(req), req.body?.owner_user_id, () => createTable(db, req.body, who)); }));
  app.get(`${base}/:id`, owned(async (req) => ({
    table: await getTable(db, req.params.id),
    rows: await tableRows(db, req.params.id),
    runs: (await db.query(
      `SELECT DISTINCT r.id, r.started_at, c.name FROM data_table_rows d JOIN recipe_runs r ON r.id::text = d.run_id JOIN recipes c ON c.id = r.recipe_id
       WHERE d.table_id = $1 AND d.deleted_at IS NULL ORDER BY r.started_at DESC`, [req.params.id])).rows,
  })));
  app.patch(`${base}/:id`, owned((req, who) => updateTable(db, req.params.id, req.body, who)));
  app.delete(`${base}/:id`, owned(async (req, who, reply) => { await deleteTable(db, req.params.id, who); reply.code(204); }));
  app.post(`${base}/:id/rows`, owned(async (req, who, reply) => { reply.code(201); return addRow(db, req.params.id, req.body, who); }));
  app.patch(`${base}/:id/rows/:row`, owned((req, who) => updateRow(db, req.params.id, req.params.row, req.body, who)));
  app.delete(`${base}/:id/rows/:row`, owned(async (req, who, reply) => { await deleteRow(db, req.params.id, req.params.row, who); reply.code(204); }));
  app.post(`${base}/:id/rows/:row/read`, owned(async (req, who) => { await readAgain(db, req.params.id, req.params.row, who); return { ok: true }; }));
}
