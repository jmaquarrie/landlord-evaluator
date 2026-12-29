// What this home might let for, from homes nearby (F-469). Shown in the deal inputs and on the Evidence tab.
import { useState } from 'react';
import { safeUrl } from '../../lib/safeUrl.js';
import { Button, Card, DataTable, Metric, Notice, Tag, TextButton } from '../../components/ui.jsx';
import { gbp, shortDate } from '../../lib/format.js';
import { api, serverConfigured, useLoad } from '../../os/api.js';
import { ErrorNotice, Loading } from '../../os/components.jsx';
import { useSession } from '../../os/session.jsx';

const isSet = (v) => v !== null && v !== undefined && v !== '';
const TITLE = 'Rent from homes nearby';
const FEW = 8;

export default function RentAnalysis({ deal, update, onUsed, card = false }) {
  const session = useSession();
  const [all, setAll] = useState(false);
  const wanted = deal.postcode && isSet(deal.beds);
  const query = { postcode: deal.postcode, beds: deal.beds, type: deal.propertyType || '', property_id: deal.propertyId || '' };
  const load = useLoad(() => (wanted && session.isOwner && session.status === 'ready' ? api.get('/api/area/rent-analysis', query) : Promise.resolve(null)), `rent-analysis:${session.status}:${JSON.stringify(query)}`);
  if (!serverConfigured() || !session.isOwner) return card ? null : <p className="text-sm text-muted">Connect to NectarOS as the owner to estimate the rent.</p>;

  const r = load.data;
  const suggested = r?.middle ?? r?.guide?.middle ?? r?.average?.rent ?? null;
  const district = String(r?.postcode || '').split(' ')[0];
  const beds = `${deal.beds} bedroom${Number(deal.beds) === 1 ? '' : 's'}`;
  const homes = r ? [...r.homes, ...(r.left || [])] : [];
  const shown = all ? homes : homes.slice(0, FEW);
  const use = () => {
    update({ rent: suggested, estimated: { ...deal.estimated, rent: true } });
    onUsed?.();
  };

  const body = !wanted ? <Notice>Add {[!deal.postcode && 'the postcode', !isSet(deal.beds) && 'the number of bedrooms'].filter(Boolean).join(' and ')} to compare rents nearby.</Notice>
    : load.loading ? <Loading /> : load.error ? <ErrorNotice error={load.error} onRetry={load.reload} /> : r && (
      <div className="space-y-3">
        {r.basis ? (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Metric label="Middle rent" value={`${gbp(r.middle)}/mo`} hint="Estimate" />
              <Metric label="Lowest" value={`${gbp(r.low)}/mo`} />
              <Metric label="Highest" value={`${gbp(r.high)}/mo`} />
              <Metric label="Homes compared" value={r.count} hint={`In ${r.basis.area}`} />
            </div>
            <p className="text-sm text-muted">
              {r.count} {r.basis.sameType ? `${r.propertyType} ` : ''}homes with {beds} in {r.basis.area}, seen in the last {r.months} months.
              {r.basis.wider && ' There were too few closer by, so this covers the wider district.'}
              {!r.basis.sameType && r.propertyType && ` Not enough were ${r.propertyType}, so every type of home is counted.`}
            </p>
          </>
        ) : (
          <Notice tone="warning">
            {r.found ? `Only ${r.found} home${r.found === 1 ? '' : 's'} with ${beds} found nearby` : `No homes with ${beds} found nearby`}, and at least {r.need} are needed for a fair estimate.
            {!!r.leftOut && ` ${r.leftOut} saved rent${r.leftOut === 1 ? '' : 's'} in ${district} ${r.leftOut === 1 ? 'is' : 'are'} not counted: see why below.`}
            {' '}<a className="font-medium underline" href={`#/rents?new=rent&postcode=${encodeURIComponent(deal.postcode)}&beds=${encodeURIComponent(deal.beds)}`}>Add a local rent</a>
          </Notice>
        )}
        {r.average && (
          <p className="text-sm text-muted">
            Published average for {beds} in {r.average.area}: <strong className="text-ink">{gbp(r.average.rent)}/mo</strong>. {r.average.source}, {r.average.period}. This is an average for a large area, not homes like this one.
          </p>
        )}
        <p className="text-xs text-muted">Bathrooms are not used: saved adverts don’t record them{isSet(deal.baths) ? `. This home has ${deal.baths}, so check that against the homes below` : ''}.</p>
        {suggested !== null && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant={r.basis ? 'primary' : 'secondary'} disabled={Number(deal.rent) === suggested} onClick={use}>
              {Number(deal.rent) === suggested ? 'Used in this deal' : `Use ${gbp(suggested)} a month${r.basis ? '' : r.guide ? ` (from ${r.guide.count} home${r.guide.count === 1 ? '' : 's'} only)` : ' (area average)'}`}
            </Button>
            {isSet(deal.rent) && Number(deal.rent) !== suggested && <span className="text-xs text-muted">The deal uses {gbp(deal.rent)} now.</span>}
          </div>
        )}
        {shown.length > 0 && (
          <DataTable flush>
            <thead><tr><th>Home</th><th>Type</th><th className="text-right">Rent a month</th><th className="text-right">Seen</th></tr></thead>
            <tbody>
              {shown.map((h) => (
                <tr key={h.from + h.id}>
                  <td>
                    {h.from === 'own' ? <a className="text-ink hover:underline" href={`#/property/${encodeURIComponent(h.id)}`}>{h.address}</a>
                      : safeUrl(h.url) ? <a className="text-ink hover:underline" href={safeUrl(h.url)} target="_blank" rel="noreferrer">{h.address || h.postcode} ↗</a> : h.address || h.postcode || 'Address not given'}
                    <span className="ml-1.5 inline-flex flex-wrap gap-1 align-middle">
                      <Tag>{h.from === 'own' ? 'Your tenancy' : h.from === 'average' ? 'Published average' : h.let_agreed ? 'Let agreed' : 'Advertised'}</Tag>
                      {h.why ? <Tag tone="warning">Not counted: {h.why.toLowerCase()}</Tag> : r.basis && !h.used && <Tag tone="warning">Not counted</Tag>}
                    </span>
                  </td>
                  <td>{h.type || '—'}</td>
                  <td className="text-right tabular-nums">{gbp(h.rent)}</td>
                  <td className="whitespace-nowrap text-right">{h.on ? shortDate(h.on) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
        {homes.length > FEW && <TextButton onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${homes.length}`}</TextButton>}
      </div>
    );
  return card ? <Card title={TITLE} info="Saved asking rents and your own tenancies with the same number of bedrooms">{body}</Card>
    : <div className="space-y-3"><div className="text-sm font-semibold text-ink">{TITLE}</div>{body}</div>;
}
