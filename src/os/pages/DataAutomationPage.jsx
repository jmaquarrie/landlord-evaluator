import { useEffect, useState } from 'react';
import { Button, Card, Heading, Select, Tabs, TextButton, TextInput, Toggle } from '../../components/ui.jsx';
import { ENROL_RECORD_BY_KEY, ENROL_RECORD_TYPES, ENROL_OPERATORS, enrolOperator } from '../../lib/recipeEnrolment.js';
import { fieldsFor, recordHref } from '../../lib/dataAutomation.js';
import { hashQuery } from '../../router.js';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { showToast } from '../toast.js';

const base = '/api/data-automation';
const names = {
  overview: 'Overview',
  quality: 'Quality and enrichment',
  formula: 'Calculated fields',
  score: 'Scoring rules',
  history: 'Changes',
};
const singular = { formula: 'calculation', score: 'score' };
const ruleWord = { ...singular, list: 'list' };
const options = (items) => items.map((r) => ({ value: r.key || r.id, label: r.label || r.name }));
const empty = [{ label: 'None', value: '' }];
const grid = 'grid gap-3 sm:grid-cols-2';
const line = 'flex flex-wrap items-center justify-between gap-3 border-b border-line py-3 last:border-0';
const url = (view, type, extra = {}) => '#/recipes/data?' + new URLSearchParams({ view, type, ...extra });
const date = (value) => new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const comparison = options(ENROL_OPERATORS.filter((o) => !o.changeOnly));
export const initial = (kind, type) => ({
  name: '',
  kind,
  record_type: type,
  spec: { conditions: [], exclusions: [], match: 'all', start: 9, end: 17, recipes: [], required: [] },
});

/** The form for a smart list, a calculated field or a score. Contacts › Smart lists uses it too. */
export function RuleEditor({ value, set, save, data, act, busy }) {
  const [prompt, setPrompt] = useState('');
  const [preview, setPreview] = useState(null);
  const { kind, record_type: type, spec } = value;
  const fields = fieldsFor(type, kind === 'list' ? data.rules : []);
  const choices = options(fields);
  const recipes = options(data.recipes.filter((r) => r.available));
  const patch = (update) => {
    setPreview(null);
    set({ ...value, spec: { ...spec, ...update } });
  };
  const pick = (key, label, opts) => (
    <Select label={label} options={[...empty, ...opts]} value={spec[key] || ''} onChange={(v) => patch({ [key]: v })} />
  );
  const conditions = (key) => {
    const items = spec[key] || [];
    const put = (i, change) => patch({ [key]: items.map((c, n) => (i === n ? { ...c, ...change } : c)) });
    return (
      <div className="space-y-2">
        {items.map((c, i) => (
          <div key={i} className="panel-inset grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4">
            <Select
              label={key === 'conditions' ? 'Field' : 'Exclude if'}
              value={c.field}
              options={choices}
              onChange={(field) => put(i, { field })}
            />
            <Select label="Comparison" value={c.op} options={comparison} onChange={(op) => put(i, { op })} />
            {enrolOperator(c.op)?.needsValue && (
              <TextInput label="Value" value={c.value} onChange={(v) => put(i, { value: v })} />
            )}
            {kind === 'score' && (
              <TextInput
                label="Weight"
                type="number"
                min="1"
                max="100"
                value={c.weight}
                onChange={(v) => put(i, { weight: Number(v) })}
              />
            )}
            <TextButton onClick={() => patch({ [key]: items.filter((_, n) => i !== n) })}>Remove</TextButton>
          </div>
        ))}
        <Button
         
          onClick={() => patch({ [key]: [...items, { field: choices[0].value, op: 'eq', value: '', weight: 1 }] })}
        >
          {key === 'conditions' ? 'Add condition' : 'Add exclusion'}
        </Button>
      </div>
    );
  };
  return (
    <Card title={(value.id ? 'Edit ' : 'New ') + ruleWord[kind]}>
      <div className="space-y-4">
        {kind === 'list' && (
          <div className="panel-inset space-y-2 p-3">
            <TextInput
              label="Describe a list"
              placeholder="Mortgages ending within 180 days below 4%"
              value={prompt}
              onChange={setPrompt}
            />
            <Button
             
              disabled={!prompt || busy}
              onClick={() =>
                act(async () => {
                  const draft = await api.post(base + '/draft', { type, prompt });
                  set({
                    ...draft,
                    id: value.id,
                    spec: { ...draft.spec, enter: spec.enter, leave: spec.leave, playbook: spec.playbook },
                  });
                  setPreview(null);
                })
              }
            >
              Draft with AI
            </Button>
            <p className="text-xs text-muted">
              Uses your recipe builder agent. Only the request and field names go to AI. Review before saving.
            </p>
          </div>
        )}
        <TextInput label="Name" value={value.name} onChange={(name) => set({ ...value, name })} />
        {!value.id && kind !== 'list' && (
          <Select
            label="Record type"
            value={type}
            options={options(ENROL_RECORD_TYPES)}
            onChange={(nextType) => set({ ...initial(kind, nextType), name: value.name })}
          />
        )}
        {kind === 'list' && (
          <Select
            label="Include records matching"
            value={spec.match}
            options={[
              { value: 'all', label: 'All conditions' },
              { value: 'any', label: 'Any condition' },
            ]}
            onChange={(match) => patch({ match })}
          />
        )}
        {kind === 'score' && (
          <p>
            Score out of 100 based on the weights of matching conditions. Unknown values are left out. Use these as
            indicators.
          </p>
        )}
        {['list', 'score'].includes(kind) && conditions('conditions')}
        {kind === 'list' && (
          <>
            {conditions('exclusions')}
            <div className={grid}>
              {pick('enter', 'Start on entering', recipes)}
              {pick('leave', 'Start on leaving', recipes)}
            </div>
            {spec.playbook &&
              pick(
                'playbook',
                'Start a playbook on entering',
                options(data.rules.filter((r) => r.kind === 'playbook' && r.record_type === type)),
              )}
            <p className="text-xs text-muted">
              Saving sets the starting membership. Only later changes trigger recipes. All outreach needs approval. Lists are
              checked every minute while recipes are running.
            </p>
            <Button disabled={busy} onClick={() => act(async () => setPreview(await api.post(base + '/preview', value)))}>
              Preview matches
            </Button>
            {(spec.playbook || spec.enter || spec.leave) && !preview && (
              <p>Preview the records before activating automatic starts.</p>
            )}
            {preview && (
              <div className="panel-inset p-3">
                <Heading>{preview.count} matches</Heading>
                {preview.sample.map((r) => (
                  <p key={r.id}>
                    {r.name} · {r.values.join(' · ')}
                  </p>
                ))}
              </div>
            )}
          </>
        )}
        {kind === 'formula' && (
          <div className={grid}>
            {pick('left', 'First value', choices)}
            {pick(
              'operator',
              'Operation',
              ['+', '-', '*', '/', '%'].map((value, i) => ({
                value,
                label: ['Add', 'Subtract', 'Multiply', 'Divide', 'Percentage of'][i],
              })),
            )}
            {pick('right', 'Second value', choices)}
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={() => set(null)}>Cancel</Button>
          <Button
            variant="primary"
            disabled={
              busy || !value.name.trim() || (kind === 'list' && (spec.playbook || spec.enter || spec.leave) && !preview)
            }
            onClick={() => save(value)}
          >
            Save {ruleWord[kind]}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function History({ rows, act, reload }) {
  return (
    <Card title="Recent changes">
      {!rows.length && <p>List changes and corrections will appear here.</p>}
      {rows.map((r) => (
        <div key={r.id} className={line}>
          <div>
            <a href={recordHref(r.record_type, { id: r.record_id })} className="text-ink underline decoration-edge underline-offset-2">
              {r.source}
            </a>
            <p className="text-xs text-muted">
              {date(r.changed_at)} · {r.detail.side || r.record_type} {r.detail.skipped}
            </p>
            {r.detail.patch &&
              Object.entries(r.detail.patch).map(([k, v]) => (
                <p key={k}>
                  {k.replaceAll('_', ' ').replace(/^\w/, (c) => c.toUpperCase())} · {r.detail.before[k] || 'Empty'} to {k.endsWith('_id') ? 'linked record' : String(v)}
                </p>
              ))}
          </div>
          {r.detail.runId && (
            <Button href={'#/recipes/runs/' + r.detail.runId}>
              Open run
            </Button>
          )}
          {r.detail.project && (
            <Button href={'#/project/' + r.detail.project}>
              Open project
            </Button>
          )}
          {r.undone_at
            ? 'Undone'
            : r.detail.patch && (
                <Button
                 
                  onClick={() =>
                    act(async () => {
                      await api.post(base + '/undo', { id: r.id });
                      await reload();
                    })
                  }
                >
                  Undo
                </Button>
              )}
        </div>
      ))}
    </Card>
  );
}

function Quality({ act, busy, reload, data }) {
  const job = data.rules.find((r) => r.id === 'quality');
  const [checks, setChecks] = useState(job?.spec || {});
  const choices = {
    format: 'Format UK phone numbers and postcodes',
    company: 'Link a contact to a single exact company name',
    postcode: 'Fill a missing postcode from a deal with the same address and owner',
    listing: 'Fill missing agent details from the original linked listing',
    mail: 'Link unassigned emails with one numbered street address in the subject',
  };
  const issues = useLoad(() => api.get(base + '/quality'), 'quality');
  const [limit, setLimit] = useState(40);
  const [selected, setSelected] = useState([]);
  if (issues.error) return <ErrorNotice error={issues.error} />;
  if (!issues.data) return <Loading />;
  const safe = issues.data.filter((i) => i.safe);
  const apply = (items) =>
    act(async () => {
      if (
        !(await confirmDialog({
          title: 'Apply ' + items.length + ' corrections?',
          message: 'These changes are recorded in Changes. You can undo each one until the field changes again.',
          confirmLabel: 'Apply changes',
        }))
      )
        return;
      await api.post(base + '/apply', { items });
      setSelected([]);
      await issues.reload();
      await reload();
    });
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button href="#/finance/transactions">Unexplained bank lines ({data.totals.unmatched})</Button>
      </div>
      <Card
        title="Automatic corrections"
        subtitle="Only the checks you select run every 15 minutes. No AI credits are used. The recipe pause switch stops them."
      >
        <details>
          <summary className="cursor-pointer text-brand">
            Choose checks ({Object.values(checks).filter(Boolean).length} on)
          </summary>
          <div className="my-3 space-y-2">
            {Object.entries(choices).map(([k, label]) => (
              <div key={k}><Toggle label={label} checked={Boolean(checks[k])} onChange={(v) => setChecks({ ...checks, [k]: v })} /></div>
            ))}
          </div>
          <p className="mb-2 text-xs text-muted">
            Review address matching before enabling it. A subject can mention a property in passing. Undoing a change stops
            that same suggestion being applied automatically again.
          </p>
          <Button
            disabled={busy}
            onClick={() =>
              act(async () => {
                await api.post(base + '/checks', checks);
                await reload();
                showToast('Automatic checks saved.', { tone: 'success' });
              })
            }
          >
            Save checks
          </Button>
        </details>
        {job?.checked_at && <p className="mt-2 text-xs text-muted">Last check · {date(job.checked_at)}</p>}
        {job?.last_error && <p className="text-rose-700">{job.last_error}</p>}
      </Card>
      <Card
        title={'Review suggestions · ' + issues.data.length}
        subtitle="Checks saved records and up to 250 recent unlinked emails. Shared email addresses need review. Both contact histories are retained."
      >
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || !safe.length} onClick={() => apply(safe.slice(0, 100))}>
            Fix formatting ({Math.min(100, safe.length)})
          </Button>
          <Button
            disabled={busy || !selected.length || selected.length > 100}
            variant="primary"
            onClick={() => apply(selected)}
          >
            Apply selected ({selected.length})
          </Button>
        </div>
        {issues.data.slice(0, limit).map((i, n) => (
          <div key={n} className={line}>
            <div className="min-w-0 break-words">
              <a className="text-ink underline decoration-edge underline-offset-2" href={recordHref(i.type, i)}>
                {i.label}
              </a>
              <p>{i.source}</p>
              {i.verified && <p className="text-xs text-muted">Source last seen · {date(i.verified)}</p>}
              {i.other && (
                <a className="text-ink underline decoration-edge underline-offset-2" href={recordHref('contact', { id: i.other })}>
                  Review other contact
                </a>
              )}
              {i.patch &&
                Object.entries(i.patch).map(([k, v]) => (
                  <p key={k} className="text-xs text-muted">
                    {k.replaceAll('_', ' ')} · {i.before[k] || 'Empty'} to {k.endsWith('_id') ? 'linked record' : String(v)}
                  </p>
                ))}
            </div>
            {i.canMerge && (
              <Button
               
                disabled={busy}
                onClick={() =>
                  act(async () => {
                    if (
                      !(await confirmDialog({
                        title: 'Merge contacts?',
                        message:
                          'Move links, notes and communication history to ' +
                          i.label +
                          ' and archive the other contact. Archive retention applies. This merge cannot be undone.',
                        confirmLabel: 'Merge contacts',
                        danger: true,
                      }))
                    )
                      return;
                    await api.post(base + '/merge', { id: i.id, other: i.other });
                    setSelected([]);
                    await issues.reload();
                    await reload();
                  })
                }
              >
                Merge contacts
              </Button>
            )}
            {i.patch && (
              <Toggle
                label="Apply"
                checked={selected.includes(i)}
                onChange={(v) => setSelected(v ? [...selected, i] : selected.filter((x) => x !== i))}
              />
            )}
          </div>
        ))}
        {limit < issues.data.length && <Button onClick={() => setLimit(limit + 40)}>Show more</Button>}
      </Card>
    </>
  );
}

function Centre() {
  const q = hashQuery(),
    view = Object.hasOwn(names, q.view) ? q.view : 'overview';
  const type = q.type === 'all' || !q.type ? 'all' : ENROL_RECORD_TYPES.some((t) => t.key === q.type) ? q.type : 'all';
  const load = useLoad(() => api.get(base), 'automation-centre');
  const [editor, set] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const act = async (fn) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const data = load.data;
  if (load.error) return <ErrorNotice error={load.error} />;
  if (!data) return <Loading />;
  const props = { act, busy, data, type, reload: load.reload };
  const rules = data.rules.filter((r) => r.kind === view && (type === 'all' || r.record_type === type));
  // Working hours, goals and playbooks are no longer set here. Any made before still apply, so they can be seen and removed.
  const earlier = data.rules.filter((r) => r.kind === 'guard');
  const save = (value) =>
    act(async () => {
      await api.post(base + '/rules', value);
      showToast('Saved.', { tone: 'success' });
      set(null);
      await load.reload();
    });
  const remove = (r) =>
    act(async () => {
      if (
        !(await confirmDialog({
          title: 'Remove ' + r.name + '?',
          message: 'Existing runs and projects will stay in place.',
          confirmLabel: 'Remove',
          danger: true,
        }))
      )
        return;
      await api.del(base + '/rules/' + r.id);
      await load.reload();
    });
  const go = (v, t) => {
    window.location.hash = url(v, t);
  };
  return (
    <div className="space-y-4 text-sm text-ink">
      <PageHeader
        title="Data automation"
        main={singular[view] && !editor && { label: `New ${singular[view]}`, onClick: () => set(initial(view, type === 'all' ? 'property' : type)) }}
      />
      <Tabs
        label="Data automation"
        active={view}
        onChange={(v) => { if (!editor) go(v, type); }}
        tabs={Object.entries(names).map(([id, label]) => ({ id, label }))}
      />
      {singular[view] && (
        <div className="flex flex-wrap items-end gap-3">
          <Select
            label="Record type"
            disabled={!!editor}
            options={[{ value: 'all', label: 'All record types' }, ...options(ENROL_RECORD_TYPES)]}
            value={type}
            onChange={(t) => go(view, t)}
          />
        </div>
      )}
      <ErrorNotice error={error} />
      {view === 'overview' && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
            {[
              [url('quality', type), names.quality, 'Review missing details and links'],
              ['#/lists', 'Smart lists', 'Under Contacts. React when records join or leave'],
              [url('formula', type), names.formula, 'Work out a figure from two others'],
              [url('score', type), names.score, 'Weigh up several fields as one score'],
            ].map(([href, title, body]) => (
              <a key={href} href={href} className="panel-inset p-3 hover:border-brand">
                <Heading as="h2">{title}</Heading>
                <p className="mt-1 text-muted">{body}</p>
              </a>
            ))}
          </div>
          {data.rules
            .filter((r) => r.last_error)
            .map((r) => (
              <p key={r.id} className="text-rose-700">
                {r.name} · {r.last_error}
              </p>
            ))}
          <div className="flex flex-wrap gap-2">
            <Button href={url('history', type)}>Data changes in 24 hours ({data.totals.changes})</Button>
          </div>
          {earlier.length > 0 && (
            <Card title="Working hours and goals set earlier" info="These still hold back or stop the recipes they were made for. New ones are set in each recipe instead.">
              {earlier.map((r) => (
                <div key={r.id} className={line}>
                  <Heading>{r.name}</Heading>
                  <TextButton onClick={() => remove(r)}>Remove</TextButton>
                </div>
              ))}
            </Card>
          )}
          <Card
            title="Recipe performance"
            subtitle="All live runs, excluding examples, one-shots and tests."
            actions={<Button href="#/recipes/new">New recipe</Button>}
          >
            {data.recipes.length === 0 && <p>No recipes yet.</p>}
            {data.recipes.map((r) => (
              <div key={r.id} className={line}>
                <a className="text-ink underline decoration-edge underline-offset-2" href={'#/recipes/' + r.id + '?tab=history'}>
                  {r.name}
                </a>
                <div>
                  {r.completed} of {r.runs} finished · {r.pending} need you ·{' '}
                  <a className="text-ink underline decoration-edge underline-offset-2" href={'#/recipes/' + r.id + '?tab=errors'}>
                    {r.failed} went wrong
                  </a>
                </div>
              </div>
            ))}
          </Card>
        </>
      )}
      {editor ? (
        <RuleEditor {...props} value={editor} set={set} save={save} />
      ) : (
        singular[view] && (
          <Card title={names[view]}>
            {!rules.length && <p>{type === 'all' ? 'No saved rules yet.' : 'No saved rules for this record type yet.'}</p>}
            {rules.map((r) => (
              <div key={r.id} className={line}>
                <div>
                  <Heading>{r.name}</Heading>
                  {type === 'all' && (
                    <p className="text-xs text-muted">{ENROL_RECORD_BY_KEY[r.record_type]?.label || r.record_type}</p>
                  )}
                  {r.last_error && <p className="text-rose-700">{r.last_error}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => set({ ...r, spec: { ...initial(view, type).spec, ...r.spec } })}>
                    Edit
                  </Button>
                  <TextButton onClick={() => remove(r)}>Remove</TextButton>
                </div>
              </div>
            ))}
          </Card>
        )
      )}
      {view === 'quality' && <Quality {...props} />}
      {view === 'history' && <History {...props} rows={data.history} />}
    </div>
  );
}
/** Smart lists moved to Contacts, and single records open on their own page (F-568, F-569). */
function movedTo({ view, list, record, type }) {
  if (record) return recordHref(type, { id: record });
  if (list) return '#/lists/' + encodeURIComponent(list);
  return view === 'list' ? '#/lists' : null;
}
export default function DataAutomationPage() {
  const { isOwner } = useSession();
  const to = movedTo(hashQuery());
  useEffect(() => { if (to) window.location.replace(to); }, [to]);
  if (to) return <Loading />;
  return (
    <RequireServer title="Data automation">
      {isOwner ? <Centre /> : <p>Only an owner can manage automations.</p>}
    </RequireServer>
  );
}
