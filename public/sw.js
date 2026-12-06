// Jev 学習クエスト Service Worker
//   - 画面（HTML / JS / CSS / アイコン）だけをキャッシュし、オフラインでも起動できるようにする
//   - /api/* や外部サイトはキャッシュしない（学習データや認証情報を端末に残さない）
//   - HTML / JS / CSS はネットワーク優先で取得してキャッシュを更新し、デプロイ後の変更が即座に反映されるようにする
//   - 画像アイコンとマニフェストはキャッシュ即返し + 裏で更新（stale-while-revalidate）
const CACHE = 'jlq-shell-v13';
const SHELL = ['/index.html', '/app.js', '/nw-exercise.js', '/styles.css', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png'];
const NETWORK_FIRST = new Set(['/', '/index.html', '/app.js', '/nw-exercise.js', '/styles.css']);

const cacheKeyFor = (req, url) => (req.mode === 'navigate' || url.pathname === '/' ? '/index.html' : url.pathname);

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => Promise.all(
        SHELL.map(p => fetch(p, { cache: 'reload' }).then(res => {
          if (res.ok) return cache.put(p, res);
        }))
      ))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const hadOldCache = keys.some(k => k !== CACHE);
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
    if (hadOldCache) {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: false });
      for (const client of clients) {
        const u = new URL(client.url);
        if (u.origin === self.location.origin && (u.pathname === '/' || u.pathname === '/index.html') && !u.search) {
          await client.navigate(client.url).catch(() => {});
        }
      }
    }
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  const cacheKey = cacheKeyFor(req, url);
  if (req.mode !== 'navigate' && !SHELL.includes(cacheKey)) return;

  if (req.mode === 'navigate' || NETWORK_FIRST.has(url.pathname)) {
    let cacheWrite = Promise.resolve();
    const network = fetch(req).then(res => {
      if (res.ok) {
        const copy = res.clone();
        cacheWrite = caches.open(CACHE).then(c => c.put(cacheKey, copy));
      }
      return res;
    });
    event.waitUntil(network.then(() => cacheWrite, () => {}));
    event.respondWith(network.catch(() => caches.match(cacheKey)));
    return;
  }

  let cacheWrite = Promise.resolve();
  const network = fetch(req).then(res => {
    if (res.ok) {
      const copy = res.clone();
      cacheWrite = caches.open(CACHE).then(c => c.put(cacheKey, copy));
    }
    return res;
  });
  event.waitUntil(network.then(() => cacheWrite, () => {}));
  event.respondWith(
    caches.match(cacheKey).then(cached => cached || network.catch(() => cached))
  );
});
