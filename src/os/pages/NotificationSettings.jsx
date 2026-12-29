// Settings > Notifications: choose which item types appear in the Notification Center
// and manage dismissed (hidden) notifications.
import { useEffect, useMemo, useState } from 'react';
import { Button, Card, Notice, Tag, TextButton, TextInput, Toggle, Heading } from '../../components/ui.jsx';
import { NOTIFICATION_GROUPS, availableNotificationTypes } from '../../lib/notifications.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import PhoneAlerts from '../components/PhoneAlerts.jsx';
import { useNotificationCenter } from '../components/NotificationCenter.jsx';
import { useSession } from '../session.jsx';

export default function NotificationSettings() {
  const session = useSession();
  const nc = useNotificationCenter();
  const settingsLoad = useLoad(
    () => api.get('/api/notifications/settings'),
    `notification-settings-${session.me?.user?.id || 'owner'}`,
  );

  // The server knows which kinds this account can get.
  const available = useMemo(() => {
    const sent = settingsLoad.data?.types && new Set(settingsLoad.data.types.map((t) => t.id));
    return availableNotificationTypes(session.isOwner).filter((t) => !sent || sent.has(t.id));
  }, [session.isOwner, settingsLoad.data]);

  const [disabledTypes, setDisabledTypes] = useState([]);
  const [savedDealScore, setSavedDealScore] = useState(null);
  const [dealScoreInput, setDealScoreInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    if (settingsLoad.data) {
      setDisabledTypes(settingsLoad.data.disabledTypes || []);
      const score = settingsLoad.data.highlightDealScore ?? null;
      setSavedDealScore(score);
      setDealScoreInput(score == null ? '' : String(score));
    }
  }, [settingsLoad.data]);

  const disabledSet = useMemo(() => new Set(disabledTypes), [disabledTypes]);
  const enabledCount = available.filter((t) => !disabledSet.has(t.id)).length;
  const dismissedCount = nc?.data?.dismissedCount || 0;

  const persist = async (nextDisabled, message, nextScore = savedDealScore) => {
    const prevDisabled = disabledTypes;
    const prevScore = savedDealScore;
    setDisabledTypes(nextDisabled);
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const res = await api.put('/api/notifications/settings', {
        disabledTypes: nextDisabled,
        highlightDealScore: nextScore,
      });
      setDisabledTypes(res?.disabledTypes || nextDisabled);
      const savedScore = res?.highlightDealScore ?? null;
      setSavedDealScore(savedScore);
      setDealScoreInput(savedScore == null ? '' : String(savedScore));
      settingsLoad.setData(res);
      window.dispatchEvent(new Event('nectar:notifications'));
      setStatus(message);
    } catch (err) {
      setDisabledTypes(prevDisabled);
      setSavedDealScore(prevScore);
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  const toggleType = (typeId, nextEnabled) => {
    const next = nextEnabled
      ? disabledTypes.filter((id) => id !== typeId)
      : [...disabledTypes.filter((id) => id !== typeId), typeId];
    persist(next, nextEnabled ? 'Added back to notifications.' : 'Removed from notifications.');
  };

  const saveDealScore = () => {
    const raw = dealScoreInput.trim();
    if (!raw) {
      persist(disabledTypes, 'High-score deal alerts turned off.', null);
      return;
    }
    const num = Number(raw);
    if (!Number.isInteger(num) || num < 1 || num > 100) {
      setError(new Error('Enter a whole number from 1 to 100, or leave blank to turn off.'));
      return;
    }
    persist(disabledTypes, `Deals scoring ${num}+ will show individually.`, num);
  };

  const dealScoreDirty = dealScoreInput.trim() !== (savedDealScore == null ? '' : String(savedDealScore));

  const enableAll = () => {
    persist([], 'All notification item types enabled.');
  };

  const disableAll = () => {
    persist(
      available.map((t) => t.id),
      'All notification item types turned off.',
    );
  };

  const restoreDismissed = async () => {
    setRestoring(true);
    setError(null);
    setStatus(null);
    try {
      const res = await api.del('/api/notifications/dismiss');
      window.dispatchEvent(new Event('nectar:notifications'));
      setStatus(
        res?.restored > 0
          ? `Restored ${res.restored} dismissed notification${res.restored === 1 ? '' : 's'}.`
          : 'No dismissed notifications to restore.',
      );
    } catch (err) {
      setError(err);
    } finally {
      setRestoring(false);
    }
  };

  const grouped = useMemo(
    () =>
      NOTIFICATION_GROUPS.map((group) => ({
        ...group,
        items: available.filter((t) => t.group === group.id),
      })).filter((g) => g.items.length > 0),
    [available],
  );

  return (
    <div className="space-y-3 sm:space-y-4">
      <PhoneAlerts />
      <Card
        title="Notification center"
        info="Choose which attention item types appear in the top-right notifications panel and badge count. Turning a type off only removes it from notifications; the underlying records stay unchanged."
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <Tag tone={enabledCount === 0 ? 'neutral' : 'accent'} className="tabular-nums">
              {enabledCount} of {available.length} enabled
            </Tag>
            {nc && (
              <Button onClick={() => nc.setOpen(true)}>
                Open panel
              </Button>
            )}
          </div>
        }
      >
        <ErrorNotice error={error || settingsLoad.error} onRetry={settingsLoad.reload} />
        {status && (
          <div className="mb-3">
            <Notice tone="success">{status}</Notice>
          </div>
        )}

        {settingsLoad.loading && !settingsLoad.data ? (
          <Loading />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button
               
                variant="secondary"
                disabled={saving || enabledCount === available.length}
                onClick={enableAll}
              >
                Enable all
              </Button>
              <Button
               
                variant="secondary"
                disabled={saving || enabledCount === 0}
                onClick={disableAll}
              >
                Disable all
              </Button>
              {saving && <span className="text-xs text-muted">Saving…</span>}
            </div>

            {grouped.map((group) => (
              <div key={group.id} className="space-y-2">
                <Heading size="label">
                  {group.label}
                </Heading>
                <div className="divide-y divide-line rounded-lg border border-line bg-paper/35">
                  {group.items.map((item) => {
                    const isEnabled = !disabledSet.has(item.id);
                    return (
                      <div key={item.id}>
                        <div className="flex items-start justify-between gap-3 px-3 py-2.5 sm:px-4">
                          <div className="min-w-0 flex-1">
                            <Toggle
                              checked={isEnabled}
                              onChange={(checked) => toggleType(item.id, checked)}
                              label={
                                <span className="font-medium text-ink">{item.label}</span>
                              }
                              hint={item.description}
                            />
                          </div>
                          <Tag tone={isEnabled ? item.tone : 'neutral'} className="mt-0.5 shrink-0">
                            {isEnabled ? 'Shown' : 'Hidden'}
                          </Tag>
                        </div>
                        {item.id === 'opportunity_new' && isEnabled && (
                          <div className="flex flex-wrap items-end justify-between gap-3 border-t border-line/60 bg-paper/50 px-3 py-2.5 sm:px-4">
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-medium text-ink">Highlight top deals individually</p>
                              <p className="mt-0.5 text-xs text-muted">
                                Deals scoring this or higher (1–100) appear as their own notification instead of being grouped with a search run (for example, 95 or 99). Leave blank to group all runs.
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <TextInput
                                aria-label="Minimum deal score to flag"
                                inputMode="numeric"
                                placeholder="e.g. 99"
                                value={dealScoreInput}
                                onChange={(v) => setDealScoreInput(v.replace(/[^0-9]/g, '').slice(0, 3))}
                                className="w-24"
                              />
                              <Button
                                variant="primary"
                                disabled={saving || !dealScoreDirty}
                                onClick={saveDealScore}
                              >
                                Save
                              </Button>
                              {savedDealScore != null && (
                                <TextButton
                                  tone="muted"
                                  disabled={saving}
                                  onClick={() => persist(disabledTypes, 'High-score deal alerts turned off.', null)}
                                >
                                  Clear
                                </TextButton>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card
        title="Dismissed notifications"
        info="Dismissing a notification only hides it from your notifications list. Restore them anytime if you want to see them again."
      >
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <p className="text-muted">
            {dismissedCount > 0
              ? `You currently have ${dismissedCount} dismissed notification${dismissedCount === 1 ? '' : 's'} hidden from the panel.`
              : 'No active notifications are currently hidden.'}
          </p>
          <Button
           
            variant="secondary"
            disabled={restoring || dismissedCount === 0}
            onClick={restoreDismissed}
          >
            {restoring ? 'Restoring…' : 'Restore all dismissed'}
          </Button>
        </div>
      </Card>
    </div>
  );
}
