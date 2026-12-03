// Service worker: makes the app work offline and delivers updates.
//
// TO RELEASE A FIX: change the code, bump VERSION below, push to GitHub.
// Open copies of the app will notice within an hour (or as soon as the tab is refocused)
// and show an "Update now" banner.
//
// If you add a new file, add it to ASSETS too (tests/sw.test.js checks this).

const VERSION = '1.0.0';
const CACHE = `timesheet-${VERSION}`;

const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/calc.js',
  './js/bank-holidays.js',
  './js/db.js',
  './js/export.js',
  './js/ui.js',
  './js/views/log.js',
  './js/views/summary.js',
  './js/views/settings.js',
  './vendor/dexie.mjs',
  './vendor/xlsx.mjs',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' bypasses the HTTP cache, so we never precache a stale file.
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))),
  );
  // No skipWaiting() here: the page asks the user first, so nothing changes mid-edit.
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('timesheet-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (req.mode === 'navigate') {
      return (await cache.match('./index.html')) || fetch(req);
    }
    return (await cache.match(req, { ignoreSearch: true })) || fetch(req);
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data?.type === 'GET_VERSION') event.ports[0]?.postMessage(VERSION);
});
