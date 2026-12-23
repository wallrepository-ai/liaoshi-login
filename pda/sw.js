// Service worker of PDA: keeps the app's own files on the device so that it opens with no network.
const VERSION = 'pda-0.36'; // the cache name: 'pda-' and the app version
const FILES = ['./', './index.html', './app.js', './reports.js', './pda-config.js', './menu.html', './about.html', './how-to-use.html', './install.html', './privacy.html', './contact.html', './versions.html', './pages.css', './pages.js', './leaflet.js', './geotiff.js', './leaflet.css', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
// The weather page's files (0.29): kept too, so that Weather opens with no network even before its own worker
// (weather/sw.js, caches named 'weather-...') has run; each is optional, so a copy of the app without the folder still installs.
const WFILES = ['./weather/index.html', './weather/weather.js', './weather/astro.js', './weather/weather.css', './weather/places.json', './weather/climate.json', './weather/leaflet.js', './weather/leaflet.css', './weather/basemap_mn.json', './weather/basemap_il.json'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))).then(() => Promise.all(WFILES.map((f) => c.add(new Request(f, { cache: 'reload' })).catch(() => null))))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('pda-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return; // uploads go straight to the network
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
// Background upload experiment: the browser reports here when a background upload ends; the notification's title says how.
for (const [type, text] of [['backgroundfetchsuccess', 'upload complete'], ['backgroundfetchfail', 'upload stopped, open the app and press Sync now'], ['backgroundfetchabort', 'upload cancelled']]) {
  self.addEventListener(type, (e) => { if (e.updateUI) e.waitUntil(e.updateUI({ title: 'PDA: ' + text }).catch(() => {})); });
}
