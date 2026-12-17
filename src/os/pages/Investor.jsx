import { useState } from 'react';
import { Card, Stat, Button, NumberInput, Notice, TextArea } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { useSession, entityFilter } from '../session.jsx';
import { api, openFile, useLoad } from '../api.js';
import { Insights, ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { money } from '../fields.js';
import { scenario, simulate } from '../../lib/investor.js';
import { inactiveFrom, isInactiveDeal } from '../../lib/defaults.js';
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
  const { deals, projects, next, events } = history.data;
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
        <a className={line} href={'#/project/' + next.project_id}>
          <strong>Next · {next.name}</strong>
          {next.due_on}
        </a>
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
          <PageHeader title="Capital & growth" eyebrow="Investment planning" />
          <Business key={session.entityId} />
        </>
      ) : (
        <Notice>Only owners can see investment planning.</Notice>
      )}
    </RequireServer>
  );
}

export function Business({ compact = false }) {
  const session = useSession();
  const result = useLoad(() => api.get('/api/investor', entityFilter(session)), session.entityId);
  const { deals, settings, setSettings } = useStore();
  const [profile, setProfile] = useState(settings.investorProfile || '');
  if (result.loading) return compact ? null : <Loading />;
  if (result.error) return <ErrorNotice error={result.error} onRetry={result.reload} />;
  const { week, health, forecasts, projects, waiting, goals, people } = result.data;
  const over = projects.filter((p) => p.budget != null && p.spent > p.budget);
  const leads = result.data.deals.filter((d) => !d.propertyId && !d.projectId && !isInactiveDeal(d, settings));
  const opportunities = leads
    .filter((d) => !d.missing.length && d.checks.every((c) => c.pass))
    .sort((a, b) => b.score - a.score);
  const agents = new Map();
  for (const d of deals.filter((d) => !d.sample && d.agent)) agents.set(d.agent, [...(agents.get(d.agent) || []), d]);
  return (
    <div className="space-y-4">
      <Card
        title={compact ? 'Business briefing' : 'Capital by buyer'}
        subtitle="Cash after reserves and estimated outstanding project costs"
        actions={
          compact ? (
            <a className={link} href="#/growth">
              Model a purchase →
            </a>
          ) : (
            <button className={link} onClick={() => window.print()}>
              Print briefing
            </button>
          )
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
              Available cash may be overstated. Check costs for {f.incomplete.join(', ')}.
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
          .filter((d) => !d.projectId && !d.propertyId && d.stage !== 'Dropped' && d.stage === inactiveFrom(settings))
          .map((d) => (
            <a className={line} key={d.id} href={'#/deal/' + d.id}>
              {d.address} · Start purchase <span>Not yet reserved</span>
            </a>
          ))}
        {opportunities.slice(0, 3).map((d) => (
          <a className={line} href={'#/deal/' + d.id} key={d.id}>
            {d.address} · Meets buy box <span>{cash(d.monthly)}/mo estimated</span>
          </a>
        ))}
        {deals
          .filter(
            (d) => d.rejectedAtPrice && d.askingPrice > 0 && d.askingPrice < d.rejectedAtPrice && d.stage === 'Dropped',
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
          <p className="text-muted">
            Recorded threads whose last message was outgoing. A reply outside the thread may be missing.
          </p>
          {waiting.map((e) => (
            <a className={line} key={e.id} href={'#/email/' + e.id}>
              {e.subject || 'Open email'}
              <span>{date(e.received_at)}</span>
            </a>
          ))}
        </details>
      </Card>
      {!compact && (
        <>
          {forecasts.map((f) => (
            <Planner key={f.entity_id} f={f} projects={projects} goals={goals} />
          ))}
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

function Planner({ f, projects, goals }) {
  const { deals, assumptions, buyBox, settings } = useStore();
  const [ids, pick] = useState([]);
  const [stress, setStress] = useState({});
  const proposals = deals
    .filter(
      (d) =>
        !d.sample &&
        !d.projectId &&
        !d.propertyId &&
        !projects.some((p) => p.deal_id === d.id) &&
        (!isInactiveDeal(d, settings) || (d.stage !== 'Dropped' && d.stage === inactiveFrom(settings))),
    )
    .map((d) => scenario(d, assumptions, buyBox, stress, f.buyer))
    .sort((a, b) => b.score - a.score);
  const selected = proposals.filter((d) => ids.includes(d.id) && !d.missing.length);
  const sim = simulate(f, selected, stress);
  const own = projects.filter((p) => p.entity_id === f.entity_id);
  return (
    <Card
      title={f.name}
      subtitle={'12-month estimate · ' + f.cashSource}
      actions={
        <a className={link} href="#/finance/goals">
          Goals ↗
        </a>
      }
    >
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat dark label="Available today" value={cash(f.available)} hint={cash(f.reserveTarget) + ' reserve'} />
        <Stat label="New cash required" value={cash(sim.upfront)} hint={selected.length + ' selected'} />
        <Stat label="Lowest headroom" value={cash(sim.low)} hint="Above reserve" />
        <Stat label="Extra monthly net" value={cash(sim.monthly)} hint="After refinance and letting" />
      </div>
      <div className="my-3 flex gap-4 text-sm text-teal">
        <a href="#/finance/capital">Refinance options</a>
        <a href={'#/lender-pack?entity=' + encodeURIComponent(f.entity_id)}>Prepare lender pack</a>
      </div>
      {f.opportunities.map((o) => (
        <a key={o.property_id} className={line} href={'#/property/' + o.property_id + '/loans'}>
          {o.name} · potential release {cash(o.release)}
          <span>{o.notes.join(' · ') || 'Excluded from available cash'}</span>
        </a>
      ))}
      {sim.low < 0 && <Notice tone="danger">The scenario falls {cash(-sim.low)} below reserves.</Notice>}
      {f.buyer.type === 'individual' && (!f.buyer.owners.length || f.buyer.owners.some((o) => o.income == null)) && (
        <Notice>
          Check shares and income. Missing shares use saved deal assumptions and missing income uses zero.
        </Notice>
      )}
      {f.missing.map((m) => (
        <p className="text-sm text-amber-800" key={m}>
          {m}
        </p>
      ))}
      <details className="my-4 text-sm">
        <summary className="cursor-pointer font-semibold">Review commitments · {cash(f.committed)}</summary>
        {own.map((p) => (
          <a className={line} key={p.id} href={'#/project/' + p.id}>
            {p.name}
            <span>{p.budget == null && !p.plan ? 'Budget missing' : cash(p.commitment)}</span>
          </a>
        ))}
        <p>
          Open works reserve the higher of budget and original works including contingency, less allocated spend.
          Unlinked purchases also reserve original acquisition costs. Check missing budgets, completion dates and
          unallocated payments before relying on availability.
        </p>
      </details>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        {[
          ['delay', 'Delay (months)'],
          ['works', 'Extra works (%)'],
          ['value', 'Value fall (%)'],
          ['rate', 'Rate rise (points)'],
          ['void', 'Void (months)'],
        ].map(([key, label]) => (
          <NumberInput
            key={key}
            label={label}
            min={0}
            value={stress[key] || 0}
            onChange={(v) =>
              setStress({ ...stress, [key]: Math.max(0, Math.min(key === 'value' ? 100 : Infinity, v || 0)) })
            }
          />
        ))}
      </div>
      <label className="my-3 block text-sm">
        <input
          type="checkbox"
          checked={!!stress.portfolio}
          onChange={(e) => setStress({ ...stress, portfolio: e.target.checked })}
        />{' '}
        Apply saved portfolio stress too
      </label>
      <p className="text-xs text-muted">
        Each buyer is an independent scenario using its ownership and the deal’s finance assumptions. Purchases start
        now. All costs are reserved upfront. Refinance proceeds are estimates.
      </p>
      {proposals.map((d) => (
        <div className={line} key={d.id}>
          <label>
            <input
              type="checkbox"
              disabled={!!d.missing.length}
              checked={ids.includes(d.id)}
              onChange={(e) => pick(e.target.checked ? [...ids, d.id] : ids.filter((id) => id !== d.id))}
            />{' '}
            {d.address}
          </label>
          <a className={link} href={'#/deal/' + d.id}>
            {d.missing.length
              ? 'Complete ' + d.missing.join(', ')
              : cash(d.brr.cashIn) + ' upfront · ' + cash(d.monthly) + '/mo ↗'}
          </a>
        </div>
      ))}
      {!proposals.length && (
        <a className={link} href="#/deals">
          Add a deal to model a purchase →
        </a>
      )}
      {goals
        .filter((g) => g.metric === 'monthly_cashflow' && g.entity_id === f.entity_id)
        .map((g) => {
          const gap = Math.max(0, g.target - g.current);
          const contribution = selected.reduce((n, s) => n + s.inputs.rent - s.y1.debtService / 12, 0);
          const count = contribution > 0 ? Math.ceil((gap * selected.length) / contribution) : null;
          return (
            <p key={g.id} className="my-3 text-sm">
              {g.label} · {cash(gap)}/mo gap by {g.target_on}.{' '}
              {count != null && count > 0
                ? 'About ' +
                  count +
                  ' purchases using rent less debt payments, matching the goal metric, ' +
                  cash((count * sim.upfront) / selected.length) +
                  ' upfront before recycling. ' +
                  (g.daysLeft ? 'One every ' + Math.round(g.daysLeft / count) + ' days.' : 'Target date reached.')
                : 'Select positive cashflow deals to estimate pace.'}
            </p>
          );
        })}
      <details className="mt-4 text-sm">
        <summary className="cursor-pointer font-semibold">
          Monthly forecast · {cash(sim.months.at(-1)?.headroom)} remaining above reserve at year end
        </summary>
        {sim.months.map((r) => (
          <div className={line} key={r.month}>
            {r.month.slice(0, 7)}
            <span>{cash(r.returned)} released to date</span>
            <strong className={r.headroom < 0 ? 'text-rose-700' : ''}>{cash(r.headroom)}</strong>
          </div>
        ))}
      </details>
    </Card>
  );
}
