import { useEffect, useMemo, useRef, useState } from 'react';
import { along, cellKey, distance, extent, fraction, snap, wallKey, wallLength } from '../../lib/floorPlan.js';
import { Button } from '../../components/ui.jsx';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
const line = (a, b) => ({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
const ink = '#213b40',
  accent = '#008368';
// Keep dimensions away from T-junctions, even if the crossing wall is drawn later.
function dimensionPosition(wall, walls) {
  for (const t of [0.5, 0.35, 0.65, 0.25, 0.75]) {
    const p = along(wall, t);
    if (walls.every(other => wall === other || distance(p, along(other, fraction(other, p))) > 0.4)) return t;
  }
  return 0.5;
}

function Wall({ wall, colour, selected, scale, dimension }) {
  const { a, b } = wall;
  const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  const length = wallLength(wall);
  const labelPosition = length * dimension;
  return (
    <g transform={`translate(${a.x} ${a.y}) rotate(${angle})`}>
      {selected && <line x2={length} stroke="#57d7b0" strokeWidth=".34" strokeLinecap="round" />}
      <line x2={length} stroke={ink} strokeWidth=".17" strokeLinecap="round" />
      {colour && <line x2={length} stroke={colour} strokeWidth=".115" />}
      {wall.openings.map(({ type, t, width, flip, reverse }, i) => (
        <g
          key={i}
          transform={`translate(${length * t} 0) scale(${reverse ? -1 : 1} ${flip ? -1 : 1}) translate(${-width / 2} 0)`}
          stroke={ink}
          fill="none"
        >
          <rect width={width} height=".24" y="-.12" fill="white" stroke="none" />
          {type === 'window' ? (
            <>
              <rect width={width} height=".14" y="-.07" fill="#c1e8f7" strokeWidth=".026" />
              <line x2={width} stroke="#3d839d" strokeWidth=".022" />
            </>
          ) : (
            <>
              <path d={`M0 0 V${width}`} strokeWidth=".055" />
              <path
                d={`M0 ${width} A${width} ${width} 0 0 0 ${width} 0`}
                strokeWidth=".025"
                strokeDasharray=".07 .04"
              />
            </>
          )}
        </g>
      ))}
      {length * scale > 75 && (
        <text
          x={labelPosition}
          y="-.21"
          transform={Math.abs(angle) > 90 ? `rotate(180 ${labelPosition} 0)` : undefined}
          textAnchor="middle"
          fill={ink}
          stroke="white"
          strokeWidth=".07"
          paintOrder="stroke"
          fontSize={11 / scale}
        >
          {+length.toFixed(2)} m
        </text>
      )}
    </g>
  );
}

function targetAt(floor, p, tolerance) {
  let hit;
  for (const w of floor.walls) {
    const t = fraction(w, p);
    const delta = distance(along(w, t), p);
    if (delta < tolerance) {
      tolerance = delta;
      hit = {
        key: wallKey(w.id),
        wall: w,
        t,
        opening: w.openings.findIndex((o) => Math.abs(t - o.t) * wallLength(w) <= o.width / 2),
      };
    }
  }
  if (hit) return hit;
  if (p.x >= 0 && p.y >= 0 && p.x < extent && p.y < extent) return { key: cellKey(Math.floor(p.x), Math.floor(p.y)) };
}

function locationPoint(floor, key) {
  if (key.startsWith('cell-')) {
    const [, x, y] = key.split('-');
    return { x: +x + 0.5, y: +y + 0.5 };
  }
  const w = floor.walls.find((w) => wallKey(w.id) === key);
  return w && along(w, 0.5);
}

export default function PlanCanvas({ floor, tool, selection, start, setStart, step, onDraw, onPick, markers, focus }) {
  const positions = useMemo(() => floor.walls.map(w => dimensionPosition(w, floor.walls)), [floor.walls]);
  const svg = useRef(null);
  const gesture = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [camera, setCamera] = useState(null);
  const [hover, setHover] = useState(null);
  useEffect(() => {
    const observer = new ResizeObserver(([rect]) => setSize(rect.contentRect));
    observer.observe(svg.current);
    return () => observer.disconnect();
  }, []);
  const { width, height } = size;
  function fit() {
    const points = [
      ...floor.walls.flatMap((w) => [w.a, w.b]),
      ...floor.rooms,
      ...[...Object.keys(floor.notes), ...Object.keys(markers)].map((key) => locationPoint(floor, key)).filter(Boolean),
    ];
    if (!points.length) {
      const scale = clamp(width / 15, 32, 64);
      return { x: width / (2 * scale) - 0.65, y: height / (2 * scale) - 0.65, scale };
    }
    const xs = points.map((p) => p.x),
      ys = points.map((p) => p.y);
    const l = Math.min(...xs),
      r = Math.max(...xs),
      t = Math.min(...ys),
      b = Math.max(...ys);
    return { x: (l + r) / 2, y: (t + b) / 2, scale: clamp(Math.min(width / (r - l + 3), height / (b - t + 3)), 5, 85) };
  }
  // Only fit when opening a floor or explicitly requested. Never move under a drawing gesture.
  const home = useRef(null);
  useEffect(() => {
    if (width && height && !home.current) {
      home.current = true;
      const p = focus && locationPoint(floor, focus);
      const fitted = fit();
      setCamera(p && fitted.scale < 32 ? { ...p, scale: 55 } : fitted);
    }
  }, [width, height]);
  const { x, y, scale } = camera || fit();
  const left = x - width / 2 / scale,
    top = y - height / 2 / scale;
  function zoom(multiplier) {
    setCamera({ x, y, scale: clamp(scale * multiplier, 5, 160) });
  }
  function point(e) {
    const box = svg.current.getBoundingClientRect();
    return { x: left + (e.clientX - box.left) / scale, y: top + (e.clientY - box.top) / scale };
  }
  const snapped = (p) => snap(p, floor.walls, step, Math.min(0.42, 11 / scale));
  function down(e) {
    if (!e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = { p: point(e), x, y, sx: e.clientX, sy: e.clientY };
  }
  function move(e) {
    if (!e.isPrimary) return;
    const g = gesture.current;
    if (g && tool !== 'wall' && (g.pan || Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 7)) {
      g.pan = true;
      setCamera({
        x: clamp(g.x - (e.clientX - g.sx) / scale, 0, extent),
        y: clamp(g.y - (e.clientY - g.sy) / scale, 0, extent),
        scale,
      });
      return;
    }
    setHover(snapped(point(e)));
  }
  function up(e) {
    if (!e.isPrimary) return;
    const g = gesture.current;
    gesture.current = null;
    if (!g || g.pan || tool === 'pan') return;
    const p = point(e);
    if (tool === 'wall') {
      const a = start || snapped(g.p),
        b = snapped(p);
      if (distance(a, b) < 0.1) return setStart(start ? null : a);
      onDraw(a, b);
    } else if (tool === 'room') {
      if (p.x >= 0 && p.y >= 0 && p.x <= extent && p.y <= extent)
        onPick({ point: p, room: floor.rooms.findIndex((r) => distance(r, p) < Math.max(0.5, 25 / scale)) });
    } else onPick(targetAt(floor, p, Math.min(0.34, 10 / scale)));
  }
  const preview = tool === 'wall' && (start || (gesture.current && snapped(gesture.current.p)));
  const squares = Array.from(new Set([...Object.keys(floor.notes), selection])).filter((k) => k?.startsWith('cell-'));
  return (
    <div className="relative h-full min-h-[360px] overflow-hidden bg-[#e7eeed]">
      <svg
        ref={svg}
        aria-label="Floor plan drawing grid"
        className="absolute inset-0 h-full w-full touch-none select-none"
        style={{ cursor: tool === 'pan' ? 'grab' : tool === 'select' ? 'pointer' : 'crosshair' }}
        viewBox={!width || !height ? undefined : `${left} ${top} ${width / scale} ${height / scale}`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => {
          gesture.current = null;
          setHover(null);
        }}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <pattern width="1" height="1" patternUnits="userSpaceOnUse" id="metre-grid">
            <rect width="1" height="1" fill="#fcfdfd" />
            <path d="M1 0H0V1" fill="none" stroke="#bfd0d1" strokeWidth={1.7 / scale} />
            <circle r={1.7 / scale} fill="#859d9f" />
          </pattern>
        </defs>
        <rect width={extent} height={extent} fill="url(#metre-grid)" stroke="#95aaa9" strokeWidth={1 / scale} />
        {squares.map((key) => {
          const point = locationPoint(floor, key);
          return (
            <rect
              key={key}
              x={point.x - 0.5}
              y={point.y - 0.5}
              width="1"
              height="1"
              fill={floor.notes[key]?.colour || '#76dcc7'}
              fillOpacity={floor.notes[key]?.colour?.length ? 0.85 : 0.22}
              stroke={key === selection ? accent : '#8aa8a0'}
              strokeWidth={(key === selection ? 3 : 1) / scale}
            />
          );
        })}
        {floor.walls.map((w, index) => (
          <Wall
            dimension={positions[index]}
            key={w.id}
            wall={w}
            scale={scale}
            selected={selection === wallKey(w.id)}
            colour={floor.notes[wallKey(w.id)]?.colour}
          />
        ))}
        {floor.rooms.map((r, i) => (
          <text
            key={i}
            x={r.x}
            y={r.y}
            textAnchor="middle"
            dominantBaseline="middle"
            fontWeight="700"
            fill={ink}
            fontSize={clamp(scale * 0.31, 11, 18) / scale}
            stroke="#fff"
            strokeWidth={4 / scale}
            paintOrder="stroke"
          >
            {r.name}
          </text>
        ))}
        {Object.entries(markers).map(([key, count]) => {
          const point = locationPoint(floor, key);
          return (
            point && (
              <g key={key} transform={`translate(${point.x} ${point.y}) scale(${1 / scale})`}>
                <circle r="10" stroke="white" strokeWidth="2" fill={count ? '#b55218' : accent} />
                <text fill="white" textAnchor="middle" y="4" fontSize="11" fontWeight="bold">
                  {count || '✓'}
                </text>
              </g>
            )
          );
        })}
        {tool === 'wall' && hover && <circle cx={hover.x} cy={hover.y} r={5 / scale} fill={accent} />}
        {preview && (
          <>
            <circle cx={preview.x} cy={preview.y} r={6 / scale} fill={accent} />
            {hover && <line {...line(preview, hover)} stroke={accent} strokeWidth=".13" strokeDasharray=".2 .07" />}
          </>
        )}
      </svg>
      <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg border border-line bg-white/95 px-3 py-2 text-xs font-semibold">
        {preview && hover ? distance(preview, hover).toFixed(2) + ' m' : '1 m × 1 m'}
      </div>
      <div className="absolute bottom-3 right-3 flex gap-1">
        <Button size="sm" aria-label="Zoom out" onClick={() => zoom(0.8)}>
          −
        </Button>
        <Button size="sm" onClick={() => setCamera(fit())}>
          Fit
        </Button>
        <Button size="sm" aria-label="Zoom in" onClick={() => zoom(1.25)}>
          +
        </Button>
      </div>
    </div>
  );
}
