// Haggling over a price (Deal › Negotiate price): what a price does to the deal, and a note of who said
// what. The sums are the ones behind the deal's own figures, so the two never disagree.
//
// Kept on the deal:
//   offers       [{ id, amount, date, status, at? }]  what you offered, newest first (also in Notes and offers)
//   negotiation  { limit, limitOn, firstLimit, asks: [{ id, amount, date, at, offerId }] }  asks are what they said
import { dealStages, nextMilestone } from './defaults.js';
import { calcBrr, holdYear } from './finance/deal.js';
import { uid } from './format.js';

export const PRICE_STEP = 500;

/** The smallest x in [lo, hi] for which ok(x) holds, when ok turns from false to true once. Null if it never does. */
function smallest(ok, lo, hi) {
  if (!ok(hi)) return null;
  if (ok(lo)) return lo;
  for (let i = 0; i < 50; i += 1) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * The deal at another price. `a` is analyseDeal's answer for the deal, `target` the most you want left in.
 * `fixes` is what would bring the money left in back to the target at this price: any one of them is
 * enough by itself, and null means that one can't do it alone.
 */
export function atPrice(a, price, target) {
  const inputs = { ...a.inputs, purchasePrice: price };
  const run = (patch) => calcBrr({ ...inputs, ...patch }, a.A);
  const brr = run();
  const monthly = holdYear({ monthlyRent: inputs.rent, loan: brr.refiLoan, balance: brr.refiLoan, rate: a.A.refi.rate, A: a.A, serviceCharge: inputs.serviceCharge }).net / 12;
  const out = {
    price, cashIn: brr.cashIn, leftIn: brr.moneyLeftIn, monthly, keepsMortgage: brr.directMortgage,
    perThousand: run({ purchasePrice: price + 1000 }).moneyLeftIn - brr.moneyLeftIn, fixes: null,
  };
  // Keeping the first mortgage pays nothing back, so a target for money left in means nothing.
  if (brr.directMortgage || brr.moneyLeftIn <= target) return out;
  const cut = smallest((x) => run({ refurbCost: inputs.refurbCost - x }).moneyLeftIn <= target, 0, inputs.refurbCost);
  const rise = inputs.arv > 0 ? smallest((x) => run({ arv: inputs.arv + x }).moneyLeftIn <= target, 0, inputs.arv * 0.5) : null;
  return {
    ...out,
    fixes: {
      leaveIn: Math.ceil((brr.moneyLeftIn - target) / 100) * 100,
      worksDown: cut == null ? null : Math.min(inputs.refurbCost, Math.ceil(cut / 100) * 100),
      valueUp: rise == null ? null : Math.ceil(rise / 500) * 500,
    },
  };
}

/** Both sides in the order they were said, newest first. Entries from one day with no time keep their order. */
export function saidSoFar(deal) {
  const when = (x) => x.at || x.date || '';
  return [
    ...(deal.negotiation?.asks || []).map((x) => ({ ...x, by: 'them' })),
    ...(deal.offers || []).map((x) => ({ ...x, by: 'you' })),
  ].sort((x, y) => (when(x) < when(y) ? 1 : when(x) > when(y) ? -1 : 0));
}

/** Prices worth jumping to, without repeats: what each side last said, halfway between, your limit and the asking price. */
export function pricePoints(deal) {
  const theirs = deal.negotiation?.asks?.[0]?.amount;
  const yours = deal.offers?.[0]?.amount;
  const halfway = theirs > yours ? Math.round((theirs + yours) / 2 / PRICE_STEP) * PRICE_STEP : null;
  const points = [
    { id: 'theirs', label: 'They said', amount: theirs },
    { id: 'halfway', label: 'Halfway', amount: halfway > yours && halfway < theirs ? halfway : null },
    { id: 'yours', label: 'You offered', amount: yours },
    { id: 'limit', label: 'Your limit', amount: deal.negotiation?.limit },
    { id: 'asking', label: 'Asking', amount: Number(deal.askingPrice) },
  ];
  return points.filter((p, i) => p.amount > 0 && points.findIndex((q) => q.amount === p.amount) === i);
}

/** Slider ends with room either side of every price in play. */
export function priceRange(deal) {
  const all = [...pricePoints(deal).map((p) => p.amount), Number(deal.purchasePrice)].filter((n) => n > 0);
  const step = PRICE_STEP * 2;
  return { min: Math.floor((Math.min(...all) * 0.9) / step) * step, max: Math.ceil((Math.max(...all) * 1.05) / step) * step };
}

// ---------------------------------------------------------------- changes, each a patch for updateDeal

const stamp = (now) => ({ at: now.toISOString(), date: now.toISOString().slice(0, 10) });

/** Set or move your limit. The first one is kept, so a limit that creeps up shows. */
export function limitPatch(deal, limit, now = new Date()) {
  const n = deal.negotiation || {};
  return { negotiation: { ...n, limit, limitOn: stamp(now).date, firstLimit: n.firstLimit ?? limit } };
}

/** Note an offer you made. A deal not yet at the Offered stage moves there, if you have that stage. */
export function offerPatch(deal, amount, settings, now = new Date()) {
  const stages = dealStages(settings);
  const at = stages.indexOf(deal.stage);
  return {
    offers: [{ id: uid(), amount, ...stamp(now), status: 'pending' }, ...(deal.offers || [])],
    stage: at >= 0 && at < stages.indexOf('Offered') ? 'Offered' : deal.stage,
  };
}

/** Note a price they gave. It answers your latest offer, if that was still waiting. */
export function askPatch(deal, amount, now = new Date()) {
  const n = deal.negotiation || {};
  const [latest, ...older] = deal.offers || [];
  const answers = latest?.status === 'pending';
  return {
    negotiation: { ...n, asks: [{ id: uid(), amount, ...stamp(now), ...(answers ? { offerId: latest.id } : {}) }, ...(n.asks || [])] },
    ...(answers ? { offers: [{ ...latest, status: 'countered' }, ...older] } : {}),
  };
}

/** Take back something noted by mistake. An offer it had answered goes back to waiting. */
export function forgetPatch(deal, entry) {
  const offers = deal.offers || [];
  if (entry.by === 'you') return { offers: offers.filter((o) => o.id !== entry.id) };
  const reopen = offers[0]?.id === entry.offerId && offers[0]?.status === 'countered';
  return {
    negotiation: { ...deal.negotiation, asks: deal.negotiation.asks.filter((x) => x.id !== entry.id) },
    ...(reopen ? { offers: [{ ...offers[0], status: 'pending' }, ...offers.slice(1)] } : {}),
  };
}

/** Change what became of an offer. Accepting one sets the price and moves the deal on, unless the purchase has begun. */
export function offerStatusPatch(deal, id, status, settings) {
  const offers = deal.offers || [];
  const accepted = status === 'accepted';
  const price = offers.find((o) => o.id === id)?.amount;
  return {
    ...(accepted && price > 0 && !deal.projectId && !deal.propertyId
      ? { purchasePrice: price, stage: nextMilestone(deal, settings, 'accepted') }
      : {}),
    offers: offers.map((o) => (o.id === id ? { ...o, status } : accepted && o.status === 'accepted' ? { ...o, status: 'superseded' } : o)),
  };
}

/** Agree a price: your latest offer if it was that amount, else a new one, marked accepted. */
export function agreePatch(deal, amount, settings, now = new Date()) {
  const latest = deal.offers?.[0];
  const offers = latest?.amount === amount && latest.status !== 'rejected' ? deal.offers : offerPatch(deal, amount, settings, now).offers;
  return offerStatusPatch({ ...deal, offers }, offers[0].id, 'accepted', settings);
}
