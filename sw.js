// Service worker de NEXUS: Núcleo.
// Estrategia "red primero": con conexión siempre se sirve la versión recién desplegada;
// sin conexión se usa la copia en caché. Cambia CACHE_VERSION si alguna vez necesitas forzar una purga.
const CACHE_VERSION = 'nexus-nucleo-v3';
const SHELL = ['/', '/index.html', '/style.css', '/main.js', '/engine.js', '/nexus.svg', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/favicon-32.png'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    // allSettled: un archivo que falle no debe impedir que el SW se instale.
    await Promise.allSettled(SHELL.map((url) => cache.add(url)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // Elimina cualquier caché anterior (incluidas las de versiones antiguas del proyecto).
    await Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  // El ranking es dinámico: nunca guardar respuestas de la API en caché local.
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(fetch(request));
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_VERSION);
    try {
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') cache.put(request, response.clone()).catch(() => {});
      return response;
    } catch {
      const cached = await cache.match(request);
      if (cached) return cached;
      if (request.mode === 'navigate') {
        const shell = await cache.match('/index.html');
        if (shell) return shell;
      }
      return Response.error();
    }
  })());
});
