/* PodoScan — service worker: permite abrir la app sin conexión.
 * Estrategia: red primero (para recibir actualizaciones) y, si no hay conexión, copia guardada.
 * Los datos de pacientes (/api/) y el panel de administración (/_/) NUNCA se guardan en caché. */
const CACHE = 'podoscan-v3';
const SHELL = ['./', './index.html', './app.js', './kb.js', './styles.css', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/_/')) return;
  // Archivos de la app: red primero, caché como respaldo.
  {
    e.respondWith(
      fetch(req).then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: sameOrigin }).then(r => r || (req.mode === 'navigate' ? caches.match('./index.html') : undefined)))
    );
  }
});
