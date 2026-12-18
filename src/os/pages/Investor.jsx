import { useState } from 'react';
import { Card, Button, Notice, TextArea } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { useSession, entityFilter } from '../session.jsx';
import { api, openFile, useLoad } from '../api.js';
import { Insights, ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { money } from '../fields.js';
import PurchasePlanner from './PurchasePlanner.jsx';
import { hashQuery } from '../../router.js';
import { milestoneStage, isInactiveDeal } from '../../lib/defaults.js';
import { NewProjectModal } from './ProjectsPage.jsx';
import { RefurbHistoryCard } from './ReviewPage.jsx';

const link = 'font-medium text-teal hover:underline';
const line = 'flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-sm last:border-0';
const cash = (n) => (n == null ? 'Unknown' : money(n));
const date = (at) => new Date(at).toLocaleDateString('en-GB');

export function Journey({ p, activity }) {
  const session = useSession();
  const [adding, setAdding] = useState(false);
  const history = useLoad(() => api.get('/api/investor/history/' + p.id), p.id);
  if (history.loading) return <Loading />;
  if (history.error) return <ErrorNotice error={history.error} />;
  const { deals, projects, next, events, priorChecks = [] } = history.data;
  return (
    <Card
      className="mb-4"
      title={activity ? 'Recent activity' : 'Investment'}
      actions={<Button onClick={() => setAdding(true)}>Start project</Button>}
    >
      <div className="flex flex-wrap gap-4 text-sm">
        <a className={link} href={'#/entity/' + p.entity_id}>
          {session.entityById[p.entity_id]?.name}
        </a>
        {deals.map((d) => (
          <a key={d.id} className={link} href={'#/deal/' + d.id}>
            Appraisal · {d.stage}
          </a>
        ))}
        {projects.map((j) => (
          <a key={j.id} className={link} href={'#/project/' + j.id}>
            {j.name} ↗
          </a>
        ))}
        <a className={link} href={'#/property/' + p.id + '/money'}>
          Transactions
        </a>
        <a className={link} href={'#/property/' + p.id + '/tenancy'}>
          Letting
        </a>
      </div>
      {history.data.team.map((c) => (
        <a className={line} key={c.id + c.role} href={'#/contact/' + c.id}>
          {c.role}
          <span className={link}>{c.name} ↗</span>
        </a>
      ))}
      {next && (
        <a className={line} href={'#' + next.path}>
          <strong className={link}>Next · {next.name} →</strong>
          <span>{[next.assignee, next.due_on && date(next.due_on)].filter(Boolean).join(' · ')}</span>
        </a>
      )}
      {priorChecks.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-medium text-amber-800">
            Earlier purchase checks still open · {priorChecks.length}
          </summary>
          <p className="my-2 text-xs text-muted">Review these tasks before marking them complete.</p>
          {priorChecks.map((task) => (
            <a key={task.id} className={line} href={'#' + task.path}>
              <span className={link}>{task.name} →</span>
              <span>{[task.assignee, task.due_on && date(task.due_on)].filter(Boolean).join(' · ')}</span>
            </a>
          ))}
        </details>
      )}
      {adding && (
        <NewProjectModal
          entities={[session.entityById[p.entity_id]]}
          defaultEntity={p.entity_id}
          defaults={{ name: p.name, property_id: p.id }}
          onClose={() => setAdding(false)}
          onSaved={(j) => {
            window.location.hash = '/project/' + j.id;
          }}
        />
      )}
      {activity &&
        events.map((e, i) => (
          <div className={line} key={i}>
            {e.path?.startsWith('file/') ? (
              <button className={link} onClick={() => openFile('/api/attachments/' + e.path)}>
                {e.title}
              </button>
            ) : e.path ? (
              <a className={link} href={'#' + e.path}>
                {e.title}
              </a>
            ) : (
              <span>{e.title}</span>
            )}
            <span className="text-muted">{date(e.at)}</span>
          </div>
        ))}
      {activity && !events.length && <p>No activity recorded.</p>}
    </Card>
  );
}

export default function Investor() {
  const session = useSession();
  return (
    <RequireServer title="Capital & growth">
      {session.isOwner ? (
        <>
          <PageHeader title="Capital & growth" eyebrow="Investment planning" switcher={false} />
          <Business key={hashQuery().deal || 'planner'} />
        </>
      ) : (
        <Notice>Only owners can see investment planning.</Notice>
      )}
    </RequireServer>
  );
}

// Reports read saved data. Leaving a deal immediately after an edit can beat
// its debounced autosave. Reuse the store's queue before requesting a report.
export function useDealReport(path, query = {}) {
  const { server, syncNow } = useStore();
  const connected = Boolean(server.lastSync);
  return useLoad(async () => {
    if (connected) await syncNow(false);
    return api.get(path, query);
  }, JSON.stringify([path, query, connected]));
}

export function Business({ compact = false }) {
  const session = useSession();
  const result = useDealReport('/api/investor', compact ? entityFilter(session) : {});
  const { deals, settings, setSettings } = useStore();
  const [draft, setProfile] = useState(null);
  const profile = draft ?? settings.investorProfile ?? '';
  if (result.loading) return compact ? null : <Loading />;
  if (result.error) return <ErrorNotice error={result.error} onRetry={result.reload} />;
  const { week, health, forecasts, projects, waiting, goals, people } = result.data;
  const over = projects.filter((p) => p.budget != null && p.spent > p.budget);
  const leads = result.data.deals.filter((d) => !d.propertyId && !d.projectId && !isInactiveDeal(d, settings));
  const opportunities = leads
    .filter((d) => !d.missing.length && d.checks.every((c) => c.pass))
    .sort((a, b) => b.score - a.score);
  const agents = new Map();
  for (const d of result.data.deals.filter((d) => d.agent)) agents.set(d.agent, [...(agents.get(d.agent) || []), d]);
  return (
    <div className="space-y-4">
      {compact && (
        <Card
          title="Business briefing"
          subtitle="Cash after reserves and estimated outstanding project costs"
          actions={
            <a className={link} href="#/growth">
              Model a purchase →
            </a>
          }
        >
          {forecasts.map((f) => (
            <div key={f.entity_id} className={line}>
              <a href={'#/entity/' + f.entity_id} className={link}>
                {f.name}
              </a>
              <span>{cash(f.committed)} committed</span>
              <strong className={f.available < 0 ? 'text-rose-700' : ''}>{cash(f.available)} available</strong>
            </div>
          ))}
          {forecasts
            .filter((f) => f.incomplete.length > 0)
            .map((f) => (
              <Notice key={f.entity_id} tone="warning">
                Available cash is unknown. Check costs for {f.incomplete.join(', ')}.
              </Notice>
            ))}
          {!forecasts.length && <p>Add an owning entity in Portfolio to plan purchases.</p>}
          {health
            .filter((h) => h.rent != null && h.rent < h.target)
            .map((h) => (
              <a key={h.id} className={line} href={'#/property/' + h.id + '/tenancy'}>
                {h.name} · Agreed rent {cash(h.target - h.rent)}/mo below appraisal
              </a>
            ))}
          {over.map((p) => (
            <a key={p.id} className={line} href={'#/project/' + p.id}>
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
                className={line}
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
            <a className={line} href={'#/deal/' + d.id} key={d.id}>
              {d.address} · Meets buy box <span>{cash(d.monthly)}/mo estimated</span>
            </a>
          ))}
          {deals
            .filter(
              (d) =>
                d.rejectedAtPrice && d.askingPrice > 0 && d.askingPrice < d.rejectedAtPrice && d.stage === 'Dropped',
            )
            .map((d) => (
              <a key={d.id} className={line} href={'#/deal/' + d.id}>
                Revisit {d.address} · down {cash(d.rejectedAtPrice - d.askingPrice)}
              </a>
            ))}
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer font-semibold">
              Last seven days · {week.reduce((n, w) => n + w.completed, 0)} tasks completed
            </summary>
            {week.map((w) => (
              <a key={w.id} className={line} href={'#/project/' + w.id}>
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
              {' '}<a className={link} href="#/settings/email">Follow-up delay · {result.data.followUpDays || 0} days</a>
            </p>
            {waiting.map((e) => (
              <a className={line} key={e.id} href={'#/email/' + e.id}>
                <span className="min-w-0 break-words">
                  <strong>{e.subject || 'Open email'}</strong>
                  <span className="block text-xs text-muted">
                    {[e.property_name, e.to_addresses.join(', '), e.days === 0 ? 'Sent today' : e.days + (e.days === 1 ? ' day ago' : ' days ago')].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className={link}>{e.has_draft ? 'Review draft' : 'Review thread'} →</span>
              </a>
            ))}
          </details>
        </Card>
      )}
      {!compact && (
        <>
          <PurchasePlanner
            forecasts={forecasts}
            projects={projects}
            goals={goals}
            preferred={session.entity?.id}
            onBuyer={session.setEntityId}
          />
          <h2 className="font-display text-lg font-bold">Across the portfolio</h2>
          <Card
            title="Property health"
            subtitle="Recorded exceptions only. Missing compliance records may need a separate review."
          >
            {health.map((h) => (
              <div key={h.id} className={line}>
                <a className={link} href={'#/property/' + h.id}>
                  {h.name}
                </a>
                <a href={'#/property/' + h.id + '/compliance'} className={h.issues ? 'text-rose-700' : ''}>
                  {h.issues} overdue or missing
                </a>
                <a href={'#/property/' + h.id + '/tenancy'}>{h.tenants ? 'Tenanted' : 'No active tenancy'}</a>
                <a href={'#/property/' + h.id + '/loans'}>{h.expires ? 'Fixed to ' + h.expires : 'Check loans'}</a>
              </div>
            ))}
          </Card>
          <Card
            title="Working preferences for Hermes"
            subtitle="Describe locations, finance constraints, preferred suppliers and lessons to apply alongside your buy box."
          >
            <TextArea value={profile} onChange={setProfile} label="Investment profile" />
            <Button
              disabled={profile === (settings.investorProfile || '')}
              onClick={() => setSettings({ investorProfile: profile })}
            >
              Save profile
            </Button>
          </Card>
          <Card
            title="People & delivery"
            subtitle="Lateness includes overdue open tasks and tasks completed after their due date."
          >
            {people.map((c) => (
              <a className={line} key={c.id} href={'#/contact/' + c.id}>
                {c.name}
                <span>
                  {c.finished} of {c.assigned} complete · {c.late} late
                </span>
              </a>
            ))}
            {!people.length && <p>Assign project tasks to contacts to compare delivery.</p>}
            {[...agents].map(([name, group]) => (
              <div className={line} key={name}>
                {name}
                <span>
                  {group.length} leads · {group.filter((d) => d.propertyId).length} in portfolio
                </span>
              </div>
            ))}
          </Card>
          <Card title="Lessons for the next purchase">
            {projects
              .filter((p) => p.lessons)
              .map((p) => (
                <a key={p.id} href={'#/project/' + p.id} className={line}>
                  <strong>{p.name}</strong>
                  {p.lessons}
                </a>
              ))}
            {!projects.some((p) => p.lessons) && (
              <p className="text-sm text-muted">Record what you would do differently in a project review.</p>
            )}
          </Card>
          <RefurbHistoryCard />
        </>
      )}
    </div>
  );
}
