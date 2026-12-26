// Data tables: named tables with your own columns, filled by recipes, by AI reading replies, or by hand.
// Shared by the screens and the server, so a value is read and shown the same way in both.

export const COLUMN_TYPES = [
  { value: 'text', label: 'Words' },
  { value: 'number', label: 'Number' },
  { value: 'money', label: 'Money (£)' },
  { value: 'date', label: 'Date' },
  { value: 'yesno', label: 'Yes or no' },
];
export const MAX_COLUMNS = 30;
export const NEW_COLUMNS = [{ label: 'Price', type: 'money' }, { label: 'Can start', type: 'date' }, { label: 'Notes', type: 'text' }];

const slug = (label) => String(label).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'column';

/** Columns ready to save. A column keeps its key when it is renamed, so its values stay with it. */
export function cleanColumns(list) {
  if (!Array.isArray(list) || !list.length) throw new Error('Add at least one column.');
  if (list.length > MAX_COLUMNS) throw new Error(`A table can have up to ${MAX_COLUMNS} columns.`);
  const taken = new Set(list.map((c) => c?.key).filter(Boolean));
  const used = new Set();
  const names = new Set();
  return list.map((c) => {
    const label = String(c?.label || '').trim().slice(0, 60);
    if (!label) throw new Error('Give every column a name.');
    if (names.has(label.toLowerCase())) throw new Error(`Two columns are called “${label}”.`);
    names.add(label.toLowerCase());
    let key = /^[a-z0-9_]{1,48}$/.test(c.key || '') && !used.has(c.key) ? c.key : null;
    if (!key) {
      const base = slug(label);
      key = base;
      for (let n = 2; taken.has(key) || used.has(key); n += 1) key = `${base}_${n}`;
    }
    used.add(key);
    return { key, label, type: COLUMN_TYPES.some((t) => t.value === c.type) ? c.type : 'text' };
  });
}

const realDay = (y, m, d) => {
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const at = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === iso ? iso : null;
};

/** A value as its column keeps it, or null when it is empty or doesn't fit. Nothing is guessed. */
export function readValue(type, raw) {
  if (raw === null || raw === undefined || (typeof raw === 'object')) return null;
  const text = String(raw).trim();
  if (!text) return null;
  if (type === 'number' || type === 'money') {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
    const plain = (type === 'money' ? text.replace(/^(-?)\s*£\s*/, '$1') : text).replace(/,(?=\d{3}(\D|$))/g, '');
    return /^-?\d+(\.\d+)?$/.test(plain) ? Number(plain) : null;
  }
  if (type === 'date') {
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:T|$)/);
    if (iso) return realDay(iso[1], Number(iso[2]), Number(iso[3]));
    const uk = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    return uk ? realDay(uk[3], Number(uk[2]), Number(uk[1])) : null;
  }
  if (type === 'yesno') {
    if (/^(true|yes|y)$/i.test(text)) return true;
    return /^(false|no|n)$/i.test(text) ? false : null;
  }
  return text.slice(0, 2000);
}

/** A value for reading. */
export function showValue(type, value) {
  if (value === null || value === undefined || value === '') return '—';
  if (type === 'yesno') return value ? 'Yes' : 'No';
  if (type === 'money') return `${value < 0 ? '−' : ''}£${Math.abs(value).toLocaleString('en-GB', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`;
  if (type === 'number') return Number(value).toLocaleString('en-GB');
  if (type === 'date') return new Date(`${value}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return String(value);
}

/** Rows in order of one column. Empty values always go last. */
export function sortRows(rows, key, down = false) {
  const of = (r) => (key === 'from' ? r.label : key === 'added' ? r.created_at : r.values[key]);
  const empty = (v) => v === null || v === undefined || v === '';
  return [...rows].sort((a, b) => {
    const [x, y] = [of(a), of(b)];
    if (empty(x) || empty(y)) return Number(empty(x)) - Number(empty(y));
    const by = typeof x === 'string' && typeof y === 'string' ? x.localeCompare(y, 'en-GB', { numeric: true, sensitivity: 'base' }) : Number(x) - Number(y);
    return down ? -by : by;
  });
}

const personName = (p) => p?.company || p?.name || p?.email || (typeof p === 'string' ? p : '');

/** The table in plain writing, for an email or for AI to read. Every row is a short list, so it reads well on a phone. */
export function tableText(table, rows, { quiet = [] } = {}) {
  const lines = [`${table.name} (${rows.length} ${rows.length === 1 ? 'row' : 'rows'})`];
  rows.forEach((r, i) => {
    lines.push('', `${i + 1}. ${r.label || 'Added by hand'}`);
    if (r.status === 'failed') lines.push('   Couldn’t be read. Open the reply to see what it says.');
    for (const c of table.columns) lines.push(`   ${c.label}: ${showValue(c.type, r.values[c.key])}`);
  });
  if (!rows.length) lines.push('', 'Nothing in it yet.');
  const names = quiet.map(personName).filter(Boolean);
  if (names.length) lines.push('', `No reply from: ${names.join(', ')}`);
  return lines.join('\n');
}

const cell = (v) => {
  // A cell that starts like a formula is kept as text by the spreadsheet that opens it.
  const s = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
export function tableCsv(columns, rows) {
  const out = [['From', ...columns.map((c) => c.label), 'Added'], ...rows.map((r) => [r.label || '', ...columns.map((c) => (c.type === 'yesno' && typeof r.values[c.key] === 'boolean' ? showValue('yesno', r.values[c.key]) : r.values[c.key] ?? '')), String(r.created_at).slice(0, 10)])];
  return out.map((row) => row.map(cell).join(',')).join('\r\n');
}

/** Ids of the tables a step's text fills in, from {{tables.<id>.run}} and {{tables.<id>.all}}. */
export const tablesIn = (value) => [...new Set([...JSON.stringify(value ?? '').matchAll(/\{\{\s*tables\.([\w-]+)\.(?:run|all)\s*\}\}/g)].map((m) => m[1]))];

/** What stops a table step from working, or null. Used by the builder and the server. */
export const tableProblem = (type, cfg = {}) => {
  if (type === 'table.add' && !cfg.tableId) return 'Choose which table to add to.';
  if (type !== 'table.write') return null;
  if (!String(cfg.table || '').trim()) return 'Give the table a name.';
  const row = cfg.row && typeof cfg.row === 'object' && !Array.isArray(cfg.row) ? Object.keys(cfg.row).filter((k) => k.trim()) : [];
  if (!row.length) return 'Say what to write in the row.';
  if (row.length > MAX_COLUMNS) return `A table can have up to ${MAX_COLUMNS} columns.`;
  return cfg.key && !row.some((k) => k.trim().toLowerCase() === String(cfg.key).trim().toLowerCase()) ? `“${cfg.key}” has to be one of the columns this step writes.` : null;
};
