'use strict';
// Demo "СТО Демо": 5 clients with work histories, recommendations, chat and extra works. All fictional, demo=1.
// Idempotent: if the cabinet already has history - does nothing (force:true - top up after cleanup).
function seed(L, db, t, o) {
  o = o || {}; L.ensure(t);
  if (!o.force && db.prepare('SELECT 1 FROM sto_book_history WHERE tenant_id=?').get(t)) return { ok: true, skipped: true, note: 'Демо-данные уже есть' };
  const td = L.util.today(), ad = L.util.addDays, am = L.util.addMonths;
  L.saveSettings(t, { brand_name: 'СТО Демо', brand_color: '#c0331d', brand_color2: '#f08a1c', address: 'ул. Примерная, 12 (демо)', phone: '+7 978 000-00-00 (демо)', online_on: '1', live: '0' });
  const byPhone = p => db.prepare('SELECT * FROM sto_crm_clients WHERE tenant_id=? AND phone_norm=?').get(t, p);
  const carOf = cid => db.prepare('SELECT * FROM sto_crm_cars WHERE tenant_id=? AND client_id=? ORDER BY id').get(t, cid);
  const P = {
    ivan: byPhone('79781000101'), olga: byPhone('79781000102'), elena: byPhone('79781000104'), artem: byPhone('79781000105'), maxim: byPhone('79781000103')
  };
  if (Object.values(P).some(x => !x)) return { ok: false, error: 'Нет демо-клиентов CRM (сначала seedDemo CRM)' };
  const C = Object.fromEntries(Object.entries(P).map(([k, v]) => [k, carOf(v.id)]));
  const h = (who, date, km, title, works, parts, extra) => L.addHistory(t, Object.assign({ clientId: P[who].id, carId: C[who].id, date, mileage: km, title, works, parts, demo: 1, master: 'Мастер Сергей (демо)' }, extra || {}));
  const w = (n, p) => ({ name: n, price: p }), pt = (n, q, p) => ({ name: n, qty: q, price: p });
  // contacts and car state
  L.upContact(t, P.ivan.id, { tg_id: '900000001' }); L.upContact(t, P.olga.id, { max_id: '900000002' }); L.upContact(t, P.elena.id, { email: 'elena.demo@example.com' });
  L.upContact(t, P.maxim.id, { tg_id: '900000005' }); L.upContact(t, P.artem.id, {});
  L.saveCarExt(t, C.ivan.id, { tires: 'summer', year: 2014 }); L.saveCarExt(t, C.olga.id, { tires: 'winter', year: 2018 }); L.saveCarExt(t, C.elena.id, { tires: 'winter', year: 2020 });
  L.saveCarExt(t, C.artem.id, { tires: 'winter', year: 2008 }); L.saveCarExt(t, C.maxim.id, { tires: 'summer', year: 2016 });
  // Ivan, Ford Focus: oil is due by mileage, tyres not swapped
  h('ivan', '2025-02-10', 98500, 'ТО: масло и фильтры', [w('Замена масла двигателя', 900), w('Замена масляного и воздушного фильтров', 600)], [pt('Масло 5W-30, 4 л', 1, 2400), pt('Фильтр масляный', 1, 450), pt('Фильтр воздушный', 1, 650)], { kind: 'to' });
  h('ivan', '2026-01-20', 111800, 'Замена масла и фильтра', [w('Замена масла двигателя', 1000), w('Замена масляного фильтра', 300)], [pt('Масло 5W-30, 4 л', 1, 2600), pt('Фильтр масляный', 1, 480)], { kind: 'to' });
  h('ivan', '2026-06-14', 115500, 'Замена передних тормозных колодок', [w('Замена колодок передней оси', 1500)], [pt('Колодки передние, комплект', 1, 2900)], { recommendations: ['Задние колодки проверить через 3 месяца'] });
  // Olga, Toyota Camry: oil overdue by time, waiting for approval of extra works
  h('olga', '2025-11-05', 64200, 'ТО: масло и фильтры', [w('Замена масла двигателя', 1000), w('Замена фильтров', 700)], [pt('Масло 0W-20, 5 л', 1, 4200), pt('Фильтр масляный', 1, 520)], { kind: 'to', master: 'Михаил Ковальчук' });
  h('olga', '2026-03-20', 69500, 'Диагностика ходовой', [w('Диагностика ходовой части', 1200)], [], { kind: 'diag', master: 'Михаил Ковальчук', recommendations: ['Люфт ступицы справа: проверить через 5 000 км'] });
  L.saveCarExt(t, C.olga.id, { mileage: 71000 });
  db.prepare("UPDATE sto_book_car_ext SET mileage_at=? WHERE tenant_id=? AND car_id=?").run(ad(td, -19), t, C.olga.id);
  L.askExtra(t, { clientId: P.olga.id, carId: C.olga.id, title: 'Замена пыльников ШРУС (оба)', details: 'При осмотре: трещины на пыльниках, смазка выходит. Лучше заменить сейчас, пока не пошёл износ шарнира.', price: 3200, by: 'Михаил Ковальчук' });
  L.addMsg(t, P.olga.id, 'in', 'Здравствуйте! Можно записаться на пятницу на замену масла? Утром, если получится.', P.olga.name);
  L.addMsg(t, P.olga.id, 'out', 'Добрый день, Ольга! Да, в пятницу есть окно в 10:00. Масло привозить не нужно — подберём по вашей Camry.', 'Александр');
  // Elena, Hyundai Solaris: everything fresh
  h('elena', '2026-10-28', 48000, 'ТО-3: масло, фильтры, свечи', [w('Замена масла двигателя', 1000), w('Замена фильтров', 700), w('Замена свечей зажигания', 800)], [pt('Масло 5W-30, 4 л', 1, 2400), pt('Свечи, комплект', 1, 1500), pt('Фильтры, комплект', 1, 1200)], { kind: 'to', recommendations: ['Тормозную жидкость заменить через 6 месяцев'] });
  h('elena', '2025-10-05', 38000, 'ТО-2: масло и фильтры', [w('Замена масла двигателя', 1000), w('Замена фильтров', 700)], [pt('Масло 5W-30, 4 л', 1, 2300), pt('Фильтры, комплект', 1, 1100)], { kind: 'to' });
  // Artem, VW Passat B6: oil due by date; timing belt done, documents
  h('artem', '2024-12-02', 187000, 'Замена ремня ГРМ с помпой', [w('Замена ремня ГРМ и помпы', 7500)], [pt('Комплект ГРМ с помпой', 1, 9800)], { kind: 'repair', master: 'Мастер Андрей (демо)' });
  h('artem', '2025-12-20', 195600, 'Замена масла и фильтра', [w('Замена масла двигателя', 1000), w('Замена масляного фильтра', 300)], [pt('Масло 5W-40, 5 л', 1, 3100), pt('Фильтр масляный', 1, 550)], { kind: 'to', master: 'Мастер Андрей (демо)' });
  // Maxim: the "brake pads in 3 months" recommendation is already overdue, summer tyres
  h('maxim', ad(td, -96), 82300, 'Диагностика подвески', [w('Диагностика подвески', 1100)], [], { kind: 'diag', master: 'Михаил Ковальчук', recommendations: ['Передние колодки заменить через 3 месяца'] });
  // visit marks: some clients visited after reminders (for statistics) - we do not touch real CRM bookings
  // generate test reminders (nothing is sent: demo cabinet)
  const rem = L.runReminders(t, {}); const bk = L.runBookingReminders(t);
  return { ok: true, slug: L.slugOf(t), clients: Object.fromEntries(Object.entries(P).map(([k, v]) => [k, v.id])), reminders: rem.made.length, bookingReminders: bk.sent.length, links: { zapis: L.urls(t).zapis, kn: L.urls(t).kn } };
}
module.exports = { seed };
