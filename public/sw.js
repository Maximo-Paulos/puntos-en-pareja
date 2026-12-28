// Keep private screens and API data on the network. Only the offline notice is stored.
const offlineCache = 'entre-dos-offline-v1'
self.addEventListener('install', event => {
  event.waitUntil(caches.open(offlineCache).then(cache => cache.addAll(['/offline.html', '/offline.css'])))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('entre-dos-offline-') && key !== offlineCache)
      .map(key => caches.delete(key)),
  )))
})
self.addEventListener('fetch', event => {
  if (event.request.url === new URL('/offline.css', self.location.origin).href) {
    event.respondWith(caches.match('/offline.css').then(response => response ?? fetch(event.request)))
    return
  }
  if (event.request.mode !== 'navigate' || new URL(event.request.url).origin !== self.location.origin) return
  event.respondWith(fetch(event.request).catch(async () => await caches.match('/offline.html') ?? Response.error()))
})
