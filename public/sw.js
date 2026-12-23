// Caches the app shell so the page opens offline; the app itself keeps the last scorecard.
const CACHE = 'krikbuzz-v3';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/icon.svg', '/manifest.webmanifest'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api') || url.pathname === '/ws') return;
  const save = (res) => {
    if (res.ok) {
      const copy = res.clone();
      event.waitUntil(caches.open(CACHE).then((c) => c.put(event.request.mode === 'navigate' ? '/' : event.request, copy)));
    }
    return res;
  };
  if (event.request.mode === 'navigate' && url.pathname !== '/') return;
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).then(save).catch(() => caches.match('/')));
  } else {
    event.respondWith(caches.match(event.request).then((hit) => hit ?? fetch(event.request).then(save)));
  }
});
self.addEventListener('push', (event) => {
  const { title = 'Wicket!', body = '' } = event.data?.json() ?? {};
  event.waitUntil(self.registration.showNotification(title, { body, icon: '/icon-192.png', tag: 'wicket', renotify: true }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then(([open]) => (open ? open.focus() : self.clients.openWindow('/'))));
});
