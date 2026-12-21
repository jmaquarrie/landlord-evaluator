import { z } from 'zod';
import { extent, locationName, overlaps, validOpenings, wallLength, withOpeningIds } from '../../../src/lib/floorPlan.js';
import { calendarDay } from '../../../src/lib/calendar.js';
import { audit } from './audit.js';
import { badRequest } from './errors.js';
import { newId } from './ids.js';

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const coord = z.number().min(0).max(extent);
const point = z.object({ x: coord, y: coord });
const label = z.string().trim().min(1).max(100);
const opening = z.object({
  id: id.optional(),
  type: z.enum(['door', 'window']),
  t: z.number().min(0).max(1),
  width: z.number().min(0.1).max(extent),
  flip: z.boolean().optional(),
  reverse: z.boolean().optional(),
});
const wall = z.object({ id, a: point, b: point, openings: z.array(opening).max(100) });
const note = z.object({
  description: z.string().max(4000),
  colour: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .nullable(),
});
const floor = z.object({
  id,
  name: label,
  walls: z.array(wall).max(1000),
  rooms: z.array(point.extend({ name: label })).max(500),
  notes: z.record(z.string(), note),
});
const unique = (items) => new Set(items.map((item) => item.id)).size === items.length;
export function parseFloors(raw) {
  const result = z.array(floor).min(1).max(50).safeParse(raw);
  if (!result.success || !unique(result.data)) throw badRequest('Check floor names, wall positions and finishes.');
  const floors = withOpeningIds(result.data);
  for (const f of floors) {
    if (!unique(f.walls)) throw badRequest('Duplicate wall reference.');
    if (!unique(f.walls.flatMap((w) => w.openings))) throw badRequest('Duplicate door or window reference.');
    for (const [i, w] of f.walls.entries()) {
      if (wallLength(w) < 0.1 || !validOpenings(w)) throw badRequest('Check wall length and door or window spacing.');
      if (f.walls.slice(0, i).some((other) => overlaps(w, other))) throw badRequest('Two walls overlap.');
    }
    for (const key of Object.keys(f.notes))
      if (!locationName(f, key)) throw badRequest('Select a valid square, wall, door or window.');
  }
  return floors;
}

// Called in the task update transaction, for every editor and automation.
export async function recordRepair(db, task, actor) {
  const loc = task.plan_location;
  const {
    rows: [project],
  } = await db.query('SELECT name,entity_id FROM projects WHERE id=$1', [task.project_id]);
  const {
    rows: [repair],
  } = await db.query(
    `INSERT INTO property_repairs
    (id,property_id,entity_id,task_id,project_name,title,location,fixed_on,notes)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [
      newId(),
      loc.propertyId,
      project.entity_id,
      task.id,
      project.name,
      task.name,
      JSON.stringify(loc),
      calendarDay(task.done_at),
      task.fix_notes || '',
    ],
  );
  await audit(db, { actor, action: 'create', recordType: 'property_repairs', recordId: repair.id, after: repair });
}
