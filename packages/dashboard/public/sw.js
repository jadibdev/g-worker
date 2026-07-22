self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  // A simple fetch listener is required by most browsers to trigger the PWA install prompt.
  // We can add actual offline caching logic here later if needed.
});
