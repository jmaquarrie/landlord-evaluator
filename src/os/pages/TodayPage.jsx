import { useState } from 'react';
import { Card, Tag } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { ConnectPanel, EntityChip, ErrorNotice, Loading, PageHeader } from '../components.jsx';
import { dayMonth, daysUntil, dueLabel, dueTone } from '../format.js';
import { projectProgress } from './ProjectsPage.jsx';
import { Stat } from './PropertyPage.jsx';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Morning' : h < 18 ? 'Afternoon' : 'Evening';
}

export default function TodayPage() {
  const session = useSession();
  const name = session.me?.user?.name?.split(' ')[0];
  const date = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <>
      <PageHeader eyebrow={`${date}${session.entity ? ` · ${session.entity.name}` : ''}`} title={`${greeting()}${name ? `, ${name}` : ''}.`} />
      {session.status === 'ready' ? <Dashboard /> : (
        <div className="space-y-6">
          <DealPipeline />
          {session.status === 'loading' ? <Loading /> : <ConnectPanel />}
        </div>
      )}
    </>
  );
}

function Dashboard() {
  const session = useSession();
  const [showAll, setShowAll] = useState(false);
  const filter = entityFilter(session);
  const data = useLoad(async () => {
    const [properties, compliance, loans, insurance, projects, tasks, settings] = await Promise.all([
      api.get('/api/properties', filter),
      api.get('/api/compliance', { limit: 5000 }),
      api.get('/api/loans', filter),
      api.get('/api/insurance', filter),
      api.get('/api/projects', filter),
      api.get('/api/tasks', { limit: 5000 }),
      api.get('/api/config/settings'),
    ]);
    return { properties, compliance, loans, insurance, projects, tasks, settings };
  }, JSON.stringify(filter));
  if (data.loading) return <Loading />;
  if (data.error) return <ErrorNotice error={data.error} onRetry={data.reload} />;
  const { properties, compliance, loans, insurance, projects, tasks, settings } = data.data;
  const propIds = new Set(properties.map((p) => p.id));
  const projIds = new Set(projects.map((p) => p.id));
  const propName = (id) => properties.find((p) => p.id === id)?.name ?? '';
  const settingsRules = Object.fromEntries((settings.compliance_rules || []).map((r) => [r.key, r.label]));

  const items = [
    ...compliance.filter((c) => propIds.has(c.property_id) && c.status !== 'not_needed' && (c.status === 'missing' || (c.next_due && daysUntil(c.next_due) <= 60)))
      .map((c) => ({ id: `c${c.id}`, when: c.next_due, title: `${settingsRules[c.rule_key] || c.rule_key.replace(/_/g, ' ')} · ${propName(c.property_id)}`, detail: c.status === 'missing' ? 'Not on file' : c.status === 'requested' ? 'Requested from letting agent' : 'Certificate due', href: `#/property/${c.property_id}/compliance`, tone: c.status === 'missing' ? 'danger' : dueTone(c.next_due) })),
    ...tasks.filter((t) => projIds.has(t.project_id) && !t.done_at && t.due_on && daysUntil(t.due_on) <= 14)
      .map((t) => ({ id: `t${t.id}`, when: t.due_on, title: t.name, detail: projects.find((p) => p.id === t.project_id)?.name, href: `#/project/${t.project_id}`, tone: dueTone(t.due_on, 3) })),
    ...loans.filter((l) => l.fixed_until && daysUntil(l.fixed_until) <= 183)
      .map((l) => ({ id: `l${l.id}`, when: l.fixed_until, title: `Fixed rate ends · ${l.lender}`, detail: propName(l.property_id) || 'Review with your broker', href: '#/finance/loans', tone: dueTone(l.fixed_until, 60) })),
    ...insurance.filter((i) => i.renews_on && daysUntil(i.renews_on) <= 45)
      .map((i) => ({ id: `i${i.id}`, when: i.renews_on, title: `Insurance renewal · ${i.insurer}`, detail: propName(i.property_id), href: '#/finance/insurance', tone: dueTone(i.renews_on, 14) })),
  ].sort((a, b) => (a.when || '0000').localeCompare(b.when || '0000'));

  const live = projects.map((p) => ({ p, prog: projectProgress(tasks.filter((t) => t.project_id === p.id)) })).filter((x) => x.prog.done < x.prog.total);
  const overdue = items.filter((i) => i.when && daysUntil(i.when) < 0).length;

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat dark label="Needs attention" value={String(items.length)} hint={overdue ? `${overdue} overdue` : 'Nothing overdue'} />
        <Stat label="Properties" value={String(properties.length)} hint={session.entity ? session.entity.name : `${session.entities.length} entities`} />
        <Stat label="Live projects" value={String(live.length)} hint={live.some((x) => x.prog.behind) ? 'Some behind plan' : 'On plan'} />
        <Stat label="Borrowing" value={`£${Math.round(loans.reduce((t, l) => t + (l.balance || 0), 0)).toLocaleString('en-GB')}`} hint={`${loans.length} loan${loans.length === 1 ? '' : 's'}`} />
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card title="Coming up" subtitle="Certificates, tasks, fixed rates and renewals in the next few weeks">
          {items.length === 0 ? <p className="text-sm text-muted">Nothing due. Add compliance dates, loans and policies on each property to fill this in.</p> : (
            <ul className="divide-y divide-line">
              {items.slice(0, showAll ? undefined : 12).map((i) => (
                <li key={i.id}>
                  <a href={i.href} className="flex items-center justify-between gap-3 py-2.5 hover:bg-paper/40">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{i.title}</span>
                      {i.detail && <span className="block truncate text-xs text-muted">{i.detail}</span>}
                    </span>
                    <Tag tone={i.tone}>{i.when ? dueLabel(i.when) : 'missing'}</Tag>
                  </a>
                </li>
              ))}
            </ul>
          )}
          {items.length > 12 && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-2 text-sm font-medium text-teal underline">
              {showAll ? 'Show fewer' : `Show all ${items.length}`}
            </button>
          )}
        </Card>
        <div className="space-y-5">
          <Card title="Live projects" actions={<a href="#/projects" className="text-sm text-teal underline">Board</a>}>
            {live.length === 0 ? <p className="text-sm text-muted">No projects running.</p> : live.map(({ p, prog }) => (
              <a key={p.id} href={`#/project/${p.id}`} className="block border-t border-line py-3 first:border-t-0 first:pt-0">
                <div className="flex justify-between gap-2 text-sm"><span className="font-medium">{p.name}</span><span className="text-muted">{prog.stage}</span></div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-paper"><div className="h-full rounded-full bg-teal" style={{ width: `${(prog.done / prog.total) * 100}%` }} /></div>
                <div className={`mt-1 text-xs ${prog.behind ? 'text-orange-700' : 'text-muted'}`}>{prog.behind ? `${prog.behind} days behind` : prog.next ? `Next: ${prog.next.name}, ${dayMonth(prog.next.due_on)}` : ''}</div>
              </a>
            ))}
          </Card>
          <DealPipeline compact />
          <Card title="Waiting for your approval" subtitle="Drafts from your assistant (Hermes) appear here once it's connected in Phase 4.">
            <p className="text-sm text-muted">Nothing waiting.</p>
          </Card>
        </div>
      </div>
      {session.entity && <p className="text-xs text-muted">Showing <EntityChip id={session.entity.id} /> only. Pick Household to see everything.</p>}
    </div>
  );
}

function DealPipeline({ compact }) {
  const { deals } = useStore();
  const stages = ['Lead', 'Viewed', 'Offered', 'Accepted', 'Refurb', 'Refinanced'];
  const count = (s) => deals.filter((d) => d.stage === s).length;
  const recent = [...deals].filter((d) => !['Dropped', 'Refinanced'].includes(d.stage)).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, compact ? 3 : 5);
  return (
    <Card title="Deal pipeline" actions={<a href="#/deals" className="text-sm text-teal underline">All deals</a>}>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {stages.map((s) => (
          <div key={s} className="rounded-xl bg-paper/70 px-3 py-2">
            <div className="truncate text-[11px] text-muted">{s}</div>
            <div className="font-display text-xl font-bold">{count(s)}</div>
          </div>
        ))}
      </div>
      {recent.length > 0 && (
        <ul className="mt-3 divide-y divide-line">
          {recent.map((d) => (
            <li key={d.id}><a href={`#/deal/${d.id}`} className="flex justify-between gap-2 py-2 text-sm hover:underline"><span className="truncate">{d.address}</span><span className="text-muted">{d.stage}</span></a></li>
          ))}
        </ul>
      )}
    </Card>
  );
}
