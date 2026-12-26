// Contacts > Lists: smart contact lists with multi-criteria auto-population and
// enter/leave recipe triggers backed by /api/data-automation (F-550).
import { useState } from 'react';
import { Button, Card, Heading, Notice, Select, Tag, TextButton, TextInput } from '../../components/ui.jsx';
import { fieldsFor } from '../../lib/dataAutomation.js';
import { ENROL_OPERATORS, enrolOperator } from '../../lib/recipeEnrolment.js';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ErrorNotice, Loading, SectionEmpty } from '../components.jsx';
import { showToast } from '../toast.js';

const BASE = '/api/data-automation';
const OPS = ENROL_OPERATORS.filter((o) => !o.changeOnly).map((o) => ({ value: o.value, label: o.label }));
const emptyCond = (fields) => ({ field: fields[0]?.key || 'name', op: 'eq', value: '' });

const blankList = (fields) => ({
  name: '',
  kind: 'list',
  record_type: 'contact',
  spec: {
    match: 'all',
    conditions: [emptyCond(fields)],
    exclusions: [],
    enter: '',
    leave: '',
  },
});

const fmtTime = (value) => (value ? new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'Not yet checked');

function ListEditor({ value, fields, recipes, busy, onChange, onSave, onCancel }) {
  const spec = value.spec || {};
  const fieldOpts = fields.map((f) => ({ value: f.key, label: f.label }));
  const recipeOpts = [{ value: '', label: 'None' }, ...recipes.map((r) => ({ value: r.id, label: r.name }))];
  const patchSpec = (patch) => onChange({ ...value, spec: { ...spec, ...patch } });

  const renderRows = (key, title, addLabel) => {
    const rows = spec[key] || [];
    const updateRow = (idx, patch) => patchSpec({ [key]: rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)) });
    return (
      <div className="space-y-2">
        <Heading size="label">{title}</Heading>
        {rows.length === 0 && <p className="text-xs text-muted">None configured.</p>}
        {rows.map((row, idx) => (
          <div key={idx} className="panel-inset grid items-end gap-2 p-2.5 sm:grid-cols-12">
            <Select className="sm:col-span-4" label="Field" value={row.field} options={fieldOpts} onChange={(field) => updateRow(idx, { field })} />
            <Select className="sm:col-span-3" label="Comparison" value={row.op} options={OPS} onChange={(op) => updateRow(idx, { op })} />
            <div className="sm:col-span-4">
              {enrolOperator(row.op)?.needsValue && (
                <TextInput label="Value" value={row.value} onChange={(v) => updateRow(idx, { value: v })} />
              )}
            </div>
            <div className="sm:col-span-1 sm:text-right">
              <TextButton tone="danger" onClick={() => patchSpec({ [key]: rows.filter((_, i) => i !== idx) })}>Remove</TextButton>
            </div>
          </div>
        ))}
        <Button size="sm" onClick={() => patchSpec({ [key]: [...rows, emptyCond(fields)] })}>{addLabel}</Button>
      </div>
    );
  };

  return (
    <Card title={value.id ? 'Edit contact list' : 'New contact list'} subtitle="Automatically keeps matching contacts up to date">
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="List name" placeholder="e.g. Hot estate agents" value={value.name} onChange={(name) => onChange({ ...value, name })} />
          <Select
            label="Match criteria"
            value={spec.match || 'all'}
            options={[
              { value: 'all', label: 'All conditions must match' },
              { value: 'any', label: 'Any condition can match' },
            ]}
            onChange={(match) => patchSpec({ match })}
          />
        </div>
        {renderRows('conditions', 'Include contacts when', 'Add condition')}
        {renderRows('exclusions', 'Exclude contacts when', 'Add exclusion')}
        <div className="space-y-2 border-t border-line pt-3">
          <Heading size="label">Recipe triggers</Heading>
          <p className="text-xs text-muted">Choose recipes to run automatically when a contact joins or leaves this list during periodic checks.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="When contact enters list" value={spec.enter || ''} options={recipeOpts} onChange={(enter) => patchSpec({ enter })} />
            <Select label="When contact leaves list" value={spec.leave || ''} options={recipeOpts} onChange={(leave) => patchSpec({ leave })} />
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">
          <Button onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button variant="primary" disabled={busy || !value.name.trim()} onClick={onSave}>
            {busy ? 'Saving…' : value.id ? 'Save list' : 'Create list'}
          </Button>
        </div>
      </div>
    </Card>
  );
}

export default function ContactListsTab({ canWrite }) {
  const load = useLoad(() => api.get(BASE, { type: 'contact' }), 'contact-smart-lists');
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const data = load.data || {};
  const allRules = data.rules || [];
  const lists = allRules.filter((r) => r.kind === 'list' && r.record_type === 'contact');
  const fields = fieldsFor('contact', allRules);
  const recipes = (data.recipes || []).filter((r) => r.available !== false);
  const recipeName = (id) => recipes.find((r) => r.id === id)?.name || id;

  const act = async (fn, message) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      if (message) showToast(message, { tone: 'success' });
      await load.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!editing) return;
    await act(async () => {
      if (editing.id) {
        await api.put(`${BASE}/rules/${encodeURIComponent(editing.id)}`, editing);
      } else {
        await api.post(`${BASE}/rules`, editing);
      }
      setEditing(null);
    }, editing.id ? 'Contact list updated.' : 'Contact list created.');
  };

  const remove = async (item) => {
    if (!(await confirmDialog({ title: 'Delete contact list?', message: `Remove "${item.name}"? Contacts themselves are not deleted.`, confirmLabel: 'Delete', danger: true }))) return;
    await act(() => api.del(`${BASE}/rules/${encodeURIComponent(item.id)}`), 'Contact list deleted.');
  };

  const refreshNow = () => act(() => api.post(`${BASE}/refresh`, { type: 'contact' }), 'Contact lists refreshed.');

  if (load.loading && !load.data) return <Loading />;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">Smart lists update periodically and can trigger recipes when contacts enter or leave.</p>
        <div className="flex shrink-0 items-center gap-2">
          <Button size="sm" disabled={busy || load.loading} onClick={refreshNow}>Refresh lists</Button>
          {canWrite && !editing && (
            <Button size="sm" variant="primary" onClick={() => setEditing(blankList(fields))}>New list</Button>
          )}
        </div>
      </div>

      <ErrorNotice error={error || load.error} onRetry={load.reload} />

      {editing ? (
        <ListEditor
          value={editing}
          fields={fields}
          recipes={recipes}
          busy={busy}
          onChange={setEditing}
          onSave={save}
          onCancel={() => setEditing(null)}
        />
      ) : lists.length === 0 ? (
        <Card>
          <SectionEmpty
            title="No contact lists yet"
            body="Create a smart list with multiple criteria to automatically group contacts and trigger recipes on entry or exit."
          />
        </Card>
      ) : (
        <div className="space-y-2.5">
          {lists.map((list) => (
            <Card key={list.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Heading>{list.name}</Heading>
                    <Tag tone="accent" className="tabular-nums">{list.count ?? 0} contact{list.count === 1 ? '' : 's'}</Tag>
                  </div>
                  <p className="text-xs text-muted">
                    {(list.spec?.conditions || []).length} condition{(list.spec?.conditions || []).length === 1 ? '' : 's'}
                    {(list.spec?.exclusions || []).length ? ` · ${list.spec.exclusions.length} exclusion${list.spec.exclusions.length === 1 ? '' : 's'}` : ''}
                    {` · Last checked ${fmtTime(list.checked_at)}`}
                  </p>
                  {(list.spec?.enter || list.spec?.leave) && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5 text-xs">
                      {list.spec.enter && <Tag tone="success">Enter: {recipeName(list.spec.enter)}</Tag>}
                      {list.spec.leave && <Tag tone="warning">Leave: {recipeName(list.spec.leave)}</Tag>}
                    </div>
                  )}
                  {list.last_error && <Notice tone="danger">{list.last_error}</Notice>}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button size="sm" href={`#/recipes/data?view=records&type=contact&list=${encodeURIComponent(list.id)}`}>View matches</Button>
                  {canWrite && (
                    <>
                      <Button size="sm" onClick={() => setEditing({ ...list, spec: { ...blankList(fields).spec, ...list.spec } })}>Edit</Button>
                      <Button size="sm" variant="danger" onClick={() => remove(list)}>Delete</Button>
                    </>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
