// RebzList's service worker. Its only job is to let phones install the app on the home screen.
// It doesn't store pages for offline use, so an update to the site always shows up right away.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const { request } = event;
  // Only this site's own pages and files pass through here; everything else (Firebase, fonts) is left alone.
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  // Pages are always checked with the server, so a phone never shows an out-of-date copy after an update.
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' }).catch(() => fetch(request)));
    return;
  }
  event.respondWith(fetch(request));
});
