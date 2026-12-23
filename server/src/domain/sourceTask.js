import { badRequest } from './errors.js';
import { createRecord, getRecord, resource } from './records.js';
import { assertCan } from './access.js';

// The caller holds the source row lock until the task and source state are committed.
export async function sourceTask(db, {source, record, projectId, name, dueOn, data={}, access}) {
  const project = await getRecord(db, 'projects', projectId, {access});
  await assertCan(db,resource('projects'),access,project,'write');
  if (project.deleted_at || (record.property_id && project.property_id !== record.property_id))
    throw badRequest('Choose an active project at the same property.');
  const clean = name.trim().slice(0,200);
  const key = source === 'email' ? 'emailId' : 'callId';
  const {rows:[prior]} = await db.query(`SELECT * FROM tasks
    WHERE project_id=$1 AND data->>$2::text=$3 AND lower(name)=lower($4) AND done_at IS NULL
    LIMIT 1`,[project.id,key,record.id,clean]);
  const task = prior || await createRecord(db,'tasks',{
    project_id:project.id,name:clean,due_on:dueOn || null,
    owner_contact_id: record.contact_id || null,data:{...data,[key]:record.id},
  },{access});
  return {task,project,reused:Boolean(prior)};
}
