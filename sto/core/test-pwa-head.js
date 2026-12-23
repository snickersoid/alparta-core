'use strict';
// Regression test: PWA head scripts, offline fallback of the service worker, PIN lock client hints.
// Run: node sto/core/test-pwa-head.js (static checks, needs no server and no database).
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };

// 1. No page may load the Telegram WebApp script synchronously from <head>: a slow third-party host leaves a blank page.
for (const f of ['team/index.js', 'book/index.js']) {
  const src = rd(f), bare = src.replace(/document\.write\([^)]*\)/g, '');
  ok(!/<script\s+src=["']?https?:\/\/telegram\.org/i.test(bare), f + ': telegram-web-app.js must not be a blocking <script src>');
  ok(/tgWebAppData\|Telegram/.test(src) && /document\.write/.test(src), f + ': telegram script is injected only inside Telegram');
}

// 2. Service worker: offline fallback for the app page, never an empty response for static files.
const swSrc = rd('team/static/sw.js');
const listeners = {}, store = new Map();
const cache = { add: async u => { store.set(u, { offline: true }); }, match: async () => undefined, put: async () => { } };
const sandbox = {
  self: { addEventListener: (n, fn) => { listeners[n] = fn; }, skipWaiting: () => { }, clients: { claim: () => { } } },
  caches: { open: async () => cache, keys: async () => [], delete: async () => true, match: async u => store.get(u) },
  location: { origin: 'https://example.test' }, URL, Response: { error: () => ({ error: true }) },
  fetch: () => Promise.reject(new TypeError('offline')), Promise,
};
vm.createContext(sandbox); vm.runInContext(swSrc, sandbox);
ok(typeof listeners.fetch === 'function' && typeof listeners.install === 'function', 'sw registers install and fetch handlers');
(async () => {
  await new Promise(r => listeners.install({ waitUntil: p => p.then(r) }));
  ok(store.has('/sto/m/static/offline.html'), 'sw precaches the offline screen on install');
  const run = req => new Promise(r => { let called = false; listeners.fetch({ request: req, respondWith: p => { called = true; Promise.resolve(p).then(r, e => r({ rejected: String(e) })); } }); if (!called) r(null); });
  const nav = await run({ method: 'GET', mode: 'navigate', url: 'https://example.test/sto/m/' });
  ok(nav && nav.offline === true, 'offline navigation to the app returns the offline screen');
  const st = await run({ method: 'GET', mode: 'no-cors', url: 'https://example.test/sto/m/static/app.js?v=5' });
  ok(st && !st.rejected, 'offline static request without cache does not reject');
  ok(await run({ method: 'GET', mode: 'cors', url: 'https://example.test/sto/api/team/me' }) === null, 'sw never touches API requests');
  ok(await run({ method: 'POST', mode: 'cors', url: 'https://example.test/sto/m/static/app.js' }) === null, 'sw ignores non-GET requests');

  // 3. Master app client: HTTP 423 shows a PIN screen, a network failure shows a retry screen.
  const app = rd('team/static/app.js');
  ok(/r\.status === 423/.test(app) && /pinScreen/.test(app), 'master app handles HTTP 423 with a PIN screen');
  ok(/offlineScreen/.test(app), 'master app has an offline retry screen');
  ok(/app\.js\?v=(?:[5-9]|\d\d)/.test(rd('team/index.js')), 'app.js cache-busting version was bumped');

  // 4. PIN lock client script: remaining-time warning and configurable lifetime.
  const prot = rd('core/protect.js');
  ok(/warnTick/.test(prot) && /lockwarn/.test(prot) && /STO_PIN_WARN/.test(prot), 'lock client shows a warning before auto-lock (flag STO_PIN_WARN)');
  ok(/TTL_CHOICES/.test(prot) && /\[5, 15, 30, 60\]/.test(prot), 'lifetime choices keep the original values');
  ok(/ttl_min \|\| 15/.test(prot), 'default lifetime is still 15 minutes');
  console.log('pwa-head: ' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})();
