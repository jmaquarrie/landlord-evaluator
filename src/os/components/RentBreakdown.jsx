import { money } from '../fields.js';

function Amounts({ row }) {
  return <span className="text-right tabular-nums">
    <strong>{money(row.received)}</strong> {row.expected != null && <span className="text-muted">of {money(row.expected)}</span>}
  </span>;
}

function Breakdown({ rent, month, books }) {
  if (!rent?.byEntity?.length) return null;
  const period = new Date(month + '-01T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  return <details key={month} className="mt-2 text-sm">
    <summary className="cursor-pointer py-2 font-medium text-brand">{books ? 'Rent booked in Finance · ' + money(rent.received) : 'Rent received by entity'}</summary>
    <p className="mb-2 text-xs text-muted">{period} {books ? '· Income coded as rent by posting date. This can overlap with the rent ledger.' : 'rent ledger · Gross received against expected, before agent fees.'}</p>
    <div className="divide-y divide-line">
      {rent.byEntity.map(entity => {
        const label = <span className="inline-flex max-w-full flex-wrap items-baseline justify-between gap-x-3 gap-y-1 align-top">
          <span className="break-words font-semibold">{entity.name}</span>
          <Amounts row={entity} />
        </span>;
        if (!entity.homes.length) return <div key={entity.id} className="py-2">{label}</div>;
        return <details key={entity.id} open={rent.byEntity.length === 1}>
          <summary className="cursor-pointer py-2 hover:text-brand">{label}</summary>
          {entity.homes.map(home => <a href={home.id ? '#/property/' + home.id + '/money' : '#/finance/transactions'} key={home.id || 'unassigned'}
            className="ml-2 flex flex-wrap items-baseline justify-between gap-x-2 border-l border-line py-2 pl-3 hover:text-brand">
            <span className="break-words">{home.name}</span>
            <Amounts row={home} />
          </a>)}
        </details>;
      })}
    </div>
  </details>;
}

export default function RentBreakdown({ rent, month }) {
  return <>
    <Breakdown rent={rent} month={month} />
    <Breakdown rent={rent?.finance} month={month} books />
  </>;
}
