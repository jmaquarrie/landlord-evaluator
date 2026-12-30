// Lazy-loaded help, keyboard shortcuts and walkthrough launcher modal (extracted from App.jsx).
import { useEffect, useState } from 'react';
import { Button, Heading, Modal, Tabs, Tag, TextButton } from '../../components/ui.jsx';
import { WALKTHROUGH_GROUPS, availableWalkthroughs, walkthroughForSection } from '../../lib/walkthroughs.js';
import { useSession } from '../session.jsx';
import { useWalkthrough } from './Walkthrough.jsx';

export default function ShortcutsModal({ open, onClose, section = '', shortcutChords = [], statusCard = null }) {
  const session = useSession();
  const walkthrough = useWalkthrough();
  const [tab, setTab] = useState('shortcuts');
  const tours = availableWalkthroughs(session.canOpen);
  const currentTour = walkthroughForSection(section, session.canOpen);
  const visibleChords = shortcutChords.filter((c) => session.canOpen(c.id));
  const progress = walkthrough?.progress || {};
  const hasProgress = Object.keys(progress).length > 0;

  useEffect(() => { if (open) setTab('shortcuts'); }, [open]);

  const launch = (id) => {
    onClose();
    walkthrough?.startTour(id);
  };

  const footer = (
    <div className="flex w-full flex-nowrap items-center justify-between gap-2">
      <div>
        {tab === 'walkthroughs' && hasProgress && (
          <TextButton tone="muted" onClick={() => walkthrough?.resetProgress()}>
            Reset progress
          </TextButton>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        {session.status === 'ready' && session.isAdmin && <Button onClick={() => { onClose(); window.dispatchEvent(new Event('nectar:feedback')); }}>Feedback on this page</Button>}
        <Button onClick={onClose}>Close</Button>
      </div>
    </div>
  );

  return (
    <Modal open={open} wide title="Help & walkthroughs" onClose={onClose} footer={footer}>
      <div className="space-y-4 text-left text-xs">
        <Tabs
          label="Help section"
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'shortcuts', label: 'Shortcuts' },
            { id: 'walkthroughs', label: 'Walkthroughs' },
          ]}
        />

        {tab === 'walkthroughs' ? (
          <div className="space-y-4">
            {currentTour && (
              <div className="panel-inset flex flex-nowrap items-center justify-between gap-3 border-brand/25 bg-brand-soft/60 px-3 py-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Tag tone="accent">This page</Tag>
                    <span className="font-semibold text-ink">{currentTour.title}</span>
                    <span className="text-2xs tabular-nums text-muted">{currentTour.steps.length} steps</span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted">{currentTour.summary}</p>
                </div>
                <Button variant="primary" onClick={() => launch(currentTour.id)}>
                  {progress[currentTour.id]?.status === 'done' ? 'Replay' : 'Start tutorial'}
                </Button>
              </div>
            )}

            <div className="space-y-3">
              {WALKTHROUGH_GROUPS.map((group) => {
                const items = tours.filter((t) => t.group === group);
                if (!items.length) return null;
                return (
                  <div key={group}>
                    <Heading size="label" className="mb-1.5">{group}</Heading>
                    <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-paper/40">
                      {items.map((t) => {
                        const state = progress[t.id]?.status;
                        return (
                          <div key={t.id} className="flex flex-nowrap items-center justify-between gap-2.5 px-3 py-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-ink">{t.title}</span>
                                <span className="text-2xs tabular-nums text-muted">{t.steps.length} {t.steps.length === 1 ? 'step' : 'steps'}</span>
                                {state === 'done' && <Tag tone="success">Done</Tag>}
                                {state === 'skipped' && <Tag>Skipped</Tag>}
                              </div>
                              <p className="truncate text-2xs text-muted">{t.summary}</p>
                            </div>
                            <Button onClick={() => launch(t.id)}>
                              {state === 'done' ? 'Replay' : 'Start'}
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <Heading size="label" className="mb-1.5">Global</Heading>
              <div className="divide-y divide-line rounded-xl border border-line bg-paper/40">
                {[
                  { keys: '⌘K / Ctrl+K', label: 'Command palette & quick actions' },
                  { keys: '?', label: 'Open help, walkthroughs & shortcuts' },
                  { keys: '[', label: 'Show or hide side menu' },
                  { keys: ']', label: 'Show or hide record details panel' },
                  { keys: 'Alt+↑ / Alt+↓', label: 'Previous or next record' },
                  { keys: 'Esc', label: 'Close modal, drawer, or skip walkthrough' },
                ].map((row) => (
                  <div key={row.keys} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="text-ink">{row.label}</span>
                    <kbd className="rounded-md border border-line bg-paper px-1.5 py-0.5 font-mono text-2xs font-medium text-ink">{row.keys}</kbd>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <Heading size="label" className="mb-1.5">Go to (press g, then key)</Heading>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {visibleChords.map((c) => (
                  <div key={c.key} className="panel-inset flex items-center justify-between gap-2 px-3 py-2">
                    <span className="text-ink">{c.label}</span>
                    <span className="inline-flex items-center gap-1">
                      <kbd className="rounded-md border border-line bg-paper px-1.5 py-0.5 font-mono text-2xs text-muted">g</kbd>
                      <kbd className="rounded-md border border-line bg-paper px-1.5 py-0.5 font-mono text-2xs font-semibold text-ink">{c.key}</kbd>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
        {statusCard}
      </div>
    </Modal>
  );
}
