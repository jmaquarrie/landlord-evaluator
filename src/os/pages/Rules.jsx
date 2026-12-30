// The rules and limits the app works by, each on the settings page of the part of the app it changes
// (decision 215). A rule is a dated setting: THRESHOLDS below holds the plain ones, and the rest have a card of their own.
import { useState } from 'react';
import ViewingCosts from '../components/ViewingCosts.jsx';
import { ChaserSettings } from './AssistantPage.jsx';
import { Button, Card, TextInput, Toggle, Chip, IconButton, TextButton, DataTable, Input, Picker } from '../../components/ui.jsx';
import { letOnly } from '../../lib/certificates.js';
import { api, useLoad } from '../api.js';
import { promptDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading } from '../components.jsx';
import { NATIONS, STRATEGIES, todayIso } from '../format.js';
import { plainKey } from '../../lib/plainKey.js';
import { slugKey } from '../fieldDefs.jsx';
import ReservesCard from '../components/ReservesCard.jsx';
import { LenderPackRules } from './LenderPackPage.jsx';
import { AreaRulesEditor, DealStagesEditor } from './PlanningPage.jsx';
import { ViewingChecklistEditor } from './ReviewPage.jsx';
import { LearnedWording, ListSettingCard } from './ImportPage.jsx';

const PORTFOLIO = {
  rental_law: { label: 'Rental rules (England)', info: 'Change these only if the law changes', fields: { registerFeeGbp: 'Landlord register fee a year (£)', registerRemindDays: 'Show register deadlines this many days ahead', registerDetailsDays: 'Days to finish a register entry', renewalRemindDays: 'Show the register renewal this many days ahead', rentNoticeMonths: 'Notice for a rent increase (months)', petReplyDays: 'Days to answer a pet request', petExtraDays: 'Extra days after more information' } },
  tenancy_alerts: { label: 'Tenancy alerts', fields: { fixedTermEndingDays: 'Remind before a fixed term ends (days)', depositProtectDays: 'Deposit must be protected within (days)', rentToleranceGbp: 'Ignore rent differences up to (£)' } },
  chasers: { label: 'Chasers', fields: { complianceLeadDays: 'Chase certificates due within (days)', repeatAfterDays: 'Chase again after (days)', repairLookbackDays: 'Check repairs on statements from the last (days)' } },
  property_advice: { label: 'What to do with a property', info: 'When keep, raise rent, refinance, sell or a company is worth suggesting', fields: { newRatePercent: 'Mortgage rate you could get now (%, 0: use the lender stress rate)', minYearlyGainGbp: 'Ignore gains smaller than this a year (£)', closeCallPercent: 'Selling must be ahead by this much (% of the total)', refinanceWindowDays: 'Consider a new mortgage this many days before a fix ends', minMonthsOfBooks: 'Use real costs once the books cover (months)' } },
  sell_vs_hold: { label: 'Sell or hold', fields: { years: 'Compare over (years)', sellingCostPercent: 'Selling costs (% of price)', houseGrowthPercent: 'House price growth (% a year)', rentGrowthPercent: 'Rent growth (% a year)', alternativeReturnPercent: 'Return on cash if sold (% a year)', cgtBasicPercent: 'CGT basic rate (%)', cgtHigherPercent: 'CGT higher rate (%)', cgtAllowanceGbp: 'CGT allowance per person (£)', cgtFinalMonths: 'Last months exempt if it was your home' } },
};
const DEALS = {
  listing_intake: { label: 'Listing intake and rent estimates', fields: { longListedDays: 'Long time listed after (days)', rentCompMonths: 'Use rents seen in the last (months)', minRentComps: 'Rents needed for an estimate' } },
  digest: { label: 'Morning digest', fields: { minScore: 'Hide listings scoring under', maxItems: 'Most listings shown', hours: 'Look back (hours)' } },
  outreach: { label: 'Outreach letters', text: ['senderName', 'senderPhone', 'senderEmail', 'senderAddress'], fields: { senderName: 'Your name on letters', senderPhone: 'Phone', senderEmail: 'Email', senderAddress: 'Return address', followUpDays: 'Send the next letter after (days)', maxSends: 'Most letters to one address' } },
};
const WORK = {
  approval_limits: { label: 'Approval limits', fields: { repairGbp: 'Repairs above this need your yes (£)' } },
  maintenance: { label: 'Following repairs', info: 'Quote, go-ahead, chasers, invoice and payment for maintenance projects', fields: { chaseAfterDays: 'Chase the agent after no news for (days, 0: never)', photosNeeded: 'Photos needed before work counts as finished (0: none)', toleranceGbp: 'Invoice and payment may differ by (£)', vatPercent: 'VAT added when a quote is plus VAT (%)' } },
  project_budget: { label: 'Project budgets', fields: { contingencyPercent: 'Contingency on top of budget (%)', warnOverPercent: 'Flag a category this % over budget' } },
};
const FINANCE = {
  rent_ledger: { label: 'Rent reconciliation', info: 'Used when checking rent against statements and bank payments.', fields: { graceDays: 'Days before overdue', toleranceGbp: 'Ignore differences up to (£)', defaultAgentFeePct: 'Default letting fee (%)', unexplainedDeductionThresholdGbp: 'Check deductions above (£)' } },
  performance: { label: 'Performance', info: 'How Finance › Overview judges your portfolio', fields: { requiredReturnPercent: 'Return you need (% a year)', strongAbovePercent: 'Strong when this far above it, weak when this far below (% points)', voidPercent: 'Allow for empty time (% of rent)',
    ltvLookPercent: 'Borrowing: look at (% of value)', ltvActPercent: 'Borrowing: act above (% of value)', fixLookDays: 'Fixed rate: look when it ends within (days)', fixActDays: 'Fixed rate: act when it ends within (days)', emptyActDays: 'Empty: act after (days)', oldValueMonths: 'A valuation is old after (months)' } },
  cashflow: { label: 'Cashflow forecast', fields: { maintenancePercentOfRent: 'Maintenance allowance (% of rent)', compliancePerPropertyGbp: 'Certificates per property per year (£)' } },
  capital_planner: { label: 'Capital planner and lender pack', fields: { targetLtvPercent: 'Refinance to LTV (%)', stressRatePercent: 'Lender stress rate (%)', icrCompanyPercent: 'Rental cover needed, company (%)', icrPersonalPercent: 'Rental cover needed, personal (%)', refinanceCostGbp: 'Cost to refinance (£)', minReleaseGbp: 'Smallest release worth doing (£)', dealCashNeededGbp: 'Cash a deal needs (£)' } },
  letting_agent_fee: { label: 'Letting agent fee', fields: { percentOfRent: 'Fee as % of rent' } },
  agent_watch: { label: 'Letting agent watchdog', info: 'What Finance › Agents asks about', fields: { toleranceGbp: 'Ignore differences up to (£)', statementGraceDays: 'A statement is late this many days after it was due', slowRepairDays: 'A repair is slow after (days)', lowRentPercent: 'A rent is low when this far under local adverts (%)', askAgainDays: 'Remind me if there is no answer after (days)', replyDays: 'Ask for a reply within (days)', newWithinDays: 'Raise problems up to this many days old' } },
  reconciliation: { label: 'Matching agent payments (FreeAgent)', fields: { daysBefore: 'Look from this many days before the statement ends', daysAfter: 'Up to this many days after', alertAfterDays: 'Warn if not in the bank after (days)', toleranceGbp: 'Amounts may differ by (£)' } },
  statement_learning: { label: 'Statement learning', fields: { autoAcceptAfter: 'Use learned wording after the same fix this many times (0: only when accepted)' } },
  incorporation: { label: 'Incorporation check', fields: { companyRatePremiumPercent: 'Company mortgage rate above personal (%)', companyRunningCostGbp: 'Company running costs a year (£)', legalCostGbp: 'Legal costs to move each property (£)', extractPercent: 'Take out as dividends (% of profit)', dividendAllowanceGbp: 'Dividend allowance (£)', dividendBasicPercent: 'Dividend tax, basic (%)', dividendHigherPercent: 'Dividend tax, higher (%)', dividendAdditionalPercent: 'Dividend tax, additional (%)' } },
  mtd_thresholds: { label: 'MTD for Income Tax thresholds', fields: { 2026: 'From 2026/27 (£)', 2027: 'From 2027/28 (£)', 2028: 'From 2028/29 (£)' } },
  company_alerts: { label: 'Company filing alerts', fields: { accountsDays: 'Show accounts due within (days)', confirmationDays: 'Show confirmation statement due within (days)' } },
};
const ALERTS = {
  attention_windows: { label: 'What needs attention, and when', info: 'Used by Today, the bell and the weekly review', fields: {
    complianceDays: 'Show certificates due within (days)', complianceAlertDays: 'Alert on certificates due within (days)', taskDays: 'Show tasks due within (days)',
    loanDays: 'Show loan dates within (days)', loanAlertDays: 'Alert on loan dates within (days)', insuranceDays: 'Show insurance renewals within (days)', insuranceAlertDays: 'Alert on insurance renewals within (days)',
    tenancyAlertDays: 'Alert when a fixed term ends within (days)', followUpDays: 'Show contact follow-ups due within (days)', emptyVisitDays: 'Visit an empty property every (days, 0: never)', backupDays: 'Warn when the last backup is older than (days, 0: never)' } },
  daily_brief: { label: 'Daily brief', info: 'What Today shows first. Edit phone delivery above.', fields: { items: 'Most things in the brief', urgentDays: 'Urgent when a legal or money deadline is within (days)', notUsefulDays: '“Not useful” lasts (days)', minGainGbp: 'Suggest a change to a property when it gains at least (£)' } },
};
const CONTACTS = {
  follow_up_cadences: { label: 'Follow-up cadence by contact type (days)', dynamic: true, fields: {} },
};
const APPROVALS = {
  approvals: { label: 'Approvals', fields: { expireAfterDays: 'Unanswered proposals expire after (days)' } },
};
const SCANS = {
  capture: { label: 'Scans', toggles: ['photosToAi', 'fromEmail'], info: 'Photos and files you add in Inbox › Scans, and certificates that arrive by email', fields: { reminderDaysBefore: 'Suggest a reminder this many days before a deadline', photosToAi: 'Send photos to your AI model (off: only the text the server reads from them)', fromEmail: 'Turn emailed certificates into a scan to check' } },
  ocr: { label: 'Reading photos and scans (OCR)', fields: { maxPages: 'Pages to read in a scanned PDF' } },
};

/** The saved rules, and the way to save one. */
function useRules() {
  const { isAdmin } = useSession();
  const settings = useLoad(() => api.get('/api/config/settings'), 'settings');
  const history = useLoad(() => api.get('/api/config/settings', { history: 'true' }), 'history');
  const [error, setError] = useState(null);
  const save = async (key, value, effective_from) => {
    setError(null);
    try {
      await api.put(`/api/config/settings/${key}`, { value, effective_from: effective_from || undefined });
      settings.reload();
      history.reload();
    } catch (e) {
      setError(e);
    }
  };
  /** What a card for one setting needs. A new key starts it again once a save has landed. */
  const card = (key, empty = {}) => {
    const value = settings.data?.[key] || empty;
    return { key: `${key}${JSON.stringify(value)}`, value, canEdit: isAdmin, onSave: (v) => save(key, v) };
  };
  return { settings, history, save, card, isAdmin, error: error || settings.error };
}

/** The plain rules in `of`, one card each. */
function Thresholds({ rules, of }) {
  if (rules.settings.loading) return <Loading />;
  return (
    <>
      <ErrorNotice error={rules.error} />
      {Object.entries(of).map(([key, meta]) => (
        <ThresholdCard key={key} name={key} meta={meta} value={rules.settings.data?.[key] || {}} canEdit={rules.isAdmin}
          history={(rules.history.data || []).filter((h) => h.key === key)} onSave={(v, from) => rules.save(key, v, from)} />
      ))}
    </>
  );
}

export function PortfolioRules() {
  const rules = useRules();
  if (rules.settings.loading) return <Loading />;
  const { key: complianceKey, value: checks, ...compliance } = rules.card('compliance_rules', []);
  const { key: areaKey, value: areas, ...area } = rules.card('area_rules', []);
  return (
    <>
      <ComplianceRules key={complianceKey} rules={checks} {...compliance} />
      <AreaRulesEditor key={areaKey} rules={areas} {...area} />
      <Thresholds rules={rules} of={PORTFOLIO} />
      {rules.isAdmin && <ChaserSettings />}
    </>
  );
}

export function DealRules() {
  const rules = useRules();
  if (rules.settings.loading) return <Loading />;
  const { key, ...refurb } = rules.card('refurb_history');
  return (
    <>
      <DealStagesEditor />
      <ViewingChecklistEditor />
      <ViewingCosts />
      <RefurbHistoryRule key={key} {...refurb} />
      <Thresholds rules={rules} of={DEALS} />
      <p className="text-sm text-muted">Your target return, costs and what makes a good deal are in <a className="text-ink underline decoration-edge underline-offset-2" href="#/buy-box">Deals › Buy box</a>.</p>
    </>
  );
}

export const WorkRules = () => <Thresholds rules={useRules()} of={WORK} />;
export const AlertRules = () => <Thresholds rules={useRules()} of={ALERTS} />;
export const ContactRules = () => <Thresholds rules={useRules()} of={CONTACTS} />;
export const ApprovalRules = () => <Thresholds rules={useRules()} of={APPROVALS} />;
export const ScanRules = () => <Thresholds rules={useRules()} of={SCANS} />;

export function FinanceRules() {
  const rules = useRules();
  if (rules.settings.loading || rules.history.loading) return <Loading />;
  const { key: reservesKey, ...reserves } = rules.card('reserves');
  // Saved over the figures in force: a rule that was once given a date would otherwise go on winning.
  const inForce = (rules.history.data || []).filter((h) => h.key === 'reserves' && h.effective_from <= todayIso()).map((h) => h.effective_from).sort().at(-1);
  const { key: packKey, ...pack } = rules.card('lender_pack');
  const { key: wordingKey, ...wording } = rules.card('statement_rules');
  const { key: capitalKey, ...capital } = rules.card('capital_revenue');
  const { key: companyKey, ...company } = rules.card('company_costs');
  return (
    <>
      <ReservesCard key={reservesKey} {...reserves} onSave={(v) => rules.save('reserves', v, inForce)} />
      <Thresholds rules={rules} of={FINANCE} />
      <LenderPackRules key={packKey} {...pack} rules={rules.settings.data?.compliance_rules || []} />
      {rules.settings.data?.statement_rules && <StatementRules key={wordingKey} {...wording} />}
      <LearnedWording />
      <ListSettingCard key={capitalKey} {...capital} title="Capital or revenue suggestions" info="How money lines are suggested as capital or revenue"
        lists={{ capitalCategories: 'Categories that are always capital', revenueCategories: 'Categories that are always revenue', capitalWords: 'Words that suggest capital (improvements)', revenueWords: 'Words that suggest revenue (repairs, running costs)' }} />
      <ListSettingCard key={companyKey} {...company} title="Company costs" info="Costs of the business, not of a home, whichever property FreeAgent has them under. They come off your overall return, not a property’s."
        lists={{ categories: 'Categories that are company costs', words: 'Words in the description that mean a company cost' }} />
    </>
  );
}

const HAS_A_PAGE = new Set([PORTFOLIO, DEALS, WORK, FINANCE, ALERTS, CONTACTS, APPROVALS, SCANS].flatMap(Object.keys).concat([
  'ai_budget', 'reserves', 'company_costs', 'invoices', 'lender_pack', 'rental_register', 'possession_grounds', 'compliance_rules', 'statement_rules', 'chaser_templates', 'area_rules', 'refurb_history', 'email_logging', 'capital_revenue', 'contact_capture', 'brr_targets', 'deal_stage_meta', 'project_kanban_columns',
]));

/** Settings the app keeps for itself, to read. Anything with a page of its own is changed there. */
export function OtherSettings() {
  const { settings } = useRules();
  const keys = Object.keys(settings.data || {}).filter((k) => !HAS_A_PAGE.has(k));
  if (!keys.length) return null;
  return (
    <Card fold title="Everything else that is saved" subtitle="To read only, as the server keeps it">
      <div className="space-y-3">
        {keys.map((key) => (
          <details key={key}>
            <summary>{plainKey(key)}</summary>
            <pre tabIndex={0} className="mt-1.5 overflow-x-auto rounded-lg bg-paper p-3 text-xs">{JSON.stringify(settings.data[key], null, 2)}</pre>
          </details>
        ))}
      </div>
    </Card>
  );
}

function RefurbHistoryRule({ value, canEdit, onSave }) {
  const [text, setText] = useState((value.excludeCategories || []).join(', '));
  const next = text.split(',').map((s) => s.trim()).filter(Boolean);
  const dirty = JSON.stringify(next) !== JSON.stringify(value.excludeCategories || []);
  return (
    <Card title="Refurb prices from past projects" info="Not counted as refurb spend">
      <TextInput label="Leave out (comma separated)" disabled={!canEdit} value={text} onChange={setText} />
      {canEdit && dirty && <div className="mt-3"><Button variant="primary" onClick={() => onSave({ ...value, excludeCategories: next })}>Save</Button></div>}
    </Card>
  );
}

function ThresholdCard({ name, meta, value, canEdit, history, onSave }) {
  const [form, setForm] = useState(value);
  const [from, setFrom] = useState('');
  const dirty = JSON.stringify(form) !== JSON.stringify(value);
  return (
    <Card title={meta.label} info={meta.info} subtitle={history.length > 1 ? `${history.length} dated values` : undefined}>
      <div className="grid gap-3 sm:grid-cols-3">
        {Object.entries(meta.dynamic ? Object.fromEntries(Object.keys(value).map((k) => [k, k])) : meta.fields).map(([k, label]) => (
          meta.toggles?.includes(k)
            ? <Toggle key={k} label={label} checked={form[k] !== false} onChange={(v) => canEdit && setForm({ ...form, [k]: v })} />
            : meta.text?.includes(k)
            ? <TextInput key={k} label={label} disabled={!canEdit} value={form[k] ?? ''} onChange={(v) => setForm({ ...form, [k]: v })} />
            : <TextInput key={k} label={label} inputMode="decimal" disabled={!canEdit} value={form[k] ?? ''} onChange={(v) => setForm({ ...form, [k]: v === '' ? null : Number(v.replace(/[^0-9.]/g, '')) })} />
        ))}
        {canEdit && <TextInput label="Applies from (optional)" type="date" info="Blank: applies to all dates" value={from} onChange={setFrom} />}
      </div>
      {canEdit && dirty && <div className="mt-3"><Button variant="primary" onClick={() => onSave(form, from)}>Save {name.replace(/_/g, ' ')}</Button></div>}
    </Card>
  );
}

function ComplianceRules({ rules, canEdit, onSave }) {
  const [rows, setRows] = useState(rules);
  const dirty = JSON.stringify(rows) !== JSON.stringify(rules);
  const set = (i, patch) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <Card title="Compliance rules" info="Checks per nation and strategy"
      actions={canEdit && dirty && <Button variant="primary" onClick={() => onSave(rows)}>Save rules</Button>}>
      <div className="overflow-x-auto">
        <DataTable flush>
          <thead><tr><th>Check</th><th>Every (months)</th><th>Or</th><th>Nations</th><th>Only for</th><th>Waits while empty</th><th>Remind (days before)</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.key}>
                <td><Input look="quiet" aria-label="Check name" disabled={!canEdit} value={r.label} onChange={(e) => set(i, { label: e.target.value })} className="w-full" /></td>
                <td><Input aria-label="Interval months" disabled={!canEdit} type="number" value={r.intervalMonths ?? ''} onChange={(e) => set(i, { intervalMonths: e.target.value ? Number(e.target.value) : undefined })} className="w-20" /></td>
                <td className="text-xs text-muted">{r.area ? 'in a licensing area' : r.trigger ? r.trigger.replace(/_/g, ' ') : ''}</td>
                <td>
                  <span className="flex flex-wrap gap-1">
                    {NATIONS.map((n) => {
                      const on = (r.nations || []).includes(n.value);
                      return <Chip active={on} key={n.value} disabled={!canEdit} onClick={() => set(i, { nations: on ? r.nations.filter((x) => x !== n.value) : [...(r.nations || []), n.value] })}>{n.label.split(' ')[0]}</Chip>;
                    })}
                  </span>
                </td>
                <td>
                  <span className="flex flex-wrap gap-1" title="Blank: every property">
                    {STRATEGIES.filter((s) => s.value !== 'other').map((s) => {
                      const on = (r.strategies || []).includes(s.value);
                      return <Chip active={on} key={s.value} disabled={!canEdit} onClick={() => set(i, { strategies: on ? r.strategies.filter((x) => x !== s.value) : [...(r.strategies || []), s.value] })}>{s.value === 'sa' ? 'SA' : s.label.split(' ')[0]}</Chip>;
                    })}
                  </span>
                </td>
                <td><input type="checkbox" className="h-4 w-4 accent-brand" aria-label={`${r.label} waits while the property is empty`} disabled={!canEdit} checked={letOnly(r)} onChange={(e) => set(i, { letOnly: e.target.checked })} /></td>
                <td><Input aria-label="Remind days" disabled={!canEdit} value={(r.remindDays || []).join(', ')} onChange={(e) => set(i, { remindDays: e.target.value.split(',').map((x) => Number(x.trim())).filter((x) => x > 0) })} className="w-28" /></td>
                <td className="text-right">{canEdit && <IconButton icon="close" label={`Remove ${r.label}`} tone="danger" onClick={() => setRows(rows.filter((_, j) => j !== i))} />}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </div>
      {canEdit && (
        <TextButton className="mt-2" onClick={async () => {
          const label = await promptDialog({ title: 'Add a check', label: 'Name of the check', hint: 'For example Legionella risk assessment.', confirmLabel: 'Add check' });
          if (label) setRows((now) => [...now, { key: slugKey(label), label, intervalMonths: 12, nations: ['england'], remindDays: [30] }]);
        }}>Add check</TextButton>
      )}
    </Card>
  );
}

// How the built-in statement reader turns agent wording into categories (Finance > Agent statements).
function StatementRules({ value, canEdit, onSave }) {
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const [form, setForm] = useState(value);
  const rows = form.keywords || [];
  const setRow = (i, patch) => setForm({ ...form, keywords: rows.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const move = (i, d) => {
    const next = [...rows];
    const [r] = next.splice(i, 1);
    next.splice(Math.max(0, Math.min(next.length, i + d)), 0, r);
    setForm({ ...form, keywords: next });
  };
  const [text, setText] = useState({ payoutWords: (value.payoutWords || []).join(', '), skipWords: (value.skipWords || []).join(', ') });
  const toList = (t) => t.split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
  const merged = { ...form, payoutWords: toList(text.payoutWords), skipWords: toList(text.skipWords) };
  const dirty = JSON.stringify(merged) !== JSON.stringify(value);
  const categories = lists.data?.cost_categories || [];
  return (
    <Card title="Agent statement wording" info="First match wins"
      actions={canEdit && dirty && <Button variant="primary" onClick={() => onSave({ ...merged, keywords: rows.filter((r) => r.match.trim()) })}>Save wording</Button>}>
      <div className="overflow-x-auto">
        <DataTable flush>
          <thead><tr><th>If the line contains</th><th>Category</th><th>Money</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td><Input aria-label="Phrase" disabled={!canEdit} className="w-full" value={r.match} onChange={(e) => setRow(i, { match: e.target.value.toLowerCase() })} /></td>
                <td>
                  <Picker aria-label="Category" disabled={!canEdit} className="w-full" value={r.category} onChange={(e) => setRow(i, { category: e.target.value })}>
                    {(categories.includes(r.category) ? categories : [r.category, ...categories]).map((c) => <option key={c}>{c}</option>)}
                  </Picker>
                </td>
                <td>
                  <Picker aria-label="Money in or out" disabled={!canEdit} className="w-full" value={r.sign} onChange={(e) => setRow(i, { sign: e.target.value })}>
                    <option value="in">In (to you)</option>
                    <option value="out">Out (taken)</option>
                  </Picker>
                </td>
                <td className="whitespace-nowrap text-right">
                  {canEdit && (
                    <>
                      <IconButton icon="up" label="Move up" onClick={() => move(i, -1)} />
                      <IconButton icon="down" label="Move down" onClick={() => move(i, 1)} />
                      <IconButton icon="close" label={`Remove ${r.match}`} tone="danger" onClick={() => setForm({ ...form, keywords: rows.filter((_, j) => j !== i) })} />
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </div>
      {canEdit && <TextButton className="mt-2" onClick={() => setForm({ ...form, keywords: [{ match: '', category: categories[0] || 'Other', sign: 'out' }, ...rows] })}>Add phrase</TextButton>}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <TextInput label="Lines that give the amount paid to you" hint="Comma separated" disabled={!canEdit} value={text.payoutWords} onChange={(v) => setText({ ...text, payoutWords: v })} />
        <TextInput label="Lines to ignore (totals, balances)" hint="Comma separated" disabled={!canEdit} value={text.skipWords} onChange={(v) => setText({ ...text, skipWords: v })} />
      </div>
    </Card>
  );
}
