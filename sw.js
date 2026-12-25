// Keeps the app working offline. Change VERSION whenever you update a file.
const VERSION = 'shots-v4';
const READER = 'shots-reader-v1';      // the word reader: big, rarely changes
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'art/kitten.svg', 'art/kitten-asleep.svg', 'art/sky.svg', 'ocr/tesseract.min.js', 'manifest.webmanifest', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  // Only this app's own old copies are cleared, never another app's on the same address.
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('shots-') && k !== VERSION && k !== READER).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
const keep = (name, req, res) => { if (res.ok) { const copy = res.clone(); caches.open(name).then(c => c.put(req, copy)).catch(() => {}); } return res; };
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (/\/ocr\/(worker|tesseract-core|eng)/.test(url.pathname)) {
    e.respondWith(caches.open(READER).then(c => c.match(e.request)).then(hit => hit || fetch(e.request).then(res => keep(READER, e.request, res))));
    return;
  }
  // Network first, so updates show up. If the signal is weak or gone, use the saved copy.
  const saved = () => caches.open(VERSION).then(c => c.match(e.request, {ignoreSearch: true}).then(r => r || (e.request.mode === 'navigate' ? c.match('index.html') : undefined)));
  const net = fetch(e.request).then(res => keep(VERSION, e.request, res));
  net.catch(() => {});
  const slow = new Promise(ok => setTimeout(ok, 4000)).then(saved).then(r => r || net);
  e.respondWith(Promise.race([net, slow]).catch(() => saved().then(r => r || Response.error())));
});
