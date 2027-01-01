// Stocktify PWA Service Worker
const CACHE_NAME = 'stocktify-cache-v5';
const MAX_ENTRIES = 200;
const PRECACHE_URLS = [
  './',
  './manifest.json',
  './favicon.svg',
  './apple-touch-icon.png',
  './pwa-192x192.png',
  './pwa-512x512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => {}))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function save(key, response) {
  const cache = await caches.open(CACHE_NAME);
  await cache.put(key, response);
  // 每次部署檔名都會變，超過上限時從最舊的開始刪
  const keys = await cache.keys();
  const extra = keys.length - MAX_ENTRIES;
  if (extra > 0) {
    const old = keys.filter((r) => r.url.includes('/assets/')).slice(0, extra);
    await Promise.all(old.map((r) => cache.delete(r)));
  }
}

/** 檔名含雜湊，內容不會變：有快取就直接用 */
async function cacheFirst(event) {
  const cached = await caches.match(event.request);
  if (cached) return cached;
  const response = await fetch(event.request);
  if (response.ok) event.waitUntil(save(event.request, response.clone()));
  return response;
}

/** 先用快取，同時在背景更新 */
async function staleWhileRevalidate(event) {
  const cached = await caches.match(event.request);
  const fresh = fetch(event.request).then((response) => {
    if (response.ok) event.waitUntil(save(event.request, response.clone()));
    return response;
  });
  if (!cached) return fresh;
  event.waitUntil(fresh.catch(() => {}));
  return cached;
}

/** 先問網路，離線時才用快取。首頁每次都更新，離線時才對得上最新的檔名 */
async function networkFirst(event) {
  const isPage = event.request.mode === 'navigate';
  const key = isPage ? './' : event.request;
  try {
    const response = await fetch(event.request);
    if (response.status === 200) event.waitUntil(save(key, response.clone()));
    return response;
  } catch {
    const cached = await caches.match(key);
    return (
      cached ??
      new Response('離線模式中', {
        status: 503,
        statusText: 'Service Unavailable',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    );
  }
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);

  if (url.origin === self.location.origin) {
    if (url.pathname.includes('/api/') || url.pathname.startsWith('/yahoo')) return;
    event.respondWith(url.pathname.includes('/assets/') ? cacheFirst(event) : networkFirst(event));
  } else if (url.hostname === 'fonts.gstatic.com') {
    event.respondWith(cacheFirst(event));
  } else if (url.hostname === 'fonts.googleapis.com') {
    event.respondWith(staleWhileRevalidate(event));
  }
  // 其餘（行情、後端）不經過快取
});
