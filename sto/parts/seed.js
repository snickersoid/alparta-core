// Demo warehouse "Demo STO (demo)": ~230 real typical items (part numbers from the ALPARTA catalog) with FICTITIOUS stock, prices and suppliers.
const path = require('path'), fs = require('fs');
const { norm } = require('./lib/util');
module.exports = function seed(db, core, t, { force = false } = {}) {
  const has = db.prepare('SELECT COUNT(*) c FROM sto_parts_items WHERE tenant_id=?').get(t).c;
  if (has && !force) return { ok: true, skipped: true, items: has };
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'demo_catalog.json'), 'utf8'));
  let seedN = 11; const rnd = () => (seedN = (seedN * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const day = n => new Date(Date.now() - n * 86400000).toISOString().replace('T', ' ').slice(0, 19);
  db.transaction(() => {
    if (force) for (const tb of ['sto_parts_order_log', 'sto_parts_order_items', 'sto_parts_orders', 'sto_parts_price_rows', 'sto_parts_suppliers', 'sto_parts_moves', 'sto_parts_items']) db.prepare(`DELETE FROM ${tb} WHERE tenant_id=?`).run(t);
    const ins = db.prepare('INSERT INTO sto_parts_items (tenant_id,article,article_norm,brand,name,category,qty,min_qty,unit,cell,buy_price,sell_price,demo) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)');
    const mv = db.prepare("INSERT INTO sto_parts_moves (tenant_id,item_id,type,qty,price,supplier,comment,at) VALUES (?,?,?,?,?,?,?,?)");
    for (const x of data) {
      const name = x.name.replace(/ — .{0,22}$/, '');
      const id = Number(ins.run(t, x.article, norm(x.article), x.brand, name, x.category, x.qty, x.min_qty, /Масло|Антифриз|жидкость/.test(x.category) ? 'л' : 'шт', x.cell, x.buy_price, x.sell_price).lastInsertRowid);
      const total = x.qty + (rnd() < 0.5 ? Math.floor(rnd() * 5) : 0);
      mv.run(t, id, 'income', total, x.buy_price, ['Автосклад Демо', 'Колесо-Опт'][rnd() < 0.5 ? 0 : 1], 'Демо-приход', day(20 + Math.floor(rnd() * 40)));
      if (total > x.qty) mv.run(t, id, 'writeoff', -(total - x.qty), x.sell_price, '', 'Демо: запись №' + (100 + Math.floor(rnd() * 40)), day(1 + Math.floor(rnd() * 18)));
    }
  })();
  const sA = core.saveSupplier(t, { name: 'Автосклад Демо (ABCP, вымышленный)', kind: 'abcp', demo: 1, markup_pct: 8, delivery_note: 'склад поставщика → СТО, 1–2 дня', contact: '+7 000 000-00-01 (демо)' });
  const sP = core.saveSupplier(t, { name: 'Колесо-Опт (прайс-лист, демо)', kind: 'price', demo: 1, markup_pct: 5, delivery_note: 'по четвергам', contact: '+7 000 000-00-02 (демо)' });
  const sM = core.saveSupplier(t, { name: 'Магазин «У дороги» (по звонку, демо)', kind: 'manual', demo: 1, delivery_note: 'забрать в тот же день', contact: '+7 000 000-00-03 (демо)' });
  db.transaction(() => {
    const ins = db.prepare('INSERT INTO sto_parts_price_rows (tenant_id,supplier_id,article,article_norm,brand,name,price,qty,days) VALUES (?,?,?,?,?,?,?,?,?)');
    data.forEach(x => { if (rnd() < 0.7) ins.run(t, sP, x.article, norm(x.article), x.brand, x.name.replace(/ — .{0,22}$/, ''), Math.round(x.buy_price * (1.04 + rnd() * 0.2)), Math.floor(rnd() * 25), 2 + Math.floor(rnd() * 5)); });
    db.prepare("UPDATE sto_parts_suppliers SET prices_at=datetime('now') WHERE id=?").run(sP);
  })();
  const pick = i => data[i % data.length];
  const mk = (sid, it, extra) => core.createSupplierOrder(t, { supplierId: sid, items: it.map(x => ({ article: x.article, brand: x.brand, name: x.name, qty: x.q, price: x.buy_price })), ...extra });
  return Promise.resolve().then(async () => {
    const o1 = await mk(sA, [{ ...pick(3), q: 2 }, { ...pick(60), q: 1 }], { client: 'Иванов П. (демо)', phone: '+7 000 000-10-01', car: 'Lada Vesta 2019', bookingId: '125', comment: 'Нужно к пятнице, клиент приедет на замену ТО', send: true });
    await core.setOrderStatus(t, o1.id, 'confirmed', { comment: 'Поставщик подтвердил, привезут завтра' });
    const o2 = await mk(sM, [{ ...pick(80), q: 1 }], { client: 'Смирнова А. (демо)', phone: '+7 000 000-10-02', car: 'Kia Rio 2017', bookingId: '131', comment: 'Колодки забрать по звонку' });
    const o3 = await mk(sA, [{ ...pick(120), q: 4 }, { ...pick(121), q: 2 }], { comment: 'Пополнение склада', send: true });
    core.receiveOrder(t, o3.id, {});
    return { ok: true, items: data.length, suppliers: 3, orders: 3 };
  });
};
