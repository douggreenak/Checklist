/*
 * Lets the page open with no connection. The network is tried first, so updates arrive as soon as they are
 * published; the saved copy is used when the network fails or takes too long. Data (api.php) is never cached here.
 */
const CACHE = 'checklist-__V__';
const FILES = ['./', 'app.js?v=__V__', 'style.css?v=__V__', 'icon.svg', 'fonts/RobotoFlex-latin.woff2'];

self.addEventListener('install', e => e.waitUntil(
  caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));

self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('checklist-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.endsWith('.php')) return;
  const saved = () => caches.match(e.request).then(r => r || (e.request.mode === 'navigate' ? caches.match('./') : undefined));
  const fresh = fetch(e.request);
  const slow = new Promise(resolve => setTimeout(resolve, 3000)).then(saved);
  e.respondWith(Promise.race([fresh, slow.then(r => r || fresh)])
    .then(r => (r.ok ? r : saved().then(s => s || r)))
    .catch(() => saved().then(s => s || Response.error())));
});
