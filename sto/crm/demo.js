'use strict';
// Demo data for the "Demo Service Station" (fictional, flagged demo=1). Idempotent: does nothing if the account already has posts (bays).
const POSTS = [['Пост 1', 'Общий ремонт'], ['Пост 2', 'Общий ремонт'], ['Подъёмник', 'Ходовая, развал'], ['Шиномонтаж', 'Колёса'], ['Токарный', 'Токарные работы'], ['Реставрация реек', 'Рулевые рейки']];
const SERVICES = [['Замена масла и фильтра', 60, 1500], ['Замена тормозных колодок (ось)', 90, 2500], ['Диагностика ходовой', 60, 1200], ['Замена ремня ГРМ', 240, 8000], ['Сход-развал', 60, 2200],
  ['Шиномонтаж (4 колеса)', 60, 2000], ['Балансировка колёс', 40, 1200], ['Замена свечей зажигания', 45, 1400], ['Компьютерная диагностика', 40, 1000], ['Проточка тормозных дисков', 90, 2400],
  ['Ремонт рулевой рейки', 300, 12000], ['Замена сцепления', 300, 9000], ['Замена амортизаторов (ось)', 120, 3500]];
const MASTERS = [['Сергей Мельник', 'Моторист'], ['Михаил Ковальчук', 'Ходовая, тормоза'], ['Андрей Тарасов', 'Электрик, диагностика'], ['Виктор Островский', 'Токарь, рейки'], ['Денис Лисовой', 'Шиномонтаж']];
const CLIENTS = [['Иван Петров', '+7 978 100-01-01', 'Ford', 'Focus', 'А001АА00'], ['Ольга Смирнова', '+7 978 100-01-02', 'Toyota', 'Camry', 'А010АА00'], ['Максим Орлов', '+7 978 100-01-03', 'Kia', 'Rio', 'А011АА00'],
  ['Елена Громова', '+7 978 100-01-04', 'Hyundai', 'Solaris', 'А012АА00'], ['Артём Белов', '+7 978 100-01-05', 'Volkswagen', 'Passat B6', 'А013АА00'], ['Наталья Волкова', '+7 978 100-01-06', 'Renault', 'Duster', 'А014АА00'],
  ['Павел Зайцев', '+7 978 100-01-07', 'Lada', 'Vesta', 'А015АА00'], ['Игорь Соколов', '+7 978 100-01-08', 'Skoda', 'Octavia', 'А016АА00'], ['Анна Крылова', '+7 978 100-01-09', 'Nissan', 'Qashqai', 'А017АА00'],
  ['Дмитрий Фролов', '+7 978 100-01-10', 'BMW', '320i', 'А018АА00'], ['Светлана Яковлева', '+7 978 100-01-11', 'Mazda', '3', 'А019АА00'], ['Роман Киселёв', '+7 978 100-01-12', 'Mitsubishi', 'Lancer', 'А020АА00']];

function seed(L, db, t, opts) {
  opts = opts || {};
  if (db.prepare('SELECT 1 FROM sto_crm_posts WHERE tenant_id=?').get(t)) return { ok: true, skipped: true, note: 'Данные уже есть' };
  L.saveSettings(t, { tenant_name: 'Демо-СТО (демо)', work_start: '08:00', work_end: '20:00', step: 30, work_days: '1,2,3,4,5,6' });
  const postIds = POSTS.map(([n, k]) => L.savePost(t, { name: n, kind: k, demo: 1 }).id);
  const svcIds = SERVICES.map(([n, m, p]) => L.saveService(t, { name: n, norm_min: m, price: p, demo: 1 }).id);
  const mIds = MASTERS.map(([n, s], i) => L.saveMaster(t, { name: n, speciality: s, demo: 1, phone: '+7 978 200-02-0' + (i + 1), user_id: opts.masterUserIds ? opts.masterUserIds[i] : null }).id);
  let seedN = 7; const rnd = () => (seedN = (seedN * 9301 + 49297) % 233280) / 233280;
  const today = L.util.today(); const monday = L.util.addDays(today, -(L.util.dow(today) - 1));
  // which services are available at which posts and with which mechanics
  const plan = { 0: [0, 1, 7, 8, 11, 3], 1: [0, 1, 3, 8, 7, 9], 2: [2, 4, 12, 1], 3: [5, 6], 4: [9, 11], 5: [10] };
  const pm = { 0: [0, 2], 1: [1, 2], 2: [1, 2], 3: [4], 4: [3], 5: [3] };
  let made = 0, skipped = 0;
  for (let off = -7; off <= 13; off++) {
    const date = L.util.addDays(monday, off); if (L.util.dow(date) === 7) continue;
    for (let pi = 0; pi < POSTS.length; pi++) {
      let cur = 8 * 60 + Math.floor(rnd() * 3) * 30;
      while (cur < 18 * 60) {
        if (rnd() < (off > 7 ? 0.35 : 0.2)) { cur += 30 * (1 + Math.floor(rnd() * 3)); continue; }
        const si = plan[pi][Math.floor(rnd() * plan[pi].length)]; const sv = SERVICES[si];
        let dur = sv[1]; if (rnd() < 0.3) dur += 30; if (cur + dur > 20 * 60) break;
        const c = CLIENTS[Math.floor(rnd() * CLIENTS.length)]; const mi = pm[pi][Math.floor(rnd() * pm[pi].length)];
        const r = L.createBooking(t, { date, time: L.util.toHM(cur), durationMin: dur, postId: postIds[pi], serviceId: svcIds[si], masterId: mIds[mi],
          client: c[0], phone: c[1], car: { make: c[2], model: c[3], plate: c[4] }, comment: rnd() < 0.25 ? 'Просили позвонить за час' : '', demo: 1, source: 'demo' });
        if (r.ok) {
          made++;
          const past = date < today || (date === today && cur + dur <= new Date().getHours() * 60 + new Date().getMinutes());
          const now = date === today && !past && cur <= new Date().getHours() * 60 + new Date().getMinutes();
          if (past) {
            const x = rnd();
            if (x < 0.07) L.updateBookingStatus(t, r.id, 'no_show');
            else { L.updateBookingStatus(t, r.id, 'in_work'); L.updateBookingStatus(t, r.id, 'done', { factMin: Math.max(15, Math.round(dur * (0.8 + rnd() * 0.5) / 5) * 5) }); if (rnd() < 0.85) L.updateBookingStatus(t, r.id, 'issued'); }
          } else if (now) L.updateBookingStatus(t, r.id, 'in_work');
        } else skipped++;
        cur += dur + 30 * Math.floor(rnd() * 3);
      }
    }
  }
  return { ok: true, posts: postIds.length, services: svcIds.length, masters: mIds.length, bookings: made, skipped };
}

module.exports = { seed };
