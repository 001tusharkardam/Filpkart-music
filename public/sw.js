const CACHE_NAME = 'flipkart-music-v2';
const IMAGE_CACHE = 'flipkart-music-art-v1';
const STATIC_ASSETS = ['/', '/index.html', '/manifest.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const allowed = new Set([CACHE_NAME, IMAGE_CACHE]);
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => !allowed.has(k)).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  // Never intercept HTTP Range requests or audio streams so native seek/background playback stays smooth
  if (event.request.headers.has('range') || event.request.destination === 'audio') {
    return;
  }

  let url;
  try {
    url = new URL(event.request.url);
  } catch {
    return;
  }

  // Bypass API calls and streaming audio CDN hosts
  if (
    url.pathname.startsWith('/api/') ||
    url.hostname.includes('aac.saavncdn.com') ||
    url.hostname.includes('lrclib.net') ||
    url.hostname.includes('itunes.apple.com') ||
    /\.(mp4|m4a|mp3|aac|webm)$/i.test(url.pathname)
  ) {
    return;
  }

  // Cache cover art images stale-while-revalidate to eliminate mobile launch dark flashes
  const isArtwork =
    event.request.destination === 'image' ||
    url.hostname.includes('saavncdn.com') ||
    url.hostname.includes('mzstatic.com');

  if (isArtwork) {
    event.respondWith(
      caches.open(IMAGE_CACHE).then((cache) =>
        cache.match(event.request).then((cached) => {
          const networkFetch = fetch(event.request)
            .then((resp) => {
              if (resp && (resp.ok || resp.type === 'opaque')) {
                cache.put(event.request, resp.clone()).catch(() => {});
              }
              return resp;
            })
            .catch(() => cached);
          return cached || networkFetch;
        })
      )
    );
    return;
  }

  // Cache immutable hashed Vite assets + app icons cache-first
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/'))
  ) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(event.request).then((cached) => {
          if (cached) return cached;
          return fetch(event.request).then((resp) => {
            if (resp && resp.ok) {
              cache.put(event.request, resp.clone()).catch(() => {});
            }
            return resp;
          });
        })
      )
    );
    return;
  }

  // HTML page navigations: network-first with cached shell fallback
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((resp) => {
          if (resp && resp.ok) {
            caches.open(CACHE_NAME).then((c) => c.put(event.request, resp.clone())).catch(() => {});
          }
          return resp;
        })
        .catch(() => caches.match('/index.html'))
    );
  }
});
