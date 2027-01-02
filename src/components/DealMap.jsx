import { useMemo } from 'react';
import { Card, Notice, Toggle, Chip, TextButton, Heading } from './ui.jsx';
import MapCanvas, { useLocations } from './MapCanvas.jsx';
import { gbp } from '../lib/format.js';
import { groupLocations, stageIcon } from '../lib/dealMap.js';
import { dealStages } from '../lib/defaults.js';

const href = (d) => '#/deal/' + encodeURIComponent(d.id);
const label = (d) => d.stage || 'Lead';
const facts = (d) =>
  [d.propertyType, d.beds != null && d.beds + ' bed', d.baths != null && d.baths + ' bath', d.epc && 'EPC ' + d.epc]
    .filter(Boolean)
    .join(' · ');

function Symbol({ stage, size = 20 }) {
  const [colour, path, letter] = stageIcon(stage);
  return (
    <svg className="shrink-0" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle fill={colour} cx="16" cy="16" r="16" />
      {path ? (
        <path
          d={path}
          transform="translate(4,4)"
          fill="none"
          stroke="white"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <text textAnchor="middle" fontWeight="bold" fontSize="17" x="16" y="22" fill="white">
          {letter}
        </text>
      )}
    </svg>
  );
}

function Pin({ rows }) {
  const stages = [...new Set(rows.map((r) => label(r.deal)))];
  return (
    <span className="nectar-pin" style={{ '--pin-colour': stageIcon(stages[0])[0] }}>
      <Symbol stage={stages[0]} size={28} />
      {rows.length > 1 && <span className="nectar-pin-count">{rows.length}</span>}
    </span>
  );
}

function Preview({ rows }) {
  return (
    <div className="max-h-56 divide-y divide-line overflow-y-auto text-ink">
      {rows.map(({ deal: d, a }) => (
        <div key={d.id} className="space-y-1 py-2 first:pt-0 last:pb-0">
          <div className="flex items-center gap-2 text-xs text-muted">
            <Symbol stage={label(d)} />
            {label(d)} · {d.postcode}
          </div>
          <a className="block break-words text-sm font-semibold underline" href={href(d)}>
            {d.address}
          </a>
          <div className="text-sm font-semibold tabular-nums">
            {d.askingPrice ? gbp(d.askingPrice) : 'Price unknown'}
          </div>
          <div className="text-xs text-muted">{facts(d)}</div>
          <div className="text-xs text-muted">
            {a.needsAppraisal ? 'Needs appraisal' : 'Score ' + a.score + ' · ' + gbp(a.monthly) + '/mo estimated'}
          </div>
        </div>
      ))}
    </div>
  );
}

/** One deal in the list beside the map. */
function Item({ row: { deal: d }, onLocate }) {
  return (
    <>
      <button type="button" className="flex w-full items-center gap-2 text-left text-xs text-muted hover:underline" onClick={onLocate}>
        <Symbol stage={label(d)} />
        <span>
          {label(d)} · {d.postcode}
        </span>
        <span className="ml-auto text-brand">Locate</span>
      </button>
      <a href={href(d)} className="mt-1 block break-words text-sm font-semibold hover:text-brand hover:underline">
        {d.address}
      </a>
      <div className="mt-1 text-xs text-muted">
        {d.askingPrice ? gbp(d.askingPrice) : 'Price unknown'} · {facts(d) || 'Details missing'}
      </div>
    </>
  );
}
const say = ({ deal: d }) => label(d) + ' · ' + d.address;

export default function DealMap({ rows, settings, onlyPassing, setOnlyPassing, stage, setStage }) {
  const { loading, known, failed, retry } = useLocations(rows);
  const isDropped = (s) => String(s || '').toLowerCase() === 'dropped';
  const stages = [...new Set([...dealStages(settings), ...rows.map((r) => label(r.deal))])];
  const activeCount = useMemo(() => rows.filter((r) => !isDropped(label(r.deal))).length, [rows]);
  const selected = useMemo(
    () => rows.filter(({ deal }) => (stage ? label(deal) === stage : !isDropped(label(deal)))),
    [rows, stage],
  );
  const { groups, missing } = useMemo(
    () => groupLocations(selected, known),
    [selected, known],
  );
  return (
    <Card padded={false} className="overflow-hidden">
      <div className="space-y-3 border-b border-line p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <Heading as="h2">
              {loading
                ? 'Locating deals…'
                : selected.length - missing.length + ' of ' + selected.length + ' deals on the map'}
            </Heading>
            <p className="text-xs text-muted">Approximate postcode centres. Hover or tap a marker for details.</p>
          </div>
          <Toggle checked={onlyPassing} onChange={setOnlyPassing} label="Only deals that pass" />
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Map stages">
          {['', ...stages].map((s) => (
            <Chip active={stage === s}
              key={s}
              className={isDropped(s) && stage !== s ? 'opacity-55' : undefined}
              onClick={() => setStage(s === stage ? '' : s)}
            >
              {!!s && <Symbol stage={s} size={18} />}
              {s || 'All active'}
              <span className="tabular-nums opacity-80">
                {s ? rows.filter((r) => label(r.deal) === s).length : activeCount}
              </span>
            </Chip>
          ))}
        </div>
      </div>
      {!loading && (
        <>
          {failed && (
            <Notice tone="warning">
              Some postcode lookups failed.{' '}
              <TextButton tone="inherit" onClick={retry}>
                Try again
              </TextButton>
            </Notice>
          )}
          {groups.length ? (
            <MapCanvas groups={groups} label="Map of deals by postcode" say={say} Pin={Pin} Preview={Preview} Item={Item} />
          ) : (
            <p className="p-3 text-sm text-muted sm:p-4">
              {selected.length ? 'No locations available for this selection.' : 'No deals match these filters.'}
            </p>
          )}
          {missing.length > 0 && (
            <details className="border-t border-line p-3 text-sm" open={!groups.length}>
              <summary>
                Missing or unrecognised postcodes ({missing.length})
              </summary>
              <div className="mt-2 flex flex-wrap gap-3">
                {missing.map(({ deal: d }) => (
                  <a key={d.id} href={href(d) + '/notes'} className="text-ink underline decoration-edge underline-offset-2">
                    {d.address} · Edit postcode
                  </a>
                ))}
              </div>
            </details>
          )}
        </>
      )}
      <div className="border-t border-line p-3 text-xs text-muted">
        Map view looks up postcodes at{' '}
        <a href="https://postcodes.io" target="_blank" rel="noreferrer" className="underline">
          Postcodes.io
        </a>
        . Map tiles show the area you are viewing.{' '}
        <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer" className="underline">
          Report a map issue
        </a>
      </div>
    </Card>
  );
}
