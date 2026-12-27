// Shared HubSpot-style modals for Custom Dashboards:
// - DashboardFormModal: create or rename/edit a custom dashboard
// - AddToDashboardModal: assign a report to one or more custom dashboards (+ quick-create)
// - AddReportsToDashboardModal: pick saved reports to display on a custom dashboard
import { useEffect, useMemo, useState } from 'react';
import { Button, Modal, Tag, TextInput, cx, TextButton, Input } from '../../components/ui.jsx';
import { stored } from '../../lib/format.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { navigate } from '../../router.js';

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

  const submit = async (e) => {
    e?.preventDefault();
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

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEdit ? 'Edit dashboard' : 'New dashboard'}
      footer={(
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={saving || !name.trim()}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </>
      )}
    >
      <form onSubmit={submit} className="space-y-3">
        <ErrorNotice error={error} />
        <TextInput
          label="Name"
          value={name}
          onChange={setName}
          placeholder="e.g. Acquisitions & Pipeline"
          autoFocus
        />
        <TextInput
          label="Description (optional)"
          value={description}
          onChange={setDescription}
          placeholder="What this dashboard tracks"
        />
        {!isEdit && <label className="flex items-start gap-2.5 rounded-lg border border-line bg-paper/50 p-3 text-xs text-ink">
          <input
            type="checkbox"
            checked={starter}
            onChange={(e) => setStarter(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-brand"
          />
          <span>
            <span className="block font-semibold">Start with four reports</span>
            <span className="text-muted">Rent roll, deals by stage, loan balance by lender and late tasks.</span>
          </span>
        </label>}
        <label className="flex items-start gap-2.5 rounded-lg border border-line bg-paper/50 p-3 text-xs text-ink">
          <input
            type="checkbox"
            checked={isDefault}
            onChange={(e) => setIsDefault(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-brand"
          />
          <span>
            <span className="block font-semibold">Set as default dashboard</span>
            <span className="text-muted">Dashboards opens on this one.</span>
          </span>
        </label>
      </form>
    </Modal>
  );
}

export function AddToDashboardModal({
  open,
  report = null,
  selectedIds = [],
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
      const updated = await api.patch(`/api/report-builder/reports/${encodeURIComponent(report.id)}`, {
        dashboard_ids: checked,
      });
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

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={report?.name ? `Dashboards for "${report.name}"` : 'Add to dashboard'}
      footer={(
        <>
          {firstChecked && isSaved && (
            <TextButton
              onClick={() => {
                onClose?.();
                navigate(`/dashboards/${encodeURIComponent(firstChecked)}`);
              }} className="mr-auto"
            >
              Open dashboard
            </TextButton>
          )}
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </>
      )}
    >
      <div className="space-y-3">
        <ErrorNotice error={error} />

        {dashboards.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line bg-paper/40 p-3 text-xs text-muted">
            No dashboards of your own yet. Name one below.
          </div>
        ) : (
          <div className="max-h-64 space-y-1.5 overflow-y-auto pr-0.5">
            {dashboards.map((d) => {
              const isOn = checked.includes(d.id);
              return (
                <label
                  key={d.id}
                  className={cx(
                    'flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm transition',
                    isOn ? 'border-brand/50 bg-brand-soft/50 text-ink' : 'border-line bg-surface hover:border-brand/30',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={isOn}
                      onChange={() => toggle(d.id)}
                      className="h-4 w-4 shrink-0 accent-brand"
                    />
                    <span className="truncate font-medium">{d.name}</span>
                    {d.is_default && <Tag tone="accent">Default</Tag>}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted">
                    {d.report_count ?? 0} {d.report_count === 1 ? 'report' : 'reports'}
                  </span>
                </label>
              );
            })}
          </div>
        )}

        <div className="border-t border-line pt-3">
          <div className="mb-1.5 text-2xs font-semibold uppercase tracking-wide text-muted">
            New dashboard
          </div>
          <div className="flex items-center gap-2">
            <Input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  quickCreate();
                }
              }}
              placeholder="New dashboard name…"
              aria-label="New dashboard name"
              className="min-w-0 flex-1"
            />
            <Button
              size="sm"
              variant="primary"
              onClick={quickCreate}
              disabled={creating || !newName.trim()}
            >
              {creating ? 'Creating…' : 'Create & select'}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

export function AddReportsToDashboardModal({ open, dashboard, onClose, onSaved }) {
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
    return (reportsLoad.data || []).filter((r) => {
      if (!q) return true;
      return `${r.name} ${r.description || ''} ${r.object_type}`.toLowerCase().includes(q);
    });
  }, [reportsLoad.data, search]);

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

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title={dashboard?.name ? `Add reports to "${dashboard.name}"` : 'Add reports'}
      footer={(
        <>
          {dashboard?.id && (
            <Button
              className="mr-auto"
              onClick={() => {
                onClose?.();
                navigate(`/reports/new?dashboard=${encodeURIComponent(dashboard.id)}`);
              }}
            >
              New report
            </Button>
          )}
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={saving || reportsLoad.loading}>
            {saving ? 'Saving…' : `Save (${checked.length})`}
          </Button>
        </>
      )}
    >
      <div className="space-y-3">
        <ErrorNotice error={error || reportsLoad.error} />
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search saved reports…"
          aria-label="Search saved reports"
          className="w-full"
        />

        {reportsLoad.loading ? (
          <Loading />
        ) : filtered.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line bg-paper/40 p-4 text-center text-xs text-muted">
            {(reportsLoad.data || []).length === 0
              ? 'No saved reports yet. Press New report to make one.'
              : 'No reports match your search.'}
          </div>
        ) : (
          <div className="max-h-80 space-y-1.5 overflow-y-auto pr-0.5">
            {filtered.map((r) => {
              const isOn = checked.includes(r.id);
              return (
                <label
                  key={r.id}
                  className={cx(
                    'flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2.5 transition',
                    isOn ? 'border-brand/50 bg-brand-soft/50' : 'border-line bg-surface hover:border-brand/30',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={isOn}
                      onChange={() => toggle(r.id)}
                      className="h-4 w-4 shrink-0 accent-brand"
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-ink">{r.name}</span>
                      {r.description && <span className="block truncate text-xs text-muted">{r.description}</span>}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <Tag tone="neutral">{stored(r.object_type)}</Tag>
                    <Tag tone="info">{stored(r.config?.chartType || 'bar')}</Tag>
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
