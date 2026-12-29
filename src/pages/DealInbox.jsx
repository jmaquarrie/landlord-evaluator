import { useEffect, useMemo, useRef, useState } from 'react';
import { ukToday } from '../lib/ukDate.js';
import { safeUrl } from '../lib/safeUrl.js';
import { createPortal } from 'react-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '../components/dealMap.css';
import { Button, Card, Chip, EmptyState, Modal, Notice, Segmented, Select, Tag, cx, IconButton, TextButton, Heading } from '../components/ui.jsx';
import { Info } from '../components/Info.jsx';
import { gbp } from '../lib/format.js';
import { filterName, listingAge, listingAgeLabel, pointValid, postcodeOf, summariseRules } from '../lib/research.js';
import { api, useLoad } from '../os/api.js';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../os/components.jsx';
import ListBar, { ListFrame } from '../os/components/ListBar.jsx';
import { useResearch, whenResearch } from '../os/research.js';
import { OwnerOnly, useSession } from '../os/session.jsx';
import { hashQuery, navigate } from '../router.js';
import { isAuction } from '../lib/signals.js';
import { useStore } from '../state/store.jsx';
import { apiBase, getServerConfig } from '../state/sync.js';

const MAP_TILES = import.meta.env.VITE_DEAL_MAP_TILES || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const POSTCODE_CACHE = new Map();

const tabs = [
  ['new', 'New'],
  ['shortlisted', 'Shortlisted'],
  ['dismissed', 'Dismissed'],
  ['converted', 'Converted'],
];
const link = 'font-medium text-ink underline decoration-edge underline-offset-2';
const miles = (m) =>
  m == null ? 'Unknown distance' : m === 0 ? 'Same postcode' : (m < 0.1 ? '<0.1' : m.toFixed(1)) + ' mi';
const postcodePrefix = (pc) => String(pc || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);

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

function buyBoxScoreOf(item, buyBox) {
  const aiScore = item.score ?? item.listing?.buyBoxScore ?? item.listing?.score;
  if (aiScore != null && Number.isFinite(Number(aiScore))) {
    return { score: Math.max(0, Math.min(100, Math.round(Number(aiScore)))), source: 'AI', reason: item.listing?.buyBoxReason || null };
  }
  const l = item.listing || {};
  const parts = [];
  let earned = 0;
  let possible = 0;
  const price = Number(l.askingPrice) || 0;
  if (price > 0 && buyBox?.maxPrice > 0) {
    possible += 45;
    if (price <= buyBox.maxPrice) {
      earned += 45;
      parts.push('Within max price');
    } else {
      const over = (price - buyBox.maxPrice) / buyBox.maxPrice;
      earned += Math.max(0, Math.round(45 * (1 - over * 2)));
      parts.push(`${gbp(price - buyBox.maxPrice)} over max price`);
    }
  }
  if (buyBox?.areas?.length && l.postcode) {
    possible += 30;
    const pc = String(l.postcode).toUpperCase().replace(/\s+/g, '');
    const match = buyBox.areas.some((a) => pc.startsWith(String(a).toUpperCase().replace(/\s+/g, '')));
    if (match) { earned += 30; parts.push('In target area'); }
    else parts.push('Outside target areas');
  }
  if (l.epc) {
    possible += 15;
    if (['A', 'B', 'C'].includes(l.epc)) { earned += 15; parts.push(`EPC ${l.epc}`); }
    else if (['D', 'E'].includes(l.epc)) { earned += 9; parts.push(`EPC ${l.epc}`); }
    else { earned += 3; parts.push(`EPC ${l.epc}`); }
  }
  if (l.beds != null) {
    possible += 10;
    earned += l.beds >= 2 ? 10 : 6;
  }
  if (possible === 0) return null;
  return { score: Math.max(0, Math.min(100, Math.round((earned / possible) * 100))), source: 'Buy box', reason: parts.join(' · ') || null };
}

function candidateScoreLabel(item, buyBox) {
  const s = buyBoxScoreOf(item, buyBox);
  if (s) return `Score ${s.score}`;
  return null;
}

const SCORE_RING_C = 2 * Math.PI * 15;
function BuyBoxScoreRing({ score, reason, source }) {
  const tone = score >= 75 ? 'text-emerald-600' : score >= 45 ? 'text-amber-500' : 'text-rose-600';
  return (
    <span
      role="img"
      aria-label={`${source || 'Buy box'} score ${score} out of 100`}
      title={reason ? `${source || 'Buy box'} score ${score}/100 · ${reason}` : `${source || 'Buy box'} score ${score}/100`}
      className="relative inline-flex h-11 w-11 shrink-0 items-center justify-center"
    >
      <svg viewBox="0 0 36 36" className={cx('absolute inset-0 -rotate-90', tone)} fill="none" strokeWidth="3.5" aria-hidden="true">
        <circle cx="18" cy="18" r="15" stroke="currentColor" opacity="0.2" />
        <circle cx="18" cy="18" r="15" stroke="currentColor" strokeLinecap="round" strokeDasharray={`${(SCORE_RING_C * score) / 100} ${SCORE_RING_C}`} />
      </svg>
      <span className="text-xs font-semibold tabular-nums text-ink">{score}</span>
    </span>
  );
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

/** How old the listing is, wherever one shows (F-581). */
const ageOf = (item) => listingAgeLabel(listingAge(item.listing || {}, { first: item.first_seen_at, last: item.last_seen_at }, ukToday()));

/** Sold by auction: different fees, deposits and deadlines, so it is marked wherever a listing shows (F-468). */
function AuctionTag({ listing }) {
  return isAuction(listing) ? <Tag tone="warning" title="The listing says this is sold by auction">Auction</Tag> : null;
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
              <Button
               
                onClick={() => navigate('/deal-inbox/' + encodeURIComponent(item.id))}
              >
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

function DealInboxMap({ items, search, reload }) {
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
        <div className="p-5 text-sm text-muted">Locating postcodes…</div>
      ) : groups.length === 0 ? (
        <p className="p-5 text-sm text-muted">No coordinates available for these listings.</p>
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

function CandidatePhoto({ candidateId, photo, className, onClick }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let live = true;
    let objectUrl = null;
    const cfg = getServerConfig();
    fetch(`${apiBase(cfg.url)}/api/research/inbox/${candidateId}/photo/${encodeURIComponent(photo.filename)}`, {
      headers: cfg.token ? { authorization: `Bearer ${cfg.token}` } : {},
    })
      .then((r) => (r.ok ? r.blob() : null))
      .then((blob) => {
        if (blob && live) {
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [candidateId, photo.filename]);

  if (!url) {
    return <div className={cx('animate-pulse rounded-md border border-line bg-paper', className)} aria-hidden="true" />;
  }
  if (onClick) {
    return (
      <button type="button" onClick={() => onClick(url)} className="shrink-0 overflow-hidden rounded-md border border-line transition hover:border-brand">
        <img src={url} alt="" className={cx('object-cover', className)} />
      </button>
    );
  }
  return <img src={url} alt="" className={cx('rounded-md object-contain', className)} />;
}

function Candidate({ item, search, reload, onBlacklisted }) {
  const { buyBox, syncNow } = useStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [created, setCreated] = useState(null);
  const [galleryIndex, setGalleryIndex] = useState(null);
  const l = item.listing;
  const photos = Array.isArray(item.photos) ? item.photos : [];
  const matches = Object.values(item.matches).sort((a, b) => b.at.localeCompare(a.at));
  const m = item.matches[search] || matches[0];
  const move = async (status) => {
    setBusy(true);
    setError(null);
    try {
      if (status === 'converted') await syncNow(false);
      const result = await api.patch('/api/research/inbox/' + item.id, { updated_at: item.updated_at, status });
      window.dispatchEvent(new Event('nectar:inbox'));
      if (result.deal_id) {
        setCreated(result.deal_id);
        await syncNow();
        navigate('/deal/' + result.deal_id);
      } else await reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const blacklist = async () => {
    const prefix = postcodePrefix(l.postcode);
    if (prefix.length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post('/api/research/blacklist', { postcode: l.postcode, prefix, candidateId: item.id });
      window.dispatchEvent(new Event('nectar:inbox'));
      onBlacklisted?.(res);
      await reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const converted = created || item.deal_id;
  const reduction = item.price_history.at(-1);
  const prefix = postcodePrefix(l.postcode);
  const matchScore = buyBoxScoreOf(item, buyBox);
  const overBox = l.askingPrice - buyBox.maxPrice;
  const priceNote = matchScore?.reason || (l.askingPrice > 0 && buyBox.maxPrice > 0 ? (overBox > 0 ? `${gbp(overBox)} above buy box` : 'Within buy box price') : null);
  return (
    <Card className="min-w-0 break-words">
      {photos.length > 0 && (
        <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
          {photos.map((p, idx) => (
            <CandidatePhoto
              key={p.filename}
              candidateId={item.id}
              photo={p}
              className="h-20 w-28"
              onClick={() => setGalleryIndex(idx)}
            />
          ))}
        </div>
      )}
      {/* On a phone the price sits under the score, so the address gets the rest of the width (F-555). */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-xs text-muted">
            {l.website} · <span className="font-medium text-ink">{ageOf(item)}</span> · Found {whenResearch(item.first_seen_at)}
          </div>
          <Heading size="title" className="mt-1">{l.address}</Heading>
          <p className="text-sm text-muted">
            {[
              l.postcode,
              l.propertyType,
              l.beds == null ? 'Beds unknown' : l.beds + ' bed',
              l.baths == null ? 'Baths unknown' : l.baths + ' bath',
              'EPC ' + (l.epc || 'unknown'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <div className="flex max-w-[45%] shrink-0 flex-col items-end gap-1 text-right sm:max-w-[50%] sm:flex-row sm:items-start sm:gap-2.5">
          {matchScore && (
            <BuyBoxScoreRing score={matchScore.score} source={matchScore.source} reason={matchScore.reason} />
          )}
          <div>
            <strong className="font-display text-xl tabular-nums">
              {l.askingPrice ? gbp(l.askingPrice) : 'Price unknown'}
            </strong>
            {reduction && <div className="text-xs text-muted">Previously {gbp(reduction.was)}</div>}
            {priceNote && <div className="hidden text-xs text-muted sm:block">{priceNote}</div>}
          </div>
        </div>
      </div>
      {priceNote && <p className="mt-1.5 text-xs text-muted sm:hidden">{priceNote}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <AuctionTag listing={l} />
        <Tag tone="accent">
          {miles(m.distance)} · {m.postcode}
        </Tag>
        {matches.length > 1 && <Tag>{matches.length} searches</Tag>}
        {m.ignored.map((k) => (
          <Tag key={k} tone="warning">
            {filterName(k)} missing
          </Tag>
        ))}
      </div>
      <details className="mt-3 text-sm">
        <summary>Why this matched · {m.name}</summary>
        <div className="mt-2 space-y-2 rounded-lg bg-paper p-3">
          {matches.map((x) => (
            <div key={x.searchId} className="text-xs">
              <strong>{x.name}</strong> · {x.radius} mi from {x.postcode} · {whenResearch(x.at)}
              <p>
                {miles(x.distance)}{' '}
                {x.distanceSource === 'website'
                  ? 'as reported by the site'
                  : x.distanceSource === 'postcode'
                    ? 'between postcode centres'
                    : 'allowed by this search'}
              </p>
              {x.rules && <p className="my-1 text-muted">{summariseRules(x.rules).slice(1).join(' · ')}</p>}
              {x.distanceText && <p>“{x.distanceText}”</p>}
              {x.ignored.length > 0 && (
                <p>Included without {x.ignored.map((k) => filterName(k).toLowerCase()).join(', ')}.</p>
              )}
              {safeUrl(x.url) && (
                <a className={link} href={safeUrl(x.url)} target="_blank" rel="noreferrer">
                  Check listing ↗
                </a>
              )}
            </div>
          ))}
          <p className="text-xs text-muted">Reported excerpt · check against the original listing</p>
          <blockquote className="border-l-2 border-brand pl-3">“{l.quote}”</blockquote>
          {l.agent && <p>{l.agent}</p>}
          {item.price_history.map((p, i) => (
            <p key={i} className="text-xs">
              {p.on} · {gbp(p.was)} → {gbp(p.price)}
            </p>
          ))}
        </div>
      </details>
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
        {converted ? (
          <a className={link} href={'#/deal/' + converted}>
            Open deal
          </a>
        ) : item.status === 'converted' ? (
          <span className="text-muted">Deal no longer available</span>
        ) : item.status === 'dismissed' ? (
          <Button disabled={busy} onClick={() => move('new')}>
            Restore to inbox
          </Button>
        ) : (
          <>
            <Button variant="primary" disabled={busy} onClick={() => move('converted')}>
              Convert to deal
            </Button>
            <Button disabled={busy} onClick={() => move(item.status === 'new' ? 'shortlisted' : 'new')}>
              {item.status === 'new' ? 'Shortlist' : 'Move to new'}
            </Button>
            <Button disabled={busy} onClick={() => move('dismissed')}>
              Dismiss
            </Button>
            {prefix.length >= 2 && (
              <Button disabled={busy} onClick={blacklist} title={`Blacklist postcode prefix ${prefix}`}>
                Blacklist postcode ({prefix})
              </Button>
            )}
          </>
        )}
        {safeUrl(l.url) && (
          <a href={safeUrl(l.url)} target="_blank" rel="noreferrer" className={cx(link, 'sm:ml-auto')}>
            View listing ↗
          </a>
        )}
      </div>
      <ErrorNotice error={error} onRetry={reload} />
      {galleryIndex !== null && photos[galleryIndex] && (
        <Modal
          open
          wide
          title={`${l.address} · Photo ${galleryIndex + 1} of ${photos.length}`}
          onClose={() => setGalleryIndex(null)}
          footer={
            photos.length > 1 && (
              <>
                <Button onClick={() => setGalleryIndex((galleryIndex - 1 + photos.length) % photos.length)}>Previous</Button>
                <Button onClick={() => setGalleryIndex((galleryIndex + 1) % photos.length)}>Next</Button>
              </>
            )
          }
        >
          <div className="flex justify-center bg-paper p-2 rounded-lg">
            <CandidatePhoto candidateId={item.id} photo={photos[galleryIndex]} className="max-h-[70vh] w-full" />
          </div>
        </Modal>
      )}
    </Card>
  );
}

function Inbox({ item }) {
  const searches = useResearch();
  const query = hashQuery();
  const search = query.search || '';
  const run = query.run || ''; // only what one run of a search found (F-490)
  const status = tabs.some(([k]) => k === query.status) ? query.status : 'new';
  const offset = /^\d{1,7}$/.test(query.offset) ? Number(query.offset) : 0;
  const go = (changes) => navigate('/deal-inbox?' + new URLSearchParams({ search, status, offset: 0, ...(run && { run }), ...changes }));
  const jobs = searches.data?.jobs || [];
  const stamp = jobs.map((j) => j.id + ':' + j.runs[0]?.finished_at).join(',');
  const items = useLoad(
    () => api.get('/api/research/inbox', { search, status, offset, item, run: run || undefined }),
    JSON.stringify([run, search, status, offset, stamp, item]),
  );
  const [busyAction, setBusyAction] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [undoBanner, setUndoBanner] = useState(null);
  const [blacklistNote, setBlacklistNote] = useState('');
  const [view, setView] = useState(() => {
    try {
      const saved = localStorage.getItem('nectaros:deal-inbox-view');
      return saved === 'map' ? 'map' : 'list';
    } catch {
      return 'list';
    }
  });
  const setLayoutView = (next) => {
    setView(next);
    try {
      localStorage.setItem('nectaros:deal-inbox-view', next);
    } catch {
      // Private browsing may limit storage.
    }
  };
  const [excludeAuctions, setExcludeAuctions] = useState(() => {
    try {
      return localStorage.getItem('nectaros:deal-inbox-exclude-auctions') === '1';
    } catch {
      return false;
    }
  });
  const setAuctionFilter = (next) => {
    setExcludeAuctions(next);
    try {
      localStorage.setItem('nectaros:deal-inbox-exclude-auctions', next ? '1' : '0');
    } catch {
      // Private browsing may limit storage.
    }
  };
  const visibleCandidates = items.data?.items
    ? (excludeAuctions && !item ? items.data.items.filter((c) => !isAuction(c.listing || {})) : items.data.items)
    : [];

  const counts = items.data?.counts || {};
  const total = counts[status] || 0;
  const reload = () => Promise.all([items.reload(), searches.reload()]);
  const running = jobs.filter((j) => j.running_id);
  const blacklisted = searches.data?.defaults?.blacklistedPostcodes || [];

  const activeUndo = undoBanner || items.data?.recentDismissBatch;
  const showUndo =
    activeUndo &&
    activeUndo.count > 0 &&
    activeUndo.batchId &&
    (!activeUndo.expiresAt || Date.parse(activeUndo.expiresAt) > Date.now());

  const dismissAll = async () => {
    setBusyAction(true);
    setActionError(null);
    try {
      const res = await api.post('/api/research/inbox/dismiss-all', { search: search || null, run: run || null });
      window.dispatchEvent(new Event('nectar:inbox'));
      if (res.dismissedCount > 0) {
        setUndoBanner({ batchId: res.batchId, count: res.dismissedCount, expiresAt: res.expiresAt });
      }
      await reload();
    } catch (e) {
      setActionError(e);
    } finally {
      setBusyAction(false);
    }
  };

  const undoDismiss = async () => {
    if (!activeUndo?.batchId) return;
    setBusyAction(true);
    setActionError(null);
    try {
      await api.post('/api/research/inbox/undo-dismiss', { batchId: activeUndo.batchId });
      setUndoBanner(null);
      window.dispatchEvent(new Event('nectar:inbox'));
      await reload();
    } catch (e) {
      setActionError(e);
    } finally {
      setBusyAction(false);
    }
  };

  const removeBlacklist = async (prefix) => {
    setBusyAction(true);
    setActionError(null);
    try {
      await api.del('/api/research/blacklist/' + encodeURIComponent(prefix));
      setBlacklistNote(`Removed ${prefix} from postcode blacklist.`);
      await searches.reload();
    } catch (e) {
      setActionError(e);
    } finally {
      setBusyAction(false);
    }
  };

  const sharedQuery = hashQuery();
  const clipUrl = sharedQuery.clipUrl || '';
  const clipTitle = sharedQuery.clipTitle || '';
  const [sharedDismissed, setSharedDismissed] = useState(false);

  return (
    <div className="space-y-3 sm:space-y-4">
      {clipUrl && !sharedDismissed && (
        <Notice tone="info">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 flex-1 break-all text-xs">
              Shared link: <strong>{clipTitle || clipUrl}</strong>
            </span>
            <div className="ml-auto flex shrink-0 flex-nowrap items-center gap-1.5">
              <Button onClick={() => setSharedDismissed(true)}>Close</Button>
              <Button onClick={() => { window.open(clipUrl, '_blank', 'noreferrer'); }}>Open</Button>
              <Button variant="primary" onClick={() => { navigate(`/deals?newUrl=${encodeURIComponent(clipUrl)}`); setSharedDismissed(true); }}>
                Add to deals
              </Button>
            </div>
          </div>
        </Notice>
      )}
      <PageHeader
        title="Opportunities"
        info="Review Hermes findings before adding a Lead. Check the listing for changes and missing details."
        actions={
          <>
            {!item && (
              <Segmented
               
                label="View"
                value={view}
                onChange={setLayoutView}
                options={[
                  { value: 'list', label: 'List' },
                  { value: 'map', label: 'Map' },
                ]}
              />
            )}
          </>
        }
        refresh={{ busy: items.loading, onClick: reload }}
        menu={[!item && status === 'new' && (counts.new || 0) > 0 && { label: 'Dismiss all', danger: true, disabled: busyAction || items.loading, onClick: dismissAll }]}
      />
      <ListFrame className="mb-3 sm:mb-4">
        <ListBar
          view={!item ? {
            title: 'Layout',
            label: view === 'map' ? 'Map' : 'List',
            icon: view === 'map' ? 'map' : 'list',
            items: [
              { label: 'List', icon: 'list', selected: view === 'list', onClick: () => setLayoutView('list') },
              { label: 'Map', icon: 'map', selected: view === 'map', onClick: () => setLayoutView('map') },
            ],
          } : undefined}
          filters={[
            {
              key: 'status',
              label: 'Status',
              value: item ? (items.data?.items[0]?.status || status) : status,
              off: 'new',
              options: tabs.map(([key, name]) => ({ value: key, label: `${name} (${counts[key] || 0})` })),
              onChange: (key) => go({ status: key }),
            },
            {
              key: 'search',
              label: 'Search',
              value: search,
              off: '',
              options: [
                { value: '', label: 'All searches' },
                ...jobs.map((j) => ({
                  value: j.id,
                  label: j.config.name + ' · ' + j.config.postcode + (j.archived ? ' (archived)' : ''),
                })),
              ],
              onChange: (next) => go({ search: next }),
            },
            !item && {
              key: 'auctions',
              label: 'Auctions',
              value: excludeAuctions ? 'exclude' : '',
              off: '',
              options: [
                { value: '', label: 'Include auctions' },
                { value: 'exclude', label: 'Exclude auctions' },
              ],
              onChange: (next) => setAuctionFilter(next === 'exclude'),
            },
          ].filter(Boolean)}
          onClear={search || status !== 'new' || excludeAuctions ? () => { setAuctionFilter(false); go({ status: 'new', search: '' }); } : undefined}
          facts={items.data?.found == null ? undefined : `${(excludeAuctions && !item ? visibleCandidates.length : items.data.found).toLocaleString('en-GB')} opportunities`}
        >
          <span className="hidden shrink-0 items-center gap-1 text-xs text-muted xl:inline-flex">
            <Info>Current new and shortlisted opportunities {search ? 'for this search.' : 'across all searches.'}</Info>
          </span>
        </ListBar>
        {(blacklisted.length > 0 || (run && !item) || item || running.length > 0) && (
          <div className="space-y-2 border-b border-line bg-paper/40 px-3 py-2 text-xs sm:px-5">
            {blacklisted.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-muted">Blacklisted postcodes:</span>
                {blacklisted.map((prefix) => (
                  <span key={prefix} className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 font-medium text-ink">
                    {prefix}
                    <IconButton icon="close" label={`Remove blacklisted postcode ${prefix}`} tone="danger" disabled={busyAction} onClick={() => removeBlacklist(prefix)} className="ml-0.5" />
                  </span>
                ))}
              </div>
            )}
            {run && !item && (
              <p className="text-sm leading-snug">
                Found by {items.data?.run ? `${items.data.run.name}, ${whenResearch(items.data.run.started_at)}` : 'one search'}.{' '}
                <a className={link} href="#/deal-inbox">
                  Show every search
                </a>
              </p>
            )}
            {item && (
              <p className="text-sm leading-snug">
                Viewing one listing.{' '}
                <a className={link} href="#/deal-inbox">
                  Return to all new listings
                </a>
              </p>
            )}
            {!!running.length && (
              <p role="status" className="text-xs leading-snug text-muted">
                Searching · {running.map((j) => j.config.name).join(', ')}
              </p>
            )}
          </div>
        )}
      </ListFrame>
      {showUndo && (
        <Notice tone="warning">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Dismissed {activeUndo.count} {activeUndo.count === 1 ? 'deal' : 'deals'} · Undo available for 30 minutes
            </span>
            <Button disabled={busyAction} onClick={undoDismiss}>
              Undo
            </Button>
          </div>
        </Notice>
      )}
      {blacklistNote && <Notice tone="neutral">{blacklistNote}</Notice>}
      <ErrorNotice error={actionError || items.error || searches.error} onRetry={reload} />
      {!items.data && items.loading ? (
        <Loading />
      ) : items.data?.items.length > 0 && visibleCandidates.length === 0 ? (
        <div className="panel p-3 sm:p-4 text-center text-sm text-muted">
          No non-auction listings on this page.{' '}
          <TextButton onClick={() => setAuctionFilter(false)}>Include auctions</TextButton>
        </div>
      ) : visibleCandidates.length > 0 ? (
        !item && view === 'map' ? (
          <DealInboxMap items={visibleCandidates} search={search} reload={reload} />
        ) : (
          <div className="grid items-start gap-3 xl:grid-cols-2">
            {visibleCandidates.map((candidate) => (
              <Candidate
                key={candidate.id}
                item={candidate}
                search={search}
                reload={reload}
                onBlacklisted={(res) =>
                  setBlacklistNote(`Blacklisted ${res.prefix}${res.dismissedCount ? ` and dismissed ${res.dismissedCount} matching deal(s)` : ''}.`)
                }
              />
            ))}
          </div>
        )
      ) : (
        !items.error &&
        !searches.error && (
          <Card>
            <EmptyState
              title={!jobs.length ? 'Find properties by postcode' : 'No listings here yet'}
              body={
                !jobs.length
                  ? 'Choose websites, property criteria and a Hermes agent to start your first search.'
                  : 'Change the search or review the latest site reports in Deal research.'
              }
              action={
                <OwnerOnly>
                  <Button onClick={() => navigate('/settings/deals')}>
                    {!jobs.length ? 'Set up deal research' : 'View searches'}
                  </Button>
                </OwnerOnly>
              }
            />
          </Card>
        )
      )}
      {!item && (offset > 0 || total > 40) && (
        <div className="flex items-center justify-between text-sm">
          <Button disabled={!offset} onClick={() => go({ offset: Math.max(0, offset - 40) })}>
            Previous
          </Button>
          {offset + 1}–{Math.min(offset + 40, total)} of {total}
          <Button disabled={offset + 40 >= total} onClick={() => go({ offset: offset + 40 })}>
            Next
          </Button>
        </div>
      )}
    </div>
  );
}

export default function DealInbox({ item }) {
  const session = useSession();
  return (
    <RequireServer title="Opportunities">
      {session.isOwner ? <Inbox item={item} /> : <Notice>Only the owner can review new listings.</Notice>}
    </RequireServer>
  );
}
