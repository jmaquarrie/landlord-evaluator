// What a figure or a bar is made of, in a window over the page (F-585).
import { useCallback, useEffect, useState } from 'react';
import { Button, Modal, Segmented } from '../../components/ui.jsx';
import { money } from '../fields.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, Table } from '../components.jsx';
import { dayMonth } from '../format.js';
import ReportChart, { formatReportValue } from './ReportChart.jsx';

const pounds = (n) => formatReportValue(Math.round(Number(n || 0) * 100) / 100, 'currency');

/** The window itself. It closes when a record in it is opened. */
export function Behind({ title, about, open, onClose, children }) {
  useEffect(() => {
    window.addEventListener('hashchange', onClose);
    return () => window.removeEventListener('hashchange', onClose);
  }, [onClose]);
  return (
    <Modal open wide title={title} onClose={onClose} footer={<><Button onClick={onClose}>Close</Button>{open && <Button href={open.href}>{open.label}</Button>}</>}>
      {about && <p className="mb-3 text-xs leading-snug text-muted">{about}</p>}
      <div className="-mx-4">{children}</div>
    </Modal>
  );
}

/** A custom report whose bars, areas and figures open the records behind them. `run(drill)` asks the server for those. */
export function ReportWithRecords({ result, run, ...chart }) {
  const [picked, setPicked] = useState(null);
  const close = useCallback(() => setPicked(null), []);
  const asTable = (chart.chartTypeOverride || result.config?.chartType) === 'table';
  return (
    <div className="relative">
      <ReportChart {...chart} result={result} onPick={setPicked} />
      {!asTable && result.totals?.totalRecords > 0 && (
        <Button className="no-print sr-only top-0 focus:not-sr-only" onClick={() => setPicked({ group: null, split: null, label: '' })}>Records behind this report</Button>
      )}
      {picked && <Records picked={picked} result={result} run={run} onClose={close} />}
    </div>
  );
}

function Records({ picked, result, run, onClose }) {
  const load = useLoad(() => run({ group: picked.group, split: picked.split }), JSON.stringify([picked, result.config]));
  const found = load.data;
  const total = found?.totals?.totalRecords ?? 0;
  return (
    <Behind title={picked.label || `All ${result.objectLabel?.toLowerCase() || 'records'}`} onClose={onClose}
      about={found && [`${total.toLocaleString('en-GB')} ${total === 1 ? 'record' : 'records'}`, ...found.metrics.filter((m) => m.agg !== 'count').map((m) => `${m.label} ${formatReportValue(found.totals[m.key], m.format)}`)].join(' · ')}>
      <div className="px-4"><ErrorNotice error={load.error} onRetry={load.reload} /></div>
      {load.loading && !found ? <Loading /> : found && <ReportChart result={found} />}
    </Behind>
  );
}

/** The lines in the books behind an income or costs figure. `pick`: { side: 'income' | 'costs', from, to, title, property_id?, category? } */
export function BookLines({ pick, filter, onClose }) {
  const [side, setSide] = useState(pick.side);
  const performance = side === 'rent' || side === 'profit';
  const amount = value => performance ? money(value) : pounds(side === 'income' ? value : -value);
  const query = { ...filter, from: pick.from, to: pick.to, detail: side, ...(pick.property_id && { property_id: pick.property_id }) };
  const load = useLoad(() => api.get('/api/reports/books', query), `lines-${JSON.stringify(query)}`);
  const lines = (load.data?.lines || []).filter((l) => (!pick.category || l.category === pick.category) && (pick.property_id !== null || !l.property_id));
  const total = lines.reduce((t, l) => t + Number(l.amount), 0);
  const list = new URLSearchParams({ from: pick.from, to: pick.to, dir: side === 'income' ? 'in' : 'out', ...(pick.category && { category: pick.category }) });
  return (
    <Behind title={pick.title} onClose={onClose} open={!performance && { href: `#/finance/transactions?${list}`, label: 'Open in Transactions' }}
      about={load.data && `${lines.length} ${lines.length === 1 ? 'line' : 'lines'} · ${amount(total)}`}>
      {!performance && !pick.category && (
        <div className="mb-2 px-4"><Segmented label="Money in or costs" value={side} onChange={setSide} options={[{ value: 'income', label: 'Money in' }, { value: 'costs', label: 'Costs' }]} /></div>
      )}
      <div className="px-4"><ErrorNotice error={load.error} onRetry={load.reload} /></div>
      {load.loading && !load.data ? <Loading /> : load.data && (
        <Table rows={lines} empty={<p className="px-4 pb-4 text-sm text-muted">Nothing in the books here.</p>} columns={[
          { key: 'date', label: 'Date', render: (l) => dayMonth(l.date) },
          { key: 'description', label: 'Item', wrap: true, render: (l) => l.description || l.category },
          { key: 'category', label: 'Category' },
          { key: 'property_name', label: 'Property', render: (l) => (l.property_id ? <a className="hover:underline" href={`#/property/${l.property_id}/money`}>{l.property_name}</a> : '—') },
          { key: 'amount', label: 'Amount', align: 'right', render: (l) => amount(l.amount) },
        ]} />
      )}
    </Behind>
  );
}

/** Deals behind a stage or a month. */
export function DealList({ title, deals, onClose }) {
  return (
    <Behind title={title} onClose={onClose} about={`${deals.length} ${deals.length === 1 ? 'deal' : 'deals'}`}>
      <Table rows={deals} empty={<p className="px-4 pb-4 text-sm text-muted">No deals here.</p>} columns={[
        { key: 'address', label: 'Deal', wrap: true, render: (d) => <a className="font-medium hover:underline" href={`#/deal/${encodeURIComponent(d.id)}`}>{d.address || d.postcode || 'Unnamed deal'}</a> },
        { key: 'stage', label: 'Stage', render: (d) => d.stage || 'Lead' },
        { key: 'strategy', label: 'Strategy' },
        { key: 'price', label: 'Price', align: 'right', render: (d) => { const p = Number(d.purchasePrice) || Number(d.askingPrice); return p ? pounds(p) : '—'; } },
        { key: 'createdAt', label: 'Added', render: (d) => (d.createdAt ? dayMonth(d.createdAt.slice(0, 10)) : '—') },
      ]} />
    </Behind>
  );
}
