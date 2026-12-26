// Shared workflow automation helpers (pure JS — used by both server engine and UI).

export const VALUE_TRANSFORMS = [
  { value: 'none', label: 'No transform' },
  { value: 'trim', label: 'Trim whitespace' },
  { value: 'upper', label: 'UPPERCASE' },
  { value: 'lower', label: 'lowercase' },
  { value: 'title', label: 'Title Case' },
  { value: 'add', label: 'Add number (+)' },
  { value: 'subtract', label: 'Subtract number (−)' },
  { value: 'multiply', label: 'Multiply by (×)' },
  { value: 'round', label: 'Round to whole number' },
];

export const TAG_MODES = [
  { value: 'set', label: 'Replace value' },
  { value: 'append', label: 'Append tag(s)' },
  { value: 'remove', label: 'Remove tag(s)' },
];

export const CREATABLE_RECORD_TYPES = [
  { value: 'task', label: 'Task' },
  { value: 'project', label: 'Project' },
  { value: 'deal', label: 'Deal' },
  { value: 'contact', label: 'Contact' },
  { value: 'company', label: 'Company' },
  { value: 'viewing', label: 'Viewing' },
  { value: 'note', label: 'Activity note' },
];

export const WEEKDAYS = [
  { value: 'any', label: 'Any day' },
  { value: 1, label: 'Monday' },
  { value: 2, label: 'Tuesday' },
  { value: 3, label: 'Wednesday' },
  { value: 4, label: 'Thursday' },
  { value: 5, label: 'Friday' },
  { value: 6, label: 'Saturday' },
  { value: 0, label: 'Sunday' },
];

const toDayKey = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));

export function normaliseBlackoutDates(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((d) => String(d || '').trim().slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
}

export function isBlackoutDay(dateOrDay, blackoutDates) {
  const set = new Set(normaliseBlackoutDates(blackoutDates));
  if (!set.size) return false;
  return set.has(toDayKey(dateOrDay));
}

/** Shifts a target Date forward day-by-day (up to 60 days) until it lands off any blackout date. */
export function nextNonBlackoutDate(date, blackoutDates) {
  const set = new Set(normaliseBlackoutDates(blackoutDates));
  const target = new Date(date instanceof Date ? date.getTime() : Date.parse(date));
  if (Number.isNaN(target.getTime()) || !set.size) return target;
  for (let i = 0; i < 60; i += 1) {
    if (!set.has(target.toISOString().slice(0, 10))) return target;
    target.setUTCDate(target.getUTCDate() + 1);
  }
  return target;
}

/** Computes a wake Date from a property date string ± offsetDays at HH:MM UTC. */
export function computeDateWake({ baseDate, offsetDays = 0, timeOfDay = '09:00', blackoutDates = [] }) {
  const dayStr = String(baseDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayStr)) return null;
  const parsed = Date.parse(`${dayStr}T00:00:00.000Z`);
  if (!Number.isFinite(parsed)) return null;
  const [hh, mm] = /^(\d{2}):(\d{2})$/.test(String(timeOfDay || '')) ? timeOfDay.split(':').map(Number) : [9, 0];
  const d = new Date(parsed);
  d.setUTCDate(d.getUTCDate() + (Number(offsetDays) || 0));
  d.setUTCHours(Math.min(23, Math.max(0, hh)), Math.min(59, Math.max(0, mm)), 0, 0);
  return nextNonBlackoutDate(d, blackoutDates);
}

/** Computes the next wake Date matching a target weekday (0=Sun..6=Sat or 'any') and HH:MM UTC. */
export function computeScheduleWake(now, { dayOfWeek = 'any', timeOfDay = '09:00', blackoutDates = [] } = {}) {
  const base = now instanceof Date ? new Date(now.getTime()) : new Date(now || Date.now());
  const [hh, mm] = /^(\d{2}):(\d{2})$/.test(String(timeOfDay || '')) ? timeOfDay.split(':').map(Number) : [9, 0];
  const candidate = new Date(base.getTime());
  candidate.setUTCHours(Math.min(23, Math.max(0, hh)), Math.min(59, Math.max(0, mm)), 0, 0);
  if (candidate.getTime() <= base.getTime()) {
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }
  if (dayOfWeek !== 'any' && dayOfWeek !== '' && dayOfWeek != null) {
    const wanted = Number(dayOfWeek);
    if (Number.isInteger(wanted) && wanted >= 0 && wanted <= 6) {
      for (let i = 0; i < 8; i += 1) {
        if (candidate.getUTCDay() === wanted) break;
        candidate.setUTCDate(candidate.getUTCDate() + 1);
      }
    }
  }
  return nextNonBlackoutDate(candidate, blackoutDates);
}

/** Applies a safe string or numeric transformation before saving a field. */
export function applyValueTransform(raw, transform = 'none', transformValue = null) {
  if (!transform || transform === 'none') return raw;
  if (transform === 'trim') return String(raw ?? '').trim();
  if (transform === 'upper') return String(raw ?? '').toUpperCase();
  if (transform === 'lower') return String(raw ?? '').toLowerCase();
  if (transform === 'title') {
    return String(raw ?? '')
      .toLowerCase()
      .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  const operand = Number(transformValue);
  if (transform === 'add' && Number.isFinite(operand)) return n + operand;
  if (transform === 'subtract' && Number.isFinite(operand)) return n - operand;
  if (transform === 'multiply' && Number.isFinite(operand)) return n * operand;
  if (transform === 'round') return Math.round(n);
  return raw;
}

/** Computes a structured diff between two saved recipe version snapshots. */
export function diffRecipeSnapshots(fromSnap = {}, toSnap = {}) {
  const metaChanges = [];
  for (const field of ['name', 'description', 'enabled', 'folder']) {
    if (JSON.stringify(fromSnap?.[field] ?? null) !== JSON.stringify(toSnap?.[field] ?? null)) {
      metaChanges.push({ field, from: fromSnap?.[field] ?? null, to: toSnap?.[field] ?? null });
    }
  }
  for (const field of ['trigger', 'limits', 'inputs']) {
    if (JSON.stringify(fromSnap?.[field] ?? null) !== JSON.stringify(toSnap?.[field] ?? null)) {
      metaChanges.push({ field, from: fromSnap?.[field] ?? null, to: toSnap?.[field] ?? null });
    }
  }
  const fromSteps = Array.isArray(fromSnap?.steps) ? fromSnap.steps : [];
  const toSteps = Array.isArray(toSnap?.steps) ? toSnap.steps : [];
  const fromMap = new Map(fromSteps.map((s) => [s.id, s]));
  const toMap = new Map(toSteps.map((s) => [s.id, s]));

  const added = toSteps.filter((s) => !fromMap.has(s.id)).map((s) => ({ id: s.id, name: s.name || s.label || s.id, type: s.type }));
  const removed = fromSteps.filter((s) => !toMap.has(s.id)).map((s) => ({ id: s.id, name: s.name || s.label || s.id, type: s.type }));
  const modified = [];
  for (const s of toSteps) {
    const prev = fromMap.get(s.id);
    if (!prev) continue;
    if (JSON.stringify(prev) !== JSON.stringify(s)) {
      const fields = [];
      for (const k of ['name', 'type', 'config', 'next']) {
        if (JSON.stringify(prev[k] ?? null) !== JSON.stringify(s[k] ?? null)) fields.push(k);
      }
      modified.push({ id: s.id, name: s.name || s.label || s.id, type: s.type, fields });
    }
  }
  return { metaChanges, added, removed, modified };
}
