self.addEventListener('install', (e) => {
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  // A fetch handler is required for PWA installability.
  // We simply pass through all requests to avoid breaking OAuth redirects.
  return;
});
