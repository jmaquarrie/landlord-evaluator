import { useState } from 'react';
import { Button, Card, TextInput, Chip, Notice, Heading } from '../../components/ui.jsx';
import { renderSites, snippets, suggestSnippets } from '../../lib/searchTemplates.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { api } from '../api.js';
import { ErrorNotice } from '../components.jsx';

export function SitePreview({ template, config }) {
  try {
    const urls = renderSites(template, config || {}, !config);
    return (
      <div className="space-y-1 text-xs">
        {urls.map((url) => (
          <a key={url} className="block break-all text-brand underline" href={url} target="_blank" rel="noreferrer">
            {url}
          </a>
        ))}
      </div>
    );
  } catch (error) {
    return <p className="text-xs text-amber-800">{error.message}</p>;
  }
}

function Editor({ initial, usage, close, saved, config }) {
  const [name, setName] = useState(initial.name || '');
  const [pattern, setPattern] = useState(initial.pattern || '');
  const [mapping, setMapping] = useState(
    Object.entries(initial.locations || {})
      .map(([k, v]) => k + '=' + v)
      .join(', '),
  );
  const [range, setRange] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const locations = Object.fromEntries(
    mapping
      .split(',')
      .map((x) => x.split('=').map((y) => y.trim()))
      .filter(([k, v]) => k && v),
  );
  const template = { ...initial, name, pattern, locations };
  function insert(key) {
    const [a, b] = range || [pattern.length, pattern.length];
    const token = '{' + key + '}';
    setPattern(pattern.slice(0, a) + token + pattern.slice(b));
    setRange([a + token.length, a + token.length]);
  }
  async function save() {
    setBusy(true);
    try {
      saved(await api.post('/api/research/templates', { ...template, usage }));
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }
  return (
    <div className="panel-inset space-y-3 p-3">
      <Heading>{initial.id ? 'Edit template' : 'Create template'}</Heading>
      <TextInput label="Template name" value={name} onChange={setName} placeholder="Coastal homes" />
      <TextInput
        label="Public search URL"
        value={pattern}
        onChange={(v) => {
          setPattern(v);
          setRange(null);
        }}
        onSelect={(e) => setRange([e.target.selectionStart, e.target.selectionEnd])}
        placeholder="https://example.com/2bed/1bath"
      />
      {suggestSnippets(pattern) !== pattern && (
        <Button
          onClick={() => {
            setPattern(suggestSnippets(pattern));
            setRange(null);
          }}
        >
          Replace detected values
        </Button>
      )}
      <p className="text-xs text-muted">
        Highlight a value in the URL, then choose a field to replace it. Beds generates one URL for each bedroom count.
        Use minBeds for a minimum.
      </p>
      <div className="flex flex-wrap gap-1">
        {snippets.map((k) => (
          <Chip key={k} onClick={() => insert(k)}>
            {k}
          </Chip>
        ))}
      </div>
      {pattern.includes('{locationId}') && (
        <TextInput
          label="Location IDs"
          placeholder="Blackpool=123, Fleetwood=456"
          value={mapping}
          onChange={setMapping}
        />
      )}
      {pattern && (
        <>
          <Heading>{config ? 'Preview' : 'Example with sample values'}</Heading>
          <SitePreview template={template} config={config} />
        </>
      )}
      {!!usage && <Notice tone="warning">Saving updates {usage} linked searches, including their future runs.</Notice>}
      <ErrorNotice error={error} />
      <div className="flex gap-2">
        <Button disabled={busy || !name.trim() || !pattern} onClick={save}>
          {usage ? 'Update ' + usage + ' searches' : 'Save template'}
        </Button>
        <Button disabled={busy} onClick={close}>
          Cancel template
        </Button>
      </div>
    </div>
  );
}

export default function SearchTemplates({ jobs, library, config, update, reload }) {
  const [editing, setEditing] = useState(null);
  const [problem, setProblem] = useState('');
  async function remove(t) {
    if (!await confirmDialog({title:'Delete '+t.name+'?', message:'This will remove the URL template.', confirmLabel:'Delete', danger:true})) return;
    try {
      setProblem('');
      await api.post('/api/research/templates', {...t, remove:true});
      await reload();
    } catch (err) { setProblem(err.message); }
  }
  const ids = config?.templateIds || [];
  const usage = (id) => jobs.filter((j) => j.config.templateIds?.includes(id)).length;
  const selected = library.filter((t) => ids.includes(t.id));
  return (
    <div className="space-y-3">
      {problem && <p role="alert">{problem}</p>}
      {config && (
        <div className="flex flex-wrap gap-2">
          {library.map((t) => (
            <Chip
              key={t.id}
              active={ids.includes(t.id)}
              onClick={() =>
                update({ templateIds: ids.includes(t.id) ? ids.filter((id) => id !== t.id) : [...ids, t.id] })
              }
            >
              {t.name}
            </Chip>
          ))}
        </div>
      )}
      {editing ? (
        <Editor
          initial={editing}
          config={config}
          usage={usage(editing.id)}
          close={() => setEditing(null)}
          saved={(t) => {
            reload(t);
            setEditing(null);
            if (config) update({ templateIds: [...ids, t.id] });
          }}
        />
      ) : (
        <Button onClick={() => setEditing({})}>Create template</Button>
      )}
      {config
        ? selected.map((t) => <SitePreview key={t.id} template={t} config={config} />)
        : library.map((t) => (
            <Card
              key={t.id}
              title={t.name}
              actions={
                <><Button disabled={!!editing} onClick={() => setEditing(t)}>
                  Edit
                </Button><Button disabled={!!editing || !!usage(t.id)} onClick={()=>remove(t)}>Delete</Button></>
              }
            >
              <p className="break-all text-sm">{t.pattern}</p>
              <p className="text-xs text-muted">Linked searches · {usage(t.id)}</p>
              {!!usage(t.id) && <p className="text-xs text-muted">Unlink this template before deleting it.</p>}
            </Card>
          ))}
    </div>
  );
}
