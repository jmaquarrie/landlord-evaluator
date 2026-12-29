import { MAX_REMORTGAGE_MONTHS } from '../lib/defaults.js';
import { ukToday } from '../lib/ukDate.js';
import { useEffect, useRef, useState } from 'react';
import { useTargetIrr } from '../os/useTargetIrr.js';
import { useSession } from '../os/session.jsx';
import { api, serverConfigured } from '../os/api.js';
import { useStore } from '../state/store.jsx';
import { requiredIcr } from '../lib/finance/deal.js';
import { marginalRate } from '../lib/finance/tax.js';
import { pct } from '../lib/format.js';
import { PageHeader } from '../os/components.jsx';
import { confirmDialog, noticeDialog } from '../os/ConfirmDialog.jsx';
import { Button, Card, NumberInput, Segmented, Select, Tag, TextInput, Toggle, IconButton } from '../components/ui.jsx';

function Section({ title, info, hint, children }) {
  return (
    <Card title={title} info={info} fold={!!hint} subtitle={hint}>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">{children}</div>
    </Card>
  );
}

/** The 10-year return you want. Kept with the deals and, when there is a server, there too, a moment after you stop typing. */
function TargetReturn() {
  const { setSettings } = useStore();
  const { isAdmin } = useSession();
  const target = useTargetIrr();
  const [typed, setTyped] = useState(null);
  const timer = useRef(null);
  const waiting = useRef(null);
  const send = () => {
    clearTimeout(timer.current);
    const value = waiting.current;
    waiting.current = null;
    if (value) api.put('/api/config/settings/brr_targets', { value }).catch((e) => noticeDialog({ title: 'Your target return was not saved', message: e.message }));
  };
  useEffect(() => send, []); // leaving the page sends what was typed last
  const server = serverConfigured();
  if (server && !isAdmin) return null;
  const change = (targetIrr) => {
    if (!(targetIrr > 0)) return;
    setTyped(targetIrr);
    setSettings({ brrTargets: { targetIrr } });
    if (!server) return;
    waiting.current = { targetIrr };
    clearTimeout(timer.current);
    timer.current = setTimeout(send, 800);
  };
  return <NumberInput label="Target 10-year IRR" kind="percent" max={2} value={typed ?? target} onChange={change} info="Offers that reach it are highlighted on a deal" />;
}

export function BuyBoxPage() {
  const { buyBox, setBuyBox } = useStore();
  return (
    <div className="space-y-4">
      <Section title="Buy box" info="Deals that meet all of these are marked as passing.">
        <NumberInput label="Max asking price" kind="money" value={buyBox.maxPrice} onChange={(v) => setBuyBox({ maxPrice: v })} />
        <NumberInput label="Max money left in" kind="money" value={buyBox.maxLeftIn} onChange={(v) => setBuyBox({ maxLeftIn: v })} info="Also the target for max offer" />
        <NumberInput label="Min gross yield" kind="percent" value={buyBox.minYield} onChange={(v) => setBuyBox({ minYield: v })} info="Rent ÷ purchase price" />
        <NumberInput label="Min cashflow after tax" kind="money" suffix="/mo" value={buyBox.minCashflow} onChange={(v) => setBuyBox({ minCashflow: v })} />
        <TargetReturn />
        <div className="sm:col-span-2">
          <div className="mb-1 text-xs font-medium text-muted">Areas</div>
          <div className="flex flex-wrap items-center gap-1.5">
            {buyBox.areas.length ? (
              buyBox.areas.map((s) => (
                <Tag key={s} tone="accent">{s}<IconButton label={`Remove ${s}`} onClick={() => setBuyBox({ areas: buyBox.areas.filter((x) => x !== s) })} /></Tag>
              ))
            ) : (
              <span className="text-sm text-muted">Any area.</span>
            )}
            <a href="#/areas" className="ml-1 text-xs font-medium text-ink hover:underline">
              Add from Area finder
            </a>
          </div>
        </div>
      </Section>

      <a className="inline-block text-sm text-ink underline decoration-edge underline-offset-2" href="#/deals">Review the pipeline</a>
    </div>
  );
}

export default function AssumptionsPage() {
  const store = useStore();
  const { assumptions: A, setAssumptions, buyBox, settings, setSettings, resetAssumptions } = store;
  const fileRef = useRef(null);
  const set = (section, patch) => setAssumptions({ [section]: patch });
  const owners = A.buyer.owners;
  const setOwner = (i, patch) => set('buyer', { owners: owners.map((o, j) => (j === i ? { ...o, ...patch } : o)) });

  const exportData = () => {
    const blob = new Blob([JSON.stringify({ deals: store.deals, assumptions: A, buyBox, settings, areaRents: store.areaRents }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `brr-deals-${ukToday()}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const importData = async (file) => {
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.deals)) throw new Error('No deals in file');
      if (await confirmDialog({
        title: 'Replace what is here?',
        message: `The ${data.deals.length} deals in this file take the place of yours.`,
        confirmLabel: 'Replace',
        cancelLabel: 'Cancel',
        danger: true,
      })) store.replaceAll(data);
    } catch (e) {
      noticeDialog({ title: "That file couldn't be read", message: e.message });
    }
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader title="Buy box & assumptions" info="Defaults for every deal. Changes apply straight away." menu={[
        { label: 'Reset to defaults', onClick: async () => {
          if (!(await confirmDialog({
            title: 'Reset every assumption?',
            message: 'They go back to the defaults. Your deals and buy box are kept.',
            confirmLabel: 'Reset',
            cancelLabel: 'Cancel',
            danger: true,
          }))) return;
          resetAssumptions();
        } },
        { label: 'Download backup', onClick: exportData },
        { label: 'Restore from backup', onClick: () => fileRef.current?.click() },
      ]} />
      <input ref={fileRef} type="file" accept="application/json" aria-label="Backup file" className="hidden" onChange={(e) => e.target.files?.[0] && importData(e.target.files[0])} />

      <BuyBoxPage />
      <Card title="Buyer" info="Drives stamp duty, tax and lender rental cover.">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-4">
            <Segmented
              label="Buy as"
              value={A.buyer.type}
              onChange={(v) => set('buyer', { type: v })}
              options={[
                { value: 'company', label: 'Limited company' },
                { value: 'individual', label: 'Personally' },
              ]}
            />
            <Select
              aria-label="Where you buy"
              value={A.buyer.nation}
              onChange={(v) => set('buyer', { nation: v })}
              options={[
                { value: 'england', label: 'England or NI' },
                { value: 'scotland', label: 'Scotland' },
                { value: 'wales', label: 'Wales' },
              ]}
            />
            <Tag tone="accent">Lender wants {pct(requiredIcr(A), 0)} rental cover</Tag>
          </div>
          {A.buyer.type === 'individual' && (
            <>
              <div className="space-y-2">
                {owners.map((o, i) => (
                  <div key={i} className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_120px_auto]">
                    <TextInput label="Owner" value={o.name} onChange={(v) => setOwner(i, { name: v })} />
                    <NumberInput label="Other income per year" kind="money" value={o.income} onChange={(v) => setOwner(i, { income: v })} hint={`${pct(marginalRate(o.income), 0)} taxpayer`} />
                    <NumberInput label="Share" kind="percent" value={o.share} onChange={(v) => setOwner(i, { share: v })} />
                    {owners.length > 1 && (
                      <Button onClick={() => set('buyer', { owners: owners.filter((_, j) => j !== i) })}>
                        Remove
                      </Button>
                    )}
                  </div>
                ))}
                {owners.length < 4 && (
                  <Button onClick={() => set('buyer', { owners: [...owners, { name: `Owner ${owners.length + 1}`, income: 30000, share: 0.5 }] })}>
                    Add owner
                  </Button>
                )}
              </div>
              <Toggle checked={A.buyer.ownsOtherHome} onChange={(v) => set('buyer', { ownsOtherHome: v })} label="I already own a home" info="Triggers the additional-property surcharge on stamp duty" />
              <Toggle
                checked={A.buyer.propertyRates2027}
                onChange={(v) => set('buyer', { propertyRates2027: v })}
                label="Use 2027 property income tax rates"
                info="22/42/47% on rental profit from April 2027"
              />
            </>
          )}
        </div>
      </Card>

      <Section title="Cash">
        <NumberInput label="Cash pot available" kind="money" value={settings.cashPot} onChange={(v) => setSettings({ cashPot: v })} info="Used to show how many deals you can fund" />
        <NumberInput label="Refurb price factor" value={settings.regionFactor} step={0.05} onChange={(v) => setSettings({ regionFactor: v })} info="1 = North West. London ~1.5, North East ~0.9" />
      </Section>

      <Section title="Buying and bridging" hint="Fees, and what a bridge costs">
        <NumberInput label="Legals" kind="money" value={A.purchase.legals} onChange={(v) => set('purchase', { legals: v })} />
        <NumberInput label="Survey" kind="money" value={A.purchase.survey} onChange={(v) => set('purchase', { survey: v })} />
        <NumberInput label="Other fees (sourcing, auction)" kind="money" value={A.purchase.otherFees} onChange={(v) => set('purchase', { otherFees: v })} />
        <div className="flex items-end pb-1 sm:col-span-2 lg:col-span-3">
          <Toggle checked={A.bridging.use} onChange={(v) => set('bridging', { use: v })} label="Buy with bridging finance" info="Off = buy with cash" />
        </div>
        {A.bridging.use && (
          <>
            <NumberInput label="Bridging LTV" kind="percent" value={A.bridging.ltv} onChange={(v) => set('bridging', { ltv: v })} />
            <NumberInput label="Monthly interest" kind="percent" value={A.bridging.monthlyRate} onChange={(v) => set('bridging', { monthlyRate: v })} />
            <NumberInput label="Arrangement fee" kind="percent" value={A.bridging.arrangementPct} onChange={(v) => set('bridging', { arrangementPct: v })} />
            <NumberInput label="Exit fee" kind="percent" value={A.bridging.exitPct} onChange={(v) => set('bridging', { exitPct: v })} />
          </>
        )}
      </Section>

      <Section title="Refurb" hint="Contingency and holding costs">
        <NumberInput label="Contingency" kind="percent" value={A.refurb.contingencyPct} onChange={(v) => set('refurb', { contingencyPct: v })} />
        <NumberInput label="Holding costs while empty" kind="money" suffix="/mo" value={A.refurb.holdingPerMonth} onChange={(v) => set('refurb', { holdingPerMonth: v })} info="Council tax, insurance, utilities" />
        <NumberInput label="Months before it is let" suffix="mo" min={0} max={60} value={A.refurb.lettingMonths} onChange={(v) => set('refurb', { lettingMonths: v })} info="For a deal that remortgages later. You pay the mortgage and holding costs until then" />
      </Section>

      <Section title="Refinance" hint="Rate, term, lender tests and fees">
        <NumberInput label="LTV" kind="percent" value={A.refi.ltv} onChange={(v) => set('refi', { ltv: v })} />
        <NumberInput label="Months before a remortgage" suffix="mo" min={1} max={MAX_REMORTGAGE_MONTHS} value={A.refi.remortgageMonths} onChange={(v) => set('refi', { remortgageMonths: v })} info="Where Remortgage later starts on a deal" />
        <NumberInput label="Mortgage rate" kind="percent" value={A.refi.rate} onChange={(v) => set('refi', { rate: v })} />
        <NumberInput label="Lender stress rate" kind="percent" value={A.refi.icrStressRate} onChange={(v) => set('refi', { icrStressRate: v })} info="Used for rental cover" />
        <Select
          label="Mortgage type"
          value={A.refi.repayment}
          onChange={(v) => set('refi', { repayment: v })}
          options={[
            { value: 'interest_only', label: 'Interest only' },
            { value: 'repayment', label: 'Repayment' },
          ]}
        />
        <NumberInput label="Term" suffix="yrs" value={A.refi.termYears} onChange={(v) => set('refi', { termYears: v })} />
        <NumberInput label="Product fee" kind="percent" value={A.refi.productFeePct} onChange={(v) => set('refi', { productFeePct: v })} />
        <NumberInput label="Broker fee" kind="money" value={A.refi.brokerFee} onChange={(v) => set('refi', { brokerFee: v })} />
        <NumberInput label="Valuation fee" kind="money" value={A.refi.valuationFee} onChange={(v) => set('refi', { valuationFee: v })} />
        <NumberInput label="Refinance legals" kind="money" value={A.refi.legals} onChange={(v) => set('refi', { legals: v })} />
      </Section>

      <Section title="Running costs" hint="Voids, management, maintenance and insurance">
        <NumberInput label="Voids" kind="percent" value={A.operating.voidPct} onChange={(v) => set('operating', { voidPct: v })} />
        <NumberInput label="Letting and management" kind="percent" value={A.operating.managementPct} onChange={(v) => set('operating', { managementPct: v })} info="Of rent collected, incl. VAT" />
        <NumberInput label="Maintenance" kind="percent" value={A.operating.maintenancePct} onChange={(v) => set('operating', { maintenancePct: v })} />
        <NumberInput label="Insurance" kind="money" suffix="/yr" value={A.operating.insurance} onChange={(v) => set('operating', { insurance: v })} />
        <NumberInput label="Compliance and licensing" kind="money" suffix="/yr" value={A.operating.compliance} onChange={(v) => set('operating', { compliance: v })} info="Gas safety, EICR, licence, landlord database" />
        <NumberInput label="Other" kind="money" suffix="/yr" value={A.operating.other} onChange={(v) => set('operating', { other: v })} />
      </Section>

      <Section title="Growth and selling" hint="House prices, rents and selling costs">
        <NumberInput label="House price growth" kind="percent" value={A.growth.housePrice} onChange={(v) => set('growth', { housePrice: v })} />
        <NumberInput label="Rent growth" kind="percent" value={A.growth.rent} onChange={(v) => set('growth', { rent: v })} />
        <NumberInput label="Index fund return" kind="percent" value={A.growth.indexFund} onChange={(v) => set('growth', { indexFund: v })} info="Long-run global equity ~7%" />
        <NumberInput label="Fixed rate length" suffix="yrs" value={A.growth.fixYears} onChange={(v) => set('growth', { fixYears: v })} />
        <NumberInput label="Rate after the fix" kind="percent" value={A.growth.rateAfterFix} onChange={(v) => set('growth', { rateAfterFix: v })} />
        <NumberInput label="Selling costs" kind="percent" value={A.exit.sellingPct} onChange={(v) => set('exit', { sellingPct: v })} />
      </Section>

      <ServerSync />

    </div>
  );
}

function ServerSync() {
  const { server } = useStore();
  return (
    <Card title="Server sync" fold subtitle="Where your deals are kept" info="Keep deals on your own server and use them on any device.">
      <p className="text-sm text-muted">
        {server.url ? `Connected: ${server.status === 'synced' ? 'synced' : server.status}.` : 'Not connected: deals are saved in this browser only.'}{' '}
        <a href="#/settings/server" className="font-medium text-ink underline decoration-edge underline-offset-2">Server settings</a>
      </p>
    </Card>
  );
}
