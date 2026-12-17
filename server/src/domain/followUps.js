import { badRequest, conflict } from './errors.js';
import { createRecord } from './records.js';

export const isFollowUp = (a) => a?.payload?.action === 'project_follow_up';

const clean = (s) => (typeof s === 'string' ? s.trim() : '');

export function checkedQuote(text, quote) {
  const extract = clean(quote);
  return extract && extract.length <= 1000 && text?.slice(0, 18000).includes(extract) ? extract : null;
}

// Lock this project for the entire proposal or decision. Two concurrent requests
// cannot both pass the duplicate check, even when the owner edits the title.
export async function prepareFollowUp(db, a, { editing = null } = {}) {
  if (a.kind !== 'task' || a.executor !== 'app' || a.record_type !== 'project' || !a.record_id || !a.entity_id)
    throw badRequest('Choose a project and its owning entity for this task.');
  const p = (
    await db.query('SELECT id,name,stage FROM projects WHERE id=$1 AND entity_id=$2 FOR UPDATE', [
      a.record_id,
      a.entity_id,
    ])
  ).rows[0];
  if (!p) throw badRequest('Check the project and owning entity.');
  const input = a.payload;
  const name = clean(input.name).replace(/\s+/g, ' ');
  if (!name || name.length > 200) throw badRequest('Enter a task of up to 200 characters.');
  const due_on = input.due_on || null;
  if (
    due_on !== null &&
    (typeof due_on !== 'string' ||
      !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(due_on) ||
      !Number.isFinite(Date.parse(due_on)) ||
      new Date(due_on).toISOString().slice(0, 10) !== due_on)
  )
    throw badRequest('Enter a valid task date.');
  const payload = { action: 'project_follow_up', name, due_on, source: clean(input.source).slice(0, 1000) || null };
  if (input.attachment_id || input.quote != null) {
    const doc = (
      await db.query(
        `SELECT id,filename,text_content FROM attachments
      WHERE id=$1 AND record_type='project' AND record_id=$2 FOR SHARE`,
        [clean(input.attachment_id), p.id],
      )
    ).rows[0];
    const quote = checkedQuote(doc?.text_content, input.quote);
    if (!quote) throw badRequest('Check the extract against the current project document.');
    Object.assign(payload, { source: doc.filename, attachment_id: doc.id, quote });
  }
  const duplicate = (
    await db.query(
      `
    SELECT 1 FROM tasks WHERE project_id=$1 AND done_at IS NULL
      AND lower(regexp_replace(trim(name),'[[:space:]]+',' ','g'))=lower($2)
      AND due_on IS NOT DISTINCT FROM $3::date
    UNION ALL
    SELECT 1 FROM approvals WHERE record_type='project' AND record_id=$1
      AND (status='approved' OR (status='pending' AND (expires_at IS NULL OR expires_at>now())))
      AND payload->>'action'='project_follow_up' AND lower(payload->>'name')=lower($2)
      AND NULLIF(payload->>'due_on','') IS NOT DISTINCT FROM $4::text
      AND id IS DISTINCT FROM $5::text LIMIT 1`,
      [p.id, name, due_on, due_on, editing],
    )
  ).rows[0];
  if (duplicate) throw conflict('This task is already open or awaiting approval on the project.');
  return { ...a, title: name, summary: [p.name, due_on, payload.source].filter(Boolean).join(' · '), payload };
}

// Approval, task, audit entries and the result share a transaction. Keep document
// extracts and private reasoning in the owner-only queue, away from shared tasks.
export async function createFollowUp(db, a, actor) {
  const task = await createRecord(
    db,
    'tasks',
    {
      id: 'approved-' + a.id,
      project_id: a.record_id,
      name: a.payload.name,
      due_on: a.payload.due_on,
      stage: (await db.query('SELECT stage FROM projects WHERE id=$1', [a.record_id])).rows[0].stage,
      data: { approval: a.id },
    },
    { access: { actor, isOwner: true, read: new Set(), write: new Set() } },
  );
  return { task_id: task.id };
}
