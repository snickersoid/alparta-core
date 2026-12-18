'use strict';
// ALPARTA Auto Shop · work order: custom fields, change log, vehicle and client lookup (history). Loaded from logic.js. tenant_id everywhere.
const FIELD_TYPES = { text: 'Текст (строка)', textarea: 'Текст (абзац)', number: 'Число', date: 'Дата', list: 'Список (выбор из вариантов)' };
// standard order fields: what can be hidden in the form and made required (client, car and total are the core of an order and cannot be hidden)
const STD = [
  { key: 'clientName', label: 'Клиент', col: 'client_name' },
  { key: 'clientPhone', label: 'Телефон', col: 'client_phone', canRequire: true },
  { key: 'plate', label: 'Госномер', col: 'plate', canRequire: true },
  { key: 'vin', label: 'VIN / номер кузова', col: 'vin', canHide: true, canRequire: true },
  { key: 'make', label: 'Марка', col: 'make' },
  { key: 'model', label: 'Модель', col: 'model' },
  { key: 'year', label: 'Год', col: 'year', int: true, canHide: true, canRequire: true },
  { key: 'mileage', label: 'Пробег, км', col: 'mileage', int: true, canHide: true, canRequire: true },
  { key: 'engine', label: 'Двигатель', col: 'engine', canHide: true, canRequire: true },
  { key: 'body', label: 'Кузов', col: 'body', canHide: true },
  { key: 'gearbox', label: 'КПП', col: 'gearbox', canHide: true, canRequire: true },
  { key: 'carClass', label: 'Класс авто', col: 'car_class', canHide: true },
  { key: 'complaint', label: 'Причина обращения', col: 'complaint', canHide: true, canRequire: true },
  { key: 'diagnosis', label: 'Диагностика / замечания мастера', col: 'diagnosis', canHide: true },
  { key: 'comment', label: 'Комментарий', col: 'comment', canHide: true },
  { key: 'mechanicId', label: 'Главный механик', col: 'mechanic_id', int: true, canHide: true },
  { key: 'postId', label: 'Пост', col: 'post_id', int: true, canHide: true },
  { key: 'discountPct', label: 'Скидка на работы, %', col: 'discount_pct', num: true, canHide: true, money: true }
];
module.exports = function make(db, H) {
  const q = (s, ...a) => db.prepare(s).all(...a), one = (s, ...a) => db.prepare(s).get(...a), run = (s, ...a) => db.prepare(s).run(...a);
  const { err, isDate, plateNorm, phoneNorm, r2 } = H;
  const sv = x => x == null ? '' : String(x);

  // ---------- standard fields settings ----------
  const stdConfig = t => { const c = H.setting(t, 'std_fields', {}) || {}; const o = {}; for (const f of STD) { const x = c[f.key] || {}; o[f.key] = { hidden: !!(f.canHide && x.hidden), required: !!(f.canRequire && x.required) }; } return o; };
  function saveStdConfig(t, d) {
    const cur = stdConfig(t), n = {};
    for (const f of STD) { const x = (d || {})[f.key]; n[f.key] = { hidden: f.canHide && x && x.hidden !== undefined ? !!x.hidden : cur[f.key].hidden, required: f.canRequire && x && x.required !== undefined ? !!x.required : cur[f.key].required }; if (n[f.key].required) n[f.key].hidden = false; }
    H.setSetting(t, 'std_fields', n); return { ok: true, std: stdConfig(t) };
  }
  const stdList = t => { const c = stdConfig(t); return STD.filter(f => f.key !== 'postId').map(f => ({ key: f.key, label: f.label, canHide: !!f.canHide, canRequire: !!f.canRequire, hidden: c[f.key].hidden, required: c[f.key].required })); };

  // ---------- custom fields ----------
  const shapeField = f => ({ id: f.id, label: f.label, type: f.type, options: (() => { try { return JSON.parse(f.options || '[]'); } catch { return []; } })(), required: !!f.required, hint: f.hint || '', sort: f.sort, active: !!f.active });
  const listFields = (t, all) => q(`SELECT * FROM sto_wo_fields WHERE tenant_id=? ${all ? '' : 'AND active=1'} ORDER BY active DESC, sort, id`, t).map(shapeField);
  function saveField(t, d) {
    d = d || {}; const label = sv(d.label).trim().slice(0, 80); if (!label) return err('no_label', 'Укажите название поля');
    const type = FIELD_TYPES[d.type] ? d.type : 'text';
    let opts = Array.isArray(d.options) ? d.options : sv(d.options).split(/\r?\n|;/);
    opts = [...new Set(opts.map(x => sv(x).trim()).filter(Boolean))].slice(0, 50);
    if (type === 'list' && opts.length < 2) return err('no_options', 'Для списка нужно минимум два варианта (каждый с новой строки)');
    if (one('SELECT 1 x FROM sto_wo_fields WHERE tenant_id=? AND active=1 AND lower(label)=lower(?) AND id!=?', t, label, +d.id || 0)) return err('dup', 'Поле с таким названием уже есть');
    const hint = sv(d.hint).slice(0, 200), req = d.required ? 1 : 0;
    if (+d.id) {
      const f = one('SELECT * FROM sto_wo_fields WHERE id=? AND tenant_id=?', +d.id, t); if (!f) return err('not_found', 'Поле не найдено');
      run('UPDATE sto_wo_fields SET label=?,type=?,options=?,required=?,hint=? WHERE id=?', label, type, JSON.stringify(type === 'list' ? opts : []), req, hint, f.id); return { ok: true, id: f.id };
    }
    const id = +run('INSERT INTO sto_wo_fields(tenant_id,label,type,options,required,hint,sort) VALUES (?,?,?,?,?,?,(SELECT coalesce(max(sort),0)+1 FROM sto_wo_fields WHERE tenant_id=?))', t, label, type, JSON.stringify(type === 'list' ? opts : []), req, hint, t).lastInsertRowid;
    return { ok: true, id };
  }
  const archiveField = (t, id, on) => run('UPDATE sto_wo_fields SET active=? WHERE id=? AND tenant_id=?', on ? 0 : 1, +id, t).changes ? { ok: true } : err('not_found', 'Поле не найдено');
  function reorderFields(t, ids) { (ids || []).forEach((id, i) => run('UPDATE sto_wo_fields SET sort=? WHERE id=? AND tenant_id=?', i + 1, +id, t)); return { ok: true }; }
  // order field values: active fields + archived ones if this order has a value for them
  function orderFields(t, orderId) {
    const vals = {}; for (const r of q('SELECT field_id, value FROM sto_wo_field_values WHERE order_id=? AND tenant_id=?', orderId, t)) vals[r.field_id] = r.value;
    return q('SELECT * FROM sto_wo_fields WHERE tenant_id=? ORDER BY active DESC, sort, id', t).filter(f => f.active || (vals[f.id] != null && vals[f.id] !== '')).map(f => Object.assign(shapeField(f), { value: vals[f.id] != null ? vals[f.id] : '' }));
  }
  function checkValue(f, v) {
    v = sv(v).trim();
    if (!v) return { v: '' };
    if (f.type === 'number') { const n = Number(v.replace(',', '.').replace(/\s/g, '')); if (!Number.isFinite(n)) return { error: '«' + f.label + '»: нужно число' }; return { v: String(r2(n)) }; }
    if (f.type === 'date') { if (!isDate(v)) return { error: '«' + f.label + '»: дата в формате ГГГГ-ММ-ДД' }; return { v }; }
    if (f.type === 'list') { if (!f.options.includes(v)) return { error: '«' + f.label + '»: выберите вариант из списка' }; return { v }; }
    return { v: v.slice(0, f.type === 'textarea' ? 2000 : 300) };
  }
  // values: { <field id>: value }; writes only changed ones, each to the log
  function saveValues(t, orderId, values, user, reason) {
    if (!values || typeof values !== 'object') return { ok: true, changed: [] };
    const defs = {}; for (const f of listFields(t, true)) defs[f.id] = f; const cur = {}; for (const r of q('SELECT field_id, value FROM sto_wo_field_values WHERE order_id=?', orderId)) cur[r.field_id] = r.value;
    const todo = [];
    for (const [k, raw] of Object.entries(values)) {
      const f = defs[+k]; if (!f) continue; if (!f.active && (cur[f.id] == null || cur[f.id] === '')) continue;
      const c = checkValue(f, raw); if (c.error) return err('bad_value', c.error);
      if (sv(cur[f.id]) !== c.v) todo.push({ f, v: c.v, old: sv(cur[f.id]) });
    }
    return { ok: true, todo, apply() { for (const x of todo) { if (x.v === '') run('DELETE FROM sto_wo_field_values WHERE order_id=? AND field_id=?', orderId, x.f.id); else run('INSERT INTO sto_wo_field_values(order_id,field_id,tenant_id,value) VALUES (?,?,?,?) ON CONFLICT(order_id,field_id) DO UPDATE SET value=excluded.value', orderId, x.f.id, t, x.v); logChange(t, orderId, user, 'field', x.f.id, 'f' + x.f.id, x.f.label, x.old, x.v, reason); } return todo.map(x => x.f.label); } };
  }
  // required fields: what is not filled in (standard per settings + custom required ones)
  function missingRequired(t, o) {
    const miss = [], cfg = stdConfig(t);
    for (const f of STD) if (cfg[f.key].required && !sv(o[f.col]).trim()) miss.push(f.label);
    const vals = {}; for (const r of q('SELECT field_id, value FROM sto_wo_field_values WHERE order_id=?', o.id)) vals[r.field_id] = r.value;
    for (const f of listFields(t)) if (f.required && !sv(vals[f.id]).trim()) miss.push(f.label);
    return miss;
  }

  // ---------- change log ----------
  function logChange(t, orderId, user, entity, entityId, field, label, oldV, newV, reason) {
    run('INSERT INTO sto_wo_changes(tenant_id,order_id,entity,entity_id,field,label,old_value,new_value,reason,user_id,user_name) VALUES (?,?,?,?,?,?,?,?,?,?,?)', t, orderId, entity, entityId || null, field, label || field, sv(oldV).slice(0, 500), sv(newV).slice(0, 500), sv(reason).slice(0, 300), user && user.userId || null, user && user.name || null);
  }
  const changes = (t, orderId, lim) => q('SELECT id,entity,entity_id,field,label,old_value,new_value,reason,user_name,at FROM sto_wo_changes WHERE tenant_id=? AND order_id=? ORDER BY id DESC LIMIT ?', t, orderId, lim || 200);

  // ---------- vehicle / client lookup ----------
  const carKey = (vin, plate) => ({ v: H.vinNorm(vin), p: plateNorm(plate) });
  function lookup(t, o) {
    o = o || {}; const k = carKey(o.vin, o.plate), vinOk = k.v.length >= 9;
    if (!vinOk && !k.p) return err('no_key', 'Укажите VIN, номер кузова или госномер');
    const sel = "SELECT * FROM sto_wo_orders WHERE tenant_id=? AND status!='cancelled' AND ";
    let rows = [], by = null;
    if (vinOk) { rows = q(sel + 'vin_norm=? ORDER BY id DESC LIMIT 60', t, k.v); if (rows.length) by = 'vin'; }
    if (!rows.length && k.p) { rows = q(sel + 'plate_norm=? ORDER BY id DESC LIMIT 60', t, k.p); if (rows.length) by = 'plate'; }
    let plateOther = null;
    if (rows.length && by === 'plate' && vinOk) { const keep = rows.filter(r => !r.vin_norm || r.vin_norm === k.v); if (!keep.length) plateOther = { vin: rows[0].vin, make: rows[0].make, model: rows[0].model, number: rows[0].number }; rows = keep; }   // same plate but a different VIN - a different car (or a VIN typo): do not mix in its history
    if (!rows.length) by = null;
    // CRM card (car and owner), if there was no order yet
    let crmCar = null, crmClient = null;
    try {
      if (H.hasTable('sto_crm_cars')) {
        crmCar = (vinOk ? one("SELECT * FROM sto_crm_cars WHERE tenant_id=? AND upper(replace(replace(vin,'-',''),' ',''))=? ORDER BY id DESC", t, k.v) : null) || (k.p ? one('SELECT * FROM sto_crm_cars WHERE tenant_id=? AND plate_norm=? ORDER BY id DESC', t, k.p) : null);
        if (crmCar && crmCar.client_id && H.hasTable('sto_crm_clients')) crmClient = one('SELECT * FROM sto_crm_clients WHERE id=? AND tenant_id=?', crmCar.client_id, t);
      }
    } catch { }
    if (!rows.length && !crmCar) return plateOther ? { ok: true, found: false, plateOther } : { ok: true, found: false };
    const last = rows[0] || null, pick = f => { const r = rows.find(x => x[f]); return r ? r[f] : (crmCar && crmCar[f]) || ''; };
    const issued = rows.filter(r => r.status === 'issued');
    const car = { make: pick('make'), model: pick('model'), year: pick('year') || null, plate: pick('plate'), vin: pick('vin'), engine: pick('engine'), body: pick('body'), gearbox: pick('gearbox'), carClass: last ? last.car_class : '', mileage: (rows.find(x => x.mileage) || {}).mileage || null, carId: (last && last.car_id) || (crmCar && crmCar.id) || null };
    let client = null;
    if (last && (last.client_name || last.client_phone)) client = { id: last.client_id || null, name: last.client_name, phone: last.client_phone, source: 'order', since: String(last.opened_at || '').slice(0, 10) };
    else if (crmClient) client = { id: crmClient.id, name: crmClient.name, phone: crmClient.phone, comment: crmClient.comment || '', source: 'crm' };
    const others = []; const seen = new Set(client ? [phoneNorm(client.phone) || client.name] : []);
    for (const r of rows) { const kk = phoneNorm(r.client_phone) || r.client_name; if (kk && !seen.has(kk)) { seen.add(kk); others.push({ name: r.client_name, phone: r.client_phone, lastOrder: r.number }); } }
    const orders = rows.slice(0, 12).map(r => ({ id: r.id, number: r.number, status: r.status, statusRu: H.STATUS_RU[r.status], date: r.issued_date || String(r.opened_at || '').slice(0, 10), mileage: r.mileage, total: r.total, complaint: r.complaint, diagnosis: r.diagnosis, clientName: r.client_name,
      works: q("SELECT name,hours,price FROM sto_wo_works WHERE order_id=? AND approval='approved' ORDER BY sort,id", r.id), parts: q("SELECT name,article,brand,qty,price FROM sto_wo_parts WHERE order_id=? AND approval='approved' ORDER BY sort,id", r.id) }));
    return { ok: true, found: true, matchedBy: by || 'crm', car, client, otherClients: others.slice(0, 5), visits: issued.length, ordersCount: rows.length, spent: r2(issued.reduce((s, r) => s + r.total, 0)), lastVisit: issued[0] && (issued[0].issued_date || '') || null, lastMileage: car.mileage, orders };
  }
  function searchClients(t, s) {
    s = sv(s).trim().toLowerCase(); if (s.length < 2) return [];
    const pn = phoneNorm(s), out = [], seen = new Set();
    const add = c => { const k = phoneNorm(c.phone) || ('n:' + sv(c.name).toLowerCase()); if (!k || seen.has(k)) return; seen.add(k); out.push(c); };
    if (H.hasTable('sto_crm_clients')) for (const c of q('SELECT * FROM sto_crm_clients WHERE tenant_id=? ORDER BY id DESC LIMIT 400', t)) { if ((c.name || '').toLowerCase().includes(s) || (pn.length >= 3 && (c.phone_norm || phoneNorm(c.phone)).includes(pn))) add({ id: c.id, name: c.name, phone: c.phone, source: 'crm' }); if (out.length >= 15) break; }
    for (const r of q("SELECT client_id, client_name name, client_phone phone, max(id) mx FROM sto_wo_orders WHERE tenant_id=? AND (client_name!='' OR client_phone!='') GROUP BY coalesce(nullif(client_phone,''), client_name) ORDER BY mx DESC LIMIT 600", t)) { if ((r.name || '').toLowerCase().includes(s) || (pn.length >= 3 && phoneNorm(r.phone).includes(pn))) add({ id: r.client_id || null, name: r.name, phone: r.phone, source: 'order' }); if (out.length >= 15) break; }
    for (const c of out) c.cars = q("SELECT make,model,year,plate,vin FROM sto_wo_orders WHERE tenant_id=? AND (client_phone=? OR (client_phone='' AND client_name=?)) AND (plate!='' OR vin!='') GROUP BY coalesce(nullif(vin_norm,''), plate_norm) ORDER BY max(id) DESC LIMIT 4", t, c.phone || '', c.name || '');
    return out;
  }
  return { FIELD_TYPES, STD, stdConfig, saveStdConfig, stdList, listFields, saveField, archiveField, reorderFields, orderFields, saveValues, missingRequired, logChange, changes, lookup, searchClients };
};
