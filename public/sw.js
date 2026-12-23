// Shows phone alerts and opens the right page when one is pressed. It keeps no copy of the app or
// its data, so a new release always shows straight away.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// Tells an open page what became of an alert, so a test can say where it stopped.
const tell = (message) => self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => windows.forEach((w) => w.postMessage(message)));

self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* shown as a plain alert below: a phone may block silent ones */ }
  // Without `renotify`, a second alert with the same tag silently replaces the first: no banner, no sound.
  e.waitUntil(self.registration.showNotification(m.title || 'NectarOS', {
    body: m.body || 'Open NectarOS to see what is new.', tag: m.tag || undefined, renotify: Boolean(m.tag), icon: '/icon-192.png',
    data: { href: typeof m.href === 'string' && m.href.startsWith('#/') ? m.href : '#/' },
  }).then(() => tell({ type: 'nectar:shown', tag: m.tag || null }), (err) => tell({ type: 'nectar:not-shown', message: String(err?.message || err) })));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const href = e.notification.data?.href || '#/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
    const app = windows.find((w) => new URL(w.url).origin === self.location.origin);
    if (!app) return self.clients.openWindow(`/${href}`);
    app.postMessage({ type: 'nectar:open', href });
    return app.focus();
  }));
});
