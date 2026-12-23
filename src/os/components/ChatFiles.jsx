// Files in the Ask box: picked, pasted or dropped, uploaded straight away, and sent with the message.
import { useRef, useState } from 'react';
import { Glyph, IconButton, cx } from '../../components/ui.jsx';
import { shrinkPhoto } from '../../lib/shrinkPhoto.js';
import { api, openAttachment } from '../api.js';

const MAX = 10;

/** The files waiting to go with the next message. */
export function useChatFiles(onError) {
  const [files, setFiles] = useState([]);
  const kept = useRef(new Set());
  const set = (key, change) => setFiles((list) => list.map((f) => (f.key === key ? { ...f, ...change } : f)));
  const add = (picked) => {
    const room = MAX - files.length;
    if (picked.length > room) onError(new Error(`Add up to ${MAX} files to a message.`));
    for (const file of [...picked].slice(0, Math.max(0, room))) {
      const key = crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;
      kept.current.add(key);
      setFiles((list) => [...list, { key, filename: file.name || 'Photo', uploading: true }]);
      (async () => {
        try {
          const form = new FormData();
          const small = await shrinkPhoto(file);
          form.append('file', small, small.name || 'photo.jpg');
          const [saved] = await api.post('/api/attachments/chat/pending', form);
          // Taken off while it was uploading.
          if (!kept.current.has(key)) { api.del(`/api/attachments/file/${saved.id}`).catch(() => {}); return; }
          set(key, { ...saved, uploading: false });
        } catch (e) {
          setFiles((list) => list.filter((f) => f.key !== key));
          onError(new Error(`${file.name || 'The photo'} was not added. ${e.message}`));
        }
      })();
    }
  };
  const remove = (f) => {
    kept.current.delete(f.key);
    setFiles((list) => list.filter((x) => x.key !== f.key));
    if (f.id) api.del(`/api/attachments/file/${f.id}`).catch(() => {});
  };
  return { files, add, remove, uploading: files.some((f) => f.uploading), clear: () => setFiles([]), restore: (list) => setFiles((now) => (now.length ? now : list)) };
}

/** The clip inside the message box. */
export function AddFiles({ disabled, onPick, className }) {
  const input = useRef(null);
  return (
    <>
      <IconButton icon="clip" label="Add files or photos" disabled={disabled} className={className} onClick={() => input.current?.click()} />
      <input ref={input} type="file" multiple hidden tabIndex={-1} aria-label="Files to add"
        onChange={(e) => { const picked = [...e.target.files]; e.target.value = ''; if (picked.length) onPick(picked); }} />
    </>
  );
}

const chip = 'inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md text-xs';

export function WaitingFiles({ files, onRemove }) {
  if (!files.length) return null;
  return (
    <ul aria-label="Files to send" className="mt-2 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
      {files.map((f) => (
        <li key={f.key} className={cx(chip, 'bg-surface pl-2 ring-1 ring-line')}>
          <Glyph name="clip" className="text-muted" />
          <span className="truncate">{f.filename}</span>
          {f.uploading && <span role="status" className="shrink-0 text-muted">Adding…</span>}
          <IconButton icon="close" label={`Take off ${f.filename}`} onClick={() => onRemove(f)} />
        </li>
      ))}
    </ul>
  );
}

/** Files on a message already sent. */
export function SentFiles({ files, onError }) {
  if (!files?.length) return null;
  return (
    <ul aria-label="Files sent" className="mt-1.5 flex flex-col items-start gap-1">
      {files.map((f) => (
        <li key={f.id} className="max-w-full">
          <button type="button" className={cx(chip, 'bg-white/10 px-2 py-1 text-left hover:bg-white/20')} onClick={() => openAttachment(f).catch(onError)}>
            <Glyph name="clip" /><span className="truncate">{f.filename}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
