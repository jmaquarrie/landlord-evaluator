// A report or dashboard as a PDF (F-579). The report on screen is read into plain blocks (headings, figures,
// tables, charts, notes), then those are drawn as real text on A4, so the file is small and searchable.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

// The built-in PDF fonts hold Western European characters only.
const SWAPS = { '\u2212': '-', '\u2011': '-', '→': 'to', '≥': '>=', '≤': '<=', '✓': 'Yes' };
const PRINTS = /[\x20-\x7e\xa1-\xff‘’“”„†‡•…‰‹›€™–—]/;
export const plain = (s) => [...String(s ?? '')].map((c) => SWAPS[c] ?? (/\s/.test(c) ? ' ' : PRINTS.test(c) ? c : '')).join('').replace(/ +/g, ' ').trim();

// ---------------------------------------------------------------- Reading the page

// A button is left out, unless pressing it opens what is behind a figure: `data-reads` says its words are the report's.
const SKIP = 'button:not([data-reads]), input, select, textarea, script, style, [role="tooltip"], [aria-hidden="true"], .no-print';
const BLOCK = /^(DIV|P|LI|UL|H\d|SECTION|HEADER|BR)$/;

/** Hidden on this screen, so a second version of something meant for a phone isn't said twice. `data-print` is only for paper. */
const unseen = (el) => window.getComputedStyle(el).display === 'none' && !el.matches('[data-print]');

/** The words in a cell, with a new line where the page starts one. */
function words(el) {
  let out = '';
  const inside = (node) => {
    const spaced = window.getComputedStyle(node).display.includes('flex'); // parts side by side, with a gap between
    node.childNodes.forEach((child) => { read(child); if (spaced) out += ' '; });
  };
  const read = (node) => {
    if (node.nodeType === 3) { out += node.textContent; return; }
    // A button that opens a table row holds the row's name.
    if (node.nodeType !== 1 || (node.matches(SKIP) && !(node.matches('button[aria-expanded]') && el.matches('td, th')))) return;
    if (unseen(node)) return;
    const block = BLOCK.test(node.tagName);
    if (block) out += '\n';
    inside(node);
    if (block) out += '\n';
  };
  inside(el);
  return out.split('\n').map(plain).filter(Boolean).join('\n');
}

function table(el) {
  const row = (tr) => [...tr.children].map((c) => ({
    text: words(c), span: c.colSpan || 1,
    right: window.getComputedStyle(c).textAlign === 'right',
    bold: c.tagName === 'TH' || Boolean(c.querySelector('strong')) || Number(window.getComputedStyle(c).fontWeight) >= 600,
  }));
  return { type: 'table', head: [...el.querySelectorAll('thead tr')].map(row)[0] || [], rows: [...el.querySelectorAll('tbody tr, tfoot tr')].map(row) };
}

/** A chart as a picture at three times its size, on white whatever the screen's colours are. */
async function chart(el) {
  const svg = el.querySelector('svg.recharts-surface');
  const { width, height } = svg.getBoundingClientRect();
  if (!width || !height) return null;
  const copy = svg.cloneNode(true);
  const from = [svg, ...svg.querySelectorAll('*')];
  [copy, ...copy.querySelectorAll('*')].forEach((node, i) => {
    const look = window.getComputedStyle(from[i]);
    for (const k of ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'opacity', 'fill-opacity', 'font-size', 'font-family', 'text-anchor']) node.style.setProperty(k, look.getPropertyValue(k));
    if (from[i].closest('text')) node.style.fill = '#475569';
    if (from[i].closest('.recharts-cartesian-grid')) node.style.stroke = '#e2e8f0';
    if (from[i].closest('.recharts-tooltip-cursor')) node.style.display = 'none';
  });
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', width);
  copy.setAttribute('height', height);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new window.XMLSerializer().serializeToString(copy))}`;
  await image.decode();
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(width * 3), height: Math.round(height * 3) });
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#ffffff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(image, 0, 0, canvas.width, canvas.height);
  const key = [...el.querySelectorAll('.recharts-legend-item')].map((li) => {
    const mark = li.querySelector('svg path, svg line');
    return { label: words(li), colour: mark ? [window.getComputedStyle(mark).fill, window.getComputedStyle(mark).stroke].find((c) => /^rgb\(/.test(c)) : null };
  });
  return { type: 'chart', png: canvas.toDataURL('image/png'), width, height, key };
}

/** The report under `root`, in reading order. */
export async function readReport(root) {
  const blocks = [];
  const read = async (el) => {
    if (el.matches(SKIP) || unseen(el)) return;
    if (el.matches('[data-figure]')) {
      const [label, value, hint] = [...el.children].map(words);
      const last = blocks.at(-1);
      const item = { label, value, hint };
      if (last?.type === 'figures') last.items.push(item); else blocks.push({ type: 'figures', items: [item] });
      return;
    }
    if (el.matches('[data-line]')) { // a name and its figure: lines that follow each other make one table
      const [name, figure] = [...el.children].map(words);
      const row = [{ text: name, span: 1 }, { text: figure, span: 1, right: true }];
      const last = blocks.at(-1);
      if (last?.lines) last.rows.push(row); else blocks.push({ type: 'table', lines: true, head: [], rows: [row] });
      return;
    }
    if (el.tagName === 'TABLE') { blocks.push(table(el)); return; }
    if (el.matches('.recharts-wrapper')) { const c = await chart(el); if (c) blocks.push(c); return; }
    if (/^(H\d|SUMMARY)$/.test(el.tagName)) { const text = plain(words(el)); if (text) blocks.push({ type: 'heading', text }); return; }
    if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) {
      // A label is only there for the box next to it.
      if (el.closest('label')) return;
      const text = plain(words(el));
      if (text) blocks.push({ type: 'text', text });
      return;
    }
    for (const child of el.children) await read(child);
  };
  await read(root);
  return blocks;
}

// ---------------------------------------------------------------- Drawing it

const INK = rgb(0.09, 0.12, 0.17);
const GREY = rgb(0.39, 0.44, 0.52);
const LINE = rgb(0.87, 0.89, 0.92);
const TINT = rgb(0.96, 0.97, 0.98);
const colourOf = (css) => { const m = /rgb\((\d+),? (\d+),? (\d+)/.exec(css || ''); return m ? rgb(m[1] / 255, m[2] / 255, m[3] / 255) : GREY; };

/**
 * @param {{ title: string, about?: string, blocks: any[] }} report `about` is one line: the owner, the period and the date
 * @returns {Promise<Uint8Array>}
 */
export async function drawReport({ title, about, blocks }) {
  const doc = await PDFDocument.create();
  doc.setTitle(plain(title));
  const [regular, bold] = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)];
  const cols = (row) => row.reduce((n, c) => n + c.span, 0);
  const wide = blocks.some((b) => b.type === 'table' && cols(b.head) > 7);
  const [W, H] = wide ? [841.89, 595.28] : [595.28, 841.89];
  const M = 40;
  const room = W - 2 * M;
  const tall = blocks.filter((b) => b.type === 'chart').length > 1 ? 165 : 240; // three to a page on a dashboard
  let page;
  let y;
  const newPage = () => { page = doc.addPage([W, H]); y = H - M; };
  const need = (h) => { if (y - h < M + 14) newPage(); };
  const wrap = (text, font, size, width) => String(text ?? '').split('\n').flatMap((part) => {
    const lines = [];
    let line = '';
    for (let word of plain(part).split(' ')) {
      while (font.widthOfTextAtSize(word, size) > width && word.length > 1) { // one long word
        let n = word.length;
        while (n > 1 && font.widthOfTextAtSize(word.slice(0, n), size) > width) n -= 1;
        if (line) { lines.push(line); line = ''; }
        lines.push(word.slice(0, n));
        word = word.slice(n);
      }
      const next = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(next, size) > width) { lines.push(line); line = word; } else line = next;
    }
    return [...lines, line];
  });
  const write = (lines, { x = M, size = 9, font = regular, color = INK, lead = 1.35 } = {}) => {
    for (const line of lines) {
      need(size * lead);
      y -= size * lead;
      page.drawText(line, { x, y, size, font, color });
    }
  };

  const drawTable = ({ head, rows }) => {
    const count = Math.max(cols(head), ...rows.map(cols), 1);
    const pad = 4;
    const widths = (size) => {
      const w = Array(count).fill(0);
      for (const row of [head.map((c) => ({ ...c, bold: true })), ...rows]) {
        let at = 0;
        for (const c of row) {
          if (c.span === 1) for (const line of c.text.split('\n')) w[at] = Math.max(w[at], (c.bold ? bold : regular).widthOfTextAtSize(plain(line), size) + 2 * pad + 0.5);
          at += c.span;
        }
      }
      return w;
    };
    let size = 8.5;
    let w = widths(size);
    const total = () => w.reduce((a, b) => a + b, 0);
    while (total() > room && size > 6.5) { size -= 0.5; w = widths(size); }
    if (total() > room) { // the widest columns give way, and their words wrap
      const least = room / count;
      const over = w.reduce((t, x) => t + Math.max(0, x - least), 0);
      const spare = total() - room;
      w = w.map((x) => x - (Math.max(0, x - least) / over) * spare);
    } else w[0] += room - total();
    const lead = size * 1.3;
    const drawRow = (row, { header = false, spare = 0 } = {}) => {
      let at = 0;
      const cells = row.map((c) => {
        const width = w.slice(at, at + c.span).reduce((a, b) => a + b, 0);
        const x = M + w.slice(0, at).reduce((a, b) => a + b, 0);
        at += c.span;
        const font = header || c.bold ? bold : regular;
        return { ...c, x, width, font, lines: wrap(c.text, font, size, width - 2 * pad) };
      });
      const h = Math.max(1, ...cells.map((c) => c.lines.length)) * lead + 6;
      if (y - h - spare < M + 14) { newPage(); if (!header && head.length) drawRow(head, { header: true }); }
      const group = !header && row.length === 1 && row[0].span > 1;
      if (header || group) page.drawRectangle({ x: M, y: y - h, width: room, height: h, color: TINT });
      for (const c of cells) {
        c.lines.forEach((line, i) => {
          const x = c.right ? c.x + c.width - pad - c.font.widthOfTextAtSize(line, size) : c.x + pad;
          page.drawText(line, { x, y: y - 3 - size - i * lead, size, font: c.font, color: header ? GREY : INK });
        });
      }
      y -= h;
      page.drawLine({ start: { x: M, y }, end: { x: M + room, y }, thickness: 0.5, color: LINE });
    };
    if (head.length) drawRow(head, { header: true });
    rows.forEach((r, i) => drawRow(r, { spare: i > 0 && i === rows.length - 2 ? lead + 6 : 0 })); // a total is never alone on a page
    y -= 6;
  };

  const drawFigures = ({ items }) => {
    const per = Math.min(4, items.length);
    const gap = 8;
    const w = (room - gap * (per - 1)) / per;
    for (let i = 0; i < items.length; i += per) {
      const boxes = items.slice(i, i + per).map((f) => ({ label: wrap(f.label, bold, 7, w - 16), value: wrap(f.value, bold, 14, w - 16), hint: f.hint ? wrap(f.hint, regular, 7, w - 16) : [] }));
      const h = Math.max(...boxes.map((b) => 14 + b.label.length * 9 + b.value.length * 17 + b.hint.length * 9));
      need(h + 8);
      boxes.forEach((b, n) => {
        const x = M + n * (w + gap);
        page.drawRectangle({ x, y: y - h, width: w, height: h, borderColor: LINE, borderWidth: 0.75, color: rgb(1, 1, 1) });
        let at = y - 6;
        const put = (lines, size, lead, font, color) => lines.forEach((line) => { at -= lead; page.drawText(line, { x: x + 8, y: at + 2, size, font, color }); });
        put(b.label, 7, 9, bold, GREY);
        put(b.value, 14, 17, bold, INK);
        put(b.hint, 7, 9, regular, GREY);
      });
      y -= h + 8;
    }
  };

  const drawChart = async ({ png, width, height, key = [] }) => {
    const image = await doc.embedPng(png);
    const scale = Math.min(room / width, tall / height);
    need(height * scale + 22);
    y -= height * scale;
    page.drawImage(image, { x: M, y, width: width * scale, height: height * scale });
    let x = M;
    if (key.length) y -= 12;
    for (const k of key) {
      const label = plain(k.label);
      const long = 25 + regular.widthOfTextAtSize(label, 8);
      if (x > M && x + long > M + room) { x = M; need(12); y -= 12; }
      page.drawRectangle({ x, y, width: 7, height: 7, color: colourOf(k.colour) });
      page.drawText(label, { x: x + 11, y: y + 0.5, size: 8, font: regular, color: INK });
      x += long;
    }
    y -= 8;
  };

  newPage();
  write(wrap(title, bold, 17, room), { size: 17, font: bold, lead: 1.2 });
  if (about) write(wrap(about, regular, 9, room), { color: GREY });
  y -= 8;
  for (const [i, b] of blocks.entries()) {
    if (b.type === 'heading') {
      // A heading stays with what it heads, past a line of words between them.
      const next = blocks.slice(i + 1, i + 3).find((x) => x.type !== 'text')?.type;
      need(next === 'chart' ? tall + 65 : 80);
      y -= 8;
      write(wrap(b.text, bold, 11, room), { size: 11, font: bold });
      y -= 3;
    } else if (b.type === 'text') { write(wrap(b.text, regular, 8.5, room), { size: 8.5, color: GREY }); y -= 4; }
    else if (b.type === 'figures') drawFigures(b);
    else if (b.type === 'table') drawTable(b);
    else if (b.type === 'chart') await drawChart(b);
  }
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const text = `${plain(title)} · page ${i + 1} of ${pages.length}`;
    p.drawText(text, { x: W - M - regular.widthOfTextAtSize(text, 7.5), y: 24, size: 7.5, font: regular, color: GREY });
  });
  return doc.save();
}

export const pdfName = (title, day) => `${title} ${day}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.pdf';
