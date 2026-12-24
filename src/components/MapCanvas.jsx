import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './dealMap.css';
import { Button, TextButton, cx } from './ui.jsx';
import { mapLocations } from '../lib/dealMap.js';

const tiles = import.meta.env.VITE_DEAL_MAP_TILES || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const NONE = new Map();

/** Approximate postcode centres for the rows. Only postcodes leave the app. */
export function useLocations(rows) {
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
  const loading = locations?.key !== key || locations.retry !== retry;
  return { loading, known: locations?.known || NONE, failed: Boolean(locations?.failed), retry: () => refresh((n) => n + 1) };
}

function fit(map, groups) {
  const points = groups.map((g) => [g.point.lat, g.point.lon]);
  if (points.length) map.fitBounds(points, { padding: [44, 55], animate: false, maxZoom: 15 });
}

/**
 * Pins on a map with a list beside it, for deals and for properties. Rows are { deal, … }, where
 * `deal` is any record with an id and a postcode.
 * Pin({ rows }) and Preview({ rows }) draw one place, Item({ row, onLocate }) one line of the list,
 * and say(row) names a row for a screen reader.
 */
export default function MapCanvas({ groups, label, say, Pin, Preview, Item }) {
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
      el.setAttribute('aria-label', group.rows.map(say).join(', '));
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
          <TextButton
            onClick={() => {
              setTileError(false);
              setRetry((n) => n + 1);
            }}
          >
            Retry map
          </TextButton>
        </div>
      )}
      <div className="grid min-w-0 overflow-hidden lg:grid-cols-[minmax(0,1fr)_288px]">
        <div className="relative isolate min-w-0">
          <div
            ref={element}
            role="region"
            aria-label={label}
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
            g.rows.map((row) => (
              <div key={row.deal.id} className={cx('p-3', preview === g ? 'bg-brand-soft' : 'bg-surface')}>
                <Item
                  row={row}
                  onLocate={() => {
                    map.current.setView([g.point.lat, g.point.lon], Math.max(15, map.current.getZoom()), {
                      animate: false,
                    });
                    setPreview(g);
                    if (element.current.getBoundingClientRect().bottom < 240)
                      element.current.scrollIntoView({ block: 'center' });
                  }}
                />
              </div>
            )),
          )}
        </div>
      </div>
    </>
  );
}
