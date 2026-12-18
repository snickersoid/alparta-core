'use strict';
// ALPARTA STO - "Goods", "Works", "Articles" (1C-style). Contract: { name, mount(app, ctx), api }.
// Pages: /sto/goods, /sto/works, /sto/acc/articles. API: /sto/api/cat/*. Stock (parts), work orders (wo) and accounting (acc) remain data sources.
const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const migrate = require('./schema');
const T_ = require('./table');
const makeGoods = require('./goods');
const makeArticles = require('./articles');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024 } });
const RECEIPTS = process.env.STO_RECEIPTS_DIR || './data/sto-receipts';
let G = null, A = null, W = null, CTX = null;
const api = {
  get goods() { return G; }, get articles() { return A; }, get works() { return W; },
  // for the bot and CRM: quick "other income/expense" by article name
  otherOp: (t, { article, type, amount, account, comment, counterparty, date }) => {
    A.init(+t); const c = CTX.db.prepare('SELECT id FROM sto_acc_categories WHERE tenant_id=? AND archived=0 AND lower(name)=lower(?) AND (?="" OR type=?)').get(+t, String(article || ''), type || '', type || '');
    if (!c) throw new Error('Нет статьи «' + article + '»'); return A.quickOp(+t, { articleId: c.id, amount, account, comment, counterparty, date });
  }
};

const sniff = b => b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b[0] === 0x89 && b[1] === 0x50 ? 'png' : b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP' ? 'webp' : b.slice(4, 8).toString() === 'ftyp' ? 'heic' : b.slice(0, 4).toString() === '%PDF' ? 'pdf' : null;
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', pdf: 'application/pdf' };
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function mount(app, ctx) {
  CTX = ctx; const DB = ctx.db, base = ctx.base || '/sto'; migrate(DB);
  const makeCore = require('../parts/lib/core'); const C = makeCore(DB, { notify: ctx.notify });
  G = makeGoods(DB, C);
  const makeLedger = require('../acc/ledger'); const L = makeLedger(DB);
  const woApi = () => (ctx.api && ctx.api.wo) || null, accApi = () => (ctx.api && ctx.api.acc) || null;
  A = makeArticles(DB, L, { addOperation: (t, o) => { const a = accApi(); if (!a) throw new Error('Бухгалтерия не подключена'); return a.addOperation(t, o); } });
  // the works reference lives in wo (wo/works.js); take it lazily - wo may connect later
  const works = () => { const w = woApi(); if (!w || !w.works) throw new Error('Модуль заказ-нарядов не подключён'); return w.works; };
  Object.defineProperty(api, 'works', { get: () => { try { return works(); } catch { return null; } } });
  // articles: initial setup of the set and chart-of-accounts accounts for existing tenants (once; safe to repeat)
  try { for (const r of DB.prepare('SELECT DISTINCT tenant_id t FROM sto_acc_categories').all()) A.init(r.t); } catch (e) { console.error('[sto/cat] статьи init', e.message); }

  const requireSto = ctx.requireSto, J = express.json({ limit: '2mb' });
  const T = req => +req.sto.tenantId, priv = req => req.sto.role !== 'master';
  const wrap = fn => async (req, res) => {
    try { const r = await fn(req, res); if (res.headersSent) return; if (r === undefined || r === null) return res.status(404).json({ ok: false, error: 'Не найдено' }); if (r.ok === false) return res.status(r.code === 'not_found' ? 404 : 400).json(r); res.json(r.ok === undefined ? { ok: true, ...r } : r); }
    catch (e) { console.error('[sto/cat]', e); res.status(e.status || 400).json({ ok: false, error: e.message || 'Ошибка' }); }
  };
  const needPriv = (req, res, next) => priv(req) ? next() : res.status(403).json({ ok: false, error: 'Доступно владельцу и администратору СТО' });
  const send = (res, buf, type, name) => { res.set({ 'Content-Type': type, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, 'Cache-Control': 'no-store' }); res.send(buf); };
  const fname = n => Buffer.from(n || '', 'latin1').toString('utf8');
  const stripBuy = (req, o) => { if (priv(req)) return o; const f = x => { if (Array.isArray(x)) return x.map(f); if (x && typeof x === 'object') { const r = {}; for (const k of Object.keys(x)) { if (k === 'buyPrice' || k === 'margin') continue; r[k] = f(x[k]); } return r; } return x; }; return f(o); };

  // ---------- pages ----------
  const ASSETS = path.join(__dirname, 'public');
  app.use(base + '/cat/assets', express.static(ASSETS, { maxAge: 0, etag: true }));
  const ver = () => { try { return Math.max(fs.statSync(path.join(ASSETS, 'app.js')).mtimeMs, fs.statSync(path.join(ASSETS, 'cat.css')).mtimeMs) | 0; } catch { return 1; } };
  const page = (mode, title, active, guard) => (req, res) => {
    if (guard && !priv(req)) return ctx.gate ? ctx.gate(req, res, { title: title + ' — для владельца и администратора', text: 'Деньги и статьи учёта мастерам не показываются.' }) : res.status(403).send('Только для владельца СТО');
    res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' });
    const body = `<div id="cat" data-mode="${mode}" data-base="${base}" data-role="${req.sto.role}" data-nobuy="${ctx.lock && ctx.lock.buyHidden(req) ? 1 : 0}"><div class="cat-boot"><div class="spin"></div>Загрузка…</div></div><script src="${base}/cat/assets/app.js?v=${ver()}"></script>`;
    const head = `<link rel="stylesheet" href="${base}/cat/assets/cat.css?v=${ver()}">`;
    res.type('html').send(ctx.shell(req, { title, active, body, head }));
  };
  app.get([base + '/goods', base + '/goods/'], requireSto, page('goods', 'Товары', 'goods'));
  app.get([base + '/works', base + '/works/'], requireSto, page('works', 'Работы', 'works'));
  app.get([base + '/acc/articles', base + '/acc/articles/'], requireSto, page('articles', 'Статьи доходов и расходов', 'articles', true));

  // ---------- API ----------
  const R = express.Router(); R.use(requireSto); R.use(J);
  // === Goods ===
  R.get('/goods/bootstrap', wrap(req => stripBuy(req, { ok: true, role: req.sto.role, groups: G.groups(T(req)), units: G.UNITS, head: G.HEAD, crossCatalog: !!process.env.KB_PARTS_URL })));
  R.get('/goods', wrap(req => stripBuy(req, G.list(T(req), req.query))));
  R.get('/goods.csv', wrap(req => { send(res_(req), Buffer.from(T_.toCsv(G.HEAD, G.exportRows(T(req), priv(req)))), 'text/csv; charset=utf-8', 'tovary.csv'); }));
  R.get('/goods.xlsx', wrap(async req => { send(res_(req), await T_.toXlsx('Товары', G.HEAD, G.exportRows(T(req), priv(req)), [16, 14, 40, 20, 8, 12, 12, 10, 12, 10, 36]), XLSX, 'tovary.xlsx'); }));
  R.post('/goods/import', needPriv, upload.single('file'), wrap(async req => { if (!req.file) throw new Error('Файл не получен'); const rows = await T_.readTable(req.file.buffer, fname(req.file.originalname)); return G.importRows(T(req), rows, { dry: req.body.dry === '1', userId: req.sto.userId }); }));
  R.post('/goods/bulk-group', needPriv, wrap(req => G.bulkGroup(T(req), (req.body || {}).ids, (req.body || {}).group)));
  R.post('/goods-groups', needPriv, wrap(req => G.addGroup(T(req), (req.body || {}).name)));
  R.post('/goods-groups/rename', needPriv, wrap(req => G.renameGroup(T(req), (req.body || {}).from, (req.body || {}).to)));
  R.post('/goods-groups/delete', needPriv, wrap(req => G.deleteGroup(T(req), (req.body || {}).name)));
  R.delete('/goods/crosses/:cid', needPriv, wrap(req => G.removeCross(T(req), +req.params.cid)));
  R.get('/goods/:id', wrap(req => stripBuy(req, G.get(T(req), +req.params.id))));
  R.post('/goods', needPriv, wrap(req => G.save(T(req), req.body || {}, req.sto.userId)));
  R.delete('/goods/:id', needPriv, wrap(req => G.archive(T(req), +req.params.id)));
  R.post('/goods/:id/restore', needPriv, wrap(req => G.restore(T(req), +req.params.id)));
  R.post('/goods/:id/crosses', needPriv, wrap(req => G.addCross(T(req), +req.params.id, req.body || {})));
  R.get('/goods/:id/catalog-crosses', wrap(async req => {
    const it = DB.prepare('SELECT article,brand FROM sto_parts_items WHERE id=? AND tenant_id=?').get(+req.params.id, T(req)); if (!it) return { ok: false, code: 'not_found', error: 'Товар не найден' };
    const p = ctx.api && ctx.api.parts; if (!p || !p.searchCatalog) return { ok: true, analogs: [], note: 'Каталог не подключён' };
    try { const r = await p.searchCatalog(it.article, { brand: it.brand, analogsLimit: 40, applLimit: 1 }); return { ok: true, analogs: (r.analogs || []).slice(0, 40), error: r.error }; } catch (e) { return { ok: true, analogs: [], note: 'Каталог ALPARTA сейчас недоступен: ' + e.message }; }
  }));
  // === Works ===
  R.get('/works/bootstrap', wrap(req => { const w = works(), t = T(req); return { ok: true, role: req.sto.role, groups: w.groups(t), classes: woApi().catalog(t).classes, head: w.HEAD, masters: w.mastersInfo(t).masters, strict: w.strict(t), rates: woApi().catalog(t).rates }; }));
  R.get('/works/masters', wrap(req => works().mastersInfo(T(req))));
  R.post('/works/skills', needPriv, wrap(req => works().setSkills(T(req), +(req.body || {}).masterId, (req.body || {}).groups)));
  R.post('/works/strict', needPriv, wrap(req => works().setStrict(T(req), !!(req.body || {}).on)));
  R.get('/works.csv', wrap(req => { send(res_(req), Buffer.from(T_.toCsv(works().HEAD, works().exportRows(T(req)))), 'text/csv; charset=utf-8', 'raboty.csv'); }));
  R.get('/works.xlsx', wrap(async req => { send(res_(req), await T_.toXlsx('Работы', works().HEAD, works().exportRows(T(req)), [24, 44, 12, 14, 20, 30, 30]), XLSX, 'raboty.xlsx'); }));
  R.post('/works/import', needPriv, upload.single('file'), wrap(async req => { if (!req.file) throw new Error('Файл не получен'); const rows = await T_.readTable(req.file.buffer, fname(req.file.originalname)); return works().importRows(T(req), rows, { dry: req.body.dry === '1' }); }));
  R.post('/works/move', needPriv, wrap(req => works().move(T(req), (req.body || {}).ids, (req.body || {}).group)));
  R.post('/works-groups', needPriv, wrap(req => works().addGroup(T(req), (req.body || {}).name)));
  R.post('/works-groups/rename', needPriv, wrap(req => works().renameGroup(T(req), (req.body || {}).from, (req.body || {}).to)));
  R.post('/works-groups/delete', needPriv, wrap(req => works().deleteGroup(T(req), (req.body || {}).name)));
  R.delete('/works/overrides/:oid', needPriv, wrap(req => works().deleteOverride(T(req), +req.params.oid)));
  R.get('/works', wrap(req => works().list(T(req), req.query)));
  R.get('/works/:id', wrap(req => works().get(T(req), +req.params.id)));
  R.post('/works', needPriv, wrap(req => works().save(T(req), req.body || {})));
  R.delete('/works/:id', needPriv, wrap(req => works().remove(T(req), +req.params.id)));
  R.post('/works/:id/restore', needPriv, wrap(req => works().restore(T(req), +req.params.id)));
  R.post('/works/:id/overrides', needPriv, wrap(req => works().saveOverride(T(req), +req.params.id, req.body || {})));
  // === Income and expense articles (owner/admin only) ===
  const M = express.Router(); M.use(needPriv);
  M.get('/bootstrap', wrap(req => { const t = T(req), a = accApi(); A.init(t); return { ok: true, accounts: a ? a.accounts(t).filter(x => !x.archived) : [], counterparties: DB.prepare('SELECT id,name,kind FROM sto_acc_counterparties WHERE tenant_id=? ORDER BY name COLLATE NOCASE').all(t), gl: { income: A.glOptions(t, 'income'), expense: A.glOptions(t, 'expense') }, head: A.HEAD }; }));
  M.get('/', wrap(req => A.list(T(req), req.query)));
  M.get('/export.csv', wrap(req => { send(res_(req), Buffer.from(T_.toCsv(A.HEAD, A.exportRows(T(req)))), 'text/csv; charset=utf-8', 'stati.csv'); }));
  M.get('/export.xlsx', wrap(async req => { send(res_(req), await T_.toXlsx('Статьи', A.HEAD, A.exportRows(T(req)), [40, 18, 14, 60]), XLSX, 'stati.xlsx'); }));
  M.post('/import', upload.single('file'), wrap(async req => {
    let rows;
    if (req.file) rows = await T_.readTable(req.file.buffer, fname(req.file.originalname));
    else rows = String((req.body || {}).text || '').split(/\r?\n/).map(l => l.split(/[;\t]/).map(x => x.trim())).filter(r => r.some(Boolean));
    return A.importRows(T(req), rows, { dry: req.body.dry === '1' });
  }));
  M.post('/defaults', wrap(req => A.restoreDefaults(T(req))));
  M.post('/reorder', wrap(req => A.reorder(T(req), (req.body || {}).ids)));
  M.get('/report', wrap(req => A.report(T(req), req.query.from, req.query.to)));
  M.get('/report.xlsx', wrap(async req => {
    const r = A.report(T(req), req.query.from, req.query.to), rows = [];
    for (const [title, grp] of [['Доходы', r.income], ['Расходы', r.expense]]) { rows.push([title, '', '', '']); grp.rows.forEach(x => rows.push([x.name, x.gl, x.n, x.sum])); rows.push(['Итого ' + title.toLowerCase(), '', '', grp.total]); }
    rows.push(['ПРИБЫЛЬ (доходы − расходы)', '', '', r.profit]); (r.groups || []).forEach(g => rows.push([g.name + ' (' + g.note + ')', '', '', g.sum])); rows.push(['Налогообложение: ' + r.taxModeName + '. ' + r.taxHint, '', '', '']); rows.push(['Движение денег вне прибыли (закупки, взносы, авансы)', '', '', '']); r.other.rows.forEach(x => rows.push([x.name + (x.type === 'income' ? ' (приход)' : ' (расход)'), x.gl, x.n, x.sum]));
    send(res_(req), await T_.toXlsx('Отчёт по статьям', ['Статья', 'Счёт', 'Операций', 'Сумма, ₽'], rows, [48, 10, 12, 16]), XLSX, `otchet-po-statyam-${r.from}_${r.to}.xlsx`);
  }));
  M.get('/ops', wrap(req => A.ops(T(req), req.query)));
  M.get('/receipt/:opId', async (req, res) => {
    try { const f = A.receiptOf(T(req), +req.params.opId); if (!f || /[\\/]/.test(f)) return res.status(404).end(); const file = path.join(RECEIPTS, String(T(req)), f); if (!fs.existsSync(file)) return res.status(404).end(); res.set({ 'Content-Type': MIME[path.extname(f).slice(1)] || 'application/octet-stream', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' }); fs.createReadStream(file).pipe(res); } catch { res.status(404).end(); }
  });
  M.post('/op', upload.single('photo'), wrap(async req => {
    let rec = null;
    if (req.file) {
      const ext = sniff(req.file.buffer); if (!ext) throw new Error('Фото чека: поддерживаются JPG, PNG, WEBP, HEIC, PDF');
      rec = { ext, buf: req.file.buffer };
    }
    const b = req.body || {}; const r = await A.quickOp(T(req), { articleId: b.articleId, amount: b.amount, account: b.accountId ? +b.accountId : b.account, date: b.date, counterparty: b.counterparty, comment: b.comment });
    if (r.ok && rec) {
      const dir = path.join(RECEIPTS, String(T(req))); fs.mkdirSync(dir, { recursive: true });
      const name = r.op.id + '-' + require('crypto').randomBytes(6).toString('hex') + '.' + rec.ext; fs.writeFileSync(path.join(dir, name), rec.buf);
      DB.prepare('UPDATE sto_acc_ops SET receipt=? WHERE id=?').run(name, r.op.id);
    }
    return r;
  }));
  M.post('/', wrap(req => A.save(T(req), req.body || {})));
  M.delete('/:id', wrap(req => A.remove(T(req), +req.params.id)));
  M.post('/:id/restore', wrap(req => A.restore(T(req), +req.params.id)));
  R.use('/articles', M);
  // res is available via closure of the current request: helper for downloads (wrap does not pass res to send)
  function res_(req) { return req.res; }
  app.use(base + '/api/cat', R);
}

module.exports = { name: 'cat', mount, api };
