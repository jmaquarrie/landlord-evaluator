// Parts of the property page: is it let, what the home is like, its projects and its service charges.
import { Card, Notice, Row, Tag, TextButton, cx } from '../../components/ui.jsx';
import { tenancyState } from '../../lib/tenancyState.js';
import { api, loadAll, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import DriveFiles from '../DriveFiles.jsx';
import { HOME_FIELDS, RENT_FREQUENCIES, SERVICE_CHARGE_FIELDS, SERVICE_CHARGE_KINDS, money } from '../fields.js';
import { dayMonth, daysUntil, dueTone, todayIso } from '../format.js';
import { RecordSection } from '../records.jsx';
import { projectProgress } from '../summaries.js';

/** Tenanted or vacant, at a glance (F-382). */
export function TenancyStatus({ p }) {
  const list = useLoad(() => api.get('/api/tenancies', { property_id: p.id }), `tenancy-status-${p.id}`);
  if (list.error) return <ErrorNotice error={list.error} onRetry={list.reload} />;
  if (!list.data) return <Loading />;
  const { current, next, emptySince } = tenancyState(list.data, todayIso());
  const sold = p.status === 'sold';
  const often = RENT_FREQUENCIES.find((f) => f.value === current?.rent_frequency)?.label.toLowerCase();
  const says = current
    ? [current.tenants?.join(', '), current.rent != null && `${money(current.rent)} ${often || ''}`.trim(), current.start_on && `since ${dayMonth(current.start_on)}`]
    : sold ? [] : [emptySince ? `Empty since ${dayMonth(emptySince)}` : 'No current tenancy recorded', next && `next tenancy starts ${dayMonth(next.start_on)}`];
  return (
    <Card title="Tenancy status" actions={<TextButton href={`#/property/${p.id}/tenancy`}>Tenancies</TextButton>}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
        <Tag tone={current ? 'success' : sold ? 'neutral' : 'warning'}>{current ? 'Tenanted' : sold ? 'Sold' : 'Vacant'}</Tag>
        <span className="min-w-0 break-words text-ink">{says.filter(Boolean).join(' · ')}</span>
      </div>
      {!current && p.status === 'let' && <div className="mt-2"><Notice tone="warning">This property is marked as let. Add its tenancy so the two agree.</Notice></div>}
    </Card>
  );
}

/** Beds, bathrooms and the rest (F-382). */
export function HomeDetails({ p, actions }) {
  const known = HOME_FIELDS.filter((f) => p[f.key] != null && p[f.key] !== '');
  return (
    <Card title="Property details" actions={actions}>
      {known.length ? (
        <div className="grid gap-x-6 sm:grid-cols-2 [&>*]:border-t-0">
          {known.map((f) => <Row key={f.key} label={f.label.replace(' (m²)', '')} value={f.key === 'floor_area' ? `${Number(p[f.key])} m²` : p[f.key]} />)}
        </div>
      ) : <p className="text-sm text-muted">No bedrooms, bathrooms or other details yet. Add them with Edit.</p>}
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
