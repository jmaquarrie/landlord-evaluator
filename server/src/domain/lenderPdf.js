// The portfolio schedule as a PDF and a spreadsheet, drawn from lenderPack() (lending.js).
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const W = 842; // A4, landscape
const H = 595;
const M = 36;
const INK = rgb(0.09, 0.11, 0.13);
const SOFT = rgb(0.42, 0.45, 0.5);
const LINE = rgb(0.85, 0.87, 0.89);
const gbp = (n) => (n == null ? '-' : `${n < 0 ? '-' : ''}£${Math.abs(Number(n)).toLocaleString('en-GB', { maximumFractionDigits: 0 })}`);
const pct = (n) => (n == null ? '-' : `${n}%`);
const ukDate = (iso) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '-');
const KINDS = { sole: 'Sole owner', joint: 'Joint owners', ltd_company: 'Limited company', llp: 'LLP', partnership: 'Partnership', trust: 'Trust', other: 'Owner' };

const COLUMNS = [
  ['Property', 158], ['Bought', 68], ['Value', 84, true], ['Lender', 100], ['Balance', 64, true], ['Rate', 44, true],
  ['Fixed until', 66], ['LTV', 46, true], ['Rent a month', 46, true], ['Payment', 52, true], ['Cover', 42, true],
];

export async function packPdf(figures, documents = []) {
  const doc = await PDFDocument.create();
  doc.setTitle('Portfolio schedule');
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const known = new Set(regular.getCharacterSet());
  // The built-in fonts hold western letters only: drop accents first, then mark anything else.
  const text = (s) => [...String(s ?? '').replace(/\s+/g, ' ')].map((c) => {
    if (known.has(c.codePointAt(0))) return c;
    const base = c.normalize('NFD')[0];
    return known.has(base.codePointAt(0)) ? base : '?';
  }).join('');
  let page;
  let y;
  const newPage = () => { page = doc.addPage([W, H]); y = H - M; };
  const room = (h) => { if (y - h < M + 14) { newPage(); return true; } return false; };
  const put = (s, x, { size = 8, font = regular, color = INK, right = false, dy = 0 } = {}) => {
    const t = text(s);
    page.drawText(t, { x: right ? x - font.widthOfTextAtSize(t, size) : x, y: y - dy, size, font, color });
  };
  const wrap = (s, width, size = 8, font = regular) => {
    const lines = [''];
    for (let word of text(s).split(' ')) {
      const fits = (t) => font.widthOfTextAtSize(t, size) <= width;
      if (lines.at(-1) && fits(`${lines.at(-1)} ${word}`)) { lines[lines.length - 1] += ` ${word}`; continue; }
      if (lines.at(-1)) lines.push('');
      while (!fits(word) && word.length > 1) {
        let n = word.length;
        while (n > 1 && !fits(word.slice(0, n))) n--;
        lines[lines.length - 1] = word.slice(0, n);
        lines.push('');
        word = word.slice(n);
      }
      lines[lines.length - 1] = word;
    }
    return lines;
  };
  const rule = () => page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: LINE });

  /** Cells are lists of { t, soft }; a row is as tall as its tallest cell and never splits over a page. */
  const row = (cells, { font = regular, color, again } = {}) => {
    const laid = cells.map((lines, i) => lines.flatMap((l) => wrap(l.t, COLUMNS[i][1] - 12, l.soft ? 7 : 8, l.soft ? regular : font).map((t) => ({ ...l, t }))));
    const h = Math.max(...laid.map((l) => l.length)) * 10 + 8;
    if (room(h)) again?.();
    let x = M;
    laid.forEach((lines, i) => {
      const [, w, right] = COLUMNS[i];
      lines.forEach((l, n) => put(l.t, right ? x + w - 12 : x, { size: l.soft ? 7 : 8, font: l.soft ? regular : font, color: l.soft ? SOFT : color || INK, right, dy: 11 + n * 10 }));
      x += w;
    });
    y -= h;
    rule();
  };
  const heading = (s) => { room(40); y -= 22; put(s, M, { size: 11, font: bold }); y -= 5; };
  const pair = (label, value, strong) => {
    room(15);
    y -= 13;
    put(label, M, { size: 9, font: strong ? bold : regular });
    put(value, M + 300, { size: 9, font: strong ? bold : regular, right: true });
  };
  const para = (s, color = SOFT) => { for (const l of wrap(s, W - 2 * M, 8)) { room(12); y -= 11; put(l, M, { color }); } };

  newPage();
  for (const [i, e] of figures.entities.entries()) {
    if (i) newPage();
    const t = e.totals;
    y -= 8;
    put(`Portfolio schedule, as at ${ukDate(figures.at)}`, M, { size: 9, color: SOFT });
    y -= 22;
    put(wrap(e.name, W - 2 * M, 18, bold)[0], M, { size: 18, font: bold });
    y -= 6;
    para(`${KINDS[e.kind] || 'Owner'}. Owned by ${e.owners.map((o) => `${o.name} ${Math.round(o.share * 1000) / 10}%`).join(', ') || '(not recorded)'}.`);
    y -= 24;
    [['Properties', t.properties], ['Value', gbp(t.value)], ['Borrowing', gbp(t.debt)], ['Loan to value', pct(t.ltv)], ['Rent a month', gbp(t.rentMonthly)], ['Mortgage a month', gbp(t.paymentMonthly)]]
      .forEach(([label, value], n) => { put(label, M + n * 128, { size: 8, color: SOFT }); put(value, M + n * 128, { size: 13, font: bold, dy: 16 }); });
    y -= 30;
    const head = () => row(COLUMNS.map(([label]) => [{ t: label }]), { font: bold, color: SOFT });
    head();
    for (const p of e.schedule) {
      const each = (f) => (p.loans.length ? p.loans.map(f) : [{ t: '-' }]);
      row([
        [{ t: p.name }, ...([p.address, p.postcode].some(Boolean) ? [{ t: [p.address, p.postcode].filter(Boolean).join(', '), soft: true }] : [])],
        [{ t: ukDate(p.acquired_on) }, ...(p.purchase_price != null ? [{ t: gbp(p.purchase_price), soft: true }] : [])],
        [{ t: gbp(p.value) }, ...(p.valueSource ? [{ t: `${p.valueSource}${p.valuedOn ? `, ${ukDate(p.valuedOn)}` : ''}`, soft: true }] : [])],
        p.loans.length ? p.loans.flatMap((l) => [{ t: l.lender }, { t: l.repayment_type === 'repayment' ? 'Repayment' : 'Interest only', soft: true }]) : [{ t: 'No mortgage' }],
        each((l) => ({ t: gbp(l.balance) })), each((l) => ({ t: pct(l.rate) })), each((l) => ({ t: ukDate(l.fixed_until) })),
        [{ t: pct(p.ltv) }], [{ t: gbp(p.rent) }], [{ t: gbp(p.payment) }], [{ t: pct(p.icr) }],
      ], { again: head });
    }
    if (!e.schedule.length) para('No properties.');
    if (e.unvalued.length) para(`Not in the total value: ${e.unvalued.join(', ')} (no value recorded).`);

    heading('Assets and liabilities');
    pair('Property at value', gbp(t.value));
    pair('Cash', t.cashKnown ? gbp(t.cash) : 'Not recorded');
    pair('Mortgages and loans', gbp(-t.debt));
    pair(t.cashKnown ? 'Net assets' : 'Net assets, without cash', gbp(t.equity), true);
    if (e.otherLoans.length) { y -= 4; para(`Includes loans not secured on a property above: ${e.otherLoans.map((l) => `${l.lender} ${gbp(l.balance)}`).join(', ')}.`); }
    heading('Personal guarantees');
    if (e.guarantees.length) e.guarantees.forEach((g) => pair(`${g.person} to ${g.lender}`, gbp(g.balance)));
    else para('None recorded.');
  }
  if (documents.length) { heading('Documents with this schedule'); documents.forEach((d) => para(d, INK)); }
  y -= 12;
  para('Value is the latest valuation, or the price paid where there is none. Rent is from current tenancies. Payment is this month\'s. Cover is the monthly rent divided by the monthly interest at today\'s rate.');
  doc.getPages().forEach((p, i, all) => p.drawText(`Page ${i + 1} of ${all.length}`, { x: W - M - 50, y: 20, size: 7, font: regular, color: SOFT }));
  return Buffer.from(await doc.save());
}

const cell = (v) => {
  if (typeof v === 'number') return String(v);
  const s = v == null ? '' : String(v);
  // A leading = + - @ would run as a formula in a spreadsheet.
  return /[",\r\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s;
};

/** One line for each loan, or for a property with none, so nothing is added up twice by hand. */
export function packCsv(figures) {
  const rows = [['Owner', 'Property', 'Address', 'Postcode', 'Bought', 'Price paid', 'Value', 'Value from', 'Valued on', 'Rent a month', 'Lender', 'Product', 'Balance', 'Rate %', 'Fixed until', 'Term ends', 'Repayment', 'Payment a month']];
  for (const e of figures.entities) {
    for (const p of e.schedule) {
      (p.loans.length ? p.loans : [null]).forEach((l, i) => rows.push([
        e.name, p.name, p.address, p.postcode, p.acquired_on, ...(i ? [null, null, null, null, null] : [p.purchase_price, p.value, p.valueSource, p.valuedOn, p.rent]),
        ...(l ? [l.lender, l.product, l.balance, l.rate, l.fixed_until, l.term_end, l.repayment_type === 'repayment' ? 'Repayment' : 'Interest only', l.payment] : ['No mortgage']),
      ]));
    }
    for (const l of e.otherLoans) rows.push([e.name, 'Not secured on a property', '', '', '', '', '', '', '', '', l.lender, l.product, l.balance, l.rate, l.fixed_until]);
  }
  return `\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
