self.addEventListener('install', (e) => {
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(self.clients.claim());
  
  // Unconditionally unregister the service worker to kill the PWA bug
  e.waitUntil(
    self.registration.unregister().then(() => {
      console.log('Service Worker successfully unregistered');
    })
  );
});

// Remove fetch listener entirely to prevent intercepting OAuth redirects
