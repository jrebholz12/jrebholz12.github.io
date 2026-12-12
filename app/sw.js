// RebzList's service worker. It lets phones install the app on the home screen, and makes sure
// the app's own files are always checked with the server, so an update shows up right away
// instead of a saved older copy. It doesn't keep pages for offline use.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const { request } = event;
  // Only this site's own pages and files pass through here; everything else (Firebase, fonts) is left alone.
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  // "no-cache" means: use the saved copy only if the server says it hasn't changed (a quick check).
  event.respondWith(
    fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' }).catch(() => fetch(request)),
  );
});
