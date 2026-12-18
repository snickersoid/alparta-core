'use strict';
// BOOK: logic. Post booking (grid, online booking), service reminders, client service book.
// Bookings (sto_crm_bookings) are kept by CRM - only wrappers via crm.api here (double-booking protection lives in CRM, synchronous in one process).
const crypto = require('crypto');
const T = require('./texts');

const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const rid = (n = 18) => crypto.randomBytes(n).toString('base64url');
const clean = (s, n = 200) => String(s == null ? '' : s).trim().slice(0, n);
const normPhone = p => { let d = String(p || '').replace(/\D/g, ''); if (d.length === 11 && (d[0] === '8' || d[0] === '7')) d = '7' + d.slice(1); else if (d.length === 10) d = '7' + d; return d; };
const nowLocal = () => new Date(Date.now() + 3 * 3600e3);                       // Moscow time UTC+3
const today = () => nowLocal().toISOString().slice(0, 10);
const nowMin = () => { const d = nowLocal(); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const addMonths = (s, n) => { const [y, m, d] = s.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); const dim = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); t.setUTCDate(Math.min(d, dim)); return t.toISOString().slice(0, 10); };
const diffDays = (a, b) => Math.round((new Date(a + 'T00:00:00Z') - new Date(b + 'T00:00:00Z')) / 864e5);
const dow = s => { const d = new Date(s + 'T00:00:00Z').getUTCDay(); return d === 0 ? 7 : d; };
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(new Date(s + 'T00:00:00Z'));
const toMin = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(s || ''); return m ? (+m[1]) * 60 + (+m[2]) : null; };
const toHM = n => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
const err = (code, error, extra) => Object.assign({ ok: false, code, error }, extra || {});
const J = (s, d) => { try { return JSON.parse(s); } catch { return d; } };

const DEFAULTS = { online_on: '1', horizon_days: '30', lead_hours: '2', remind_hours: '24', channels: 'tg,max,sms,email', live: '0', brand_color: '#1f4e8c', brand_color2: '#18b0f5', address: '', phone: '', brand_name: '', logo_data: '', daily_cap: '1', repeat_days: '45' };
const POST_TYPES = { general: 'Общий пост', lift: 'Подъёмник', alignment: 'Развал-схождение', tyre: 'Шиномонтаж', paint: 'Покраска' };
const DEFAULT_RULES = [
  ['Замена масла и фильтра', 'масл', 12, 10000], ['Тормозные колодки и диски', 'колодк,тормозн,диск', 18, 30000], ['Ремень/цепь ГРМ', 'грм,ремн', 60, 90000],
  ['Диагностика ходовой', 'ходов,подвеск', 12, 0], ['Свечи зажигания', 'свеч', 36, 30000], ['Сход-развал', 'развал,сход', 12, 0]];

module.exports = function (db, ctx) {
  const crm = () => { const a = ctx.api && ctx.api.crm; if (!a) throw new Error('CRM не подключён'); return a; };
  const tenant = t => db.prepare('SELECT * FROM sto_core_tenants WHERE id=?').get(t);
  const isDemo = t => !!(tenant(t) || {}).is_demo;

  // ---------- settings ----------
  function settings(t) {
    const o = Object.assign({}, DEFAULTS);
    for (const r of db.prepare('SELECT key,value FROM sto_book_settings WHERE tenant_id=?').all(t)) o[r.key] = r.value;
    const tn = tenant(t); if (tn) { if (!o.brand_name) o.brand_name = tn.name.replace(/\s*\(демо\)/i, '').replace(/,.*$/, ''); if (!o.phone && tn.phone) o.phone = tn.phone; }
    return o;
  }
  const setKey = db.prepare('INSERT INTO sto_book_settings(tenant_id,key,value) VALUES(?,?,?) ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value');
  function saveSettings(t, p) {
    const allow = ['online_on', 'horizon_days', 'lead_hours', 'remind_hours', 'channels', 'live', 'brand_color', 'brand_color2', 'address', 'phone', 'brand_name', 'logo_data', 'daily_cap', 'repeat_days', 'slug'];
    for (const k of allow) if (p && p[k] != null) {
      let v = clean(p[k], k === 'logo_data' ? 220000 : 300);
      if (k === 'slug') { v = v.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40); if (v.length < 3) return err('bad_slug', 'Адрес: минимум 3 латинские буквы/цифры'); const o = db.prepare("SELECT tenant_id FROM sto_book_settings WHERE key='slug' AND value=? AND tenant_id<>?").get(v, t); if (o) return err('slug_taken', 'Такой адрес уже занят'); }
      if ((k === 'brand_color' || k === 'brand_color2') && !/^#[0-9a-f]{6}$/i.test(v)) return err('bad_color', 'Цвет в формате #1f4e8c');
      if (k === 'logo_data' && v && !/^data:image\/(png|jpeg|svg\+xml|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) return err('bad_logo', 'Логотип: PNG/JPG/SVG/WEBP до 150 КБ');
      if (k === 'live' && v === '1' && isDemo(t)) return err('demo', 'В демо-кабинете реальные отправки клиентам запрещены');
      setKey.run(t, k, v);
    }
    return { ok: true, settings: settings(t) };
  }
  const slugOf = t => { const r = db.prepare("SELECT value FROM sto_book_settings WHERE tenant_id=? AND key='slug'").get(t); return r && r.value; };
  const tenantBySlug = slug => { const r = db.prepare("SELECT tenant_id FROM sto_book_settings WHERE key='slug' AND value=?").get(String(slug || '').toLowerCase()); const t = r && tenant(r.tenant_id); return t && t.active ? t : null; };
  const base = () => (ctx.BASE_URL || 'https://alparta.ru').replace(/\/$/, '');
  const urls = t => { const s = slugOf(t); return { zapis: `${base()}/sto/zapis/${s}`, kn: `${base()}/sto/kn/${s}/`, embed: `<iframe src="${base()}/sto/zapis/${s}?embed=1" style="width:100%;max-width:480px;height:720px;border:0;border-radius:16px" loading="lazy"></iframe>` }; };
  const stoHead = s => [stoTitle(s), s.address, s.phone].filter(x => x && String(x).trim()).join(', ');   // client message header: shop "Name", address, phone
  const stoTitle = s => { const n = s.brand_name || 'СТО'; return /^СТО/i.test(n) ? n.replace(/^СТО\s*/i, 'СТО «') + '»' : 'СТО «' + n + '»'; };

  // ---------- initial cabinet setup ----------
  function postTypeGuess(p) { const s = (p.name + ' ' + (p.kind || '')).toLowerCase(); if (/шиномонт|колёс|колес/.test(s)) return 'tyre'; if (/покрас|кузов/.test(s)) return 'paint'; if (/подъ[её]мн/.test(s)) return 'lift'; if (/развал|сход/.test(s)) return 'alignment'; return 'general'; }
  function svcTypesGuess(s) { const n = s.name.toLowerCase(); if (/шиномонтаж|балансиров/.test(n)) return 'tyre'; if (/сход|развал/.test(n)) return 'alignment,lift'; if (/покрас/.test(n)) return 'paint'; if (/амортиз|ходов|подвеск/.test(n)) return 'lift,general'; return 'general,lift'; }
  function ensure(t) {
    const tn = tenant(t); if (!tn) return;
    if (!slugOf(t)) {
      let b0 = tn.is_demo ? 'demo' : (String(tn.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sto'); if (b0.length < 3) b0 = 'sto-' + t;
      let s = b0, i = 1; while (db.prepare("SELECT 1 FROM sto_book_settings WHERE key='slug' AND value=? AND tenant_id<>?").get(s, t)) s = b0 + '-' + (++i);
      setKey.run(t, 'slug', s);
    }
    if (!db.prepare('SELECT 1 FROM sto_book_rules WHERE tenant_id=?').get(t)) DEFAULT_RULES.forEach((r, i) => db.prepare('INSERT INTO sto_book_rules(tenant_id,name,match,months,km,sort) VALUES(?,?,?,?,?,?)').run(t, r[0], r[1], r[2], r[3], i));
    try {
      for (const p of crm().listPosts(t)) if (!db.prepare('SELECT 1 FROM sto_book_post_ext WHERE tenant_id=? AND post_id=?').get(t, p.id))
        db.prepare('INSERT INTO sto_book_post_ext(tenant_id,post_id,type,online) VALUES(?,?,?,?)').run(t, p.id, postTypeGuess(p), /токар|реставрац/i.test(p.name) ? 0 : 1);
      for (const s of crm().listServices(t)) if (!db.prepare('SELECT 1 FROM sto_book_service_ext WHERE tenant_id=? AND service_id=?').get(t, s.id))
        db.prepare('INSERT INTO sto_book_service_ext(tenant_id,service_id,post_types,online) VALUES(?,?,?,?)').run(t, s.id, svcTypesGuess(s), s.norm_min > 240 ? 0 : 1);
    } catch (e) { console.error('[sto/book] ensure', e.message); }
  }

  // ---------- posts / services reference ----------
  function postsCatalog(t) {
    ensure(t);
    return db.prepare('SELECT p.id,p.name,p.kind,p.active,e.type,e.online FROM sto_crm_posts p LEFT JOIN sto_book_post_ext e ON e.post_id=p.id AND e.tenant_id=p.tenant_id WHERE p.tenant_id=? ORDER BY p.sort,p.id').all(t)
      .map(p => Object.assign(p, { type: p.type || 'general', typeRu: POST_TYPES[p.type || 'general'] }));
  }
  function savePostExt(t, id, o) {
    if (!db.prepare('SELECT 1 FROM sto_crm_posts WHERE id=? AND tenant_id=?').get(id, t)) return err('not_found', 'Пост не найден');
    const type = POST_TYPES[o.type] ? o.type : 'general';
    db.prepare('INSERT INTO sto_book_post_ext(tenant_id,post_id,type,online) VALUES(?,?,?,?) ON CONFLICT(tenant_id,post_id) DO UPDATE SET type=excluded.type, online=excluded.online').run(t, id, type, o.online ? 1 : 0);
    return { ok: true };
  }
  function servicesCatalog(t) {
    ensure(t);
    return db.prepare('SELECT s.id,s.name,s.norm_min,s.price,s.active,e.post_types,e.online FROM sto_crm_services s LEFT JOIN sto_book_service_ext e ON e.service_id=s.id AND e.tenant_id=s.tenant_id WHERE s.tenant_id=? ORDER BY s.name').all(t);
  }
  function saveServiceExt(t, id, o) {
    if (!db.prepare('SELECT 1 FROM sto_crm_services WHERE id=? AND tenant_id=?').get(id, t)) return err('not_found', 'Услуга не найдена');
    const types = String(o.post_types || '').split(',').map(x => x.trim()).filter(x => POST_TYPES[x]).join(',');
    db.prepare('INSERT INTO sto_book_service_ext(tenant_id,service_id,post_types,online) VALUES(?,?,?,?) ON CONFLICT(tenant_id,service_id) DO UPDATE SET post_types=excluded.post_types, online=excluded.online').run(t, id, types, o.online ? 1 : 0);
    return { ok: true };
  }
  function postsFor(t, serviceId, o) {
    const ext = db.prepare('SELECT * FROM sto_book_service_ext WHERE tenant_id=? AND service_id=?').get(t, serviceId);
    const types = ext && ext.post_types ? ext.post_types.split(',') : ['general', 'lift'];
    return postsCatalog(t).filter(p => p.active && types.includes(p.type) && (!(o && o.onlineOnly) || p.online));
  }

  // ---------- free slots ----------
  function slots(t, serviceId, date, o) {
    o = o || {}; const s = settings(t);
    const svc = crm().listServices(t).find(x => x.id === +serviceId); if (!svc) return err('no_service', 'Услуга не найдена');
    if (!isDate(date)) return err('bad_date', 'Неверная дата');
    const td = today(); if (date < td) return { ok: true, date, slots: [], past: true };
    if (o.online && date > addDays(td, +s.horizon_days || 30)) return { ok: true, date, slots: [], far: true };
    const dur = o.durationMin || svc.norm_min; const out = []; const seen = new Set(); let dayOff = false;
    const lead = date === td ? nowMin() + (o.online ? (+s.lead_hours || 0) * 60 : 0) : -1;
    for (const p of postsFor(t, svc.id, { onlineOnly: o.online })) {
      const fs = crm().freeSlots(t, { date, durationMin: dur, postId: p.id, exceptId: o.exceptId });
      if (!fs.ok) return fs; if (fs.dayOff) { dayOff = true; continue; }
      for (const r of fs.posts) for (const tm of r.slots) { if (toMin(tm) < lead || seen.has(tm)) continue; seen.add(tm); out.push({ time: tm, postId: p.id, post: p.name }); }
    }
    out.sort((a, b) => a.time.localeCompare(b.time));
    return { ok: true, date, durationMin: dur, slots: out, dayOff };
  }
  function nextFree(t, serviceId, fromDate, days, o) {
    for (let i = 0; i < (days || 14); i++) { const d = addDays(fromDate, i); const r = slots(t, serviceId, d, Object.assign({ online: true }, o || {})); if (r.ok && r.slots.length) return { date: d, time: r.slots[0].time, postId: r.slots[0].postId, post: r.slots[0].post, slots: r.slots }; }
    return null;
  }

  // ---------- clients / contacts / cars ----------
  const upContact = (t, clientId, o) => {
    db.prepare('INSERT OR IGNORE INTO sto_book_contacts(tenant_id,client_id) VALUES(?,?)').run(t, clientId);
    for (const k of ['tg_id', 'max_id', 'email']) if (o && o[k] != null) db.prepare(`UPDATE sto_book_contacts SET ${k}=? WHERE tenant_id=? AND client_id=?`).run(clean(o[k], 80), t, clientId);
    if (o && o.consent != null) db.prepare('UPDATE sto_book_contacts SET consent=? WHERE tenant_id=? AND client_id=?').run(o.consent ? 1 : 0, t, clientId);
    return { ok: true };
  };
  const contact = (t, clientId) => db.prepare('SELECT * FROM sto_book_contacts WHERE tenant_id=? AND client_id=?').get(t, clientId) || { tg_id: '', max_id: '', email: '', consent: 1 };
  const client = (t, id) => db.prepare('SELECT * FROM sto_crm_clients WHERE tenant_id=? AND id=?').get(t, id);
  const CARSEL = 'SELECT c.*, e.mileage, e.mileage_at, e.year, e.tires, e.tires_at FROM sto_crm_cars c LEFT JOIN sto_book_car_ext e ON e.car_id=c.id AND e.tenant_id=c.tenant_id';
  const carRow = (t, id) => db.prepare(CARSEL + ' WHERE c.tenant_id=? AND c.id=?').get(t, id);
  const carsOf = (t, clientId) => db.prepare(CARSEL + ' WHERE c.tenant_id=? AND c.client_id=? ORDER BY c.id').all(t, clientId);
  const carName = c => [c.make, c.model].filter(Boolean).join(' ') + (c.plate ? ` (${c.plate})` : '');
  function saveCarExt(t, carId, o) {
    if (!carRow(t, carId)) return err('not_found', 'Машина не найдена');
    db.prepare('INSERT OR IGNORE INTO sto_book_car_ext(tenant_id,car_id) VALUES(?,?)').run(t, carId);
    if (o.mileage != null && o.mileage !== '') { const km = Math.round(+o.mileage); if (!(km >= 0 && km < 3e6)) return err('bad_km', 'Пробег указан неверно'); db.prepare('UPDATE sto_book_car_ext SET mileage=?, mileage_at=? WHERE tenant_id=? AND car_id=?').run(km, today(), t, carId); }
    if (o.tires != null && ['', 'summer', 'winter', 'all'].includes(o.tires)) db.prepare('UPDATE sto_book_car_ext SET tires=?, tires_at=? WHERE tenant_id=? AND car_id=?').run(o.tires, today(), t, carId);
    if (o.year != null) db.prepare('UPDATE sto_book_car_ext SET year=? WHERE tenant_id=? AND car_id=?').run(+o.year || null, t, carId);
    return { ok: true };
  }
  function clientsList(t, q) {
    q = clean(q, 60).toLowerCase(); const rows = db.prepare('SELECT * FROM sto_crm_clients WHERE tenant_id=? ORDER BY name').all(t);
    return rows.filter(c => !q || (c.name + ' ' + c.phone).toLowerCase().includes(q)).slice(0, 300).map(c => {
      const cars = carsOf(t, c.id); const last = db.prepare('SELECT MAX(date) d, COUNT(*) n FROM sto_book_history WHERE tenant_id=? AND client_id=?').get(t, c.id);
      const unread = db.prepare("SELECT COUNT(*) n FROM sto_book_msgs WHERE tenant_id=? AND client_id=? AND dir='in' AND read_at IS NULL").get(t, c.id).n;
      const pend = db.prepare("SELECT COUNT(*) n FROM sto_book_extras WHERE tenant_id=? AND client_id=? AND status='pending'").get(t, c.id).n;
      return { id: c.id, name: c.name, phone: c.phone, cars: cars.map(x => ({ id: x.id, name: carName(x) })), visits: last.n, lastVisit: last.d, unread, pendingExtras: pend };
    });
  }

  // ---------- work history / recommendations ----------
  function addHistory(t, o) {
    const car = o.carId ? carRow(t, +o.carId) : null; const cl = o.clientId ? client(t, +o.clientId) : (car && car.client_id ? client(t, car.client_id) : null);
    const date = isDate(o.date) ? o.date : today(); const title = clean(o.title, 200); if (!title) return err('no_title', 'Название работ обязательно');
    const works = (Array.isArray(o.works) ? o.works : []).map(w => ({ name: clean(w.name, 120), price: Math.max(0, +w.price || 0) })).filter(w => w.name);
    const parts = (Array.isArray(o.parts) ? o.parts : []).map(p => ({ name: clean(p.name, 120), qty: Math.max(0, +p.qty || 1), price: Math.max(0, +p.price || 0) })).filter(p => p.name);
    const total = o.total != null && o.total !== '' ? Math.max(0, +o.total || 0) : works.reduce((a, w) => a + w.price, 0) + parts.reduce((a, p) => a + p.qty * p.price, 0);
    const km = Math.max(0, Math.round(+o.mileage || 0));
    const n = db.prepare('SELECT COUNT(*) n FROM sto_book_history WHERE tenant_id=?').get(t).n + 1;
    const r = db.prepare('INSERT INTO sto_book_history(tenant_id,client_id,car_id,date,mileage,title,kind,works,parts,total,master,number,wo_id,wo_url,booking_id,demo) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(t, cl ? cl.id : null, car ? car.id : null, date, km, title, clean(o.kind, 20) || 'repair', JSON.stringify(works), JSON.stringify(parts), total, clean(o.master, 80), clean(o.number, 30) || ('Н-' + String(n).padStart(5, '0')), o.woId ? clean(o.woId, 40) : null, o.woUrl ? clean(o.woUrl, 300) : null, o.bookingId || null, o.demo ? 1 : 0);
    const hid = +r.lastInsertRowid;
    if (car && km) { const ex = db.prepare('SELECT mileage, mileage_at FROM sto_book_car_ext WHERE tenant_id=? AND car_id=?').get(t, car.id); if (!ex || !ex.mileage_at || ex.mileage_at <= date) { db.prepare('INSERT OR IGNORE INTO sto_book_car_ext(tenant_id,car_id) VALUES(?,?)').run(t, car.id); db.prepare('UPDATE sto_book_car_ext SET mileage=?, mileage_at=? WHERE tenant_id=? AND car_id=?').run(km, date, t, car.id); } }
    const recs = [];
    for (const rc of (Array.isArray(o.recommendations) ? o.recommendations : [])) { const x = addRec(t, { carId: car && car.id, clientId: cl && cl.id, text: typeof rc === 'string' ? rc : rc.text, baseDate: date, baseKm: km, historyId: hid, source: o.woId ? 'workorder' : 'manual', demo: o.demo, dueDate: rc.dueDate, dueKm: rc.dueKm }); if (x.ok) recs.push(x.id); }
    closeRecsDone(t, car && car.id, title + ' ' + works.map(w => w.name).join(' '), hid);
    return { ok: true, id: hid, recs };
  }
  function closeRecsDone(t, carId, hay, hid) {
    if (!carId) return; hay = hay.toLowerCase();
    for (const r of db.prepare("SELECT * FROM sto_book_recs WHERE tenant_id=? AND car_id=? AND status IN ('open','booked') AND (history_id IS NULL OR history_id<>?)").all(t, carId, hid)) {
      const kw = r.text.toLowerCase().replace(/[^а-яa-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length >= 5 && !/через|месяц|недел|рекомендуем|заменить|проверить/.test(w));
      if (kw.some(w => hay.includes(w.slice(0, 5)))) db.prepare("UPDATE sto_book_recs SET status='done' WHERE id=?").run(r.id);
    }
  }
  // "brake pads in 3 months", "in 2 weeks", "in 5,000 km"
  function parseRec(text, baseDate, baseKm) {
    const s = String(text).toLowerCase().replace(/(\d)[\s ](\d{3})/g, '$1$2'); let dueDate = null, dueKm = null;
    const m = /через\s+(\d+|пол\s?года|год|месяц|неделю)\s*(тыс\.?\s*км|км|мес\S*|недел\S*|дн\S*|год\S*|лет)?/.exec(s);
    if (m) {
      const num = /^\d+$/.test(m[1]) ? +m[1] : (m[1].startsWith('пол') ? 6 : 1); const u = m[2] || (/^пол/.test(m[1]) ? 'мес' : /год/.test(m[1]) ? 'год' : /недел/.test(m[1]) ? 'недел' : 'мес');
      if (/км/.test(u)) { const km = /тыс/.test(u) ? num * 1000 : num; if (baseKm) dueKm = baseKm + km; }
      else if (/мес/.test(u)) dueDate = addMonths(baseDate, num); else if (/недел/.test(u)) dueDate = addDays(baseDate, num * 7); else if (/дн/.test(u)) dueDate = addDays(baseDate, num); else if (/год|лет/.test(u)) dueDate = addMonths(baseDate, num * 12);
    }
    return { dueDate, dueKm };
  }
  function addRec(t, o) {
    const text = clean(o.text, 300); if (!text) return err('no_text', 'Текст рекомендации обязателен');
    const p = parseRec(text, o.baseDate || today(), o.baseKm || 0);
    const dueDate = isDate(o.dueDate) ? o.dueDate : p.dueDate, dueKm = o.dueKm ? +o.dueKm : p.dueKm;
    let svc = null; try { svc = crm().listServices(t).find(s => s.name.toLowerCase().split(/\s+/).filter(x => x.length >= 5).map(x => x.slice(0, 5)).some(x => text.toLowerCase().includes(x))); } catch { }
    const r = db.prepare('INSERT INTO sto_book_recs(tenant_id,client_id,car_id,text,service_id,due_date,due_km,source,history_id,demo) VALUES(?,?,?,?,?,?,?,?,?,?)').run(t, o.clientId || null, o.carId || null, text, svc ? svc.id : null, dueDate || null, dueKm || null, o.source || 'manual', o.historyId || null, o.demo ? 1 : 0);
    return { ok: true, id: +r.lastInsertRowid, dueDate, dueKm, serviceId: svc && svc.id };
  }
  const historyOf = (t, carId) => db.prepare('SELECT * FROM sto_book_history WHERE tenant_id=? AND car_id=? ORDER BY date DESC,id DESC').all(t, carId).map(h => Object.assign(h, { works: J(h.works, []), parts: J(h.parts, []) }));

  // ---------- service: rules and calculation ----------
  const rules = (t, all) => { ensure(t); return db.prepare('SELECT r.*, s.name service_name FROM sto_book_rules r LEFT JOIN sto_crm_services s ON s.id=r.service_id WHERE r.tenant_id=?' + (all ? '' : ' AND r.active=1') + ' ORDER BY r.sort,r.id').all(t); };
  function saveRule(t, o) {
    const name = clean(o.name, 80); if (!name) return err('no_name', 'Название обязательно');
    const months = Math.max(0, Math.round(+o.months || 0)), km = Math.max(0, Math.round(+o.km || 0)); if (!months && !km) return err('no_interval', 'Укажите интервал: месяцев или км');
    const match = clean(o.match, 200).toLowerCase() || name.toLowerCase(); const sid = o.service_id ? +o.service_id : null;
    if (o.id) { db.prepare('UPDATE sto_book_rules SET name=?,match=?,months=?,km=?,service_id=?,active=? WHERE id=? AND tenant_id=?').run(name, match, months, km, sid, o.active === 0 || o.active === false ? 0 : 1, +o.id, t); return { ok: true, id: +o.id }; }
    return { ok: true, id: +db.prepare('INSERT INTO sto_book_rules(tenant_id,name,match,months,km,service_id,sort) VALUES(?,?,?,?,?,?,99)').run(t, name, match, months, km, sid).lastInsertRowid };
  }
  const deleteRule = (t, id) => ({ ok: true, changed: db.prepare('DELETE FROM sto_book_rules WHERE id=? AND tenant_id=?').run(id, t).changes });
  const histMatches = (rule, h) => { const hay = (h.title + ' ' + h.works.map(w => w.name).join(' ')).toLowerCase(); return rule.match.split(',').map(x => x.trim()).filter(Boolean).some(k => hay.includes(k)); };
  function pts(hist, ext) { const p = hist.filter(h => h.mileage > 0).map(h => ({ d: h.date, km: h.mileage })); if (ext && ext.mileage > 0 && ext.mileage_at) p.push({ d: ext.mileage_at, km: ext.mileage }); return p.sort((a, b) => a.d.localeCompare(b.d)); }
  function kmPerDay(hist, ext) { const p = pts(hist, ext); if (p.length >= 2) { const a = p[0], b = p[p.length - 1]; const days = diffDays(b.d, a.d); if (days >= 60 && b.km > a.km) return Math.min(150, Math.max(8, (b.km - a.km) / days)); } return 40; }
  function estKm(hist, ext, td) { const p = pts(hist, ext); if (!p.length) return null; const last = p[p.length - 1]; return Math.round(last.km + Math.max(0, diffDays(td, last.d)) * kmPerDay(hist, ext)); }
  function seasonTarget(td) { const md = +td.slice(5, 7) * 100 + +td.slice(8, 10); if (md >= 1010) return { to: 'winter', late: md >= 1115 }; if (md >= 320 && md <= 531) return { to: 'summer', late: md >= 430 }; return null; }
  function carStatus(t, car, rs) {
    const td = today(); const hist = historyOf(t, car.id); const ext = { mileage: car.mileage, mileage_at: car.mileage_at }; const cur = estKm(hist, ext, td);
    rs = rs || rules(t); const items = [];
    for (const r of rs) {
      const last = hist.find(h => histMatches(r, h)); if (!last) continue;
      const dueDate = r.months ? addMonths(last.date, r.months) : null, dueKm = r.km && last.mileage ? last.mileage + r.km : null;
      const daysLeft = dueDate ? diffDays(dueDate, td) : null, kmLeft = dueKm && cur ? dueKm - cur : null;
      const od = daysLeft != null && daysLeft < 0, ok2 = kmLeft != null && kmLeft < 0;
      const level = od || ok2 ? 'overdue' : (daysLeft != null && daysLeft <= 30) || (kmLeft != null && kmLeft <= 1000) ? 'soon' : 'ok';
      items.push({ type: 'rule', ruleId: r.id, name: r.name, serviceId: r.service_id, last: { date: last.date, km: last.mileage, title: last.title }, dueDate, dueKm, daysLeft, kmLeft, level, why: od && ok2 ? 'both' : ok2 ? 'km' : 'time' });
    }
    for (const rc of db.prepare("SELECT * FROM sto_book_recs WHERE tenant_id=? AND car_id=? AND status='open'").all(t, car.id)) {
      const daysLeft = rc.due_date ? diffDays(rc.due_date, td) : null, kmLeft = rc.due_km && cur ? rc.due_km - cur : null;
      const level = (daysLeft != null && daysLeft < 0) || (kmLeft != null && kmLeft < 0) ? 'overdue' : (daysLeft != null && daysLeft <= 14) || (kmLeft != null && kmLeft <= 500) ? 'soon' : (daysLeft == null && kmLeft == null ? 'soon' : 'ok');
      items.push({ type: 'rec', recId: rc.id, name: rc.text, serviceId: rc.service_id, dueDate: rc.due_date, dueKm: rc.due_km, daysLeft, kmLeft, level, why: 'rec', recDate: (rc.created_at || '').slice(0, 10) });
    }
    const sn = seasonTarget(td);
    if (sn && car.tires && car.tires !== 'all' && car.tires !== sn.to) items.push({ type: 'season', name: sn.to === 'winter' ? 'Переобуть на зимнюю резину' : 'Переобуть на летнюю резину', season: sn.to, level: sn.late ? 'overdue' : 'soon', why: 'season', daysLeft: null, kmLeft: null });
    const rank = { overdue: 0, soon: 1, ok: 2 }; items.sort((a, b) => rank[a.level] - rank[b.level] || (a.daysLeft == null ? 9e9 : a.daysLeft) - (b.daysLeft == null ? 9e9 : b.daysLeft));
    return { carId: car.id, car: carName(car), curKm: cur, items, next: items.find(i => i.level !== 'ok') || items[0] || null, kmPerDay: Math.round(kmPerDay(hist, ext)) };
  }
  function dueList(t) {
    const rs = rules(t); const out = [];
    for (const c of db.prepare('SELECT * FROM sto_crm_clients WHERE tenant_id=?').all(t)) for (const car of carsOf(t, c.id)) {
      const st = carStatus(t, car, rs); for (const it of st.items) if (it.level !== 'ok') out.push(Object.assign({ clientId: c.id, client: c.name, phone: c.phone, carId: car.id, car: st.car, curKm: st.curKm }, it));
    }
    const rank = { overdue: 0, soon: 1 }; out.sort((a, b) => rank[a.level] - rank[b.level] || (a.daysLeft == null ? 9e9 : a.daysLeft) - (b.daysLeft == null ? 9e9 : b.daysLeft)); return out;
  }

  // ---------- client tokens and logins ----------
  function issueToken(t, clientId, kind, days) {
    const tok = rid(24); db.prepare('INSERT INTO sto_book_tokens(token_hash,tenant_id,client_id,kind,exp) VALUES(?,?,?,?,?)').run(sha(tok), t, clientId, kind || 'link', Date.now() + (days || 60) * 864e5);
    db.prepare('DELETE FROM sto_book_tokens WHERE exp<?').run(Date.now()); return tok;
  }
  function checkToken(t, tok, kinds) {
    if (!tok) return null; const r = db.prepare('SELECT * FROM sto_book_tokens WHERE token_hash=?').get(sha(tok)); if (!r || r.exp < Date.now() || r.tenant_id !== t) return null;
    if (kinds && !kinds.includes(r.kind)) return null; db.prepare("UPDATE sto_book_tokens SET last_used=datetime('now') WHERE token_hash=?").run(r.token_hash); return r;
  }
  const linkToken = (t, clientId) => issueToken(t, clientId, 'link', 90);
  const clientLink = (t, clientId) => `${urls(t).kn}?k=${linkToken(t, clientId)}`;
  function requestCode(t, phone) {
    const pn = normPhone(phone); if (pn.length < 11) return err('bad_phone', 'Введите номер телефона полностью');
    const recent = db.prepare('SELECT COUNT(*) n FROM sto_book_codes WHERE tenant_id=? AND phone_norm=? AND created_at>?').get(t, pn, Date.now() - 600e3).n; if (recent >= 3) return err('too_many', 'Слишком много запросов, подождите 10 минут');
    const c = db.prepare('SELECT * FROM sto_crm_clients WHERE tenant_id=? AND phone_norm=?').get(t, pn); let code = null;
    const row = { ok: true, sent: true, note: 'Если номер есть в базе СТО, код придёт сообщением.' };
    if (c) {
      code = String(crypto.randomInt(100000, 1000000));   /* audit: 6 digits, crypto (was 4 digits, Math.random) */ db.prepare('INSERT INTO sto_book_codes(tenant_id,phone_norm,code_hash,exp,created_at) VALUES(?,?,?,?,?)').run(t, pn, sha(code + pn), Date.now() + 10 * 60e3, Date.now());
      queueMessage(t, { clientId: c.id, kind: 'code', text: `Код для входа в сервисную книжку ${settings(t).brand_name}: ${code}. Никому его не называйте.` });
    } else db.prepare('INSERT INTO sto_book_codes(tenant_id,phone_norm,code_hash,exp,created_at) VALUES(?,?,?,?,?)').run(t, pn, 'none', Date.now() + 600e3, Date.now());
    if (isDemo(t) && code) { row.demoCode = code; row.note = 'Демо-режим: сообщение не отправляется, код показан здесь.'; }
    return row;
  }
  function verifyCode(t, phone, code) {
    const pn = normPhone(phone); const r = db.prepare('SELECT * FROM sto_book_codes WHERE tenant_id=? AND phone_norm=? ORDER BY id DESC LIMIT 1').get(t, pn);
    if (db.prepare('SELECT COALESCE(SUM(tries),0) n FROM sto_book_codes WHERE tenant_id=? AND phone_norm=? AND created_at>?').get(t, pn, Date.now() - 3600e3).n >= 10) return err('too_many', 'Слишком много неверных попыток по этому номеру. Подождите час.');   // audit: brute-forcing the code against new codes
    if (!r || r.exp < Date.now() || r.tries >= 5 || r.code_hash === 'none') return err('bad_code', 'Код неверный или устарел');
    db.prepare('UPDATE sto_book_codes SET tries=tries+1 WHERE id=?').run(r.id);
    if (r.code_hash !== sha(String(code).trim() + pn)) return err('bad_code', 'Код неверный или устарел');
    db.prepare('DELETE FROM sto_book_codes WHERE tenant_id=? AND phone_norm=?').run(t, pn);
    const c = db.prepare('SELECT * FROM sto_crm_clients WHERE tenant_id=? AND phone_norm=?').get(t, pn); if (!c) return err('bad_code', 'Код неверный или устарел');
    return { ok: true, clientId: c.id, session: issueToken(t, c.id, 'sess', 60) };
  }

  // ---------- outgoing (queue/test) ----------
  function channelsFor(t, clientId, phone) {
    const c = contact(t, clientId); const order = String(settings(t).channels).split(',').map(x => x.trim()); const have = [];
    if (!c.consent) return [];
    for (const ch of order) { if (ch === 'tg' && c.tg_id) have.push({ ch, to: c.tg_id }); else if (ch === 'max' && c.max_id) have.push({ ch, to: c.max_id }); else if (ch === 'sms' && normPhone(phone).length === 11) have.push({ ch, to: normPhone(phone) }); else if (ch === 'email' && c.email) have.push({ ch, to: c.email }); }
    return have;
  }
  // Real sending only if the cabinet is NOT demo and live=1. In demo/test - a record in outbox with status test: nothing goes to the client.
  function queueMessage(t, o) {
    const s = settings(t); const demo = isDemo(t); const cl = o.clientId ? client(t, o.clientId) : null;
    if (o.dedupe && db.prepare('SELECT id FROM sto_book_outbox WHERE tenant_id=? AND dedupe=?').get(t, o.dedupe)) return { ok: true, dup: true };
    const chs = o.clientId ? channelsFor(t, o.clientId, cl && cl.phone) : []; const pick = chs[0];
    let status = 'test', reason = 'Тестовый режим: сообщение не отправлялось'; const channel = pick ? pick.ch : '', to = pick ? pick.to : '';
    if (!channel) { status = 'skipped'; reason = 'Нет канала связи (нет telegram/MAX/телефона/почты) или нет согласия'; }
    else if (s.live === '1' && !demo) {
      if (channel === 'tg' && process.env.STO_CLIENT_BOT_TOKEN) { status = 'queued'; reason = 'Отправка клиентским ботом'; sendTg(o.text, to).catch(() => { }); }
      else { status = 'queued'; reason = channel === 'max' ? 'MAX: отправка через общий лимитный шлюз, подключается отдельно' : 'Канал не подключён: ' + channel; }
    }
    const r = db.prepare('INSERT INTO sto_book_outbox(tenant_id,client_id,car_id,rec_id,booking_id,kind,channel,to_addr,text,link,dedupe,status,reason,demo) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(t, o.clientId || null, o.carId || null, o.recId || null, o.bookingId || null, o.kind, channel, to, o.text, o.link || '', o.dedupe || null, status, reason, demo ? 1 : 0);
    return { ok: true, id: +r.lastInsertRowid, status, channel };
  }
  async function sendTg(text, to) { const r = await fetch(`https://api.telegram.org/bot${process.env.STO_CLIENT_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: to, text }) }); return r.ok; }

  const STOP = /^(замен|провер|через|месяц|недел|рекоме|нужно|надо|сделат|задни|перед)/;
  function findSvcByWords(t, it) {
    let words;
    if (it.type === 'season') words = ['шиномонт'];
    else if (it.type === 'rule') words = String((db.prepare('SELECT match FROM sto_book_rules WHERE id=?').get(it.ruleId) || {}).match || '').split(',').map(x => x.trim()).filter(Boolean);
    else words = String(it.name).toLowerCase().split(/[^а-яa-z0-9]+/).filter(x => x.length >= 5 && !STOP.test(x)).map(x => x.slice(0, 5));
    const svcs = crm().listServices(t); for (const w of words) { const s = svcs.find(x => x.name.toLowerCase().includes(w)); if (s) return s.id; } return null;
  }
  function buildReminder(t, it) {
    const s = settings(t); const cl = client(t, it.clientId); const car = carRow(t, it.carId); const td = today();
    let svcId = it.serviceId; if (!svcId && it.type === 'rule') { const r = db.prepare('SELECT service_id FROM sto_book_rules WHERE id=?').get(it.ruleId); svcId = r && r.service_id; }
    if (!svcId) svcId = findSvcByWords(t, it);
    const slot = svcId ? nextFree(t, svcId, addDays(td, 1), 14) : null; const tok = linkToken(t, it.clientId);
    const q = new URLSearchParams(); if (svcId) q.set('s', svcId); if (slot) { q.set('d', slot.date); q.set('t', slot.time); } q.set('car', it.carId); q.set('k', tok); if (it.recId) q.set('rec', it.recId);
    const link = `${urls(t).zapis}?${q}`; const hist = it.last || {};
    const text = T.reminderText({ client: cl && cl.name, sto: stoTitle(s), head: stoHead(s), car: carName(car), what: (it.name || '').toLowerCase(), lastDate: hist.date, lastKm: hist.km, reason: it.type === 'season' ? 'season' : it.type === 'rec' ? 'rec' : 'time', season: it.season, recText: it.type === 'rec' ? it.name : '', recDate: it.recDate, slot, link, today: td, note: it.why === 'km' || it.why === 'both' ? 'По пробегу срок тоже уже подошёл.' : '' });
    return { text, link, slot, serviceId: svcId };
  }
  // the booking already covers the service item: the booking service matches by words the rule / recommendation title / tyre fitting for the season
  function bookingCovers(b, it) {
    if (it.serviceId && b.serviceId === it.serviceId) return true;
    const hay = String(b.service || '').toLowerCase(); const words = it.type === 'season' ? ['шиномонт', 'балансиров'] : it.type === 'rule' ? String((db.prepare('SELECT match FROM sto_book_rules WHERE id=?').get(it.ruleId) || {}).match || '').split(',').map(x => x.trim()).filter(Boolean) : String(it.name).toLowerCase().split(/[^а-яa-z0-9]+/).filter(x => x.length >= 5).map(x => x.slice(0, 5));
    return words.some(w => hay.includes(w));
  }
  function runReminders(t, o) {
    o = o || {}; const s = settings(t); const td = today(); const repeat = +s.repeat_days || 45; const made = [], skipped = [];
    const byClient = new Map();
    for (const it of dueList(t)) { if (!byClient.has(it.clientId)) byClient.set(it.clientId, []); byClient.get(it.clientId).push(it); }
    for (const [cid, items] of byClient) {
      const it = items[0];                      // one item per client at a time: the most urgent
      const dedupe = `to:${it.carId}:${it.type}:${it.ruleId || it.recId || it.season}:${it.dueDate || td.slice(0, 4)}`;
      if (db.prepare("SELECT 1 FROM sto_book_outbox WHERE tenant_id=? AND client_id=? AND kind IN ('to','season','rec') AND created_at>datetime('now',?)").get(t, cid, `-${repeat} days`)) { skipped.push({ clientId: cid, client: it.client, why: 'недавно уже напоминали' }); continue; }
      if (db.prepare('SELECT 1 FROM sto_book_outbox WHERE tenant_id=? AND dedupe=?').get(t, dedupe)) { skipped.push({ clientId: cid, client: it.client, why: 'уже напоминали по этому пункту' }); continue; }
      if (crm().listBookings(t, { clientId: cid, from: td, to: addDays(td, 21), status: 'planned' }).some(b => bookingCovers(b, it))) { skipped.push({ clientId: cid, client: it.client, why: 'уже записан на это' }); continue; }
      if (o.dry) { made.push({ clientId: cid, client: it.client, item: it.name, dry: true }); continue; }
      const b = buildReminder(t, it);
      const r = queueMessage(t, { clientId: cid, carId: it.carId, recId: it.recId, kind: it.type === 'season' ? 'season' : it.type === 'rec' ? 'rec' : 'to', text: b.text, link: b.link, dedupe });
      made.push({ clientId: cid, client: it.client, item: it.name, status: r.status, channel: r.channel, id: r.id });
    }
    return { ok: true, made, skipped, mode: s.live === '1' && !isDemo(t) ? 'live' : 'test' };
  }
  const manageToken = (t, bookingId) => { const ex = db.prepare('SELECT token FROM sto_book_online WHERE booking_id=?').get(bookingId); if (ex) return ex.token; const tok = rid(12); db.prepare('INSERT INTO sto_book_online(booking_id,tenant_id,token) VALUES(?,?,?)').run(bookingId, t, tok); return tok; };
  function runBookingReminders(t) {
    const s = settings(t); const td = today(); const hrs = +s.remind_hours || 24; const now = nowLocal(); const lim = new Date(now.getTime() + hrs * 3600e3); const out = [];
    for (const b of crm().listBookings(t, { from: td, to: lim.toISOString().slice(0, 10), status: 'planned' })) {
      const start = new Date(b.date + 'T00:00:00Z').getTime() + b.startMin * 60e3; if (start < now.getTime() || start > lim.getTime()) continue;
      if (!b.clientId || b.reminderAt) continue;
      const link = `${urls(t).zapis}/b/${manageToken(t, b.id)}`;
      const text = T.bookingRemindText({ client: b.client, sto: stoTitle(s), head: stoHead(s), date: b.date, time: b.time, service: b.service, car: b.car, link, today: td });
      const r = queueMessage(t, { clientId: b.clientId, bookingId: b.id, kind: 'booking_remind', text, link, dedupe: 'br:' + b.id });
      if (r.ok) { try { crm().markReminder(t, b.id); } catch { } out.push({ bookingId: b.id, status: r.status }); }
    }
    return { ok: true, sent: out };
  }

  // ---------- online booking ----------
  function publicInfo(slug) {
    const tn = tenantBySlug(slug); if (!tn) return null; ensure(tn.id); const s = settings(tn.id);
    const svcs = servicesCatalog(tn.id).filter(x => x.active && x.online !== 0).map(x => ({ id: x.id, name: x.name, minutes: x.norm_min, price: x.price }));
    return { tenantId: tn.id, brand: { name: s.brand_name, color: s.brand_color, color2: s.brand_color2, logo: s.logo_data || '', address: s.address, phone: s.phone, demo: !!tn.is_demo }, onlineOn: s.online_on === '1', services: svcs, horizon: +s.horizon_days || 30 };
  }
  function bookOnline(t, d) {
    const s = settings(t); if (s.online_on !== '1') return err('off', 'Онлайн-запись отключена, позвоните нам');
    const svc = crm().listServices(t).find(x => x.id === +d.serviceId); if (!svc) return err('no_service', 'Выберите услугу');
    const ext = db.prepare('SELECT online FROM sto_book_service_ext WHERE tenant_id=? AND service_id=?').get(t, svc.id); if (ext && !ext.online) return err('not_online', 'Эта услуга — по телефону');
    const name = clean(d.name, 80), phone = clean(d.phone, 30); if (!name) return err('no_name', 'Как к вам обращаться?'); if (normPhone(phone).length < 11) return err('bad_phone', 'Введите телефон полностью, чтобы мы могли подтвердить запись');
    if (!isDate(d.date) || toMin(d.time) == null) return err('bad_slot', 'Выберите дату и время');
    const sl = slots(t, svc.id, d.date, { online: true }); if (!sl.ok) return sl;      // the slot is recalculated on the server, the post is chosen by us
    const hit = sl.slots.find(x => x.time === d.time);
    if (!hit) return err('slot_taken', 'Это время только что заняли или оно недоступно. Выберите другое.', { suggestions: sl.slots.slice(0, 8) });
    const dup = crm().listBookings(t, { date: d.date, status: 'planned' }).find(b => normPhone(b.phone) === normPhone(phone) && b.serviceId === svc.id); if (dup) return err('dup', 'Вы уже записаны на эту услугу в этот день');
    const car = typeof d.car === 'object' && d.car ? d.car : {};
    const r = crm().createBooking(t, { date: d.date, time: d.time, durationMin: svc.norm_min, postId: hit.postId, serviceId: svc.id, client: name, phone, car: { make: clean(car.make, 40), model: clean(car.model, 40), plate: clean(car.plate, 15) }, comment: clean(d.comment, 300), source: 'online', demo: isDemo(t) ? 1 : 0 });
    if (!r.ok) { if (r.code === 'post_busy' || r.code === 'master_busy') { const again = slots(t, svc.id, d.date, { online: true }); return err('slot_taken', 'Это время только что заняли. Выберите другое.', { suggestions: (again.slots || []).slice(0, 8) }); } return r; }
    const b = r.booking; const tok = manageToken(t, b.id); const link = `${urls(t).zapis}/b/${tok}`;
    if (b.clientId) {
      upContact(t, b.clientId, {});
      queueMessage(t, { clientId: b.clientId, bookingId: b.id, kind: 'booking', text: T.confirmText({ client: name, sto: stoTitle(s), head: stoHead(s), date: b.date, time: b.time, service: svc.name, car: b.car, link, today: today() }), link, dedupe: 'bc:' + b.id });
    }
    if (d.ref) { const o = db.prepare('SELECT id FROM sto_book_outbox WHERE id=? AND tenant_id=?').get(+d.ref, t); if (o) db.prepare('UPDATE sto_book_outbox SET booked_id=? WHERE id=?').run(b.id, o.id); }
    if (d.recId) db.prepare("UPDATE sto_book_recs SET status='booked' WHERE id=? AND tenant_id=? AND status='open'").run(+d.recId, t);
    try { ctx.notify(t, `Онлайн-запись: ${b.date} ${b.time}, ${svc.name}, ${name} ${phone}${b.car ? ', ' + b.car : ''} (${b.post})`); } catch { }
    return { ok: true, booking: { id: b.id, date: b.date, time: b.time, end: b.end, service: svc.name, post: b.post, car: b.car }, manage: link, token: tok };
  }
  function bookingByToken(token) {
    const r = db.prepare('SELECT * FROM sto_book_online WHERE token=?').get(String(token || '')); if (!r) return null;
    const b = crm().getBooking(r.tenant_id, r.booking_id); return b ? { tenantId: r.tenant_id, booking: b } : null;
  }
  function cancelByToken(token) {
    const x = bookingByToken(token); if (!x) return err('not_found', 'Запись не найдена'); const b = x.booking;
    if (b.status !== 'planned') return err('bad_status', 'Эту запись уже нельзя отменить онлайн, позвоните нам');
    crm().updateBookingStatus(x.tenantId, b.id, 'cancelled'); try { ctx.notify(x.tenantId, `Клиент отменил запись: ${b.date} ${b.time}, ${b.service}, ${b.client} ${b.phone}`); } catch { } return { ok: true };
  }
  function moveByToken(token, d) {
    const x = bookingByToken(token); if (!x) return err('not_found', 'Запись не найдена'); const b = x.booking; if (b.status !== 'planned') return err('bad_status', 'Эту запись уже нельзя перенести онлайн');
    const sl = slots(x.tenantId, b.serviceId, d.date, { online: true, exceptId: b.id }); const hit = sl.ok && sl.slots.find(z => z.time === d.time); if (!hit) return err('slot_taken', 'Время недоступно, выберите другое', { suggestions: (sl.slots || []).slice(0, 8) });
    const r = crm().updateBooking(x.tenantId, b.id, { date: d.date, time: d.time, postId: hit.postId });
    if (r.ok) { try { ctx.notify(x.tenantId, `Клиент перенёс запись: ${b.client} → ${d.date} ${d.time}`); } catch { } }
    return r;
  }

  // ---------- load grid ----------
  function grid(t, date) {
    ensure(t); if (!isDate(date)) date = today(); const st = crm().settings(t); const posts = postsCatalog(t).filter(p => p.active);
    const bs = crm().listBookings(t, { date }); const dayOff = !st.work_days.includes(dow(date)); const span = Math.max(1, st.endMin - st.startMin);
    return { ok: true, date, today: today(), dayOff, start: st.startMin, end: st.endMin, step: st.step, workStart: st.work_start, workEnd: st.work_end,
      posts: posts.map(p => { const mine = bs.filter(b => b.postId === p.id && !['cancelled', 'no_show'].includes(b.status)); const used = mine.reduce((a, b) => a + b.durationMin, 0); return { id: p.id, name: p.name, type: p.type, typeRu: p.typeRu, load: dayOff ? 0 : Math.min(100, Math.round(used * 100 / span)), usedMin: used, count: mine.length }; }),
      hasWo: !!(ctx.api && ctx.api.wo && ctx.api.wo.createFromBooking), bookings: bs, masters: crm().listMasters(t).map(m => ({ id: m.id, name: m.name })), services: crm().listServices(t).map(s => ({ id: s.id, name: s.name, norm: s.norm_min, price: s.price })) };
  }
  function move(t, id, d) {
    const cur = crm().getBooking(t, +id); if (!cur) return err('not_found', 'Запись не найдена');
    const r = crm().updateBooking(t, +id, { date: d.date, time: d.time, postId: d.postId, force: !!d.force });
    if (r.ok && cur.clientId && (cur.date !== d.date || cur.time !== d.time) && cur.status === 'planned' && d.notify !== false) {
      const s = settings(t); const mt = manageToken(t, cur.id); const nm = T.nameOf(cur.client);
      queueMessage(t, { clientId: cur.clientId, bookingId: cur.id, kind: 'booking', text: `${nm ? nm + ', мы' : 'Мы'} перенесли вашу запись в ${stoTitle(s)} на ${T.whenWords(d.date, d.time, today())}. Если это неудобно — выберите другое время: ${urls(t).zapis}/b/${mt}`, dedupe: `bm:${cur.id}:${d.date}:${d.time}` });
    }
    return r;
  }
  // booking from a work order (called by the work-order core): creates a booking, duration from norm-hours
  function bookFromWorkOrder(t, wo) {
    wo = wo || {}; const svcs = crm().listServices(t); const sv = svcs.find(x => x.id === +wo.serviceId) || svcs.find(x => x.name.toLowerCase() === String(wo.service || '').toLowerCase());
    const dur = wo.durationMin || (wo.normHours ? Math.round(wo.normHours * 60) : sv ? sv.norm_min : 60);
    let date = wo.date, time = wo.time, postId = wo.postId;
    if (!date || !time) { const f = sv ? nextFree(t, sv.id, wo.from || today(), 21, { online: false, durationMin: dur }) : null; if (!f) return err('no_slot', 'Свободного окна не нашлось'); date = f.date; time = f.time; postId = postId || f.postId; }
    return crm().createBooking(t, { date, time, durationMin: dur, postId, serviceId: sv && sv.id, service: wo.service || (sv && sv.name) || 'Работы по наряду', client: wo.client, phone: wo.phone, car: wo.car, comment: wo.woNumber ? 'Наряд ' + wo.woNumber : wo.comment, source: 'workorder', masterId: wo.masterId });
  }

  // ---------- chat and extra works ----------
  const msgs = (t, clientId) => db.prepare('SELECT id,dir,author,text,created_at,read_at FROM sto_book_msgs WHERE tenant_id=? AND client_id=? ORDER BY id').all(t, clientId);
  function addMsg(t, clientId, dir, text, author) {
    text = clean(text, 1500); if (!text) return err('empty', 'Пустое сообщение');
    const r = db.prepare('INSERT INTO sto_book_msgs(tenant_id,client_id,dir,author,text,demo) VALUES(?,?,?,?,?,?)').run(t, clientId, dir, clean(author, 60), text, isDemo(t) ? 1 : 0);
    if (dir === 'in') { const c = client(t, clientId); try { ctx.notify(t, `Сообщение от клиента ${c ? c.name : ''}: ${text.slice(0, 200)}`); } catch { } }
    else queueMessage(t, { clientId, kind: 'chat', text: `${settings(t).brand_name}: ${text}\nОтветить: ${urls(t).kn}`, link: urls(t).kn });
    return { ok: true, id: +r.lastInsertRowid };
  }
  const markRead = (t, clientId, dir) => db.prepare("UPDATE sto_book_msgs SET read_at=datetime('now') WHERE tenant_id=? AND client_id=? AND dir=? AND read_at IS NULL").run(t, clientId, dir);
  function askExtra(t, o) {
    const title = clean(o.title, 160); if (!title) return err('no_title', 'Опишите работу'); const cl = client(t, +o.clientId); if (!cl) return err('no_client', 'Клиент не найден');
    const r = db.prepare('INSERT INTO sto_book_extras(tenant_id,client_id,car_id,booking_id,title,details,price,asked_by,demo) VALUES(?,?,?,?,?,?,?,?,?)').run(t, cl.id, o.carId || null, o.bookingId || null, title, clean(o.details, 600), Math.max(0, +o.price || 0), clean(o.by, 60), isDemo(t) ? 1 : 0);
    const nm = T.nameOf(cl.name);
    queueMessage(t, { clientId: cl.id, kind: 'extra', text: `${nm ? nm + ', в' : 'В'} процессе работ нашли ещё: ${title}${o.price ? ' — ' + Math.round(o.price) + ' ₽' : ''}. Посмотрите и согласуйте в сервисной книжке: ${urls(t).kn}`, link: urls(t).kn });
    return { ok: true, id: +r.lastInsertRowid };
  }
  function answerExtra(t, clientId, id, approve, comment) {
    const e = db.prepare('SELECT * FROM sto_book_extras WHERE id=? AND tenant_id=? AND client_id=?').get(id, t, clientId); if (!e) return err('not_found', 'Заявка не найдена'); if (e.status !== 'pending') return err('answered', 'Ответ уже дан');
    db.prepare("UPDATE sto_book_extras SET status=?, answer_comment=?, answered_at=datetime('now') WHERE id=?").run(approve ? 'approved' : 'declined', clean(comment, 300), id);
    const c = client(t, clientId); try { ctx.notify(t, `${approve ? 'Клиент согласовал' : 'Клиент отклонил'} доп. работы: ${e.title} (${Math.round(e.price)} руб.), ${c ? c.name : ''}`); } catch { }
    return { ok: true };
  }

  // ---------- data for the client app ----------
  function clientHome(t, clientId) {
    const cl = client(t, clientId); if (!cl) return null; const rs = rules(t); const td = today();
    const cars = carsOf(t, clientId).map(c => { const st = carStatus(t, c, rs); return { id: c.id, name: carName(c), make: c.make, model: c.model, plate: c.plate, vin: c.vin, year: c.year, mileage: st.curKm, mileageSet: c.mileage || 0, tires: c.tires || '', status: st, visits: db.prepare('SELECT COUNT(*) n FROM sto_book_history WHERE tenant_id=? AND car_id=?').get(t, c.id).n }; });
    const recs = db.prepare("SELECT r.*, s.name service_name FROM sto_book_recs r LEFT JOIN sto_crm_services s ON s.id=r.service_id WHERE r.tenant_id=? AND r.client_id=? AND r.status IN ('open','booked') ORDER BY r.due_date IS NULL, r.due_date").all(t, clientId);
    const nowM = nowMin(); const bookings = crm().listBookings(t, { clientId, from: td, status: 'planned' }).filter(b => b.date > td || b.startMin >= nowM).slice(0, 3).map(b => ({ id: b.id, date: b.date, time: b.time, service: b.service, car: b.car, post: b.post, token: manageToken(t, b.id) }));
    const extras = db.prepare('SELECT * FROM sto_book_extras WHERE tenant_id=? AND client_id=? ORDER BY id DESC LIMIT 20').all(t, clientId);
    const unread = db.prepare("SELECT COUNT(*) n FROM sto_book_msgs WHERE tenant_id=? AND client_id=? AND dir='out' AND read_at IS NULL").get(t, clientId).n;
    return { client: { id: cl.id, name: cl.name, phone: cl.phone }, cars, recs, bookings, extras, unread, contact: contact(t, clientId), today: td };
  }
  function docHtml(t, histId, kind, clientId) {
    const h = db.prepare('SELECT * FROM sto_book_history WHERE id=? AND tenant_id=?').get(histId, t); if (!h || (clientId && h.client_id !== clientId)) return null;
    h.works = J(h.works, []); h.parts = J(h.parts, []); const s = settings(t); const cl = h.client_id ? client(t, h.client_id) : null; const car = h.car_id ? carRow(t, h.car_id) : null;
    const esc = x => String(x == null ? '' : x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const title = { order: 'Заказ-наряд', act: 'Акт выполненных работ', receipt: 'Чек' }[kind] || 'Документ'; const m = x => Math.round(x).toLocaleString('ru-RU') + ' ₽';
    const rows = h.works.map(w => `<tr><td>${esc(w.name)}</td><td>1</td><td class=r>${m(w.price)}</td></tr>`).concat(h.parts.map(p => `<tr><td>${esc(p.name)}</td><td>${p.qty}</td><td class=r>${m(p.price * p.qty)}</td></tr>`)).join('') || `<tr><td>${esc(h.title)}</td><td>1</td><td class=r>${m(h.total)}</td></tr>`;
    return `<!doctype html><html lang=ru><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><meta name=robots content="noindex"><title>${title} ${esc(h.number)}</title><style>body{font:15px/1.5 system-ui,Segoe UI,Arial;margin:0;background:#f4f6fa;color:#111}.p{max-width:720px;margin:16px auto;background:#fff;border-radius:14px;padding:22px;box-shadow:0 2px 14px rgba(0,0,0,.08)}h1{font-size:20px;margin:0 0 4px;color:${esc(s.brand_color)}}table{width:100%;border-collapse:collapse;margin:14px 0}td,th{padding:8px;border-bottom:1px solid #e5e9f2;text-align:left}th{font-size:12px;color:#667}.r{text-align:right}.t{font-size:18px;font-weight:800;text-align:right}.m{color:#667;font-size:13px}button{background:${esc(s.brand_color)};color:#fff;border:0;border-radius:10px;padding:10px 16px;font:inherit;font-weight:700;cursor:pointer}@media print{button{display:none}body{background:#fff}.p{box-shadow:none}}</style></head><body><div class=p><h1>${title} № ${esc(h.number)}</h1><div class=m>${esc(s.brand_name)}${s.address ? ' · ' + esc(s.address) : ''}${s.phone ? ' · ' + esc(s.phone) : ''}<br>Дата: ${esc(h.date)}${cl ? ' · Клиент: ' + esc(cl.name) : ''}${car ? ' · Авто: ' + esc(carName(car)) : ''}${h.mileage ? ' · Пробег: ' + h.mileage + ' км' : ''}</div><table><tr><th>Наименование</th><th>Кол-во</th><th class=r>Сумма</th></tr>${rows}</table><div class=t>Итого: ${m(h.total)}</div>${h.demo ? '<p class=m>Демонстрационный документ, данные вымышленные.</p>' : ''}${kind === 'receipt' ? '<p class=m>Оплачено. Фискальный чек — по требованию.</p>' : ''}<p><button onclick="print()">Печать / PDF</button></p></div></body></html>`;
  }

  // ---------- link with the work-order core (sto/wo): issued work order -> service book history + recommendations ----------
  function syncWorkOrders(t) {
    const wo = ctx.api && ctx.api.wo; if (!wo || !wo.getOrder) return { ok: true, synced: 0, note: 'ядро нарядов не подключено' };
    let rows = []; try { rows = db.prepare("SELECT id,client_id,car_id,plate_norm,client_phone,issued_date,issued_at,booking_id,plate FROM sto_wo_orders WHERE tenant_id=? AND status='issued'").all(t); } catch { return { ok: true, synced: 0 }; }
    let n = 0;
    for (const r of rows) {
      if (db.prepare('SELECT 1 FROM sto_book_history WHERE tenant_id=? AND wo_id=?').get(t, String(r.id))) continue;
      const o = wo.getOrder(t, r.id); if (!o || o.ok === false) continue;
      let cid = r.client_id, car = r.car_id;
      if (!cid && r.client_phone) { const c = db.prepare('SELECT id FROM sto_crm_clients WHERE tenant_id=? AND phone_norm=?').get(t, normPhone(r.client_phone)); cid = c && c.id; }
      if (!car && r.plate_norm) { const c = db.prepare('SELECT id,client_id FROM sto_crm_cars WHERE tenant_id=? AND plate_norm=?').get(t, r.plate_norm); if (c) { car = c.id; cid = cid || c.client_id; } }
      if ((!cid || !car) && r.booking_id) { const bk = db.prepare('SELECT client_id,car_id FROM sto_crm_bookings WHERE tenant_id=? AND id=?').get(t, +r.booking_id); if (bk) { cid = cid || bk.client_id; car = car || bk.car_id; } }   // audit: a work order from a booking gets into the client's book (previously lost if the car card had no plate number)
      if (car && r.plate_norm) { try { db.prepare("UPDATE sto_crm_cars SET plate=?, plate_norm=? WHERE id=? AND tenant_id=? AND (plate_norm IS NULL OR plate_norm='')").run(r.plate || '', r.plate_norm, car, t); } catch { } }
      if (!car && (r.client_phone || r.plate_norm)) {   // work order without a booking (walk-in reception): create the client and car in CRM so that it appears in the service book
        try {
          const pn = normPhone(r.client_phone || ''); if (!cid && pn.length >= 10) { const c = db.prepare('SELECT id FROM sto_crm_clients WHERE tenant_id=? AND phone_norm=?').get(t, pn); cid = c ? c.id : +db.prepare('INSERT INTO sto_crm_clients(tenant_id,name,phone,phone_norm,demo) VALUES(?,?,?,?,?)').run(t, String(o.clientName || '').slice(0, 80), String(r.client_phone), pn, o.demo ? 1 : 0).lastInsertRowid; }
          if (cid || r.plate_norm) car = +db.prepare('INSERT INTO sto_crm_cars(tenant_id,client_id,make,model,plate,plate_norm,vin,demo) VALUES(?,?,?,?,?,?,?,?)').run(t, cid || null, String(o.make || '').slice(0, 40), String(o.model || '').slice(0, 40), String(r.plate || ''), r.plate_norm || '', String(o.vin || ''), o.demo ? 1 : 0).lastInsertRowid;
        } catch (e) { console.error('[sto/book] sync create', e.message); }
      }
      if (!car) continue;
      const ok = x => !x.approval || x.approval === 'approved';
      const works = (o.works || []).filter(ok).map(w => ({ name: w.name, price: w.price })), parts = (o.parts || []).filter(ok).map(p => ({ name: p.name, qty: p.qty, price: p.price }));
      const recs = String((o.comment || '') + '\n' + (o.diagnosis || '')).split(/\n|;/).map(x => x.trim()).filter(x => /^рекоменд/i.test(x) || /через\s+\d/i.test(x)).map(x => x.replace(/^рекомендаци[яи]\s*[:\-—]\s*/i, ''));
      const title = works.length ? works.slice(0, 2).map(w => w.name).join(', ') + (works.length > 2 ? ' и ещё ' + (works.length - 2) : '') : (o.complaint || 'Работы по наряду');
      addHistory(t, { clientId: cid, carId: car, date: String(r.issued_date || r.issued_at || today()).slice(0, 10), mileage: o.mileage, title, works, parts, total: o.total, master: o.mechanicName, number: o.number, woId: r.id, recommendations: recs, demo: o.demo });
      n++;
    }
    return { ok: true, synced: n };
  }

  // ---------- return statistics ----------
  function stats(t, days) {
    days = days || 90; const td = today(); const from = addDays(td, -days); const visits = new Map();
    const add = (c, d) => { if (!c || !d) return; if (!visits.has(c)) visits.set(c, new Set()); visits.get(c).add(d); };
    for (const h of db.prepare('SELECT client_id,date FROM sto_book_history WHERE tenant_id=?').all(t)) add(h.client_id, h.date);
    for (const b of crm().listBookings(t, { to: td })) if (['done', 'issued'].includes(b.status)) add(b.clientId, b.date);
    let clients = 0, returned = 0, newIn = 0, retIn = 0; const gaps = [];
    for (const [, set] of visits) { const ds = [...set].sort(); clients++; if (ds.length >= 2) { returned++; for (let i = 1; i < ds.length; i++) gaps.push(diffDays(ds[i], ds[i - 1])); } ds.forEach((d, i) => { if (d >= from) { if (i === 0) newIn++; else retIn++; } }); }
    const out = db.prepare("SELECT * FROM sto_book_outbox WHERE tenant_id=? AND kind IN ('to','season','rec') AND created_at>=?").all(t, from + ' 00:00:00');
    const booked = out.filter(o => o.booked_id); let came = 0;
    for (const o of booked) { const b = crm().getBooking(t, o.booked_id); if (b && ['done', 'issued'].includes(b.status)) came++; }
    const byKind = {}; for (const o of out) byKind[o.kind] = (byKind[o.kind] || 0) + 1;
    const online = crm().listBookings(t, { from, to: addDays(td, 60) }).filter(b => b.source === 'online').length;
    return { ok: true, days, clients, returned, returnRate: clients ? Math.round(returned * 100 / clients) : 0, avgGap: gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null, newVisits: newIn, repeatVisits: retIn,
      reminders: { total: out.length, byKind, opened: out.filter(o => o.opened_at).length, booked: booked.length, came, conversion: out.length ? Math.round(booked.length * 100 / out.length) : 0 }, onlineBookings: online };
  }
  const outbox = (t, lim) => { const demo = isDemo(t); return db.prepare('SELECT o.*, c.name client_name FROM sto_book_outbox o LEFT JOIN sto_crm_clients c ON c.id=o.client_id WHERE o.tenant_id=? ORDER BY o.id DESC LIMIT ?').all(t, lim || 60).map(o => (o.kind === 'code' && !demo) ? Object.assign(o, { text: String(o.text || '').replace(/\d{4,8}/g, '••••••') }) : o); };   /* audit: the client login code is not shown to the owner (left on purpose in demo) */

  return { settings, saveSettings, slugOf, tenantBySlug, urls, ensure, tenant, isDemo, postsCatalog, savePostExt, servicesCatalog, saveServiceExt, postsFor, slots, nextFree, client, carRow, carsOf, carName, saveCarExt, upContact, contact, clientsList,
    addHistory, addRec, historyOf, rules, saveRule, deleteRule, carStatus, dueList, issueToken, checkToken, clientLink, linkToken, requestCode, verifyCode, queueMessage, runReminders, runBookingReminders, buildReminder, stoTitle,
    syncWorkOrders, publicInfo, bookOnline, bookingByToken, cancelByToken, moveByToken, manageToken, grid, move, bookFromWorkOrder, msgs, addMsg, markRead, askExtra, answerExtra, clientHome, docHtml, stats, outbox,
    util: { today, nowMin, addDays, addMonths, diffDays, dow, isDate, toMin, toHM, normPhone, clean, rid, sha }, POST_TYPES, T };
};
