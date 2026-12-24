import { useEffect, useRef, useState } from 'react';
import { Button, Modal, Notice, Spinner, TextInput, cx, TextButton, Segmented, Heading, Caret, Input, Glyph } from '../components/ui.jsx';
import { apiBase, getServerConfig } from '../state/sync.js';
import { googlePickerBlocked } from '../lib/drivePicker.js';
import { api, openAttachment, useLoad } from './api.js';
import { ActionsMenu, Insights } from './components.jsx';
import { confirmDialog } from './ConfirmDialog.jsx';
import { dayMonth } from './format.js';
import { useSession } from './session.jsx';

const FOLDER_MIME = 'application/vnd.google-apps.folder';

export const isDriveFolder = (att) =>
  att?.storage === 'gdrive-folder' || att?.mime === FOLDER_MIME;

export function extractDriveId(input) {
  const raw = String(input || '').trim();
  const m =
    raw.match(/\/folders\/([\w-]{10,200})/) ||
    raw.match(/\/d\/([\w-]{10,200})/) ||
    raw.match(/[?&]id=([\w-]{10,200})/);
  const id = m ? m[1] : raw;
  return /^[\w-]{10,200}$/.test(id) ? id : null;
}

let pickerReady = null;
function loadPicker() {
  pickerReady ||= new Promise((resolve, reject) => {
    if (window.google?.picker) {
      resolve();
      return;
    }
    const s = document.createElement('script');
    s.src = 'https://apis.google.com/js/api.js';
    s.onload = () => {
      const fail = () => {
        pickerReady = null;
        reject(new Error('Google Drive could not open. Use Add link instead.'));
      };
      if (!window.gapi?.load) return fail();
      window.gapi.load('picker', { callback: resolve, onerror: fail, timeout: 12000, ontimeout: fail });
    };
    s.onerror = () => {
      pickerReady = null;
      reject(new Error("Couldn't load Google's file picker."));
    };
    document.head.appendChild(s);
  });
  return pickerReady;
}

import { presentPicker } from './presentPicker.js';
/** Google's own file picker. Files and folders can both be chosen. */
async function pickFromDrive() {
  const cfg = await api.get('/api/storage/gdrive/picker');
  await loadPicker();
  const g = window.google.picker;
  // Google only draws previews for an app that may read the Drive. Without that, names are clearer than blank tiles.
  const mode = cfg.previews ? g.DocsViewMode.GRID : g.DocsViewMode.LIST;
  const view = () => new g.DocsView(g.ViewId.DOCS).setIncludeFolders(true).setSelectFolderEnabled(true).setMode(mode);
  return new Promise((resolve, reject) => {
    const builder = new g.PickerBuilder()
      .addView(view())
      .addView(view().setEnableDrives(true))
      .addView(new g.DocsUploadView())
      .enableFeature(g.Feature.MULTISELECT_ENABLED)
      .enableFeature(g.Feature.SUPPORT_DRIVES)
      .setOAuthToken(cfg.token)
      .setDeveloperKey(cfg.apiKey.trim())
      .setAppId(cfg.appId.trim())
      .setOrigin(window.location.origin)
      .setTitle('Attach from Google Drive')
      .setCallback((data) => {
        const failed = data.action === 'error' || data.error;
        if (failed || [g.Action.PICKED, g.Action.CANCEL].includes(data.action)) removeClose();
        if (failed) reject(new Error('Google Drive could not open. Check Settings › Google Drive, or use Add link.'));
        else if (data.action === g.Action.PICKED) resolve(data.docs.map((d) => ({ id: d.id, name: d.name, mimeType: d.mimeType })));
        else if (data.action === g.Action.CANCEL) resolve([]);
      });
    const removeClose = presentPicker(builder.build(), resolve);
  });
}

function FolderIcon({ className = 'h-4 w-4 text-brand' }) {
  return (
    <svg className={cx('shrink-0', className)} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <path d="M2 5a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5Z" />
    </svg>
  );
}

function FileIcon({ className = 'h-4 w-4 text-muted' }) {
  return (
    <svg className={cx('shrink-0', className)} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 2.5h5.5L15.5 6.5V16a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 16V4A1.5 1.5 0 0 1 6 2.5Z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M11.5 2.5V6.5h4" />
    </svg>
  );
}

function CompactThumb({ att }) {
  const [url, setUrl] = useState(null);
  const isImage = /^image\//.test(att.mime || '');
  useEffect(() => {
    if (!isImage) return undefined;
    let live = true;
    let made = null;
    const cfg = getServerConfig();
    fetch(`${apiBase(cfg.url)}/api/attachments/file/${att.id}`, {
      headers: cfg.token ? { authorization: `Bearer ${cfg.token}` } : {},
    })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (b && live) {
          made = URL.createObjectURL(b);
          setUrl(made);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [att.id, isImage]);
  if (!isImage) return <FileIcon />;
  return url ? (
    <img src={url} alt="" className="h-7 w-7 shrink-0 rounded-md object-cover ring-1 ring-line" />
  ) : (
    <span className="h-7 w-7 shrink-0 rounded-md bg-line/60" aria-hidden="true" />
  );
}

function formatSize(bytes) {
  if (bytes == null) return null;
  if (bytes < 1024) return `${bytes} B`;
  const kb = Math.round(bytes / 1024);
  if (kb < 1024) return `${kb} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function FolderRow({ att, isOwner, menu }) {
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [contents, setContents] = useState(null);
  const driveUrl = `https://drive.google.com/drive/folders/${encodeURIComponent(att.drive_file_id)}`;

  const loadFolder = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.get(`/api/storage/gdrive/folder/${encodeURIComponent(att.drive_file_id)}`);
      setContents(data.files || []);
    } catch (e) {
      setError(e.message || 'Could not load folder contents.');
    } finally {
      setLoading(false);
    }
  };

  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (next && contents === null && isOwner) {
      loadFolder();
    }
  };

  return (
    <li className="py-1.5">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 py-0.5 text-left hover:bg-paper"
          title={att.filename}
        >
          <Caret open={expanded} />
          <FolderIcon />
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">{att.filename}</span>
        </button>
        <a
          href={driveUrl}
          target="_blank"
          rel="noreferrer"
          className="shrink-0 text-2xs font-medium text-brand hover:underline"
        >
          Open in Drive ↗
        </a>
        {menu}
      </div>

      {expanded && (
        <div className="ml-5 mt-1.5 rounded-md border border-line bg-paper/50 px-2.5 py-2">
          {!isOwner ? (
            <p className="text-xs text-muted">
              Only the owner can browse Drive folder contents here.{' '}
              <a href={driveUrl} target="_blank" rel="noreferrer" className="text-brand underline">
                Open in Drive ↗
              </a>
            </p>
          ) : loading ? (
            <Spinner label="Loading folder…" />
          ) : error ? (
            <div className="space-y-1 text-xs text-rose-700">
              <p>{error}</p>
              <TextButton onClick={loadFolder}>
                Try again
              </TextButton>
            </div>
          ) : !contents?.length ? (
            <div className="flex items-center justify-between text-xs text-muted">
              <span>No files found in this folder.</span>
              <TextButton onClick={loadFolder}>
                Refresh
              </TextButton>
            </div>
          ) : (
            <div>
              <div className="mb-1 flex items-center justify-between text-2xs text-muted">
                <span>{contents.length} item{contents.length === 1 ? '' : 's'}</span>
                <TextButton onClick={loadFolder}>
                  Refresh
                </TextButton>
              </div>
              <ul className="max-h-48 divide-y divide-line/70 overflow-y-auto">
                {contents.map((item) => {
                  const subFolder = item.mimeType === FOLDER_MIME;
                  const href =
                    item.webViewLink ||
                    (subFolder
                      ? `https://drive.google.com/drive/folders/${encodeURIComponent(item.id)}`
                      : `https://drive.google.com/file/d/${encodeURIComponent(item.id)}/view`);
                  return (
                    <li key={item.id} className="flex items-center gap-2 py-1 text-xs">
                      {subFolder ? <FolderIcon className="h-3.5 w-3.5 text-brand" /> : <FileIcon className="h-3.5 w-3.5 text-muted" />}
                      <a
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        title={item.name}
                        className="min-w-0 flex-1 truncate font-medium text-brand hover:underline"
                      >
                        {item.name}
                      </a>
                      <span className="shrink-0 text-2xs tabular-nums text-muted">
                        {[subFolder ? 'Folder' : formatSize(item.size), item.modifiedTime ? dayMonth(item.modifiedTime.slice(0, 10)) : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** A Google Drive folder address, as opposed to any other link. */
const isFolderLink = (url) => /drive\.google\.com\/.*folders\//.test(url);

/**
 * The files on any record, the same everywhere: upload, Google Drive, add link, take photo.
 * Drop files anywhere on the box. Each file's menu renames, tags or removes it.
 */
export function RecordFiles({
  recordType,
  recordId,
  canWrite = true,
  title = 'Files',
  compact = false, // inside another box, so no outer card of its own
  tag = null, // only show files with this tag, and add it to new ones
  empty = 'No files yet.',
}) {
  const session = useSession();
  const files = useLoad(() => api.get(`/api/attachments/${recordType}/${recordId}`), `${recordType}/${recordId}`);
  const drive = useLoad(() => (session.isOwner && canWrite ? api.get('/api/storage/status').catch(() => null) : Promise.resolve(null)), 'storage-status');
  const readable = session.isOwner && files.data?.some((a) => READ.includes(a.text_status));
  const ai = useLoad(() => (readable ? api.get('/api/documents/config').catch(() => null) : Promise.resolve(null)), `files-ai${readable}`);
  const uploadRef = useRef(null);
  const photoRef = useRef(null);
  const [busy, setBusy] = useState(null); // what is being added
  const [error, setError] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [dialog, setDialog] = useState(null); // 'link' | 'shared' | { edit: file }
  const [reviewing, setReviewing] = useState(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState(null);

  useEffect(() => {
    const term = q.trim();
    setHits(null);
    if (term.length < 2) return undefined;
    let live = true;
    const t = setTimeout(() => {
      api.get('/api/documents/search', { q: term, record_type: recordType, record_id: recordId, limit: 20 })
        .then((found) => { if (live) setHits(found); })
        .catch((e) => { if (live) { setHits([]); setError(e); } });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [q, recordType, recordId]);

  const rows = (files.data || []).filter((a) => !tag || a.tags?.includes(tag));
  const found = tag ? hits?.filter((h) => rows.some((a) => a.id === h.id)) : hits;
  const tags = tag ? [tag] : [];
  const base = `/api/attachments/${recordType}/${recordId}`;

  const run = async (what, fn) => {
    setBusy(what);
    setError(null);
    try { await fn(); files.reload(); } catch (e) { setError(e); files.reload(); } finally { setBusy(null); }
  };
  const upload = (list) => list?.length && run('upload', async () => {
    const form = new FormData();
    for (const f of list) form.append('file', f, f.name);
    await api.post(`${base}${tag ? `?tags=${encodeURIComponent(tag)}` : ''}`, form);
  });
  const linkFolder = (folderId) => api.post('/api/storage/gdrive/folder', { record_type: recordType, record_id: recordId, folder_id: folderId, tags });
  const attachPicked = async (picked) => {
    for (const f of picked.filter((x) => x.mimeType === FOLDER_MIME)) await linkFolder(f.id);
    const docs = picked.filter((x) => x.mimeType !== FOLDER_MIME);
    if (docs.length) await api.post(`${base}/drive`, { files: docs, tags });
  };
  const fromDrive = () => {
    if (!drive.data?.connected) { window.location.hash = '#/settings/drive'; return; }
    if (!drive.data.picker || googlePickerBlocked()) { setDialog('shared'); return; }
    run('drive', async () => attachPicked(await pickFromDrive()));
  };
  const addLink = async ({ url, name }) => {
    if (isFolderLink(url) && drive.data?.connected) await linkFolder(extractDriveId(url));
    else await api.post(`${base}/link`, { url, name, tags });
    files.reload();
  };
  const remove = async (att) => {
    const elsewhere = ['gdrive-link', 'gdrive-folder'].includes(att.storage);
    if (!(await confirmDialog({
      title: elsewhere || att.storage === 'link' ? 'Remove from this record' : 'Delete file',
      message: elsewhere ? `Remove "${att.filename}" from this record? It stays in your Google Drive.` : att.storage === 'link' ? `Remove the link "${att.filename}"?` : `Delete "${att.filename}"?`,
      confirmLabel: elsewhere || att.storage === 'link' ? 'Remove' : 'Delete', cancelLabel: 'Cancel', danger: true,
    }))) return;
    run('remove', () => api.del(`/api/attachments/file/${att.id}`));
  };
  const menu = (a) => (
    <ActionsMenu icon="more" label={`Actions for ${a.filename}`} items={[
      a.storage !== 'gdrive-folder' && { label: 'Open', onClick: () => openAttachment(a).catch(setError) },
      canWrite && { label: 'Rename', onClick: () => setDialog({ edit: a }) },
      ai.data?.aiAvailable && READ.includes(a.text_status) && { label: 'Review with AI', onClick: () => setReviewing(a.id) },
      canWrite && 'divider',
      canWrite && { label: ['local', 'gdrive'].includes(a.storage) ? 'Delete' : 'Remove', danger: true, onClick: () => remove(a) },
    ]} />
  );
  const add = (id, icon, label, onClick) => (
    <Button size="sm" className="w-full" disabled={!!busy} onClick={onClick}><Glyph name={icon} />{busy === id ? 'Adding…' : label}</Button>
  );

  return (
    <section
      aria-label={title}
      className={cx(compact ? 'panel-inset p-2.5 sm:p-3' : 'panel p-3 sm:p-4', dragging && 'border-brand bg-brand-soft/20')}
      onDragOver={(e) => { if (canWrite) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => { e.preventDefault(); setDragging(false); if (canWrite) upload(e.dataTransfer.files); }}
    >
      <div className="flex items-center gap-1.5">
        <Heading as="h2" size={compact ? 'label' : undefined} className="truncate">{title}</Heading>
        {rows.length > 0 && <span className="chip bg-paper tabular-nums text-muted">{rows.length}</span>}
        {canWrite && recordType === 'deal' && (
          <label className="ml-auto cursor-pointer text-xs font-medium text-brand hover:underline">
            Voice note
            <input className="hidden" type="file" accept="audio/*" capture="user" onChange={(e) => { upload([...e.target.files]); e.target.value = ''; }} />
          </label>
        )}
      </div>
      {canWrite && (
        <div className={"mt-2 grid grid-cols-[repeat(auto-fit,minmax(7.5rem,1fr))] gap-1.5"}>
          {add('upload', 'clip', 'Upload', () => uploadRef.current?.click())}
          {session.isOwner && add('drive', 'external', 'Google Drive', fromDrive)}
          {add('link', 'link', 'Add link', () => setDialog('link'))}
          {add('photo', 'camera', 'Take photo', () => photoRef.current?.click())}
          <input ref={uploadRef} type="file" multiple className="hidden" onChange={(e) => { upload([...e.target.files]); e.target.value = ''; }} />
          <input ref={photoRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { upload([...e.target.files]); e.target.value = ''; }} />
        </div>
      )}
      {(error || files.error) && <div className="mt-2"><Notice tone="danger">{(error || files.error).message}</Notice></div>}
      {(rows.length > 4 || q) && (
        <Input size="sm" type="search" aria-label="Search inside documents" placeholder="Search inside documents" value={q} onChange={(e) => setQ(e.target.value)} className="mt-2 w-full" />
      )}
      <div className="mt-2">
        {found ? (found.length ? (
          <ul className="divide-y divide-line">
            {found.map((h) => (
              <li key={h.id} className="py-1.5">
                <TextButton className="text-left" onClick={() => openAttachment(h).catch(setError)}>{h.filename}</TextButton>
                {h.record_type !== recordType && <span className="ml-1.5 text-2xs text-muted">from {h.record_type}</span>}
                {h.passages?.slice(0, 2).map((p, i) => <p key={i} className="mt-0.5 line-clamp-2 text-2xs text-muted">…{p}…</p>)}
              </li>
            ))}
          </ul>
        ) : <p className="text-xs text-muted">Nothing matches “{q.trim()}”.</p>)
          : files.loading && !files.data ? <Spinner label="Loading…" />
          : rows.length ? (
            <ul className="divide-y divide-line">
              {rows.map((a) => (isDriveFolder(a)
                ? <FolderRow key={a.id} att={a} isOwner={session.isOwner} menu={menu(a)} />
                : (
                  <li key={a.id} className="py-1.5">
                    <div className="flex items-center gap-2">
                      <FileThumb att={a} />
                      <button type="button" title={a.filename} onClick={() => openAttachment(a).catch(setError)} className="min-w-0 flex-1 text-left">
                        <span className="block truncate text-sm font-medium text-ink hover:text-brand">{a.filename}</span>
                        <span className="block truncate text-2xs text-muted">{fileNote(a, tag)}</span>
                      </button>
                      {menu(a)}
                    </div>
                    {reviewing === a.id && <Insights config={ai.data} attachment={a.id} projectId={recordType === 'project' ? recordId : null} />}
                  </li>
                )))}
            </ul>
          ) : <p className="text-xs text-muted">{empty}</p>}
      </div>
      {dialog === 'link' && <LinkModal onClose={() => setDialog(null)} onSave={addLink} />}
      {dialog?.edit && <RenameModal file={dialog.edit} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); files.reload(); }} />}
      {dialog === 'shared' && <SharedDriveModal phone={drive.data.picker && googlePickerBlocked()} readsAll={drive.data.previews} onClose={() => setDialog(null)} onPick={async (picked) => { await attachPicked(picked); files.reload(); }} />}
    </section>
  );
}

const READ = ['ok', 'ocr'];
const FROM = { 'gdrive-link': 'Google Drive', gdrive: 'Copied to Drive' };
function fileNote(a, hideTag) {
  return [
    a.storage === 'link' ? hostOf(a.link_url) : formatSize(a.size),
    a.created_at && dayMonth(a.created_at.slice(0, 10)),
    FROM[a.storage],
    a.text_status === 'ocr_pending' && 'Reading the scan…',
    ...(a.tags || []).filter((t) => t !== hideTag),
  ].filter(Boolean).join(' · ');
}
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'Link'; } };

function FileThumb({ att }) {
  return att.storage === 'link' ? <Glyph name="link" className="text-muted" /> : <CompactThumb att={att} />;
}

/** Save, with the reason shown if it fails and the box left open. */
function useSave(fn) {
  const [state, set] = useState({ busy: false, error: null });
  return { ...state, save: async () => {
    set({ busy: true, error: null });
    try { await fn(); } catch (error) { set({ busy: false, error }); }
  } };
}

function LinkModal({ onClose, onSave }) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const { busy, error, save } = useSave(async () => { await onSave({ url: url.trim(), name: name.trim() }); onClose(); });
  return (
    <Modal open title="Add link" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || !url.trim()} onClick={save}>{busy ? 'Adding…' : 'Add'}</Button></>}>
      <div className="space-y-3">
        <TextInput label="Web address" type="url" inputMode="url" placeholder="https://" value={url} onChange={setUrl} autoFocus />
        <TextInput label="Name (optional)" value={name} onChange={setName} />
        {error && <Notice tone="danger">{error.message}</Notice>}
      </div>
    </Modal>
  );
}

function RenameModal({ file, onClose, onSaved }) {
  const [name, setName] = useState(file.filename);
  const [tags, setTags] = useState((file.tags || []).join(', '));
  const { busy, error, save } = useSave(async () => { await api.patch(`/api/attachments/file/${file.id}`, { filename: name, tags: tags.split(',') }); onSaved(); });
  return (
    <Modal open title="Rename" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || !name.trim()} onClick={save}>{busy ? 'Saving…' : 'Save'}</Button></>}>
      <div className="space-y-3">
        <TextInput label="Name" value={name} onChange={setName} autoFocus />
        <TextInput label="Tags (optional, with commas between)" placeholder="certificate, gas" value={tags} onChange={setTags} />
        {error && <Notice tone="danger">{error.message}</Notice>}
      </div>
    </Modal>
  );
}

/**
 * NectarOS's own list of Drive files, read through the server's sign-in. Used until the Google picker is
 * set up, and on iPhones and iPads, which block the picker (`phone`). It lists every file when NectarOS
 * may read the Drive (`readsAll`), otherwise only those it saved or you picked before.
 */
function SharedDriveModal({ phone, readsAll, onClose, onPick }) {
  const [kind, setKind] = useState('file');
  const [input, setInput] = useState('');
  const [folderInput, setFolderInput] = useState('');
  const [query, search] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const results = useLoad(
    () => api.get('/api/storage/gdrive/files', { ...query, ...(kind === 'folder' ? { kind: 'folder' } : {}) }),
    JSON.stringify({ ...query, kind }),
  );

  const attach = async (id, itemKind = kind) => {
    setBusy(true);
    setError('');
    try {
      await onPick([{ id, ...(itemKind === 'folder' ? { mimeType: FOLDER_MIME } : {}) }]);
      onClose();
    } catch (e) {
      setError(e.message || 'Could not attach from Google Drive.');
      setBusy(false);
    }
  };

  // Google's sign-in page replaces this one, and comes back to Settings › Google Drive.
  const allowAll = async () => {
    setBusy(true);
    setError('');
    try { window.location.href = (await api.post('/api/storage/gdrive/connect', { previews: true })).url; }
    catch (e) { setError(e.message); setBusy(false); }
  };

  const attachManualFolder = async (e) => {
    e.preventDefault();
    const id = extractDriveId(folderInput);
    if (!id) {
      setError('Enter a valid Google Drive folder URL or folder ID.');
      return;
    }
    await attach(id, 'folder');
  };

  return (
    <Modal open title="Google Drive files & folders" onClose={onClose}>
      <div className="space-y-3 text-left">
        <div className="flex items-center justify-between gap-2">
          <Segmented size="sm" label="Show" value={kind} onChange={(k) => { setKind(k); search({}); }} options={[{ value: 'file', label: 'Files' }, { value: 'folder', label: 'Folders' }]} />
          <a className="text-xs text-brand underline" href="#/settings/drive">
            Drive settings
          </a>
        </div>

        {phone && !readsAll ? (
          <Notice>
            <p>iPhones and iPads block Google’s own file window, so this lists only files NectarOS saved or that you picked on a computer.</p>
            <p className="mt-1">To see your whole Drive here, let NectarOS read it. Google asks you to agree first, and you can turn it off in Drive settings.</p>
            <Button size="sm" className="mt-2" disabled={busy} onClick={allowAll}>Show my whole Drive</Button>
          </Notice>
        ) : !readsAll && (
          <p className="text-xs text-muted">
            Items already accessible through your Google sign-in. To link any Drive folder directly, paste its URL or ID at the bottom.
          </p>
        )}

        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            search({ q: input.trim() });
          }}
        >
          <TextInput
            className="min-w-0 flex-1"
            label={kind === 'folder' ? 'Find a folder by name' : 'Find a file by name'}
            value={input}
            onChange={setInput}
          />
          <Button type="submit" size="sm">
            Find
          </Button>
        </form>

        {(error || results.error) && <Notice tone="danger">{error || results.error.message}</Notice>}
        {results.loading && <p role="status" className="text-xs text-muted">Loading…</p>}
        {results.data && (
          <>
            {!results.data.files.length && (
              <p className="text-xs text-muted">
                No matching {kind === 'folder' ? 'folders' : 'files'} on this page.
              </p>
            )}
            <ul className="max-h-[40vh] divide-y divide-line overflow-y-auto">
              {results.data.files.map((file) => (
                <li key={file.id} className="flex items-center justify-between gap-2 py-1.5 text-xs">
                  <span className="flex min-w-0 items-center gap-1.5">
                    {file.mimeType === FOLDER_MIME ? <FolderIcon /> : <FileIcon />}
                    <span className="truncate font-medium" title={file.name}>{file.name}</span>
                  </span>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => attach(file.id, file.mimeType === FOLDER_MIME ? 'folder' : 'file')}
                  >
                    {file.mimeType === FOLDER_MIME ? 'Link folder' : 'Attach'}
                  </Button>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              {query.pageToken && (
                <Button size="sm" onClick={() => search({ q: query.q })}>
                  First page
                </Button>
              )}
              {results.data.nextPageToken && (
                <Button size="sm" onClick={() => search({ ...query, pageToken: results.data.nextPageToken })}>
                  Next
                </Button>
              )}
            </div>
          </>
        )}

        <form className="flex items-end gap-2" onSubmit={attachManualFolder}>
          <TextInput
            className="min-w-0 flex-1"
            label="Link Drive folder by URL or ID"
            placeholder="https://drive.google.com/drive/folders/…"
            value={folderInput}
            onChange={setFolderInput}
          />
          <Button type="submit" size="sm" variant="primary" disabled={busy || !folderInput.trim()}>
            Link folder
          </Button>
        </form>
      </div>
    </Modal>
  );
}

export default RecordFiles;
