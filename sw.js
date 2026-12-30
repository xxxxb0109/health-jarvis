const SCOPE_URL = new URL(self.registration.scope);
const SCOPE_PATH = SCOPE_URL.pathname.endsWith('/') ? SCOPE_URL.pathname : (SCOPE_URL.pathname + '/');
const CACHE_PREFIX = 'health-jarvis::' + SCOPE_PATH + '::';
const CACHE_VERSION = 'v2';
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;

const STATIC_ASSETS = [
  './',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-192-maskable.png',
  './icons/icon-512-maskable.png',
  './icons/apple-touch-icon.png'
];

function isCacheableBasicResponse(res) {
  return Boolean(res && res.ok && res.status === 200 && res.type === 'basic' && !res.redirected);
}

function isCanonicalShellUrl(url) {
  if (url.origin !== SCOPE_URL.origin) return false;
  if (url.search) return false;
  return url.pathname === SCOPE_PATH || url.pathname === SCOPE_PATH + 'index.html';
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      // Required shell: SW installation must fail unless './' returns clean 200 non-redirected response and is cached
      const shellReq = new Request('./', { cache: 'reload' });
      const shellRes = await fetch(shellReq);
      if (!isCacheableBasicResponse(shellRes)) {
        throw new Error('Shell precache failed with status ' + (shellRes ? shellRes.status : 'unknown'));
      }
      await cache.put('./', shellRes);

      // Optional static assets (icons / manifest) may tolerate transient failure
      const optionalAssets = STATIC_ASSETS.filter((u) => u !== './');
      await Promise.all(
        optionalAssets.map(async (assetUrl) => {
          try {
            const req = new Request(assetUrl, { cache: 'reload' });
            const res = await fetch(req);
            if (isCacheableBasicResponse(res)) {
              await cache.put(assetUrl, res);
            }
          } catch (err) {
            // Optional asset failure does not block valid offline shell install
          }
        })
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Navigation requests: network-first, refresh canonical './' shell only on clean 200 non-redirected queryless responses.
  // Fall back to cached './' shell on offline errors or recoverable 5xx responses.
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          const res = await fetch(req);
          if (isCacheableBasicResponse(res) && isCanonicalShellUrl(url)) {
            await cache.put('./', res.clone());
          }
          if (res.status >= 500) {
            const fallback = await cache.match('./');
            if (fallback) return fallback;
          }
          return res;
        } catch (err) {
          const fallback = await cache.match('./');
          if (fallback) return fallback;
          throw err;
        }
      })()
    );
    return;
  }

  // Static sub-resources: scope-specific cache match first, then network and cache clean 200 responses
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(req);
      if (cached) return cached;
      const res = await fetch(req);
      if (isCacheableBasicResponse(res)) {
        await cache.put(req, res.clone());
      }
      return res;
    })()
  );
});
