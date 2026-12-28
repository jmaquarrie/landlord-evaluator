// Shows phone alerts, supports lock-screen Approve/Cancel/Snooze actions, and opens the right page when pressed.
// It keeps no copy of the app or its data, so a new release always shows straight away.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// Tells an open page what became of an alert, so a test can say where it stopped.
const tell = (message) => self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => windows.forEach((w) => w.postMessage(message)));

self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* shown as a plain alert below: a phone may block silent ones */ }
  const actions = Array.isArray(m.actions) ? m.actions.slice(0, 2).map((a) => ({ action: String(a.action), title: String(a.title) })) : [];
  // Without `renotify`, a second alert with the same tag silently replaces the first: no banner, no sound.
  e.waitUntil(self.registration.showNotification(m.title || 'NectarOS', {
    body: m.body || 'Open NectarOS to see what is new.',
    tag: m.tag || undefined,
    renotify: Boolean(m.tag),
    icon: '/icon-192.png?v=4',
    actions,
    data: {
      href: typeof m.href === 'string' && m.href.startsWith('#/') ? m.href : '#/',
      actionTokens: m.actionTokens && typeof m.actionTokens === 'object' ? m.actionTokens : null,
    },
  }).then(() => tell({ type: 'nectar:shown', tag: m.tag || null }), (err) => tell({ type: 'nectar:not-shown', message: String(err?.message || err) })));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const data = e.notification.data || {};
  const href = data.href || '#/';
  const actionToken = e.action && data.actionTokens ? data.actionTokens[e.action] : null;

  if (actionToken) {
    e.waitUntil(
      fetch('/api/push/action', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: actionToken }),
      })
        .then(async (res) => {
          if (!res.ok) throw new Error('Open NectarOS to complete this action.');
          const json = await res.json().catch(() => ({}));
          return self.registration.showNotification('NectarOS', {
            body: json.message || 'Done.',
            tag: `push-done-${Date.now()}`,
            icon: '/icon-192.png?v=4',
            data: { href: '#/' },
          });
        })
        .catch(() => self.clients.openWindow(`/${href}`)),
    );
    return;
  }

  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
    const app = windows.find((w) => new URL(w.url).origin === self.location.origin);
    if (!app) return self.clients.openWindow(`/${href}`);
    app.postMessage({ type: 'nectar:open', href });
    return app.focus();
  }));
});
