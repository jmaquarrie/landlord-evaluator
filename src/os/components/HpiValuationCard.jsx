// HM Land Registry UK HPI valuation estimate card (clearly badged Estimate, never invents offline numbers).
import { useState } from 'react';
import { Button, Card, Notice, Picker, RefreshButton, Tag } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { showToast } from '../toast.js';

const gbp0 = (n) => (n == null ? '—' : `£${Math.round(Number(n)).toLocaleString('en-GB')}`);

export default function HpiValuationCard({ propertyId, canWrite = false, onSaved }) {
  const [region, setRegion] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);

  const data = useLoad(
    () => api.get(`/api/properties/${propertyId}/hpi-estimate`, { ...(region ? { region } : {}) }),
    [propertyId, region],
  );

  const d = data.data;

  const refresh = async () => {
    setRefreshing(true);
    try {
      await api.get(`/api/properties/${propertyId}/hpi-estimate`, { ...(region ? { region } : {}), refresh: '1' });
      data.reload();
      showToast('UK HPI index refreshed.', { tone: 'ok' });
    } catch (err) {
      showToast(err?.message || 'Could not refresh UK HPI.', { tone: 'danger' });
    } finally {
      setRefreshing(false);
    }
  };

  const saveEstimate = async () => {
    setSaving(true);
    try {
      await api.post(`/api/properties/${propertyId}/hpi-estimate/save`, { ...(region ? { region } : {}) });
      showToast('Saved UK HPI index estimate as a valuation.', { tone: 'ok' });
      onSaved?.();
    } catch (err) {
      showToast(err?.message || 'Could not save valuation.', { tone: 'danger' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card
      title="UK HPI valuation estimate"
      info="Free monthly index from HM Land Registry. Always an estimate, not a formal RICS valuation."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Picker
            size="sm"
            aria-label="HPI region"
            value={region || d?.region || 'united-kingdom'}
            onChange={(e) => setRegion(e.target.value)}
          >
            {(d?.regions || [
              { slug: 'united-kingdom', label: 'United Kingdom' },
              { slug: 'england', label: 'England' },
              { slug: 'scotland', label: 'Scotland' },
              { slug: 'wales', label: 'Wales' },
              { slug: 'northern-ireland', label: 'Northern Ireland' },
            ]).map((r) => (
              <option key={r.slug} value={r.slug}>{r.label}</option>
            ))}
          </Picker>
          <RefreshButton busy={refreshing} onClick={refresh} label="Refresh UK HPI" />
        </div>
      }
    >
      <ErrorNotice error={data.error} onRetry={data.reload} />
      {data.loading && !d ? <Loading /> : d && (
        <div className="space-y-3">
          {d.warning && <Notice>{d.warning}</Notice>}
          {d.unavailable ? (
            <p className="text-sm text-muted">{d.reason || 'UK HPI valuation estimate is currently unavailable.'}</p>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-display text-2xl font-semibold tabular-nums text-ink">{gbp0(d.estimatedValue)}</span>
                  <Tag tone="check">Estimate</Tag>
                  <Tag tone={d.changePct >= 0 ? 'success' : 'danger'}>
                    {d.changePct >= 0 ? '+' : ''}{d.changePct}%
                  </Tag>
                </div>
                <p className="text-xs text-muted">
                  From {d.anchorSource} {gbp0(d.anchorValue)} ({d.baseMonthUsed}) to {d.latestMonthUsed} via {d.source} ({d.region}).
                </p>
              </div>
              {canWrite && (
                <Button size="sm" disabled={saving} onClick={saveEstimate}>
                  {saving ? 'Saving…' : 'Save as index valuation'}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
