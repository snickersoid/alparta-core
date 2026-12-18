"use strict";
// TEAM demo data for the "Demo Service Station" (fictional, demo=1). Runs once (flag: messages with demo=1).
module.exports = function seed(ctx, { orders, tz, sysMsg }) {
  const db = ctx.db, demo = db.prepare('SELECT * FROM sto_core_tenants WHERE is_demo=1 ORDER BY id').get(); if (!demo) return;
  const t = demo.id;
  // enable the module in the demo account
  try { const m = JSON.parse(demo.modules || '{}'); if (!m.team) { m.team = 1; db.prepare('UPDATE sto_core_tenants SET modules=? WHERE id=?').run(JSON.stringify(m), t); } } catch { }
  if (db.prepare('SELECT 1 FROM sto_team_msgs WHERE tenant_id=? AND demo=1').get(t)) return;
  const staff = db.prepare('SELECT * FROM sto_core_staff WHERE tenant_id=?').all(t);
  const byName = n => staff.find(s => s.name.startsWith(n));
  const owner = staff.find(s => s.role === 'owner');
  const serg = byName('Сергей'), andr = byName('Андрей');
  let recv = byName('Игорь Кравец');
  if (!recv) { const id = ctx.core.addStaff(t, { name: 'Игорь Кравец (приёмщик, демо)', role: 'master', phone: '+7 978 000-00-02' }); recv = db.prepare('SELECT * FROM sto_core_staff WHERE id=?').get(id); }
  const setRole = (id, r, rate) => db.prepare('INSERT INTO sto_team_roles(tenant_id,staff_id,app_role,rate) VALUES(?,?,?,?) ON CONFLICT(tenant_id,staff_id) DO UPDATE SET app_role=excluded.app_role, rate=excluded.rate').run(t, id, r, rate);
  setRole(recv.id, 'receiver', 0); if (serg) setRole(serg.id, 'mechanic', 650); if (andr) setRole(andr.id, 'mechanic', 700);
  const today = tz();
  // today's bookings (CRM, demo=1) if there are none for today
  if (db.prepare("SELECT name FROM sqlite_master WHERE name='sto_crm_bookings'").get() && !db.prepare('SELECT 1 FROM sto_crm_bookings WHERE tenant_id=? AND date=?').get(t, today)) {
    const mm = db.prepare('SELECT id,user_id FROM sto_crm_masters WHERE tenant_id=? ORDER BY id').all(t); const mid = u => (mm.find(m => m.user_id === u) || {}).id || (mm[0] || {}).id;
    const posts = db.prepare('SELECT id FROM sto_crm_posts WHERE tenant_id=? ORDER BY id').all(t).map(p => p.id);
    const ins = db.prepare('INSERT INTO sto_crm_bookings(tenant_id,post_id,date,start_min,duration_min,client_id,car_id,service_name,norm_min,price,master_id,status,comment,demo) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1)');
    const rows = [
      [serg, 540, 60, 1, 1, 'Замена масла и фильтра', 1800, 'in_work', 'Масло 5W-30, фильтр масляный'],
      [serg, 660, 90, 4, 4, 'Замена тормозных колодок (ось)', 3200, 'planned', 'Скрип при торможении'],
      [serg, 870, 120, 8, 8, 'Замена ремня ГРМ', 6500, 'planned', 'Комплект ГРМ у клиента'],
      [andr, 570, 40, 12, 12, 'Компьютерная диагностика', 1200, 'planned', 'Горит Check Engine'],
      [andr, 690, 60, 10, 10, 'Замена свечей зажигания', 2400, 'planned', ''],
      [andr, 900, 90, 3, 3, 'Проточка тормозных дисков', 2800, 'planned', ''],
      [null, 780, 60, 11, 11, 'Шиномонтаж (4 колеса)', 2000, 'planned', 'Ждёт распределения'],
    ];
    rows.forEach((r, i) => ins.run(t, posts[i % Math.max(1, posts.length)] || 1, today, r[1], r[2], r[3], r[4], r[5], r[2], r[6], r[0] ? mid(r[0].id) : mm.find(m => !m.user_id).id, r[7], r[8]));
  }
  const list = orders.list(t, { date: today, all: true });
  const first = list.find(o => o.assignee_id === (serg || {}).id), second = list.find(o => o.assignee_id === (andr || {}).id), free = list.find(o => !o.assignee_id);
  const post = (chat, staffId, text) => db.prepare('INSERT INTO sto_team_msgs(tenant_id,chat,staff_id,text,mentions,demo,ts) VALUES(?,?,?,?,?,1,datetime(\'now\',?))');
  const msg = (chat, sid, text, mins, ments) => db.prepare('INSERT INTO sto_team_msgs(tenant_id,chat,staff_id,text,mentions,demo,ts) VALUES(?,?,?,?,?,1,datetime(\'now\',?))').run(t, chat, sid, text, JSON.stringify(ments || []), '-' + mins + ' minutes');
  msg('general', owner.id, 'Доброе утро! Сегодня в приоритете ГРМ на Renault у Сергея, до 17:00 нужно закрыть. Приёмку новых авто — через приложение, с фото.', 140);
  msg('general', recv.id, '@Сергей, на 14:30 у тебя ГРМ — комплект клиент привёз, лежит на ресепшене.', 95, serg ? [serg.id] : []);
  if (serg) msg('general', serg.id, 'Понял, забираю. Масло на первом посту уже в работе.', 90);
  if (andr) msg('general', andr.id, 'Нужен сканер для диагностики Mitsubishi, кто сейчас с ним?', 40);
  msg('general', owner.id, '@Андрей, сканер на втором посту, у Сергея. Вернёт после масла.', 35, andr ? [andr.id] : []);
  if (first) {
    msg(first.ref, recv.id, 'Клиент просит посмотреть заодно ходовую. Если что-то найдёшь, пиши сюда.', 120);
    if (serg) {
      msg(first.ref, serg.id, 'Колодки передние в хлам, нужно менять. Фото приложу.', 55);
      db.prepare("INSERT INTO sto_team_timers(tenant_id,ref,staff_id,started_at,stopped_at,sec,demo) VALUES(?,?,?,datetime('now','-45 minutes'),NULL,0,1)").run(t, first.ref, serg.id);
      db.prepare("INSERT INTO sto_team_state(tenant_id,ref,status) VALUES(?,?,'in_work') ON CONFLICT(tenant_id,ref) DO NOTHING").run(t, first.ref);
      db.prepare("INSERT INTO sto_team_extras(tenant_id,ref,staff_id,text,amount,token,status,demo) VALUES(?,?,?,?,?,?,'pending',1)").run(t, first.ref, recv.id, 'Замена передних тормозных колодок (комплект + работа)', 4200, 'demo' + require('crypto').randomBytes(12).toString('hex'));
      sysMsg(t, first.ref, 'Доп. работы на согласование: Замена передних тормозных колодок — 4200 ₽');
      db.prepare("INSERT INTO sto_team_partreq(tenant_id,ref,staff_id,article,name,qty,note,demo) VALUES(?,?,?,?,?,?,?,1)").run(t, first.ref, serg.id, '', 'Колодки тормозные передние Renault Duster', 1, 'Под артикул клиента, если есть на складе');
      for (const [k, s] of [['accept', 'ok'], ['inspect', 'ok']]) { const g = k === 'accept' ? 'oil' : 'oil'; void g; }
      const ck = db.prepare('INSERT OR REPLACE INTO sto_team_check(tenant_id,ref,kind,item_key,state,note,staff_id) VALUES(?,?,?,?,?,?,?)');
      ck.run(t, first.ref, 'inspect', 'oil', 'warn', 'Уровень на минимуме, долили', serg.id); ck.run(t, first.ref, 'inspect', 'pads', 'bad', 'Износ до 2 мм', serg.id); ck.run(t, first.ref, 'inspect', 'tires', 'ok', '', serg.id); ck.run(t, first.ref, 'inspect', 'lights', 'ok', '', serg.id);
    }
  }
  if (second && andr) msg(second.ref, recv.id, 'Ошибка P0301, клиент жалуется на троение на холодную.', 60);
  // car accepted today without an assignee
  const aid = db.prepare('INSERT INTO sto_team_accept(tenant_id,staff_id,plate,car,client,phone,mileage,fuel,complaint,date,norm_min,demo) VALUES(?,?,?,?,?,?,?,?,?,?,?,1)')
    .run(t, recv.id, 'А021АА00', 'Kia Rio', 'Олег Демьяненко (демо)', '+7 978 000-00-11', 84200, '1/4', 'Стук в передней подвеске на неровностях', today, 90).lastInsertRowid;
  orders.setStatus(t, 'a' + aid, 'accepted'); sysMsg(t, 'a' + aid, 'Приёмка: Игорь Кравец принял(а) Kia Rio А021АА00');
  const ck2 = db.prepare('INSERT OR REPLACE INTO sto_team_check(tenant_id,ref,kind,item_key,state,note,staff_id) VALUES(?,?,?,?,?,?,?)');
  ck2.run(t, 'a' + aid, 'accept', 'bumper_f', 'warn', 'Царапина справа внизу', recv.id); ck2.run(t, 'a' + aid, 'accept', 'hood', 'ok', '', recv.id); ck2.run(t, 'a' + aid, 'accept', 'glass', 'ok', '', recv.id); ck2.run(t, 'a' + aid, 'accept', 'kit', 'ok', '', recv.id);
  // history for earnings: closed work orders from previous days + timers
  const doneOrders = db.prepare("SELECT id FROM sto_crm_bookings WHERE tenant_id=? AND date<? AND master_id IN (SELECT id FROM sto_crm_masters WHERE user_id IN (?,?)) ORDER BY date DESC LIMIT 6").all(t, today, (serg || {}).id || 0, (andr || {}).id || 0);
  doneOrders.forEach((b, i) => {
    const o = orders.get(t, 'b' + b.id); if (!o || !o.assignee_id) return; orders.setStatus(t, o.ref, 'done');
    db.prepare("UPDATE sto_team_state SET updated_at=datetime('now',?) WHERE tenant_id=? AND ref=?").run('-' + (i + 1) + ' days', t, o.ref);
    db.prepare("INSERT INTO sto_team_timers(tenant_id,ref,staff_id,started_at,stopped_at,sec,demo) VALUES(?,?,?,datetime('now',?),datetime('now',?),?,1)").run(t, o.ref, o.assignee_id, '-' + (i + 1) + ' days', '-' + (i + 1) + ' days', (o.norm_min || 60) * 60 + (i % 2 ? 600 : -300));
  });
};
