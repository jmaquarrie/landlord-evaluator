// Text from Word (.docx) and Excel (.xlsx) files. Both are zip files of XML, so Node's own zlib
// is enough and no extra package is needed. Older .doc and .xls files are a different format and
// are not read.
import { inflateRawSync } from 'node:zlib';

const MAX_PART = 30 * 1024 * 1024; // one unzipped part; stops a tiny file expanding without end
const MAX_FILE = 80 * 1024 * 1024; // everything read from one file
const MAX_CELLS = 50000;

export const officeKind = (filename = '', mime = '') => {
  if (/\.docx$/i.test(filename) || /wordprocessingml\.document/.test(mime || '')) return 'docx';
  if (/\.xlsx$/i.test(filename) || /spreadsheetml\.sheet/.test(mime || '')) return 'xlsx';
  return null;
};

/** The files in a zip as { name: () => text }, read from its central directory. */
export function openZip(buf) {
  let end = buf.length - 22;
  const stop = Math.max(0, buf.length - 22 - 65535);
  while (end >= stop && buf.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < stop || end < 0) throw new Error('Not a zip file');
  const parts = new Map();
  let read = 0;
  let at = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n -= 1) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('Damaged zip file');
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
    const local = buf.readUInt32LE(at + 42);
    parts.set(name, () => {
      const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(from, from + size);
      if (read >= MAX_FILE) throw new Error('Too large to read');
      if (method === 0) { read += data.length; return data.toString('utf8'); }
      if (method !== 8) throw new Error('Unsupported compression');
      const out = inflateRawSync(data, { maxOutputLength: MAX_PART });
      read += out.length;
      return out.toString('utf8');
    });
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return parts;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, e) => {
  if (e[0] !== '#') return ENTITIES[e] ?? whole;
  const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});

/** Walks XML as a flat run of tags and text. Enough for Office files, which are machine written. */
function* tokens(xml) {
  for (const m of xml.matchAll(/<(\/?)([\w:.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g)) {
    if (m[5] !== undefined) yield { text: decode(m[5]) };
    else yield { tag: m[2], close: m[1] === '/', attrs: m[3], empty: m[4] === '/' };
  }
}
const attr = (attrs, name) => {
  const m = attrs.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  return m ? decode(m[1] ?? m[2]) : null;
};

/** One Word part as lines: a paragraph is a line, a table row is a line with cells spaced apart. */
function wordLines(xml) {
  let out = '';
  let inText = false;
  let cells = 0; // inside this many nested table cells
  let skip = 0; // the older copy of a text box Word keeps beside the new one
  for (const t of tokens(xml)) {
    if (t.text !== undefined) { if (inText && !skip) out += t.text; continue; }
    if (t.tag === 'mc:Fallback' && !t.empty) skip += t.close ? -1 : 1;
    if (skip) continue;
    if (t.tag === 'w:t') inText = !t.close && !t.empty;
    else if (t.tag === 'w:tab' && !t.close) out += '   ';
    else if ((t.tag === 'w:br' || t.tag === 'w:cr') && !t.close) out += cells ? ' ' : '\n';
    else if (t.tag === 'w:noBreakHyphen') out += '-';
    else if (t.tag === 'w:tc' && !t.empty) { cells += t.close ? -1 : 1; if (t.close) out += '   '; }
    else if (t.tag === 'w:p' && (t.close || t.empty)) out += cells ? ' ' : '\n';
    else if (t.tag === 'w:tr' && t.close) out += cells ? ' ' : '\n';
  }
  return out;
}

function docxText(parts) {
  const body = parts.get('word/document.xml');
  if (!body) throw new Error('No Word document inside');
  const named = (re) => [...parts.keys()].filter((n) => re.test(n)).sort().map((n) => parts.get(n));
  // Letterheads hold the supplier's name and address, footers the bank details.
  // First-page and later headers often repeat, so each text is kept once.
  return [...new Set([...named(/^word\/header\d*\.xml$/), body, ...named(/^word\/(footnotes|endnotes)\.xml$/), ...named(/^word\/footer\d*\.xml$/)]
    .map((read) => wordLines(read())))].join('\n');
}

/** Which cell styles show a date. Excel stores dates as day numbers. */
function dateStyles(xml) {
  const custom = new Map();
  const styles = [];
  let inXfs = false;
  for (const t of tokens(xml)) {
    if (!t.tag) continue;
    if (t.tag === 'numFmt') {
      const code = (attr(t.attrs, 'formatCode') || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
      custom.set(attr(t.attrs, 'numFmtId'), /[dy]/i.test(code));
    } else if (t.tag === 'cellXfs') inXfs = !t.close;
    else if (t.tag === 'xf' && inXfs && !t.close) {
      const id = attr(t.attrs, 'numFmtId');
      styles.push(custom.has(id) ? custom.get(id) : (Number(id) >= 14 && Number(id) <= 17) || Number(id) === 22);
    }
  }
  return styles;
}

function sharedStrings(xml) {
  const out = [];
  let cur = '';
  let inText = false;
  let phonetic = false;
  for (const t of tokens(xml)) {
    if (t.text !== undefined) { if (inText && !phonetic) cur += t.text; continue; }
    if (t.tag === 't') inText = !t.close && !t.empty;
    else if (t.tag === 'rPh') phonetic = !t.close;
    else if (t.tag === 'si') { if (t.close || t.empty) out.push(cur); cur = ''; }
  }
  return out;
}

function xlsxText(parts) {
  const read = (name) => (parts.has(name) ? parts.get(name)() : '');
  const strings = sharedStrings(read('xl/sharedStrings.xml'));
  const dates = dateStyles(read('xl/styles.xml'));
  const epoch = /date1904\s*=\s*"(1|true)"/.test(read('xl/workbook.xml')) ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const sheets = [...parts.keys()].filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  if (!sheets.length) throw new Error('No worksheet inside');
  let left = MAX_CELLS;
  return sheets.map((name) => {
    if (left <= 0) return '';
    const lines = [];
    let row = [];
    let cell = null;
    let reading = false;
    for (const t of tokens(read(name))) {
      if (left <= 0) break;
      if (t.text !== undefined) { if (cell && reading) cell.value += t.text; continue; }
      if (t.tag === 'c') {
        if (!t.close) cell = { type: attr(t.attrs, 't'), style: Number(attr(t.attrs, 's') || 0), value: '' };
        if ((t.close || t.empty) && cell) {
          let v = cell.value;
          if (cell.type === 's') v = strings[Number(v)] ?? '';
          else if ((!cell.type || cell.type === 'n') && v) {
            const n = Number(v);
            if (dates[cell.style] && n > 0 && n < 2958466) v = new Date(epoch + Math.floor(n) * 86400000).toISOString().slice(0, 10);
            else if (Number.isFinite(n)) v = String(Number(n.toPrecision(12))); // 145.49999999999997 is 145.5
          }
          if (v.trim()) row.push(v.trim());
          cell = null;
          left -= 1;
        }
      } else if (t.tag === 'v' || t.tag === 't') reading = !t.close && !t.empty;
      else if (t.tag === 'row' && (t.close || t.empty)) { if (row.length) lines.push(row.join('   ')); row = []; }
    }
    return lines.join('\n');
  }).filter(Boolean).join('\n\n');
}

/** Plain text of a .docx or .xlsx file. Throws when the file is damaged or password protected. */
export function officeToText(bytes, kind) {
  const parts = openZip(Buffer.from(bytes));
  const text = kind === 'xlsx' ? xlsxText(parts) : docxText(parts);
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
