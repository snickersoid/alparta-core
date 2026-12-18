// parts v2: routes /sto/api/parts/v2/* (mounted in index.js after asSto)
const makeV2 = require('./core');
const seedV2 = require('./seed');
module.exports = function routes(R, { C, DB, wrap, needPriv, hidePrices, ctx }) {
  try { const n = C.W.migrateAll(); if (n) console.log('[sto-parts] склады: выровнено позиций по складам:', n); } catch (e) { console.error('[sto-parts] склады, миграция:', e.message); }
  const V = makeV2(DB, C, { notify: ctx.notify, acc: () => (ctx.api && ctx.api.acc) || (ctx.modules && ctx.modules.acc && ctx.modules.acc.api) || null });
  // receiving an order into the warehouse -> reservation for a work order
  global.__stoPartsHooks = Object.assign(global.__stoPartsHooks || {}, { afterReceive: (t, id) => V.afterReceive(t, id) });
  if (!global.__stoPartsAutoTimer) { global.__stoPartsAutoTimer = setInterval(() => V.autoTick().catch(() => { }), 6 * 3600 * 1000); global.__stoPartsAutoTimer.unref && global.__stoPartsAutoTimer.unref(); }
  const hideBuy = (req, o) => { if (req.priv && req.query.client !== '1') return o; const strip = x => { if (!x || typeof x !== 'object') return x; const { buy, buy_price, margin, ...r } = x; return r; }; if (Array.isArray(o)) return o.map(strip); return strip(o); };
  // audit 09.12: picking lines for a REAL work order of the wo module go through wo.addPart (so the work order, total and act match); previously the cart wrote only to the parts work order, and the work order total diverged from the act
  const realWo = (t, woId) => { try { const w = ctx.api && ctx.api.wo; if (!w || !w.addPart) return null; const r = DB.prepare('SELECT id,status FROM sto_wo_orders WHERE tenant_id=? AND number=?').get(t, String(woId)); return r ? { w, id: r.id, status: r.status } : null; } catch { return null; } };
  V.realWo = realWo;
  V.addLineSmart = (t, woId, b = {}, opts = {}) => {
    const real = realWo(t, woId); if (!real) return V.addLine(t, woId, b, opts);
    const { num } = require('../lib/util'); const qty = num(b.qty) || 1; if (!(qty > 0)) throw new Error('количество должно быть больше 0');
    let d;
    if (b.itemId || b.kind === 'stock') {
      const it = C.getItem(t, +b.itemId); if (!it) throw new Error('позиция не найдена на складе');
      d = { name: it.name || it.article, article: it.article, brand: it.brand || '', qty, price: b.price != null && b.price !== '' ? num(b.price) : (it.sell_price > 0 ? it.sell_price : V.sellPrice(it.buy_price, V.settings(t))), cost: it.buy_price || 0, itemId: it.id, source: 'stock' };
    } else {
      if (!b.article) throw new Error('нет артикула'); const buy = num(b.buy != null ? b.buy : b.buy_price);
      d = { name: b.name || b.article, article: String(b.article), brand: b.brand || '', qty, price: b.price != null && b.price !== '' ? num(b.price) : V.sellPrice(buy, V.settings(t)), cost: buy, source: 'order', supplier: b.supplier || b.supplierName || '', supplierId: b.supplierId || null };
    }
    if (!(d.price >= 0)) throw new Error('цена не может быть отрицательной');
    const r = real.w.addPart(t, real.id, d, { userId: opts.userId || 0, name: 'Подбор запчастей' });
    if (!r || r.ok === false) throw new Error((r && r.error) || 'не удалось добавить деталь в наряд');
    const pl = DB.prepare('SELECT l.status FROM sto_wo_parts p LEFT JOIN sto_parts_wo_lines l ON l.id=p.parts_line_id WHERE p.id=?').get(r.id);
    return { ok: true, id: r.id, status: (pl && pl.status) || (d.source === 'stock' ? 'reserved' : 'to_order'), viaWo: true };
  };
  const CT = require('./carts')(DB, C, V); V.carts = CT;
  const P = '/v2';
  const asClient = req => !req.priv || req.query.client === '1';
  // ---- picking multi-cart ----
  R.get(P + '/carts', wrap(req => ({ rows: CT.list(req.T) })));
  R.post(P + '/carts', wrap(req => CT.create(req.T, req.body, { userId: req.U })));
  R.patch(P + '/carts/:id', wrap(req => CT.update(req.T, req.params.id, req.body)));
  R.delete(P + '/carts/:id', wrap(req => CT.remove(req.T, req.params.id)));
  R.get(P + '/carts/:id/lines', wrap(req => { const r = CT.lines(req.T, req.params.id, { done: req.query.done === '1' }); return asClient(req) ? { ...r, lines: hideBuy(req, r.lines), cost: null, margin: null } : r; }));
  R.post(P + '/carts/:id/lines', wrap(req => CT.addLine(req.T, req.params.id, req.body)));
  R.patch(P + '/cart-lines/:lid', wrap(req => CT.updLine(req.T, req.params.lid, req.body)));
  R.delete(P + '/cart-lines/:lid', wrap(req => CT.delLine(req.T, req.params.lid)));
  R.post(P + '/cart-lines/move', wrap(req => CT.move(req.T, req.body.ids, req.body.to)));
  R.post(P + '/carts/:id/to-wo', wrap(req => CT.toWo(req.T, req.params.id, { woId: req.body.woId, ids: req.body.ids, mode: req.body.mode, client: req.body.client, car: req.body.car }, { userId: req.U })));
  R.post(P + '/carts/:id/order', wrap(req => CT.order(req.T, req.params.id, { woId: req.body.woId, ids: req.body.ids }, { userId: req.U })));
  R.get(P + '/summary', wrap(req => V.summary(req.T)));
  R.get(P + '/settings', wrap(req => ({ settings: V.settings(req.T) })));
  R.post(P + '/settings', needPriv, wrap(req => ({ settings: V.saveSettings(req.T, req.body) })));
  R.get(P + '/stock', wrap(req => { const r = V.stockList(req.T, { q: req.query.q, category: req.query.category, low: req.query.low === '1', limit: +req.query.limit || 100, offset: +req.query.offset || 0, whId: +req.query.wh || 0 }); return { ...r, rows: hidePrices(req, r.rows) }; }));
  R.get(P + '/vin', wrap(req => V.decodeVin(req.query.vin)));
  R.get(P + '/pricing', wrap(async req => { const r = await V.pricing(req.T, req.query.q, { vin: req.query.vin, supplierIds: req.query.suppliers ? String(req.query.suppliers).split(',').map(Number) : undefined }); return { ...r, offers: hideBuy(req, r.offers), best: { prefer: r.best.prefer, price: hideBuy(req, r.best.price), term: hideBuy(req, r.best.term), balance: hideBuy(req, r.best.balance) } }; }));
  // work orders
  R.get(P + '/wo', wrap(req => ({ rows: V.listWo(req.T, { status: req.query.status }) })));
  R.get(P + '/wo/:id', wrap(req => { const s = V.woState(req.T, req.params.id); return { ...s, lines: hideBuy(req, s.lines), cost: req.priv ? s.cost : null, margin: req.priv ? s.margin : null }; }));
  R.post(P + '/wo/:id/lines', wrap(req => V.addLineSmart(req.T, req.params.id, req.body, { userId: req.U })));
  R.delete(P + '/wo/lines/:lid', wrap(req => { const lk = DB.prepare('SELECT p.id pid, p.order_id oid FROM sto_wo_parts p WHERE p.tenant_id=? AND p.parts_line_id=?').get(req.T, +req.params.lid); if (lk && ctx.api && ctx.api.wo && ctx.api.wo.deletePart) { const r = ctx.api.wo.deletePart(req.T, lk.oid, lk.pid, { userId: req.U }); if (r && r.ok === false) throw new Error(r.error); return { ok: true, viaWo: true }; } return V.removeLine(req.T, +req.params.lid); }));
  R.post(P + '/wo/:id/order', wrap(req => V.orderForWo(req.T, req.params.id, { userId: req.U })));
  R.post(P + '/wo/:id/close', needPriv, wrap(req => { if (V.realWo(req.T, req.params.id)) throw new Error('Это наряд из модуля «Заказ-наряды»: закрывайте его выдачей там (спишется склад и создастся акт), иначе акт задвоится'); return V.closeWo(req.T, req.params.id, req.body, { userId: req.U }); }));
  // cells
  R.get(P + '/cells', wrap(req => ({ rows: V.listCells(req.T) })));
  R.post(P + '/cells', needPriv, wrap(req => V.saveCell(req.T, req.body)));
  R.get(P + '/cells/:code/items', wrap(req => ({ rows: hidePrices(req, V.cellItems(req.T, req.params.code)) })));
  R.post(P + '/items/:id/move', needPriv, wrap(req => V.moveItem(req.T, +req.params.id, req.body.cell, { userId: req.U })));
  // ---- warehouses, storage locations, transfers (09.12) ----
  const W = C.W, noVal = (req, rows) => req.priv ? rows : rows.map(({ value, ...x }) => x);
  R.get(P + '/wh', wrap(req => { W.reconcile(req.T); return { rows: noVal(req, W.whList(req.T, { archived: req.query.archived === '1' })), main: W.mainWh(req.T), scope: W.autoScope(req.T) }; }));
  R.post(P + '/wh', needPriv, wrap(req => W.whSave(req.T, req.body)));
  R.post(P + '/wh/:id/main', needPriv, wrap(req => W.whSetMain(req.T, +req.params.id)));
  R.post(P + '/wh/:id/archive', needPriv, wrap(req => W.whArchive(req.T, +req.params.id)));
  R.post(P + '/wh/:id/restore', needPriv, wrap(req => W.whRestore(req.T, +req.params.id)));
  R.get(P + '/wh/:id/loc', wrap(req => W.locList(req.T, +req.params.id, { archived: req.query.archived === '1' })));
  R.post(P + '/loc', needPriv, wrap(req => W.locSave(req.T, req.body)));
  R.post(P + '/loc/:id', needPriv, wrap(req => W.locSave(req.T, { ...req.body, id: +req.params.id })));
  R.post(P + '/loc/:id/archive', needPriv, wrap(req => W.locArchive(req.T, +req.params.id)));
  R.get(P + '/wh-defaults', wrap(req => W.defaults(req.T)));
  R.post(P + '/wh-defaults', needPriv, wrap(req => W.setDefault(req.T, req.body.scope, req.body.ref, +req.body.whId || 0)));
  R.get(P + '/items/:id/stocks', wrap(req => { if (!C.getItem(req.T, +req.params.id)) throw new Error('нет такой позиции'); return W.stocksOf(req.T, +req.params.id); }));
  R.post(P + '/items/:id/min', needPriv, wrap(req => W.setMin(req.T, +req.params.id, +req.body.whId, req.body.min)));
  R.get(P + '/transfers', wrap(req => ({ rows: W.transferList(req.T) })));
  R.get(P + '/transfers/:id', wrap(req => W.transferGet(req.T, +req.params.id)));
  R.post(P + '/transfers', needPriv, wrap(req => W.transfer(req.T, { fromWh: +req.body.fromWh, toWh: +req.body.toWh, lines: req.body.lines, comment: req.body.comment, userId: req.U })));
  R.post(P + '/wo/lines/:lid/wh', wrap(req => V.setLineWh(req.T, +req.params.lid, +req.body.whId || 0)));
  // stocktaking
  R.get(P + '/inv', wrap(req => ({ rows: V.invList(req.T) })));
  R.post(P + '/inv', needPriv, wrap(req => V.invStart(req.T, req.body, { userId: req.U })));
  R.get(P + '/inv/:id', wrap(req => { const r = V.invGet(req.T, +req.params.id, { q: req.query.q, onlyOpen: req.query.open === '1' }); return { ...r, lines: hideBuy(req, r.lines) }; }));
  R.post(P + '/inv/:id/count', wrap(req => V.invCount(req.T, +req.params.id, +req.body.lineId, req.body.counted, req.body.note)));
  R.post(P + '/inv/:id/close', needPriv, wrap(req => V.invClose(req.T, +req.params.id, { userId: req.U, post: req.body.post !== false })));
  // auto-order
  R.get(P + '/low', wrap(req => ({ rows: hidePrices(req, V.lowItems(req.T)) })));
  R.get(P + '/auto/plan', needPriv, wrap(req => V.autoPlan(req.T)));
  R.post(P + '/auto/create', needPriv, wrap(req => V.autoCreate(req.T, { items: req.body.items, send: req.body.send !== false }, { userId: req.U })));
  R.post(P + '/seed', needPriv, wrap(req => seedV2(DB, C, V, req.T)));
  R.post(P + '/wh/seed', needPriv, wrap(req => require('./whseed')(DB, C, V, req.T)));
  return V;
};
