import { useState } from 'react';
import { Button, Card, Heading, Select, TextButton, TextInput } from '../../components/ui.jsx';
import { ENROL_RECORD_TYPES, ENROL_OPERATORS, enrolOperator } from '../../lib/recipeEnrolment.js';
import { fieldsFor } from '../../lib/dataAutomation.js';
import { hashQuery } from '../../router.js';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ErrorNotice, Loading, RequireServer } from '../components.jsx';
import EnrolRecords from '../components/EnrolRecords.jsx';
import { showToast } from '../toast.js';

const base = '/api/data-automation';
const names = {
  overview: 'Overview',
  list: 'Smart lists',
  quality: 'Quality and enrichment',
  records: 'Records and scores',
  formula: 'Calculated fields',
  score: 'Scoring rules',
  playbook: 'Playbooks',
  guard: 'Workflow rules',
  history: 'Changes',
};
const singular = { list: 'list', formula: 'calculation', score: 'score', playbook: 'playbook', guard: 'workflow rule' };
const options = (items) => items.map((r) => ({ value: r.key || r.id, label: r.label || r.name }));
const empty = [{ label: 'None', value: '' }];
const grid = 'grid gap-3 sm:grid-cols-2';
const line = 'flex flex-wrap items-center justify-between gap-3 border-b border-line py-3 last:border-0';
const url = (view, type, extra = {}) => '#/recipes/data?' + new URLSearchParams({ view, type, ...extra });
const date = (value) => new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const link = (type, id) =>
  '#/' +
  ({ viewing: 'viewings', task: 'tasks', compliance: 'compliance', tenancy: 'tenancies' }[type] || type) +
  '/' +
  encodeURIComponent(id);
const comparison = options(ENROL_OPERATORS.filter((o) => !o.changeOnly));
const initial = (kind, type) => ({
  name: '',
  kind,
  record_type: type,
  spec: { conditions: [], exclusions: [], match: 'all', start: 9, end: 17, recipes: [], required: [] },
});
const check = (label, value, onChange) => (
  <label className="flex items-center gap-2 text-sm">
    <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
    {label}
  </label>
);

function RuleEditor({ value, set, save, data, act, busy }) {
  const [prompt, setPrompt] = useState('');
  const [preview, setPreview] = useState(null);
  const { kind, record_type: type, spec } = value;
  const fields = fieldsFor(type, kind === 'list' ? data.rules : []);
  const choices = options(fields);
  const recipes = options(data.recipes.filter((r) => r.available));
  const lists = options(data.rules.filter((r) => r.kind === 'list' && r.record_type === type));
  const patch = (update) => {
    setPreview(null);
    set({ ...value, spec: { ...spec, ...update } });
  };
  const pick = (key, label, opts) => (
    <Select label={label} options={[...empty, ...opts]} value={spec[key] || ''} onChange={(v) => patch({ [key]: v })} />
  );
  const many = (key, label, opts) => (
    <details className="panel-inset p-3">
      <summary className="cursor-pointer font-medium">
        {label} ({spec[key]?.length || 0})
      </summary>
      <div className={grid + ' mt-3'}>
        {opts.map((o) => (
          <div key={o.value}>
            {check(o.label, spec[key]?.includes(o.value), (v) =>
              patch({ [key]: v ? [...(spec[key] || []), o.value] : spec[key].filter((x) => x !== o.value) }),
            )}
          </div>
        ))}
      </div>
    </details>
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
          size="sm"
          onClick={() => patch({ [key]: [...items, { field: choices[0].value, op: 'eq', value: '', weight: 1 }] })}
        >
          {key === 'conditions' ? 'Add condition' : 'Add exclusion'}
        </Button>
      </div>
    );
  };
  return (
    <Card title={(value.id ? 'Edit ' : 'New ') + singular[kind]}>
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
              size="sm"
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
            {['deal', 'property'].includes(type) &&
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
        {kind === 'playbook' && (
          <>
            {pick(
              'template',
              'Project template',
              data.templates.map((t) => ({ value: t.id, label: t.name + ' · v' + t.version })),
            )}
            {many('recipes', 'Recipes to start', recipes)}
            {many('required', 'Fields required before starting', choices)}
            <p className="text-xs text-muted">
              Creates a linked project with the tasks and evidence requirements from this version. A missing recipe input
              stops the whole start.
            </p>
          </>
        )}
        {kind === 'guard' && (
          <>
            <div className={grid}>
              {pick('recipe', 'Apply to recipe', recipes)}
              {pick('waitFor', 'Wait until on list', lists)}
              {pick('goal', 'Stop when goal reached', lists)}
              {pick('suppress', 'Stop for suppressed records', lists)}
            </div>
            {check('Weekdays only, London time', spec.hours, (hours) => patch({ hours }))}
            {spec.hours && (
              <div className={grid}>
                {['start', 'end'].map((k) => (
                  <TextInput
                    key={k}
                    type="number"
                    min="0"
                    max="24"
                    label={k === 'start' ? 'First hour' : 'Stop before hour'}
                    value={spec[k]}
                    onChange={(v) => patch({ [k]: Number(v) })}
                  />
                ))}
              </div>
            )}
            <p className="text-xs text-muted">
              Checked before each pending step on linked records. Existing expiry dates still apply. Stopping a run leaves
              completed actions in place.
            </p>
          </>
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
            Save {singular[kind]}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function Records({ type, data, act, busy, record, list, book }) {
  const load = useLoad(() => api.get(base + '/records', { type, id: record }), type + record);
  const [search, setSearch] = useState('');
  const [enrol, setEnrol] = useState(null);
  const [limit, setLimit] = useState(50);
  const fields = fieldsFor(type, data.rules);
  const label = (key) => fields.find((f) => f.key === key)?.label || key;
  const rows = (load.data?.rows || []).filter(
    (r) => (!list || r.lists.includes(list)) && r.label.toLowerCase().includes(search.toLowerCase()),
  );
  const books = data.rules.filter((r) => r.kind === 'playbook' && r.record_type === type && (!book || book === r.id));
  const start = (b, r) =>
    act(async () => {
      if (
        !(await confirmDialog({
          title: 'Start ' + b.name + '?',
          message: 'Create a project for ' + r.label + ' and start ' + b.spec.recipes.length + ' linked recipes?',
          confirmLabel: 'Start playbook',
        }))
      )
        return;
      const result = await api.post(base + '/start', { id: b.id, record: r.id });
      window.location.hash = '/project/' + result.project;
    });
  if (load.error) return <ErrorNotice error={load.error} />;
  if (!load.data) return <Loading />;
  return (
    <>
      <Card
        title={
          record
            ? rows[0]?.label
            : (data.rules.find((r) => r.id === (list || book))?.name || 'Records') + ' · ' + rows.length
        }
      >
        {!record && (
          <div className={grid}>
            <TextInput label="Find a record" value={search} onChange={setSearch} />
            {list && rows.length > 0 && (
              <Button disabled={rows.length > 100} onClick={() => setEnrol(rows.map((r) => r.id))}>
                {rows.length > 100 ? 'Narrow to 100 to enrol' : 'Enrol these matches'}
              </Button>
            )}
          </div>
        )}
        {!rows.length && <p className="py-4 text-muted">No matching records.</p>}
        {rows.slice(0, limit).map((r) => (
          <div className="space-y-3 border-b border-line py-4 last:border-0" key={r.id}>
            {!record && (
              <div className={line}>
                <TextButton
                  onClick={() => {
                    window.location.hash = url('records', type, { record: r.id });
                  }}
                >
                  {r.label}
                </TextButton>
                <span className="text-xs text-muted">{r.lists.length} lists</span>
              </div>
            )}
            {record && (
              <>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setEnrol([r.id])}>
                    Attach recipe
                  </Button>
                  {r.lists.map((id) => (
                    <Button key={id} size="sm" href={url('records', type, { list: id })}>
                      {data.rules.find((l) => l.id === id)?.name}
                    </Button>
                  ))}
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {Object.entries(r.metrics).map(([key, v]) => (
                    <div className="panel-inset break-words p-3" key={key}>
                      <div className="text-xs text-muted">{label('metrics.' + key)}</div>
                      <div className="text-lg font-semibold tabular-nums">{v ?? 'Unknown'}</div>
                      {r.reasons[key] && (
                        <details className="text-xs">
                          <summary className="cursor-pointer text-brand">Why this score?</summary>
                          {r.reasons[key].map((why, i) => (
                            <p className="mt-1" key={i}>
                              {typeof why === 'string'
                                ? why
                                : label(why.field) +
                                  ' ' +
                                  enrolOperator(why.op)?.label +
                                  ' ' +
                                  (why.value ?? '') +
                                  ' · ' +
                                  (why.actual ?? 'Unknown') +
                                  ' · ' +
                                  (why.earned ?? 'Excluded') +
                                  ' / ' +
                                  why.weight}
                            </p>
                          ))}
                        </details>
                      )}
                      <code className="text-xs text-muted">{'{{metrics.' + key + '}}'}</code>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-muted">
                  Metrics use the latest saved data. Copy a tag into a recipe to use the value at the start of the run.
                </p>
              </>
            )}
            {(book || record) &&
              books.map((b) => (
                <Button key={b.id} size="sm" disabled={busy} onClick={() => start(b, r)}>
                  Start {b.name}
                </Button>
              ))}
          </div>
        ))}
        {limit < rows.length && <Button onClick={() => setLimit(limit + 50)}>Show more</Button>}
      </Card>
      {record && (
        <Card title="Recent runs">
          {load.data.runs.length === 0
            ? 'No live runs yet.'
            : load.data.runs.map((r) => (
                <div className={line} key={r.id}>
                  <a className="text-brand" href={'#/recipes/runs/' + r.id}>
                    {r.name}
                  </a>
                  <span>
                    {r.status} · {r.next_at ? 'Next ' + date(r.next_at) : date(r.started_at)}
                  </span>
                </div>
              ))}
        </Card>
      )}
      {record && <History rows={load.data.history} act={act} reload={load.reload} />}
      {enrol && <EnrolRecords recordType={type} recordIds={enrol} onClose={() => setEnrol(null)} onDone={load.reload} />}
    </>
  );
}

function History({ rows, act, reload }) {
  return (
    <Card title="Recent changes">
      {!rows.length && <p>List changes, playbooks and corrections will appear here.</p>}
      {rows.map((r) => (
        <div key={r.id} className={line}>
          <div>
            <a href={url('records', r.record_type, { record: r.record_id })} className="font-medium text-brand">
              {r.source}
            </a>
            <p className="text-xs text-muted">
              {date(r.changed_at)} · {r.detail.side || r.record_type} {r.detail.skipped}
            </p>
            {r.detail.patch &&
              Object.entries(r.detail.patch).map(([k, v]) => (
                <p key={k}>
                  {k} · {r.detail.before[k] || 'Empty'} to {String(v)}
                </p>
              ))}
          </div>
          {r.detail.runId && (
            <Button size="sm" href={'#/recipes/runs/' + r.detail.runId}>
              Open run
            </Button>
          )}
          {r.detail.project && (
            <Button size="sm" href={'#/project/' + r.detail.project}>
              Open project
            </Button>
          )}
          {r.undone_at
            ? 'Undone'
            : r.detail.patch && (
                <Button
                  size="sm"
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
        <Button href="#/recipes/data?view=records&type=compliance">Overdue compliance items ({data.totals.overdue})</Button>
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
              <div key={k}>{check(label, checks[k], (v) => setChecks({ ...checks, [k]: v }))}</div>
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
              <a className="font-medium text-brand" href={link(i.type, i.id)}>
                {i.label}
              </a>
              <p>{i.source}</p>
              {i.verified && <p className="text-xs text-muted">Source last seen · {date(i.verified)}</p>}
              {i.other && (
                <a className="text-brand" href={link('contact', i.other)}>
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
                size="sm"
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
            {i.patch &&
              check('Apply', selected.includes(i), (v) =>
                setSelected(v ? [...selected, i] : selected.filter((x) => x !== i)),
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
    view = q.record ? 'records' : Object.hasOwn(names, q.view) ? q.view : 'overview';
  const type = ENROL_RECORD_TYPES.some((t) => t.key === q.type) ? q.type : 'property';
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
  const rules = data.rules.filter((r) => r.kind === view && r.record_type === type);
  const save = (value) =>
    act(async () => {
      if (
        value.kind === 'list' &&
        (value.spec.enter || value.spec.leave || value.spec.playbook) &&
        !(await confirmDialog({
          title: 'Activate automatic starts?',
          message: 'Future changes can create projects or start recipes. Existing matches will stay as they are.',
          confirmLabel: 'Activate',
        }))
      )
        return;
      const result = await api.post(base + '/rules', value);
      showToast(view === 'list' ? 'List saved with ' + result.count + ' matches.' : 'Saved.', { tone: 'success' });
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
    window.location.hash = url(v, v === 'playbook' && !['property', 'deal'].includes(t) ? 'property' : t);
  };
  return (
    <div className="space-y-4 text-sm text-ink">
      <div className="flex flex-wrap items-end gap-3">
        <Select
          label="Data automation"
          disabled={!!editor}
          options={Object.entries(names).map(([value, label]) => ({ label, value }))}
          value={view}
          onChange={(v) => go(v, type)}
        />
        {(singular[view] || view === 'records') && (
          <Select
            label="Record type"
            disabled={!!editor}
            options={options(ENROL_RECORD_TYPES.filter((r) => view !== 'playbook' || ['property', 'deal'].includes(r.key)))}
            value={type}
            onChange={(t) => go(view, t)}
          />
        )}
        {singular[view] && !editor && (
          <Button variant="primary" onClick={() => set(initial(view, type))}>
            New {singular[view]}
          </Button>
        )}
      </div>
      <ErrorNotice error={error} />
      {view === 'playbook' && !editor && (
        <a className="inline-block text-brand" href="#/settings/templates">
          Edit project templates
        </a>
      )}
      {view === 'overview' && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {['list', 'quality', 'playbook', 'guard'].map((k, i) => (
              <a key={k} href={url(k, type)} className="panel-inset p-4 hover:border-brand">
                <Heading>{names[k]}</Heading>
                <p className="mt-1 text-muted">
                  {
                    [
                      'React when records join or leave a list',
                      'Review missing details and links',
                      'Start projects and recipes together',
                      'Set working hours, goals and exclusions',
                    ][i]
                  }
                </p>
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
            <Button href={url('records', type)}>Records and scores</Button>
            <Button href={url('formula', type)}>Calculated fields</Button>
            <Button href={url('score', type)}>Scoring rules</Button>
          </div>
          <Card
            title="Recipe performance"
            subtitle="All live runs, excluding examples, one-shots and tests."
            actions={<Button href="#/recipes/new">New recipe</Button>}
          >
            {data.recipes.length === 0 && <p>No recipes yet.</p>}
            {data.recipes.map((r) => (
              <div key={r.id} className={line}>
                <a className="text-brand" href={'#/recipes/' + r.id + '?tab=history'}>
                  {r.name}
                </a>
                <div>
                  {r.completed} of {r.runs} finished · {r.pending} awaiting approval ·{' '}
                  <a className="text-brand" href={'#/recipes/' + r.id + '?tab=errors'}>
                    {r.failed} expired or failed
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
            {!rules.length && <p>No saved rules for this record type yet.</p>}
            {rules.map((r) => (
              <div key={r.id} className={line}>
                <div>
                  <Heading>{r.name}</Heading>
                  {r.kind === 'list' && (
                    <p className="text-muted">
                      {r.count} at last check · {date(r.checked_at)}
                    </p>
                  )}
                  {r.last_error && <p className="text-rose-700">{r.last_error}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {r.kind === 'list' && (
                    <Button size="sm" href={url('records', type, { list: r.id })}>
                      View matches
                    </Button>
                  )}
                  {r.kind === 'playbook' && (
                    <Button size="sm" href={url('records', type, { book: r.id })}>
                      Choose record
                    </Button>
                  )}
                  <Button size="sm" onClick={() => set({ ...r, spec: { ...initial(view, type).spec, ...r.spec } })}>
                    Edit
                  </Button>
                  <TextButton onClick={() => remove(r)}>Remove</TextButton>
                </div>
              </div>
            ))}
          </Card>
        )
      )}
      {view === 'records' && <Records {...props} record={q.record} list={q.list} book={q.book} />}
      {view === 'quality' && <Quality {...props} />}
      {view === 'history' && <History {...props} rows={data.history} />}
    </div>
  );
}
export default function DataAutomationPage() {
  const { isOwner } = useSession();
  return (
    <RequireServer title="Data automation">
      {isOwner ? <Centre /> : <p>Only an owner can manage automations.</p>}
    </RequireServer>
  );
}
