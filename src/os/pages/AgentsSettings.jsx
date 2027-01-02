// Automations > Agents: named agents built on your Hermes profiles, used by Chat, research and recipes.
import MaestroPortrait from '../components/MaestroPortrait.jsx';
import { useState } from 'react';
import { Button, Card, Notice, Select, TextInput, Tag, cx, Heading, TextBox, Glyph, TextButton, RefreshButton } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { PageHeader, ErrorNotice, Loading, TableHeader } from '../components.jsx';

const keyOf = (row) => 'workshop::' + row.id;
const unique = (choices) => [...new Map(choices.map((v) => [v.value, v])).values()];
const destinations = { hermes: 'Hermes', n8n: 'n8n' };
export function Pip({ agent }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base font-semibold text-white"
      style={{ backgroundColor: agent?.colour || '#11665e' }}
    >
      {agent?.icon || '✦'}
    </span>
  );
}

function Editor({ initial, inventory: { options, styles }, close, done }) {
  const [error, fail] = useState(null);
  const [busy, setBusy] = useState(false);
  const [draft, set] = useState(() =>
    initial.id
      ? initial
      : {
          name: '',
          context: '',
          colour: styles.colours[0],
          icon: styles.icons[0],
          connection: options[0]?.connection,
          provider: null,
          model: options[0]?.model,
        },
  );
  const update = (diff) => set((d) => ({ ...d, ...diff }));
  const connections = unique(options.map((o) => ({ value: o.connection, label: o.connectionLabel })));
  const available = options.filter((o) => o.connection === draft.connection);
  const providers = unique(
    available.map((o) => ({ value: o.provider || '', label: o.providerLabel || o.provider || 'Profile default' })),
  );
  const models = unique(
    available
      .filter((o) => (o.provider || null) === (draft.provider || null))
      .map((o) => ({ value: o.model, label: o.model })),
  );
  const valid = models.some((o) => o.value === draft.model);
  const save = async (e) => {
    e.preventDefault();
    fail(null);
    setBusy(true);
    try {
      const { revision, name, context, icon, colour, connection, provider, model } = draft;
      const body = { revision, name, context, icon, colour, connection, provider, model };
      const row = initial.id
        ? await api.patch('/api/hermes/workshop/' + initial.id, body)
        : await api.post('/api/hermes/workshop', body);
      done(row.name + ' is available in Chat and Research.');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save}>
      <Card
        title={initial.id ? 'Edit agent' : 'New agent'}
        actions={
          <Button onClick={close}>
            Cancel
          </Button>
        }
      >
        <div className="space-y-3 sm:space-y-4">
          <div className="flex items-end gap-3">
            <Pip agent={draft} />
            <TextInput
              className="min-w-0 flex-1"
              label="Agent name"
              required
              maxLength={60}
              value={draft.name}
              placeholder="Deal scout"
              onChange={(name) => update({ name })}
            />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <fieldset>
              <legend className="mb-1 text-sm font-medium">Pip icon</legend>
              <div className="flex flex-wrap gap-1">
                {styles.icons.map((icon) => (
                  <button
                    key={icon}
                    type="button"
                    aria-pressed={draft.icon === icon}
                    aria-label={'Icon ' + icon}
                    className={cx('h-9 w-9 rounded-lg text-base', draft.icon === icon ? 'bg-solid text-white' : 'bg-paper')}
                    onClick={() => update({ icon })}
                  >
                    {icon}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="mb-1 text-sm font-medium">Colour</legend>
              <div className="flex flex-wrap gap-2">
                {styles.colours.map((colour) => (
                  <button
                    key={colour}
                    type="button"
                    aria-pressed={draft.colour === colour}
                    aria-label={'Colour ' + colour}
                    onClick={() => update({ colour })}
                    style={{ backgroundColor: colour }}
                    className="h-9 w-9 rounded-full text-white"
                  >
                    {draft.colour === colour && <Glyph name="check" />}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Select
              label="Hermes connection"
              options={connections}
              value={draft.connection}
              onChange={(connection) =>
                update({ connection, provider: null, model: options.find((o) => o.connection === connection)?.model })
              }
            />
            <Select
              label="AI provider"
              options={providers}
              value={draft.provider || ''}
              onChange={(v) =>
                update({ provider: v || null, model: available.find((o) => (o.provider || '') === v)?.model })
              }
            />
            <Select
              label="Model"
              options={valid ? models : [{ value: draft.model, label: 'Unavailable · ' + draft.model }, ...models]}
              value={draft.model}
              onChange={(model) => update({ model })}
            />
          </div>
          {providers.length < 2 && (
            <Notice>
              This connection lists its profile only. For a different model, connect another profile or enable model
              discovery in Hermes.
            </Notice>
          )}
          <label className="block text-sm font-medium">
            Context and instructions
            <TextBox
              className="mt-1 block w-full"
              required
              rows={5}
              maxLength={6000}
              value={draft.context}
              placeholder="Find homes that match the current buy box. Cite each listing, flag missing evidence and suggest the next check."
              onChange={(e) => update({ context: e.target.value })}
            />
          </label>
          <p className="text-xs text-muted">
            Keep passwords and private records out of these instructions. The selected Hermes connection controls tools
            and permissions. Use a read-only web profile for deal research.
          </p>
          <ErrorNotice error={error} />
          <Button disabled={busy || !valid} variant="primary" type="submit">
            {busy ? 'Saving…' : 'Save agent'}
          </Button>
        </div>
      </Card>
    </form>
  );
}

function Destination({ target, row, onSync, busy }) {
  const info = row.sync[target];
  const current = info?.revision === row.revision;
  const pending = current && ['pending', 'approved'].includes(info.status);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2 text-xs">
      <span className="font-medium">
        {destinations[target]} ·{' '}
        {!info
          ? 'Not synced'
          : !current
            ? 'Changes to sync'
            : info.status === 'done' && info.syncedAt
              ? 'Synced ' + new Date(info.syncedAt).toLocaleString('en-GB')
              : info.status}
      </span>
      {pending ? (
        <a className="text-ink underline decoration-edge underline-offset-2" href={'#/?approval=' + info.approvalId}>
          Review on Today
        </a>
      ) : (
        <Button onClick={() => onSync(target)} disabled={busy}>
          Sync to {destinations[target]}
        </Button>
      )}
      {current && info.error && <span className="text-rose-700">{info.error}</span>}
    </div>
  );
}

export default function AgentsSettings() {
  const data = useLoad(async () => {
    const [all, cfg] = await Promise.all([api.get('/api/hermes/workshop'), api.get('/api/hermes/config')]);
    return { ...all, selected: cfg.agent };
  }, 'workshop');
  const [editing, edit] = useState(null);
  const [msg, tell] = useState('');
  const [error, fail] = useState(null);
  const [busy, set] = useState(false);
  const [archived, toggle] = useState(false);
  const done = (m) => {
    tell(m);
    edit(null);
    data.reload();
  };
  const act = async (fn) => {
    fail(null);
    tell('');
    set(true);
    try {
      done(await fn());
    } catch (e) {
      fail(e);
    } finally {
      set(false);
    }
  };
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorNotice error={data.error} onRetry={data.reload} />;
  const { rows, targets, options, selected, errors } = data.data;
  const pick = async (row) => {
    const cfg = (await api.get('/api/config/settings')).hermes_chat || {};
    await api.put('/api/config/settings/hermes_chat', { value: { ...cfg, agent: keyOf(row) } });
    return row.name + ' is now the default for new chats.';
  };
  const archive = async (row) => {
    await api.patch('/api/hermes/workshop/' + row.id, { archived: !row.archived, revision: row.revision });
    return row.archived ? 'Agent restored.' : 'Agent archived here. External copies are unchanged.';
  };
  const sync = async (row, target) => {
    await api.post('/api/hermes/workshop/' + row.id + '/sync', { target, revision: row.revision });
    window.dispatchEvent(new Event('nectar:approvals'));
    return 'Review the ' + destinations[target] + ' sync on Today. No instructions are shared until approval.';
  };
  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader title="Agents" />
      <ErrorNotice error={error || data.error} />
      {msg && <Notice tone="success">{msg}</Notice>}
      {errors.map((e) => (
        <Notice tone="warning" key={e.connection}>
          {e.error}
        </Notice>
      ))}
      {editing ? (
        <Editor initial={editing} inventory={data.data} close={() => edit(null)} done={done} />
      ) : (
        <>
          <Card padded={false}>
            <TableHeader title={archived ? 'Archived agents' : 'Your agents'} info="A name, a role and a model for a profile on your Hermes server. Chat, research and recipes can use them" actions={<>
              <RefreshButton label="Refresh from Hermes" busy={data.loading} onClick={data.reload} />
              <Button onClick={() => toggle(!archived)}>{archived ? 'Active agents' : 'Archived agents'}</Button>
              <Button disabled={!options.length} onClick={() => { tell(''); edit({}); }}>New agent</Button>
            </>} />
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">

            {!archived && <Card><div className="flex items-center gap-2"><MaestroPortrait /><Heading as="h3">Property Maestro</Heading></div><p className="mb-3 mt-1 text-sm text-muted">Default agent</p><a className="text-brand" href="#/settings/ai">Edit settings</a></Card>}
            {rows
              .filter((r) => r.archived === archived)
              .map((row) => (
                <Card key={row.id} className="flex h-full flex-col">
                  <div className="mb-3 flex items-center gap-3">
                    <Pip agent={row} />
                    <div className="min-w-0">
                      <Heading as="h2" size="title" className="truncate">
                        {row.name} {selected === keyOf(row) && <Tag tone="success">Default</Tag>}
                      </Heading>
                      <p className="truncate text-xs text-muted">
                        {options.find((o) => o.connection === row.connection)?.connectionLabel || 'Offline'} ·{' '}
                        {row.provider || 'Profile default'} · {row.model}
                      </p>
                    </div>
                  </div>
                  <p className="mb-4 line-clamp-2 min-h-[2.5rem] whitespace-pre-wrap break-words text-sm">{row.context}</p>
                  <div className="mt-auto">
                    <div className="mb-2 flex flex-wrap gap-2">
                      {!row.archived && (
                        <>
                          <Button onClick={() => edit(row)}>
                            Edit
                          </Button>
                          {selected !== keyOf(row) && (
                            <Button disabled={busy} onClick={() => act(() => pick(row))}>
                              Use for new chats
                            </Button>
                          )}
                        </>
                      )}
                      <Button disabled={busy} onClick={() => act(() => archive(row))}>
                        {row.archived ? 'Restore' : 'Archive'}
                      </Button>
                    </div>
                    {!row.archived &&
                      targets.map((target) => (
                        <Destination
                          key={target}
                          row={row}
                          busy={busy}
                          target={target}
                          onSync={() => act(() => sync(row, target))}
                        />
                      ))}
                  </div>
                </Card>
              ))}
          </div>
          {!rows.some((r) => r.archived === archived) && (
            <Notice>
              {archived
                ? 'No archived agents.'
                : 'Create an agent to give a connected profile a name, a role and a model.'}
            </Notice>
          )}
          <Card
            title="Connected profiles"
            actions={
              <TextButton href="#/settings/ai">Manage connections</TextButton>
            }
          >
            <div className="flex flex-wrap gap-2">
              {options
                .filter((o) => !o.provider)
                .map((o) => (
                  <Tag key={o.id}>
                    {o.connectionLabel} · {o.model}
                  </Tag>
                ))}
            </div>
            {!options.length && (
              <p className="text-sm">Connect your Hermes API server, then refresh this list to choose a model.</p>
            )}
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink underline decoration-edge underline-offset-2">
              <a href="#/chat">Open chat</a>
              <a href="#/settings/ai?card=AI%20agents%20by%20function">Choose a research agent</a>
            </div>
          </Card>
          <details className="panel-inset p-3 text-sm">
            <summary>
              Profile sync · {targets.length} of 2 destinations connected
            </summary>
            <p className="mt-2">
              Chat and Research use your saved instructions immediately. To copy a profile to Hermes or n8n, configure
              the sync destinations on Debian. Each sync needs approval on Today. Updates and archives here leave
              earlier external copies in place until you sync or remove them there.
            </p>
            <p className="mt-2">
              Hermes · {targets.includes('hermes') ? 'Configured' : 'Set HERMES_WORKSHOP_URL and HERMES_WORKSHOP_KEY'}
            </p>
            <p>n8n · {targets.includes('n8n') ? 'Configured' : 'Set N8N_AGENT_SYNC_URL and N8N_AGENT_SYNC_KEY'}</p>
            <a
              className="mt-2 block text-ink underline decoration-edge underline-offset-2"
              href="https://github.com/jmaquarrie/landlord-evaluator/blob/main/docs/WORKSHOP.md"
              target="_blank"
              rel="noreferrer"
            >
              Debian setup guide ↗
            </a>
          </details>
        </>
      )}
    </div>
  );
}
