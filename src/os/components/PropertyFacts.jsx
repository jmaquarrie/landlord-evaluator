// Parts of the property page: is it let, what the home is like, its projects and its service charges.
import { Card, Row, Stat, Tag, TextButton, cx } from '../../components/ui.jsx';
import { tenancyState } from '../../lib/tenancyState.js';
import { api, loadAll, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import DriveFiles from '../DriveFiles.jsx';
import { HOME_FIELDS, RENT_FREQUENCIES, SERVICE_CHARGE_FIELDS, SERVICE_CHARGE_KINDS, money, monthlyRent } from '../fields.js';
import { dayMonth, daysUntil, dueTone, rulesFor, taxYear, todayIso } from '../format.js';
import { RecordSection } from '../records.jsx';
import { useSession } from '../session.jsx';
import { projectProgress } from '../summaries.js';

const USUAL_LTV = 75; // most buy-to-let lenders stop here
const kept = (load) => () => load().catch((e) => { if ([403, 404].includes(e.status)) return null; throw e; });

/**
 * The property in six figures: let or empty first, then what it makes, what it is worth, what is borrowed and its papers.
 * Each opens the place it comes from.
 */
export function PropertyFigures({ p }) {
  const session = useSession();
  const prices = session.can('finance');
  const list = useLoad(() => api.get('/api/tenancies', { property_id: p.id }), `tenancy-status-${p.id}`);
  const worth = useLoad(() => (prices ? api.get('/api/reports/net-worth', { entity_id: p.entity_id }) : Promise.resolve(null)), `nw${p.id}:${prices}`);
  const books = useLoad(() => (prices ? kept(() => api.get('/api/reports/books', { property_id: p.id, detail: 'property', from: taxYear(todayIso()).start, to: taxYear(todayIso()).end }))() : Promise.resolve(null)), `figures-books-${p.id}:${prices}`);
  const loans = useLoad(() => (prices ? kept(() => api.get('/api/loans', { property_id: p.id }))() : Promise.resolve(null)), `figures-loans-${p.id}:${prices}`);
  const papers = useLoad(kept(() => api.get('/api/compliance', { property_id: p.id })), `figures-papers-${p.id}`);
  const settings = useLoad(() => api.get('/api/config/settings'), 'settings');
  if (list.error) return <ErrorNotice error={list.error} onRetry={list.reload} />;
  if (!list.data) return <Loading />;
  const today = todayIso();
  const to = (part) => `#/property/${p.id}/${part}`;
  const { current, next, emptySince } = tenancyState(list.data, today);
  const days = emptySince ? -daysUntil(emptySince) : null;
  const often = current && current.rent_frequency && current.rent_frequency !== 'monthly' && current.rent != null
    ? `${money(current.rent)} ${RENT_FREQUENCIES.find((f) => f.value === current.rent_frequency)?.label.toLowerCase()}` : null;
  const rent = current ? { value: current.rent == null ? 'Tenanted' : money(monthlyRent(current)), hint: current.rent == null ? 'No rent recorded' : often ? `Tenanted, ${often}` : current.start_on ? `Tenanted since ${dayMonth(current.start_on)}` : 'Tenanted', hintTone: current.rent == null ? 'warning' : 'success' }
    : p.status === 'sold' ? { value: 'Sold' }
      : { value: 'Vacant', hint: next ? `Next tenancy starts ${dayMonth(next.start_on)}` : p.status === 'let' ? 'Marked as let. Add its tenancy' : emptySince ? `Empty since ${dayMonth(emptySince)}${days > 0 ? `, ${days} day${days === 1 ? '' : 's'}` : ''}` : 'No current tenancy recorded', hintTone: 'warning' };
  const x = worth.data?.entities?.flatMap((e) => e.properties).find((r) => r.property_id === p.id);
  const mine = books.data?.properties?.find((r) => r.property_id === p.id);
  const live = (loans.data || []).filter((l) => l.balance == null || Number(l.balance) > 0).sort((a, b) => (Number(b.balance) || 0) - (Number(a.balance) || 0));
  const deal = live[0];
  const names = (rules, rows) => rows.map((r) => rules.find((q) => q.key === r)?.label || r);
  const rules = rulesFor(settings.data?.compliance_rules, p);
  const good = (key) => (papers.data || []).some((c) => c.rule_key === key && (c.status === 'not_needed' || (c.status !== 'missing' && (!c.next_due || c.next_due >= today))));
  const gaps = names(rules, [...new Set([...rules.map((r) => r.key), ...(papers.data || []).map((c) => c.rule_key)])].filter((k) => !good(k)));
  return (
    <div role="group" aria-label="Key figures" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:gap-3">
      <Stat label="Rent a month" {...rent} href={to('tenancy')} />
      {prices && <Stat label="Profit this tax year" value={mine ? money(mine.income - mine.costs) : books.loading ? '…' : '—'} tone={mine && mine.income < mine.costs ? 'danger' : 'neutral'} hint={mine ? `${money(mine.income)} in, ${money(mine.costs)} out` : books.loading ? 'Reading the books' : 'Nothing in the books yet'} href={to('money')} />}
      {prices && <Stat label="Equity" value={x ? money(x.equity) : '—'} tone={x?.equity < 0 ? 'danger' : 'neutral'} hint={x?.valueSource ? `Worth ${money(x.value)}, ${x.valueSource}, ${dayMonth(x.valuedOn)}` : 'Add a valuation'} href={to('value')} />}
      {prices && <Stat label="Mortgage" value={deal?.rate != null ? `${Number(deal.rate)}%` : deal ? 'No rate' : loans.loading ? '…' : 'None'} href={to('loans')}
        hint={deal?.fixed_until ? `${daysUntil(deal.fixed_until) < 0 ? 'Deal ended' : 'Deal ends'} ${dayMonth(deal.fixed_until)}` : deal ? 'No end date recorded' : 'No loan recorded'} hintTone={deal?.fixed_until && daysUntil(deal.fixed_until) <= 183 ? 'warning' : undefined} />}
      {prices && <Stat label="Borrowed" value={x?.ltv != null ? `${x.ltv}%` : '—'} hint={x ? `${money(x.debt)} owed. ${USUAL_LTV}% is the usual limit` : 'No value to compare with'} hintTone={x?.ltv > USUAL_LTV ? 'warning' : undefined} href={to('value')} />}
      <Stat label="Certificates" value={!papers.data || !settings.data ? '…' : gaps.length ? `${gaps.length} to sort` : 'All in date'} hint={gaps.length ? gaps.join(', ') : 'Gas, electrics, EPC and the rest'} hintTone={gaps.length ? 'danger' : 'success'} href={to('compliance')} />
    </div>
  );
}

/** Beds, bathrooms and the rest (F-382) that are filled in, as `Row`s. */
export const homeRows = (p) => HOME_FIELDS.filter((f) => p[f.key] != null && p[f.key] !== '')
  .map((f) => <Row key={f.key} label={f.label.replace(' (m²)', '')} value={f.key === 'floor_area' ? `${Number(p[f.key])} m²` : p[f.key]} />);

/** Every project at the property, live ones first (F-383). */
export function PropertyProjects({ p }) {
  const data = useLoad(async () => {
    const projects = await loadAll('projects', { property_id: p.id });
    const tasks = await Promise.all(projects.map((x) => loadAll('tasks', { project_id: x.id })));
    return projects.map((x, i) => ({ ...x, progress: projectProgress(tasks[i]) }));
  }, `property-projects-${p.id}`);
  if (data.error) return <ErrorNotice error={data.error} onRetry={data.reload} />;
  if (!data.data) return <Loading />;
  const finished = (x) => x.progress.total > 0 && x.progress.done === x.progress.total;
  const rows = [...data.data].sort((a, b) => finished(a) - finished(b));
  return (
    <Card title="Projects" actions={<TextButton href="#/tasks">All projects</TextButton>}>
      {rows.length ? (
        <ul className="divide-y divide-line">
          {rows.map((x) => (
            <li key={x.id}>
              <a href={`#/project/${encodeURIComponent(x.id)}`} className="group flex min-h-[44px] items-center justify-between gap-2 py-1.5">
                <span className="min-w-0">
                  <span className={cx('block truncate text-sm font-medium group-hover:text-brand', finished(x) ? 'text-muted' : 'text-ink')}>{x.name}</span>
                  <span className="block truncate text-2xs text-muted">
                    {finished(x) ? `${x.progress.total} task${x.progress.total === 1 ? '' : 's'}` : [x.progress.total ? `${x.progress.done} of ${x.progress.total} tasks done` : 'No tasks yet', x.progress.next && `Next: ${x.progress.next.name}`].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <Tag tone={finished(x) ? 'success' : x.progress.late ? 'danger' : 'neutral'} className="shrink-0">{finished(x) ? 'Finished' : x.progress.late ? `${x.progress.late} late` : 'Live'}</Tag>
              </a>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted">No projects at this property yet.</p>}
    </Card>
  );
}

const paidTag = (c) => (c.paid_on ? <Tag tone="success">Paid {dayMonth(c.paid_on)}</Tag>
  : c.due_on ? <Tag tone={dueTone(c.due_on, 30)}>{daysUntil(c.due_on) < 0 ? 'Overdue' : 'Due'} {dayMonth(c.due_on)}</Tag> : <Tag>Not paid</Tag>);

/** Each demand is a line; opening it shows its details and files (F-384). */
export function ServiceCharges({ p, canWrite }) {
  const old = useLoad(() => api.get(`/api/attachments/property/${p.id}`), `property/${p.id}`);
  const loose = (old.data || []).some((a) => a.tags?.includes('service-charge'));
  return (
    <div className="space-y-3">
      <RecordSection title="Service charges" info="A record of each demand and its papers. Income and costs still come from FreeAgent, so nothing here is counted twice."
        path="service-charges" query={{ property_id: p.id, sort: 'due_on', dir: 'desc' }} fields={SERVICE_CHARGE_FIELDS} fileType="service_charge"
        defaults={{ property_id: p.id, kind: 'service_charge' }} canWrite={canWrite} addLabel="Add service charge" empty="No service charges yet."
        columns={[
          { key: 'charged_by', label: 'Charged by', render: (c) => <div><div className="font-medium">{c.charged_by}</div><div className="text-xs text-muted">{[SERVICE_CHARGE_KINDS.find((k) => k.value === c.kind)?.label, c.reference].filter(Boolean).join(' · ')}</div></div> },
          { key: 'amount', label: 'Amount', align: 'right', render: (c) => money(c.amount) },
          { key: 'paid_on', label: 'Payment', render: paidTag },
          { key: 'period', label: 'Period', render: (c) => (c.period_from || c.period_to ? `${c.period_from ? dayMonth(c.period_from) : '?'} to ${c.period_to ? dayMonth(c.period_to) : '?'}` : '—') },
        ]} />
      {loose && <DriveFiles recordType="property" recordId={p.id} canWrite={canWrite} title="Earlier service charge files" tag="service-charge" />}
    </div>
  );
}
