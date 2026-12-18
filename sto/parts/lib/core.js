const ExcelJS = require('exceljs');
const { norm, num, looksLikeNumber, enc, dec, env } = require('./util');
const catalog = require('./catalog');
const abcp = require('./abcp');
const demo = require('./demo');

const ORDER_STATUSES = { new: 'Новая', sent: 'Отправлена', confirmed: 'Подтверждена', arrived: 'Пришла на склад', issued: 'Выдана клиенту', cancelled: 'Отменена' };
const ORDER_FLOW = ['new', 'sent', 'confirmed', 'arrived', 'issued'];

module.exports = function core(db, { notify } = {}) {
  const tx = fn => db.transaction(fn);
  const W = require('../v2/wh')(db);   // warehouses (09.12): sto_parts_items.qty stays the total, the per-warehouse split is in sto_parts_stock

  // ---------- warehouse ----------
  function upsertItem(t, it, { userId, demoFlag } = {}) {
    const article = String(it.article || '').trim(); if (!article) throw new Error('нет артикула');
    const an = norm(article), brand = String(it.brand || '').trim();
    const row = db.prepare('SELECT * FROM sto_parts_items WHERE tenant_id=? AND article_norm=? AND brand=?').get(t, an, brand);
    if (row) {
      const sets = {}; for (const k of ['name', 'category', 'cell', 'unit']) if (it[k] != null && it[k] !== '') sets[k] = String(it[k]);
      for (const k of ['min_qty', 'buy_price', 'sell_price']) if (it[k] != null && it[k] !== '') sets[k] = num(it[k]);
      sets.archived = 0;
      const ks = Object.keys(sets);
      db.prepare(`UPDATE sto_parts_items SET ${ks.map(k => k + '=?').join(',')}, updated_at=datetime('now') WHERE id=?`).run(...ks.map(k => sets[k]), row.id);
      return row.id;
    }
    const r = db.prepare(`INSERT INTO sto_parts_items (tenant_id,article,article_norm,brand,name,category,qty,min_qty,unit,cell,buy_price,sell_price,demo) VALUES (?,?,?,?,?,?,0,?,?,?,?,?,?)`)
      .run(t, article, an, brand, String(it.name || ''), String(it.category || ''), num(it.min_qty), String(it.unit || 'шт'), String(it.cell || ''), num(it.buy_price), num(it.sell_price), demoFlag ? 1 : 0);
    return Number(r.lastInsertRowid);
  }
  function move(t, itemId, type, qty, o = {}) {
    db.prepare(`INSERT INTO sto_parts_moves (tenant_id,item_id,type,qty,price,ref_type,ref_id,supplier,comment,user_id,wh_id,loc_id,at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,${o.at ? '?' : "datetime('now')"})`)
      .run(...[t, itemId, type, qty, num(o.price), o.refType || '', String(o.refId || ''), o.supplier || '', o.comment || '', o.userId || null, o.whId || null, o.locId || null, ...(o.at ? [o.at] : [])]);
  }
  const getItem = (t, id) => db.prepare('SELECT * FROM sto_parts_items WHERE id=? AND tenant_id=?').get(id, t);
  function listItems(t, { q = '', category = '', low = false, limit = 100, offset = 0, archived = 0, whId = 0, all: allItems = false } = {}) {
    const w = ['tenant_id=?', 'archived=?'], p = [t, archived ? 1 : 0];
    if (whId) { W.reconcile(t); if (!allItems) { w.push('id IN (SELECT item_id FROM sto_parts_stock WHERE tenant_id=? AND wh_id=? AND qty>0)'); p.push(t, +whId); } }
    if (category) { w.push('category=?'); p.push(category); }
    if (low) w.push('qty<=min_qty AND min_qty>0');
    const toks = String(q || '').trim().split(/\s+/).filter(Boolean);
    for (const tk of toks) { w.push('(article_norm LIKE ? OR LOWER(name) LIKE ? OR LOWER(brand) LIKE ? OR LOWER(cell) LIKE ?)'); const n = norm(tk); p.push('%' + (n || '\u0000') + '%', '%' + tk.toLowerCase() + '%', '%' + tk.toLowerCase() + '%', '%' + tk.toLowerCase() + '%'); }
    const where = w.join(' AND ');
    const total = db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(qty*buy_price),0) v FROM sto_parts_items WHERE ${where}`).get(...p);
    let rows = db.prepare(`SELECT * FROM sto_parts_items WHERE ${where} ORDER BY category, brand, article LIMIT ? OFFSET ?`).all(...p, limit, offset);
    if (whId) {   // per-warehouse view: qty - stock in this warehouse, qty_all - overall total
      const m = W.qtyMap(t, rows.map(r => r.id), whId), perWh = W.autoScope(t) === 'warehouse';
      rows = rows.map(r => ({ ...r, qty_all: r.qty, qty: m.get(r.id) || 0, min_qty: perWh ? W.minFor(t, r, whId) : r.min_qty }));
      const v = db.prepare(`SELECT COALESCE(SUM(s.qty*i.buy_price),0) v FROM sto_parts_stock s JOIN sto_parts_items i ON i.id=s.item_id WHERE s.tenant_id=? AND s.wh_id=? AND i.id IN (SELECT id FROM sto_parts_items WHERE ${where})`).get(t, +whId, ...p);
      return { rows, total: total.c, value: Math.round(v.v) };
    }
    return { rows, total: total.c, value: Math.round(total.v) };
  }
  function addIncome(t, { supplier = '', items = [], comment = '', userId, refType = '', refId = '', demoFlag = false, warehouseId, locationId } = {}) {
    if (!Array.isArray(items) || !items.length) throw new Error('нет позиций');
    const wh = warehouseId ? W.needWh(t, warehouseId).id : W.mainWh(t);
    return tx(() => {
      const out = [];
      for (const it of items) {
        const qty = num(it.qty); if (qty <= 0) throw new Error('количество должно быть больше 0: ' + it.article);
        const id = upsertItem(t, { ...it, buy_price: it.price != null && it.price !== '' ? it.price : it.buy_price }, { userId, demoFlag });
        W.reconcile(t, id);
        const locId = +it.locationId || +locationId || (it.cell ? W.locByName(t, wh, it.cell) : 0) || W.defaultLoc(t, id, wh);
        db.prepare("UPDATE sto_parts_items SET qty=qty+?, updated_at=datetime('now') WHERE id=?").run(qty, id);
        W.stockAdd(t, id, wh, locId, qty);
        move(t, id, 'income', qty, { price: it.price != null ? it.price : it.buy_price, supplier, comment, userId, refType, refId, whId: wh, locId });
        out.push({ id, article: it.article, qty, warehouseId: wh });
      }
      return { ok: true, items: out };
    })();
  }
  function writeOff(t, { itemId, article, brand = '', qty, refType = '', refId = '', comment = '', userId, warehouseId, locationId, postId, masterId, workorderId } = {}) {
    qty = num(qty); if (qty <= 0) throw new Error('количество должно быть больше 0');
    let it = itemId ? getItem(t, itemId) : db.prepare('SELECT * FROM sto_parts_items WHERE tenant_id=? AND article_norm=? AND archived=0 ORDER BY (brand=?) DESC LIMIT 1').get(t, norm(article), brand);
    if (!it) throw new Error('позиция не найдена на складе');
    W.reconcile(t, it.id); it = getItem(t, it.id);
    if (warehouseId) { W.needWh(t, warehouseId); const have = W.qtyIn(t, it.id, warehouseId); if (have < qty - 0.0005) throw new Error(`на складе «${W.whName(t, warehouseId)}» только ${have} ${it.unit} (${it.article})`); }
    else if (it.qty < qty) throw new Error(`на складе только ${it.qty} ${it.unit} (${it.article})`);
    const prefer = warehouseId ? [] : W.resolveWh(t, { postId, masterId, workorderId: workorderId || (refType === 'workorder' ? refId : '') });
    let taken = [];
    tx(() => { db.prepare("UPDATE sto_parts_items SET qty=qty-?, updated_at=datetime('now') WHERE id=?").run(qty, it.id);
      taken = W.take(t, it.id, qty, { whId: warehouseId, locId: locationId, prefer });
      for (const p of taken) move(t, it.id, 'writeoff', -p.qty, { price: it.sell_price, refType, refId, comment, userId, whId: p.wh_id, locId: p.loc_id }); })();
    const left = it.qty - qty;
    if (it.min_qty > 0 && left <= it.min_qty && notify) { try { notify(t, `Запчасти: «${it.name || it.article}» (${it.article}) на исходе — осталось ${left} ${it.unit}`); } catch {} }
    return { ok: true, id: it.id, article: it.article, left, warehouses: taken.map(p => ({ id: p.wh_id, qty: p.qty })) };
  }
  function adjust(t, id, qty, { userId, comment = 'Корректировка (инвентаризация)', warehouseId } = {}) {
    let it = getItem(t, id); if (!it) throw new Error('нет позиции'); qty = num(qty); if (qty < 0) throw new Error('остаток не может быть отрицательным');
    W.reconcile(t, id); it = getItem(t, id);
    const wh = warehouseId ? W.needWh(t, warehouseId).id : 0, cur = wh ? W.qtyIn(t, id, wh) : it.qty, d = W.R3(qty - cur);
    tx(() => {
      db.prepare("UPDATE sto_parts_items SET qty=qty+?, updated_at=datetime('now') WHERE id=?").run(d, id);
      if (d > 0) { const w = wh || W.mainWh(t), loc = W.defaultLoc(t, id, w); W.stockAdd(t, id, w, loc, d); move(t, id, 'adjust', d, { comment, userId, whId: w, locId: loc }); }
      else if (d < 0) for (const p of W.take(t, id, -d, { whId: wh || undefined, prefer: [W.mainWh(t)] })) move(t, id, 'adjust', -p.qty, { comment, userId, whId: p.wh_id, locId: p.loc_id });
    })();
    return { ok: true };
  }
  const movesOf = (t, id) => db.prepare('SELECT * FROM sto_parts_moves WHERE tenant_id=? AND item_id=? ORDER BY id DESC LIMIT 100').all(t, id);

  // ---------- search: own stock + crosses/analogs + applicability ----------
  function stockByNorms(t, norms, excludeIds = []) {
    const list = [...new Set(norms)].filter(Boolean); const out = [];
    for (let i = 0; i < list.length; i += 400) { const ch = list.slice(i, i + 400); out.push(...db.prepare(`SELECT * FROM sto_parts_items WHERE tenant_id=? AND archived=0 AND article_norm IN (${ch.map(() => '?').join(',')})`).all(t, ...ch)); }
    return out.filter(r => !excludeIds.includes(r.id));
  }
  async function searchStock(t, q, { withCatalog = true } = {}) {
    q = String(q || '').trim();
    const direct = listItems(t, { q, limit: 50 }).rows;
    const res = { q, direct, analogs: [], catalog: null };
    // own crosses from product cards (sto/cat): item found by an analog number; analogs of the found item are shown separately
    try {
      if (q) {
        const nq = norm(q), seen = new Set(direct.map(d => d.id)), extra = [];
        for (const r of db.prepare("SELECT i.* FROM sto_cat_crosses c JOIN sto_parts_items i ON i.id=c.item_id WHERE c.tenant_id=? AND i.archived=0 AND c.article_norm=?").all(t, nq)) if (!seen.has(r.id)) { seen.add(r.id); res.direct.push({ ...r, via: { n: q, b: 'кросс' } }); }
        for (const d of direct.slice(0, 10)) { for (const r of db.prepare("SELECT i.* FROM sto_cat_crosses c JOIN sto_parts_items i ON i.tenant_id=c.tenant_id AND i.article_norm=c.article_norm WHERE c.tenant_id=? AND c.item_id=? AND i.archived=0 AND i.id!=?").all(t, d.id, d.id)) if (!seen.has(r.id)) { seen.add(r.id); extra.push({ ...r, via: { n: d.article, b: 'кросс' } }); } for (const r of db.prepare("SELECT i.* FROM sto_cat_crosses c JOIN sto_parts_items i ON i.id=c.item_id WHERE c.tenant_id=? AND c.article_norm=? AND i.archived=0 AND i.id!=?").all(t, d.article_norm, d.id)) if (!seen.has(r.id)) { seen.add(r.id); extra.push({ ...r, via: { n: d.article, b: 'кросс' } }); } }
        res.analogs = extra;
      }
    } catch (e) { /* crosses table does not exist yet (cat module not connected) */ }
    if (!q || !withCatalog) return res;
    try {
      const c = await catalog.searchCatalog(q, { analogsLimit: 200, applLimit: 80 });
      res.catalog = { mode: c.mode, cards: c.cards.slice(0, 3), analogsTotal: c.analogs.length, applicability: c.applicability, error: c.error };
      let nums = [];
      if (c.mode === 'number') { nums = [...c.cards.map(x => ({ n: x.number, b: x.brand })), ...c.analogs.map(x => ({ n: x.number, b: x.brand }))]; }
      else if (c.mode === 'name') { /* search by name: catalog matches are highlighted if they are in stock */ nums = c.cards.map(x => ({ n: x.number, b: x.brand })); }
      const via = new Map(nums.map(x => [norm(x.n), x]));
      const found = stockByNorms(t, [...via.keys()], direct.map(d => d.id));
      { const ids = new Set(res.analogs.map(x => x.id)); res.analogs = [...res.analogs, ...found.filter(it => !ids.has(it.id)).map(it => ({ ...it, via: via.get(it.article_norm) }))].sort((a, b) => b.qty - a.qty); }
      if (c.mode === 'number' && !direct.length) { const dn = stockByNorms(t, [norm(q)]); if (dn.length) res.direct = dn; }
    } catch (e) { res.catalog = { error: e.message }; }
    return res;
  }

  // ---------- Excel/CSV import ----------
  const HEAD = { article: /артикул|номер|код|article|part|sku|парт/i, brand: /бренд|производ|марка|brand|maker/i, name: /назван|наименов|описан|товар|name|descr/i, qty: /кол[- ]?во|остаток|колич|qty|stock|наличие/i, cell: /ячейк|место|стеллаж|cell|location|полка/i, buy_price: /закуп|себест|опт|buy|cost/i, sell_price: /продаж|розн|цена|price|sell/i, category: /категор|групп|раздел|category/i, min_qty: /мин|min/i, days: /срок|дни|days|доставк/i };
  function detectCols(header) {
    const m = {}; header.forEach((h, i) => { const s = String(h || ''); for (const [k, re] of Object.entries(HEAD)) { if (m[k] == null && re.test(s)) { if (k === 'sell_price' && /закуп|себест|опт/i.test(s)) continue; m[k] = i; break; } } });
    return m;
  }
  function parseCsv(text) {
    const first = text.split(/\r?\n/, 1)[0] || ''; const d = [';', '\t', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) { const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true; else if (c === d) { row.push(cur); cur = ''; } else if (c === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; } else cur += c; }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(r => r.some(x => String(x).trim()));
  }
  async function readTable(buf, filename) {
    if (/\.xlsx$/i.test(filename || '')) {
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); const ws = wb.worksheets[0]; const rows = [];
      ws.eachRow(r => rows.push(r.values.slice(1).map(v => v == null ? '' : typeof v === 'object' ? (v.text || v.result || (v.richText ? v.richText.map(x => x.text).join('') : '')) : v)));
      return rows;
    }
    let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('windows-1251').decode(buf); }
    return parseCsv(text.replace(/^﻿/, ''));
  }
  async function parseTable(buf, filename) {
    const rows = await readTable(buf, filename); if (!rows.length) throw new Error('файл пустой');
    let hi = 0; for (let i = 0; i < Math.min(5, rows.length); i++) if (Object.keys(detectCols(rows[i])).length >= 2) { hi = i; break; }
    const cols = detectCols(rows[hi]);
    if (cols.article == null) { if (Object.keys(cols).length) throw new Error('не нашёл колонку «Артикул» в заголовке'); cols.article = 0; cols.name = 1; hi = -1; }
    const out = [];
    for (const r of rows.slice(hi + 1)) { const g = k => cols[k] != null ? r[cols[k]] : undefined; const article = String(g('article') || '').trim(); if (!article) continue;
      out.push({ article, brand: String(g('brand') || '').trim(), name: String(g('name') || '').trim(), category: String(g('category') || '').trim(), qty: num(g('qty')), cell: String(g('cell') || '').trim(), buy_price: g('buy_price'), sell_price: g('sell_price'), min_qty: g('min_qty'), days: num(g('days')) }); }
    return { items: out, columns: Object.keys(cols) };
  }
  async function importStock(t, buf, filename, { mode = 'add', userId, dry = false, warehouseId } = {}) {
    const wh = warehouseId ? W.needWh(t, warehouseId).id : W.mainWh(t);
    const { items, columns } = await parseTable(buf, filename);
    if (dry) return { ok: true, dry: true, count: items.length, columns, sample: items.slice(0, 8) };
    let created = 0, updated = 0;
    tx(() => { for (const it of items) {
      const had = db.prepare('SELECT id,qty FROM sto_parts_items WHERE tenant_id=? AND article_norm=? AND brand=?').get(t, norm(it.article), it.brand);
      const id = upsertItem(t, { ...it }, { userId }); had ? updated++ : created++;
      if (had) W.reconcile(t, id);
      const cur = had ? W.qtyIn(t, id, wh) : 0, target = mode === 'set' ? it.qty : cur + it.qty, delta = W.R3(target - cur);
      if (delta) {
        db.prepare("UPDATE sto_parts_items SET qty=qty+? WHERE id=?").run(delta, id);
        if (delta > 0) { const loc = (it.cell ? W.locByName(t, wh, it.cell) : 0) || W.defaultLoc(t, id, wh); W.stockAdd(t, id, wh, loc, delta); move(t, id, mode === 'set' ? 'adjust' : 'income', delta, { price: it.buy_price, comment: 'Импорт из файла ' + (filename || ''), userId, whId: wh, locId: loc }); }
        else for (const p of W.take(t, id, -delta, { whId: wh })) move(t, id, 'adjust', -p.qty, { price: it.buy_price, comment: 'Импорт из файла ' + (filename || ''), userId, whId: p.wh_id, locId: p.loc_id });
      }
    } })();
    return { ok: true, count: items.length, created, updated, columns };
  }

  // ---------- suppliers ----------
  const pubSupplier = s => ({ id: s.id, name: s.name, kind: s.kind, host: s.host, has_login: !!s.login_enc, markup_pct: s.markup_pct, delivery_note: s.delivery_note, contact: s.contact, api_orders: s.api_orders, active: s.active, demo: s.demo, prices_at: s.prices_at, rows: db.prepare('SELECT COUNT(*) c FROM sto_parts_price_rows WHERE supplier_id=?').get(s.id).c });
  const listSuppliers = t => db.prepare('SELECT * FROM sto_parts_suppliers WHERE tenant_id=? ORDER BY active DESC, name').all(t).map(pubSupplier);
  const getSupplier = (t, id) => db.prepare('SELECT * FROM sto_parts_suppliers WHERE id=? AND tenant_id=?').get(id, t);
  function saveSupplier(t, b, id) {
    const kind = ['abcp', 'price', 'manual'].includes(b.kind) ? b.kind : 'manual'; const name = String(b.name || '').trim(); if (!name) throw new Error('укажите название');
    if (kind === 'abcp' && !id && !b.demo && !b.host) throw new Error('для ABCP нужен адрес API (например id1234.public.api.abcp.ru)');
    const f = { name, kind, host: String(b.host || '').trim(), markup_pct: num(b.markup_pct), delivery_note: String(b.delivery_note || ''), contact: String(b.contact || ''), api_orders: b.api_orders ? 1 : 0, active: b.active === 0 || b.active === false ? 0 : 1, demo: b.demo ? 1 : 0 };
    if (id) {
      const s = getSupplier(t, id); if (!s) throw new Error('поставщик не найден');
      const sets = { ...f }; if (b.login) sets.login_enc = enc(b.login); if (b.psw) sets.psw_enc = enc(b.psw);
      const ks = Object.keys(sets); db.prepare(`UPDATE sto_parts_suppliers SET ${ks.map(k => k + '=?').join(',')} WHERE id=?`).run(...ks.map(k => sets[k]), id); return id;
    }
    return Number(db.prepare('INSERT INTO sto_parts_suppliers (tenant_id,name,kind,host,login_enc,psw_enc,markup_pct,delivery_note,contact,api_orders,active,demo) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(t, f.name, f.kind, f.host, enc(b.login || ''), enc(b.psw || ''), f.markup_pct, f.delivery_note, f.contact, f.api_orders, f.active, f.demo).lastInsertRowid);
  }
  const deleteSupplier = (t, id) => tx(() => { db.prepare('DELETE FROM sto_parts_price_rows WHERE supplier_id=? AND tenant_id=?').run(id, t); db.prepare('DELETE FROM sto_parts_suppliers WHERE id=? AND tenant_id=?').run(id, t); })();
  async function importPrices(t, id, buf, filename) {
    const s = getSupplier(t, id); if (!s) throw new Error('поставщик не найден');
    const { items } = await parseTable(buf, filename);
    tx(() => { db.prepare('DELETE FROM sto_parts_price_rows WHERE supplier_id=?').run(id);
      const ins = db.prepare('INSERT INTO sto_parts_price_rows (tenant_id,supplier_id,article,article_norm,brand,name,price,qty,days) VALUES (?,?,?,?,?,?,?,?,?)');
      for (const r of items) ins.run(t, id, r.article, norm(r.article), r.brand, r.name, num(r.sell_price != null && r.sell_price !== '' ? r.sell_price : r.buy_price), r.qty, r.days || 0);
      db.prepare("UPDATE sto_parts_suppliers SET prices_at=datetime('now') WHERE id=?").run(id); })();
    return { ok: true, rows: items.length };
  }
  async function testSupplier(t, id) {
    const s = getSupplier(t, id); if (!s) throw new Error('поставщик не найден');
    if (s.demo) return { ok: true, demo: true, message: 'Демо-поставщик: подключение имитируется' };
    if (s.kind !== 'abcp') return { ok: true, message: 'Ручной поставщик или прайс — проверка соединения не нужна' };
    return abcp.test({ host: s.host, login: dec(s.login_enc), psw: dec(s.psw_enc) });
  }

  // supplier prices/availability/lead times
  async function supplierSearch(t, q, { supplierIds } = {}) {
    q = String(q || '').trim(); if (!q) return { q, results: [], best: [] };
    const sups = db.prepare('SELECT * FROM sto_parts_suppliers WHERE tenant_id=? AND active=1').all(t).filter(s => !supplierIds || supplierIds.includes(s.id));
    let analogNorms = new Map(), card = null;
    if (looksLikeNumber(q)) { try { const c = await catalog.searchCatalog(q, { analogsLimit: 25, applLimit: 1 }); card = c.cards[0] || null; (c.analogs || []).slice(0, 25).forEach(a => analogNorms.set(norm(a.number), a)); } catch {} }
    const results = await Promise.all(sups.map(async s => {
      const base = { supplier: { id: s.id, name: s.name, kind: s.kind, demo: !!s.demo, delivery_note: s.delivery_note, contact: s.contact, canApi: s.kind === 'abcp' }, offers: [] };
      try {
        const mk = o => ({ ...o, base_price: o.price, price: Math.round(o.price * (1 + (s.markup_pct || 0) / 100)), supplier_id: s.id, supplier_name: s.name });
        if (s.kind === 'abcp') {
          const raw = s.demo ? demo.offers(s, q, card && card.minPrice ? Math.round(card.minPrice * 0.9) : 0) : await abcp.search({ host: s.host, login: dec(s.login_enc), psw: dec(s.psw_enc) }, q);
          base.offers = raw.map(mk);
        } else if (s.kind === 'price') {
          const nn = norm(q); const set = [nn, ...(analogNorms.keys())];
          const rows = db.prepare(`SELECT * FROM sto_parts_price_rows WHERE supplier_id=? AND article_norm IN (${set.map(() => '?').join(',')}) LIMIT 60`).all(s.id, ...set);
          base.offers = rows.map(r => mk({ brand: r.brand, article: r.article, name: r.name, price: r.price, qty: r.qty, days: r.days, itemKey: '', supplierCode: '', analog: r.article_norm !== nn }));
          if (!rows.length && !looksLikeNumber(q)) { const like = db.prepare('SELECT * FROM sto_parts_price_rows WHERE supplier_id=? AND LOWER(name) LIKE ? LIMIT 30').all(s.id, '%' + q.toLowerCase() + '%'); base.offers = like.map(r => mk({ brand: r.brand, article: r.article, name: r.name, price: r.price, qty: r.qty, days: r.days })); }
        }
      } catch (e) { base.error = e.message; }
      return base;
    }));
    const best = results.flatMap(r => r.offers).filter(o => o.qty > 0).sort((a, b) => a.price - b.price).slice(0, 5);
    return { q, card, results, best };
  }

  // ---------- supplier orders ----------
  const orderMode = s => !s ? 'request' : s.kind === 'abcp' && s.demo ? 'demo' : s.kind === 'abcp' && s.api_orders && env('STO_PARTS_REAL_ORDERS') === '1' ? 'api' : 'request';
  function logOrder(t, orderId, status, comment, userId) { db.prepare('INSERT INTO sto_parts_order_log (order_id,tenant_id,status,comment,user_id) VALUES (?,?,?,?,?)').run(orderId, t, status, comment || '', userId || null); }
  function requestText(o, items) {
    return `Заявка поставщику «${o.supplier_name}»` + (o.client ? `\nПод клиента: ${o.client}${o.phone ? ' ' + o.phone : ''}${o.car ? ', авто: ' + o.car : ''}` : '') + (o.booking_id ? `\nЗапись №${o.booking_id}` : '') + '\n' +
      items.map((i, k) => `${k + 1}. ${i.brand ? i.brand + ' ' : ''}${i.article}${i.name ? ' — ' + i.name : ''} — ${i.qty} шт` + (i.price ? ` × ${i.price} ₽` : '')).join('\n') + (o.comment ? `\nКомментарий: ${o.comment}` : '');
  }
  async function createSupplierOrder(t, b = {}) {
    const items = (b.items || []).map(i => ({ article: String(i.article || '').trim(), brand: String(i.brand || ''), name: String(i.name || ''), qty: num(i.qty) || 1, price: num(i.price), item_key: String(i.itemKey || i.item_key || ''), supplier_code: String(i.supplierCode || i.supplier_code || '') })).filter(i => i.article);
    if (!items.length) throw new Error('нет позиций в заказе');
    const s = b.supplierId ? getSupplier(t, b.supplierId) : null; if (b.supplierId && !s) throw new Error('поставщик не найден');
    if (!s && !String(b.supplierName || '').trim()) throw new Error('Выберите поставщика');   // audit 09.12
    const mode = orderMode(s), total = items.reduce((a, i) => a + i.qty * i.price, 0);
    const o = { supplier_name: s ? s.name : (b.supplierName || 'Поставщик не выбран'), client: b.client || '', phone: b.phone || '', car: b.car || '', booking_id: b.bookingId || '', comment: b.comment || '' };
    const id = tx(() => {
      const r = db.prepare('INSERT INTO sto_parts_orders (tenant_id,supplier_id,supplier_name,client,phone,booking_id,workorder_id,car,comment,status,mode,total,request_text,user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(t, s ? s.id : null, o.supplier_name, o.client, o.phone, o.booking_id, b.workorderId || '', o.car, o.comment, 'new', mode, total, requestText(o, items), b.userId || null);
      const oid = Number(r.lastInsertRowid);
      if (b.warehouseId && W.getWh(t, b.warehouseId)) db.prepare('UPDATE sto_parts_orders SET wh_id=? WHERE id=?').run(+b.warehouseId, oid);
      const ins = db.prepare('INSERT INTO sto_parts_order_items (order_id,tenant_id,article,brand,name,qty,price,item_key,supplier_code) VALUES (?,?,?,?,?,?,?,?,?)');
      for (const i of items) ins.run(oid, t, i.article, i.brand, i.name, i.qty, i.price, i.item_key, i.supplier_code);
      logOrder(t, oid, 'new', 'Заказ создан' + (mode === 'demo' ? ' (демо-режим, поставщику ничего не уходит)' : mode === 'request' ? ' (заявка: отправьте поставщику вручную)' : ''), b.userId);
      return oid;
    })();
    if (b.send !== false) { try { await sendOrder(t, id, { userId: b.userId }); } catch (e) { logOrder(t, id, 'new', 'Не отправлено: ' + e.message, b.userId); return { ok: true, id, mode, error: e.message }; } }
    return { ok: true, id, mode };
  }
  async function sendOrder(t, id, { userId } = {}) {
    const o = getOrder(t, id).order; if (!o) throw new Error('заказ не найден'); if (o.status !== 'new') throw new Error('заказ уже отправлен');
    const items = db.prepare('SELECT * FROM sto_parts_order_items WHERE order_id=?').all(id);
    if (o.mode === 'api') {
      const s = getSupplier(t, o.supplier_id); const r = await abcp.order({ host: s.host, login: dec(s.login_enc), psw: dec(s.psw_enc) }, items, o.comment);
      db.prepare("UPDATE sto_parts_orders SET status='sent', external_id=?, updated_at=datetime('now') WHERE id=?").run(r.externalId, id); logOrder(t, id, 'sent', 'Отправлен по API ABCP, № ' + r.externalId, userId);
    } else if (o.mode === 'demo') {
      const ext = 'DEMO-' + String(1000 + id * 7);
      db.prepare("UPDATE sto_parts_orders SET status='sent', external_id=?, updated_at=datetime('now') WHERE id=?").run(ext, id); logOrder(t, id, 'sent', 'Демо: имитация отправки по API, поставщику ничего не ушло (' + ext + ')', userId);
    } else logOrder(t, id, 'new', 'Заявка сформирована: скопируйте текст и отправьте поставщику, затем отметьте «Отправлена»', userId);
    return { ok: true };
  }
  function setOrderStatus(t, id, status, { comment = '', userId } = {}) {
    if (!ORDER_STATUSES[status]) throw new Error('неизвестный статус');
    const o = db.prepare('SELECT * FROM sto_parts_orders WHERE id=? AND tenant_id=?').get(id, t); if (!o) throw new Error('заказ не найден');
    db.prepare("UPDATE sto_parts_orders SET status=?, updated_at=datetime('now') WHERE id=?").run(status, id); logOrder(t, id, status, comment, userId);
    if (notify && ['confirmed', 'arrived', 'cancelled'].includes(status)) { try { notify(t, `Запчасти: заказ №${id} (${o.supplier_name}) — ${ORDER_STATUSES[status]}` + (o.client ? `, клиент ${o.client}` : '')); } catch {} }
    return { ok: true };
  }
  function receiveOrder(t, id, { userId } = {}) {
    const { order, items } = getOrder(t, id); if (!order) throw new Error('заказ не найден');
    const todo = items.filter(i => i.received < i.qty); if (!todo.length) throw new Error('всё уже принято на склад');
    addIncome(t, { supplier: order.supplier_name, userId, refType: 'order', refId: id, warehouseId: order.wh_id && W.getWh(t, order.wh_id) && !W.getWh(t, order.wh_id).archived ? order.wh_id : undefined, comment: 'Приход по заказу №' + id + (order.client ? ' (под клиента ' + order.client + ')' : ''), demoFlag: false,
      items: todo.map(i => ({ article: i.article, brand: i.brand, name: i.name, qty: i.qty - i.received, price: i.price })) });
    db.prepare('UPDATE sto_parts_order_items SET received=qty WHERE order_id=?').run(id);
    setOrderStatus(t, id, 'arrived', { comment: 'Принято на склад: ' + todo.length + ' поз.', userId });
    try { const h = global.__stoPartsHooks; if (h && h.afterReceive) h.afterReceive(t, id); } catch (e) { console.error('[sto-parts] afterReceive', e.message); }
    return { ok: true, received: todo.length };
  }
  function getOrder(t, id) {
    const order = db.prepare('SELECT * FROM sto_parts_orders WHERE id=? AND tenant_id=?').get(id, t); if (!order) return {};
    return { order, items: db.prepare('SELECT * FROM sto_parts_order_items WHERE order_id=?').all(id), log: db.prepare('SELECT * FROM sto_parts_order_log WHERE order_id=? ORDER BY id').all(id) };
  }
  function listOrders(t, { status = '', client = '', bookingId = '' } = {}) {
    const w = ['tenant_id=?'], p = [t]; if (status) { w.push('status=?'); p.push(status); } if (client) { w.push('(client LIKE ? OR phone LIKE ?)'); p.push('%' + client + '%', '%' + client + '%'); } if (bookingId) { w.push('booking_id=?'); p.push(String(bookingId)); }
    return db.prepare(`SELECT o.*, (SELECT COUNT(*) FROM sto_parts_order_items WHERE order_id=o.id) n FROM sto_parts_orders o WHERE ${w.join(' AND ')} ORDER BY id DESC LIMIT 200`).all(...p);
  }
  function addOrderComment(t, id, text, userId) { if (!db.prepare('SELECT 1 FROM sto_parts_orders WHERE id=? AND tenant_id=?').get(id, t)) throw new Error('заказ не найден'); logOrder(t, id, (db.prepare('SELECT status FROM sto_parts_orders WHERE id=?').get(id) || {}).status, String(text || '').slice(0, 1000), userId); return { ok: true }; }

  function stats(t) {
    const s = db.prepare("SELECT COUNT(*) items, COALESCE(SUM(qty),0) qty, COALESCE(SUM(qty*buy_price),0) value, SUM(CASE WHEN min_qty>0 AND qty<=min_qty THEN 1 ELSE 0 END) low FROM sto_parts_items WHERE tenant_id=? AND archived=0").get(t);
    const o = db.prepare("SELECT COUNT(*) c FROM sto_parts_orders WHERE tenant_id=? AND status IN ('new','sent','confirmed')").get(t);
    const cats = db.prepare("SELECT category c, COUNT(*) n FROM sto_parts_items WHERE tenant_id=? AND archived=0 GROUP BY category ORDER BY n DESC").all(t).filter(x => x.c);
    return { ...s, value: Math.round(s.value), openOrders: o.c, categories: cats, realOrders: env('STO_PARTS_REAL_ORDERS') === '1' };
  }
  return { upsertItem, listItems, getItem, addIncome, writeOff, adjust, movesOf, searchStock, importStock, parseTable, listSuppliers, saveSupplier, deleteSupplier, importPrices, testSupplier, getSupplier, supplierSearch, createSupplierOrder, sendOrder, setOrderStatus, receiveOrder, getOrder, listOrders, addOrderComment, stats, ORDER_STATUSES, ORDER_FLOW, catalog, W };
};
