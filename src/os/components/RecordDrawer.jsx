// Slide-over side panel for quick peeking and editing records without leaving a list view.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Heading, IconButton, Row, Select, Tag, TextArea, TextInput } from '../../components/ui.jsx';
import { dealStages } from '../../lib/defaults.js';
import { useDialogFocus } from '../../lib/dialogFocus.js';
import { stepRecordId } from '../../lib/inlineEdit.js';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { EntityChip, ErrorNotice, Loading } from '../components.jsx';
import { money } from '../fields.js';
import { STRATEGIES, dayMonth } from '../format.js';
import { useSession } from '../session.jsx';
import { toastSaved } from '../toast.js';

const TYPE_META = {
  contact: { label: 'Contact', endpoint: 'contacts' },
  company: { label: 'Company', endpoint: 'companies' },
  property: { label: 'Property', endpoint: 'properties' },
  deal: { label: 'Deal', endpoint: null },
  project: { label: 'Project', endpoint: 'projects' },
};

const PROPERTY_STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'refurb', label: 'Refurb' },
  { value: 'void', label: 'Void' },
  { value: 'pipeline', label: 'Pipeline' },
  { value: 'sold', label: 'Sold' },
];

const PROJECT_STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'on_hold', label: 'On hold' },
  { value: 'completed', label: 'Completed' },
  { value: 'archived', label: 'Archived' },
];

function initialDraft(type, rec) {
  if (!rec) return {};
  if (type === 'contact') {
    return {
      phone: rec.phone || '',
      email: rec.email || '',
      next_follow_up_on: rec.next_follow_up_on || '',
      notes: rec.notes || '',
    };
  }
  if (type === 'company') {
    return {
      phone: rec.phone || '',
      email: rec.email || '',
      website: rec.website || '',
      notes: rec.notes || '',
    };
  }
  if (type === 'property') {
    return {
      status: rec.status || 'active',
      strategy: rec.strategy || '',
      notes: rec.notes || '',
    };
  }
  if (type === 'deal') {
    return {
      stage: rec.stage || '',
      notes: rec.notes || '',
    };
  }
  if (type === 'project') {
    return {
      status: rec.status || 'active',
      notes: rec.notes || '',
    };
  }
  return {};
}

function computePatch(type, rec, draft) {
  if (!rec) return null;
  const fields = {
    contact: ['phone', 'email', 'next_follow_up_on', 'notes'],
    company: ['phone', 'email', 'website', 'notes'],
    property: ['status', 'strategy', 'notes'],
    deal: ['stage', 'notes'],
    project: ['status', 'notes'],
  }[type] || [];
  const patch = {};
  for (const key of fields) {
    const cur = rec[key] ?? '';
    const nextRaw = draft[key] ?? '';
    const next = typeof nextRaw === 'string' ? nextRaw.trim() : nextRaw;
    if (String(next) !== String(cur).trim()) {
      patch[key] = type === 'deal' ? next : (next === '' ? null : next);
    }
  }
  return Object.keys(patch).length ? patch : null;
}

export default function RecordDrawer({ type, id, ids = [], onClose, onPickId, onSaved }) {
  const open = Boolean(type && id && TYPE_META[type]);
  const panelRef = useRef(null);
  const session = useSession();
  const { deals, settings, updateDeal } = useStore();
  const meta = type ? TYPE_META[type] : null;
  const isDeal = type === 'deal';

  const load = useLoad(
    () => (open && !isDeal && meta?.endpoint ? api.get(`/api/${meta.endpoint}/${encodeURIComponent(id)}`) : Promise.resolve(null)),
    open ? `drawer:${type}:${id}` : 'drawer:closed',
  );

  const record = isDeal ? deals.find((d) => d.id === id) || null : load.data;
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);

  useEffect(() => {
    setDraft(initialDraft(type, record));
    setSaveError(null);
  }, [type, id, record?.id, record?.updated_at, record?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  useDialogFocus(panelRef, open);

  const prevId = useMemo(() => stepRecordId(ids, id, -1), [ids, id]);
  const nextId = useMemo(() => stepRecordId(ids, id, 1), [ids, id]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose?.();
      } else if (e.altKey && e.key === 'ArrowUp' && prevId && onPickId) {
        e.preventDefault();
        onPickId(prevId);
      } else if (e.altKey && e.key === 'ArrowDown' && nextId && onPickId) {
        e.preventDefault();
        onPickId(nextId);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose, onPickId, prevId, nextId]);

  if (!open || typeof document === 'undefined') return null;

  const canEdit = (() => {
    if (!record) return false;
    if (isDeal) return true;
    if (type === 'contact' || type === 'company') return session.isOwner || (session.me?.write?.length > 0);
    return session.canWrite(record.entity_id);
  })();

  const patch = computePatch(type, record, draft);
  const dirty = Boolean(patch);

  const title = record
    ? (record.name || record.address || meta.label)
    : meta.label;

  const save = async () => {
    if (!patch || !record || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      let updated;
      if (isDeal) {
        updateDeal(record.id, patch);
        updated = { ...record, ...patch };
      } else {
        updated = await api.patch(`/api/${meta.endpoint}/${encodeURIComponent(id)}`, patch);
        load.reload();
      }
      toastSaved('Saved');
      onSaved?.(updated);
    } catch (err) {
      setSaveError(err);
    } finally {
      setSaving(false);
    }
  };

  const stages = dealStages(settings).map((s) => ({ value: s, label: s }));
  const strategyOptions = [{ value: '', label: 'Not set' }, ...STRATEGIES];

  return createPortal(
    <div
      className="anim-fade fixed inset-0 z-[100] flex justify-end bg-scrim/35 backdrop-blur-[1px] no-print"
      onClick={onClose}
    >
      <aside
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={`${meta.label} details`}
        onClick={(e) => e.stopPropagation()}
        className="anim-drawer-right flex h-[100dvh] w-full max-w-lg flex-col border-l border-line bg-elevated shadow-float outline-none"
      >
        <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3 pt-safe">
          <div className="min-w-0">
            <div className="text-xs font-medium leading-snug text-muted">{meta.label}</div>
            <Heading as="h2" size="title" className="truncate">{title}</Heading>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {ids.length > 1 && onPickId && (
              <>
                <IconButton icon="up" label="Previous record" disabled={!prevId} onClick={() => prevId && onPickId(prevId)} />
                <IconButton icon="down" label="Next record" disabled={!nextId} onClick={() => nextId && onPickId(nextId)} />
              </>
            )}
            <IconButton label="Close panel" onClick={onClose} />
          </div>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {!isDeal && load.loading && !record && <Loading />}
          {!isDeal && load.error && <ErrorNotice error={load.error} onRetry={load.reload} />}
          {saveError && <ErrorNotice error={saveError} />}

          {record && type === 'contact' && (
            <>
              <div className="flex flex-wrap gap-1.5">
                {record.kind && <Tag>{record.kind}</Tag>}
                {record.company && <Tag tone="neutral">{record.company}</Tag>}
                {record.core_team && <Tag tone="accent">Core team</Tag>}
                {record.do_not_call && <Tag tone="danger">Do not call</Tag>}
              </div>
              <div className="space-y-3">
                <TextInput label="Phone" type="tel" value={draft.phone} disabled={!canEdit} onChange={(v) => setDraft((d) => ({ ...d, phone: v }))} />
                <TextInput label="Email" type="email" value={draft.email} disabled={!canEdit} onChange={(v) => setDraft((d) => ({ ...d, email: v }))} />
                <TextInput label="Next follow-up" type="date" value={draft.next_follow_up_on} disabled={!canEdit} onChange={(v) => setDraft((d) => ({ ...d, next_follow_up_on: v }))} />
                <TextArea label="Notes" rows={4} value={draft.notes} disabled={!canEdit} onChange={(v) => setDraft((d) => ({ ...d, notes: v }))} />
              </div>
            </>
          )}

          {record && type === 'company' && (
            <>
              <div className="flex flex-wrap gap-1.5">
                {record.kind && <Tag>{record.kind}</Tag>}
              </div>
              <div className="space-y-3">
                <TextInput label="Phone" type="tel" value={draft.phone} disabled={!canEdit} onChange={(v) => setDraft((d) => ({ ...d, phone: v }))} />
                <TextInput label="Email" type="email" value={draft.email} disabled={!canEdit} onChange={(v) => setDraft((d) => ({ ...d, email: v }))} />
                <TextInput label="Website" value={draft.website} disabled={!canEdit} onChange={(v) => setDraft((d) => ({ ...d, website: v }))} />
                <TextArea label="Notes" rows={4} value={draft.notes} disabled={!canEdit} onChange={(v) => setDraft((d) => ({ ...d, notes: v }))} />
              </div>
            </>
          )}

          {record && type === 'property' && (
            <>
              <div className="panel-inset px-3 py-2">
                {record.entity_id && <Row label="Owner" value={<EntityChip id={record.entity_id} />} />}
                {record.address && <Row label="Address" value={record.address} />}
                {record.postcode && <Row label="Postcode" value={record.postcode} />}
                {session.can('finance') && record.purchase_price != null && (
                  <Row label="Purchase price" value={money(record.purchase_price)} />
                )}
              </div>
              <div className="space-y-3">
                <Select
                  label="Status"
                  value={draft.status}
                  disabled={!canEdit}
                  options={PROPERTY_STATUS_OPTIONS}
                  onChange={(v) => setDraft((d) => ({ ...d, status: v }))}
                />
                <Select
                  label="Strategy"
                  value={draft.strategy}
                  disabled={!canEdit}
                  options={strategyOptions}
                  onChange={(v) => setDraft((d) => ({ ...d, strategy: v }))}
                />
                <TextArea label="Notes" rows={4} value={draft.notes} disabled={!canEdit} onChange={(v) => setDraft((d) => ({ ...d, notes: v }))} />
              </div>
            </>
          )}

          {record && type === 'deal' && (
            <>
              <div className="panel-inset px-3 py-2">
                {record.postcode && <Row label="Postcode" value={record.postcode} />}
                {record.askingPrice != null && <Row label="Asking price" value={money(record.askingPrice)} />}
                {record.rent != null && <Row label="Est. rent" value={`${money(record.rent)}/mo`} />}
              </div>
              <div className="space-y-3">
                <Select
                  label="Stage"
                  value={draft.stage}
                  disabled={!canEdit}
                  options={stages}
                  onChange={(v) => setDraft((d) => ({ ...d, stage: v }))}
                />
                <TextArea label="Notes" rows={4} value={draft.notes} disabled={!canEdit} onChange={(v) => setDraft((d) => ({ ...d, notes: v }))} />
              </div>
            </>
          )}

          {record && type === 'project' && (
            <>
              <div className="panel-inset px-3 py-2">
                {record.entity_id && <Row label="Owner" value={<EntityChip id={record.entity_id} />} />}
                {record.target_on && <Row label="Target date" value={dayMonth(record.target_on)} />}
              </div>
              <div className="space-y-3">
                <Select
                  label="Status"
                  value={draft.status}
                  disabled={!canEdit}
                  options={PROJECT_STATUS_OPTIONS}
                  onChange={(v) => setDraft((d) => ({ ...d, status: v }))}
                />
                <TextArea label="Notes" rows={4} value={draft.notes} disabled={!canEdit} onChange={(v) => setDraft((d) => ({ ...d, notes: v }))} />
              </div>
            </>
          )}
        </div>

        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-line bg-paper/50 px-4 py-2.5 pb-safe sm:py-2.5">
          <Button href={`#/${type}/${encodeURIComponent(id)}`} onClick={onClose}>Open full record</Button>
          {canEdit && dirty && (
            <Button variant="primary" disabled={saving} onClick={save}>
              {saving ? 'Saving…' : 'Save changes'}
            </Button>
          )}
        </footer>
      </aside>
    </div>,
    document.body,
  );
}
