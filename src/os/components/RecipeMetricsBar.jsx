// Compact workflow performance summary bar with transfer active runs action.
import { useState } from 'react';
import { Button, Card, Select, Stat } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice } from '../components.jsx';
import { showToast } from '../toast.js';

const fmtDur = (sec) => {
  if (sec == null) return '—';
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  if (sec < 86400) return `${(sec / 3600).toFixed(1)}h`;
  return `${(sec / 86400).toFixed(1)}d`;
};

export default function RecipeMetricsBar({ recipeId, metrics, onTransferred }) {
  const [transferring, setTransferring] = useState(false);
  const [targetId, setTargetId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const recipes = useLoad(() => (transferring ? api.get('/api/recipes', { limit: 200 }) : Promise.resolve([])), `transfer-targets-${transferring}`);
  if (!metrics) return null;
  const targets = (recipes.data || []).filter((r) => r.id !== recipeId && !r.is_one_shot && !r.is_example);

  const doTransfer = async () => {
    if (!targetId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post(`/api/recipes/${encodeURIComponent(recipeId)}/transfer`, { targetRecipeId: targetId });
      showToast(`Transferred ${res.transferred} record(s).`, { tone: 'success' });
      setTransferring(false);
      setTargetId('');
      onTransferred?.();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <Card title="Performance metrics" subtitle="Live runs excluding dry runs">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Total runs" value={String(metrics.total)} />
        <Stat label="Active now" value={String(metrics.active)} tone={metrics.active ? 'accent' : 'neutral'} />
        <Stat label="Completed" value={`${metrics.completionRatePct}%`} hint={`${metrics.completed} done`} tone="success" />
        <Stat label="Goal met" value={`${metrics.goalRatePct}%`} hint={`${metrics.goalMet} hit goal`} tone={metrics.goalMet ? 'success' : 'neutral'} />
        <Stat label="Failed" value={String(metrics.failed)} tone={metrics.failed ? 'danger' : 'neutral'} />
        <Stat label="Avg duration" value={fmtDur(metrics.avgSeconds)} />
      </div>
      {metrics.active > 0 && (
        <div className="mt-3 flex flex-wrap items-end justify-between gap-2 border-t border-line pt-3">
          {transferring ? (
            <>
              <Select
                label="Transfer active records to"
                className="min-w-[14rem] flex-1"
                value={targetId}
                onChange={setTargetId}
                options={[{ value: '', label: 'Select recipe…' }, ...targets.map((r) => ({ value: r.id, label: r.name }))]}
              />
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={() => setTransferring(false)}>Cancel</Button>
                <Button size="sm" variant="primary" disabled={!targetId || busy} onClick={doTransfer}>
                  {busy ? 'Transferring…' : 'Transfer'}
                </Button>
              </div>
            </>
          ) : (
            <Button size="sm" onClick={() => setTransferring(true)}>Transfer active records</Button>
          )}
        </div>
      )}
      <ErrorNotice error={error} />
    </Card>
  );
}
