'use strict';
// Service-station CRM: posts (bays), services, bookings, calendar, standard hours, mobile staff view.
// Contract: module.exports = { name, mount(app, ctx), api }. Tables: sto_crm_*.
const path = require('path');
const fs = require('fs');
const migrate = require('./schema');
const makeLogic = require('./logic');
const demo = require('./demo');
const staffSync = require('./staff-sync');

let L = null;            // logic (set after mount)
let DB = null;
let BG = null;           // background staff sync handle (only when STO_STAFF_SYNC=1)
let CORE = () => null;   // core api, resolved lazily (set in mount)

function init(db) { if (!L || DB !== db) { DB = db; migrate(db); L = makeLogic(db); } return L; }

// ---- API for other modules (bot). The first argument is tenantId. ----
const need = () => { if (!L) throw new Error('sto/crm: модуль не смонтирован (вызовите mount или api.init(db))'); return L; };
const api = {
  init,                                                    // for calls from the bot/tests without mount: api.init(db)
  listPosts: t => need().listPosts(+t).map(p => ({ id: p.id, name: p.name, kind: p.kind })),
  listServices: t => need().listServices(+t),
  createBooking: (t, d) => need().createBooking(+t, d),
  listBookings: (t, o) => need().listBookings(+t, o),
  freeSlots: (t, o) => need().freeSlots(+t, o),
  updateBookingStatus: (t, id, status, o) => need().updateBookingStatus(+t, +id, status, o),
  getBooking: (t, id) => need().getBooking(+t, +id),
  // extension (book module): moving bookings, settings, mechanics
  updateBooking: (t, id, d) => need().updateBooking(+t, +id, d),
  deleteBooking: (t, id) => need().deleteBooking(+t, +id),
  settings: t => need().settings(+t),
  listMasters: t => need().listMasters(+t),
  markReminder: (t, id) => need().markReminder(+t, +id),
  seedDemo: (t, o) => demo.seed(need(), DB, +t, o),
  // staff auto-sync (core.listStaff -> CRM masters)
  readStaff: t => { need(); return staffSync.readStaff(DB, CORE(), +t); },
  planStaffSync: t => { need(); return staffSync.planSync(DB, CORE(), +t); },
  syncStaff: (t, o) => { need(); return staffSync.syncTenant(DB, CORE(), +t, o); },
  syncAllStaff: o => { need(); return staffSync.syncAll(DB, CORE(), o); }
};

const ASSETS = path.join(__dirname, 'public');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const assetVer = () => { try { return Math.max(...['app.js', 'crm.css', 'admin.js'].map(f => fs.statSync(path.join(ASSETS, f)).mtimeMs)) | 0; } catch (e) { return 1; } };
function page(title, body, base, extra) {
  const ver = assetVer();
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#1f4e8c"><title>${esc(title)}</title>
<link rel="stylesheet" href="${base}/crm/assets/crm.css?v=${ver}"></head><body class="${extra || ''}">${body}</body></html>`;
}

function mount(app, ctx) {
  const express = require('express');
  const base = (ctx && ctx.base) || '/sto';
  const db = ctx.db; init(db);
  CORE = () => (ctx.api && ctx.api.core) || null;
  // opt-in background sync of core staff into CRM masters; off by default
  if (process.env.STO_STAFF_SYNC === '1' && !BG) BG = staffSync.startBackground(db, () => CORE(), { intervalMs: +process.env.STO_STAFF_SYNC_MS || 60000, log: m => console.log('[sto/crm]', m) });
  const requireSto = ctx.requireSto || ((q, s, n) => n());
  const requireAdmin = ctx.requireAdmin || ((q, s, n) => n());
  const J = express.json({ limit: '200kb' });
  const noidx = (res) => res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' });
  const wrap = fn => (req, res) => {
    try { const r = fn(req, res); if (r && r.ok === false) return res.status(r.code === 'not_found' ? 404 : 400).json(r); if (r !== undefined) res.json(r); }
    catch (e) { console.error('[sto/crm]', e); res.status(500).json({ ok: false, code: 'server', error: 'Внутренняя ошибка' }); }
  };
  const T = req => +req.sto.tenantId;
  const isStaffOnly = req => req.sto.role === 'master';
  const meMaster = req => DB.prepare('SELECT * FROM sto_crm_masters WHERE tenant_id=? AND user_id=? AND active=1').get(T(req), req.sto.userId);
  const ownerOnly = (req, res, next) => isStaffOnly(req) ? res.status(403).json({ ok: false, code: 'forbidden', error: 'Только для владельца или администратора' }) : next();

  // static files
  app.use(base + '/crm/assets', express.static(ASSETS, { maxAge: 0, etag: true }));

  // pages
  // account page — wrapped in the design-system shell (ctx.shell: header, menu, theme); without it, the previous standalone page
  const cabinet = (req, res) => {
    noidx(res);
    if (ctx.shell) return res.type('html').send(ctx.shell(req, { title: 'Запись на посты', active: 'crm', body: cabinetBody(base), head: `<link rel="stylesheet" href="${base}/crm/assets/crm.css?v=${assetVer()}">` }));
    res.type('html').send(page('Запись на посты', cabinetBody(base), base, 'crm-cab'));
  };
  app.get(base + '/crm', requireSto, cabinet);
  app.get(base + '/crm/', requireSto, cabinet);
  app.get('/admin/sto/crm', requireAdmin, (req, res) => {
    noidx(res);
    if (!ctx.DS_HEAD) return res.type('html').send(page('СТО · CRM · обзор', adminBody(base), base, 'crm-adm'));
    res.type('html').send(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#0a5bd8"><title>СТО · CRM · обзор — ALPARTA</title><link rel="icon" href="/mark.png">${ctx.THEME_JS || ''}${ctx.DS_HEAD()}<link rel="stylesheet" href="${base}/crm/assets/crm.css?v=${assetVer()}"></head><body class="crm-adm">${ctx.ICONS ? ctx.ICONS.sprite() : ''}${adminBody(base)}${ctx.UI_JS || ''}</body></html>`);
  });

  const A = base + '/api/crm';
  app.get(A + '/me', requireSto, wrap(req => {
    const m = meMaster(req); const s = L.settings(T(req));
    return { ok: true, role: req.sto.role, userId: req.sto.userId, master: m ? { id: m.id, name: m.name } : null, tenantName: s.tenant_name, today: L.util.today() };
  }));
  app.get(A + '/bootstrap', requireSto, wrap(req => {
    const t = T(req); const s = L.settings(t);
    return { ok: true, role: req.sto.role, master: (meMaster(req) || null) && { id: meMaster(req).id, name: meMaster(req).name },
      posts: L.listPosts(t, { all: true }), services: L.listServices(t, { all: true }), masters: L.listMasters(t, { all: true }),
      settings: { work_start: s.work_start, work_end: s.work_end, step: s.step, work_days: s.work_days, tenant_name: s.tenant_name, reminder_template: s.reminder_template },
      statuses: L.STATUS_RU, next: L.NEXT, today: L.util.today(), base };
  }));
  // posts / services / staff / settings — owner and admin
  app.post(A + '/posts', requireSto, ownerOnly, J, wrap(req => L.savePost(T(req), req.body || {})));
  app.delete(A + '/posts/:id', requireSto, ownerOnly, wrap(req => L.deletePost(T(req), +req.params.id)));
  app.post(A + '/services', requireSto, ownerOnly, J, wrap(req => L.saveService(T(req), req.body || {})));
  app.post(A + '/masters', requireSto, ownerOnly, J, wrap(req => L.saveMaster(T(req), req.body || {})));
  app.post(A + '/settings', requireSto, ownerOnly, J, wrap(req => L.saveSettings(T(req), req.body || {})));

  // bookings
  app.get(A + '/bookings', requireSto, wrap(req => {
    const q = req.query; const o = { date: q.date, from: q.from, to: q.to, postId: q.postId, masterId: q.masterId, status: q.status };
    if (isStaffOnly(req)) { const m = meMaster(req); if (!m) return { ok: true, bookings: [], noMaster: true }; o.masterId = m.id; }
    return { ok: true, bookings: L.listBookings(T(req), o) };
  }));
  app.get(A + '/freeSlots', requireSto, wrap(req => L.freeSlots(T(req), { date: req.query.date, durationMin: req.query.durationMin, postId: req.query.postId, exceptId: req.query.exceptId })));
  app.post(A + '/bookings', requireSto, ownerOnly, J, wrap(req => L.createBooking(T(req), Object.assign({}, req.body, { source: 'crm' }))));
  app.put(A + '/bookings/:id', requireSto, ownerOnly, J, wrap(req => L.updateBooking(T(req), +req.params.id, req.body || {})));
  app.delete(A + '/bookings/:id', requireSto, ownerOnly, wrap(req => L.deleteBooking(T(req), +req.params.id)));
  app.post(A + '/bookings/:id/status', requireSto, J, wrap(req => {
    const t = T(req); const id = +req.params.id;
    if (isStaffOnly(req)) {   // a mechanic changes the status only of their own bookings and only forward along the workflow
      const b = L.getBooking(t, id); const m = meMaster(req);
      if (!b || !m || b.masterId !== m.id) return { ok: false, code: 'forbidden', error: 'Это не ваша запись' };
      if (!['in_work', 'done'].includes(req.body.status)) return { ok: false, code: 'forbidden', error: 'Мастер может ставить «В работе» и «Готово»' };
    }
    return L.updateBookingStatus(t, id, (req.body || {}).status, { factMin: (req.body || {}).factMin });
  }));
  app.get(A + '/reminder/:id', requireSto, ownerOnly, wrap(req => L.reminderText(T(req), +req.params.id)));
  app.post(A + '/reminder/:id/mark', requireSto, ownerOnly, wrap(req => L.markReminder(T(req), +req.params.id)));

  // clients, report
  app.get(A + '/clients', requireSto, ownerOnly, wrap(req => ({ ok: true, clients: L.listClients(T(req), req.query.q) })));
  app.get(A + '/clients/:id', requireSto, ownerOnly, wrap(req => L.clientCard(T(req), +req.params.id)));
  app.get(A + '/report', requireSto, wrap(req => {
    const r = L.report(T(req), { from: req.query.from, to: req.query.to });
    if (r.ok && isStaffOnly(req)) { const m = meMaster(req); r.byMaster = r.byMaster.filter(x => m && x.masterId === m.id); r.byPost = []; r.byDay = []; r.mine = true; }
    return r;
  }));

  // admin: overview across all accounts
  app.get(base + '/api/crm-admin/overview', requireAdmin, wrap(() => ({ ok: true, tenants: L.overview(), today: L.util.today() })));
  app.post(base + '/api/crm-admin/seed-demo/:t', requireAdmin, wrap(req => demo.seed(L, DB, +req.params.t)));
}

function cabinetBody(base) {
  return `<div id="app" data-base="${base}"><div class="sk h"></div><div class="sk b" style="margin-top:14px"></div></div><script src="${base}/crm/assets/app.js?v=${assetVer()}"></script>`;
}
function adminBody(base) {
  return `<div id="adm" data-base="${base}"><div class="boot"><div class="spin"></div>Загрузка…</div></div><script src="${base}/crm/assets/admin.js?v=${assetVer()}"></script>`;
}

module.exports = { name: 'crm', mount, api };
