// Version history panel for a recipe: browse saved versions, diff any two, and restore as a new version.
import { useState } from 'react';
import { Button, Card, Heading, Notice, Select, Tag } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ErrorNotice, Loading } from '../components.jsx';
import { showToast } from '../toast.js';

const fmt = (ts) => (ts ? new Date(ts).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '');

export default function RecipeVersionsPanel({ recipeId, currentVersion, onRestored }) {
  const list = useLoad(() => api.get(`/api/recipes/${encodeURIComponent(recipeId)}/versions`), `recipe-versions:${recipeId}:${currentVersion}`);
  const versions = list.data?.versions || [];
  const [fromVer, setFromVer] = useState('');
  const [toVer, setToVer] = useState('');
  const [diff, setDiff] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const options = versions.map((v) => ({ value: String(v.version), label: `v${v.version} · ${v.name || 'Untitled'} (${v.step_count} steps)` }));

  const compare = async () => {
    const a = fromVer || String(versions[1]?.version || '');
    const b = toVer || String(versions[0]?.version || '');
    if (!a || !b) return;
    setBusy(true);
    setError(null);
    try {
      setDiff(await api.get(`/api/recipes/${encodeURIComponent(recipeId)}/versions/diff`, { from: a, to: b }));
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  const restore = async (version) => {
    if (!(await confirmDialog({
      title: `Restore version v${version}?`,
      message: `This saves v${version} as a new version so you never lose later history.`,
      confirmLabel: 'Restore',
      danger: false,
    }))) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.post(`/api/recipes/${encodeURIComponent(recipeId)}/versions/${version}/restore`, {});
      showToast(`Restored v${version} as v${updated.version}.`, { tone: 'success' });
      onRestored?.(updated);
      list.reload();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  if (list.loading && !list.data) return <Loading />;

  return (
    <Card title="Version history" subtitle="Compare any two versions or restore an older one as a new version">
      <div className="space-y-3">
        <ErrorNotice error={error || list.error} onRetry={list.reload} />
        {versions.length >= 2 && (
          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-line bg-paper/50 p-2.5">
            <Select label="From" className="min-w-[12rem] flex-1" value={fromVer || String(versions[1]?.version || '')} onChange={setFromVer} options={options} />
            <Select label="To" className="min-w-[12rem] flex-1" value={toVer || String(versions[0]?.version || '')} onChange={setToVer} options={options} />
            <Button size="sm" variant="primary" disabled={busy} onClick={compare}>Compare</Button>
          </div>
        )}
        {diff && (
          <div className="space-y-2 rounded-lg border border-brand/30 bg-brand-soft/30 p-3 text-sm">
            <Heading size="label">Diff: v{diff.from} → v{diff.to}</Heading>
            {diff.metaChanges.length === 0 && diff.added.length === 0 && diff.removed.length === 0 && diff.modified.length === 0 ? (
              <p className="text-xs text-muted">No differences between these versions.</p>
            ) : (
              <ul className="space-y-1 text-xs">
                {diff.metaChanges.map((m) => (
                  <li key={m.field}><Tag tone="info">{m.field}</Tag> changed</li>
                ))}
                {diff.added.map((s) => (
                  <li key={`add-${s.id}`}><Tag tone="success">Added</Tag> {s.name} ({s.type})</li>
                ))}
                {diff.removed.map((s) => (
                  <li key={`rem-${s.id}`}><Tag tone="danger">Removed</Tag> {s.name} ({s.type})</li>
                ))}
                {diff.modified.map((s) => (
                  <li key={`mod-${s.id}`}><Tag tone="warning">Changed</Tag> {s.name} · {s.fields.join(', ')}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        <ul className="divide-y divide-line">
          {versions.map((v) => (
            <li key={v.version} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-ink">v{v.version}</span>
                  {v.version === currentVersion && <Tag tone="accent">Current</Tag>}
                  <Tag tone={v.enabled ? 'success' : 'neutral'}>{v.enabled ? 'Active' : 'Off'}</Tag>
                  <span className="truncate text-muted">{v.step_count} step{v.step_count === 1 ? '' : 's'}</span>
                </div>
                <div className="text-xs text-muted">{fmt(v.created_at)}</div>
              </div>
              {v.version !== currentVersion && (
                <Button size="sm" disabled={busy} onClick={() => restore(v.version)}>Restore</Button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}
