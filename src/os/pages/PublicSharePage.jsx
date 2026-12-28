// Public standalone read-only share page (#/share/:token) for broker lender packs and JV deal/property packs.
import { useEffect, useState } from 'react';
import { Button, Card, DataTable, Field, FigureRow, Heading, Input, Notice, Stat, Tag } from '../../components/ui.jsx';

const gbp0 = (n) => (n == null ? '—' : `£${Math.round(Number(n)).toLocaleString('en-GB')}`);

export default function PublicSharePage({ token }) {
  const [pack, setPack] = useState(null);
  const [locked, setLocked] = useState(null);
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [unlocking, setUnlocking] = useState(false);

  const encToken = encodeURIComponent(token || '');

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(`/api/public/share/${encToken}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (res.status === 403 && body.requiresPasscode) {
          if (active) setLocked(body);
          return null;
        }
        if (!res.ok) throw new Error(body.error || 'This share link is invalid or expired.');
        return body;
      })
      .then((d) => { if (active && d) setPack(d); })
      .catch((err) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [encToken]);

  const unlock = async () => {
    setError('');
    setUnlocking(true);
    try {
      const res = await fetch(`/api/public/share/${encToken}/unlock`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Incorrect passcode.');
      setPack(body);
      setLocked(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setUnlocking(false);
    }
  };

  const downloadPdf = async () => {
    try {
      const res = await fetch(`/api/public/share/${encToken}/pdf`, {
        headers: passcode ? { 'x-share-passcode': passcode } : {},
      });
      if (!res.ok) throw new Error('Could not download PDF schedule.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'lender-pack.pdf';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="min-h-screen bg-paper px-4 py-10">
      <div className="mx-auto max-w-4xl space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-brand">NectarOS shared pack</p>
            <Heading as="h1" size="page">{pack?.title || locked?.title || 'Shared pack'}</Heading>
          </div>
          {pack && (
            <div className="flex items-center gap-2">
              <Tag tone="neutral">Expires {String(pack.expires_at).slice(0, 10)}</Tag>
              {pack.kind === 'lender_pack' && pack.allow_download && (
                <Button size="sm" onClick={downloadPdf}>Download PDF schedule</Button>
              )}
            </div>
          )}
        </div>

        {loading && <Card><p className="text-sm text-muted">Loading shared pack…</p></Card>}
        {!loading && error && !locked && <Notice>{error}</Notice>}

        {locked && (
          <Card title="Passcode required" subtitle="Enter the passcode shared with you to view this pack.">
            <div className="max-w-sm space-y-3">
              <Field label="Passcode">
                <Input type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} placeholder="Enter passcode" />
              </Field>
              {error && <Notice>{error}</Notice>}
              <Button variant="primary" disabled={unlocking || !passcode.trim()} onClick={unlock}>
                {unlocking ? 'Checking…' : 'Open pack'}
              </Button>
            </div>
          </Card>
        )}

        {pack?.kind === 'lender_pack' && (pack.data?.entities || []).map((e) => (
          <div key={e.entity_id} className="space-y-4">
            <Heading as="h2" size="section">{e.name}</Heading>
            <FigureRow label="Portfolio totals">
              <Stat label="Properties" value={String(e.totals.properties)} />
              <Stat label="Value" value={gbp0(e.totals.value)} />
              <Stat label="Borrowing" value={gbp0(e.totals.debt)} />
              <Stat label="LTV" value={e.totals.ltv != null ? `${e.totals.ltv}%` : '—'} />
            </FigureRow>
            <Card title="Portfolio schedule">
              <DataTable label="Portfolio schedule">
                <thead>
                  <tr className="border-b border-line text-left text-xs font-semibold text-muted">
                    <th className="py-2 pr-3">Property</th>
                    <th className="py-2 pr-3 text-right">Value</th>
                    <th className="py-2 pr-3 text-right">Borrowing</th>
                    <th className="py-2 pr-3 text-right">Rent / mo</th>
                    <th className="py-2 text-right">LTV</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-sm">
                  {(e.schedule || []).map((p) => (
                    <tr key={p.property_id}>
                      <td className="py-2 pr-3">
                        <div className="font-medium text-ink">{p.name}</div>
                        <div className="text-xs text-muted">{[p.address, p.postcode].filter(Boolean).join(', ')}</div>
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{gbp0(p.value)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{gbp0(p.debt)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{gbp0(p.rent)}</td>
                      <td className="py-2 text-right tabular-nums">{p.ltv != null ? `${p.ltv}%` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </Card>
          </div>
        ))}

        {pack?.kind === 'deal_pack' && pack.data && (
          <Card title={pack.data.address || 'Deal pack'}>
            <FigureRow label="Deal figures">
              <Stat label="Asking price" value={gbp0(pack.data.askingPrice)} />
              <Stat label="Offer" value={gbp0(pack.data.offerPrice)} />
              <Stat label="Refurb" value={gbp0(pack.data.refurb)} />
              <Stat label="GDV" value={gbp0(pack.data.gdv)} />
              <Stat label="Rent / mo" value={gbp0(pack.data.rent)} />
            </FigureRow>
          </Card>
        )}

        {pack?.kind === 'property_pack' && pack.data?.property && (
          <Card title={pack.data.property.name} subtitle={[pack.data.property.address, pack.data.property.postcode].filter(Boolean).join(', ')}>
            <FigureRow label="Property summary">
              <Stat label="Purchase price" value={gbp0(pack.data.property.purchase_price)} />
              <Stat label="Latest value" value={gbp0(pack.data.latestValuation?.amount)} />
              <Stat label="Rent" value={gbp0(pack.data.activeTenancy?.rent)} />
            </FigureRow>
          </Card>
        )}
      </div>
    </div>
  );
}
