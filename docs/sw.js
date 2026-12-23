// Offline support: keep the game files on the phone after the first visit.
const CACHE = 'buoyline-v5';
const FILES = ['./', 'index.html', 'js/game.js', 'js/sim.js', 'js/config.js', 'lib/three.module.js', 'lib/Sky.js', 'lib/GLTFLoader.js', 'lib/BufferGeometryUtils.js', 'models/rider.glb', 'models/trees.webp', 'models/boat.glb', 'music.mp3', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// network first (so updates arrive), cache as fallback
self.addEventListener('fetch', e => { const r = e.request; if (r.method !== 'GET') return;
  e.respondWith(fetch(r).then(res => { if (res.ok && new URL(r.url).origin === location.origin) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(r, cp)); } return res; }).catch(() => caches.match(r, { ignoreSearch: true }).then(m => m || caches.match('index.html')))); });
