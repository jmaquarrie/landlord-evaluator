// Building blocks shared by the NectarOS screens.
import { useEffect, useRef, useState } from 'react';
import { Button, Card, cx, EmptyState, Notice, Select, Spinner, Tag, TextInput, Toggle } from '../components/ui.jsx';
import { useStore } from '../state/store.jsx';
import { apiBase, getServerConfig } from '../state/sync.js';
import { api, openAttachment, useLoad } from './api.js';
import { HOUSEHOLD, useSession } from './session.jsx';

export const FALLBACK_COLOR = '#5B6660';

export function EntityDot({ entity, className }) {
  return (
    <span
      aria-hidden="true"
      className={cx('inline-block h-2 w-2 shrink-0 rounded-full', className)}
      style={{ background: entity?.color || FALLBACK_COLOR }}
    />
  );
}

export function EntityChip({ id }) {
  const { entityById } = useSession();
  const e = entityById[id];
  if (!e) return <span className="text-sm text-muted">—</span>;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-white px-2.5 py-0.5 text-xs font-medium text-ink">
      <EntityDot entity={e} />
      {e.name}
    </span>
  );
}

/** Household / each entity, as in the design's top-right switcher. */
export function EntitySwitcher() {
  const { entities, entityId, setEntityId, status } = useSession();
  if (status !== 'ready' || entities.length === 0) return null;
  const options = [{ id: HOUSEHOLD, name: 'Household', color: '#9AA39E' }, ...entities];
  return (
    <div role="radiogroup" aria-label="Show data for" className="flex flex-wrap gap-1 rounded-full border border-line bg-white p-1">
      {options.map((e) => (
        <button
          key={e.id}
          type="button"
          role="radio"
          aria-checked={entityId === e.id}
          onClick={() => setEntityId(e.id)}
          className={cx(
            'inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold transition',
            entityId === e.id ? 'bg-ink text-white' : 'text-ink hover:bg-paper',
          )}
        >
          <EntityDot entity={e} />
          {e.name}
        </button>
      ))}
    </div>
  );
}

export function PageHeader({ eyebrow, title, subtitle, actions, switcher = true }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-teal">{eyebrow}</div>}
        <h1 className="font-display text-3xl font-bold tracking-tight text-ink sm:text-4xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {actions}
        {switcher && <EntitySwitcher />}
      </div>
    </div>
  );
}

export function ErrorNotice({ error, onRetry }) {
  if (!error) return null;
  const details = error.details && typeof error.details === 'object'
    ? Object.entries(error.details).map(([k, v]) => `${k}: ${v}`).join('; ')
    : null;
  return (
    <Notice tone="danger">
      {error.message}
      {details && <span className="block text-xs">{details}</span>}
      {onRetry && (
        <button type="button" onClick={onRetry} className="ml-2 font-medium underline">
          Try again
        </button>
      )}
    </Notice>
  );
}

export function Loading() {
  return (
    <div className="py-10 text-center">
      <Spinner />
    </div>
  );
}

/** Header row for a Card that holds a full-width table (Card padded={false}). */
export function TableHeader({ title, subtitle, actions }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 px-5 pb-4 pt-5">
      <div>
        <h2 className="text-[17px] font-semibold text-ink">{title}</h2>
        {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A plain table in the design's style. columns: [{ key, label, render?, className?, align? }] */
export function Table({ columns, rows, onRowClick, empty, rowKey = (r) => r.id }) {
  if (!rows?.length) return empty ?? null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line bg-paper/60 text-left text-xs font-medium text-muted">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cx('px-4 py-2.5 font-medium', c.align === 'right' && 'text-right', c.className)}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={rowKey(r)}
              onClick={onRowClick ? () => onRowClick(r) : undefined}
              className={cx('border-b border-line last:border-b-0', onRowClick && 'cursor-pointer hover:bg-paper/50')}
            >
              {columns.map((c) => (
                <td key={c.key} className={cx('px-4 py-3 align-middle', c.align === 'right' && 'text-right tabular-nums', c.className)}>
                  {c.render ? c.render(r) : (r[c.key] ?? '—')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Inputs for the custom fields defined in Settings > Fields for one record type. */
export function CustomFieldInputs({ defs, value = {}, onChange }) {
  const active = (defs || []).filter((d) => !d.archived).sort((a, b) => a.position - b.position);
  if (!active.length) return null;
  const set = (k, v) => onChange({ ...value, [k]: v === '' ? null : v });
  const opts = (d) => (d.options || []).map((o) => (typeof o === 'string' ? { value: o, label: o } : { value: o.value, label: o.label ?? o.value }));
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {active.map((d) => {
        const label = `${d.label}${d.required ? ' *' : ''}`;
        const v = value[d.key];
        switch (d.type) {
          case 'boolean':
            return <Toggle key={d.key} label={d.label} checked={!!v} onChange={(x) => set(d.key, x)} />;
          case 'number':
          case 'currency':
            return (
              <TextInput key={d.key} label={label} inputMode="decimal" value={v ?? ''}
                onChange={(x) => set(d.key, x === '' ? '' : Number(x.replace(/[^0-9.-]/g, '')))} />
            );
          case 'date':
            return <TextInput key={d.key} label={label} type="date" value={v ?? ''} onChange={(x) => set(d.key, x)} />;
          case 'select':
            return <Select key={d.key} label={label} value={v ?? ''} onChange={(x) => set(d.key, x)} options={[{ value: '', label: '—' }, ...opts(d)]} />;
          case 'multiselect':
            return (
              <fieldset key={d.key} className="flex flex-col gap-1">
                <legend className="text-xs font-medium text-muted">{label}</legend>
                <div className="flex flex-wrap gap-1.5">
                  {opts(d).map((o) => {
                    const on = (v || []).includes(o.value);
                    return (
                      <button key={o.value} type="button" aria-pressed={on}
                        onClick={() => set(d.key, on ? (v || []).filter((x) => x !== o.value) : [...(v || []), o.value])}
                        className={cx('rounded-full border px-2.5 py-1 text-xs', on ? 'border-ink bg-ink text-white' : 'border-line bg-white')}>
                        {o.label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            );
          default:
            return <TextInput key={d.key} label={label} type={d.type === 'email' ? 'email' : d.type === 'url' ? 'url' : 'text'} value={v ?? ''} onChange={(x) => set(d.key, x)} />;
        }
      })}
    </div>
  );
}

/** Custom field values shown read-only. */
export function formatCustom(def, v) {
  if (v === null || v === undefined || v === '') return '—';
  if (def.type === 'boolean') return v ? 'Yes' : 'No';
  if (def.type === 'currency') return `£${Number(v).toLocaleString('en-GB')}`;
  if (Array.isArray(v)) return v.join(', ');
  return String(v);
}

export function useFieldDefs(recordType) {
  return useLoad(
    () => (recordType ? api.get('/api/field-definitions', { record_type: recordType, sort: 'position' }) : Promise.resolve([])),
    recordType || '',
  );
}

/** Documents and photos on any record. */
/** A small preview for a photo, fetched with the sign-in token (an <img src> can't send it). */
function Thumb({ att }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!/^image\//.test(att.mime || '')) return undefined;
    let live = true;
    let made = null;
    const cfg = getServerConfig();
    fetch(`${apiBase(cfg.url)}/api/attachments/file/${att.id}`, { headers: cfg.token ? { authorization: `Bearer ${cfg.token}` } : {} })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => { if (b && live) { made = URL.createObjectURL(b); setUrl(made); } })
      .catch(() => {});
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [att.id, att.mime]);
  if (!/^image\//.test(att.mime || '')) return null;
  return url ? <img src={url} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover ring-1 ring-line" /> : <span className="h-10 w-10 shrink-0 rounded-lg bg-line/60" aria-hidden="true" />;
}

export function AttachmentsPanel({ recordType, recordId, canWrite = true, title = 'Documents and photos' }) {
  const files = useLoad(() => api.get(`/api/attachments/${recordType}/${recordId}`), `${recordType}/${recordId}`);
  const input = useRef(null);
  const [tags, setTags] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState(null);
  // Search inside these documents (text, PDFs and OCR'd scans). Waits for a pause in typing.
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setHits(null); return undefined; }
    const t = setTimeout(() => {
      api.get('/api/documents/search', { q: term, record_type: recordType, record_id: recordId, limit: 20 })
        .then(setHits).catch((e) => { setHits([]); setError(e); });
    }, 300);
    return () => clearTimeout(t);
  }, [q, recordType, recordId]);
  const upload = async (list) => {
    if (!list?.length) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      for (const f of list) form.append('file', f, f.name);
      const q = tags.trim() ? `?tags=${encodeURIComponent(tags)}` : '';
      await api.post(`/api/attachments/${recordType}/${recordId}${q}`, form);
      files.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const remove = async (att) => {
    if (!window.confirm(`Delete ${att.filename}?`)) return;
    try {
      await api.del(`/api/attachments/file/${att.id}`);
      files.reload();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Card title={title} subtitle="Certificates, invoices and photos">
      <ErrorNotice error={error || files.error} />
      {canWrite && (
        <div
          className="mb-4 rounded-xl border border-dashed border-line bg-paper/50 p-4 text-center"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            upload(e.dataTransfer.files);
          }}
        >
          <p className="text-sm text-muted">Drop files here, or</p>
          <div className="mt-2 flex flex-wrap items-end justify-center gap-2">
            <TextInput label="Tags (optional)" placeholder="certificate, gas" value={tags} onChange={setTags} className="w-48 text-left" />
            <Button disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Uploading…' : 'Choose files'}</Button>
          </div>
          <input ref={input} type="file" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
        </div>
      )}
      {(files.data?.length > 0 || q) && (
        <input type="search" aria-label="Search inside documents" placeholder="Search inside documents" value={q} onChange={(e) => setQ(e.target.value)}
          className="mb-3 h-10 w-full rounded-full border border-line bg-paper px-4 text-sm placeholder:text-muted/70 focus:border-ink/30 focus:outline-none" />
      )}
      {hits ? (
        hits.length ? (
          <ul className="divide-y divide-line">
            {hits.map((h) => (
              <li key={h.id} className="py-2.5">
                <button type="button" className="text-left text-sm font-medium text-teal hover:underline" onClick={() => openAttachment(h).catch(setError)}>{h.filename}</button>
                {h.record_type !== recordType && <span className="ml-2 text-xs text-muted">from a {h.record_type}</span>}
                {h.passages?.slice(0, 2).map((p, i) => <p key={i} className="mt-1 line-clamp-2 text-xs text-muted">…{p}…</p>)}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">Nothing matches “{q.trim()}”.</p>
      ) : files.loading ? (
        <Loading />
      ) : files.data?.length ? (
        <ul className="divide-y divide-line">
          {files.data.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <Thumb att={a} />
              <button type="button" className="min-w-0 flex-1 truncate text-left text-sm font-medium text-teal hover:underline" onClick={() => openAttachment(a).catch(setError)}>
                {a.filename}
              </button>
              {a.tags?.map((t) => <Tag key={t}>{t}</Tag>)}
              {a.drive_file_id && <Tag tone="success" title="A copy is in Google Drive">Drive</Tag>}
              {a.text_status === 'ocr_pending' && <Tag title="Reading the text from this scan">Reading…</Tag>}
              {a.text_status === 'no_text' && <Tag title="No text found, so it won't show in searches">No text</Tag>}
              <span className="text-xs text-muted">{Math.max(1, Math.round((a.size || 0) / 1024))} KB · {a.created_at?.slice(0, 10)}</span>
              {canWrite && <Button size="sm" variant="ghost" onClick={() => remove(a)} aria-label={`Delete ${a.filename}`}>Delete</Button>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No files yet.</p>
      )}
    </Card>
  );
}

/** Server address + first-run setup or sign-in. Shown wherever a screen needs the server. */
export function ConnectPanel() {
  const session = useSession();
  const { server, setServerSettings } = useStore();
  const [url, setUrl] = useState(server.url || '');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [linkSent, setLinkSent] = useState(null);
  useEffect(() => setUrl(server.url || ''), [server.url]);

  const run = async (fn) => {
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

  const { status } = session;
  return (
    <div className="mx-auto max-w-xl">
      <Card
        title={status === 'setup' ? 'Create the owner account' : status === 'signin' ? 'Sign in' : 'Connect to your server'}
        subtitle={
          status === 'setup'
            ? 'This server has no users yet. The first account is the owner, with access to everything.'
            : status === 'signin'
              ? 'Sign in with the email and password your owner account set up.'
              : 'Portfolio, contacts, projects and settings live on your own server. Deals keep working in this browser without one.'
        }
      >
        <div className="space-y-3">
          <ErrorNotice error={error || session.error} />
          {(status === 'no-server' || status === 'error') && (
            <>
              <TextInput label="Server address" hint='For example http://192.168.1.20:8787, or "same-origin" when the server serves this app' value={url} onChange={setUrl} />
              <Button variant="primary" disabled={!url.trim() || busy} onClick={() => setServerSettings({ url, token: '' })}>
                Connect
              </Button>
            </>
          )}
          {status === 'setup' && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => session.setup(name, email, password)); }}>
              <TextInput label="Your name" value={name} onChange={setName} autoComplete="name" />
              <TextInput label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" />
              <TextInput label="Password" type="password" hint="At least 10 characters" value={password} onChange={setPassword} autoComplete="new-password" />
              <Button type="submit" variant="primary" disabled={busy}>Create owner account</Button>
            </form>
          )}
          {status === 'signin' && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => session.signIn(email, password)); }}>
              <TextInput label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" />
              <TextInput label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" variant="primary" disabled={busy}>Sign in</Button>
                {session.magicLinks && (
                  <button type="button" className="text-sm font-medium text-teal underline" disabled={busy || !email.trim()}
                    onClick={() => run(async () => setLinkSent((await session.requestLink(email)).message))}>
                    Email me a sign-in link instead
                  </button>
                )}
              </div>
              {linkSent && <Notice tone="success">{linkSent}</Notice>}
            </form>
          )}
          {status === 'loading' && <Spinner label="Connecting" />}
          {(status === 'setup' || status === 'signin') && (
            <button type="button" className="text-xs text-muted underline" onClick={() => setServerSettings({ url: '', token: '' })}>
              Use a different server
            </button>
          )}
        </div>
      </Card>
    </div>
  );
}

/** #/sign-in-link?token=… from the sign-in email. */
export function SignInLink() {
  const session = useSession();
  const [error, setError] = useState(null);
  useEffect(() => {
    const token = new URLSearchParams(window.location.hash.split('?')[1] || '').get('token');
    if (!token) { setError(new Error('This link has no token in it.')); return; }
    session.redeemLink(token).then(() => { window.location.hash = '#/'; }).catch(setError);
    // Run once for the token in the address.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="mx-auto max-w-xl">
      <Card title="Signing you in">
        {error ? (
          <>
            <ErrorNotice error={error} />
            <a className="mt-3 inline-block text-sm font-medium text-teal underline" href="#/">Go to sign in</a>
          </>
        ) : <Spinner label="Checking the link" />}
      </Card>
    </div>
  );
}

/** Renders children only when signed in to the server; otherwise the connect panel. */
export function RequireServer({ children, title }) {
  const { status } = useSession();
  if (status === 'ready') return children;
  return (
    <>
      {title && <PageHeader title={title} switcher={false} />}
      {status === 'loading' ? <Loading /> : <ConnectPanel />}
    </>
  );
}

export function SectionEmpty({ title, body, action }) {
  return <EmptyState title={title} body={body} action={action} />;
}
