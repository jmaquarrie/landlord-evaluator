// Editing one recipe step in everyday words: what it does, who it is for, what happens next. Anything most
// people never need is under More options, so nothing the engine can do is lost.
import { useMemo, useState } from 'react';
import { Button, Heading, IconButton, Input, Modal, Notice, Select, TextButton, TextInput, Toggle, Chip, cx } from '../../../components/ui.jsx';
import { MAX_RETRIES, retriesOf } from '../../../lib/callRetries.js';
import { dealStages } from '../../../lib/defaults.js';
import { describeDetail, detailGroups, plainCheck, stepName } from '../../../lib/recipeDetails.js';
import { chosenPerson, peopleChoices, sendsTo, withPerson } from '../../../lib/recipePeople.js';
import { repeatChoices, withRepeat } from '../../../lib/recipeRepeat.js';
import { END, routeOf, routeOptions, ruleCarriesOn, timeoutCarriesOn, withRoute } from '../../../lib/recipeRoutes.js';
import { CHANGEABLE, RECORD_RELATIONS, RESULT_WAITS, isResultWait } from '../../../lib/recipeStarts.js';
import { IF_ACTIONS } from '../../../lib/recipeSteps.js';
import { canonicalType } from '../../../lib/recipeTypes.js';
import { UNITS, deadline, waitLength, withDeadline, withWaitLength } from '../../../lib/recipeTiming.js';
import { withRecordTags } from '../../../lib/recipeTags.js';
import { objectLabelFor, objectStepPresetsFor, STEP_OBJECT_FILTER_OPTIONS } from '../../../lib/recipeObjectSteps.js';
import { api, useLoad } from '../../api.js';
import { ActionsMenu, ErrorNotice } from '../../components.jsx';
import WorkflowFields from '../../pages/WorkflowFields.jsx';
import DetailField, { Details } from '../DetailField.jsx';
import { RefineBrief } from '../RecipeGuards.jsx';
import { TablePick } from '../TableEditor.jsx';
import SendFrom from '../SendFrom.jsx';
import ListStepFields, { LIST_STEPS } from './ListStepFields.jsx';
import { STEP_GROUPS, STEP_TYPES, stepMeta, stepTheme } from './stepCatalogue.jsx';

// ------------------------------------------------------------------ choosing a step

export function StepPicker({ recordType, onPick, onClose }) {
  const [objectFilter, setObjectFilter] = useState(recordType || '');
  const activeObject = objectFilter || recordType || '';
  const presets = objectStepPresetsFor(activeObject);
  const objectLabel = objectLabelFor(activeObject);
  const list = (group) => (
    <div className="grid gap-2 sm:grid-cols-2">
      {STEP_TYPES.filter((s) => s.group === group).map((s) => (
        <button key={s.label} type="button" onClick={() => onPick(s)}
          className="panel flex min-h-[52px] items-start gap-2.5 p-3 sm:p-4 text-left transition hover:border-brand/50 hover:shadow-card-hover">
          <span className={cx('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', stepTheme(s.type).iconBox)}>{s.icon}</span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-ink">{s.label}</span>
            <span className="block text-xs leading-snug text-muted">{s.description}</span>
          </span>
        </button>
      ))}
    </div>
  );
  return (
    <Modal open wide title="What should happen next?" onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>
      <div className="space-y-3 sm:space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-paper/50 p-2.5">
          <div className="min-w-0 text-xs text-muted">
            {objectLabel
              ? `Showing actions for ${objectLabel}. Contact, wait and AI steps are always available below.`
              : 'Pick an object to see tailored actions. Contact, wait and AI steps are always available below.'}
          </div>
          <Select
            aria-label="Filter actions by object"
            value={objectFilter}
            onChange={setObjectFilter}
            options={STEP_OBJECT_FILTER_OPTIONS}
            className="w-44"
          />
        </div>

        {presets.length > 0 && (
          <section aria-label={`Actions for ${objectLabel}`} className="space-y-1.5">
            <Heading size="label">Actions for {objectLabel}</Heading>
            <div className="grid gap-2 sm:grid-cols-2">
              {presets.map((preset) => {
                const base = stepMeta(preset.type);
                return (
                  <button
                    key={`${activeObject}:${preset.label}`}
                    type="button"
                    onClick={() => onPick({ ...base, ...preset, defaultConfig: { ...(base.defaultConfig || {}), ...(preset.defaultConfig || {}) } })}
                    className="panel flex min-h-[52px] items-start gap-2.5 border-brand/30 px-3 py-2 text-left transition hover:border-brand hover:shadow-card-hover"
                  >
                    <span className={cx('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', stepTheme(preset.type).iconBox)}>{base.icon}</span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-ink">{preset.label}</span>
                      <span className="block text-xs leading-snug text-muted">{preset.description}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {STEP_GROUPS.map((g) => (g.folded
          ? <details key={g.id}><summary className="text-sm">{g.label}</summary><div className="mt-2">{list(g.id)}</div></details>
          : <section key={g.id} aria-label={g.label} className="space-y-1.5"><Heading size="label">{g.label}</Heading>{list(g.id)}</section>))}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ shared pieces

/** A number and what it counts: 2 days. A detail such as an answer to a question can stand in for the number. */
function Length({ label, info, value, onChange }) {
  const filled = typeof value.amount === 'string' && value.amount.includes('{{');
  return (
    <div className="flex items-end gap-2">
      {filled
        ? <DetailField className="min-w-0 flex-1" label={label} info={info} value={value.amount} onChange={(amount) => onChange({ ...value, amount })} />
        : <TextInput className="w-28" label={label} info={info} type="number" min="0" value={value.amount} placeholder={value.raw} onChange={(v) => onChange({ ...value, amount: v === '' ? '' : Number(v) })} />}
      <Select className="w-28" aria-label={`${label}, counted in`} value={value.unit} onChange={(unit) => onChange({ ...value, unit })} options={UNITS} />
    </div>
  );
}

/** A date and time picked from the calendar, or a detail from the recipe such as the date agreed on a call. */
function DateField({ label, value, onChange }) {
  const [typed, setTyped] = useState(() => Boolean(value) && (/\{\{/.test(value) || Number.isNaN(Date.parse(value))));
  if (typed) {
    return <DetailField label={label} value={value} onChange={onChange} hint={<TextButton onClick={() => { setTyped(false); onChange(''); }}>Pick a date instead</TextButton>} />;
  }
  const at = value ? new Date(value) : null;
  const local = at ? new Date(at.getTime() - at.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  return <TextInput label={label} type="datetime-local" value={local} onChange={(v) => onChange(v ? new Date(v).toISOString() : '')}
    hint={<TextButton onClick={() => { setTyped(true); onChange(''); }}>Use a date from the recipe</TextButton>} />;
}

/** Who gets the message or call. Picking "Everyone found by …" sends each person their own. */
function Who({ step, setStep, earlier, inputs, recordType, steps }) {
  const field = sendsTo(step);
  const choices = peopleChoices(step, earlier, inputs, recordType, steps);
  const matched = chosenPerson(step, choices, earlier);
  const [other, setOther] = useState(matched === 'other');
  const key = other ? 'other' : matched;
  const pick = (next) => {
    setOther(next === 'other');
    if (next !== 'other') setStep((s) => withPerson(s, choices.find((c) => c.key === next)));
    else setStep((s) => withPerson(s, null));
  };
  const cfg = step.config || {};
  const set = (name, v) => setStep((s) => ({ ...s, config: { ...s.config, [name]: v } }));
  const many = choices.find((c) => c.key === key)?.forEach;
  return (
    <>
      <Select label="Who gets it?" value={key} onChange={pick} hint={many ? 'Everyone gets their own, with their own name and details.' : undefined}
        options={[...choices.map((c) => ({ value: c.key, label: c.label })), { value: 'other', label: 'Someone else' }]} />
      {key === 'other' && (
        <DetailField label={field === 'email' ? 'Their email address' : 'Their phone number'} value={cfg.to || ''} onChange={(v) => set('to', v)}
          placeholder={field === 'email' ? 'name@example.com' : '07700 900000'} only={(o) => new RegExp(field === 'email' ? 'mail|address' : 'phone|number|mobile', 'i').test(o.label + o.tag)} />
      )}
      {key === 'other' && canonicalType(step.type) === 'call.place' && <DetailField label="Their name" value={cfg.contactName || ''} onChange={(v) => set('contactName', v)} only={(o) => /name/i.test(o.tag)} />}
    </>
  );
}

const IDEAS = [
  { label: 'They say yes', condition: 'they say yes' },
  { label: 'They say no', condition: 'they say no' },
  { label: 'They agree to a viewing', condition: 'contact agrees to a viewing', action: 'update_calendar_viewing', note: 'Book tentative viewing' },
  { label: 'They send an invoice', condition: 'contact sends an invoice', action: 'attach_invoice_to_property', note: 'Invoice received' },
  { label: 'The price is within budget', condition: 'price agreed within budget', action: 'notify_owner', note: 'Price agreed within budget' },
];

/** If this happens, do that. `goes` is false for Ask AI, which can act on an answer but always carries on. */
function Rules({ step, setCfg, steps, inputs, goes = true }) {
  const cfg = step.config || {};
  const list = Array.isArray(cfg.rules) ? cfg.rules : [];
  const change = (rules) => setCfg('rules', rules);
  const patch = (i, next) => change(list.map((r, j) => (j === i ? { ...r, ...next } : r)));
  const carries = ruleCarriesOn(step);
  const options = routeOptions(step, steps, { carryOn: carries, stop: carries ? END : '' });
  const shown = (target) => (!carries && target === END ? '' : target || '');
  const blank = (idea) => ({ condition: idea?.condition || '', action: idea?.action || 'custom', note: idea?.note || '', goto: '' });
  const add = (idea) => {
    const empty = idea ? list.findIndex((r) => !r.when && !r.condition && !r.if && !r.label && !r.goto) : -1;
    if (empty >= 0) patch(empty, blank(idea));
    else change([...list, blank(idea)]);
  };
  return (
    <div className="space-y-3">
      {list.map((r, i) => (
        <div key={i} className="space-y-2.5 rounded-lg border border-line bg-paper/40 p-3">
          {r.when ? (
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 text-sm">
                <div className="text-xs font-medium text-muted">If</div>
                <p className="break-words">{plainCheck(r.when, { steps, inputs })}</p>
                <TextButton onClick={() => patch(i, { when: undefined, condition: plainCheck(r.when, { steps, inputs }) })}>Write it in my own words</TextButton>
              </div>
              <IconButton icon="close" label={`Remove choice ${i + 1}`} onClick={() => change(list.filter((_, j) => j !== i))} />
            </div>
          ) : (
            <div className="flex items-end gap-2">
              <TextInput className="min-w-0 flex-1" label="If" placeholder="they say yes" value={r.condition ?? r.if ?? r.label ?? ''} onChange={(condition) => patch(i, { condition })} />
              <IconButton icon="close" label={`Remove choice ${i + 1}`} onClick={() => change(list.filter((_, j) => j !== i))} />
            </div>
          )}
          <div className={cx('grid gap-2.5', goes && 'sm:grid-cols-2')}>
            <Select label="Then" value={r.action || 'custom'} onChange={(action) => patch(i, { action })} options={IF_ACTIONS} />
            {goes && <Select label="And after that" value={shown(r.goto ?? r.next ?? r.target)} onChange={(goto) => patch(i, { goto, next: undefined, target: undefined })} options={options} />}
          </div>
          {r.action && r.action !== 'custom' && <TextInput label="What should it say?" value={r.note || ''} onChange={(note) => patch(i, { note })} />}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button onClick={() => add()}>{list.length ? 'Add another' : 'Add a choice'}</Button>
        {IDEAS.map((p) => <Chip key={p.label} onClick={() => add(p)}>{p.label}</Chip>)}
      </div>
      {goes && (
        <Select label="If none of these happen" value={shown(cfg.else ?? cfg.defaultNext ?? (typeof step.next === 'string' ? step.next : ''))} onChange={(v) => setCfg('else', v)} options={options} />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ the step itself

const NONE = [];

/** "Add to a table": the table, what to read, and any column written here instead of by AI. */
function TableFields({ cfg, setAll, setCfg, tables }) {
  const table = tables.find((t) => t.id === cfg.tableId);
  const written = cfg.values || {};
  const [own, setOwn] = useState(() => Object.values(written).some((v) => String(v ?? '').trim()));
  return (
    <>
      <TablePick value={cfg.tableId} name={cfg.tableName} onChange={(t) => setAll((c) => ({ ...c, tableId: t?.id || '', tableName: t?.name || '', values: t?.id === c.tableId ? c.values : {} }))} />
      <DetailField label="What should AI read?" rows={3} value={cfg.text || ''} onChange={(v) => setCfg('text', v)} placeholder="Add a detail, such as their reply or the answer from Ask AI."
        hint="It copies what it finds into the columns, and leaves the rest empty." />
      <DetailField label="Who is it from?" value={cfg.label || ''} onChange={(v) => setCfg('label', v)} />
      {table && (own
        ? table.columns.map((c) => <DetailField key={c.key} label={`${c.label} (leave empty for AI)`} value={String(written[c.key] ?? '')} onChange={(v) => setCfg('values', { ...written, [c.key]: v })} />)
        : <TextButton onClick={() => setOwn(true)}>Fill in some columns myself</TextButton>)}
    </>
  );
}

export default function StepEditor({ step, allSteps, inputsList = [], recordType, recipeId, agents = [], onSave, onMove, onDuplicate, onDelete, onAfterList, onClose }) {
  const [form, setForm] = useState(() => {
    const copy = JSON.parse(JSON.stringify(step));
    if (!copy.name && copy.label) copy.name = copy.label;
    return copy;
  });
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState(null);

  const at = allSteps.findIndex((s) => s.id === step.id);
  const earlier = at > 0 ? allSteps.slice(0, at) : [];
  const cfg = form.config || {};
  const type = canonicalType(form.type);
  const meta = stepMeta(form.type);
  const setCfg = (key, value) => setForm((f) => ({ ...f, config: { ...(f.config || {}), [key]: value } }));
  const setAll = (fn) => setForm((f) => ({ ...f, config: fn(f.config || {}) }));

  const tables = useLoad(() => api.get('/api/tables').catch(() => []), 'data-tables').data || NONE;
  const context = useMemo(() => ({
    groups: detailGroups({ step: form, earlier, inputs: inputsList, recordType, steps: allSteps, tables }),
    describe: (path) => describeDetail(path, { steps: allSteps, inputs: inputsList, tables }),
  }), [form, allSteps, inputsList, recordType, tables]); // eslint-disable-line react-hooks/exhaustive-deps

  const routeSelect = (label, outcomes, options) => {
    const first = [outcomes].flat()[0];
    return <Select label={label} value={routeOf(form, first)} onChange={(v) => setForm((f) => withRoute(f, outcomes, v))} options={routeOptions(form, allSteps, options)} />;
  };
  const repeats = sendsTo(form) ? [] : repeatChoices(form, earlier, inputsList);
  const list = cfg.forEach ?? form.forEach ?? '';
  const splits = ['if', 'branch', 'wait.event', 'approval.ask', 'ask.choice', 'for_each'].includes(type);
  const answer = cfg.brief ?? cfg.goal ?? cfg.purpose ?? '';
  const waitingFor = cfg.kind || (cfg.eventKind === 'email_reply' ? 'email.reply' : cfg.eventKind) || '';
  const reply = !waitingFor || waitingFor === 'email.reply';
  const save = () => onSave(Array.isArray(cfg.options) ? { ...form, config: { ...cfg, options: cfg.options.map((o) => (typeof o === 'string' ? o.trim() : o)).filter(Boolean) } } : form);

  return (
    <Details.Provider value={context}>
      <Modal open wide title={`Step ${at + 1}`} onClose={onClose}
        footer={(
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <ActionsMenu label="Actions" items={[
              onMove && { label: 'Move up', disabled: at <= 0, onClick: () => onMove(-1) },
              onMove && { label: 'Move down', disabled: at >= allSteps.length - 1, onClick: () => onMove(1) },
              onDuplicate && { label: 'Duplicate', onClick: onDuplicate },
              onAfterList && { label: 'Do once, after the list', onClick: onAfterList },
              onDelete && 'divider',
              onDelete && { label: 'Delete step', danger: true, onClick: onDelete },
            ]} />
            <div className="flex items-center gap-2">
              <Button onClick={onClose}>Cancel</Button>
              <Button variant="primary" disabled={!String(form.id || '').trim()} onClick={save}>Save</Button>
            </div>
          </div>
        )}>
        <div className="space-y-3 sm:space-y-4">
          <Input size="title" look="quiet" className="-ml-2.5 w-full" aria-label="Name of this step" placeholder={meta.label} value={form.name ?? form.label ?? ''} onChange={(e) => setForm({ ...form, name: e.target.value, label: e.target.value })} />

          {type === 'research.find' && (
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
              <DetailField label="Who are you looking for?" placeholder="roofer" value={cfg.trade || ''} onChange={(v) => setCfg('trade', v)} hint="Looks through your saved contacts and their trades." />
              <TextInput label="How many?" type="number" min="1" max="20" value={cfg.count ?? 3} onChange={(v) => setCfg('count', Number(v) || 3)} />
            </div>
          )}

          {sendsTo(form) && <Who step={form} setStep={setForm} earlier={earlier} inputs={inputsList} recordType={recordType} steps={allSteps} />}

          {type === 'email.send' && (
            <>
              <DetailField label="Subject" value={cfg.subject || ''} onChange={(v) => setCfg('subject', v)} />
              <DetailField label="Message" rows={9} value={cfg.body || ''} onChange={(v) => setCfg('body', v)} placeholder="Write it as you would say it. Use Add a detail for a name or an address." />
              <Button disabled={drafting || !(cfg.subject || cfg.body)} onClick={async () => {
                setDrafting(true); setDraftError(null);
                try {
                  const draft = await api.post('/api/recipes/email-template', { topic: [cfg.subject, cfg.body].join('\n') });
                  setAll((c) => ({ ...c, subject: draft.subject, body: draft.body }));
                } catch (e) { setDraftError(e); } finally { setDrafting(false); }
              }}>{drafting ? 'Writing…' : 'Write it with AI'}</Button>
              <ErrorNotice error={draftError} />
            </>
          )}

          {type === 'sms.send' && <DetailField label="Message" rows={3} value={cfg.body || ''} onChange={(v) => setCfg('body', v)} />}

          {type === 'call.place' && (
            <>
              <DetailField label="What should the AI say and find out?" rows={6} value={answer} onChange={(v) => setCfg('brief', v)} placeholder="Ask if they can come and look at the roof this week, and what it would cost."
                info="It always says it is an AI. What was said is saved for you. Only add details you are happy for them to hear." />
              <RefineBrief value={answer} onChange={(v) => setCfg('brief', v)} />
              <div className="grid gap-3 sm:grid-cols-2">
                <Select label="If nobody answers" value={String(retriesOf(cfg))} onChange={(v) => setCfg('retries', Number(v))}
                  options={[{ value: '0', label: 'Don’t ring again' }, ...Array.from({ length: MAX_RETRIES }, (_, i) => ({ value: String(i + 1), label: `Ring up to ${i + 1} more time${i ? 's' : ''}` }))]} />
                {retriesOf(cfg) > 0 && <TextInput label="Hours between tries" type="number" min="1" max="168" placeholder="As in Settings" value={cfg.retryHours ?? ''} onChange={(v) => setCfg('retryHours', v === '' ? undefined : Number(v))} />}
              </div>
            </>
          )}

          {type === 'notify' && (
            <>
              <DetailField label="Title" value={cfg.title || ''} onChange={(v) => setCfg('title', v)} />
              <DetailField label="Message" rows={3} value={cfg.message || ''} onChange={(v) => setCfg('message', v)} />
              <Select label="Where should it show?" value={cfg.where || 'push'} onChange={(v) => setCfg('where', v)}
                options={[{ value: 'push', label: 'On my phone' }, { value: 'today', label: 'On Today' }, { value: 'both', label: 'Both' }]} />
              {cfg.where==='today' && <label className="flex gap-2 text-sm"><input type="checkbox" checked={!!cfg.asPriority} onChange={e=>setCfg('asPriority',e.target.checked)}/>Add to Today’s priorities</label>}
            </>
          )}

          {type === 'wait.duration' && (
            <>
              <Select label="Wait" value={cfg.until !== undefined ? 'until' : 'for'} onChange={(v) => setAll((c) => (v === 'until' ? { ...withWaitLength(c, {}), until: '' } : withWaitLength(c, { amount: 1, unit: 'days' })))}
                options={[{ value: 'for', label: 'For a while' }, { value: 'until', label: 'Until a date' }]} />
              {cfg.until !== undefined ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <DateField label="Which date?" value={cfg.until} onChange={(v) => setCfg('until', v)} />
                  <TextInput label="Days after it" info="Use a minus number for days before." type="number" value={cfg.offsetDays ?? ''} onChange={(v) => setCfg('offsetDays', v === '' ? undefined : Number(v))} />
                </div>
              ) : <Length label="How long?" value={waitLength(cfg)} onChange={(v) => setAll((c) => withWaitLength(c, v))} />}
            </>
          )}

          {type === 'wait.event' && (
            <>
              <Select label="What are you waiting for?" value={waitingFor} onChange={(v) => setAll(({ saveTo, saveToName, ...c }) => ({ ...c, kind: v, ...(saveTo && v === 'email.reply' ? { saveTo, saveToName } : {}) }))}
                options={[
                  ...(waitingFor ? [] : [{ value: '', label: 'Any reply or call' }]),
                  { value: 'email.reply', label: 'An email reply' },
                  { value: 'sms.inbound', label: 'A text back' },
                  { value: 'call.completed', label: 'The call to finish' },
                  ...RESULT_WAITS.map((w) => ({ value: w.key, label: w.label })),
                ]} />
              {cfg.kind === 'result.certificate' && <CertificateField value={cfg.ruleKey || ''} onChange={(v) => setCfg('ruleKey', v)} />}
              {cfg.kind === 'result.rent' && <p className="text-xs text-muted">Counts rent dated from the first of the month the recipe began, once it comes to a full month’s rent.</p>}
              {reply && (
                <TablePick label="Save each reply to a table" none="Don’t save them" value={cfg.saveTo} name={cfg.saveToName}
                  hint={cfg.saveTo ? 'A row is added as each reply arrives. AI fills in the columns, and a newer reply from the same person updates their row.' : undefined}
                  onChange={(t) => setAll(({ saveTo: _id, saveToName: _name, ...c }) => (t ? { ...c, kind: 'email.reply', saveTo: t.id, saveToName: t.name } : c))} />
              )}
              <Length label={cfg.saveTo ? 'Collect replies for' : 'Give up after'} value={deadline(cfg)} onChange={(v) => setAll((c) => withDeadline(c, v))} />
              <div className="grid gap-3 sm:grid-cols-2">
                {routeSelect(isResultWait(cfg.kind) || cfg.kind === 'call.completed' ? 'When it happens' : cfg.saveTo ? 'When everyone has replied' : 'If they reply', 'onSuccess')}
                {routeSelect(isResultWait(cfg.kind) || cfg.kind === 'call.completed' ? 'If it doesn’t happen in time' : cfg.saveTo ? 'When time runs out' : 'If they don’t reply in time', 'onTimeout', { carryOn: timeoutCarriesOn(form) })}
              </div>
            </>
          )}

          {(type === 'if' || type === 'branch') && <Rules step={form} setCfg={setCfg} steps={allSteps} inputs={inputsList} />}

          {type === 'approval.ask' && (
            <>
              <DetailField label="What should it ask you?" value={cfg.title || ''} onChange={(v) => setCfg('title', v)} />
              <DetailField label="What do you need to know to decide?" rows={3} value={cfg.summary || ''} onChange={(v) => setCfg('summary', v)} />
              {cfg.choicesFrom ? <p className="text-xs text-muted">You pick from the list made by an earlier step.</p> : (
                <TextInput label="Choices to pick from" placeholder="Morning, Afternoon" hint="Put a comma between them. Leave empty for a plain yes or no."
                  value={Array.isArray(cfg.options) ? cfg.options.map((o) => (typeof o === 'string' ? o : o.label || o.name || o.key)).join(', ') : ''}
                  onChange={(v) => setCfg('options', v.split(',').map((x) => x.trimStart()).filter((x, i, all) => x || i === all.length - 1))} />
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                {routeSelect('If you say yes', 'onSuccess')}
                {routeSelect('If you say no, or don’t answer', ['onFailure', 'onExpired'], { carryOn: false })}
              </div>
            </>
          )}

          {LIST_STEPS.includes(type) && <ListStepFields type={type} step={form} cfg={cfg} setCfg={setCfg} setAll={setAll} earlier={earlier} steps={allSteps} inputs={inputsList} tables={tables} />}
          {type === 'for_each' && routeSelect(cfg.waitForAll === false ? 'Meanwhile, carry on with' : 'When everyone has finished', 'onSuccess')}
          {type === 'ask.choice' && (
            <div className="grid gap-3 sm:grid-cols-2">
              {routeSelect(cfg.options?.length ? 'When you choose' : 'When you answer', 'onSuccess')}
              {routeSelect('If it is none of these', ['onFailure', 'onExpired'], { carryOn: false })}
            </div>
          )}

          {type === 'calendar.add' && (
            <>
              <DetailField label="What is it?" value={cfg.title || ''} onChange={(v) => setCfg('title', v)} placeholder="Viewing at 12 Sample Street" />
              <div className="grid gap-3 sm:grid-cols-2">
                <DateField label="Starts" value={cfg.startAt || ''} onChange={(v) => setCfg('startAt', v)} />
                <DateField label="Ends" value={cfg.endAt || ''} onChange={(v) => setCfg('endAt', v)} />
              </div>
              <Select label="Which calendar?" value={cfg.calendar || 'work'} onChange={(v) => setCfg('calendar', v)} options={[{ value: 'work', label: 'Work' }, { value: 'personal', label: 'Personal' }]} />
              <Select label="Remind me" value={String(cfg.reminders?.[0] ?? '')} onChange={(v) => setCfg('reminders', v === '' ? undefined : [Number(v)])}
                options={[{ value: '', label: 'No reminder' }, { value: '60', label: 'An hour before' }, { value: '1440', label: 'The day before' }, { value: '10080', label: 'A week before' },
                  ...(cfg.reminders?.length && !['60', '1440', '10080'].includes(String(cfg.reminders[0])) ? [{ value: String(cfg.reminders[0]), label: `${cfg.reminders[0]} minutes before` }] : [])]} />
              <Toggle label="Pencil it in for now" info="It is marked as not certain yet. Turn this off to book it, which needs Ask me first before it." checked={cfg.tentative !== false} onChange={(v) => setCfg('tentative', v)} />
            </>
          )}

          {type === 'log' && <DetailField label="What should the note say?" rows={3} value={cfg.text || ''} onChange={(v) => setCfg('text', v)} hint="It is saved on the record this recipe is for." />}

          {type === 'table.add' && <TableFields cfg={cfg} setAll={setAll} setCfg={setCfg} tables={tables} />}

          {type.startsWith('data.') && <WorkflowFields type={type} cfg={cfg} set={setCfg} earlier={earlier} />}
          {['task.add', 'record.update', 'file.save', 'recipe.start'].includes(type) && (
            <RecordStepFields type={type} cfg={cfg} setCfg={setCfg} recordType={recordType} recipeId={recipeId} earlierSteps={earlier} />
          )}

          {type === 'ai.decide' && (
            <>
              <DetailField label="What should the AI do?" rows={4} value={cfg.prompt || ''} onChange={(v) => setCfg('prompt', v)} placeholder="Compare the quotes and say which is best value." hint="It can see everything from the steps before." />
              {(cfg.rules || []).length > 0 && <Rules step={form} setCfg={setCfg} steps={allSteps} inputs={inputsList} goes={false} />}
              {!(cfg.rules || []).length && <TextButton onClick={() => setCfg('rules', [{ condition: '', action: 'notify_owner', note: '' }])}>Do something with the answer</TextButton>}
            </>
          )}

          {['ai.decide', 'research.web', 'data.process'].includes(type) && (
            <Select
              label="AI agent"
              value={cfg.agent || ''}
              onChange={(v) => setCfg('agent', v || undefined)}
              options={[
                { value: '', label: 'Use recipe default' },
                ...agents.map((a) => ({ value: a.id, label: a.name || a.model || a.id })),
              ]}
            />
          )}

          <details className="border-t border-line pt-3">
            <summary className="text-sm">More options</summary>
            <div className="mt-3 space-y-3">
              {type === 'email.send' && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <SendFrom value={cfg.account} onChange={(v) => setCfg('account', v)} />
                    <Select label="How should it reach them?" value={cfg.channel || 'email'} onChange={(v) => setCfg('channel', v)} options={[{ value: 'email', label: 'Always email' }, { value: 'auto', label: 'Email or call, whichever suits them' }]} />
                  </div>
                  <Select label="Send it as a reply to" value={cfg.replyTo || ''} onChange={(v) => setCfg('replyTo', v || undefined)}
                    options={[{ value: '', label: 'Nothing, start a new conversation' }, ...earlier.filter((s) => ['email.send', 'wait.event'].includes(canonicalType(s.type))).map((s) => ({ value: s.id, label: stepName(s) }))]} />
                  <Toggle label="This email agrees to pay for or book something" info="It then needs Ask me first before it." checked={Boolean(cfg.commits)} onChange={(v) => setCfg('commits', v)} />
                </>
              )}
              {type === 'call.place' && (
                <>
                  <TextInput className="sm:w-48" label="Longest call, in minutes" type="number" min="1" value={cfg.maxMinutes ?? 6} onChange={(v) => setCfg('maxMinutes', v === '' ? '' : Number(v))} />
                  <Toggle label="Only ask questions, don’t agree to anything" checked={cfg.gatherInfoOnly !== false} onChange={(v) => setCfg('gatherInfoOnly', v)} />
                </>
              )}
              {type === 'notify' && cfg.where !== 'today' && (
                <Select label="How important is it?" value={cfg.priority || 'default'} onChange={(v) => setCfg('priority', v)}
                  options={[{ value: 'low', label: 'Low' }, { value: 'default', label: 'Normal' }, { value: 'high', label: 'High' }, { value: 'urgent', label: 'Urgent' }]} />
              )}
              {type === 'wait.event' && reply && (
                <TextInput className="sm:w-48" label="How many replies?" type="number" min="1" placeholder={cfg.saveTo ? 'Everyone' : '1'} info="When you emailed several people. For two quotes out of three, put 2." value={cfg.atLeast ?? ''} onChange={(v) => setCfg('atLeast', v === '' ? undefined : Number(v))} />
              )}
              {type === 'wait.event' && !isResultWait(cfg.kind) && (
                <Select label="A reply to which message?" value={cfg.matchThreadsFrom || ''} onChange={(v) => setCfg('matchThreadsFrom', v)}
                  options={[{ value: '', label: 'The latest one' }, ...earlier.filter((s) => ['email.send', 'sms.send', 'call.place'].includes(canonicalType(s.type)) || s.id === cfg.matchThreadsFrom).map((s) => ({ value: s.id, label: stepName(s) })),
                    ...(cfg.matchThreadsFrom && !earlier.some((s) => s.id === cfg.matchThreadsFrom) ? [{ value: cfg.matchThreadsFrom, label: 'A step that is no longer before this one' }] : [])]} />
              )}
              {type === 'approval.ask' && <TextInput className="sm:w-48" label="Stop asking after, in hours" type="number" min="1" value={cfg.expiresInHours ?? cfg.timeoutHours ?? 48} onChange={(v) => setCfg('expiresInHours', v === '' ? '' : Number(v))} />}
              {type === 'research.find' && <DetailField label="Other words to look for" placeholder="Leeds slate" value={cfg.query || ''} onChange={(v) => setCfg('query', v)} />}
              {type === 'log' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <PropertyPick label="Save it to another property" none="The one this recipe is for" value={cfg.propertyId || ''} onChange={(v) => setCfg('propertyId', v)} />
                  <TextInput label="Kind of note" value={cfg.entryType || 'note'} onChange={(v) => setCfg('entryType', v)} />
                </div>
              )}
              {(repeats.length > 1 || list) && !sendsTo(form) && (
                <Select label="Do this" value={list} onChange={(v) => setForm((f) => withRepeat(f, v))} options={repeats} />
              )}
              {!splits && routeSelect('And after that', 'onSuccess')}
              <div className="grid gap-3 sm:grid-cols-2">
                <Select label="Kind of step" value={type} onChange={(v) => setForm({ ...form, type: v, config: { ...withRecordTags(stepMeta(v).defaultConfig, recordType, earlier), ...(form.config || {}) } })}
                  options={STEP_TYPES.filter((t) => t.defaultConfig?.where !== 'today').map((t) => ({ value: t.type, label: t.type === 'notify' ? 'Tell me something' : t.label }))} />
                <TextInput label="Reference" info="How connected apps and older recipes point at this step. You can leave it alone." value={form.id} onChange={(v) => setForm({ ...form, id: v.replace(/\s+/g, '_') })} />
              </div>
            </div>
          </details>
        </div>
      </Modal>
    </Details.Provider>
  );
}

function CertificateField({ value, onChange }) {
  const settings = useLoad(() => api.get('/api/settings'), 'certificate-rules');
  const rules = settings.data?.compliance_rules?.value || settings.data?.compliance_rules || [];
  return <Select label="Certificate" value={value} onChange={onChange}
    options={[{ value: '', label: 'The one this is for, or any' }, ...(Array.isArray(rules) ? rules : []).map((r) => ({ value: r.key, label: r.label || r.key }))]} />;
}

export function PropertyPick({ value, onChange, label = 'Which property?', none = 'Any property' }) {
  const homes = useLoad(() => api.get('/api/properties', { sort: 'name', limit: 1000 }), 'event-properties');
  return (
    <Select label={label} value={value} onChange={onChange}
      options={[{ value: '', label: none }, ...(homes.data || []).map((p) => ({ value: p.id, label: p.name })),
        ...(value && homes.data && !homes.data.some((p) => p.id === value) ? [{ value, label: 'A property no longer listed' }] : [])]} />
  );
}

/** Settings for the steps that keep your own records up to date. */
function RecordStepFields({ type, cfg, setCfg, recordType, recipeId, earlierSteps }) {
  const recipes = useLoad(() => (type === 'recipe.start' ? api.get('/api/recipes') : Promise.resolve([])), `start-another:${type}`);
  const box = 'space-y-3';
  if (type === 'task.add') return (
    <div className={box}>
      <div className="grid gap-3 sm:grid-cols-2">
        <DetailField label="What needs doing?" value={cfg.name || ''} onChange={(v) => setCfg('name', v)} />
        <TextInput label="Due in how many days?" type="number" min="0" value={cfg.dueInDays ?? ''} onChange={(v) => setCfg('dueInDays', v === '' ? '' : Number(v))} />
      </div>
      <DetailField label="Details" rows={3} value={cfg.description || ''} onChange={(v) => setCfg('description', v)} />
      <p className="text-xs text-muted">It goes in the project this is for, or the property’s newest open project. If there is none, one is made.</p>
    </div>
  );
  if (type === 'record.update') {
    const target = cfg.related || recordType;
    const related = Object.keys(RECORD_RELATIONS[recordType] || {});
    const fields = CHANGEABLE[target] || [];
    if (!fields.length) return <Notice>First press the When box at the top of the recipe and choose what it is for: {Object.keys(CHANGEABLE).join(', ')}.</Notice>;
    const rows = Array.isArray(cfg.updates) && cfg.updates.length
      ? cfg.updates
      : [{ field: cfg.field || '', value: cfg.value || '', clear: Boolean(cfg.clear) }];
    const syncRows = (next) => {
      const first = next[0] || { field: '', value: '', clear: false };
      setCfg('updates', next);
      setCfg('field', first.field || '');
      setCfg('value', first.clear ? '' : (first.value ?? ''));
      setCfg('clear', Boolean(first.clear));
    };
    const updateRow = (idx, patch) => {
      const next = rows.map((row, i) => (i === idx ? { ...row, ...patch } : row));
      syncRows(next);
    };
    const stages = dealStages();
    return (
      <div className="space-y-2.5">
        {related.length>0 && <Select label="Change what?" value={cfg.related||''}
          options={[{value:'',label:'The record this is for'},...related.map(value=>({value,label:'Its '+value}))]}
          onChange={value=>{setCfg('related',value);syncRows([{field:'',value:'',clear:false}]);}}/>}
        {rows.map((row, idx) => {
          const field = fields.find((f) => f.key === row.field);
          const pickOptions = field?.options || (target === 'deal' && field?.key === 'stage' ? stages : null);
          return (
            <div key={idx} className="space-y-2 rounded-lg border border-line bg-paper/40 p-2.5">
              <div className="grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
                <Select
                  label="Which detail?"
                  value={row.field || ''}
                  onChange={(v) => updateRow(idx, { field: v, value: '', clear: false })}
                  options={[{ value: '', label: 'Choose one' }, ...fields.map((f) => ({ value: f.key, label: f.label }))]}
                />
                {row.clear ? (
                  <div className="pb-2 text-xs text-muted">It will be emptied</div>
                ) : field?.type === 'boolean' ? (
                  <Select
                    label="Change it to"
                    value={row.value === '' || row.value == null ? '' : String(row.value)}
                    onChange={(v) => updateRow(idx, { value: v })}
                    options={[{ value: '', label: 'Choose' }, { value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]}
                  />
                ) : pickOptions ? (
                  <Select
                    label="Change it to"
                    value={row.value || ''}
                    onChange={(v) => updateRow(idx, { value: v })}
                    options={[{ value: '', label: 'Choose' }, ...pickOptions.map((o) => ({ value: o, label: o.replace(/^./, (c) => c.toUpperCase()) }))]}
                  />
                ) : (
                  <DetailField
                    label="Change it to"
                    placeholder={
                      field?.type === 'date' ? '2026-03-31'
                        : field?.type === 'tags' ? 'vip, urgent'
                          : undefined
                    }
                    value={row.value ?? ''}
                    onChange={(v) => updateRow(idx, { value: v })}
                  />
                )}
                {rows.length > 1 && (
                  <div className="flex justify-end pb-0.5">
                    <IconButton icon="close" label={`Remove change ${idx + 1}`} onClick={() => syncRows(rows.filter((_, i) => i !== idx))} />
                  </div>
                )}
              </div>
              {row.field && (
                <Toggle
                  label="Empty it instead"
                  checked={Boolean(row.clear)}
                  onChange={(clear) => updateRow(idx, { clear, ...(clear ? { value: '' } : {}) })}
                />
              )}
            </div>
          );
        })}
        <div className="flex justify-start">
          <Button onClick={() => syncRows([...rows, { field: '', value: '', clear: false }])}>
            Change something else too
          </Button>
        </div>
      </div>
    );
  }
  if (type === 'file.save') return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Select label="Files from which reply?" value={cfg.fromStep || ''} onChange={(v) => setCfg('fromStep', v)}
        options={[{ value: '', label: 'The latest reply' }, ...earlierSteps.filter((s) => canonicalType(s.type) === 'wait.event').map((s) => ({ value: s.id, label: s.name || s.id }))]} />
      <TextInput label="Tag them" placeholder="quote" value={cfg.tag || ''} onChange={(v) => setCfg('tag', v)} />
    </div>
  );
  const usable = (recipes.data || []).filter((r) => r.id !== recipeId && r.enabled && !r.is_one_shot && !r.is_example && !r.agent_key_id);
  const fits = (r) => !r.attached_record_type || !recordType || r.attached_record_type === recordType;
  const chosen = usable.find((r) => r.id === cfg.recipeId);
  const questions = (chosen?.inputs || []).filter((q) => q.required && ['text', 'textarea', 'number', 'date', 'url', 'email', 'phone', 'select', undefined, ''].includes(q.type));
  return (
    <div className={box}>
      <ErrorNotice error={recipes.error} />
      <Select label="Which recipe?" value={cfg.recipeId || ''}
        onChange={(v) => { setCfg('recipeId', v); setCfg('recipeName', usable.find((r) => r.id === v)?.name || ''); setCfg('inputs', {}); }}
        options={[{ value: '', label: recipes.loading ? 'Loading…' : usable.length ? 'Choose a recipe' : 'No other recipes are turned on' },
          ...[...usable].sort((a, b) => fits(b) - fits(a)).map((r) => ({ value: r.id, label: fits(r) ? r.name : `${r.name} (made for a ${r.attached_record_type.replaceAll('_', ' ')})` })),
          ...(cfg.recipeId && recipes.data && !chosen ? [{ value: cfg.recipeId, label: `${cfg.recipeName || 'The chosen recipe'} (not available)` }] : [])]} />
      {questions.map((q) => {
        const set = (v) => setCfg('inputs', { ...(cfg.inputs || {}), [q.key]: v });
        return <DetailField key={q.key} label={`${q.label || q.key} (if the record has none)`} value={cfg.inputs?.[q.key] || ''} onChange={set} />;
      })}
      <p className="text-xs text-muted">Both recipes carry on side by side. If this record is already in that one, it isn’t added twice. A recipe that calls or texts someone needs its own Ask me first.</p>
    </div>
  );
}
