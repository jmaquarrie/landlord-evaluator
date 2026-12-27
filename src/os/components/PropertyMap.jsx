// The properties on a map, each pin in its owner's colour (F-448). Only postcodes are looked up.
import { useMemo } from 'react';
import { Button, Glyph, Notice, Tag, TextButton } from '../../components/ui.jsx';
import MapCanvas, { useLocations } from '../../components/MapCanvas.jsx';
import { groupLocations } from '../../lib/dealMap.js';
import { navigate } from '../../router.js';
import { Loading } from '../components.jsx';
import { money } from '../fields.js';
import { mapsLink } from '../portfolioColumns.js';
import PropertyPhoto from './PropertyPhoto.jsx';

const say = ({ deal: p }) => p.name;
const href = (p) => `#/property/${encodeURIComponent(p.id)}`;

function Pin({ rows }) {
  return (
    <span className="nectar-pin" style={{ '--pin-colour': rows[0].colour || 'rgb(var(--brand))' }}>
      <span className="flex h-7 w-7 items-center justify-center text-white"><Glyph name="home" className="!h-4 !w-4" /></span>
      {rows.length > 1 && <span className="nectar-pin-count">{rows.length}</span>}
    </span>
  );
}

function Preview({ rows }) {
  return (
    <div className="max-h-64 divide-y divide-line overflow-y-auto text-ink">
      {rows.map(({ deal: p, owner, rent }) => (
        <div key={p.id} className="space-y-2 py-2 first:pt-0 last:pb-0">
          <div className="flex items-start gap-2.5">
            <PropertyPhoto property={p} className="h-12 w-16" />
            <div className="min-w-0">
              <div className="break-words text-sm font-semibold">{p.name}</div>
              <div className="text-xs text-muted">{[p.postcode, owner].filter(Boolean).join(' · ')}</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <Tag>{String(p.status).replace('_', ' ')}</Tag>
            <span className="tabular-nums">{rent ? `${money(rent)} a month` : 'No rent recorded'}</span>
            {p.beds != null && <span>· {p.beds} bed</span>}
          </div>
          <div className="flex gap-1.5">
            {mapsLink(p) && <Button size="sm" href={mapsLink(p)} target="_blank" rel="noreferrer">Open in maps</Button>}
            <Button size="sm" variant="primary" onClick={() => navigate(`/property/${encodeURIComponent(p.id)}`)}>View property</Button>
          </div>
        </div>
      ))}
    </div>
  );
}

function Item({ row: { deal: p, owner }, onLocate }) {
  return (
    <button type="button" onClick={onLocate} className="flex w-full items-center gap-2.5 text-left">
      <PropertyPhoto property={p} className="h-10 w-14" />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-sm font-semibold text-ink">{p.name}</span>
        <span className="block text-xs text-muted">{[p.postcode, owner].filter(Boolean).join(' · ')}</span>
      </span>
    </button>
  );
}

/** rows: [{ deal: property, owner, colour, rent }]. `deal` is the name the shared map uses for a record. */
export default function PropertyMap({ rows }) {
  const { loading, known, failed, retry } = useLocations(rows);
  const { groups, missing } = useMemo(() => groupLocations(rows, known), [rows, known]);
  if (loading) return <Loading />;
  return (
    <div className="border-t border-line">
      {failed && <Notice tone="warning">Some postcodes could not be looked up. <TextButton tone="inherit" onClick={retry}>Try again</TextButton></Notice>}
      {groups.length > 0 && <MapCanvas groups={groups} label="Map of your properties by postcode" say={say} Pin={Pin} Preview={Preview} Item={Item} />}
      {!groups.length && !failed && <p className="p-4 text-sm text-muted">Add a postcode to a property to see it here.</p>}
      {missing.length > 0 && !failed && (
        <p className="border-t border-line px-3 py-2 text-xs text-muted">
          Not on the map, as the postcode is missing or not recognised:{' '}
          {missing.map(({ deal: p }, i) => <span key={p.id}>{i > 0 && ', '}<a className="text-ink underline decoration-edge underline-offset-2" href={href(p)}>{p.name}</a></span>)}
        </p>
      )}
      <p className="border-t border-line px-3 py-2 text-2xs text-muted">
        Pins mark the middle of each postcode, not the exact address. Only postcodes are sent, to <a href="https://postcodes.io" target="_blank" rel="noreferrer" className="underline">Postcodes.io</a>.
      </p>
    </div>
  );
}
