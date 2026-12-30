import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '../components/dealMap.css';
import { Button, Card, Heading, Notice, Tag, TextButton, cx } from '../components/ui.jsx';
import { buyBoxScoreOf } from '../lib/candidateScore.js';
import { gbp } from '../lib/format.js';
import { listingAge, listingAgeLabel, pointValid, postcodeOf } from '../lib/research.js';
import { safeUrl } from '../lib/safeUrl.js';
import { isAuction } from '../lib/signals.js';
import { ukToday } from '../lib/ukDate.js';
import { api } from '../os/api.js';
import { ErrorNotice } from '../os/components.jsx';
import { navigate } from '../router.js';
import { useStore } from '../state/store.jsx';

const MAP_TILES = import.meta.env.VITE_DEAL_MAP_TILES || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const POSTCODE_CACHE = new Map();
const link = 'font-medium text-ink underline decoration-edge underline-offset-2';
const miles = (m) =>
  m == null ? 'Unknown distance' : m === 0 ? 'Same postcode' : (m < 0.1 ? '<0.1' : m.toFixed(1)) + ' mi';
const ageOf = (item) => listingAgeLabel(listingAge(item.listing || {}, { first: item.first_seen_at, last: item.last_seen_at }, ukToday()));

function AuctionTag({ listing }) {
  return isAuction(listing) ? <Tag tone="warning" title="The listing says this is sold by auction">Auction</Tag> : null;
}

function directPointOf(listing) {
  if (!listing) return null;
  if (pointValid(listing.point)) return { lat: Number(listing.point.lat), lon: Number(listing.point.lon) };
  const lat = Number(listing.lat ?? listing.latitude);
  const lon = Number(listing.lng ?? listing.lon ?? listing.longitude);
  if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
    return { lat, lon };
  }
  return null;
}

async function geocodeInboxItems(list, { signal } = {}) {
  const known = new Map();
  const pendingSet = new Set();
  for (const item of list) {
    const direct = directPointOf(item.listing);
    if (direct) {
      known.set(item.id, direct);
      continue;
    }
    const pc = postcodeOf(item.listing?.postcode || '');
    if (!pc) continue;
    if (POSTCODE_CACHE.has(pc)) {
      const cached = POSTCODE_CACHE.get(pc);
      if (cached) known.set(item.id, cached);
    } else {
      pendingSet.add(pc);
    }
  }
  const pending = [...pendingSet];
  let failed = false;
  for (let i = 0; i < pending.length; i += 100) {
    const postcodes = pending.slice(i, i + 100);
    try {
      const res = await fetch('https://api.postcodes.io/postcodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postcodes }),
        credentials: 'omit',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
      });
      if (!res.ok) throw new Error('Postcode lookup failed');
      const json = await res.json();
      if (!Array.isArray(json?.result)) throw new Error('Invalid postcode results');
      for (const r of json.result) {
        const pc = postcodeOf(r.query);
        if (!pc) continue;
        const pt = { lat: r.result?.latitude, lon: r.result?.longitude };
        if (pointValid(pt)) {
          POSTCODE_CACHE.set(pc, pt);
        } else if (r.result === null) {
          POSTCODE_CACHE.set(pc, null);
        }
      }
    } catch {
      if (signal?.aborted) break;
      failed = true;
    }
  }
  for (const item of list) {
    if (known.has(item.id)) continue;
    const pc = postcodeOf(item.listing?.postcode || '');
    if (pc && POSTCODE_CACHE.get(pc)) {
      known.set(item.id, POSTCODE_CACHE.get(pc));
    }
  }
  return { known, failed };
}

function candidateScoreLabel(item, buyBox) {
  const s = buyBoxScoreOf(item, buyBox);
  if (s) return `Score ${s.score}`;
  return null;
}

function InboxPin({ count, status }) {
  const colour = status === 'shortlisted' ? '#087861' : status === 'dismissed' ? '#5b6660' : '#1855a5';
  return (
    <span className="nectar-pin" style={{ '--pin-colour': colour }}>
      <svg className="shrink-0" width={28} height={28} viewBox="0 0 32 32" aria-hidden="true">
        <circle fill={colour} cx="16" cy="16" r="16" />
        <text textAnchor="middle" fontWeight="bold" fontSize="15" x="16" y="21" fill="white">
          {count > 1 ? count : '•'}
        </text>
      </svg>
      {count > 1 && <span className="nectar-pin-count">{count}</span>}
    </span>
  );
}

function InboxMapPopup({ rows, search, buyBox, onConvert, onDismiss, busyId }) {
  return (
    <div className="max-h-60 divide-y divide-line overflow-y-auto text-ink">
      {rows.map((item) => {
        const l = item.listing || {};
        const matches = Object.values(item.matches || {}).sort((a, b) => b.at.localeCompare(a.at));
        const m = item.matches?.[search] || matches[0];
        const scoreText = candidateScoreLabel(item, buyBox);
        const facts = [l.postcode, l.beds != null && `${l.beds} bed`, l.propertyType, l.epc && `EPC ${l.epc}`]
          .filter(Boolean)
          .join(' · ');
        return (
          <div key={item.id} className="space-y-1.5 py-2 first:pt-0 last:pb-0">
            <div className="flex items-center justify-between gap-2 text-2xs text-muted">
              <span className="truncate">{l.website || 'Listing'}{m ? ` · ${miles(m.distance)}` : ''} · {ageOf(item)}</span>
              <span className="flex shrink-0 gap-1">
                <AuctionTag listing={l} />
                <Tag tone={item.status === 'shortlisted' ? 'success' : 'neutral'}>{item.status}</Tag>
              </span>
            </div>
            <div className="break-words text-sm font-semibold leading-snug text-ink">{l.address || 'Listing'}</div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <strong className="text-sm font-semibold tabular-nums text-ink">
                {l.askingPrice ? gbp(l.askingPrice) : 'Price unknown'}
              </strong>
              {scoreText && <Tag tone="accent">{scoreText}</Tag>}
            </div>
            {facts && <div className="text-2xs text-muted">{facts}</div>}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <Button onClick={() => navigate('/deal-inbox/' + encodeURIComponent(item.id))}>
                Inspect
              </Button>
              {item.deal_id ? (
                <a className={cx(link, 'text-xs')} href={'#/deal/' + item.deal_id}>
                  Open deal
                </a>
              ) : item.status !== 'dismissed' ? (
                <>
                  <Button
                    variant="primary"
                    disabled={busyId === item.id}
                    onClick={() => onConvert(item)}
                  >
                    {busyId === item.id ? 'Saving…' : 'Save to pipeline'}
                  </Button>
                  <Button
                    disabled={busyId === item.id}
                    onClick={() => onDismiss(item)}
                  >
                    Dismiss
                  </Button>
                </>
              ) : null}
              {safeUrl(l.url) && (
                <a href={safeUrl(l.url)} target="_blank" rel="noreferrer" className="ml-auto text-xs font-medium text-ink underline decoration-edge underline-offset-2">
                  Listing ↗
                </a>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function DealInboxMap({ items, search, reload }) {
  const { buyBox, syncNow } = useStore();
  const mapEl = useRef(null);
  const mapRef = useRef(null);
  const [locations, setLocations] = useState(null);
  const [retryLookup, setRetryLookup] = useState(0);
  const [retryTiles, setRetryTiles] = useState(0);
  const [tileError, setTileError] = useState(false);
  const [markers, setMarkers] = useState([]);
  const [preview, setPreview] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [actionError, setActionError] = useState(null);

  const key = useMemo(
    () => JSON.stringify(items.map((i) => ({ id: i.id, pc: i.listing?.postcode, lat: i.listing?.lat, lng: i.listing?.lng }))),
    [items],
  );

  useEffect(() => {
    const controller = new AbortController();
    geocodeInboxItems(items, { signal: controller.signal }).then((res) => {
      if (!controller.signal.aborted) setLocations({ ...res, key, retryLookup });
    });
    return () => controller.abort();
  }, [key, retryLookup, items]);

  const loading = locations?.key !== key || locations?.retryLookup !== retryLookup;

  const { groups, missing } = useMemo(() => {
    const known = locations?.known || new Map();
    const mapGroups = new Map();
    const miss = [];
    for (const item of items) {
      const pt = known.get(item.id);
      if (!pointValid(pt)) {
        miss.push(item);
        continue;
      }
      const k = `${pt.lat},${pt.lon}`;
      if (!mapGroups.has(k)) mapGroups.set(k, { key: k, point: pt, rows: [] });
      mapGroups.get(k).rows.push(item);
    }
    return { groups: [...mapGroups.values()], missing: miss };
  }, [items, locations]);

  useEffect(() => {
    if (!mapEl.current) return undefined;
    const view = L.map(mapEl.current, { scrollWheelZoom: false, attributionControl: true, fadeAnimation: false });
    mapRef.current = view;
    const layer = L.tileLayer(MAP_TILES, {
      maxZoom: 19,
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>',
    });
    layer.on('tileerror', () => setTileError(true)).addTo(view);
    const size = new ResizeObserver(() => view.invalidateSize({ animate: false }));
    size.observe(mapEl.current);
    view.on('click', () => setPreview(null));
    return () => {
      size.disconnect();
      view.remove();
      mapRef.current = null;
    };
  }, [retryTiles, groups.length]);

  useEffect(() => {
    const view = mapRef.current;
    if (!view) return undefined;
    setPreview(null);
    const points = groups.map((g) => [g.point.lat, g.point.lon]);
    if (points.length) view.fitBounds(points, { padding: [44, 55], animate: false, maxZoom: 15 });
    const pins = groups.map((group) => {
      const node = document.createElement('div');
      const marker = L.marker([group.point.lat, group.point.lon], {
        raiseOnHover: true,
        icon: L.divIcon({ className: 'nectar-marker', html: node, iconSize: [34, 42], iconAnchor: [17, 41] }),
      }).addTo(view);
      const show = () => setPreview(group);
      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        show();
      });
      marker.on('mouseover', show);
      return { node, group, marker };
    });
    setMarkers(pins);
    return () => {
      for (const pin of pins) pin.marker.remove();
    };
  }, [groups, retryTiles]);

  const popupContainer = useMemo(() => document.createElement('div'), []);
  useEffect(() => {
    const view = mapRef.current;
    if (!preview || !view) return undefined;
    const popup = L.popup({
      offset: [0, -37],
      autoPan: true,
      autoPanPadding: [20, 25],
      maxWidth: 280,
      minWidth: 210,
      closeOnClick: false,
    })
      .setLatLng([preview.point.lat, preview.point.lon])
      .setContent(popupContainer)
      .openOn(view);
    const closed = () => setPreview((p) => (p === preview ? null : p));
    popup.on('remove', closed);
    return () => {
      popup.off('remove', closed);
      popup.remove();
    };
  }, [preview, popupContainer, retryTiles]);

  const convertToPipeline = async (item) => {
    setBusyId(item.id);
    setActionError(null);
    try {
      await syncNow(false);
      const result = await api.patch('/api/research/inbox/' + item.id, {
        updated_at: item.updated_at,
        status: 'converted',
      });
      window.dispatchEvent(new Event('nectar:inbox'));
      if (result.deal_id) {
        await syncNow();
        navigate('/deal/' + result.deal_id);
      } else {
        await reload();
      }
    } catch (e) {
      setActionError(e);
    } finally {
      setBusyId(null);
    }
  };

  const dismissItem = async (item) => {
    setBusyId(item.id);
    setActionError(null);
    try {
      await api.patch('/api/research/inbox/' + item.id, {
        updated_at: item.updated_at,
        status: 'dismissed',
      });
      setPreview(null);
      window.dispatchEvent(new Event('nectar:inbox'));
      await reload();
    } catch (e) {
      setActionError(e);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card padded={false} className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2.5 sm:px-4">
        <div>
          <Heading as="h2">
            {loading
              ? 'Locating listings…'
              : `${items.length - missing.length} of ${items.length} listings on the map`}
          </Heading>
        </div>
      </div>
      {actionError && (
        <div className="border-b border-line p-3">
          <ErrorNotice error={actionError} onRetry={reload} />
        </div>
      )}
      {!loading && locations?.failed && (
        <Notice tone="warning">
          Some postcode lookups failed (offline or rate-limited).{' '}
          <TextButton tone="inherit" onClick={() => setRetryLookup((n) => n + 1)}>
            Try again
          </TextButton>
        </Notice>
      )}
      {tileError && (
        <div role="status" className="border-b border-line bg-amber-50 px-3 py-2 text-xs text-ink">
          Some map tiles are unavailable.{' '}
          <TextButton
            onClick={() => {
              setTileError(false);
              setRetryTiles((n) => n + 1);
            }}
          >
            Retry map
          </TextButton>
        </div>
      )}
      {loading ? (
        <div className="p-3 sm:p-4 text-sm text-muted">Locating postcodes…</div>
      ) : groups.length === 0 ? (
        <p className="p-3 sm:p-4 text-sm text-muted">No coordinates available for these listings.</p>
      ) : (
        <div className="grid min-w-0 overflow-hidden lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="relative isolate min-w-0">
            <div
              ref={mapEl}
              role="region"
              aria-label="Map of Deal Inbox candidates"
              className="nectar-map h-[400px] w-full sm:h-[500px] lg:h-[540px]"
            />
            {markers.map(({ node, group }) =>
              createPortal(<InboxPin count={group.rows.length} status={group.rows[0]?.status} />, node, group.key),
            )}
            {preview &&
              createPortal(
                <InboxMapPopup
                  rows={preview.rows}
                  search={search}
                  buyBox={buyBox}
                  onConvert={convertToPipeline}
                  onDismiss={dismissItem}
                  busyId={busyId}
                />,
                popupContainer,
              )}
            <div className="absolute right-3 top-3 z-[500]">
              <Button
                onClick={() => {
                  setPreview(null);
                  const pts = groups.map((g) => [g.point.lat, g.point.lon]);
                  if (pts.length && mapRef.current) mapRef.current.fitBounds(pts, { padding: [44, 55], animate: false, maxZoom: 15 });
                }}
              >
                Fit all
              </Button>
            </div>
          </div>
          <div className="max-h-[340px] min-w-0 divide-y divide-line overflow-y-auto border-t border-line lg:max-h-[540px] lg:border-l lg:border-t-0">
            {groups.map((g) =>
              g.rows.map((item) => {
                const l = item.listing || {};
                const scoreText = candidateScoreLabel(item, buyBox);
                return (
                  <div key={item.id} className={cx('p-3', preview === g ? 'bg-brand-soft' : 'bg-surface')}>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between gap-2 text-left text-xs text-muted hover:underline"
                      onClick={() => {
                        mapRef.current?.setView([g.point.lat, g.point.lon], Math.max(15, mapRef.current.getZoom()), { animate: false });
                        setPreview(g);
                      }}
                    >
                      <span className="truncate">{l.postcode || 'Located'} · {l.website || 'Listing'}</span>
                      <span className="shrink-0 text-brand">Locate</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('/deal-inbox?item=' + encodeURIComponent(item.id))}
                      className="mt-1 block text-left text-sm font-semibold text-ink hover:text-brand hover:underline"
                    >
                      {l.address}
                    </button>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                      <span className="font-semibold text-ink tabular-nums">
                        {l.askingPrice ? gbp(l.askingPrice) : 'Price unknown'}
                      </span>
                      {scoreText && <span>· {scoreText}</span>}
                      <AuctionTag listing={l} />
                    </div>
                  </div>
                );
              }),
            )}
          </div>
        </div>
      )}
      {!loading && missing.length > 0 && (
        <details className="border-t border-line p-3 text-sm" open={!groups.length}>
          <summary>
            Missing or unrecognised postcodes ({missing.length})
          </summary>
          <div className="mt-2 flex flex-wrap gap-3">
            {missing.map((item) => (
              <TextButton
                key={item.id}
                onClick={() => navigate('/deal-inbox?item=' + encodeURIComponent(item.id))} className="text-left"
              >
                {item.listing?.address || 'Listing'} ({item.listing?.postcode || 'no postcode'})
              </TextButton>
            ))}
          </div>
        </details>
      )}
      <div className="border-t border-line p-3 text-xs text-muted">
        Postcode coordinates from{' '}
        <a href="https://postcodes.io" target="_blank" rel="noreferrer" className="underline">
          Postcodes.io
        </a>
        . Map tiles © OpenStreetMap contributors.
      </div>
    </Card>
  );
}
