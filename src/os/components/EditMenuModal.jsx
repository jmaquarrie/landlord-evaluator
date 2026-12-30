// Lazy-loaded sidebar Edit menu modal (extracted from App.jsx).
import { useState } from 'react';
import { IconButton, TextButton, Toggle } from '../../components/ui.jsx';
import { DESTINATIONS } from '../../lib/destinations.js';
import { entriesToPreference, moveEntry, resolveEditableSidebarEntries, writeLocalSidebarNav } from '../../lib/sidebarNav.js';
import { ActionsMenu } from '../components.jsx';
import { useSession } from '../session.jsx';
import FormModal from './FormModal.jsx';

export default function EditMenuModal({ onClose, byId, currentPref, onSaved }) {
  const session = useSession();
  const [entries, setEntries] = useState(() => resolveEditableSidebarEntries(DESTINATIONS, byId, currentPref, session.canOpen));
  const [expanded, setExpanded] = useState(() => new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const toggleGroupExpand = (key) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleEntryHidden = (idx) => {
    setEntries((prev) => prev.map((e, i) => (i === idx ? { ...e, hidden: !e.hidden } : e)));
  };

  const moveTop = (idx, delta) => {
    setEntries((prev) => moveEntry(prev, idx, delta));
  };

  const toggleChildHidden = (groupIdx, childId) => {
    setEntries((prev) => prev.map((e, i) => (
      i !== groupIdx ? e : { ...e, items: e.items.map((it) => (it.id === childId ? { ...it, hidden: !it.hidden } : it)) }
    )));
  };

  const moveChild = (groupIdx, childIdx, delta) => {
    setEntries((prev) => prev.map((e, i) => (
      i !== groupIdx ? e : { ...e, items: moveEntry(e.items, childIdx, delta) }
    )));
  };

  const persist = async (nextPref) => {
    setSaving(true);
    setError(null);
    try {
      writeLocalSidebarNav(nextPref);
      if (session.status === 'ready' && (session.me?.user || session.isOwner)) {
        await session.updatePreferences({ sidebarNav: nextPref });
      }
      onSaved(nextPref);
      window.dispatchEvent(new Event('nectar:sidebar-nav'));
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => persist(null);
  const handleStreamlined = () => {
    const STREAMLINE_HIDE = new Set(['group:Automations', 'group:Data', 'areas', 'rental-rules']);
    const next = entries.map((e) => ({
      ...e,
      hidden: STREAMLINE_HIDE.has(e.id || e.key),
      ...(e.kind === 'group' ? {
        items: e.items.map((it) => ({ ...it, hidden: STREAMLINE_HIDE.has(it.id) })),
      } : {}),
    }));
    setEntries(next);
  };
  const handleSave = () => persist(entriesToPreference(entries));

  return (
    <FormModal title="Edit menu" onClose={onClose} save={handleSave} busy={saving} error={error}
      left={<ActionsMenu label="Layouts" items={[
        { label: 'Shorter menu', onClick: handleStreamlined },
        { label: 'Reset to default', onClick: handleReset },
      ]} />}>
        <ul className="divide-y divide-line">
          {entries.map((entry, idx) => {
            const isGroup = entry.kind === 'group';
            const isOpen = expanded.has(entry.key);
            return (
              <li key={entry.key} className="py-1.5">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1"><Toggle label={entry.label} checked={!entry.hidden} onChange={() => toggleEntryHidden(idx)} /></div>
                  {isGroup && (
                    <TextButton onClick={() => toggleGroupExpand(entry.key)} aria-expanded={isOpen}>
                      {isOpen ? 'Hide items' : `${entry.items.length} items`}
                    </TextButton>
                  )}
                  <div className="flex shrink-0 items-center gap-0.5">
                    <IconButton icon="up" label={`Move ${entry.label} up`} disabled={idx === 0} onClick={() => moveTop(idx, -1)} />
                    <IconButton icon="down" label={`Move ${entry.label} down`} disabled={idx === entries.length - 1} onClick={() => moveTop(idx, 1)} />
                  </div>
                </div>
                {isGroup && isOpen && (
                  <ul className="mt-1 space-y-1 pl-6">
                    {entry.items.map((child, cIdx) => (
                      <li key={child.id} className="flex items-center gap-2">
                        <div className="min-w-0 flex-1"><Toggle label={child.label} checked={!child.hidden} onChange={() => toggleChildHidden(idx, child.id)} /></div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <IconButton icon="up" label={`Move ${child.label} up`} disabled={cIdx === 0} onClick={() => moveChild(idx, cIdx, -1)} />
                          <IconButton icon="down" label={`Move ${child.label} down`} disabled={cIdx === entry.items.length - 1} onClick={() => moveChild(idx, cIdx, 1)} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
    </FormModal>
  );
}
