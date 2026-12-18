// parts v2: price comparison (best price/lead time + STO markup), reservations for a work order, work order closing (write-off + act + postings),
// cells, stocktaking, minimum stock and auto-order. Uses the base core of the parts module (C).
const { norm, num } = require('../lib/util');
const r2 = x => Math.round((Number(x) || 0) * 100) / 100;
const DEF_TIERS = [{ upto: 1500, pct: 45 }, { upto: 6000, pct: 30 }, { upto: null, pct: 20 }];
const WMI = { XTA: 'LADA', XTT: 'UAZ', X9F: 'Ford', Z8N: 'Nissan', XW8: 'Volkswagen', XWE: 'Kia', X7L: 'Renault', X7M: 'Hyundai', Z94: 'Hyundai', KNA: 'Kia', KND: 'Kia', KMH: 'Hyundai', WVW: 'Volkswagen', WAU: 'Audi', WBA: 'BMW', WDB: 'Mercedes-Benz', VF1: 'Renault', VF3: 'Peugeot', VF7: 'Citroen', JTD: 'Toyota', JT2: 'Toyota', JN1: 'Nissan', JMZ: 'Mazda', TMB: 'Skoda', Z6F: 'Ford', XUF: 'Chevrolet', XUU: 'Chevrolet', SJN: 'Nissan', SAL: 'Land Rover', YV1: 'Volvo', W0L: 'Opel', VSS: 'SEAT', XTH: 'GAZ', X96: 'GAZ' };
const YEARS = 'ABCDEFGHJKLMNPRSTVWXY123456789';

module.exports = function v2(db, C, deps = {}) {
  const tx = fn => db.transaction(fn);
  const W = C.W;   // warehouses
  const acc = () => (deps.acc && deps.acc()) || null;
  const notify = (t, s) => { try { deps.notify && deps.notify(t, s); } catch { } };

  // ---------- settings ----------
  function settings(t) {
    const r = db.prepare('SELECT * FROM sto_parts_settings WHERE tenant_id=?').get(t) || {};
    let tiers = DEF_TIERS; try { const j = JSON.parse(r.markup_json || ''); if (Array.isArray(j) && j.length) tiers = j; } catch { }
    return { tiers, round_to: r.round_to != null ? r.round_to : 10, day_cost: r.day_cost != null ? r.day_cost : 50, prefer: r.prefer || 'balance', auto_mode: r.auto_mode || 'propose', auto_cover: r.auto_cover || 2, auto_scope: r.auto_scope === 'warehouse' ? 'warehouse' : 'total' };
  }
  function saveSettings(t, b) {
    const cur = settings(t); let tiers = cur.tiers;
    if (Array.isArray(b.tiers)) { tiers = b.tiers.map(x => ({ upto: x.upto === null || x.upto === '' || x.upto == null ? null : num(x.upto), pct: num(x.pct) })).filter(x => x.pct >= 0); tiers.sort((a, b) => (a.upto == null ? 1e18 : a.upto) - (b.upto == null ? 1e18 : b.upto)); if (!tiers.length) tiers = DEF_TIERS; }
    const f = { round_to: b.round_to != null ? Math.max(0, num(b.round_to)) : cur.round_to, day_cost: b.day_cost != null ? Math.max(0, num(b.day_cost)) : cur.day_cost, prefer: ['price', 'term', 'balance'].includes(b.prefer) ? b.prefer : cur.prefer, auto_mode: ['off', 'propose', 'draft'].includes(b.auto_mode) ? b.auto_mode : cur.auto_mode, auto_cover: b.auto_cover != null ? Math.max(1, num(b.auto_cover)) : cur.auto_cover };
    db.prepare(`INSERT INTO sto_parts_settings (tenant_id,markup_json,round_to,day_cost,prefer,auto_mode,auto_cover,updated_at) VALUES (?,?,?,?,?,?,?,datetime('now'))
      ON CONFLICT(tenant_id) DO UPDATE SET markup_json=excluded.markup_json, round_to=excluded.round_to, day_cost=excluded.day_cost, prefer=excluded.prefer, auto_mode=excluded.auto_mode, auto_cover=excluded.auto_cover, updated_at=datetime('now')`)
      .run(t, JSON.stringify(tiers), f.round_to, f.day_cost, f.prefer, f.auto_mode, f.auto_cover);
    if (['total', 'warehouse'].includes(b.auto_scope)) db.prepare('UPDATE sto_parts_settings SET auto_scope=? WHERE tenant_id=?').run(b.auto_scope, t);
    return settings(t);
  }
  function sellPrice(buy, st) {
    buy = Number(buy) || 0; if (buy <= 0) return 0;
    const tier = st.tiers.find(x => x.upto == null || buy <= x.upto) || st.tiers[st.tiers.length - 1];
    let p = buy * (1 + (tier ? tier.pct : 0) / 100); const rt = st.round_to;
    return rt > 0 ? Math.ceil(p / rt) * rt : r2(p);
  }

  // ---------- stock / reservations ----------
  const reservedOf = (t, id) => db.prepare("SELECT COALESCE(SUM(qty),0) q FROM sto_parts_reserves WHERE tenant_id=? AND item_id=? AND status='active'").get(t, id).q;
  function withReserve(t, rows, whId) {
    if (!rows.length) return rows;
    const m = new Map(db.prepare("SELECT item_id, SUM(qty) q FROM sto_parts_reserves WHERE tenant_id=? AND status='active' " + (whId ? 'AND wh_id=? ' : '') + 'GROUP BY item_id').all(...(whId ? [t, +whId] : [t])).map(r => [r.item_id, r.q]));
    return rows.map(r => { const rs = m.get(r.id) || 0; return { ...r, reserved: rs, available: r2(r.qty - rs) }; });
  }
  function stockList(t, o = {}) {
    const whId = +o.whId || 0;
    const r = C.listItems(t, { q: o.q, category: o.category, low: false, limit: Math.min(300, o.limit || 100), offset: o.offset || 0, whId });
    let rows = withReserve(t, r.rows, whId);
    if (!whId) { W.reconcile(t); const br = W.briefMap(t, rows.map(x => x.id)); rows = rows.map(x => br.has(x.id) ? { ...x, wh: br.get(x.id) } : x); }
    if (o.low) rows = rows.filter(x => x.min_qty > 0 && x.available <= x.min_qty);
    return { ...r, rows };
  }
  // whId: reserve strictly in this warehouse; without it - the default warehouse (work order post/mechanic -> main -> any with enough stock); if no single warehouse has enough - reserve "without warehouse"
  function reserve(t, itemId, woId, qty, whId) {
    qty = num(qty); if (qty <= 0) throw new Error('количество должно быть больше 0');
    W.reconcile(t, itemId);
    const it = C.getItem(t, itemId); if (!it) throw new Error('позиция не найдена на складе');
    const av = it.qty - reservedOf(t, itemId); if (av < qty - 0.0005) throw new Error(`свободно только ${r2(av)} ${it.unit} (всего ${it.qty}, в резерве ${r2(reservedOf(t, itemId))}): ${it.article}`);
    if (whId) { W.needWh(t, whId); const fr = W.freeIn(t, itemId, whId); if (fr < qty - 0.0005) throw new Error(`на складе «${W.whName(t, whId)}» свободно только ${r2(fr)} ${it.unit}: ${it.article}`); }
    else whId = W.pickForReserve(t, itemId, qty, W.resolveWh(t, { workorderId: woId }));
    return Number(db.prepare('INSERT INTO sto_parts_reserves (tenant_id,item_id,workorder_id,qty,wh_id) VALUES (?,?,?,?,?)').run(t, itemId, String(woId), qty, whId || null).lastInsertRowid);
  }
  // change the reservation warehouse of a work order line
  function setLineWh(t, lineId, whId) {
    const l = db.prepare('SELECT * FROM sto_parts_wo_lines WHERE id=? AND tenant_id=?').get(+lineId, t); if (!l || !l.reserve_id) throw new Error('у строки нет резерва');
    if (l.status !== 'reserved') throw new Error('склад можно менять только у деталей в резерве');
    const rs = db.prepare("SELECT * FROM sto_parts_reserves WHERE id=? AND status='active'").get(l.reserve_id); if (!rs) throw new Error('резерв уже снят');
    if (whId) { W.needWh(t, whId); const fr = W.freeIn(t, rs.item_id, whId) + (rs.wh_id === +whId ? rs.qty : 0); if (fr < rs.qty - 0.0005) throw new Error(`на складе «${W.whName(t, whId)}» свободно только ${r2(fr)}`); }
    db.prepare('UPDATE sto_parts_reserves SET wh_id=? WHERE id=?').run(whId ? +whId : null, rs.id); return { ok: true };
  }
  const release = (t, rid) => db.prepare("UPDATE sto_parts_reserves SET status='released', closed_at=datetime('now') WHERE id=? AND tenant_id=? AND status='active'").run(rid, t);

  // ---------- VIN ----------
  function decodeVin(vin) {
    vin = String(vin || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); if (vin.length !== 17 || /[IOQ]/.test(vin)) return { ok: false, error: 'VIN должен состоять из 17 символов (без I, O, Q)' };
    const wmi = vin.slice(0, 3); const make = WMI[wmi] || null; const yc = vin[9]; const yi = YEARS.indexOf(yc);
    const cur = new Date().getFullYear() + 1, y = yi < 0 ? null : (2010 + yi <= cur ? 2010 + yi : 1980 + yi);   // year cycle: take 2010-2039 if not in the future
    return { ok: true, vin, wmi, make, year: y && y <= new Date().getFullYear() + 1 ? y : null, note: make ? (y ? 'Год ориентировочный' : '') : 'Производитель по VIN не распознан — выберите вручную' };
  }

  // ---------- price comparison ----------
  async function pricing(t, q, { vin, make, supplierIds, inStockOnly = false } = {}) {
    const st = settings(t); q = String(q || '').trim();
    const v = vin ? decodeVin(vin) : null;
    if (!q) return { q, vin: v, offers: [], best: {}, errors: [], settings: st };
    const [own, sup] = await Promise.all([C.searchStock(t, q).catch(e => ({ direct: [], analogs: [], catalog: { error: e.message } })), C.supplierSearch(t, q, { supplierIds }).catch(e => ({ results: [], error: e.message }))]);
    const offers = [], errors = [];
    let ownRows = withReserve(t, [...(own.direct || []).map(x => ({ ...x, _an: false })), ...(own.analogs || []).map(x => ({ ...x, _an: true }))]);
    { W.reconcile(t); const br = W.briefMap(t, ownRows.map(x => x.id)); ownRows = ownRows.map(x => ({ ...x, wh: br.get(x.id) || null })); }
    const qn = norm(q);
    for (const i of ownRows) {
      if (i.available <= 0 && i.qty <= 0) continue;
      offers.push({ kind: 'stock', itemId: i.id, article: i.article, brand: i.brand, name: i.name, qty: i.available, stockQty: i.qty, reserved: i.reserved, cell: i.cell, wh: i.wh, days: 0, buy: i.buy_price, price: i.sell_price > 0 ? i.sell_price : sellPrice(i.buy_price, st), supplier: 'Свой склад', analog: i._an || (norm(i.article) !== qn && !!i._an) });
    }
    for (const r of sup.results || []) {
      if (r.error) errors.push((r.supplier && r.supplier.name) + ': ' + r.error);
      for (const o of r.offers || []) {
        const buy = Number(o.price) || 0; if (buy <= 0) continue;
        offers.push({ kind: 'supplier', supplierId: r.supplier.id, supplier: r.supplier.name, supplierKind: r.supplier.kind, canApi: !!r.supplier.canApi, demoSupplier: !!r.supplier.demo, article: o.article, brand: o.brand, name: o.name, qty: Number(o.qty) || 0, days: Number(o.days) || 0, buy, price: sellPrice(buy, st), analog: !!o.analog || (o.article && norm(o.article) !== qn), itemKey: o.itemKey || '', supplierCode: o.supplierCode || '', note: r.supplier.delivery_note || '' });
      }
      if (r.supplier && r.supplier.kind === 'manual') offers.push({ kind: 'manual', supplierId: r.supplier.id, supplier: r.supplier.name, supplierKind: 'manual', article: q, brand: '', name: 'Уточнить наличие по телефону', qty: 0, days: null, buy: 0, price: 0, analog: false, note: [r.supplier.delivery_note, r.supplier.contact].filter(Boolean).join(' · ') });
    }
    // scoring: price + lead time * cost per day; "best price" / "best lead time" / "optimum"
    const real = offers.filter(o => o.kind !== 'manual' && (o.qty > 0));
    const cand = real.filter(o => !o.analog).length ? real.filter(o => !o.analog) : real;
    const by = (arr, f) => arr.length ? arr.reduce((a, b) => f(b) < f(a) ? b : a) : null;
    const score = o => o.price + (o.days || 0) * st.day_cost;
    const bp = by(cand, o => o.price * 1000 + (o.days || 0)), bt = by(cand, o => (o.days || 0) * 1e7 + o.price), bb = by(cand, score);
    const key = o => o && (o.kind + ':' + (o.itemId || o.supplierId) + ':' + o.article + ':' + o.brand);
    offers.forEach(o => { const k = key(o); o.tags = [bp && key(bp) === k ? 'price' : '', bt && key(bt) === k ? 'term' : '', bb && key(bb) === k ? 'balance' : ''].filter(Boolean); o.margin = o.buy > 0 ? r2(o.price - o.buy) : null; });
    const sorted = offers.slice().sort((a, b) => (a.kind === 'manual') - (b.kind === 'manual') || a.analog - b.analog || (b.qty > 0) - (a.qty > 0) || score(a) - score(b));
    return { q, vin: v, card: sup.card || null, catalog: own.catalog || null, offers: sorted, best: { price: bp, term: bt, balance: bb, prefer: st.prefer }, errors, settings: st, ownCount: ownRows.length };
  }

  // ---------- work order: lines ----------
  function ensureWo(t, woId, info = {}) {
    const id = String(woId || '').trim(); if (!id) throw new Error('укажите номер заказ-наряда');
    db.prepare('INSERT OR IGNORE INTO sto_parts_wo (tenant_id,workorder_id,client,car,demo) VALUES (?,?,?,?,?)').run(t, id, info.client || '', info.car || '', info.demo ? 1 : 0);
    if (info.client || info.car) db.prepare("UPDATE sto_parts_wo SET client=COALESCE(NULLIF(?,''),client), car=COALESCE(NULLIF(?,''),car) WHERE tenant_id=? AND workorder_id=?").run(info.client || '', info.car || '', t, id);
    return id;
  }
  function addLine(t, woId, b = {}, { userId } = {}) {
    const id = ensureWo(t, woId, b); const w = db.prepare('SELECT status FROM sto_parts_wo WHERE tenant_id=? AND workorder_id=?').get(t, id);
    if (w.status === 'closed') throw new Error('наряд уже закрыт');
    const qty = num(b.qty) || 1; if (qty <= 0) throw new Error('количество должно быть больше 0');
    const st = settings(t);
    return tx(() => {
      if (b.itemId || b.kind === 'stock') {
        const it = C.getItem(t, +b.itemId); if (!it) throw new Error('позиция не найдена на складе');
        const rid = reserve(t, it.id, id, qty, +b.warehouseId || undefined);
        const price = b.price != null && b.price !== '' ? num(b.price) : (it.sell_price > 0 ? it.sell_price : sellPrice(it.buy_price, st));
        const lid = Number(db.prepare("INSERT INTO sto_parts_wo_lines (tenant_id,workorder_id,status,item_id,reserve_id,article,brand,name,qty,buy_price,sell_price,supplier_name,user_id,demo) VALUES (?,?,'reserved',?,?,?,?,?,?,?,?,'Свой склад',?,?)")
          .run(t, id, it.id, rid, it.article, it.brand, it.name, qty, it.buy_price, price, userId || null, b.demo ? 1 : 0).lastInsertRowid);
        return { ok: true, id: lid, status: 'reserved', reserved: qty };
      }
      if (!b.article) throw new Error('нет артикула');
      const buy = num(b.buy != null ? b.buy : b.buy_price), price = b.price != null && b.price !== '' ? num(b.price) : sellPrice(buy, st);
      const lid = Number(db.prepare("INSERT INTO sto_parts_wo_lines (tenant_id,workorder_id,status,article,brand,name,qty,buy_price,sell_price,supplier_id,supplier_name,days,item_key,supplier_code,user_id,demo) VALUES (?,?,'to_order',?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(t, id, String(b.article), b.brand || '', b.name || '', qty, buy, price, b.supplierId || null, b.supplier || b.supplierName || '', num(b.days), b.itemKey || '', b.supplierCode || '', userId || null, b.demo ? 1 : 0).lastInsertRowid);
      return { ok: true, id: lid, status: 'to_order' };
    })();
  }
  function removeLine(t, lineId) {
    const l = db.prepare('SELECT * FROM sto_parts_wo_lines WHERE id=? AND tenant_id=?').get(lineId, t); if (!l) throw new Error('строка не найдена');
    if (l.status === 'written_off') throw new Error('деталь уже списана');
    if (l.status === 'ordered') throw new Error('деталь уже заказана поставщику — отмените заказ в разделе «Заказы»');
    tx(() => { if (l.reserve_id) release(t, l.reserve_id); db.prepare("UPDATE sto_parts_wo_lines SET status='cancelled' WHERE id=?").run(lineId); })();
    return { ok: true };
  }
  function woState(t, woId) {
    const wo = db.prepare('SELECT * FROM sto_parts_wo WHERE tenant_id=? AND workorder_id=?').get(t, String(woId));
    const lines = db.prepare("SELECT l.*, r.wh_id wh_id, w.name wh_name FROM sto_parts_wo_lines l LEFT JOIN sto_parts_reserves r ON r.id=l.reserve_id LEFT JOIN sto_parts_wh w ON w.id=r.wh_id WHERE l.tenant_id=? AND l.workorder_id=? AND l.status<>'cancelled' ORDER BY l.id").all(t, String(woId));
    const sum = lines.reduce((a, l) => a + l.qty * l.sell_price, 0), cost = lines.reduce((a, l) => a + l.qty * l.buy_price, 0);
    return { wo: wo || null, lines, total: r2(sum), cost: r2(cost), margin: r2(sum - cost), pending: lines.filter(l => ['to_order', 'ordered'].includes(l.status)).length };
  }
  function listWo(t, { status = '' } = {}) {
    const rows = db.prepare(`SELECT w.*, (SELECT COUNT(*) FROM sto_parts_wo_lines l WHERE l.tenant_id=w.tenant_id AND l.workorder_id=w.workorder_id AND l.status<>'cancelled') n,
      (SELECT COALESCE(SUM(qty*sell_price),0) FROM sto_parts_wo_lines l WHERE l.tenant_id=w.tenant_id AND l.workorder_id=w.workorder_id AND l.status<>'cancelled') sum,
      (SELECT COUNT(*) FROM sto_parts_wo_lines l WHERE l.tenant_id=w.tenant_id AND l.workorder_id=w.workorder_id AND l.status IN ('to_order','ordered')) pending
      FROM sto_parts_wo w WHERE w.tenant_id=? ${status ? 'AND w.status=?' : ''} ORDER BY w.status='open' DESC, w.id DESC LIMIT 100`).all(...[t, ...(status ? [status] : [])]);
    return rows;
  }
  // order from suppliers everything in the work order that is "to order": one request per supplier, no payment
  async function orderForWo(t, woId, { userId } = {}) {
    const wo = db.prepare('SELECT * FROM sto_parts_wo WHERE tenant_id=? AND workorder_id=?').get(t, String(woId)); if (!wo) throw new Error('наряд не найден');
    const lines = db.prepare("SELECT * FROM sto_parts_wo_lines WHERE tenant_id=? AND workorder_id=? AND status='to_order'").all(t, String(woId)); if (!lines.length) throw new Error('нет деталей «к заказу»');
    const g = new Map(); for (const l of lines) { const k = l.supplier_id || 0; if (!g.has(k)) g.set(k, []); g.get(k).push(l); }
    const out = [];
    for (const [sid, ls] of g) {
      const r = await C.createSupplierOrder(t, { supplierId: sid || undefined, supplierName: ls[0].supplier_name, items: ls.map(l => ({ article: l.article, brand: l.brand, name: l.name, qty: l.qty, price: l.buy_price, itemKey: l.item_key, supplierCode: l.supplier_code })), client: wo.client, car: wo.car, workorderId: String(woId), comment: 'Под заказ-наряд №' + woId, userId });
      db.prepare(`UPDATE sto_parts_wo_lines SET status='ordered', order_id=? WHERE id IN (${ls.map(() => '?').join(',')})`).run(r.id, ...ls.map(l => l.id));
      out.push({ orderId: r.id, supplier: ls[0].supplier_name, mode: r.mode, lines: ls.length, error: r.error || null });
    }
    return { ok: true, orders: out };
  }
  // called after an order is received into the warehouse: work order lines become reservations
  function afterReceive(t, orderId) {
    const ls = db.prepare("SELECT * FROM sto_parts_wo_lines WHERE tenant_id=? AND order_id=? AND status='ordered'").all(t, orderId); if (!ls.length) return;
    for (const l of ls) {
      try {
        const it = db.prepare('SELECT * FROM sto_parts_items WHERE tenant_id=? AND article_norm=? AND archived=0 ORDER BY (brand=?) DESC LIMIT 1').get(t, norm(l.article), l.brand || ''); if (!it) continue;
        const ordWh = (db.prepare('SELECT wh_id FROM sto_parts_orders WHERE id=?').get(orderId) || {}).wh_id || undefined;
        let rid; try { rid = reserve(t, it.id, l.workorder_id, l.qty, ordWh); } catch (e) { rid = reserve(t, it.id, l.workorder_id, l.qty); }
        db.prepare("UPDATE sto_parts_wo_lines SET status='reserved', item_id=?, reserve_id=?, buy_price=CASE WHEN ?>0 THEN ? ELSE buy_price END WHERE id=?").run(it.id, rid, it.buy_price, it.buy_price, l.id);
        notify(t, `Запчасти: под наряд №${l.workorder_id} пришла деталь «${l.name || l.article}» — поставлена в резерв`);
      } catch (e) { notify(t, `Запчасти: под наряд №${l.workorder_id} пришла «${l.article}», но резерв не поставлен: ${e.message}`); }
    }
  }

  // ---------- closing a work order: write-off + act + postings ----------
  function closeWo(t, woId, b = {}, { userId } = {}) {
    const st = woState(t, woId); if (!st.wo) throw new Error('наряд не найден'); if (st.wo.status === 'closed') throw new Error('наряд уже закрыт');
    const open = st.lines.filter(l => l.status === 'reserved'), wait = st.lines.filter(l => ['to_order', 'ordered'].includes(l.status));
    if (wait.length && !b.skipPending) throw new Error(`не вся деталь на складе: ${wait.length} поз. ещё «к заказу»/«заказана». Дождитесь прихода или уберите строки (либо закройте без них)`);
    if (!open.length && !(b.works && b.works.length)) throw new Error('в наряде нет деталей к списанию');
    const client = String(b.client || st.wo.client || '').trim(), A = acc();
    if (b.createAct !== false && A && A.createAct && !client) throw new Error('укажите клиента для акта');
    return tx(() => {
      for (const l of open) {   // check first - so as not to write off halfway
        const it = C.getItem(t, l.item_id); if (!it || it.qty < l.qty) throw new Error(`на складе не хватает «${l.name || l.article}»: нужно ${l.qty}, есть ${it ? it.qty : 0}`);
      }
      for (const l of open) {
        const it = C.getItem(t, l.item_id);
        const rsv = l.reserve_id ? db.prepare('SELECT wh_id FROM sto_parts_reserves WHERE id=?').get(l.reserve_id) : null;
        C.writeOff(t, { itemId: l.item_id, qty: l.qty, refType: 'workorder', refId: String(woId), comment: 'Закрытие наряда №' + woId, userId, warehouseId: (rsv && rsv.wh_id) || undefined, workorderId: String(woId) });
        db.prepare("UPDATE sto_parts_reserves SET status='consumed', closed_at=datetime('now') WHERE id=?").run(l.reserve_id);
        db.prepare("UPDATE sto_parts_wo_lines SET status='written_off', buy_price=? WHERE id=?").run(it.buy_price || l.buy_price, l.id);
      }
      const done = db.prepare("SELECT * FROM sto_parts_wo_lines WHERE tenant_id=? AND workorder_id=? AND status='written_off'").all(t, String(woId));
      const sum = r2(done.reduce((a, l) => a + l.qty * l.sell_price, 0)), cost = r2(done.reduce((a, l) => a + l.qty * l.buy_price, 0));
      let act = null, actError = null;
      if (b.createAct !== false && A && A.createAct) {
        try {
          act = A.createAct(t, { client: { name: client, phone: b.phone || '' }, car: b.car || st.wo.car || '', plate: b.plate, vin: b.vin, bookingId: b.bookingId, comment: b.comment || 'Заказ-наряд №' + woId, writeOff: true, partsWrittenOff: true, date: b.date,
            works: (b.works || []).map(w => ({ name: w.name, qty: num(w.qty) || 1, price: num(w.price) })).filter(w => w.name),
            parts: done.map(l => ({ name: (l.name || l.article) + (l.brand ? ' ' + l.brand : ''), article: l.article, brand: l.brand, qty: l.qty, price: l.sell_price, cost: l.buy_price })).concat((b.extraParts || []).map(x => ({ name: x.name, qty: num(x.qty) || 1, price: num(x.price), cost: num(x.cost) }))) });
        } catch (e) { throw new Error('акт не создан (списание отменено): ' + e.message); }
      } else if (!A) actError = 'модуль бухгалтерии не подключён — акт и проводки не созданы';
      db.prepare("UPDATE sto_parts_wo SET status='closed', closed_at=datetime('now'), parts_sum=?, parts_cost=?, act_id=?, act_number=?, client=? WHERE tenant_id=? AND workorder_id=?").run(sum, cost, act ? act.id : null, act ? act.number : '', client, t, String(woId));
      return { ok: true, written: done.length, sum, cost, margin: r2(sum - cost), act, actError, entries: act ? 'Дт 62 Кт 90.1.2 (выручка), Дт 90.2 Кт 41 (себестоимость)' : null };
    })();
  }

  // ---------- cells ----------
  function syncCells(t) {
    const codes = db.prepare("SELECT DISTINCT cell c FROM sto_parts_items WHERE tenant_id=? AND archived=0 AND cell<>''").all(t).map(r => r.c);
    const ins = db.prepare('INSERT OR IGNORE INTO sto_parts_cells (tenant_id,code,zone) VALUES (?,?,?)');
    for (const c of codes) ins.run(t, c, (String(c).match(/^[A-Za-zА-Яа-я]+/) || [''])[0].toUpperCase());
  }
  function listCells(t) {
    syncCells(t);
    return db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM sto_parts_items i WHERE i.tenant_id=c.tenant_id AND i.cell=c.code AND i.archived=0) items,
      (SELECT COALESCE(SUM(qty),0) FROM sto_parts_items i WHERE i.tenant_id=c.tenant_id AND i.cell=c.code AND i.archived=0) qty FROM sto_parts_cells c WHERE c.tenant_id=? ORDER BY c.code`).all(t);
  }
  function saveCell(t, b) {
    const code = String(b.code || '').trim(); if (!code) throw new Error('укажите код ячейки');
    db.prepare('INSERT INTO sto_parts_cells (tenant_id,code,zone,note) VALUES (?,?,?,?) ON CONFLICT(tenant_id,code) DO UPDATE SET zone=excluded.zone, note=excluded.note').run(t, code, String(b.zone || ''), String(b.note || '')); return { ok: true };
  }
  function cellItems(t, code) { return withReserve(t, db.prepare("SELECT * FROM sto_parts_items WHERE tenant_id=? AND cell=? AND archived=0 ORDER BY article").all(t, code)); }
  function moveItem(t, itemId, cell, { userId } = {}) {
    const it = C.getItem(t, itemId); if (!it) throw new Error('позиция не найдена'); cell = String(cell || '').trim();
    tx(() => { db.prepare("UPDATE sto_parts_items SET cell=?, updated_at=datetime('now') WHERE id=?").run(cell, itemId);
      db.prepare("INSERT INTO sto_parts_moves (tenant_id,item_id,type,qty,comment,user_id) VALUES (?,?,'move',0,?,?)").run(t, itemId, `Перемещение: ${it.cell || '—'} → ${cell || '—'}`, userId || null);
      if (cell) db.prepare('INSERT OR IGNORE INTO sto_parts_cells (tenant_id,code,zone) VALUES (?,?,?)').run(t, cell, (cell.match(/^[A-Za-zА-Яа-я]+/) || [''])[0].toUpperCase()); W.relocate(t, itemId, cell); })();
    return { ok: true };
  }

  // ---------- stocktaking ----------
  // stocktaking by warehouse: expected = stock in the chosen warehouse (main by default); the main warehouse also shows zero-stock items
  function invStart(t, { title, scope = 'all', value = '', demo, warehouseId } = {}, { userId } = {}) {
    const wh = warehouseId ? W.needWh(t, warehouseId).id : W.mainWh(t), isMain = wh === W.mainWh(t); W.reconcile(t);
    const where = ['i.tenant_id=?', 'i.archived=0'], p = [t];
    if (scope === 'cell') { where.push('(i.cell LIKE ? OR i.id IN (SELECT s.item_id FROM sto_parts_stock s JOIN sto_parts_loc l ON l.id=s.loc_id WHERE s.wh_id=? AND l.name LIKE ?))'); p.push(String(value) + '%', wh, String(value) + '%'); }
    else if (scope === 'category') { where.push('i.category=?'); p.push(String(value)); }
    if (!isMain) { where.push('i.id IN (SELECT item_id FROM sto_parts_stock WHERE wh_id=? AND qty>0)'); p.push(wh); }
    const rows = db.prepare(`SELECT i.id, COALESCE((SELECT SUM(s.qty) FROM sto_parts_stock s WHERE s.item_id=i.id AND s.wh_id=?),0) qty FROM sto_parts_items i WHERE ${where.join(' AND ')}`).all(wh, ...p);
    if (!rows.length) throw new Error('в выбранной области нет позиций');
    return tx(() => {
      const id = Number(db.prepare('INSERT INTO sto_parts_inv (tenant_id,title,scope,scope_val,user_id,demo,wh_id) VALUES (?,?,?,?,?,?,?)').run(t, title || ('Инвентаризация · ' + W.whName(t, wh) + ' · ' + new Date().toISOString().slice(0, 10)), scope, String(value || ''), userId || null, demo ? 1 : 0, wh).lastInsertRowid);
      const ins = db.prepare('INSERT INTO sto_parts_inv_lines (inv_id,tenant_id,item_id,expected) VALUES (?,?,?,?)'); for (const r of rows) ins.run(id, t, r.id, r.qty);
      return { ok: true, id, lines: rows.length };
    })();
  }
  function invList(t) {
    return db.prepare(`SELECT v.*, (SELECT COUNT(*) FROM sto_parts_inv_lines l WHERE l.inv_id=v.id) n, (SELECT COUNT(*) FROM sto_parts_inv_lines l WHERE l.inv_id=v.id AND l.counted IS NOT NULL) counted,
      (SELECT COUNT(*) FROM sto_parts_inv_lines l WHERE l.inv_id=v.id AND l.counted IS NOT NULL AND l.counted<>l.expected) diffs, COALESCE(v.wh_id,(SELECT id FROM sto_parts_wh WHERE tenant_id=v.tenant_id AND is_main=1 AND archived=0)) wh, (SELECT name FROM sto_parts_wh w WHERE w.id=COALESCE(v.wh_id,(SELECT id FROM sto_parts_wh WHERE tenant_id=v.tenant_id AND is_main=1 AND archived=0))) wh_name FROM sto_parts_inv v WHERE v.tenant_id=? ORDER BY v.id DESC LIMIT 50`).all(t);
  }
  function invGet(t, id, { q = '', onlyOpen = false } = {}) {
    const inv = db.prepare('SELECT * FROM sto_parts_inv WHERE id=? AND tenant_id=?').get(id, t); if (!inv) throw new Error('инвентаризация не найдена');
    const w = ['l.inv_id=?']; const p = [id]; if (onlyOpen) w.push('l.counted IS NULL'); if (q) { w.push('(i.article_norm LIKE ? OR LOWER(i.name) LIKE ? OR LOWER(i.cell) LIKE ?)'); p.push('%' + norm(q) + '%', '%' + q.toLowerCase() + '%', '%' + q.toLowerCase() + '%'); }
    const lines = db.prepare(`SELECT l.*, i.article, i.brand, i.name, i.cell, i.unit, i.buy_price FROM sto_parts_inv_lines l JOIN sto_parts_items i ON i.id=l.item_id WHERE ${w.join(' AND ')} ORDER BY i.cell, i.article LIMIT 600`).all(...p);
    const sum = db.prepare('SELECT COUNT(*) n, SUM(counted IS NOT NULL) c, SUM(counted IS NOT NULL AND counted<expected) sh, SUM(counted IS NOT NULL AND counted>expected) ov FROM sto_parts_inv_lines WHERE inv_id=?').get(id);
    inv.wh_id = inv.wh_id || W.mainWh(t); inv.wh_name = W.whName(t, inv.wh_id);
    return { inv, lines, summary: sum };
  }
  function invCount(t, invId, lineId, counted, note) {
    const inv = db.prepare('SELECT status FROM sto_parts_inv WHERE id=? AND tenant_id=?').get(invId, t); if (!inv) throw new Error('инвентаризация не найдена'); if (inv.status !== 'open') throw new Error('инвентаризация закрыта');
    const v = counted === null || counted === '' ? null : num(counted); if (v !== null && v < 0) throw new Error('количество не может быть отрицательным');
    db.prepare('UPDATE sto_parts_inv_lines SET counted=?, note=COALESCE(?,note) WHERE id=? AND inv_id=? AND tenant_id=?').run(v, note == null ? null : String(note), lineId, invId, t); return { ok: true };
  }
  // closing: stock adjustments + postings (shortage Dr 91.2 Cr 41, surplus Dr 41 Cr 91.1)
  function invClose(t, id, { userId, post = true } = {}) {
    const inv = db.prepare('SELECT * FROM sto_parts_inv WHERE id=? AND tenant_id=?').get(id, t); if (!inv) throw new Error('инвентаризация не найдена'); if (inv.status !== 'open') throw new Error('уже закрыта');
    const A = acc();
    return tx(() => {
      const ls = db.prepare('SELECT l.*, i.buy_price, i.qty cur, i.article FROM sto_parts_inv_lines l JOIN sto_parts_items i ON i.id=l.item_id WHERE l.inv_id=? AND l.counted IS NOT NULL AND l.counted<>l.expected').all(id);
      const wh = inv.wh_id || W.mainWh(t); W.reconcile(t);
      let sh = 0, ov = 0;
      for (const l of ls) {
        const d = l.counted - l.expected, cw = W.qtyIn(t, l.item_id, wh), dd = W.R3(Math.max(0, cw + d) - cw);   // adjust the stock in the stocktaking warehouse
        db.prepare("UPDATE sto_parts_items SET qty=qty+?, updated_at=datetime('now') WHERE id=?").run(dd, l.item_id);
        let loc = null;
        if (dd > 0) { loc = W.defaultLoc(t, l.item_id, wh); W.stockAdd(t, l.item_id, wh, loc, dd); } else if (dd < 0) W.take(t, l.item_id, -dd, { whId: wh });
        db.prepare("INSERT INTO sto_parts_moves (tenant_id,item_id,type,qty,price,ref_type,ref_id,comment,user_id,wh_id,loc_id) VALUES (?,?,'adjust',?,?,'inventory',?,?,?,?,?)").run(t, l.item_id, d, l.buy_price, String(id), `Инвентаризация №${id} (${W.whName(t, wh)}): было ${l.expected}, по факту ${l.counted}`, userId || null, wh, loc);
        if (d < 0) sh += -d * l.buy_price; else ov += d * l.buy_price;
      }
      sh = r2(sh); ov = r2(ov); let posted = 0, note = '';
      if (post && A && A.postEntry) {
        try {
          const date = new Date().toISOString().slice(0, 10);
          if (sh > 0) { A.postEntry(t, { dt: '91.2', kt: '41', amount: sh, date, comment: `Недостача по инвентаризации №${id}` }); posted++; }
          if (ov > 0) { A.postEntry(t, { dt: '41', kt: '91.1', amount: ov, date, comment: `Излишек по инвентаризации №${id}` }); posted++; }
        } catch (e) { note = 'проводки не созданы: ' + e.message; }
      } else if (post && (sh > 0 || ov > 0)) note = 'бухгалтерия не подключена — проводки не созданы';
      db.prepare("UPDATE sto_parts_inv SET status='closed', closed_at=datetime('now'), short_sum=?, over_sum=?, posted=? WHERE id=?").run(sh, ov, posted, id);
      return { ok: true, corrected: ls.length, short_sum: sh, over_sum: ov, posted, note };
    })();
  }

  // ---------- minimum stock and auto-order ----------
  function incomingMap(t, whId) {
    const m = new Map(), main = W.mainWh(t);
    for (const r of db.prepare("SELECT oi.article, oi.brand, oi.qty-oi.received q, o.wh_id FROM sto_parts_order_items oi JOIN sto_parts_orders o ON o.id=oi.order_id WHERE oi.tenant_id=? AND o.status IN ('new','sent','confirmed') AND oi.qty>oi.received").all(t)) { if (whId && (r.wh_id || main) !== +whId) continue; m.set(norm(r.article), (m.get(norm(r.article)) || 0) + r.q); }
    return m;
  }
  // "per warehouse" mode: each item x warehouse pair has its own minimum (warehouse card -> "Min. stock"; for the main one - the general minimum of the item card)
  function lowByWh(t) {
    const st = settings(t); W.reconcile(t);
    const items = db.prepare('SELECT * FROM sto_parts_items WHERE tenant_id=? AND archived=0 AND (min_qty>0 OR id IN (SELECT item_id FROM sto_parts_wh_min WHERE tenant_id=?))').all(t, t);
    const whs = db.prepare('SELECT id,name FROM sto_parts_wh WHERE tenant_id=? AND archived=0 ORDER BY is_main DESC, id').all(t), out = [];
    for (const w of whs) {
      const inc = incomingMap(t, w.id);
      for (const i of items) {
        const min = W.minFor(t, i, w.id); if (!(min > 0)) continue;
        const q = W.qtyIn(t, i.id, w.id), rs = W.pinned(t, i.id, w.id), av = r2(q - rs); if (av > min) continue;
        const inn = inc.get(i.article_norm) || 0, need = Math.max(0, Math.ceil(Math.ceil(min * st.auto_cover) - av - inn));
        out.push({ ...i, qty: q, reserved: rs, available: av, min_qty: min, wh_id: w.id, wh_name: w.name, incoming: inn, need });
      }
    }
    return out.sort((a, b) => a.available - b.available);
  }
  function lowItems(t) {
    if (W.autoScope(t) === 'warehouse') return lowByWh(t);
    const inc = incomingMap(t), st = settings(t);
    const rows = withReserve(t, db.prepare("SELECT * FROM sto_parts_items WHERE tenant_id=? AND archived=0 AND min_qty>0").all(t));
    return rows.filter(i => i.available <= i.min_qty).map(i => { const inn = inc.get(i.article_norm) || 0; const target = Math.ceil(i.min_qty * st.auto_cover); const need = Math.max(0, Math.ceil(target - i.available - inn)); return { ...i, incoming: inn, need }; }).sort((a, b) => a.available - b.available);
  }
  async function autoPlan(t, { limit = 40 } = {}) {
    const st = settings(t); const low = lowItems(t).filter(i => i.need > 0).slice(0, limit); const plan = [];
    let idx = 0;
    const worker = async () => { while (idx < low.length) { const i = low[idx++]; let pick = null, alt = 0, err = null;
      try { const sr = await C.supplierSearch(t, i.article); const offs = (sr.results || []).flatMap(r => (r.offers || []).filter(o => o.qty > 0 && !o.analog && norm(o.article) === i.article_norm).map(o => ({ ...o, supplierKind: r.supplier.kind, canApi: r.supplier.canApi })));
        alt = offs.length; const sc = o => st.prefer === 'price' ? o.price * 1000 + (o.days || 0) : st.prefer === 'term' ? (o.days || 0) * 1e7 + o.price : o.price + (o.days || 0) * st.day_cost;
        pick = offs.length ? offs.reduce((a, b) => sc(b) < sc(a) ? b : a) : null; } catch (e) { err = e.message; }
      plan.push({ wh_id: i.wh_id || null, wh_name: i.wh_name || '', itemId: i.id, article: i.article, brand: i.brand, name: i.name, cell: i.cell, qty: i.qty, reserved: i.reserved, available: i.available, min_qty: i.min_qty, incoming: i.incoming, need: Math.min(i.need, pick && pick.qty ? Math.max(1, pick.qty) : i.need), wanted: i.need, offer: pick ? { supplierId: pick.supplier_id, supplier: pick.supplier_name, price: pick.price, days: pick.days, qty: pick.qty, brand: pick.brand, itemKey: pick.itemKey, supplierCode: pick.supplierCode } : null, offers: alt, error: err }); } };
    await Promise.all([worker(), worker(), worker(), worker()]);
    plan.sort((a, b) => a.available - b.available);
    return { ok: true, total: lowItems(t).length, plan, settings: st };
  }
  async function autoCreate(t, { items, send = true, mode = 'manual' } = {}, { userId } = {}) {
    const sel = (items || []).filter(x => x.offer && x.offer.supplierId && x.need > 0); if (!sel.length) throw new Error('нечего заказывать: нет поставщика с наличием');
    const g = new Map(); for (const x of sel) { const k = x.offer.supplierId + '|' + (x.wh_id || 0); if (!g.has(k)) g.set(k, []); g.get(k).push(x); }
    const out = [];
    for (const [gk, xs] of g) {
      const sid = +gk.split('|')[0], whId = xs[0].wh_id || undefined;
      const r = await C.createSupplierOrder(t, { warehouseId: whId, supplierId: sid, items: xs.map(x => ({ article: x.article, brand: x.offer.brand || x.brand, name: x.name, qty: x.need, price: x.offer.price, itemKey: x.offer.itemKey, supplierCode: x.offer.supplierCode })), comment: 'Автозаказ по минимальным остаткам', send, userId });
      out.push({ orderId: r.id, supplierId: sid, warehouseId: whId || null, mode: r.mode, items: xs.length, error: r.error || null });
    }
    db.prepare('INSERT INTO sto_parts_auto_log (tenant_id,mode,orders,items,comment) VALUES (?,?,?,?,?)').run(t, mode, out.map(o => o.orderId).join(','), sel.length, 'Автозаказ');
    return { ok: true, orders: out };
  }
  // background "draft" mode: every few hours it collects order drafts (not sent), the owner gets a notification
  async function autoTick() {
    const ts = db.prepare("SELECT tenant_id t FROM sto_parts_settings WHERE auto_mode='draft'").all();
    for (const { t } of ts) {
      try {
        const mainWh = W.mainWh(t), open = db.prepare("SELECT oi.article, o.wh_id FROM sto_parts_order_items oi JOIN sto_parts_orders o ON o.id=oi.order_id WHERE o.tenant_id=? AND o.status='new' AND o.comment LIKE 'Автозаказ%'").all(t).map(r => norm(r.article) + '|' + (r.wh_id || mainWh));
        const p = await autoPlan(t, { limit: 40 }); const items = p.plan.filter(x => !open.includes(norm(x.article) + '|' + (x.wh_id || mainWh)));
        if (!items.length) continue;
        const r = await autoCreate(t, { items, send: false, mode: 'draft' });
        notify(t, `Запчасти: на исходе ${items.length} поз. — создано черновиков заказов поставщикам: ${r.orders.length}. Проверьте в разделе «Заказы».`);
      } catch (e) { console.error('[sto-parts] autoTick', t, e.message); }
    }
  }

  function summary(t) {
    const low = lowItems(t), res = db.prepare("SELECT COALESCE(SUM(qty),0) q, COUNT(DISTINCT item_id) n FROM sto_parts_reserves WHERE tenant_id=? AND status='active'").get(t);
    return { low: low.length, lowNeed: low.filter(i => i.need > 0).length, reservedQty: res.q, reservedItems: res.n, openWo: db.prepare("SELECT COUNT(*) c FROM sto_parts_wo WHERE tenant_id=? AND status='open'").get(t).c, openInv: db.prepare("SELECT COUNT(*) c FROM sto_parts_inv WHERE tenant_id=? AND status='open'").get(t).c };
  }

  return { W, setLineWh, lowByWh, settings, saveSettings, sellPrice, withReserve, stockList, reserve, release, reservedOf, decodeVin, pricing, addLine, removeLine, woState, listWo, orderForWo, afterReceive, closeWo, listCells, saveCell, cellItems, moveItem, invStart, invList, invGet, invCount, invClose, lowItems, autoPlan, autoCreate, autoTick, summary, ensureWo };
};
