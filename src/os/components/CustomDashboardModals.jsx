// Shared HubSpot-style modals for Custom Dashboards:
// - DashboardFormModal: create or rename/edit a custom dashboard
// - AddToDashboardModal: assign a report to one or more custom dashboards (+ quick-create)
// - AddReportsToDashboardModal: pick reports, yours or the app's own, to display on a custom dashboard
import { useEffect, useMemo, useState } from 'react';
import { Button, TextInput, Input, Toggle } from '../../components/ui.jsx';
import { stored } from '../../lib/format.js';
import { api, useLoad } from '../api.js';
import { Loading } from '../components.jsx';
import { navigate } from '../../router.js';
import { READY_MADE } from '../../lib/reportLibrary.js';
import { useSession } from '../session.jsx';
import FormModal from './FormModal.jsx';

export function DashboardFormModal({ open, dashboard = null, onClose, onSaved }) {
  const isEdit = Boolean(dashboard?.id);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [starter, setStarter] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open) return;
    setName(dashboard?.name || '');
    setDescription(dashboard?.description || '');
    setIsDefault(Boolean(dashboard?.is_default));
    setStarter(true);
    setError(null);
  }, [open, dashboard]);

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError(new Error('Give your dashboard a name.'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name: trimmed,
        description: description.trim() || null,
        is_default: isDefault,
      };
      const saved = isEdit
        ? await api.patch(`/api/report-builder/dashboards/${encodeURIComponent(dashboard.id)}`, payload)
        : await api.post('/api/report-builder/dashboards', { ...payload, starter });
      onSaved?.(saved);
      onClose?.();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  return open ? (
    <FormModal title={isEdit ? 'Edit dashboard' : 'New dashboard'} onClose={onClose} save={submit} busy={saving} error={error} needs={!name.trim() && 'a name'}>
      <TextInput label="Name" value={name} onChange={setName} placeholder="Purchases" autoFocus />
      <TextInput label="Description" value={description} onChange={setDescription} placeholder="What this dashboard tracks" />
      {!isEdit && <Toggle label="Start with four reports" info="Rent roll, deals by stage, loan balance by lender and late tasks" checked={starter} onChange={setStarter} />}
      <Toggle label="Open Dashboards on this one" checked={isDefault} onChange={setIsDefault} />
    </FormModal>
  ) : null;
}

/** A list to tick, one line each, with something small at the end. */
function TickList({ rows, checked, toggle, end }) {
  return (
    <ul className="max-h-80 divide-y divide-line overflow-y-auto">
      {rows.map((r) => (
        <li key={r.id}>
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 py-1.5 text-sm hover:bg-paper">
            <input type="checkbox" checked={checked.includes(r.id)} onChange={() => toggle(r.id)} className="h-4 w-4 shrink-0 accent-brand" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-ink">{r.name}</span>
              {r.description && <span className="block truncate text-xs text-muted">{r.description}</span>}
            </span>
            <span className="shrink-0 text-xs text-muted">{end(r)}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

const NONE = []; // one list, so the popup doesn't start again each time it is drawn

export function AddToDashboardModal({
  open,
  report = null,
  selectedIds = NONE,
  dashboards = [],
  onClose,
  onChangeIds,
  onDashboardsReload,
  onSaved,
  isSaved = true,
}) {
  const [checked, setChecked] = useState([]);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open) return;
    if (isSaved && report?.dashboards) {
      setChecked(report.dashboards.map((d) => d.id));
    } else {
      setChecked(selectedIds || []);
    }
    setNewName('');
    setError(null);
  }, [open, report, selectedIds, isSaved]);

  const toggle = (id) => {
    setChecked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const quickCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    setCreating(true);
    setError(null);
    try {
      const created = await api.post('/api/report-builder/dashboards', { name: trimmed });
      setNewName('');
      setChecked((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]));
      await onDashboardsReload?.();
    } catch (err) {
      setError(err);
    } finally {
      setCreating(false);
    }
  };

  const save = async () => {
    if (!isSaved || !report?.id) {
      onChangeIds?.(checked);
      onClose?.();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = report.ready_made
        ? await api.put('/api/report-builder/ready-made', { report_id: report.id, dashboard_ids: checked })
        : await api.patch(`/api/report-builder/reports/${encodeURIComponent(report.id)}`, { dashboard_ids: checked });
      onChangeIds?.(checked);
      onSaved?.(updated);
      await onDashboardsReload?.();
      onClose?.();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  const firstChecked = checked[0];
  if (!open) return null;
  return (
    <FormModal title={report?.name ? `Dashboards for “${report.name}”` : 'Add to dashboard'} onClose={onClose} save={save} busy={saving} error={error}
      left={firstChecked && isSaved && <Button onClick={() => { onClose?.(); navigate(`/dashboards/${encodeURIComponent(firstChecked)}`); }}>Open dashboard</Button>}>
      {dashboards.length === 0 ? <p className="text-sm text-muted">No dashboards of your own yet. Name one below.</p>
        : <TickList rows={dashboards.map(({ description, ...d }) => d)} checked={checked} toggle={toggle} end={(d) => `${d.is_default ? 'Opens first · ' : ''}${d.report_count ?? 0} ${d.report_count === 1 ? 'report' : 'reports'}`} />}
      <div data-saves-itself="" className="flex items-end gap-2">
        <TextInput className="min-w-0 flex-1" label="New dashboard" value={newName} onChange={setNewName}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); quickCreate(); } }} />
        <Button onClick={quickCreate} disabled={creating || !newName.trim()}>{creating ? 'Adding…' : 'Add'}</Button>
      </div>
    </FormModal>
  );
}

export function AddReportsToDashboardModal({ open, dashboard, onClose, onSaved }) {
  const session = useSession();
  const reportsLoad = useLoad(
    () => (open ? api.get('/api/report-builder/reports') : Promise.resolve([])),
    `add-rep-dash-${open ? 'open' : 'closed'}`,
  );
  const [search, setSearch] = useState('');
  const [checked, setChecked] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open) return;
    setChecked((dashboard?.reports || []).map((r) => r.id));
    setSearch('');
    setError(null);
  }, [open, dashboard]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const own = (reportsLoad.data || []).map((r) => ({ ...r, group: stored(r.object_type) }));
    // One owner's card is added from the report itself, so it is only here while it is on.
    const extra = (dashboard?.reports || []).filter((r) => r.ready_made && !READY_MADE.some((x) => x.id === r.id)).map((r) => ({ ...r, group: session.entityById[r.id.split('/')[2]]?.name || 'One owner' }));
    return [...own, ...(session.can('finance') ? [...extra, ...READY_MADE] : [])]
      .filter((r) => !q || `${r.name} ${r.description || ''} ${r.group}`.toLowerCase().includes(q));
  }, [reportsLoad.data, search, dashboard, session]);

  const toggle = (id) => {
    setChecked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const save = async () => {
    if (!dashboard?.id) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await api.patch(`/api/report-builder/dashboards/${encodeURIComponent(dashboard.id)}/layout`, {
        report_ids: checked,
      });
      onSaved?.(updated);
      onClose?.();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;
  return (
    <FormModal title={dashboard?.name ? `Reports on “${dashboard.name}”` : 'Add reports'} onClose={onClose} save={save} busy={saving} disabled={reportsLoad.loading} error={error || reportsLoad.error}
      left={dashboard?.id && <Button onClick={() => { onClose?.(); navigate(`/reports/new?dashboard=${encodeURIComponent(dashboard.id)}`); }}>New report</Button>}>
      <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search reports" aria-label="Search reports" className="w-full" />
      {reportsLoad.loading ? <Loading /> : filtered.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted">No reports match.</p>
      ) : <TickList rows={filtered} checked={checked} toggle={toggle} end={(r) => r.group} />}
      {checked.length > 0 && <p className="text-xs text-muted">{checked.length} chosen</p>}
    </FormModal>
  );
}
