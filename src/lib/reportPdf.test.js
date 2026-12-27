import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { extractText, getDocumentProxy } from 'unpdf';
import { drawReport, pdfName, plain } from './reportPdf.js';

const cell = (text, over = {}) => ({ text, span: 1, ...over });

describe('a report as a PDF', () => {
  it('keeps pounds and dashes and drops what the font can’t draw', () => {
    expect(plain('−£1,200 – ok 🏠 “now”')).toBe('-£1,200 – ok “now”');
    expect(pdfName('Profit and loss', '2026-12-26')).toBe('profit-and-loss-2026-12-26.pdf');
  });
  it('runs a long table over several pages, and turns a wide one on its side', async () => {
    const head = ['Property', 'Rent'].map((t) => cell(t));
    const rows = Array.from({ length: 120 }, (_, i) => [cell(`${i} Sample Street`), cell('−£10', { right: true })]);
    const long = await PDFDocument.load(await drawReport({ title: 'Cashflow', about: 'All owners', blocks: [{ type: 'heading', text: 'By property' }, { type: 'figures', items: [{ label: 'Rent', value: '£10' }] }, { type: 'table', head, rows }] }));
    expect(long.getPageCount()).toBeGreaterThan(2);
    expect(long.getPage(0).getWidth()).toBeLessThan(long.getPage(0).getHeight());
    // 37 rows leave the total alone on page two unless the row before goes with it.
    const text = async (bytes) => (await extractText(await getDocumentProxy(bytes))).text;
    for (let n = 36; n < 48; n++) {
      const pages = await text(await drawReport({ title: 'Rents', blocks: [{ type: 'table', head, rows: [...rows.slice(0, n), [cell('Total'), cell('£1')]] }] }));
      if (pages.length > 1) expect(pages[1]).toContain('Sample Street');
    }
    const months = Array.from({ length: 13 }, (_, i) => cell(`Month number ${i}`));
    const wide = await PDFDocument.load(await drawReport({ title: 'Balance sheet', blocks: [{ type: 'table', head: months, rows: [months, [cell('Group', { span: 13 })]] }] }));
    expect(wide.getPage(0).getWidth()).toBeGreaterThan(wide.getPage(0).getHeight());
  });
});
