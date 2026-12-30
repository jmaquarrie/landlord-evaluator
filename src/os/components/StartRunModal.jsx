import { useEffect, useMemo, useRef, useState } from 'react';
import { activityTypes } from '../../lib/activityTypes.js';
import { ActivityButton } from './Activity.jsx';
import EnrolRecords from './EnrolRecords.jsx';
import SequenceBuilder, { TimelineStep } from './SequenceBuilder.jsx';
import { isSequence, sequenceFields, sequenceProblem } from '../../lib/sequence.js';
import { validateRecipeLocally } from '../../lib/recipeCheck.js';
import { runState } from '../../lib/runWords.js';
import { stepMeta, stepTheme } from './recipe/stepCatalogue.jsx';
import { recordOptionLabel } from '../../lib/recordLabel.js';
import { summariseStep } from '../../lib/recipeSteps.js';
import { SafetySummary } from './RecipeGuards.jsx';
import { Button, Heading, IconButton, Input, Notice, Select, Tag, TextButton, TextInput, Toggle, cx } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import FormModal, { More, Rows } from './FormModal.jsx';
import { thingIn } from '../../lib/formWords.js';
import { ErrorNotice, Loading } from '../components.jsx';

const MOCK_SCENARIOS = [
  { value: 'booked', label: 'They say yes and book a time' },
  { value: 'quote_given', label: 'They give a price' },
  { value: 'over_budget', label: 'Their price is over the limit' },
  { value: 'no_answer', label: 'Nobody answers' },
  { value: 'voicemail', label: 'Goes to voicemail' },
  { value: 'callback_requested', label: 'They ask to be called back later' },
  { value: 'refused', label: 'They say no' },
  { value: 'do_not_call', label: 'They ask not to be called' },
];

// ================================================================= RecordAttachmentField

const ATTACH_RECORD_TYPES = [
  {value:'',label:'Nothing in particular'},
  ...Object.keys(activityTypes).map(value=>({value,label:value[0].toUpperCase()+value.slice(1).replaceAll('-',' ')})),
];

export function RecordAttachmentField({ recordType, recordId, recordIds, onChange, label = 'What is it about?' }) {
  const endpoint = Object.hasOwn(activityTypes,recordType) ? '/api/'+(recordType==='email'?'email':activityTypes[recordType]) : null;
  const load = useLoad(
    () => (endpoint ? api.get(endpoint, { limit: 200 }) : Promise.resolve([])),
    `attach-records:${recordType || 'none'}`,
  );
  const rows = Array.isArray(load.data) ? load.data : [];
  const [search, setSearch] = useState('');
  const selected = recordIds || [];
  const pick = (ids) => onChange({ recordType, recordId: ids[0] || null, recordIds: ids });
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <Select
        label={label}
        value={recordType || ''}
        onChange={(nextType) => onChange({ recordType: nextType || null, recordId: null })}
        options={ATTACH_RECORD_TYPES}
      />
      {recordType && recordIds ? (
        <div className="space-y-2">
          <TextInput label={`Records (${selected.length} selected)`} placeholder="Find records" value={search} onChange={setSearch} />
          <div className="max-h-48 overflow-y-auto">
            {rows.filter((r) => String(recordOptionLabel(recordType, r)).toLowerCase().includes(search.toLowerCase())).map((r) => (
              <label key={r.id} className="flex min-h-10 items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-brand" checked={selected.includes(r.id)}
                  onChange={(e) => pick(e.target.checked ? [...selected, r.id] : selected.filter((id) => id !== r.id))} />
                {recordOptionLabel(recordType, r)}
              </label>
            ))}
          </div>
          {selected.length > 0 && <TextButton onClick={() => pick([])}>Clear selection</TextButton>}
        </div>
      ) : recordType ? (
        <Select
          label="Record"
          value={recordId || ''}
          onChange={(nextId) => onChange({ recordType, recordId: nextId || null })}
          options={[
            { value: '', label: load.loading ? 'Loading…' : `Select ${recordType}…` },
            ...rows.map((r) => ({ value: r.id, label: recordOptionLabel(recordType, r) })),
          ]}
        />
      ) : (
        <div className="flex items-end pb-1 text-xs text-muted">
          Choose one to fill in its details and keep everything together.
        </div>
      )}
      <ErrorNotice error={load.error}/>
      <ActivityButton type={recordType} id={recordId} label="Review calls and activity"/>
    </div>
  );
}

// ================================================================= StartRunModal

export function StartRunModal({ recipeId: initialRecipeId, initialInputs = {}, record, recordType: propRecordType = null, defaultDryRun = false, rerun = false, onClose, onStarted }) {
  const resolvedInitialRecordType = propRecordType || initialInputs.recordType || null;
  const resolvedInitialRecordId = record?.id || initialInputs.recordId || null;
  const history = useLoad(() => record ? api.get('/api/runs', {
    recordType: resolvedInitialRecordType, recordId: record.id, limit: 5,
  }) : Promise.resolve([]), record?.id);
  const [building, setBuilding] = useState(false);
  const recipesLoad = useLoad(() => api.get('/api/recipes'), 'start-run-recipes');
  const contactsLoad = useLoad(() => api.get('/api/contacts', { limit: 200 }).catch(() => []), 'start-run-contacts');

  const recipes = useMemo(() => (recipesLoad.data || []).filter((r) => r.is_one_shot ? r.id===initialRecipeId : initialRecipeId || r.enabled), [recipesLoad.data, initialRecipeId]);
  const [selectedId, setSelectedId] = useState(initialRecipeId || '');
  useEffect(() => {
    if (initialRecipeId) setSelectedId(initialRecipeId);
    else if (!selectedId && recipes.length) {
      const firstEnabled = recipes.find((r) => r.enabled) || recipes[0];
      setSelectedId(firstEnabled.id);
    }
  }, [initialRecipeId, recipes, selectedId]);

  const recipe = useMemo(() => recipes.find((r) => r.id === selectedId) || null, [recipes, selectedId]);

  const needsProperties = recipe?.inputs?.some(f => f.type === 'property');
  const propsLoad = useLoad(() => needsProperties ? api.get('/api/properties', {sort:'name', limit:200}) : Promise.resolve([]), needsProperties);
  const [editingRecipient, setEditingRecipient] = useState(false);
  const [inputs, setInputs] = useState(() => ({ ...initialInputs }));
  const [limits, setLimits] = useState({});
  const [bulk, setBulk] = useState(false);
  const [attachRecord, setAttachRecord] = useState(() => ({
    recordType: resolvedInitialRecordType,
    recordId: resolvedInitialRecordId,
  }));
  const wantsSummary = isSequence(recipe) && recipe.inputs?.some(f=>f.key==='record_last_call');
  const callTarget = wantsSummary && attachRecord.recordId && attachRecord.recordType
    ? {type:attachRecord.recordType,id:attachRecord.recordId} : null;
  const lastCall = useLoad(()=>callTarget ? api.post('/api/agent/activity/last-call',callTarget) : Promise.resolve(null),JSON.stringify(callTarget));
  const [mockScenario, setMockScenario] = useState('booked');
  const [manualContact, setManualContact] = useState({ name: '', email: '', phone: '' });
  const [contactFilter, setContactFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!recipe) return;
    setEditingRecipient(false);
    if (!resolvedInitialRecordType && !resolvedInitialRecordId && recipe.attached_record_type) {
      setAttachRecord({
        recordType: recipe.attached_record_type,
        recordId: recipe.attached_record_id || null,
      });
    }
    const nextInputs = { ...initialInputs };
    const linked = contactsLoad.data?.find(c => c.id === initialInputs.contactId);
    const fields = sequenceFields(record || linked);
    if (wantsSummary) fields.record_last_call=lastCall.data?.summary || '';
    if (isSequence(recipe)) {
      nextInputs.name ||= initialInputs.contact_name || linked?.name || '';
      nextInputs.phone ||= linked?.phone || '';
      nextInputs.email ||= linked?.email || '';
    }
    for (const f of recipe.inputs || []) {
      if (nextInputs[f.key] === undefined) {
        if (isSequence(recipe)) nextInputs[f.key] = fields[f.key] || '';
        else if (initialInputs.recordType === 'property' && ['agentEmail','agentPhone','agentName'].includes(f.key))
          nextInputs[f.key] = linked?.[f.key.slice(5).toLowerCase()] || '';
        else if (f.type === 'contact' && linked) nextInputs[f.key] = { id:linked.id, name:linked.name, email:linked.email, phone:linked.phone };
        else if (f.type === 'property' && initialInputs.propertyId) nextInputs[f.key] = initialInputs.propertyId;
        else if (f.type === 'contacts') nextInputs[f.key] = [];
        else if (f.type === 'timeslots') nextInputs[f.key] = [{ label: 'Tomorrow 10:00–12:00' }];
        else nextInputs[f.key] = f.default ?? '';
      }
    }
    if (sequenceProblem(recipe, nextInputs)) setEditingRecipient(true);
    setInputs(nextInputs);
    const rl = recipe.limits || {};
    setLimits({
      maxSpendGBP: rl.maxSpendGBP ?? 0,
      mayCommit: Boolean(rl.mayCommit),
      maxCallsPerRun: rl.maxCallsPerRun ?? 5,
      maxCallMinutes: rl.maxCallMinutes ?? 8,
      expiresAfterDays: rl.expiresAfterDays ?? 14,
    });
  }, [recipe?.id, contactsLoad.loading]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(()=>{
    if (wantsSummary) setInputs(current=>({...current,record_last_call:lastCall.data?.summary || ''}));
  },[wantsSummary,lastCall.data,attachRecord.recordId,attachRecord.recordType]);
  // Whatever the attached record already holds is filled in, so only what it lacks is asked for (F-504).
  const attachedKey = selectedId && attachRecord.recordType && attachRecord.recordId ? `${selectedId}:${attachRecord.recordType}:${attachRecord.recordId}` : '';
  const prefill = useLoad(() => (attachedKey ? api.post(`/api/recipes/${encodeURIComponent(selectedId)}/prefill`, { record_type: attachRecord.recordType, record_id: attachRecord.recordId }) : Promise.resolve(null)), `prefill:${attachedKey}`);
  const filledIn = useRef({});
  const [changing, setChanging] = useState(false);
  useEffect(() => {
    if (!recipe || contactsLoad.loading || prefill.loading) return;
    const known = prefill.data?.inputs || {};
    setInputs((current) => {
      const next = { ...current };
      for (const [k, v] of Object.entries(filledIn.current)) if (next[k] === v) next[k] = '';
      const used = {};
      for (const [k, v] of Object.entries(known)) if (next[k] === undefined || next[k] === null || next[k] === '') { next[k] = v; used[k] = v; }
      filledIn.current = used;
      if (isSequence(recipe) && Object.keys(used).length && !sequenceProblem(recipe, next)) setEditingRecipient(false);
      return next;
    });
  }, [recipe?.id, contactsLoad.loading, prefill.loading, prefill.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const fromRecord = (recipe?.inputs || []).filter((f) => prefill.data?.inputs?.[f.key] !== undefined && String(inputs[f.key]) === String(prefill.data.inputs[f.key]));
  const contacts = contactsLoad.data || [];
  const properties = propsLoad.data || [];

  const tightenNum = (key, raw, fallback) => {
    const n = raw === '' ? '' : Number(raw);
    if (n === '') {
      setLimits((l) => ({ ...l, [key]: '' }));
      return;
    }
    const maxVal = recipe?.limits?.[key];
    const clamped = maxVal !== undefined && maxVal !== null ? Math.min(Number(maxVal), Math.max(0, n)) : Math.max(0, n);
    setLimits((l) => ({ ...l, [key]: Number.isFinite(clamped) ? clamped : fallback }));
  };

  const resolvedPropertyId = useMemo(() => {
    if (initialInputs.propertyId) return initialInputs.propertyId;
    if (attachRecord.recordType === 'property' && attachRecord.recordId) return attachRecord.recordId;
    const propInput = (recipe?.inputs || []).find((i) => i.type === 'property');
    if (propInput && inputs[propInput.key]) {
      const val = inputs[propInput.key];
      return typeof val === 'object' ? val.id : val;
    }
    return undefined;
  }, [initialInputs.propertyId, attachRecord, recipe, inputs]);

  const submit = async (dryRun) => {
    if (!recipe) return;
    setBusy(true);
    setError(null);
    try {
      const rl = recipe.limits || {};
      const tightenedLimits = {
        ...(limits.maxSpendGBP !== '' ? { maxSpendGBP: rl.maxSpendGBP !== undefined ? Math.min(rl.maxSpendGBP, Number(limits.maxSpendGBP)) : Number(limits.maxSpendGBP) } : {}),
        mayCommit: rl.mayCommit ? Boolean(limits.mayCommit) : false,
        ...(limits.maxCallsPerRun !== '' ? { maxCallsPerRun: rl.maxCallsPerRun !== undefined ? Math.min(rl.maxCallsPerRun, Number(limits.maxCallsPerRun)) : Number(limits.maxCallsPerRun) } : {}),
        ...(limits.maxCallMinutes !== '' ? { maxCallMinutes: rl.maxCallMinutes !== undefined ? Math.min(rl.maxCallMinutes, Number(limits.maxCallMinutes)) : Number(limits.maxCallMinutes) } : {}),
        ...(limits.expiresAfterDays !== '' ? { expiresAfterDays: rl.expiresAfterDays !== undefined ? Math.min(rl.expiresAfterDays, Number(limits.expiresAfterDays)) : Number(limits.expiresAfterDays) } : {}),
      };
      const path = dryRun ? `/api/recipes/${recipe.id}/dry-run` : `/api/recipes/${recipe.id}/runs`;
      const payload = {
        inputs,
        limits: tightenedLimits,
        ...(dryRun ? { mockScenario } : { dryRun: false, ...(rerun ? { rerun: true } : {}) }),
        ...(resolvedPropertyId ? { propertyId: resolvedPropertyId } : {}),
        ...(attachRecord.recordType && attachRecord.recordId
          ? { record_type: attachRecord.recordType, record_id: attachRecord.recordId }
          : {}),
      };
      const res = await api.post(path, payload);
      const createdRunId = res?.run?.id || res?.id;
      if (onStarted) {
        onStarted(res);
      } else if (createdRunId) {
        onClose();
        navigate(`/recipes/runs/${createdRunId}`);
      } else {
        onClose();
      }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const renderInputField = (f) => {
    const label = `${f.label || f.key}`;
    const val = inputs[f.key];
    const setVal = (v) => setInputs((prev) => ({ ...prev, [f.key]: v }));

    if (f.type === 'property') {
      return (
        <Select
          key={f.key}
          label={label}
          value={typeof val === 'object' ? val?.id || '' : val || ''}
          onChange={(v) => setVal(v)}
          options={[
            { value: '', label: 'Select a property…' },
            ...properties.map((p) => ({ value: p.id, label: [p.name, p.address, p.postcode].filter(Boolean).join(' · ') })),
          ]}
        />
      );
    }
    if (f.type === 'contact') {
      return (
        <Select
          key={f.key}
          label={label}
          value={typeof val === 'object' ? val?.id || '' : val || ''}
          onChange={(id) => {
            const c = contacts.find((x) => x.id === id);
            setVal(c ? { id: c.id, name: c.name, email: c.email, phone: c.phone } : id);
          }}
          options={[
            { value: '', label: 'Select a contact…' },
            ...contacts.map((c) => ({
              value: c.id,
              label: `${c.name}${c.trade || c.kind ? ` (${c.trade || c.kind})` : ''}${c.do_not_call ? ' [Do not call]' : ''}`,
            })),
          ]}
        />
      );
    }
    if (f.type === 'contacts') {
      const selectedList = Array.isArray(val) ? val : [];
      const selectedIds = new Set(selectedList.map((x) => (typeof x === 'object' ? x.id || x.email || x.phone : x)));
      const term = contactFilter.trim().toLowerCase();
      const filtered = contacts.filter((c) => !term || [c.name, c.company, c.kind, c.email, c.phone].some((x) => String(x || '').toLowerCase().includes(term)));
      const toggleContact = (c) => {
        if (selectedIds.has(c.id)) {
          setVal(selectedList.filter((x) => (typeof x === 'object' ? x.id : x) !== c.id));
        } else {
          setVal([...selectedList, { id: c.id, name: c.name, email: c.email, phone: c.phone, do_not_call: c.do_not_call }]);
        }
      };
      const addManual = () => {
        if (!manualContact.name.trim() && !manualContact.email.trim() && !manualContact.phone.trim()) return;
        const entry = {
          id: `manual_${Date.now()}`,
          name: manualContact.name.trim() || manualContact.email.trim() || manualContact.phone.trim(),
          email: manualContact.email.trim(),
          phone: manualContact.phone.trim(),
        };
        setVal([...selectedList, entry]);
        setManualContact({ name: '', email: '', phone: '' });
      };
      return (
        <div key={f.key} className="space-y-2 rounded-lg border border-line bg-paper/40 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">{label} ({selectedList.length} selected)</span>
            <Input
              type="search"
              placeholder="Filter contacts…"
              value={contactFilter}
              onChange={(e) => setContactFilter(e.target.value)}
            />
          </div>
          <div className="panel-inset max-h-36 space-y-1 overflow-y-auto p-2">
            {filtered.length === 0 ? (
              <p className="text-xs text-muted">No saved contacts match.</p>
            ) : (
              filtered.map((c) => (
                <label key={c.id} className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-paper">
                  <span className="flex items-center gap-2 min-w-0">
                    <input type="checkbox" checked={selectedIds.has(c.id)} onChange={() => toggleContact(c)} className="accent-brand" />
                    <span className="truncate font-medium text-ink">{c.name}</span>
                    <span className="truncate text-muted">{[c.kind, c.email || c.phone].filter(Boolean).join(' · ')}</span>
                  </span>
                  {c.do_not_call && <Tag tone="danger">Do not call</Tag>}
                </label>
              ))
            )}
          </div>
          {selectedList.some((x) => String(x?.id || '').startsWith('manual_')) && (
            <div className="flex flex-wrap gap-1">
              {selectedList.filter((x) => String(x?.id || '').startsWith('manual_')).map((m) => (
                <Tag key={m.id} tone="accent">
                  {m.name}
                  <IconButton icon="close" label={`Remove ${m.name}`} onClick={() => setVal(selectedList.filter((x) => x.id !== m.id))} />
                </Tag>
              ))}
            </div>
          )}
          <div className="grid gap-1.5 sm:grid-cols-4">
            <Input placeholder="Name" value={manualContact.name} onChange={(e) => setManualContact({ ...manualContact, name: e.target.value })}  />
            <Input placeholder="Email" value={manualContact.email} onChange={(e) => setManualContact({ ...manualContact, email: e.target.value })}  />
            <Input placeholder="Phone" value={manualContact.phone} onChange={(e) => setManualContact({ ...manualContact, phone: e.target.value })}  />
            <Button onClick={addManual}>Add contact</Button>
          </div>
        </div>
      );
    }
    if (f.type === 'timeslots') {
      const slots = Array.isArray(val) ? val : [];
      return (
        <div key={f.key} className="space-y-2 rounded-lg border border-line bg-paper/40 p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted">{label}</span>
            <Button onClick={() => setVal([...slots, { label: '' }])}>Add slot</Button>
          </div>
          {slots.map((s, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <Input
                value={typeof s === 'string' ? s : s.label ?? ''}
                placeholder="e.g. Tue 23 Dec, 10:00–12:00"
                onChange={(e) => {
                  const next = [...slots];
                  next[idx] = { ...(typeof s === 'object' ? s : {}), label: e.target.value };
                  setVal(next);
                }}
                className="flex-1"
              />
              <Button onClick={() => setVal(slots.filter((_, j) => j !== idx))}>Remove</Button>
            </div>
          ))}
        </div>
      );
    }
    const htmlType = f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'url' ? 'url' : 'text';
    return (
      <TextInput
        key={f.key}
        label={label}
        type={htmlType}
        value={val ?? ''}
        onChange={(v) => setVal(f.type === 'number' && v !== '' ? Number(v) : v)}
      />
    );
  };

  if (building) return <SequenceBuilder record={record} recordType={resolvedInitialRecordType} onClose={() => setBuilding(false)} onSaved={saved => {
    recipesLoad.setData(list => [...(list || []),saved]);
    setSelectedId(saved.id);
    setBuilding(false);
  }}/>;
  const simple = isSequence(recipe);
  const problem = sequenceProblem(recipe, inputs);
  const missing = simple ? [] : (recipe?.inputs || []).filter((f) => f.required && (inputs[f.key] == null || inputs[f.key] === '' || inputs[f.key].length === 0)).map((f) => thingIn(f.label || f.key));
  const blocked = !recipe || !!problem || contactsLoad.loading;
  const notOn = Boolean(recipe?.marketplace_source && !recipe.enabled);
  const runLabel = rerun ? 'Run again' : 'Run';
  const showFields = !simple || editingRecipient || !!problem;
  const preview = value => String(value || '').replace(/\{\{inputs\.([\w-]+)\}\}/g, (_,key) => inputs[key] || '['+key+']');
  const firstTwo = (recipe?.steps || []).slice(0, 2);

  return (
    <FormModal
      title={record ? 'Add recipe · ' + (record.name || record.subject || record.address || initialInputs.recordType) : recipe?.name || 'Run a recipe'}
      onClose={onClose} enter={false} save={() => submit(defaultDryRun)} busy={busy} busyLabel="Starting…"
      saveLabel={defaultDryRun ? 'Test it' : runLabel} disabled={blocked || (!defaultDryRun && notOn)} needs={blocked ? [] : missing}
      more={<Button onClick={() => submit(!defaultDryRun)} disabled={busy || blocked || missing.length > 0 || (defaultDryRun && notOn)}>{defaultDryRun ? runLabel : 'Test it'}</Button>}
      error={error || recipesLoad.error || propsLoad.error || history.error || lastCall.error}
    >
        {(record || recipe?.is_one_shot) && <ActivityButton type={attachRecord.recordType} id={attachRecord.recordId} label="Review calls and activity"/>}
        {record && <Button onClick={() => setBuilding(true)} disabled={recipesLoad.loading}>New recipe</Button>}
        {!initialRecipeId && recipes.length > 0 && (
          <Select
            label="Recipe"
            value={selectedId}
            onChange={setSelectedId}
            options={recipes.map((r) => ({ value: r.id, label: `${r.name}${!r.enabled ? ' (turned off)' : ''}` }))}
          />
        )}
        {!record && recipe && !recipe.is_one_shot && (
          <>
          {!defaultDryRun && <TextButton onClick={() => setBulk(true)}>Enrol multiple records</TextButton>}
          {bulk && <EnrolRecords recipe={recipe} recordType={attachRecord.recordType} onClose={() => setBulk(false)} onDone={onClose} />}
          <RecordAttachmentField recordType={attachRecord.recordType} recordId={attachRecord.recordId} onChange={setAttachRecord} label="What is it about?" />
          </>
        )}
        {recipesLoad.loading && !recipe ? (
          <Loading />
        ) : !recipe ? (
          <Notice>No recipes found.</Notice>
        ) : (
          <>
            {simple && !showFields && <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="break-all text-sm">{inputs.name || inputs.email || inputs.phone}</strong>
              <Button onClick={() => setEditingRecipient(true)}>Change</Button>
            </div>}
            {simple && showFields && <Select label={initialInputs.recordType === 'email' ? 'Who gets it · email sender' : 'Who gets it?'}
              value={inputs.contactId || ''} options={[{value:'', label:'Enter details below'}, ...contacts.map(c => ({value:c.id,label:c.name}))]}
              onChange={id => {
                const c = contacts.find(c => c.id === id);
                const fields = sequenceFields(c);
                setInputs(prev => {
                  const next = {...prev, contactId:id, name:c?.name || '', phone:c?.phone || '', email:c?.email || ''};
                  if (!record) for (const f of recipe.inputs) if (/^(custom|record)_/.test(f.key)) next[f.key] = fields[f.key] || '';
                  return next;
                });
              }}/>}
            {showFields && (recipe.inputs || []).length > 0 && (
              <div className="space-y-3">
                {simple && <Heading size="label">Who it goes to</Heading>}
                {!simple && !changing && fromRecord.length > 0 && (
                  <div className="panel-inset flex items-start justify-between gap-3 p-3">
                    <div className="min-w-0 text-sm">
                      <div className="text-xs font-medium text-muted">From the {String(attachRecord.recordType || 'record').replaceAll(/[-_]/g, ' ')}</div>
                      <dl>{fromRecord.map((f) => <div key={f.key} className="flex flex-wrap gap-x-1.5"><dt className="text-muted">{f.label || f.key}:</dt><dd className="min-w-0 break-all">{String(inputs[f.key])}</dd></div>)}</dl>
                    </div>
                    <TextButton onClick={() => setChanging(true)}>Change</TextButton>
                  </div>
                )}
                <div className="space-y-3">
                  {recipe.inputs.filter((f) => simple || changing || !fromRecord.includes(f)).map(renderInputField)}
                </div>
              </div>
            )}

            {simple && <>
              {problem && <Notice>{problem}</Notice>}
              <ol>{recipe.steps.filter(s => s.type !== 'approval.ask').map(({id,type,config}) =>
                <TimelineStep key={id} type={type}>
                  <div className="break-words px-3 py-2">
                    <strong>{type === 'wait.event' ? 'Stop on reply within '+(config.timeoutDays || config.timeout || '2')+' day(s)' : type === 'wait.duration' ? summariseStep({type,config}, recipe.steps) : (type === 'call.place' ? 'Call ' : 'Email ') + preview(config.to)}</strong>
                    {config.subject && <p className="my-1 font-medium text-brand">{preview(config.subject)}</p>}
                    <div className="whitespace-pre-wrap text-muted">{preview(config.brief || config.body || '')}</div>
                  </div>
                </TimelineStep>)}</ol>
              <Notice>You check each call and email before it goes. Test it sends nothing.</Notice>
            </>}
            <SafetySummary recipe={recipe} local={validateRecipeLocally(recipe)} limits={{ ...recipe.limits, ...limits }} />
            <Rows>
            {history.data?.length > 0 && <More name="recipe-history" label="What has run here before" hint={String(history.data.length)}>
              {history.data.map(run => <a key={run.id} className="block text-sm text-ink underline decoration-edge underline-offset-2" href={'#/recipes/runs/'+run.id}>
                {run.recipe_name} · {run.dry_run ? 'Test · ' : ''}{runState(run.status).label}
              </a>)}
            </More>}
            <More name="recipe-limits" label="Limits and test settings">
              <Heading size="label" info="You can lower them here, not raise them.">Limits for this run</Heading>
              <div className="grid gap-3 sm:grid-cols-2">
                <TextInput
                  label="Most to spend (£)"
                  type="number"
                  min="0"
                  hint={recipe.limits?.maxSpendGBP !== undefined ? `Recipe’s limit: £${recipe.limits.maxSpendGBP}` : undefined}
                  value={limits.maxSpendGBP ?? ''}
                  onChange={(v) => tightenNum('maxSpendGBP', v, 0)}
                />
                <TextInput
                  label="Most calls"
                  type="number"
                  min="0"
                  hint={recipe.limits?.maxCallsPerRun !== undefined ? `Recipe’s limit: ${recipe.limits.maxCallsPerRun}` : undefined}
                  value={limits.maxCallsPerRun ?? ''}
                  onChange={(v) => tightenNum('maxCallsPerRun', v, 5)}
                />
                <TextInput
                  label="Longest call (minutes)"
                  type="number"
                  min="1"
                  hint={recipe.limits?.maxCallMinutes !== undefined ? `Recipe’s limit: ${recipe.limits.maxCallMinutes}m` : undefined}
                  value={limits.maxCallMinutes ?? ''}
                  onChange={(v) => tightenNum('maxCallMinutes', v, 8)}
                />
                <TextInput
                  label="Stop after (days)"
                  type="number"
                  min="1"
                  hint={recipe.limits?.expiresAfterDays !== undefined ? `Recipe’s limit: ${recipe.limits.expiresAfterDays}d` : undefined}
                  value={limits.expiresAfterDays ?? ''}
                  onChange={(v) => tightenNum('expiresAfterDays', v, 14)}
                />
              </div>
              <div className="pt-1">
                <Toggle
                  label="Can book or accept a price, once you say yes"
                  hint={recipe.limits?.mayCommit ? 'Turn off so this run can’t agree to anything' : 'Turned off in the recipe’s limits'}
                  checked={Boolean(recipe.limits?.mayCommit && limits.mayCommit)}
                  onChange={(v) => {
                    if (!recipe.limits?.mayCommit) return;
                    setLimits((l) => ({ ...l, mayCommit: v }));
                  }}
                />
              </div>

            {!simple && firstTwo.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-muted">What happens first</div>
                <ol className="space-y-1.5">
                  {firstTwo.map((s, idx) => {
                    const meta = stepMeta(s.type);
                    const theme = stepTheme(s.type);
                    return (
                      <li key={s.id || idx} className="panel flex items-start gap-2.5 px-3 py-2 text-xs">
                        <span className={cx('mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg', theme.iconBox)}>{meta.icon}</span>
                        <div className="min-w-0">
                          <div className="font-semibold text-ink">{idx + 1}. {s.name || s.label || meta.label}</div>
                          <div className="text-muted">{summariseStep(s, recipe.steps, { inputs: recipe.inputs || [], recordType: recipe.attached_record_type })}</div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}

              <Select
                label="In a test, pretend that"
                info="A test sends nothing and makes up the replies, so you can see what would happen."
                value={mockScenario}
                onChange={setMockScenario}
                options={MOCK_SCENARIOS}
              />
            </More>
            </Rows>
          </>
        )}
    </FormModal>
  );
}

export default StartRunModal;
