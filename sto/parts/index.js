// ALPARTA STO "Parts" module: STO warehouse, search (own stock + catalog crosses/applicability), suppliers, orders.
// SPEC contract: module.exports = { name, mount(app, ctx), api }.
const express = require('express');
const path = require('path');
const multer = require('multer');
const migrate = require('./schema');
const makeCore = require('./lib/core');
const seed = require('./seed');
const { esc } = require('./lib/util');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024 } });
let CORE = null, DB = null, V2 = null;
const need = () => { if (!CORE) throw new Error('модуль parts ещё не подключён (mount)'); return CORE; };

// api for other modules (bot, CRM, accounting): all functions take tenantId as the first argument
const api = {
  searchStock: (t, q) => need().searchStock(t, q),
  addIncome: (t, o) => Promise.resolve(need().addIncome(t, o)),
  searchCatalog: (q, o) => need().catalog.searchCatalog(q, o),
  createSupplierOrder: (t, o) => need().createSupplierOrder(t, o),
  writeOff: (t, o) => Promise.resolve(need().writeOff(t, o)),
  supplierSearch: (t, q, o) => need().supplierSearch(t, q, o),
  listOrders: (t, o) => Promise.resolve(need().listOrders(t, o)),
  stats: t => Promise.resolve(need().stats(t)),
  seedDemo: (t, o) => seed(DB, need(), t, o),
  // v2 (09.12): price comparison, reservations, work orders, stocktaking, auto-order
  pricing: (t, q, o) => V2.pricing(t, q, o), reserve: (t, itemId, woId, qty) => V2.reserve(t, itemId, woId, qty),
  addToWorkOrder: (t, woId, line, o) => V2.addLine(t, woId, line, o), workOrderParts: (t, woId) => V2.woState(t, woId),
  removeWorkOrderLine: (t, lineId) => V2.removeLine(t, +lineId), orderForWorkOrder: (t, woId, o) => V2.orderForWo(t, woId, o), closeWorkOrder: (t, woId, b, o) => V2.closeWo(t, woId, b, o),
  sellPriceFor: (t, buy) => V2.sellPrice(buy, V2.settings(t)), findItemByArticle: (t, article, brand) => { const n = require('./lib/util').norm(article); return DB.prepare('SELECT * FROM sto_parts_items WHERE tenant_id=? AND archived=0 AND article_norm=? ORDER BY (brand=?) DESC, qty DESC LIMIT 1').get(+t, n, brand || '') || null; },
  lowItems: t => V2.lowItems(t), autoPlan: t => V2.autoPlan(t), autoOrder: (t, o) => V2.autoCreate(t, o), summary: t => V2.summary(t), seedDemoV2: t => require('./v2/seed')(DB, need(), V2, t), seedDemoWh: t => require('./v2/whseed')(DB, need(), V2, t), warehouses: { list: t => need().W.whList(t), main: t => need().W.mainWh(t), stocksOf: (t, id) => need().W.stocksOf(t, id), transfer: (t, o) => need().W.transfer(t, o) },
};

let CTX = null;
const ASSET = '/sto/parts/static/app.css?v=7';
const SCRIPTS = '<script src="/sto/parts/static/v2.js?v=4"></script><script src="/sto/parts/static/wh.js?v=1"></script><script src="/sto/parts/static/pick.js?v=4"></script><script src="/sto/parts/static/app.js?v=8"></script>';
const MODAL = '<div class="modal-bg" id="modal"><div class="modal wide"><button class="x" type="button" aria-label="Закрыть"><svg class="i"><use href="#i-x"/></svg></button><div class="in"></div></div></div>';
const TAB_ORDER = ['stock', 'pick', 'markup', 'wo', 'search', 'income', 'transfers', 'orders', 'auto', 'inventory', 'warehouses', 'suppliers'];
const TAB_NAMES = { pick: 'Подбор запчастей', stock: 'Остатки', search: 'Поиск по складу и каталогу', cells: 'Ячейки', warehouses: 'Склады и места', transfers: 'Перемещения', inventory: 'Инвентаризация', wo: 'Резервы под наряды', income: 'Приходы', orders: 'Заказы поставщикам', auto: 'Автозаказ', markup: 'Наценки и настройки', suppliers: 'Поставщики' };
const TITLES = { stock: 'Склад', pick: 'Подбор запчастей', income: 'Приходы', orders: 'Заказы поставщикам', auto: 'Автозаказ', markup: 'Наценки и настройки', suppliers: 'Поставщики', search: 'Поиск по складу', cells: 'Ячейки склада', warehouses: 'Склады и места хранения', transfers: 'Перемещения между складами', inventory: 'Инвентаризация', wo: 'Резервы под наряды' };
const tabsNav = (tabs, tab, pages, tq) => `<nav class="tabs sub">${tabs.map(k => `<a href="${pages}${k === 'stock' ? '' : k}${tq || ''}" data-t="${k}" class="${k === tab ? 'on' : ''}">${TAB_NAMES[k]}</a>`).join('')}</nav>`;

// ALPARTA admin (/admin/sto/parts, no req.sto): the previous wrapper, but built on the STO design-system tokens and components
function shell({ title, tab, tenantName, role, demo, apiBase, pages, tq, admin, adminTenants }) {
  const cfg = { api: apiBase, pages, tab, role, tq: tq || '', statuses: need().ORDER_STATUSES, cab: 0 };
  const head = CTX ? CTX.DS_HEAD() : '<link rel="stylesheet" href="/sto/design/tokens.css"><link rel="stylesheet" href="/sto/design/components.css">';
  const sprite = CTX ? CTX.ICONS.sprite() : '', theme = CTX ? CTX.THEME_JS : '', ui = CTX ? CTX.UI_JS : '';
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><title>${esc(title)} — ALPARTA СТО</title>
<meta name="theme-color" content="#0a5bd8"><link rel="icon" href="/mark.png">${theme}${head}<link rel="stylesheet" href="${ASSET}"></head><body>${sprite}
<header class="top"><a class="logo" href="/admin/sto"><img class="m" src="/mark.png" alt=""><img class="w" src="/word-sm.png" alt="ALPARTA"></a><div class="tn">${esc(tenantName)}${demo ? '<span class="demo-badge">демо-данные</span>' : ''}<small>${admin ? 'Админка · запчасти' : 'Запчасти и склад'}</small></div><div class="sp"></div></header>
<main class="main" style="margin:0 auto">${adminTenants ? `<div class="chips">${adminTenants}</div>` : ''}<div id="ph"></div>${tabsNav(TAB_ORDER, tab, pages, tq)}<div class="pv" id="view"></div></main>${MODAL}
<script>window.STO=${JSON.stringify(cfg).replace(/</g, '\\u003c')}</script>${SCRIPTS}${ui}</body></html>`;
}

// STO cabinet (09.12): ctx.shell from core - one header, one left menu, bottom menu; section sub-tabs use .tabs
const GROUPS = { pick: ['pick'], stock: ['stock', 'search', 'warehouses', 'transfers', 'inventory', 'wo'], income: ['income'], orders: ['orders'], auto: ['auto'], markup: ['markup'], suppliers: ['suppliers'] };
const ACTIVE = { pick: 'pick', stock: 'stock', search: 'stock', cells: 'stock', warehouses: 'stock', transfers: 'stock', inventory: 'stock', wo: 'stock', income: 'income', orders: 'orders', auto: 'auto', markup: 'markup', suppliers: 'suppliers' };
function cabPage(req, { tab, pages, apiBase, demo }) {
  const g = GROUPS[tab] ? tab : (Object.keys(GROUPS).find(k => GROUPS[k].includes(tab)) || 'stock');
  const cfg = { api: apiBase, pages, tab, role: req.sto.role, tq: '', statuses: need().ORDER_STATUSES, cab: 1, nobuy: CTX.lock && CTX.lock.buyHidden(req) ? 1 : 0 };
  const body = `<div id="ph"></div>${GROUPS[g].length > 1 ? tabsNav(GROUPS[g], tab, pages) : ''}<div class="pv" id="view"></div>${MODAL}
<script>window.STO=${JSON.stringify(cfg).replace(/</g, '\\u003c')}</script>${SCRIPTS}`;
  return CTX.shell(req, { title: TITLES[tab] || 'Склад', active: ACTIVE[tab] || 'stock', body, head: `<link rel="stylesheet" href="${ASSET}">` });
}

function mount(app, ctx) {
  CTX = ctx; DB = ctx.db; migrate(DB); require('./v2/schema')(DB);
  CORE = makeCore(DB, { notify: ctx.notify });
  const C = CORE, base = ctx.base || '/sto';
  const requireSto = ctx.requireSto, requireAdmin = ctx.requireAdmin;
  const json = express.json({ limit: '6mb' });
  app.use(base + '/parts/static', express.static(path.join(__dirname, 'static'), { maxAge: '5m' }));

  // ---- STO cabinet pages ----
  const tabs = ['search', 'income', 'suppliers', 'orders', 'pricing', 'pick', 'markup', 'wo', 'auto', 'inventory', 'cells', 'warehouses', 'transfers'];
  const tenantName = async (t) => { try { const x = ctx.getTenant ? await ctx.getTenant(t) : null; return (x && (x.name || x.title)) || 'Ваше СТО'; } catch { return 'Ваше СТО'; } };
  const hasDemo = t => !!DB.prepare('SELECT 1 FROM sto_parts_items WHERE tenant_id=? AND demo=1 LIMIT 1').get(t);
  app.get([base + '/parts', base + '/parts/:tab'], requireSto, async (req, res, next) => {
    const tab = req.params.tab || 'stock'; if (tab !== 'stock' && !tabs.includes(tab)) return next();
    const t = req.sto.tenantId;
    if (tab === 'pricing') return res.redirect(base + '/parts/pick');
    if (tab === 'cells') return res.redirect(base + '/parts/warehouses');
    if ((tab === 'markup' || tab === 'auto') && req.sto.role === 'master') return res.redirect(base + '/parts/');
    if (ctx.shell && req.sto.tenant) return res.send(cabPage(req, { tab, pages: base + '/parts/', apiBase: base + '/api/parts', demo: hasDemo(t) }));
    res.send(shell({ title: 'Запчасти', tab, tenantName: await tenantName(t), role: req.sto.role, demo: hasDemo(t), apiBase: base + '/api/parts', pages: base + '/parts/' }));
  });

  // ---- admin: /admin/sto/parts ----
  app.get([ '/admin/sto/parts', '/admin/sto/parts/:tab'], requireAdmin, async (req, res, next) => {
    const tab = req.params.tab || 'stock'; if (tab !== 'stock' && !tabs.includes(tab)) return next();
    const list = DB.prepare('SELECT tenant_id t, COUNT(*) n FROM sto_parts_items GROUP BY tenant_id').all();
    let t = Number(req.query.tenant || (list[0] && list[0].t) || 1);
    const tn = await tenantName(t);
    const sw = (list.length ? list : [{ t, n: 0 }]).map(x => `<a class="chip${x.t === t ? ' on' : ''}" style="text-decoration:none" href="/admin/sto/parts?tenant=${x.t}">СТО #${x.t} · ${x.n}</a>`).join('') + `<form method="post" action="/sto/api/parts/admin/seed?tenant=${t}" style="display:inline" onsubmit="return confirm('Залить демо-склад в СТО #${t}? Существующие демо-данные этого кабинета будут заменены.')"><button class="chip" type="submit">+ демо-склад</button></form>`;
    res.send(shell({ title: 'Запчасти (админка)', tab, tenantName: tn, role: 'admin', demo: hasDemo(t), apiBase: base + '/api/parts', pages: '/admin/sto/parts/', tq: '?tenant=' + t, admin: true, adminTenants: sw }));
  });

  // ---- JSON API ----
  const R = express.Router();
  // tenant: from req.sto (cabinet) or ?tenant= for ALPARTA admins
  const asSto = (req, res, next) => {
    const run = () => { if (!req.sto) return res.status(403).json({ ok: false, error: 'нет доступа' }); req.T = req.sto.tenantId; req.U = req.sto.userId; req.priv = req.sto.role !== 'master'; next(); };
    if (req.query.tenant && requireAdmin) return requireAdmin(req, res, () => { req.sto = { tenantId: Number(req.query.tenant), userId: 0, role: 'admin' }; run(); });
    return requireSto(req, res, run);
  };
  const needPriv = (req, res, next) => req.priv ? next() : res.status(403).json({ ok: false, error: 'только владелец и администратор' });
  const wrap = fn => async (req, res) => { try { const r = await fn(req, res); if (r !== undefined && !res.headersSent) res.json(r.ok === undefined ? { ok: true, ...r } : r); } catch (e) { if (!res.headersSent) res.status(400).json({ ok: false, error: e.message }); } };
  const hidePrices = (req, rows) => req.priv ? rows : rows.map(r => { const { buy_price, ...x } = r; return x; });
  R.use(json);
  R.post('/admin/seed', requireAdmin, async (req, res) => { try { const t = Number(req.query.tenant); await seed(DB, C, t, { force: true }); res.redirect('/admin/sto/parts?tenant=' + t); } catch (e) { res.status(400).send('Ошибка: ' + e.message); } });
  R.use(asSto);
  // audit 09.12: an employee with the "mechanic" role does not see purchasing (supplier prices, markups, supplier order totals)
  const BUYKEYS = new Set(['base_price', 'buy', 'buy_price', 'margin', 'markup_pct', 'cost']);
  const stripBuy = x => {
    if (Array.isArray(x)) return x.map(stripBuy);
    if (!x || typeof x !== 'object') return x;
    const isOrder = 'supplier_name' in x && 'status' in x && 'total' in x, isOrderItem = 'order_id' in x && 'article' in x && 'price' in x;
    const o = {}; for (const k of Object.keys(x)) { if (BUYKEYS.has(k) || (isOrder && k === 'total') || (isOrderItem && k === 'price')) continue; o[k] = k === 'request_text' && typeof x[k] === 'string' ? x[k].replace(/\s*[×x]\s*[\d\s.,]+\s*₽/g, '') : stripBuy(x[k]); }
    return o;
  };
  R.use((req, res, next) => { if (!req.sto || req.priv !== false) return next(); const j = res.json.bind(res); res.json = b => j(stripBuy(b)); next(); });
  R.get('/stats', wrap(req => C.stats(req.T)));
  R.get('/items', wrap(req => { const r = C.listItems(req.T, { q: req.query.q, category: req.query.category, low: req.query.low === '1', limit: Math.min(300, +req.query.limit || 100), offset: +req.query.offset || 0, whId: +req.query.wh || 0 }); return { ...r, rows: hidePrices(req, r.rows) }; }));
  R.get('/export.csv', async (req, res) => { const r = C.listItems(req.T, { limit: 100000 }); const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    res.set('content-type', 'text/csv; charset=utf-8').set('content-disposition', 'attachment; filename=sklad.csv');
    res.send('\uFEFF' + 'Артикул;Бренд;Наименование;Категория;Кол-во;Ячейка;Закупка;Продажа\n' + r.rows.map(i => [i.article, i.brand, i.name, i.category, i.qty, i.cell, req.priv ? i.buy_price : '', i.sell_price].map(q).join(';')).join('\n')); });
  R.get('/items/:id', wrap(req => { const i = C.getItem(req.T, +req.params.id); if (!i) throw new Error('нет такой позиции'); return { item: hidePrices(req, [i])[0], moves: C.movesOf(req.T, i.id), stocks: C.W.stocksOf(req.T, i.id) }; }));
  R.post('/items', needPriv, wrap(req => { const id = C.upsertItem(req.T, req.body, { userId: req.U }); const q = Number(req.body.qty) || 0; if (q) C.addIncome(req.T, { items: [{ ...req.body, qty: q, price: req.body.buy_price }], comment: 'Начальный остаток', userId: req.U }); return { id }; }));
  R.put('/items/:id', needPriv, wrap(req => { const i = C.getItem(req.T, +req.params.id); if (!i) throw new Error('нет такой позиции'); C.upsertItem(req.T, { ...i, ...req.body, article: i.article, brand: i.brand }); return {}; }));
  R.delete('/items/:id', needPriv, wrap(req => { if (!C.getItem(req.T, +req.params.id)) throw new Error('нет такой позиции'); DB.prepare('UPDATE sto_parts_items SET archived=1 WHERE id=? AND tenant_id=?').run(+req.params.id, req.T); return {}; }));
  R.post('/items/:id/adjust', needPriv, wrap(req => C.adjust(req.T, +req.params.id, req.body.qty, { userId: req.U, warehouseId: +req.body.warehouseId || undefined })));
  R.post('/income', needPriv, wrap(req => C.addIncome(req.T, { ...req.body, userId: req.U })));
  R.post('/writeoff', wrap(req => C.writeOff(req.T, { ...req.body, userId: req.U })));
  R.get('/moves', wrap(req => ({ rows: DB.prepare(`SELECT m.*, i.article, i.brand FROM sto_parts_moves m JOIN sto_parts_items i ON i.id=m.item_id WHERE m.tenant_id=? ${req.query.type ? 'AND m.type=?' : ''} ORDER BY m.id DESC LIMIT 60`).all(...[req.T, ...(req.query.type ? [req.query.type] : [])]).map(m => req.priv ? m : { ...m, price: null }) })));
  R.post('/import', needPriv, upload.single('file'), wrap(async req => { if (!req.file) throw new Error('файл не получен'); return C.importStock(req.T, req.file.buffer, Buffer.from(req.file.originalname, 'latin1').toString('utf8'), { mode: req.body.mode, dry: req.body.dry === '1', userId: req.U, warehouseId: +req.body.warehouseId || undefined }); }));
  R.get('/search', wrap(async req => { const r = await C.searchStock(req.T, req.query.q); return { ...r, direct: hidePrices(req, r.direct), analogs: hidePrices(req, r.analogs) }; }));
  R.get('/catalog', wrap(req => C.catalog.searchCatalog(req.query.q)));
  R.get('/suppliers', wrap(req => ({ rows: C.listSuppliers(req.T) })));
  R.post('/suppliers', needPriv, wrap(req => ({ id: C.saveSupplier(req.T, req.body) })));
  R.put('/suppliers/:id', needPriv, wrap(req => ({ id: C.saveSupplier(req.T, req.body, +req.params.id) })));
  R.delete('/suppliers/:id', needPriv, wrap(req => C.deleteSupplier(req.T, +req.params.id) || {}));
  R.post('/suppliers/:id/test', needPriv, wrap(req => C.testSupplier(req.T, +req.params.id)));
  R.post('/suppliers/:id/prices', needPriv, upload.single('file'), wrap(async req => { if (!req.file) throw new Error('файл не получен'); return C.importPrices(req.T, +req.params.id, req.file.buffer, Buffer.from(req.file.originalname, 'latin1').toString('utf8')); }));
  R.get('/supplier-search', wrap(req => C.supplierSearch(req.T, req.query.q)));
  R.get('/orders', wrap(req => ({ rows: C.listOrders(req.T, { status: req.query.status, client: req.query.client, bookingId: req.query.booking }) })));
  R.post('/orders', wrap(req => C.createSupplierOrder(req.T, { ...req.body, userId: req.U })));
  R.get('/orders/:id', wrap(req => { const r = C.getOrder(req.T, +req.params.id); if (!r.order) throw new Error('заказ не найден'); return r; }));
  R.post('/orders/:id/send', wrap(req => C.sendOrder(req.T, +req.params.id, { userId: req.U })));
  R.post('/orders/:id/status', wrap(req => C.setOrderStatus(req.T, +req.params.id, req.body.status, { comment: req.body.comment, userId: req.U })));
  R.post('/orders/:id/receive', wrap(req => C.receiveOrder(req.T, +req.params.id, { userId: req.U })));
  R.post('/orders/:id/comment', wrap(req => C.addOrderComment(req.T, +req.params.id, req.body.text, req.U)));
  V2 = require('./v2/routes')(R, { C, DB, wrap, needPriv, hidePrices, ctx });
  app.use(base + '/api/parts', R);
}

module.exports = { name: 'parts', mount, api };
