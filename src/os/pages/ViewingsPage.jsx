import { calendarDay, calendarRows } from '../../lib/calendar.js';
import { useEffect, useMemo, useState } from 'react';
import { Button, Card, Modal, Notice, Segmented, Select, Tag, TextArea, TextInput, Toggle, cx } from '../../components/ui.jsx';
import { uid } from '../../lib/format.js';
import { VIEWING_ANSWERS, viewingChecklist } from '../../lib/viewing.js';
import { api, loadAll, openAttachment, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { useSession } from '../session.jsx';
import { useStore } from '../../state/store.jsx';
import { apiBase, getServerConfig } from '../../state/sync.js';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const ANSWER_STYLE = {
  ok: 'bg-teal text-white ring-teal',
  issue: 'bg-amber-500 text-white ring-amber-500',
  unknown: 'bg-muted text-white ring-ink/40',
};
const STATUS_TONE = {
  scheduled: 'accent',
  completed: 'success',
  cancelled: 'neutral',
};
const CALENDAR_OPTIONS = [
  { value: 'work', label: 'Work calendar' },
  { value: 'personal', label: 'Personal calendar' },
];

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

function formatMonthTitle(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function ChecklistPhotoThumb({ att, onDelete }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!/^image\//.test(att.mime || '')) return undefined;
    let live = true;
    let obj = null;
    const cfg = getServerConfig();
    fetch(`${apiBase(cfg.url)}/api/attachments/file/${att.id}`, {
      headers: cfg.token ? { authorization: `Bearer ${cfg.token}` } : {},
    })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (b && live) {
          obj = URL.createObjectURL(b);
          setUrl(obj);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
      if (obj) URL.revokeObjectURL(obj);
    };
  }, [att.id, att.mime]);

  return (
    <div className="group relative inline-flex items-center gap-1 rounded-md border border-line bg-paper p-1">
      <button
        type="button"
        onClick={() => openAttachment(att)}
        className="flex items-center gap-1.5 text-left text-xs text-teal hover:underline"
      >
        {url ? (
          <img src={url} alt="" className="h-9 w-9 rounded object-cover" />
        ) : (
          <span className="h-9 w-9 rounded bg-line/60" aria-hidden="true" />
        )}
        <span className="max-w-[110px] truncate">{att.filename}</span>
      </button>
      {onDelete && (
        <button
          type="button"
          onClick={() => onDelete(att)}
          aria-label={`Delete ${att.filename}`}
          className="rounded px-1 text-xs text-muted hover:text-rose-700"
        >
          ×
        </button>
      )}
    </div>
  );
}

function ScheduleModal({ initialType, dateIso, contacts, companies, properties, outboundEnabled, onClose, onCreated }) {
  const { deals, mergeDeals } = useStore();
  const [eventType, setEventType] = useState(initialType || 'viewing');
  const [mode, setMode] = useState(deals.length ? 'existing' : 'custom');
  const [dealId, setDealId] = useState(deals[0]?.id || '');
  const [propertyId, setPropertyId] = useState('');
  const [calendarTarget, setCalendarTarget] = useState(() => {
    const d = deals[0];
    const prop = d?.propertyId ? properties.find((p) => p.id === d.propertyId) : null;
    return prop?.calendar_target === 'personal' ? 'personal' : 'work';
  });
  const [date, setDate] = useState(dateIso || new Date().toISOString().slice(0, 10));
  const [time, setTime] = useState('10:00');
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const selectedDeal = deals.find((d) => d.id === dealId);

  const handlePropertyChange = (nextPropId) => {
    setPropertyId(nextPropId);
    const prop = properties.find((p) => p.id === nextPropId);
    if (prop?.calendar_target === 'personal' || prop?.calendar_target === 'work') {
      setCalendarTarget(prop.calendar_target);
    }
  };

  const handleDealChange = (nextDealId) => {
    setDealId(nextDealId);
    const deal = deals.find((d) => d.id === nextDealId);
    if (deal?.propertyId) {
      handlePropertyChange(deal.propertyId);
    }
  };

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
          await api.post('/api/deals', { id: newDealId, stage: 'Viewed', data: fullDeal });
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

      const created = await api.post('/api/viewings', {
        deal_id: targetDealId,
        property_id: targetPropertyId,
        event_type: eventType,
        calendar_target: calendarTarget,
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
    <Modal open wide title={eventType === 'viewing' ? 'Schedule viewing' : 'Add calendar event'} onClose={busy ? () => {} : onClose}>
      <form onSubmit={save} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmented
            label="Calendar item type"
            value={eventType}
            onChange={setEventType}
            options={[
              { value: 'viewing', label: 'Property viewing' },
              { value: 'event', label: 'Generic event' },
            ]}
          />
          <Select
            aria-label="Calendar target"
            value={calendarTarget}
            onChange={setCalendarTarget}
            options={CALENDAR_OPTIONS}
            className="min-w-[170px]"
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
              label="Property (optional — sets default calendar)"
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
            {busy ? 'Saving…' : eventType === 'viewing' ? 'Schedule viewing' : 'Save event'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ViewingDetailModal({ viewing, contacts, companies, projects, outboundEnabled, onClose, onUpdated, onDeleted }) {
  const { deals, settings, updateDeal } = useStore();
  const list = viewingChecklist(settings);
  const sections = [...new Set(list.map((q) => q.section || 'Checks'))];
  const linkedDeal = deals.find((d) => d.id === viewing.deal_id);
  const isEvent = viewing.event_type === 'event';
  const isIcal = String(viewing.source || '').startsWith('ical:');

  const initialAnswers = useMemo(() => {
    const vAns = viewing.checklist?.answers || (viewing.checklist && !viewing.checklist.answers ? viewing.checklist : {}) || {};
    const dAns = linkedDeal?.viewing?.answers || {};
    return { ...dAns, ...vAns };
  }, [viewing.checklist, linkedDeal?.viewing?.answers]);

  const [answers, setAnswers] = useState(initialAnswers);
  const [notes, setNotes] = useState(viewing.notes ?? linkedDeal?.viewing?.notes ?? '');
  const [status, setStatus] = useState(viewing.status || 'scheduled');
  const [calendarTarget, setCalendarTarget] = useState(viewing.calendar_target || 'work');
  const [contactId, setContactId] = useState(viewing.contact_id || '');
  const [companyId, setCompanyId] = useState(viewing.company_id || '');
  const [saving, setSaving] = useState(false);
  const [uploadingKey, setUploadingKey] = useState(null);
  const [error, setError] = useState(null);

  // Follow-up tasks state
  const [taskName, setTaskName] = useState('');
  const [taskDue, setTaskDue] = useState('');
  const [taskProjectId, setTaskProjectId] = useState(linkedDeal?.projectId || '');
  const [taskBusy, setTaskBusy] = useState(false);

  const attachments = useLoad(() => api.get(`/api/attachments/viewing/${viewing.id}`), `viewing-att-${viewing.id}`);
  const projectTasks = useLoad(
    () => (taskProjectId ? api.get('/api/tasks', { project_id: taskProjectId, limit: 100 }) : Promise.resolve([])),
    `viewing-tasks-${taskProjectId}`,
  );

  const syncToServerAndDeal = async (patch, nextAnswers = answers, nextNotes = notes) => {
    setSaving(true);
    setError(null);
    try {
      const updated = await api.patch(`/api/viewings/${viewing.id}`, patch);
      if (viewing.deal_id && linkedDeal) {
        updateDeal(viewing.deal_id, {
          viewing: {
            ...(linkedDeal.viewing || {}),
            on: viewing.scheduled_for?.slice(0, 10) || linkedDeal.viewing?.on,
            answers: nextAnswers,
            notes: nextNotes,
          },
        });
      }
      if (outboundEnabled && !isIcal) {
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
    const next = { ...answers, [key]: { ...(answers[key] || {}), ...patch } };
    setAnswers(next);
    if (patch.value !== undefined) {
      syncToServerAndDeal({ checklist: { answers: next } }, next, notes);
    }
  };

  const uploadChecklistPhoto = async (itemKey, files) => {
    if (!files?.length) return;
    setUploadingKey(itemKey);
    setError(null);
    try {
      const form = new FormData();
      for (const f of files) form.append('file', f, f.name);
      const tag = `checklist:${itemKey}`;
      await api.post(
        `/api/attachments/viewing/${viewing.id}?tags=${encodeURIComponent(tag)}&category=${encodeURIComponent(tag)}`,
        form,
      );
      attachments.reload();
    } catch (e) {
      setError(e);
    } finally {
      setUploadingKey(null);
    }
  };

  const deletePhoto = async (att) => {
    if (!(await confirmDialog({
      title: 'Delete file',
      message: `Delete ${att.filename}?`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    try {
      await api.del(`/api/attachments/file/${att.id}`);
      attachments.reload();
    } catch (e) {
      setError(e);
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
      message: `Delete ${isEvent ? 'event' : 'viewing'} "${viewing.title}"?`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    setSaving(true);
    try {
      await api.del(`/api/viewings/${viewing.id}`);
      if (outboundEnabled && !isIcal) {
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
  const allAtts = attachments.data || [];

  const checklistBody = (
    <div className="space-y-3">
      {sections.map((section) => (
        <div key={section} className="rounded-lg border border-line p-3">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{section}</div>
          <ul className="divide-y divide-line">
            {list
              .filter((q) => (q.section || 'Checks') === section)
              .map((q) => {
                const a = answers[q.key] || {};
                const itemPhotos = allAtts.filter((att) => att.tags?.includes(`checklist:${q.key}`));
                return (
                  <li key={q.key} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium text-ink">{q.label}</span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div role="radiogroup" aria-label={q.label} className="flex gap-1">
                          {VIEWING_ANSWERS.map((o) => (
                            <button
                              key={o.value}
                              type="button"
                              role="radio"
                              aria-checked={a.value === o.value}
                              onClick={() => setAnswer(q.key, { value: a.value === o.value ? null : o.value })}
                              className={cx(
                                'rounded-full px-2.5 py-1 text-xs font-medium ring-1 transition',
                                a.value === o.value ? ANSWER_STYLE[o.value] : 'bg-white text-ink ring-line hover:ring-ink/40',
                              )}
                            >
                              {o.label}
                            </button>
                          ))}
                        </div>
                        <label className="cursor-pointer rounded-md border border-line bg-paper px-2 py-1 text-xs font-medium text-teal hover:bg-teal-soft">
                          {uploadingKey === q.key ? 'Uploading…' : '+ Photo'}
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            className="hidden"
                            disabled={uploadingKey === q.key}
                            onChange={(e) => {
                              uploadChecklistPhoto(q.key, e.target.files);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    </div>
                    {(a.value === 'issue' || a.value === 'unknown' || a.note) && (
                      <div className="mt-2 flex gap-2">
                        <input
                          aria-label={`Note on ${q.label}`}
                          placeholder="What did you see?"
                          value={a.note || ''}
                          onChange={(e) => setAnswer(q.key, { note: e.target.value })}
                          onBlur={() => syncToServerAndDeal({ checklist: { answers } }, answers, notes)}
                          className="h-8 flex-1 rounded-md border border-line bg-white px-2.5 text-xs"
                        />
                      </div>
                    )}
                    {itemPhotos.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {itemPhotos.map((att) => (
                          <ChecklistPhotoThumb key={att.id} att={att} onDelete={deletePhoto} />
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
          </ul>
        </div>
      ))}
    </div>
  );

  return (
    <Modal open wide title={viewing.title} onClose={onClose}>
      <div className="max-h-[80vh] space-y-4 overflow-y-auto pr-1">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-paper p-3 text-sm">
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Tag tone={isEvent ? 'info' : 'accent'}>{isEvent ? 'Event' : 'Viewing'}</Tag>
              {viewing.calendar_target && (
                <Tag tone="neutral" className="capitalize">{viewing.calendar_target}</Tag>
              )}
              {isIcal && <Tag tone="purple">Synced iCal</Tag>}
            </div>
            <div className="mt-1 font-medium text-ink">
              {new Date(viewing.scheduled_for).toLocaleString('en-GB', {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })}
              {viewing.end_at && ` – ${new Date(viewing.end_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`}
            </div>
            {(viewing.address || viewing.postcode) && (
              <div className="text-xs text-muted">{[viewing.address, viewing.postcode].filter(Boolean).join(' · ')}</div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {viewing.deal_id && (
              <a href={`#/deal/${viewing.deal_id}`} className="text-xs font-medium text-teal underline">
                Open deal →
              </a>
            )}
            {viewing.property_id && (
              <a href={`#/property/${viewing.property_id}`} className="text-xs font-medium text-teal underline">
                Open property →
              </a>
            )}
            <Select
              aria-label="Calendar target"
              value={calendarTarget}
              onChange={(nextTarget) => {
                setCalendarTarget(nextTarget);
                syncToServerAndDeal({ calendar_target: nextTarget });
              }}
              options={CALENDAR_OPTIONS}
            />
            <Select
              aria-label="Item status"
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
          </div>
        </div>

        <ErrorNotice error={error} />

        <div className="grid gap-3 sm:grid-cols-2">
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
            onChange={setNotes}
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
              <summary className="cursor-pointer text-sm font-semibold text-ink">Property checklist (optional)</summary>
              <div className="mt-2">{checklistBody}</div>
            </details>
          ) : (
            <>
              <h3 className="text-sm font-semibold text-ink">Viewing checklist</h3>
              {checklistBody}
            </>
          )}
        </div>

        <div className="space-y-3 border-t border-line pt-3">
          <h3 className="text-sm font-semibold text-ink">Follow-up tasks</h3>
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
            <Button onClick={()=>{onClose();window.dispatchEvent(new Event("calendar:add"));}}>+ Event</Button>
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
                    <input type="checkbox" checked={!!f.done} onChange={() => toggleLocalFollowUp(f.id)} className="accent-teal" />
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

function CalendarSyncModal({ settings, onClose, onSynced }) {
  const inbound = settings?.calendar_inbound_sync || {};
  const outbound = settings?.calendar_sync || {};
  const [enabled, setEnabled] = useState(Boolean(inbound.enabled));
  const [personalUrl, setPersonalUrl] = useState(inbound.personalCalendarUrl || '');
  const [workUrl, setWorkUrl] = useState(inbound.workCalendarUrl || '');
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [statusMsg, setStatusMsg] = useState(null);
  const [error, setError] = useState(null);

  const saveConfig = async (overrideEnabled = enabled) => {
    const value = {
      ...inbound,
      enabled: Boolean(overrideEnabled),
      personalCalendarUrl: personalUrl.trim(),
      workCalendarUrl: workUrl.trim(),
    };
    await api.put('/api/config/settings/calendar_inbound_sync', { value });
    return value;
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setStatusMsg(null);
    try {
      await saveConfig();
      setStatusMsg('Inbound calendar sync settings saved.');
      onSynced();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  const handleSyncInbound = async () => {
    setSyncing(true);
    setError(null);
    setStatusMsg(null);
    try {
      const nextEnabled = enabled || Boolean(personalUrl.trim() || workUrl.trim());
      if (nextEnabled && !enabled) setEnabled(true);
      await saveConfig(nextEnabled);
      const res = await api.post('/api/calendar/sync-inbound', {});
      if (res?.skipped === 'disabled') {
        setStatusMsg('Inbound sync is disabled. Enable it above and try again.');
      } else {
        setStatusMsg(`Synced ${res?.synced || 0} event${res?.synced === 1 ? '' : 's'} (Personal: ${res?.personal || 0}, Work: ${res?.work || 0}).`);
      }
      onSynced();
    } catch (e) {
      setError(e);
    } finally {
      setSyncing(false);
    }
  };

  const handlePushOutbound = async () => {
    setPushing(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await api.post('/api/calendar/sync-outbound', {});
      if (res?.skipped) {
        setStatusMsg(res.reason || 'Outbound sync is disabled in Settings › Calendar.');
      } else {
        setStatusMsg(`Pushed ${res?.viewings || 0} viewings/events and ${res?.tasks || 0} tasks (HTTP ${res?.status || 200}).`);
      }
    } catch (e) {
      setError(e);
    } finally {
      setPushing(false);
    }
  };

  return (
    <Modal
      open
      wide
      title="Calendar sync settings"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button onClick={handleSave} disabled={saving || syncing}>
            {saving ? 'Saving…' : 'Save settings'}
          </Button>
          <Button variant="primary" onClick={handleSyncInbound} disabled={saving || syncing}>
            {syncing ? 'Syncing…' : 'Sync calendars now'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <ErrorNotice error={error} />
        {statusMsg && <Notice tone="success">{statusMsg}</Notice>}

        <div className="space-y-3 rounded-lg border border-line bg-paper/50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-ink">Inbound iCal / ICS feeds</h3>
              <p className="text-xs text-muted">Import upcoming events from your Personal and Work calendars into NectarOS.</p>
            </div>
            <Toggle label="Enabled" checked={enabled} onChange={setEnabled} />
          </div>
          <TextInput
            label="Personal calendar iCal / ICS URL"
            placeholder="https://calendar.google.com/calendar/ical/.../basic.ics"
            value={personalUrl}
            onChange={setPersonalUrl}
          />
          <TextInput
            label="Work calendar iCal / ICS URL"
            placeholder="https://outlook.office365.com/owa/calendar/.../reachcalendar.ics"
            value={workUrl}
            onChange={setWorkUrl}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-white p-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-ink">
              <span>Outbound webhook sync</span>
              <Tag tone={outbound.enabled ? 'success' : 'neutral'}>{outbound.enabled ? 'Enabled' : 'Off'}</Tag>
            </div>
            <p className="mt-0.5 text-xs text-muted">
              {outbound.webhookUrl ? `Target: ${outbound.webhookUrl}` : 'Configure outbound n8n webhook in Settings › Calendar.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a href="#/settings/calendar" onClick={onClose} className="text-xs font-medium text-teal hover:underline">
              Settings →
            </a>
            <Button size="sm" disabled={pushing || !outbound.enabled} onClick={handlePushOutbound}>
              {pushing ? 'Pushing…' : 'Push outbound'}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function CalendarView({ initialId = null }) {
  const session = useSession();
  const [month, setMonth] = useState(() => calendarDay(Date.now()).slice(0, 7));
  const [eventShortcut,setEventShortcut] = useState(() => location.hash.includes('?event=1'));
  const [scheduleDate, setScheduleDate] = useState(eventShortcut ? calendarDay(Date.now()) : null);
  const [hidden,setHidden] = useState({});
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
    const [viewings, contacts, companies, projects, properties, settings, tasks] = await Promise.all([
      loadAll('viewings',{sort:'scheduled_for',dir:'asc'}),
      api.get('/api/contacts', { limit: 5000, sort: 'name' }).catch(() => []),
      api.get('/api/companies', { limit: 5000, sort: 'name' }).catch(() => []),
      api.get('/api/projects', { limit: 500 }).catch(() => []),
      api.get('/api/properties', { limit: 5000, sort: 'name' }).catch(() => []),
      api.get('/api/config/settings').catch(() => ({})),
      loadAll('tasks'),
    ]);
    return { viewings, contacts, companies, projects, properties, settings, tasks };
  }, 'calendar-page');

  const viewings = useMemo(() => calendarRows(data.data?.viewings, data.data?.tasks)
    .filter(row => !hidden[row.category]), [data.data, hidden]);
  const openEntry = v => v.category === 'Tasks' ? location.hash = v.href : setActiveId(v.id);
  const contacts = data.data?.contacts || [];
  const companies = data.data?.companies || [];
  const projects = data.data?.projects || [];
  const properties = data.data?.properties || [];
  const serverSettings = data.data?.settings || {};
  const outboundEnabled = Boolean(serverSettings?.calendar_sync?.enabled);
  const activeViewing = viewings.find((v) => v.id === activeId) || null;
  const cells = useMemo(() => monthGrid(month), [month]);

  const byDate = useMemo(() => {
    const map = {};
    for (const v of viewings) {
      const d = calendarDay(v.scheduled_for);
      if (!d) continue;
      if (!map[d]) map[d] = [];
      map[d].push(v);
    }
    return map;
  }, [viewings]);

  const todayIso = calendarDay(Date.now());

  if (!session.isOwner) return <Notice>Only the owner can manage calendar events.</Notice>;

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Workspace"
        title="Calendar"
        subtitle="Schedule property viewings and events, complete checklists and sync personal & work calendars."
        actions={
          <>
            <Button onClick={() => setSyncOpen(true)}>
              Calendar sync
            </Button>
            <Button variant="primary" onClick={() => setScheduleDate(todayIso)}>
              + Add to calendar
            </Button>
          </>
        }
      />

      <ErrorNotice error={data.error} onRetry={data.reload} />

      <div className="flex flex-wrap gap-3 text-sm">
        {['Tasks','Viewings','Synced','Manual'].map(key => <label key={key} className="flex items-center gap-1">
          <input type="checkbox" checked={!hidden[key]} onChange={()=>setHidden({...hidden,[key]:!hidden[key]})}/>{key}
        </label>)}
      </div>
      <Card padded={false}>
        <div className="flex items-center justify-between gap-2 border-b border-line px-2.5 py-2 sm:px-4 sm:py-2.5">
          <div className="flex min-w-0 items-center gap-1 sm:gap-2">
            <Button size="sm" onClick={() => setMonth((m) => shiftMonth(m, -1))} aria-label="Previous month">
              ←<span className="hidden sm:inline"> Prev</span>
            </Button>
            <h2 className="min-w-0 truncate text-center font-display text-sm font-semibold text-ink sm:min-w-[160px] sm:text-base">
              {formatMonthTitle(month)}
            </h2>
            <Button size="sm" onClick={() => setMonth((m) => shiftMonth(m, 1))} aria-label="Next month">
              <span className="hidden sm:inline">Next </span>→
            </Button>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setMonth(todayIso.slice(0, 7))}>
            Today
          </Button>
        </div>

        {data.loading && !data.data ? (
          <Loading />
        ) : (
          <div className="w-full overflow-hidden">
            <div className="grid grid-cols-7 border-b border-line bg-paper text-center text-[10px] font-semibold uppercase tracking-wide text-muted sm:text-[11px]">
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
                    role="button"
                    tabIndex={0}
                    onClick={() => list.length && window.innerWidth<640 ? setSelectedDay(cell.iso) : setScheduleDate(cell.iso)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setScheduleDate(cell.iso);
                      }
                    }}
                    className={cx(
                      'min-w-0 min-h-[54px] cursor-pointer border-b border-r border-line p-1 text-left transition hover:bg-paper/70 sm:min-h-[108px] sm:p-1.5 [&:nth-child(7n)]:border-r-0',
                      !cell.inMonth && 'bg-paper/40 text-muted',
                    )}
                  >
                    <div className="mb-0.5 flex items-center justify-between sm:mb-1">
                      <span
                        className={cx(
                          'inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-medium sm:h-6 sm:w-6 sm:text-xs',
                          isToday ? 'bg-ink text-lime font-semibold' : cell.inMonth ? 'text-ink' : 'text-muted',
                        )}
                      >
                        {cell.day}
                      </span>
                      {list.length > 0 && <span className="hidden text-[10px] text-muted sm:inline">{list.length}</span>}
                    </div>
                    {list.length > 0 && (
                      <div className="flex flex-wrap gap-0.5 px-0.5 sm:hidden">
                        {list.slice(0, 3).map((v) => (
                          <span
                            key={v.id}
                            className={cx(
                              'h-1.5 w-1.5 rounded-full',
                              v.status === 'cancelled' ? 'bg-muted/40' : v.event_type === 'event' ? 'bg-sky-500' : 'bg-teal',
                            )}
                          />
                        ))}
                        {list.length > 3 && <span className="text-[9px] leading-none text-muted">+{list.length - 3}</span>}
                      </div>
                    )}
                    <div className="hidden space-y-1 sm:block">
                      {list.map((v) => {
                        const isEvent = v.event_type === 'event';
                        return (
                          <button
                            key={v.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEntry(v);
                            }}
                            className={cx(
                              'block w-full truncate rounded border px-1.5 py-1 text-left text-xs transition',
                              v.status === 'cancelled'
                                ? 'border-line bg-paper text-muted line-through'
                                : v.status === 'completed'
                                  ? 'border-teal/30 bg-teal-soft text-teal'
                                  : isEvent
                                    ? 'border-sky-200 bg-sky-50/70 text-ink hover:border-teal'
                                    : 'border-line bg-white text-ink hover:border-teal',
                            )}
                          >
                            <span className="font-semibold tabular-nums">
                              {v.category==='Tasks' ? 'Due' : new Date(v.scheduled_for).toLocaleTimeString('en-GB', { timeZone:'Europe/London',hour: '2-digit', minute: '2-digit' })}
                            </span>{' '}
                            {v.calendar_target === 'personal' && <span className="text-[10px] font-semibold text-indigo-700">[P] </span>}
                            {v.title}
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
        <Card title="Upcoming calendar items">
          <div className="divide-y divide-line">
            {viewings.filter(v=>calendarDay(v.scheduled_for)>=todayIso).slice(0, 15).map((v) => {
              const isEvent = v.event_type === 'event';
              return (
                <div
                  key={v.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm first:pt-0 last:pb-0"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEntry(v)}
                      className="text-left font-medium text-teal hover:underline"
                    >
                      {v.title}
                    </button>
                    <Tag tone={isEvent ? 'info' : 'accent'}>{v.category === 'Tasks' ? 'Task' : isEvent ? 'Event' : 'Viewing'}</Tag>
                    {v.calendar_target && (
                      <Tag tone="neutral" className="capitalize">{v.calendar_target}</Tag>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted">
                    <span>
                      {new Date(v.scheduled_for).toLocaleString('en-GB', {
                        day: 'numeric', month:'short',timeZone:'Europe/London',
                        ...(v.category==='Tasks'?{}:{hour:'2-digit',minute:'2-digit'}),
                      })}
                    </span>
                    <Tag tone={STATUS_TONE[v.status] || 'neutral'}>{v.status}</Tag>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {selectedDay && <Modal open title={selectedDay} onClose={()=>setSelectedDay(null)}>
        <div className="grid gap-2">
          {byDate[selectedDay]?.map(entry=><button key={entry.id} className="border-b border-line py-2 text-left text-sm"
            onClick={()=>{setSelectedDay(null);openEntry(entry);}}>
            <span className="mr-2 text-teal">{entry.category}</span>{entry.title}</button>)}
          <Button onClick={()=>{setScheduleDate(selectedDay);setSelectedDay(null);}}>+ Add to calendar</Button>
        </div>
      </Modal>}
      {scheduleDate && (
        <ScheduleModal
          initialType={eventShortcut ? 'event' : 'viewing'} dateIso={scheduleDate}
          contacts={contacts}
          companies={companies}
          properties={properties}
          outboundEnabled={outboundEnabled}
          onClose={() => {setEventShortcut(false);setScheduleDate(null);}}
          onCreated={(created) => {
            setEventShortcut(false); setScheduleDate(null);
            data.reload();
            setActiveId(created.id);
          }}
        />
      )}

      {activeViewing && (
        <ViewingDetailModal
          key={activeViewing.id}
          viewing={activeViewing}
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
        <CalendarSyncModal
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

