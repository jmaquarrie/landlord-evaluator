import { useMemo, useState } from 'react';
import { Button, DataTable, FigureInput, Heading, IconButton, Info, Modal, Notice, TextButton, cx } from '../../components/ui.jsx';
import { agreePatch, askPatch, atPrice, forgetPatch, gapBetween, limitPatch, offerPatch, openingPrice, pricePoints, priceRange, PRICE_STEP, saidSoFar, snapPrice } from '../../lib/negotiate.js';
import { gbp, gbpK, pct } from '../../lib/format.js';
import { dayMonth } from '../../os/format.js';
import { confirmDialog } from '../../os/ConfirmDialog.jsx';
import { useStore } from '../../state/store.jsx';

const OFFER_WORDS = { pending: 'waiting', countered: 'they came back', rejected: 'turned down', accepted: 'agreed', superseded: 'replaced' };
const LOOK = {
  yes: { box: 'border-emerald-200 bg-emerald-50', text: 'text-emerald-800' },
  care: { box: 'border-amber-200 bg-amber-50', text: 'text-amber-900' },
  no: { box: 'border-rose-200 bg-rose-50', text: 'text-rose-800' },
};

/** The answer to a price, in words. `leavesTooMuch`: more of your money stays in than your target. */
function answer(price, limit, leavesTooMuch) {
  const over = price - limit;
  if (over > 0) return { look: LOOK.no, title: `${gbp(over)} over your limit`, body: 'Offer less, or be ready to walk away.' };
  const title = over === 0 ? 'Right on your limit' : `${gbp(-over)} under your limit`;
  if (leavesTooMuch) return { look: LOOK.care, title, body: 'But it leaves more in than your target.' };
  return { look: LOOK.yes, title, body: over === 0 ? 'This is as far as you go.' : 'You can say yes to this.' };
}

/** Both sides on one line: their prices above it, yours below, green up to your limit and red past it. */
function PriceLine({ deal, limit, price, setPrice }) {
  const { min, max } = priceRange(deal);
  const at = (n) => `${Math.min(100, Math.max(0, ((n - min) / (max - min)) * 100))}%`;
  // Ends inset by half the handle, so a mark and the handle at the same price line up.
  const side = (list, who, theirs) => (list || []).slice(0, 6).map((x, i) => (
    <span key={x.id} style={{ left: at(x.amount) }} className={cx('absolute flex text-ink -translate-x-1/2 items-center gap-0.5 transition-[left] duration-300', theirs ? 'top-0 flex-col' : 'bottom-0 flex-col-reverse', i && 'opacity-35')}>
      <span className={cx('text-2xs font-semibold leading-3', i && 'invisible')}>{who}</span>
      <span className="h-2 w-0.5 rounded-full bg-current" />
    </span>
  ));
  return (
    <div className="relative h-16">
      <div className="absolute inset-x-3.5 inset-y-0" aria-hidden="true">
        {side(deal.negotiation?.asks, 'Them', true)}
        <div className="absolute inset-x-0 top-1/2 flex h-2 -translate-y-1/2 overflow-hidden rounded-full">
          <div className="bg-emerald-500 transition-[width] duration-300" style={{ width: at(limit) }} /><div className="flex-1 bg-rose-500" />
        </div>
        {side(deal.offers, 'You', false)}
      </div>
      <input type="range" className="price-range absolute inset-x-0 top-1/2 h-9 w-full -translate-y-1/2" aria-label="Slide to a price" aria-valuetext={gbp(price)}
        min={min} max={max} step={PRICE_STEP} value={price || min} onChange={(e) => setPrice(snapPrice(deal, Number(e.target.value)))} />
    </div>
  );
}

/** Your limit first, agreed with yourself before the call. After that, every price said gets an answer. */
export default function NegotiateModal({ deal, a, update, target, close }) {
  const { settings } = useStore();
  const limit = deal.negotiation?.limit;
  const [settingLimit, setSettingLimit] = useState(!limit);
  const [draft, setDraft] = useState(limit || a.maxOffer || null);
  const [price, setPrice] = useState(() => openingPrice(deal) || a.inputs.purchasePrice);
  const now = useMemo(() => atPrice(a, price || 0, target), [a, price, target]);
  // Minimised, the button says which deal it is.
  const title = `Negotiate ${String(deal.address || 'price').split(',')[0]}`;

  if (settingLimit) {
    const saveLimit = () => { update(limitPatch(deal, draft)); setSettingLimit(false); };
    return (
      <Modal open title={title} onClose={close} footer={<>
        <Button onClick={limit ? () => setSettingLimit(false) : close}>Cancel</Button>
        <Button variant="primary" className="flex-1 sm:flex-none" disabled={!(draft >= 1000)} onClick={saveLimit}>Set limit</Button>
      </>}>
        <div className="space-y-4 py-1 text-center">
          <div>
            <Heading size="title">What is the most you will pay?</Heading>
            <p className="mt-1 text-sm text-muted">Decide before you ring. It stays in view while you talk.</p>
          </div>
          <FigureInput label="Your limit" value={draft} onChange={setDraft} step={PRICE_STEP} />
          <p className="text-xs text-muted">{a.maxOffer ? `Your max offer is ${gbp(a.maxOffer)}, which leaves ${gbp(target)} or less in.`
            : a.brr.directMortgage ? 'This plan keeps its first mortgage, so there is no max offer to start from.'
              : `No price leaves ${gbp(target)} or less in with these figures.`}</p>
          {deal.estimated?.arv && <Notice tone="warning">The value after works is still a guess from the asking price, so the max offer is too.</Notice>}
        </div>
      </Modal>
    );
  }

  const known = price >= 1000;
  const says = answer(price, limit, !!now.fixes);
  const log = saidSoFar(deal);
  const gap = gapBetween(deal);
  const points = pricePoints(deal);
  const off = Number(deal.askingPrice) > 0 ? price / Number(deal.askingPrice) - 1 : null;
  const asking = off == null ? '' : Math.abs(off) < 0.0005 ? 'The asking price' : `${pct(Math.abs(off), 0)} ${off < 0 ? 'under' : 'over'} asking`;
  // Once noted the button says so and turns off, so a second press can't note it twice.
  const noted = (by) => known && log.find((x) => x.by === by)?.amount === price;
  const figures = [
    ['Cash needed', gbp(now.cashIn), 'Up front'],
    now.keepsMortgage ? ['Yield', pct((a.inputs.rent * 12) / price, 1), 'Before costs'] : ['Left in', gbp(now.leftIn), `Target ${gbpK(target)}`, now.fixes && 'text-rose-700'],
    ['A month', gbp(now.monthly), 'After tax', now.monthly < 0 && 'text-rose-700'],
  ];
  const agree = async () => {
    if (!(await confirmDialog({
      title: price > limit ? 'Agree above your limit?' : 'Agree this price?',
      message: `${price > limit ? `${gbp(price)} is ${gbp(price - limit)} over the limit you set. ` : ''}This marks ${gbp(price)} as accepted and makes it the deal’s purchase price.`,
      confirmLabel: 'Agree price', danger: false,
    }))) return;
    update(agreePatch(deal, price, settings));
    close();
  };

  return (
    <Modal open title={title} onClose={close} footer={<>
      <Button className="flex-1 sm:flex-none" disabled={!known || noted('them')} onClick={() => update(askPatch(deal, price))}>{noted('them') ? 'Noted' : 'They said it'}</Button>
      <Button className="flex-1 sm:flex-none" disabled={!known || noted('you')} onClick={() => update(offerPatch(deal, price, settings))}>{noted('you') ? 'Noted' : 'I offered it'}</Button>
      <Button variant="primary" className="flex-1 sm:flex-none" disabled={!known} onClick={agree}>Agree price</Button>
    </>}>
      <div className="space-y-4">
        <div className={cx('rounded-xl border p-3 text-center transition-colors', known ? says.look.box : 'border-line bg-paper')}>
          <FigureInput label="Price being talked about" value={price} onChange={setPrice} step={PRICE_STEP} className={known ? says.look.text : 'text-ink'} />
          {known && asking && <p className={cx('text-xs', says.look.text)}>{asking}</p>}
          <div role="status" className={cx('mt-2', known ? says.look.text : 'text-muted')}>
            <p className="font-display text-base font-semibold leading-snug">{known ? says.title : 'Type the price they said'}</p>
            <p className="text-sm">{known ? says.body : 'You will see at once if it works.'}</p>
          </div>
        </div>

        <div className="space-y-2">
          <PriceLine deal={deal} limit={limit} price={price} setPrice={setPrice} />
          <div className="flex gap-1" role="group" aria-label="Prices so far">
            {points.map((p) => (
              <button key={p.id} type="button" aria-pressed={p.amount === price} onClick={() => setPrice(p.amount)}
                className={cx('min-h-[44px] min-w-0 flex-1 rounded-lg px-0.5 py-1 text-center leading-tight transition', p.amount === price ? 'bg-brand-soft text-brand' : 'text-ink [@media(hover:hover)]:hover:bg-paper')}>
                <span className={cx('block truncate text-2xs', p.amount !== price && 'text-muted')}>{p.label}</span>
                <span className="block text-xs font-semibold tabular-nums">{gbp(p.amount)}</span>
              </button>
            ))}
          </div>
        </div>

        {known && <dl className="grid grid-cols-3 divide-x divide-line border-y border-line py-2.5">
          {figures.map(([label, value, hint, tone], i) => <div key={label} className="min-w-0 px-2.5 first:pl-0 last:pr-0">
            <dt className="flex items-center gap-1 text-xs text-muted">{label}{i === 1 && !now.keepsMortgage && <Info>Every £1,000 more on the price leaves about {gbp(now.perThousand)} more of your money in, once tax and interest are counted.</Info>}</dt>
            <dd className={cx('whitespace-nowrap font-display text-xl font-semibold tabular-nums', tone || 'text-ink')}>{value}</dd>
            <dd className="truncate text-2xs text-muted">{hint}</dd>
          </div>)}
        </dl>}

        {known && now.fixes && <section>
          <Heading>Any one of these makes {gbp(price)} work</Heading>
          <ul className="mt-1 text-sm">
            {[['Cheaper works, by', now.fixes.worksDown], ['A higher value after works, by', now.fixes.valueUp], ['Leaving in more than your target, by', now.fixes.leaveIn]]
              .filter(([, amount]) => amount != null).map(([words, amount]) => (
                <li key={words} className="flex items-center justify-between gap-3 border-b border-line py-1.5 last:border-b-0"><span>{words}</span><span className="font-semibold tabular-nums">{gbp(amount)}</span></li>
              ))}
          </ul>
        </section>}

        <section>
          <div className="flex items-center justify-between gap-2">
            <Heading>{gap == null ? 'So far' : gap > 0 ? `You are ${gbp(gap)} apart` : 'You have met'}</Heading>
            <TextButton onClick={() => { setDraft(limit); setSettingLimit(true); }}>Change limit</TextButton>
          </div>
          {deal.negotiation.firstLimit !== limit && <p className="text-xs text-muted">Your limit is {gbp(limit)}. You first said {gbp(deal.negotiation.firstLimit)}.</p>}
          {log.length ? <DataTable flush tight>
            <tbody>
              {log.map((x) => <tr key={x.id}>
                <td className="whitespace-nowrap">{x.by === 'them' ? 'They said' : 'You offered'}</td>
                <td className="whitespace-nowrap text-right font-semibold tabular-nums">{gbp(x.amount)}</td>
                <td className="text-muted">{dayMonth(x.date)}{x.by === 'you' && OFFER_WORDS[x.status] ? `, ${OFFER_WORDS[x.status]}` : ''}</td>
                <td className="text-right">{x.status !== 'accepted' && <IconButton label={`Remove ${gbp(x.amount)}`} onClick={() => update(forgetPatch(deal, x))} />}</td>
              </tr>)}
            </tbody>
          </DataTable> : <p className="mt-1 text-sm text-muted">Note each price as it is said, with the buttons below.</p>}
        </section>
      </div>
    </Modal>
  );
}
