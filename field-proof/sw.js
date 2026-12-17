// Service worker of the field proof: keeps the app's own files on the device so that it opens with no network.
const VERSION = 'trial-20';
const FILES = ['./', './index.html', './app.js', './leaflet.js', './geotiff.js', './leaflet.css', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return; // uploads go straight to the network
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
// Background upload experiment: the browser reports here when a background upload ends; the notification's title says how.
for (const [type, text] of [['backgroundfetchsuccess', 'upload complete'], ['backgroundfetchfail', 'upload stopped, open the app and press Sync now'], ['backgroundfetchabort', 'upload cancelled']]) {
  self.addEventListener(type, (e) => { if (e.updateUI) e.waitUntil(e.updateUI({ title: 'Field proof: ' + text }).catch(() => {})); });
}
