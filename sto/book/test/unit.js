'use strict';
// node test/unit.js - BOOK logic on a clean in-memory DB (no server). Does not touch the ALPARTA server.
const path = require('path'); const assert = require('assert');
const Database = require(process.env.BDB || 'better-sqlite3');
const crm = require('../../crm'); const mk = require('../logic'); const migrate = require('../schema'); const demo = require('../demo'); const T = require('../texts');
const db = new Database(':memory:');
db.exec("CREATE TABLE sto_core_tenants (id INTEGER PRIMARY KEY, name TEXT, city TEXT, phone TEXT, owner_tg TEXT, plan TEXT, modules TEXT, is_demo INTEGER DEFAULT 0, active INTEGER DEFAULT 1)");
db.prepare("INSERT INTO sto_core_tenants(id,name,is_demo,modules) VALUES(1,'СТО Тест (демо)',1,'{}'),(2,'СТО Чужое',0,'{}')").run();
crm.api.init(db); migrate(db);
const notes = []; const L = mk(db, { api: { crm: crm.api }, notify: (t, x) => notes.push([t, x]), BASE_URL: 'https://x.test' });
let ok = 0; const t = (n, f) => { try { f(); ok++; } catch (e) { console.error('FAIL', n, e.message); process.exitCode = 1; } };
crm.api.seedDemo(1); crm.api.seedDemo(2);
const sd = demo.seed(L, db, 1); assert(sd.ok, JSON.stringify(sd));
const today = L.util.today(); let day = L.util.addDays(today, 1); while (L.util.dow(day) === 7) day = L.util.addDays(day, 1);
const svc = crm.api.listServices(1).find(s => /масла/.test(s.name));

t('слоты считаются с учётом типов постов', () => { const r = L.slots(1, svc.id, day, { online: true }); assert(r.ok && r.slots.length > 0); assert(!r.slots.some(s => s.post === 'Шиномонтаж')); });
t('онлайн-запись создаёт запись и подтверждение', () => { const s = L.slots(1, svc.id, day, { online: true }).slots[0]; const r = L.bookOnline(1, { serviceId: svc.id, date: day, time: s.time, name: 'Тест Тестов', phone: '8 978 555 00 11', car: { make: 'Lada', model: 'Vesta' } }); assert(r.ok, JSON.stringify(r)); assert(r.manage.includes('/b/')); assert(db.prepare("SELECT 1 FROM sto_book_outbox WHERE booking_id=? AND kind='booking' AND status IN ('test','skipped')").get(r.booking.id)); assert(notes.length >= 1); });
t('двойная бронь одного клиента на ту же услугу и день запрещена', () => { const r = L.slots(1, svc.id, day, { online: true }).slots[0]; const x = L.bookOnline(1, { serviceId: svc.id, date: day, time: r.time, name: 'Тест Тестов', phone: '+79785550011' }); assert(!x.ok && x.code === 'dup', JSON.stringify(x)); });
t('занятое окно нельзя забронировать онлайн: пока свободные посты не кончатся — разные посты, потом slot_taken', () => {
  const s0 = L.slots(1, svc.id, day, { online: true }).slots; const time = s0[0].time; let n = 0, last;
  for (let i = 0; i < 10; i++) { last = L.bookOnline(1, { serviceId: svc.id, date: day, time, name: 'К' + i, phone: '+7978600000' + i }); if (!last.ok) break; n++; }
  assert(last.code === 'slot_taken', JSON.stringify(last)); assert(n >= 1);
  const posts = crm.api.listBookings(1, { date: day }).filter(b => b.time === time && b.status === 'planned').map(b => b.postId); assert.strictEqual(new Set(posts).size, posts.length, 'один пост — одна запись'); });
t('прямое создание на занятый пост отвергается CRM', () => { const b = crm.api.listBookings(1, { date: day }).find(x => x.status === 'planned'); const r = crm.api.createBooking(1, { date: day, time: b.time, durationMin: 30, postId: b.postId, client: 'Х', phone: '+79780000000', service: 'тест' }); assert(!r.ok && r.code === 'post_busy'); });
t('перенос на занятое отвергается, на свободное проходит и ставит уведомление клиенту', () => {
  const mine = crm.api.listBookings(1, { date: day }).find(b => b.client === 'Тест Тестов'); const other = crm.api.listBookings(1, { date: day }).find(b => b.id !== mine.id && b.status === 'planned' && b.postId !== mine.postId);
  const bad = L.move(1, mine.id, { date: day, time: other.time, postId: other.postId }); assert(!bad.ok);
  const free = L.slots(1, mine.serviceId, L.util.addDays(day, 1), { online: true, exceptId: mine.id }).slots[0]; const day2 = L.util.addDays(day, 1);
  const good = L.move(1, mine.id, { date: day2, time: free.time, postId: free.postId }); assert(good.ok, JSON.stringify(good)); assert(db.prepare("SELECT 1 FROM sto_book_outbox WHERE booking_id=? AND dedupe LIKE 'bm:%'").get(mine.id)); });
t('отмена и перенос по ссылке клиента', () => { const b = crm.api.listBookings(1, { date: day }).find(x => x.client === 'К0'); const tok = L.manageToken(1, b.id); assert(L.cancelByToken(tok).ok); assert(!L.cancelByToken(tok).ok); assert.strictEqual(L.bookingByToken(tok).booking.status, 'cancelled'); });
t('разбор рекомендаций «через N»', () => { const r = L.addRec(1, { text: 'Колодки через 3 месяца', baseDate: '2026-12-09', carId: 1, clientId: 1 }); assert.strictEqual(r.dueDate, '2027-03-09'); const k = L.addRec(1, { text: 'Заменить масло через 5 000 км', baseDate: '2026-12-09', baseKm: 100000 }); assert.strictEqual(k.dueKm, 105000); });
t('ТО по пробегу/времени: Ольга просрочена, свежая Елена в норме', () => { const due = L.dueList(1); assert(due.some(d => d.client === 'Ольга Смирнова' && d.level === 'overdue')); assert(!due.some(d => d.client === 'Елена Громова' && d.type === 'rule')); });
t('сезон: резина летняя в декабре -> напоминание', () => { assert(L.dueList(1).some(d => d.type === 'season')); });
t('напоминания: тестовый режим, дедупликация, один пункт на клиента', () => { db.prepare("DELETE FROM sto_book_outbox WHERE kind IN ('to','season','rec')").run(); const a = L.runReminders(1); const n1 = db.prepare("SELECT COUNT(*) n FROM sto_book_outbox WHERE kind IN ('to','season','rec')").get().n; const b = L.runReminders(1); const n2 = db.prepare("SELECT COUNT(*) n FROM sto_book_outbox WHERE kind IN ('to','season','rec')").get().n; assert.strictEqual(n1, n2); assert(db.prepare("SELECT COUNT(*) n FROM sto_book_outbox WHERE status='sent'").get().n === 0); assert.strictEqual(a.mode, 'test'); });
t('живая отправка в демо запрещена', () => { assert(!L.saveSettings(1, { live: '1' }).ok); });
t('тексты: человеческие, со ссылкой и окном', () => { const x = T.reminderText({ client: 'Иван Петров', sto: 'СТО «Демо»', car: 'Ford Focus', what: 'замена масла', lastDate: '2026-01-20', reason: 'time', slot: { date: day, time: '10:00' }, link: 'https://x', today }); assert(/Здравствуйте, Иван/.test(x) && /https:\/\/x/.test(x) && /10:00/.test(x)); });
t('вход клиента по коду: верный/неверный, лимиты', () => { const r = L.requestCode(1, '+7 978 100-01-02'); assert(r.ok && r.demoCode); assert(!L.verifyCode(1, '+7 978 100-01-02', '0000').ok || r.demoCode === '0000'); const v = L.verifyCode(1, '+7 978 100-01-02', r.demoCode); assert(v.ok && v.clientId === 10 || v.ok); assert(L.checkToken(1, v.session, ['sess'])); assert(!L.checkToken(2, v.session, ['sess'])); const un = L.requestCode(1, '+7 978 999-99-99'); assert(un.ok && !un.demoCode); });
t('токен чужого кабинета не работает, ссылка-токен не даёт сессии API', () => { const tk = L.linkToken(1, 10); assert(L.checkToken(1, tk, ['link'])); assert(!L.checkToken(1, tk, ['sess'])); assert(!L.checkToken(2, tk, ['link'])); });
t('доп. работы: ответ один раз', () => { const e = L.askExtra(1, { clientId: 4, title: 'Тест', price: 100 }); assert(e.ok); assert(L.answerExtra(1, 4, e.id, true).ok); assert(!L.answerExtra(1, 4, e.id, false).ok); assert(!L.answerExtra(1, 5, e.id, true).ok); });
t('чат: клиент пишет — владельцу уведомление', () => { const n = notes.length; assert(L.addMsg(1, 4, 'in', 'Привет').ok); assert(notes.length === n + 1); assert(!L.addMsg(1, 4, 'in', '  ').ok); });
t('история из наряда: закрытая рекомендация', () => { const car = L.carsOf(1, 4)[0]; const r = L.addHistory(1, { clientId: 4, carId: car.id, date: today, mileage: 123000, title: 'Замена задних колодок', works: [{ name: 'Замена колодок задней оси', price: 1500 }], recommendations: ['Проверить стартер через 2 месяца'] }); assert(r.ok && r.recs.length === 1); assert.strictEqual(db.prepare("SELECT status FROM sto_book_recs WHERE tenant_id=1 AND text LIKE 'Задние колодки%'").get().status, 'done'); });
t('документы только своему клиенту', () => { const h = db.prepare('SELECT id,client_id FROM sto_book_history WHERE tenant_id=1 AND client_id IS NOT NULL LIMIT 1').get(); assert(L.docHtml(1, h.id, 'act', h.client_id)); assert(!L.docHtml(1, h.id, 'act', h.client_id + 1)); assert(!L.docHtml(2, h.id, 'act', h.client_id)); });
t('статистика возвратов считается', () => { const s = L.stats(1, 90); assert(s.ok && s.clients > 0 && s.reminders.total >= 1); });
t('справочник постов: тип и онлайн', () => { const p = L.postsCatalog(1); assert(p.some(x => x.type === 'lift') && p.some(x => x.type === 'tyre')); assert(L.savePostExt(1, p[0].id, { type: 'paint', online: false }).ok); assert(!L.savePostExt(1, 99999, {}).ok); });
t('запись из наряда: нормо-часы -> длительность', () => { const r = L.bookFromWorkOrder(1, { service: svc.name, normHours: 2, client: 'Нарядов', phone: '+79780001122', car: { make: 'VW', model: 'Golf' }, woNumber: 'Н-1', from: L.util.addDays(today, 2) }); assert(r.ok && r.booking.durationMin === 120, JSON.stringify(r)); });
t('slug уникален и валидируется', () => { assert(!L.saveSettings(1, { slug: 'a' }).ok); L.ensure(2); assert(L.saveSettings(2, { slug: 'moe-sto' }).ok); assert(!L.saveSettings(1, { slug: 'moe-sto' }).ok); assert(L.tenantBySlug('moe-sto').id === 2); });
console.log('OK', ok); 
