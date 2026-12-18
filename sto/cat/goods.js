'use strict';
// ALPARTA STO - "Goods" (nomenclature) - product cards on top of the sto_parts_items stock. The stock keeps balances; this is the reference.
// All functions take tenantId first. Stock, selection and receipts keep working with the same rows.
const { norm } = require('../parts/lib/util');
const r2 = x => Math.round((Number(x) || 0) * 100) / 100;
const num = v => { if (v == null || v === '') return 0; const n = Number(String(v).replace(/\s/g, '').replace(',', '.').replace(/[^\d.\-]/g, '')); return Number.isFinite(n) ? n : 0; };
const err = (code, msg) => ({ ok: false, code, error: msg });
const UNITS = ['шт', 'л', 'кг', 'м', 'компл', 'уп', 'пара', 'г', 'мл'];

module.exports = function goods(db, C) {
  db.function('ulower', s => (s == null ? null : String(s).toLowerCase()));   // SQLite lower() does not understand Cyrillic
  const q = (s, ...a) => db.prepare(s).all(...a), one = (s, ...a) => db.prepare(s).get(...a), run = (s, ...a) => db.prepare(s).run(...a);
  const hasTable = n => !!one("SELECT 1 x FROM sqlite_master WHERE type='table' AND name=?", n);

  // ---------- groups (categories) ----------
  function groups(t) {
    const m = new Map();
    for (const g of q("SELECT category name, count(*) n FROM sto_parts_items WHERE tenant_id=? AND archived=0 GROUP BY category ORDER BY ulower(category)", t)) m.set(g.name || '', { name: g.name || '', n: g.n });
    for (const g of q("SELECT name FROM sto_cat_groups WHERE tenant_id=? AND scope='goods' ORDER BY sort,name", t)) if (!m.has(g.name)) m.set(g.name, { name: g.name, n: 0 });
    return [...m.values()].sort((a, b) => (a.name === '' ? 1 : b.name === '' ? -1 : a.name.localeCompare(b.name, 'ru')));
  }
  function addGroup(t, name) { name = String(name || '').trim().slice(0, 80); if (!name) return err('no_name', 'Укажите название группы'); run("INSERT OR IGNORE INTO sto_cat_groups(tenant_id,scope,name,sort) VALUES (?,'goods',?,(SELECT coalesce(max(sort),0)+1 FROM sto_cat_groups WHERE tenant_id=?))", t, name, t); return { ok: true, name }; }
  function renameGroup(t, from, to) {
    to = String(to || '').trim().slice(0, 80); if (!to) return err('no_name', 'Укажите новое название');
    db.transaction(() => { run("UPDATE sto_parts_items SET category=?, updated_at=datetime('now') WHERE tenant_id=? AND category=?", to, t, from); run("INSERT OR IGNORE INTO sto_cat_groups(tenant_id,scope,name) VALUES (?,'goods',?)", t, to); run("DELETE FROM sto_cat_groups WHERE tenant_id=? AND scope='goods' AND name=?", t, from); })();
    return { ok: true };
  }
  function deleteGroup(t, name) {
    const n = one('SELECT count(*) c FROM sto_parts_items WHERE tenant_id=? AND archived=0 AND category=?', t, name).c;
    if (n) return err('not_empty', `В группе ещё ${n} товаров — перенесите или архивируйте их`);
    run("DELETE FROM sto_cat_groups WHERE tenant_id=? AND scope='goods' AND name=?", t, name); return { ok: true };
  }

  // ---------- cards ----------
  const reservedOf = (t, id) => hasTable('sto_parts_reserves') ? one("SELECT coalesce(sum(qty),0) s FROM sto_parts_reserves WHERE tenant_id=? AND item_id=? AND status='active'", t, id).s : 0;
  function shape(t, i, withCross) {
    const res = reservedOf(t, i.id), nc = one('SELECT count(*) c FROM sto_cat_crosses WHERE tenant_id=? AND item_id=?', t, i.id).c;
    const o = { id: i.id, article: i.article, brand: i.brand, name: i.name, group: i.category || '', unit: i.unit || 'шт', qty: i.qty, reserved: res, available: r2(i.qty - res), minQty: i.min_qty, cell: i.cell || '',
      buyPrice: i.buy_price, sellPrice: i.sell_price, margin: i.buy_price > 0 && i.sell_price > 0 ? Math.round((i.sell_price - i.buy_price) / i.buy_price * 100) : null, crossN: nc, archived: !!i.archived, low: i.min_qty > 0 && i.qty <= i.min_qty };
    if (withCross) o.crosses = q('SELECT id,article,brand,note FROM sto_cat_crosses WHERE tenant_id=? AND item_id=? ORDER BY id', t, i.id);
    return o;
  }
  function list(t, o) {
    o = o || {}; const w = ['tenant_id=?', 'archived=?'], p = [t, o.archived === '1' || o.archived === true ? 1 : 0];
    if (o.group !== undefined && o.group !== '__all' && o.group !== null && o.group !== 'all') { w.push('category=?'); p.push(o.group); }
    if (o.low === '1' || o.low === true) w.push('min_qty>0 AND qty<=min_qty');
    if (o.instock === '1') w.push('qty>0');
    for (const tk of String(o.q || '').trim().split(/\s+/).filter(Boolean)) {
      w.push('(article_norm LIKE ? OR ulower(name) LIKE ? OR ulower(brand) LIKE ? OR id IN (SELECT item_id FROM sto_cat_crosses WHERE tenant_id=? AND article_norm LIKE ?))');
      const n = norm(tk) || '\u0000', lk = '%' + tk.toLowerCase() + '%'; p.push('%' + n + '%', lk, lk, t, '%' + n + '%');
    }
    const where = w.join(' AND '), tot = one(`SELECT count(*) c, coalesce(sum(qty*buy_price),0) v FROM sto_parts_items WHERE ${where}`, ...p);
    const lim = Math.min(+o.limit || 100, 500), off = +o.offset || 0;
    const rows = q(`SELECT * FROM sto_parts_items WHERE ${where} ORDER BY ulower(category), ulower(name), article LIMIT ? OFFSET ?`, ...p, lim, off);
    return { ok: true, total: tot.c, value: Math.round(tot.v), items: rows.map(i => shape(t, i, false)) };
  }
  function get(t, id) {
    const i = one('SELECT * FROM sto_parts_items WHERE id=? AND tenant_id=?', +id, t); if (!i) return err('not_found', 'Товар не найден');
    let stocks = []; try { if (hasTable('sto_parts_stock')) stocks = q('SELECT w.id, w.name, SUM(s.qty) q FROM sto_parts_stock s JOIN sto_parts_wh w ON w.id=s.wh_id WHERE s.tenant_id=? AND s.item_id=? GROUP BY w.id HAVING q>0 ORDER BY w.is_main DESC, w.id', t, i.id); } catch (e) { }   // balances by warehouses (parts v2 "Warehouses")
    return { ok: true, item: shape(t, i, true), moves: C.movesOf(t, i.id).slice(0, 30), stocks };
  }
  // creation and editing (incl. renaming and changing article/brand)
  function save(t, d, userId) {
    d = d || {};
    const name = String(d.name || '').trim().slice(0, 300), article = String(d.article || '').trim().slice(0, 80), brand = String(d.brand || '').trim().slice(0, 60);
    if (!article) return err('no_article', 'Укажите артикул'); if (!name) return err('no_name', 'Укажите наименование');
    const buy = num(d.buyPrice), sell = num(d.sellPrice), minq = num(d.minQty);
    if (buy < 0 || sell < 0 || minq < 0) return err('bad_value', 'Цены и остаток не могут быть отрицательными');
    const unit = String(d.unit || 'шт').trim().slice(0, 12) || 'шт', grp = String(d.group || '').trim().slice(0, 80), cell = String(d.cell || '').trim().slice(0, 40);
    const an = norm(article); if (!an) return err('no_article', 'Артикул должен содержать буквы или цифры');
    if (d.id) {
      const c = one('SELECT * FROM sto_parts_items WHERE id=? AND tenant_id=?', +d.id, t); if (!c) return err('not_found', 'Товар не найден');
      const dup = one('SELECT id FROM sto_parts_items WHERE tenant_id=? AND article_norm=? AND brand=? AND id!=?', t, an, brand, c.id); if (dup) return err('duplicate', 'Товар с таким артикулом и брендом уже есть');
      run("UPDATE sto_parts_items SET article=?,article_norm=?,brand=?,name=?,category=?,unit=?,min_qty=?,cell=?,buy_price=?,sell_price=?,updated_at=datetime('now') WHERE id=?", article, an, brand, name, grp, unit, minq, cell, r2(buy), r2(sell), c.id);
      if (grp) run("INSERT OR IGNORE INTO sto_cat_groups(tenant_id,scope,name) VALUES (?,'goods',?)", t, grp);
      return { ok: true, id: c.id };
    }
    const ex = one('SELECT * FROM sto_parts_items WHERE tenant_id=? AND article_norm=? AND brand=?', t, an, brand);
    if (ex && !ex.archived) return err('duplicate', 'Товар с таким артикулом и брендом уже есть');
    let id;
    if (ex) { id = ex.id; run("UPDATE sto_parts_items SET article=?,name=?,category=?,unit=?,min_qty=?,cell=?,buy_price=?,sell_price=?,archived=0,updated_at=datetime('now') WHERE id=?", article, name, grp, unit, minq, cell, r2(buy), r2(sell), id); }
    else id = C.upsertItem(t, { article, brand, name, category: grp, unit, min_qty: minq, cell, buy_price: r2(buy), sell_price: r2(sell) }, { userId });
    if (grp) run("INSERT OR IGNORE INTO sto_cat_groups(tenant_id,scope,name) VALUES (?,'goods',?)", t, grp);
    return { ok: true, id };
  }
  function archive(t, id) {
    const i = one('SELECT * FROM sto_parts_items WHERE id=? AND tenant_id=?', +id, t); if (!i) return err('not_found', 'Товар не найден');
    if (i.qty > 0) return err('has_stock', `На складе ещё ${i.qty} ${i.unit || 'шт'} — сначала спишите или передвиньте остаток`);
    if (reservedOf(t, i.id) > 0) return err('reserved', 'Товар в резерве под наряд');
    run('UPDATE sto_parts_items SET archived=1 WHERE id=?', i.id); return { ok: true };
  }
  function restore(t, id) { return run('UPDATE sto_parts_items SET archived=0 WHERE id=? AND tenant_id=?', +id, t).changes ? { ok: true } : err('not_found', 'Товар не найден'); }
  function bulkGroup(t, ids, grp) { grp = String(grp || '').trim().slice(0, 80); let c = 0; for (const id of ids || []) c += run("UPDATE sto_parts_items SET category=?, updated_at=datetime('now') WHERE id=? AND tenant_id=?", grp, +id, t).changes; if (grp) addGroup(t, grp); return { ok: true, moved: c }; }

  // ---------- own cross-references: analog article. Taken into account in stock search and selection ----------
  function addCross(t, itemId, d) {
    const it = one('SELECT id,article_norm,brand FROM sto_parts_items WHERE id=? AND tenant_id=?', +itemId, t); if (!it) return err('not_found', 'Товар не найден');
    const article = String(d.article || '').trim().slice(0, 80), brand = String(d.brand || '').trim().slice(0, 60), an = norm(article);
    if (!an) return err('no_article', 'Укажите артикул аналога'); if (an === it.article_norm && brand.toLowerCase() === String(it.brand).toLowerCase()) return err('self', 'Это сам товар');
    const id = run('INSERT OR IGNORE INTO sto_cat_crosses(tenant_id,item_id,article,article_norm,brand,note) VALUES (?,?,?,?,?,?)', t, it.id, article, an, brand, String(d.note || '').slice(0, 120));
    return { ok: true, id: Number(id.lastInsertRowid) || undefined };
  }
  const removeCross = (t, id) => run('DELETE FROM sto_cat_crosses WHERE id=? AND tenant_id=?', +id, t).changes ? { ok: true } : err('not_found', 'Не найдено');

  // ---------- import / export ----------
  const HEAD = ['Артикул', 'Бренд', 'Наименование', 'Группа', 'Ед.', 'Закупка, ₽', 'Продажа, ₽', 'Остаток', 'Мин. остаток', 'Ячейка', 'Кроссы (артикулы через запятую)'];
  function exportRows(t, priv) {
    const rows = q('SELECT * FROM sto_parts_items WHERE tenant_id=? AND archived=0 ORDER BY ulower(category), ulower(name)', t);
    return rows.map(i => [i.article, i.brand, i.name, i.category, i.unit, priv ? i.buy_price : '', i.sell_price, i.qty, i.min_qty, i.cell, q('SELECT article FROM sto_cat_crosses WHERE tenant_id=? AND item_id=?', t, i.id).map(x => x.article).join(', ')]);
  }
  const RE = { article: /артикул|номер|код|article|part|sku|парт/i, brand: /бренд|производ|марка|brand|maker/i, name: /назван|наименов|описан|товар|name|descr/i, group: /групп|категор|раздел|group|categ/i, unit: /^ед|единиц|unit/i, buy: /закуп|себест|опт|buy|cost/i, sell: /продаж|розн|цена|sell|price|retail/i, min: /мин|min/i, cell: /ячейк|место|стеллаж|cell|полка/i, cross: /кросс|аналог|cross|analog/i };
  function importRows(t, rows, { dry, userId } = {}) {
    if (!rows || !rows.length) return err('empty', 'Файл пустой');
    const h = rows[0].map(x => String(x || '')), ci = {};
    for (const [k, re] of Object.entries(RE)) { const i = h.findIndex((x, ix) => re.test(x) && !Object.values(ci).includes(ix) && !(k === 'sell' && RE.buy.test(x))); if (i >= 0) ci[k] = i; }
    if (ci.article == null || ci.name == null) return err('bad_header', 'Не нашёл колонки «Артикул» и «Наименование» в первой строке');
    const g = (r, k) => ci[k] != null ? r[ci[k]] : '';
    const out = { created: 0, updated: 0, skipped: 0, errors: [], crosses: 0 };
    db.transaction(() => {
      rows.slice(1).forEach((r, i) => {
        if (!r.some(x => String(x || '').trim())) return;
        const article = String(g(r, 'article') || '').trim(), brand = String(g(r, 'brand') || '').trim(), an = norm(article);
        const ex = an ? one('SELECT * FROM sto_parts_items WHERE tenant_id=? AND article_norm=? AND brand=?', t, an, brand) : null;
        const d = { id: ex && ex.id, article, brand, name: String(g(r, 'name') || '').trim() || (ex && ex.name) || '', group: ci.group != null ? String(g(r, 'group') || '').trim() : (ex ? ex.category : ''), unit: String(g(r, 'unit') || '').trim() || (ex ? ex.unit : 'шт'),
          buyPrice: ci.buy != null && String(g(r, 'buy')).trim() !== '' ? num(g(r, 'buy')) : (ex ? ex.buy_price : 0), sellPrice: ci.sell != null && String(g(r, 'sell')).trim() !== '' ? num(g(r, 'sell')) : (ex ? ex.sell_price : 0),
          minQty: ci.min != null && String(g(r, 'min')).trim() !== '' ? num(g(r, 'min')) : (ex ? ex.min_qty : 0), cell: ci.cell != null ? String(g(r, 'cell') || '').trim() : (ex ? ex.cell : '') };
        if (dry) { if (!article || !d.name) { out.skipped++; out.errors.push(`Строка ${i + 2}: нет артикула или наименования`); } else ex ? out.updated++ : out.created++; return; }
        if (ex && ex.archived) run('UPDATE sto_parts_items SET archived=0 WHERE id=?', ex.id);
        const s = save(t, d, userId); if (!s.ok) { out.skipped++; out.errors.push(`Строка ${i + 2}: ${s.error}`); return; }
        ex ? out.updated++ : out.created++;
        if (ci.cross != null) for (const c of String(g(r, 'cross') || '').split(/[,;]/).map(x => x.trim()).filter(Boolean)) { const x = addCross(t, s.id, { article: c }); if (x.ok) out.crosses++; }
      });
    })();
    return Object.assign({ ok: true, dry: !!dry }, out);
  }

  return { groups, addGroup, renameGroup, deleteGroup, list, get, save, archive, restore, bulkGroup, addCross, removeCross, HEAD, exportRows, importRows, UNITS };
};
