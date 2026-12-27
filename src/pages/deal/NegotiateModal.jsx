import { useMemo, useState } from 'react';
import { Button, Chip, DataTable, Heading, IconButton, Modal, Notice, NumberInput, Stat, TextButton } from '../../components/ui.jsx';
import { agreePatch, askPatch, atPrice, forgetPatch, limitPatch, offerPatch, pricePoints, priceRange, PRICE_STEP, saidSoFar } from '../../lib/negotiate.js';
import { gbp } from '../../lib/format.js';
import { dayMonth } from '../../os/format.js';
import { confirmDialog } from '../../os/ConfirmDialog.jsx';
import { useStore } from '../../state/store.jsx';

const OFFER_WORDS = { pending: 'waiting', countered: 'they came back', rejected: 'turned down', accepted: 'agreed', superseded: 'replaced' };

/** Your limit first, agreed with yourself before the call. After that, every price said gets an answer. */
export default function NegotiateModal({ deal, a, update, target, close }) {
  const { settings } = useStore();
  const limit = deal.negotiation?.limit;
  const [settingLimit, setSettingLimit] = useState(!limit);
  const [draft, setDraft] = useState(limit || a.maxOffer || null);
  const [price, setPrice] = useState(() => pricePoints(deal)[0]?.amount || a.inputs.purchasePrice);
  const now = useMemo(() => atPrice(a, price, target), [a, price, target]);

  if (settingLimit) {
    const saveLimit = () => { update(limitPatch(deal, draft)); setSettingLimit(false); };
    return (
      <Modal open title="Negotiate price" onClose={close} footer={<>
        <Button onClick={limit ? () => setSettingLimit(false) : close}>Cancel</Button>
        <Button variant="primary" disabled={!(draft >= 1000)} onClick={saveLimit}>Set limit</Button>
      </>}>
        <div className="space-y-3">
          <p className="text-sm">Decide the most you will pay before you ring. It stays in view while you talk.</p>
          <NumberInput label="Your limit" kind="money" min={0} value={draft} onChange={setDraft}
            hint={a.maxOffer ? `Your max offer is ${gbp(a.maxOffer)}, which leaves ${gbp(target)} or less in.`
              : a.brr.directMortgage ? 'This plan keeps its first mortgage, so there is no max offer to start from.'
                : `No price leaves ${gbp(target)} or less in with these figures.`} />
          {deal.estimated?.arv && <Notice tone="warning">The value after works is still a guess from the asking price, so the max offer is too.</Notice>}
        </div>
      </Modal>
    );
  }

  const known = price >= 1000;
  const over = price - limit;
  const { min, max } = priceRange(deal);
  const share = Math.min(100, Math.max(0, ((limit - min) / (max - min)) * 100));
  const log = saidSoFar(deal);
  // Off once noted, so it shows it was saved and a second press can't note it twice.
  const noted = (by) => log.find((x) => x.by === by)?.amount === price;
  const nudge = (by) => setPrice(Math.max(PRICE_STEP, price + by));
  const agree = async () => {
    if (!(await confirmDialog({
      title: over > 0 ? 'Agree above your limit' : 'Agree this price',
      message: `${over > 0 ? `${gbp(price)} is ${gbp(over)} over the limit you set. ` : ''}This marks ${gbp(price)} as accepted and makes it the deal’s purchase price.`,
      confirmLabel: 'Agree price', danger: false,
    }))) return;
    update(agreePatch(deal, price, settings));
    close();
  };

  return (
    <Modal open title="Negotiate price" onClose={close} footer={<>
      <Button disabled={!known || noted('them')} onClick={() => update(askPatch(deal, price))}>They said it</Button>
      <Button disabled={!known || noted('you')} onClick={() => update(offerPatch(deal, price, settings))}>I offered it</Button>
      <Button variant="primary" disabled={!known} onClick={agree}>Agree price</Button>
    </>}>
      <div className="space-y-3">
        <div className="flex items-end gap-2">
          <NumberInput className="min-w-0 flex-1" label="Price being talked about" kind="money" min={0} value={price} onChange={setPrice} />
          <IconButton boxed icon="down" label={`${gbp(PRICE_STEP)} less`} disabled={price <= PRICE_STEP} onClick={() => nudge(-PRICE_STEP)} />
          <IconButton boxed icon="up" label={`${gbp(PRICE_STEP)} more`} onClick={() => nudge(PRICE_STEP)} />
        </div>
        <div className="relative h-7">
          <div className="absolute inset-x-0 top-1/2 flex h-2 -translate-y-1/2 overflow-hidden rounded-full" aria-hidden="true">
            <div className="bg-emerald-500" style={{ width: `${share}%` }} /><div className="flex-1 bg-rose-500" />
          </div>
          <input type="range" className="price-range absolute inset-0 w-full" aria-label="Price" aria-valuetext={gbp(price)}
            min={min} max={max} step={PRICE_STEP} value={price} onChange={(e) => setPrice(Number(e.target.value))} />
        </div>
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
          {pricePoints(deal).map((p) => <Chip key={p.id} active={p.amount === price} onClick={() => setPrice(p.amount)}>{p.label} {gbp(p.amount)}</Chip>)}
        </div>

        {known && <>
          <div role="status"><Notice tone={over > 0 ? 'danger' : now.fixes ? 'warning' : 'success'}>
            <span className="block font-display text-lg font-bold">{over > 0 ? `${gbp(over)} over your limit` : over === 0 ? 'Right on your limit' : `${gbp(-over)} under your limit`}</span>
            {over > 0 ? 'Offer less, or be ready to walk away.' : now.fixes ? 'But it leaves more of your money in than your target.' : over === 0 ? 'This is as far as you go.' : 'You can say yes to this.'}
          </Notice></div>
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Cash needed" value={gbp(now.cashIn)} />
            {now.keepsMortgage ? <Stat label="Yield" value={`${((a.inputs.rent * 1200) / price).toFixed(1)}%`} hint="Before costs" />
              : <Stat label="Left in" value={gbp(now.leftIn)} tone={now.fixes ? 'danger' : 'success'} hint={`Target ${gbp(target)}`} />}
            <Stat label="A month" value={gbp(now.monthly)} tone={now.monthly >= 0 ? 'neutral' : 'danger'} hint="After tax" />
          </div>
          {now.fixes && <div className="panel-inset p-3 text-sm">
            <Heading size="label">To make {gbp(price)} work, one of these</Heading>
            <ul className="mt-1.5 list-disc space-y-1 pl-4">
              {now.fixes.worksDown != null && <li>Spend {gbp(now.fixes.worksDown)} less on the works</li>}
              {now.fixes.valueUp != null && <li>Get a value {gbp(now.fixes.valueUp)} higher after the works</li>}
              <li>Leave {gbp(now.fixes.leaveIn)} more in than your target</li>
            </ul>
          </div>}
          <p className="text-xs text-muted">Every £1,000 on the price {now.keepsMortgage ? 'needs' : 'leaves'} about {gbp(now.perThousand)} more of your money {now.keepsMortgage ? 'up front' : 'in'}.</p>
        </>}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-sm">
          <span>Your limit is <strong>{gbp(limit)}</strong>{deal.negotiation.firstLimit !== limit && <span className="text-muted">. You first said {gbp(deal.negotiation.firstLimit)}</span>}</span>
          <TextButton onClick={() => { setDraft(limit); setSettingLimit(true); }}>Change limit</TextButton>
        </div>
        {log.length > 0 && <DataTable flush tight>
          <tbody>
            {log.map((x) => <tr key={x.id}>
              <td>{x.by === 'them' ? 'They said' : 'You offered'}</td>
              <td className="text-right font-semibold tabular-nums">{gbp(x.amount)}</td>
              <td className="text-muted">{dayMonth(x.date)}{x.by === 'you' && OFFER_WORDS[x.status] ? `, ${OFFER_WORDS[x.status]}` : ''}</td>
              <td className="text-right">{x.status !== 'accepted' && <IconButton label={`Remove ${gbp(x.amount)}`} onClick={() => update(forgetPatch(deal, x))} />}</td>
            </tr>)}
          </tbody>
        </DataTable>}
      </div>
    </Modal>
  );
}
