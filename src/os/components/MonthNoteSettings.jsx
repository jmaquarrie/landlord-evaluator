// How the AI is asked to write the month so far on Today (F-603).
import { useState } from 'react';
import { Button, Card, Notice, TextArea, TextButton } from '../../components/ui.jsx';
import { MONTH_PROMPT, MONTH_PROMPT_MOST } from '../../lib/monthNote.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { useSession } from '../session.jsx';

export default function MonthNoteSettings() {
  const session = useSession();
  const settings = useLoad(() => api.get('/api/config/settings'), 'month-note-settings');
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const [error, setError] = useState(null);
  const prompt = draft ?? (settings.data?.month_note?.prompt || MONTH_PROMPT);

  const save = async () => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const own = prompt.trim();
      await api.put('/api/config/settings/month_note', { value: { prompt: own === MONTH_PROMPT ? '' : own } }); // the standard one is kept up to date
      setNote(await api.post('/api/review/month-so-far', {}));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Month so far on Today" info="AI writes this once a day at 6am, beside your greeting. It only gets this month’s totals, and an answer with a figure it wasn’t given is not used.">
      {settings.loading ? <Loading /> : (
        <div className="space-y-3">
          <ErrorNotice error={error || settings.error} />
          <TextArea label="What to ask the AI" rows={5} maxLength={MONTH_PROMPT_MOST} disabled={!session.isAdmin || busy} value={prompt} onChange={setDraft} />
          {note && (note.by_ai && !note.problem
            ? <Notice tone="success">{note.words}</Notice>
            : <Notice tone="warning">{note.problem ? `Saved. ${note.problem}` : `Saved. ${note.words}`}</Notice>)}
          <div className="flex flex-wrap items-center justify-end gap-3">
            {prompt !== MONTH_PROMPT && <TextButton onClick={() => setDraft(MONTH_PROMPT)}>Use the standard prompt</TextButton>}
            <Button disabled={!session.isAdmin || busy || !prompt.trim()} onClick={save}>{busy ? 'Writing…' : 'Save and write it now'}</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
