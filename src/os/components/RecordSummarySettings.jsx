// How the AI is asked to sum up a property, deal, contact or company, and whether it does.
import { useState } from 'react';
import { Button, Card, Notice, TextArea, TextButton, Toggle } from '../../components/ui.jsx';
import { SUMMARY_PROMPT, SUMMARY_PROMPT_MOST } from '../../lib/recordSummary.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { useSession } from '../session.jsx';

export default function RecordSummarySettings() {
  const session = useSession();
  const settings = useLoad(() => api.get('/api/config/settings'), 'record-summary-settings');
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);
  const now = settings.data?.record_summary || {};
  const prompt = draft.prompt ?? (now.prompt || SUMMARY_PROMPT);
  const on = draft.on ?? !now.off;

  const save = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const own = prompt.trim();
      await api.put('/api/config/settings/record_summary', { value: { off: !on, prompt: own === SUMMARY_PROMPT ? '' : own } }); // the standard one is kept up to date
      await api.post('/api/review/record-summary/again', {});
      setSaved(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Summary on each record" info="AI writes a few sentences at the top of a property, deal, contact or company when you open it and something has changed, once a day at most. It is given that record’s dates, figures, notes, calls and email subjects. An answer with a figure it wasn’t given is not used.">
      {settings.loading ? <Loading /> : (
        <div className="space-y-3">
          <ErrorNotice error={error || settings.error} />
          <Toggle label="Sum up each record" checked={on} onChange={(v) => setDraft((d) => ({ ...d, on: v }))} />
          {on && <TextArea label="What to ask the AI" rows={5} maxLength={SUMMARY_PROMPT_MOST} disabled={!session.isAdmin || busy} value={prompt} onChange={(v) => setDraft((d) => ({ ...d, prompt: v }))} />}
          {saved && <Notice tone="success">{on ? 'Saved. Each summary is written again when you next open its page.' : 'Saved. Summaries are off.'}</Notice>}
          <div className="flex flex-wrap items-center justify-end gap-3">
            {on && prompt !== SUMMARY_PROMPT && <TextButton onClick={() => setDraft((d) => ({ ...d, prompt: SUMMARY_PROMPT }))}>Use the standard prompt</TextButton>}
            <Button disabled={!session.isAdmin || busy || !prompt.trim()} onClick={save}>{busy ? 'Saving…' : 'Save'}</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
