'use strict';
// node test/unit.js — logic check on in-memory sqlite
const path = require('path'); const nm = process.env.ALPARTA_NM || '';
const Database = require(nm ? path.join(nm, 'better-sqlite3') : 'better-sqlite3');
const crm = require('..'); const assert = require('assert');
const db = new Database(':memory:'); crm.api.init(db);
const L = require('../logic')(db); const T = 7;
const d = L.util.addDays(L.util.today(), (8 - L.util.dow(L.util.today())) % 7 || 7); // the nearest upcoming Monday
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const p1 = L.savePost(T, { name: 'Пост 1' }).id, p2 = L.savePost(T, { name: 'Подъёмник' }).id;
const oil = L.saveService(T, { name: 'Замена масла', norm_min: 60, price: 1500 }).id;
let r = crm.api.createBooking(T, { date: d, time: '09:00', postId: p1, client: 'Тест', phone: '8 (978) 111-22-33', car: 'Ford Focus', service: 'замена масла' });
ok(r.ok && r.booking.durationMin === 60 && r.booking.price === 1500, 'норма времени из услуги');
r = crm.api.createBooking(T, { date: d, time: '09:30', durationMin: 60, postId: p1, client: 'Другой', service: 'Диагностика' });
ok(!r.ok && r.code === 'post_busy' && r.suggestions.length, 'пересечение на посту отклонено');
r = crm.api.createBooking(T, { date: d, time: '09:30', durationMin: 60, client: 'Другой', service: 'Диагностика' });
ok(r.ok && r.booking.postId === p2, 'автоподбор свободного поста');
r = crm.api.createBooking(T, { date: d, time: '10:00', durationMin: 60, postId: p1, client: 'Вплотную', service: 'x' });
ok(r.ok, 'встык (10:00 после 9:00-10:00) разрешено');
ok(!crm.api.createBooking(T, { date: d, time: '07:00', durationMin: 60, client: 'a', service: 'x' }).ok, 'до открытия');
ok(!crm.api.createBooking(T, { date: d, time: '19:30', durationMin: 60, client: 'a', service: 'x' }).ok, 'после закрытия');
ok(crm.api.createBooking(T, { date: '2026-13-40', time: '10:00', durationMin: 60, client: 'a', service: 'x' }).code === 'bad_date', 'дата');
ok(crm.api.createBooking(T, { date: d, time: '25:00', durationMin: 60, client: 'a', service: 'x' }).code === 'bad_time', 'время');
ok(crm.api.createBooking(T, { date: d, time: '12:00', durationMin: 0.5, client: 'a', service: 'x' }).code === 'bad_duration', 'длительность');
ok(crm.api.createBooking(T, { date: d, time: '12:00', durationMin: 60, service: 'x' }).code === 'no_client', 'клиент обязателен');
const sun = L.util.addDays(d, 6); ok(crm.api.createBooking(T, { date: sun, time: '10:00', durationMin: 60, client: 'a', service: 'x' }).code === 'day_off', 'воскресенье выходной');
// account isolation
ok(crm.api.listBookings(999, { date: d }).length === 0, 'tenant изоляция');
const fs = crm.api.freeSlots(T, { date: d, durationMin: 120 }); ok(fs.ok && fs.posts.length === 2, 'freeSlots'); ok(!fs.posts[0].slots.includes('09:00') && !fs.posts[0].slots.includes('10:00'), 'занятые окна не выдаются');
// a mechanic cannot be at two posts at the same time
const m = L.saveMaster(T, { name: 'Мастер' }).id;
ok(crm.api.createBooking(T, { date: d, time: '14:00', durationMin: 60, postId: p1, masterId: m, client: 'a', service: 'x' }).ok, 'мастер 1');
ok(crm.api.createBooking(T, { date: d, time: '14:30', durationMin: 60, postId: p2, masterId: m, client: 'b', service: 'x' }).code === 'master_busy', 'мастер занят');
// statuses
const id = crm.api.createBooking(T, { date: d, time: '16:00', durationMin: 60, postId: p1, client: 'S', service: 'x' }).id;
ok(crm.api.updateBookingStatus(T, id, 'done').code === 'bad_transition', 'planned->done запрещено');
ok(crm.api.updateBookingStatus(T, id, 'in_work').ok, 'in_work');
r = crm.api.updateBookingStatus(T, id, 'done', { factMin: 75 }); ok(r.ok && r.booking.factMin === 75, 'done+факт');
ok(crm.api.updateBookingStatus(T, id, 'issued').ok, 'issued');
const id2 = crm.api.createBooking(T, { date: d, time: '17:00', durationMin: 60, postId: p1, client: 'N', service: 'x' }).id;
ok(crm.api.updateBookingStatus(T, id2, 'no_show').ok, 'no_show');
ok(crm.api.createBooking(T, { date: d, time: '17:00', durationMin: 60, postId: p1, client: 'N2', service: 'x' }).ok, 'неявка освобождает пост');
ok(crm.api.updateBookingStatus(T, id2, 'planned').code === 'post_busy', 'возврат в planned проверяет пересечения');
// one client per phone number
ok(L.listClients(T).filter(c => c.phone_norm === '79781112233').length === 1, 'клиент по телефону');
const rp = L.report(T, { from: d, to: d }); ok(rp.ok && rp.totals.count >= 5 && rp.byPost.length === 2, 'отчёт');
ok(rp.totals.factMin === 75, 'факт в отчёте');
console.log('OK', n, 'проверок');
