'use strict';
// Service-station CRM business logic: validation, overlaps, free slots, reports. Synchronous (better-sqlite3).
const OCCUPY = ['planned', 'in_work', 'done', 'issued'];          // occupy a post
const STATUSES = ['planned', 'in_work', 'done', 'issued', 'no_show', 'cancelled'];
const STATUS_RU = { planned: 'Запланирована', in_work: 'В работе', done: 'Готово', issued: 'Выдано', no_show: 'Не пришёл', cancelled: 'Отменена' };
const NEXT = { planned: ['in_work', 'no_show', 'cancelled'], in_work: ['done', 'planned', 'cancelled'], done: ['issued', 'in_work'], issued: ['done'], no_show: ['planned'], cancelled: ['planned'] };
const DEFAULTS = {
  work_start: '08:00', work_end: '20:00', step: '30', work_days: '1,2,3,4,5,6', tenant_name: 'Кабинет СТО',
  reminder_template: 'Здравствуйте, {client}! Напоминаем: {date} в {time} вы записаны в {sto} на {service} ({car}). Если планы изменились, сообщите нам заранее.'
};

const toMin = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim()); if (!m) return null; const h = +m[1], mi = +m[2]; if (h > 24 || mi > 59 || (h === 24 && mi)) return null; return h * 60 + mi; };
const toHM = n => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(Date.parse(s + 'T00:00:00Z'));
const dow = s => { const d = new Date(s + 'T00:00:00Z').getUTCDay(); return d === 0 ? 7 : d; };   // 1=Mon … 7=Sun
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const digits = s => String(s || '').replace(/\D/g, '');
const normPhone = s => { let d = digits(s); if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1); if (d.length === 10) d = '7' + d; return d; };
const normPlate = s => String(s || '').toUpperCase().replace(/[\s-]/g, '').replace(/[ABEKMHOPCTYX]/g, c => c) ;
const clean = (s, n = 200) => String(s == null ? '' : s).trim().slice(0, n);
const today = () => new Date().toISOString().slice(0, 10);

module.exports = function (db) {
  const err = (code, error, extra) => Object.assign({ ok: false, code, error }, extra || {});

  // ---------- settings ----------
  function settings(t) {
    const o = Object.assign({}, DEFAULTS);
    const rows = db.prepare('SELECT key,value FROM sto_crm_settings WHERE tenant_id=?').all(t);
    for (const r of rows) o[r.key] = r.value;
    // name not set manually — use the account name (sto_core_tenants) instead of the placeholder default
    if (!rows.some(r => r.key === 'tenant_name' && String(r.value || '').trim())) { try { const tn = db.prepare('SELECT name FROM sto_core_tenants WHERE id=?').get(t); if (tn && tn.name) o.tenant_name = tn.name; } catch (e) { /* the core table may be missing in tests */ } }
    o.step = Math.max(5, +o.step || 30);
    o.work_days = String(o.work_days).split(',').map(x => +x).filter(Boolean);
    o.startMin = toMin(o.work_start) ?? 480; o.endMin = toMin(o.work_end) ?? 1200;
    return o;
  }
  function saveSettings(t, p) {
    const allow = ['work_start', 'work_end', 'step', 'work_days', 'tenant_name', 'reminder_template'];
    const up = db.prepare('INSERT INTO sto_crm_settings(tenant_id,key,value) VALUES(?,?,?) ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value');
    for (const k of allow) if (p && p[k] != null) {
      let v = Array.isArray(p[k]) ? p[k].join(',') : String(p[k]);
      if ((k === 'work_start' || k === 'work_end') && toMin(v) == null) return err('bad_time', 'Неверное время: ' + k);
      up.run(t, k, v);
    }
    const s = settings(t);
    if (s.startMin >= s.endMin) return err('bad_hours', 'Конец рабочего дня раньше начала');
    return { ok: true, settings: s };
  }

  // ---------- reference data ----------
  const listPosts = (t, o) => db.prepare('SELECT * FROM sto_crm_posts WHERE tenant_id=?' + (o && o.all ? '' : ' AND active=1') + ' ORDER BY sort,id').all(t);
  function savePost(t, p) {
    const name = clean(p.name, 60); if (!name) return err('no_name', 'Укажите название поста');
    if (p.id) {
      const r = db.prepare('UPDATE sto_crm_posts SET name=?,kind=?,sort=COALESCE(?,sort),active=COALESCE(?,active) WHERE id=? AND tenant_id=?').run(name, clean(p.kind, 40), p.sort ?? null, p.active == null ? null : +!!p.active, p.id, t);
      if (!r.changes) return err('not_found', 'Пост не найден');
      return { ok: true, id: +p.id };
    }
    const max = db.prepare('SELECT COALESCE(MAX(sort),0)+1 n FROM sto_crm_posts WHERE tenant_id=?').get(t).n;
    const r = db.prepare('INSERT INTO sto_crm_posts(tenant_id,name,kind,sort,demo) VALUES(?,?,?,?,?)').run(t, name, clean(p.kind, 40), p.sort ?? max, p.demo ? 1 : 0);
    return { ok: true, id: +r.lastInsertRowid };
  }
  function deletePost(t, id) {
    const n = db.prepare("SELECT COUNT(*) n FROM sto_crm_bookings WHERE tenant_id=? AND post_id=?").get(t, id).n;
    if (n) { db.prepare('UPDATE sto_crm_posts SET active=0 WHERE id=? AND tenant_id=?').run(id, t); return { ok: true, archived: true }; }
    db.prepare('DELETE FROM sto_crm_posts WHERE id=? AND tenant_id=?').run(id, t); return { ok: true };
  }
  const listServices = (t, o) => db.prepare('SELECT * FROM sto_crm_services WHERE tenant_id=?' + (o && o.all ? '' : ' AND active=1') + ' ORDER BY name').all(t);
  function saveService(t, p) {
    const name = clean(p.name, 100); if (!name) return err('no_name', 'Укажите название услуги');
    const norm = Math.round(+p.norm_min || (+p.norm_h ? +p.norm_h * 60 : 0)); if (norm < 5 || norm > 720) return err('bad_duration', 'Норма времени 5–720 минут');
    const price = Math.max(0, +p.price || 0);
    if (p.id) {
      const r = db.prepare('UPDATE sto_crm_services SET name=?,norm_min=?,price=?,active=COALESCE(?,active) WHERE id=? AND tenant_id=?').run(name, norm, price, p.active == null ? null : +!!p.active, p.id, t);
      if (!r.changes) return err('not_found', 'Услуга не найдена'); return { ok: true, id: +p.id };
    }
    const r = db.prepare('INSERT INTO sto_crm_services(tenant_id,name,norm_min,price,demo) VALUES(?,?,?,?,?)').run(t, name, norm, price, p.demo ? 1 : 0);
    return { ok: true, id: +r.lastInsertRowid };
  }
  const listMasters = (t, o) => db.prepare('SELECT * FROM sto_crm_masters WHERE tenant_id=?' + (o && o.all ? '' : ' AND active=1') + ' ORDER BY name').all(t);
  function saveMaster(t, p) {
    const name = clean(p.name, 80); if (!name) return err('no_name', 'Укажите имя сотрудника');
    if (p.id) {
      const r = db.prepare('UPDATE sto_crm_masters SET name=?,phone=?,speciality=?,user_id=?,active=COALESCE(?,active) WHERE id=? AND tenant_id=?').run(name, clean(p.phone, 30), clean(p.speciality, 60), p.user_id || null, p.active == null ? null : +!!p.active, p.id, t);
      if (!r.changes) return err('not_found', 'Сотрудник не найден'); return { ok: true, id: +p.id };
    }
    const r = db.prepare('INSERT INTO sto_crm_masters(tenant_id,name,phone,speciality,user_id,demo) VALUES(?,?,?,?,?,?)').run(t, name, clean(p.phone, 30), clean(p.speciality, 60), p.user_id || null, p.demo ? 1 : 0);
    return { ok: true, id: +r.lastInsertRowid };
  }

  // ---------- clients and cars ----------
  function upsertClient(t, name, phone, demo) {
    name = clean(name, 80); const pn = normPhone(phone);
    let row = pn.length >= 10 ? db.prepare('SELECT * FROM sto_crm_clients WHERE tenant_id=? AND phone_norm=?').get(t, pn) : null;
    if (!row && !pn && name) row = db.prepare('SELECT * FROM sto_crm_clients WHERE tenant_id=? AND phone_norm=\'\' AND lower(name)=lower(?)').get(t, name);
    if (row) { if (name && !row.name) db.prepare('UPDATE sto_crm_clients SET name=? WHERE id=?').run(name, row.id); return row.id; }
    return +db.prepare('INSERT INTO sto_crm_clients(tenant_id,name,phone,phone_norm,demo) VALUES(?,?,?,?,?)').run(t, name, clean(phone, 30), pn, demo ? 1 : 0).lastInsertRowid;
  }
  function parseCar(car) {
    if (!car) return {};
    if (typeof car === 'object') return { make: clean(car.make, 40), model: clean(car.model, 40), plate: clean(car.plate, 15).toUpperCase(), vin: clean(car.vin, 20).toUpperCase() };
    const s = clean(car, 80); const parts = s.split(/\s+/);
    return { make: parts[0] || '', model: parts.slice(1).join(' '), plate: '', vin: '' };
  }
  function upsertCar(t, clientId, car, demo) {
    if (!car || !(car.make || car.model || car.plate)) return null;
    const pn = normPlate(car.plate);
    let row = pn ? db.prepare('SELECT * FROM sto_crm_cars WHERE tenant_id=? AND plate_norm=?').get(t, pn) : null;
    if (!row) row = db.prepare('SELECT * FROM sto_crm_cars WHERE tenant_id=? AND client_id IS ? AND lower(make)=lower(?) AND lower(model)=lower(?) AND plate_norm=?').get(t, clientId, car.make, car.model, pn);
    if (row) {
      if (car.vin && !row.vin) db.prepare('UPDATE sto_crm_cars SET vin=? WHERE id=?').run(car.vin, row.id);
      if (clientId && row.client_id !== clientId) db.prepare('UPDATE sto_crm_cars SET client_id=? WHERE id=?').run(clientId, row.id);
      return row.id;
    }
    return +db.prepare('INSERT INTO sto_crm_cars(tenant_id,client_id,make,model,plate,plate_norm,vin,demo) VALUES(?,?,?,?,?,?,?,?)').run(t, clientId, car.make, car.model, car.plate, pn, car.vin, demo ? 1 : 0).lastInsertRowid;
  }
  function findService(t, name, id) {
    if (id) return db.prepare('SELECT * FROM sto_crm_services WHERE id=? AND tenant_id=?').get(id, t);
    name = clean(name, 100).toLowerCase(); if (!name) return null;
    const all = listServices(t, { all: true });
    return all.find(s => s.name.toLowerCase() === name) || all.find(s => name.includes(s.name.toLowerCase()) || s.name.toLowerCase().includes(name)) || null;
  }

  // ---------- bookings ----------
  const SEL = `SELECT b.*, p.name post_name, m.name master_name, m.user_id master_user_id,
    c.name client_name, c.phone client_phone, ca.make car_make, ca.model car_model, ca.plate car_plate, ca.vin car_vin
    FROM sto_crm_bookings b LEFT JOIN sto_crm_posts p ON p.id=b.post_id LEFT JOIN sto_crm_masters m ON m.id=b.master_id
    LEFT JOIN sto_crm_clients c ON c.id=b.client_id LEFT JOIN sto_crm_cars ca ON ca.id=b.car_id`;
  function shape(r) {
    if (!r) return null;
    return {
      id: r.id, date: r.date, time: toHM(r.start_min), end: toHM(Math.min(1440, r.start_min + r.duration_min)), startMin: r.start_min,
      durationMin: r.duration_min, postId: r.post_id, post: r.post_name, service: r.service_name, serviceId: r.service_id,
      normMin: r.norm_min, price: r.price, masterId: r.master_id, master: r.master_name, masterUserId: r.master_user_id,
      status: r.status, statusRu: STATUS_RU[r.status], factMin: r.fact_min, startedAt: r.started_at, finishedAt: r.finished_at,
      clientId: r.client_id, client: r.client_name || '', phone: r.client_phone || '',
      carId: r.car_id, car: [r.car_make, r.car_model].filter(Boolean).join(' '), plate: r.car_plate || '', vin: r.car_vin || '',
      comment: r.comment, source: r.source, reminderAt: r.reminder_at, demo: !!r.demo
    };
  }
  const getBooking = (t, id) => shape(db.prepare(SEL + ' WHERE b.tenant_id=? AND b.id=?').get(t, id));
  function listBookings(t, o) {
    o = o || {}; const w = ['b.tenant_id=?']; const a = [t];
    if (o.date) { w.push('b.date=?'); a.push(o.date); }
    if (o.from) { w.push('b.date>=?'); a.push(o.from); }
    if (o.to) { w.push('b.date<=?'); a.push(o.to); }
    if (o.postId) { w.push('b.post_id=?'); a.push(+o.postId); }
    if (o.masterId) { w.push('b.master_id=?'); a.push(+o.masterId); }
    if (o.clientId) { w.push('b.client_id=?'); a.push(+o.clientId); }
    if (o.status) { w.push('b.status=?'); a.push(o.status); }
    return db.prepare(SEL + ' WHERE ' + w.join(' AND ') + ' ORDER BY b.date,b.start_min,b.post_id').all(...a).map(shape);
  }
  function conflicts(t, { date, start, dur, postId, masterId, exceptId }) {
    const q = (col, v) => db.prepare(`${SEL} WHERE b.tenant_id=? AND b.date=? AND b.${col}=? AND b.status IN (${OCCUPY.map(() => '?').join(',')}) AND b.id<>? AND b.start_min < ? AND b.start_min + b.duration_min > ?`)
      .all(t, date, v, ...OCCUPY, exceptId || 0, start + dur, start).map(shape);
    return { post: q('post_id', postId), master: masterId ? q('master_id', masterId) : [] };
  }
  function freeSlots(t, o) {
    o = o || {}; const date = o.date; if (!isDate(date)) return err('bad_date', 'Неверная дата (нужно ГГГГ-ММ-ДД)');
    const s = settings(t); const dur = Math.round(+o.durationMin || 60);
    if (dur < 5 || dur > 720) return err('bad_duration', 'Длительность 5–720 минут');
    if (!s.work_days.includes(dow(date))) return { ok: true, date, durationMin: dur, dayOff: true, posts: [], first: null };
    const posts = listPosts(t).filter(p => !o.postId || p.id === +o.postId);
    const res = [];
    for (const p of posts) {
      const busy = db.prepare(`SELECT start_min a, start_min+duration_min b FROM sto_crm_bookings WHERE tenant_id=? AND date=? AND post_id=? AND status IN (${OCCUPY.map(() => '?').join(',')})${o.exceptId ? ' AND id<>' + (+o.exceptId) : ''}`).all(t, date, p.id, ...OCCUPY);
      const slots = [];
      for (let st = s.startMin; st + dur <= s.endMin; st += s.step) if (!busy.some(x => x.a < st + dur && x.b > st)) slots.push(toHM(st));
      res.push({ postId: p.id, post: p.name, slots });
    }
    const flat = []; for (const r of res) for (const sl of r.slots) flat.push({ postId: r.postId, post: r.post, time: sl });
    flat.sort((a, b) => a.time.localeCompare(b.time) || a.postId - b.postId);
    return { ok: true, date, durationMin: dur, posts: res, first: flat[0] || null, all: flat };
  }

  function validate(t, d, exceptId) {
    const s = settings(t);
    if (!isDate(d.date)) return err('bad_date', 'Неверная дата (нужно ГГГГ-ММ-ДД)');
    const start = toMin(d.time); if (start == null) return err('bad_time', 'Неверное время (нужно ЧЧ:ММ)');
    const dur = Math.round(+d.durationMin);
    if (!(dur >= 5 && dur <= 720)) return err('bad_duration', 'Длительность 5–720 минут');
    if (!s.work_days.includes(dow(d.date))) return err('day_off', 'В этот день СТО не работает');
    if (start < s.startMin || start + dur > s.endMin) return err('out_of_hours', `Вне рабочего времени (${s.work_start}–${s.work_end})`);
    return { ok: true, start, dur, s };
  }

  function createBooking(t, d) {
    d = d || {}; t = +t; if (!t) return err('no_tenant', 'Не указан кабинет');
    const svc = findService(t, d.service, d.serviceId);
    if (d.durationMin == null || d.durationMin === '') d.durationMin = svc ? svc.norm_min : 60;
    const v = validate(t, d); if (!v.ok) return v;
    if (!clean(d.client, 80) && !normPhone(d.phone)) return err('no_client', 'Укажите клиента (имя или телефон)');
    if (!svc && !clean(d.service, 100)) return err('no_service', 'Укажите услугу');
    // post: explicit or auto-selected
    let post = null;
    if (d.postId) { post = db.prepare('SELECT * FROM sto_crm_posts WHERE id=? AND tenant_id=? AND active=1').get(+d.postId, t); if (!post) return err('no_post', 'Пост не найден'); }
    else {
      for (const p of listPosts(t)) if (!conflicts(t, { date: d.date, start: v.start, dur: v.dur, postId: p.id }).post.length) { post = p; break; }
      if (!post) { const fs = freeSlots(t, { date: d.date, durationMin: v.dur }); return err('post_busy', 'На это время свободных постов нет', { suggestions: (fs.all || []).slice(0, 6) }); }
    }
    let master = null;
    if (d.masterId) { master = db.prepare('SELECT * FROM sto_crm_masters WHERE id=? AND tenant_id=?').get(+d.masterId, t); if (!master) return err('no_master', 'Сотрудник не найден'); }
    const cf = conflicts(t, { date: d.date, start: v.start, dur: v.dur, postId: post.id, masterId: master && master.id });
    if (cf.post.length) { const fs = freeSlots(t, { date: d.date, durationMin: v.dur }); return err('post_busy', `Пост «${post.name}» занят в это время`, { conflicts: cf.post, suggestions: (fs.all || []).slice(0, 6) }); }
    if (cf.master.length && !d.force) return err('master_busy', `Сотрудник ${master.name} в это время занят на другом посту`, { conflicts: cf.master });
    const demo = d.demo ? 1 : 0;
    const clientId = upsertClient(t, d.client, d.phone, demo);
    const carId = upsertCar(t, clientId, parseCar(d.car), demo);
    const price = d.price != null && d.price !== '' ? Math.max(0, +d.price || 0) : (svc ? svc.price : 0);
    const r = db.prepare(`INSERT INTO sto_crm_bookings(tenant_id,post_id,date,start_min,duration_min,client_id,car_id,service_id,service_name,norm_min,price,master_id,status,comment,source,demo,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)`)
      .run(t, post.id, d.date, v.start, v.dur, clientId, carId, svc ? svc.id : null, svc ? svc.name : clean(d.service, 100), svc ? svc.norm_min : v.dur, price, master ? master.id : null, 'planned', clean(d.comment, 500), clean(d.source, 20) || 'crm', demo);
    return { ok: true, id: +r.lastInsertRowid, booking: getBooking(t, r.lastInsertRowid) };
  }

  function updateBooking(t, id, d) {
    const cur = db.prepare('SELECT * FROM sto_crm_bookings WHERE id=? AND tenant_id=?').get(id, t);
    if (!cur) return err('not_found', 'Запись не найдена');
    const m = Object.assign({ date: cur.date, time: toHM(cur.start_min), durationMin: cur.duration_min, postId: cur.post_id, masterId: cur.master_id }, d);
    const v = validate(t, m); if (!v.ok) return v;
    const post = db.prepare('SELECT * FROM sto_crm_posts WHERE id=? AND tenant_id=?').get(+m.postId, t); if (!post) return err('no_post', 'Пост не найден');
    const master = m.masterId ? db.prepare('SELECT * FROM sto_crm_masters WHERE id=? AND tenant_id=?').get(+m.masterId, t) : null;
    if (OCCUPY.includes(cur.status)) {
      const cf = conflicts(t, { date: m.date, start: v.start, dur: v.dur, postId: post.id, masterId: master && master.id, exceptId: id });
      if (cf.post.length) return err('post_busy', `Пост «${post.name}» занят в это время`, { conflicts: cf.post });
      if (cf.master.length && !d.force) return err('master_busy', 'Сотрудник в это время занят на другом посту', { conflicts: cf.master });
    }
    let svc = null, svcName = cur.service_name, norm = cur.norm_min, price = cur.price;
    if (d.serviceId || d.service) { svc = findService(t, d.service, d.serviceId); svcName = svc ? svc.name : clean(d.service, 100); norm = svc ? svc.norm_min : v.dur; if (d.price == null) price = svc ? svc.price : price; }
    if (d.price != null && d.price !== '') price = Math.max(0, +d.price || 0);
    let clientId = cur.client_id, carId = cur.car_id;
    if (d.client != null || d.phone != null) clientId = upsertClient(t, d.client ?? '', d.phone ?? '', cur.demo);
    if (d.car != null) carId = upsertCar(t, clientId, parseCar(d.car), cur.demo);
    db.prepare(`UPDATE sto_crm_bookings SET post_id=?,date=?,start_min=?,duration_min=?,client_id=?,car_id=?,service_id=?,service_name=?,norm_min=?,price=?,master_id=?,comment=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND tenant_id=?`)
      .run(post.id, m.date, v.start, v.dur, clientId, carId, svc ? svc.id : cur.service_id, svcName, norm, price, master ? master.id : null, d.comment != null ? clean(d.comment, 500) : cur.comment, id, t);
    return { ok: true, id, booking: getBooking(t, id) };
  }

  function updateBookingStatus(t, id, status, o) {
    o = o || {};
    const cur = db.prepare('SELECT * FROM sto_crm_bookings WHERE id=? AND tenant_id=?').get(id, t);
    if (!cur) return err('not_found', 'Запись не найдена');
    if (!STATUSES.includes(status)) return err('bad_status', 'Неизвестный статус');
    if (status === cur.status) return { ok: true, id, booking: getBooking(t, id) };
    if (!(o.force || NEXT[cur.status].includes(status))) return err('bad_transition', `Нельзя перевести из «${STATUS_RU[cur.status]}» в «${STATUS_RU[status]}»`, { allowed: NEXT[cur.status] });
    // returning to an occupying status from cancelled/no-show — re-check overlaps
    if (!OCCUPY.includes(cur.status) && OCCUPY.includes(status)) {
      const cf = conflicts(t, { date: cur.date, start: cur.start_min, dur: cur.duration_min, postId: cur.post_id, exceptId: id });
      if (cf.post.length) return err('post_busy', 'Время уже занято другой записью', { conflicts: cf.post });
    }
    const now = new Date().toISOString();
    let started = cur.started_at, finished = cur.finished_at, fact = cur.fact_min;
    if (status === 'in_work' && !started) started = now;
    if (status === 'planned') { started = null; finished = null; fact = null; }
    if (status === 'done') {
      if (!started) started = now; finished = now;
      if (o.factMin != null && o.factMin !== '') { const f = Math.round(+o.factMin); if (!(f >= 1 && f <= 1440)) return err('bad_duration', 'Факт: 1–1440 минут'); fact = f; }
      else if (fact == null) { const diff = Math.round((Date.parse(finished) - Date.parse(started)) / 60000); fact = diff >= 1 && diff <= 1440 ? diff : cur.duration_min; }
    }
    if (status === 'in_work' && cur.status === 'done') { finished = null; }
    db.prepare('UPDATE sto_crm_bookings SET status=?,started_at=?,finished_at=?,fact_min=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND tenant_id=?').run(status, started, finished, fact, id, t);
    return { ok: true, id, booking: getBooking(t, id) };
  }

  function deleteBooking(t, id) { return { ok: true, changed: db.prepare('DELETE FROM sto_crm_bookings WHERE id=? AND tenant_id=?').run(id, t).changes }; }

  // ---------- clients ----------
  function listClients(t, q) {
    q = clean(q, 60).toLowerCase(); const pq = digits(q);
    const rows = db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM sto_crm_bookings b WHERE b.client_id=c.id AND b.status IN ('planned','in_work','done','issued')) visits,
      (SELECT MAX(date) FROM sto_crm_bookings b WHERE b.client_id=c.id) last_date,
      (SELECT group_concat(trim(make||' '||model||' '||plate),'; ') FROM sto_crm_cars ca WHERE ca.client_id=c.id) cars
      FROM sto_crm_clients c WHERE c.tenant_id=? ORDER BY last_date DESC, c.id DESC`).all(t);
    return rows.filter(r => !q || (r.name || '').toLowerCase().includes(q) || (pq && r.phone_norm.includes(pq)) || (r.cars || '').toLowerCase().includes(q));
  }
  function clientCard(t, id) {
    const c = db.prepare('SELECT * FROM sto_crm_clients WHERE id=? AND tenant_id=?').get(id, t); if (!c) return err('not_found', 'Клиент не найден');
    const cars = db.prepare('SELECT * FROM sto_crm_cars WHERE client_id=? AND tenant_id=? ORDER BY id').all(id, t);
    const visits = listBookings(t, { clientId: id }).reverse();
    const done = visits.filter(v => ['done', 'issued'].includes(v.status));
    return { ok: true, client: c, cars, visits, stats: { total: visits.length, done: done.length, noShow: visits.filter(v => v.status === 'no_show').length, sum: done.reduce((a, v) => a + (v.price || 0), 0) } };
  }
  function reminderText(t, id) {
    const b = getBooking(t, id); if (!b) return err('not_found', 'Запись не найдена');
    const s = settings(t); const [y, m, d] = b.date.split('-');
    const text = s.reminder_template.replace(/\{client\}/g, b.client || 'клиент').replace(/\{date\}/g, `${d}.${m}.${y}`).replace(/\{time\}/g, b.time)
      .replace(/\{sto\}/g, s.tenant_name).replace(/\{service\}/g, b.service).replace(/\{car\}/g, [b.car, b.plate].filter(Boolean).join(' ') || 'авто').replace(/\{post\}/g, b.post || '');
    return { ok: true, text, phone: b.phone, sent: false, note: 'Заготовка: автоматически клиенту не отправляется' };
  }
  function markReminder(t, id) { db.prepare('UPDATE sto_crm_bookings SET reminder_at=? WHERE id=? AND tenant_id=?').run(new Date().toISOString(), id, t); return { ok: true }; }

  // ---------- man-hours report ----------
  function workDays(s, from, to) { let n = 0; for (let d = from; d <= to; d = addDays(d, 1)) if (s.work_days.includes(dow(d))) n++; return n; }
  function report(t, o) {
    o = o || {}; const from = isDate(o.from) ? o.from : today(), to = isDate(o.to) ? o.to : from;
    if (to < from) return err('bad_date', 'Дата «по» раньше «с»');
    const s = settings(t); const days = workDays(s, from, to); const capDay = s.endMin - s.startMin;
    const rows = listBookings(t, { from, to });
    const occ = rows.filter(r => OCCUPY.includes(r.status));
    const sum = (arr, f) => arr.reduce((a, r) => a + f(r), 0);
    const fact = r => (r.factMin != null ? r.factMin : 0);
    const mk = (arr) => ({ count: arr.length, planMin: sum(arr, r => r.durationMin), normMin: sum(arr, r => r.normMin || r.durationMin), factMin: sum(arr, fact), factCount: arr.filter(r => r.factMin != null).length, factPlanMin: sum(arr.filter(r => r.factMin != null), r => r.durationMin), revenue: sum(arr.filter(r => ['done', 'issued'].includes(r.status)), r => r.price || 0) });
    const byPost = listPosts(t, { all: true }).map(p => { const a = occ.filter(r => r.postId === p.id); const m = mk(a); const cap = capDay * days; return Object.assign({ postId: p.id, active: p.active, name: p.name, capacityMin: cap, loadPct: cap ? Math.round(m.planMin * 1000 / cap) / 10 : 0 }, m); }).filter(p => p.active !== 0 || p.count);
    const byMaster = listMasters(t, { all: true }).map(mm => { const a = occ.filter(r => r.masterId === mm.id); const m = mk(a); const cap = capDay * days; return Object.assign({ masterId: mm.id, name: mm.name, speciality: mm.speciality, capacityMin: cap, loadPct: cap ? Math.round(m.planMin * 1000 / cap) / 10 : 0 }, m); });
    const noMaster = occ.filter(r => !r.masterId); if (noMaster.length) byMaster.push(Object.assign({ masterId: null, name: 'Без исполнителя', speciality: '', capacityMin: 0, loadPct: 0 }, mk(noMaster)));
    const nPosts = Math.max(1, listPosts(t).length);
    const byDay = []; for (let d = from; d <= to && byDay.length < 62; d = addDays(d, 1)) {
      const a = occ.filter(r => r.date === d); const wd = s.work_days.includes(dow(d)); const cap = wd ? capDay * nPosts : 0; const pl = sum(a, r => r.durationMin);
      byDay.push({ date: d, workDay: wd, count: a.length, planMin: pl, factMin: sum(a, fact), capacityMin: cap, loadPct: cap ? Math.round(pl * 1000 / cap) / 10 : 0 });
    }
    const tot = mk(occ); const capAll = capDay * days * nPosts;
    const statuses = {}; for (const st of STATUSES) statuses[st] = rows.filter(r => r.status === st).length;
    return { ok: true, from, to, workDays: days, totals: Object.assign({ capacityMin: capAll, loadPct: capAll ? Math.round(tot.planMin * 1000 / capAll) / 10 : 0 }, tot), statuses, byPost, byMaster, byDay };
  }

  // ---------- admin overview ----------
  function overview() {
    const tenants = db.prepare(`SELECT tenant_id FROM (SELECT tenant_id FROM sto_crm_posts UNION SELECT tenant_id FROM sto_crm_bookings UNION SELECT tenant_id FROM sto_crm_settings)`).all().map(r => r.tenant_id);
    const td = today(); const wkFrom = addDays(td, -((dow(td)) - 1)), wkTo = addDays(wkFrom, 6);
    return tenants.map(t => {
      const s = settings(t); const rp = report(t, { from: wkFrom, to: wkTo });
      return {
        tenantId: t, name: s.tenant_name, posts: listPosts(t).length, masters: listMasters(t).length, services: listServices(t).length,
        today: db.prepare("SELECT COUNT(*) n FROM sto_crm_bookings WHERE tenant_id=? AND date=? AND status IN ('planned','in_work','done','issued')").get(t, td).n,
        todayInWork: db.prepare("SELECT COUNT(*) n FROM sto_crm_bookings WHERE tenant_id=? AND date=? AND status='in_work'").get(t, td).n,
        week: rp.totals.count, weekLoadPct: rp.totals.loadPct, weekPlanMin: rp.totals.planMin, weekFactMin: rp.totals.factMin,
        noShow: rp.statuses.no_show, demo: !!db.prepare('SELECT 1 FROM sto_crm_posts WHERE tenant_id=? AND demo=1').get(t), weekFrom: wkFrom, weekTo: wkTo
      };
    });
  }

  return { settings, saveSettings, listPosts, savePost, deletePost, listServices, saveService, listMasters, saveMaster, findService,
    listBookings, getBooking, createBooking, updateBooking, updateBookingStatus, deleteBooking, freeSlots, listClients, clientCard,
    reminderText, markReminder, report, overview, upsertClient, upsertCar, parseCar,
    util: { toMin, toHM, isDate, dow, addDays, today, normPhone }, STATUSES, STATUS_RU, NEXT, OCCUPY };
};
