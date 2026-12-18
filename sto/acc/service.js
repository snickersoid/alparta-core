// Accounting business logic. Every function takes tenantId as its first argument.
'use strict';
const { r2, today, isDate, lines } = require('./util');
const makeLedger = require('./ledger');

const DEF_CATS = {
  income: ['Оплата работ', 'Продажа запчастей', 'Аванс клиента', 'Прочий приход'],
  expense: ['Закупка запчастей', 'Зарплата', 'Аренда', 'Коммунальные и связь', 'Инструмент и расходники', 'Налоги и взносы', 'Реклама', 'Прочий расход']
};
const DEF_SETTINGS = { name: '', form: 'ИП', inn: '', kpp: '', ogrn: '', address: '', phone: '', email: '', director: '', bank: '', bik: '', corr: '', account: '', vat: 0, act_prefix: 'А', inv_prefix: 'С', sign_name: '', tax_mode: 'patent', cat_v2: 0 };

module.exports = function service(db, hooks) {
  hooks = hooks || {};   // { parts: ()=>partsApi|null, crm: ()=>crmApi|null }
  const q = (sql, ...a) => db.prepare(sql).all(...a);
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const tx = fn => db.transaction(fn)();
  const L = makeLedger(db);   // double entry: chart of accounts, postings, reports

  function ensureDefaults(t) {
    if (!one('SELECT 1 x FROM sto_acc_accounts WHERE tenant_id=?', t)) {
      for (const [n, k] of [['Касса (наличные)', 'cash'], ['Расчётный счёт', 'bank'], ['Карта', 'card']]) run('INSERT INTO sto_acc_accounts(tenant_id,name,kind) VALUES (?,?,?)', t, n, k);
    }
    if (!one('SELECT 1 x FROM sto_acc_categories WHERE tenant_id=?', t)) {
      for (const ty of ['income', 'expense']) for (const n of DEF_CATS[ty]) run('INSERT INTO sto_acc_categories(tenant_id,name,type) VALUES (?,?,?)', t, n, ty);
    }
    L.ensureCoa(t);
  }
  function getSettings(t) { const r = one('SELECT data FROM sto_acc_settings WHERE tenant_id=?', t); let d = {}; try { d = JSON.parse(r && r.data || '{}'); } catch {} return { ...DEF_SETTINGS, ...d }; }
  function saveSettings(t, patch) {
    const cur = getSettings(t); const next = { ...cur };
    for (const k of Object.keys(DEF_SETTINGS)) if (patch[k] !== undefined) next[k] = k === 'vat' ? Number(patch[k]) || 0 : k === 'cat_v2' ? next[k] : k === 'tax_mode' ? (['patent', 'usn_income', 'usn_dr'].includes(patch[k]) ? patch[k] : next[k]) : String(patch[k]).slice(0, 300);
    run('INSERT INTO sto_acc_settings(tenant_id,data) VALUES (?,?) ON CONFLICT(tenant_id) DO UPDATE SET data=excluded.data', t, JSON.stringify(next));
    return next;
  }

  // ---------- reference data
  function accounts(t) { ensureDefaults(t); return q('SELECT * FROM sto_acc_accounts WHERE tenant_id=? AND archived=0 ORDER BY id', t); }
  function addAccount(t, { name, kind, opening }) {
    if (!name) throw new Error('Укажите название счёта');
    const k = ['cash', 'bank', 'card'].includes(kind) ? kind : 'bank';
    const id = run('INSERT INTO sto_acc_accounts(tenant_id,name,kind,opening) VALUES (?,?,?,?)', t, String(name).slice(0, 80), k, r2(opening)).lastInsertRowid;
    L.syncOpening(t, id);
    return one('SELECT * FROM sto_acc_accounts WHERE id=?', id);
  }
  function setOpening(t, id, opening) { run('UPDATE sto_acc_accounts SET opening=? WHERE id=? AND tenant_id=?', r2(opening), id, t); L.syncOpening(t, id); }
  function categories(t) { ensureDefaults(t); return q('SELECT * FROM sto_acc_categories WHERE tenant_id=? AND archived=0 ORDER BY type, sort, id', t); }
  function addCategory(t, { name, type }) {
    if (!name) throw new Error('Укажите название категории');
    const ty = type === 'income' ? 'income' : 'expense';
    const ex = one('SELECT * FROM sto_acc_categories WHERE tenant_id=? AND type=? AND lower(name)=lower(?)', t, ty, name);
    if (ex) return ex;
    return one('SELECT * FROM sto_acc_categories WHERE id=?', run('INSERT INTO sto_acc_categories(tenant_id,name,type) VALUES (?,?,?)', t, String(name).slice(0, 80), ty).lastInsertRowid);
  }
  function counterparties(t) { return q('SELECT * FROM sto_acc_counterparties WHERE tenant_id=? ORDER BY name COLLATE NOCASE', t); }
  function findOrCreateCp(t, name, kind, extra) {
    name = String(name || '').trim().slice(0, 150); if (!name) return null;
    let cp = one('SELECT * FROM sto_acc_counterparties WHERE tenant_id=? AND lower(name)=lower(?) AND kind=?', t, name, kind);
    if (!cp) {
      const id = run('INSERT INTO sto_acc_counterparties(tenant_id,name,kind,inn,phone,address) VALUES (?,?,?,?,?,?)', t, name, kind, (extra && extra.inn) || null, (extra && extra.phone) || null, (extra && extra.address) || null).lastInsertRowid;
      cp = one('SELECT * FROM sto_acc_counterparties WHERE id=?', id);
    } else if (extra) {
      const upd = {}; for (const k of ['inn', 'phone', 'address']) if (extra[k] && !cp[k]) upd[k] = extra[k];
      if (Object.keys(upd).length) { run(`UPDATE sto_acc_counterparties SET ${Object.keys(upd).map(k => k + '=?').join(',')} WHERE id=?`, ...Object.values(upd), cp.id); cp = one('SELECT * FROM sto_acc_counterparties WHERE id=?', cp.id); }
    }
    return cp;
  }
  function saveCp(t, b) {
    const kind = b.kind === 'supplier' ? 'supplier' : 'client';
    if (b.id) { run('UPDATE sto_acc_counterparties SET name=?,kind=?,inn=?,phone=?,address=? WHERE id=? AND tenant_id=?', b.name, kind, b.inn || null, b.phone || null, b.address || null, b.id, t); return one('SELECT * FROM sto_acc_counterparties WHERE id=?', b.id); }
    return findOrCreateCp(t, b.name, kind, b);
  }

  // ---------- money
  function resolveAccount(t, a) {
    const list = accounts(t);
    if (a == null || a === '') return list.find(x => x.kind === 'cash') || list[0];
    if (/^\d+$/.test(String(a))) { const x = list.find(x => x.id === +a); if (x) return x; }
    const s = String(a).toLowerCase();
    const kmap = { нал: 'cash', касса: 'cash', cash: 'cash', безнал: 'bank', счет: 'bank', счёт: 'bank', bank: 'bank', карта: 'card', card: 'card' };
    for (const k of Object.keys(kmap)) if (s.startsWith(k)) { const x = list.find(x => x.kind === kmap[k]); if (x) return x; }
    return list.find(x => x.name.toLowerCase().includes(s)) || list[0];
  }
  // parsing of operation input (shared by saving and the "which postings will be made" hint)
  function prepOp(t, o, create) {
    ensureDefaults(t);
    const type = o.type === 'expense' ? 'expense' : (o.type === 'income' ? 'income' : null);
    if (!type) throw new Error('Тип операции: приход или расход');
    const amount = r2(o.amount); if (!(amount > 0)) throw new Error('Сумма должна быть больше нуля');
    const date = isDate(o.date) ? o.date : today();
    const acc = resolveAccount(t, o.account != null ? o.account : o.account_id);
    let cp = null, cpName = o.counterparty ? String(o.counterparty).trim() : (o.cp_name || '');
    if (o.cp_id) { cp = one('SELECT * FROM sto_acc_counterparties WHERE id=? AND tenant_id=?', o.cp_id, t); if (cp) cpName = cp.name; }
    else if (cpName) cp = create ? findOrCreateCp(t, cpName, type === 'expense' ? 'supplier' : 'client')
      : one('SELECT * FROM sto_acc_counterparties WHERE tenant_id=? AND lower(name)=lower(?) AND kind=?', t, cpName, type === 'expense' ? 'supplier' : 'client');
    const category = o.category ? String(o.category).slice(0, 80) : (type === 'income' ? 'Прочий приход' : 'Прочий расход');
    return { type, amount, date, acc, cp, cpName, category };
  }
  function postOp(t, op) {
    const acc = one('SELECT * FROM sto_acc_accounts WHERE id=? AND tenant_id=?', op.account_id, t) || resolveAccount(t, null);
    const lines_ = L.planOp(t, { type: op.type, amount: op.amount, doc_type: op.doc_type, cp_id: op.cp_id, category: op.category, gl: op.gl, acc });
    L.post(t, { date: op.date, doc_type: 'op', doc_id: op.id, doc_label: (op.type === 'income' ? 'Приход' : 'Расход') + ' №' + op.id + (op.category ? ' · ' + op.category : ''), comment: op.comment, cp_id: op.cp_id, source: op.source || 'ui', demo: op.demo }, lines_);
    run('UPDATE sto_acc_ops SET posted=1 WHERE id=?', op.id);
  }
  function addOperation(t, o) {
    return tx(() => {
      const p = prepOp(t, o, true);
      addCategory(t, { name: p.category, type: p.type });
      const id = run('INSERT INTO sto_acc_ops(tenant_id,date,type,amount,account_id,category,cp_id,cp_name,comment,doc_type,doc_id,source,demo) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
        t, p.date, p.type, p.amount, p.acc.id, p.category, p.cp && p.cp.id || null, p.cpName || null, o.comment ? String(o.comment).slice(0, 500) : null, o.doc_type || null, o.doc_id || null, o.source || 'api', o.demo ? 1 : 0).lastInsertRowid;
      postOp(t, { ...one('SELECT * FROM sto_acc_ops WHERE id=?', id), gl: o.gl });
      return one('SELECT * FROM sto_acc_ops WHERE id=?', id);
    });
  }
  // hint: which postings the operation will make (saves nothing)
  function previewOp(t, o) {
    const p = prepOp(t, { ...o, amount: r2(o.amount) > 0 ? o.amount : 1 }, false);
    const doc_type = o.doc_type || null;
    return { lines: L.describe(t, L.planOp(t, { type: p.type, amount: r2(o.amount) > 0 ? p.amount : 0.01, doc_type, cp_id: p.cp && p.cp.id, category: p.category, gl: o.gl, acc: p.acc })), amount_set: r2(o.amount) > 0 };
  }
  function deleteOp(t, id) { return tx(() => { L.storno(t, 'op', id); return run('DELETE FROM sto_acc_ops WHERE id=? AND tenant_id=?', id, t).changes; }); }
  function listOps(t, f) {
    f = f || {}; const w = ['o.tenant_id=?'], a = [t];
    if (f.from) { w.push('o.date>=?'); a.push(f.from); } if (f.to) { w.push('o.date<=?'); a.push(f.to); }
    if (f.type) { w.push('o.type=?'); a.push(f.type); } if (f.account) { w.push('o.account_id=?'); a.push(+f.account); }
    if (f.category) { w.push('o.category=?'); a.push(f.category); } if (f.cp) { w.push('o.cp_id=?'); a.push(+f.cp); }
    if (f.q) { w.push('(o.comment LIKE ? OR o.cp_name LIKE ? OR o.category LIKE ?)'); const s = '%' + f.q + '%'; a.push(s, s, s); }
    return q(`SELECT o.*, a.name account_name, a.kind account_kind FROM sto_acc_ops o LEFT JOIN sto_acc_accounts a ON a.id=o.account_id WHERE ${w.join(' AND ')} ORDER BY o.date DESC, o.id DESC LIMIT ${Math.min(+f.limit || 500, 5000)}`, ...a);
  }
  function balance(t) { ensureDefaults(t); return L.balance(t); }

  // ---------- acts / invoices
  function nextNumber(t, kind, date) {
    const st = getSettings(t); const y = String(date || today()).slice(0, 4);
    const pre = (kind === 'invoice' ? st.inv_prefix : st.act_prefix) || (kind === 'invoice' ? 'С' : 'А');
    const rows = q('SELECT number FROM sto_acc_acts WHERE tenant_id=? AND kind=? AND date LIKE ?', t, kind, y + '%');
    let max = 0; for (const r of rows) { const m = String(r.number).match(/(\d+)$/); if (m) max = Math.max(max, +m[1]); }
    return `${pre}-${y}-${String(max + 1).padStart(4, '0')}`;
  }
  function actRow(r) {
    if (!r) return null; const paid = r2(one("SELECT coalesce(sum(amount),0) v FROM sto_acc_ops WHERE tenant_id=? AND doc_type='act' AND doc_id=? AND type='income'", r.tenant_id, r.id).v);
    const base = r.kind === 'invoice' && r.base_act_id ? one('SELECT number FROM sto_acc_acts WHERE id=?', r.base_act_id) : null;
    let basePaid = 0; if (r.kind === 'invoice') basePaid = r2(one("SELECT coalesce(sum(amount),0) v FROM sto_acc_ops WHERE tenant_id=? AND doc_type='act' AND doc_id IN (?,?) AND type='income'", r.tenant_id, r.id, r.base_act_id || 0).v);
    const p = r.kind === 'invoice' ? basePaid : paid;
    return { ...r, works: lines(r.works, 'works'), parts: lines(r.parts, 'parts'), paid: p, due: r2(r.total - p), status: p >= r.total && r.total > 0 ? 'paid' : (p > 0 ? 'partial' : 'unpaid'), base_number: base && base.number || null, url: `/sto/api/acc/acts/${r.id}/pdf` };
  }
  function getAct(t, id) { return actRow(one('SELECT * FROM sto_acc_acts WHERE id=? AND tenant_id=?', id, t)); }
  function listActs(t, f) {
    f = f || {}; const w = ['tenant_id=?'], a = [t];
    if (f.kind) { w.push('kind=?'); a.push(f.kind); } if (f.from) { w.push('date>=?'); a.push(f.from); } if (f.to) { w.push('date<=?'); a.push(f.to); }
    if (f.cp) { w.push('cp_id=?'); a.push(+f.cp); }
    return q(`SELECT * FROM sto_acc_acts WHERE ${w.join(' AND ')} ORDER BY date DESC, id DESC LIMIT 500`, ...a).map(actRow);
  }
  // part cost: from the act line, stub stock, the last receipt invoice, the parts stock
  function costOf(t, p) {
    if (+p.cost > 0) return r2(p.cost);
    if (p.stockId) { const s_ = one('SELECT cost FROM sto_acc_stock WHERE id=? AND tenant_id=?', p.stockId, t); if (s_ && s_.cost > 0) return s_.cost; }
    const art = String(p.article || '').trim().toLowerCase(), br = String(p.brand || '').trim().toLowerCase();
    if (art) {
      for (const sp of q('SELECT items FROM sto_acc_supplies WHERE tenant_id=? ORDER BY date DESC, id DESC LIMIT 300', t))
        for (const it of lines(sp.items, 'parts')) if (String(it.article || '').trim().toLowerCase() === art && (!br || !it.brand || String(it.brand).toLowerCase() === br) && it.price > 0) return it.price;
      try { const r = one('SELECT buy_price FROM sto_parts_items WHERE tenant_id=? AND lower(article)=? AND buy_price>0 ORDER BY (lower(brand)=?) DESC LIMIT 1', t, art, br); if (r) return r.buy_price; } catch (e) { /* no parts stock */ }
    }
    return 0;
  }
  // act postings: Dr 62 Cr 90.1.x (revenue, VAT separately), Dr 90.2 Cr 41 (cost of written-off parts)
  function postAct(t, a, withCost) {
    const v = Number(a.vat_rate) || 0, split = g => { const vat = v > 0 ? r2(g * v / (100 + v)) : 0; return [r2(g - vat), vat]; };
    const [nw, vw] = split(a.total_works), [np, vp] = split(a.total_parts), vat = r2(vw + vp), L_ = [];
    if (nw > 0) L_.push({ dt: '62', kt: '90.1.1', amount: nw, comment: 'Выручка: работы по акту ' + a.number });
    if (np > 0) L_.push({ dt: '62', kt: '90.1.2', amount: np, comment: 'Выручка: запчасти по акту ' + a.number });
    if (vat > 0) L_.push({ dt: '62', kt: '68.2', amount: vat, comment: 'НДС по акту ' + a.number });
    const meta = { date: a.date, doc_type: 'act', doc_id: a.id, doc_label: 'Акт ' + a.number + ' · ' + (a.client_name || ''), cp_id: a.cp_id, source: a.demo ? 'demo' : 'ui', demo: a.demo };
    if (L_.length) L.post(t, meta, L_);
    if (withCost !== false) {
      let cost = 0; for (const p of lines(a.parts, 'parts')) cost = r2(cost + r2(costOf(t, p) * p.qty));
      if (cost > 0) L.post(t, { ...meta, doc_label: 'Акт ' + a.number + ' · списание запчастей' }, [{ dt: '90.2', kt: '41', amount: cost, comment: 'Себестоимость запчастей по акту ' + a.number }]);
    }
    run('UPDATE sto_acc_acts SET posted=1 WHERE id=?', a.id);
  }
  function createAct(t, b) { return tx(() => createActRaw(t, b)); }
  function createActRaw(t, b) {
    ensureDefaults(t);
    const kind = b.kind === 'invoice' ? 'invoice' : 'act';
    let client = b.client; if (typeof client === 'string') client = { name: client }; client = client || {};
    let car = b.car, plate = b.plate, works = b.works, parts = b.parts;
    // record from CRM (if the module is available and bookingId is passed) - pull in client/car/works
    if (b.bookingId && hooks.crm) {
      try {
        const crm = hooks.crm(); const bk = crm && crm.getBooking && crm.getBooking(t, b.bookingId);
        if (bk) { client = { name: bk.client, phone: bk.phone, ...client }; car = car || bk.car; if (!(works && works.length)) works = [{ name: bk.service, qty: 1, price: bk.price || 0 }]; }
      } catch (e) { /* CRM unavailable - continue with what was passed */ }
    }
    if (!client.name) throw new Error('Укажите клиента');
    const W = lines(works, 'works'), P = lines(parts, 'parts');
    if (!W.length && !P.length) throw new Error('Добавьте хотя бы одну работу или запчасть');
    const date = isDate(b.date) ? b.date : today();
    const st = getSettings(t);
    const tw = r2(W.reduce((s, x) => s + x.sum, 0)), tp = r2(P.reduce((s, x) => s + x.sum, 0));
    const cp = findOrCreateCp(t, client.name, 'client', { inn: client.inn, phone: client.phone, address: client.address });
    const number = nextNumber(t, kind, date);
    const id = run('INSERT INTO sto_acc_acts(tenant_id,kind,number,date,booking_id,cp_id,client_name,client_inn,client_phone,client_address,car,plate,vin,mileage,works,parts,total_works,total_parts,total,vat_rate,comment,base_act_id,demo) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      t, kind, number, date, b.bookingId || null, cp.id, client.name, client.inn || cp.inn || null, client.phone || cp.phone || null, client.address || cp.address || null, car || null, plate || null, b.vin || null, b.mileage || null,
      JSON.stringify(W), JSON.stringify(P), tw, tp, r2(tw + tp), st.vat || 0, b.comment || null, b.baseActId || null, b.demo ? 1 : 0).lastInsertRowid;
    // write-off of parts from stock (stub; when parts is ready - TODO parts.api.writeOff)
    if (kind === 'act' && b.writeOff !== false) for (const p of P) if (p.stockId) run('UPDATE sto_acc_stock SET qty=max(0,qty-?) WHERE id=? AND tenant_id=?', p.qty, p.stockId, t);
    if (kind === 'invoice') run('UPDATE sto_acc_acts SET posted=1 WHERE id=?', id);   // payment invoice is not a business operation, no postings
    else postAct(t, one('SELECT * FROM sto_acc_acts WHERE id=?', id), b.writeOff !== false);
    return getAct(t, id);
  }
  function invoiceFromAct(t, actId) {
    const a = getAct(t, actId); if (!a) throw new Error('Акт не найден');
    const ex = one("SELECT id FROM sto_acc_acts WHERE tenant_id=? AND kind='invoice' AND base_act_id=?", t, actId); if (ex) return getAct(t, ex.id);
    return createAct(t, { kind: 'invoice', date: today(), client: { name: a.client_name, inn: a.client_inn, phone: a.client_phone, address: a.client_address }, car: a.car, plate: a.plate, works: a.works, parts: a.parts, baseActId: actId, writeOff: false, comment: 'Оплата по акту ' + a.number });
  }
  function payAct(t, id, b) {
    const a = getAct(t, id); if (!a) throw new Error('Документ не найден');
    const amount = r2(b.amount != null && b.amount !== '' ? b.amount : a.due); if (!(amount > 0)) throw new Error('Нечего оплачивать');
    return addOperation(t, { type: 'income', amount, date: b.date, account: b.account, category: a.parts.length && !a.works.length ? 'Продажа запчастей' : 'Оплата работ', cp_id: a.cp_id, comment: `${a.kind === 'invoice' ? 'Оплата по счёту' : 'Оплата по акту'} ${a.number}`, doc_type: 'act', doc_id: a.id, source: 'ui' });
  }
  function deleteAct(t, id) { return tx(() => { L.storno(t, 'act', id); run("UPDATE sto_acc_ops SET doc_type=NULL, doc_id=NULL WHERE tenant_id=? AND doc_type='act' AND doc_id=?", t, id); return run('DELETE FROM sto_acc_acts WHERE id=? AND tenant_id=?', id, t).changes; }); }

  // ---------- goods / receipt from supplier
  function stock(t, qs) {
    const p = hooks.parts && hooks.parts();
    if (p && p.searchStock) { try { const r = p.searchStock(t, qs || ''); if (Array.isArray(r)) return { source: 'parts', items: r }; } catch (e) { /* stub below */ } }
    const s = qs ? '%' + qs + '%' : '%';
    return { source: 'stub', items: q('SELECT * FROM sto_acc_stock WHERE tenant_id=? AND (name LIKE ? OR article LIKE ? OR brand LIKE ?) ORDER BY name LIMIT 200', t, s, s, s) };
  }
  function createSupply(t, b) { return tx(() => createSupplyRaw(t, b)); }
  function postSupply(t, sp) {
    L.post(t, { date: sp.date, doc_type: 'supply', doc_id: sp.id, doc_label: 'Накладная ' + (sp.number || '№' + sp.id) + ' · ' + (sp.supplier_name || ''), cp_id: sp.cp_id, source: sp.source || 'ui', demo: sp.demo, comment: 'Приход товара от поставщика' }, [{ dt: '41', kt: '60', amount: sp.total }]);
    run('UPDATE sto_acc_supplies SET posted=1 WHERE id=?', sp.id);
  }
  function createSupplyRaw(t, b) {
    ensureDefaults(t);
    const items = lines(b.items, 'parts'); if (!items.length) throw new Error('Добавьте товар в приход');
    const supplier = String(b.supplier || '').trim(); if (!supplier) throw new Error('Укажите поставщика');
    const cp = findOrCreateCp(t, supplier, 'supplier', {});
    const date = isDate(b.date) ? b.date : today(); const total = r2(items.reduce((s, x) => s + x.sum, 0));
    const id = run('INSERT INTO sto_acc_supplies(tenant_id,date,number,cp_id,supplier_name,items,total,comment,source,demo) VALUES (?,?,?,?,?,?,?,?,?,?)', t, date, b.number || null, cp.id, cp.name, JSON.stringify(items), total, b.comment || null, b.source || 'ui', b.demo ? 1 : 0).lastInsertRowid;
    postSupply(t, one('SELECT * FROM sto_acc_supplies WHERE id=?', id));
    // stock: if a warehouse module exists it keeps the stock itself (parts calls acc.api.onPartsIncome); otherwise a stub
    if (b.stock !== false) {
      const p = hooks.parts && hooks.parts();
      if (p && p.addIncome && b.source !== 'parts') { try { p.addIncome(t, { supplier: cp.name, items }); } catch (e) { stubIn(t, items, b.demo); } }
      else if (!p || b.source !== 'parts') stubIn(t, items, b.demo);
    }
    if (b.paid && Number(b.paid) > 0) addOperation(t, { type: 'expense', amount: b.paid, date, account: b.account, category: 'Закупка запчастей', cp_id: cp.id, comment: `Оплата поставщику по накладной ${b.number || '#' + id}`, doc_type: 'supply', doc_id: id, source: 'ui', demo: b.demo });
    return getSupply(t, id);
  }
  function stubIn(t, items, demo) {
    for (const it of items) {
      const ex = it.article ? one('SELECT * FROM sto_acc_stock WHERE tenant_id=? AND article=? AND coalesce(brand,\'\')=?', t, it.article, it.brand || '') : one('SELECT * FROM sto_acc_stock WHERE tenant_id=? AND name=?', t, it.name);
      if (ex) run('UPDATE sto_acc_stock SET qty=qty+?, cost=? WHERE id=?', it.qty, it.price, ex.id);
      else run('INSERT INTO sto_acc_stock(tenant_id,article,brand,name,qty,cost,price,demo) VALUES (?,?,?,?,?,?,?,?)', t, it.article || null, it.brand || null, it.name, it.qty, it.price, r2(it.price * 1.3), demo ? 1 : 0);
    }
  }
  function supplyRow(r) {
    if (!r) return null; const paid = r2(one("SELECT coalesce(sum(amount),0) v FROM sto_acc_ops WHERE tenant_id=? AND doc_type='supply' AND doc_id=?", r.tenant_id, r.id).v);
    return { ...r, items: lines(r.items, 'parts'), paid, due: r2(r.total - paid) };
  }
  function getSupply(t, id) { return supplyRow(one('SELECT * FROM sto_acc_supplies WHERE id=? AND tenant_id=?', id, t)); }
  function listSupplies(t, f) {
    f = f || {}; const w = ['tenant_id=?'], a = [t]; if (f.from) { w.push('date>=?'); a.push(f.from); } if (f.to) { w.push('date<=?'); a.push(f.to); } if (f.cp) { w.push('cp_id=?'); a.push(+f.cp); }
    return q(`SELECT * FROM sto_acc_supplies WHERE ${w.join(' AND ')} ORDER BY date DESC, id DESC LIMIT 500`, ...a).map(supplyRow);
  }
  function paySupply(t, id, b) {
    const s = getSupply(t, id); if (!s) throw new Error('Накладная не найдена');
    const amount = r2(b.amount != null && b.amount !== '' ? b.amount : s.due); if (!(amount > 0)) throw new Error('Нечего оплачивать');
    return addOperation(t, { type: 'expense', amount, date: b.date, account: b.account, category: 'Закупка запчастей', cp_id: s.cp_id, comment: `Оплата поставщику по накладной ${s.number || '#' + s.id}`, doc_type: 'supply', doc_id: s.id, source: 'ui' });
  }
  function deleteSupply(t, id) { return tx(() => { L.storno(t, 'supply', id); run("UPDATE sto_acc_ops SET doc_type=NULL, doc_id=NULL WHERE tenant_id=? AND doc_type='supply' AND doc_id=?", t, id); return run('DELETE FROM sto_acc_supplies WHERE id=? AND tenant_id=?', id, t).changes; }); }

  // ---------- settlements
  // side=supplier: balance>0 "we owe"; side=client: balance>0 "the client owes us"
  function settlements(t, f) { ensureDefaults(t); return L.settlementsSimple(t, f && f.to); }
  function settlementsLegacy(t, f) {
    f = f || {}; const to = f.to || '9999-12-31';
    const out = { suppliers: [], clients: [], we_owe: 0, owe_us: 0 };
    for (const cp of counterparties(t)) {
      if (cp.kind === 'supplier') {
        const ch = r2(one('SELECT coalesce(sum(total),0) v FROM sto_acc_supplies WHERE tenant_id=? AND cp_id=? AND date<=?', t, cp.id, to).v);
        const pd = r2(one("SELECT coalesce(sum(amount),0) v FROM sto_acc_ops WHERE tenant_id=? AND cp_id=? AND type='expense' AND date<=?", t, cp.id, to).v);
        out.suppliers.push({ id: cp.id, name: cp.name, charged: ch, paid: pd, balance: r2(ch - pd) });
      } else {
        const ch = r2(one("SELECT coalesce(sum(total),0) v FROM sto_acc_acts WHERE tenant_id=? AND cp_id=? AND kind='act' AND date<=?", t, cp.id, to).v);
        const pd = r2(one("SELECT coalesce(sum(amount),0) v FROM sto_acc_ops WHERE tenant_id=? AND cp_id=? AND type='income' AND date<=?", t, cp.id, to).v);
        out.clients.push({ id: cp.id, name: cp.name, charged: ch, paid: pd, balance: r2(ch - pd) });
      }
    }
    out.suppliers = out.suppliers.filter(x => x.charged).sort((a, b) => b.balance - a.balance);
    out.clients = out.clients.filter(x => x.charged || x.paid).sort((a, b) => b.balance - a.balance);
    out.we_owe = r2(out.suppliers.reduce((s, x) => s + Math.max(0, x.balance), 0));
    out.owe_us = r2(out.clients.reduce((s, x) => s + Math.max(0, x.balance), 0));
    return out;
  }
  function reconciliation(t, cpId, from, to) {
    const cp = one('SELECT * FROM sto_acc_counterparties WHERE id=? AND tenant_id=?', cpId, t); if (!cp) throw new Error('Контрагент не найден');
    from = isDate(from) ? from : '0000-01-01'; to = isDate(to) ? to : today();
    const sup = cp.kind === 'supplier';
    const docs = sup ? q('SELECT id,date,number,total amount FROM sto_acc_supplies WHERE tenant_id=? AND cp_id=?', t, cpId).map(d => ({ ...d, label: 'Накладная прихода ' + (d.number || '№' + d.id) }))
      : q("SELECT id,date,number,total amount FROM sto_acc_acts WHERE tenant_id=? AND cp_id=? AND kind='act'", t, cpId).map(d => ({ ...d, label: 'Акт выполненных работ ' + d.number }));
    const pays = q('SELECT id,date,amount,comment FROM sto_acc_ops WHERE tenant_id=? AND cp_id=? AND type=?', t, cpId, sup ? 'expense' : 'income').map(p => ({ ...p, label: 'Оплата' + (p.comment ? ' (' + p.comment + ')' : '') }));
    const sumBefore = a => r2(a.filter(x => x.date < from).reduce((s, x) => s + x.amount, 0));
    const opening = r2(sumBefore(docs) - sumBefore(pays));
    const rows = [...docs.filter(d => d.date >= from && d.date <= to).map(d => ({ date: d.date, label: d.label, debit: d.amount, credit: 0 })), ...pays.filter(d => d.date >= from && d.date <= to).map(d => ({ date: d.date, label: d.label, debit: 0, credit: d.amount }))].sort((a, b) => a.date.localeCompare(b.date));
    let run_ = opening; for (const r of rows) { run_ = r2(run_ + r.debit - r.credit); r.balance = run_; }
    const turnDebit = r2(rows.reduce((s, r) => s + r.debit, 0)), turnCredit = r2(rows.reduce((s, r) => s + r.credit, 0));
    return { cp, side: sup ? 'supplier' : 'client', from: from === '0000-01-01' ? null : from, to, opening, rows, turnDebit, turnCredit, closing: r2(opening + turnDebit - turnCredit) };
  }

  // ---------- reports
  function reports(t, from, to) {
    from = isDate(from) ? from : today().slice(0, 8) + '01'; to = isDate(to) ? to : today();
    const ops = q('SELECT type,category,amount,date FROM sto_acc_ops WHERE tenant_id=? AND date>=? AND date<=?', t, from, to);
    const by = ty => { const m = {}; for (const o of ops) if (o.type === ty) m[o.category || 'Без категории'] = r2((m[o.category || 'Без категории'] || 0) + o.amount); return Object.entries(m).map(([name, sum]) => ({ name, sum })).sort((a, b) => b.sum - a.sum); };
    const income = r2(ops.filter(o => o.type === 'income').reduce((s, o) => s + o.amount, 0)), expense = r2(ops.filter(o => o.type === 'expense').reduce((s, o) => s + o.amount, 0));
    const acts = q("SELECT total_works,total_parts,total FROM sto_acc_acts WHERE tenant_id=? AND kind='act' AND date>=? AND date<=?", t, from, to);
    const days = {}; for (const o of ops) { const d = days[o.date] = days[o.date] || { date: o.date, income: 0, expense: 0 }; d[o.type] = r2(d[o.type] + o.amount); }
    const st = settlements(t);
    return {
      from, to, income, expense, profit: r2(income - expense),
      revenue: { works: r2(acts.reduce((s, a) => s + a.total_works, 0)), parts: r2(acts.reduce((s, a) => s + a.total_parts, 0)), total: r2(acts.reduce((s, a) => s + a.total, 0)), acts: acts.length },
      incomeByCategory: by('income'), expenseByCategory: by('expense'), days: Object.values(days).sort((a, b) => a.date.localeCompare(b.date)),
      debtors: st.clients.filter(x => x.balance > 0), creditors: st.suppliers.filter(x => x.balance > 0), we_owe: st.we_owe, owe_us: st.owe_us, balance: balance(t)
    };
  }

  // ---------- demo
  function clearDemo(t) {
    for (const tb of ['sto_acc_entries', 'sto_acc_ops', 'sto_acc_acts', 'sto_acc_supplies', 'sto_acc_stock', 'sto_acc_counterparties']) run(`DELETE FROM ${tb} WHERE tenant_id=? AND demo=1`, t);
  }

  // ---------- migration: all existing operations/acts/invoices -> postings (idempotent, by the posted flag)
  function migrateTenant(t) {
    const res = { ops: 0, acts: 0, supplies: 0, errors: [] };
    ensureDefaults(t);
    for (const a of q('SELECT id FROM sto_acc_accounts WHERE tenant_id=?', t)) { try { L.syncOpening(t, a.id); } catch (e) { res.errors.push('opening ' + a.id + ': ' + e.message); } }
    for (const sp of q('SELECT * FROM sto_acc_supplies WHERE tenant_id=? AND posted=0 ORDER BY date, id', t)) { try { tx(() => postSupply(t, sp)); res.supplies++; } catch (e) { res.errors.push('supply ' + sp.id + ': ' + e.message); } }
    for (const a of q("SELECT * FROM sto_acc_acts WHERE tenant_id=? AND posted=0 ORDER BY date, id", t)) {
      try { tx(() => { if (a.kind === 'invoice') run('UPDATE sto_acc_acts SET posted=1 WHERE id=?', a.id); else postAct(t, a, true); }); res.acts++; } catch (e) { res.errors.push('act ' + a.id + ': ' + e.message); }
    }
    for (const o of q('SELECT * FROM sto_acc_ops WHERE tenant_id=? AND posted=0 ORDER BY date, id', t)) { try { tx(() => postOp(t, o)); res.ops++; } catch (e) { res.errors.push('op ' + o.id + ': ' + e.message); } }
    return res;
  }
  function migrateAll() {
    const ts = new Set();
    for (const tb of ['sto_acc_ops', 'sto_acc_acts', 'sto_acc_supplies', 'sto_acc_accounts']) for (const r of q(`SELECT DISTINCT tenant_id t FROM ${tb}`)) ts.add(r.t);
    const out = {}; for (const t of ts) out[t] = migrateTenant(t); return out;
  }
  // reconciliation: simple mode (old reports) and postings must match
  function verify(t) {
    ensureDefaults(t); const v = L.verify(t);
    const lg = settlementsLegacy(t), nw = settlements(t);
    const cmp = (name, a, b) => { const mp = new Map(b.map(x => [x.id, x])); let bad = 0; for (const x of a) { const y = mp.get(x.id); if (!y || y.charged !== x.charged || y.paid !== x.paid) bad++; } for (const y of b) if (!a.find(x => x.id === y.id)) bad++; v.checks.push({ name, old: a.length, now: b.length, ok: bad === 0, detail: bad ? 'расхождений: ' + bad : '' }); };
    cmp('Взаиморасчёты с поставщиками (60): старый расчёт = проводки', lg.suppliers, nw.suppliers);
    cmp('Взаиморасчёты с клиентами (62): старый расчёт = проводки', lg.clients, nw.clients);
    v.checks.push({ name: 'Нам должны (итого)', old: lg.owe_us, now: nw.owe_us, ok: lg.owe_us === nw.owe_us, detail: '' });
    v.checks.push({ name: 'Мы должны (итого)', old: lg.we_owe, now: nw.we_owe, ok: lg.we_owe === nw.we_owe, detail: '' });
    v.ok = v.checks.every(c => c.ok); return v;
  }
  return { L, previewOp, migrateTenant, migrateAll, verify, settlementsLegacy, ensureDefaults, getSettings, saveSettings, accounts, addAccount, setOpening, categories, addCategory, counterparties, findOrCreateCp, saveCp, addOperation, deleteOp, listOps, balance, createAct, getAct, listActs, invoiceFromAct, payAct, deleteAct, stock, createSupply, getSupply, listSupplies, paySupply, deleteSupply, settlements, reconciliation, reports, clearDemo, _run: run, _one: one, _q: q };
};
