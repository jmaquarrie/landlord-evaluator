import { useState } from 'react';
import { Button, Card, Heading, Modal, Select, Tag, TextInput } from '../../components/ui.jsx';
import { eventType } from '../../lib/recipeStarts.js';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading, RequireServer } from '../components.jsx';

const base = '/api/recipes/marketplace';
const starts = {
  manual: 'Manual',
  event: 'Event',
  schedule: 'Scheduled',
  relativeDate: 'Due date',
  inboundCall: 'Incoming call',
  inboundEmail: 'Incoming email',
};
const schedules = {
  '0 8 * * 1': 'Mondays at 8 am',
  '0 8 * * *': 'Daily at 8 am',
  '0 9 1 * *': 'First of each month at 9 am',
  '0 9 1 1,4,7,10 *': 'First of each quarter at 9 am',
};
const triggerLabel = ({ kind, event, cron }) => eventType(event)?.label || schedules[cron] || cron || starts[kind] || kind;
const usesAI = (r) => r.steps.some((s) => /^(ai\.|call\.|research\.)/.test(s.type) || s.config?.useAi);
function Marketplace() {
  const load = useLoad(() => api.get(base), 'recipe-marketplace');
  const [query, search] = useState('');
  const [group, choose] = useState('');
  const [trigger, filter] = useState('');
  const [item, preview] = useState(null);
  const [error, report] = useState(null);
  const [busy, saving] = useState(false);
  if (load.error) return <ErrorNotice error={load.error} onRetry={load.reload} />;
  if (!load.data) return <Loading />;
  const groups = [...new Set(load.data.map((r) => r.group))];
  const matches = load.data.filter(
    (r) =>
      (!group || group === r.group) &&
      (!trigger || trigger === r.trigger.kind) &&
      [r.name, r.group, r.description, r.target, ...r.tags, ...r.steps.map((s) => s.name)]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  async function install() {
    saving(true);
    report(null);
    try {
      const copy = await api.post(base + '/' + encodeURIComponent(item.key) + '/install', {});
      navigate('/recipes/' + copy.id);
    } catch (e) {
      report(e);
    } finally {
      saving(false);
    }
  }
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Heading as="h1" size="page">
          Recipe Marketplace
        </Heading>
        <Button href="#/recipes">My recipes</Button>
      </div>
      <p className="text-sm text-muted">Preview an example, then copy it to My recipes. Every copy starts switched off.</p>
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
        <TextInput label="Search examples" value={query} onChange={search} placeholder="Try repairs, viewings or rent" />
        <Select
          label="Category"
          value={group}
          onChange={choose}
          options={[{ value: '', label: 'All categories' }, ...groups.map((value) => ({ value, label: value }))]}
        />
        <Select
          label="Starts by"
          value={trigger}
          onChange={filter}
          options={[
            { value: '', label: 'All triggers' },
            ...[...new Set(load.data.map((r) => r.trigger.kind))].map((value) => ({ value, label: starts[value] || value })),
          ]}
        />
      </div>
      {!matches.length && (
        <Card>
          No matches.{' '}
          <Button
            onClick={() => {
              search('');
              choose('');
              filter('');
            }}
          >
            Clear filters
          </Button>
        </Card>
      )}
      {groups.map((category) => {
        const rows = matches.filter((r) => r.group === category);
        return (
          rows.length > 0 && (
            <section key={category} className="space-y-2">
              <Heading as="h2">
                {category} <span className="text-muted">{rows.length}</span>
              </Heading>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {rows.map((r) => (
                  <Card key={r.key} className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                      <Tag tone="accent">{triggerLabel(r.trigger)}</Tag>
                      {r.steps.length} steps {usesAI(r) && ' · AI'}
                    </div>
                    <Heading className="mt-3">{r.name}</Heading>
                    <p className="my-2 text-sm text-muted">{r.description}</p>
                    <Button
                      size="sm"
                      aria-label={'Preview ' + r.name}
                      onClick={() => {
                        report(null);
                        preview(r);
                      }}
                    >
                      Preview
                    </Button>
                  </Card>
                ))}
              </div>
            </section>
          )
        );
      })}
      {item && (
        <Modal
          open
          title={item.name}
          onClose={() => {
            if (!busy) preview(null);
          }}
          footer={
            <Button variant="primary" onClick={install} disabled={busy}>
              {busy ? 'Copying…' : 'Copy to My recipes'}
            </Button>
          }
        >
          <div className="space-y-3 text-sm">
            <Tag>Inactive example</Tag> {triggerLabel(item.trigger)} {item.target && ' · ' + item.target}
            <p>{item.description}</p>
            {item.group === 'Original recipes' && (
              <p>Replace any sample contacts, addresses and budgets with your own before enabling.</p>
            )}
            {item.setup && <p className="font-medium">{item.setup}</p>}
            {item.inputs.length > 0 && <p>Inputs · {item.inputs.map((i) => i.label || i.key).join(', ')}</p>}
            {usesAI(item) && <p>Live runs may share linked evidence with your configured AI provider and use credits.</p>}
            <ol className="space-y-2">
              {item.steps.map((step, i) => (
                <li key={step.id} className="border-l-2 border-accent pl-3">
                  <strong>
                    {i + 1}. {step.name || step.type}
                  </strong>
                  <details>
                    <summary className="cursor-pointer text-muted">{step.type} · Settings</summary>
                    <pre className="whitespace-pre-wrap break-words text-xs">
                      {JSON.stringify({ ...step.config, next: step.next }, null, 2)}
                    </pre>
                  </details>
                </li>
              ))}
            </ol>
            <p>Check records, recipients and approvals before enabling your copy.</p>
            <ErrorNotice error={error} />
          </div>
        </Modal>
      )}
    </div>
  );
}
export default function RecipeMarketplace() {
  const { isOwner } = useSession();
  return (
    <RequireServer title="Recipe Marketplace">
      {isOwner ? <Marketplace /> : <p>Only owners can install recipes.</p>}
    </RequireServer>
  );
}
