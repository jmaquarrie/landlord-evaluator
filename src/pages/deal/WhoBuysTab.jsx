// Which entity should buy this deal: runs it through each owning entity's tax position on the
// server (company vs personal names, each owner's share and other income, free cash).
import { useEffect, useState } from 'react';
import { Card, Notice, Tag, cx, Heading } from '../../components/ui.jsx';
import { api, serverConfigured } from '../../os/api.js';
import { gbp } from '../../lib/format.js';

export default function WhoBuysTab({ deal, a }) {
  const [state, setState] = useState({ loading: true });
  const key = JSON.stringify([deal.purchasePrice, deal.askingPrice, deal.refurbCost, deal.arv, deal.rent, deal.monthsToRefi, deal.nation, deal.overrides, deal.hmo, deal.sa, deal.strategy, deal.serviceCharge, deal.id]);
  useEffect(() => {
    if (!serverConfigured()) { setState({ error: 'Connect a server in Settings and add buyers in Portfolio to compare them.' }); return; }
    if (!(a?.inputs.arv > 0) || !(a?.inputs.rent > 0)) { setState({ error: 'Add an end value and rent or strategy income to this deal first.' }); return; }
    let live = true;
    setState({ loading: true });
    api.post('/api/which-entity', { deal }).then((data) => live && setState({ data }), (e) => live && setState({ error: e.message }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (state.error) return <Notice>{state.error}</Notice>;
  if (!state.data) return <p className="text-sm text-muted">Working it out…</p>;
  const rows = state.data.entities;
  if (!rows.length) return <Notice>No owning entities yet. Add them in Portfolio.</Notice>;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((r) => (
          <Card key={r.entity_id} className={cx(state.data.bestOnCashflow === r.entity_id && 'ring-2 ring-brand-bright')}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <Heading>{r.name}</Heading>
                <p className="text-xs text-muted">{r.company ? 'Company: corporation tax' : 'Personal names: income tax'} · {r.owners.map((o) => `${o.name} ${Math.round(o.share * 1000) / 10}%`).join(', ') || 'no owners recorded'}</p>
              </div>
              {state.data.bestOnCashflow === r.entity_id && <Tag tone="success">Best cash after tax</Tag>}
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted">Stamp duty</dt><dd className="text-right tabular-nums">{gbp(r.stampDuty)}</dd>
              <dt className="text-muted">Cash in</dt><dd className="text-right tabular-nums">{gbp(r.cashIn)}</dd>
              <dt className="text-muted">Money left in</dt><dd className="text-right tabular-nums">{gbp(r.moneyLeftIn)}</dd>
              <dt className="text-muted">Tax, year one</dt><dd className="text-right tabular-nums">{gbp(r.yearOneTax)}</dd>
              <dt className="text-muted">Cash after tax, a month</dt><dd className="text-right font-semibold tabular-nums">{gbp(r.monthlyNet)}</dd>
              <dt className="text-muted">After reserves and projects</dt><dd className="text-right tabular-nums">{r.cashAvailable == null ? '—' : gbp(r.cashAvailable)}</dd>
              <dt className="text-muted">Potential refinance</dt><dd className="text-right tabular-nums">{r.possibleRelease == null ? '—' : gbp(r.possibleRelease)}</dd>
            </dl>
            {!deal.sample && !deal.projectId && !deal.propertyId && deal.stage !== 'Dropped' &&
              <a href={'#/growth?buyer=' + encodeURIComponent(r.entity_id) + '&deal=' + encodeURIComponent(deal.id)}
                className="mt-3 inline-block text-sm font-medium text-ink underline decoration-edge underline-offset-2">Model this purchase</a>}
            {r.notes.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-4 text-xs text-muted">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          </Card>
        ))}
      </div>
      <p className="text-xs text-muted">Uses each owner's other income. Not tax advice.</p>
    </div>
  );
}
