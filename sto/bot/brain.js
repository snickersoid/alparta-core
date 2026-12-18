'use strict';
// Shop bot logic independent of Telegram: onText / onCallback return an array of replies
// [{text, buttons?: [[{text, data}]]}]. Text only - the bot never replies with voice.
const crypto = require('crypto');
const U = require('./util');
const P = require('./parse');

const WORK_FROM = 9 * 60, WORK_TO = 18 * 60;   // default working day (if crm does not provide its own)
const PENDING_TTL = 30 * 60 * 1000;
const OWNERISH = r => r === 'owner' || r === 'admin';

function createBrain({ db, apis, parse = P.parse, now = () => new Date() }) {
  const st = {
    link: db.prepare('SELECT * FROM sto_bot_links WHERE tg_id=?'),
    saveLink: db.prepare('INSERT OR REPLACE INTO sto_bot_links (tg_id,tenant_id,user_id,role,post_id,name) VALUES (?,?,?,?,?,?)'),
    delLink: db.prepare('DELETE FROM sto_bot_links WHERE tg_id=?'),
    putP: db.prepare('INSERT OR REPLACE INTO sto_bot_pending (id,tenant_id,tg_id,kind,payload,created_at) VALUES (?,?,?,?,?,?)'),
    getP: db.prepare('SELECT * FROM sto_bot_pending WHERE id=?'),
    delP: db.prepare('DELETE FROM sto_bot_pending WHERE id=?'),
    delPK: db.prepare('DELETE FROM sto_bot_pending WHERE tg_id=? AND kind=?'),
    lastDraft: db.prepare("SELECT * FROM sto_bot_pending WHERE tg_id=? AND kind='draft' ORDER BY created_at DESC LIMIT 1"),
    gc: db.prepare('DELETE FROM sto_bot_pending WHERE created_at<?'),
    getS: db.prepare('SELECT val FROM sto_bot_settings WHERE tenant_id=? AND key=?'),
    setS: db.prepare('INSERT OR REPLACE INTO sto_bot_settings (tenant_id,key,val) VALUES (?,?,?)'),
  };
  const getSet = (t, k, d) => { const r = st.getS.get(String(t), k); return r ? r.val : d; };
  const setSet = (t, k, v) => st.setS.run(String(t), k, String(v));
  function putPending(link, kind, payload) {
    st.gc.run(Date.now() - 2 * 3600e3);
    if (kind === 'draft') st.delPK.run(String(link.tg_id), 'draft');
    const id = crypto.randomBytes(4).toString('hex');
    st.putP.run(id, String(link.tenant_id), String(link.tg_id), kind, JSON.stringify(payload), Date.now());
    return id;
  }
  function getPending(id, tg) {
    const r = st.getP.get(id);
    if (!r || String(r.tg_id) !== String(tg) || Date.now() - r.created_at > PENDING_TTL) return null;
    return { ...r, data: JSON.parse(r.payload) };
  }
  const savePending = (id, payload) => db.prepare('UPDATE sto_bot_pending SET payload=? WHERE id=?').run(JSON.stringify(payload), id);

  // ---------- binding to the cabinet ----------
  async function getLink(tg, text, from) {
    const row = st.link.get(String(tg));
    if (row) return { link: row };
    let t = null;
    try { t = await apis.core.findTenantByTelegram(String(tg)); } catch {}
    if (!t && /^\s*\d{4,8}\s*$/.test(text || '') && typeof apis.core.redeemBotCode === 'function') {
      try { t = await apis.core.redeemBotCode(String(text).trim(), String(tg), { name: from && from.name }); } catch {}
      if (!t) return { reply: [{ text: 'Код не подошёл или устарел. Возьмите новый в кабинете СТО (раздел «Бот») и пришлите сюда.' }] };
    }
    if (t) {
      const tenantId = String(t.tenantId || t.tenant_id || t.id);
      st.saveLink.run(String(tg), tenantId, String(t.userId || t.user_id || ''), t.role || 'master', t.postId ? String(t.postId) : null, t.name || (from && from.name) || '');
      return { link: st.link.get(String(tg)), fresh: true };
    }
    return { reply: [{ text: 'Здравствуйте! Это бот вашего СТО в ALPARTA.\nЧтобы войти, откройте кабинет СТО, раздел «Бот», возьмите код и пришлите его сюда одним сообщением.' }] };
  }
  const who = l => ({ owner: 'владелец', admin: 'администратор', master: 'мастер' }[l.role] || l.role);

  // ---------- data from modules ----------
  const T = l => String(l.tenant_id);
  const arr = x => Array.isArray(x) ? x : (x && (x.items || x.rows || x.list)) || [];
  async function posts(l) {
    let ps = arr(await apis.crm.listPosts(T(l))).map(p => ({ id: String(p.id), name: p.name || ('Пост ' + p.id) }));
    if (l.role === 'master' && l.post_id) ps = ps.filter(p => p.id === String(l.post_id));
    return ps;
  }
  const normB = b => ({ ...b, id: b.id, time: String(b.time || b.startTime || '').slice(0, 5), durationMin: Number(b.durationMin || b.duration || 60), postId: String(b.postId ?? b.post_id ?? '') });
  async function bookings(l, date, postId) { return arr(await apis.crm.listBookings(T(l), { date, ...(postId ? { postId } : {}) })).map(normB); }
  function matchPost(ps, ref) {
    if (!ref) return null; const r = String(ref).toLowerCase().trim(); const num = (/\d+/.exec(r) || [])[0];
    return ps.find(p => p.name.toLowerCase().includes(r)) || (num && (ps.find(p => new RegExp('(^|\\D)' + num + '(\\D|$)').test(p.name)) || ps[Number(num) - 1])) || null;
  }
  const postName = (ps, id) => (ps.find(p => p.id === String(id)) || {}).name || ('пост ' + id);

  // ---------- booking ----------
  const MISSING_RU = { date: 'дату', time: 'время', car: 'машину', service: 'что делать (услугу)' };
  async function onBook(l, o, tg) {
    const d = { ...o }; delete d.intent; delete d._fallback;
    if (l.role === 'master' && !l.post_id) { /* master without their own post: any post is allowed */ }
    const need = ['date', 'time', 'car', 'service'].filter(k => !d[k]);
    if (need.length) {
      putPending(l, 'draft', { ...d, tg });
      return [{ text: 'Чтобы записать, не хватает: ' + need.map(k => MISSING_RU[k]).join(', ') + '.\nПришлите недостающее (текстом или голосом) — я дополню запись.' }];
    }
    if (d.date < U.nowParts().date) return [{ text: 'Эта дата уже прошла (' + U.ruDate(d.date) + '). Назовите будущую дату.' }];
    st.delPK.run(String(tg), 'draft');
    const assumed = !d.durationMin;
    d.durationMin = d.durationMin ? Math.round(d.durationMin) : 60;
    const ps = await posts(l);
    if (!ps.length) return [{ text: 'В кабинете СТО не заведено ни одного поста. Добавьте посты в разделе «Записи».' }];
    const pr = d.post ? matchPost(ps, d.post) : null;
    const plan = await place(l, d, ps, pr);
    const payload = { draft: d, postId: plan.postId, alts: plan.alts, posts: ps, assumed };
    const id = putPending(l, 'card', payload);
    return [card(payload, id, plan.note)];
  }
  // choose a post and find alternatives on overlap
  async function place(l, d, ps, pr) {
    const day = await bookings(l, d.date);
    const from = U.toMin(d.time);
    const busyAt = (pid, f = from) => day.find(b => b.postId === String(pid) && U.overlap(f, d.durationMin, U.toMin(b.time), b.durationMin));
    const cands = pr ? [pr] : ps;
    const free = cands.find(p => !busyAt(p.id));
    if (free) return { postId: free.id, alts: [], note: pr ? '' : (ps.length > 1 ? 'Свободный пост выбран автоматически.' : '') };
    // overlap: offer the nearest free slots
    const blocker = busyAt(cands[0].id);
    let slots = [];
    try { slots = arr(await apis.crm.freeSlots(T(l), { date: d.date, durationMin: d.durationMin })).map(s => ({ postId: String(s.postId ?? s.post_id), time: String(s.time || s.from || s.start || '').slice(0, 5) })); } catch {}
    if (!slots.length) for (const p of ps) for (let m = WORK_FROM; m + d.durationMin <= WORK_TO; m += 30) if (!busyAt(p.id, m)) slots.push({ postId: p.id, time: U.fromMin(m) });
    slots = slots.filter(s => s.time && ps.some(p => p.id === s.postId) && (!pr || s.postId === pr.id || true))
      .sort((a, b) => Math.abs(U.toMin(a.time) - from) - Math.abs(U.toMin(b.time) - from) || (a.postId === (pr && pr.id) ? -1 : 1));
    const seen = new Set(), alts = [];
    for (const s of slots) { const k = s.postId + s.time; if (seen.has(k)) continue; seen.add(k); alts.push(s); if (alts.length >= 4) break; }
    return { postId: null, alts, note: `⚠ ${cands.length === 1 ? cands[0].name : 'Все посты'} в это время занят${cands.length === 1 ? '' : 'ы'}` + (blocker ? ` (${blocker.time}–${U.fromMin(U.toMin(blocker.time) + blocker.durationMin)}, ${blocker.car || blocker.client || 'запись'})` : '') + '.' };
  }
  function card(p, id, note) {
    const d = p.draft, ps = p.posts;
    const end = U.fromMin(U.toMin(d.time) + d.durationMin);
    const lines = ['Проверьте запись:',
      `📅 ${U.ruDate(d.date)}, ${d.time}–${end} (${U.dur(d.durationMin)}${p.assumed ? ', по умолчанию' : ''})`,
      p.postId ? `🔧 ${postName(ps, p.postId)}` : '🔧 пост не выбран',
      `🚗 ${d.car}`, `🛠 ${d.service}`,
      `👤 ${[d.client, d.phone].filter(Boolean).join(' ') || 'клиент не указан'}`];
    if (d.comment) lines.push('💬 ' + d.comment);
    if (note) lines.push('', note);
    let buttons;
    if (p.postId) buttons = [[{ text: '✅ Подтвердить', data: 'ok:' + id }], [{ text: '🔁 Другой пост', data: 'pp:' + id }, { text: '❌ Отмена', data: 'no:' + id }]];
    else {
      lines.push('Свободно:');
      buttons = p.alts.map((a, i) => [{ text: `${postName(ps, a.postId)} в ${a.time}`, data: `al:${id}:${i}` }]);
      if (!p.alts.length) lines.push('— в этот день свободных окон нет.');
      buttons.push([{ text: '❌ Отмена', data: 'no:' + id }]);
    }
    return { text: lines.join('\n'), buttons };
  }

  async function confirmBooking(l, pend) {
    const p = pend.data, d = p.draft;
    if (!p.postId) return [{ text: 'Сначала выберите пост или время.' }];
    // re-check: the slot could have been taken while waiting
    const day = await bookings(l, d.date, p.postId);
    const f = U.toMin(d.time);
    const c = day.find(b => U.overlap(f, d.durationMin, U.toMin(b.time), b.durationMin));
    if (c) { const ps = p.posts; const plan = await place(l, d, ps, ps.find(x => x.id === p.postId)); const np = { ...p, postId: plan.postId, alts: plan.alts }; savePending(pend.id, np); return [card(np, pend.id, '⚠ Пока вы думали, это время занял другой клиент.\n' + plan.note)]; }
    try {
      const r = await apis.crm.createBooking(T(l), { date: d.date, time: d.time, durationMin: d.durationMin, postId: p.postId, car: d.car, service: d.service, client: d.client || '', phone: d.phone || '', comment: [d.comment, 'через бота'].filter(Boolean).join('; ') });
      st.delP.run(pend.id);
      return [{ text: `✅ Записал: ${U.ruDate(d.date)}, ${d.time}, ${postName(p.posts, p.postId)} — ${d.car}, ${d.service}.` + (r && r.id ? `\nНомер записи: ${r.id}` : '') }];
    } catch (e) { return moduleFail(e); }
  }

  // ---------- schedule ----------
  async function onSchedule(l, o) {
    const today = U.nowParts().date;
    let a = o.dateFrom || today, b = o.dateTo || a;
    if (b < a) [a, b] = [b, a];
    if ((new Date(b) - new Date(a)) / 864e5 > 13) b = U.addDays(a, 13);
    const ps = await posts(l);
    let ref = o.post ? matchPost(ps, o.post) : null;
    if (o.post && !ref) return [{ text: `Не нашёл пост «${o.post}». Посты: ${ps.map(p => p.name).join(', ')}.` }];
    if (l.role === 'master' && l.post_id) ref = ps[0] || null;
    const out = []; const multi = a !== b; let empty = 0;
    const days = (new Date(b) - new Date(a)) / 864e5 + 1;
    for (let d = a; d <= b; d = U.addDays(d, 1)) {
      let bs = (await bookings(l, d, ref && ref.id)).sort((x, y) => x.time.localeCompare(y.time));
      if (multi && !bs.length) { empty++; continue; }
      out.push(`📅 ${U.ruDate(d)}${ref ? ' — ' + ref.name : ''}`);
      if (!bs.length) out.push('   записей нет');
      for (const x of bs) out.push(`   ${x.time}–${U.fromMin(U.toMin(x.time) + x.durationMin)} ${ref ? '' : postName(ps, x.postId) + ': '}${[x.car, x.service].filter(Boolean).join(', ')}${x.client ? ' — ' + x.client : ''}${x.phone && OWNERISH(l.role) ? ' ' + x.phone : ''}`);
    }
    if (multi && empty === days) out.push(`С ${U.ruDate(a).split(' (')[0]} по ${U.ruDate(b).split(' (')[0]} записей нет${ref ? ' (' + ref.name + ')' : ''}.`);
    else if (multi && empty) out.push(`Остальные дни (${empty}) — без записей.`);
    return [{ text: out.join('\n') }];
  }

  // ---------- stock ----------
  async function onStockSearch(l, o) {
    if (!o.query) return [{ text: 'Что искать? Назовите артикул или название.' }];
    let rows = arr(await apis.parts.searchStock(T(l), o.query));
    // no matches: try without extra leading words ("filter MANN W 712/75" -> "MANN W 712/75" -> "W 712/75")
    for (let tk = o.query.split(/\s+/); !rows.length && tk.length > 1;) { tk = tk.slice(1); rows = arr(await apis.parts.searchStock(T(l), tk.join(' '))); }
    const lines = [];
    const show = r => `• ${[r.brand, r.article].filter(Boolean).join(' ')}${r.name ? ' — ' + r.name : ''}: ${r.qty > 0 ? r.qty + ' шт' : 'нет в наличии'}${r.price && OWNERISH(l.role) ? ', ' + U.money(r.price) : r.price ? ', ' + U.money(r.price) : ''}`;
    if (rows.length) { lines.push(`На складе по «${o.query}»:`); rows.slice(0, 8).forEach(r => lines.push(show(r))); } else lines.push(`«${o.query}» на складе не нашёл.`);
    let analogs = [];
    try { analogs = arr(await apis.parts.searchCatalog(o.query)).slice(0, 6); } catch {}
    if (analogs.length) {
      lines.push('', 'Аналоги (кроссы ALPARTA):');
      for (const a of analogs) {
        let q = null; try { const s = arr(await apis.parts.searchStock(T(l), a.article)); q = s.reduce((n, x) => n + (Number(x.qty) || 0), 0); } catch {}
        lines.push(`• ${[a.brand, a.article].filter(Boolean).join(' ')}${a.name ? ' — ' + a.name : ''}${q === null ? '' : q > 0 ? ' — есть, ' + q + ' шт' : ' — на складе нет'}`);
      }
    }
    return [{ text: lines.join('\n') }];
  }
  async function onIncome(l, o) {
    if (!OWNERISH(l.role)) return [{ text: 'Приход товара оформляет владелец или администратор.' }];
    if (!o.items || !o.items.length) return [{ text: 'Не понял, что оприходовать. Пример: «приход: 10 фильтров MANN W 712/75 по 450 от АвтоЛидер».' }];
    const id = putPending(l, 'income', { supplier: o.supplier, items: o.items });
    const lines = ['Оприходовать на склад?', `Поставщик: ${o.supplier || 'не указан'}`];
    let sum = 0; o.items.forEach(i => { sum += (i.price || 0) * i.qty; lines.push(`• ${[i.brand, i.article].filter(Boolean).join(' ') || i.name} × ${i.qty}${i.price ? ' по ' + U.money(i.price) : ''}`); });
    if (sum) lines.push('Итого: ' + U.money(sum));
    return [{ text: lines.join('\n'), buttons: [[{ text: '✅ Оприходовать', data: 'ok:' + id }, { text: '❌ Отмена', data: 'no:' + id }]] }];
  }

  // ---------- money ----------
  async function onMoney(l, o) {
    if (!OWNERISH(l.role)) return [{ text: 'Финансы доступны владельцу и администратору.' }];
    if (!o.type || !o.amount || o.amount <= 0) return [{ text: 'Не понял сумму или тип. Пример: «расход 5000 аренда» или «приход 3500 Иванов за ТО».' }];
    const op = { type: o.type, amount: o.amount, counterparty: o.counterparty || '', category: o.category || '', comment: o.comment || '', date: o.date || U.nowParts().date };
    const id = putPending(l, 'money', op);
    return [{ text: `${op.type === 'income' ? '➕ Приход' : '➖ Расход'} ${U.money(op.amount)}\n${[op.counterparty, op.category, op.comment].filter(Boolean).join(' · ') || 'без описания'}\nДата: ${U.ruDate(op.date)}\nЗаписать?`, buttons: [[{ text: '✅ Записать', data: 'ok:' + id }, { text: '❌ Отмена', data: 'no:' + id }]] }];
  }
  async function onDebts(l) {
    if (!OWNERISH(l.role)) return [{ text: 'Взаиморасчёты доступны владельцу и администратору.' }];
    const s = await apis.acc.settlements(T(l));
    const rec = arr(s.receivable || s.debtors || s.owed || []), pay = arr(s.payable || s.creditors || []);
    const lines = [];
    const sum = x => x.reduce((n, r) => n + (Number(r.amount) || 0), 0);
    lines.push(rec.length ? `Нам должны — ${U.money(sum(rec))}:` : 'Нам сейчас никто не должен.');
    rec.slice(0, 15).forEach(r => lines.push(`• ${r.counterparty || r.name}: ${U.money(r.amount)}${r.since ? ' (с ' + r.since + ')' : ''}`));
    if (pay.length) { lines.push('', `Мы должны — ${U.money(sum(pay))}:`); pay.slice(0, 10).forEach(r => lines.push(`• ${r.counterparty || r.name}: ${U.money(r.amount)}`)); }
    return [{ text: lines.join('\n') }];
  }
  async function onBalance(l) {
    if (!OWNERISH(l.role)) return [{ text: 'Касса доступна владельцу и администратору.' }];
    const b = await apis.acc.balance(T(l));
    return [{ text: `💰 Баланс: ${U.money(b.balance ?? b.total ?? 0)}` + (b.income !== undefined ? `\nПриход: ${U.money(b.income)}\nРасход: ${U.money(b.expense)}` : '') }];
  }

  // ---------- summary ----------
  async function summaryText(tenantId, date) {
    const l = { tenant_id: tenantId, role: 'owner' };
    date = date || U.nowParts().date;
    const ps = await posts(l); const bs = (await bookings(l, date)).sort((a, b) => a.time.localeCompare(b.time));
    const lines = [`☀ Сводка на ${U.ruDate(date)}`, ''];
    lines.push(`Записей: ${bs.length}`);
    for (const p of ps) { const mine = bs.filter(b => b.postId === p.id); const busy = mine.reduce((n, b) => n + b.durationMin, 0); lines.push(`🔧 ${p.name}: загрузка ${Math.min(100, Math.round(busy / (WORK_TO - WORK_FROM) * 100))}% (${mine.length} зап., ${U.dur(busy) || '0 мин'})`); }
    if (bs.length) { lines.push('', 'Записи:'); bs.forEach(b => lines.push(`${b.time} ${postName(ps, b.postId)}: ${[b.car, b.service].filter(Boolean).join(', ')}${b.client ? ' — ' + b.client : ''}`)); }
    try {
      const low = typeof apis.parts.lowStock === 'function' ? arr(await apis.parts.lowStock(String(tenantId))) : [];
      if (low.length) { lines.push('', 'Заканчивается на складе:'); low.slice(0, 8).forEach(x => lines.push(`• ${[x.brand, x.article].filter(Boolean).join(' ')}: ${x.qty} шт`)); }
    } catch {}
    return lines.join('\n');
  }
  async function reminderText(l, date) {
    const ps = await posts(l); const bs = (await bookings(l, date, l.post_id || undefined)).sort((a, b) => a.time.localeCompare(b.time));
    if (!bs.length) return null;
    return `🔔 Напоминание: записи на ${U.ruDate(date)}\n` + bs.map(b => `${b.time} ${postName(ps, b.postId)}: ${[b.car, b.service].filter(Boolean).join(', ')}`).join('\n');
  }

  // ---------- autopilot (module settings) ----------
  function autoStatus(t) {
    return `Автопилот бота:\n• Утренняя сводка: ${getSet(t, 'summary', 'on') === 'on' ? 'вкл' : 'выкл'}, в ${getSet(t, 'summary_time', '08:30')}\n• Напоминания мастерам о завтрашних записях (в 18:00): ${getSet(t, 'reminders', 'off') === 'on' ? 'вкл' : 'выкл'}\n\nКоманды: «/auto сводка вкл|выкл», «/auto сводка 08:00», «/auto напоминания вкл|выкл». Можно и словами: «включи напоминания».`;
  }
  function onAuto(l, text) {
    if (!OWNERISH(l.role)) return [{ text: 'Настройки автопилота меняет владелец или администратор.' }];
    const t = String(text).toLowerCase(); const tn = T(l);
    const on = /(вкл|включ|вруб|включи)/.test(t) && !/выкл|отключ|выруб/.test(t), off = /(выкл|отключ|выруб|стоп)/.test(t);
    const tm = /(\d{1,2}):(\d{2})/.exec(t);
    if (/сводк/.test(t) && tm && U.isTime(tm[0])) { setSet(tn, 'summary_time', U.fromMin(U.toMin(tm[0]))); setSet(tn, 'summary', 'on'); }
    else if (/сводк/.test(t) && (on || off)) setSet(tn, 'summary', on ? 'on' : 'off');
    else if (/напомин/.test(t) && (on || off)) setSet(tn, 'reminders', on ? 'on' : 'off');
    else return [{ text: autoStatus(tn) }];
    return [{ text: '✔ Готово.\n\n' + autoStatus(tn) }];
  }

  const HELP = (l) => 'Я бот вашего СТО. Пишите или наговаривайте голосом:\n' +
    '• «на 23 декабря на 9 утра запиши Ford Focus на замену масла, полтора часа, клиент Иван +7…» — запись\n' +
    '• «что у меня завтра?», «записи на пост 2 на неделю» — расписание\n' +
    '• «есть фильтр MANN W 712/75?» — склад и аналоги\n' + (OWNERISH(l.role) ?
    '• «приход: 10 фильтров W 712/75 по 450 от АвтоЛидер» — приход на склад\n• «расход 5000 аренда», «приход 3500 Иванов за ТО» — деньги\n• «кто нам должен», «баланс»\n• «сводка» — сводка на сегодня\n• /auto — настройки сводки и напоминаний\n' : '') +
    'Отвечаю только текстом. /unlink — отвязать этот Telegram.';

  const fail = () => [{ text: 'Не получилось выполнить. Попробуйте ещё раз чуть позже или сформулируйте иначе.' }];
  function moduleFail(e) {
    console.error('[sto-bot] module error:', e && e.stack || e);
    if (e && e.code === 'NO_MODULE') return [{ text: 'Этот раздел СТО ещё не подключён к кабинету. Попробуйте позже.' }];
    return fail();
  }

  // ---------- login ----------
  async function onText(tg, text, from = {}) {
    text = String(text || '').trim();
    if (!text) return [];
    try {
      const g = await getLink(tg, text, from);
      if (g.reply) return g.reply;
      const l = g.link;
      if (/^\/unlink\b/i.test(text)) { st.delLink.run(String(tg)); return [{ text: 'Отвязал. Чтобы войти снова, пришлите код из кабинета СТО.' }]; }
      if (/^\/(start|help|помощь)\b/i.test(text)) return [{ text: (g.fresh ? `Готово, вы вошли как ${who(l)}${l.name ? ' (' + l.name + ')' : ''}.\n\n` : '') + HELP(l) }];
      if (g.fresh && /^\d{4,8}$/.test(text)) return [{ text: `Готово, вы вошли как ${who(l)}${l.name ? ' (' + l.name + ')' : ''}.\n\n` + HELP(l) }];
      if (/^\/auto\b/i.test(text) || /(включи|выключи|отключи|вруби|выруби).*(сводк|напоминан)/i.test(text)) return onAuto(l, text);
      if (/^\/(summary|сводка)\b/i.test(text)) return OWNERISH(l.role) ? [{ text: await summaryText(l.tenant_id) }] : [{ text: 'Сводка доступна владельцу и администратору.' }];
      const dr = st.lastDraft.get(String(tg));
      const draft = dr && Date.now() - dr.created_at < PENDING_TTL ? JSON.parse(dr.payload) : null;
      let ps = []; try { ps = await posts(l); } catch {}
      let o = await parse(text, { role: l.role, posts: ps, draft });
      if (draft && o.intent !== 'book') st.delPK.run(String(tg), 'draft');
      switch (o.intent) {
        case 'book': return await onBook(l, o, tg);
        case 'schedule': return await onSchedule(l, o);
        case 'stock_search': return await onStockSearch(l, o);
        case 'stock_income': return await onIncome(l, o);
        case 'money': return await onMoney(l, o);
        case 'debts': return await onDebts(l);
        case 'balance': return await onBalance(l);
        case 'summary': return OWNERISH(l.role) ? [{ text: await summaryText(l.tenant_id) }] : await onSchedule(l, { dateFrom: U.nowParts().date, dateTo: U.nowParts().date });
        case 'help': return [{ text: HELP(l) }];
        case 'unavailable': return [{ text: 'Сейчас не могу разобрать сообщение. Напишите чуть позже или короче, например: «что у меня завтра».' }];
        default: return [{ text: 'Не понял. Напишите, например: «запиши Ford Focus на замену масла завтра в 10», «что у меня завтра», «есть фильтр W 712/75». /help — что я умею.' }];
      }
    } catch (e) { return moduleFail(e); }
  }

  async function onCallback(tg, data) {
    try {
      const row = st.link.get(String(tg)); if (!row) return [{ text: 'Сначала войдите: пришлите код из кабинета СТО.' }];
      const [act, id, arg] = String(data).split(':');
      const pend = getPending(id, tg);
      if (!pend) return [{ text: 'Это сообщение устарело. Повторите запрос.' }];
      if (act === 'no') { st.delP.run(id); return [{ text: 'Отменено.' }]; }
      if (pend.kind === 'card') {
        const p = pend.data;
        if (act === 'ok') return await confirmBooking(row, pend);
        if (act === 'pp') { return [{ text: 'Выберите пост:', buttons: p.posts.map((x, i) => [{ text: x.name, data: `sp:${id}:${i}` }]).concat([[{ text: '❌ Отмена', data: 'no:' + id }]]) }]; }
        if (act === 'sp') { const ps = p.posts[Number(arg)]; if (!ps) return fail(); const plan = await place(row, p.draft, p.posts, ps); const np = { ...p, postId: plan.postId, alts: plan.alts }; savePending(id, np); return [card(np, id, plan.note)]; }
        if (act === 'al') { const a = p.alts[Number(arg)]; if (!a) return fail(); const np = { ...p, postId: a.postId, alts: [], draft: { ...p.draft, time: a.time } }; savePending(id, np); return [card(np, id, 'Время/пост изменены.')]; }
      }
      if (pend.kind === 'income' && act === 'ok') {
        const r = await apis.parts.addIncome(T(row), pend.data); st.delP.run(id);
        return [{ text: `✅ Оприходовано позиций: ${pend.data.items.length}.` + (pend.data.supplier ? ' Поставщик: ' + pend.data.supplier + '.' : '') }];
      }
      if (pend.kind === 'money' && act === 'ok') {
        await apis.acc.addOperation(T(row), pend.data); st.delP.run(id);
        return [{ text: `✅ Записано: ${pend.data.type === 'income' ? 'приход' : 'расход'} ${U.money(pend.data.amount)}.` }];
      }
      return fail();
    } catch (e) { return moduleFail(e); }
  }

  return { onText, onCallback, summaryText, reminderText, getSet, setSet, st, db };
}

module.exports = { createBrain };
