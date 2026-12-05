// Lets EDEN open with no connection once it has been opened once. It stores the game's own files and nothing else:
// worlds are kept by the page in IndexedDB, and nothing is ever sent anywhere.
const CACHE = 'eden-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// The page names the files it loaded before this worker was in charge.
self.addEventListener('message', (e) => {
  const list = e.data && Array.isArray(e.data.keep) ? e.data.keep.filter((u) => typeof u === 'string' && u.startsWith(self.location.origin)) : [];
  if (list.length) e.waitUntil(caches.open(CACHE).then((c) => Promise.all(list.map((u) => c.match(u).then((hit) => hit || c.add(u).catch(() => {}))))));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const keep = (res) => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  };
  if (url.pathname.includes('/assets/')) {
    // Built files carry a hash of their contents in their names, so a stored copy never goes stale.
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then(keep)));
  } else {
    // The page itself: the newest when online, the stored copy when not.
    e.respondWith(fetch(req).then(keep).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('./'))));
  }
});
