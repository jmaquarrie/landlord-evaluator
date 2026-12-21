// All dimensions are in metres. Coordinates are independent of the viewport.
export const extent = 50;
export const cellKey = (x, y) => 'cell-' + x + '-' + y;
export const wallKey = (id) => 'wall-' + id;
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
export function locationName(floor, key) {
  if (key.startsWith('wall-')) {
    const w = floor.walls.find((w) => wallKey(w.id) === key);
    return w ? 'Wall · ' + wallLength(w).toFixed(2) + ' m · ' + pointName(w.a) + ' → ' + pointName(w.b) : null;
  }
  const [, x, y] = /^cell-(\d{1,2})-(\d{1,2})$/.exec(key) || [];
  return x < extent && y < extent && key === cellKey(+x, +y) ? 'Square ' + (+x + 1) + ', ' + (+y + 1) : null;
}
const pointName = (p) => '(' + [p.x, p.y].map((n) => Number(n.toFixed(2))).join(', ') + ')';
