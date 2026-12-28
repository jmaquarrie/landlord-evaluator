// An invoice as a PDF, A4, from the same words as the preview (src/lib/invoiceDoc.js).
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { invoiceDoc } from '../../../src/lib/invoiceDoc.js';
import { pdfText } from './pdfText.js';

const W = 595;
const H = 842;
const M = 48;
const INK = rgb(0.09, 0.11, 0.13);
const SOFT = rgb(0.42, 0.45, 0.5);
const LINE = rgb(0.85, 0.87, 0.89);

/** @param {object} invoice  a row of sales_invoices  @param {object} sender  its details when it was issued */
export async function invoicePdf(invoice, sender) {
  const d = invoiceDoc(invoice, sender);
  const doc = await PDFDocument.create();
  doc.setTitle(`${d.title} ${d.number}`);
  doc.setAuthor(d.from.name);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const { text, wrap } = pdfText(regular);
  let page;
  let y;
  const newPage = () => { page = doc.addPage([W, H]); y = H - M; };
  const put = (s, x, at, { size = 9.5, font = regular, color = INK, right = false } = {}) => {
    const t = text(s);
    page.drawText(t, { x: right ? x - font.widthOfTextAtSize(t, size) : x, y: at, size, font, color });
  };
  const rule = (at, color = LINE) => page.drawLine({ start: { x: M, y: at }, end: { x: W - M, y: at }, thickness: 0.75, color });
  /** Lines of text down from `at`. Returns where the next would go. */
  const block = (rows, x, at, width, options = {}) => {
    const step = (options.size || 9.5) * 1.45;
    for (const r of rows.flatMap((l) => wrap(l, width, options.size || 9.5, options.font || regular))) { put(r, x, at, options); at -= step; }
    return at;
  };

  newPage();
  y -= 16;
  put(d.title, M, y, { size: 22, font: bold });
  put(d.number, W - M, y, { size: 12, font: bold, right: true });
  y -= 34;
  const half = (W - 2 * M) / 2;
  const label = { size: 8, color: SOFT };
  put('From', M, y, label);
  put('To', M + half, y, label);
  y -= 14;
  const under = [[d.from, M], [d.to, M + half]].map(([who, x]) => block(who.lines, x, block([who.name], x, y, half - 16, { font: bold, size: 10.5 }), half - 16));
  y = Math.min(...under) - 14;
  rule(y + 6);
  d.facts.forEach(([name, value], i) => {
    put(name, M + (i * (W - 2 * M)) / 4, y - 10, label);
    put(value, M + (i * (W - 2 * M)) / 4, y - 24, { size: 9.5, font: bold });
  });
  y -= 36;
  rule(y);
  y -= 26;

  const figures = d.columns.length - 1;
  const step = 72;
  const wide = W - 2 * M - figures * step;
  const right = (i) => W - M - (figures - i) * step;
  const head = () => {
    d.columns.forEach((c, i) => put(c, i ? right(i) : M, y, { ...label, right: i > 0 }));
    y -= 8;
    rule(y);
  };
  head();
  for (const row of d.rows) {
    const words = wrap(row[0], wide - 8, 9.5);
    const h = words.length * 13.8 + 10;
    if (y - h < M + 30) { newPage(); y -= 8; head(); }
    y -= 15;
    row.slice(1).forEach((v, i) => put(v, right(i + 1), y, { right: true }));
    y = block([row[0]], M, y, wide - 8) + 5.5;
    rule(y);
  }

  const room = (h) => { if (y - h < M + 30) { newPage(); y -= 8; } };
  room((d.sums.length + 1) * 16 + 24);
  y -= 18;
  for (const [name, value] of d.sums) { put(name, W - M - 200, y); put(value, W - M, y, { right: true }); y -= 16; }
  put(d.total[0], W - M - 200, y - 4, { size: 12, font: bold });
  put(d.total[1], W - M, y - 4, { size: 12, font: bold, right: true });
  y -= 34;

  if (d.pay.length) {
    room(d.pay.length * 14 + 28);
    put('How to pay', M, y, { size: 10.5, font: bold });
    y -= 16;
    for (const [name, value] of d.pay) { put(name, M, y, { color: SOFT }); put(value, M + 100, y); y -= 14; }
    y -= 10;
  }
  for (const part of d.message.split('\n')) {
    for (const l of wrap(part, W - 2 * M, 9.5)) { room(14); put(l, M, y); y -= 13.8; }
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    page = p;
    const at = wrap(d.foot, W - 2 * M - 80, 8);
    at.forEach((l, n) => put(l, M, M - 12 + (at.length - 1 - n) * 11, label));
    if (pages.length > 1) put(`${d.number}, page ${i + 1} of ${pages.length}`, W - M, M - 24, { ...label, right: true });
    if (d.void) p.drawText('VOID', { x: 150, y: 330, size: 130, font: bold, color: SOFT, opacity: 0.18, rotate: degrees(35) });
  });
  return Buffer.from(await doc.save());
}
