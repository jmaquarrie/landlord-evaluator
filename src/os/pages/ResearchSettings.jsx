import { useState } from 'react';
import { Button, Card, Notice, Select, Tag, TextInput, Toggle, cx } from '../../components/ui.jsx';
import { EPC_BANDS, PROPERTY_TYPES } from '../../lib/defaults.js';
import { filters, filterName, propertyKind, summariseRules } from '../../lib/research.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { intervalParts, intervalText, intervalUnits, siteName, useResearch, whenResearch } from '../research.js';
import { useSession } from '../session.jsx';

const link = 'font-medium text-teal underline';
const changeChoice = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
const unique = (values) => [...new Set(values.filter(Boolean))];
const capitalise = (s) => s[0].toUpperCase() + s.slice(1);

function Choices({ values, options, set, label = (x) => x }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={values.includes(v)}
          onClick={() => set(changeChoice(values, v))}
          className={cx(
            'max-w-full break-all rounded-md border px-3 py-1.5 text-sm transition',
            values.includes(v)
              ? 'border-teal bg-teal-soft font-medium text-teal'
              : 'border-line bg-white hover:border-teal',
          )}
        >
          {values.includes(v) && <span aria-hidden="true">✓ </span>}
          {label(v)}
        </button>
      ))}
    </div>
  );
}

function Rule({ field, rule, change, types }) {
  const { key, label, unit, choices } = field;
  const [extra, setExtra] = useState('');
  const add = () => {
    const value = propertyKind(extra);
    if (value) {
      change({ values: unique([...rule.values, value]) });
      setExtra('');
    }
  };
  const radius = key === 'distance';
  const valueLabel = unit ? ' (' + unit + ')' : '';
  return (
    <fieldset className="min-w-0 border-b border-line py-4 last:border-0">
      <legend className="sr-only">{label}</legend>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold">{label}</span>
        <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
          <input
            type="checkbox"
            className="h-4 w-4 accent-teal"
            checked={!!rule.allowMissing}
            aria-label={'Ignore if not found · ' + label}
            onChange={(e) => change({ allowMissing: e.target.checked })}
          />
          Ignore if not found
        </label>
      </div>
      {choices ? (
        <>
          <Choices
            values={rule.values}
            options={key === 'epc' ? EPC_BANDS : unique([...types, ...rule.values])}
            label={capitalise}
            set={(values) => change({ values })}
          />
          {key === 'propertyType' && (
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <TextInput
                label="Other property type"
                value={extra}
                maxLength={60}
                onChange={setExtra}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    add();
                  }
                }}
              />
              <Button onClick={add} disabled={!propertyKind(extra)}>
                Add type
              </Button>
            </div>
          )}
        </>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {!radius && (
            <TextInput
              type="number"
              min="0"
              step="1"
              placeholder="Any"
              label={'Min ' + label.toLowerCase() + valueLabel}
              value={rule.min ?? ''}
              onChange={(min) => change({ min })}
            />
          )}
          <TextInput
            type="number"
            min={radius ? '0.01' : '0'}
            step={radius ? 'any' : '1'}
            placeholder={radius ? 'Miles' : 'Any'}
            required={radius}
            label={radius ? 'Radius (miles)' : 'Max ' + label.toLowerCase() + valueLabel}
            value={rule.max ?? ''}
            onChange={(max) => change({ max })}
          />
        </div>
      )}
      {radius && (
        <p className="mt-2 text-xs text-muted">
          Uses straight-line miles between postcode centres, or a distance reported from this postcode. Allowing missing
          distances can include homes outside the radius.
        </p>
      )}
    </fieldset>
  );
}

const normalizeExcluded = (raw) =>
  String(raw || '')
    .split(/[\s,;]+/)
    .map((s) => s.toUpperCase().replace(/[^A-Z0-9]/g, ''))
    .filter((s) => s.length >= 2);

function blank(defaults) {
  return {
    name: '',
    postcode: '',
    agent: '',
    websites: [],
    excludedPostcodes: [],
    timeoutMinutes: defaults.timeoutMinutes ?? 3,
    intervalMinutes: defaults.intervalMinutes,
    resultsPerSite: defaults.resultsPerSite,
    rules: Object.fromEntries(
      filters.map((f) => [
        f.key,
        {
          allowMissing: false,
          ...(f.choices ? { values: [] } : f.key === 'distance' ? { max: defaults.radiusMiles } : {}),
        },
      ]),
    ),
  };
}
function localTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function SearchForm({ initial, defaults, onClose, onSaved }) {
  const [config, setConfig] = useState(initial.config || blank(defaults));
  const [enabled, setEnabled] = useState(!!initial.enabled);
  const [start, setStart] = useState(localTime(initial.next_run_at));
  const [interval, setIntervalParts] = useState(() => intervalParts(config.intervalMinutes));
  const [extra, setExtra] = useState('');
  const [excludedInput, setExcludedInput] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const agents = useLoad(() => api.get('/api/hermes/agents'), 'research-agents');
  const list = agents.data?.agents || [];
  const options = list.map((a) => ({ value: a.id, label: a.name ? a.icon+' '+a.name+' · '+a.model : a.connectionLabel + ' · ' + a.model }));
  if (config.agent && !list.some((a) => a.id === config.agent))
    options.unshift({ value: config.agent, label: config.agent + ' (saved)' });
  const update = (diff) => setConfig((c) => ({ ...c, ...diff }));
  const updateRule = (key, patch) => update({ rules: { ...config.rules, [key]: { ...config.rules[key], ...patch } } });
  const addSite = () => {
    if (extra.trim()) {
      update({ websites: unique([...config.websites, extra.trim()]) });
      setExtra('');
    }
  };
  const addExcluded = () => {
    const tokens = normalizeExcluded(excludedInput);
    if (tokens.length) {
      update({ excludedPostcodes: unique([...(config.excludedPostcodes || []), ...tokens]) });
      setExcludedInput('');
    }
  };
  const save = async (e) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const multiplier = intervalUnits.find(([k]) => k === interval.unit)[1];
      const body = {
        enabled,
        version: initial.version,
        config: {
          ...config,
          intervalMinutes: Number(interval.count) * multiplier,
          websites: unique([...config.websites, extra.trim()]),
          excludedPostcodes: unique([...(config.excludedPostcodes || []), ...normalizeExcluded(excludedInput)]),
        },
      };
      if (enabled && start !== localTime(initial.next_run_at))
        body.nextRunAt = start ? new Date(start).toISOString() : new Date().toISOString();
      const saved = initial.id
        ? await api.patch('/api/research/searches/' + initial.id, body)
        : await api.post('/api/research/searches', body);
      onSaved(saved);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={save} className="space-y-4">
      <Card
        title={initial.id ? 'Edit postcode search' : 'New postcode search'}
        subtitle="Each search has its own websites, filters, agent and schedule."
        actions={
          <Button size="sm" onClick={onClose}>
            Cancel
          </Button>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput
            label="Search name"
            maxLength={120}
            required
            value={config.name}
            onChange={(name) => update({ name })}
            placeholder="Coastal bungalows"
          />
          <TextInput
            label="Centre postcode"
            required
            maxLength={10}
            value={config.postcode}
            onChange={(v) => update({ postcode: v.toUpperCase() })}
            placeholder="Full UK postcode"
          />
        </div>
        <Rule field={filters[0]} rule={config.rules.distance} change={(p) => updateRule('distance', p)} />
        <div className="mt-4 space-y-2 border-b border-line pb-4">
          <div className="flex flex-wrap items-end gap-2">
            <TextInput
              className="min-w-0 flex-1"
              label="Exclude postcodes"
              value={excludedInput}
              placeholder="FY69, BB1 (comma or space separated prefixes)"
              maxLength={200}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addExcluded();
                }
              }}
              onChange={setExcludedInput}
            />
            <Button onClick={addExcluded} disabled={!normalizeExcluded(excludedInput).length}>
              Add prefix
            </Button>
          </div>
          {(config.excludedPostcodes || []).length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(config.excludedPostcodes || []).map((prefix) => (
                <span key={prefix} className="inline-flex items-center gap-1 rounded-md border border-line bg-paper px-2 py-0.5 font-medium text-ink">
                  {prefix}
                  <button
                    type="button"
                    aria-label={`Remove excluded postcode ${prefix}`}
                    onClick={() => update({ excludedPostcodes: config.excludedPostcodes.filter((p) => p !== prefix) })}
                    className="ml-0.5 text-muted hover:text-rose-700"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          {Array.isArray(defaults?.blacklistedPostcodes) && defaults.blacklistedPostcodes.length > 0 && (
            <div className="rounded-md bg-paper p-2.5 text-xs">
              <div className="mb-1 font-medium text-muted">
                Global blacklisted postcodes (always excluded across all searches):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {defaults.blacklistedPostcodes.map((p) => (
                  <Tag key={p} tone="neutral" title="Always excluded (global Deal inbox blacklist)">
                    {p}
                  </Tag>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="mt-3 space-y-3">
          <h3 className="text-sm font-semibold">Websites to search</h3>
          <p className="text-xs text-muted">
            Choose public sites that allow this use, or add an agent’s public search page. Avoid private links and
            sign-in details.
          </p>
          <Choices
            values={config.websites}
            options={unique([...(defaults.websites || []), ...config.websites])}
            label={(v) => v.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '')}
            set={(websites) => update({ websites })}
          />
          <div className="flex flex-wrap items-end gap-2">
            <TextInput
              className="min-w-0 flex-1"
              label="Website or search URL"
              value={extra}
              placeholder="https://…"
              maxLength={1500}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addSite();
                }
              }}
              onChange={setExtra}
            />
            <Button onClick={addSite} disabled={!extra.trim()}>
              Add website
            </Button>
          </div>
        </div>
      </Card>
      <Card
        title="Property criteria"
        subtitle="Leave a filter blank to accept any value. Set both limits to the same number for an exact match."
      >
        <p className="text-xs text-muted">
          For each active filter, tick “Ignore if not found” to include listings missing that detail. Known values must
          still match.
        </p>
        {filters.slice(1).map((f) => (
          <Rule
            key={f.key}
            field={f}
            rule={config.rules[f.key]}
            change={(p) => updateRule(f.key, p)}
            types={[...PROPERTY_TYPES.map((t) => t.value), ...(defaults.additionalTypes || [])]}
          />
        ))}
      </Card>
      <Card
        title="Agent and schedule"
        subtitle="Choose a web-enabled Hermes profile for this search. Your chat agent stays unchanged."
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-2">
            <Select
              className="min-w-0 flex-1"
              label="Hermes research agent"
              value={config.agent}
              onChange={(agent) => update({ agent })}
              options={[{ value: '', label: agents.loading ? 'Finding agents…' : 'Choose an agent' }, ...options]}
            />
            <Button disabled={agents.loading} onClick={agents.reload}>
              Refresh agents
            </Button>
          </div>
          <a className={link+' text-sm'} href="#/workshop" target="_blank" rel="noreferrer">Create an agent in Agent Workshop ↗</a>
          <ErrorNotice error={agents.error} />
          {agents.data?.errors?.map((e) => (
            <Notice key={e.connection} tone="warning">
              {e.label} · {e.error}
            </Notice>
          ))}
          {!list.length && !agents.loading && (
            <p className="text-sm">
              No agents found.{' '}
              <a className={link} href="#/settings/hermes">
                Connect Hermes
              </a>
            </p>
          )}
          <p className="text-xs text-muted">
            Use a dedicated profile with read-only web tools. It receives the postcode, filters and a selected site on
            each call. Provider charges may apply.{' '}
            <a className={link} href="#/settings/assistant">
              AI spending
            </a>
          </p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <TextInput
              label="Repeat every"
              type="number"
              required
              min={1}
              step={1}
              value={interval.count}
              onChange={(count) => setIntervalParts({ ...interval, count })}
            />
            <Select
              label="Unit"
              value={interval.unit}
              options={intervalUnits.map(([k]) => ({ value: k, label: capitalise(k) + 's' }))}
              onChange={(unit) => setIntervalParts({ ...interval, unit })}
            />
            <TextInput
              className="col-span-2 md:col-span-1"
              label="Results per website"
              required
              type="number"
              min={1}
              max={50}
              value={config.resultsPerSite}
              onChange={(resultsPerSite) => update({ resultsPerSite })}
            />
          </div>
          <TextInput
            type="number"
            required
            min={1}
            max={30}
            step={1}
            label="Minutes per website"
            value={config.timeoutMinutes ?? 3}
            hint="Default is 3 minutes (180 seconds) per website, adjustable from 1 to 30 minutes. For a slow portal, try 3–5 results and paste the public search results URL."
            onChange={(timeoutMinutes) => update({ timeoutMinutes })}
          />
          <Toggle
            label="Run automatically"
            checked={enabled}
            onChange={setEnabled}
            hint="When off, run the search manually. Scheduled searches require the NectarOS server to be running."
          />
          {enabled && (
            <TextInput
              type="datetime-local"
              label="Next run (local time)"
              value={start}
              onChange={setStart}
              hint="Leave blank to start on the next check. Repeats use elapsed time, at least 15 minutes apart."
            />
          )}
          {initial.running_id && (
            <Notice tone="warning">
              Saving stops the current run. A request already sent to Hermes may still be billed.
            </Notice>
          )}
        </div>
      </Card>
      <ErrorNotice error={error} />
      <div className="sticky bottom-2 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-white p-3 shadow-sm">
        <Button type="submit" variant="primary" disabled={saving}>
          {saving ? 'Saving…' : 'Save search'}
        </Button>
        <Button onClick={onClose}>Cancel</Button>
        <span className="hidden text-xs text-muted sm:inline">
          {enabled ? 'Scheduled' : 'Manual only'} · {config.websites.length + (extra.trim() ? 1 : 0)} websites
        </span>
      </div>
    </form>
  );
}

function RunReport({ run }) {
  const { report: r } = run;
  const reasonLabel = (k) => {
    const base = k.split(':').at(-1);
    const label = base === 'excludedPostcode' ? 'Excluded postcode' : filterName(base);
    return (k.startsWith('missing:') ? 'Missing ' : '') + label;
  };
  return (
    <div className="mt-2 space-y-2 border-t border-line py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Tag
          tone={
            run.status === 'failed'
              ? 'danger'
              : run.status === 'partial'
                ? 'warning'
                : run.status === 'complete'
                  ? 'success'
                  : 'neutral'
          }
        >
          {capitalise(run.status)}
        </Tag>
        <span>
          {whenResearch(run.started_at)} · {run.trigger_type} · v{run.version}
        </span>
      </div>
      {r.transport && (
        <p className="text-muted">
          {r.transport} · {r.timeoutMinutes} min limit per site
        </p>
      )}
      {r.error && <p className="font-medium text-rose-700">{r.error}</p>}
      {r.sites?.map((site) => (
        <div key={site.site} className="rounded-md bg-paper p-2">
          <span className="font-semibold">{siteName(site.site)}</span>
          {site.seconds != null && <span className="ml-2 text-muted">{site.seconds}s</span>}
          {site.startedAt && site.seconds == null && run.status === 'running' ? (
            <p>Checking listings…</p>
          ) : site.error ? (
            <>
              <p className="text-rose-700">{site.error}</p>
              {site.diagnostic && (
                <p className="mt-0.5 text-[11px] text-muted">
                  Diagnostic:{' '}
                  {[
                    site.diagnostic.phase && `step=${site.diagnostic.phase}`,
                    site.diagnostic.httpStatus && `http=${site.diagnostic.httpStatus}`,
                    site.diagnostic.status && `status=${site.diagnostic.status}`,
                    site.diagnostic.code && `code=${site.diagnostic.code}`,
                    site.diagnostic.errorName && `type=${site.diagnostic.errorName}`,
                    site.diagnostic.detail && site.diagnostic.detail !== site.error && site.diagnostic.detail,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
            </>
          ) : (
            <p>
              {site.checked} returned · {site.added} new · {site.filtered} filtered out ·{' '}
              {site.repeated + site.inPipeline + site.reviewed} seen before
            </p>
          )}
          {site.unlocated > 0 && <p>{site.unlocated} postcode lookups failed</p>}
          {site.invalid > 0 && <p>{site.invalid} incomplete or off-site listings skipped</p>}
          {Object.keys(site.reasons).length > 0 && (
            <p className="text-muted">
              {Object.entries(site.reasons)
                .map(([k, n]) => reasonLabel(k) + ' · ' + n)
                .join(' / ')}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

function SearchCard({ job, edit, reload }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const { config: c, enabled, runs } = job;
  const last = runs[0];
  const act = async (change) => {
    setError(null);
    setBusy(true);
    const url = '/api/research/searches/' + job.id;
    try {
      if (change === 'run' || change === 'retry')
        await api.post(url + '/run', change === 'retry' ? { retryRun: last.id } : {});
      else await api.patch(url, { version: job.version, ...change });
      await reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const failedSites = last?.report?.sites?.filter((s) => s.error) || [];
  return (
    <Card
      className="min-w-0 break-words"
      title={c.name}
      subtitle={c.postcode + ' · ' + c.rules.distance.max + ' miles · ' + c.websites.map(siteName).join(', ')}
      actions={
        <Tag tone={job.running_id ? 'accent' : enabled ? 'success' : 'neutral'}>
          {job.running_id ? 'Running' : job.archived ? 'Archived' : enabled ? 'Scheduled' : 'Paused'}
        </Tag>
      }
    >
      <div className="flex flex-wrap gap-1.5">
        {summariseRules(c.rules)
          .slice(1)
          .map((text) => (
            <Tag key={text}>{text}</Tag>
          ))}
        {c.excludedPostcodes?.length > 0 && <Tag>Excludes: {c.excludedPostcodes.join(', ')}</Tag>}
      </div>
      <p className="mt-3 text-sm">
        {job.agent_name || c.agent.split('::').slice(1).join('::')} · {intervalText(c.intervalMinutes)}
        {enabled && ' · Next ' + whenResearch(job.next_run_at)}
      </p>
      {job.running_id && last?.report.sites?.length > 0 && (
        <div role="status" className="mt-3 text-sm">
          <progress
            className="mr-2 accent-teal"
            value={last.report.sites.filter((s) => s.seconds != null).length}
            max={last.report.total}
          />
          Site {last.report.sites.length} of {last.report.total} · {siteName(last.report.sites.at(-1).site)} ·{' '}
          {last.report.transport}
        </div>
      )}
      {last && (
        <details className="my-2 text-sm">
          <summary className="cursor-pointer text-teal">
            Latest run · {whenResearch(last.started_at)} · {last.status}
            {last.report.added != null && ' · ' + last.report.added + ' new'}
          </summary>
          {runs.map((run) => (
            <RunReport key={run.id} run={run} />
          ))}
        </details>
      )}
      {(last?.status === 'failed' || last?.status === 'partial') && (
        <Notice tone={last.status === 'failed' ? 'danger' : 'warning'}>
          <div>
            {last.report.error ||
              failedSites.map((s) => `${siteName(s.site)}: ${s.error}`).join(' · ') ||
              'Some listings could not be checked.'}
          </div>
          {failedSites[0]?.diagnostic?.phase && (
            <div className="mt-1 text-xs opacity-80">
              Step: {failedSites[0].diagnostic.phase}
              {failedSites[0].diagnostic.code ? ` (${failedSites[0].diagnostic.code})` : ''} · Open Latest run above for
              full diagnostics.
            </div>
          )}
        </Notice>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {job.archived ? (
          <Button disabled={busy} onClick={() => act({ archived: false })}>
            Restore paused
          </Button>
        ) : (
          <>
            <Button variant="primary" disabled={busy || !!job.running_id} onClick={() => act('run')}>
              {job.running_id ? 'Running…' : 'Run now'}
            </Button>
            {!job.running_id &&
              last?.version === job.version &&
              ['failed', 'partial'].includes(last.status) &&
              last.report.sites?.some((s) => s.error) && (
                <Button disabled={busy} onClick={() => act('retry')}>
                  Retry failed sites
                </Button>
              )}
            <Button disabled={busy} onClick={() => edit(job)}>
              Edit
            </Button>
            <Button disabled={busy} onClick={() => edit({ config: { ...c, name: c.name + ' copy', postcode: '' } })}>
              Duplicate
            </Button>
            <Button disabled={busy} onClick={() => act({ enabled: job.running_id ? false : !enabled })}>
              {job.running_id ? (enabled ? 'Stop and pause' : 'Stop run') : enabled ? 'Pause' : 'Enable schedule'}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => act({ archived: true })}>
              Archive
            </Button>
          </>
        )}
        <a href={'#/deal-inbox?search=' + job.id} className={cx(link, 'text-sm')}>
          View matches →
        </a>
      </div>
      <ErrorNotice error={error} />
    </Card>
  );
}

export default function ResearchSettings() {
  const session = useSession();
  const [editing, setEditing] = useState(null);
  const [message, setMessage] = useState('');
  const searches = useResearch(session.isOwner && !editing);
  const edit = (initial) => {
    setEditing({ initial, defaults: searches.data.defaults });
    setMessage('');
    window.scrollTo(0, 0);
  };
  if (!session.isOwner) return <Notice>Only the owner can manage deal research.</Notice>;
  if (editing)
    return (
      <SearchForm
        {...editing}
        onClose={() => {
          setEditing(null);
          window.scrollTo(0, 0);
        }}
        onSaved={(job) => {
          setEditing(null);
          setMessage(job.config.name + (job.enabled ? ' is scheduled.' : ' saved. Run it when ready.'));
          window.scrollTo(0, 0);
        }}
      />
    );
  if (searches.loading && !searches.data) return <Loading />;
  if (searches.error) return <ErrorNotice error={searches.error} onRetry={searches.reload} />;
  const { jobs, newCount } = searches.data;
  const archived = jobs.filter((j) => j.archived);
  const card = (j) => <SearchCard key={j.id} job={j} edit={edit} reload={searches.reload} />;
  return (
    <>
      <Card
        title="Deal research"
        subtitle="Search by postcode. New listings stay in your inbox until you choose to create a deal."
        actions={
          <Button variant="primary" onClick={() => edit({})}>
            + New search
          </Button>
        }
      >
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <a className={link} href="#/deal-inbox">
            Deal inbox · {newCount} new →
          </a>
          <span className="text-muted">{jobs.filter((j) => j.enabled).length} scheduled</span>
          <a className={link} href="#/settings/hermes">
            Hermes connections
          </a>
        </div>
      </Card>
      {searches.data.schedulerEnabled === false && (
        <Notice tone="warning">
          Automatic searches are off on this server. You can still use Run now. Check DEAL_RESEARCH_WORKER in the server
          settings.
        </Notice>
      )}
      {message && <Notice tone="success">{message}</Notice>}
      {jobs.filter((j) => !j.archived).map(card)}
      {archived.length > 0 && (
        <details className="space-y-3">
          <summary className="cursor-pointer text-sm text-muted">Archived searches ({archived.length})</summary>
          {archived.map(card)}
        </details>
      )}
    </>
  );
}
