import { syncCalendar } from '../calendarSync.js';
// Calendar sync: which Google calendar belongs to each owner (F-425), read by n8n from the owner's
// Google account (F-426), and pushing NectarOS events out.
import { useEffect, useState } from 'react';
import workflow from '../../../connectors/hermes-workshop/n8n-google-calendar-import.json?url';
import { Button, Heading, Modal, Notice, RefreshButton, Select, Tag, TextInput, Toggle } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { More } from './FormModal.jsx';

const when = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });

function Setup() {
  return (
    <ol className="list-decimal space-y-1.5 pl-5 text-sm">
      <li><a className="font-medium text-ink underline decoration-edge underline-offset-2" download="nectaros-google-calendar.json" href={workflow}>Download the n8n workflow</a> and import it into your n8n.</li>
      <li>On both Google steps, choose a Google Calendar sign-in, or create one. A Gmail sign-in does not cover calendars.</li>
      <li>On both NectarOS steps, choose the same Header Auth sign-in your other NectarOS workflows use.</li>
      <li>Run it once, then switch it on. Your calendars appear here.</li>
    </ol>
  );
}

export default function CalendarSync({ settings, onClose, onSynced }) {
  const outbound = settings?.calendar_sync || {};
  const google = useLoad(() => api.get('/api/calendar/google'), 'google-calendars');
  const [form, setForm] = useState(null); // { entities, others, webhookUrl }
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState(null);
  const [error, setError] = useState(null);
  const g = google.data;
  useEffect(() => {
    if (!g || form) return;
    setForm({
      entities: Object.fromEntries(g.entities.filter((e) => e.calendar).map((e) => [e.id, e.calendar])),
      others: Object.fromEntries(g.calendars.filter((c) => !c.entity_id).map((c) => [c.id, c.on])),
      webhookUrl: g.webhookUrl,
    });
  }, [g]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (key, fn) => {
    setBusy(key);
    setError(null);
    setMessage(null);
    try { setMessage(await fn()); } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const save = async () => { await api.put('/api/config/settings/calendar_google', { value: { ...form, webhookUrl: form.webhookUrl.trim() } }); };
  const taken = new Set(Object.values(form?.entities || {}));
  const choose = (id, calendar) => setForm((f) => {
    // One calendar belongs to one owner.
    const entities = Object.fromEntries(Object.entries(f.entities).filter(([e, c]) => e !== id && c !== calendar));
    return { ...f, entities: calendar ? { ...entities, [id]: calendar } : entities };
  });
  const connected = g?.accounts.length > 0;
  const loose = (g?.calendars || []).filter((c) => !taken.has(c.id));

  return (
    <Modal open wide title="Calendar sync" onClose={onClose} footer={
      <>
        <Button onClick={onClose}>Close</Button>
        {connected && !!form?.webhookUrl.trim() && (
          <RefreshButton disabled={!!busy} onClick={() => run('sync', async () => {
            await save();
            const result = await syncCalendar('inbound');
            if (!result.asked) throw new Error('No request sent. Check the Sync now address.');
            setTimeout(() => { google.reload(); onSynced(); }, 6000);
            return 'n8n accepted the calendar request. Events appear when the import finishes.';
          })} busy={busy === 'sync'} />
        )}
        <Button variant="primary" disabled={!!busy || !form} onClick={() => run('save', async () => { await save(); onSynced(); return 'Saved. It applies the next time n8n reads your calendars.'; })}>{busy === 'save' ? 'Saving…' : 'Save'}</Button>
      </>
    }>
      <div className="space-y-4">
        <ErrorNotice error={error || google.error} onRetry={google.error ? google.reload : undefined} />
        {message && <Notice tone="success">{message}</Notice>}
        {!g || !form ? !google.error && <Loading /> : (
          <>
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Heading size="label" info="Events in an owner’s calendar are marked as that owner’s. Google stays the original: change an event there and it changes here.">Google calendar for each owner</Heading>
                <Tag tone={connected ? 'success' : 'neutral'}>{connected ? 'Connected' : 'Not connected yet'}</Tag>
              </div>
              {connected
                ? <p className="text-xs text-muted">{g.accounts.map((a) => `${a.account}, last read ${when(a.seen_at)}`).join(' · ')}</p>
                : <Setup />}
              {g.entities.length === 0 && <p className="text-sm text-muted">Add an owner first, under Portfolio, Owners.</p>}
              <div className="grid gap-3 sm:grid-cols-2">
                {g.entities.map((e) => (
                  <Select key={e.id} label={e.name} disabled={!connected} value={form.entities[e.id] || ''} onChange={(v) => choose(e.id, v)}
                    options={[{ value: '', label: 'No calendar' }, ...g.calendars.map((c) => ({ value: c.id, label: c.name }))]} />
                ))}
              </div>
            </section>
            {connected && loose.length > 0 && (
              <section className="space-y-2 border-t border-line pt-3">
                <Heading size="label">Other calendars to show</Heading>
                <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                  {loose.map((c) => <Toggle key={c.id} label={c.name} checked={!!(form.others[c.id] ?? c.own)} onChange={(v) => setForm({ ...form, others: { ...form.others, [c.id]: v } })} />)}
                </div>
              </section>
            )}
            {g.calendars.filter((c) => c.last?.error).map((c) => <Notice key={c.id} tone="warning">{c.name} could not be read on {when(c.last.at)}: {c.last.error}. Its events are as they were.</Notice>)}
            {connected && (
              <More name="calendar-sync" label="Sync now address" hint={form.webhookUrl || undefined}><TextInput label="Sync now address" placeholder={g.suggestedUrl} value={form.webhookUrl} onChange={(webhookUrl) => setForm({ ...form, webhookUrl })}
                hint={`Usually ${g.suggestedUrl}`}
                info="n8n’s own address, never the NectarOS domain. It is the Production URL on the workflow’s Sync now step, but n8n can show the wrong start for it. Without it, calendars are still read every 15 minutes." /></More>
            )}
          </>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-ink">
              <span>Send NectarOS events to Google</span>
              <Tag tone={outbound.enabled ? 'success' : 'neutral'}>{outbound.enabled ? 'On' : 'Off'}</Tag>
            </div>
            <p className="mt-0.5 text-xs text-muted">Set up in <a href="#/settings/calendar" onClick={onClose} className="font-medium text-ink hover:underline">Settings › Calendar</a>.</p>
          </div>
          <Button disabled={!!busy || !outbound.enabled} onClick={() => run('push', async () => {
            const r = await syncCalendar('outbound');
            if (!r.ok && !r.skipped) throw new Error(`n8n replied HTTP ${r.status}. Check the last calendar execution before retrying.`);
            return r?.skipped ? r.reason : `Sent ${r?.viewings || 0} events and ${r?.tasks || 0} tasks to n8n.`;
          })}>{busy === 'push' ? 'Sending…' : 'Send now'}</Button>
        </div>
      </div>
    </Modal>
  );
}
