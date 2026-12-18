'use strict';
// Logic: standard hours, work orders, payment, mechanic payroll. Other modules are reached via hooks (lazy api getters).
const crypto = require('crypto');
const B = require('./norms_base');
const V = require('./vin');

const STATUSES = ['request', 'accepted', 'diagnostics', 'approval', 'in_work', 'ready', 'issued'];
const STATUS_RU = { request: 'Заявка', accepted: 'Приёмка', diagnostics: 'Диагностика', approval: 'Согласование', in_work: 'В работе', ready: 'Готово', issued: 'Выдан', cancelled: 'Отменён' };
const PAY_RU = { cash: 'Наличные', card: 'Карта', bank: 'Безнал' };
const SCHEME_RU = { percent: 'Процент от работ', hourly: 'Ставка за нормо-час', salary: 'Оклад', salary_percent: 'Оклад + процент от работ', salary_hourly: 'Оклад + ставка за н/ч' };
const r2 = x => Math.round((Number(x) || 0) * 100) / 100;
const r1 = x => Math.round((Number(x) || 0) * 10) / 10;
const pad = (n, l) => String(n).padStart(l || 2, '0');
const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const LOOK = { А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', У: 'Y', Х: 'X' };
const plateNorm = s => String(s || '').toUpperCase().replace(/[АВЕКМНОРСТУХ]/g, c => LOOK[c]).replace(/[^A-Z0-9]/g, '');
const phoneNorm = s => String(s || '').replace(/\D/g, '').replace(/^8(\d{10})$/, '7$1');
const err = (code, msg, extra) => Object.assign({ ok: false, code, error: msg }, extra || {});
const money = n => r2(n).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nowTs = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

module.exports = function make(db, hooks, notify) {
  hooks = hooks || {};
  const q = (s, ...a) => db.prepare(s).all(...a), one = (s, ...a) => db.prepare(s).get(...a), run = (s, ...a) => db.prepare(s).run(...a);
  const tx = fn => db.transaction(fn)();
  const accApi = () => { try { return hooks.acc && hooks.acc(); } catch { return null; } };
  const partsApi = () => { try { return hooks.parts && hooks.parts(); } catch { return null; } };
  const crmApi = () => { try { return hooks.crm && hooks.crm(); } catch { return null; } };
  const hasTable = n => !!one("SELECT 1 x FROM sqlite_master WHERE type='table' AND name=?", n);
  const W = require('./works')(db, { ensureTenant: t => ensureTenant(t), rateFor: (t, g, c) => rateFor(t, g, c) });   // works catalog: default masters, skills, archive (audit 2026-12-09)

  // ===== warehouse link (parts): an order line in parts = reserve/order under the order number (workorder_id = order no.) =====
  const woKey = o => String(o.number);
  const linkLine = (t, o, p) => {   // creates a reserve/order in parts; returns the parts line id or null
    const P = partsApi(); if (!P || !P.addToWorkOrder) return null;
    const car = [o.make, o.model, o.plate].filter(Boolean).join(' ');
    if (p.item_id) { const r = P.addToWorkOrder(t, woKey(o), { itemId: p.item_id, kind: 'stock', qty: p.qty, price: p.price, client: o.client_name, car, demo: o.demo ? 1 : 0 }, {}); return r && r.id || null; }
    if (p.source === 'order' && p.article) { const r = P.addToWorkOrder(t, woKey(o), { article: p.article, brand: p.brand, name: p.name, qty: p.qty, price: p.price, buy: p.cost, supplier: p.supplier, supplierId: p.supplier_id || undefined, client: o.client_name, car, demo: o.demo ? 1 : 0 }, {}); return r && r.id || null; }
    return null;
  };
  const unlinkLine = (t, p) => { const P = partsApi(); if (p.parts_line_id && P && P.removeWorkOrderLine) { try { P.removeWorkOrderLine(t, p.parts_line_id); } catch (e) { if (!/уже списана/.test(e.message)) throw e; } } };

  // ===== settings and cabinet setup =====
  const setting = (t, k, d) => { const r = one('SELECT value FROM sto_wo_settings WHERE tenant_id=? AND key=?', t, k); if (!r) return d; try { return JSON.parse(r.value); } catch { return r.value; } };
  const setSetting = (t, k, v) => run('INSERT INTO sto_wo_settings(tenant_id,key,value) VALUES (?,?,?) ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value', t, k, JSON.stringify(v));
  const vinFmt = raw => { const p = V.parse(raw); return p ? p.vin : String(raw || '').trim().toUpperCase().slice(0, 40); };
  const X = require('./extra')(db, { err, isDate, plateNorm, phoneNorm, r2, setting: (...a) => setting(...a), setSetting: (...a) => setSetting(...a), hasTable, STATUS_RU, vinNorm: V.normKey });
  const ready = new Set();
  function ensureTenant(t) {
    t = +t; if (ready.has(t)) return; ready.add(t);
    tx(() => {
      if (!one('SELECT 1 x FROM sto_wo_norms WHERE tenant_id=? LIMIT 1', t)) { const ins = db.prepare("INSERT INTO sto_wo_norms(tenant_id,grp,name,hours,approx,source) VALUES (?,?,?,?,1,'base')"); for (const n of B.NORMS) ins.run(t, n[0], n[1], n[2]); }
      if (!one('SELECT 1 x FROM sto_wo_rates WHERE tenant_id=? LIMIT 1', t)) { const ins = db.prepare('INSERT INTO sto_wo_rates(tenant_id,name,grp,car_class,rate) VALUES (?,?,?,?,?)'); for (const r of B.DEFAULT_RATES) ins.run(t, r.name, r.group, r.cls, r.rate); }
    });
  }
  const classK = t => Object.assign({}, B.CLASS_K, setting(t, 'class_k', {}));
  function carClassOf(make, model) {
    const s = (String(make || '') + ' ' + String(model || '')).toLowerCase(), mk = String(make || '').toLowerCase().trim();
    const has = (list, onlyMake) => list.some(x => onlyMake ? mk === x || mk.startsWith(x + ' ') : s.includes(x));
    if (has(B.MAKE_CLASS.premium, true)) return 'premium';
    if (has(B.MAKE_CLASS.lcv)) return 'lcv';
    if (has(B.MAKE_CLASS.suv)) return 'suv';
    if (has(B.MAKE_CLASS.mid, true)) return 'mid';
    if (has(B.MAKE_CLASS.econ, true)) return 'econ';
    return 'mid';
  }

  // ===== works catalog and rates =====
  function listGroups(t) { ensureTenant(t); return q('SELECT grp, count(*) n FROM sto_wo_norms WHERE tenant_id=? AND active=1 GROUP BY grp ORDER BY min(id)', t); }
  function rateFor(t, grp, cls) {
    ensureTenant(t); let best = null, bs = -1;
    for (const r of q('SELECT * FROM sto_wo_rates WHERE tenant_id=? AND active=1', t)) {
      if (r.grp && r.grp !== grp) continue; if (r.car_class && r.car_class !== cls) continue;
      const sc = (r.grp ? 2 : 0) + (r.car_class ? 1 : 0); if (sc > bs || (sc === bs && r.id > best.id)) { best = r; bs = sc; }
    }
    return best ? { rate: best.rate, rateId: best.id, rateName: best.name } : { rate: 1500, rateId: null, rateName: 'по умолчанию' };
  }
  function normHours(t, n, cls, make, model) {
    const mk = String(make || '').trim().toLowerCase(), md = String(model || '').trim().toLowerCase();
    if (mk && !n.make) {   // exact norm for make/model (row with the same name)
      const ov = q("SELECT * FROM sto_wo_norms WHERE tenant_id=? AND active=1 AND name=? AND make!=''", t, n.name).filter(x => x.make.toLowerCase() === mk && (!x.model || x.model.toLowerCase() === md)).sort((a, b) => (b.model ? 1 : 0) - (a.model ? 1 : 0))[0];
      if (ov) return { hours: ov.hours, exact: true, approx: !!ov.approx };
    }
    if (n.make) return { hours: n.hours, exact: true, approx: !!n.approx };
    return { hours: r2(n.hours * (classK(t)[cls] || 1)), exact: false, approx: true };
  }
  function calcWork(t, o) {
    ensureTenant(t); const n = one('SELECT * FROM sto_wo_norms WHERE id=? AND tenant_id=?', +o.normId, t); if (!n) return err('not_found', 'Работа не найдена в справочнике');
    const cls = o.carClass || carClassOf(o.make, o.model), h = normHours(t, n, cls, o.make, o.model), rt = rateFor(t, n.grp, cls);
    const fx = n.fixed_price || 0;
    return { ok: true, normId: n.id, grp: n.grp, name: n.name, hours: h.hours, rate: rt.rate, rateName: rt.rateName, price: fx > 0 ? r2(fx) : r2(h.hours * rt.rate), fixedPrice: fx, carClass: cls, approx: h.approx, exact: h.exact };
  }
  function searchNorms(t, o) {
    ensureTenant(t); o = o || {}; const w = ['tenant_id=?', 'active=1'], a = [t];
    if (o.grp) { w.push('grp=?'); a.push(o.grp); }
    if (o.all !== '1' && o.all !== true) w.push("make=''");
    const words = String(o.q || '').toLowerCase().split(/\s+/).filter(Boolean);
    let rows = q(`SELECT * FROM sto_wo_norms WHERE ${w.join(' AND ')} ORDER BY id`, ...a);
    if (words.length) rows = rows.filter(n => { const nm = n.name.toLowerCase(); return words.every(x => nm.includes(x)); });
    const cls = o.carClass || ((o.make || o.model) ? carClassOf(o.make, o.model) : 'mid');
    if (o.carClass || o.make || o.model) rows = rows.filter(n => !n.classes || n.classes.split(',').includes(cls));   // applicability by car class
    rows = rows.slice(0, Math.min(+o.limit || 300, 1000));
    return rows.map(n => { const h = normHours(t, n, cls, o.make, o.model), rt = rateFor(t, n.grp, cls); return { id: n.id, grp: n.grp, name: n.name, baseHours: n.hours, hours: h.hours, rate: rt.rate, fixedPrice: n.fixed_price || 0, masterIds: W.normMasters(t, n.id).map(x => x.master_id), price: n.fixed_price > 0 ? r2(n.fixed_price) : r2(h.hours * rt.rate), make: n.make, model: n.model, approx: !!n.approx, source: n.source, note: n.note }; });
  }
  function saveNorm(t, d) {
    ensureTenant(t); const name = String(d.name || '').trim().slice(0, 200); if (!name) return err('no_name', 'Укажите название работы');
    const hours = Number(d.hours); if (!(hours > 0 && hours <= 200)) return err('bad_hours', 'Нормо-часы: число от 0.05 до 200');
    const f = { grp: String(d.grp || '').slice(0, 80), make: String(d.make || '').trim().slice(0, 40), model: String(d.model || '').trim().slice(0, 40), note: String(d.note || '').slice(0, 300) };
    if (d.id) {
      const c = one('SELECT * FROM sto_wo_norms WHERE id=? AND tenant_id=?', +d.id, t); if (!c) return err('not_found', 'Не найдено');
      run('UPDATE sto_wo_norms SET grp=?,name=?,hours=?,make=?,model=?,note=?,approx=?,active=?,source=? WHERE id=?', f.grp, name, r2(hours), f.make, f.model, f.note, d.approx ? 1 : 0, d.active === false || d.active === 0 ? 0 : 1, c.source === 'base' ? 'edited' : c.source, c.id); return { ok: true, id: c.id };
    }
    return { ok: true, id: +run("INSERT INTO sto_wo_norms(tenant_id,grp,name,hours,make,model,note,approx,source) VALUES (?,?,?,?,?,?,?,?,'own')", t, f.grp, name, r2(hours), f.make, f.model, f.note, d.approx ? 1 : 0).lastInsertRowid };
  }
  // legacy /norms API: additionally accepts fixedPrice, classes, masterIds (2026-12-09)
  function saveNormX(t, d) {
    const r = saveNorm(t, d || {});
    if (r.ok && d && (d.fixedPrice !== undefined || d.classes !== undefined)) {
      const fx = d.fixedPrice === '' || d.fixedPrice == null ? 0 : Math.max(0, Number(d.fixedPrice) || 0);
      const cl = (Array.isArray(d.classes) ? d.classes : String(d.classes || '').split(',')).map(x => String(x).trim()).filter(x => W.CLS.includes(x));
      run('UPDATE sto_wo_norms SET fixed_price=?, classes=? WHERE id=? AND tenant_id=?', r2(fx), cl.length === W.CLS.length ? '' : cl.join(','), r.id, t);
    }
    if (r.ok && d && d.masterIds !== undefined) W.setNormMasters(t, r.id, d.masterIds);
    return r;
  }
  const deleteNorm = (t, id) => (run('UPDATE sto_wo_norms SET active=0 WHERE id=? AND tenant_id=?', +id, t).changes ? { ok: true } : err('not_found', 'Не найдено'));
  const listRates = t => { ensureTenant(t); return q('SELECT * FROM sto_wo_rates WHERE tenant_id=? AND active=1 ORDER BY id', t); };
  function saveRate(t, d) {
    ensureTenant(t); const rate = Number(d.rate); if (!(rate > 0 && rate < 1e6)) return err('bad_rate', 'Стоимость нормо-часа: положительное число');
    const cls = String(d.carClass || d.car_class || ''); if (cls && !B.CAR_CLASSES[cls]) return err('bad_class', 'Неизвестный класс авто');
    const name = String(d.name || '').slice(0, 80), grp = String(d.grp || '').slice(0, 80);
    if (d.id) { if (!run('UPDATE sto_wo_rates SET name=?,grp=?,car_class=?,rate=? WHERE id=? AND tenant_id=?', name, grp, cls, rate, +d.id, t).changes) return err('not_found', 'Не найдено'); return { ok: true, id: +d.id }; }
    return { ok: true, id: +run('INSERT INTO sto_wo_rates(tenant_id,name,grp,car_class,rate) VALUES (?,?,?,?,?)', t, name, grp, cls, rate).lastInsertRowid };
  }
  const deleteRate = (t, id) => (run('UPDATE sto_wo_rates SET active=0 WHERE id=? AND tenant_id=?', +id, t).changes ? { ok: true } : err('not_found', 'Не найдено'));
  const catalogInfo = t => { ensureTenant(t); return { groups: listGroups(t), classes: B.CAR_CLASSES, classK: classK(t), rates: listRates(t) }; };
  const saveClassK = (t, k) => { const o = {}; for (const c of Object.keys(B.CLASS_K)) if (k && Number(k[c]) > 0) o[c] = Number(k[c]); setSetting(t, 'class_k', o); return { ok: true, classK: classK(t) }; };

  // ===== masters (from CRM) =====
  const masters = (t, all) => hasTable('sto_crm_masters') ? q(`SELECT id,name,speciality,user_id,active FROM sto_crm_masters WHERE tenant_id=? ${all ? '' : 'AND active=1'} ORDER BY id`, t) : [];
  const masterByUser = (t, userId) => hasTable('sto_crm_masters') && userId ? one('SELECT id,name,speciality,user_id FROM sto_crm_masters WHERE tenant_id=? AND user_id=? AND active=1', t, userId) : null;
  const masterName = (t, id) => { const m = id && hasTable('sto_crm_masters') ? one('SELECT name FROM sto_crm_masters WHERE id=? AND tenant_id=?', +id, t) : null; return m ? m.name : ''; };

  // ===== work orders =====
  const OSEL = 'SELECT * FROM sto_wo_orders WHERE id=? AND tenant_id=?';
  function nextNumber(t) {
    const pre = 'ЗН-' + String(new Date().getFullYear()).slice(2) + '-';
    const mx = q('SELECT number FROM sto_wo_orders WHERE tenant_id=? AND number LIKE ?', t, pre + '%').reduce((m, r) => Math.max(m, +(String(r.number).split('-').pop()) || 0), 0);
    return pre + String(mx + 1).padStart(4, '0');
  }
  const locked = o => o.status === 'issued' || o.status === 'cancelled';
  const lockedErr = o => err('locked', o.status === 'issued' ? 'Заказ-наряд выдан: работы, детали и суммы заблокированы — акт уже проведён, склад списан. Данные клиента и авто, диагностику и свои поля править можно (с причиной).' : 'Заказ-наряд отменён — менять нельзя');
  function history(t, orderId, kind, from, to, user, note) { run('INSERT INTO sto_wo_history(tenant_id,order_id,kind,from_status,to_status,user_id,user_name,note) VALUES (?,?,?,?,?,?,?,?)', t, orderId, kind, from || null, to || null, user && user.userId || null, user && user.name || null, note || ''); }
  function recalc(orderId) {
    const o = one('SELECT * FROM sto_wo_orders WHERE id=?', orderId); if (!o) return;
    const k = 1 - (Number(o.discount_pct) || 0) / 100;
    const W = q("SELECT price,hours FROM sto_wo_works WHERE order_id=? AND approval='approved'", orderId), P = q("SELECT qty,price FROM sto_wo_parts WHERE order_id=? AND approval='approved' AND source!='client'", orderId);
    const tw = r2(W.reduce((s, w) => s + r2(w.price * k), 0)), tp = r2(P.reduce((s, p) => s + r2(p.qty * p.price), 0));
    const pend = one("SELECT (SELECT count(*) FROM sto_wo_works WHERE order_id=? AND approval IN ('draft','pending')) + (SELECT count(*) FROM sto_wo_parts WHERE order_id=? AND approval IN ('draft','pending')) n", orderId, orderId).n;
    const paid = r2(one('SELECT coalesce(sum(amount),0) v FROM sto_wo_payments WHERE order_id=?', orderId).v);
    run("UPDATE sto_wo_orders SET total_works=?,total_parts=?,total=?,hours_total=?,pending_count=?,paid=?,updated_at=datetime('now') WHERE id=?", tw, tp, r2(tw + tp), r2(W.reduce((s, w) => s + w.hours, 0)), pend, paid, orderId);
  }
  const defApproval = o => (o.status === 'request' || o.status === 'accepted') ? 'approved' : 'draft';

  function createOrder(t, d, user) {
    ensureTenant(t); d = d || {};
    let b = null;
    if (d.bookingId && crmApi() && crmApi().getBooking) { try { b = crmApi().getBooking(t, +d.bookingId); } catch { } }
    const car = b && b.car && typeof b.car === 'object' ? b.car : {};
    const crmC = d.clientId && hasTable('sto_crm_clients') ? one('SELECT * FROM sto_crm_clients WHERE id=? AND tenant_id=?', +d.clientId, t) : null;
    const name = String(d.clientName || (crmC && crmC.name) || (b && b.client) || '').trim(), phone = String(d.clientPhone || (crmC && crmC.phone) || (b && b.phone) || '').trim();
    if (!name && !phone) return err('no_client', 'Укажите клиента (имя или телефон)');
    const make = String(d.make || car.make || '').trim(), model = String(d.model || car.model || '').trim();
    const plate = String(d.plate || car.plate || '').trim().toUpperCase();
    if (!make && !model && !plate) return err('no_car', 'Укажите автомобиль (марка, модель или госномер)');
    const status = STATUSES.includes(d.status) ? d.status : 'request';
    let id;
    try { id = tx(() => {
      const number = nextNumber(t), cls = d.carClass && B.CAR_CLASSES[d.carClass] ? d.carClass : carClassOf(make, model), pn = plateNorm(plate);
      const cc = hasTable('sto_crm_cars') && pn ? one('SELECT id,client_id FROM sto_crm_cars WHERE tenant_id=? AND plate_norm=?', t, pn) : null;
      const oid = +run('INSERT INTO sto_wo_orders(tenant_id,number,status,booking_id,client_id,car_id,client_name,client_phone,make,model,year,plate,plate_norm,vin,mileage,car_class,complaint,comment,mechanic_id,post_id,discount_pct,source,created_by,demo,accepted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        t, number, status, d.bookingId || null, cc && cc.client_id || null, cc && cc.id || null, name, phone, make, model, +d.year || null, plate, pn, String(d.vin || car.vin || '').trim().toUpperCase(), +d.mileage || null, cls,
        String(d.complaint || (b && b.service) || '').slice(0, 2000), String(d.comment || '').slice(0, 2000), +d.mechanicId || (b && b.masterId) || null, +d.postId || (b && b.postId) || null, Math.max(0, Math.min(100, +d.discountPct || 0)), d.source || (b ? 'crm' : 'wo'), user && user.userId || null, d.demo ? 1 : 0,
        STATUSES.indexOf(status) >= 1 ? nowTs() : null).lastInsertRowid;
      history(t, oid, 'status', null, status, user, 'Создан' + (b ? ' по записи №' + b.id : ''));
      const vf = vinFmt(d.vin || car.vin), cl = x => String(x == null ? '' : x).trim().slice(0, 120);
      run('UPDATE sto_wo_orders SET vin=?,vin_norm=?,engine=?,body=?,gearbox=?,client_id=coalesce(?,client_id) WHERE id=?', vf, V.normKey(vf), cl(d.engine), cl(d.body), cl(d.gearbox), crmC ? crmC.id : (+d.clientId || null), oid);
      if (d.fields) { const v = X.saveValues(t, oid, d.fields, user, ''); if (!v.ok) throw { verr: v }; v.apply(true); }
      if (d.enforce) { const miss = X.missingRequired(t, one(OSEL, oid, t)); if (miss.length) throw { verr: err('required', 'Заполните обязательные поля: ' + miss.join(', '), { missing: miss }) }; }
      return oid;
    }); } catch (e) { if (e && e.verr) return e.verr; throw e; }
    for (const w of d.works || []) addWork(t, id, w, user, true);
    for (const p of d.parts || []) addPart(t, id, p, user, true);
    recalc(id); return { ok: true, id, order: getOrder(t, id) };
  }

  function addWork(t, orderId, d, user, silent) {
    const o = one(OSEL, +orderId, t); if (!o) return err('not_found', 'Заказ-наряд не найден'); if (locked(o)) return lockedErr(o);
    let f = { grp: String(d.grp || ''), name: String(d.name || '').trim(), hours: Number(d.hours), rate: Number(d.rate), normId: d.normId ? +d.normId : null }, fx = 0;
    if (d.normId) {
      const c = calcWork(t, { normId: d.normId, make: o.make, model: o.model, carClass: o.car_class }); if (!c.ok) return c;
      fx = c.fixedPrice || 0;
      f = { grp: c.grp, name: d.name ? String(d.name).trim() : c.name, hours: d.hours != null && d.hours !== '' ? Number(d.hours) : c.hours, rate: d.rate != null && d.rate !== '' ? Number(d.rate) : c.rate, normId: c.normId };
    }
    if (!f.name) return err('no_name', 'Укажите название работы');
    if (!(f.hours >= 0)) f.hours = 0; if (!(f.rate >= 0)) f.rate = rateFor(t, f.grp, o.car_class).rate;
    const price = d.price != null && d.price !== '' && Number.isFinite(Number(d.price)) ? r2(d.price) : (fx > 0 && !(d.hours != null && d.hours !== '') && !(d.rate != null && d.rate !== '') ? r2(fx) : r2(f.hours * f.rate));
    // master: if given explicitly - that one; otherwise the default master for the work; otherwise the order master (2026-12-09, works catalog)
    const mech = d.mechanicId !== undefined ? (+d.mechanicId || null) : (W.defaultMaster(t, f.normId, o.mechanic_id) || o.mechanic_id);
    const skillMsg = mech ? W.skillWarn(t, mech, f.grp) : null;
    if (skillMsg && W.strict(t)) return err('no_skill', skillMsg);
    if (!(price >= 0)) return err('bad_value', 'Цена работы не может быть отрицательной');   // audit 2026-12-09
    const approval = ['approved', 'draft'].includes(d.approval) ? d.approval : defApproval(o);
    const id = +run('INSERT INTO sto_wo_works(tenant_id,order_id,norm_id,grp,name,hours,rate,price,mechanic_id,approval,extra,note,sort) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,(SELECT coalesce(max(sort),0)+1 FROM sto_wo_works WHERE order_id=?))',
      t, o.id, f.normId, f.grp, f.name.slice(0, 300), r2(f.hours), f.rate, price, mech, approval, STATUSES.indexOf(o.status) >= STATUSES.indexOf('in_work') ? 1 : 0, String(d.note || '').slice(0, 300), o.id).lastInsertRowid;
    if (!silent) { history(t, o.id, 'work', null, null, user, 'Работа: ' + f.name + ' (' + r2(f.hours) + ' н/ч)'); recalc(o.id); }
    return skillMsg ? { ok: true, id, warning: skillMsg } : { ok: true, id };
  }
  function updateWork(t, orderId, wid, d, user) {
    const o = one(OSEL, +orderId, t); if (!o) return err('not_found', 'Заказ-наряд не найден'); if (locked(o)) return lockedErr(o);
    const w = one('SELECT * FROM sto_wo_works WHERE id=? AND order_id=?', +wid, o.id); if (!w) return err('not_found', 'Работа не найдена');
    const hours = d.hours !== undefined ? Number(d.hours) : w.hours, rate = d.rate !== undefined ? Number(d.rate) : w.rate;
    const price = d.price !== undefined ? r2(d.price) : ((d.hours !== undefined || d.rate !== undefined) ? r2(hours * rate) : w.price);
    if (!(hours >= 0) || !(rate >= 0) || !(price >= 0)) return err('bad_value', 'Некорректные числа');
    const mech = d.mechanicId !== undefined ? (+d.mechanicId || null) : w.mechanic_id;
    if ((r2(hours) !== w.hours || price !== w.price || mech !== w.mechanic_id) && one('SELECT 1 x FROM sto_wo_statement_items WHERE work_id=?', w.id)) return err('in_statement', 'Работа уже попала в ведомость зарплаты: часы, цену и механика менять нельзя (удалите строку ведомости или добавьте новую работу)');
    const skillMsg = d.mechanicId ? W.skillWarn(t, +d.mechanicId, w.grp) : null;   // master skill (2026-12-09)
    if (skillMsg && W.strict(t) && +d.mechanicId !== w.mechanic_id) return err('no_skill', skillMsg);
    const approval = d.approval && ['approved', 'draft', 'rejected'].includes(d.approval) ? d.approval : w.approval;
    const name = d.name !== undefined && String(d.name).trim() ? String(d.name).trim().slice(0, 300) : w.name, grp = d.grp !== undefined ? String(d.grp).slice(0, 80) : w.grp, note = d.note !== undefined ? String(d.note).slice(0, 300) : w.note;
    run('UPDATE sto_wo_works SET name=?,grp=?,hours=?,rate=?,price=?,mechanic_id=?,approval=?,done=?,fact_min=?,note=? WHERE id=?', name, grp, r2(hours), rate, price, mech, approval, d.done !== undefined ? (d.done ? 1 : 0) : w.done, d.factMin !== undefined ? (+d.factMin || null) : w.fact_min, note, w.id);
    const lab = 'Работа «' + w.name + '»: ', lg = (f, l, a, b) => { if (String(a == null ? '' : a) !== String(b == null ? '' : b)) X.logChange(t, o.id, user, 'work', w.id, f, lab + l, a, b, ''); };
    lg('name', 'название', w.name, name); lg('grp', 'группа', w.grp, grp); lg('hours', 'нормо-часы', w.hours, r2(hours)); lg('rate', 'цена н/ч', w.rate, rate); lg('price', 'сумма', w.price, price);
    lg('mechanic', 'механик', masterName(t, w.mechanic_id) || '—', masterName(t, mech) || '—'); lg('approval', 'согласование', w.approval, approval); lg('note', 'заметка', w.note, note);
    recalc(o.id); return skillMsg ? { ok: true, warning: skillMsg } : { ok: true };
  }
  function deleteWork(t, orderId, wid, user) {
    const o = one(OSEL, +orderId, t); if (!o) return err('not_found', 'Заказ-наряд не найден'); if (locked(o)) return lockedErr(o);
    if (one('SELECT 1 x FROM sto_wo_statement_items WHERE work_id=?', +wid)) return err('in_statement', 'Работа уже попала в ведомость зарплаты');
    const w = one('SELECT * FROM sto_wo_works WHERE id=? AND order_id=?', +wid, o.id); if (!w) return err('not_found', 'Работа не найдена');
    run('DELETE FROM sto_wo_works WHERE id=?', w.id); history(t, o.id, 'work', null, null, user, 'Удалена работа: ' + w.name); recalc(o.id); return { ok: true };
  }
  function addPart(t, orderId, d, user, silent) {
    const o = one(OSEL, +orderId, t); if (!o) return err('not_found', 'Заказ-наряд не найден'); if (locked(o)) return lockedErr(o);
    const name = String(d.name || '').trim(); if (!name) return err('no_name', 'Укажите название детали');
    const qty = Number(d.qty) > 0 ? Number(d.qty) : 1, price = r2(d.price), source = ['stock', 'order', 'client', 'other'].includes(d.source) ? d.source : 'stock';
    if (!(price >= 0) || !(Number(d.cost || 0) >= 0)) return err('bad_value', 'Цена и закупка не могут быть отрицательными');   // audit 2026-12-09
    const approval = ['approved', 'draft'].includes(d.approval) ? d.approval : defApproval(o);
    const id = +run('INSERT INTO sto_wo_parts(tenant_id,order_id,item_id,article,brand,name,qty,price,cost,source,supplier,supplier_id,supplier_order_id,approval,note,sort) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,(SELECT coalesce(max(sort),0)+1 FROM sto_wo_parts WHERE order_id=?))',
      t, o.id, +d.itemId || null, String(d.article || '').slice(0, 80), String(d.brand || '').slice(0, 60), name.slice(0, 300), qty, source === 'client' ? 0 : price, r2(d.cost), source, String(d.supplier || '').slice(0, 80), +d.supplierId || null, +d.supplierOrderId || null, approval, String(d.note || '').slice(0, 300), o.id).lastInsertRowid;
    try { const pr = one('SELECT * FROM sto_wo_parts WHERE id=?', id), lid = linkLine(t, o, pr); if (lid) run('UPDATE sto_wo_parts SET parts_line_id=? WHERE id=?', lid, id); }
    catch (e) { run('DELETE FROM sto_wo_parts WHERE id=?', id); return err('stock', 'Склад: ' + e.message); }
    if (!silent) { history(t, o.id, 'part', null, null, user, 'Деталь: ' + name + ' × ' + qty); recalc(o.id); }
    return { ok: true, id };
  }
  function updatePart(t, orderId, pid, d, user) {
    const o = one(OSEL, +orderId, t); if (!o) return err('not_found', 'Заказ-наряд не найден'); if (locked(o)) return lockedErr(o);
    const p = one('SELECT * FROM sto_wo_parts WHERE id=? AND order_id=?', +pid, o.id); if (!p) return err('not_found', 'Деталь не найдена');
    d = d || {}; const qty = d.qty !== undefined ? Number(d.qty) : p.qty, cost = d.cost !== undefined ? r2(d.cost) : p.cost;
    let price = d.price !== undefined ? r2(d.price) : p.price; if (!(qty > 0) || !(price >= 0) || !(cost >= 0)) return err('bad_value', 'Некорректные числа');
    const source = d.source && ['stock', 'order', 'client', 'other'].includes(d.source) ? d.source : p.source;
    if (source !== p.source && (['stock', 'order'].includes(source) || ['stock', 'order'].includes(p.source))) return err('bad_source', 'Источник «Склад» и «Заказ у поставщика» связаны с резервом: удалите деталь и добавьте заново через склад / проценку');
    if (source === 'client') price = 0;
    const approval = d.approval && ['approved', 'draft', 'rejected'].includes(d.approval) ? d.approval : p.approval;
    const name = d.name !== undefined && String(d.name).trim() ? String(d.name).trim().slice(0, 300) : p.name, article = d.article !== undefined ? String(d.article).slice(0, 80) : p.article, brand = d.brand !== undefined ? String(d.brand).slice(0, 60) : p.brand;
    const supplier = d.supplier !== undefined ? String(d.supplier).slice(0, 80) : p.supplier, note = d.note !== undefined ? String(d.note).slice(0, 300) : p.note;
    run('UPDATE sto_wo_parts SET name=?,article=?,brand=?,qty=?,price=?,cost=?,source=?,supplier=?,approval=?,note=? WHERE id=?', name, article, brand, qty, price, cost, source, supplier, approval, note, p.id);
    const lab = 'Деталь «' + p.name + '»: ', lg = (f, l, a, b) => { if (String(a == null ? '' : a) !== String(b == null ? '' : b)) X.logChange(t, o.id, user, 'part', p.id, f, lab + l, a, b, ''); };
    lg('name', 'название', p.name, name); lg('article', 'артикул', p.article, article); lg('brand', 'бренд', p.brand, brand); lg('qty', 'количество', p.qty, qty); lg('price', 'цена', p.price, price); lg('cost', 'закупка', p.cost, cost);
    lg('source', 'источник', p.source, source); lg('supplier', 'поставщик', p.supplier, supplier); lg('approval', 'согласование', p.approval, approval); lg('note', 'заметка', p.note, note);
    const relevant = qty !== p.qty || price !== p.price || approval !== p.approval || (p.source === 'order' && (article !== p.article || brand !== p.brand || name !== p.name || cost !== p.cost || supplier !== p.supplier));
    if (relevant && (p.parts_line_id || (p.approval === 'rejected' && approval !== 'rejected'))) {   // recreate the reserve/order in parts for the new data (reserve and postings are not lost: the old line is released, the new one takes its place)
      try { if (p.parts_line_id) unlinkLine(t, p); run('UPDATE sto_wo_parts SET parts_line_id=NULL WHERE id=?', p.id); if (approval !== 'rejected') { const lid = linkLine(t, o, one('SELECT * FROM sto_wo_parts WHERE id=?', p.id)); if (lid) run('UPDATE sto_wo_parts SET parts_line_id=? WHERE id=?', lid, p.id); } }
      catch (e) { run('UPDATE sto_wo_parts SET name=?,article=?,brand=?,qty=?,price=?,cost=?,source=?,supplier=?,approval=?,note=? WHERE id=?', p.name, p.article, p.brand, p.qty, p.price, p.cost, p.source, p.supplier, p.approval, p.note, p.id); try { const lid = p.parts_line_id ? linkLine(t, o, one('SELECT * FROM sto_wo_parts WHERE id=?', p.id)) : null; if (lid) run('UPDATE sto_wo_parts SET parts_line_id=? WHERE id=?', lid, p.id); } catch { } return err('stock', 'Склад: ' + e.message); }
    }
    recalc(o.id); return { ok: true };
  }
  function deletePart(t, orderId, pid, user) {
    const o = one(OSEL, +orderId, t); if (!o) return err('not_found', 'Заказ-наряд не найден'); if (locked(o)) return lockedErr(o);
    const p = one('SELECT * FROM sto_wo_parts WHERE id=? AND order_id=?', +pid, o.id); if (!p) return err('not_found', 'Деталь не найдена');
    try { unlinkLine(t, p); } catch (e) { return err('stock', 'Склад: ' + e.message); }
    run('DELETE FROM sto_wo_parts WHERE id=?', p.id); history(t, o.id, 'part', null, null, user, 'Удалена деталь: ' + p.name); recalc(o.id); return { ok: true };
  }
  // Edit the whole order. Not issued - everything is editable. Issued/cancelled - totals, discount, lines and payments are locked (act posted),
  // the rest (client, car, diagnostics, custom fields, mechanic) - only with a reason; everything goes to the change log.
  const CLOSED_BLOCK = ['discountPct'];
  function updateOrder(t, id, d, user) {
    const o = one(OSEL, +id, t); if (!o) return err('not_found', 'Заказ-наряд не найден'); d = Object.assign({}, d || {});
    const closed = locked(o), reason = String(d.reason || '').trim().slice(0, 300);
    if (d.clientId && hasTable('sto_crm_clients')) { const c = one('SELECT * FROM sto_crm_clients WHERE id=? AND tenant_id=?', +d.clientId, t); if (c) { if (d.clientName === undefined) d.clientName = c.name; if (d.clientPhone === undefined) d.clientPhone = c.phone; } }
    const ch = [];
    for (const f of X.STD) {
      if (d[f.key] === undefined) continue; let nv = d[f.key];
      if (f.key === 'carClass') { if (!B.CAR_CLASSES[nv]) continue; }
      else if (f.int) nv = nv === '' || nv == null ? null : (+nv || null);
      else if (f.num) nv = Math.max(0, Math.min(100, +nv || 0));
      else if (f.key === 'plate') nv = String(nv || '').trim().toUpperCase().slice(0, 20);
      else if (f.key === 'vin') nv = vinFmt(nv);
      else nv = String(nv == null ? '' : nv).trim().slice(0, f.key === 'diagnosis' ? 4000 : f.key === 'complaint' || f.key === 'comment' ? 2000 : 120);
      if (f.key === 'clientName' && !nv && !String(d.clientPhone !== undefined ? d.clientPhone : o.client_phone).trim()) return err('no_client', 'Укажите клиента (имя или телефон)');
      const ov = o[f.col]; if (String(ov == null ? '' : ov) === String(nv == null ? '' : nv)) continue;
      ch.push({ f, col: f.col, ov, nv });
    }
    let fv = null; if (d.fields) { fv = X.saveValues(t, o.id, d.fields, user, reason); if (!fv.ok) return fv; if (!fv.todo.length) fv = null; }
    if (!ch.length && !fv && d.clientId === undefined) return { ok: true, order: getOrder(t, o.id), changed: [] };
    if (closed) {
      const bad = ch.find(c => CLOSED_BLOCK.includes(c.f.key)); if (bad) return err('locked', 'Заказ-наряд выдан: «' + bad.f.label + '» и суммы заблокированы — акт уже проведён');
      if (o.status === 'cancelled') return lockedErr(o);
      const onlyComment = !fv && ch.every(c => c.f.key === 'comment');
      if (!onlyComment && reason.length < 3) return err('reason', 'Заказ-наряд выдан: укажите причину правки (для журнала изменений)', { needReason: true });
    }
    const set = [], args = [];
    for (const c of ch) { set.push(c.col + '=?'); args.push(c.nv); if (c.f.key === 'plate') { set.push('plate_norm=?'); args.push(plateNorm(c.nv)); } if (c.f.key === 'vin') { set.push('vin_norm=?'); args.push(V.normKey(c.nv)); } }
    if (d.clientId !== undefined) { set.push('client_id=?'); args.push(+d.clientId || null); }
    else if (ch.some(c => c.f.key === 'clientPhone')) set.push('client_id=NULL');   // the phone changed - this is a different person now, do not keep the previous card
    tx(() => {
      if (set.length) run(`UPDATE sto_wo_orders SET ${set.join(',')},updated_at=datetime('now') WHERE id=?`, ...args, o.id);
      for (const c of ch) {
        const nm = c.f.key === 'mechanicId' ? (x => x ? masterName(t, x) || '№' + x : '—') : c.f.key === 'carClass' ? (x => (B.CAR_CLASSES[x] || x || '—').split('(')[0].trim()) : (x => x == null || x === '' ? '—' : x);
        X.logChange(t, o.id, user, 'order', null, c.f.key, c.f.label, nm(c.ov), nm(c.nv), reason);
      }
      if (fv) fv.apply();
      if (ch.some(c => c.f.key === 'vin') && o.car_id && hasTable('sto_crm_cars')) { const nv = ch.find(c => c.f.key === 'vin').nv; try { run("UPDATE sto_crm_cars SET vin=? WHERE id=? AND tenant_id=? AND (vin='' OR vin IS NULL)", nv, o.car_id, t); } catch { } }
    });
    recalc(o.id); return { ok: true, order: getOrder(t, o.id), changed: ch.map(c => c.f.label).concat(fv ? fv.todo.map(x => x.f.label) : []) };
  }

  function shapeOrder(o) {
    if (!o) return null; const due = r2(o.total - o.paid);
    return { id: o.id, number: o.number, status: o.status, statusRu: STATUS_RU[o.status], bookingId: o.booking_id, clientId: o.client_id, carId: o.car_id, clientName: o.client_name, clientPhone: o.client_phone,
      make: o.make, model: o.model, year: o.year, plate: o.plate, vin: o.vin, engine: o.engine || '', body: o.body || '', gearbox: o.gearbox || '', mileage: o.mileage, carClass: o.car_class, carTitle: [o.make, o.model, o.year ? '(' + o.year + ')' : ''].filter(Boolean).join(' '),
      complaint: o.complaint, diagnosis: o.diagnosis, comment: o.comment, mechanicId: o.mechanic_id, postId: o.post_id, discountPct: o.discount_pct,
      totalWorks: o.total_works, totalParts: o.total_parts, total: o.total, paid: o.paid, due, payStatus: o.total > 0 && o.paid >= o.total ? 'paid' : (o.paid > 0 ? 'partial' : 'unpaid'), hoursTotal: o.hours_total, pendingCount: o.pending_count,
      actId: o.act_id, actNumber: o.act_number, actUrl: o.act_id ? '/sto/api/acc/acts/' + o.act_id + '/pdf' : null, pdfUrl: '/sto/api/wo/orders/' + o.id + '/pdf', source: o.source,
      openedAt: o.opened_at, acceptedAt: o.accepted_at, inWorkAt: o.in_work_at, readyAt: o.ready_at, issuedAt: o.issued_at, issuedDate: o.issued_date, demo: !!o.demo };
  }
  const shapeWork = w => ({ id: w.id, normId: w.norm_id, grp: w.grp, name: w.name, hours: w.hours, rate: w.rate, price: w.price, mechanicId: w.mechanic_id, approval: w.approval, done: !!w.done, factMin: w.fact_min, extra: !!w.extra, note: w.note });
  const shapePart = p => ({ id: p.id, itemId: p.item_id, article: p.article, brand: p.brand, name: p.name, qty: p.qty, price: p.price, cost: p.cost, sum: r2(p.qty * p.price), source: p.source, supplier: p.supplier, approval: p.approval, note: p.note });
  function getOrder(t, id) {
    const o = one(OSEL, +id, t); if (!o) return null; const s = shapeOrder(o);
    s.works = q('SELECT * FROM sto_wo_works WHERE order_id=? ORDER BY sort,id', o.id).map(shapeWork); s.parts = q('SELECT * FROM sto_wo_parts WHERE order_id=? ORDER BY sort,id', o.id).map(shapePart);
    s.payments = q('SELECT id,method,amount,date,advance,comment FROM sto_wo_payments WHERE order_id=? ORDER BY id', o.id).map(p => Object.assign(p, { methodRu: PAY_RU[p.method] }));
    s.history = q('SELECT kind,from_status,to_status,user_name,note,at FROM sto_wo_history WHERE order_id=? ORDER BY id', o.id);
    s.signatures = q('SELECT id,kind,name,at FROM sto_wo_signatures WHERE order_id=? ORDER BY id', o.id);
    s.approvals = q('SELECT id,token,status,message,client_comment,created_at,decided_at FROM sto_wo_approvals WHERE order_id=? ORDER BY id DESC', o.id);
    s.fields = X.orderFields(t, o.id); s.changes = X.changes(t, o.id, 150); s.closed = locked(o);
    s.mechanicName = masterName(t, o.mechanic_id); const nm = {}; for (const w of s.works) if (w.mechanicId && !nm[w.mechanicId]) nm[w.mechanicId] = masterName(t, w.mechanicId); s.mechanicNames = nm;
    s.next = locked(o) ? [] : STATUSES.slice(STATUSES.indexOf(o.status) + 1, STATUSES.indexOf(o.status) + 2);
    return s;
  }
  function listOrders(t, o) {
    o = o || {}; const w = ['tenant_id=?'], a = [t];
    if (o.status) { const st = String(o.status).split(','); w.push(`status IN (${st.map(() => '?').join(',')})`); a.push(...st); } else if (o.active) w.push("status NOT IN ('issued','cancelled')");
    if (o.mechanicId) { w.push('(mechanic_id=? OR id IN (SELECT order_id FROM sto_wo_works WHERE mechanic_id=?))'); a.push(+o.mechanicId, +o.mechanicId); }
    if (o.from) { w.push('date(opened_at)>=?'); a.push(o.from); } if (o.to) { w.push('date(opened_at)<=?'); a.push(o.to); }
    if (o.plate) { w.push('plate_norm=?'); a.push(plateNorm(o.plate)); }
    if (o.unpaid) w.push('total-paid>0.009');
    const lim = Math.min(+o.limit || 200, 1000), off = Math.max(+o.offset || 0, 0);
    let all = q(`SELECT * FROM sto_wo_orders WHERE ${w.join(' AND ')} ORDER BY id DESC`, ...a);
    if (o.q) { const s = String(o.q).toLowerCase().trim(); all = all.filter(r => [r.number, r.client_name, r.plate, r.make + ' ' + r.model, r.client_phone, r.vin, r.vin_norm].join('|').toLowerCase().includes(s)); }
    const rows = all.slice(off, off + lim).map(r => Object.assign(shapeOrder(r), { mechanicName: masterName(t, r.mechanic_id) }));
    return { ok: true, total: all.length, orders: rows };
  }
  function summary(t, from, to) {
    from = isDate(from) ? from : today().slice(0, 8) + '01'; to = isDate(to) ? to : today();
    const byStatus = {}; for (const r of q('SELECT status,count(*) n,coalesce(sum(total),0) s FROM sto_wo_orders WHERE tenant_id=? GROUP BY status', t)) byStatus[r.status] = { n: r.n, sum: r2(r.s) };
    const per = one("SELECT count(*) n, coalesce(sum(total),0) s, coalesce(sum(total_works),0) w, coalesce(sum(total_parts),0) p, coalesce(sum(hours_total),0) h FROM sto_wo_orders WHERE tenant_id=? AND status='issued' AND issued_date>=? AND issued_date<=?", t, from, to);
    const debt = one("SELECT count(*) n, coalesce(sum(total-paid),0) s FROM sto_wo_orders WHERE tenant_id=? AND status IN ('ready','issued') AND total-paid>0.009", t);
    return { ok: true, from, to, byStatus, issued: { n: per.n, sum: r2(per.s), works: r2(per.w), parts: r2(per.p), hours: r1(per.h) }, debt: { n: debt.n, sum: r2(debt.s) } };
  }

  // ===== statuses and act =====
  function setStatus(t, id, to, user, opts) {   // issue in one transaction: act + warehouse write-off + status; an error rolls everything back
    if (to !== 'issued') return setStatusRaw(t, id, to, user, opts);
    const RB = { rb: 1 }; let res;
    try { db.transaction(() => { res = setStatusRaw(t, id, to, user, opts); if (!res.ok) throw RB; })(); } catch (e) { if (e !== RB) throw e; }
    return res;
  }
  function setStatusRaw(t, id, to, user, opts) {
    opts = opts || {}; const o = one(OSEL, +id, t); if (!o) return err('not_found', 'Заказ-наряд не найден');
    if (to !== 'cancelled' && !STATUSES.includes(to)) return err('bad_status', 'Неизвестный статус');
    if (o.status === to) return { ok: true, order: getOrder(t, o.id) };
    if (o.status === 'issued') return err('locked', 'Заказ-наряд уже выдан');
    if (o.status === 'cancelled' && to !== 'request') return err('locked', 'Заказ-наряд отменён: можно только вернуть в «Заявка»');
    if (to === 'cancelled' && o.paid > 0) return err('has_payments', 'По наряду есть оплата — сначала верните её (удалите платежи)');
    if (to === 'in_work' && !one("SELECT 1 x FROM sto_wo_works WHERE order_id=? AND approval='approved'", o.id) && !opts.force) return err('no_works', 'Нет согласованных работ: добавьте работы или согласуйте с клиентом');
    if (to === 'ready' && !one("SELECT 1 x FROM sto_wo_works WHERE order_id=? AND approval='approved'", o.id) && !one("SELECT 1 x FROM sto_wo_parts WHERE order_id=? AND approval='approved'", o.id)) return err('no_works', 'В наряде нет согласованных работ и деталей');
    if (to === 'issued') {
      if (!STATUSES.includes(o.status) || STATUSES.indexOf(o.status) < STATUSES.indexOf('in_work')) return err('too_early', 'Выдать можно после статуса «В работе»');
      if (o.pending_count > 0 && !opts.force) return err('pending', 'Есть несогласованные работы/детали (' + o.pending_count + '): согласуйте или отклоните их', { pending: o.pending_count });
      recalc(o.id); const o2 = one(OSEL, o.id, t); if (!(o2.total > 0)) return err('no_total', 'Сумма наряда равна нулю');
      { const miss = X.missingRequired(t, o2); if (miss.length) return err('required', 'Перед выдачей заполните обязательные поля: ' + miss.join(', '), { missing: miss }); }
      const r = issue(t, o2, isDate(opts.date) ? opts.date : null); if (!r.ok) return r;
    }
    const col = { accepted: 'accepted_at', in_work: 'in_work_at', ready: 'ready_at' }[to];
    run(`UPDATE sto_wo_orders SET status=?${col ? `,${col}=coalesce(${col},'${nowTs()}')` : ''},updated_at=datetime('now') WHERE id=?`, to, o.id);
    history(t, o.id, 'status', o.status, to, user, opts.note || '');
    const crm = crmApi(); if (crm && crm.updateBookingStatus && o.booking_id) { try { const m = { in_work: 'in_work', ready: 'done', issued: 'issued' }[to]; if (m) crm.updateBookingStatus(t, o.booking_id, m, {}); } catch { } }
    if (to === 'ready' && notify) { try { notify(t, `Наряд ${o.number} (${o.make} ${o.model} ${o.plate}) готов к выдаче. К оплате: ${money(o.total - o.paid)} ₽`); } catch { } }
    return { ok: true, order: getOrder(t, o.id) };
  }
  function issue(t, o, date) {
    const acc = accApi(), k = 1 - (Number(o.discount_pct) || 0) / 100;
    const works = q("SELECT * FROM sto_wo_works WHERE order_id=? AND approval='approved' ORDER BY sort,id", o.id).map(w => ({ name: w.name + (w.hours ? ' (' + w.hours + ' н/ч)' : ''), qty: 1, price: r2(w.price * k) }));
    const parts = q("SELECT * FROM sto_wo_parts WHERE order_id=? AND approval='approved' AND source!='client' ORDER BY sort,id", o.id).map(p => ({ name: p.name, article: p.article, brand: p.brand, qty: p.qty, price: p.price, cost: p.cost || undefined, itemId: p.item_id || undefined }));
    let act = null;
    const P = partsApi(), all = q("SELECT * FROM sto_wo_parts WHERE order_id=? AND parts_line_id IS NOT NULL", o.id), linked = all.filter(p => p.approval === 'approved' && p.source !== 'client');
    for (const p of all.filter(p => !linked.includes(p))) { try { unlinkLine(t, p); run('UPDATE sto_wo_parts SET parts_line_id=NULL WHERE id=?', p.id); } catch { } }   // unapproved ones - release the reserve
    if (linked.length && P && P.closeWorkOrder) {   // one common closing: warehouse write-off + act (works + parts) without double write-off (partsWrittenOff)
      try {
        const extra = q("SELECT * FROM sto_wo_parts WHERE order_id=? AND approval='approved' AND source!='client' AND parts_line_id IS NULL", o.id).map(p => ({ name: p.name, article: p.article, brand: p.brand, qty: p.qty, price: p.price, cost: p.cost || undefined }));
        const r = P.closeWorkOrder(t, woKey(o), { client: o.client_name || o.client_phone, phone: o.client_phone, car: [o.make, o.model].filter(Boolean).join(' '), plate: o.plate, vin: o.vin, comment: 'Заказ-наряд ' + o.number, date: date || undefined, works, extraParts: extra, createAct: true }, {});
        act = r && r.act;
      } catch (e) { return err('act_failed', 'Не удалось закрыть наряд: ' + e.message); }
    } else if (acc && acc.createAct) {
      try { act = acc.createAct(t, { client: { name: o.client_name || o.client_phone, phone: o.client_phone }, car: [o.make, o.model].filter(Boolean).join(' '), plate: o.plate, vin: o.vin, mileage: o.mileage ? String(o.mileage) : undefined, works, parts, comment: 'Заказ-наряд ' + o.number, demo: o.demo ? 1 : 0, date: date || undefined }); }
      catch (e) { return err('act_failed', 'Не удалось создать акт в бухгалтерии: ' + e.message); }
    }
    run("UPDATE sto_wo_orders SET act_id=?,act_number=?,issued_at=datetime('now'),issued_date=? WHERE id=?", act && act.id || null, act && act.number || null, date || today(), o.id);
    if (act && hasTable('sto_acc_ops')) for (const p of q('SELECT acc_op_id FROM sto_wo_payments WHERE order_id=? AND advance=1 AND acc_op_id IS NOT NULL', o.id)) { try { run("UPDATE sto_acc_ops SET doc_type='act', doc_id=? WHERE id=? AND tenant_id=?", act.id, p.acc_op_id, t); } catch { } }
    return { ok: true, act };
  }

  // ===== payment =====
  function addPayment(t, orderId, d, user) {
    const o = one(OSEL, +orderId, t); if (!o) return err('not_found', 'Заказ-наряд не найден'); if (o.status === 'cancelled') return err('locked', 'Заказ-наряд отменён');
    const amount = r2(d.amount); if (!(amount > 0)) return err('bad_amount', 'Сумма должна быть больше нуля');
    if (d.method != null && d.method !== '' && !['cash', 'card', 'bank'].includes(d.method)) return err('bad_method', 'Способ оплаты: cash, card или bank');   // audit 2026-12-09
    const method = ['cash', 'card', 'bank'].includes(d.method) ? d.method : 'cash', date = isDate(d.date) ? d.date : today(), isAct = o.status === 'issued' && o.act_id;
    if (o.status === 'issued' && amount > r2(o.total - o.paid) + 0.001) return err('overpay', 'Сумма больше остатка к оплате (' + money(o.total - o.paid) + ' ₽)');
    const acc = accApi(); let opId = null;
    if (acc && acc.addOperation) {
      try {
        const base = { type: 'income', amount, date, account: method, comment: (isAct ? 'Оплата по наряду ' : 'Аванс по наряду ') + o.number + (d.comment ? ' · ' + d.comment : ''), source: 'wo', demo: o.demo ? 1 : 0 };
        const op = isAct ? acc.addOperation(t, Object.assign(base, { category: 'Оплата работ', doc_type: 'act', doc_id: o.act_id, cp_id: ((acc.getAct && acc.getAct(t, o.act_id)) || {}).cp_id }))
          : acc.addOperation(t, Object.assign(base, { category: 'Аванс клиента', counterparty: o.client_name || o.client_phone }));
        opId = op && op.id || null;
      } catch (e) { return err('acc_failed', 'Бухгалтерия не приняла платёж: ' + e.message); }
    }
    const id = +run('INSERT INTO sto_wo_payments(tenant_id,order_id,method,amount,date,advance,acc_op_id,comment,user_id,demo) VALUES (?,?,?,?,?,?,?,?,?,?)', t, o.id, method, amount, date, isAct ? 0 : 1, opId, String(d.comment || '').slice(0, 300), user && user.userId || null, o.demo ? 1 : 0).lastInsertRowid;
    history(t, o.id, 'payment', null, null, user, `Оплата ${PAY_RU[method]}: ${money(amount)} ₽`); recalc(o.id);
    return { ok: true, id, order: getOrder(t, o.id) };
  }
  function deletePayment(t, orderId, pid, user) {
    const o = one(OSEL, +orderId, t); if (!o) return err('not_found', 'Заказ-наряд не найден'); const p = one('SELECT * FROM sto_wo_payments WHERE id=? AND order_id=?', +pid, o.id); if (!p) return err('not_found', 'Платёж не найден');
    const acc = accApi(); if (p.acc_op_id && acc && acc.deleteOperation) { try { acc.deleteOperation(t, p.acc_op_id); } catch (e) { return err('acc_failed', e.message); } }
    run('DELETE FROM sto_wo_payments WHERE id=?', p.id); history(t, o.id, 'payment', null, null, user, `Платёж отменён: ${money(p.amount)} ₽ (сторно в бухгалтерии)`); recalc(o.id); return { ok: true, order: getOrder(t, o.id) };
  }

  // ===== signatures =====
  function addSignature(t, orderId, d, ip) {
    const o = one(OSEL, +orderId, t); if (!o) return err('not_found', 'Заказ-наряд не найден');
    const png = String(d.png || ''); if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(png) || png.length > 400000) return err('bad_sign', 'Подпись должна быть изображением PNG');
    const kind = ['intake', 'approval', 'issue'].includes(d.kind) ? d.kind : 'intake';
    const id = +run('INSERT INTO sto_wo_signatures(tenant_id,order_id,kind,name,png,ip) VALUES (?,?,?,?,?,?)', t, o.id, kind, String(d.name || o.client_name || '').slice(0, 120), png, ip || '').lastInsertRowid;
    history(t, o.id, 'signature', null, null, d.user, 'Подпись клиента: ' + ({ intake: 'приёмка', approval: 'согласование', issue: 'выдача' }[kind])); return { ok: true, id };
  }
  const signatureImg = (t, orderId, kind) => one('SELECT * FROM sto_wo_signatures WHERE order_id=? AND tenant_id=? AND kind=? ORDER BY id DESC LIMIT 1', +orderId, t, kind) || null;

  // ===== approval of extra works by link =====
  function requestApproval(t, orderId, d, user, baseUrl) {
    const o = one(OSEL, +orderId, t); if (!o) return err('not_found', 'Заказ-наряд не найден'); if (locked(o)) return err('locked', 'Заказ-наряд закрыт');
    d = d || {}; const nW = one("SELECT count(*) n FROM sto_wo_works WHERE order_id=? AND approval IN ('draft','pending')", o.id).n, nP = one("SELECT count(*) n FROM sto_wo_parts WHERE order_id=? AND approval IN ('draft','pending')", o.id).n;
    if (!nW && !nP) return err('nothing', 'Нет работ и деталей, ожидающих согласования');
    const token = crypto.randomBytes(18).toString('hex'), exp = new Date(Date.now() + (+d.ttlHours || 72) * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
    const id = tx(() => {
      run("UPDATE sto_wo_approvals SET status='replaced' WHERE order_id=? AND status='pending'", o.id);
      const aid = +run('INSERT INTO sto_wo_approvals(tenant_id,order_id,token,message,expires_at) VALUES (?,?,?,?,?)', t, o.id, token, String(d.message || '').slice(0, 1000), exp).lastInsertRowid;
      run("UPDATE sto_wo_works SET approval='pending', approval_id=? WHERE order_id=? AND approval IN ('draft','pending')", aid, o.id);
      run("UPDATE sto_wo_parts SET approval='pending', approval_id=? WHERE order_id=? AND approval IN ('draft','pending')", aid, o.id);
      return aid;
    });
    if (['request', 'accepted', 'diagnostics'].includes(o.status)) { run("UPDATE sto_wo_orders SET status='approval' WHERE id=?", o.id); history(t, o.id, 'status', o.status, 'approval', user, 'Ссылка на согласование создана'); }
    else history(t, o.id, 'approval', null, null, user, 'Запрошено согласование доп. работ');
    recalc(o.id); const url = (baseUrl || '') + '/sto/wo/a/' + token;
    const kd = 1 - (Number(o.discount_pct) || 0) / 100, mny = x => Math.round(x).toLocaleString('ru-RU').replace(/\u00a0/g, ' ') + ' ₽';
    const lines = q('SELECT name,price FROM sto_wo_works WHERE approval_id=? ORDER BY sort,id', id).map(w => ({ n: w.name, s: w.price * kd })).concat(q('SELECT name,qty,price FROM sto_wo_parts WHERE approval_id=? ORDER BY sort,id', id).map(p => ({ n: p.name + (p.qty > 1 ? ' × ' + p.qty : ''), s: p.price * p.qty })));
    const bs = {}; for (const r of q("SELECT key,value FROM sto_book_settings WHERE tenant_id=? AND key IN ('brand_name','address','phone')", t)) bs[r.key] = r.value;
    const tn = one('SELECT name,phone FROM sto_core_tenants WHERE id=?', t) || {}; const nm = bs.brand_name || String(tn.name || '').replace(/\s*\(демо\)/i, '').replace(/,.*$/, '') || 'СТО';
    const head = [/^СТО/i.test(nm) ? nm.replace(/^СТО\s*/i, 'СТО «') + '»' : 'СТО «' + nm + '»', bs.address, bs.phone || tn.phone].filter(x => x && String(x).trim()).join(', ');
    const total = lines.reduce((s, x) => s + x.s, 0);
    const clientText = head + '\nЗдравствуйте! Нужно ваше согласие на работы по ' + [o.make, o.model].filter(Boolean).join(' ') + (o.plate ? ' ' + o.plate : '') + ':\n' + lines.slice(0, 8).map(x => '• ' + x.n + ' — ' + mny(x.s)).join('\n') + (lines.length > 8 ? '\n• и ещё ' + (lines.length - 8) : '') + '\nИтого: ' + mny(total) + '\nПосмотреть и подтвердить:\n' + url;
    return { ok: true, id, token, url, expiresAt: exp, clientText };
  }
  function approvalView(token) {
    const a = one('SELECT * FROM sto_wo_approvals WHERE token=?', String(token || '')); if (!a) return null;
    const o = one('SELECT * FROM sto_wo_orders WHERE id=?', a.order_id);
    const expired = a.status === 'pending' && a.expires_at && a.expires_at < nowTs();
    return { approval: { id: a.id, status: expired ? 'expired' : a.status, message: a.message, decidedAt: a.decided_at, comment: a.client_comment }, order: shapeOrder(o), tenantId: a.tenant_id,
      works: q('SELECT * FROM sto_wo_works WHERE approval_id=? ORDER BY sort,id', a.id).map(shapeWork), parts: q('SELECT * FROM sto_wo_parts WHERE approval_id=? ORDER BY sort,id', a.id).map(shapePart),
      baseWorks: q("SELECT name,hours,price FROM sto_wo_works WHERE order_id=? AND approval='approved' ORDER BY sort,id", o.id), baseParts: q("SELECT name,qty,price FROM sto_wo_parts WHERE order_id=? AND approval='approved' AND source!='client' ORDER BY sort,id", o.id) };
  }
  function approvalDecide(token, d, ip) {
    const v = approvalView(token); if (!v) return err('not_found', 'Ссылка не найдена');
    if (v.approval.status !== 'pending') return err('closed', v.approval.status === 'expired' ? 'Срок действия ссылки истёк, обратитесь в сервис' : 'Решение уже принято');
    const t = v.tenantId, oid = v.order.id, aid = v.approval.id, okW = new Set((d.approveWorks || []).map(Number)), okP = new Set((d.approveParts || []).map(Number));
    let na = 0, nr = 0;
    tx(() => {
      for (const w of v.works) { const ok = okW.has(w.id); run('UPDATE sto_wo_works SET approval=? WHERE id=?', ok ? 'approved' : 'rejected', w.id); ok ? na++ : nr++; }
      for (const p of v.parts) { const ok = okP.has(p.id); run('UPDATE sto_wo_parts SET approval=? WHERE id=?', ok ? 'approved' : 'rejected', p.id); ok ? na++ : nr++; if (!ok) { const pr = one('SELECT * FROM sto_wo_parts WHERE id=?', p.id); try { unlinkLine(t, pr); run('UPDATE sto_wo_parts SET parts_line_id=NULL WHERE id=?', p.id); } catch { } } }
      run("UPDATE sto_wo_approvals SET status=?,client_comment=?,decided_at=datetime('now'),decided_ip=? WHERE id=?", na ? (nr ? 'partial' : 'approved') : 'rejected', String(d.comment || '').slice(0, 1000), ip || '', aid);
    });
    if (d.png) addSignature(t, oid, { kind: 'approval', png: d.png, name: d.name || v.order.clientName, user: { name: 'Клиент' } }, ip);
    const cur = one('SELECT status FROM sto_wo_orders WHERE id=?', oid).status;
    if (cur === 'approval' && na) run("UPDATE sto_wo_orders SET status='in_work', in_work_at=coalesce(in_work_at,datetime('now')) WHERE id=?", oid);
    history(t, oid, 'approval', cur, cur === 'approval' && na ? 'in_work' : null, { name: 'Клиент по ссылке' }, `Клиент: согласовано ${na}, отклонено ${nr}` + (d.comment ? '. «' + String(d.comment).slice(0, 200) + '»' : ''));
    recalc(oid);
    if (notify) { try { notify(t, `Клиент ответил по наряду ${v.order.number} (${v.order.make} ${v.order.model}): согласовано ${na}, отклонено ${nr}` + (d.comment ? '. Комментарий: ' + String(d.comment).slice(0, 200) : '')); } catch { } }
    const kd = 1 - (Number(one('SELECT discount_pct FROM sto_wo_orders WHERE id=?', oid).discount_pct) || 0) / 100;
    const approvedSum = r2(v.works.filter(w => okW.has(w.id)).reduce((s, w) => s + w.price * kd, 0) + v.parts.filter(p => okP.has(p.id)).reduce((s, p) => s + p.qty * p.price, 0));
    return { ok: true, approved: na, rejected: nr, approvedSum, orderTotal: one('SELECT total FROM sto_wo_orders WHERE id=?', oid).total };   // audit 2026-12-09: the server calculates the total
  }

  // ===== car history =====
  function vehicleHistory(t, o) {
    o = o || {}; const w = ['tenant_id=?', "status!='cancelled'"], a = [t];
    if (o.orderId) { const x = one(OSEL, +o.orderId, t); if (x) { o.plate = o.plate || x.plate; o.vin = o.vin || x.vin; } }
    const vn = V.normKey(o.vin), vinOk = vn.length >= 9, pn = plateNorm(o.plate);
    if (o.carId) { w.push('car_id=?'); a.push(+o.carId); }
    else if (vinOk && pn) { w.push("(vin_norm=? OR (plate_norm=? AND vin_norm=''))"); a.push(vn, pn); }   // same VIN, or same plate where no VIN was entered
    else if (vinOk) { w.push('vin_norm=?'); a.push(vn); }
    else if (pn) { w.push('plate_norm=?'); a.push(pn); }
    else return err('no_key', 'Укажите госномер, VIN или carId');
    const orders = q(`SELECT * FROM sto_wo_orders WHERE ${w.join(' AND ')} ORDER BY id DESC LIMIT 100`, ...a).map(r => {
      const s = shapeOrder(r); s.works = q("SELECT name,hours,price,mechanic_id FROM sto_wo_works WHERE order_id=? AND approval='approved' ORDER BY sort,id", r.id).map(x => ({ name: x.name, hours: x.hours, price: x.price, mechanic: masterName(t, x.mechanic_id) }));
      s.parts = q("SELECT name,article,brand,qty,price FROM sto_wo_parts WHERE order_id=? AND approval='approved' ORDER BY sort,id", r.id); return s;
    });
    const done = orders.filter(x => x.status === 'issued');
    return { ok: true, visits: done.length, spent: r2(done.reduce((s, x) => s + x.total, 0)), lastMileage: (orders.find(x => x.mileage) || {}).mileage || null, lastVisit: done[0] && done[0].issuedDate || null, orders };
  }
  function vehicles(t, qs) {
    const s = String(qs || '').toLowerCase().trim();
    const rows = q("SELECT plate,plate_norm,max(make) make,max(model) model,max(vin) vin,max(client_name) client_name,max(client_phone) client_phone,count(*) visits,max(id) last_id FROM sto_wo_orders WHERE tenant_id=? AND plate_norm!='' GROUP BY plate_norm ORDER BY last_id DESC", t);
    return (s ? rows.filter(r => [r.plate, r.make + ' ' + r.model, r.client_name, r.vin, r.client_phone].join('|').toLowerCase().includes(s)) : rows).slice(0, 100);
  }

  // ===== mechanic payroll =====
  const schemeOf = (t, mid) => one('SELECT * FROM sto_wo_pay_schemes WHERE tenant_id=? AND master_id=?', t, +mid);
  function listSchemes(t) { return masters(t, true).map(m => { const s = schemeOf(t, m.id); return { masterId: m.id, name: m.name, speciality: m.speciality, active: !!m.active, scheme: s ? { kind: s.kind, kindRu: SCHEME_RU[s.kind], percent: s.percent, partsPercent: s.parts_percent, hourlyRate: s.hourly_rate, salary: s.salary, note: s.note } : null }; }); }
  function saveScheme(t, d) {
    const mid = +d.masterId; if (!mid || !masterName(t, mid)) return err('no_master', 'Механик не найден');
    const kind = SCHEME_RU[d.kind] ? d.kind : 'percent', f = x => Math.max(0, Number(x) || 0);
    if (f(d.percent) > 100 || f(d.partsPercent) > 100) return err('bad_percent', 'Процент не может быть больше 100');
    run("INSERT INTO sto_wo_pay_schemes(tenant_id,master_id,kind,percent,parts_percent,hourly_rate,salary,note) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id,master_id) DO UPDATE SET kind=excluded.kind,percent=excluded.percent,parts_percent=excluded.parts_percent,hourly_rate=excluded.hourly_rate,salary=excluded.salary,note=excluded.note,updated_at=datetime('now')",
      t, mid, kind, f(d.percent), f(d.partsPercent), f(d.hourlyRate), f(d.salary), String(d.note || '').slice(0, 200)); return { ok: true };
  }
  function addAdj(t, d) {
    const mid = +d.masterId; if (!masterName(t, mid)) return err('no_master', 'Механик не найден'); const kind = d.kind === 'fine' ? 'fine' : 'bonus', amount = r2(d.amount); if (!(amount > 0)) return err('bad_amount', 'Сумма должна быть больше нуля');
    return { ok: true, id: +run('INSERT INTO sto_wo_pay_adj(tenant_id,master_id,kind,amount,date,comment,order_id) VALUES (?,?,?,?,?,?,?)', t, mid, kind, amount, isDate(d.date) ? d.date : today(), String(d.comment || '').slice(0, 300), +d.orderId || null).lastInsertRowid };
  }
  function deleteAdj(t, id) { const a = one('SELECT * FROM sto_wo_pay_adj WHERE id=? AND tenant_id=?', +id, t); if (!a) return err('not_found', 'Не найдено'); if (a.statement_id) return err('in_statement', 'Уже попало в ведомость'); run('DELETE FROM sto_wo_pay_adj WHERE id=?', a.id); return { ok: true }; }
  function listAdj(t, o) { o = o || {}; const w = ['tenant_id=?'], a = [t]; if (o.masterId) { w.push('master_id=?'); a.push(+o.masterId); } if (o.from) { w.push('date>=?'); a.push(o.from); } if (o.to) { w.push('date<=?'); a.push(o.to); } return q(`SELECT * FROM sto_wo_pay_adj WHERE ${w.join(' AND ')} ORDER BY date DESC,id DESC LIMIT 500`, ...a).map(r => Object.assign(r, { masterName: masterName(t, r.master_id) })); }
  function monthsFraction(from, to) {   // how many "monthly salaries" in the period (by calendar days)
    let s = 0; const a = new Date(from + 'T00:00:00Z'), b = new Date(to + 'T00:00:00Z');
    for (let d = new Date(a); d <= b; d.setUTCDate(d.getUTCDate() + 1)) { const dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); s += 1 / dim; } return s;
  }
  function eligibleWorks(t, from, to) {
    return q(`SELECT w.*, o.number, o.discount_pct, coalesce(w.mechanic_id,o.mechanic_id) eff_mech FROM sto_wo_works w JOIN sto_wo_orders o ON o.id=w.order_id
      WHERE w.tenant_id=? AND o.status='issued' AND o.issued_date>=? AND o.issued_date<=? AND w.approval='approved' AND w.id NOT IN (SELECT work_id FROM sto_wo_statement_items WHERE tenant_id=? AND kind='work' AND work_id IS NOT NULL) ORDER BY o.issued_date,w.id`, t, from, to, t);
  }
  function eligibleParts(t, from, to) {
    return q(`SELECT o.id order_id, o.number, o.mechanic_id, coalesce((SELECT sum(qty*price) FROM sto_wo_parts p WHERE p.order_id=o.id AND p.approval='approved' AND p.source!='client'),0) base FROM sto_wo_orders o
      WHERE o.tenant_id=? AND o.status='issued' AND o.issued_date>=? AND o.issued_date<=? AND o.mechanic_id IS NOT NULL AND o.id NOT IN (SELECT order_id FROM sto_wo_statement_items WHERE tenant_id=? AND kind='parts')`, t, from, to, t);
  }
  const lineBase = w => r2(w.price * (1 - (Number(w.discount_pct) || 0) / 100));
  function payrollPreview(t, from, to) {
    if (!isDate(from) || !isDate(to) || from > to) return err('bad_period', 'Укажите период: с … по …');
    const per = {}, get = mid => per[mid] || (per[mid] = { masterId: mid, name: masterName(t, mid) || ('#' + mid), scheme: schemeOf(t, mid), orders: new Set(), hours: 0, worksBase: 0, partsBase: 0, byPercent: 0, byHours: 0, byParts: 0, salary: 0, bonus: 0, fine: 0, items: [], adj: [] });
    for (const m of masters(t)) get(m.id);
    for (const w of eligibleWorks(t, from, to)) {
      if (!w.eff_mech) continue; const p = get(w.eff_mech), s = p.scheme, base = lineBase(w); let amt = 0;
      if (s && ['percent', 'salary_percent'].includes(s.kind)) { const x = r2(base * s.percent / 100); amt += x; p.byPercent = r2(p.byPercent + x); }
      if (s && ['hourly', 'salary_hourly'].includes(s.kind)) { const x = r2(w.hours * s.hourly_rate); amt += x; p.byHours = r2(p.byHours + x); }
      p.orders.add(w.order_id); p.hours = r2(p.hours + w.hours); p.worksBase = r2(p.worksBase + base); p.items.push({ kind: 'work', orderId: w.order_id, workId: w.id, hours: w.hours, base, amount: amt, number: w.number, name: w.name });
    }
    for (const x of eligibleParts(t, from, to)) { const p = get(x.mechanic_id), s = p.scheme; if (!s || !(s.parts_percent > 0) || !(x.base > 0)) continue; const amt = r2(x.base * s.parts_percent / 100); p.byParts = r2(p.byParts + amt); p.partsBase = r2(p.partsBase + x.base); p.orders.add(x.order_id); p.items.push({ kind: 'parts', orderId: x.order_id, workId: null, hours: 0, base: x.base, amount: amt, number: x.number, name: 'Запчасти ' + x.number }); }
    const frac = monthsFraction(from, to);
    for (const a of q('SELECT * FROM sto_wo_pay_adj WHERE tenant_id=? AND statement_id IS NULL AND date>=? AND date<=?', t, from, to)) { const p = get(a.master_id); a.kind === 'fine' ? p.fine = r2(p.fine + a.amount) : p.bonus = r2(p.bonus + a.amount); p.adj.push(a.id); }
    const lines = Object.values(per).map(p => {
      const s = p.scheme; if (s && ['salary', 'salary_percent', 'salary_hourly'].includes(s.kind)) p.salary = r2(s.salary * frac);
      const raw = r2(p.byPercent + p.byHours + p.byParts + p.salary + p.bonus - p.fine), total = Math.max(0, raw);
      return { masterId: p.masterId, name: p.name, schemeKind: s ? s.kind : null, schemeRu: s ? SCHEME_RU[s.kind] : 'Схема не задана', ordersN: p.orders.size, hours: p.hours, worksBase: p.worksBase, partsBase: p.partsBase, byPercent: p.byPercent, byHours: p.byHours, byParts: p.byParts, salary: p.salary, bonus: p.bonus, fine: p.fine, total, negative: raw < 0 ? r2(-raw) : 0, items: p.items, adjIds: p.adj };
    }).filter(l => l.ordersN || l.salary || l.bonus || l.fine || l.byParts);
    return { ok: true, from, to, lines, total: r2(lines.reduce((s, l) => s + l.total, 0)), noScheme: lines.filter(l => !l.schemeKind).map(l => l.name) };
  }
  function nextStatementNo(t) { const y = String(new Date().getFullYear()).slice(2), mx = q('SELECT number FROM sto_wo_statements WHERE tenant_id=? AND number LIKE ?', t, 'ВЗ-' + y + '-%').reduce((m, r) => Math.max(m, +String(r.number).split('-').pop() || 0), 0); return 'ВЗ-' + y + '-' + String(mx + 1).padStart(3, '0'); }
  function createStatement(t, d) {
    const pv = payrollPreview(t, d.from, d.to); if (!pv.ok) return pv; if (!pv.lines.length) return err('empty', 'За период нет закрытых нарядов и начислений');
    if (pv.noScheme.length && !d.force) return err('no_scheme', 'Не задана схема оплаты: ' + pv.noScheme.join(', '), { noScheme: pv.noScheme });
    const id = tx(() => {
      const sid = +run('INSERT INTO sto_wo_statements(tenant_id,number,date_from,date_to,total,comment,demo) VALUES (?,?,?,?,?,?,?)', t, nextStatementNo(t), d.from, d.to, pv.total, String(d.comment || '').slice(0, 300), d.demo ? 1 : 0).lastInsertRowid;
      for (const l of pv.lines) {
        run('INSERT INTO sto_wo_statement_lines(tenant_id,statement_id,master_id,scheme_kind,orders_n,hours,works_base,parts_base,by_percent,by_hours,by_parts,salary,bonus,fine,total) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', t, sid, l.masterId, l.schemeKind, l.ordersN, l.hours, l.worksBase, l.partsBase, l.byPercent, l.byHours, l.byParts, l.salary, l.bonus, l.fine, l.total);
        for (const it of l.items) run('INSERT INTO sto_wo_statement_items(tenant_id,statement_id,master_id,order_id,work_id,hours,base,amount,kind) VALUES (?,?,?,?,?,?,?,?,?)', t, sid, l.masterId, it.orderId, it.workId, it.hours, it.base, it.amount, it.kind);
        for (const a of l.adjIds) run('UPDATE sto_wo_pay_adj SET statement_id=? WHERE id=?', sid, a);
      }
      return sid;
    });
    return { ok: true, id, statement: getStatement(t, id) };
  }
  function getStatement(t, id) {
    const s = one('SELECT * FROM sto_wo_statements WHERE id=? AND tenant_id=?', +id, t); if (!s) return null;
    const lines = q('SELECT * FROM sto_wo_statement_lines WHERE statement_id=? ORDER BY id', s.id).map(l => ({ masterId: l.master_id, name: masterName(t, l.master_id), schemeRu: SCHEME_RU[l.scheme_kind] || '—', ordersN: l.orders_n, hours: l.hours, worksBase: l.works_base, byPercent: l.by_percent, byHours: l.by_hours, byParts: l.by_parts, salary: l.salary, bonus: l.bonus, fine: l.fine, total: l.total, paid: l.paid, due: r2(l.total - l.paid) }));
    return { id: s.id, number: s.number, from: s.date_from, to: s.date_to, status: s.status, statusRu: { draft: 'Черновик', approved: 'Утверждена (начислено)', paid: 'Выплачена' }[s.status], total: s.total, paid: s.paid, due: r2(s.total - s.paid), comment: s.comment, lines, createdAt: s.created_at, approvedAt: s.approved_at };
  }
  const listStatements = t => q('SELECT id FROM sto_wo_statements WHERE tenant_id=? ORDER BY id DESC LIMIT 100', t).map(r => getStatement(t, r.id));
  function approveStatement(t, id) {
    const s = one('SELECT * FROM sto_wo_statements WHERE id=? AND tenant_id=?', +id, t); if (!s) return err('not_found', 'Ведомость не найдена'); if (s.status !== 'draft') return err('bad_state', 'Ведомость уже утверждена');
    const acc = accApi(), lines = q('SELECT * FROM sto_wo_statement_lines WHERE statement_id=? AND total>0', s.id);
    if (acc && acc.ledgerPost && lines.length) {
      try { acc.ledgerPost(t, { date: today(), doc_type: 'wo_payroll', doc_id: s.id, doc_label: 'Ведомость ' + s.number, kind: 'auto', source: 'wo', demo: s.demo }, lines.map(l => ({ dt: '26.5', kt: '70', amount: l.total, comment: `Начислена зарплата: ${masterName(t, l.master_id)} (${s.number}, ${s.date_from}…${s.date_to})` }))); }
      catch (e) { return err('acc_failed', 'Бухгалтерия не приняла проводки: ' + e.message); }
    }
    run("UPDATE sto_wo_statements SET status='approved', approved_at=datetime('now') WHERE id=?", s.id); return { ok: true, statement: getStatement(t, s.id) };
  }
  function deleteStatement(t, id) {
    const s = one('SELECT * FROM sto_wo_statements WHERE id=? AND tenant_id=?', +id, t); if (!s) return err('not_found', 'Ведомость не найдена');
    if (one('SELECT 1 x FROM sto_wo_payouts WHERE statement_id=? LIMIT 1', s.id)) return err('has_payouts', 'По ведомости уже есть выплаты — удалите их сначала');
    if (s.status !== 'draft') { const acc = accApi(); if (acc && acc.ledgerStorno) { try { acc.ledgerStorno(t, 'wo_payroll', s.id); } catch (e) { return err('acc_failed', e.message); } } }
    tx(() => { run('DELETE FROM sto_wo_statement_items WHERE statement_id=?', s.id); run('DELETE FROM sto_wo_statement_lines WHERE statement_id=?', s.id); run('UPDATE sto_wo_pay_adj SET statement_id=NULL WHERE statement_id=?', s.id); run('DELETE FROM sto_wo_statements WHERE id=?', s.id); }); return { ok: true };
  }
  function addPayout(t, d) {
    const mid = +d.masterId; if (!masterName(t, mid)) return err('no_master', 'Механик не найден'); const amount = r2(d.amount); if (!(amount > 0)) return err('bad_amount', 'Сумма должна быть больше нуля');
    const method = ['cash', 'card', 'bank'].includes(d.method) ? d.method : 'cash', date = isDate(d.date) ? d.date : today(); const sid = +d.statementId || null; let line = null;
    if (sid) {
      const s = one('SELECT * FROM sto_wo_statements WHERE id=? AND tenant_id=?', sid, t); if (!s) return err('not_found', 'Ведомость не найдена'); if (s.status === 'draft') return err('bad_state', 'Сначала утвердите ведомость');
      line = one('SELECT * FROM sto_wo_statement_lines WHERE statement_id=? AND master_id=?', sid, mid); if (!line) return err('no_line', 'Механика нет в этой ведомости'); if (amount > r2(line.total - line.paid) + 0.001) return err('overpay', 'Больше, чем осталось выплатить (' + money(line.total - line.paid) + ' ₽)');
    }
    const acc = accApi(), kind = sid ? 'salary' : 'advance';
    const pid = tx(() => {
      const id = +run('INSERT INTO sto_wo_payouts(tenant_id,master_id,statement_id,amount,method,date,kind,comment,demo) VALUES (?,?,?,?,?,?,?,?,?)', t, mid, sid, amount, method, date, kind, String(d.comment || '').slice(0, 300), d.demo ? 1 : 0).lastInsertRowid;
      if (acc && acc.ledgerPost) {
        const accs = acc.accounts ? acc.accounts(t) : [], a = accs.find(x => x.kind === method) || accs[0], mc = { cash: '50', bank: '51', card: '57' }[a ? a.kind : method];
        acc.ledgerPost(t, { date, doc_type: 'wo_payout', doc_id: id, doc_label: `Выплата зарплаты: ${masterName(t, mid)}`, source: 'wo', demo: d.demo ? 1 : 0, comment: (kind === 'advance' ? 'Аванс: ' : 'Зарплата: ') + masterName(t, mid) }, [{ dt: '70', kt: mc, amount, an: a && a.id }]);
      }
      if (line) { run('UPDATE sto_wo_statement_lines SET paid=paid+? WHERE id=?', amount, line.id); const left = one('SELECT sum(total-paid) v FROM sto_wo_statement_lines WHERE statement_id=?', sid).v; run('UPDATE sto_wo_statements SET paid=(SELECT sum(paid) FROM sto_wo_statement_lines WHERE statement_id=?), status=? WHERE id=?', sid, left <= 0.009 ? 'paid' : 'approved', sid); }
      return id;
    });
    return { ok: true, id: pid };
  }
  function deletePayout(t, id) {
    const p = one('SELECT * FROM sto_wo_payouts WHERE id=? AND tenant_id=?', +id, t); if (!p) return err('not_found', 'Выплата не найдена'); const acc = accApi();
    if (acc && acc.ledgerStorno) { try { acc.ledgerStorno(t, 'wo_payout', p.id); } catch (e) { return err('acc_failed', e.message); } }
    tx(() => { run('DELETE FROM sto_wo_payouts WHERE id=?', p.id); if (p.statement_id) { run('UPDATE sto_wo_statement_lines SET paid=max(0,paid-?) WHERE statement_id=? AND master_id=?', p.amount, p.statement_id, p.master_id); run("UPDATE sto_wo_statements SET paid=(SELECT sum(paid) FROM sto_wo_statement_lines WHERE statement_id=?), status='approved' WHERE id=?", p.statement_id, p.statement_id); } }); return { ok: true };
  }
  const listPayouts = (t, o) => { o = o || {}; const w = ['tenant_id=?'], a = [t]; if (o.masterId) { w.push('master_id=?'); a.push(+o.masterId); } return q(`SELECT * FROM sto_wo_payouts WHERE ${w.join(' AND ')} ORDER BY date DESC,id DESC LIMIT 300`, ...a).map(r => Object.assign(r, { masterName: masterName(t, r.master_id), methodRu: PAY_RU[r.method] })); };

  // mechanic personal report (for the mechanic app)
  function mechanicReport(t, mid, o) {
    o = o || {}; mid = +mid; const name = masterName(t, mid); if (!name) return err('no_master', 'Механик не найден');
    const from = isDate(o.from) ? o.from : today().slice(0, 8) + '01', to = isDate(o.to) ? o.to : today(), s = schemeOf(t, mid);
    const rows = q(`SELECT w.*, o.number, o.make, o.model, o.plate, o.discount_pct, o.issued_date FROM sto_wo_works w JOIN sto_wo_orders o ON o.id=w.order_id
      WHERE w.tenant_id=? AND coalesce(w.mechanic_id,o.mechanic_id)=? AND w.approval='approved' AND o.status='issued' AND o.issued_date>=? AND o.issued_date<=? ORDER BY o.issued_date DESC,w.id DESC`, t, mid, from, to);
    const inSt = new Set(q("SELECT work_id FROM sto_wo_statement_items WHERE tenant_id=? AND master_id=? AND kind='work' AND work_id IS NOT NULL", t, mid).map(r => r.work_id));
    const proj = w => { const base = lineBase(w); let x = 0; if (s && ['percent', 'salary_percent'].includes(s.kind)) x += base * s.percent / 100; if (s && ['hourly', 'salary_hourly'].includes(s.kind)) x += w.hours * s.hourly_rate; return r2(x); };
    const works = rows.map(w => ({ orderId: w.order_id, number: w.number, car: [w.make, w.model].filter(Boolean).join(' '), plate: w.plate, work: w.name, hours: w.hours, base: lineBase(w), earn: proj(w), date: w.issued_date, inStatement: inSt.has(w.id) }));
    const adj = q('SELECT kind,amount,date,comment FROM sto_wo_pay_adj WHERE tenant_id=? AND master_id=? AND date>=? AND date<=? ORDER BY date DESC', t, mid, from, to);
    const accrued = r2(one("SELECT coalesce(sum(l.total),0) v FROM sto_wo_statement_lines l JOIN sto_wo_statements s ON s.id=l.statement_id WHERE l.tenant_id=? AND l.master_id=? AND s.status IN ('approved','paid')", t, mid).v);
    const paidAll = r2(one('SELECT coalesce(sum(amount),0) v FROM sto_wo_payouts WHERE tenant_id=? AND master_id=?', t, mid).v);
    const sal = s && ['salary', 'salary_percent', 'salary_hourly'].includes(s.kind) ? r2(s.salary * monthsFraction(from, to)) : 0;
    const earnWorks = r2(works.reduce((a, w) => a + w.earn, 0)), bonus = r2(adj.filter(x => x.kind === 'bonus').reduce((a, x) => a + x.amount, 0)), fine = r2(adj.filter(x => x.kind === 'fine').reduce((a, x) => a + x.amount, 0));
    const current = q("SELECT o.id,o.number,o.status,o.make,o.model,o.plate,o.complaint FROM sto_wo_orders o WHERE o.tenant_id=? AND o.status IN ('accepted','diagnostics','approval','in_work','ready') AND (o.mechanic_id=? OR o.id IN (SELECT order_id FROM sto_wo_works WHERE mechanic_id=?)) ORDER BY o.id DESC", t, mid, mid).map(x => Object.assign(x, { statusRu: STATUS_RU[x.status] }));
    return { ok: true, master: { id: mid, name }, from, to, scheme: s ? { kind: s.kind, kindRu: SCHEME_RU[s.kind], percent: s.percent, partsPercent: s.parts_percent, hourlyRate: s.hourly_rate, salary: s.salary } : null,
      totals: { orders: new Set(rows.map(r => r.order_id)).size, hours: r1(rows.reduce((a, w) => a + w.hours, 0)), worksBase: r2(works.reduce((a, w) => a + w.base, 0)), earnWorks, salary: sal, bonus, fine, estimate: r2(Math.max(0, earnWorks + sal + bonus - fine)) },
      balance: { accruedInStatements: accrued, paidTotal: paidAll, owed: r2(accrued - paidAll) }, works, adjustments: adj, currentOrders: current, payouts: listPayouts(t, { masterId: mid }).slice(0, 20) };
  }
  // for the auto shop assistant: repair status of the client by a verified phone (latest orders)
  function statusByPhone(t, phone) {
    const pn = phoneNorm(phone); if (!pn || pn.length < 10) return [];
    return q("SELECT * FROM sto_wo_orders WHERE tenant_id=? AND status NOT IN ('cancelled') ORDER BY id DESC LIMIT 300", t).filter(o => phoneNorm(o.client_phone).slice(-10) === pn.slice(-10)).slice(0, 5)
      .map(o => ({ id: o.id, number: o.number, car: [o.make, o.model, o.plate].filter(Boolean).join(' '), status: o.status, statusRu: STATUS_RU[o.status], total: o.total, paid: o.paid, due: r2(o.total - o.paid), ready: ['ready', 'issued'].includes(o.status), mechanic: masterName(t, o.mechanic_id), updatedAt: o.updated_at || o.opened_at }));
  }
  function createFromLead(t, lead, user) {
    lead = lead || {}; const car = String(lead.car || '').trim().split(/\s+/);
    return createOrder(t, { clientName: lead.name || lead.client, clientPhone: lead.phone, make: lead.make || car[0] || '', model: lead.model || car.slice(1).join(' '), plate: lead.plate, vin: lead.vin, complaint: lead.problem || lead.comment, bookingId: lead.bookingId, source: 'assist' }, user || { name: 'Ассистент' });
  }
  const mechanicJobs = (t, mid) => listOrders(t, { mechanicId: mid, status: 'accepted,diagnostics,approval,in_work,ready', limit: 100 }).orders;

  return { STATUSES, STATUS_RU, PAY_RU, SCHEME_RU, B, util: { r2, today, isDate, plateNorm, phoneNorm, money }, ensureTenant, setting, setSetting, carClassOf, catalogInfo, saveClassK, listGroups, searchNorms, calcWork, saveNorm: saveNormX, deleteNorm: (t, id) => W.remove(t, id), works: W, listRates, saveRate, deleteRate, rateFor,
    masters, masterByUser, masterName, createOrder, updateOrder, getOrder, listOrders, summary, addWork, updateWork, deleteWork, addPart, updatePart, deletePart, setStatus, addPayment, deletePayment, addSignature, signatureImg,
    requestApproval, approvalView, approvalDecide, vehicleHistory, vehicles, listSchemes, saveScheme, addAdj, deleteAdj, listAdj, payrollPreview, createStatement, getStatement, listStatements, approveStatement, deleteStatement, addPayout, deletePayout, listPayouts, mechanicReport, mechanicJobs, recalc, statusByPhone, createFromLead, extra: X, vin: V, vinFmt };
};
