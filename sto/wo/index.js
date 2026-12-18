'use strict';
// ALPARTA Auto Shop · Work orders, standard hours, mechanic payroll (sto/wo). Contract: { name, mount(app, ctx), api }.
// Tables sto_wo_*. API is described in sto/WORKORDERS-API.md.
const path = require('path');
const fs = require('fs');
const migrate = require('./schema');
const makeLogic = require('./logic');
const pdf = require('./pdf');
const PB = require('../core/pubbrand');
const pubVer = f => { try { return fs.statSync(path.join(__dirname, 'public', f)).mtimeMs | 0; } catch { return 1; } };

let L = null, DB = null, CTX = null;
function init(db, ctx) { if (!L || DB !== db) { DB = db; migrate(db); const apiOf = n => () => { const m = CTX && ((CTX.api && CTX.api[n]) || (CTX.modules && CTX.modules[n] && CTX.modules[n].api)); return m || null; }; L = makeLogic(db, { acc: apiOf('acc'), parts: apiOf('parts'), crm: apiOf('crm') }, (t, text) => CTX && CTX.notify ? CTX.notify(t, text) : null); } return L; }
const need = () => { if (!L) throw new Error('sto/wo: модуль не смонтирован (вызовите mount или api.init(db))'); return L; };
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const U = { name: 'api' };   // "user" for calls from api (order history)

// ---- api for other modules (bot, mechanic app, warehouse, booking). First argument is tenantId. Details: sto/WORKORDERS-API.md ----
const api = {
  init: (db, ctx) => init(db, ctx),
  get works() { return need().works; },   // works catalog (list/save/remove/skills/masters) (wo/works.js)
  rate: (t, grp, cls) => need().rateFor(+t, grp, cls),
  STATUSES: ['request', 'accepted', 'diagnostics', 'approval', 'in_work', 'ready', 'issued'],
  // works catalog and rates
  searchNorms: (t, o) => need().searchNorms(+t, o), calcWork: (t, o) => need().calcWork(+t, o), catalog: t => need().catalogInfo(+t), rateFor: (t, grp, cls) => need().rateFor(+t, grp, cls), carClassOf: (make, model) => need().carClassOf(make, model),
  // work orders
  createOrder: (t, d, u) => need().createOrder(+t, d, u || U), createFromBooking: (t, bookingId, d, u) => need().createOrder(+t, Object.assign({}, d, { bookingId }), u || U),
  getOrder: (t, id) => need().getOrder(+t, +id), listOrders: (t, o) => need().listOrders(+t, o), summary: (t, from, to) => need().summary(+t, from, to), updateOrder: (t, id, d, u) => need().updateOrder(+t, +id, d, u || U),
  addWork: (t, id, d, u) => need().addWork(+t, +id, d, u || U), updateWork: (t, id, wid, d, u) => need().updateWork(+t, +id, +wid, d, u || U), deleteWork: (t, id, wid, u) => need().deleteWork(+t, +id, +wid, u || U),
  addPart: (t, id, d, u) => need().addPart(+t, +id, d, u || U), updatePart: (t, id, pid, d, u) => need().updatePart(+t, +id, +pid, d, u || U), deletePart: (t, id, pid, u) => need().deletePart(+t, +id, +pid, u || U),
  setStatus: (t, id, status, u, o) => need().setStatus(+t, +id, status, u || U, o),
  requestApproval: (t, id, d, u, baseUrl) => need().requestApproval(+t, +id, d, u || U, baseUrl || (CTX && CTX.BASE_URL) || ''),
  addPayment: (t, id, d, u) => need().addPayment(+t, +id, d, u || U), deletePayment: (t, id, pid, u) => need().deletePayment(+t, +id, +pid, u || U),
  addSignature: (t, id, d) => need().addSignature(+t, +id, d),
  vehicleHistory: (t, o) => need().vehicleHistory(+t, o), vehicles: (t, qs) => need().vehicles(+t, qs),
  // VIN / body number -> car (make, model, year, engine, body, transmission), car and client lookup in order history, custom order fields
  decodeVin: (t, raw) => need().vin.decode(raw, { carClassOf: (m, d) => need().carClassOf(m, d) }), lookupVehicle: (t, o) => need().extra.lookup(+t, o), searchClients: (t, q) => need().extra.searchClients(+t, q),
  listFields: (t, all) => need().extra.listFields(+t, all), saveField: (t, d) => need().extra.saveField(+t, d), changes: (t, id) => need().extra.changes(+t, +id),
  // payroll and the mechanic personal report
  mechanicReport: (t, masterId, o) => need().mechanicReport(+t, +masterId, o), mechanicJobs: (t, masterId) => need().mechanicJobs(+t, +masterId), masterByUser: (t, userId) => need().masterByUser(+t, +userId),
  listSchemes: t => need().listSchemes(+t), saveScheme: (t, d) => need().saveScheme(+t, d), addAdjustment: (t, d) => need().addAdj(+t, d),
  payrollPreview: (t, from, to) => need().payrollPreview(+t, from, to), createStatement: (t, d) => need().createStatement(+t, d), approveStatement: (t, id) => need().approveStatement(+t, +id), getStatement: (t, id) => need().getStatement(+t, +id), listStatements: t => need().listStatements(+t), addPayout: (t, d) => need().addPayout(+t, d),
  statusByPhone: (t, phone) => need().statusByPhone(+t, phone), createFromLead: (t, lead, u) => { const r = need().createFromLead(+t, lead, u); return r.ok ? Object.assign(r, { number: r.order.number }) : r; },
  seedDemo: (t, o) => require('./demo').seed(need(), DB, +t, o)
};

function mount(app, ctx) {
  const express = require('express');
  CTX = ctx; const base = ctx.base || '/sto', db = ctx.db; init(db, ctx);
  ctx.api = ctx.api || {}; ctx.api.workorders = api;   // alias for the auto shop assistant (statusByPhone, createFromLead)
  const requireSto = ctx.requireSto || ((q, s, n) => n()), requireAdmin = ctx.requireAdmin || ((q, s, n) => n());
  const J = express.json({ limit: '1mb' });
  const T = req => +req.sto.tenantId;
  const isMaster = req => req.sto.role === 'master';
  const meM = req => L.masterByUser(T(req), req.sto.userId);
  const user = req => ({ userId: req.sto.userId, name: req.sto.name || (req.sto.role === 'master' ? 'Механик' : req.sto.role === 'admin' ? 'Админ ALPARTA' : 'Владелец') });
  const noidx = res => res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' });
  const baseUrl = req => (ctx.BASE_URL || (req.protocol + '://' + req.get('host'))).replace(/\/$/, '');
  const wrap = fn => async (req, res) => {
    try {
      const r = await fn(req, res); if (res.headersSent) return;
      if (r === null || r === undefined) return res.status(404).json({ ok: false, code: 'not_found', error: 'Не найдено' });
      if (r && r.ok === false) return res.status(r.code === 'not_found' ? 404 : r.code === 'forbidden' ? 403 : 400).json(r);
      res.json(r);
    } catch (e) { console.error('[sto/wo]', e); res.status(500).json({ ok: false, code: 'server', error: 'Внутренняя ошибка' }); }
  };
  const forb = () => ({ ok: false, code: 'forbidden', error: 'Недостаточно прав' });
  const owner = (req, res, next) => isMaster(req) ? res.status(403).json(forb()) : next();
  // a mechanic sees and edits only their own orders
  const mineOrder = (req, id) => { const o = L.getOrder(T(req), id); if (!o) return { err: { ok: false, code: 'not_found', error: 'Наряд не найден' } }; if (!isMaster(req)) return { o }; const m = meM(req); if (!m) return { err: forb() }; const mine = o.mechanicId === m.id || o.works.some(w => w.mechanicId === m.id); return mine ? { o, m } : { err: forb() }; };

  const A = base + '/api/wo';
  const R = express.Router(); R.use(requireSto); R.use(J);
  R.get('/bootstrap', wrap(req => {
    const t = T(req), m = isMaster(req) ? meM(req) : null;
    return { ok: true, role: req.sto.role, master: m && { id: m.id, name: m.name }, statuses: L.STATUSES.map(s => ({ id: s, name: L.STATUS_RU[s] })).concat([{ id: 'cancelled', name: L.STATUS_RU.cancelled }]), payMethods: L.PAY_RU, schemeKinds: L.SCHEME_RU, catalog: L.catalogInfo(t), masters: L.masters(t, true).map(x => ({ id: x.id, name: x.name, speciality: x.speciality, active: !!x.active })), today: L.util.today(), base,
      partsOn: !!(ctx.api && ctx.api.parts && ctx.api.parts.searchStock), accOn: !!(ctx.api && ctx.api.acc && ctx.api.acc.ledgerPost), tenantName: (ctx.getTenant && (ctx.getTenant(t) || {}).name) || '',
      fields: L.extra.listFields(t), std: L.extra.stdList(t), fieldTypes: L.extra.FIELD_TYPES };
  }));
  // --- works catalog
  R.get('/norms', wrap(req => ({ ok: true, norms: L.searchNorms(T(req), req.query) })));
  R.get('/norms/calc', wrap(req => L.calcWork(T(req), req.query)));
  R.post('/norms', owner, wrap(req => L.saveNorm(T(req), req.body || {})));
  R.delete('/norms/:id', owner, wrap(req => L.deleteNorm(T(req), +req.params.id)));
  R.get('/rates', wrap(req => ({ ok: true, rates: L.listRates(T(req)), classes: L.B.CAR_CLASSES, classK: L.catalogInfo(T(req)).classK })));
  R.post('/rates', owner, wrap(req => L.saveRate(T(req), req.body || {})));
  R.delete('/rates/:id', owner, wrap(req => L.deleteRate(T(req), +req.params.id)));
  R.post('/class-k', owner, wrap(req => L.saveClassK(T(req), req.body || {})));
  // --- orders
  R.get('/orders', wrap(req => { const o = Object.assign({}, req.query); if (isMaster(req)) { const m = meM(req); if (!m) return { ok: true, total: 0, orders: [] }; o.mechanicId = m.id; } return L.listOrders(T(req), o); }));
  R.get('/summary', owner, wrap(req => L.summary(T(req), req.query.from, req.query.to)));
  R.post('/orders', owner, wrap(req => L.createOrder(T(req), Object.assign({}, req.body, { enforce: true }), user(req))));
  R.get('/orders/:id', wrap(req => { const r = mineOrder(req, +req.params.id); return r.err || { ok: true, order: r.o }; }));
  R.put('/orders/:id', wrap(req => { const r = mineOrder(req, +req.params.id); if (r.err) return r.err; if (isMaster(req)) { const b = req.body || {}; return L.updateOrder(T(req), r.o.id, { diagnosis: b.diagnosis, mileage: b.mileage }, user(req)); } return L.updateOrder(T(req), r.o.id, req.body || {}, user(req)); }));
  R.post('/orders/:id/status', wrap(req => {
    const r = mineOrder(req, +req.params.id); if (r.err) return r.err; const b = req.body || {};
    if (isMaster(req) && !['diagnostics', 'in_work', 'ready'].includes(b.status)) return { ok: false, code: 'forbidden', error: 'Мастер может ставить «Диагностика», «В работе», «Готово»' };
    return L.setStatus(T(req), r.o.id, b.status, user(req), { force: !isMaster(req) && !!b.force, note: b.note });
  }));
  R.post('/orders/:id/works', wrap(req => { const r = mineOrder(req, +req.params.id); if (r.err) return r.err; const b = Object.assign({}, req.body); if (isMaster(req)) { b.approval = 'draft'; b.mechanicId = r.m.id; } return L.addWork(T(req), r.o.id, b, user(req)); }));
  R.put('/orders/:id/works/:wid', wrap(req => {
    const r = mineOrder(req, +req.params.id); if (r.err) return r.err; let b = req.body || {};
    if (isMaster(req)) { const w = r.o.works.find(x => x.id === +req.params.wid); if (!w || w.mechanicId !== r.m.id) return forb(); b = { done: b.done, factMin: b.factMin, note: b.note }; }
    return L.updateWork(T(req), r.o.id, +req.params.wid, b, user(req));
  }));
  R.delete('/orders/:id/works/:wid', wrap(req => { const r = mineOrder(req, +req.params.id); if (r.err) return r.err; if (isMaster(req)) { const w = r.o.works.find(x => x.id === +req.params.wid); if (!w || w.approval === 'approved' || w.mechanicId !== r.m.id) return forb(); } return L.deleteWork(T(req), r.o.id, +req.params.wid, user(req)); }));
  R.post('/orders/:id/parts', wrap(req => { const r = mineOrder(req, +req.params.id); if (r.err) return r.err; const b = Object.assign({}, req.body); if (isMaster(req)) b.approval = 'draft'; return L.addPart(T(req), r.o.id, b, user(req)); }));
  R.put('/orders/:id/parts/:pid', owner, wrap(req => L.updatePart(T(req), +req.params.id, +req.params.pid, req.body || {}, user(req))));
  R.delete('/orders/:id/parts/:pid', wrap(req => { const r = mineOrder(req, +req.params.id); if (r.err) return r.err; if (isMaster(req)) { const p = r.o.parts.find(x => x.id === +req.params.pid); if (!p || p.approval === 'approved') return forb(); } return L.deletePart(T(req), r.o.id, +req.params.pid, user(req)); }));
  R.post('/orders/:id/approval', wrap(req => { const r = mineOrder(req, +req.params.id); if (r.err) return r.err; return L.requestApproval(T(req), r.o.id, req.body || {}, user(req), baseUrl(req)); }));
  R.post('/orders/:id/payments', owner, wrap(req => L.addPayment(T(req), +req.params.id, req.body || {}, user(req))));
  R.delete('/orders/:id/payments/:pid', owner, wrap(req => L.deletePayment(T(req), +req.params.id, +req.params.pid, user(req))));
  R.post('/orders/:id/signature', wrap(req => { const r = mineOrder(req, +req.params.id); if (r.err) return r.err; return L.addSignature(T(req), r.o.id, Object.assign({}, req.body, { user: user(req) }), req.ip); }));
  R.get('/orders/:id/signature/:sid', wrap((req, res) => { const r = mineOrder(req, +req.params.id); if (r.err) return r.err; const s = DB.prepare('SELECT png FROM sto_wo_signatures WHERE id=? AND order_id=?').get(+req.params.sid, r.o.id); if (!s) return null; res.type('png').send(Buffer.from(s.png.split(',')[1], 'base64')); }));
  R.get('/orders/:id/pdf', async (req, res) => {
    try {
      const r = mineOrder(req, +req.params.id); if (r.err) return res.status(r.err.code === 'not_found' ? 404 : 403).json(r.err);
      const t = T(req), kind = req.query.type === 'act' ? 'act' : 'order'; let s = {}; try { const row = DB.prepare('SELECT data FROM sto_acc_settings WHERE tenant_id=?').get(t); if (row) s = JSON.parse(row.data); } catch { }
      if (!s.name && ctx.getTenant) { const tn = ctx.getTenant(t); if (tn) s = Object.assign({ name: tn.name, phone: tn.phone, address: tn.city }, s); }
      const sig = {}; for (const k of ['intake', 'approval', 'issue']) { const x = L.signatureImg(t, r.o.id, k); if (x) sig[k] = x; }
      s = Object.assign({}, s, require('../core/pdfui').brandFor(DB, t)); const buf = await pdf.orderPdf(r.o, s, sig, kind);
      res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent((kind === 'act' ? 'Akt-' : 'ZN-') + r.o.number + '.pdf')}`, 'Cache-Control': 'no-store' }).send(buf);
    } catch (e) { console.error('[sto/wo pdf]', e); res.status(500).json({ ok: false, error: 'Не удалось собрать PDF' }); }
  });
  // --- warehouse / price lookup (via the parts API, if connected)
  R.get('/parts/search', wrap(async req => {
    const p = ctx.api && ctx.api.parts; if (!p || !p.searchStock) return { ok: true, items: [], note: 'Склад не подключён' };
    const r = await p.searchStock(T(req), String(req.query.q || '')); return { ok: true, items: Array.isArray(r) ? r : (r && (r.items || r.stock || r.results || r.direct)) || [], raw: Array.isArray(r) ? undefined : r };
  }));
  R.get('/orders/:id/changes', wrap(req => { const r = mineOrder(req, +req.params.id); return r.err || { ok: true, changes: L.extra.changes(T(req), r.o.id, 500) }; }));
  // --- custom order fields and standard fields settings (owner only)
  R.get('/fields', owner, wrap(req => ({ ok: true, fields: L.extra.listFields(T(req), true), std: L.extra.stdList(T(req)), types: L.extra.FIELD_TYPES })));
  R.post('/fields', owner, wrap(req => L.extra.saveField(T(req), req.body || {})));
  R.post('/fields/order', owner, wrap(req => L.extra.reorderFields(T(req), (req.body || {}).ids)));
  R.post('/fields/std', owner, wrap(req => L.extra.saveStdConfig(T(req), req.body || {})));
  R.delete('/fields/:id', owner, wrap(req => L.extra.archiveField(T(req), +req.params.id, true)));
  R.post('/fields/:id/restore', owner, wrap(req => L.extra.archiveField(T(req), +req.params.id, false)));
  // --- VIN / body number decoding, car and client lookup (order creation)
  const vinHits = new Map(), vinLimit = (req, res, next) => { const k = T(req), now = Date.now(), a = (vinHits.get(k) || []).filter(x => now - x < 60000); if (a.length >= 40) return res.status(429).json({ ok: false, code: 'rate', error: 'Слишком много запросов расшифровки, подождите минуту' }); a.push(now); vinHits.set(k, a); next(); };
  R.get('/vin/decode', owner, vinLimit, wrap(req => api.decodeVin(T(req), req.query.vin)));
  R.get('/vehicles/lookup', owner, wrap(req => L.extra.lookup(T(req), req.query)));
  R.get('/clients/search', owner, wrap(req => ({ ok: true, clients: L.extra.searchClients(T(req), req.query.q) })));
  // --- cars and history
  R.get('/vehicles', owner, wrap(req => ({ ok: true, vehicles: L.vehicles(T(req), req.query.q) })));
  R.get('/vehicles/history', wrap(req => { if (isMaster(req)) { /* a mechanic needs car history for the job - read-only access is allowed */ } return L.vehicleHistory(T(req), req.query); }));
  // --- payroll
  R.get('/me/report', wrap(req => { const m = isMaster(req) ? meM(req) : { id: +req.query.masterId }; if (!m || !m.id) return { ok: false, code: 'no_master', error: 'Ваш вход не привязан к механику (карточка сотрудника в «Записи»)' }; return L.mechanicReport(T(req), m.id, req.query); }));
  R.get('/me/jobs', wrap(req => { const m = isMaster(req) ? meM(req) : { id: +req.query.masterId }; if (!m || !m.id) return { ok: true, orders: [] }; return { ok: true, orders: L.mechanicJobs(T(req), m.id) }; }));
  const P = express.Router(); P.use(owner);
  P.get('/schemes', wrap(req => ({ ok: true, schemes: L.listSchemes(T(req)), kinds: L.SCHEME_RU })));
  P.post('/schemes', wrap(req => L.saveScheme(T(req), req.body || {})));
  P.get('/adjustments', wrap(req => ({ ok: true, items: L.listAdj(T(req), req.query) })));
  P.post('/adjustments', wrap(req => L.addAdj(T(req), req.body || {})));
  P.delete('/adjustments/:id', wrap(req => L.deleteAdj(T(req), +req.params.id)));
  P.get('/preview', wrap(req => { const r = L.payrollPreview(T(req), req.query.from, req.query.to); if (r.ok) r.lines = r.lines.map(l => { const { items, adjIds, ...x } = l; return Object.assign(x, { itemsN: items.length }); }); return r; }));
  P.get('/statements', wrap(req => ({ ok: true, statements: L.listStatements(T(req)) })));
  P.post('/statements', wrap(req => L.createStatement(T(req), req.body || {})));
  P.get('/statements/:id', wrap(req => { const s = L.getStatement(T(req), +req.params.id); return s ? { ok: true, statement: s } : null; }));
  P.post('/statements/:id/approve', wrap(req => L.approveStatement(T(req), +req.params.id)));
  P.delete('/statements/:id', wrap(req => L.deleteStatement(T(req), +req.params.id)));
  P.get('/statements/:id/pdf', async (req, res) => { try { const st = L.getStatement(T(req), +req.params.id); if (!st) return res.status(404).json({ ok: false }); let s = {}; try { const row = DB.prepare('SELECT data FROM sto_acc_settings WHERE tenant_id=?').get(T(req)); if (row) s = JSON.parse(row.data); } catch { } s = Object.assign({}, s, require('../core/pdfui').brandFor(DB, T(req))); const buf = await pdf.statementPdf(st, s); res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent('Vedomost-' + st.number + '.pdf')}` }).send(buf); } catch (e) { console.error('[sto/wo pdf]', e); res.status(500).json({ ok: false }); } });
  P.get('/payouts', wrap(req => ({ ok: true, payouts: L.listPayouts(T(req), req.query) })));
  P.post('/payouts', wrap(req => L.addPayout(T(req), req.body || {})));
  P.delete('/payouts/:id', wrap(req => L.deletePayout(T(req), +req.params.id)));
  R.use('/payroll', P);
  app.use(A, R);

  // --- public approval by link (no login; random token, valid for 72 hours)
  const hits = new Map();
  const limit = (req, res, next) => { const k = req.ip, now = Date.now(), a = (hits.get(k) || []).filter(x => now - x < 60000); if (a.length >= 40) return res.status(429).json({ ok: false, error: 'Слишком много запросов' }); a.push(now); hits.set(k, a); next(); };
  app.get(base + '/api/wo-public/a/:token', limit, wrap(req => { const v = L.approvalView(req.params.token); if (!v) return null; delete v.tenantId; return Object.assign({ ok: true }, v, { shop: shopName(v) }); }));
  app.post(base + '/api/wo-public/a/:token', limit, express.json({ limit: '600kb' }), wrap(req => L.approvalDecide(req.params.token, req.body || {}, req.ip)));
  const shopName = v => { try { const row = DB.prepare('SELECT t.name FROM sto_wo_orders o LEFT JOIN sto_core_tenants t ON t.id=o.tenant_id WHERE o.id=?').get(v.order.id); return row && row.name || 'Автосервис'; } catch { return 'Автосервис'; } };
  const ASSETS = path.join(__dirname, 'public');
  app.use(base + '/wo/assets', express.static(ASSETS, { maxAge: 0, etag: true }));
  app.get(base + '/wo/a/:token', limit, (req, res) => { noidx(res); let br = null; try { const v = L.approvalView(req.params.token); if (v) br = PB.brandOf(DB, v.tenantId); } catch { } res.type('html').send(approvalPage(base, req.params.token, br)); });
  // --- cabinet
  const ver = () => { try { return fs.statSync(path.join(ASSETS, 'app.js')).mtimeMs | 0; } catch { return 1; } };
  const body = `<div id="wo" data-base="${base}"><div class="wo-boot"><div class="wo-spin"></div>Загрузка…</div></div><script src="${base}/wo/assets/app.js?v=${ver()}"></script>`;
  const cabinet = (req, res) => {
    noidx(res); const head = `<link rel="stylesheet" href="${base}/wo/assets/wo.css?v=${ver()}">`;
    const dsHead = '<link rel="stylesheet" href="/sto/design/tokens.css"><link rel="stylesheet" href="/sto/design/components.css">';
    if (ctx.shell) return res.type('html').send(ctx.shell(req, { title: 'Заказ-наряды', active: 'wo', body, head }));
    res.type('html').send(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><title>Заказ-наряды</title>${dsHead}${head}</head><body class="wo-solo">${body}</body></html>`);
  };
  app.get(base + '/wo', requireSto, cabinet); app.get(base + '/wo/', requireSto, cabinet);
}

function approvalPage(base, token, br) {
  const b = br || { name: 'Автосервис', color: '#1f4e8c', color2: '#18b0f5', logo: '', on: '#ffffff' };
  const pub = { base, name: b.name, logo: b.logo, initials: PB.initials(b.name), ic: PB.ICONS };
  return `<!doctype html><html lang="ru" translate="no"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="${esc(b.color)}"><title>Согласование работ · ${esc(b.name)}</title><link rel="icon" href="/mark.png">
<link rel="stylesheet" href="${base}/wo/assets/approve.css?v=${pubVer('approve.css')}"></head><body class="pubw" style="${PB.vars(b)}"><div class="pub" id="pub" data-api="${base}/api/wo-public/a/${esc(token)}"><div class="pboot"><div class="spn"></div>Загрузка…</div></div><script>window.__PUB=${JSON.stringify(pub).replace(/</g, '\\u003c')}</script><script src="${base}/wo/assets/approve.js?v=${pubVer('approve.js')}"></script></body></html>`;
}

module.exports = { name: 'wo', mount, api };
