'use strict';
// ALPARTA STO - BOOK module: post booking (grid, online booking), service reminders and repeat visits,
// client service book (PWA / Telegram Mini App). Bookings are kept by CRM, work orders by the work-order core; this is a layer on top.
// Contract: module.exports = { name:'book', mount(app, ctx), api }. Tables sto_book_*.
// Public: /sto/zapis/<slug> (online booking), /sto/kn/<slug>/ (client book). Cabinet: /sto/book/. API: /sto/api/book/*, /sto/api/zapis/*, /sto/api/kn/*.
// Disable: sto/disabled.json {"book":true}. Client mailings: test mode only (outbox, status=test) in the demo cabinet.
const path = require('path');
const fs = require('fs');
const migrate = require('./schema');
const makeLogic = require('./logic');
const demoSeed = require('./demo');

let L = null, DB = null, CTX = null;
function init(db, ctx) { if (!L || DB !== db) { DB = db; CTX = ctx || CTX || { api: {}, notify() { } }; migrate(db); L = makeLogic(db, CTX); } return L; }
const need = () => { if (!L) throw new Error('sto/book: модуль не смонтирован'); return L; };
const api = {
  init,
  // for the work-order core / bot / other modules (first argument is tenantId)
  freeSlots: (t, serviceId, date, o) => need().slots(+t, serviceId, date, o),
  nextFree: (t, serviceId, from, days, o) => need().nextFree(+t, serviceId, from || need().util.today(), days, o),
  bookFromWorkOrder: (t, wo) => need().bookFromWorkOrder(+t, wo),
  recordVisit: (t, o) => need().addHistory(+t, o),                     // work order closing -> history + recommendations (from text like "in 3 months ...")
  addRecommendation: (t, o) => need().addRec(+t, o),
  askExtraWork: (t, o) => need().askExtra(+t, o),                      // extra works for client approval
  clientLink: (t, clientId) => need().clientLink(+t, +clientId),       // link to the service book
  zapisUrl: t => need().urls(+t).zapis,
  dueList: t => need().dueList(+t),
  runReminders: (t, o) => need().runReminders(+t, o),
  stats: (t, days) => need().stats(+t, days),
  syncWorkOrders: t => need().syncWorkOrders(+t),
  seedDemo: t => demoSeed.seed(need(), DB, +t)
};

const ASSETS = path.join(__dirname, 'public');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ver = f => { try { return fs.statSync(path.join(ASSETS, f)).mtimeMs | 0; } catch { return 1; } };
const monogram = (name, c1, c2) => { const m = (String(name).replace(/^СТО\s*/i, '').replace(/[«»"]/g, '').trim()[0] || 'С').toUpperCase(); return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="512" height="512" rx="112" fill="url(#g)"/><text x="256" y="350" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="800" font-size="300" fill="#fff">${esc(m)}</text></svg>`; };

function mount(app, ctx) {
  const express = require('express');
  const db = ctx.db; init(db, ctx);
  const requireSto = ctx.requireSto, requireAdmin = ctx.requireAdmin;
  const Jp = express.json({ limit: '300kb' });
  const secure = ctx.secure;
  const noidx = res => res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' });
  const wrap = fn => (req, res) => {
    try { const r = fn(req, res); if (r && typeof r.then === 'function') return r.then(x => out(res, x)).catch(e => fail(res, e)); out(res, r); } catch (e) { fail(res, e); }
  };
  const out = (res, r) => { if (r === undefined) return; if (r && r.ok === false) return res.status(r.code === 'not_found' ? 404 : r.code === 'forbidden' || r.code === 'auth' ? 403 : 400).json(r); res.json(r); };
  const fail = (res, e) => { console.error('[sto/book]', e); res.status(500).json({ ok: false, code: 'server', error: 'Внутренняя ошибка' }); };
  const T = req => +req.sto.tenantId;
  const ownerOnly = (req, res, next) => req.sto.role === 'master' ? res.status(403).json({ ok: false, code: 'forbidden', error: 'Только для владельца или администратора' }) : next();
  // simple per-IP limiter for public POSTs
  const hits = new Map();
  const limit = (name, max, winMs) => (req, res, next) => {
    const k = name + ':' + (req.headers['x-real-ip'] || req.ip || ''); const now = Date.now(); const a = (hits.get(k) || []).filter(x => now - x < winMs); a.push(now); hits.set(k, a);
    if (a.length > max) return res.status(429).json({ ok: false, code: 'rate', error: 'Слишком часто. Подождите немного.' }); next();
  };
  setInterval(() => { const now = Date.now(); for (const [k, a] of hits) if (!a.some(x => now - x < 3600e3)) hits.delete(k); }, 600e3).unref();
  const cookieOf = (req, name) => { const m = new RegExp('(?:^|; )' + name + '=([^;]*)').exec(req.headers.cookie || ''); return m ? decodeURIComponent(m[1]) : null; };
  const ckName = t => 'kn_' + t;
  const clientAuth = (req, tn) => { const tok = cookieOf(req, ckName(tn.id)); const r = L.checkToken(tn.id, tok, ['sess']); return r ? r.client_id : null; };
  const setClientCookie = (res, tid, tok) => res.cookie(ckName(tid), tok, { httpOnly: true, sameSite: 'lax', secure, maxAge: 60 * 864e5, path: '/sto' });

  // ---------- static ----------
  app.use('/sto/book/assets', express.static(ASSETS, { maxAge: 0, etag: true }));

  const brandVars = s => `--brand:${s.brand_color};--brand2:${s.brand_color2}`;
  const head = (title, s, extra) => `<meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name=robots content="noindex,nofollow"><meta name=theme-color content="${esc(s.brand_color)}"><title>${esc(title)}</title><link rel=stylesheet href="/sto/book/assets/common.css?v=${ver('common.css')}">${extra || ''}`;

  // header of client pages (booking, book): own design base cl.css instead of the cabinet common.css
  const headC = (title, s, extra) => `<meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name=robots content="noindex,nofollow"><meta name=theme-color content="${esc(s.brand_color)}"><meta name=color-scheme content="light"><title>${esc(title)}</title><link rel=stylesheet href="/sto/book/assets/cl.css?v=${ver('cl.css')}">${extra || ''}`;
  const SKZ = '<div class=z><div class=zsk><span class="sk b" style="height:92px;border-radius:24px;margin-bottom:16px"></span><span class="sk t" style="width:40%"></span><span class="sk b" style="margin-bottom:10px"></span><span class="sk b" style="margin-bottom:10px"></span><span class="sk b"></span></div></div>';
  const SKK = '<div class=k-top style="min-height:190px"></div><div class=k-wrap><div class=skc><span class="sk h"></span><span class="sk t"></span></div><div class=skc><span class="sk h"></span><span class="sk t"></span><span class="sk t" style="width:70%"></span></div></div>';

  // ===================== PUBLIC ONLINE BOOKING =====================
  app.get('/sto/zapis/:slug', (req, res) => {
    const info = L.publicInfo(req.params.slug); if (!info) return res.status(404).type('html').send('<meta charset=utf-8><p style="font:16px system-ui;padding:30px">Страница записи не найдена.</p>');
    const s = L.settings(info.tenantId); noidx(res);
    res.type('html').send(`<!doctype html><html lang=ru><head>${headC('Запись в ' + s.brand_name, s, `<link rel=stylesheet href="/sto/book/assets/zapis.css?v=${ver('zapis.css')}">`)}</head><body class="zapis${req.query.embed ? ' embed' : ''}" style="${brandVars(s)}"><div id=app data-slug="${esc(req.params.slug)}">${SKZ}</div><script src="/sto/book/assets/icons.js?v=${ver('icons.js')}"></script><script src="/sto/book/assets/zapis.js?v=${ver('zapis.js')}"></script></body></html>`);
  });
  app.get('/sto/zapis/:slug/b/:token', (req, res) => {
    const x = L.bookingByToken(req.params.token); const tn = L.tenantBySlug(req.params.slug); if (!x || !tn || tn.id !== x.tenantId) return res.status(404).type('html').send('<meta charset=utf-8><p style="font:16px system-ui;padding:30px">Запись не найдена.</p>');
    const s = L.settings(tn.id); noidx(res);
    res.type('html').send(`<!doctype html><html lang=ru><head>${headC('Ваша запись · ' + s.brand_name, s, `<link rel=stylesheet href="/sto/book/assets/zapis.css?v=${ver('zapis.css')}">`)}</head><body class=zapis style="${brandVars(s)}"><div id=app data-slug="${esc(req.params.slug)}" data-manage="${esc(req.params.token)}">${SKZ}</div><script src="/sto/book/assets/icons.js?v=${ver('icons.js')}"></script><script src="/sto/book/assets/zapis.js?v=${ver('zapis.js')}"></script></body></html>`);
  });
  const Z = '/sto/api/zapis';
  app.get(Z + '/b/:token', wrap(req => { const x = L.bookingByToken(req.params.token); if (!x) return { ok: false, code: 'not_found', error: 'Запись не найдена' }; const b = x.booking; const s = L.settings(x.tenantId); return { ok: true, booking: { id: b.id, date: b.date, time: b.time, end: b.end, service: b.service, serviceId: b.serviceId, car: b.car, plate: b.plate, status: b.status, statusRu: b.statusRu, post: b.post }, brand: { name: s.brand_name, address: s.address, phone: s.phone } }; }));
  app.post(Z + '/b/:token/cancel', limit('cancel', 20, 600e3), wrap(req => L.cancelByToken(req.params.token)));
  app.post(Z + '/b/:token/move', limit('move', 30, 600e3), Jp, wrap(req => L.moveByToken(req.params.token, req.body || {})));
  app.get(Z + '/b/:token/slots', wrap(req => { const x = L.bookingByToken(req.params.token); if (!x) return { ok: false, code: 'not_found', error: 'Запись не найдена' }; return L.slots(x.tenantId, x.booking.serviceId, req.query.date, { online: true, exceptId: x.booking.id }); }));
  app.get(Z + '/b/:token/days', wrap(req => {      // real free days for rescheduling a booking (audit)
    const x = L.bookingByToken(req.params.token); if (!x) return { ok: false, code: 'not_found', error: 'Запись не найдена' }; const s = L.settings(x.tenantId);
    const n = Math.min(+s.horizon_days || 30, 45), from = L.util.today(), days = [];
    for (let i = 0; i < n; i++) { const d = L.util.addDays(from, i); const r = L.slots(x.tenantId, x.booking.serviceId, d, { online: true, exceptId: x.booking.id }); days.push({ date: d, free: r.ok ? r.slots.length : 0, dayOff: !!(r.ok && r.dayOff) }); }
    return { ok: true, days };
  }));
  app.get(Z + '/:slug/info', wrap(req => { const i = L.publicInfo(req.params.slug); if (!i) return { ok: false, code: 'not_found', error: 'СТО не найдено' }; delete i.tenantId; return Object.assign({ ok: true }, i); }));
  app.get(Z + '/:slug/slots', wrap(req => { const tn = L.tenantBySlug(req.params.slug); if (!tn) return { ok: false, code: 'not_found', error: 'СТО не найдено' }; return L.slots(tn.id, req.query.serviceId, req.query.date, { online: true }); }));
  app.get(Z + '/:slug/days', wrap(req => {            // number of free slots per day - for date selection
    const tn = L.tenantBySlug(req.params.slug); if (!tn) return { ok: false, code: 'not_found', error: 'СТО не найдено' }; const s = L.settings(tn.id);
    const n = Math.min(+s.horizon_days || 30, 45), from = L.util.today(), days = [];
    for (let i = 0; i < n; i++) { const d = L.util.addDays(from, i); const r = L.slots(tn.id, req.query.serviceId, d, { online: true }); days.push({ date: d, free: r.ok ? r.slots.length : 0, dayOff: !!(r.ok && r.dayOff) }); }
    return { ok: true, days };
  }));
  app.get(Z + '/:slug/me', wrap(req => {                // prefill client data from the token link ?k= (from a reminder) or from the book cookie
    const tn = L.tenantBySlug(req.params.slug); if (!tn) return { ok: false, code: 'not_found', error: 'СТО не найдено' };
    let cid = null; const k = req.query.k; if (k) { const r = L.checkToken(tn.id, k, ['link', 'sess']); if (r) cid = r.client_id; } if (!cid) cid = clientAuth(req, tn);
    if (req.query.ref) DB.prepare("UPDATE sto_book_outbox SET opened_at=COALESCE(opened_at,datetime('now')) WHERE id=? AND tenant_id=?").run(+req.query.ref, tn.id);
    if (!cid) return { ok: true, client: null };
    const c = L.client(tn.id, cid); return { ok: true, client: c ? { name: c.name, phone: c.phone, cars: L.carsOf(tn.id, cid).map(x => ({ id: x.id, make: x.make, model: x.model, plate: x.plate })) } : null };
  }));
  app.post(Z + '/:slug/book', limit('book', 15, 600e3), Jp, wrap(req => {
    const tn = L.tenantBySlug(req.params.slug); if (!tn) return { ok: false, code: 'not_found', error: 'СТО не найдено' }; const b = req.body || {};
    if (b.website) return { ok: true, fake: true };                    // honeypot
    return L.bookOnline(tn.id, b);
  }));

  // ===================== CLIENT SERVICE BOOK =====================
  const KN = '/sto/kn/:slug';
  app.get(KN + '/', (req, res) => {
    const tn = L.tenantBySlug(req.params.slug); if (!tn) return res.status(404).type('html').send('<meta charset=utf-8><p style="font:16px system-ui;padding:30px">Сервисная книжка не найдена.</p>');
    L.ensure(tn.id); const s = L.settings(tn.id); noidx(res);
    if (req.query.k) {                                              // login via a link from the shop message: exchange the link for a session
      const r = L.checkToken(tn.id, req.query.k, ['link']); if (r) { setClientCookie(res, tn.id, L.issueToken(tn.id, r.client_id, 'sess', 60)); return res.redirect('/sto/kn/' + req.params.slug + '/' + (req.query.tab ? '#' + req.query.tab : '')); }
    }
    res.type('html').send(`<!doctype html><html lang=ru><head>${headC(s.brand_name + ' · сервисная книжка', s, `<link rel=stylesheet href="/sto/book/assets/kn.css?v=${ver('kn.css')}"><link rel=manifest href="/sto/kn/${esc(req.params.slug)}/manifest.json"><link rel=icon href="/sto/kn/${esc(req.params.slug)}/icon.svg"><link rel=apple-touch-icon href="/sto/kn/${esc(req.params.slug)}/icon.svg"><meta name=apple-mobile-web-app-capable content=yes><meta name=mobile-web-app-capable content=yes><meta name=apple-mobile-web-app-status-bar-style content=black-translucent><script>(function(){var h=location.hash+navigator.userAgent;if(/tgWebAppData|Telegram/i.test(h)||window.TelegramWebviewProxy)document.write('<script src="https://telegram.org/js/telegram-web-app.js"><\\/script>')})()</script>`)}</head><body class=kn style="${brandVars(s)}"><div id=app data-slug="${esc(req.params.slug)}" data-brand="${esc(s.brand_name)}" data-logo="${s.logo_data ? 1 : 0}" data-demo="${tn.is_demo ? 1 : 0}">${SKK}</div><script src="/sto/book/assets/icons.js?v=${ver('icons.js')}"></script><script src="/sto/book/assets/kn.js?v=${ver('kn.js')}"></script></body></html>`);
  });
  app.get(KN + '/manifest.json', (req, res) => { const tn = L.tenantBySlug(req.params.slug); if (!tn) return res.status(404).end(); const s = L.settings(tn.id); res.type('application/manifest+json').json({ name: s.brand_name + ' · сервисная книжка', short_name: s.brand_name.slice(0, 12), start_url: '/sto/kn/' + req.params.slug + '/', scope: '/sto/kn/' + req.params.slug + '/', display: 'standalone', background_color: '#ffffff', theme_color: s.brand_color, lang: 'ru', icons: [{ src: '/sto/kn/' + req.params.slug + '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }] }); });
  app.get(KN + '/icon.svg', (req, res) => { const tn = L.tenantBySlug(req.params.slug); if (!tn) return res.status(404).end(); const s = L.settings(tn.id); res.set('Cache-Control', 'public,max-age=3600'); if (s.logo_data && /^data:image\/svg\+xml;base64,/.test(s.logo_data)) return res.type('image/svg+xml').send(Buffer.from(s.logo_data.split(',')[1], 'base64')); res.type('image/svg+xml').send(monogram(s.brand_name, s.brand_color, s.brand_color2)); });
  app.get(KN + '/sw.js', (req, res) => { res.type('application/javascript').set('Service-Worker-Allowed', '/sto/kn/' + req.params.slug + '/').send(`self.addEventListener('install',e=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>{if(e.request.method!=='GET')return;e.respondWith(fetch(e.request).catch(()=>caches.match(e.request)))});`); });
  app.get(KN + '/doc/:hid/:kind', (req, res) => {
    const tn = L.tenantBySlug(req.params.slug); if (!tn) return res.status(404).end(); const cid = clientAuth(req, tn); if (!cid) return res.status(401).type('html').send('<meta charset=utf-8><p style="font:16px system-ui;padding:30px">Войдите в сервисную книжку, чтобы открыть документ.</p>');
    const h = L.docHtml(tn.id, +req.params.hid, req.params.kind, cid); if (!h) return res.status(404).end(); noidx(res); res.type('html').send(h);
  });
  const K = '/sto/api/kn/:slug';
  const kn = fn => wrap(req => { const tn = L.tenantBySlug(req.params.slug); if (!tn) return { ok: false, code: 'not_found', error: 'СТО не найдено' }; const cid = clientAuth(req, tn); if (!cid) return { ok: false, code: 'auth', error: 'Войдите по ссылке из сообщения или по телефону' }; return fn(req, tn, cid); });
  app.post(K + '/login/code', limit('code', 10, 600e3), Jp, wrap(req => { const tn = L.tenantBySlug(req.params.slug); if (!tn) return { ok: false, code: 'not_found', error: 'СТО не найдено' }; return L.requestCode(tn.id, (req.body || {}).phone); }));
  app.post(K + '/login/verify', limit('verify', 20, 600e3), Jp, (req, res) => { try { const tn = L.tenantBySlug(req.params.slug); if (!tn) return res.status(404).json({ ok: false, error: 'СТО не найдено' }); const r = L.verifyCode(tn.id, (req.body || {}).phone, (req.body || {}).code); if (!r.ok) return res.status(400).json(r); setClientCookie(res, tn.id, r.session); res.json({ ok: true }); } catch (e) { fail(res, e); } });
  app.post(K + '/logout', (req, res) => { const tn = L.tenantBySlug(req.params.slug); if (tn) res.clearCookie(ckName(tn.id), { path: '/sto' }); res.json({ ok: true }); });
  app.get(K + '/me', (req, res) => {
    try {
      const tn = L.tenantBySlug(req.params.slug); if (!tn) return res.status(404).json({ ok: false, error: 'СТО не найдено' }); const s = L.settings(tn.id);
      const brand = { name: s.brand_name, color: s.brand_color, color2: s.brand_color2, logo: s.logo_data || '', address: s.address, phone: s.phone, zapis: L.urls(tn.id).zapis, demo: !!tn.is_demo };
      const cid = clientAuth(req, tn); if (!cid) return res.json({ ok: true, auth: false, brand }); const home = L.clientHome(tn.id, cid); res.json(Object.assign({ ok: true, auth: true, brand }, home));
    } catch (e) { fail(res, e); }
  });
  app.get(K + '/history/:carId', kn((req, tn, cid) => { const car = L.carRow(tn.id, +req.params.carId); if (!car || car.client_id !== cid) return { ok: false, code: 'not_found', error: 'Машина не найдена' }; return { ok: true, items: L.historyOf(tn.id, car.id).map(h => ({ id: h.id, date: h.date, mileage: h.mileage, title: h.title, kind: h.kind, works: h.works, parts: h.parts, total: h.total, number: h.number, master: h.master })) }; }));
  app.post(K + '/car/:carId', Jp, kn((req, tn, cid) => { const car = L.carRow(tn.id, +req.params.carId); if (!car || car.client_id !== cid) return { ok: false, code: 'not_found', error: 'Машина не найдена' }; const b = req.body || {}; return L.saveCarExt(tn.id, car.id, { mileage: b.mileage, tires: b.tires }); }));
  app.get(K + '/msgs', kn((req, tn, cid) => { const m = L.msgs(tn.id, cid); L.markRead(tn.id, cid, 'out'); return { ok: true, msgs: m }; }));
  app.post(K + '/msgs', limit('msg', 30, 600e3), Jp, kn((req, tn, cid) => { const c = L.client(tn.id, cid); return L.addMsg(tn.id, cid, 'in', (req.body || {}).text, c && c.name); }));
  app.post(K + '/extras/:id', Jp, kn((req, tn, cid) => L.answerExtra(tn.id, cid, +req.params.id, !!(req.body || {}).approve, (req.body || {}).comment)));
  app.post(K + '/contact', Jp, kn((req, tn, cid) => L.upContact(tn.id, cid, { email: (req.body || {}).email })));

  // ===================== SHOP CABINET =====================
  app.get('/sto/book/', requireSto, (req, res) => {
    L.ensure(T(req));
    const body = `<link rel=stylesheet href="/sto/book/assets/staff.css?v=${ver('staff.css')}"><div class=pagehead><div><h1>Сетка и ТО</h1><p>${req.sto.role === 'master' ? 'Загрузка постов на день.' : 'Загрузка постов, напоминания о ТО, клиенты и сервисные книжки.'}</p></div></div><div id=bk data-role="${esc(req.sto.role)}"><div class="sk h"></div><div class="sk b" style="margin-top:14px"></div></div><script src="/sto/book/assets/staff.js?v=${ver('staff.js')}"></script>`;
    res.type('html').set('Cache-Control', 'no-store').send(ctx.shell(req, { title: 'Сетка и ТО', body, active: 'book' }));
  });
  const A = '/sto/api/book';
  app.get(A + '/grid', requireSto, wrap(req => L.grid(T(req), req.query.date)));
  app.post(A + '/move', requireSto, ownerOnly, Jp, wrap(req => { const b = req.body || {}; return L.move(T(req), +b.id, b); }));
  app.post(A + '/booking', requireSto, ownerOnly, Jp, wrap(req => { const b = req.body || {}; const crm = ctx.api.crm; return crm.createBooking(T(req), Object.assign({}, b, { source: b.source || 'crm' })); }));
  app.post(A + '/booking/:id/status', requireSto, Jp, wrap(req => ctx.api.crm.updateBookingStatus(T(req), +req.params.id, (req.body || {}).status)));
  app.get(A + '/slots', requireSto, wrap(req => L.slots(T(req), req.query.serviceId, req.query.date, { exceptId: req.query.exceptId, durationMin: req.query.durationMin ? +req.query.durationMin : undefined })));
  app.get(A + '/posts', requireSto, wrap(req => ({ ok: true, posts: L.postsCatalog(T(req)), types: L.POST_TYPES, services: L.servicesCatalog(T(req)) })));
  app.post(A + '/posts/:id', requireSto, ownerOnly, Jp, wrap(req => L.savePostExt(T(req), +req.params.id, req.body || {})));
  app.post(A + '/services/:id', requireSto, ownerOnly, Jp, wrap(req => L.saveServiceExt(T(req), +req.params.id, req.body || {})));
  app.get(A + '/settings', requireSto, ownerOnly, wrap(req => { const s = L.settings(T(req)); const u = L.urls(T(req)); return { ok: true, settings: Object.assign({}, s, { logo_data: s.logo_data ? 'set' : '' }), urls: u, demo: L.isDemo(T(req)), slug: L.slugOf(T(req)) }; }));
  app.post(A + '/settings', requireSto, ownerOnly, Jp, wrap(req => { const r = L.saveSettings(T(req), req.body || {}); if (r.ok) { r.settings.logo_data = r.settings.logo_data ? 'set' : ''; r.urls = L.urls(T(req)); } return r; }));
  app.get(A + '/rules', requireSto, ownerOnly, wrap(req => ({ ok: true, rules: L.rules(T(req), true), services: ctx.api.crm.listServices(T(req)).map(s => ({ id: s.id, name: s.name })) })));
  app.post(A + '/rules', requireSto, ownerOnly, Jp, wrap(req => L.saveRule(T(req), req.body || {})));
  app.delete(A + '/rules/:id', requireSto, ownerOnly, wrap(req => L.deleteRule(T(req), +req.params.id)));
  app.get(A + '/due', requireSto, ownerOnly, wrap(req => ({ ok: true, items: L.dueList(T(req)) })));
  app.post(A + '/due/preview', requireSto, ownerOnly, Jp, wrap(req => { const b = req.body || {}; const it = L.dueList(T(req)).find(x => x.carId === +b.carId && x.type === b.type && (x.ruleId || x.recId || x.season) == b.key); if (!it) return { ok: false, code: 'not_found', error: 'Пункт не найден' }; const r = L.buildReminder(T(req), it); return { ok: true, text: r.text, link: r.link, slot: r.slot && { date: r.slot.date, time: r.slot.time, post: r.slot.post } }; }));
  app.post(A + '/due/send', requireSto, ownerOnly, Jp, wrap(req => { const b = req.body || {}; const t = T(req); const it = L.dueList(t).find(x => x.carId === +b.carId && x.type === b.type && (x.ruleId || x.recId || x.season) == b.key); if (!it) return { ok: false, code: 'not_found', error: 'Пункт не найден' }; const r = L.buildReminder(t, it); return L.queueMessage(t, { clientId: it.clientId, carId: it.carId, recId: it.recId, kind: it.type === 'season' ? 'season' : it.type === 'rec' ? 'rec' : 'to', text: r.text, link: r.link }); }));
  app.post(A + '/reminders/run', requireSto, ownerOnly, Jp, wrap(req => L.runReminders(T(req), { dry: !!(req.body || {}).dry })));
  app.post(A + '/reminders/run-bookings', requireSto, ownerOnly, wrap(req => L.runBookingReminders(T(req))));
  app.get(A + '/outbox', requireSto, ownerOnly, wrap(req => ({ ok: true, items: L.outbox(T(req), 80) })));
  app.get(A + '/stats', requireSto, ownerOnly, wrap(req => L.stats(T(req), +req.query.days || 90)));
  app.get(A + '/clients', requireSto, ownerOnly, wrap(req => ({ ok: true, clients: L.clientsList(T(req), req.query.q) })));
  app.get(A + '/clients/:id', requireSto, ownerOnly, wrap(req => {
    const t = T(req), id = +req.params.id; const c = L.client(t, id); if (!c) return { ok: false, code: 'not_found', error: 'Клиент не найден' };
    const rs = L.rules(t); const cars = L.carsOf(t, id).map(x => ({ id: x.id, name: L.carName(x), mileage: x.mileage, tires: x.tires, status: L.carStatus(t, x, rs), history: L.historyOf(t, x.id) }));
    const recs = DB.prepare("SELECT * FROM sto_book_recs WHERE tenant_id=? AND client_id=? ORDER BY id DESC LIMIT 30").all(t, id);
    const extras = DB.prepare('SELECT * FROM sto_book_extras WHERE tenant_id=? AND client_id=? ORDER BY id DESC LIMIT 20').all(t, id);
    L.markRead(t, id, 'in');
    return { ok: true, client: c, contact: L.contact(t, id), cars, recs, extras, msgs: L.msgs(t, id), knUrl: L.urls(t).kn };
  }));
  app.post(A + '/clients/:id/link', requireSto, ownerOnly, wrap(req => { const t = T(req); if (!L.client(t, +req.params.id)) return { ok: false, code: 'not_found', error: 'Клиент не найден' }; return { ok: true, url: L.clientLink(t, +req.params.id), days: 90 }; }));
  app.post(A + '/clients/:id/contact', requireSto, ownerOnly, Jp, wrap(req => L.upContact(T(req), +req.params.id, req.body || {})));
  app.post(A + '/clients/:id/history', requireSto, ownerOnly, Jp, wrap(req => L.addHistory(T(req), Object.assign({}, req.body, { clientId: +req.params.id }))));
  app.post(A + '/clients/:id/rec', requireSto, ownerOnly, Jp, wrap(req => L.addRec(T(req), Object.assign({}, req.body, { clientId: +req.params.id, baseDate: (req.body || {}).baseDate || L.util.today() }))));
  app.post(A + '/clients/:id/extra', requireSto, Jp, wrap(req => L.askExtra(T(req), Object.assign({}, req.body, { clientId: +req.params.id, by: req.sto.name }))));
  app.post(A + '/clients/:id/msg', requireSto, ownerOnly, Jp, wrap(req => L.addMsg(T(req), +req.params.id, 'out', (req.body || {}).text, req.sto.name)));
  app.post(A + '/car/:id', requireSto, ownerOnly, Jp, wrap(req => L.saveCarExt(T(req), +req.params.id, req.body || {})));
  app.post(A + '/sync-wo', requireSto, ownerOnly, wrap(req => L.syncWorkOrders(T(req))));
  app.post(A + '/booking/:id/order', requireSto, ownerOnly, wrap(req => { const wo = ctx.api && ctx.api.wo; if (!wo || !wo.createFromBooking) return { ok: false, code: 'no_wo', error: 'Модуль нарядов не подключён' }; return wo.createFromBooking(T(req), +req.params.id, {}); }));
  app.post(A + '/from-workorder', requireSto, Jp, wrap(req => L.bookFromWorkOrder(T(req), req.body || {})));
  app.post(A + '/seed-demo', requireAdmin, wrap(req => demoSeed.seed(L, DB, +(req.query.t || 0) || DB.prepare('SELECT id FROM sto_core_tenants WHERE is_demo=1 ORDER BY id').get().id)));

  // demo data: after core/CRM seeded the demo cabinet (afterMount), top up history and reminders (once)
  setTimeout(() => { try { for (const t of DB.prepare('SELECT id,modules FROM sto_core_tenants WHERE is_demo=1').all()) { let m = {}; try { m = JSON.parse(t.modules || '{}'); } catch { } if (m.book && DB.prepare('SELECT 1 FROM sto_crm_posts WHERE tenant_id=?').get(t.id)) console.log('[sto/book] seedDemo', JSON.stringify(demoSeed.seed(L, DB, t.id))); } } catch (e) { console.error('[sto/book] seedDemo', e.message); } }, 4000).unref();
  // ---------- scheduler: booking reminders every 15 minutes, service reminders once a day after 10:00 (MSK); in demo/test - outbox only ----------
  if (process.env.STO_BOOK_SCHED !== '0') {
    const tick = () => {
      try {
        for (const t of DB.prepare('SELECT * FROM sto_core_tenants WHERE active=1').all()) {
          let mods = {}; try { mods = JSON.parse(t.modules || '{}'); } catch { } if (!mods.book) continue;
          L.ensure(t.id); L.syncWorkOrders(t.id); L.runBookingReminders(t.id);
          const td = L.util.today(); const last = DB.prepare("SELECT value FROM sto_book_settings WHERE tenant_id=? AND key='last_rem_run'").get(t.id);
          if (L.util.nowMin() >= 10 * 60 && (!last || last.value !== td)) { L.runReminders(t.id); DB.prepare('INSERT INTO sto_book_settings(tenant_id,key,value) VALUES(?,?,?) ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value').run(t.id, 'last_rem_run', td); }
        }
      } catch (e) { console.error('[sto/book] sched', e.message); }
    };
    setInterval(tick, 15 * 60e3).unref(); setTimeout(tick, 60e3).unref();
  }
}

module.exports = { name: 'book', mount, api };
