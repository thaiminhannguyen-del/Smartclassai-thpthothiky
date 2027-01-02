// V1.1 caches only the public application shell, never API responses or personal data.
const VERSION = 'scai-v6-m10';
const STATIC_FILES = ['./', './index.html', './styles.css?v=scai-v2', './app.js?v=scai-v6-m7', './v6.js?v=scai-v6-m7', './v6.css?v=scai-v6-m7', './theme.css?v=scai-v6-lms', './i18n.js?v=scai-v6-m7', './hoc-tap', './hoc-tap.css?v=3', './hoc-tap.js?v=7', './manifest.webmanifest?v=scai-v2', './icons/icon-192.png?v=scai-v2', './icons/icon-512.png?v=scai-v2', './icons/icon-maskable-512.png?v=scai-v2', './icons/logo-original.png', './icons/favicon-scai-v2.png'];
self.addEventListener('install', event => event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(STATIC_FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(Promise.all([
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))), self.clients.claim()
])));
self.addEventListener('fetch', event => {
  const req = event.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') {
    const shell = /\/hoc-tap(\.html)?$/.test(url.pathname) ? './hoc-tap' : './index.html';
    // opaqueredirect: máy chủ có thể chuyển /hoc-tap.html về /hoc-tap, để trình duyệt tự đi theo
    event.respondWith(fetch(req, {cache: 'no-store'}).then(res => res.ok || res.type === 'opaqueredirect' ? res : caches.match(shell)).catch(() => caches.match(shell)));
    return;
  }
  event.respondWith(caches.match(req).then(hit => hit || fetch(req)));
});
