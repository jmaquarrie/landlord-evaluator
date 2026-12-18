import { useState } from 'react';
import { Card, Tag } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { ConnectPanel, EntityChip, ErrorNotice, Loading, PageHeader } from '../components.jsx';
import { addDays, dayMonth, daysUntil, dueLabel, dueTone } from '../format.js';
import { projectProgress } from './ProjectsPage.jsx';
import { Stat, tenancyFlags } from './PropertyPage.jsx';
import { ApprovalsCard } from './AssistantPage.jsx';
import { GoalsCard } from './PlanningPage.jsx';
import { dealStages, isInactiveDeal } from '../../lib/defaults.js';

import { useResearchSummary } from '../research.js';
import { Business, useDealReport } from './Investor.jsx';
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
        <div className="space-y-4">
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
  const filter = { ...entityFilter(session), property_id: session.property?.id };
  const data = useLoad(async () => {
    const [properties, compliance, loans, insurance, projects, tasks, settings, tenancies] = await Promise.all([
      api.get('/api/properties', { ...entityFilter(session), limit: 5000 }).then((rows) => session.property ? rows.filter((p) => p.id === session.property.id) : rows),
      api.get('/api/compliance', { limit: 5000 }),
      api.get('/api/loans', filter),
      api.get('/api/insurance', filter),
      api.get('/api/projects', filter),
      api.get('/api/tasks', { limit: 5000 }),
      api.get('/api/config/settings'),
      api.get('/api/tenancies', { limit: 5000 }),
    ]);
    const payments = session.isOwner ? await api.get('/api/freeagent/reconciliation').catch(() => []) : [];
    const followUps = await api.get('/api/follow-ups', { within: 3 }).catch(() => []);
    return { properties, compliance, loans, insurance, projects, tasks, settings, tenancies, payments, followUps };
  }, JSON.stringify(filter));
  if (data.loading && !data.data) return <Loading />;
  if (data.error) return <ErrorNotice error={data.error} onRetry={data.reload} />;
  const { properties, compliance, loans, insurance, projects, tasks, settings, tenancies, payments, followUps } = data.data;
  const propIds = new Set(properties.map((p) => p.id));
  const projIds = new Set(projects.map((p) => p.id));
  const propName = (id) => properties.find((p) => p.id === id)?.name ?? '';
  const settingsRules = Object.fromEntries((settings.compliance_rules || []).map((r) => [r.key, r.label]));

  const items = [
    ...compliance.filter((c) => propIds.has(c.property_id) && c.status !== 'not_needed' && (c.status === 'missing' || (c.next_due && daysUntil(c.next_due) <= 60)))
      .map((c) => ({ id: `c${c.id}`, when: c.next_due, title: `${settingsRules[c.rule_key] || c.rule_key.replace(/_/g, ' ')} · ${propName(c.property_id)}`, detail: c.status === 'missing' ? 'Not on file' : c.status === 'requested' ? 'Requested from letting agent' : 'Certificate due', href: `#/property/${c.property_id}/compliance`, tone: c.status === 'missing' ? 'danger' : dueTone(c.next_due) })),
    ...tasks.filter((t) => projIds.has(t.project_id) && !t.done_at && t.due_on && daysUntil(t.due_on) <= 14)
      .map((t) => ({ id: `t${t.id}`, when: t.due_on, title: t.name, detail: projects.find((p) => p.id === t.project_id)?.name, href: `#/project/${t.project_id}?task=${encodeURIComponent(t.id)}`, tone: dueTone(t.due_on, 3) })),
    ...loans.filter((l) => l.fixed_until && daysUntil(l.fixed_until) <= 183)
      .map((l) => ({ id: `l${l.id}`, when: l.fixed_until, title: `Fixed rate ends · ${l.lender}`, detail: propName(l.property_id) || 'Review with your broker', href: l.property_id?'#/property/'+l.property_id+'/loans':'#/finance/loans', tone: dueTone(l.fixed_until, 60) })),
    ...insurance.filter((i) => i.renews_on && daysUntil(i.renews_on) <= 45)
      .map((i) => ({ id: `i${i.id}`, when: i.renews_on, title: `Insurance renewal · ${i.insurer}`, detail: propName(i.property_id), href: i.property_id?'#/property/'+i.property_id+'/insurance':'#/finance/insurance', tone: dueTone(i.renews_on, 14) })),
    ...tenancies.filter((t) => propIds.has(t.property_id)).flatMap((t) => tenancyFlags(t, settings.tenancy_alerts)
      .filter((f) => f.tone !== 'warning' || f.text.startsWith('Fixed term'))
      .map((f, n) => {
        const term = f.text.startsWith('Fixed term');
        const rest = f.text.split(': ')[1] || '';
        return {
          id: `tn${t.id}${n}`,
          when: term ? t.fixed_term_end : t.start_on && addDays(t.start_on, settings.tenancy_alerts?.depositProtectDays ?? 30),
          title: `${f.text.split(':')[0]} · ${propName(t.property_id)}`,
          detail: term ? rest.charAt(0).toUpperCase() + rest.slice(1) : 'Ask the letting agent for the protection certificate',
          href: `#/property/${t.property_id}/tenancy`,
          tone: f.tone,
        };
      })),
    ...payments.filter((r) => r.status === 'missing' && (!filter.entity_id || r.entity_id === filter.entity_id))
      .map((r) => ({ id: `pay${r.statement_id}${r.entity_id}`, when: r.period_end || r.received_on, title: `Agent payment not in the bank · ${r.entity_name}`, detail: `£${Number(r.amount).toFixed(2)} for the statement ending ${dayMonth(r.period_end || r.received_on)}`, href: '#/finance/bank', tone: 'danger' })),
    ...session.entities.filter((e) => !filter.entity_id || e.id === filter.entity_id).flatMap((e) => [
      e.accounts_due && daysUntil(e.accounts_due) <= (settings.company_alerts?.accountsDays ?? 60)
        && { id: `ea${e.id}`, when: e.accounts_due, title: `Company accounts due · ${e.name}`, detail: 'File with Companies House (and the CT600 with HMRC)', href: `#/entity/${e.id}`, tone: dueTone(e.accounts_due, 21) },
      e.confirmation_due && daysUntil(e.confirmation_due) <= (settings.company_alerts?.confirmationDays ?? 30)
        && { id: `ec${e.id}`, when: e.confirmation_due, title: `Confirmation statement due · ${e.name}`, detail: 'File with Companies House', href: `#/entity/${e.id}`, tone: dueTone(e.confirmation_due, 14) },
    ].filter(Boolean)),
    ...(filter.entity_id ? [] : followUps).map((f) => ({ id: `fu${f.contact_id}`, when: f.due, title: `Follow up · ${f.name}`, detail: [f.kind, f.company, f.lastContact ? `last contact ${dayMonth(f.lastContact)}` : null].filter(Boolean).join(' · '), href: `#/contact/${f.contact_id}`, tone: f.overdue ? 'warning' : 'neutral' })),
  ].sort((a, b) => (a.when || '0000').localeCompare(b.when || '0000'));

  const live = projects.map((p) => ({ p, prog: projectProgress(tasks.filter((t) => t.project_id === p.id)) })).filter((x) => x.prog.done < x.prog.total);
  const overdue = items.filter((i) => i.when && daysUntil(i.when) < 0).length;

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <Stat dark label="Needs attention" value={String(items.length)} hint={overdue ? `${overdue} overdue` : 'Nothing overdue'} />
        <Stat label="Properties" value={String(properties.length)} hint={session.entity ? session.entity.name : `${session.entities.length} entities`} />
        <Stat label="Live projects" value={String(live.length)} hint={live.some((x) => x.prog.behind) ? 'Some behind plan' : 'On plan'} />
        <Stat label="Borrowing" value={`£${Math.round(loans.reduce((t, l) => t + (l.balance || 0), 0)).toLocaleString('en-GB')}`} hint={`${loans.length} loan${loans.length === 1 ? '' : 's'}`} />
      </div>
      {session.isOwner && <Business key={session.entityId} compact/>}
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-3 sm:space-y-4">
        <Card title="Coming up" subtitle="Everything due">
          {items.length === 0 ? <p className="text-sm text-muted">Nothing due. Add compliance dates, loans and policies on each property to fill this in.</p> : (
            <ul className="divide-y divide-line">
              {items.slice(0, showAll ? undefined : 12).map((i) => (
                <li key={i.id}>
                  <a href={i.href} className="flex items-center justify-between gap-3 py-2 hover:bg-paper/40">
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
        {session.isOwner && <ResearchBrief />}
        {session.isOwner && <Digest />}
        </div>
        <div className="space-y-3 sm:space-y-4">
          <Card title="Live projects" actions={<a href="#/projects" className="text-sm text-teal underline">Board</a>}>
            {live.length === 0 ? <p className="text-sm text-muted">No projects running.</p> : live.map(({ p, prog }) => (
              <a key={p.id} href={`#/project/${p.id}`} className="block border-t border-line py-2 first:border-t-0 first:pt-0">
                <div className="flex justify-between gap-2 text-sm"><span className="font-medium">{p.name}</span><span className="text-muted">{prog.stage}</span></div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-paper"><div className="h-full rounded-full bg-teal" style={{ width: `${(prog.done / prog.total) * 100}%` }} /></div>
                <div className={`mt-1 text-xs ${prog.behind ? 'text-orange-700' : 'text-muted'}`}>{prog.behind ? `${prog.behind} days behind` : prog.next ? `Next: ${prog.next.name}, ${dayMonth(prog.next.due_on)}` : ''}</div>
              </a>
            ))}
          </Card>
          <DealPipeline compact />
          {session.isOwner && <ApprovalsCard onTaskCreated={data.reload} />}
          {session.isOwner && <GoalsCard />}
        </div>
      </div>
      {session.entity && <p className="text-xs text-muted">Showing <EntityChip id={session.entity.id} /> only. Pick Household to see everything.</p>}
    </div>
  );
}

function DealPipeline({ compact }) {
  const { deals, settings } = useStore();
  const stages = dealStages(settings).filter((s) => s !== 'Dropped');
  const count = (s) => deals.filter((d) => d.stage === s).length;
  const recent = [...deals].filter((d) => !isInactiveDeal(d, settings)).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, compact ? 3 : 5);
  return (
    <Card title="Deal pipeline" actions={<a href="#/deals" className="text-sm text-teal underline">All deals</a>}>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-3">
        {stages.map((s) => (
          <div key={s} className="rounded-lg bg-paper/70 px-3 py-2">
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

/** New and reduced listings from portal alerts, scored against the buy box. */
function ResearchBrief() {
  const summary = useResearchSummary(true);
  const s = summary.data;
  if (summary.error) return <ErrorNotice error={summary.error} onRetry={summary.reload}/>;
  if (!s) return null;
  if (!s.total && !s.newCount && !s.shortlisted) return <a className="block text-sm font-medium text-teal underline" href="#/settings/research">Set up postcode searches with Hermes →</a>;
  return <Card title="Deal inbox" subtitle={(s.schedulerEnabled === false ? 'Automatic searches are off' : s.scheduled+' scheduled searches')+(s.running?' · '+s.running+' running':'')}
    actions={<a href="#/settings/research" className="text-sm text-teal underline">Manage searches</a>}>
    <div className="flex flex-wrap gap-4 text-sm font-medium text-teal underline">
      <a href="#/deal-inbox">{s.newCount} new listings →</a>
      <a href="#/deal-inbox?status=shortlisted">{s.shortlisted} shortlisted →</a>
    </div>
    {s.attention>0&&<a className="mt-2 block text-sm text-amber-800" href="#/settings/research">{s.attention} searches had failed or incomplete checks. Open run reports →</a>}
  </Card>;
}

function Digest() {
  const d = useDealReport('/api/digest');
  if (d.loading || d.error) return null;
  const r = d.data;
  return (
    <Card title="New listings" subtitle={`Since ${new Date(r.since).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}, scored against your buy box${r.hidden ? ` · ${r.hidden} under ${r.minScore} hidden` : ''}`}
      actions={<a href="#/deals" className="text-sm text-teal underline">All deals</a>}>
      {r.items.length === 0 ? <p className="text-sm text-muted">No new or reduced deals. Check the <a className="text-teal underline" href="#/deal-inbox">Deal inbox</a> for research matches.</p> : (
        <ul className="divide-y divide-line">
          {r.items.map((i) => (
            <li key={i.id}>
              <a href={`#/deal/${i.id}`} className="flex items-center gap-3 py-2 hover:bg-paper/40">
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${i.score >= 70 ? 'bg-lime text-ink' : i.score >= 50 ? 'bg-teal-soft text-teal' : 'bg-paper text-muted'}`}>{i.score ?? '—'}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{i.address}</span>
                  <span className="block truncate text-xs text-muted">{i.mode === 'incomplete' ? 'Needs appraisal' : i.reasons.filter((x) => x.ok !== null).slice(0, 3).map((x) => x.text).join(' · ')}</span>
                </span>
                <span className="text-right text-sm tabular-nums">
                  {i.price ? '£' + i.price.toLocaleString('en-GB') : 'Price unknown'}
                  {i.why === 'reduced' && <span className="block text-xs text-orange-700">was £{Number(i.was).toLocaleString('en-GB')}</span>}
                  {i.why === 'new' && <span className="block text-xs text-muted">new</span>}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
