import { describe, expect, it } from 'vitest';
import { addDays, invoiceDoc, invoiceNeeds, invoiceNumber, invoiceOwed, invoiceState, invoiceTotals, lineNet, numberInRun, pdfName, suggestPrefix, taxYearStart, undoStep } from './invoiceDoc.js';

const sender = { id: 's', name: 'Sample Homes Ltd', address: '1 Sample Road\nSampleton', sort_code: '00-00-00', account_number: '12345678', company_number: '01234567' };
it('keeps purpose private and replaces default bank instructions on this invoice only',()=>{
  const paper=invoiceDoc({number:'Q1',purpose:'Internal only',pay_note:'Pay by cheque',lines:[],dated_on:'2026-01-01',due_on:'2026-02-01'},sender);
  expect(JSON.stringify(paper)).not.toContain('Internal only');
  expect(paper.pay).toEqual([['Instructions','Pay by cheque'],['Reference','Q1']]);
  expect(sender.account_number).toBe('12345678');
});

describe('an invoice', () => {
  it('adds up to the penny', () => {
    expect(lineNet({ quantity: '3', price: '1.005' })).toBe(3.02);
    expect(lineNet({ quantity: '', price: '£1,250.50' })).toBe(1250.5);
    expect(lineNet({ quantity: '0', price: '50' })).toBe(0);
    expect(invoiceTotals([{ quantity: '1', price: '0.1' }, { quantity: '1', price: '0.2' }])).toMatchObject({ net: 0.3, vat: 0, total: 0.3 });
  });

  it('works out VAT once for each rate, and only for a registered sender', () => {
    const lines = [{ price: '10.03', vat_rate: '20' }, { price: '10.03', vat_rate: '20' }, { price: '100', vat_rate: '5' }, { price: '7' }];
    expect(invoiceTotals(lines, true)).toEqual({ net: 127.06, vat: 9.01, total: 136.07, rates: [{ rate: 20, net: 20.06, vat: 4.01 }, { rate: 5, net: 100, vat: 5 }, { rate: 0, net: 7, vat: 0 }] });
    expect(invoiceTotals(lines, false).total).toBe(127.06);
  });

  it('numbers each sender in its own run', () => {
    expect(invoiceNumber('SH', 1)).toBe('SH-0001');
    expect(invoiceNumber('SH', 12345)).toBe('SH-12345');
    expect(numberInRun('sh-0041', 'SH')).toBe(41);
    expect(numberInRun('SS1-0002', 'SS1')).toBe(2);
    expect(numberInRun('2026/7', 'SH')).toBe(null);
    expect([suggestPrefix('Sample Homes Ltd'), suggestPrefix('Hearthstone Ltd'), suggestPrefix('Sam Hart', ['SH']), suggestPrefix('')]).toEqual(['SH', 'HE', 'SH2', 'IN']);
  });

  it('says what is missing before it can be issued', () => {
    expect(invoiceNeeds({ lines: [] }, null)).toEqual(['who it is from', 'who it is to', 'their address', 'a line with a price']);
    const ready = { to_name: 'Jo', to_address: '2 Sample Road', lines: [{ description: 'Cleaning', price: '40' }, { description: '', price: '' }] };
    expect(invoiceNeeds(ready, sender)).toEqual([]);
    expect(invoiceNeeds({ ...ready, lines: [{ description: '', price: '40' }] }, { ...sender, vat_registered: true })).toEqual(['the sender’s VAT number, in their details', 'a description on every line']);
  });

  it('prints VAT, company number and bank details only when there are any', () => {
    const inv = { number: 'SH-0001', dated_on: '2026-12-28', due_on: '2027-01-11', to_name: 'Jo', to_address: 'a\n\nb', lines: [{ description: 'Cleaning', quantity: '2', price: '40' }] };
    const plain = invoiceDoc(inv, sender);
    expect(plain).toMatchObject({ title: 'Invoice', columns: ['Description', 'Qty', 'Price', 'Amount'], rows: [['Cleaning', '2', '£40.00', '£80.00']], sums: [], total: ['Total due', '£80.00'], to: { lines: ['a', 'b'] }, foot: 'Sample Homes Ltd. Registered company number 01234567.' });
    expect(plain.pay.at(-1)).toEqual(['Reference', 'SH-0001']);
    expect(plain.facts[2]).toEqual(['Date of work', '28 December 2026']);
    const vat = invoiceDoc({ ...inv, lines: [{ description: 'Cleaning', quantity: '2', price: '40', vat_rate: '20' }] }, { ...sender, vat_registered: true, vat_number: 'GB1', sort_code: null });
    expect(vat).toMatchObject({ title: 'VAT invoice', sums: [['Subtotal', '£80.00'], ['VAT at 20%', '£16.00']], total: ['Total due', '£96.00'], pay: [] });
    expect(vat.foot).toContain('VAT number GB1.');
  });

  it('knows dates and states', () => {
    expect(addDays('2026-12-28', 14)).toBe('2027-01-11');
    expect(invoiceState({ status: 'issued', due_on: '2026-12-27' }, '2026-12-28').word).toBe('Overdue');
    expect(invoiceState({ status: 'issued', due_on: '2026-12-28' }, '2026-12-28').word).toBe('Owed');
    expect([taxYearStart('2026-04-05'), taxYearStart('2026-04-06')]).toEqual(['2025-04-06', '2026-04-06']);
    expect(pdfName({ number: 'SH-0001', to_name: 'A/B "Homes"' })).toBe('Invoice SH-0001 AB Homes.pdf');
  });
});

describe('one that is in FreeAgent too', () => {
  const sale = { status: 'issued', total: 100, due_on: '2027-01-10', freeagent_status: 'Open', freeagent_total: 100, freeagent_paid: 40, freeagent_due: 60 };
  it('says what is left to pay', () => {
    const at = (more, day = '2027-01-01') => [invoiceState({ ...sale, ...more }, day).word, invoiceOwed({ ...sale, ...more })];
    expect(at({})).toEqual(['Part paid', 60]);
    expect(at({}, '2027-01-11')).toEqual(['Overdue', 60]);
    expect(at({ freeagent_status: 'Written-off' }, '2027-02-01')).toEqual(['Written off', 0]);
    expect(at({ freeagent_removed: true })).toEqual(['Owed', 100]);
    expect(at({ freeagent_total: 120, freeagent_due: 80 })).toEqual(['Part paid', 60]); // edited there: what was issued stands
    expect(at({ status: 'void' })).toEqual(['Void', 0]);
  });
  it('knows what FreeAgent will let you do with a void one', () => {
    const step = (status, more) => undoStep({ status, due_on: '2027-01-10', ...more }, '2027-01-10');
    expect([step('Draft'), step('Open'), step('Overdue', { due_on: '2027-01-09' }), step('Paid'), step('Open', { paid_value: 5 }), step('Written-off')]).toEqual(['delete', 'draft', 'cancel', null, null, null]);
  });
});
