// All dimensions are in metres. Coordinates are independent of the viewport.
export const extent = 50;
export const cellKey = (x, y) => 'cell-' + x + '-' + y;
export const wallKey = (id) => 'wall-' + id;
export const openingKey = (id) => 'opening-' + id;
export const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
export const wallLength = (wall) => distance(wall.a, wall.b);
export const along = (wall, t) => ({
  x: wall.a.x + (wall.b.x - wall.a.x) * t,
  y: wall.a.y + (wall.b.y - wall.a.y) * t,
});
export function fraction(wall, p) {
  const { a, b } = wall;
  return Math.min(1, Math.max(0, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / wallLength(wall) ** 2));
}
export function snap(p, walls, step, radius) {
  let best;
  for (const w of walls)
    for (const q of [w.a, w.b]) {
      if (distance(p, q) < radius) {
        best = q;
        radius = distance(p, q);
      }
    }
  if (best) return best;
  const round = (n) => Math.max(0, Math.min(extent, Math.round(n / step) * step));
  const grid = { x: round(p.x), y: round(p.y) };
  for (const w of walls) {
    const q = along(w, fraction(w, grid));
    if (distance(q, grid) < radius) {
      best = q;
      radius = distance(q, grid);
    }
  }
  return best || grid;
}
export function overlaps(w, other) {
  const cross = (p) => (p.x - w.a.x) * (w.b.y - w.a.y) - (p.y - w.a.y) * (w.b.x - w.a.x);
  return (
    Math.abs(cross(other.a)) < 1e-6 &&
    Math.abs(cross(other.b)) < 1e-6 &&
    Math.abs(fraction(w, other.a) - fraction(w, other.b)) > 1e-6
  );
}
export function validOpenings(w) {
  const length = wallLength(w);
  let end = 0;
  for (const o of [...w.openings].sort((a, b) => a.t - b.t)) {
    if (o.t * length - o.width / 2 < end - 1e-6) return false;
    end = o.t * length + o.width / 2;
  }
  return end <= length + 1e-6;
}
/** Doors and windows saved before they had ids get stable ones, based on their wall and position in the list. */
export function withOpeningIds(floors) {
  return floors.map((floor) => {
    if (floor.walls.every((w) => w.openings.every((o) => o.id))) return floor;
    const used = new Set(floor.walls.flatMap((w) => w.openings.map((o) => o.id)).filter(Boolean));
    const next = (wallId, i) => {
      let n = i;
      while (used.has(wallId.slice(0, 70) + '-' + n)) n += 1;
      const id = wallId.slice(0, 70) + '-' + n;
      used.add(id);
      return id;
    };
    return {
      ...floor,
      walls: floor.walls.map((w) => ({
        ...w,
        openings: w.openings.map((o, i) => (o.id ? o : { ...o, id: next(w.id, i) })),
      })),
    };
  });
}
/** The door or window behind a location key, with its wall. */
export function findOpening(floor, key) {
  if (!key?.startsWith('opening-')) return null;
  for (const wall of floor.walls) {
    const opening = wall.openings.find((o) => openingKey(o.id) === key);
    if (opening) return { wall, opening };
  }
  return null;
}
export function locationPoint(floor, key) {
  if (key.startsWith('cell-')) {
    const [, x, y] = key.split('-');
    return { x: +x + 0.5, y: +y + 0.5 };
  }
  const found = findOpening(floor, key);
  if (found) return along(found.wall, found.opening.t);
  const wall = floor.walls.find((w) => wallKey(w.id) === key);
  return wall && along(wall, 0.5);
}
/** Is the point on a door's leaf or inside the arc it sweeps? Doors swing to one side of their wall. */
function onSwing(wall, o, p) {
  const length = wallLength(wall);
  const dx = (wall.b.x - wall.a.x) / length,
    dy = (wall.b.y - wall.a.y) / length;
  const c = along(wall, o.t);
  const x = ((p.x - c.x) * dx + (p.y - c.y) * dy) * (o.reverse ? -1 : 1) + o.width / 2;
  const y = ((p.y - c.y) * dx - (p.x - c.x) * dy) * (o.flip ? -1 : 1);
  return x >= 0 && y >= 0 && Math.hypot(x, y) <= o.width;
}
/** What is under a point: a door or window, then its wall, then the square. */
export function targetAt(floor, p, tolerance) {
  let hit;
  for (const w of floor.walls) {
    const t = fraction(w, p);
    const delta = distance(along(w, t), p);
    if (delta < tolerance) {
      tolerance = delta;
      const opening = w.openings.find((o) => Math.abs(t - o.t) * wallLength(w) <= o.width / 2);
      hit = { key: opening ? openingKey(opening.id) : wallKey(w.id), wall: w, t, opening };
    }
  }
  if (hit) return hit;
  if (p.x >= 0 && p.y >= 0 && p.x < extent && p.y < extent) return { key: cellKey(Math.floor(p.x), Math.floor(p.y)) };
}
/** The door under a point, counting its leaf and the arc it sweeps as well as the gap in the wall. */
export function doorAt(floor, p, tolerance) {
  const hit = targetAt(floor, p, tolerance);
  if (hit?.opening) return hit.opening.type === 'door' ? hit : null;
  for (const wall of floor.walls)
    for (const opening of wall.openings)
      if (opening.type === 'door' && onSwing(wall, opening, p)) return { key: openingKey(opening.id), wall, opening };
  return null;
}
/** Take a wall, door or window off the plan, with the finishes noted on it. Maintenance is not touched. */
export function removeItem(floor, key) {
  const walls = floor.walls
    .filter((w) => wallKey(w.id) !== key)
    .map((w) => {
      const openings = w.openings.filter((o) => openingKey(o.id) !== key);
      return openings.length === w.openings.length ? w : { ...w, openings };
    });
  const next = { ...floor, walls };
  next.notes = Object.fromEntries(Object.entries(floor.notes).filter(([k]) => locationName(next, k)));
  return next;
}
/** Open jobs on this floor whose wall, door or window is no longer on the plan. */
export const unplacedTasks = (floor, tasks) =>
  tasks.filter(
    (t) =>
      !t.done_at &&
      !t.archived_at &&
      t.plan_location?.floorId === floor.id &&
      !locationName(floor, t.plan_location.key),
  );
export function locationName(floor, key) {
  if (key.startsWith('wall-')) {
    const w = floor.walls.find((w) => wallKey(w.id) === key);
    return w ? 'Wall · ' + wallLength(w).toFixed(2) + ' m · ' + pointName(w.a) + ' → ' + pointName(w.b) : null;
  }
  if (key.startsWith('opening-')) {
    const found = findOpening(floor, key);
    if (!found) return null;
    const { wall: w, opening: o } = found;
    const name = o.type === 'door' ? 'Door' : 'Window';
    return name + ' · ' + o.width + ' m · on wall ' + pointName(w.a) + ' → ' + pointName(w.b);
  }
  const [, x, y] = /^cell-(\d{1,2})-(\d{1,2})$/.exec(key) || [];
  return x < extent && y < extent && key === cellKey(+x, +y) ? 'Square ' + (+x + 1) + ', ' + (+y + 1) : null;
}
const pointName = (p) => '(' + [p.x, p.y].map((n) => Number(n.toFixed(2))).join(', ') + ')';
