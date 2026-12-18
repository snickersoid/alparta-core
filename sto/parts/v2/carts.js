// parts v2: multi-cart picking (09.12.2026, per product owner request; idea and behavior as in the catalog multi-carts:
// several named carts, renaming, moving items between carts, the "Main" cart cannot be deleted or renamed).
// The STO cart additionally supports linking to a work order / invoice, actions "to work order", "to reserve", "order from supplier".
// Everything goes through the existing V.addLine (reserve/to order) and V.orderForWo and C.createSupplierOrder - no warehouse logic of its own.
const { num } = require('../lib/util');
const r2 = x => Math.round((Number(x) || 0) * 100) / 100;

module.exports = function carts(db, C, V) {
  const q = (sql, ...a) => db.prepare(sql).all(...a), one = (sql, ...a) => db.prepare(sql).get(...a);
  const clean = (s, n = 60) => String(s == null ? '' : s).trim().slice(0, n);

  const dup = (t, name, except) => q('SELECT id,name FROM sto_parts_carts WHERE tenant_id=?', t).some(c => c.id !== except && c.name.toLowerCase() === name.toLowerCase());
  function main(t) {
    let m = one('SELECT * FROM sto_parts_carts WHERE tenant_id=? AND is_main=1', t);
    if (!m) { const id = Number(db.prepare("INSERT INTO sto_parts_carts (tenant_id,name,is_main) VALUES (?,'Основная',1)").run(t).lastInsertRowid); m = one('SELECT * FROM sto_parts_carts WHERE id=?', id); }
    return m;
  }
  function get(t, id) { main(t); const c = one('SELECT * FROM sto_parts_carts WHERE id=? AND tenant_id=?', +id, t); if (!c) throw new Error('корзина не найдена'); return c; }
  function list(t) {
    main(t);
    return q(`SELECT c.*, (SELECT COUNT(*) FROM sto_parts_cart_lines l WHERE l.cart_id=c.id AND l.status='new') n,
      (SELECT COALESCE(SUM(l.qty*l.sell_price),0) FROM sto_parts_cart_lines l WHERE l.cart_id=c.id AND l.status='new') sum
      FROM sto_parts_carts c WHERE c.tenant_id=? ORDER BY c.is_main DESC, c.id`, t).map(c => ({ ...c, sum: r2(c.sum) }));
  }
  function create(t, b = {}, { userId } = {}) {
    const name = clean(b.name); if (!name) throw new Error('укажите название корзины');
    if (dup(t, name)) throw new Error('корзина с таким названием уже есть');
    const id = Number(db.prepare('INSERT INTO sto_parts_carts (tenant_id,name,workorder_id,invoice,note,user_id) VALUES (?,?,?,?,?,?)').run(t, name, clean(b.workorder_id, 40), clean(b.invoice, 60), clean(b.note, 200), userId || null).lastInsertRowid);
    return { ok: true, id };
  }
  function update(t, id, b = {}) {
    const c = get(t, id), f = {};
    if (b.name != null && clean(b.name) !== c.name) {
      if (c.is_main) throw new Error('«Основную» корзину нельзя переименовать');
      const name = clean(b.name); if (!name) throw new Error('укажите название корзины');
      if (dup(t, name, c.id)) throw new Error('корзина с таким названием уже есть');
      f.name = name;
    }
    if (b.workorder_id != null) f.workorder_id = clean(b.workorder_id, 40);
    if (b.invoice != null) f.invoice = clean(b.invoice, 60);
    if (b.note != null) f.note = clean(b.note, 200);
    const ks = Object.keys(f); if (ks.length) db.prepare(`UPDATE sto_parts_carts SET ${ks.map(k => k + '=?').join(',')} WHERE id=?`).run(...ks.map(k => f[k]), c.id);
    return { ok: true };
  }
  function remove(t, id) {
    const c = get(t, id); if (c.is_main) throw new Error('«Основную» корзину нельзя удалить');
    const m = main(t);
    db.transaction(() => { db.prepare("UPDATE sto_parts_cart_lines SET cart_id=? WHERE cart_id=? AND status='new'").run(m.id, c.id); db.prepare("DELETE FROM sto_parts_cart_lines WHERE cart_id=?").run(c.id); db.prepare('DELETE FROM sto_parts_carts WHERE id=?').run(c.id); })();
    return { ok: true, movedTo: m.name };
  }
  function lines(t, id, { done = false } = {}) {
    const c = get(t, id);
    const ls = q(`SELECT * FROM sto_parts_cart_lines WHERE cart_id=? AND status${done ? '<>' : '='}'new' ORDER BY id`, c.id);
    const sum = r2(ls.filter(l => l.status === 'new').reduce((a, l) => a + l.qty * l.sell_price, 0));
    const cost = r2(ls.filter(l => l.status === 'new').reduce((a, l) => a + l.qty * l.buy_price, 0));
    return { cart: c, lines: ls, sum, cost, margin: r2(sum - cost) };
  }
  function addLine(t, cartId, b = {}) {
    const c = cartId ? get(t, cartId) : main(t);
    const stock = b.itemId || b.kind === 'stock';
    let o;
    if (stock) {
      const it = C.getItem(t, +b.itemId); if (!it) throw new Error('позиция не найдена на складе');
      o = { kind: 'stock', item_id: it.id, article: it.article, brand: it.brand || '', name: it.name || '', buy_price: it.buy_price || 0, supplier_name: 'Свой склад', supplier_id: null, days: 0, item_key: '', supplier_code: '' };
      o.sell_price = b.price != null && b.price !== '' ? num(b.price) : (it.sell_price > 0 ? it.sell_price : V.sellPrice(it.buy_price, V.settings(t)));
    } else {
      if (!b.article) throw new Error('нет артикула');
      const buy = num(b.buy != null ? b.buy : b.buy_price);
      o = { kind: 'supplier', item_id: null, article: String(b.article), brand: b.brand || '', name: b.name || '', buy_price: buy, supplier_id: b.supplierId || null, supplier_name: b.supplier || b.supplierName || '', days: num(b.days), item_key: b.itemKey || '', supplier_code: b.supplierCode || '' };
      o.sell_price = b.price != null && b.price !== '' ? num(b.price) : V.sellPrice(buy, V.settings(t));
    }
    const qty = num(b.qty) || 1; if (qty <= 0) throw new Error('количество должно быть больше 0');
    if (!(o.sell_price >= 0) || !(o.buy_price >= 0)) throw new Error('цена не может быть отрицательной');   // audit 09.12
    const ex = o.kind === 'stock'
      ? one("SELECT id FROM sto_parts_cart_lines WHERE cart_id=? AND status='new' AND item_id=?", c.id, o.item_id)
      : one("SELECT id FROM sto_parts_cart_lines WHERE cart_id=? AND status='new' AND kind='supplier' AND article=? AND brand=? AND COALESCE(supplier_id,0)=COALESCE(?,0) AND supplier_name=?", c.id, o.article, o.brand, o.supplier_id, o.supplier_name);
    if (ex) { db.prepare('UPDATE sto_parts_cart_lines SET qty=qty+?, sell_price=? WHERE id=?').run(qty, o.sell_price, ex.id); return { ok: true, id: ex.id, merged: true, cart: c.name }; }
    const id = Number(db.prepare('INSERT INTO sto_parts_cart_lines (cart_id,tenant_id,kind,item_id,article,brand,name,qty,buy_price,sell_price,supplier_id,supplier_name,days,item_key,supplier_code) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(c.id, t, o.kind, o.item_id, o.article, o.brand, o.name, qty, o.buy_price, o.sell_price, o.supplier_id, o.supplier_name, o.days, o.item_key, o.supplier_code).lastInsertRowid);
    return { ok: true, id, cart: c.name };
  }
  const getLine = (t, lid) => { const l = one('SELECT * FROM sto_parts_cart_lines WHERE id=? AND tenant_id=?', +lid, t); if (!l) throw new Error('строка не найдена'); return l; };
  function updLine(t, lid, b = {}) {
    const l = getLine(t, lid); if (l.status !== 'new') throw new Error('строка уже обработана');
    const qty = b.qty != null ? num(b.qty) : l.qty; if (!(qty > 0)) throw new Error('количество должно быть больше 0');
    const price = b.price != null && b.price !== '' ? num(b.price) : l.sell_price;
    db.prepare('UPDATE sto_parts_cart_lines SET qty=?, sell_price=? WHERE id=?').run(qty, price, l.id); return { ok: true };
  }
  function delLine(t, lid) { const l = getLine(t, lid); db.prepare('DELETE FROM sto_parts_cart_lines WHERE id=?').run(l.id); return { ok: true }; }
  function move(t, ids, to) {
    const dst = get(t, to); ids = (ids || []).map(Number).filter(Boolean); if (!ids.length) throw new Error('не отмечено ни одной позиции');
    let n = 0;
    db.transaction(() => { for (const id of ids) { const l = getLine(t, id); if (l.status !== 'new' || l.cart_id === dst.id) continue;
      const ex = l.kind === 'stock' ? one("SELECT id FROM sto_parts_cart_lines WHERE cart_id=? AND status='new' AND item_id=?", dst.id, l.item_id)
        : one("SELECT id FROM sto_parts_cart_lines WHERE cart_id=? AND status='new' AND kind='supplier' AND article=? AND brand=? AND COALESCE(supplier_id,0)=COALESCE(?,0) AND supplier_name=?", dst.id, l.article, l.brand, l.supplier_id, l.supplier_name);
      if (ex) { db.prepare('UPDATE sto_parts_cart_lines SET qty=qty+? WHERE id=?').run(l.qty, ex.id); db.prepare('DELETE FROM sto_parts_cart_lines WHERE id=?').run(l.id); }
      else db.prepare('UPDATE sto_parts_cart_lines SET cart_id=? WHERE id=?').run(dst.id, l.id); n++; } })();
    return { ok: true, moved: n, to: dst.name };
  }
  function pick(t, c, ids) {
    const all = q("SELECT * FROM sto_parts_cart_lines WHERE cart_id=? AND status='new' ORDER BY id", c.id);
    const set = ids && ids.length ? new Set(ids.map(Number)) : null; return set ? all.filter(l => set.has(l.id)) : all;
  }
  const done = (id, note) => db.prepare("UPDATE sto_parts_cart_lines SET status='done', done_note=? WHERE id=?").run(note, id);

  // "to work order" (mode=all) and "to reserve" (mode=reserve - stock items only)
  function toWo(t, id, { woId, ids, mode = 'all', client, car } = {}, { userId } = {}) {
    const c = get(t, id), wo = clean(woId || c.workorder_id, 40); if (!wo) throw new Error('укажите номер заказ-наряда или привяжите корзину к наряду');
    let ls = pick(t, c, ids); if (mode === 'reserve') ls = ls.filter(l => l.kind === 'stock');
    if (!ls.length) throw new Error(mode === 'reserve' ? 'в корзине нет позиций со склада для резерва' : 'в корзине нет позиций');
    V.ensureWo(t, wo, { client, car });
    const ok = [], err = [];
    for (const l of ls) {
      try {
        const r = l.kind === 'stock' ? (V.addLineSmart || V.addLine)(t, wo, { itemId: l.item_id, qty: l.qty, price: l.sell_price }, { userId })
          : (V.addLineSmart || V.addLine)(t, wo, { article: l.article, brand: l.brand, name: l.name, qty: l.qty, price: l.sell_price, buy: l.buy_price, supplierId: l.supplier_id, supplier: l.supplier_name, days: l.days, itemKey: l.item_key, supplierCode: l.supplier_code }, { userId });
        done(l.id, (r.status === 'reserved' ? 'резерв под наряд №' : 'к заказу в наряд №') + wo); ok.push({ id: l.id, status: r.status });
      } catch (e) { err.push({ id: l.id, article: l.article, error: e.message }); }
    }
    return { ok: !!ok.length, workorder: wo, added: ok.length, reserved: ok.filter(x => x.status === 'reserved').length, toOrder: ok.filter(x => x.status === 'to_order').length, errors: err };
  }
  // "order from supplier": non-stock items. If the cart is linked to a work order - via the work order; otherwise requests go to suppliers directly (no payment).
  async function order(t, id, { woId, ids, send } = {}, { userId } = {}) {
    const c = get(t, id), wo = clean(woId || c.workorder_id, 40);
    const ls = pick(t, c, ids).filter(l => l.kind !== 'stock'); if (!ls.length) throw new Error('нет позиций для заказа у поставщика (складские берутся из резерва)');
    const nos = ls.filter(l => !l.supplier_id && !String(l.supplier_name || '').trim()); if (nos.length) throw new Error('Выберите поставщика для позиций: ' + nos.map(l => l.article).join(', '));   // audit 09.12
    if (wo) {
      const r = toWo(t, id, { woId: wo, ids: ls.map(l => l.id) }, { userId });
      if (r.toOrder) { const o = await V.orderForWo(t, wo, { userId }); const nn = db.prepare("UPDATE sto_parts_cart_lines SET done_note=done_note||' · заказано' WHERE cart_id=? AND status='done' AND done_note LIKE 'к заказу в наряд%'").run(c.id); return { ok: true, via: 'workorder', workorder: wo, orders: o.orders, errors: r.errors }; }
      return { ...r, via: 'workorder', orders: [] };
    }
    const g = new Map(); for (const l of ls) { const k = l.supplier_id || 0; if (!g.has(k)) g.set(k, []); g.get(k).push(l); }
    const out = [], note = 'Корзина «' + c.name + '»' + (c.invoice ? ', накладная ' + c.invoice : '');
    for (const [sid, arr] of g) {
      const r = await C.createSupplierOrder(t, { supplierId: sid || undefined, supplierName: arr[0].supplier_name, items: arr.map(l => ({ article: l.article, brand: l.brand, name: l.name, qty: l.qty, price: l.buy_price, itemKey: l.item_key, supplierCode: l.supplier_code })), comment: note, userId, send });
      arr.forEach(l => done(l.id, 'заказ №' + r.id + (c.invoice ? ', накладная ' + c.invoice : '')));
      out.push({ orderId: r.id, supplier: arr[0].supplier_name, mode: r.mode, lines: arr.length, error: r.error || null });
    }
    return { ok: true, via: 'direct', orders: out };
  }
  return { main, list, create, update, remove, lines, addLine, updLine, delLine, move, toWo, order };
};
