import {prepareRecordChange} from './agentRecords.js';
import { badRequest, conflict } from './errors.js';
import { FULL_ACCESS } from './access.js';
import { updateRecord } from './records.js';

export const pageChange = (a) => ['page_change','record_change'].includes(a?.payload?.action);

// No general-purpose patch tool. Derive the title, old value, record identity
// and allowed column here so approval never relies on a model-written summary.
export async function prepareChange(tx, a) {
  if (a.payload.action==='record_change') return prepareRecordChange(tx,a);
  const { value, change } = a.payload;
  if (a.executor !== 'app' || a.kind !== 'other' || !a.record_id || typeof value !== 'string')
    throw badRequest('Choose a supported page change.');
  const contact = change === 'next_follow_up' && a.record_type === 'contact';
  const letting = change === 'letting_agent' && a.record_type === 'property';
  if (!contact && !letting) throw badRequest('This change is unavailable on that page.');
  const row = (
    await tx.query(
      contact
        ? 'SELECT id,name,next_follow_up_on AS prior FROM contacts WHERE id=$1 AND deleted_at IS NULL FOR UPDATE'
        : 'SELECT id,name,entity_id,letting_agent_id AS prior FROM properties WHERE id=$1 FOR UPDATE',
      [a.record_id],
    )
  ).rows[0];
  if (!row) throw badRequest('Select an active record.');
  let label = value;
  if (contact) {
    if (
      !/^\d{4}-\d\d-\d\d$/.test(value) ||
      !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value
    )
      throw badRequest('Enter a valid follow-up date.');
  } else {
    const person = (await tx.query('SELECT name FROM contacts WHERE id=$1 AND deleted_at IS NULL FOR SHARE', [value]))
      .rows[0];
    if (!person) throw badRequest('Select an active contact for the property.');
    label = person.name;
  }
  if (row.prior === value) throw conflict('That change is already in place.');
  const payload = { action: 'page_change', change, value, prior: row.prior, record: row.name, label };
  return {
    ...a,
    record_id: row.id,
    entity_id: row.entity_id || null,
    payload,
    title: contact
      ? 'Follow up with ' + row.name + ' on ' + value
      : 'Assign ' + label + ' as letting agent for ' + row.name,
    summary: contact
      ? 'Set the contact’s next follow-up date. No message will be sent.'
      : 'Change this property’s letting agent. No message will be sent.',
  };
}

export async function applyChange(tx, before, actor) {
  if (before.payload.action==='record_change') return prepareRecordChange(tx,before,true,actor);
  const checked = await prepareChange(tx, before);
  if (
    checked.entity_id !== before.entity_id ||
    ['record', 'label', 'prior'].some((k) => checked.payload[k] !== before.payload[k])
  )
    throw conflict('The record changed since this proposal. Reject it and request a fresh change.');
  const { change, value } = checked.payload;
  const contact = change === 'next_follow_up';
  await updateRecord(
    tx,
    contact ? 'contacts' : 'properties',
    checked.record_id,
    contact ? { next_follow_up_on: value } : { letting_agent_id: value },
    { access: { ...FULL_ACCESS, actor } },
  );
  return { path: '#/' + checked.record_type + '/' + encodeURIComponent(checked.record_id) };
}
