"use strict";
// Work-order adapter for TEAM. If the work-orders/payroll module (WORKORDERS) is connected, we take data from it (see connectExternal),
// otherwise we work from CRM bookings (sto_crm_bookings) + our own intakes (sto_team_accept). We do not create our own work orders.
const STAT = { planned: 'Запланирован', accepted: 'Принят', in_work: 'В работе', wait_part: 'Ждёт деталь', done: 'Готово' };
const tzDate = (d = new Date()) => d.toLocaleDateString('sv', { timeZone: 'Europe/Moscow' });
const hhmm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

module.exports = function createOrders(ctx) {
  const db = ctx.db;
  const WO = () => { const a = ctx.api || {}; return a.wo && a.wo.listOrders ? a.wo : null; };   // work-orders/payroll module sto/wo (ctx.api.wo)
  const ext = () => null;   // old hooks disabled: work through WO()
  const U = { userId: 0, name: 'Приложение мастера' };
  const WSTAT = { request: 'planned', accepted: 'accepted', diagnostics: 'accepted', approval: 'accepted', in_work: 'in_work', ready: 'done', issued: 'done' };
  const masterOfStaff = (t, sid) => { const w = WO(); if (!w || !sid) return null; try { const m = w.masterByUser(t, sid); return m ? (m.id || m) : null; } catch { return null; } };
  const staffOfMaster = (t, mid) => { if (!mid) return null; const r = db.prepare('SELECT user_id FROM sto_crm_masters WHERE tenant_id=? AND id=?').get(t, mid); return r && r.user_id || null; };
  function fromWo(t, o) {
    const ref = 'w' + o.id, ov = ovStatus(t, ref), st = (ov === 'wait_part' && WSTAT[o.status] === 'in_work') ? 'wait_part' : (WSTAT[o.status] || 'planned'), as = ovAssign(t, ref), sid = as ? as.staff_id : staffOfMaster(t, o.mechanicId);
    return { ref, kind: 'work', woId: o.id, number: o.number, title: (o.complaint || '').slice(0, 70) || ('Заказ-наряд ' + (o.number || o.id)), car: o.carTitle || [o.make, o.model].filter(Boolean).join(' '), plate: o.plate || '', client: o.clientName || '', phone: o.clientPhone || '',
      date: String(o.openedAt || '').slice(0, 10), time: String(o.openedAt || '').slice(11, 16), norm_min: Math.round((o.hoursTotal || 0) * 60), price: o.total || 0, comment: o.comment || '', status: st, statusText: STAT[st] || st, assignee_id: sid, assignee_name: sid ? staffName(sid) : (o.mechanicName || ''), source: 'wo', mileage: o.mileage };
  }
  const woActive = t => { const r = WO().listOrders(t, { active: true, limit: 300 }); return (r && r.orders) || []; };
  const hasTbl = n => !!db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(n);
  const staffName = id => { const s = id && db.prepare('SELECT name FROM sto_core_staff WHERE id=?').get(id); return s ? s.name : ''; };
  const ovStatus = (t, ref) => (db.prepare('SELECT status FROM sto_team_state WHERE tenant_id=? AND ref=?').get(t, ref) || {}).status;
  const ovAssign = (t, ref) => db.prepare('SELECT staff_id FROM sto_team_assign WHERE tenant_id=? AND ref=?').get(t, ref);

  function fromBookingRow(t, b) {
    const ref = 'b' + b.id;
    const st = ovStatus(t, ref) || ({ planned: 'planned', in_work: 'in_work', done: 'done', issued: 'done' }[b.status] || 'planned');
    const as = ovAssign(t, ref);
    const assignee = as ? as.staff_id : (b.m_user || null);
    return { ref, kind: 'work', title: b.service_name || 'Работы', car: [b.make, b.model].filter(Boolean).join(' '), plate: b.plate || '', client: b.cname || '', phone: b.cphone || '',
      date: b.date, time: hhmm(b.start_min), norm_min: b.norm_min || b.duration_min || 0, price: b.price || 0, comment: b.comment || '', status: st, statusText: STAT[st] || st,
      assignee_id: assignee, assignee_name: assignee ? staffName(assignee) : (b.m_name || ''), source: 'crm' };
  }
  const BSQL = `SELECT b.*, c.name cname, c.phone cphone, k.make, k.model, k.plate, m.user_id m_user, m.name m_name FROM sto_crm_bookings b
    LEFT JOIN sto_crm_clients c ON c.id=b.client_id LEFT JOIN sto_crm_cars k ON k.id=b.car_id LEFT JOIN sto_crm_masters m ON m.id=b.master_id`;
  function fromAccept(t, a) {
    const ref = 'a' + a.id, st = ovStatus(t, ref) || 'accepted', as = ovAssign(t, ref);
    return { ref, kind: 'accept', title: a.complaint ? ('Приёмка: ' + a.complaint.slice(0, 60)) : 'Приёмка авто', car: a.car, plate: a.plate, client: a.client, phone: a.phone, date: a.date || (a.ts || '').slice(0, 10),
      time: (a.ts || '').slice(11, 16), norm_min: a.norm_min || 0, price: 0, comment: a.complaint || '', status: st, statusText: STAT[st] || st,
      assignee_id: as ? as.staff_id : null, assignee_name: as ? staffName(as.staff_id) : '', source: 'team', mileage: a.mileage, fuel: a.fuel };
  }

  const o = {
    STAT, tzDate,
    external: ext,
    list(t, { date, staffId, all } = {}) {
      date = date || tzDate(); let rows = [];
      if (WO()) { try {
        const wos = woActive(t); const linked = new Set(wos.map(o => o.bookingId).filter(Boolean));
        rows = wos.filter(o => o.status !== 'request' || String(o.openedAt || '').slice(0, 10) === date).map(o => fromWo(t, o));
        // CRM bookings for the date with no work order yet in wo remain in the list
        if (hasTbl('sto_crm_bookings')) rows = rows.concat(db.prepare(BSQL + ' WHERE b.tenant_id=? AND b.date=? ORDER BY b.start_min').all(t, date).filter(b => !linked.has(b.id)).map(b => fromBookingRow(t, b)));
        rows = rows.concat(db.prepare('SELECT * FROM sto_team_accept WHERE tenant_id=? AND order_ref IS NULL AND (date=? OR date IS NULL)').all(t, date).map(a => fromAccept(t, a)));
        if (staffId && !all) rows = rows.filter(r => r.assignee_id === staffId);
        return rows;
      } catch (er) { console.error('[team] wo.list', er.message); rows = []; } }
      if (hasTbl('sto_crm_bookings')) rows = rows.concat(db.prepare(BSQL + ' WHERE b.tenant_id=? AND b.date=? ORDER BY b.start_min').all(t, date).map(b => fromBookingRow(t, b)));
      rows = rows.concat(db.prepare('SELECT * FROM sto_team_accept WHERE tenant_id=? AND (date=? OR (date IS NULL AND date(ts)=?)) ORDER BY id').all(t, date, date).map(a => fromAccept(t, a)));
      // own unfinished work orders from previous days (so they are not lost)
      if (staffId && !all) {
        const seen = new Set(rows.map(r => r.ref));
        const old = db.prepare('SELECT ref FROM sto_team_state WHERE tenant_id=? AND status IN (\'in_work\',\'wait_part\')').all(t).map(r => r.ref).filter(r => !seen.has(r));
        for (const ref of old) { const x = o.get(t, ref); if (x && x.date < date) rows.push(x); }
      }
      if (staffId && !all) rows = rows.filter(r => r.assignee_id === staffId);
      return rows;
    },
    get(t, ref) {
      const m = /^([abw])(\d+)$/.exec(ref || ''); if (!m) return null;
      if (m[1] === 'w') { if (!WO()) return null; try { const o = WO().getOrder(t, +m[2]); return o ? fromWo(t, o) : null; } catch { return null; } }
      if (m[1] === 'b') { if (!hasTbl('sto_crm_bookings')) return null; const b = db.prepare(BSQL + ' WHERE b.tenant_id=? AND b.id=?').get(t, +m[2]); return b ? fromBookingRow(t, b) : null; }
      const a = db.prepare('SELECT * FROM sto_team_accept WHERE tenant_id=? AND id=?').get(t, +m[2]); return a ? fromAccept(t, a) : null;
    },
    setStatus(t, ref, status) {
      db.prepare('INSERT INTO sto_team_state(tenant_id,ref,status,updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(tenant_id,ref) DO UPDATE SET status=excluded.status, updated_at=CURRENT_TIMESTAMP').run(t, ref, status);
      if (/^w/.test(ref) && WO()) { const to = { done: 'ready', in_work: 'in_work', accepted: 'accepted' }[status]; if (to) { try { const r = WO().setStatus(t, +ref.slice(1), to, U); if (r && r.ok === false) console.error('[team] wo.setStatus', r.error); } catch (er) { console.error('[team] wo.setStatus', er.message); } } }
      const crm = ctx.api && ctx.api.crm; if (/^b/.test(ref) && crm && crm.setStatus) { try { crm.setStatus(t, +ref.slice(1), status === 'done' ? 'done' : status === 'in_work' ? 'in_work' : 'planned'); } catch { } }
    },
    assign(t, ref, staffId, by) {
      db.prepare('INSERT INTO sto_team_assign(tenant_id,ref,staff_id,by_id,ts) VALUES(?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(tenant_id,ref) DO UPDATE SET staff_id=excluded.staff_id, by_id=excluded.by_id, ts=CURRENT_TIMESTAMP').run(t, ref, staffId || null, by || null);
      if (/^w/.test(ref) && WO()) { try { WO().updateOrder(t, +ref.slice(1), { mechanicId: masterOfStaff(t, staffId) }); } catch (er) { console.error('[team] wo.assign', er.message); } }
    },
    // timer stopped: actual minutes go to the first unfinished job of this mechanic's work order
    onTimerStop(t, ref, staffId, minutes) {
      if (!/^w/.test(ref) || !WO() || !(minutes > 0)) return;
      try { const o = WO().getOrder(t, +ref.slice(1)), mid = masterOfStaff(t, staffId); const w = o && (o.works || []).find(x => !x.done && (!x.mechanicId || x.mechanicId === mid)); if (w) WO().updateWork(t, o.id, w.id, { factMin: (w.factMin || 0) + minutes }); } catch (er) { console.error('[team] wo.factMin', er.message); }
    },
    createWoOrder(t, a, staffId) {
      if (!WO()) return null;
      try { const mk = String(a.car || '').split(' '); const r = WO().createOrder(t, { clientName: a.client, clientPhone: a.phone, plate: a.plate, make: mk[0] || '', model: mk.slice(1).join(' '), mileage: a.mileage, complaint: a.complaint, mechanicId: null, source: 'team' }, U);
        const id = r && (r.id || (r.order && r.order.id)); return id ? 'w' + id : null; } catch (er) { console.error('[team] wo.create', er.message); return null; }
    },
    // employee earnings for the period: from the payroll module if connected; otherwise an estimate from standard hours of closed work orders and the rate
    earnings(t, staffId, from, to) {
      if (WO()) { try { const mid = masterOfStaff(t, staffId), r = mid && WO().mechanicReport(t, mid, { from, to });
        if (r && r.ok !== false && r.totals) { const fact = db.prepare('SELECT COALESCE(SUM(sec),0) s FROM sto_team_timers WHERE tenant_id=? AND staff_id=? AND date(started_at)>=? AND date(started_at)<=? AND stopped_at IS NOT NULL').get(t, staffId, from, to).s; const T = r.totals;
          return { source: 'payroll', amount: T.estimate, orders: T.orders, normHours: T.hours, factHours: Math.round(fact / 36) / 100, rate: r.scheme && r.scheme.hourlyRate || null, note: `Из модуля зарплат: работы ${Math.round(T.earnWorks)} ₽, оклад ${Math.round(T.salary)} ₽, премии ${Math.round(T.bonus)} ₽, штрафы ${Math.round(T.fine)} ₽. Считается по выданным нарядам.` }; } } catch (er) { console.error('[team] wo.earnings', er.message); } }
      const rate = (db.prepare('SELECT rate FROM sto_team_roles WHERE tenant_id=? AND staff_id=?').get(t, staffId) || {}).rate || 0;
      const fact = db.prepare("SELECT COALESCE(SUM(sec),0) s FROM sto_team_timers WHERE tenant_id=? AND staff_id=? AND date(started_at)>=? AND date(started_at)<=? AND stopped_at IS NOT NULL").get(t, staffId, from, to).s;
      const done = db.prepare("SELECT ref FROM sto_team_state WHERE tenant_id=? AND status='done' AND date(updated_at)>=? AND date(updated_at)<=?").all(t, from, to).map(r => o.get(t, r.ref)).filter(x => x && x.assignee_id === staffId);
      const normMin = done.reduce((s, x) => s + (x.norm_min || 0), 0);
      return { source: 'estimate', rate, factHours: Math.round(fact / 36) / 100, normHours: Math.round(normMin / 60 * 100) / 100, orders: done.length, amount: Math.round(normMin / 60 * rate),
        note: 'Предварительный расчёт: нормо-часы закрытых нарядов × ставка. Итог — из модуля зарплат, когда он подключён.' };
    },
  };
  return o;
};
