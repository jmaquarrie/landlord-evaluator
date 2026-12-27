import SourceEmails from '../components/SourceEmails.jsx';
import { calendarDay, calendarRows, calendarTime, daysShown, entryDays, isSynced, shiftDay } from '../../lib/calendar.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Chip, Modal, Notice, Segmented, Select, Tag, TextArea, TextInput, cx, IconButton, TextButton, Heading, Caret, Picker } from '../../components/ui.jsx';
import { uid } from '../../lib/format.js';
import { dayMonth } from '../format.js';
import { useKept } from '../../lib/remembered.js';
import { viewingChecklist } from '../../lib/viewing.js';
import { captureScope, pendingViewing, saveInspection } from '../../lib/offlineQueue.js';
import { showToast } from '../toast.js';
import { api, loadAll, useLoad, request } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { OwnerField, OwnerMark, ownerName } from '../components/RecordOwner.jsx';
import CalendarDays, { entryStyle, KINDS } from '../components/CalendarDays.jsx';
import CalendarSync from '../components/CalendarSync.jsx';
import AgentReply from '../components/AgentReply.jsx';
import ViewingChecklist, { RepairEstimate } from '../components/ViewingChecklist.jsx';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { useSession } from '../session.jsx';
import { hashQuery, useNewLink } from '../../router.js';
import { CALL_READ_NOTE, useCallDetails } from '../useCallDetails.js';
import { useStore } from '../../state/store.jsx';
import { apiBase, getServerConfig } from '../../state/sync.js';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const STATUS_TONE = {
  scheduled: 'accent',
  completed: 'success',
  cancelled: 'neutral',
};
const VIEWS = [{ value: 'month', label: 'Month' }, { value: 'week', label: 'Week' }, { value: 'day', label: 'Day' }];
const UPCOMING = 10;
// An event can be tied to an owning entity. Work or personal follows from what kind it is.
const entityOptions = (entities) => [{ value: '', label: 'None' }, ...entities.map((e) => ({ value: e.id, label: e.name }))];
const targetOf = (entity) => (['ltd_company', 'llp', 'partnership'].includes(entity?.kind) ? 'work' : 'personal');

/** The words above a week or a day. */
function periodTitle(days) {
  const f = (iso, o) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
  if (days.length === 1) return f(days[0], { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
  const [a, b] = [days[0], days.at(-1)];
  return `${f(a, { day: 'numeric', ...(a.slice(0, 7) === b.slice(0, 7) ? {} : { month: 'short' }) })} to ${f(b, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

function monthGrid(ym) {
  const [y, m] = ym.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const startDow = (first.getUTCDay() + 6) % 7; // Monday = 0
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [];
  const startDate = new Date(Date.UTC(y, m - 1, 1 - startDow));
  const totalCells = Math.ceil((startDow + daysInMonth) / 7) * 7;
  for (let i = 0; i < totalCells; i++) {
    const d = new Date(startDate.getTime() + i * 86400000);
    const iso = d.toISOString().slice(0, 10);
    cells.push({
      iso,
      day: d.getUTCDate(),
      inMonth: d.getUTCMonth() === m - 1,
    });
  }
  return cells;
}

function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

function formatMonthTitle(ym, length = 'long') {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', {
    month: length,
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function ScheduleModal({ initialType, emailId, fromCall, dateIso, startTime, entities, contacts, companies, properties, outboundEnabled, onClose, onCreated }) {
  const { deals, mergeDeals } = useStore();
  const [eventType, setEventType] = useState(initialType || 'viewing');
  const [mode, setMode] = useState(deals.length ? 'existing' : 'custom');
  const [dealId, setDealId] = useState(deals[0]?.id || '');
  const [propertyId, setPropertyId] = useState('');
  const [entityId, setEntityId] = useState(() => {
    const d = deals[0];
    const prop = d?.propertyId ? properties.find((p) => p.id === d.propertyId) : null;
    return prop?.entity_id || (entities.length === 1 ? entities[0].id : '');
  });
  const [date, setDate] = useState(dateIso || new Date().toISOString().slice(0, 10));
  const [time, setTime] = useState(startTime || '10:00');
  const [endTime, setEndTime] = useState('');
  const [title, setTitle] = useState('');
  const [address, setAddress] = useState('');
  const [postcode, setPostcode] = useState('');
  const [askingPrice, setAskingPrice] = useState('');
  const [beds, setBeds] = useState('');
  const [rent, setRent] = useState('');
  const [contactId, setContactId] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [notes, setNotes] = useState('');
  const [ownerId, setOwnerId] = useState(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const selectedDeal = deals.find((d) => d.id === dealId);

  const handlePropertyChange = (nextPropId) => {
    setPropertyId(nextPropId);
    const prop = properties.find((p) => p.id === nextPropId);
    if (prop?.entity_id) setEntityId(prop.entity_id);
  };

  const handleDealChange = (nextDealId) => {
    setDealId(nextDealId);
    const deal = deals.find((d) => d.id === nextDealId);
    if (deal?.propertyId) {
      handlePropertyChange(deal.propertyId);
    }
  };

  // Opened from an email: what is made links back to it, and its subject is a starting title.
  const fromEmail = emailId ? `?from_email=${encodeURIComponent(emailId)}` : fromCall ? `?from_call=${encodeURIComponent(fromCall.id)}` : '';
  useEffect(() => {
    if (!emailId) return;
    api.get(`/api/email/${encodeURIComponent(emailId)}`).then(({ email }) => {
      setTitle((t) => t || String(email.subject || '').replace(/^((re|fw|fwd):\s*)+/i, '').slice(0, 200));
      if (email.property_id) setPropertyId((p) => p || email.property_id);
      if (email.contact_id) setContactId((c) => c || email.contact_id);
    }).catch(() => {});
  }, [emailId]);

  // Opened from a call: the form is filled in from what was said (F-442). Anything you have typed stays.
  const read = useCallDetails(fromCall?.id, fromCall?.about, (d) => {
    const deal = deals.find((x) => x.id === d.deal_id);
    if (d.event.type === 'viewing' && deal) { setEventType('viewing'); setMode('existing'); setDealId(deal.id); }
    const fill = (set, value, was = '') => value && set((now) => (now === was ? value : now));
    fill(setTitle, d.event.title);
    fill(setNotes, d.event.notes);
    fill(setAddress, d.event.location);
    fill(setDate, d.event.date, date);
    fill(setTime, d.event.start, time);
    fill(setEndTime, d.event.end);
    fill(setContactId, d.contact_id);
    fill(setCompanyId, d.company_id);
    if (d.property_id) {
      fill(setPropertyId, d.property_id);
      fill(setEntityId, properties.find((p) => p.id === d.property_id)?.entity_id, entityId);
    }
  });

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      let targetDealId = null;
      let targetPropertyId = propertyId || null;
      let vTitle = title.trim();
      let vAddress = address.trim();
      let vPostcode = postcode.trim().toUpperCase();

      if (eventType === 'viewing') {
        if (mode === 'existing') {
          if (!selectedDeal) throw new Error('Select a deal from your Deals board.');
          targetDealId = selectedDeal.id;
          targetPropertyId = targetPropertyId || selectedDeal.propertyId || null;
          vTitle = vTitle || selectedDeal.address || 'Property viewing';
          vAddress = selectedDeal.address || '';
          vPostcode = selectedDeal.postcode || '';
        } else {
          if (!vAddress) throw new Error('Enter the property address.');
          const newDealId = uid();
          const priceNum = Number(String(askingPrice).replace(/[^0-9.]/g, '')) || 0;
          const bedsNum = Number(beds) || 3;
          const rentNum = Number(String(rent).replace(/[^0-9.]/g, '')) || 0;
          const fullDeal = {
            id: newDealId,
            createdAt: new Date().toISOString(),
            stage: 'Viewed',
            source: 'viewing',
            address: vAddress,
            postcode: vPostcode,
            askingPrice: priceNum,
            purchasePrice: priceNum,
            refurbCost: 0,
            arv: 0,
            rent: rentNum,
            beds: bedsNum,
            propertyType: 'terraced',
            signals: [],
            offers: [],
            refurbItems: [],
            monthsToRefi: 6,
            serviceCharge: 0,
            nation: 'england',
            tenure: 'freehold',
            notes: '',
          };
          await api.post('/api/deals' + fromEmail, { id: newDealId, stage: 'Viewed', data: fullDeal, owner_user_id: ownerId });
          mergeDeals([fullDeal]);
          targetDealId = newDealId;
          vTitle = vTitle || vAddress;
        }
      } else {
        if (!vTitle) throw new Error('Enter an event title.');
        const prop = targetPropertyId ? properties.find((p) => p.id === targetPropertyId) : null;
        if (!vAddress && prop?.address) vAddress = prop.address;
        if (!vPostcode && prop?.postcode) vPostcode = prop.postcode;
      }

      const scheduledFor = new Date(`${date}T${time || '10:00'}:00`).toISOString();
      let endAt = null;
      if (endTime) {
        const parsedEnd = new Date(`${date}T${endTime}:00`);
        if (Number.isNaN(parsedEnd.getTime())) throw new Error('Enter a valid end time.');
        if (parsedEnd.getTime() <= Date.parse(scheduledFor)) {
          throw new Error('End time must be after the start time.');
        }
        endAt = parsedEnd.toISOString();
      }

      const created = await api.post('/api/viewings' + fromEmail, {
        deal_id: targetDealId,
        property_id: targetPropertyId,
        event_type: eventType,
        entity_id: entityId || null,
        calendar_target: entityId ? targetOf(entities.find((e) => e.id === entityId)) : null,
        title: vTitle,
        address: vAddress || null,
        postcode: vPostcode || null,
        scheduled_for: scheduledFor,
        end_at: endAt,
        status: 'scheduled',
        checklist: { answers: {} },
        notes: notes.trim() || null,
        contact_id: contactId || null,
        company_id: companyId || null,
        owner_user_id: ownerId,
      });
      if (outboundEnabled) {
        api.post('/api/calendar/sync-outbound', {}).catch(() => {});
      }
      onCreated(created);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open wide title="New event" onClose={busy ? () => {} : onClose}>
      <form onSubmit={save} className="space-y-4">
        {read && <p role="status" className="text-xs text-muted">{CALL_READ_NOTE[read]}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmented
            label="Calendar item type"
            value={eventType}
            onChange={setEventType}
            options={[
              { value: 'viewing', label: 'Viewing' },
              { value: 'event', label: 'Something else' },
            ]}
          />
        </div>

        {eventType === 'viewing' ? (
          <>
            <div className="flex gap-2">
              <Button
                variant={mode === 'existing' ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setMode('existing')}
                disabled={!deals.length}
              >
                Existing deal ({deals.length})
              </Button>
              <Button
                variant={mode === 'custom' ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setMode('custom')}
              >
                New property (creates deal)
              </Button>
            </div>

            {mode === 'existing' ? (
              <Select
                label="Property from Deals board"
                value={dealId}
                onChange={handleDealChange}
                options={deals.map((d) => ({
                  value: d.id,
                  label: [d.address, d.postcode, d.stage].filter(Boolean).join(' · '),
                }))}
              />
            ) : (
              <div className="grid gap-3 rounded-lg bg-paper p-3 sm:grid-cols-2">
                <TextInput label="Address *" required value={address} onChange={setAddress} placeholder="12 Sample Street" />
                <TextInput label="Postcode" value={postcode} onChange={(v) => setPostcode(v.toUpperCase())} placeholder="FY6 9AT" />
                <TextInput label="Asking price (£)" inputMode="decimal" value={askingPrice} onChange={setAskingPrice} placeholder="125000" />
                <div className="grid grid-cols-2 gap-2">
                  <TextInput label="Beds" inputMode="numeric" value={beds} onChange={setBeds} placeholder="3" />
                  <TextInput label="Est. rent (£/mo)" inputMode="decimal" value={rent} onChange={setRent} placeholder="850" />
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="grid gap-3 rounded-lg bg-paper p-3 sm:grid-cols-2">
            <TextInput
              label="Event title *"
              required
              value={title}
              onChange={setTitle}
              placeholder="Boiler service / Solicitor call / Inspection"
              className="sm:col-span-2"
            />
            <Select
              label="Property (optional)"
              value={propertyId}
              onChange={handlePropertyChange}
              options={[{ value: '', label: 'None' }, ...properties.map((p) => ({ value: p.id, label: [p.name, p.postcode].filter(Boolean).join(' · ') }))]}
            />
            <TextInput label="Location / address (optional)" value={address} onChange={setAddress} placeholder="Property or meeting link" />
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-4">
          <TextInput label="Date *" type="date" required value={date} onChange={setDate} />
          <TextInput label="Start time *" type="time" required value={time} onChange={setTime} />
          <TextInput label="End time (optional)" type="time" value={endTime} onChange={setEndTime} />
          {eventType === 'viewing' && (
            <TextInput
              label="Title (optional)"
              value={title}
              onChange={setTitle}
              placeholder={mode === 'existing' ? selectedDeal?.address || 'Viewing' : address || 'Viewing'}
            />
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <OwnerField label="Whose event" value={ownerId} onChange={setOwnerId} />
          <Select label="Owning entity (optional)" value={entityId} onChange={setEntityId} options={entityOptions(entities)} />
          <Select
            label="Contact (optional)"
            value={contactId}
            onChange={setContactId}
            options={[{ value: '', label: 'None' }, ...contacts.map((c) => ({ value: c.id, label: [c.name, c.kind].filter(Boolean).join(' · ') }))]}
          />
          <Select
            label="Company (optional)"
            value={companyId}
            onChange={setCompanyId}
            options={[{ value: '', label: 'None' }, ...companies.map((c) => ({ value: c.id, label: [c.name, c.kind].filter(Boolean).join(' · ') }))]}
          />
        </div>

        <TextArea label="Notes" rows={2} value={notes} onChange={setNotes} placeholder="Access instructions, agenda, agent contact..." />
        <ErrorNotice error={error} />
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ViewingDetailModal({ viewing, entities, contacts, companies, projects, outboundEnabled, onClose, onUpdated, onDeleted }) {
  const { deals, settings, updateDeal, server } = useStore();
  const session = useSession();
  const scope = captureScope(session, server);
  const path = `/api/viewings/${viewing.id}`;
  const list = viewingChecklist(settings);
  const linkedDeal = deals.find((d) => d.id === viewing.deal_id);
  const isEvent = viewing.event_type === 'event';
  const synced = isSynced(viewing);
  const googleLink = viewing.custom?.google?.link;

  const initialAnswers = useMemo(() => {
    const vAns = viewing.checklist?.answers || (viewing.checklist && !viewing.checklist.answers ? viewing.checklist : {}) || {};
    const dAns = linkedDeal?.viewing?.answers || {};
    // Edits on the deal's own Viewing tab only reach the deal, and edits here reach both.
    return { ...vAns, ...dAns };
  }, [viewing.checklist, linkedDeal?.viewing?.answers]);

  const [answers, setAnswers] = useState(initialAnswers);
  const [notes, setNotes] = useState(viewing.notes ?? linkedDeal?.viewing?.notes ?? '');
  const [status, setStatus] = useState(viewing.status || 'scheduled');
  const [entityId, setEntityId] = useState(viewing.entity_id || '');
  const [ownerId, setOwnerId] = useState(viewing.owner_user_id ?? null);
  const [contactId, setContactId] = useState(viewing.contact_id || '');
  const [companyId, setCompanyId] = useState(viewing.company_id || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const edited = useRef(false);
  useEffect(() => {
    let active = true;
    pendingViewing(scope, path).then(draft => {
      if (!active || edited.current) return;
      if (draft.checklist) setAnswers(draft.checklist.answers);
      if (draft.notes != null) setNotes(draft.notes);
    }).catch(e => { if (active) setError(e); });
    return () => { active = false; };
  }, [scope, path]);

  // Follow-up tasks state
  const [taskName, setTaskName] = useState('');
  const [taskDue, setTaskDue] = useState('');
  const [taskProjectId, setTaskProjectId] = useState(linkedDeal?.projectId || '');
  const [taskBusy, setTaskBusy] = useState(false);

  const projectTasks = useLoad(
    () => (taskProjectId ? api.get('/api/tasks', { project_id: taskProjectId, limit: 100 }) : Promise.resolve([])),
    `viewing-tasks-${taskProjectId}`,
  );

  // One save at a time, in order: quick taps down the checklist must not finish out of turn.
  const queue = useRef(Promise.resolve());
  const latest = useRef({});
  latest.current = { answers, notes, linkedDeal, custom: viewing.custom || {} };
  const syncToServerAndDeal = (patch, nextAnswers = latest.current.answers, nextNotes = latest.current.notes) => {
    queue.current = queue.current.then(() => saveNow(patch, nextAnswers, nextNotes));
    return queue.current;
  };
  const saveNow = async (patch, nextAnswers, nextNotes) => {
    const deal = latest.current.linkedDeal;
    setSaving(true);
    setError(null);
    try {
      const send = () => request('PATCH', path, patch, {cfg: server});
      const updated = !isEvent && patch.checklist ? await saveInspection(scope, path, patch, send) : await send();
      if (!updated) {
        showToast('Viewing saved on this device for sync.', { tone: 'warning' });
        return;
      }
      if (viewing.deal_id && deal) {
        updateDeal(viewing.deal_id, {
          viewing: {
            ...(deal.viewing || {}),
            on: viewing.scheduled_for?.slice(0, 10) || deal.viewing?.on,
            answers: nextAnswers,
            notes: nextNotes,
          },
        });
      }
      if (outboundEnabled && !synced) {
        api.post('/api/calendar/sync-outbound', {}).catch(() => {});
      }
      onUpdated(updated);
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  const setAnswer = (key, patch) => {
    edited.current = true;
    const next = { ...answers, [key]: { ...(answers[key] || {}), ...patch } };
    setAnswers(next);
    if (patch.value !== undefined || patch.size !== undefined || patch.cost !== undefined || patch.budgetMode !== undefined || patch.allowance !== undefined) {
      syncToServerAndDeal({ checklist: { answers: next } }, next, notes);
    }
  };

  const addFollowUp = async (e) => {
    e.preventDefault();
    if (!taskName.trim()) return;
    setTaskBusy(true);
    setError(null);
    try {
      if (taskProjectId) {
        const proj = projects.find((p) => p.id === taskProjectId);
        await api.post('/api/tasks', {
          project_id: taskProjectId,
          name: taskName.trim(),
          due_on: taskDue || null,
          owner_contact_id: contactId || null,
          stage: proj?.stage || 'Viewing',
          data: { deal_id: viewing.deal_id || null, viewing_id: viewing.id },
        });
        projectTasks.reload();
      } else {
        const existingFollowUps = Array.isArray(viewing.custom?.followUps) ? viewing.custom.followUps : [];
        const nextFollowUps = [
          ...existingFollowUps,
          { id: uid(), name: taskName.trim(), due_on: taskDue || null, done: false, created_at: new Date().toISOString() },
        ];
        const updated = await api.patch(`/api/viewings/${viewing.id}`, {
          custom: { ...(viewing.custom || {}), followUps: nextFollowUps },
        });
        onUpdated(updated);
      }
      setTaskName('');
      setTaskDue('');
    } catch (err) {
      setError(err);
    } finally {
      setTaskBusy(false);
    }
  };

  const toggleLocalFollowUp = async (fid) => {
    const existingFollowUps = Array.isArray(viewing.custom?.followUps) ? viewing.custom.followUps : [];
    const nextFollowUps = existingFollowUps.map((f) => (f.id === fid ? { ...f, done: !f.done } : f));
    await syncToServerAndDeal({ custom: { ...(viewing.custom || {}), followUps: nextFollowUps } });
  };

  const removeViewing = async () => {
    if (!(await confirmDialog({
      title: isEvent ? 'Delete event' : 'Delete viewing',
      message: `Delete ${isEvent ? 'event' : 'viewing'} "${viewing.title}"?${synced ? ' It stays in Google, and will not come back here.' : ''}`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    setSaving(true);
    try {
      await api.del(`/api/viewings/${viewing.id}`);
      if (outboundEnabled && !synced) {
        api.post('/api/calendar/sync-outbound', {}).catch(() => {});
      }
      onDeleted(viewing.id);
    } catch (e) {
      setError(e);
      setSaving(false);
    }
  };

  const localFollowUps = Array.isArray(viewing.custom?.followUps) ? viewing.custom.followUps : [];
  const viewingTasks = (projectTasks.data || []).filter(
    (t) => t.data?.viewing_id === viewing.id || (viewing.deal_id && t.data?.deal_id === viewing.deal_id),
  );
  // The deal's own address first: the calendar entry may only have a short name.
  const mapAddress = [linkedDeal?.address || viewing.address, linkedDeal?.address ? linkedDeal.postcode : viewing.postcode].filter(Boolean).join(', ');
  const checklistBody = (
    <div className="space-y-3">
      <ViewingChecklist
        list={list} answers={answers} onAnswer={setAnswer} floorArea={linkedDeal?.floorArea}
        onNoteDone={() => syncToServerAndDeal({ checklist: { answers } }, answers, notes)}
        photosOn={{ type: 'viewing', id: viewing.id }}
        alsoFrom={viewing.deal_id ? [{ type: 'deal', id: viewing.deal_id }] : []}
      />
      <RepairEstimate list={list} answers={answers} deal={linkedDeal}
        onUse={linkedDeal ? (patch) => updateDeal(linkedDeal.id, patch) : null} />
    </div>
  );

  return (
    <Modal open wide title={viewing.title} onClose={onClose}>
      <div className="space-y-4">
        <SourceEmails type="viewings" id={viewing.id} />
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-paper p-3 text-sm">
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Tag tone={isEvent ? 'info' : 'accent'}>{isEvent ? 'Event' : 'Viewing'}</Tag>
              {ownerName(session, ownerId) && <Tag tone="neutral">For {ownerName(session, ownerId)}</Tag>}
              {entityId && <Tag tone="neutral">{entities.find((e) => e.id === entityId)?.name}</Tag>}
              {synced && <Tag tone="purple">From Google</Tag>}
            </div>
            <div className="mt-1 font-medium text-ink">
              {new Date(viewing.scheduled_for).toLocaleString('en-GB', {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                ...(viewing.all_day ? {} : { hour: '2-digit', minute: '2-digit' }),
              })}
              {viewing.all_day ? entryDays(viewing).length > 1 && ` to ${new Date(viewing.end_at).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}`
                : viewing.end_at && ` – ${new Date(viewing.end_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`}
              {viewing.all_day && <span className="font-normal text-muted"> · All day</span>}
            </div>
            {(viewing.address || viewing.postcode) && (
              <div className="text-xs text-muted">{[viewing.address, viewing.postcode].filter(Boolean).join(' · ')}</div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {googleLink && <Button size="sm" href={googleLink} target="_blank" rel="noreferrer">Open in Google</Button>}
            {viewing.deal_id && <Button size="sm" href={`#/deal/${viewing.deal_id}`}>Open deal</Button>}
            {viewing.property_id && <Button size="sm" href={`#/property/${viewing.property_id}`}>Open property</Button>}
            {mapAddress && <Button size="sm" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapAddress)}`} target="_blank" rel="noreferrer">Maps</Button>}
          </div>
        </div>

        <ErrorNotice error={error} />

        <div className="grid grid-cols-2 gap-3">
          <Select
            label="Status"
            value={status}
            onChange={(nextStatus) => {
              setStatus(nextStatus);
              syncToServerAndDeal({ status: nextStatus });
            }}
            options={[
              { value: 'scheduled', label: 'Scheduled' },
              { value: 'completed', label: 'Completed' },
              { value: 'cancelled', label: 'Cancelled' },
            ]}
          />
          <OwnerField label="Whose event" value={ownerId} onChange={(next) => { setOwnerId(next); syncToServerAndDeal({ owner_user_id: next }); }} />
          <Select
            label="Owning entity"
            disabled={synced}
            value={entityId}
            onChange={(next) => {
              setEntityId(next);
              syncToServerAndDeal({ entity_id: next || null, calendar_target: next ? targetOf(entities.find((e) => e.id === next)) : null });
            }}
            options={entityOptions(entities)}
          />
          <Select
            label="Contact"
            value={contactId}
            onChange={(v) => {
              setContactId(v);
              syncToServerAndDeal({ contact_id: v || null });
            }}
            options={[{ value: '', label: 'No contact linked' }, ...contacts.map((c) => ({ value: c.id, label: [c.name, c.kind].filter(Boolean).join(' · ') }))]}
          />
          <Select
            label="Company"
            value={companyId}
            onChange={(v) => {
              setCompanyId(v);
              syncToServerAndDeal({ company_id: v || null });
            }}
            options={[{ value: '', label: 'No company linked' }, ...companies.map((c) => ({ value: c.id, label: [c.name, c.kind].filter(Boolean).join(' · ') }))]}
          />
        </div>

        <div className="space-y-2">
          <TextArea
            label={isEvent ? 'Event notes' : 'Viewing notes'}
            rows={3}
            value={notes}
            onChange={value => { edited.current = true; setNotes(value); }}
            placeholder="First impressions, agenda, agent contact..."
          />
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted">
              {linkedDeal ? 'Checklist & notes sync with the linked deal.' : `Saved to this ${isEvent ? 'event' : 'viewing'}.`}
            </span>
            <Button
              size="sm"
              variant="primary"
              disabled={saving}
              onClick={() => syncToServerAndDeal({ notes, checklist: { answers } }, answers, notes)}
            >
              {saving ? 'Saving…' : isEvent ? 'Save notes' : 'Save notes & checklist'}
            </Button>
          </div>
        </div>

        <div className="space-y-3 border-t border-line pt-3">
          {isEvent ? (
            <details>
              <summary className="text-sm">Property checklist (optional)</summary>
              <div className="mt-2">{checklistBody}</div>
            </details>
          ) : (
            <>
              <Heading>Viewing checklist</Heading>
              {checklistBody}
            </>
          )}
        </div>

        {!isEvent && session.isOwner && (
          <div className="border-t border-line pt-3">
            <AgentReply viewing={viewing} contact={contacts.find((c) => c.id === contactId)} deal={linkedDeal} answers={answers} list={list}
              onSave={(agentReply) => syncToServerAndDeal({ custom: { ...latest.current.custom, agentReply } })} />
          </div>
        )}

        <div className="space-y-3 border-t border-line pt-3">
          <Heading>Follow-up tasks</Heading>
          <form onSubmit={addFollowUp} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_140px_180px_auto] sm:items-end">
            <TextInput
              label="Task or action"
              value={taskName}
              onChange={setTaskName}
              placeholder="Request builder quote for damp..."
            />
            <TextInput label="Due date" type="date" value={taskDue} onChange={setTaskDue} />
            <Select
              label="Project (optional)"
              value={taskProjectId}
              onChange={setTaskProjectId}
              options={[{ value: '', label: 'Calendar action only' }, ...projects.map((p) => ({ value: p.id, label: p.name }))]}
            />
            <Button type="submit" variant="primary" disabled={taskBusy || !taskName.trim()}>
              {taskBusy ? 'Adding…' : 'Add task'}
            </Button>
            <Button onClick={()=>{onClose();window.dispatchEvent(new Event("calendar:add"));}}>New event</Button>
          </form>

          {viewingTasks.length > 0 && (
            <ul className="divide-y divide-line rounded-lg border border-line px-3 text-sm">
              {viewingTasks.map((t) => (
                <li key={t.id} className="flex items-center justify-between py-2">
                  <span>{t.name}</span>
                  <span className="text-xs text-muted">
                    {t.due_on || 'No due date'} · {t.done_at ? 'Done' : 'Open'}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {localFollowUps.length > 0 && (
            <ul className="divide-y divide-line rounded-lg border border-line px-3 text-sm">
              {localFollowUps.map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-2 py-2">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" checked={!!f.done} onChange={() => toggleLocalFollowUp(f.id)} className="accent-brand" />
                    <span className={f.done ? 'line-through text-muted' : ''}>{f.name}</span>
                  </label>
                  {f.due_on && <span className="text-xs text-muted">{f.due_on}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line pt-3">
          <Button variant="danger" size="sm" disabled={saving} onClick={removeViewing}>
            {isEvent ? 'Delete event' : 'Delete viewing'}
          </Button>
          <Button onClick={onClose}>Close</Button>
        </div>
      </div>
    </Modal>
  );
}

function CalendarView({ initialId = null }) {
  const session = useSession();
  const [view, setView] = useKept('calendar:view', 'month');
  const [focus, setFocus] = useState(() => calendarDay(Date.now())); // the date the view is about
  const month = focus.slice(0, 7);
  const days = useMemo(() => daysShown(view, focus), [view, focus]);
  const move = (by) => setFocus((d) => (view === 'month' ? `${shiftMonth(d.slice(0, 7), by)}-01` : shiftDay(d, by * (view === 'week' ? 7 : 1))));
  const [startTime, setStartTime] = useState(null);
  const [shown, setShown] = useState(UPCOMING);
  const [eventShortcut,setEventShortcut] = useState(() => location.hash.includes('?event=1'));
  const [emailId, setEmailId] = useState(() => (eventShortcut && hashQuery().email) || null);
  const [fromCall, setFromCall] = useState(() => { const q = eventShortcut ? hashQuery() : {}; return q.call ? { id: q.call, about: q.about || null } : null; });
  const [scheduleDate, setScheduleDate] = useState(eventShortcut ? calendarDay(Date.now()) : null);
  useNewLink('event', () => { setEventShortcut(true); setScheduleDate(calendarDay(Date.now())); });
  const [hidden,setHidden] = useState({});
  const [whose, setWhose] = useState('');
  const [upcoming, setUpcoming] = useKept('calendar:upcomingOpen', false);
  const [selectedDay,setSelectedDay]=useState(null);
  useEffect(() => {
    if (eventShortcut) history.replaceState(null, '', '#/viewings');
  }, [eventShortcut]);
  const [activeId, setActiveId] = useState(initialId || null);
  const [syncOpen, setSyncOpen] = useState(false);

  useEffect(() => {
    if (initialId) setActiveId(initialId);
    const open=()=>{setEventShortcut(true);setScheduleDate(calendarDay(Date.now()));};
    window.addEventListener('calendar:add',open);
    return ()=>window.removeEventListener('calendar:add',open);
  }, [initialId]);

  const data = useLoad(async () => {
    const [viewings, contacts, companies, projects, properties, settings, tasks, entities] = await Promise.all([
      loadAll('viewings',{sort:'scheduled_for',dir:'asc'}),
      api.get('/api/contacts', { limit: 5000, sort: 'name' }).catch(() => []),
      api.get('/api/companies', { limit: 5000, sort: 'name' }).catch(() => []),
      api.get('/api/projects', { limit: 500 }).catch(() => []),
      api.get('/api/properties', { limit: 5000, sort: 'name' }).catch(() => []),
      api.get('/api/config/settings').catch(() => ({})),
      loadAll('tasks'),
      api.get('/api/entities', { limit: 500, sort: 'name' }).catch(() => []),
    ]);
    return { viewings, contacts, companies, projects, properties, settings, tasks, entities };
  }, 'calendar-page');
  useEffect(() => {
    const reload = () => data.reload();
    window.addEventListener('nectar:offline-synced', reload);
    return () => window.removeEventListener('nectar:offline-synced', reload);
  }, [data.reload]);

  const viewings = useMemo(() => calendarRows(data.data?.viewings, data.data?.tasks, data.data?.projects, data.data?.properties)
    .filter(row => !hidden[row.category] && (!whose || row.owner_user_id === whose)), [data.data, hidden, whose]);
  const openEntry = v => v.category === 'Tasks' ? location.hash = v.href : setActiveId(v.id);
  const contacts = data.data?.contacts || [];
  const companies = data.data?.companies || [];
  const projects = data.data?.projects || [];
  const properties = data.data?.properties || [];
  const entities = data.data?.entities || [];
  const entityName = (id) => entities.find((e) => e.id === id)?.name;
  const serverSettings = data.data?.settings || {};
  const outboundEnabled = Boolean(serverSettings?.calendar_sync?.enabled);
  const activeViewing = viewings.find((v) => v.id === activeId) || null;
  const cells = useMemo(() => monthGrid(month), [month]);

  const byDate = useMemo(() => {
    const map = {};
    for (const v of viewings) {
      for (const d of entryDays(v)) (map[d] ||= []).push(v);
    }
    return map;
  }, [viewings]);

  const todayIso = calendarDay(Date.now());
  const coming = viewings.filter((v) => entryDays(v).at(-1) >= todayIso && v.status !== 'cancelled');

  if (!session.isOwner) return <Notice>Only the owner can manage calendar events.</Notice>;

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="Calendar"
        menu={[session.isAdmin && { label: 'Calendar sync', onClick: () => setSyncOpen(true) }]}
        main={{ label: 'New event', onClick: () => setScheduleDate(todayIso) }}
      />

      <ErrorNotice error={data.error} onRetry={data.reload} />

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show on the calendar">
        {Object.entries(KINDS).map(([key, { chip }]) => (
          <Chip key={key} tone={chip} active={!hidden[key]} onClick={() => setHidden({ ...hidden, [key]: !hidden[key] })}>{key}</Chip>
        ))}
        {session.accounts.length > 1 && (
          <Picker aria-label="Whose calendar" className="ml-auto" value={whose} onChange={(e) => setWhose(e.target.value)}>
            <option value="">Everyone</option>
            {session.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Picker>
        )}
      </div>
      <Card padded={false}>
        <div className="flex items-center justify-between gap-2 border-b border-line px-2.5 py-2 sm:px-4 sm:py-2.5">
          <div className="flex min-w-0 items-center gap-1 sm:gap-2">
            <IconButton icon="left" label={`Previous ${view}`} onClick={() => move(-1)} />
            <Heading as="h2" className="truncate text-center sm:min-w-[160px]">
              {view === 'month' ? <><span className="sm:hidden">{formatMonthTitle(month, 'short')}</span><span className="max-sm:hidden">{formatMonthTitle(month)}</span></> : periodTitle(days)}
            </Heading>
            <IconButton icon="right" label={`Next ${view}`} onClick={() => move(1)} />
          </div>
          <div className="flex items-center gap-1 sm:gap-2">
            <Button size="sm" onClick={() => setFocus(todayIso)}>Today</Button>
            <Segmented label="Calendar view" value={view} onChange={setView} options={VIEWS} />
          </div>
        </div>

        {data.loading && !data.data ? (
          <Loading />
        ) : view !== 'month' ? (
          <CalendarDays days={days} rows={viewings} onOpen={openEntry} onDay={view === 'week' ? (iso) => { setFocus(iso); setView('day'); } : undefined}
            onAdd={(iso, time) => { setStartTime(time); setScheduleDate(iso); }} />
        ) : (
          <div className="w-full overflow-hidden">
            <div className="grid grid-cols-7 border-b border-line bg-paper text-center text-2xs font-semibold uppercase tracking-wide text-muted">
              {WEEKDAYS.map((d) => (
                <div key={d} className="py-1.5 sm:py-2">
                  <span className="sm:hidden">{d.slice(0, 1)}</span>
                  <span className="hidden sm:inline">{d}</span>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7">
              {cells.map((cell) => {
                const list = byDate[cell.iso] || [];
                const isToday = cell.iso === todayIso;
                return (
                  <div
                    key={cell.iso}
                    onClick={() => list.length && window.innerWidth<640 ? setSelectedDay(cell.iso) : setScheduleDate(cell.iso)}
                    className={cx(
                      'min-w-0 min-h-[54px] cursor-pointer border-b border-r border-line p-1 text-left transition hover:bg-paper/70 sm:min-h-[108px] sm:p-1.5 [&:nth-child(7n)]:border-r-0',
                      !cell.inMonth && 'bg-paper/40 text-muted',
                    )}
                  >
                    <div className="mb-0.5 flex items-center justify-between sm:mb-1">
                      {/* The keyboard's way in: a press reaches the day's own click. */}
                      <button
                        type="button"
                        aria-label={`${dayMonth(cell.iso)}: ${list.length ? `${list.length} on this day, ` : ''}new event`}
                        className={cx(
                          'inline-flex h-6 w-6 items-center justify-center rounded-full text-2xs font-medium sm:text-xs',
                          isToday ? 'bg-solid text-white font-semibold' : cell.inMonth ? 'text-ink' : 'text-muted',
                        )}
                      >
                        {cell.day}
                      </button>
                      {list.length > 0 && <span className="hidden text-2xs text-muted sm:inline">{list.length}</span>}
                    </div>
                    {list.length > 0 && (
                      <div className="flex flex-wrap gap-0.5 px-0.5 sm:hidden">
                        {list.slice(0, 3).map((v) => (
                          <span
                            key={v.id}
                            className={cx(
                              'h-1.5 w-1.5 rounded-full',
                              v.status === 'cancelled' ? 'bg-muted/40' : (KINDS[v.category] || KINDS.Manual).dot,
                            )}
                          />
                        ))}
                        {list.length > 3 && <span className="text-2xs leading-none text-muted">+{list.length - 3}</span>}
                      </div>
                    )}
                    <div className="hidden space-y-1 sm:block">
                      {list.map((v) => {
                        return (
                          <button
                            key={v.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEntry(v);
                            }}
                            className={cx('block w-full truncate px-1.5 py-1', entryStyle(v))}
                          >
                            {v.project && <span className="block truncate text-2xs text-muted">{v.project}</span>}
                            <span className="flex items-center gap-1">
                              <span className="min-w-0 truncate">
                                {!v.all_day && <><span className="font-semibold tabular-nums">{v.category === 'Tasks' ? 'Due' : calendarTime(v.scheduled_for)}</span>{' '}</>}
                                {v.title}
                              </span>
                              <OwnerMark id={v.owner_user_id} />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>

      {viewings.length > 0 && (
        <Card collapsed={!upcoming} onHeaderClick={(e) => { if (!e.target.closest('button')) setUpcoming((v) => !v); }}
          title={<button type="button" aria-expanded={upcoming} className="flex w-full items-center gap-2 text-left" onClick={() => setUpcoming((v) => !v)}><Caret open={upcoming} />Upcoming calendar items</button>}>
          {upcoming && <div className="divide-y divide-line">
            {coming.slice(0, shown).map((v) => {
              const isEvent = v.event_type === 'event';
              return (
                <div
                  key={v.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm first:pt-0 last:pb-0"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="w-24 shrink-0 text-xs tabular-nums text-muted">
                      {new Date(v.scheduled_for).toLocaleString('en-GB', {
                        day: 'numeric', month:'short',timeZone:'Europe/London',
                        ...(v.category==='Tasks' || v.all_day ? {}:{hour:'2-digit',minute:'2-digit'}),
                      })}
                    </span>
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0">
                      {v.project && <span className="block truncate text-xs text-muted">{v.project}</span>}
                      <TextButton onClick={() => openEntry(v)} className="text-left">{v.title}</TextButton>
                    </span>
                    {entityName(v.entity_id) && <Tag tone="neutral">{entityName(v.entity_id)}</Tag>}
                    <OwnerMark id={v.owner_user_id} />
                    </div>
                  </div>
                  <div className="ml-auto flex items-center gap-1.5">
                    <Tag tone={{ Tasks: 'purple', Viewings: 'accent', Synced: 'info' }[v.category] || 'success'}>{v.category === 'Tasks' ? 'Task' : isEvent ? 'Event' : 'Viewing'}</Tag>
                    <Tag tone={STATUS_TONE[v.status] || 'neutral'}>{v.status}</Tag>
                  </div>
                </div>
              );
            })}
            {coming.length > shown && <div className="pt-2"><TextButton onClick={() => setShown(shown + UPCOMING)}>Show more</TextButton></div>}
            {!coming.length && <p className="text-sm text-muted">Nothing coming up.</p>}
          </div>}
        </Card>
      )}

      {selectedDay && <Modal open title={selectedDay} onClose={()=>setSelectedDay(null)}>
        <div className="grid gap-2">
          {byDate[selectedDay]?.map(entry=><button key={entry.id} className="border-b border-line py-2 text-left text-sm"
            onClick={()=>{setSelectedDay(null);openEntry(entry);}}>
            {entry.project && <span className="block truncate text-xs text-muted">{entry.project}</span>}
            <span className="mr-2 text-brand">{entry.category}</span>{entry.title} <OwnerMark id={entry.owner_user_id} /></button>)}
          <Button onClick={()=>{setScheduleDate(selectedDay);setSelectedDay(null);}}>New event</Button>
        </div>
      </Modal>}
      {scheduleDate && (
        <ScheduleModal
          initialType={eventShortcut ? 'event' : 'viewing'} dateIso={scheduleDate} startTime={startTime} entities={entities}
          contacts={contacts}
          companies={companies}
          properties={properties}
          outboundEnabled={outboundEnabled}
          emailId={emailId}
          fromCall={fromCall}
          onClose={() => {setEventShortcut(false);setScheduleDate(null);setStartTime(null);setEmailId(null);setFromCall(null);}}
          onCreated={(created) => {
            setEventShortcut(false); setScheduleDate(null); setStartTime(null); setEmailId(null); setFromCall(null);
            data.reload();
            setActiveId(created.id);
          }}
        />
      )}

      {activeViewing && (
        <ViewingDetailModal
          key={activeViewing.id}
          viewing={activeViewing}
          entities={entities}
          contacts={contacts}
          companies={companies}
          projects={projects}
          outboundEnabled={outboundEnabled}
          onClose={() => setActiveId(null)}
          onUpdated={() => data.reload()}
          onDeleted={() => {
            setActiveId(null);
            data.reload();
          }}
        />
      )}

      {syncOpen && (
        <CalendarSync
          settings={serverSettings}
          onClose={() => setSyncOpen(false)}
          onSynced={() => data.reload()}
        />
      )}
    </div>
  );
}

export default function ViewingsPage({ id }) {
  return (
    <RequireServer title="Calendar">
      <CalendarView initialId={id} />
    </RequireServer>
  );
}

