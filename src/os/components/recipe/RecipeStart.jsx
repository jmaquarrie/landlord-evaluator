// When a recipe starts, what it is for, and what it asks the person who starts it.
import { Suspense, lazy, useState } from 'react';
import { Button, Chip, Heading, IconButton, Modal, Select, TextArea, TextInput, Toggle } from '../../../components/ui.jsx';
import { dealStages } from '../../../lib/defaults.js';
import { RECIPE_EVENT_TYPES, eventType } from '../../../lib/recipeStarts.js';
import { DAYS, readTimetable, writeTimetable } from '../../../lib/recipeTiming.js';
import { registerDates } from '../../../lib/sequence.js';
import { api, useLoad } from '../../api.js';
import { Loading } from '../../components.jsx';
import { PropertyPick } from './StepEditor.jsx';

const EventEnrolmentEditor = lazy(() => import('../EventEnrolmentEditor.jsx').then((m) => ({ default: m.EventEnrolmentEditor })));

const ANSWERS = [
  { value: 'text', label: 'A few words' },
  { value: 'number', label: 'A number' },
  { value: 'date', label: 'A date' },
  { value: 'url', label: 'A web link' },
  { value: 'property', label: 'One of my properties' },
  { value: 'contact', label: 'One person' },
  { value: 'contacts', label: 'Several people' },
  { value: 'timeslots', label: 'Times to offer' },
];

const OLD_ANSWERS = { string: 'A few words', textarea: 'A longer answer', object: 'Details from a record', array: 'A list', boolean: 'Yes or no', select: 'One of a list', email: 'An email address', phone: 'A phone number' };

/** Every day, on some days, or once a month. Anything else keeps its code. */
export function Timetable({ value, onChange }) {
  const [custom, setCustom] = useState(false);
  const now = readTimetable(value);
  const often = custom ? 'other' : now.often;
  const set = (change) => onChange(writeTimetable({ ...now, often, ...change }));
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Select label="How often?" value={often} onChange={(v) => { setCustom(v === 'other'); if (v !== 'other') set({ often: v }); }}
          options={[{ value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'On certain days' }, { value: 'monthly', label: 'Once a month' }, { value: 'other', label: 'Something else' }]} />
        {often !== 'other' && <TextInput label="At what time?" type="time" value={now.time} onChange={(time) => time && set({ time })} />}
        {often === 'monthly' && <TextInput label="Day of the month" type="number" min="1" max="31" value={now.date} onChange={(v) => v && set({ date: v })} hint={now.date > 28 ? 'Shorter months are skipped.' : undefined} />}
        {often === 'other' && <TextInput className="sm:col-span-2" label="Timetable code" placeholder="0 9 * * 1" info="Minute, hour, day, month and weekday, with commas between several. 0 9 * * 1,4 is Monday and Thursday at 9." value={value || ''} onChange={onChange} />}
      </div>
      {often === 'weekly' && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Which days?">
          {DAYS.map(([day, short, name]) => (
            <Chip key={day} active={now.days.includes(day)} aria-label={name} aria-pressed={now.days.includes(day)}
              onClick={() => { const days = now.days.includes(day) ? now.days.filter((d) => d !== day) : [...now.days, day]; if (days.length) set({ days }); }}>{short}</Chip>
          ))}
        </div>
      )}
    </div>
  );
}

/** Days before or after a date kept on each property. */
function AroundADate({ trigger, onChange }) {
  const fields = useLoad(() => api.get('/api/field-definitions', { record_type: 'property', sort: 'position' }), 'property-dates');
  const dates = (fields.data || []).filter((f) => f.type === 'date' && !f.archived);
  const [typed, setTyped] = useState(false);
  const days = Number(trigger.offsetDays ?? 0);
  const known = dates.some((f) => f.key === trigger.field);
  const typing = typed || (Boolean(fields.data) && !dates.length);
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <TextInput label="How many days?" type="number" min="0" value={Math.abs(days)} onChange={(v) => onChange({ offsetDays: Math.abs(Number(v) || 0) * (days > 0 ? 1 : -1) || 0 })} />
      <Select label="Before or after?" value={days > 0 ? 'after' : 'before'} onChange={(v) => onChange({ offsetDays: Math.abs(days || 1) * (v === 'after' ? 1 : -1) })} options={[{ value: 'before', label: 'Before' }, { value: 'after', label: 'After' }]} />
      {trigger.source ? <Select label="Which date?" value={trigger.source} onChange={(source) => onChange({ source })} options={Object.entries(registerDates).map(([value, label]) => ({ value, label }))} />
        : typing ? <TextInput label="Which date?" placeholder="gas_safety_due" info="The short name of a date field you added to your properties in Settings." value={trigger.field || ''} onChange={(field) => onChange({ field })} />
          : <Select label="Which date?" value={trigger.field || ''} onChange={(v) => (v === '__other__' ? setTyped(true) : onChange({ field: v }))}
              options={[{ value: '', label: fields.loading ? 'Loading…' : 'Choose a date' }, ...dates.map((f) => ({ value: f.key, label: f.label })),
                ...(trigger.field && !known ? [{ value: trigger.field, label: trigger.field.replaceAll('_', ' ') }] : []), { value: '__other__', label: 'Another date' }]} />}
    </div>
  );
}

const STARTS = [
  { value: 'manual', label: 'I press Run' },
  { value: 'schedule', label: 'At set times' },
  { value: 'event', label: 'Something happens' },
  { value: 'relativeDate', label: 'Before or after a date' },
  { value: 'inboundCall', label: 'Someone calls' },
];
// What each kind needs to work, so a start is never saved half chosen.
const FRESH = { event: { event: 'rent.overdue' }, schedule: { cron: '0 9 * * 1' }, relativeDate: { offsetDays: -30 } };

export default function RecipeStart({ recipe, onChange, onClose, forWhat = null }) {
  const trigger = recipe.trigger || { kind: 'manual' };
  const kind = trigger.kind || 'manual';
  const extras = Array.isArray(trigger.triggers) ? trigger.triggers : [];
  const inputs = recipe.inputs || [];
  const set = (change) => onChange((r) => ({ ...r, trigger: { ...(r.trigger || { kind: 'manual' }), ...change } }));
  const filter = (change) => set({ filter: { ...(trigger.filter || {}), ...change } });
  const setExtras = (fn) => onChange((r) => ({ ...r, trigger: { ...(r.trigger || { kind: 'manual' }), triggers: fn(Array.isArray(r.trigger?.triggers) ? r.trigger.triggers : []) } }));
  const setInput = (i, change) => onChange((r) => ({ ...r, inputs: r.inputs.map((x, j) => (j === i ? { ...x, ...change } : x)) }));
  const withRecord = (event, was) => (eventType(event)?.recordScoped ? { recordType: was || 'contact' } : {});
  const events = RECIPE_EVENT_TYPES.map((e) => ({ value: e.key, label: e.label }));
  const event = eventType(trigger.event);
  const nextKey = () => { let n = inputs.length + 1; while (inputs.some((i) => i.key === `question_${n}`)) n += 1; return `question_${n}`; };

  return (
    <Modal open wide title={recipe.is_one_shot ? 'Questions and details' : 'When it starts'} onClose={onClose}>
      <div className="space-y-4">
        {!recipe.is_one_shot && (
          <section className="space-y-3">
            <Select label="Start when" value={kind} onChange={(v) => onChange((r) => ({ ...r, trigger: { kind: v, ...(FRESH[v] || {}), ...(extras.length ? { triggers: extras } : {}) } }))}
              options={[...STARTS, ...(kind === 'inboundEmail' ? [{ value: 'inboundEmail', label: 'An email arrives (older kind)' }] : [])]} />
            {kind === 'schedule' && <Timetable value={trigger.cron} onChange={(cron) => set({ cron })} />}
            {kind === 'relativeDate' && <AroundADate trigger={trigger} onChange={set} />}
            {kind === 'inboundCall' && <TextInput label="Only calls about" placeholder="guest enquiry" value={(trigger.match?.intent || '').replaceAll('_', ' ')} onChange={(v) => set({ match: { ...(trigger.match || {}), intent: v.replace(/\s/g, '_') } })} />}
            {kind === 'inboundEmail' && <TextInput label="Only if the subject says" value={trigger.match?.subjectContains || ''} onChange={(subjectContains) => set({ match: { ...(trigger.match || {}), subjectContains } })} hint="To start from any email, choose Something happens, then Email received." />}
            {kind === 'event' && (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select label="What happens?" value={trigger.event || 'email.received'} hint={event?.hint} options={events} onChange={(v) => set({ event: v, ...withRecord(v, trigger.recordType) })} />
                  {['deal.stage_changed', 'deal.stage_progressed'].includes(trigger.event) ? (
                    <div className="grid grid-cols-2 gap-3">
                      <Select label="From stage" value={trigger.filter?.fromStage || ''} onChange={(v) => filter({ fromStage: v || undefined })} options={[{ value: '', label: 'Any' }, ...dealStages().map((s) => ({ value: s, label: s }))]} />
                      <Select label="To stage" value={trigger.filter?.stage || ''} onChange={(v) => filter({ stage: v || undefined })} options={[{ value: '', label: 'Any' }, ...dealStages().map((s) => ({ value: s, label: s }))]} />
                    </div>
                  ) : (trigger.event !== 'freeagent.unmatched' && !event?.recordScoped) && <PropertyPick value={trigger.filter?.propertyId || ''} onChange={(v) => filter({ propertyId: v || undefined })} />}
                  {event?.amount && <TextInput label="Only from this amount (£)" type="number" min="0" value={trigger.filter?.minAmount ?? ''} onChange={(v) => filter({ minAmount: v === '' ? undefined : Number(v) })} />}
                </div>
                <Suspense fallback={<Loading />}>
                  <EventEnrolmentEditor trigger={trigger} recipeId={recipe.id || null} onChange={(next) => onChange((r) => ({ ...r, trigger: { ...next, ...(extras.length ? { triggers: extras } : {}) } }))} />
                </Suspense>
              </>
            )}
            {extras.map((extra, i) => (
              <div key={i} className="space-y-3 rounded-lg border border-line p-3">
                <div className="flex items-end gap-2">
                  <Select label="Or when" className="min-w-0 flex-1" value={extra.event || 'record.updated'} options={events}
                    onChange={(v) => setExtras((all) => all.map((x, j) => (j === i ? { ...extra, kind: 'event', event: v, ...withRecord(v, extra.recordType) } : x)))} />
                  <IconButton icon="close" label={`Remove start ${i + 2}`} onClick={() => setExtras((all) => all.filter((_, j) => j !== i))} />
                </div>
                <Suspense fallback={<Loading />}>
                  <EventEnrolmentEditor trigger={extra} recipeId={recipe.id || null} onChange={(next) => setExtras((all) => all.map((x, j) => (j === i ? { ...next, kind: 'event' } : x)))} />
                </Suspense>
              </div>
            ))}
            <Button onClick={() => setExtras((all) => [...all, { kind: 'event', event: 'record.updated', recordType: 'contact' }])}>Add another start</Button>
          </section>
        )}

        {forWhat && <section className="space-y-2 border-t border-line pt-4">{forWhat}</section>}

        <section className="space-y-2.5 border-t border-line pt-4 first:border-0 first:pt-0">
          <Heading info="Anything the recipe can’t know by itself, such as what needs fixing. You answer when it starts, and any step can use the answers.">Questions to ask first</Heading>
          {inputs.map((q, i) => (
            <div key={i} className="grid items-end gap-2.5 rounded-lg border border-line bg-paper/40 p-2.5 sm:grid-cols-[minmax(0,1fr)_12rem_auto]">
              <TextInput label="Question" placeholder="What needs fixing?" value={q.label} onChange={(label) => setInput(i, { label })} />
              <Select label="The answer is" value={q.type || 'text'} onChange={(type) => setInput(i, { type })} options={[...ANSWERS, ...(q.type && !ANSWERS.some((a) => a.value === q.type) ? [{ value: q.type, label: OLD_ANSWERS[q.type] || q.type }] : [])]} />
              <div className="flex items-center justify-between gap-2">
                <Toggle label="Must answer" checked={Boolean(q.required)} onChange={(required) => setInput(i, { required })} />
                <IconButton icon="close" label={`Remove question ${q.label || i + 1}`} onClick={() => onChange((r) => ({ ...r, inputs: r.inputs.filter((_, j) => j !== i) }))} />
              </div>
            </div>
          ))}
          <Button onClick={() => onChange((r) => ({ ...r, inputs: [...(r.inputs || []), { key: nextKey(), label: '', type: 'text', required: false }] }))}>Add a question</Button>
        </section>

        <details className="border-t border-line pt-4">
          <summary className="text-sm">More options</summary>
          <div className="mt-3 space-y-3">
            <TextInput label="Name" value={recipe.name || ''} onChange={(name) => onChange((r) => ({ ...r, name }))} />
            <TextArea label="Notes about this recipe" rows={2} value={recipe.description || ''} onChange={(description) => onChange((r) => ({ ...r, description }))} />
            {!recipe.is_one_shot && <Toggle label="Only enrol the records selected above" checked={!!recipe.restrict_enrolment}
              onChange={(restrict_enrolment) => onChange((r) => ({ ...r, restrict_enrolment }))} />}
            {!recipe.is_one_shot && <Toggle label="Turned on"  checked={recipe.enabled !== false} onChange={(enabled) => onChange((r) => ({ ...r, enabled }))} />}
            {inputs.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                {inputs.map((q, i) => <TextInput key={i} label={`Reference for “${q.label || `question ${i + 1}`}”`} info="How connected apps give this answer. You can leave it alone." value={q.key} onChange={(key) => setInput(i, { key: key.replace(/[^a-zA-Z0-9_]/g, '') })} />)}
              </div>
            )}
          </div>
        </details>
      </div>
    </Modal>
  );
}
