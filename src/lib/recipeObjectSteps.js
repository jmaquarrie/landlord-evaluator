// Object-specific quick-action step presets for the recipe & one-shot builder.
// Every preset maps to a real, supported backend step type (record.update, record.create,
// record.associate, task.add, log, file.save, calendar.add, webhook.send) with pre-filled defaults tailored to that object.
// Global / contact-based / AI steps remain visible regardless of object type.

export const OBJECT_LABELS = {
  project: 'Project',
  property: 'Property',
  deal: 'Deal',
  contact: 'Contact',
  company: 'Company',
  task: 'Task',
  tenancy: 'Tenancy',
  viewing: 'Viewing',
  compliance: 'Compliance item',
  email: 'Email',
  call: 'Call',
};

const norm = (recordType) => {
  if (!recordType) return null;
  const s = String(recordType).trim().toLowerCase().replaceAll('-', '_');
  const map = {
    projects: 'project',
    properties: 'property',
    deals: 'deal',
    contacts: 'contact',
    companies: 'company',
    tasks: 'task',
    tenancies: 'tenancy',
    viewings: 'viewing',
    emails: 'email',
    calls: 'call',
  };
  return map[s] || s;
};

/**
 * Tailored step presets shown under "Actions for <Object>" in StepPickerModal.
 * Each preset uses `type` + `label` + `description` + `defaultConfig`.
 */
export const OBJECT_STEP_PRESETS = {
  project: [
    { type: 'record.update', label: 'Update project stage', description: 'Move this project to another stage.', defaultConfig: { field: 'stage', value: '', updates: [] } },
    { type: 'record.update', label: 'Rename project', description: 'Change the title of this project.', defaultConfig: { field: 'name', value: '', updates: [] } },
    { type: 'task.add', label: 'Create project task', description: 'Add a new task directly inside this project.', defaultConfig: { name: '', description: '', dueInDays: 7 } },
    { type: 'task.add', label: 'Create follow-up task', description: 'Schedule a 3-day follow-up task on this project.', defaultConfig: { name: 'Follow up: {{project.name}}', description: '', dueInDays: 3 } },
    { type: 'record.update', label: 'Update linked property', description: 'Change a field on the property tied to this project.', defaultConfig: { related: 'property', field: 'status', value: '', updates: [] } },
    { type: 'log', label: 'Log project note', description: 'Write a progress note onto this project timeline.', defaultConfig: { entryType: 'note', text: '' } },
  ],
  property: [
    { type: 'record.update', label: 'Update property status', description: 'Change this property’s status (e.g. let, empty, refurb).', defaultConfig: { field: 'status', value: '', updates: [] } },
    { type: 'record.update', label: 'Update property details', description: 'Set strategy, furnishing, parking, or council tax band.', defaultConfig: { field: 'strategy', value: '', updates: [] } },
    { type: 'task.add', label: 'Create property task', description: 'Add a task to the property’s open project (or create one).', defaultConfig: { name: '', description: '', dueInDays: 7 } },
    { type: 'file.save', label: 'Save files to property', description: 'File email reply attachments onto this property.', defaultConfig: { fromStep: '', tag: '' } },
    { type: 'record.update', label: 'Update letting agent', description: 'Update notes or tags on the linked letting agent contact.', defaultConfig: { related: 'contact', field: 'notes', value: '', updates: [] } },
    { type: 'log', label: 'Log property note', description: 'Record a note or call outcome against this property.', defaultConfig: { entryType: 'note', text: '' } },
  ],
  deal: [
    { type: 'record.update', label: 'Change deal stage', description: 'Progress or update this deal’s pipeline stage.', defaultConfig: { field: 'stage', value: '', updates: [] } },
    { type: 'record.update', label: 'Update linked property', description: 'Change a detail on the property linked to this deal.', defaultConfig: { related: 'property', field: 'status', value: '', updates: [] } },
    { type: 'calendar.add', label: 'Hold viewing on calendar', description: 'Create a tentative viewing slot for this deal.', defaultConfig: { calendar: 'work', title: 'Viewing: {{deal.address}}', startAt: '', endAt: '', tentative: true } },
    { type: 'log', label: 'Log deal note', description: 'Save an offer note or call update to this deal.', defaultConfig: { entryType: 'note', text: '' } },
  ],
  contact: [
    { type: 'record.update', label: 'Add or update contact tags', description: 'Set tags or trade categories on this contact.', defaultConfig: { field: 'tags', value: '', updates: [] } },
    { type: 'record.update', label: 'Set next follow-up date', description: 'Schedule the next follow-up date for this contact.', defaultConfig: { field: 'next_follow_up_on', value: '', updates: [] } },
    { type: 'record.update', label: 'Change preferred channel', description: 'Switch preferred channel (email, sms, or call).', defaultConfig: { field: 'preferred_channel', value: 'email', updates: [] } },
    { type: 'record.update', label: 'Update contact notes', description: 'Write or clear notes on this contact record.', defaultConfig: { field: 'notes', value: '', updates: [] } },
    { type: 'record.update', label: 'Update linked company', description: 'Change tags or notes on the contact’s company.', defaultConfig: { related: 'company', field: 'notes', value: '', updates: [] } },
    { type: 'log', label: 'Log contact activity', description: 'Record a note or call outcome against this contact.', defaultConfig: { entryType: 'note', text: '' } },
  ],
  company: [
    { type: 'record.update', label: 'Add or update company tags', description: 'Categorise this company with tags.', defaultConfig: { field: 'tags', value: '', updates: [] } },
    { type: 'record.update', label: 'Update company notes', description: 'Write or update notes on this company record.', defaultConfig: { field: 'notes', value: '', updates: [] } },
    { type: 'record.update', label: 'Update contact details', description: 'Change website, phone, email, or address.', defaultConfig: { field: 'phone', value: '', updates: [] } },
    { type: 'log', label: 'Log company note', description: 'Save a note on this company timeline.', defaultConfig: { entryType: 'note', text: '' } },
  ],
  task: [
    { type: 'record.update', label: 'Change task status', description: 'Set task state to todo, active, or waiting.', defaultConfig: { field: 'work_state', value: 'active', updates: [] } },
    { type: 'record.update', label: 'Set task priority', description: 'Change priority to urgent, high, normal, or low.', defaultConfig: { field: 'priority', value: 'high', updates: [] } },
    { type: 'record.update', label: 'Change due date', description: 'Update the task due date.', defaultConfig: { field: 'due_on', value: '', updates: [] } },
    { type: 'record.update', label: 'Add task tags', description: 'Apply tags to organise this task.', defaultConfig: { field: 'tags', value: '', updates: [] } },
    { type: 'task.add', label: 'Create follow-up task', description: 'Add a sibling task to the same project.', defaultConfig: { name: '', description: '', dueInDays: 7 } },
    { type: 'record.update', label: 'Update linked project', description: 'Change the stage or name of this task’s project.', defaultConfig: { related: 'project', field: 'stage', value: '', updates: [] } },
    { type: 'log', label: 'Log task note', description: 'Append a note or update onto this task.', defaultConfig: { entryType: 'note', text: '' } },
  ],
  tenancy: [
    { type: 'record.update', label: 'Update tenancy status', description: 'Switch status (upcoming, current, periodic, ended).', defaultConfig: { field: 'status', value: '', updates: [] } },
    { type: 'record.update', label: 'Set fixed term end', description: 'Update the tenancy fixed-term end date.', defaultConfig: { field: 'fixed_term_end', value: '', updates: [] } },
    { type: 'record.update', label: 'Record tenancy end date', description: 'Set the date this tenancy ends.', defaultConfig: { field: 'ended_on', value: '', updates: [] } },
    { type: 'record.update', label: 'Update linked property', description: 'Update status on this tenancy’s property.', defaultConfig: { related: 'property', field: 'status', value: '', updates: [] } },
    { type: 'record.update', label: 'Update letting agent', description: 'Add a note or follow-up date on the agent contact.', defaultConfig: { related: 'contact', field: 'notes', value: '', updates: [] } },
    { type: 'log', label: 'Log tenancy note', description: 'Record a rent or tenancy update.', defaultConfig: { entryType: 'note', text: '' } },
  ],
  viewing: [
    { type: 'record.update', label: 'Update viewing status', description: 'Mark this viewing confirmed, completed, or cancelled.', defaultConfig: { field: 'status', value: '', updates: [] } },
    { type: 'record.update', label: 'Update viewing notes', description: 'Record feedback or access details on this viewing.', defaultConfig: { field: 'notes', value: '', updates: [] } },
    { type: 'calendar.add', label: 'Add viewing to calendar', description: 'Put this viewing on your work calendar.', defaultConfig: { calendar: 'work', title: 'Viewing: {{viewing.address}}', startAt: '', endAt: '', tentative: true } },
    { type: 'record.update', label: 'Update linked deal', description: 'Change stage on the deal linked to this viewing.', defaultConfig: { related: 'deal', field: 'stage', value: '', updates: [] } },
    { type: 'log', label: 'Log viewing note', description: 'Save notes or outcome against this viewing.', defaultConfig: { entryType: 'note', text: '' } },
  ],
  compliance: [
    { type: 'record.update', label: 'Update compliance status', description: 'Change the status of this certificate or rule.', defaultConfig: { field: 'status', value: '', updates: [] } },
    { type: 'record.update', label: 'Update compliance notes', description: 'Record inspection or renewal notes.', defaultConfig: { field: 'notes', value: '', updates: [] } },
    { type: 'file.save', label: 'Save certificate file', description: 'File the received certificate onto the property.', defaultConfig: { fromStep: '', tag: 'compliance' } },
    { type: 'task.add', label: 'Create renewal task', description: 'Add a compliance renewal task to the property.', defaultConfig: { name: 'Renew compliance certificate', description: '', dueInDays: 7 } },
    { type: 'record.update', label: 'Update linked property', description: 'Update notes/status on the linked property.', defaultConfig: { related: 'property', field: 'status', value: '', updates: [] } },
    { type: 'log', label: 'Log compliance note', description: 'Record compliance history against this item.', defaultConfig: { entryType: 'note', text: '' } },
  ],
  email: [
    { type: 'file.save', label: 'Save attachments to property', description: 'File attachments from this email onto the linked property.', defaultConfig: { fromStep: '', tag: '' } },
    { type: 'task.add', label: 'Create follow-up task', description: 'Turn this email into a tracked task.', defaultConfig: { name: 'Follow up: {{email.subject}}', description: '', dueInDays: 3 } },
    { type: 'log', label: 'Log email note', description: 'Record a summary note against this email.', defaultConfig: { entryType: 'note', text: '' } },
  ],
  call: [
    { type: 'task.add', label: 'Create follow-up task', description: 'Turn call action items into a task.', defaultConfig: { name: 'Follow up call', description: '{{call.summary}}', dueInDays: 2 } },
    { type: 'log', label: 'Log call outcome', description: 'Save the call summary onto the record timeline.', defaultConfig: { entryType: 'call', text: '{{call.summary}}' } },
  ],
};

export function objectStepPresetsFor(recordType) {
  const key = norm(recordType);
  const presets = OBJECT_STEP_PRESETS[key] || [];
  if (!['contact','company','property','deal','project','tenancy','viewing','compliance'].includes(key)) return presets;
  return [...presets, { type:'record.update', label:'Change priority', description:'Set this record to urgent, high, normal or low.', defaultConfig:{ field:'priority', value:'high', updates:[] } }];
}

export function objectLabelFor(recordType) {
  const key = norm(recordType);
  return key ? OBJECT_LABELS[key] || `${key[0].toUpperCase()}${key.slice(1).replaceAll('_', ' ')}` : null;
}

export const STEP_OBJECT_FILTER_OPTIONS = [
  { value: '', label: 'All objects' },
  ...Object.entries(OBJECT_LABELS).map(([value, label]) => ({ value, label })),
];
