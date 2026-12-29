// Data tables: saving tables and rows, and the recipe side of them. A reply is saved as a row at once, then AI
// fills in the columns, so nothing is lost if AI is off or busy. Recipes add and change rows; only people delete.
import { cleanColumns, readValue, tableText } from '../../../src/lib/dataTables.js';
import { audit } from './audit.js';
import { HttpError, badRequest } from './errors.js';
import { newId } from './ids.js';

const MAX_ROWS = 5000;
const MAX_TRIES = 3;
const RAW_LENGTH = 12000;
const gone = () => new HttpError(404, 'That table is no longer there.');
const stop = (message) => Object.assign(badRequest(message), { noRetry: true });
const COLUMNS = 'id, table_id, label, "values", status, run_id, source, created_at, updated_at';

const columnsFrom = (list) => { try { return cleanColumns(list); } catch (e) { throw badRequest(e.message); } };
const nameFrom = (name) => {
  const clean = String(name || '').trim().slice(0, 120);
  if (!clean) throw badRequest('Give the table a name.');
  return clean;
};

/** Values that fit their columns. With `strict`, one that doesn't fit is an error rather than left empty. */
function valuesFor(columns, given = {}, { strict = false } = {}) {
  const out = {};
  for (const c of columns) {
    if (!given || !Object.hasOwn(given, c.key)) continue;
    const value = readValue(c.type, given[c.key]);
    if (value === null && strict && String(given[c.key] ?? '').trim()) throw badRequest(`${c.label} doesn’t accept “${String(given[c.key]).slice(0, 60)}”.`);
    out[c.key] = value;
  }
  return out;
}

// ---------------------------------------------------------------- tables

export const listTables = async (db) => (await db.query(
  `SELECT t.id, t.name, t.columns, t.owner_user_id, t.created_at, t.updated_at, count(r.id)::int AS count,
     greatest(t.updated_at, max(r.updated_at)) AS changed_at
   FROM data_tables t LEFT JOIN data_table_rows r ON r.table_id = t.id AND r.deleted_at IS NULL
   WHERE t.deleted_at IS NULL GROUP BY t.id ORDER BY lower(t.name)`,
)).rows;

export async function getTable(db, id) {
  const table = (await db.query('SELECT id, name, columns, owner_user_id, created_at, updated_at FROM data_tables WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
  if (!table) throw gone();
  return table;
}

/** A table by the name the owner gave it. */
export const tableByName = async (db, name) => (await db.query(
  'SELECT id, name, columns, created_at, updated_at FROM data_tables WHERE lower(name) = lower($1) AND deleted_at IS NULL ORDER BY created_at LIMIT 1', [String(name || '').trim()])).rows[0] || null;

export const tableRows = async (db, id, { runId = null } = {}) => (await db.query(
  `SELECT ${COLUMNS} FROM data_table_rows WHERE table_id = $1 AND deleted_at IS NULL AND ($2::text IS NULL OR run_id = $2) ORDER BY created_at, id LIMIT ${MAX_ROWS}`,
  [id, runId],
)).rows;

export async function createTable(db, body, { actor }) {
  const row = (await db.query(
    'INSERT INTO data_tables (id, name, columns, owner_user_id) VALUES ($1, $2, $3, owner_user_for($4)) RETURNING id, name, columns, owner_user_id, created_at, updated_at',
    [newId(), nameFrom(body?.name), JSON.stringify(columnsFrom(body?.columns)), actor],
  )).rows[0];
  await audit(db, { actor, action: 'create', recordType: 'data_table', recordId: row.id, after: row });
  return row;
}

export async function updateTable(db, id, body, { actor }) {
  const before = await getTable(db, id);
  const name = body?.name === undefined ? before.name : nameFrom(body.name);
  const columns = body?.columns === undefined ? before.columns : columnsFrom(body.columns);
  return db.transaction(async (tx) => {
    const after = (await tx.query(
      'UPDATE data_tables SET name = $2, columns = $3, updated_at = now() WHERE id = $1 RETURNING id, name, columns, owner_user_id, created_at, updated_at',
      [id, name, JSON.stringify(columns)],
    )).rows[0];
    // A column that changed kind keeps the values that still fit.
    const changed = columns.filter((c) => before.columns.some((b) => b.key === c.key && b.type !== c.type));
    if (changed.length) {
      for (const r of await tableRows(tx, id)) {
        const values = { ...r.values, ...valuesFor(changed, r.values) };
        await tx.query('UPDATE data_table_rows SET "values" = $2 WHERE id = $1', [r.id, JSON.stringify(values)]);
      }
    }
    await audit(tx, { actor, action: 'update', recordType: 'data_table', recordId: id, before, after });
    return after;
  });
}

export async function deleteTable(db, id, { actor }) {
  const before = await getTable(db, id);
  await db.query('UPDATE data_tables SET deleted_at = now() WHERE id = $1', [id]);
  await audit(db, { actor, action: 'delete', recordType: 'data_table', recordId: id, before });
}

// ---------------------------------------------------------------- rows, by hand

const hasRoom = async (db, tableId) => {
  const n = (await db.query('SELECT count(*)::int AS n FROM data_table_rows WHERE table_id = $1 AND deleted_at IS NULL', [tableId])).rows[0].n;
  if (n >= MAX_ROWS) throw stop(`This table is full (${MAX_ROWS.toLocaleString('en-GB')} rows). Start a new one.`);
};
const labelFrom = (v) => String(v ?? '').trim().slice(0, 200) || null;

export async function addRow(db, tableId, body, { actor }) {
  const table = await getTable(db, tableId);
  await hasRoom(db, tableId);
  const row = (await db.query(
    `INSERT INTO data_table_rows (id, table_id, label, "values", source) VALUES ($1, $2, $3, $4, '{"kind":"hand"}') RETURNING ${COLUMNS}`,
    [newId(), tableId, labelFrom(body?.label), JSON.stringify(valuesFor(table.columns, body?.values, { strict: true }))],
  )).rows[0];
  await audit(db, { actor, action: 'create', recordType: 'data_table_row', recordId: row.id, after: row });
  return row;
}

async function getRow(db, tableId, id) {
  const row = (await db.query(`SELECT ${COLUMNS} FROM data_table_rows WHERE id = $1 AND table_id = $2 AND deleted_at IS NULL`, [id, tableId])).rows[0];
  if (!row) throw new HttpError(404, 'That row is no longer there.');
  return row;
}

export async function updateRow(db, tableId, id, body, { actor }) {
  const table = await getTable(db, tableId);
  const before = await getRow(db, tableId, id);
  const values = { ...before.values, ...valuesFor(table.columns, body?.values, { strict: true }) };
  // Filled in by hand: AI no longer needs to read it.
  const after = (await db.query(
    `UPDATE data_table_rows SET label = $2, "values" = $3, status = 'ready', lease_until = NULL, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, body?.label === undefined ? before.label : labelFrom(body.label), JSON.stringify(values)],
  )).rows[0];
  await audit(db, { actor, action: 'update', recordType: 'data_table_row', recordId: id, before, after });
  return after;
}

export async function deleteRow(db, tableId, id, { actor }) {
  const before = await getRow(db, tableId, id);
  await db.query('UPDATE data_table_rows SET deleted_at = now() WHERE id = $1', [id]);
  await audit(db, { actor, action: 'delete', recordType: 'data_table_row', recordId: id, before });
}

/** Ask AI to read a reply again, after one it could not read or when columns were added. */
export async function readAgain(db, tableId, id, { actor }) {
  const before = await getRow(db, tableId, id);
  const { rows } = await db.query(
    "UPDATE data_table_rows SET status = 'reading', tries = 0, lease_until = NULL, updated_at = now() WHERE id = $1 AND raw IS NOT NULL RETURNING id", [id]);
  if (!rows.length) throw badRequest('There is no reply to read for this row.');
  await audit(db, { actor, action: 'update', recordType: 'data_table_row', recordId: id, before: { status: before.status }, after: { status: 'reading' } });
}

// ---------------------------------------------------------------- rows from recipes

/** Saves something said as a row for AI to read. The same person in the same run keeps one row. */
export async function saveReply(db, { tableId, runId, key, label, text, source, at }) {
  const table = (await db.query('SELECT id FROM data_tables WHERE id = $1 AND deleted_at IS NULL', [tableId])).rows[0];
  if (!table) return null;
  const { rows } = await db.query(
    `INSERT INTO data_table_rows (id, table_id, label, status, raw, run_id, row_key, source) VALUES ($1, $2, $3, 'reading', $4, $5, $6, $7)
     ON CONFLICT (table_id, run_id, row_key) WHERE row_key IS NOT NULL
     DO UPDATE SET raw = excluded.raw, status = 'reading', tries = 0, lease_until = NULL, source = excluded.source, updated_at = now()
     RETURNING id`,
    [newId(), tableId, labelFrom(label), String(text || '').slice(0, RAW_LENGTH), runId, String(key).slice(0, 400), JSON.stringify({ ...source, at })],
  );
  return rows[0].id;
}

/** One reply a waiting step was told to keep. */
export async function saveWaitReply(db, stepRun, payload, now) {
  const wf = stepRun.waiting_for || {};
  // A branch's rows belong to the run that started it, so the whole list reads as one table.
  const run = (await db.query('SELECT id, parent_run_id, item_label FROM recipe_runs WHERE id = $1', [stepRun.run_id])).rows[0] || {};
  const who = (wf.expectedThreads || []).find((t) => t.threadId && t.threadId === payload.threadId);
  const person = who?.item || {};
  return saveReply(db, {
    tableId: wf.saveTo, runId: run.parent_run_id || stepRun.run_id, key: payload.threadId || payload.from || stepRun.id,
    label: person.company || person.name || run.item_label || payload.fromName || payload.from,
    text: [payload.subject && `Subject: ${payload.subject}`, payload.body || payload.text || payload.summary].filter(Boolean).join('\n\n'),
    source: { kind: 'reply', emailId: payload.emailId || null, threadId: payload.threadId || null, from: payload.from || null },
    at: payload.receivedAt ? new Date(payload.receivedAt).toISOString() : now.toISOString(),
  });
}

/** A newer email from someone already in the table, while the run is still going: a revised quote, say. */
async function collectRevisions(db) {
  const { rows } = await db.query(
    `SELECT DISTINCT ON (d.id) d.id, d.source, e.id AS email_id, e.subject, left(e.body_text, ${RAW_LENGTH}) AS body, e.received_at
     FROM data_table_rows d JOIN recipe_runs r ON r.id::text = d.run_id AND r.status IN ('running', 'waiting', 'awaiting_approval')
     JOIN emails e ON e.thread_ref = d.source->>'threadId' AND e.direction = 'in' AND e.reply_kind IS NULL
     WHERE d.deleted_at IS NULL AND d.source->>'kind' = 'reply' AND lower(e.from_address) = lower(d.source->>'from')
       AND e.received_at > (d.source->>'at')::timestamptz AND e.id::text IS DISTINCT FROM d.source->>'emailId'
     ORDER BY d.id, e.received_at DESC`);
  for (const e of rows) {
    await db.query("UPDATE data_table_rows SET raw = $2, source = $3, status = 'reading', tries = 0, lease_until = NULL, updated_at = now() WHERE id = $1",
      [e.id, [e.subject && `Subject: ${e.subject}`, e.body].filter(Boolean).join('\n\n'), JSON.stringify({ ...e.source, emailId: e.email_id, at: new Date(e.received_at).toISOString() })]);
  }
}

/** Has AI fill in the columns of rows still to be read. Called on every pass of the recipe worker. */
export async function readRows(db, getLlm, { now = new Date(), limit = 10 } = {}) {
  await collectRevisions(db);
  let llm = null;
  for (let i = 0; i < limit; i += 1) {
    const row = (await db.query(
      `UPDATE data_table_rows SET lease_until = $2::timestamptz, tries = tries + 1 WHERE id = (
         SELECT d.id FROM data_table_rows d JOIN data_tables t ON t.id = d.table_id AND t.deleted_at IS NULL
         WHERE d.status = 'reading' AND d.deleted_at IS NULL AND (d.lease_until IS NULL OR d.lease_until <= $1)
         ORDER BY d.updated_at LIMIT 1 FOR UPDATE OF d SKIP LOCKED) RETURNING *`,
      [now.toISOString(), new Date(now.getTime() + 60000).toISOString()],
    )).rows[0];
    if (!row) return;
    llm ||= await getLlm();
    const { columns } = await getTable(db, row.table_id);
    const found = row.raw?.trim() ? await llm.fillColumns({ columns, text: row.raw, current: row.values }) : null;
    // Left alone if a newer reply or an edit by hand arrived while AI was reading.
    const same = "WHERE id = $1 AND status = 'reading' AND raw IS NOT DISTINCT FROM $2 AND tries = $3";
    if (found) {
      const read = Object.fromEntries(Object.entries(valuesFor(columns, found)).filter(([, v]) => v !== null));
      const values = { ...row.values, ...read };
      const { rows } = await db.query(`UPDATE data_table_rows SET "values" = $4, status = 'ready', lease_until = NULL, updated_at = now() ${same} RETURNING id`, [row.id, row.raw, row.tries, JSON.stringify(values)]);
      if (rows.length) await audit(db, { actor: 'ai', action: 'update', recordType: 'data_table_row', recordId: row.id, before: row.values, after: values });
    } else if (row.tries >= MAX_TRIES || !row.raw?.trim()) {
      await db.query(`UPDATE data_table_rows SET status = 'failed', lease_until = NULL, updated_at = now() ${same}`, [row.id, row.raw, row.tries]);
    }
  }
}

export const stillReading = async (db, runId) => Boolean((await db.query(
  `SELECT 1 FROM data_table_rows d JOIN data_tables t ON t.id = d.table_id AND t.deleted_at IS NULL
   WHERE d.run_id = $1 AND d.status = 'reading' AND d.deleted_at IS NULL LIMIT 1`, [runId])).rows.length);

/** The tables a step's text mentions, in writing: { [id]: { run, all } }. */
export async function tablesForStep(db, ids, { run, steps = {} }) {
  const out = {};
  for (const id of ids) {
    const table = await getTable(db, id).catch(() => { throw stop('This step uses a table that has been deleted. Choose another one.'); });
    if (run.dry_run) {
      const text = `${table.name}\n\nThis is a dry run, so there are no rows. Columns: ${table.columns.map((c) => c.label).join(', ')}.`;
      out[id] = { run: text, all: text };
      continue;
    }
    const rows = await tableRows(db, id, { runId: run.parent_run_id || run.id });
    // Someone who answered a later reminder has a row by now.
    const answered = new Set(rows.flatMap((r) => [r.label, r.source?.from]).filter(Boolean).map((v) => v.toLowerCase()));
    const waits = Object.values(steps).filter((s) => s?.output?.tableId === id && Array.isArray(s.output.noReply));
    const quiet = new Map(waits.flatMap((s) => s.output.noReply).map((p) => [String(p?.email || p?.name || p).toLowerCase(), p]));
    out[id] = {
      run: tableText(table, rows, { quiet: [...quiet.values()].filter((p) => ![p?.email, p?.company, p?.name].some((v) => v && answered.has(String(v).toLowerCase()))) }),
      all: tableText(table, await tableRows(db, id)),
    };
  }
  return out;
}

/** The "Add to a table" step. Columns written in the step are used as they are; AI reads the rest from the text. */
export async function addToTable(db, { run, stepRun, cfg, item = null, llm }) {
  if (!cfg.tableId) throw stop('Choose which table to add to.');
  const table = await getTable(db, cfg.tableId).catch(() => { throw stop('This table has been deleted. Choose another one.'); });
  const written = Object.fromEntries(Object.entries(cfg.values || {}).filter(([, v]) => String(v ?? '').trim()));
  const values = valuesFor(table.columns, written, { strict: true });
  const rest = table.columns.filter((c) => !Object.hasOwn(values, c.key));
  const text = (typeof cfg.text === 'string' ? cfg.text : JSON.stringify(cfg.text ?? '')).slice(0, RAW_LENGTH);
  if (!text.trim() && !Object.keys(values).length && !run.dry_run) throw stop('There was nothing to put in the table.');
  const label = labelFrom(cfg.label) || labelFrom(item?.company || item?.name) || labelFrom(run.context?.record?.name || run.context?.record?.address);
  if (run.dry_run) return { table: table.name, tableId: table.id, values, dryRun: true };
  let status = 'ready';
  if (rest.length && text.trim()) {
    const found = await llm.fillColumns({ columns: rest, text, current: {} });
    if (found) Object.assign(values, Object.fromEntries(Object.entries(valuesFor(rest, found)).filter(([, v]) => v !== null)));
    else status = 'failed';
  }
  const { rows } = await db.query(
    `INSERT INTO data_table_rows (id, table_id, label, "values", status, raw, run_id, row_key, source) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '{"kind":"step"}')
     ON CONFLICT (table_id, run_id, row_key) WHERE row_key IS NOT NULL
     DO UPDATE SET "values" = excluded."values", status = excluded.status, raw = excluded.raw, updated_at = now() RETURNING id`,
    [newId(), table.id, label, JSON.stringify(values), status, text || null, run.parent_run_id || run.id, `step:${stepRun.id}`],
  );
  await audit(db, { actor: 'recipe', action: 'create', recordType: 'data_table_row', recordId: rows[0].id, after: { table: table.name, values } });
  return { table: table.name, tableId: table.id, rowId: rows[0].id, values, unread: status === 'failed' || undefined };
}

/**
 * The "Write to a table" step. The table is found by name, or made the first time. A row with the same key in the
 * same run is updated rather than added again, so one person keeps one row as more is learnt about them.
 */
export async function writeToTable(db, { run, stepRun, cfg, item = null }) {
  const name = nameFrom(cfg.table);
  const typeOf = new Map((Array.isArray(cfg.columns) ? cfg.columns : []).map((c) => [String(c?.label ?? c).trim().toLowerCase(), c?.type]));
  const given = Object.entries(cfg.row || {}).map(([label, value]) => [String(label).trim().slice(0, 60), value]).filter(([label]) => label);
  const labels = [...new Map([...(Array.isArray(cfg.columns) ? cfg.columns.map((c) => String(c?.label ?? c).trim().slice(0, 60)) : []), ...given.map(([l]) => l)].filter(Boolean).map((l) => [l.toLowerCase(), l])).values()];
  if (!labels.length) throw stop('Say what to write in the row.');
  if (run.dry_run) return { table: name, values: Object.fromEntries(given), dryRun: true };
  return db.transaction(async (tx) => {
    // Several branches can reach this at once, and only one of them should make the table.
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`data-table:${name.toLowerCase()}`]);
    let table = await tableByName(tx, name);
    const wanted = (l) => ({ label: l, type: typeOf.get(l.toLowerCase()) || 'text' });
    if (!table) table = await createTable(tx, { name, columns: labels.map(wanted) }, { actor: 'recipe' });
    const missing = labels.filter((l) => !table.columns.some((c) => c.label.toLowerCase() === l.toLowerCase() || c.key === l));
    if (missing.length) {
      const before = table;
      const columns = columnsFrom([...table.columns, ...missing.map(wanted)]);
      table = { ...table, columns };
      await tx.query('UPDATE data_tables SET columns = $2, updated_at = now() WHERE id = $1', [table.id, JSON.stringify(columns)]);
      await audit(tx, { actor: 'recipe', action: 'update', recordType: 'data_table', recordId: table.id, before, after: table });
    }
    const column = (l) => table.columns.find((c) => c.label.toLowerCase() === l.toLowerCase() || c.key === l);
    const written = Object.fromEntries(given.filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '').map(([l, v]) => [column(l).key, typeof v === 'object' ? JSON.stringify(v) : v]));
    const values = Object.fromEntries(Object.entries(valuesFor(table.columns, written)).filter(([, v]) => v !== null));
    // Said plainly rather than guessed at: "about two grand" is not a price.
    const didNotFit = Object.keys(written).filter((k) => values[k] === undefined).map((k) => table.columns.find((c) => c.key === k).label);
    const label = labelFrom(cfg.label) || labelFrom(item?.name || item?.company) || labelFrom(run.item_label);
    const key = cfg.key ? column(String(cfg.key))?.key : null;
    if (cfg.key && (!key || values[key] === undefined)) throw stop(`The row has nothing in “${cfg.key}”, which is what tells one row from another.`);
    const owner = run.parent_run_id || run.id;
    const rowKey = key ? `key:${String(values[key]).trim().toLowerCase()}`.slice(0, 400) : `step:${stepRun.id}`;
    const prior = await tx.query('SELECT id FROM data_table_rows WHERE table_id=$1 AND run_id=$2 AND row_key=$3', [table.id, owner, rowKey]);
    if (!prior.rows.length) await hasRoom(tx, table.id);
    const { rows } = await tx.query(
      `INSERT INTO data_table_rows (id, table_id, label, "values", run_id, row_key, source) VALUES ($1, $2, $3, $4, $5, $6, '{"kind":"step"}')
       ON CONFLICT (table_id, run_id, row_key) WHERE row_key IS NOT NULL
       DO UPDATE SET "values" = data_table_rows."values" || excluded."values", label = coalesce(excluded.label, data_table_rows.label), updated_at = now()
       RETURNING id, "values", (xmax = 0) AS added`,
      [newId(), table.id, label, JSON.stringify(values), owner, rowKey],
    );
    await audit(tx, { actor: 'recipe', action: rows[0].added ? 'create' : 'update', recordType: 'data_table_row', recordId: rows[0].id, after: { table: table.name, values } });
    return { table: table.name, tableId: table.id, rowId: rows[0].id, values: rows[0].values, added: rows[0].added, ...(didNotFit.length ? { didNotFit } : {}) };
  });
}
