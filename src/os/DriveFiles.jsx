import { useState } from 'react';
import { api, useLoad } from './api.js';
import { Button, Modal, Notice, TextInput } from '../components/ui.jsx';

export default function DriveFiles({ onClose, onPick }) {
  const [input, set] = useState('');
  const [query, search] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const results = useLoad(() => api.get('/api/storage/gdrive/files', query), JSON.stringify(query));
  const attach = async (id) => {
    setBusy(true);
    try {
      await onPick([{ id }]);
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal open title="Files shared with NectarOS" onClose={onClose}>
      <div className="space-y-3 text-left">
        <p className="text-sm text-muted">
          These files are already accessible through your Google sign-in. To grant access to another file, use the
          Google Picker or upload a copy.
        </p>
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            search({ q: input.trim() });
          }}
        >
          <TextInput className="min-w-0 flex-1" label="Filename" value={input} onChange={set} />
          <Button type="submit">Find files</Button>
        </form>
        {(error || results.error) && <Notice tone="danger">{error || results.error.message}</Notice>}
        {results.loading && <p role="status">Loading files…</p>}
        {results.data && (
          <>
            {!results.data.files.length && <p className="text-sm text-muted">No matching files on this page.</p>}
            <ul className="max-h-[48vh] divide-y divide-line overflow-y-auto">
              {results.data.files.map((file) => (
                <li key={file.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0 break-words">{file.name}</span>
                  <Button size="sm" disabled={busy} onClick={() => attach(file.id)}>
                    Attach
                  </Button>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              {query.pageToken && <Button onClick={() => search({ q: query.q })}>First page</Button>}
              {results.data.nextPageToken && (
                <Button onClick={() => search({ ...query, pageToken: results.data.nextPageToken })}>Next</Button>
              )}
            </div>
          </>
        )}
        <a className="text-sm text-teal underline" href="#/settings/drive">
          Check Google Picker settings
        </a>
      </div>
    </Modal>
  );
}
