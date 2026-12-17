// Retires the copy of the app installed from this old address (2026-12-17: the app moved to ../pda/ as PDA).
// It removes the old copy's cached files, sends open windows to the new address and unregisters itself.
// The records on the device are not touched. Remove this folder once every device has moved.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const ks = await caches.keys();
  await Promise.all(ks.filter((k) => /^(trial|proof)-/.test(k)).map((k) => caches.delete(k)));
  await self.clients.claim();
  const cs = await self.clients.matchAll({ type: 'window' });
  for (const c of cs) { try { await c.navigate(new URL('../pda/', self.location.href).href); } catch (_) { /* the forwarding page does it */ } }
  await self.registration.unregister();
})()));
