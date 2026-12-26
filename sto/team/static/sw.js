// Service worker of the master app: caches static app files only (API and photos are never cached).
const V = 'sto-m-2', OFFLINE = '/sto/m/static/offline.html';
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.add(OFFLINE)).catch(() => { }).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // The app page: always try the network first, fall back to the offline screen instead of a browser error page.
  if (e.request.mode === 'navigate' && (u.pathname === '/sto/m' || u.pathname === '/sto/m/')) {
    e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE).then(r => r || Response.error())));
    return;
  }
  if (!u.pathname.startsWith('/sto/m/static/')) return;
  // Static files: stale-while-revalidate; never reject with an empty cache so a fresh worker cannot leave a blank shell.
  e.respondWith(caches.open(V).then(c => c.match(e.request).then(hit => {
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()).catch(() => { }); return r; }).catch(() => hit || Response.error());
    return hit || net;
  })));
});
