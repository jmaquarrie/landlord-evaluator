// Unified Business briefing for Today: weekly AI note, 4-figure FigureRow, entity runway,
// commercial watchlist, sortable Properties table, and 3-month Cashflow view behind one API call.
import { lazy, Suspense, useEffect, useState } from 'react';
import {
  Button,
  Caret,
  Chip,
  DataTable,
  FigureRow,
  Glyph,
  Heading,
  Notice,
  RefreshButton,
  Segmented,
  Stat,
  Tag,
  TextButton,
  cx,
} from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, SkeletonCards } from '../components.jsx';
import LinkedText from './LinkedText.jsx';
import ShortOnPhone from './ShortOnPhone.jsx';
import { money } from '../fields.js';
import { dayMonth } from '../format.js';
import { entityFilter, useSession } from '../session.jsx';

const MonthsChart = lazy(() => import('../pages/Books.jsx').then((m) => ({ default: m.MonthsChart })));

const cash = (n) => (n == null ? 'Unknown' : money(n));

function SparkleIcon() {
  return (
    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand" aria-hidden="true">
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor">
        <path d="M10 2.25 11.75 7.5 17 9.25l-5.25 1.75L10 16.25 8.25 11 3 9.25 8.25 7.5 10 2.25ZM15.5 13.25l.75 2 2 .75-2 .75-.75 2-.75-2-2-.75 2-.75.75-2Z" />
      </svg>
    </span>
  );
}

function MoneyLines({ day, detail, entity, property }) {
  const lines = useLoad(
    () => api.get('/api/reports/books', { from: `${day.slice(0, 7)}-01`, to: day, detail, entity_id: entity, property_id: property }),
    JSON.stringify([day, detail, entity, property]),
  );
  if (lines.loading) return <Loading />;
  if (lines.error) return <ErrorNotice error={lines.error} />;
  return (
    <div className="mt-2 max-h-64 overflow-auto">
      <DataTable flush label={`${detail} lines this month`}>
        <caption className="py-2 text-left text-xs font-medium capitalize text-muted">{detail} this month</caption>
        <thead>
          <tr>
            <th>Date</th>
            <th>Item</th>
            <th>Property</th>
            <th className="text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.data?.lines?.map((l) => (
            <tr key={l.id}>
              <td className="whitespace-nowrap tabular-nums text-muted">{dayMonth(l.date)}</td>
              <td>{l.description || l.category}</td>
              <td className="text-muted">{l.property_name || '—'}</td>
              <td className="text-right font-medium tabular-nums">{money(Math.abs(l.amount))}</td>
            </tr>
          ))}
        </tbody>
      </DataTable>
      {!lines.data?.lines?.length && <p className="py-2 text-xs text-muted">No entries this month.</p>}
    </div>
  );
}

const BRIEFING_TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'properties', label: 'Properties' },
  { value: 'cashflow', label: 'Cashflow' },
];

const SORT_COLS = [
  { key: 'name', label: 'Property', align: 'left' },
  { key: 'value', label: 'Value', align: 'right' },
  { key: 'debt', label: 'Debt', align: 'right' },
  { key: 'equity', label: 'Equity', align: 'right' },
  { key: 'ltv', label: 'LTV', align: 'right' },
  { key: 'monthNet', label: 'Month net', align: 'right' },
];

const WATCH_DOT = {
  danger: 'bg-rose-500',
  warning: 'bg-amber-500',
  accent: 'bg-brand',
  neutral: 'bg-line',
};

export default function BusinessBriefing({ Card, day }) {
  const session = useSession();
  const filter = { ...entityFilter(session), property_id: session.property?.id };
  const briefing = useLoad(
    () => api.get('/api/today/briefing', filter),
    `today-briefing-${JSON.stringify([filter, day])}`,
    { remember: true },
  );

  useEffect(() => {
    window.addEventListener('nectar:today', briefing.reload);
    return () => window.removeEventListener('nectar:today', briefing.reload);
  }, [briefing.reload]);

  const [tab, setTab] = useState('overview');
  const [sort, setSort] = useState({ key: 'equity', dir: 'desc' });
  const [detail, setDetail] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState(null);

  const scopeType = session.property ? 'property' : session.entity ? 'entity' : 'all';
  const scopeId = session.property ? session.property.id : session.entity ? session.entity.id : '';

  const rewriteWeekly = async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const hasCurrent = Boolean(briefing.data?.weekly?.hasCurrentWeek);
      const res = await api.post('/api/review/weekly-summary', {
        force: hasCurrent,
        scope_type: scopeType,
        scope_id: scopeId,
      });
      briefing.setData((prev) => (prev ? {
        ...prev,
        weekly: {
          summary: res.summary || prev.weekly?.summary || null,
          currentWeekKey: res.currentWeekKey || prev.weekly?.currentWeekKey,
          hasCurrentWeek: Boolean(res.hasCurrentWeek ?? res.summary),
        },
      } : prev));
    } catch (e) {
      setRefreshError(e);
    } finally {
      setRefreshing(false);
    }
  };

  const toggleSort = (key) => {
    setSort((prev) => (prev.key === key
      ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
      : { key, dir: key === 'name' ? 'asc' : 'desc' }));
  };

  const actions = (
    <div className="flex items-center gap-2">
      {/* One word on a phone, so the link and all three views fit on a line. */}
      <TextButton className="whitespace-nowrap" href="#/finance/bank" aria-label="Finance and bank"><span className="max-sm:hidden">Finance &amp; bank</span><span className="sm:hidden">Bank</span></TextButton>
      <Segmented label="Briefing view" value={tab} onChange={setTab} options={BRIEFING_TABS} />
    </div>
  );

  if (briefing.loading && !briefing.data) {
    return (
      <Card section="Business briefing" title="Business briefing" info="Deployable cash, reconciled bank balances, rent collection, equity and commercial alerts." actions={actions}>
        <SkeletonCards count={2} />
      </Card>
    );
  }

  if (briefing.error && !briefing.data) {
    return (
      <Card section="Business briefing" title="Business briefing" info="Deployable cash, reconciled bank balances, rent collection, equity and commercial alerts." actions={actions}>
        <ErrorNotice error={briefing.error} onRetry={briefing.reload} />
      </Card>
    );
  }

  const data = briefing.data;
  if (!data) return null;

  const { scope, totals, rent, entities, properties, watchlist, cashflow, weekly } = data;
  const weeklyItem = weekly?.summary || null;

  const rentHint = !rent.entryCount
    ? rent.arrearsCount ? `${rent.arrearsCount} earlier payments overdue` : 'No rent ledger entries this month'
    : rent.arrearsCount > 0
      ? `${rent.collectedPct ?? 0}% · ${rent.arrearsCount} in arrears`
      : `${rent.collectedPct ?? 0}% collected · on track`;

  const availHint = totals.available == null
    ? 'Connect FreeAgent or set bank balance'
    : `${money(totals.reservedTotal)} reserved${totals.hasIncompleteCosts ? ' · est.*' : ''}`;

  const equityHint = totals.propertyCount === 0
    ? 'No properties yet'
    : totals.value == null || totals.debt == null ? 'Missing property values or loan balances' : `${totals.ltv != null ? `${totals.ltv}% LTV` : 'LTV unknown'} · ${totals.propertyCount} ${totals.propertyCount === 1 ? 'property' : 'properties'}`;

  const sortedProperties = [...properties].sort((a, b) => {
    const mul = sort.dir === 'asc' ? 1 : -1;
    if (sort.key === 'name') return String(a.name || '').localeCompare(String(b.name || '')) * mul;
    const av = a[sort.key];
    const bv = b[sort.key];
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    return (Number(av) - Number(bv)) * mul;
  });

  const currentCf = cashflow?.current || { income: 0, costs: 0, net: 0 };

  return (
    <Card
      section="Business briefing"
      title="Business briefing"
      info="Deployable cash, reconciled bank balances, rent collection, equity and commercial alerts."
      actions={actions}
    >
      <ErrorNotice error={briefing.error} onRetry={briefing.reload} />

      {tab === 'overview' && (
        <div className="space-y-4">
          {/* 1. Compact weekly AI summary */}
          <div className="border-b border-line pb-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                  <SparkleIcon />
                  <Heading size="label" as="span">Weekly summary</Heading>
                  <span className="tabular-nums">
                    {weeklyItem
                      ? `Week ${weeklyItem.week_key} · ${new Date(weeklyItem.generated_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`
                      : 'Runs Fridays at 6pm'}
                  </span>
                  {refreshing && <span className="font-medium text-brand">Writing…</span>}
                </div>
                <ErrorNotice error={refreshError} />
                {weeklyItem?.summary ? (
                  <ShortOnPhone key={weeklyItem.generated_at} className="whitespace-pre-wrap text-sm leading-relaxed text-ink">
                    <LinkedText>{weeklyItem.summary}</LinkedText>
                  </ShortOnPhone>
                ) : (
                  <p className="text-sm text-muted">
                    No weekly summary written yet for <strong className="font-medium text-ink">{scope.label}</strong>. Use refresh to write one from your current figures.
                  </p>
                )}
              </div>
              <RefreshButton label="Rewrite weekly summary" busy={refreshing} onClick={rewriteWeekly} />
            </div>
          </div>

          {/* 2. Headline 4-figure strip */}
          <FigureRow label="Business figures">
            <Stat
              label="Available to deploy"
              value={totals.available == null ? 'Unknown' : `${money(totals.available)}${totals.hasIncompleteCosts ? '*' : ''}`}
              tone={totals.available != null && totals.available < 0 ? 'danger' : 'neutral'}
              hint={availHint}
              info={totals.bankCash != null
                ? `Cash in bank (${money(totals.bankCash)}) − reserves & project commitments (${money(totals.reservedTotal)}) = ${totals.available == null ? 'Unknown' : money(totals.available)}`
                : 'Cash in bank − reserves − outstanding project costs'}
              href="#/growth"
            />
            <Stat
              label="Cash in bank"
              value={cash(totals.bankCash)}
              hint="Reconciled via FreeAgent"
              href="#/finance/bank"
            />
            <Stat
              label="Rent collected"
              value={rent.entryCount ? `${money(rent.received)} / ${money(rent.expected)}` : '—'}
              tone={rent.arrearsCount > 0 ? 'warning' : rent.collectedPct === 100 && rent.entryCount > 0 ? 'success' : 'neutral'}
              hintTone={rent.arrearsCount > 0 ? 'warning' : undefined}
              hint={rentHint}
              href="#/finance/rent-ledger"
            />
            <Stat
              label="Net equity"
              value={totals.equity != null ? money(totals.equity) : '—'}
              hint={equityHint}
              href="#/finance/balance-sheet"
            />
          </FigureRow>

          {totals.hasIncompleteCosts && (
            <Notice tone="warning">
              Some project costs are incomplete — <a href="#/tasks" className="font-semibold underline">review projects</a> for exact available cash.
            </Notice>
          )}

          {/* 3. Entity runway */}
          {!entities.length ? (
            <p className="text-sm text-muted">
              Add an owning entity in <a href="#/portfolio" className="text-ink hover:underline">Portfolio</a> to track cash available.
            </p>
          ) : entities.length > 1 ? (
            <div className="space-y-1.5">
              <Heading size="label" as="h3">Entity runway</Heading>
              <div className="overflow-x-auto border-y border-line">
                <DataTable flush label="Entity runway">
                  <thead>
                    <tr className="text-xs font-medium text-muted">
                      <th>Entity</th>
                      <th className="text-right">Bank</th>
                      <th className="text-right">Reserved &amp; projects</th>
                      <th className="text-right">Available</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entities.map((e) => (
                      <tr key={e.entity_id}>
                        <td>
                          <a href={`#/entity/${encodeURIComponent(e.entity_id)}`} className="font-medium text-ink hover:underline">
                            {e.name}
                          </a>
                        </td>
                        <td className="text-right tabular-nums text-muted">{cash(e.bankCash)}</td>
                        <td className="text-right tabular-nums text-muted">{money(e.reservedTotal)}</td>
                        <td className={cx('text-right font-semibold tabular-nums', e.available != null && e.available < 0 ? 'text-rose-700' : 'text-ink')}>
                          {cash(e.available)}{e.incompleteCount > 0 && e.available != null ? '*' : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 border-y border-line py-2 text-xs tabular-nums text-muted">
              <a href={`#/entity/${encodeURIComponent(entities[0].entity_id)}`} className="font-medium text-ink hover:underline">
                {entities[0].name}
              </a>
              <span>
                {cash(entities[0].bankCash)} bank − {money(entities[0].reserve)} reserve − {money(entities[0].committed)} committed ={' '}
                <strong className={cx('font-semibold', entities[0].available != null && entities[0].available < 0 ? 'text-rose-700' : 'text-ink')}>
                  {cash(entities[0].available)} available
                </strong>
              </span>
            </div>
          )}

          {/* 4. Commercial watchlist */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Heading size="label" as="h3">Commercial watchlist</Heading>
              {watchlist.length > 0 && <Tag tone="neutral" className="tabular-nums">{watchlist.length}</Tag>}
            </div>
            {watchlist.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
                <Glyph name="check" />
                <span>No commercial alerts — rent, budgets and fixed rates are on track.</span>
              </div>
            ) : (
              <ul className="divide-y divide-line border-y border-line">
                {watchlist.map((item) => (
                  <li key={item.key} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                      <span
                        aria-hidden="true"
                        className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', WATCH_DOT[item.tone] || WATCH_DOT.neutral)}
                      />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-ink">{item.title}</div>
                        <div className="text-xs tabular-nums text-muted">{item.detail}</div>
                      </div>
                    </div>
                    <Button href={item.href}>Open</Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {tab === 'properties' && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span>{properties.length} {properties.length === 1 ? 'property' : 'properties'} in scope</span>
            <TextButton href="#/portfolio">Open portfolio</TextButton>
          </div>
          {properties.length === 0 ? (
            <p className="py-2 text-sm text-muted">No properties on file yet.</p>
          ) : (
            <div className="overflow-x-auto border-y border-line">
              <DataTable flush label="Properties breakdown">
                <thead>
                  <tr className="text-xs font-medium text-muted">
                    {SORT_COLS.map((c) => {
                      const active = sort.key === c.key;
                      return (
                        <th key={c.key} className={cx(c.align === 'right' && 'text-right', 'whitespace-nowrap')}>
                          <TextButton onClick={() => toggleSort(c.key)} tone={active ? 'brand' : 'muted'}>
                            <span className="inline-flex items-center gap-1">
                              {c.label}
                              {active && <Caret open={sort.dir === 'asc'} />}
                            </span>
                          </TextButton>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {sortedProperties.map((p) => (
                    <tr key={p.property_id}>
                      <td className="min-w-0">
                        <a href={`#/property/${encodeURIComponent(p.property_id)}/value`} className="block font-medium text-ink hover:underline">
                          {p.name}
                        </a>
                        {entities.length > 1 && <span className="block text-xs text-muted">{p.entityName}</span>}
                      </td>
                      <td className="text-right tabular-nums text-muted">{p.value != null ? money(p.value) : '—'}</td>
                      <td className="text-right tabular-nums text-muted">{money(p.debt)}</td>
                      <td className={cx('text-right font-medium tabular-nums', p.equity != null && p.equity < 0 ? 'text-rose-700' : 'text-ink')}>
                        {p.equity != null ? money(p.equity) : 'Unknown'}
                      </td>
                      <td className="text-right tabular-nums text-muted">{p.ltv != null ? `${p.ltv}%` : '—'}</td>
                      <td className={cx('text-right font-medium tabular-nums', !p.monthBooked ? 'text-muted' : p.monthNet < 0 ? 'text-rose-700' : 'text-emerald-700')}>
                        {p.monthBooked ? money(p.monthNet) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-line font-semibold">
                  <tr>
                    <td className="text-xs text-muted">Total</td>
                    <td className="text-right tabular-nums">{cash(totals.value)}</td>
                    <td className="text-right tabular-nums">{cash(totals.debt)}</td>
                    <td className="text-right tabular-nums">{totals.equity != null ? money(totals.equity) : '—'}</td>
                    <td className="text-right tabular-nums">{totals.ltv != null ? `${totals.ltv}%` : '—'}</td>
                    <td className={cx('text-right tabular-nums', currentCf.net < 0 ? 'text-rose-700' : 'text-emerald-700')}>
                      {money(currentCf.net)}
                    </td>
                  </tr>
                </tfoot>
              </DataTable>
            </div>
          )}
        </div>
      )}

      {tab === 'cashflow' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span>Last 3 months · income vs costs</span>
            <span className="tabular-nums text-ink">
              This month: {money(currentCf.income)} in · {money(currentCf.costs)} out ·{' '}
              <strong className={currentCf.net < 0 ? 'text-rose-700' : 'text-emerald-700'}>{money(currentCf.net)} net</strong>
            </span>
          </div>
          {!!cashflow?.months?.length && (
            <Suspense fallback={<div style={{ height: 185 }} />}>
              <MonthsChart months={cashflow.months} height={185} />
            </Suspense>
          )}
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2.5">
            <Chip active={detail === 'income'} tone="success" onClick={() => setDetail(detail === 'income' ? null : 'income')}>
              Income {money(currentCf.income)}
            </Chip>
            <Chip active={detail === 'costs'} tone="warning" onClick={() => setDetail(detail === 'costs' ? null : 'costs')}>
              Costs {money(currentCf.costs)}
            </Chip>
            <Tag tone={currentCf.net < 0 ? 'danger' : 'success'} className="tabular-nums">
              Net {money(currentCf.net)}
            </Tag>
          </div>
          {detail && (
            <MoneyLines
              detail={detail}
              day={day}
              entity={session.property?.entity_id || session.entity?.id}
              property={session.property?.id}
            />
          )}
        </div>
      )}
    </Card>
  );
}
