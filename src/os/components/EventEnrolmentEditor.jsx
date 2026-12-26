// HubSpot-style event enrolment rule builder: inclusion criteria, exclusions, re-enrolment, and live preview.
import { useState } from 'react';
import { Button, Heading, IconButton, Notice, Segmented, Select, Tag, TextInput, Toggle } from '../../components/ui.jsx';
import { dealStages } from '../../lib/defaults.js';
import {
  ENROL_FIELDS,
  ENROL_OPERATORS,
  ENROL_RECORD_TYPES,
  enrolOperator,
  summariseEnrolment,
} from '../../lib/recipeEnrolment.js';
import { eventType } from '../../lib/recipeStarts.js';
import { api } from '../api.js';
import { ErrorNotice } from '../components.jsx';

const EMPTY_RULE = { field: '', op: 'eq', value: '' };

function RuleRow({ rule, fields, stages, onChange, onRemove, removeLabel }) {
  const fieldMeta = fields.find((f) => f.key === rule.field);
  const isChangeAllowed = true;
  const operators = ENROL_OPERATORS.filter((o) => {
    if (o.orderedOnly && !fieldMeta?.ordered) return false;
    if (o.changeOnly && !isChangeAllowed) return false;
    return true;
  });
  const opMeta = enrolOperator(rule.op || 'eq');
  const needsValue = opMeta?.needsValue !== false;
  const isListOp = ['in', 'not_in'].includes(rule.op);

  const stageOpts = fieldMeta?.key === 'stage' && fieldMeta?.ordered ? stages : fieldMeta?.options;
  const showSelect = needsValue && !isListOp && (fieldMeta?.type === 'boolean' || (stageOpts && stageOpts.length));

  const fieldOptions = [
    { value: '', label: 'Choose property' },
    ...fields.map((f) => ({ value: f.key, label: f.label })),
    ...(rule.field && !fieldMeta ? [{ value: rule.field, label: rule.field }] : []),
  ];

  return (
    <div className="grid gap-2 rounded-lg border border-line bg-surface p-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,170px)_minmax(0,1fr)_auto] sm:items-end">
      <Select
        label="Property"
        value={rule.field || ''}
        onChange={(field) => {
          const nextMeta = fields.find((f) => f.key === field);
          const keepOp = nextMeta?.ordered || rule.op !== 'progressed';
          onChange({ ...rule, field, op: keepOp ? (rule.op || 'eq') : 'eq', value: '' });
        }}
        options={fieldOptions}
      />
      <Select
        label="Condition"
        value={rule.op || 'eq'}
        onChange={(op) => onChange({ ...rule, op, ...(enrolOperator(op)?.needsValue === false ? { value: '' } : {}) })}
        options={operators.map((o) => ({ value: o.key, label: o.label }))}
      />
      {needsValue ? (
        showSelect ? (
          <Select
            label="Value"
            value={rule.value ?? ''}
            onChange={(value) => onChange({ ...rule, value })}
            options={fieldMeta?.type === 'boolean'
              ? [{ value: '', label: 'Choose' }, { value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]
              : [{ value: '', label: 'Choose' }, ...stageOpts.map((o) => ({ value: o, label: o.replace(/^./, (c) => c.toUpperCase()) }))]}
          />
        ) : (
          <TextInput
            label="Value"
            placeholder={isListOp ? 'Comma-separated values' : fieldMeta?.type === 'date' ? 'YYYY-MM-DD' : 'e.g. Joe'}
            value={rule.value ?? ''}
            onChange={(value) => onChange({ ...rule, value })}
          />
        )
      ) : (
        <div className="pb-2 text-xs text-muted">No value needed</div>
      )}
      <div className="flex justify-end pb-0.5">
        <IconButton icon="close" label={removeLabel} onClick={onRemove} />
      </div>
    </div>
  );
}

export function EventEnrolmentEditor({
  trigger,
  recipeId = null,
  settings = null,
  onChange,
  onEnrolled = null,
}) {
  const [preview, setPreview] = useState(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [enrolBusy, setEnrolBusy] = useState(false);
  const [error, setError] = useState(null);
  const [enrolledMsg, setEnrolledMsg] = useState('');

  const evt = eventType(trigger?.event);
  const effectiveRecordType = evt?.recordScoped
    ? (trigger.recordType || 'contact')
    : (evt?.record || trigger.recordType || '');
  const fields = ENROL_FIELDS[effectiveRecordType] || [];
  const stages = dealStages(settings);

  const enrolment = trigger?.enrolment || {
    match: 'all',
    conditions: [],
    exclusionMatch: 'any',
    exclusions: [],
    reEnrol: false,
    skipIfRunning: true,
  };
  const conditions = Array.isArray(enrolment.conditions) ? enrolment.conditions : [];
  const exclusions = Array.isArray(enrolment.exclusions) ? enrolment.exclusions : [];
  const summary = summariseEnrolment(enrolment);

  const patchEnrolment = (patch) => {
    setPreview(null);
    setEnrolledMsg('');
    onChange({
      ...trigger,
      enrolment: {
        match: enrolment.match || 'all',
        conditions,
        exclusionMatch: enrolment.exclusionMatch || 'any',
        exclusions,
        reEnrol: Boolean(enrolment.reEnrol),
        skipIfRunning: enrolment.skipIfRunning !== false,
        ...patch,
      },
    });
  };

  const updateList = (key, idx, next) => {
    const list = key === 'conditions' ? [...conditions] : [...exclusions];
    list[idx] = next;
    patchEnrolment({ [key]: list });
  };

  const removeFromList = (key, idx) => {
    const list = (key === 'conditions' ? conditions : exclusions).filter((_, i) => i !== idx);
    patchEnrolment({ [key]: list });
  };

  const runPreview = async () => {
    if (!effectiveRecordType) return;
    setPreviewBusy(true);
    setError(null);
    setEnrolledMsg('');
    try {
      const data = await api.post('/api/recipes/enrol-preview', {
        record_type: effectiveRecordType,
        enrolment,
        filter: trigger.filter || null,
        limit: 200,
      });
      setPreview(data);
    } catch (e) {
      setError(e);
    } finally {
      setPreviewBusy(false);
    }
  };

  const runEnrolMatching = async () => {
    if (!recipeId || !effectiveRecordType) return;
    setEnrolBusy(true);
    setError(null);
    setEnrolledMsg('');
    try {
      const res = await api.post(`/api/recipes/${encodeURIComponent(recipeId)}/enrol-matching`, {
        record_type: effectiveRecordType,
      });
      setEnrolledMsg(`Enrolled ${res.started || 0} matching record${res.started === 1 ? '' : 's'}${res.excluded ? ` (${res.excluded} excluded)` : ''}.`);
      onEnrolled?.(res);
    } catch (e) {
      setError(e);
    } finally {
      setEnrolBusy(false);
    }
  };

  const canPreview = Boolean(effectiveRecordType && ENROL_FIELDS[effectiveRecordType]);

  return (
    <div className="space-y-3 rounded-lg border border-line bg-paper/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Heading as="h4" size="section">Event enrolment rules</Heading>
          <p className="text-2xs text-muted">
            {summary || 'Optionally restrict which records automatically enrol, and exclude records that should never enter.'}
          </p>
        </div>
        {evt?.recordScoped && (
          <div className="w-full sm:w-48">
            <Select
              label="Record type"
              value={effectiveRecordType}
              onChange={(recordType) => {
                setPreview(null);
                onChange({
                  ...trigger,
                  recordType,
                  enrolment: {
                    ...enrolment,
                    conditions: [],
                    exclusions: [],
                  },
                });
              }}
              options={ENROL_RECORD_TYPES.map((t) => ({ value: t.key, label: t.label }))}
            />
          </div>
        )}
      </div>

      {!fields.length ? (
        <Notice>Property filters and exclusions are available for Contact, Company, Deal, Property, Project, Task, Tenancy, Viewing, and Compliance events.</Notice>
      ) : (
        <>
          {/* Inclusion criteria */}
          <div className="space-y-2 rounded-lg border border-line bg-surface/60 p-2.5">
            <div className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar">
              <span className="shrink-0 text-xs font-semibold text-ink">Enrol when</span>
              <Segmented
                value={enrolment.match || 'all'}
                onChange={(match) => patchEnrolment({ match })}
                options={[
                  { value: 'all', label: 'All match (AND)' },
                  { value: 'any', label: 'Any match (OR)' },
                ]}
              />
            </div>
            {conditions.length === 0 ? (
              <p className="text-2xs text-muted">Every qualifying event will enrol the record unless excluded below.</p>
            ) : (
              <div className="space-y-2">
                {conditions.map((cond, idx) => (
                  <RuleRow
                    key={`inc-${idx}`}
                    rule={cond}
                    fields={fields}
                    stages={stages}
                    removeLabel={`Remove condition ${idx + 1}`}
                    onChange={(next) => updateList('conditions', idx, next)}
                    onRemove={() => removeFromList('conditions', idx)}
                  />
                ))}
              </div>
            )}
            <div className="flex justify-start">
              <Button
                size="sm"
                onClick={() => patchEnrolment({ conditions: [...conditions, { ...EMPTY_RULE, field: fields[0]?.key || '' }] })}
              >
                Add condition
              </Button>
            </div>
          </div>

          {/* Exclusions */}
          <div className="space-y-2 rounded-lg border border-line bg-surface/60 p-2.5">
            <div className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar">
              <span className="shrink-0 text-xs font-semibold text-ink">Exclude when</span>
              <Segmented
                value={enrolment.exclusionMatch || 'any'}
                onChange={(exclusionMatch) => patchEnrolment({ exclusionMatch })}
                options={[
                  { value: 'any', label: 'Any match (OR)' },
                  { value: 'all', label: 'All match (AND)' },
                ]}
              />
            </div>
            {exclusions.length === 0 ? (
              <p className="text-2xs text-muted">No exclusions set. Add rules to block VIPs, Do Not Call contacts, or specific stages.</p>
            ) : (
              <div className="space-y-2">
                {exclusions.map((rule, idx) => (
                  <RuleRow
                    key={`exc-${idx}`}
                    rule={rule}
                    fields={fields}
                    stages={stages}
                    removeLabel={`Remove exclusion ${idx + 1}`}
                    onChange={(next) => updateList('exclusions', idx, next)}
                    onRemove={() => removeFromList('exclusions', idx)}
                  />
                ))}
              </div>
            )}
            <div className="flex justify-start">
              <Button
                size="sm"
                onClick={() => patchEnrolment({ exclusions: [...exclusions, { ...EMPTY_RULE, field: fields[0]?.key || '' }] })}
              >
                Add exclusion
              </Button>
            </div>
          </div>
        </>
      )}

      {/* Re-enrolment controls */}
      <div className="grid gap-2.5 rounded-lg border border-line bg-surface/60 p-2.5 sm:grid-cols-2">
        <Toggle
          label="Allow re-enrolment when it matches again"
          checked={Boolean(enrolment.reEnrol)}
          onChange={(reEnrol) => patchEnrolment({ reEnrol })}
        />
        <Toggle
          label="Skip if already running in this recipe"
          checked={enrolment.skipIfRunning !== false}
          onChange={(skipIfRunning) => patchEnrolment({ skipIfRunning })}
        />
      </div>

      {/* Preview & retroactive enrol actions */}
      {canPreview && (
        <div className="space-y-2">
          <div className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar">
            <Button size="sm" disabled={previewBusy} onClick={runPreview}>
              {previewBusy ? 'Checking…' : 'Preview matching records'}
            </Button>
            {recipeId && preview && preview.matched > 0 && (
              <Button size="sm" variant="primary" disabled={enrolBusy} onClick={runEnrolMatching}>
                {enrolBusy ? 'Enrolling…' : `Enrol ${Math.min(preview.matched, 100)} matching`}
              </Button>
            )}
          </div>
          <ErrorNotice error={error} />
          {enrolledMsg && <Notice>{enrolledMsg}</Notice>}
          {preview && (
            <div className="space-y-2 rounded-lg border border-line bg-surface p-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Tag tone="accent">{preview.matched} matched</Tag>
                <Tag tone={preview.excluded > 0 ? 'warn' : 'muted'}>{preview.excluded} excluded</Tag>
                <span className="text-muted">of {preview.total} checked{preview.truncated ? ' (first 200)' : ''}</span>
              </div>
              {preview.sample?.length > 0 && (
                <ul className="max-h-40 space-y-1 overflow-y-auto text-xs">
                  {preview.sample.map((row) => (
                    <li key={`${row.status}-${row.id}`} className="flex items-center justify-between gap-2 border-t border-line/60 pt-1">
                      <span className="min-w-0 truncate text-ink">{row.label}</span>
                      <Tag tone={row.status === 'matched' ? 'ok' : 'warn'}>
                        {row.status === 'matched' ? 'Match' : 'Excluded'}
                      </Tag>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
