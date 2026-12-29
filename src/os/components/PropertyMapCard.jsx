import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Card } from '../../components/ui.jsx';
import { lookupPostcode } from '../../lib/data/postcodes.js';
import { Loading } from '../components.jsx';

const OSM_TILES = import.meta.env.VITE_DEAL_MAP_TILES || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

export default function PropertyMapCard({ p }) {
  const [state, setState] = useState({ status: p.postcode ? 'loading' : 'missing', loc: null, error: '' });
  const [tileError, setTileError] = useState(false);
  const elRef = useRef(null);

  useEffect(() => {
    const pc = (p.postcode || '').trim();
    if (!pc) {
      setState({ status: 'missing', loc: null, error: '' });
      return undefined;
    }
    const ctrl = new AbortController();
    setState({ status: 'loading', loc: null, error: '' });
    setTileError(false);
    lookupPostcode(pc, { signal: ctrl.signal })
      .then((loc) => {
        if (ctrl.signal.aborted) return;
        if (!loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lon)) {
          setState({ status: 'error', loc: null, error: `Postcode “${pc}” was not found.` });
        } else {
          setState({ status: 'ready', loc, error: '' });
        }
      })
      .catch((e) => {
        if (ctrl.signal.aborted) return;
        setState({ status: 'error', loc: null, error: e.message || 'Could not reach postcodes.io.' });
      });
    return () => ctrl.abort();
  }, [p.postcode]);

  useEffect(() => {
    if (state.status !== 'ready' || !state.loc || !elRef.current) return undefined;
    const { lat, lon, postcode } = state.loc;
    const map = L.map(elRef.current, {
      center: [lat, lon],
      zoom: 15,
      scrollWheelZoom: false,
      attributionControl: true,
      fadeAnimation: false,
    });
    const tiles = L.tileLayer(OSM_TILES, {
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors',
    });
    tiles.on('tileerror', () => setTileError(true)).addTo(map);
    const pinHtml =
      '<svg width="26" height="34" viewBox="0 0 26 34" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M13 0C5.8 0 0 5.8 0 13c0 9.6 13 21 13 21s13-11.4 13-21C26 5.8 20.2 0 13 0z" fill="#C2410C" stroke="#ffffff" stroke-width="2"/>' +
      '<circle cx="13" cy="13" r="4.5" fill="#FFF0EA"/>' +
      '</svg>';
    const marker = L.marker([lat, lon], {
      icon: L.divIcon({
        className: 'nectar-property-pin',
        html: pinHtml,
        iconSize: [26, 34],
        iconAnchor: [13, 34],
        popupAnchor: [0, -30],
      }),
    }).addTo(map);
    marker.bindPopup(`<strong>${String(p.name || '').replace(/</g, '&lt;')}</strong><br/>${String(p.address || postcode || '').replace(/</g, '&lt;')}`);
    const ro = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    ro.observe(elRef.current);
    return () => {
      ro.disconnect();
      map.remove();
    };
  }, [state.status, state.loc, p.name, p.address]);

  const subtitle = state.loc
    ? [state.loc.postcode, state.loc.district].filter(Boolean).join(' · ')
    : p.postcode || 'No postcode set';

  return (
    <Card title="Location" subtitle={subtitle}>
      {state.status === 'missing' && (
        <p className="text-sm text-muted">Add a postcode in Edit to show this property on a map.</p>
      )}
      {state.status === 'loading' && <Loading />}
      {state.status === 'error' && (
        <div className="space-y-2 text-sm text-muted">
          <p>Map unavailable. Check the postcode or your connection.</p>
          {p.postcode && (
            <a
              href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(p.postcode)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-block text-xs font-medium text-ink underline decoration-edge underline-offset-2"
            >
              Search OpenStreetMap ↗
            </a>
          )}
        </div>
      )}
      {state.status === 'ready' && (
        <div className="space-y-2">
          <div ref={elRef} className="relative isolate h-52 w-full overflow-hidden rounded-md border border-line bg-paper" />
          {tileError && (
            <p className="text-xs text-muted">
              Map tiles could not load (offline or blocked). Coordinates: {state.loc.lat.toFixed(4)}, {state.loc.lon.toFixed(4)}.
            </p>
          )}
        </div>
      )}
    </Card>
  );
}
