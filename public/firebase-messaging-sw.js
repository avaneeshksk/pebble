/* Pebble Lite Web Push Service Worker (FCM HTTP v1 data payloads) */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { body: event.data.text() };
    }
  }

  // FCM HTTP v1 wraps custom fields under payload.data; also support notification fallback.
  const data = payload.data && typeof payload.data === 'object' ? payload.data : {};
  const notif = payload.notification && typeof payload.notification === 'object' ? payload.notification : {};

  const title = data.title || notif.title || 'Pebble Lite';
  const body = data.body || notif.body || '';
  const url = data.url || '/';
  const tag = data.tag || 'pebble-alert';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag,
      renotify: true,
      data: { url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          if (client.url.startsWith(self.location.origin)) {
            if ('navigate' in client && targetUrl !== '/') {
              client.navigate(targetUrl).catch(() => {});
            }
            return client.focus();
          }
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
