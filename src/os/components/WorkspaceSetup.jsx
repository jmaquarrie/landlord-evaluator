import { useState } from 'react';
import { Button, Modal, Toggle } from '../../components/ui.jsx';
import { goals } from '../../lib/workspaceFocus.js';
import { ErrorNotice } from '../components.jsx';
import { useSession } from '../session.jsx';

export function WorkspaceSetup({ onClose }) {
  const session = useSession();
  const [chosen, setChosen] = useState(session.preferences?.workspaceFocus || []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const links = new Map(goals.filter(([id]) => chosen.includes(id)).map(([, , , path, name]) => [path, name]));
  async function save(path) {
    setBusy(true);
    try {
      await session.updatePreferences({ workspaceFocus: chosen });
      onClose();
      if (path) window.location.hash = '/settings/' + path;
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      title="What would you like to use NectarOS for?"
      onClose={onClose}
      footer={
        <Button disabled={busy} onClick={() => save()}>
          Save workspace
        </Button>
      }
    >
      <div className="space-y-3 text-sm">
        <p>
          Choose one or more. This adjusts your menu and Today figures. Your saved shortcuts and pinned reports stay in place. Change this
          anytime in Today settings.
        </p>
        <Toggle label="Everything" checked={!chosen.length} onChange={() => setChosen([])} />
        {goals.map(
          ([id, label, pages]) =>
            pages.split(' ').some(session.canOpen) && (
              <Toggle
                key={id}
                label={label}
                checked={chosen.includes(id)}
                onChange={(checked) => setChosen((prev) => (checked ? [...prev, id] : prev.filter((k) => k !== id)))}
              />
            ),
        )}
        {session.isOwner && links.size > 0 && (
          <div className="space-y-2 border-t border-line pt-3">
            <p>Suggested setup</p>
            <div className="flex flex-wrap gap-2">
              {[...links].map(([path, name]) => (
                <Button key={path} disabled={busy} onClick={() => save(path)}>
                  Save and open {name}
                </Button>
              ))}
            </div>
          </div>
        )}
        <ErrorNotice error={error} />
      </div>
    </Modal>
  );
}
