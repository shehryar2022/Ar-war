const CACHE_VERSION = 'strikebeam-v4.1.0';
const SHELL_ASSETS = [
  '/',
  '/lan/play.js','/lan/pose.task','/lan/vision_bundle.mjs',
  '/lan/wasm/vision_wasm_internal.js','/lan/wasm/vision_wasm_internal.wasm',
  '/lan/wasm/vision_wasm_nosimd_internal.js','/lan/wasm/vision_wasm_nosimd_internal.wasm',
  '/manifest.webmanifest',
  '/icon.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => Promise.all(SHELL_ASSETS.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('strikebeam-') && k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API endpoints, WebSocket upgrades, or dynamic Firebase/auth requests
  if (url.pathname.startsWith('/api/') || url.pathname === '/ws') {
    return;
  }

  if(url.pathname.startsWith('/lan/')){event.respondWith(caches.open(CACHE_VERSION).then(c=>c.match(url.pathname)).then(r=>r||fetch(req)));return}
  // Network-first for HTML documents so mandatory updates arrive immediately
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    event.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((c) => c.put('/', copy)).catch(() => {});
          }
          return res;
        })
        .catch(() =>
          caches.open(CACHE_VERSION).then(c=>c.match('/'))
            .then((hit) => hit || caches.match(req))
            .then((hit) => hit || new Response(
              '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Strikebeam AR — Offline</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#06121e;color:#e6f4f8;font-family:system-ui,sans-serif;text-align:center;padding:24px}button{margin-top:16px;padding:12px 20px;border:0;border-radius:10px;background:#51ffc1;color:#06121e;font-weight:700;cursor:pointer}</style></head><body><div><h1>Offline</h1><p>Strikebeam AR needs a connection to finish loading. Reconnect and try again.</p><button onclick="location.reload()">Retry</button></div></body></html>',
              { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
            ))
        )
    );
    return;
  }

  // Stale-while-revalidate for local static shell assets only
  event.respondWith(
    caches.match(req).then((cached) => {
      const net = fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => cached || new Response('', { status: 503 }));
      return cached || net;
    })
  );
});
