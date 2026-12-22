import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './dealMap.css';
import { Button, Card, Notice, Toggle, cx } from './ui.jsx';
import { gbp } from '../lib/format.js';
import { groupLocations, mapLocations, stageIcon } from '../lib/dealMap.js';
import { dealStages } from '../lib/defaults.js';

const tiles = import.meta.env.VITE_DEAL_MAP_TILES || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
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
            {d.address} ↗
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

function fit(map, groups) {
  const points = groups.map((g) => [g.point.lat, g.point.lon]);
  if (points.length) map.fitBounds(points, { padding: [44, 55], animate: false, maxZoom: 15 });
}

function MapCanvas({ groups }) {
  const element = useRef(null);
  const map = useRef(null);
  const [markers, setMarkers] = useState([]);
  const [preview, setPreview] = useState(null);
  const [tileError, setTileError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const view = L.map(element.current, { scrollWheelZoom: false, attributionControl: true, fadeAnimation: false });
    map.current = view;
    const layer = L.tileLayer(tiles, {
      maxZoom: 19,
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>',
    });
    layer.on('tileerror', () => setTileError(true)).addTo(view);
    const size = new ResizeObserver(() => view.invalidateSize({ animate: false }));
    size.observe(element.current);
    view.on('click', () => setPreview(null));
    return () => {
      size.disconnect();
      view.remove();
      map.current = null;
    };
  }, [retry]);
  useEffect(() => {
    const view = map.current;
    setPreview(null);
    fit(view, groups);
    const pins = groups.map((group) => {
      const node = document.createElement('div');
      const { lat, lon } = group.point;
      const marker = L.marker([lat, lon], {
        raiseOnHover: true,
        icon: L.divIcon({ className: 'nectar-marker', html: node, iconSize: [34, 42], iconAnchor: [17, 41] }),
      }).addTo(view);
      const el = marker.getElement();
      el.setAttribute('aria-label', group.rows.map(({ deal: d }) => label(d) + ' · ' + d.address).join(', '));
      const show = () => setPreview(group);
      marker.on('mouseover', show);
      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        show();
      });
      el.addEventListener('focus', show);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          show();
        }
        if (e.key === 'Escape') setPreview(null);
      });
      return { node, group, marker };
    });
    setMarkers(pins);
    return () => {
      for (const pin of pins) pin.marker.remove();
    };
  }, [groups, retry]);

  const popupContainer = useMemo(() => document.createElement('div'), []);
  useEffect(() => {
    const view = map.current;
    if (!preview || !view) return;
    const { lat, lon } = preview.point;
    const popup = L.popup({
      offset: [0, -37],
      autoPan: true,
      autoPanPadding: [20, 25],
      maxWidth: 260,
      minWidth: 190,
      closeOnClick: false,
    })
      .setLatLng([lat, lon])
      .setContent(popupContainer)
      .openOn(view);
    const closed = () => setPreview((p) => (p === preview ? null : p));
    popup.on('remove', closed);
    return () => {
      popup.off('remove', closed);
      popup.remove();
    };
  }, [preview, popupContainer, retry]);

  return (
    <>
      {tileError && (
        <div role="status" className="border-b border-line bg-amber-50 px-3 py-2 text-xs text-ink">
          Some map tiles are unavailable.{' '}
          <button
            className="text-brand underline"
            onClick={() => {
              setTileError(false);
              setRetry((n) => n + 1);
            }}
          >
            Retry map
          </button>
        </div>
      )}
      <div className="grid min-w-0 overflow-hidden lg:grid-cols-[minmax(0,1fr)_288px]">
        <div className="relative isolate min-w-0">
          <div
            ref={element}
            role="region"
            aria-label="Map of deals by postcode"
            className="nectar-map h-[400px] w-full sm:h-[500px] lg:h-[545px]"
          />
          {markers.map(({ node, group }) => createPortal(<Pin rows={group.rows} />, node, group.key))}
          {preview && createPortal(<Preview rows={preview.rows} />, popupContainer)}
          <div className="absolute right-3 top-3 z-[500]">
            <Button
              size="sm"
              className="shadow-sm"
              onClick={() => {
                setPreview(null);
                fit(map.current, groups);
              }}
            >
              Fit all
            </Button>
          </div>
        </div>
        <div className="max-h-[340px] min-w-0 divide-y divide-line overflow-y-auto border-t border-line lg:max-h-[545px] lg:border-l lg:border-t-0">
          {groups.map((g) =>
            g.rows.map(({ deal: d }) => (
              <div key={d.id} className={cx('p-3', preview === g ? 'bg-brand-soft' : 'bg-white')}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 text-left text-xs text-muted hover:underline"
                  onClick={() => {
                    map.current.setView([g.point.lat, g.point.lon], Math.max(15, map.current.getZoom()), {
                      animate: false,
                    });
                    setPreview(g);
                    if (element.current.getBoundingClientRect().bottom < 240)
                      element.current.scrollIntoView({ block: 'center' });
                  }}
                >
                  <Symbol stage={label(d)} />
                  <span>
                    {label(d)} · {d.postcode}
                  </span>
                  <span className="ml-auto text-brand">Locate</span>
                </button>
                <a
                  href={href(d)}
                  className="mt-1 block break-words text-sm font-semibold hover:text-brand hover:underline"
                >
                  {d.address} ↗
                </a>
                <div className="mt-1 text-xs text-muted">
                  {d.askingPrice ? gbp(d.askingPrice) : 'Price unknown'} · {facts(d) || 'Details missing'}
                </div>
              </div>
            )),
          )}
        </div>
      </div>
    </>
  );
}

export default function DealMap({ rows, settings, onlyPassing, setOnlyPassing, stage, setStage }) {
  const [retry, refresh] = useState(0);
  const [locations, setLocations] = useState(null);
  const key = JSON.stringify(
    rows.map(({ deal: d }) => ({ postcode: d.postcode, research: { point: d.research?.point } })),
  );
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      mapLocations(JSON.parse(key), { signal: controller.signal }).then((result) => {
        if (!controller.signal.aborted) setLocations({ ...result, key, retry });
      });
    }, 50);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, retry]);
  const stages = [...new Set([...dealStages(settings), ...rows.map((r) => label(r.deal))])];
  const loading = locations?.key !== key || locations.retry !== retry;
  const selected = useMemo(() => rows.filter(({ deal }) => !stage || label(deal) === stage), [rows, stage]);
  const { groups, missing } = useMemo(
    () => groupLocations(selected, locations?.known || new Map()),
    [selected, locations],
  );
  return (
    <Card padded={false} className="overflow-hidden">
      <div className="space-y-3 border-b border-line p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold text-ink">
              {loading
                ? 'Locating deals…'
                : selected.length - missing.length + ' of ' + selected.length + ' deals on the map'}
            </h2>
            <p className="text-xs text-muted">Approximate postcode centres. Hover or tap a marker for details.</p>
          </div>
          <Toggle checked={onlyPassing} onChange={setOnlyPassing} label="Only deals that pass" />
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Map stages">
          {['', ...stages].map((s) => (
            <button
              type="button"
              key={s}
              aria-pressed={stage === s}
              onClick={() => setStage(s === stage ? '' : s)}
              className={cx(
                'flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium',
                stage === s ? 'border-ink bg-ink text-white' : 'border-line bg-white hover:bg-paper',
              )}
            >
              {!!s && <Symbol stage={s} size={18} />}
              {s || 'All stages'}
              <span className="tabular-nums opacity-80">
                {s ? rows.filter((r) => label(r.deal) === s).length : rows.length}
              </span>
            </button>
          ))}
        </div>
      </div>
      {!loading && (
        <>
          {locations.failed && (
            <Notice tone="warning">
              Some postcode lookups failed.{' '}
              <button type="button" className="underline" onClick={() => refresh((n) => n + 1)}>
                Try again
              </button>
            </Notice>
          )}
          {groups.length ? (
            <MapCanvas groups={groups} />
          ) : (
            <p className="p-5 text-sm text-muted">
              {selected.length ? 'No locations available for this selection.' : 'No deals match these filters.'}
            </p>
          )}
          {missing.length > 0 && (
            <details className="border-t border-line p-3 text-sm" open={!groups.length}>
              <summary className="cursor-pointer font-medium text-brand">
                Missing or unrecognised postcodes ({missing.length})
              </summary>
              <div className="mt-2 flex flex-wrap gap-3">
                {missing.map(({ deal: d }) => (
                  <a key={d.id} href={href(d) + '/notes'} className="text-brand underline">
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
