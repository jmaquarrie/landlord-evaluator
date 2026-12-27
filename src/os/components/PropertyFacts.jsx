// Parts of the property page: is it let, what the home is like, its projects and its service charges.
import { useState } from 'react';
import { Answer, Button, Card, Heading, LinePicture, Row, Stat, Tag, TextButton, cx } from '../../components/ui.jsx';
import { tenancyState } from '../../lib/tenancyState.js';
import { api, loadAll, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import DriveFiles from '../DriveFiles.jsx';
import { HOME_FIELDS, RENT_FREQUENCIES, SERVICE_CHARGE_FIELDS, SERVICE_CHARGE_KINDS, money, monthlyRent } from '../fields.js';
import { dayMonth, daysUntil, dueLabel, dueTone, todayIso } from '../format.js';
import { RecordSection } from '../records.jsx';
import { projectProgress } from '../summaries.js';

const USUAL_LTV = 75; // most buy-to-let lenders stop here

/**
 * The property in one box (F-382): let or empty first, then what it is worth, then what to put right, most pressing first.
 * The jobs come from the same ranked list as Today.
 */
export function PropertyAnswer({ p, canWrite }) {
  const list = useLoad(() => api.get('/api/tenancies', { property_id: p.id }), `tenancy-status-${p.id}`);
  const worth = useLoad(() => api.get('/api/reports/net-worth', { entity_id: p.entity_id }), `nw${p.id}`);
  const brief = useLoad(() => api.get('/api/brief', { property_id: p.id }).catch(() => null), `property-brief-${p.id}`);
  const [all, setAll] = useState(false);
  if (list.error) return <ErrorNotice error={list.error} onRetry={list.reload} />;
  if (!list.data) return <Loading />;
  const today = todayIso();
  const { current, next, emptySince } = tenancyState(list.data, today);
  const sold = p.status === 'sold';
  const x = worth.data?.entities?.flatMap((e) => e.properties).find((r) => r.property_id === p.id);
  const jobs = brief.data?.items || [];
  const days = emptySince ? -daysUntil(emptySince) : null;
  const often = current && current.rent_frequency && current.rent_frequency !== 'monthly' && current.rent != null
    ? `${money(current.rent)} ${RENT_FREQUENCIES.find((f) => f.value === current.rent_frequency)?.label.toLowerCase()}` : null;
  const says = current ? {
    tone: 'success', figure: current.rent == null ? 'Tenanted' : money(monthlyRent(current)), unit: current.rent == null ? null : 'a month',
    title: current.rent == null ? 'No rent recorded' : 'Tenanted',
    body: [current.tenants?.join(', '), current.start_on && `since ${dayMonth(current.start_on)}`, often].filter(Boolean).join(' · '),
  } : sold ? { tone: 'neutral', figure: 'Sold' } : {
    tone: 'warning', figure: 'Vacant',
    title: emptySince ? `Empty since ${dayMonth(emptySince)}${days > 0 ? `, ${days} day${days === 1 ? '' : 's'}` : ''}` : 'No current tenancy recorded',
    body: next ? `Next tenancy starts ${dayMonth(next.start_on)}` : p.status === 'let' ? 'This property is marked as let. Add its tenancy so the two agree.' : null,
  };
  return (
    <Answer label="Right now" {...says}
      picture={x?.ltv != null && <LinePicture max={100} limit={USUAL_LTV} says={`Borrowing is ${x.ltv}% of the value. ${USUAL_LTV}% is the usual limit for a remortgage.`}
        marks={[{ at: x.ltv, label: 'Borrowed', value: `${x.ltv}%` }, { at: USUAL_LTV, label: 'Usual remortgage limit', value: `${USUAL_LTV}%`, below: true }]} />}
      actions={<Button href={`#/property/${p.id}/tenancy`}>{current || sold || !canWrite ? 'Tenancies' : 'Add tenancy'}</Button>}
      figures={x && <>
        <Stat label="Value" value={money(x.value)} hint={x.valueSource ? `${x.valueSource}, ${dayMonth(x.valuedOn)}` : <a className="text-brand underline" href={`#/property/${p.id}/value`}>Add a valuation</a>} />
        <Stat label="Equity" value={money(x.equity)} tone={x.equity < 0 ? 'danger' : 'neutral'} hint="Value less borrowing" />
        <Stat label="Borrowing" value={money(x.debt)} hint={x.ltv != null ? `${x.ltv}% of value` : 'No value to compare with'} />
      </>}>
      {jobs.length > 0 && (
        <div className="border-t border-line bg-surface px-3 py-2 sm:px-4">
          <Heading size="label">To put right</Heading>
          <ul className="divide-y divide-line/80">
            {(all ? jobs : jobs.slice(0, 3)).map((job) => (
              <li key={job.key}>
                <a href={job.action.href} className="group flex min-h-[44px] items-center justify-between gap-3 py-1.5 text-sm">
                  <span className="min-w-0 truncate font-medium text-ink group-hover:text-brand">{job.title.replace(` · ${p.name}`, '')}</span>
                  <Tag tone={job.urgent ? 'danger' : job.legal || (job.due_on && job.due_on < today) ? 'warning' : 'neutral'} className="shrink-0">{job.due_on ? dueLabel(job.due_on) : job.label}</Tag>
                </a>
              </li>
            ))}
          </ul>
          {jobs.length > 3 && <TextButton onClick={() => setAll((v) => !v)} className="py-1.5">{all ? 'Show fewer' : `Show all ${jobs.length}`}</TextButton>}
        </div>
      )}
    </Answer>
  );
}

/** Beds, bathrooms and the rest (F-382), then `children`: the address and purchase rows. */
export function HomeDetails({ p, actions, children }) {
  const known = HOME_FIELDS.filter((f) => p[f.key] != null && p[f.key] !== '');
  return (
    <Card title="Property details" actions={actions}>
      <div className="grid gap-x-8 sm:grid-cols-2 [&>*]:border-t-0">
        {known.map((f) => <Row key={f.key} label={f.label.replace(' (m²)', '')} value={f.key === 'floor_area' ? `${Number(p[f.key])} m²` : p[f.key]} />)}
        {children}
      </div>
    </Card>
  );
}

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
