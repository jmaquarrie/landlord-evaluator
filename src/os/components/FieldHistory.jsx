// The clock beside a contact's field: what it used to say, when it changed, and putting a value back (F-461).
import { useState } from 'react';
import { Button, IconButton, Modal, Tag, cx } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, formatCustom } from '../components.jsx';
import { dayMonth } from '../format.js';
import { decisionDate } from './DecisionDetails.jsx';

const CHANNELS = { email: 'Email', sms: 'SMS', call: 'Phone call' };

function valueText(field, def, h) {
  const v = h.values;
  if (def) return formatCustom(def, v.value);
  if (field === 'company') return h.company;
  if (field === 'preferred_channel') return CHANNELS[v.preferred_channel] || 'No preference';
  if (field === 'do_not_call') return v.do_not_call ? 'Do not call' : 'Allowed';
  if (field === 'follow_up') return v.next_follow_up_on ? `On ${dayMonth(v.next_follow_up_on)}` : v.follow_up_days ? `Every ${v.follow_up_days} days` : 'Cadence for the type';
  if (field === 'trades' || field === 'tags') return v[field]?.join(', ');
  return v[field];
}

function HistoryModal({ contactId, field, label, def, canWrite, onClose, onRestored }) {
  const load = useLoad(() => api.get(`/api/contacts/${encodeURIComponent(contactId)}/field-history`, { field }), `field-history:${contactId}:${field}`);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const restore = async (h) => {
    setBusy(h.id);
    setError(null);
    try {
      await api.post(`/api/contacts/${encodeURIComponent(contactId)}/field-history/restore`, { field, entry: h.id });
      onRestored();
      onClose();
    } catch (e) {
      setError(e);
      setBusy(null);
    }
  };
  const list = load.data || [];
  return (
    <Modal open title={`${label} history`} onClose={onClose}>
      <div className="space-y-3">
        <ErrorNotice error={error || load.error} onRetry={load.error ? load.reload : undefined} />
        {load.loading ? <Loading /> : (
          <ul className="divide-y divide-line">
            {list.map((h) => {
              const text = valueText(field, def, h);
              return (
                <li key={h.id} className="flex items-start gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={cx('break-words text-sm font-medium', text ? 'text-ink' : 'text-muted')}>{text || 'Empty'}</span>
                      {h.current && <Tag tone="success">Current</Tag>}
                    </div>
                    <div className="text-xs text-muted">{h.at ? `Set ${decisionDate(h.at)}${h.by ? ` by ${h.by}` : ''}` : h.current && list.length > 1 ? 'Changed at an unrecorded time' : 'From before the history starts'}</div>
                  </div>
                  {canWrite && !h.current && <Button size="sm" disabled={!!busy} aria-label={`Restore ${text || 'empty'}`} onClick={() => restore(h)}>{busy === h.id ? 'Restoring…' : 'Restore'}</Button>}
                </li>
              );
            })}
          </ul>
        )}
        {!load.loading && list.length === 1 && <p className="text-sm text-muted">This has not changed.</p>}
      </div>
    </Modal>
  );
}

/** Shows on hover or focus of the row it sits in (which needs the `group` class), and always on touch. */
export default function FieldHistory({ contactId, field, label, def = null, canWrite, onRestored, className }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton icon="clock" label={`${label} history`} onClick={() => setOpen(true)}
        className={cx('opacity-0 focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-60', className)} />
      {open && <HistoryModal {...{ contactId, field, label, def, canWrite, onRestored }} onClose={() => setOpen(false)} />}
    </>
  );
}
