import { useState } from 'react';
import { Button, Card, Notice, Tag, cx } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { ConnectPanel, EntityChip, ErrorNotice, Insights, Loading, PageHeader } from '../components.jsx';
import { addDays, dayMonth, daysUntil, dueLabel, dueTone } from '../format.js';
import { money } from '../fields.js';
import { projectProgress } from './ProjectsPage.jsx';
import { Stat, tenancyFlags } from './PropertyPage.jsx';
import { ApprovalsCard } from './AssistantPage.jsx';
import { GoalsCard } from './PlanningPage.jsx';
import { dealStages, isInactiveDeal, milestoneStage } from '../../lib/defaults.js';

import { useResearchSummary } from '../research.js';
import { useDealReport } from './Investor.jsx';
import { CallsInboxPanel, PendingApprovalsStrip } from '../components/CallsInbox.jsx';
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

const cash = (n) => (n == null ? 'Unknown' : money(n));
const briefLink = 'font-medium text-teal hover:underline';
const briefLine = 'flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-sm last:border-0';

function TodayBriefing() {
  const session = useSession();
  const filter = entityFilter(session);
  const result = useDealReport('/api/investor', filter);
  const nw = useLoad(() => api.get('/api/reports/net-worth', filter), `today-nw-${JSON.stringify(filter)}`);
  const { deals, settings } = useStore();
  if (result.loading) return null;
  if (result.error) return <ErrorNotice error={result.error} onRetry={result.reload} />;
  const { week, health, forecasts, projects, waiting, followUpDays } = result.data;
  const over = projects.filter((p) => p.budget != null && p.spent > p.budget);
  const leads = result.data.deals.filter((d) => !d.propertyId && !d.projectId && !isInactiveDeal(d, settings));
  const opportunities = leads
    .filter((d) => !d.missing.length && d.checks.every((c) => c.pass))
    .sort((a, b) => b.score - a.score);

  const propRows = (nw.data?.entities || []).flatMap((e) =>
    (e.properties || []).map((p) => ({ ...p, entityName: e.name, entityColor: e.color })),
  );
  const knownProps = propRows.filter((p) => p.equity != null);
  const maxAbsEquity = Math.max(1, ...knownProps.map((p) => Math.abs(p.equity)));
  const totalPropEquity = knownProps.reduce((sum, p) => sum + p.equity, 0);

  return (
    <Card title="Business briefing" subtitle="Cash available after reserves and net worth by property">
      <div className="space-y-1">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted">Cash available</div>
        {forecasts.map((f) => {
          const avail = f.available ?? f.knownHeadroom;
          return (
            <div key={f.entity_id} className={briefLine}>
              <a href={'#/entity/' + f.entity_id} className={briefLink}>
                {f.name}
              </a>
              <strong className={cx('tabular-nums', avail != null && avail < 0 ? 'text-rose-700' : 'text-ink')}>
                {cash(avail)} available{f.available == null && f.knownHeadroom != null ? ' (before unpriced)' : ''}
              </strong>
            </div>
          );
        })}
        {forecasts
          .filter((f) => f.incomplete.length > 0)
          .map((f) => (
            <Notice key={f.entity_id} tone="warning">
              Available cash is unknown. Check costs for {f.incomplete.join(', ')}.
            </Notice>
          ))}
        {!forecasts.length && <p className="text-sm text-muted">Add an owning entity in Portfolio to track cash available.</p>}
      </div>

      <div className="mt-4 border-t border-line pt-3">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted">Net worth by property</span>
          {knownProps.length > 0 && (
            <span className="text-xs font-semibold tabular-nums text-ink">{money(totalPropEquity)} total equity</span>
          )}
        </div>
        {nw.loading && !nw.data ? (
          <p className="text-xs text-muted">Loading property net worth…</p>
        ) : nw.error ? (
          <p className="text-xs text-rose-700">Couldn't load net worth breakdown.</p>
        ) : propRows.length === 0 ? (
          <p className="text-xs text-muted">No properties on file yet.</p>
        ) : (
          <ul className="space-y-2">
            {propRows.map((p) => {
              const pct = p.equity != null ? Math.min(100, Math.round((Math.abs(p.equity) / maxAbsEquity) * 100)) : 0;
              return (
                <li key={p.property_id}>
                  <a href={`#/property/${p.property_id}/value`} className="block rounded-md px-1.5 py-1 hover:bg-paper/60">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="min-w-0 truncate font-medium text-ink">{p.name}</span>
                      <span className={cx('shrink-0 font-semibold tabular-nums', p.equity != null && p.equity < 0 ? 'text-rose-700' : 'text-ink')}>
                        {p.equity != null ? money(p.equity) : 'Unknown'}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-paper">
                        <div
                          className={cx('h-full rounded-full', p.equity != null && p.equity < 0 ? 'bg-rose-500' : 'bg-teal')}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="shrink-0 text-[11px] tabular-nums text-muted">
                        {p.value != null ? `${money(p.value)} val` : 'No val'}{p.debt ? ` · ${money(p.debt)} debt` : ''}
                      </span>
                    </div>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {(result.data.missingInputs || []).map((m,i) =>
        <a key={i} className={briefLine} href={'#/property/'+m.id}>
          <span>{m.name} · {m.property_name}</span><strong className="text-amber-800">Could not start · {m.problem}</strong>
        </a>)}
      {result.data.automations?.length > 0 && <div className="mt-4">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted">Automation activity</div>
        {result.data.automations.map(r=><a key={r.id} className={briefLine} href={'#/recipes/runs/'+r.id}>
          <span>{[r.name,r.property_name].filter(Boolean).join(' · ')}</span>
          <span className={r.status==='failed'?'text-rose-700':'text-teal'}>
            {r.status==='failed'?'Review failure':r.status}{r.wake_at ? ' · '+dayMonth(r.wake_at.slice(0,10)) : ''}
          </span>
        </a>)}
      </div>}
      {health
        .filter((h) => h.rent != null && h.rent < h.target)
        .map((h) => (
          <a key={h.id} className={briefLine} href={'#/property/' + h.id + '/tenancy'}>
            {h.name} · Agreed rent {cash(h.target - h.rent)}/mo below appraisal
          </a>
        ))}
      {over.map((p) => (
        <a key={p.id} className={briefLine} href={'#/project/' + p.id}>
          {p.name}
          <strong className="text-rose-700">{cash(p.spent - p.budget)} over budget</strong>
        </a>
      ))}
      {result.data.deals
        .filter(
          (d) =>
            !d.projectId &&
            !d.propertyId &&
            d.stage !== 'Dropped' &&
            d.stage === milestoneStage(settings, 'accepted'),
        )
        .map((d) => (
          <a
            className={briefLine}
            key={d.id}
            href={
              '#/deal/' +
              d.id +
              (d.needsAppraisal ? '/brr' : '?purchase=1' +
                (session.entity ? '&buyer=' + encodeURIComponent(session.entity.id) : ''))
            }
          >
            {d.address} · {d.needsAppraisal ? 'Finish appraisal' : 'Start purchase'} <span>Not yet reserved</span>
          </a>
        ))}
      {opportunities.slice(0, 3).map((d) => (
        <a className={briefLine} href={'#/deal/' + d.id} key={d.id}>
          {d.address} · Meets buy box <span>{cash(d.monthly)}/mo estimated</span>
        </a>
      ))}
      {deals
        .filter(
          (d) =>
            d.rejectedAtPrice && d.askingPrice > 0 && d.askingPrice < d.rejectedAtPrice && d.stage === 'Dropped',
        )
        .map((d) => (
          <a key={d.id} className={briefLine} href={'#/deal/' + d.id}>
            Revisit {d.address} · down {cash(d.rejectedAtPrice - d.askingPrice)}
          </a>
        ))}
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer font-semibold">
          Last seven days · {week.reduce((n, w) => n + w.completed, 0)} tasks completed
        </summary>
        {week.map((w) => (
          <a key={w.id} className={briefLine} href={'#/project/' + w.id}>
            {w.name}
            <span>
              {w.completed} complete · {w.overdue} overdue · {w.next || 'No due date'}
            </span>
          </a>
        ))}
      </details>
      <Insights entity_id={session.entity?.id} />
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer font-semibold">
          Waiting on others · {waiting.length} possible follow-ups
        </summary>
        <p className="mt-2 text-xs text-muted">
          No later message recorded in the same mailbox and thread. Check for replies elsewhere.
          {' '}<a className={briefLink} href="#/settings/email">Follow-up delay · {followUpDays || 0} days</a>
        </p>
        {waiting.map((e) => (
          <a className={briefLine} key={e.id} href={'#/email/' + e.id}>
            <span className="min-w-0 break-words">
              <strong>{e.subject || 'Open email'}</strong>
              <span className="block text-xs text-muted">
                {[e.property_name, e.to_addresses.join(', '), e.days === 0 ? 'Sent today' : e.days + (e.days === 1 ? ' day ago' : ' days ago')].filter(Boolean).join(' · ')}
              </span>
            </span>
            <span className={briefLink}>{e.has_draft ? 'Review draft' : 'Review thread'} →</span>
          </a>
        ))}
      </details>
    </Card>
  );
}

function WeeklySummaryCard() {
  const summary = useLoad(() => api.get('/api/review/weekly-summary'), 'weekly-summary');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState(null);

  const refresh = async (force = false) => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const res = await api.post('/api/review/weekly-summary', { force });
      summary.setData((prev) => ({ ...(prev || {}), ...res }));
    } catch (e) {
      setRefreshError(e);
    } finally {
      setRefreshing(false);
    }
  };

  const s = summary.data;
  const item = s?.summary;
  const m = item?.metrics || {};
  const hasCurrentWeek = s?.hasCurrentWeek;

  return (
    <Card
      title="Monthly performance summary"
      subtitle={item ? `Week ${item.week_key} · ${new Date(item.generated_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}` : 'Generated weekly on Friday at 6pm'}
      actions={
        <Button size="sm" disabled={refreshing || summary.loading} onClick={() => refresh(Boolean(hasCurrentWeek))}>
          {refreshing ? 'Generating…' : hasCurrentWeek ? '↻ Refresh' : 'Generate summary'}
        </Button>
      }
    >
      <ErrorNotice error={refreshError || summary.error} />
      {summary.loading && !s ? (
        <Loading />
      ) : !item ? (
        <div className="space-y-2 text-sm text-muted">
          <p>No weekly performance summary has been generated yet. Automatic summaries run every Friday at 6pm.</p>
          <p className="text-xs">Click <strong>Generate summary</strong> above to create one now using your current monthly figures.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {!hasCurrentWeek && (
            <Notice>
              Showing the previous week's summary ({item.week_key}). This week's summary runs Friday at 6pm, or click Refresh to generate it now.
            </Notice>
          )}
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{item.summary}</p>
          {(m.income != null || m.net != null || m.equity != null) && (
            <div className="grid grid-cols-2 gap-2 border-t border-line pt-3 sm:grid-cols-4">
              <div className="rounded-md bg-paper/70 px-2.5 py-1.5">
                <div className="text-[11px] text-muted">Month income</div>
                <div className="text-sm font-semibold tabular-nums text-ink">{money(m.income)}</div>
              </div>
              <div className="rounded-md bg-paper/70 px-2.5 py-1.5">
                <div className="text-[11px] text-muted">Month costs</div>
                <div className="text-sm font-semibold tabular-nums text-ink">{money(m.costs)}</div>
              </div>
              <div className="rounded-md bg-paper/70 px-2.5 py-1.5">
                <div className="text-[11px] text-muted">Month net</div>
                <div className={cx('text-sm font-semibold tabular-nums', (m.net || 0) < 0 ? 'text-rose-700' : 'text-teal')}>{money(m.net)}</div>
              </div>
              <div className="rounded-md bg-paper/70 px-2.5 py-1.5">
                <div className="text-[11px] text-muted">Portfolio equity</div>
                <div className="text-sm font-semibold tabular-nums text-ink">{money(m.equity)}</div>
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function Dashboard() {
  const session = useSession();
  const [showAll, setShowAll] = useState(false);
  const filter = { ...entityFilter(session), property_id: session.property?.id };
  const data = useLoad(async () => {
    const [properties, compliance, loans, insurance, projects, tasks, settings, tenancies, payments, followUps] = await Promise.all([
      api.get('/api/properties', { ...entityFilter(session), limit: 5000 }).then((rows) => session.property ? rows.filter((p) => p.id === session.property.id) : rows),
      api.get('/api/compliance', { limit: 5000 }),
      api.get('/api/loans', filter),
      api.get('/api/insurance', filter),
      api.get('/api/projects', filter),
      api.get('/api/tasks', { limit: 5000 }),
      api.get('/api/config/settings'),
      api.get('/api/tenancies', { limit: 5000 }),
      session.isOwner ? api.get('/api/freeagent/reconciliation').catch(() => []) : [],
      filter.entity_id ? [] : api.get('/api/follow-ups', { within: 3 }).catch(() => []),
    ]);
    return { properties, compliance, loans, insurance, projects, tasks, settings, tenancies, payments, followUps };
  }, JSON.stringify(filter));
  if (data.loading && !data.data) return <Loading />;
  if (data.error) return <ErrorNotice error={data.error} onRetry={data.reload} />;
  const { properties, compliance, loans, insurance, projects, tasks, settings, tenancies, payments, followUps } = data.data;
  const propIds = new Map(properties.map(p => [p.id, p.name]));
  const projIds = new Map(projects.map(p => [p.id, p.name]));
  const tasksByProject = new Map(projects.map(p => [p.id, []]));
  for (const task of tasks) tasksByProject.get(task.project_id)?.push(task);
  const propName = (id) => propIds.get(id) ?? '';
  const settingsRules = Object.fromEntries((settings.compliance_rules || []).map((r) => [r.key, r.label]));

  const items = [
    ...compliance.filter((c) => propIds.has(c.property_id) && c.status !== 'not_needed' && (c.status === 'missing' || (c.next_due && daysUntil(c.next_due) <= 60)))
      .map((c) => ({ id: `c${c.id}`, when: c.next_due, title: `${settingsRules[c.rule_key] || c.rule_key.replace(/_/g, ' ')} · ${propName(c.property_id)}`, detail: c.status === 'missing' ? 'Not on file' : c.status === 'requested' ? 'Requested from letting agent' : 'Certificate due', href: `#/property/${c.property_id}/compliance`, tone: c.status === 'missing' ? 'danger' : dueTone(c.next_due) })),
    ...tasks.filter((t) => projIds.has(t.project_id) && !t.done_at && t.due_on && daysUntil(t.due_on) <= 14)
      .map((t) => ({ id: `t${t.id}`, when: t.due_on, title: t.name, detail: projIds.get(t.project_id), href: `#/project/${t.project_id}?task=${encodeURIComponent(t.id)}`, tone: dueTone(t.due_on, 3) })),
    ...loans.filter((l) => l.fixed_until && daysUntil(l.fixed_until) <= 180)
      .map((l) => ({ id: `l${l.id}`, when: l.fixed_until, title: `Fixed rate ends · ${l.lender}`, detail: propName(l.property_id) || 'Review with your broker', href: l.property_id ? `#/property/${l.property_id}/loans` : '#/finance/loans', tone: dueTone(l.fixed_until, 60) })),
    ...loans.filter((l) => l.term_end && daysUntil(l.term_end) <= 180)
      .map((l) => ({ id: `lt${l.id}`, when: l.term_end, title: `Loan term ends · ${l.lender}`, detail: propName(l.property_id) || 'Arrange refinance or repayment', href: l.property_id ? `#/property/${l.property_id}/loans` : '#/finance/loans', tone: dueTone(l.term_end, 60) })),
    ...insurance.filter((i) => i.renews_on && daysUntil(i.renews_on) <= 45)
      .map((i) => ({ id: `i${i.id}`, when: i.renews_on, title: `Insurance renewal · ${i.insurer}`, detail: propName(i.property_id), href: i.property_id ? `#/property/${i.property_id}/insurance` : '#/finance/insurance', tone: dueTone(i.renews_on, 14) })),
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

  const live = projects.map((p) => ({ p, prog: projectProgress(tasksByProject.get(p.id)) })).filter((x) => x.prog.done < x.prog.total);
  const overdue = items.filter((i) => i.when && daysUntil(i.when) < 0).length;

  return (
    <div className="space-y-3 sm:space-y-4">
      {session.isOwner && <PendingApprovalsStrip onChanged={data.reload} />}
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <Stat dark label="Needs attention" value={String(items.length)} hint={overdue ? `${overdue} overdue` : 'Nothing overdue'} />
        <Stat label="Properties" value={String(properties.length)} hint={session.entity ? session.entity.name : `${session.entities.length} entities`} />
        <Stat label="Live projects" value={String(live.length)} hint={live.some((x) => x.prog.behind) ? 'Some behind plan' : 'On plan'} />
        <Stat label="Borrowing" value={`£${Math.round(loans.reduce((t, l) => t + (l.balance || 0), 0)).toLocaleString('en-GB')}`} hint={`${loans.length} loan${loans.length === 1 ? '' : 's'}`} />
      </div>
      {session.isOwner && (
        <div className="grid items-start gap-3 sm:gap-4 lg:grid-cols-2">
          <TodayBriefing key={session.entityId} />
          <WeeklySummaryCard />
        </div>
      )}
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-3 sm:space-y-4">
          {session.isOwner && <ResearchBrief />}
          {session.isOwner && <CallsInboxPanel />}
          <Card title="Coming up" subtitle="Everything due">
            {items.length === 0 ? <p className="text-sm text-muted">Nothing due. Add compliance dates, loans and policies on each property to fill this in.</p> : (
              <ul className="divide-y divide-line">
                {items.slice(0, showAll ? undefined : 9).map((i) => (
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
            {items.length > 9 && (
              <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-2 text-sm font-medium text-teal underline">
                {showAll ? 'Show less' : `Show all (${items.length})`}
              </button>
            )}
          </Card>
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
