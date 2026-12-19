// Service worker of PDA weather: keeps the page, the climate file and the last pictures so that it opens with no network.
const VERSION = 'weather-2'; // never a name starting "pda-": the app's worker deletes those caches (PDA lane, 2026-12-19)
const FILES = ['./', './index.html', './weather.js', './astro.js', './weather.css', './places.json', './climate.json', './leaflet.js', './leaflet.css', './basemap_mn.json', './basemap_il.json'];
const IMG_HOSTS = ['gibs.earthdata.nasa.gov', 'view.eumetsat.int', 'www.jma.go.jp', 'opendata.dwd.de'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => (k.startsWith('weather-') || k.startsWith('pdaw-')) && k !== VERSION && k !== 'weather-img').map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin === self.location.origin) { // the page's own files: network first when online (so updates arrive), the saved copy otherwise
    e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(VERSION).then((x) => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
    return;
  }
  if (IMG_HOSTS.includes(u.hostname) && e.request.destination === 'image') { // pictures: newest from the network, else the last one kept
    const key = u.origin + u.pathname + '?' + [...u.searchParams].filter(([k]) => k !== '_').map(([k, v]) => k + '=' + v).join('&');
    e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open('weather-img').then((x) => x.put(key, c)); return r; }).catch(() => caches.open('weather-img').then((x) => x.match(key))));
  }
});
