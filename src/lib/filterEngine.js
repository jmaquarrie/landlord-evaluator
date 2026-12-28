// Pure client-side operator filter builder & row grouping engine for Attio-style lists.

export const OPERATORS_BY_TYPE = {
  text: [
    { value: 'contains', label: 'contains' },
    { value: 'is', label: 'is' },
    { value: 'is_not', label: 'is not' },
    { value: 'is_empty', label: 'is empty' },
    { value: 'is_not_empty', label: 'is not empty' },
  ],
  select: [
    { value: 'is', label: 'is' },
    { value: 'is_not', label: 'is not' },
    { value: 'is_empty', label: 'is empty' },
    { value: 'is_not_empty', label: 'is not empty' },
  ],
  number: [
    { value: 'eq', label: 'equals' },
    { value: 'gt', label: 'greater than' },
    { value: 'lt', label: 'less than' },
    { value: 'is_empty', label: 'is empty' },
    { value: 'is_not_empty', label: 'is not empty' },
  ],
  date: [
    { value: 'on', label: 'on' },
    { value: 'before', label: 'before' },
    { value: 'after', label: 'after' },
    { value: 'is_empty', label: 'is empty' },
    { value: 'is_not_empty', label: 'is not empty' },
  ],
  boolean: [
    { value: 'is', label: 'is' },
  ],
};

export const UNARY_OPERATORS = new Set(['is_empty', 'is_not_empty']);

/** Safely read a nested field path (including `custom.key` or `deal.stage`) or call a field getter. */
export function getFieldValue(row, field) {
  if (!row || !field) return undefined;
  if (typeof field === 'function') return field(row);
  if (typeof field === 'object' && field.get) return field.get(row);
  const path = typeof field === 'string' ? field : field.key;
  if (!path) return undefined;
  const parts = path.split('.');
  let cur = row;
  for (const part of parts) {
    if (cur == null) return undefined;
    cur = cur[part];
  }
  return cur;
}

const isEmptyVal = (v) => {
  if (v == null || v === '') return true;
  if (Array.isArray(v)) return v.length === 0;
  return false;
};

const toText = (v) => {
  if (v == null) return '';
  if (Array.isArray(v)) return v.join(', ').toLowerCase();
  return String(v).trim().toLowerCase();
};

const toDateStr = (v) => {
  if (!v) return '';
  return String(v).slice(0, 10);
};

/** Evaluate one filter rule `{ field, op, value }` against a row and field definition map. */
export function matchesRule(row, rule, fieldMap = {}) {
  if (!rule || !rule.field || !rule.op) return true;
  const def = fieldMap[rule.field] || (typeof rule.field === 'string' ? { key: rule.field, type: 'text' } : rule.field);
  const raw = getFieldValue(row, def);
  const type = def.type || 'text';
  const op = rule.op;

  if (op === 'is_empty') return isEmptyVal(raw);
  if (op === 'is_not_empty') return !isEmptyVal(raw);

  // Ignore incomplete binary rules while the user is still typing a value.
  if (rule.value === undefined || rule.value === null || rule.value === '') return true;

  if (type === 'boolean') {
    const want = rule.value === true || rule.value === 'true';
    return Boolean(raw) === want;
  }

  if (type === 'number') {
    const a = raw === '' || raw == null ? NaN : Number(raw);
    const b = Number(rule.value);
    if (Number.isNaN(a) || Number.isNaN(b)) return false;
    if (op === 'eq' || op === 'is') return a === b;
    if (op === 'gt') return a > b;
    if (op === 'lt') return a < b;
    return false;
  }

  if (type === 'date') {
    const a = toDateStr(raw);
    const b = toDateStr(rule.value);
    if (!a || !b) return false;
    if (op === 'on' || op === 'is') return a === b;
    if (op === 'before') return a < b;
    if (op === 'after') return a > b;
    return false;
  }

  const target = String(rule.value).trim().toLowerCase();
  if (Array.isArray(raw)) {
    const items = raw.map((x) => String(x).trim().toLowerCase());
    if (op === 'is') return items.includes(target);
    if (op === 'is_not') return !items.includes(target);
    if (op === 'contains') return items.some((x) => x.includes(target));
  }
  const actual = toText(raw);
  if (op === 'is') return actual === target;
  if (op === 'is_not') return actual !== target;
  if (op === 'contains') return actual.includes(target);
  return true;
}

/** Filter rows using `{ logic: 'and' | 'or', rules: [{ field, op, value }] }`. */
export function evaluateFilterRules(rows, ruleFilter, fields = []) {
  const rules = (ruleFilter?.rules || []).filter((r) => r?.field && r?.op && (UNARY_OPERATORS.has(r.op) || (r.value !== '' && r.value != null)));
  if (!rules.length) return rows || [];
  const fieldMap = Object.fromEntries(fields.map((f) => [f.key, f]));
  const useAny = ruleFilter?.logic === 'or';
  return (rows || []).filter((row) =>
    useAny
      ? rules.some((rule) => matchesRule(row, rule, fieldMap))
      : rules.every((rule) => matchesRule(row, rule, fieldMap)),
  );
}

/** Group rows by a field getter or key. Returns `[{ id, label, rows }]`. */
export function groupListRows(rows, keyOrGetter, { labelFor, emptyLabel = 'Unassigned' } = {}) {
  if (!keyOrGetter) return [{ id: 'all', label: null, rows: rows || [] }];
  const getter = typeof keyOrGetter === 'function' ? keyOrGetter : (r) => getFieldValue(r, keyOrGetter);
  const buckets = new Map();
  for (const row of rows || []) {
    const raw = getter(row);
    const val = Array.isArray(raw) ? raw[0] : raw;
    const isEmpty = val == null || val === '';
    const id = isEmpty ? '__empty__' : String(val);
    if (!buckets.has(id)) {
      const label = isEmpty ? emptyLabel : (labelFor ? labelFor(val, row) : String(val));
      buckets.set(id, { id, label, rows: [], isEmpty });
    }
    buckets.get(id).rows.push(row);
  }
  return [...buckets.values()]
    .sort((a, b) => {
      if (a.isEmpty !== b.isEmpty) return a.isEmpty ? 1 : -1;
      return String(a.label).localeCompare(String(b.label), 'en-GB', { numeric: true });
    })
    .map(({ id, label, rows: list }) => ({ id, label, rows: list }));
}

/** Human-readable summary of a single rule for removable chips. */
export function describeRule(rule, fields = []) {
  const field = fields.find((f) => f.key === rule.field);
  const ops = OPERATORS_BY_TYPE[field?.type || 'text'] || OPERATORS_BY_TYPE.text;
  const opLabel = ops.find((o) => o.value === rule.op)?.label || rule.op;
  const fieldLabel = field?.label || rule.field;
  if (UNARY_OPERATORS.has(rule.op)) return `${fieldLabel} ${opLabel}`;
  const opt = field?.options?.find((o) => String(o.value) === String(rule.value));
  const valueLabel = field?.type === 'boolean' ? (String(rule.value) === 'true' ? 'Yes' : 'No') : (opt?.label ?? rule.value);
  return `${fieldLabel} ${opLabel} ${valueLabel}`;
}
