// ALPARTA STO - "Simple accounting" module (sto/acc). Contract: { name, mount(app, ctx), api }
'use strict';
const express = require('express');
const path = require('path');
const { migrate } = require('./schema');
const makeService = require('./service');
const pdf = require('./pdf');
const xl = require('./xlsx');
const ui = require('./ui');
const seed = require('./seed');
const { today } = require('./util');

let SVC = null, CTX = null;
function svc() { if (!SVC) throw new Error('acc: модуль ещё не смонтирован'); return SVC; }

// Bridges to neighbouring modules (if present in ctx; otherwise stubs inside service.js)
function bridges(ctx) {
  return {
    parts: () => (ctx.modules && ctx.modules.parts && ctx.modules.parts.api) || (ctx.api && ctx.api.parts) || null,   // TODO: confirm with core how ctx exposes neighbour APIs
    crm: () => { const a = (ctx.modules && ctx.modules.crm && ctx.modules.crm.api) || (ctx.api && ctx.api.crm) || null; return a && a.getBooking ? a : null; }   // TODO: crm.api.getBooking(t,id) is not in the SPEC - ask CRM; for now the form passes client/works
  };
}

function mount(app, ctx) {
  CTX = ctx; ui.setCtx(ctx); migrate(ctx.db);
  SVC = makeService(ctx.db, bridges(ctx));
  try { const m = SVC.migrateAll(); const n = Object.values(m).reduce((x, r) => x + r.ops + r.acts + r.supplies, 0); if (n) console.log('[acc] проводки: проведено документов при миграции:', n, JSON.stringify(m)); for (const r of Object.values(m)) if (r.errors.length) console.error('[acc] миграция, ошибки:', r.errors.join('; ')); } catch (e) { console.error('[acc] миграция проводок:', e.message); }
  const base = ctx.base || '/sto';
  const s = SVC;
  const brandOf = q => require('../core/pdfui').brandFor(ctx.db, T(q));
  const money = (req, res, next) => { const r = req.sto && req.sto.role; if (r === 'master') return res.status(403).json({ error: 'Бухгалтерия доступна владельцу и администратору СТО' }); next(); };
  const T = req => req.sto.tenantId;
  const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) { if (!res.headersSent) res.status(e.status || 400).json({ error: e.message || String(e) }); } };
  const send = (res, buf, type, name) => { res.set({ 'Content-Type': type, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(name)}`, 'Cache-Control': 'no-store' }); res.send(buf); };
  const XL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  // module static files (illustrations) - no auth
  app.use(base + '/acc/assets', express.static(path.join(__dirname, 'assets'), { maxAge: '7d' }));

  // ---------- pages
  app.get(base + '/acc', ctx.requireSto, (req, res) => {
    if (req.sto.role === 'master') return ctx.gate(req, res, { title: 'Бухгалтерия — для владельца и администратора', text: 'Мастерам деньги и акты не показываются. Если нужен доступ, попросите владельца СТО.', img: 'empty-requests', actions: [{ href: base + '/app/', t: 'На главную' }], status: 403 });
    const p = ui.parts({ base, tenantId: T(req), role: req.sto.role });
    res.type('html').send(ctx.shell(req, { title: 'Бухгалтерия', active: 'acc', body: p.body, head: p.head }));
  });
  app.get('/admin' + base + '/acc', ctx.requireAdmin, (req, res) => {
    const rows = ctx.db.prepare("SELECT tenant_id t, count(*) n, max(date) last FROM sto_acc_ops GROUP BY tenant_id").all().map(r => ({ ...r, balance: s.balance(r.t).total, acts: ctx.db.prepare('SELECT count(*) n FROM sto_acc_acts WHERE tenant_id=?').get(r.t).n, name: s.getSettings(r.t).name }));
    res.send(ui.admin({ base, rows }));
  });
  app.post('/admin' + base + '/acc/seed-demo', ctx.requireAdmin, express.urlencoded({ extended: false }), wrap(async (req, res) => {
    const t = Number(req.body.tenant) || 1; seed.run(s, t); res.redirect('/admin' + base + '/acc');
  }));

  // ---------- JSON API
  const r = express.Router(); r.use(express.json({ limit: '1mb' }));
  r.use(ctx.requireSto, money);
  r.get('/state', wrap((q, res) => { s.ensureDefaults(T(q)); res.json({ settings: s.getSettings(T(q)), accounts: s.accounts(T(q)), categories: s.categories(T(q)), counterparties: s.counterparties(T(q)), balance: s.balance(T(q)), role: q.sto.role, standalone: !bridges(ctx).parts() }); }));
  r.post('/settings', wrap((q, res) => res.json(s.saveSettings(T(q), q.body || {}))));
  r.post('/accounts', wrap((q, res) => res.json(s.addAccount(T(q), q.body || {}))));
  r.post('/accounts/:id/opening', wrap((q, res) => { s.setOpening(T(q), +q.params.id, q.body.opening); res.json({ ok: true }); }));
  r.post('/categories', wrap((q, res) => res.json(s.addCategory(T(q), q.body || {}))));
  r.get('/counterparties', wrap((q, res) => res.json(s.counterparties(T(q)))));
  r.post('/counterparties', wrap((q, res) => res.json(s.saveCp(T(q), q.body || {}))));
  // money
  r.get('/ops', wrap((q, res) => res.json({ ops: s.listOps(T(q), q.query), balance: s.balance(T(q)) })));
  r.post('/ops', wrap((q, res) => res.json(s.addOperation(T(q), { ...q.body, source: 'ui' }))));
  r.delete('/ops/:id', wrap((q, res) => res.json({ deleted: s.deleteOp(T(q), +q.params.id) })));
  r.get('/ops.xlsx', wrap(async (q, res) => send(res, await xl.opsXlsx(s.listOps(T(q), { ...q.query, limit: 5000 })), XL, 'operacii.xlsx')));
  // acts, invoices
  r.get('/acts', wrap((q, res) => res.json(s.listActs(T(q), q.query))));
  r.post('/acts', wrap((q, res) => res.json(s.createAct(T(q), q.body || {}))));
  r.get('/acts/:id', wrap((q, res) => { const a = s.getAct(T(q), +q.params.id); if (!a) return res.status(404).json({ error: 'Не найдено' }); res.json(a); }));
  r.delete('/acts/:id', wrap((q, res) => res.json({ deleted: s.deleteAct(T(q), +q.params.id) })));
  r.post('/acts/:id/invoice', wrap((q, res) => res.json(s.invoiceFromAct(T(q), +q.params.id))));
  r.post('/acts/:id/pay', wrap((q, res) => res.json(s.payAct(T(q), +q.params.id, q.body || {}))));
  r.get('/acts/:id/pdf', wrap(async (q, res) => { const a = s.getAct(T(q), +q.params.id); if (!a) return res.status(404).json({ error: 'Не найдено' }); send(res, await pdf.actPdf(a, Object.assign({}, s.getSettings(T(q)), brandOf(q))), 'application/pdf', (a.kind === 'invoice' ? 'Schet-' : 'Akt-') + a.number + '.pdf'); }));
  r.get('/bookings', wrap((q, res) => { const a = bridges(ctx); let list = []; try { const crm = (ctx.modules && ctx.modules.crm && ctx.modules.crm.api) || (ctx.api && ctx.api.crm); if (crm && crm.listBookings) list = crm.listBookings(T(q), { date: q.query.date || today() }) || []; } catch {} res.json({ source: list.length ? 'crm' : 'none', bookings: list }); }));
  // goods
  r.get('/stock', wrap((q, res) => res.json(s.stock(T(q), q.query.q))));
  r.get('/supplies', wrap((q, res) => res.json(s.listSupplies(T(q), q.query))));
  r.post('/supplies', wrap((q, res) => res.json(s.createSupply(T(q), q.body || {}))));
  r.post('/supplies/:id/pay', wrap((q, res) => res.json(s.paySupply(T(q), +q.params.id, q.body || {}))));
  r.delete('/supplies/:id', wrap((q, res) => res.json({ deleted: s.deleteSupply(T(q), +q.params.id) })));
  // settlements
  r.get('/settlements', wrap((q, res) => res.json(s.settlements(T(q), q.query))));
  r.get('/settlements.xlsx', wrap(async (q, res) => send(res, await xl.settlementsXlsx(s.settlements(T(q), q.query)), XL, 'vzaimoraschety.xlsx')));
  r.get('/reconciliation/:cp/data', wrap((q, res) => res.json(s.reconciliation(T(q), +q.params.cp, q.query.from, q.query.to))));
  r.get('/reconciliation/:cp/pdf', wrap(async (q, res) => send(res, await pdf.reconPdf(s.reconciliation(T(q), +q.params.cp, q.query.from, q.query.to), Object.assign({}, s.getSettings(T(q)), brandOf(q))), 'application/pdf', 'akt-sverki.pdf')));
  r.get('/reconciliation/:cp/xlsx', wrap(async (q, res) => send(res, await xl.reconXlsx(s.reconciliation(T(q), +q.params.cp, q.query.from, q.query.to), Object.assign({}, s.getSettings(T(q)), brandOf(q))), XL, 'akt-sverki.xlsx')));
  // reports
  r.get('/reports', wrap((q, res) => res.json(s.reports(T(q), q.query.from, q.query.to))));
  r.get('/reports.xlsx', wrap(async (q, res) => send(res, await xl.reportXlsx(s.reports(T(q), q.query.from, q.query.to), s.getSettings(T(q))), XL, 'otchet.xlsx')));
  // ---------- double entry: chart of accounts, postings journal, accountant reports
  const L = () => s.L;
  r.get('/coa', wrap((q, res) => { s.ensureDefaults(T(q)); res.json({ coa: L().coa(T(q), true), categories: s.categories(T(q)) }); }));
  r.post('/coa', wrap((q, res) => res.json(L().saveCoa(T(q), q.body || {}))));
  r.post('/categories/gl', wrap((q, res) => res.json(L().setCategoryGl(T(q), q.body || {}))));
  r.post('/ops/preview', wrap((q, res) => res.json(s.previewOp(T(q), q.body || {}))));
  r.get('/entries', wrap((q, res) => { s.ensureDefaults(T(q)); res.json(L().listEntries(T(q), q.query)); }));
  r.get('/entries.xlsx', wrap(async (q, res) => send(res, await xl.entriesXlsx(L().listEntries(T(q), { ...q.query, limit: 10000 }).entries), XL, 'provodki.xlsx')));
  r.post('/entries', wrap((q, res) => res.json(L().addManual(T(q), q.body || {}))));
  r.post('/entries/:id/storno', wrap((q, res) => res.json(L().stornoEntry(T(q), +q.params.id))));
  r.get('/ledger/osv', wrap((q, res) => { s.ensureDefaults(T(q)); res.json(L().osv(T(q), q.query.from, q.query.to, { level: q.query.level })); }));
  r.get('/ledger/osv.xlsx', wrap(async (q, res) => send(res, await xl.osvXlsx(L().osv(T(q), q.query.from, q.query.to, { level: q.query.level }), s.getSettings(T(q))), XL, 'osv.xlsx')));
  r.get('/ledger/card', wrap((q, res) => res.json(L().card(T(q), q.query.code, q.query.from, q.query.to, q.query.cp))));
  r.get('/ledger/card.xlsx', wrap(async (q, res) => send(res, await xl.cardXlsx(L().card(T(q), q.query.code, q.query.from, q.query.to, q.query.cp)), XL, 'kartochka-scheta.xlsx')));
  r.get('/ledger/analysis', wrap((q, res) => res.json(L().analysis(T(q), q.query.code, q.query.from, q.query.to))));
  r.get('/ledger/analysis.xlsx', wrap(async (q, res) => send(res, await xl.analysisXlsx(L().analysis(T(q), q.query.code, q.query.from, q.query.to)), XL, 'analiz-scheta.xlsx')));
  r.get('/ledger/balance', wrap((q, res) => res.json(L().balanceSheet(T(q), q.query.date))));
  r.get('/ledger/balance.xlsx', wrap(async (q, res) => send(res, await xl.balanceXlsx(L().balanceSheet(T(q), q.query.date), s.getSettings(T(q))), XL, 'balans.xlsx')));
  r.get('/ledger/pnl', wrap((q, res) => res.json(L().pnl(T(q), q.query.from, q.query.to))));
  r.get('/ledger/pnl.xlsx', wrap(async (q, res) => send(res, await xl.pnlXlsx(L().pnl(T(q), q.query.from, q.query.to), s.getSettings(T(q))), XL, 'opu.xlsx')));
  r.get('/ledger/settle', wrap((q, res) => res.json(L().settleLedger(T(q), q.query.account, q.query.from, q.query.to))));
  r.get('/ledger/settle.xlsx', wrap(async (q, res) => send(res, await xl.settleLedgerXlsx(L().settleLedger(T(q), q.query.account, q.query.from, q.query.to)), XL, 'vzaimoraschety-' + (q.query.account === '60' ? '60' : '62') + '.xlsx')));
  r.get('/ledger/pack.xlsx', wrap(async (q, res) => { const t = T(q), f = q.query.from, to = q.query.to; send(res, await xl.packXlsx({ osv: L().osv(t, f, to, {}), entries: L().listEntries(t, { from: f, to, limit: 10000 }).entries, balance: L().balanceSheet(t, to), pnl: L().pnl(t, f, to), s60: L().settleLedger(t, '60', f, to), s62: L().settleLedger(t, '62', f, to), coa: L().coa(t, true), st: s.getSettings(t) }), XL, 'dlya-buhgaltera.xlsx'); }));
  r.get('/ledger/verify', wrap((q, res) => res.json(s.verify(T(q)))));
  // demo
  r.post('/demo', wrap((q, res) => { seed.run(s, T(q)); res.json({ ok: true }); }));
  r.delete('/demo', wrap((q, res) => { s.clearDemo(T(q)); res.json({ ok: true }); }));
  app.use(base + '/api/acc', r);
}

// ---------- api for other modules (SPEC): addOperation, balance, settlements, createAct
const api = {
  addOperation: (t, o) => svc().addOperation(t, { ...o, source: o.source || 'bot' }),
  balance: t => svc().balance(t),
  settlements: t => svc().settlements(t),
  // createAct(t,{bookingId?,client,works:[],parts:[]}) -> url PDF
  createAct: (t, b) => { const a = svc().createAct(t, b); return { id: a.id, number: a.number, total: a.total, url: '/sto/api/acc/acts/' + a.id + '/pdf' }; },
  // for the parts module: goods received from a supplier => debt to the supplier (parts keeps the stock itself)
  onPartsIncome: (t, { supplier, number, date, items, paid }) => svc().createSupply(t, { supplier, number, date, items, paid, source: 'parts' }),
  postEntry: (t, b) => svc().L.addManual(t, b),   // for parts (stocktaking): manual Dr/Cr posting
  seedDemo: t => seed.run(svc(), t),
  // --- added by the wo module (work orders): postings for wo documents, invoices, act, operation cancellation
  ledgerPost: (t, meta, lines) => svc().L.post(t, meta, lines),
  ledgerStorno: (t, docType, docId) => svc().L.storno(t, docType, docId),
  accounts: t => svc().accounts(t),
  getAct: (t, id) => svc().getAct(t, id),
  deleteOperation: (t, id) => svc().deleteOp(t, id)
};
module.exports = { name: 'acc', mount, api };
