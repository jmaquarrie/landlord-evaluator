import { useEffect, useMemo, useRef, useState } from 'react';
import {
  along,
  distance,
  doorAt,
  extent,
  findOpening,
  fraction,
  locationName,
  locationPoint,
  snap,
  targetAt,
  wallKey,
  wallLength,
} from '../../lib/floorPlan.js';
import { Button, IconButton } from '../../components/ui.jsx';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
const line = (a, b) => ({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
const ink = '#213b40',
  accent = '#C2410C',
  danger = '#be123c',
  open = '#b55218';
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
      {selected && <line x2={length} stroke="#FF7A59" strokeWidth=".34" strokeLinecap="round" />}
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

// A band over the wall, door or window that is selected, about to be removed, or about to take a job.
function Outline({ floor, itemKey, colour }) {
  const found = findOpening(floor, itemKey);
  const wall = found?.wall || floor.walls.find((w) => wallKey(w.id) === itemKey);
  if (!wall) return null;
  const half = found ? found.opening.width / 2 / wallLength(wall) : 0.5;
  const t = found ? found.opening.t : 0.5;
  return (
    <line
      {...line(along(wall, t - half), along(wall, t + half))}
      stroke={colour}
      strokeWidth=".34"
      strokeLinecap="round"
      opacity=".55"
      pointerEvents="none"
    />
  );
}

export default function PlanCanvas({
  floor,
  tool,
  selection,
  start,
  setStart,
  step,
  below, onMoveRoom,
  onDraw,
  onPick,
  onFlip,
  onPlace,
  waiting,
  markers,
  focus,
  busy,
  canWrite,
  canPlace = canWrite,
}) {
  const positions = useMemo(() => floor.walls.map(w => dimensionPosition(w, floor.walls)), [floor.walls]);
  const svg = useRef(null);
  const [moving, setMoving] = useState(null);
  const gesture = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [camera, setCamera] = useState(null);
  const [hover, setHover] = useState(null);
  // A waiting job being dragged, then the spot it was dropped on until Place? is answered.
  const [drag, setDrag] = useState(null);
  const [drop, setDrop] = useState(null);
  useEffect(() => {
    const observer = new ResizeObserver(([rect]) => setSize(rect.contentRect));
    observer.observe(svg.current);
    return () => observer.disconnect();
  }, []);
  const { width, height } = size;
  function fit() {
    const points = [
      ...(floor.walls.length ? floor.walls : below?.walls || []).flatMap((w) => [w.a, w.b]),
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
  const reach = Math.min(0.34, 10 / scale);
  // Rooms have only a label to remove, so walls, doors and windows come first.
  function removable(p) {
    const hit = targetAt(floor, p, reach);
    if (hit?.wall) return hit;
    const door = doorAt(floor, p, reach);
    if (door) return door;
    const room = floor.rooms.findIndex((r) => distance(r, p) < Math.max(0.4, 18 / scale));
    return room < 0 ? null : { room };
  }
  // The wheel zooms around the pointer. React's own wheel listener is passive, so it could not stop the page scrolling.
  const wheel = useRef(null);
  wheel.current = (e) => {
    if (!width || !height) return;
    e.preventDefault();
    if (gesture.current) return;
    if (!canWrite && !e.ctrlKey && !e.metaKey && (e.deltaX || Math.abs(e.deltaY) < 40)) {
      setCamera({ x: clamp(x + e.deltaX / scale, 0, extent), y: clamp(y + e.deltaY / scale, 0, extent), scale });
      return;
    }
    const delta = clamp(e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1), -240, 240);
    const next = clamp(scale * Math.exp(-delta * 0.0016), 5, 160);
    const p = point(e);
    setCamera({
      x: clamp(p.x - ((p.x - x) * scale) / next, 0, extent),
      y: clamp(p.y - ((p.y - y) * scale) / next, 0, extent),
      scale: next,
    });
  };
  useEffect(() => {
    const el = svg.current;
    const listen = (e) => wheel.current(e);
    el.addEventListener('wheel', listen, { passive: false });
    return () => el.removeEventListener('wheel', listen);
  }, []);
  const snapped = (p) => snap(p, floor.walls, step, Math.min(0.42, 11 / scale));
  function down(e) {
    if (!e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const id = canPlace && !busy && e.target.closest?.('[data-task]')?.dataset.task;
    const task = id && waiting.find((t) => t.id === id);
    if (task) setDrop(null);
    const room = canWrite && !busy && ['select','room'].includes(tool) ? e.target.dataset.room : undefined;
    gesture.current = { room, task, p: point(e), x, y, sx: e.clientX, sy: e.clientY };
  }
  function move(e) {
    if (!e.isPrimary) return;
    const g = gesture.current;
    if (g?.room != null) {
      if (g.position || Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 4) {
        const r = floor.rooms[g.room];
        const shift = axis => clamp(r[axis] + point(e)[axis] - g.p[axis], 0, extent);
        g.position = { x: shift('x'), y: shift('y') };
        setMoving({ index: Number(g.room), ...g.position });
      }
      return;
    }
    if (g?.task) {
      if (g.moved || Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 4) {
        g.moved = true;
        setDrag({ task: g.task, p: point(e) });
      }
      return;
    }
    if (g && tool !== 'wall' && (g.pan || Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 7)) {
      g.pan = true;
      setCamera({
        x: clamp(g.x - (e.clientX - g.sx) / scale, 0, extent),
        y: clamp(g.y - (e.clientY - g.sy) / scale, 0, extent),
        scale,
      });
      return;
    }
    setHover(tool === 'wall' ? snapped(point(e)) : point(e));
  }
  function up(e) {
    if (!e.isPrimary) return;
    const g = gesture.current;
    gesture.current = null;
    if (g?.position) {
      setMoving(null);
      return onMoveRoom(Number(g.room), g.position);
    }
    if (g?.task) {
      const hit = g.moved && targetAt(floor, point(e), reach);
      setDrag(null);
      if (hit) setDrop({ task: g.task, key: hit.key });
      return;
    }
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
    } else onPick(tool === 'bulldoze' ? removable(p) : targetAt(floor, p, reach));
  }
  function turn(e) {
    if (!canWrite) return;
    e.preventDefault();
    gesture.current = null;
    const door = doorAt(floor, point(e), reach);
    if (door) onFlip(door);
  }
  async function place() {
    if (await onPlace(drop.task, drop.key)) setDrop(null);
  }
  const preview = tool === 'wall' && (start || (gesture.current && snapped(gesture.current.p)));
  const target = drag ? targetAt(floor, drag.p, reach)?.key : drop?.key;
  const doomed = tool === 'bulldoze' && hover && !gesture.current ? removable(hover) : null;
  // Waiting jobs sit just left of the grid, or at the left of the view when that edge is out of sight.
  const gap = 30,
    rows = Math.max(1, Math.floor((height - 110) / gap)),
    columns = Math.ceil(waiting.length / rows);
  const edge = Math.max(20, -left * scale - 20 - (columns - 1) * gap),
    head = clamp(-top * scale + 20, 24, Math.max(24, height - 90 - Math.min(rows, waiting.length) * gap));
  const chips = waiting.map((task, i) => {
    let p = { x: left + (edge + Math.floor(i / rows) * gap) / scale, y: top + (head + (i % rows) * gap) / scale };
    if (drag?.task.id === task.id) p = drag.p;
    else if (drop?.task.id === task.id) p = locationPoint(floor, drop.key) || p;
    return { task, p };
  });
  const dropped = drop && locationPoint(floor, drop.key);
  const squares = Array.from(new Set([...Object.keys(floor.notes), selection, target])).filter((k) => k?.startsWith('cell-'));
  return (
    <div className="relative h-full min-h-[360px] overflow-hidden bg-[#e7eeed]">
      <svg
        ref={svg}
        aria-label="Floor plan drawing grid"
        className="absolute inset-0 h-full w-full touch-none select-none"
        style={{ cursor: !canWrite ? 'grab' : drag ? 'grabbing' : tool === 'pan' ? 'grab' : tool === 'select' ? 'pointer' : 'crosshair' }}
        viewBox={!width || !height ? undefined : `${left} ${top} ${width / scale} ${height / scale}`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => {
          gesture.current = null;
          setMoving(null);
          setHover(null);
          setDrag(null);
        }}
        onContextMenu={turn}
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
              stroke={key === target ? open : key === selection ? accent : '#8aa8a0'}
              strokeWidth={(key === selection || key === target ? 3 : 1) / scale}
            />
          );
        })}
        {below && <g opacity="0.22" stroke={ink} strokeWidth={0.12} strokeDasharray="0.28 0.12" pointerEvents="none" aria-label="Walls below">
          {below.walls.map(w => <line key={w.id} {...line(w.a,w.b)} />)}
        </g>}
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
        {selection?.startsWith('opening-') && <Outline floor={floor} itemKey={selection} colour="#FF7A59" />}
        {target && <Outline floor={floor} itemKey={target} colour={open} />}
        {doomed?.key && <Outline floor={floor} itemKey={doomed.key} colour={danger} />}
        {floor.rooms.map((r, i) => (
          <text
            key={i}
            data-room={i}
            style={{cursor: canWrite && ['select','room'].includes(tool) ? 'move' : undefined}}
            x={moving?.index === i ? moving.x : r.x}
            y={moving?.index === i ? moving.y : r.y}
            textAnchor="middle"
            dominantBaseline="middle"
            fontWeight="700"
            fill={doomed?.room === i ? danger : ink}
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
                <circle r="10" stroke="white" strokeWidth="2" fill={count ? open : accent} />
                <text fill="white" textAnchor="middle" y="4" fontSize="11" fontWeight="bold">
                  {count || '✓'}
                </text>
              </g>
            )
          );
        })}
        {chips.map(({ task, p }) => (
          <g
            key={task.id}
            data-task={task.id}
            transform={`translate(${p.x} ${p.y}) scale(${1 / scale})`}
            style={{ cursor: canPlace ? 'grab' : 'default' }}
          >
            <title>{task.name + ' · not placed'}</title>
            <circle r="12" stroke="white" strokeWidth="2" fill={open} />
            <circle r="15" stroke={open} strokeWidth="1.5" strokeDasharray="4 3" fill="transparent" />
            <text fill="white" textAnchor="middle" y="4.5" fontSize="13" fontWeight="bold">
              !
            </text>
          </g>
        ))}
        {tool === 'wall' && hover && <circle cx={hover.x} cy={hover.y} r={5 / scale} fill={accent} />}
        {preview && (
          <>
            <circle cx={preview.x} cy={preview.y} r={6 / scale} fill={accent} />
            {hover && <line {...line(preview, hover)} stroke={accent} strokeWidth=".13" strokeDasharray=".2 .07" />}
          </>
        )}
      </svg>
      {drop && dropped && (
        <div
          role="dialog"
          aria-label={'Place ' + drop.task.name}
          className="panel-pop absolute z-10 w-56 p-3 text-sm"
          style={{
            left: clamp((dropped.x - left) * scale - 112, 8, Math.max(8, width - 232)),
            top: clamp((dropped.y - top) * scale + 20, 8, Math.max(8, height - 130)),
          }}
        >
          <strong>Place?</strong>
          <p className="break-words text-xs">{drop.task.name}</p>
          <p className="mb-2 text-xs text-muted">{locationName(floor, drop.key)}</p>
          <div className="flex gap-2">
            <Button variant="primary" autoFocus disabled={busy} onClick={place}>
              Yes
            </Button>
            <Button disabled={busy} onClick={() => setDrop(null)}>
              No
            </Button>
          </div>
        </div>
      )}
      <div className="pointer-events-none absolute bottom-3 left-3 panel-pop px-3 py-2 text-xs font-semibold">
        {preview && hover ? distance(preview, hover).toFixed(2) + ' m' : '1 m × 1 m'}
      </div>
      <div className="absolute bottom-3 right-3 flex gap-1">
        <Button aria-label="Zoom out" onClick={() => zoom(0.8)}>
          −
        </Button>
        <Button onClick={() => setCamera(fit())}>
          Fit
        </Button>
        <IconButton icon="add" label="Zoom in" onClick={() => zoom(1.25)} />
      </div>
    </div>
  );
}
