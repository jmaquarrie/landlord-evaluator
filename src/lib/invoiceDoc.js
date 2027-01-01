// An invoice's sums, number and wording. The editor's preview and the PDF are both drawn from invoiceDoc(), so they can't differ.

export const round2 = (n) => (Number.isFinite(Number(n)) ? Math.sign(n) * Math.round(Number((Math.abs(n) * 100).toFixed(4))) / 100 : 0);
export const num = (v) => { const n = Number(String(v ?? '').replace(/[£,\s]/g, '')); return Number.isFinite(n) ? n : 0; };
export const pounds = (n) => `${n < 0 ? '-' : ''}£${Math.abs(Number(n) || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const longDate = (iso) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');
export function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + (Number(days) || 0));
  return d.toISOString().slice(0, 10);
}

export const blankLine = () => ({ description: '', quantity: '1', price: '' });
export const lineNet = (l) => round2((l.quantity === '' || l.quantity == null ? 1 : num(l.quantity)) * num(l.price));
const written = (l) => String(l?.description || '').trim() !== '' || num(l?.price) !== 0;

/** { net, vat, total, rates: [{ rate, net, vat }] }. VAT is worked out once for each rate, and only when the sender is registered. */
export function invoiceTotals(lines = [], vatRegistered = false) {
  const byRate = new Map();
  let net = 0;
  for (const l of lines) {
    const amount = lineNet(l);
    net += amount;
    if (vatRegistered) byRate.set(num(l.vat_rate), (byRate.get(num(l.vat_rate)) || 0) + amount);
  }
  const rates = [...byRate].map(([rate, amount]) => ({ rate, net: round2(amount), vat: round2(amount * rate / 100) })).sort((a, b) => b.rate - a.rate);
  const vat = round2(rates.reduce((s, r) => s + r.vat, 0));
  return { net: round2(net), vat, total: round2(net + vat), rates };
}

export const invoiceNumber = (prefix, n) => `${prefix}-${String(n).padStart(4, '0')}`;

/** The run carries on from a number typed in this sender's own style. null when it is in another style, so the run stays put. */
export function numberInRun(number, prefix) {
  const m = String(number || '').trim().match(/^(.*?)-?(\d{1,9})$/);
  return m && m[1].toLowerCase() === String(prefix).toLowerCase() ? Number(m[2]) : null;
}

/** Two letters from a name to start a sender's numbers with, unlike any already used. */
export function suggestPrefix(name, taken = []) {
  const used = new Set(taken.map((t) => String(t).toLowerCase()));
  const words = String(name || '').replace(/\b(ltd|limited|llp|plc)\b\.?/gi, '').toUpperCase().match(/[A-Z0-9]+/g) || ['INV'];
  const start = words.length > 1 ? words[0][0] + words.at(-1)[0] : words[0].slice(0, 2);
  if (!used.has(start.toLowerCase())) return start;
  for (let n = 2; ; n++) if (!used.has(`${start}${n}`.toLowerCase())) return `${start}${n}`;
}

const lines = (text) => String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);

/** What is still needed before an invoice can be issued, in words that follow "Add". */
export function invoiceNeeds(invoice, sender) {
  const used = (invoice.lines || []).filter(written);
  return [
    !sender?.id && 'who it is from',
    sender?.id && !lines(sender.address).length && 'the sender’s address, in their details',
    sender?.vat_registered && !sender.vat_number && 'the sender’s VAT number, in their details',
    !String(invoice.to_name || '').trim() && 'who it is to',
    !lines(invoice.to_address).length && 'their address',
    !used.length && 'a line with a price',
    used.some((l) => !String(l.description || '').trim()) && 'a description on every line',
    used.length > 0 && invoiceTotals(used, sender?.vat_registered).total <= 0 && 'a total above £0',
  ].filter(Boolean);
}

/** Everything printed on an invoice, as words in order. `sender` is the saved details, or the copy kept when it was issued. */
export function invoiceDoc(invoice, sender = {}, { number = invoice.number } = {}) {
  const used = (invoice.lines || []).filter(written);
  const vat = Boolean(sender.vat_registered);
  const totals = invoiceTotals(used, vat);
  const supplied = invoice.supplied_on || invoice.dated_on;
  const bank = [['Account name', sender.account_name || sender.name], ['Sort code', sender.sort_code], ['Account number', sender.account_number]];
  return {
    title: vat ? 'VAT invoice' : 'Invoice',
    number: number || '',
    void: invoice.status === 'void',
    from: { name: sender.name || '', lines: [...lines(sender.address), ...[sender.email, sender.phone].filter(Boolean)] },
    to: { name: String(invoice.to_name || '').trim(), lines: lines(invoice.to_address) },
    facts: [
      ['Invoice number', number || ''],
      ['Invoice date', longDate(invoice.dated_on)],
      ['Date of work', longDate(supplied)],
      ['Due', longDate(invoice.due_on)],
    ],
    columns: vat ? ['Description', 'Qty', 'Price', 'VAT', 'Amount'] : ['Description', 'Qty', 'Price', 'Amount'],
    rows: used.map((l) => [String(l.description || '').trim(), String(l.quantity === '' || l.quantity == null ? 1 : num(l.quantity)), pounds(num(l.price)),
      ...(vat ? [`${num(l.vat_rate)}%`] : []), pounds(lineNet(l))]),
    sums: vat ? [['Subtotal', pounds(totals.net)], ...totals.rates.map((r) => [`VAT at ${r.rate}%`, pounds(r.vat)])] : [],
    total: ['Total due', pounds(totals.total)],
    message: String(invoice.message || '').trim(),
    pay: invoice.pay_note ? [['Instructions', invoice.pay_note], ['Reference', number || '']] : sender.sort_code && sender.account_number ? [...bank, ['Reference', number || '']] : [],
    foot: [
      sender.company_number && `${sender.name}. Registered company number ${sender.company_number}.`,
      vat && sender.vat_number && `VAT number ${sender.vat_number}.`,
    ].filter(Boolean).join(' '),
  };
}

// What FreeAgent can say happened to an invoice that is no longer waiting to be paid.
const CLOSED_THERE = { 'Written-off': 'Written off', 'Part written-off': 'Part written off', Refunded: 'Refunded' };
const TONES = { Draft: 'neutral', Owed: 'accent', 'Part paid': 'accent', Overdue: 'danger', Paid: 'success', Void: 'neutral', 'Written off': 'neutral', 'Part written off': 'neutral', Refunded: 'neutral' };
const inBooks = (invoice) => Boolean(invoice.freeagent_status) && !invoice.freeagent_removed;

/** A word for where an invoice has got to, and its colour. One in FreeAgent also says if it is part paid or written off there. */
export function invoiceState(invoice, today) {
  const word = invoice.status !== 'issued' ? invoice.status[0].toUpperCase() + invoice.status.slice(1)
    : (inBooks(invoice) && CLOSED_THERE[invoice.freeagent_status]) || (invoice.due_on && invoice.due_on < today ? 'Overdue' : invoiceOwed(invoice) < num(invoice.total) ? 'Part paid' : 'Owed');
  return { word, tone: TONES[word] };
}

/** What is still to be paid on an invoice: FreeAgent's figure while its total is still the one issued, or else that total less what was paid. */
export function invoiceOwed(invoice) {
  if (invoice.status !== 'issued') return 0;
  const total = num(invoice.total);
  if (!inBooks(invoice) || invoice.freeagent_status === 'Draft') return total;
  if (CLOSED_THERE[invoice.freeagent_status]) return 0;
  return num(invoice.freeagent_total) === total && invoice.freeagent_due != null ? num(invoice.freeagent_due) : Math.max(0, round2(total - num(invoice.freeagent_paid)));
}

/** What FreeAgent's copy says that the issued invoice doesn't: [{ what, there, here }]. */
export function copyDiffers(invoice, copy) {
  const out = [];
  const text = (v) => String(v ?? '').trim().replace(/\s+/g, ' ');
  const check = (what, there, here) => { if (there !== here) out.push({ what, there, here }); };
  check('number', text(copy.reference), text(invoice.number));
  if (invoice.freeagent_contact && copy.freeagent_contact !== invoice.freeagent_contact) out.push({ what: 'customer', there: copy.contact_name || 'someone else', here: invoice.to_name });
  check('total', pounds(copy.total_value), pounds(invoice.total));
  check('date', longDate(copy.dated_on), longDate(invoice.dated_on));
  if (copy.due_on) check('due date', longDate(copy.due_on), longDate(invoice.due_on));
  const lines = (list) => JSON.stringify((list || []).filter((l) => l.item_type !== 'Comment').map((l) => [text(l.description), l.quantity === '' || l.quantity == null ? 1 : num(l.quantity), num(l.price)]));
  if (lines(copy.items) !== lines(invoice.lines)) out.push({ what: 'lines' });
  return out;
}

/** What can be done with FreeAgent's copy of a void invoice. FreeAgent only cancels one that was sent and is past its due date. */
export function undoStep(copy, today) {
  if (copy.status === 'Draft') return 'delete';
  if (copy.status === 'Scheduled To Email') return 'draft';
  if (!['Open', 'Overdue'].includes(copy.status) || num(copy.paid_value) > 0) return null;
  return copy.due_on && copy.due_on < today ? 'cancel' : 'draft';
}
/** Whether FreeAgent already treats an invoice as closed with nothing owed. */
export const settledThere = (copy) => copy.status in CLOSED_THERE || copy.status === 'Zero Value';

/** The first day of the UK tax year a date falls in. */
export const taxYearStart = (iso) => { const y = Number(iso.slice(0, 4)); return iso.slice(5) >= '04-06' ? `${y}-04-06` : `${y - 1}-04-06`; };

export const pdfName = (invoice) => `Invoice ${invoice.number} ${String(invoice.to_name || '')}`.replace(/[^\w.\- ]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) + '.pdf';
