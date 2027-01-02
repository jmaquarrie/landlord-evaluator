import { useState } from 'react';
import { Button, EmptyState, Heading, Modal, Tag } from '../../components/ui.jsx';
import { eventType } from '../../lib/recipeStarts.js';
import { timetableText } from '../../lib/recipeTiming.js';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { summariseStep } from '../../lib/recipeSteps.js';
import { stepMeta } from '../components/recipe/stepCatalogue.jsx';
import { ErrorNotice, Loading, RequireServer, PageHeader } from '../components.jsx';
import ListBar, { ListFrame } from '../components/ListBar.jsx';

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
const sentence = (text) => text[0].toUpperCase() + text.slice(1);
const triggerLabel = ({ kind, event, cron }) => eventType(event)?.label || schedules[cron] || (cron && sentence(timetableText(cron))) || starts[kind] || kind;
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
  const triggerOptions = [...new Set(load.data.map((r) => r.trigger.kind))].map((value) => ({ value, label: starts[value] || value }));
  const matches = load.data.filter(
    (r) =>
      (!group || group === r.group) &&
      (!trigger || trigger === r.trigger.kind) &&
      [r.name, r.group, r.description, r.target, ...r.tags, ...r.steps.map((s) => s.name)]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const hasFilters = Boolean(query.trim() || group || trigger);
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
    <>
      <PageHeader title="Recipe Marketplace" />
      <p className="text-sm text-muted">Preview an example and copy it to your recipes. Every copy starts switched off.</p>
      <ListFrame>
        <ListBar
          filters={[
            { key: 'group', label: 'Category', value: group, off: '', options: [{ value: '', label: 'All categories' }, ...groups.map((value) => ({ value, label: value }))], onChange: choose },
            { key: 'trigger', label: 'Starts by', value: trigger, off: '', options: [{ value: '', label: 'All starts' }, ...triggerOptions], onChange: filter },
          ]}
          search={{ label: 'Search examples', placeholder: 'Try repairs, viewings or rent', value: query, onChange: search }}
          onClear={hasFilters ? () => { search(''); choose(''); filter(''); } : undefined}
          facts={`${matches.length} ${matches.length === 1 ? 'example' : 'examples'}`}
        />
        <div className="space-y-3 px-3 py-4 sm:space-y-4 sm:px-5">
          {!matches.length && (
            <EmptyState
              title="No matching examples"
              body="Try clearing your search or choosing another category."
              action={<Button onClick={() => { search(''); choose(''); filter(''); }}>Clear filters</Button>}
            />
          )}
          {groups.map((category) => {
            const rows = matches.filter((r) => r.group === category);
            return (
              rows.length > 0 && (
                <section key={category} className="space-y-2.5">
                  <Heading as="h2">
                    {category} <span className="font-normal tabular-nums text-muted">{rows.length}</span>
                  </Heading>
                  <div className="grid gap-3 sm:gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {rows.map((r) => (
                      <div key={r.key} className="panel flex min-w-0 flex-col justify-between p-3 sm:p-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                            <Tag tone="accent">{triggerLabel(r.trigger)}</Tag>
                            <span>{r.steps.length} steps{usesAI(r) ? ' · AI' : ''}</span>
                          </div>
                          <Heading className="mt-2.5">{r.name}</Heading>
                          <p className="mt-1.5 text-sm leading-snug text-muted">{r.description}</p>
                        </div>
                        <div className="mt-3 flex items-center justify-end border-t border-line pt-2.5">
                          <Button
                            aria-label={'Preview ' + r.name}
                            onClick={() => {
                              report(null);
                              preview(r);
                            }}
                          >
                            Preview
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )
            );
          })}
        </div>
      </ListFrame>
      {item && (
        <Modal
          open
          title={item.name}
          onClose={() => {
            if (!busy) preview(null);
          }}
          footer={<>
            <Button onClick={() => preview(null)} disabled={busy}>Cancel</Button>
            <Button variant="primary" onClick={install} disabled={busy}>{busy ? 'Copying…' : 'Copy to my recipes'}</Button>
          </>}
        >
          <div className="space-y-3 text-sm">
            <ErrorNotice error={error} />
            <p>{item.description}</p>
            <p className="text-muted">{triggerLabel(item.trigger)}{item.target && ' · ' + item.target}</p>
            {item.setup && <p className="font-medium">{item.setup}</p>}
            {item.inputs.length > 0 && <p>It asks for: {item.inputs.map((i) => i.label || i.key).join(', ')}.</p>}
            <ol className="space-y-2">
              {item.steps.map((step, i) => (
                <li key={step.id} className="border-l-2 border-accent pl-3">
                  <strong>{i + 1}. {step.name || stepMeta(step.type).label}</strong>
                  <p className="break-words text-muted">{summariseStep(step, item.steps, { inputs: item.inputs, recordType: item.attached_record_type })}</p>
                </li>
              ))}
            </ol>
            <p className="text-xs text-muted">
              Your copy starts switched off. {item.group === 'Original recipes' ? 'Put in your own contacts, addresses and budgets before you turn it on.' : 'Check who it contacts before you turn it on.'}
              {usesAI(item) && ' It uses AI, which can cost credits and reads the records it is linked to.'}
            </p>
          </div>
        </Modal>
      )}
    </>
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
