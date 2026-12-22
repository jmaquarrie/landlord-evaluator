import { useEffect, useRef, useState } from 'react';
import { Button, Modal, Notice, Spinner, Tag, TextInput, cx } from '../components/ui.jsx';
import { apiBase, getServerConfig } from '../state/sync.js';
import { api, openAttachment, useLoad } from './api.js';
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
        reject(new Error('Google Picker failed to load. Use shared Drive items or paste a folder link instead.'));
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
async function pickFromDrive({ foldersOnly = false } = {}) {
  const cfg = await api.get('/api/storage/gdrive/picker');
  await loadPicker();
  const g = window.google.picker;
  return new Promise((resolve, reject) => {
    const view = foldersOnly
      ? new g.DocsView(g.ViewId.FOLDERS)
          .setIncludeFolders(true)
          .setSelectFolderEnabled(true)
          .setMimeTypes(FOLDER_MIME)
      : new g.DocsView(g.ViewId.DOCS).setIncludeFolders(true).setSelectFolderEnabled(false);
    const builder = new g.PickerBuilder()
      .addView(view)
      .setOAuthToken(cfg.token)
      .setDeveloperKey(cfg.apiKey.trim())
      .setAppId(cfg.appId.trim())
      .setOrigin(window.location.origin)
      .setTitle(foldersOnly ? 'Link a Google Drive folder' : 'Attach from Google Drive')
      .setCallback((data) => {
        if ([g.Action.PICKED,g.Action.CANCEL,'error'].includes(data.action) || data.error) removeClose();
        if (data.action === g.Action.PICKED) {
          resolve(data.docs.map((d) => ({ id: d.id, name: d.name, mimeType: d.mimeType })));
        } else if (data.action === g.Action.CANCEL) {
          resolve([]);
        } else if (data.action === 'error' || data.error) {
          reject(
            new Error(
              'Google Picker could not open. Check Settings › Google Drive, or paste a folder URL/ID directly.',
            ),
          );
        }
      });
    if (!foldersOnly) {
      builder.addView(new g.DocsUploadView()).enableFeature(g.Feature.MULTISELECT_ENABLED);
    }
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
    <img src={url} alt="" className="h-7 w-7 shrink-0 rounded object-cover ring-1 ring-line" />
  ) : (
    <span className="h-7 w-7 shrink-0 rounded bg-line/60" aria-hidden="true" />
  );
}

function formatSize(bytes) {
  if (bytes == null) return null;
  if (bytes < 1024) return `${bytes} B`;
  const kb = Math.round(bytes / 1024);
  if (kb < 1024) return `${kb} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function FolderRow({ att, canWrite, isOwner, onRemove }) {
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
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-0.5 text-left hover:bg-paper"
          title={att.filename}
        >
          <span className="w-3 shrink-0 text-[10px] text-muted">{expanded ? '▾' : '▸'}</span>
          <FolderIcon />
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">{att.filename}</span>
        </button>
        <Tag tone="accent" className="px-1.5 py-0 text-[10px]">Drive folder</Tag>
        {att.tags?.map((t) => (
          <Tag key={t} className="px-1.5 py-0 text-[10px]">{t}</Tag>
        ))}
        <a
          href={driveUrl}
          target="_blank"
          rel="noreferrer"
          className="shrink-0 text-[11px] font-medium text-brand hover:underline"
        >
          Open in Drive ↗
        </a>
        {canWrite && (
          <button
            type="button"
            onClick={() => onRemove(att)}
            aria-label={`Unlink folder ${att.filename}`}
            title="Unlink folder"
            className="ml-0.5 rounded px-1.5 py-0.5 text-xs text-muted hover:bg-rose-50 hover:text-rose-700"
          >
            ×
          </button>
        )}
      </div>

      {expanded && (
        <div className="ml-5 mt-1.5 rounded border border-line bg-paper/50 px-2.5 py-2">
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
              <button type="button" onClick={loadFolder} className="font-medium text-brand underline">
                Try again
              </button>
            </div>
          ) : !contents?.length ? (
            <div className="flex items-center justify-between text-xs text-muted">
              <span>No files found in this folder.</span>
              <button type="button" onClick={loadFolder} className="text-brand hover:underline">
                Refresh
              </button>
            </div>
          ) : (
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] text-muted">
                <span>{contents.length} item{contents.length === 1 ? '' : 's'}</span>
                <button type="button" onClick={loadFolder} className="text-brand hover:underline">
                  Refresh
                </button>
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
                      <span className="shrink-0 text-[11px] tabular-nums text-muted">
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

/**
 * Compact file and Google Drive folder box for Projects, Compliance and Properties.
 */
export function RecordFiles({
  recordType,
  recordId,
  canWrite = true,
  title = 'Documents and photos',
  compact = false,
  tag = null, // only show files with this tag, and add it to new ones
  empty = 'No files or Drive folders attached yet.',
}) {
  const session = useSession();
  const files = useLoad(() => api.get(`/api/attachments/${recordType}/${recordId}`), `${recordType}/${recordId}`);
  const drive = useLoad(
    () => (session.isOwner ? api.get('/api/storage/status').catch(() => null) : Promise.resolve(null)),
    'storage-status',
  );
  const inputRef = useRef(null);
  const [tags, setTags] = useState('');
  const [showTags, setShowTags] = useState(false);
  const [showFolderInput, setShowFolderInput] = useState(false);
  const [folderUrl, setFolderUrl] = useState('');
  const [sharedMode, setSharedMode] = useState(null); // null | 'file' | 'folder'
  const [q, setQ] = useState('');
  const [hits, setHits] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setHits(null);
      return undefined;
    }
    let live = true;
    setHits(null);
    const t = setTimeout(() => {
      api
        .get('/api/documents/search', { q: term, record_type: recordType, record_id: recordId, limit: 20 })
        .then((rows) => {
          if (live) setHits(rows);
        })
        .catch((e) => {
          if (live) {
            setHits([]);
            setError(e.message || 'Search failed');
          }
        });
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, recordType, recordId]);

  const parsedTags = () => [...new Set([tag, ...tags.split(',').map((x) => x.trim())].filter(Boolean))];
  const rows = (files.data || []).filter((a) => !tag || a.tags?.includes(tag));
  const found = tag ? hits?.filter((h) => rows.some((a) => a.id === h.id)) : hits;

  const upload = async (list) => {
    if (!list?.length) return;
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      for (const f of list) form.append('file', f, f.name);
      const qs = parsedTags().length ? `?tags=${encodeURIComponent(parsedTags().join(','))}` : '';
      await api.post(`/api/attachments/${recordType}/${recordId}${qs}`, form);
      files.reload();
    } catch (e) {
      setError(e.message || 'Upload failed');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const attachPickedFiles = async (picked) => {
    if (!picked?.length) return;
    await api.post(`/api/attachments/${recordType}/${recordId}/drive`, { files: picked, tags: parsedTags() });
    files.reload();
  };

  const linkFolderId = async (rawInput) => {
    const id = extractDriveId(rawInput);
    if (!id) {
      setError('Enter a valid Google Drive folder URL or folder ID.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.post('/api/storage/gdrive/folder', {
        record_type: recordType,
        record_id: recordId,
        folder_id: id,
        tags: parsedTags(),
      });
      setFolderUrl('');
      setShowFolderInput(false);
      files.reload();
    } catch (e) {
      setError(e.message || 'Could not link Drive folder.');
    } finally {
      setBusy(false);
    }
  };

  const canPicker = drive.data?.connected && drive.data?.picker;
  const driveConnected = !!drive.data?.connected;

  const onDriveFile = async () => {
    setError('');
    if (!canPicker) {
      setSharedMode('file');
      return;
    }
    setBusy(true);
    try {
      const picked = await pickFromDrive({ foldersOnly: false });
      if (picked.length) await attachPickedFiles(picked);
    } catch (e) {
      setError(e.message || 'Google Picker failed');
    } finally {
      setBusy(false);
    }
  };

  const onDriveFolder = async () => {
    setError('');
    if (!canPicker) {
      setShowFolderInput((v) => !v);
      return;
    }
    setBusy(true);
    try {
      const picked = await pickFromDrive({ foldersOnly: true });
      if (picked.length) {
        await api.post('/api/storage/gdrive/folder', {
          record_type: recordType,
          record_id: recordId,
          folder_id: picked[0].id,
          tags: parsedTags(),
        });
        files.reload();
      }
    } catch (e) {
      setError(e.message || 'Google Picker failed');
      setShowFolderInput(true);
    } finally {
      setBusy(false);
    }
  };

  const openFileItem = (a) => {
    if (a.storage === 'gdrive-link' && /^application\/vnd\.google-apps/.test(a.mime || '')) {
      window.open(`https://drive.google.com/file/d/${encodeURIComponent(a.drive_file_id)}/view`, '_blank', 'noopener');
      return Promise.resolve();
    }
    return openAttachment(a);
  };

  const remove = async (att) => {
    const folder = isDriveFolder(att);
    const isDrive = att.storage === 'gdrive-link';
    const msg = folder
      ? `Unlink folder "${att.filename}" from this record? The folder and its files stay in your Google Drive.`
      : isDrive
        ? `Remove "${att.filename}" from this record? It stays in your Google Drive.`
        : `Delete "${att.filename}"?`;
    if (!(await confirmDialog({
      title: folder ? 'Unlink folder' : isDrive ? 'Remove file from record' : 'Delete file',
      message: msg,
      confirmLabel: folder ? 'Unlink' : isDrive ? 'Remove' : 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    setError('');
    try {
      await api.del(`/api/attachments/file/${att.id}`);
      files.reload();
    } catch (e) {
      setError(e.message || 'Delete failed');
    }
  };

  const count = rows.length;
  const wrapperClass = compact
    ? 'rounded-lg border border-line bg-white p-2.5'
    : 'rounded-lg border border-line bg-white p-2.5 sm:p-3';

  return (
    <section
      className={cx(wrapperClass, dragging && 'border-brand bg-brand-soft/20')}
      onDragOver={(e) => {
        if (!canWrite) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (canWrite) upload(e.dataTransfer.files);
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <h3 className="truncate text-xs font-semibold uppercase tracking-wide text-ink">{title}</h3>
          {count > 0 && (
            <span className="rounded-full bg-paper px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-muted">
              {count}
            </span>
          )}
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-1">
            <Button size="sm" disabled={busy} onClick={() => inputRef.current?.click()}>
              {busy ? 'Working…' : 'Upload'}
            </Button>
            {session.isOwner && driveConnected && (
              <>
                <Button size="sm" disabled={busy} onClick={onDriveFile}>
                  Drive file
                </Button>
                <Button size="sm" disabled={busy} onClick={onDriveFolder}>
                  Drive folder
                </Button>
              </>
            )}
            <button
              type="button"
              onClick={() => setShowTags((v) => !v)}
              className={cx(
                'rounded px-1.5 py-1 text-[11px] font-medium transition',
                showTags || tags.trim() ? 'bg-brand-soft text-brand' : 'text-muted hover:bg-paper hover:text-ink',
              )}
              title="Add tags to uploaded or linked items"
            >
              + Tag
            </button>
            <input ref={inputRef} type="file" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
          </div>
        )}
      </div>

      {canWrite && recordType === 'deal' && (
        <div className="mt-1.5 flex items-center gap-3 text-xs text-brand">
          <label className="cursor-pointer hover:underline">
            Take photo
            <input className="hidden" type="file" accept="image/*" capture="environment" onChange={(e) => upload(e.target.files)} />
          </label>
          <label className="cursor-pointer hover:underline">
            Voice note
            <input className="hidden" type="file" accept="audio/*" capture="user" onChange={(e) => upload(e.target.files)} />
          </label>
        </div>
      )}

      {canWrite && showTags && (
        <div className="mt-2 flex items-center gap-2">
          <input
            type="text"
            aria-label="Tags for new files"
            placeholder="Tags (comma-separated, e.g. certificate, gas)"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            className="h-7 min-w-0 flex-1 rounded-md border border-line bg-paper/60 px-2 text-xs text-ink placeholder:text-muted/70 focus:border-brand focus:outline-none"
          />
        </div>
      )}

      {canWrite && session.isOwner && driveConnected && (showFolderInput || (!canPicker && sharedMode === 'folder')) && (
        <form
          className="mt-2 flex flex-wrap items-center gap-1.5 rounded-md border border-line bg-paper/50 p-2"
          onSubmit={(e) => {
            e.preventDefault();
            linkFolderId(folderUrl);
          }}
        >
          <input
            type="text"
            aria-label="Google Drive folder URL or ID"
            placeholder="Paste Google Drive folder URL or ID…"
            value={folderUrl}
            onChange={(e) => setFolderUrl(e.target.value)}
            className="h-7 min-w-0 flex-1 rounded border border-line bg-white px-2 text-xs text-ink placeholder:text-muted/70 focus:border-brand focus:outline-none"
          />
          <Button type="submit" size="sm" variant="primary" disabled={busy || !folderUrl.trim()}>
            Link folder
          </Button>
          <Button size="sm" onClick={() => setSharedMode('folder')}>
            Browse shared
          </Button>
          <button
            type="button"
            onClick={() => setShowFolderInput(false)}
            className="px-1 text-xs text-muted hover:text-ink"
            aria-label="Close folder input"
          >
            ✕
          </button>
        </form>
      )}

      {canWrite && session.isOwner && drive.data && !driveConnected && (
        <p className="mt-1.5 text-[11px] text-muted">
          Drop files here to upload, or{' '}
          <a className="text-brand underline" href="#/settings/drive">
            connect Google Drive
          </a>
          .
        </p>
      )}

      {canWrite && session.isOwner && driveConnected && !showFolderInput && (
        <div className="mt-1 flex items-center justify-between text-[11px] text-muted">
          <span>Drop files anywhere on this box</span>
          <button
            type="button"
            onClick={() => setShowFolderInput(true)}
            className="text-brand hover:underline"
          >
            Paste folder URL/ID
          </button>
        </div>
      )}

      {(error || files.error) && (
        <div className="mt-2">
          <Notice tone="danger">{error || files.error.message}</Notice>
        </div>
      )}

      {(count > 2 || q) && (
        <input
          type="search"
          aria-label="Search inside documents"
          placeholder="Search inside documents…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="mt-2 h-8 w-full rounded-md border border-line bg-paper/70 px-2.5 text-xs placeholder:text-muted/70 focus:border-brand focus:bg-white focus:outline-none"
        />
      )}

      <div className="mt-2">
        {found ? (
          found.length ? (
            <ul className="divide-y divide-line">
              {found.map((h) => (
                <li key={h.id} className="py-1.5">
                  <button
                    type="button"
                    className="text-left text-xs font-medium text-brand hover:underline"
                    onClick={() => openAttachment(h).catch((e) => setError(e.message))}
                  >
                    {h.filename}
                  </button>
                  {h.record_type !== recordType && (
                    <span className="ml-1.5 text-[11px] text-muted">from {h.record_type}</span>
                  )}
                  {h.passages?.slice(0, 2).map((p, i) => (
                    <p key={i} className="mt-0.5 line-clamp-2 text-[11px] text-muted">
                      …{p}…
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted">Nothing matches “{q.trim()}”.</p>
          )
        ) : files.loading ? (
          <div className="py-2"><Spinner label="Loading…" /></div>
        ) : count > 0 ? (
          <ul className="divide-y divide-line">
            {rows.map((a) =>
              isDriveFolder(a) ? (
                <FolderRow
                  key={a.id}
                  att={a}
                  canWrite={canWrite}
                  isOwner={session.isOwner}
                  onRemove={remove}
                />
              ) : (
                <li key={a.id} className="flex items-center gap-2 py-1.5">
                  <CompactThumb att={a} />
                  <button
                    type="button"
                    title={a.filename}
                    className="min-w-0 flex-1 truncate text-left text-xs font-medium text-brand hover:underline"
                    onClick={() => openFileItem(a).catch((e) => setError(e.message))}
                  >
                    {a.filename}
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    {a.tags?.filter((t) => t !== tag).map((t) => (
                      <Tag key={t} className="px-1.5 py-0 text-[10px]">{t}</Tag>
                    ))}
                    {a.storage === 'gdrive-link' ? (
                      <Tag tone="accent" className="px-1.5 py-0 text-[10px]" title="Linked from your Google Drive">
                        From Drive
                      </Tag>
                    ) : (
                      a.drive_file_id && (
                        <Tag tone="success" className="px-1.5 py-0 text-[10px]" title="A copy is in Google Drive">
                          Drive
                        </Tag>
                      )
                    )}
                    {a.text_status === 'ocr_pending' && (
                      <Tag className="px-1.5 py-0 text-[10px]">Reading…</Tag>
                    )}
                    {a.text_status === 'no_text' && (
                      <Tag className="px-1.5 py-0 text-[10px]">No text</Tag>
                    )}
                  </div>
                  <span className="hidden shrink-0 text-[11px] tabular-nums text-muted sm:inline">
                    {formatSize(a.size) ? `${formatSize(a.size)} · ` : ''}
                    {a.created_at ? dayMonth(a.created_at.slice(0, 10)) : ''}
                  </span>
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => remove(a)}
                      aria-label={`Delete ${a.filename}`}
                      title="Delete"
                      className="rounded px-1.5 py-0.5 text-xs text-muted hover:bg-rose-50 hover:text-rose-700"
                    >
                      ×
                    </button>
                  )}
                </li>
              ),
            )}
          </ul>
        ) : (
          <p className="text-xs text-muted">{empty}</p>
        )}
      </div>

      {sharedMode && (
        <SharedDriveModal
          initialKind={sharedMode}
          onClose={() => setSharedMode(null)}
          onPick={attachPickedFiles}
          onPickFolder={async (id) => {
            await api.post('/api/storage/gdrive/folder', {
              record_type: recordType,
              record_id: recordId,
              folder_id: id,
              tags: parsedTags(),
            });
            files.reload();
          }}
        />
      )}
    </section>
  );
}

function SharedDriveModal({ onClose, onPick, onPickFolder, initialKind = 'file' }) {
  const [kind, setKind] = useState(initialKind === 'folder' ? 'folder' : 'file');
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
      if (itemKind === 'folder' && onPickFolder) {
        await onPickFolder(id);
      } else {
        await onPick([{ id }]);
      }
      onClose();
    } catch (e) {
      setError(e.message || 'Could not attach from Google Drive.');
      setBusy(false);
    }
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
          <div className="inline-flex rounded-md border border-line bg-paper p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setKind('file');
                search({});
              }}
              className={cx('rounded px-2.5 py-1 font-medium', kind === 'file' ? 'bg-ink text-white' : 'text-muted')}
            >
              Files
            </button>
            <button
              type="button"
              onClick={() => {
                setKind('folder');
                search({});
              }}
              className={cx('rounded px-2.5 py-1 font-medium', kind === 'folder' ? 'bg-ink text-white' : 'text-muted')}
            >
              Folders
            </button>
          </div>
          <a className="text-xs text-brand underline" href="#/settings/drive">
            Drive settings
          </a>
        </div>

        <p className="text-xs text-muted">
          Items already accessible through your Google sign-in. To link any Drive folder directly, paste its URL or ID below.
        </p>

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

        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            search({ q: input.trim() });
          }}
        >
          <TextInput
            className="min-w-0 flex-1"
            label={kind === 'folder' ? 'Find shared folder' : 'Find shared file'}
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
      </div>
    </Modal>
  );
}

/**
 * Dual-mode component:
 * - When `recordType` and `recordId` are passed, renders the compact RecordFiles panel.
 * - When `onClose` and `onPick` are passed (from components.jsx), renders the Drive picker modal.
 */
export default function DriveFiles(props) {
  if (props.recordType && props.recordId) {
    return <RecordFiles {...props} />;
  }
  return <SharedDriveModal {...props} />;
}
