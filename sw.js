// Service worker de ChapeoYa: deja instalar la app y abrir rápido.
// Solo guarda los archivos de la propia app. Los datos (Supabase) NUNCA se guardan aquí.
const VERSION = 'chapeoya-v2';
const ARCHIVOS = ['./', 'index.html', 'app.js', 'config.js', 'supabase.js', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', 'icon-180.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;   // Supabase y fuentes: directo a la red
  // Primero la red (para ver siempre la versión nueva); si no hay internet, lo guardado.
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok) { const copia = res.clone(); caches.open(VERSION).then(c => c.put(req, copia)); }
      return res;
    }).catch(() => caches.match(req).then(r => r || caches.match('index.html')))
  );
});
