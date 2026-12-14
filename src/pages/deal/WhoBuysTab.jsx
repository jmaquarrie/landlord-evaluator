// Which entity should buy this deal: runs it through each owning entity's tax position on the
// server (company vs personal names, each owner's share and other income, free cash).
import { useEffect, useState } from 'react';
import { Card, Notice, Tag, cx } from '../../components/ui.jsx';
import { api, serverConfigured } from '../../os/api.js';
import { gbp } from '../../lib/format.js';

export default function WhoBuysTab({ deal }) {
  const [state, setState] = useState({ loading: true });
  const key = JSON.stringify([deal.purchasePrice, deal.askingPrice, deal.refurbCost, deal.arv, deal.rent, deal.monthsToRefi, deal.nation, deal.overrides]);
  useEffect(() => {
    if (!serverConfigured()) return setState({ error: 'Connect the server (Assumptions > Server sync) and add your entities in Portfolio to compare them.' });
    if (!(Number(deal.arv) > 0) || !(Number(deal.rent) > 0)) return setState({ error: 'Add the end value (ARV) and the rent on the BRR tab first.' });
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    api.post('/api/which-entity', { deal }).then((data) => live && setState({ data }), (e) => live && setState({ error: e.message }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (state.error) return <Notice>{state.error}</Notice>;
  if (!state.data) return <p className="text-sm text-slate-500">Working it out…</p>;
  const rows = state.data.entities;
  if (!rows.length) return <Notice>No owning entities yet. Add them in Portfolio.</Notice>;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((r) => (
          <Card key={r.entity_id} className={cx(state.data.bestOnCashflow === r.entity_id && 'ring-2 ring-lime')}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-semibold">{r.name}</h3>
                <p className="text-xs text-slate-500">{r.company ? 'Company: corporation tax' : 'Personal names: income tax'} · {r.owners.map((o) => `${o.name} ${Math.round(o.share * 1000) / 10}%`).join(', ') || 'no owners recorded'}</p>
              </div>
              {state.data.bestOnCashflow === r.entity_id && <Tag tone="success">Best cash after tax</Tag>}
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <dt className="text-slate-500">Stamp duty</dt><dd className="text-right tabular-nums">{gbp(r.stampDuty)}</dd>
              <dt className="text-slate-500">Cash in</dt><dd className="text-right tabular-nums">{gbp(r.cashIn)}</dd>
              <dt className="text-slate-500">Money left in</dt><dd className="text-right tabular-nums">{gbp(r.moneyLeftIn)}</dd>
              <dt className="text-slate-500">Tax, year one</dt><dd className="text-right tabular-nums">{gbp(r.yearOneTax)}</dd>
              <dt className="text-slate-500">Cash after tax, a month</dt><dd className="text-right font-semibold tabular-nums">{gbp(r.monthlyNet)}</dd>
              <dt className="text-slate-500">Free cash in entity</dt><dd className="text-right tabular-nums">{r.cashAvailable == null ? '—' : gbp(r.cashAvailable)}</dd>
            </dl>
            {r.notes.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-4 text-xs text-slate-500">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          </Card>
        ))}
      </div>
      <Notice>Uses your assumptions with each entity's owners and their other income (set on each person). Not tax advice: extracting company profit, mortgage interest relief changes and capital gains on sale all differ by structure.</Notice>
    </div>
  );
}
