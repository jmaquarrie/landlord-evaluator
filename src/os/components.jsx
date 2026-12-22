import ObjectActions from './components/ObjectActions.jsx';
// Building blocks shared by the NectarOS screens.
import { createPortal } from 'react-dom';
import { Suspense, createContext, lazy, useContext, useEffect, useRef, useState } from 'react';
import { Button, Card, cx, EmptyState, Info, Notice, Select, Spinner, Tag, TextInput, Toggle } from '../components/ui.jsx';
// Drive picker loads only when opened, keeping it out of the first page load.
const DriveFiles = lazy(() => import('./DriveFiles.jsx'));
import { useStore } from '../state/store.jsx';
import { apiBase, getServerConfig } from '../state/sync.js';
import { api, openAttachment, useLoad } from './api.js';
import { confirmDialog } from './ConfirmDialog.jsx';
import { useSession } from './session.jsx';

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
    <span className="chip inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-white px-2.5 py-0.5 text-xs font-medium text-ink">
      <EntityDot entity={e} />
      {e.name}
    </span>
  );
}

/** Set by the app shell when a section bar (title + page tabs) is shown above the page. */
export const SectionBarContext = createContext(null);

/** True when the section bar above the page already shows this title, so the page need not repeat it. */
export function useTitleInBar(title) {
  const bar = useContext(SectionBarContext);
  if (!bar || typeof title !== 'string') return false;
  const t = title.trim().toLowerCase();
  return t === String(bar.title || '').toLowerCase() || t === String(bar.tab || '').toLowerCase();
}

/**
 * Page title, one optional line of facts (subtitle), an (i) hint (info) and the page's buttons.
 * On pages with a section bar the bar already shows the title, so the hint and buttons go into the
 * bar and the header takes no space of its own.
 */
export function PageHeader({ eyebrow, title, subtitle, info, actions }) {
  const bar = useContext(SectionBarContext);
  const inBar = useTitleInBar(title);
  if (inBar) {
    return (
      <>
        {info && bar.infoSlot && createPortal(<Info>{info}</Info>, bar.infoSlot)}
        {actions && bar.actionsSlot && createPortal(actions, bar.actionsSlot)}
        {subtitle && <p className="mb-2 min-w-0 break-words text-xs text-muted">{subtitle}</p>}
      </>
    );
  }
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <div className="min-w-0">
        {eyebrow && <div className="text-[10.5px] font-semibold uppercase tracking-wide text-brand">{eyebrow}</div>}
        <div className="flex items-center gap-1.5">
          <h1 className="min-w-0 break-words font-display text-lg font-bold leading-tight tracking-tight text-ink sm:text-xl">{title}</h1>
          {info && <Info>{info}</Info>}
        </div>
        {subtitle && <p className="break-words text-xs text-muted">{subtitle}</p>}
      </div>
      {actions && (
        <div className="action-row flex max-w-full flex-wrap items-center gap-2">
          {actions}
        </div>
      )}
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
      {/set up ask ai|ai.*(not configured|unavailable)/i.test(error.message) && <a href="#/settings/ai" className="ml-2 underline">Open Assistant and AI settings</a>}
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
    <div className="py-4 text-center">
      <Spinner />
    </div>
  );
}

/** Header row for a Card that holds a full-width table (Card padded={false}). */
export function TableHeader({ title, subtitle, info, actions }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-3.5">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <h2 className="min-w-0 text-[13px] font-semibold tracking-tight text-ink sm:text-sm">{title}</h2>
          {info && <Info>{info}</Info>}
        </div>
        {subtitle && <p className="text-[11px] text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
    </div>
  );
}

/** A plain table in the design's style. Cells don't wrap (the table scrolls sideways on phones) unless the column sets wrap. columns: [{ key, label, render?, className?, align?, wrap? }] */
export function Table({ columns, rows, onRowClick, empty, rowKey = (r) => r.id }) {
  if (!rows?.length) return empty ?? null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-y border-line bg-paper/70 text-left text-[10.5px] font-semibold uppercase tracking-wide text-muted">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cx('whitespace-nowrap px-3 py-1.5 font-semibold', c.align === 'right' && 'text-right', c.className)}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={rowKey(r)}
              tabIndex={onRowClick ? 0 : undefined}
              onKeyDown={onRowClick ? e => {
                if (e.target === e.currentTarget && e.key === 'Enter') onRowClick(r);
              } : undefined}
              onClick={onRowClick ? () => onRowClick(r) : undefined}
              className={cx('border-b border-line/80 last:border-b-0', onRowClick && 'cursor-pointer hover:bg-paper/60')}
            >
              {columns.map((c) => (
                <td key={c.key} className={cx('px-3 py-1.5 align-middle', !c.wrap && 'whitespace-nowrap', c.align === 'right' && 'text-right tabular-nums', c.className)}>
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
                        className={cx('inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition', on ? 'border-brand/40 bg-brand-soft text-brand' : 'border-line bg-white')}>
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

// Google's file picker, loaded on first use. Picking grants the app access to just those files.
let pickerReady = null;
function loadPicker() {
  pickerReady ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://apis.google.com/js/api.js';
    s.onload = () => {
      const fail = () => { pickerReady = null; reject(new Error('Google Picker failed to load. Try Files shared with NectarOS.')); };
      if (!window.gapi?.load) return fail();
      window.gapi.load('picker', { callback: resolve, onerror: fail, timeout: 12000, ontimeout: fail });
    };
    s.onerror = () => { pickerReady = null; reject(new Error("Couldn't load Google's file picker")); };
    document.head.appendChild(s);
  });
  return pickerReady;
}

import { presentPicker } from './presentPicker.js';
async function pickFromDrive() {
  const cfg = await api.get('/api/storage/gdrive/picker');
  await loadPicker();
  const g = window.google.picker;
  return new Promise((resolve, reject) => {
    const view = new g.DocsView(g.ViewId.DOCS).setIncludeFolders(true).setSelectFolderEnabled(false);
    const picker = new g.PickerBuilder()
      .addView(view)
      .addView(new g.DocsUploadView())
      .enableFeature(g.Feature.MULTISELECT_ENABLED)
      .setOAuthToken(cfg.token).setDeveloperKey(cfg.apiKey.trim()).setAppId(cfg.appId.trim()).setOrigin(window.location.origin)
      .setTitle('Attach from Google Drive')
      .setCallback((data) => {
        if ([g.Action.PICKED,g.Action.CANCEL,'error'].includes(data.action) || data.error) removeClose();
        if (data.action === g.Action.PICKED) resolve(data.docs.map((d) => ({ id: d.id })));
        else if (data.action === g.Action.CANCEL) resolve([]);
        else if (data.action === 'error' || data.error) reject(new Error('Google Picker could not open. Check the key and project number under Settings › Google Drive, or use Files shared with NectarOS.'));
      })
      .build();
    const removeClose = presentPicker(picker, resolve);
  });
}

function ProposeTask({ finding, attachment, projectId }) {
  const [open, toggle] = useState(false);
  const [name, setName] = useState(finding.next.slice(0, 200));
  const [due, setDue] = useState('');
  const [queued, setQueued] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const p = await api.get('/api/projects/' + projectId);
      const a = await api.post('/api/approvals', {
        kind: 'task',
        executor: 'app',
        record_type: 'project',
        record_id: p.id,
        entity_id: p.entity_id,
        title: name,
        payload: {
          action: 'project_follow_up',
          name,
          due_on: due || null,
          ...(attachment
            ? { attachment_id: attachment, quote: finding.quote }
            : { source: finding.facts || finding.title }),
        },
      });
      setQueued(a.id);
      window.dispatchEvent(new Event('nectar:approvals'));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  if (queued)
    return (
      <p role="status" className="mt-2">
        Queued for approval.{' '}
        <a className="font-semibold text-brand underline" href={'#/?approval=' + queued}>
          Review on Today →
        </a>
      </p>
    );
  return open ? (
    <div className="mt-2 space-y-2">
      <TextInput label="Task" maxLength={200} value={name} onChange={setName} />
      <TextInput label="Due date (optional)" type="date" value={due} onChange={setDue} />
      <ErrorNotice error={error} />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy || !name.trim()} onClick={submit}>
          {busy ? 'Queuing…' : 'Queue for approval'}
        </Button>
        <Button disabled={busy} onClick={() => toggle(false)}>
          Cancel
        </Button>
      </div>
    </div>
  ) : (
    <Button size="sm" className="mt-2" onClick={() => toggle(true)}>
      Propose task
    </Button>
  );
}

export function Insights(props) {
  // A response may arrive after the owner has changed entity or opened another record.
  return <Review key={JSON.stringify([props.entity_id, props.attachment, props.projectId])} {...props} />;
}

function Review({ attachment, entity_id, projectId, config }) {
  const model = useLoad(() => (config ? Promise.resolve(config) : api.get('/api/documents/config')), config);
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setItems(await api.post('/api/investor/insights', { attachment, entity_id }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  if (model.loading) return null;
  if (model.error) return <ErrorNotice error={model.error} onRetry={model.reload} />;
  if (!model.data?.aiAvailable)
    return (
      <p className="my-2 text-xs text-muted">
        Weekly totals come from your records.{' '}
        <a href="#/settings/ai" className="text-brand underline">
          Set up AI reviews
        </a>
      </p>
    );
  return (
    <div className={cx('my-2 min-w-0 break-words text-sm', items && 'w-full')}>
      <Button size="sm" disabled={busy} onClick={items ? () => setItems(null) : run}>
        {busy ? 'Reading…' : items ? 'Close review' : attachment ? 'Review with AI' : 'Generate weekly AI briefing'}
      </Button>
      {!items && (
        <p className="mt-1 text-xs text-muted">
          {attachment
            ? 'Shares the first 18,000 indexed characters and relevant project costs'
            : 'Shares up to 100 summaries of cash, projects, properties, offers, goals and email subjects'}{' '}
          with {model.data.aiModel}.
        </p>
      )}
      <ErrorNotice error={error} />
      {items && (
        <div className="mt-2 rounded-lg bg-paper p-3">
          <p className="text-xs text-muted">
            {attachment
              ? 'Check each AI finding against the quoted text.'
              : 'Check AI suggestions against the figures from your records. Task completions cover the last seven days.'}
          </p>
          {!items.length && <p>No supported findings returned.</p>}
          {items.map((i, n) => (
            <div className="mt-3 border-t border-line pt-3" key={n}>
              {i.path ? (
                <a className="font-semibold text-brand underline" href={i.path}>
                  {i.title}
                </a>
              ) : (
                <strong>{i.title}</strong>
              )}
              {i.facts && <p className="mt-1 text-xs tabular-nums text-muted">{i.facts}</p>}
              <p className="mt-1">{i.finding}</p>
              {i.quote && <blockquote className="my-1 border-l-2 border-brand pl-3">“{i.quote}”</blockquote>}
              <p className="text-muted">{i.next}</p>
              {(projectId || i.projectId) && (
                <ProposeTask finding={i} attachment={attachment} projectId={projectId || i.projectId} />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function AttachmentsPanel({ recordType, recordId, canWrite = true, title = 'Documents and photos', compact = false }) {
  const files = useLoad(() => api.get(`/api/attachments/${recordType}/${recordId}`), `${recordType}/${recordId}`);
  const session = useSession();
  const hasText = session.isOwner && files.data?.some(a => ['ok','ocr'].includes(a.text_status));
  const reviewConfig = useLoad(() => hasText ? api.get('/api/documents/config') : Promise.resolve(null), hasText);
  const drive = useLoad(() => (session.isOwner ? api.get('/api/storage/status').catch(() => null) : Promise.resolve(null)), 'storage-status');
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
    let current = true;
    setHits(null);
    const t = setTimeout(() => {
      api.get('/api/documents/search', { q: term, record_type: recordType, record_id: recordId, limit: 20 })
        .then(rows => { if(current) setHits(rows); }).catch((e) => { if(current) { setHits([]); setError(e); } });
    }, 300);
    return () => { current = false; clearTimeout(t); };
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
  const [shared, showShared] = useState(false);
  const attachPicked = async (picked) => {
    const t = tags.split(',').map((x) => x.trim()).filter(Boolean);
    await api.post(`/api/attachments/${recordType}/${recordId}/drive`, { files: picked, tags: t });
    files.reload();
  };
  const fromDrive = async () => {
    setBusy(true);
    setError(null);
    try {
      const picked = await pickFromDrive();
      if (picked.length) await attachPicked(picked);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const canDrive = drive.data?.connected && drive.data?.picker;
  const open = (a) => (a.storage === 'gdrive-link' && /^application\/vnd\.google-apps/.test(a.mime || '')
    ? Promise.resolve(window.open(`https://drive.google.com/file/d/${a.drive_file_id}/view`, '_blank', 'noopener'))
    : openAttachment(a));
  const remove = async (att) => {
    const isDrive = att.storage === 'gdrive-link';
    if (!(await confirmDialog({
      title: isDrive ? 'Remove file from record' : 'Delete file',
      message: isDrive
        ? `Remove ${att.filename} from this record? It stays in your Google Drive.`
        : `Delete ${att.filename}?`,
      confirmLabel: isDrive ? 'Remove' : 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    try {
      await api.del(`/api/attachments/file/${att.id}`);
      files.reload();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Card
      title={title}
      subtitle={compact ? undefined : 'Certificates, invoices and photos'}
      actions={compact && canWrite ? (
        <div className="flex items-center gap-1.5">
          <Button size="sm" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Uploading…' : '+ Upload'}</Button>
          {canDrive && <Button size="sm" variant="ghost" disabled={busy} onClick={fromDrive}>Drive</Button>}
          <input ref={input} type="file" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
        </div>
      ) : undefined}
    >
      <ErrorNotice error={error || files.error} />
      {!compact && canWrite && (
        <div
          className="mb-3 rounded-lg border border-dashed border-line bg-paper/50 p-3 text-center"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            upload(e.dataTransfer.files);
          }}
        >
          <p className="text-sm text-muted">Drop files here, or</p>
          <div className="mt-2 flex flex-wrap items-end justify-center gap-2">
            <TextInput label="Tags (optional)" placeholder="certificate, gas" value={tags} onChange={setTags} className="w-48 text-left" />
            <Button disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Working…' : 'Choose files'}</Button>
            {recordType==='deal' && <>
              <label className="cursor-pointer text-sm text-brand">Take photo<input className="hidden" type="file" accept="image/*" capture="environment" onChange={e=>upload(e.target.files)}/></label>
              <label className="cursor-pointer text-sm text-brand">Voice note<input className="hidden" type="file" accept="audio/*" capture="user" onChange={e=>upload(e.target.files)}/></label>
            </>}
            {canDrive && <Button disabled={busy} onClick={fromDrive}>From Google Drive</Button>}
            {drive.data?.connected && <Button disabled={busy} onClick={() => showShared(true)}>Files shared with NectarOS</Button>}
            {shared && <Suspense fallback={<Spinner />}><DriveFiles onClose={() => showShared(false)} onPick={attachPicked} /></Suspense>}
          </div>
          {session.isOwner && drive.data && !canDrive && (
            <p className="mt-2 text-xs text-muted">Attach from Google Drive: <a className="text-brand underline" href="#/settings/drive">check Drive settings</a></p>
          )}
          <input ref={input} type="file" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
        </div>
      )}
      {!compact && (files.data?.length > 0 || q) && (
        <input type="search" aria-label="Search inside documents" placeholder="Search inside documents" value={q} onChange={(e) => setQ(e.target.value)}
          className="mb-3 h-10 w-full rounded-full border border-line bg-paper px-4 text-sm placeholder:text-muted/70 focus:border-ink/30 focus:outline-none" />
      )}
      {hits ? (
        hits.length ? (
          <ul className="divide-y divide-line">
            {hits.map((h) => (
              <li key={h.id} className="py-2.5">
                <button type="button" className="text-left text-sm font-medium text-brand hover:underline" onClick={() => openAttachment(h).catch(setError)}>{h.filename}</button>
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
            <li key={a.id} className={cx('flex items-center gap-2', compact ? 'py-1.5 text-xs' : 'flex-wrap gap-3 py-2.5')}>
              {!compact && <Thumb att={a} />}
              <button type="button" className={cx('min-w-0 flex-1 truncate text-left font-medium text-brand hover:underline', compact ? 'text-xs' : 'text-sm')} onClick={() => open(a).catch(setError)}>
                {a.filename}
              </button>
              {!compact && a.tags?.map((t) => <Tag key={t}>{t}</Tag>)}
              {a.storage === 'gdrive-link' ? <Tag tone="accent" title="Linked from your Google Drive">{compact ? 'Drive' : 'From Drive'}</Tag> : !compact && a.drive_file_id && <Tag tone="success" title="A copy is in Google Drive">Drive</Tag>}
              {a.text_status === 'ocr_pending' && <Tag title="Reading the text from this scan">Reading…</Tag>}
              {a.text_status === 'no_text' && !compact && <Tag title="No text found, so it won't show in searches">No text</Tag>}
              <span className="shrink-0 text-[11px] text-muted">{compact ? a.created_at?.slice(5, 10) : `${Math.max(1, Math.round((a.size || 0) / 1024))} KB · ${a.created_at?.slice(0, 10)}`}</span>
              {!compact && session.isOwner && reviewConfig.data?.aiAvailable && ['ok','ocr'].includes(a.text_status) &&
                <div className="order-last w-full"><Insights config={reviewConfig.data} attachment={a.id} projectId={recordType==='project'?recordId:null}/></div>}
              {canWrite && (
                compact ? (
                  <button type="button" onClick={() => remove(a)} aria-label={`Delete ${a.filename}`} className="shrink-0 text-xs text-muted hover:text-rose-700">×</button>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => remove(a)} aria-label={`Delete ${a.filename}`}>Delete</Button>
                )
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div
          className={cx('text-muted', compact ? 'rounded-md border border-dashed border-line bg-paper/40 px-2.5 py-2 text-center text-xs' : 'text-sm')}
          onDragOver={compact && canWrite ? (e) => e.preventDefault() : undefined}
          onDrop={compact && canWrite ? (e) => { e.preventDefault(); upload(e.dataTransfer.files); } : undefined}
        >
          {compact ? 'No files yet — drop here or click + Upload' : 'No files yet.'}
        </div>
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
                  <button type="button" className="text-sm font-medium text-brand underline" disabled={busy || !email.trim()}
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
            <a className="mt-3 inline-block text-sm font-medium text-brand underline" href="#/">Go to sign in</a>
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

/**
 * Right-click menu. items: [{ label, onClick, danger?, disabled?, hint? } | 'divider'].
 * Open with openAt(event) from onContextMenu; closes on click elsewhere, Escape or scroll.
 */
export function useContextMenu() {
  const [menu, setMenu] = useState(null); // { x, y, items }
  useEffect(() => {
    if (!menu) return undefined;
    const close = () => setMenu(null);
    const key = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('click', close); window.removeEventListener('scroll', close, true); window.removeEventListener('keydown', key); };
  }, [menu]);
  const openAt = (e, items) => {
    e.preventDefault();
    e.stopPropagation();
    const anchor = e.currentTarget.getBoundingClientRect();
    const keyboard = e.type === 'click' && e.detail === 0;
    const x = Math.max(8, Math.min(keyboard ? anchor.left : e.clientX, window.innerWidth - 230));
    const y = Math.max(8, Math.min(keyboard ? anchor.bottom : e.clientY, window.innerHeight - 40 - items.length * 34));
    setMenu({ x, y, items });
  };
  const element = menu && <MenuList style={{ position: 'fixed', left: menu.x, top: menu.y }} items={menu.items} onPick={() => setMenu(null)} />;
  return { openAt, element, close: () => setMenu(null) };
}

function MenuList({ items, onPick, style, className }) {
  return (
    <div role="menu" style={style} className={cx('z-50 max-h-[calc(100dvh-1rem)] min-w-[210px] overflow-y-auto rounded-lg border border-line bg-white py-1 text-sm shadow-lg', className)} onClick={(e) => e.stopPropagation()}>
      {items.filter(Boolean).map((it, i) => (it === 'divider' ? <div key={`d${i}`} className="my-1 border-t border-line" /> : (
        <button key={it.label} type="button" role="menuitem" disabled={it.disabled}
          onClick={() => { onPick(); it.onClick(); }}
          className={cx('flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left hover:bg-paper disabled:opacity-40', it.danger ? 'text-rose-700' : 'text-ink')}>
          {it.label}{it.hint && <span className="text-xs text-muted">{it.hint}</span>}
        </button>
      )))}
    </div>
  );
}

/** "Actions ▾" button with a dropdown, as on a HubSpot record. */
export function ActionsMenu({ items, label = 'Actions' }) {
  return <ObjectActions label={label}>
    {items.filter(Boolean).map((item,index)=>item==='divider'
      ? <hr key={index} className="border-line"/>
      : <Button key={item.label} size="sm" disabled={item.disabled} variant={item.danger?'danger':'ghost'} onClick={item.onClick}>
          {item.label}{item.hint && <span className="text-xs text-muted">{item.hint}</span>}
        </Button>)}
  </ObjectActions>;
}
