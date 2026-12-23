// The email back to the agent after a viewing. The wording starts from these templates; the offer is
// always the figure the owner typed, and neither the max offer nor the cost estimates go in the email.

export const REPLY_KINDS = [
  { value: 'offer', label: 'Make an offer' },
  { value: 'decline', label: 'Not for me' },
  { value: 'think', label: 'Thinking it over' },
  { value: 'second', label: 'View again' },
];

const pounds = (n) => `£${Math.round(n).toLocaleString('en-GB')}`;

/** An offer to start from: the max offer after renovation, down to the nearest £500, never above asking. */
export function startingOffer(maxOffer, askingPrice) {
  const cap = Number(askingPrice) > 0 ? Math.min(maxOffer, Number(askingPrice)) : maxOffer;
  return cap > 0 ? Math.floor(cap / 500) * 500 || null : null;
}

/** @param {{ kind: string, name?: string, address?: string, offer?: number|null, repairs?: string[], signature?: string }} r */
export function replyTemplate({ kind, name = '', address = '', offer = null, repairs = [], signature = '' }) {
  const place = address || 'the property';
  const work = repairs.map((r) => `- ${r.replace(/:.*$/, '').trim()}`).join('\n');
  const middle = {
    offer: [
      `I would like to offer ${offer > 0 ? pounds(offer) : '£'} for ${place}, subject to survey and contract.`,
      work && `The offer allows for work I saw was needed:\n${work}`,
      'Could you put this to the seller and let me know what they say?',
    ],
    decline: [`I have decided not to take ${place} any further.`, 'Please keep me in mind for anything similar that comes up.'],
    think: ['I am going through the figures and will come back to you shortly.', 'In the meantime, please let me know if there is any other interest or an offer on the table.'],
    second: ['I would like to see it again before I decide.', work && `I want a closer look at:\n${work}`, 'Which days and times would suit?'],
  }[kind];
  return {
    subject: { offer: `Offer for ${place}`, decline: `Viewing at ${place}`, think: `Viewing at ${place}`, second: `Second viewing at ${place}` }[kind],
    body: [`Hi${name ? ` ${name}` : ''},`, `Thank you for showing me ${place}.`, middle.filter(Boolean).join('\n\n'), signature || 'Kind regards'].join('\n\n'),
  };
}

/** Amounts of money in the text that aren't one of `allowed`, so AI wording can't change or add a figure. */
export function otherAmounts(text, allowed = []) {
  const ok = new Set(allowed.filter((n) => n > 0).map((n) => Math.round(n)));
  const found = [...String(text).matchAll(/(£|GBP\s?)?\s?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(\s?(?:k|m|thousand|million)\b)?/gi)]
    .filter(([, sign, , unit]) => sign || unit)
    .map(([whole, , digits, unit = '']) => ({ whole: whole.trim(), value: Number(digits.replace(/,/g, '')) * (/^\s?(k|t)/i.test(unit) ? 1000 : /^\s?m/i.test(unit) ? 1e6 : 1) }));
  return [...new Set(found.filter((f) => !ok.has(f.value)).map((f) => f.whole))];
}
