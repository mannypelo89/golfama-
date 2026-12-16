/* Golfama service worker: works offline once loaded. Bump VERSION when you upload new files. */
const VERSION = 'golfama-v8';
const SHELL = ['./', 'index.html', 'app.js?v=8', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css', 'https://cdn.jsdelivr.net/npm/leaflet-rotate@0.2.8/dist/leaflet-rotate-src.js'];
const TILES = 'golfama-tiles', MAX_TILES = 2500;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(SHELL.map(u => c.add(new Request(u, {mode: u.startsWith('http') ? 'no-cors' : 'same-origin', cache: 'reload'})).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION && k !== TILES).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
async function trim() { const c = await caches.open(TILES); const ks = await c.keys(); if (ks.length > MAX_TILES) await Promise.all(ks.slice(0, ks.length - MAX_TILES).map(k => c.delete(k))); }

self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const u = new URL(req.url);
  // live data: always network (the app keeps its own copies)
  if (/overpass|open-meteo|nominatim|photon|golfcourseapi/.test(u.hostname) || u.pathname.includes('/api/')) return;
  // map tiles: cache first, keep the ones you've seen
  if (/arcgisonline\.com|tile\.openstreetmap\.org/.test(u.hostname)) {
    e.respondWith(caches.open(TILES).then(async c => { const hit = await c.match(req); if (hit) return hit;
      try { const r = await fetch(req); if (r.ok || r.type === 'opaque') { c.put(req, r.clone()); trim(); } return r; } catch (err) { return new Response('', {status: 504}); } }));
    return;
  }
  // app files: network first so updates arrive, fall back to cache offline
  if (u.origin === location.origin) {
    e.respondWith(fetch(req.url, {cache: 'no-cache', credentials: 'same-origin'}).then(r => { if (r.ok) { const cp = r.clone(); caches.open(VERSION).then(c => c.put(req, cp)); } return r; })
      .catch(() => caches.match(req).then(r => r || caches.match('index.html'))));
    return;
  }
  // libraries and fonts: cache first
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => { if (r.ok || r.type === 'opaque') { const cp = r.clone(); caches.open(VERSION).then(c => c.put(req, cp)); } return r; })));
});
