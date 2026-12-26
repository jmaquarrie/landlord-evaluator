// HubSpot-style recipe governance controls inside RecipeSettingsModal:
// Folder, Goal & auto-unenrolment, Suppression lists, Blackout dates, Re-enrolment caps & Backfill.
import { useState } from 'react';
import { Button, Heading, Select, Tag, TextButton, TextInput, Toggle } from '../../components/ui.jsx';
import { ENROL_FIELDS, ENROL_OPERATORS, ENROL_RECORD_TYPES } from '../../lib/recipeEnrolment.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice } from '../components.jsx';
import { showToast } from '../toast.js';

const OPS = ENROL_OPERATORS.filter((o) => !o.changeOnly).map((o) => ({ value: o.key, label: o.label }));

export default function RecipeWorkflowSettings({ recipe, onChange }) {
  const trigger = recipe.trigger || { kind: 'manual' };
  const goal = trigger.goal || { enabled: false, match: 'all', conditions: [] };
  const limits = recipe.limits || {};
  const enrolment = trigger.enrolment || {};
  const [newBlackout, setNewBlackout] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const listsLoad = useLoad(() => api.get('/api/data-automation').catch(() => ({ rules: [] })), 'suppression-lists');
  const smartLists = (listsLoad.data?.rules || []).filter((r) => r.kind === 'list');
  const suppressionIds = Array.isArray(limits.suppressionListIds) ? limits.suppressionListIds : [];
  const blackoutDates = Array.isArray(limits.blackoutDates) ? limits.blackoutDates : [];

  const goalType = trigger.recordType || recipe.attached_record_type || 'contact';
  const goalFields = (ENROL_FIELDS[goalType] || ENROL_FIELDS.contact).map((f) => ({ value: f.key, label: f.label }));

  const patchGoal = (patch) => onChange((r) => ({
    ...r,
    trigger: { ...(r.trigger || { kind: 'manual' }), goal: { ...goal, ...patch } },
  }));
  const patchLimits = (patch) => onChange((r) => ({ ...r, limits: { ...(r.limits || {}), ...patch } }));
  const patchEnrolment = (patch) => onChange((r) => ({
    ...r,
    trigger: { ...(r.trigger || { kind: 'manual' }), enrolment: { ...(r.trigger?.enrolment || {}), ...patch } },
  }));

  const toggleSuppression = (id) => {
    const next = suppressionIds.includes(id)
      ? suppressionIds.filter((x) => x !== id)
      : [...suppressionIds, id];
    patchLimits({ suppressionListIds: next });
  };

  const addBlackout = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newBlackout) || blackoutDates.includes(newBlackout)) return;
    patchLimits({ blackoutDates: [...blackoutDates, newBlackout].sort() });
    setNewBlackout('');
  };

  const runBackfill = async () => {
    if (!recipe.id) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post(`/api/recipes/${encodeURIComponent(recipe.id)}/enrol-matching`, {});
      showToast(`Enrolled ${res.started || 0} matching record(s) (${res.excluded || 0} excluded).`, { tone: 'success' });
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 rounded-lg border border-line bg-paper/40 p-3 sm:grid-cols-3">
        <TextInput
          label="Folder"
          placeholder="e.g. Onboarding, Renewals"
          value={recipe.folder || ''}
          onChange={(folder) => onChange((r) => ({ ...r, folder }))}
        />
        <TextInput
          label="Max enrolments per record"
          type="number"
          min="0"
          placeholder="Unlimited"
          value={enrolment.maxEnrolments ?? ''}
          onChange={(v) => patchEnrolment({ maxEnrolments: v === '' ? undefined : Math.max(0, Number(v) || 0) })}
        />
        <TextInput
          label="Re-enrol cooldown (days)"
          type="number"
          min="0"
          placeholder="0"
          value={enrolment.cooldownDays ?? ''}
          onChange={(v) => patchEnrolment({ cooldownDays: v === '' ? undefined : Math.max(0, Number(v) || 0) })}
        />
      </div>

      {/* Goal & automatic unenrolment */}
      <div className="space-y-2.5 rounded-lg border border-line p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <Heading size="label">Goal & auto-unenrolment</Heading>
            <p className="text-2xs text-muted">Automatically remove active records from this recipe when the goal is achieved.</p>
          </div>
          <Toggle label="Enabled" checked={Boolean(goal.enabled)} onChange={(enabled) => patchGoal({ enabled })} />
        </div>
        {goal.enabled && (
          <div className="space-y-2">
            {(goal.conditions || []).map((c, idx) => (
              <div key={idx} className="grid items-end gap-2 rounded-lg border border-line bg-paper/40 p-2 sm:grid-cols-12">
                <Select className="sm:col-span-4" label="Field" value={c.field} options={goalFields} onChange={(field) => {
                  const next = [...(goal.conditions || [])];
                  next[idx] = { ...c, field };
                  patchGoal({ conditions: next });
                }} />
                <Select className="sm:col-span-3" label="Operator" value={c.op} options={OPS} onChange={(op) => {
                  const next = [...(goal.conditions || [])];
                  next[idx] = { ...c, op };
                  patchGoal({ conditions: next });
                }} />
                <TextInput className="sm:col-span-4" label="Value" value={c.value || ''} onChange={(value) => {
                  const next = [...(goal.conditions || [])];
                  next[idx] = { ...c, value };
                  patchGoal({ conditions: next });
                }} />
                <TextButton className="sm:col-span-1" onClick={() => patchGoal({ conditions: (goal.conditions || []).filter((_, i) => i !== idx) })}>Remove</TextButton>
              </div>
            ))}
            <Button size="sm" onClick={() => patchGoal({ conditions: [...(goal.conditions || []), { field: goalFields[0]?.value || 'stage', op: 'eq', value: '' }] })}>
              Add goal condition
            </Button>
          </div>
        )}
      </div>

      {/* Suppression lists */}
      <div className="space-y-2 rounded-lg border border-line p-3">
        <Heading size="label">Suppression lists</Heading>
        <p className="text-2xs text-muted">Records in any checked smart list will never be enrolled into this recipe.</p>
        {smartLists.length === 0 ? (
          <p className="text-xs text-muted">No smart lists created yet (create one under Contacts › Lists or Data automation).</p>
        ) : (
          <div className="grid gap-1.5 sm:grid-cols-2">
            {smartLists.map((list) => (
              <label key={list.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={suppressionIds.includes(list.id)} onChange={() => toggleSuppression(list.id)} />
                <span className="truncate">{list.name}</span>
                <Tag tone="neutral">{list.record_type || 'any'}</Tag>
              </label>
            ))}
          </div>
        )}
      </div>

      {/* Blackout dates */}
      <div className="space-y-2 rounded-lg border border-line p-3">
        <Heading size="label">Blackout dates</Heading>
        <p className="text-2xs text-muted">No live steps run on these dates; waiting steps shift to the next available day.</p>
        <div className="flex flex-wrap items-end gap-2">
          <TextInput type="date" label="Add date" value={newBlackout} onChange={setNewBlackout} />
          <Button size="sm" disabled={!newBlackout} onClick={addBlackout}>Add date</Button>
        </div>
        {blackoutDates.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {blackoutDates.map((d) => (
              <span key={d} className="inline-flex items-center gap-1 rounded-md border border-line bg-paper px-2 py-0.5 text-xs">
                {d}
                <TextButton onClick={() => patchLimits({ blackoutDates: blackoutDates.filter((x) => x !== d) })}>Remove</TextButton>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* One-click backfill */}
      {recipe.id && !recipe.is_one_shot && trigger.kind === 'event' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-paper/40 p-3">
          <div className="text-xs text-muted">
            Enrol all existing {ENROL_RECORD_TYPES.find((t) => t.key === trigger.recordType)?.label.toLowerCase() || 'matching'} records that currently satisfy the trigger rules (respects exclusions, caps, and suppression lists).
          </div>
          <Button size="sm" variant="primary" disabled={busy} onClick={runBackfill}>
            {busy ? 'Enrolling…' : 'Enrol existing matching'}
          </Button>
        </div>
      )}
      <ErrorNotice error={error} />
    </div>
  );
}
