// A small CSV reader (RFC 4180: quotes, doubled quotes, commas and new lines inside quotes).

export function parseCsv(text, { delimiter } = {}) {
  const src = String(text || '').replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] || '';
  const d = delimiter || ([',', ';', '\t'].map((c) => [c, firstLine.split(c).length]).sort((a, b) => b[1] - a[1])[0][0]);
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === d) { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Rows as objects keyed by the header row (trimmed). */
export function csvObjects(text, opts) {
  const [head = [], ...rows] = parseCsv(text, opts);
  const keys = head.map((h) => h.trim());
  return { headers: keys, rows: rows.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()]))) };
}

/** Finds the header that best fits one of the given names (case and punctuation ignored). */
export function pickHeader(headers, names) {
  const n = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const want of names) {
    const hit = headers.find((h) => n(h) === n(want));
    if (hit) return hit;
  }
  for (const want of names) {
    const hit = headers.find((h) => n(h).includes(n(want)));
    if (hit) return hit;
  }
  return null;
}

/** "01/02/2026", "2026-02-01", "1 Feb 2026" -> "2026-02-01" (day first, UK). */
export function ukDate(s) {
  const t = String(s || '').trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  m = t.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})$/);
  if (m) {
    const mo = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].toLowerCase()) + 1;
    if (mo) return `${m[3]}-${String(mo).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

/** "£1,234.50", "(1,234.50)", "-12.3", "1,234.50 CR" -> number, or null. */
export function money(s) {
  const t = String(s ?? '').trim();
  if (!t) return null;
  const neg = /^\(.*\)$/.test(t) || /^-/.test(t.replace(/[£\s]/g, '')) || /\bDR\b/i.test(t);
  const v = Number(t.replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(v) || !/\d/.test(t)) return null;
  return neg ? -v : v;
}

export const csvCell = (v) => {
  if (typeof v === 'number') return String(v);
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s)
    ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`
    : s;
};
