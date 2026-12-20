import { useMemo, useState } from 'react';
import { Button, Card, Notice, Segmented, Select, Tag, TextArea, TextInput, Toggle, cx } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { useSession } from '../session.jsx';

const AI_DISCLOSURE_TEXT = "Hi, I'm an AI assistant calling on behalf of the property owner.";

const STATUS_TONE = {
  completed: 'success',
  running: 'accent',
  waiting: 'warning',
  scheduled: 'info',
  awaiting_approval: 'warning',
  failed: 'danger',
  cancelled: 'neutral',
  expired: 'danger',
  no_answer: 'warning',
  voicemail: 'warning',
};

function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-GB', {
    timeZone: 'Europe/London',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatAtSec(sec) {
  if (sec == null || Number.isNaN(Number(sec))) return '00:00';
  const s = Math.max(0, Math.floor(Number(sec)));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function TranscriptViewer({ transcript }) {
  if (!transcript || (Array.isArray(transcript) && transcript.length === 0)) {
    return <p className="text-xs text-muted">No transcript recorded yet.</p>;
  }
  if (typeof transcript === 'string') {
    return <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-paper p-2.5 text-xs text-ink">{transcript}</pre>;
  }
  if (!Array.isArray(transcript)) {
    return <pre className="max-h-60 overflow-auto rounded-lg border border-line bg-paper p-2.5 text-xs text-ink">{JSON.stringify(transcript, null, 2)}</pre>;
  }
  return (
    <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-lg border border-line bg-paper/60 p-2.5">
      {transcript.map((turn, idx) => {
        const speaker = turn.speaker || turn.role || 'Speaker';
        const isAi = /ai|assistant|bot|agent/i.test(String(speaker));
        const text = turn.text || turn.message || turn.content || '';
        return (
          <div key={idx} className="flex gap-2 text-xs leading-snug">
            <span className="w-11 shrink-0 font-mono text-[10.5px] tabular-nums text-muted">
              {turn.atSec != null ? formatAtSec(turn.atSec) : turn.time || `#${idx + 1}`}
            </span>
            <span className={cx('w-16 shrink-0 truncate font-semibold', isAi ? 'text-teal' : 'text-ink')}>
              {isAi ? 'AI' : speaker}
            </span>
            <span className="min-w-0 flex-1 whitespace-pre-wrap text-ink/90">{text}</span>
          </div>
        );
      })}
    </div>
  );
}

function autonomousActionsOf(item) {
  const actions = [];
  if (Array.isArray(item.actions_taken)) {
    for (const a of item.actions_taken) {
      if (typeof a === 'string') actions.push({ label: a, href: null });
      else if (a && typeof a === 'object') actions.push({ label: a.label || a.title || a.type || 'Action', href: a.href || (a.type === 'calendar' ? '#/viewings' : null) });
    }
  }
  const calEvents = item.calendarEvents || item.calendar_events || (item.calendar_event ? [item.calendar_event] : []);
  if (Array.isArray(calEvents) && calEvents.length > 0) {
    for (const ev of calEvents) {
      actions.push({
        label: ev?.title ? `Calendar meeting added: ${ev.title}` : 'Calendar meeting added',
        href: ev?.id ? `#/viewings/${encodeURIComponent(ev.id)}` : '#/viewings',
      });
    }
  } else if (item.output?.calendarEventId || item.extracted?.booked || item.extracted?.meetingBooked) {
    actions.push({ label: 'Calendar meeting added', href: '#/viewings' });
  }
  return actions;
}

function OneShotCallScreen() {
  const session = useSession();
  const { deals } = useStore();

  const data = useLoad(async () => {
    const [contacts, properties, runs, calls, killSwitch] = await Promise.all([
      api.get('/api/contacts', { limit: 5000, sort: 'name' }).catch(() => []),
      api.get('/api/properties', { limit: 5000, sort: 'name' }).catch(() => []),
      api.get('/api/runs', { one_shot: 'true', limit: 30 }).catch(() => []),
      api.get('/api/calls', { direction: 'outbound', limit: 30 }).catch(() => []),
      api.get('/api/settings/kill-switch').catch(() => ({ enabled: false })),
    ]);
    return { contacts, properties, runs, calls, killSwitch };
  }, 'call-page-init');

  const contacts = data.data?.contacts || [];
  const properties = data.data?.properties || [];
  const killSwitch = data.data?.killSwitch || { enabled: false };

  // Contact selection / inline create
  const [contactMode, setContactMode] = useState('existing');
  const [contactQuery, setContactQuery] = useState('');
  const [contactId, setContactId] = useState('');
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newCompany, setNewCompany] = useState('');
  const [newEmail, setNewEmail] = useState('');

  // Linked record
  const [propertyId, setPropertyId] = useState('');
  const [dealId, setDealId] = useState('');

  // Goal & AI script
  const [goal, setGoal] = useState('');
  const [script, setScript] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [draftNote, setDraftNote] = useState(null);

  // Guardrails
  const [maxDurationMins, setMaxDurationMins] = useState('5');
  const [maxSpendGbp, setMaxSpendGbp] = useState('2');
  const [mayCommit, setMayCommit] = useState(false);

  // Schedule & Retry
  const [scheduleMode, setScheduleMode] = useState('now');
  const [scheduledFor, setScheduledFor] = useState('');
  const [retryCount, setRetryCount] = useState('1');
  const [retryIntervalMins, setRetryIntervalMins] = useState('30');

  // Submit & expanded transcript state
  const [submitting, setSubmitting] = useState(false);
  const [submitNotice, setSubmitNotice] = useState(null);
  const [error, setError] = useState(null);
  const [openTranscriptId, setOpenTranscriptId] = useState(null);

  const filteredContacts = useMemo(() => {
    const q = contactQuery.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter((c) =>
      [c.name, c.phone, c.company, c.email, c.kind].some((v) => String(v || '').toLowerCase().includes(q)),
    );
  }, [contacts, contactQuery]);

  const selectedContact = contacts.find((c) => c.id === contactId) || null;
  const doNotCallFlagged = contactMode === 'existing' && Boolean(selectedContact?.do_not_call);

  const recentItems = useMemo(() => {
    const runs = Array.isArray(data.data?.runs) ? data.data.runs : [];
    const calls = Array.isArray(data.data?.calls) ? data.data.calls : [];
    const callsByRun = new Map();
    for (const c of calls) {
      if (c.run_id && !callsByRun.has(c.run_id)) callsByRun.set(c.run_id, c);
    }
    const oneShotRuns = runs.filter(
      (r) => r.one_shot === true || String(r.recipe_slug || '').includes('one-shot') || r.inputs?.one_shot === true || r.inputs?.goal,
    );
    const seenCallIds = new Set();
    const out = [];

    for (const r of oneShotRuns) {
      const linkedCall = r.call || callsByRun.get(r.id) || null;
      if (linkedCall?.id) seenCallIds.add(linkedCall.id);
      out.push({
        id: `run-${r.id}`,
        runId: r.id,
        callId: linkedCall?.id || null,
        status: linkedCall?.status || r.status || 'running',
        contactName: linkedCall?.contact_name || r.inputs?.contactName || r.inputs?.contact_name || linkedCall?.to_number || r.inputs?.to || 'Outbound call',
        phone: linkedCall?.to_number || r.inputs?.to || r.inputs?.phone || '',
        propertyName: linkedCall?.property_name || r.property_name || null,
        startedAt: linkedCall?.started_at || r.started_at || r.created_at,
        summary: linkedCall?.summary || r.output?.summary || r.inputs?.goal || r.recipe_name || 'AI call',
        transcript: linkedCall?.transcript || r.output?.transcript || null,
        actions_taken: r.output?.actions_taken || linkedCall?.actions_taken || null,
        calendarEvents: r.calendarEvents || r.output?.calendarEvents || null,
        output: r.output || null,
        extracted: linkedCall?.extracted || null,
      });
    }

    for (const c of calls) {
      if (seenCallIds.has(c.id) || (c.run_id && oneShotRuns.some((r) => r.id === c.run_id))) continue;
      out.push({
        id: `call-${c.id}`,
        runId: c.run_id || null,
        callId: c.id,
        status: c.status || 'completed',
        contactName: c.contact_name || c.to_number || 'Outbound call',
        phone: c.to_number || '',
        propertyName: c.property_name || null,
        startedAt: c.started_at || c.created_at,
        summary: c.summary || 'Outbound AI call',
        transcript: c.transcript || null,
        actions_taken: c.actions_taken || null,
        calendarEvents: c.calendar_events || null,
        extracted: c.extracted || null,
      });
    }

    return out.sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || ''))).slice(0, 20);
  }, [data.data?.runs, data.data?.calls]);

  if (!session.isOwner) return <Notice>Only the owner can place AI calls.</Notice>;

  const handleDraftWithAi = async () => {
    if (!goal.trim()) {
      setError(new Error('Enter what you want this call to achieve before drafting a script.'));
      return;
    }
    setDrafting(true);
    setError(null);
    setDraftNote(null);
    try {
      const targetName = contactMode === 'existing' ? selectedContact?.name : newName.trim();
      const res = await api.post('/api/recipes/calls/draft-script', {
        goal: goal.trim(),
        contactId: contactMode === 'existing' ? (contactId || null) : null,
        contactName: targetName || null,
        propertyId: propertyId || null,
        dealId: dealId || null,
      });
      const draftedScript = res?.script || res?.brief || res?.prompt || '';
      if (draftedScript) setScript(draftedScript);
      if (res?.guardrails) {
        if (res.guardrails.maxDurationMins != null) setMaxDurationMins(String(res.guardrails.maxDurationMins));
        if (res.guardrails.maxSpendGbp != null) setMaxSpendGbp(String(res.guardrails.maxSpendGbp));
        if (typeof res.guardrails.mayCommit === 'boolean') setMayCommit(res.guardrails.mayCommit);
      } else if (res?.suggestedMaxMinutes != null) {
        setMaxDurationMins(String(res.suggestedMaxMinutes));
      }
      setDraftNote('AI script drafted — review and edit below before placing the call.');
    } catch (e) {
      setError(e);
    } finally {
      setDrafting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setSubmitNotice(null);

    if (killSwitch.enabled) {
      setError(new Error('Global automation kill switch is active. Resume automations before placing calls.'));
      return;
    }
    if (doNotCallFlagged) {
      setError(new Error(`${selectedContact?.name || 'This contact'} is marked Do Not Call.`));
      return;
    }
    if (!goal.trim() && !script.trim()) {
      setError(new Error('Describe what you want this call to achieve or provide a call script.'));
      return;
    }
    if (scheduleMode === 'scheduled' && !scheduledFor) {
      setError(new Error('Choose a date and time to schedule the call.'));
      return;
    }

    setSubmitting(true);
    try {
      let resolvedContactId = contactId || null;
      let resolvedPhone = selectedContact?.phone || '';
      let resolvedName = selectedContact?.name || '';

      if (contactMode === 'new') {
        if (!newName.trim() || !newPhone.trim()) {
          throw new Error('Enter both contact name and phone number.');
        }
        const createdContact = await api.post('/api/contacts', {
          name: newName.trim(),
          phone: newPhone.trim(),
          company: newCompany.trim() || null,
          email: newEmail.trim() || null,
          kind: 'Other',
        });
        resolvedContactId = createdContact.id;
        resolvedPhone = createdContact.phone || newPhone.trim();
        resolvedName = createdContact.name || newName.trim();
      } else {
        if (!resolvedContactId) throw new Error('Select a contact to call, or create a new contact.');
        if (!resolvedPhone) throw new Error(`${resolvedName || 'Selected contact'} has no phone number on file.`);
      }

      const payload = {
        contactId: resolvedContactId,
        to: resolvedPhone,
        phone: resolvedPhone,
        contactName: resolvedName,
        propertyId: propertyId || null,
        dealId: dealId || null,
        goal: goal.trim(),
        script: script.trim() || goal.trim(),
        guardrails: {
          maxDurationMins: Math.max(1, Math.min(30, Number(maxDurationMins) || 5)),
          maxSpendGbp: Math.max(0, Number(maxSpendGbp) || 0),
          mayCommit: Boolean(mayCommit),
          aiDisclosure: true,
        },
        schedule: {
          mode: scheduleMode,
          scheduledFor: scheduleMode === 'scheduled' && scheduledFor ? new Date(scheduledFor).toISOString() : null,
          retryCount: Math.max(0, Math.min(5, Number(retryCount) || 0)),
          retryIntervalMins: Math.max(5, Number(retryIntervalMins) || 30),
        },
      };

      const res = await api.post('/api/recipes/calls/one-shot', payload);
      setSubmitNotice(
        scheduleMode === 'scheduled'
          ? `Call scheduled for ${formatTime(payload.schedule.scheduledFor)} (${resolvedName}).`
          : `One-shot AI call ${res?.status || 'started'} for ${resolvedName}.`,
      );
      if (contactMode === 'new') {
        setContactMode('existing');
        setContactId(resolvedContactId);
        setNewName('');
        setNewPhone('');
        setNewCompany('');
        setNewEmail('');
      }
      data.reload();
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-3">
      <PageHeader
        eyebrow="Sales"
        title="Call"
        subtitle="Place or schedule a one-shot AI phone call with guardrails, retry rules and live transcript."
        actions={
          <a href="#/recipes/runs" className="text-xs font-medium text-teal hover:underline">
            All recipe runs →
          </a>
        }
      />

      {killSwitch.enabled && (
        <Notice tone="danger">
          <strong>Global kill switch is active.</strong> Outbound calls are paused until automations are resumed in Recipes.
        </Notice>
      )}

      <ErrorNotice error={error || data.error} onRetry={data.reload} />
      {submitNotice && <Notice tone="success">{submitNotice}</Notice>}
      {draftNote && <Notice tone="success">{draftNote}</Notice>}

      <form onSubmit={handleSubmit} className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-3">
          <Card title="1. Recipient & context" subtitle="Choose an existing contact or create one inline">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Segmented
                  label="Contact mode"
                  value={contactMode}
                  onChange={setContactMode}
                  options={[
                    { value: 'existing', label: `Existing contact (${contacts.length})` },
                    { value: 'new', label: '+ Create new contact' },
                  ]}
                />
              </div>

              {contactMode === 'existing' ? (
                <div className="space-y-2">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <TextInput
                      label="Filter contacts"
                      placeholder="Search name, phone, company..."
                      value={contactQuery}
                      onChange={setContactQuery}
                    />
                    <Select
                      label="Contact *"
                      value={contactId}
                      onChange={setContactId}
                      options={[
                        { value: '', label: filteredContacts.length ? 'Select a contact…' : 'No matching contacts' },
                        ...filteredContacts.slice(0, 200).map((c) => ({
                          value: c.id,
                          label: [c.name, c.phone || 'no phone', c.company, c.do_not_call ? 'DO NOT CALL' : null].filter(Boolean).join(' · '),
                        })),
                      ]}
                    />
                  </div>
                  {selectedContact && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-paper/60 px-2.5 py-1.5 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-ink">{selectedContact.name}</span>
                        <span className="tabular-nums text-muted">{selectedContact.phone || 'No phone number'}</span>
                        {selectedContact.company && <Tag>{selectedContact.company}</Tag>}
                      </div>
                      <a href={`#/contact/${encodeURIComponent(selectedContact.id)}`} className="font-medium text-teal hover:underline">
                        Open contact →
                      </a>
                    </div>
                  )}
                  {doNotCallFlagged && (
                    <Notice tone="danger">
                      <strong>Do Not Call warning:</strong> {selectedContact?.name} is flagged Do Not Call. Calling is blocked.
                    </Notice>
                  )}
                </div>
              ) : (
                <div className="grid gap-2.5 rounded-lg border border-line bg-paper/50 p-3 sm:grid-cols-2">
                  <TextInput label="Name *" required value={newName} onChange={setNewName} placeholder="Jane Smith" />
                  <TextInput label="Phone *" required value={newPhone} onChange={setNewPhone} placeholder="+44 7700 900123" />
                  <TextInput label="Company (optional)" value={newCompany} onChange={setNewCompany} placeholder="Sample Estates Ltd" />
                  <TextInput label="Email (optional)" type="email" value={newEmail} onChange={setNewEmail} placeholder="jane@example.com" />
                </div>
              )}

              <div className="grid gap-2 border-t border-line pt-2.5 sm:grid-cols-2">
                <Select
                  label="Linked property (optional)"
                  value={propertyId}
                  onChange={setPropertyId}
                  options={[
                    { value: '', label: 'None' },
                    ...properties.map((p) => ({ value: p.id, label: [p.name, p.postcode].filter(Boolean).join(' · ') })),
                  ]}
                />
                <Select
                  label="Linked deal (optional)"
                  value={dealId}
                  onChange={setDealId}
                  options={[
                    { value: '', label: 'None' },
                    ...deals.map((d) => ({ value: d.id, label: [d.address, d.postcode, d.stage].filter(Boolean).join(' · ') })),
                  ]}
                />
              </div>
            </div>
          </Card>

          <Card
            title="2. Call goal & script"
            subtitle="Describe your objective and let AI draft the exact call brief"
            actions={
              <Button size="sm" variant="accent" disabled={drafting || !goal.trim()} onClick={handleDraftWithAi}>
                {drafting ? 'Drafting…' : '✦ Draft script with AI'}
              </Button>
            }
          >
            <div className="space-y-3">
              <TextArea
                label="What do you want this call to achieve?"
                rows={3}
                value={goal}
                onChange={setGoal}
                placeholder="e.g. Confirm whether the vendor is open to £115,000 for a quick cash completion and book a viewing for Thursday afternoon."
              />
              <TextArea
                label="Call script / AI brief (editable)"
                rows={5}
                value={script}
                onChange={setScript}
                placeholder="Click 'Draft script with AI' above or write instructions, talking points and questions here..."
              />
            </div>
          </Card>
        </div>

        <div className="space-y-3">
          <Card title="3. Guardrails" subtitle="Safety limits enforced on every call">
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <TextInput
                  label="Max duration (mins)"
                  type="number"
                  min={1}
                  max={30}
                  value={maxDurationMins}
                  onChange={setMaxDurationMins}
                />
                <TextInput
                  label="Max spend (£)"
                  type="number"
                  min={0}
                  step="0.5"
                  value={maxSpendGbp}
                  onChange={setMaxSpendGbp}
                />
              </div>
              <Toggle
                checked={mayCommit}
                onChange={setMayCommit}
                label="May commit / book?"
                hint="Allow auto-booking a confirmed calendar meeting when agreed on the call."
              />
              <div className="rounded-lg border border-teal/20 bg-teal-soft/50 p-2.5">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-teal">AI disclosure</span>
                  <Tag tone="accent">Always on</Tag>
                </div>
                <p className="text-xs italic text-ink/85">“{AI_DISCLOSURE_TEXT}”</p>
              </div>
            </div>
          </Card>

          <Card title="4. Schedule & retry" subtitle="Run immediately or queue with automatic retries">
            <div className="space-y-3">
              <Segmented
                label="Call timing"
                value={scheduleMode}
                onChange={setScheduleMode}
                options={[
                  { value: 'now', label: 'Place now' },
                  { value: 'scheduled', label: 'Schedule for' },
                ]}
              />
              {scheduleMode === 'scheduled' && (
                <TextInput
                  label="Scheduled date & time"
                  type="datetime-local"
                  value={scheduledFor}
                  onChange={setScheduledFor}
                  required
                />
              )}
              <div className="grid grid-cols-2 gap-2">
                <TextInput
                  label="Retry count (0–5)"
                  type="number"
                  min={0}
                  max={5}
                  value={retryCount}
                  onChange={setRetryCount}
                />
                <TextInput
                  label="Retry interval (mins)"
                  type="number"
                  min={5}
                  max={1440}
                  value={retryIntervalMins}
                  onChange={setRetryIntervalMins}
                />
              </div>
              <Button
                type="submit"
                variant="primary"
                className="w-full"
                disabled={submitting || doNotCallFlagged || killSwitch.enabled}
              >
                {submitting
                  ? 'Submitting…'
                  : scheduleMode === 'scheduled'
                    ? 'Schedule One-Shot Call'
                    : 'Place One-Shot Call'}
              </Button>
            </div>
          </Card>
        </div>
      </form>

      <Card
        title="Recent one-shot calls"
        subtitle="Live status, summaries, exact transcripts and autonomous actions"
        actions={
          <Button size="sm" onClick={data.reload} disabled={data.loading}>
            {data.loading ? 'Refreshing…' : '↻ Refresh'}
          </Button>
        }
      >
        {data.loading && !data.data ? (
          <Loading />
        ) : recentItems.length === 0 ? (
          <p className="text-[13px] text-muted">No one-shot AI calls placed yet. Configure one above to get started.</p>
        ) : (
          <div className="divide-y divide-line">
            {recentItems.map((item) => {
              const actions = autonomousActionsOf(item);
              const isOpen = openTranscriptId === item.id;
              return (
                <div key={item.id} className="space-y-2 py-2.5 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[13px] font-semibold text-ink">{item.contactName}</span>
                        {item.phone && <span className="text-xs tabular-nums text-muted">{item.phone}</span>}
                        <Tag tone={STATUS_TONE[item.status] || 'neutral'}>{String(item.status || '').replace(/_/g, ' ')}</Tag>
                        {item.propertyName && <Tag>{item.propertyName}</Tag>}
                      </div>
                      <div className="mt-0.5 text-xs text-muted">{formatTime(item.startedAt)}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {item.runId && (
                        <a href={`#/recipes/runs/${encodeURIComponent(item.runId)}`} className="text-xs font-medium text-teal hover:underline">
                          Run timeline →
                        </a>
                      )}
                      <Button size="sm" onClick={() => setOpenTranscriptId(isOpen ? null : item.id)}>
                        {isOpen ? 'Hide transcript' : 'Transcript'}
                      </Button>
                    </div>
                  </div>

                  {item.summary && (
                    <p className="text-[13px] leading-snug text-ink/90">{item.summary}</p>
                  )}

                  {actions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-medium text-muted">Autonomous actions:</span>
                      {actions.map((a, idx) =>
                        a.href ? (
                          <a
                            key={idx}
                            href={a.href}
                            className="inline-flex items-center gap-1 rounded-full bg-teal-soft px-2 py-0.5 text-[11px] font-semibold text-teal ring-1 ring-inset ring-teal/20 hover:underline"
                          >
                            {a.label} →
                          </a>
                        ) : (
                          <Tag key={idx} tone="success">{a.label}</Tag>
                        ),
                      )}
                    </div>
                  )}

                  {isOpen && (
                    <div className="pt-1">
                      <TranscriptViewer transcript={item.transcript} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}

export default function CallPage() {
  return (
    <RequireServer title="Call">
      <OneShotCallScreen />
    </RequireServer>
  );
}
