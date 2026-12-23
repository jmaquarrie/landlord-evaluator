// Reading letting agent statements: PDF -> text -> lines per property.
// Two readers:
//   rules  free and offline. Matches your properties by postcode/name/address and reads amounts,
//          using the wording rules in Settings > statement_rules.
//   ai     optional. Any OpenAI-compatible chat endpoint (Hermes, OpenAI, OpenRouter, a local model),
//          set with STATEMENT_AI_URL / STATEMENT_AI_KEY / STATEMENT_AI_MODEL. Sends the statement text
//          and your property names and postcodes to that endpoint, so only turn it on if you're happy with that.
// Both return { period_start, period_end, stated_payout, lines[], notes[] }; nothing is saved here.
import { chatJson } from './ai.js';

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');
const DATE_NUM = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/g;
const DATE_WORD = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})\b/gi;
const MONEY = /(\(?)(-?)\s?£?\s?(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})(\)?)(\s?(?:cr|dr)\b)?(?!\s?%)/gi;
const POSTCODE = /\b([a-z]{1,2}\d[a-z\d]?)\s*(\d[a-z]{2})\b/i;

function isoDate(d, m, y) {
  let year = Number(y);
  if (year < 100) year += 2000;
  const day = Number(d);
  const month = Number(m);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCMonth() !== month - 1) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** UK-style dates in a line (day first), in order, as YYYY-MM-DD. */
export function findDates(line) {
  const found = [];
  for (const m of line.matchAll(DATE_NUM)) {
    const iso = isoDate(m[1], m[2], m[3]);
    if (iso) found.push({ iso, index: m.index, text: m[0] });
  }
  for (const m of line.matchAll(DATE_WORD)) {
    const iso = isoDate(m[1], MONTHS[m[2].toLowerCase().slice(0, 4)] ?? MONTHS[m[2].toLowerCase().slice(0, 3)], m[3]);
    if (iso) found.push({ iso, index: m.index, text: m[0] });
  }
  return found.sort((a, b) => a.index - b.index);
}

/** Money amounts in a line, ignoring dates and percentages. Negative for (x), -x or "DR". */
export function findAmounts(line) {
  let clean = line;
  for (const d of findDates(line)) clean = clean.replace(d.text, ' '.repeat(d.text.length));
  const out = [];
  for (const m of clean.matchAll(MONEY)) {
    const value = Number(`${m[3].replace(/,/g, '')}.${m[4]}`);
    const negative = (m[1] === '(' && m[5] === ')') || m[2] === '-' || /dr/i.test(m[6] || '');
    const credit = /cr/i.test(m[6] || '');
    out.push({ value: negative ? -value : value, explicit: negative || credit, index: m.index });
  }
  return out;
}

const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'for', 'and', 'at', 'on', 'in', 'ref', 'no', 'inv', 'invoice']);

/** The words of a description that identify it: no dates, amounts, references or postcodes. */
export function phraseOf(text, max = 4) {
  const words = String(text || '').toLowerCase()
    .replace(/\b[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}\b/g, ' ') // postcodes
    .replace(/[^a-z\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w));
  const phrase = words.slice(0, max).join(' ');
  return phrase.length >= 4 ? phrase : null;
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const compact = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Which of your properties a line mentions, by postcode first, then name or first address line. */
export function matchProperty(line, properties) {
  const c = compact(line);
  const n = ` ${norm(line)} `;
  for (const p of properties) {
    const pc = compact(p.postcode);
    if (pc.length >= 5 && c.includes(pc)) return p;
  }
  for (const p of properties) {
    const keys = [p.name, String(p.address || '').split(/[,\n]/)[0]].map(norm).filter((k) => k.length >= 6);
    if (keys.some((k) => n.includes(` ${k} `))) return p;
  }
  // Wording learned from corrections (domain/learning.js): letters only, as phraseOf keeps them.
  const words = ` ${phraseOf(line, 40) || ''} `;
  for (const p of properties) {
    if ((p.aliases || []).some((a) => words.includes(` ${a} `))) return p;
  }
  return null;
}

/** Turn PDF bytes into text lines, rebuilding rows from each text item's position. */
export async function pdfToText(bytes) {
  const { getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const pages = [];
  // Files arrive by email from anyone, so a made-up one must not tie up the server.
  let left = 200000;
  for (let i = 1; i <= Math.min(pdf.numPages, 500) && left > 0; i++) {
    const page = await pdf.getPage(i);
    const { items } = await page.getTextContent();
    const rows = [];
    for (const it of items) {
      if (!it.str || !it.str.trim() || (left -= 1) < 0) continue;
      const x = it.transform[4];
      const y = it.transform[5];
      let row = rows.find((r) => Math.abs(r.y - y) <= 2.5);
      if (!row) rows.push((row = { y, parts: [] }));
      row.parts.push({ x, str: it.str, end: x + (it.width || 0) });
    }
    rows.sort((a, b) => b.y - a.y);
    pages.push(rows.map((r) => {
      r.parts.sort((a, b) => a.x - b.x);
      let line = '';
      let lastEnd = null;
      for (const part of r.parts) {
        if (lastEnd !== null) line += part.x - lastEnd > 12 ? '   ' : (line.endsWith(' ') || part.str.startsWith(' ') ? '' : ' ');
        line += part.str;
        lastEnd = part.end;
      }
      return line.replace(/\s+$/, '');
    }).join('\n'));
  }
  await pdf.destroy?.();
  return pages.join('\n\f\n');
}

const hasWord = (line, words) => {
  const l = ` ${line.toLowerCase()} `;
  return (words || []).find((w) => l.includes(w.toLowerCase()));
};

/**
 * The free reader.
 * @param {string} text
 * @param {{properties: object[], rules: object, fallbackDate?: string}} opts
 */
export function parseWithRules(text, { properties = [], rules = {}, fallbackDate = null } = {}) {
  const keywords = rules.keywords || [];
  const result = { period_start: null, period_end: null, stated_payout: null, lines: [], notes: [] };
  let current = null; // { property_id, property_hint }
  const allDates = [];

  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line || line === '\f') continue;
    const dates = findDates(line);
    const amounts = findAmounts(line);
    dates.forEach((d) => allDates.push(d.iso));

    // "Period 01/11/2026 to 30/11/2026" or "Statement for 1 Nov 2026 - 30 Nov 2026"
    if (!result.period_start && dates.length >= 2 && !amounts.length && /period|statement|from|to|-|–/i.test(line)) {
      [result.period_start, result.period_end] = [dates[0].iso, dates[1].iso].sort();
      continue;
    }

    const prop = matchProperty(line, properties);
    if (!amounts.length) {
      if (prop) current = { property_id: prop.id, property_hint: prop.name };
      else if (POSTCODE.test(line)) current = { property_id: null, property_hint: line.slice(0, 120) };
      continue;
    }

    if (hasWord(line, rules.payoutWords)) {
      result.stated_payout = Math.abs(amounts[amounts.length - 1].value);
      continue;
    }
    if (hasWord(line, rules.skipWords)) continue;

    if (prop) current = { property_id: prop.id, property_hint: prop.name };
    // With several amounts (amount, then running balance) the first is the item.
    const first = amounts[0];
    let description = line;
    for (const d of dates) description = description.replace(d.text, ' ');
    description = description.replace(MONEY, ' ').replace(/£/g, ' ').replace(/\s+/g, ' ').trim();
    const lower = description.toLowerCase();
    const words = ` ${phraseOf(description, 40) || ''} `;
    const rule = keywords.find((k) => (k.learned ? words.includes(` ${k.match} `) : lower.includes(String(k.match).toLowerCase())));
    const sign = rule?.sign || rules.defaultSign || 'out';
    const amount = first.explicit ? first.value : (sign === 'in' ? Math.abs(first.value) : -Math.abs(first.value));
    result.lines.push({
      property_id: current?.property_id ?? null,
      property_hint: current?.property_hint ?? null,
      date: dates[0]?.iso || null,
      description: description.slice(0, 300) || 'Statement line',
      category: rule?.category || rules.defaultCategory || 'Other',
      amount: Math.round(amount * 100) / 100,
      capital_or_revenue: rule?.capital_or_revenue || 'revenue',
    });
  }

  if (!result.period_start && allDates.length) {
    const sorted = [...allDates].sort();
    result.period_start = sorted[0];
    result.period_end = sorted[sorted.length - 1];
  }
  for (const l of result.lines) if (!l.date) l.date = result.period_end || fallbackDate;
  if (!result.lines.length) result.notes.push('No lines with amounts were found. Is this a scanned image? Try the AI reader or add lines by hand.');
  return result;
}

/** The AI reader, through any OpenAI-compatible /chat/completions endpoint. */
export async function parseWithAi(text, { properties = [], categories = [], ai, fetchImpl = fetch, db = null }) {
  if (!ai?.url || !ai?.model) throw new Error('AI reader is not set up (STATEMENT_AI_URL and STATEMENT_AI_MODEL)');
  const known = properties.map((p) => ({ id: p.id, name: p.name, postcode: p.postcode || null }));
  const system = [
    'You read UK letting agent statements and return JSON only.',
    'Shape: {"period_start":"YYYY-MM-DD"|null,"period_end":"YYYY-MM-DD"|null,"stated_payout":number|null,',
    '"lines":[{"property_id":string|null,"date":"YYYY-MM-DD"|null,"description":string,"category":string,"amount":number}]}.',
    'amount is positive for money received for the landlord (rent) and negative for deductions (fees, repairs, certificates).',
    'stated_payout is the amount the agent paid to the landlord. Leave out totals, balances and brought-forward lines.',
    `category must be one of: ${categories.join(', ')}.`,
    'property_id must be the id of one of the known properties, or null if none matches.',
    'Dates on UK statements are day first.',
  ].join(' ');
  const user = `Known properties: ${JSON.stringify(known)}\n\nStatement text:\n${String(text).slice(0, 40000)}`;
  const json = await chatJson({ ai, system, user, fetchImpl, db, job: 'statement-reader' });
  const ids = new Map(properties.map((p) => [p.id, p]));
  const isDate = (s) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
  const lines = (Array.isArray(json.lines) ? json.lines : [])
    .filter((l) => Number.isFinite(Number(l.amount)))
    .map((l) => {
      const p = ids.get(l.property_id) || null;
      return {
        property_id: p?.id ?? null,
        property_hint: p?.name ?? (l.property_id ? String(l.property_id).slice(0, 120) : null),
        date: isDate(l.date),
        description: String(l.description || 'Statement line').slice(0, 300),
        category: categories.includes(l.category) ? l.category : 'Other',
        amount: Math.round(Number(l.amount) * 100) / 100,
        capital_or_revenue: 'revenue',
      };
    });
  const result = {
    period_start: isDate(json.period_start),
    period_end: isDate(json.period_end),
    stated_payout: Number.isFinite(Number(json.stated_payout)) && json.stated_payout !== null ? Math.abs(Number(json.stated_payout)) : null,
    lines,
    notes: [],
  };
  for (const l of result.lines) if (!l.date) l.date = result.period_end;
  return result;
}
