/* Service-station CRM — account UI. Vanilla JS, no build step. */
(function () {
  'use strict';
  const root = document.getElementById('app'); const BASE = root.dataset.base; const API = BASE + '/api/crm';
  const $ = (s, e) => (e || document).querySelector(s); const $$ = (s, e) => Array.from((e || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
  // design-system icons (sprite on the page): <svg class="i"><use href="#i-name"/></svg>
  const IC = { cal: 'calendar', list: 'list', users: 'users', car: 'car', tool: 'wrench', man: 'user', chart: 'chart', plus: 'plus', box: 'box' };
  const ic = (n, c) => '<svg class="i' + (c ? ' ' + c : '') + '"><use href="#i-' + (IC[n] || n) + '"/></svg>';

  // ---------- utilities ----------
  const toMin = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(s || ''); return m ? +m[1] * 60 + +m[2] : null; };
  const toHM = n => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
  const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const dow = s => new Date(s + 'T00:00:00Z').getUTCDay() || 7;
  const monday = s => addDays(s, -(dow(s) - 1));
  const fmtD = s => { const d = new Date(s + 'T00:00:00Z'); return DOW[d.getUTCDay()] + ', ' + d.getUTCDate() + ' ' + MON[d.getUTCMonth()]; };
  const fmtDs = s => { const d = new Date(s + 'T00:00:00Z'); return DOW[d.getUTCDay()] + ' ' + d.getUTCDate(); };
  const fmtDL = s => { const [y, m, d] = s.split('-'); return d + '.' + m + '.' + y; };
  const fmtH = m => { m = Math.round(m || 0); const h = Math.floor(m / 60), r = m % 60; return h ? (r ? h + ' ч ' + r + ' м' : h + ' ч') : (r + ' м'); };
  const fmtHd = m => (Math.round((m || 0) / 6) / 10).toString().replace('.', ',') + ' ч';
  const money = v => (Math.round(v || 0)).toLocaleString('ru-RU') + ' ₽';
  const pct = v => (Math.round((v || 0) * 10) / 10).toString().replace('.', ',') + '%';
  const ldClass = p => p >= 90 ? 'hi' : p >= 65 ? 'mid' : '';
  const isMob = () => window.innerWidth < 760;

  async function api(path, method, body) {
    try {
      const r = await fetch(API + path, { method: method || 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
      const j = await r.json().catch(() => ({ ok: false, error: 'Ошибка ответа сервера (' + r.status + ')' }));
      if (r.status === 401 || r.status === 403 && !j.error) return { ok: false, error: 'Нет доступа. Войдите заново.' };
      return j;
    } catch (e) { return { ok: false, error: 'Нет связи с сервером' }; }
  }
  function toast(t, bad) { if (window.stoToast) window.stoToast(t, bad ? 'err' : 'ok'); else { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 2600); } }
  const toastE = t => toast(t || 'Ошибка', true);

  // ---------- state ----------
  const S = { boot: null, tab: null, date: null, view: 'day', postSel: 'all', filt: { range: 'week', post: '', master: '', status: '', q: '' }, rep: { from: null, to: null }, tmp: {} };
  const isOwner = () => S.boot.role !== 'master';
  const post = id => S.boot.posts.find(p => p.id === id); const master = id => S.boot.masters.find(m => m.id === id);
  const cfg = () => { const s = S.boot.settings; return { st: toMin(s.work_start), en: toMin(s.work_end), step: +s.step || 30, days: s.work_days || [1, 2, 3, 4, 5, 6] }; };
  const activePosts = () => S.boot.posts.filter(p => p.active);

  // ---------- modal windows ----------
  function modal(title, body, foot, opt) {
    closeModal(); const ov = document.createElement('div'); ov.className = 'modal-bg open crm-ov'; ov.id = 'ov';
    ov.innerHTML = '<div class="modal crm-md' + (opt && opt.wide ? ' wide' : '') + '" role="dialog" aria-modal="true"><div class="crm-mh"><h2>' + title + '</h2><button class="iconbtn" data-x aria-label="Закрыть">' + ic('x') + '</button></div><div class="crm-mb">' + body + '</div>' + (foot ? '<div class="acts">' + foot + '</div>' : '') + '</div>';
    ov.addEventListener('mousedown', e => { if (e.target === ov) closeModal(); });
    ov.addEventListener('click', e => { if (e.target.closest('[data-x]')) closeModal(); });
    document.body.appendChild(ov); return ov;
  }
  function closeModal() { const o = $('#ov'); if (o) o.remove(); }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

  // ---------- layout ----------
  function tabsFor() {
    return isOwner() ? [['cal', 'Календарь', 'cal'], ['list', 'Записи', 'list'], ['clients', 'Клиенты', 'users'], ['posts', 'Посты', 'car'], ['services', 'Услуги', 'tool'], ['staff', 'Сотрудники', 'man'], ['report', 'Отчёт по часам', 'chart']]
      : [['my', 'Моё расписание', 'cal'], ['report', 'Мои часы', 'chart']];
  }
  function shell() {
    const b = S.boot; const roleRu = { owner: 'Владелец', admin: 'Администратор', master: 'Сотрудник' }[b.role] || b.role;
    root.innerHTML = '<div class="pagehead"><div><h1>Запись на посты</h1><p>' + esc(b.settings.tenant_name) + '</p></div><span class="bd info crm-who">' + ic('user', 'sm') + esc(roleRu) + (b.master ? ' · ' + esc(b.master.name) : '') + '</span></div>' +
      '<div class="tabs" id="tabs">' + tabsFor().map(t => '<button class="' + (S.tab === t[0] ? 'on' : '') + '" data-tab="' + t[0] + '">' + ic(t[2]) + t[1] + '</button>').join('') + '</div><div id="main"></div>';
  }
  const skel = () => '<div class="sk h"></div><div class="sk b" style="margin-top:14px"></div><div class="sk b" style="margin-top:12px"></div>';
  async function go(tab) {
    S.tab = tab; shell(); const m = $('#main'); m.innerHTML = skel();
    const fn = { cal: rCal, list: rList, clients: rClients, posts: rPosts, services: rServices, staff: rStaff, report: rReport, my: rMy }[tab];
    try { await fn(m); } catch (e) { console.error(e); m.innerHTML = '<div class="err">Ошибка отрисовки: ' + esc(e.message) + '</div>'; }
    const on = $('#tabs .on'); if (on && on.scrollIntoView) on.scrollIntoView({ inline: 'center', block: 'nearest' });
  }
  async function reload() { const r = await api('/bootstrap'); if (r.ok) S.boot = r; }

  // ---------- status card ----------
  const ST_CLS = { planned: 'st-booked', in_work: 'st-in_work', done: 'st-done', issued: 'st-issued', no_show: 'st-noshow', cancelled: 'st-cancelled' };
  const stBadge = (s, ru) => '<span class="bd dot ' + (ST_CLS[s] || 'st-planned') + '">' + esc(ru || S.boot.statuses[s]) + '</span>';
  const carTxt = b => [b.car, b.plate].filter(Boolean).join(' · ');

  // ---------- calendar ----------
  function toolbarDate(withView) {
    return '<div class="crm-bar"><div class="seg"><button data-nav="-1" aria-label="Назад">' + ic('chevl') + '</button><button data-nav="0">Сегодня</button><button data-nav="1" aria-label="Вперёд">' + ic('chevr') + '</button></div>' +
      '<input type="date" id="dpick" value="' + S.date + '" style="width:auto">' +
      (withView ? '<div class="seg"><button data-view="day" class="' + (S.view === 'day' ? 'on' : '') + '">День</button><button data-view="week" class="' + (S.view === 'week' ? 'on' : '') + '">Неделя</button></div>' : '') + '<div class="sp"></div>';
  }
  async function rCal(m) {
    const c = cfg(); if (!S.date) S.date = S.boot.today;
    const week = S.view === 'week'; const from = week ? monday(S.date) : S.date, to = week ? addDays(from, 6) : S.date;
    const r = await api('/bookings?from=' + from + '&to=' + to); const bk = r.bookings || [];
    let h = toolbarDate(true);
    if (week) h += '<select id="psel" style="width:auto"><option value="all">Все посты — загрузка</option>' + activePosts().map(p => '<option value="' + p.id + '"' + (String(S.postSel) === String(p.id) ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select>';
    h += '<button class="btn" data-new>' + ic('plus') + ' Запись</button></div>';
    h += '<h2 style="margin:0 0 12px">' + (week ? fmtD(from) + ' — ' + fmtD(to) : fmtD(S.date) + ', ' + S.date.slice(0, 4)) + '</h2>';
    if (!activePosts().length) { m.innerHTML = h + '<div class="empty"><img src="/sto/design/img/empty-book.webp" alt=""><h3>Постов пока нет</h3><p>Откройте вкладку «Посты» и создайте первый — назовите его как удобно: Пост 1, Подъёмник, Шиномонтаж.</p>' + (isOwner() ? '<button class="btn" data-gotab="posts">' + ic('plus') + ' Создать пост</button>' : '') + '</div>'; return bind(); }
    if (!week) h += calGrid(activePosts().map(p => ({ head: p.name, sub: p.kind, postId: p.id, date: S.date, items: bk.filter(b => b.postId === p.id) })), c);
    else if (S.postSel === 'all') h += heatmap(bk, from, c);
    else { const p = post(+S.postSel); const cols = []; for (let i = 0; i < 7; i++) { const d = addDays(from, i); cols.push({ head: fmtD(d), sub: p.name, postId: p.id, date: d, off: !c.days.includes(dow(d)), items: bk.filter(b => b.postId === p.id && b.date === d) }); } h += calGrid(cols, c); }
    h += '<div class="crm-legend"><span><i style="background:var(--cyan-bg);border:1px solid var(--sky)"></i>Запланирована</span><span><i style="background:var(--info-bg);border:1px solid var(--blue)"></i>В работе</span><span><i style="background:var(--ok-bg);border:1px solid var(--ok)"></i>Готово / выдано</span><span><i style="background:var(--danger-bg);border:1px solid var(--danger)"></i>Не пришёл</span>' + (isOwner() ? '<span>Нажмите на свободное место сетки, чтобы создать запись</span>' : '') + '</div>';
    m.innerHTML = h; bind(); S.tmp.bk = bk;
    const cal = $('.cal'); if (cal && !week && S.date === S.boot.today) { const n = new Date(); const mm = n.getHours() * 60 + n.getMinutes(); const K = isMob() ? 1 : 1.2; cal.scrollTop = Math.max(0, (mm - c.st - 150) * K); }
  }
  function calGrid(cols, c) {
    const K = isMob() ? 1 : 1.2; const H = (c.en - c.st) * K; let t = '<div class="cal"><div class="cal-t"><div class="hd"></div><div style="position:relative;height:' + H + 'px">';
    for (let mm = c.st; mm <= c.en; mm += 60) t += '<div class="tk" style="top:' + (mm - c.st) * K + 'px">' + toHM(mm) + '</div>'; t += '</div></div>';
    const now = new Date(); const nowM = now.getHours() * 60 + now.getMinutes(); const todayS = S.boot.today;
    for (const col of cols) {
      const occ = col.items.filter(b => ['planned', 'in_work', 'done', 'issued'].includes(b.status)); const plan = occ.reduce((a, b) => a + b.durationMin, 0); const p = col.off ? 0 : Math.round(plan * 100 / (c.en - c.st));
      t += '<div class="cal-c"><div class="hd"><b>' + esc(col.head) + '</b><small>' + (col.off ? 'выходной' : 'загрузка ' + p + '% · ' + occ.length + ' зап.') + '</small><div class="ld"><i class="' + ldClass(p) + '" style="width:' + Math.min(100, p) + '%"></i></div></div>';
      t += '<div class="cal-b" data-post="' + col.postId + '" data-date="' + col.date + '" style="height:' + H + 'px">';
      for (let mm = c.st; mm < c.en; mm += 30) t += '<div class="ln' + (mm % 60 ? ' h' : '') + '" style="top:' + (mm - c.st) * K + 'px"></div>';
      if (col.off) t += '<div class="off" style="top:0;height:' + H + 'px"></div>';
      for (const b of col.items) {
        const top = (b.startMin - c.st) * K, hh = Math.max(20, b.durationMin * K - 2); const mine = S.boot.master && b.masterId === S.boot.master.id;
        t += '<div class="bk ' + b.status + (mine ? ' mine' : '') + '" data-bk="' + b.id + '" style="top:' + top + 'px;height:' + hh + 'px"><b>' + b.time + '–' + b.end + ' ' + esc(b.service) + '</b>' +
          (hh > 36 ? '<span>' + esc(carTxt(b) || b.client) + '</span>' : '') + (hh > 52 ? '<span>' + esc(b.client) + (b.master ? ' · ' + esc(b.master.split(' ')[0]) : '') + '</span>' : '') + '</div>';
      }
      if (col.date === todayS && nowM > c.st && nowM < c.en) t += '<div class="nowln" style="top:' + (nowM - c.st) * K + 'px"></div>';
      t += '</div></div>';
    }
    return t + '</div>';
  }
  function heatmap(bk, from, c) {
    const days = []; for (let i = 0; i < 7; i++) days.push(addDays(from, i));
    let t = '<div class="card tw" style="padding:8px"><table class="hm"><tr><th class="l">Пост</th>' + days.map(d => '<th>' + (isMob() ? fmtDs(d) : fmtD(d)) + '</th>').join('') + '<th>Неделя</th></tr>';
    for (const p of activePosts()) {
      t += '<tr><th class="l">' + esc(p.name) + '</th>'; let sum = 0, cap = 0;
      for (const d of days) {
        const off = !c.days.includes(dow(d)); const a = bk.filter(b => b.postId === p.id && b.date === d && ['planned', 'in_work', 'done', 'issued'].includes(b.status)); const pl = a.reduce((x, b) => x + b.durationMin, 0); const pp = off ? 0 : Math.round(pl * 100 / (c.en - c.st));
        if (!off) { sum += pl; cap += c.en - c.st; }
        t += off ? '<td class="off">вых.</td>' : '<td data-godate="' + d + '" style="background:' + heat(pp) + '">' + pp + '%<small>' + a.length + ' зап. · ' + fmtHd(pl) + '</small></td>';
      }
      const wp = cap ? Math.round(sum * 100 / cap) : 0; t += '<td style="background:' + heat(wp) + ';cursor:default"><b>' + wp + '%</b><small>' + fmtHd(sum) + '</small></td></tr>';
    }
    return t + '</table></div><p class="muted small" style="margin-top:10px">Нажмите на ячейку, чтобы открыть этот день. Загрузка = занятое время / рабочие часы поста.</p>';
  }
  function heat(p) { const a = Math.min(1, p / 100); return p <= 0 ? 'var(--surface)' : 'color-mix(in srgb, ' + (p >= 90 ? 'var(--danger)' : p >= 65 ? 'var(--warn)' : 'var(--ok)') + ' ' + Math.round(14 + a * 30) + '%, var(--surface))'; }

  // ---------- bookings list ----------
  function rangeFor(r) {
    const t = S.boot.today; if (r === 'today') return [t, t]; if (r === 'tomorrow') return [addDays(t, 1), addDays(t, 1)];
    if (r === 'week') { const f = monday(t); return [f, addDays(f, 6)]; } if (r === 'next') { const f = addDays(monday(t), 7); return [f, addDays(f, 6)]; }
    if (r === 'month') { return [t.slice(0, 8) + '01', addDays(t.slice(0, 8) + '01', 30)]; } return [t, addDays(t, 30)];
  }
  function itemHtml(b, mine) {
    return '<div class="it ' + b.status + '" data-bk="' + b.id + '"><div class="tm">' + b.time + '<small>' + fmtH(b.durationMin) + '</small></div><div class="it-b"><b>' + esc(b.service) + '</b>' +
      '<div class="meta">' + esc(carTxt(b) || '—') + '</div><div class="meta">' + esc(b.client || '—') + (b.phone ? ' · <a href="tel:' + esc(b.phone) + '" onclick="event.stopPropagation()">' + esc(b.phone) + '</a>' : '') + '</div>' +
      '<div style="margin-top:8px"><span class="chip">' + esc(b.post || '—') + '</span>' + (b.master ? '<span class="chip">' + esc(b.master) + '</span>' : '') + (b.comment ? '<div class="meta">' + esc(b.comment) + '</div>' : '') + '</div></div>' +
      '<div class="rt">' + stBadge(b.status, b.statusRu) + (mine ? quickBtn(b) : '') + '</div></div>';
  }
  function quickBtn(b) { return b.status === 'planned' ? '<button class="btn sm" data-q="in_work" data-id="' + b.id + '">В работу</button>' : b.status === 'in_work' ? '<button class="btn sm ok" data-q="done" data-id="' + b.id + '">Готово</button>' : ''; }
  function groupByDay(list, mine) {
    if (!list.length) return '<div class="empty"><img src="/sto/design/img/empty-requests.webp" alt=""><h3>Записей за этот период нет</h3><p>Попробуйте другой период или сбросьте фильтры.</p></div>';
    let t = '', cur = ''; for (const b of list) { if (b.date !== cur) { cur = b.date; const day = list.filter(x => x.date === cur && !['cancelled', 'no_show'].includes(x.status)); t += '<div class="day-h"><span>' + (cur === S.boot.today ? 'Сегодня · ' : '') + fmtD(cur) + '</span><small>' + day.length + ' зап. · ' + fmtH(day.reduce((a, x) => a + x.durationMin, 0)) + '</small></div>'; } t += itemHtml(b, mine); }
    return t;
  }
  async function rList(m) {
    const f = S.filt; const [from, to] = rangeFor(f.range); const r = await api('/bookings?from=' + from + '&to=' + to + (f.post ? '&postId=' + f.post : '') + (f.master ? '&masterId=' + f.master : '') + (f.status ? '&status=' + f.status : ''));
    let list = r.bookings || []; const q = f.q.toLowerCase(); if (q) list = list.filter(b => (b.client + ' ' + b.phone + ' ' + b.car + ' ' + b.plate + ' ' + b.service).toLowerCase().includes(q));
    const sel = (id, opts, val, ph) => '<select id="' + id + '" style="width:auto"><option value="">' + ph + '</option>' + opts.map(o => '<option value="' + o[0] + '"' + (String(val) === String(o[0]) ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select>';
    m.innerHTML = '<div class="crm-bar"><h2>Записи</h2><div class="sp"></div><button class="btn" data-new>' + ic('plus') + ' Запись</button></div><div class="crm-bar">' +
      sel('f-range', [['today', 'Сегодня'], ['tomorrow', 'Завтра'], ['week', 'Эта неделя'], ['next', 'Следующая неделя'], ['month', 'Месяц'], ['ahead', 'Ближайшие 30 дней']], f.range, 'Период').replace('<option value="">Период</option>', '') +
      sel('f-post', activePosts().map(p => [p.id, p.name]), f.post, 'Все посты') + sel('f-master', S.boot.masters.filter(x => x.active).map(x => [x.id, x.name]), f.master, 'Все сотрудники') +
      sel('f-status', Object.entries(S.boot.statuses), f.status, 'Любой статус') + '<input id="f-q" placeholder="Поиск: клиент, телефон, авто…" value="' + esc(f.q) + '" style="flex:1;min-width:180px"></div>' + groupByDay(list, false);
    bind();
  }
  async function rMy(m) {
    if (!S.boot.master) { m.innerHTML = '<div class="empty"><img src="/sto/design/img/empty-clients.webp" alt=""><h3>Вы пока не привязаны к сотруднику</h3><p>Попросите владельца СТО добавить вас во вкладке «Сотрудники» и связать с вашим входом.</p></div>'; return; }
    const f = S.filt; const [from, to] = rangeFor(f.range === 'tomorrow' || f.range === 'today' || f.range === 'week' || f.range === 'next' ? f.range : 'week');
    const r = await api('/bookings?from=' + from + '&to=' + to); const list = (r.bookings || []).filter(b => b.status !== 'cancelled');
    const seg = [['today', 'Сегодня'], ['tomorrow', 'Завтра'], ['week', 'Неделя'], ['next', 'След. неделя']];
    const today = list.filter(b => b.date === S.boot.today && ['planned', 'in_work'].includes(b.status));
    m.innerHTML = '<div class="crm-bar"><h2>Мои записи</h2><div class="sp"></div></div><div class="crm-bar"><div class="seg">' + seg.map(s => '<button data-range="' + s[0] + '" class="' + (f.range === s[0] ? 'on' : '') + '">' + s[1] + '</button>').join('') + '</div></div>' +
      (f.range === 'today' && today.length ? '<div class="card" style="margin-bottom:12px"><span class="muted small">Ближайшая по вашему посту</span><div><b style="font-size:19px">' + today[0].time + ' · ' + esc(today[0].post) + '</b></div><div>' + esc(today[0].service) + ' — ' + esc(carTxt(today[0])) + '</div></div>' : '') + groupByDay(list, true);
    bind();
  }

  // ---------- booking form ----------
  function bookingForm(pre, editing) {
    const b = Object.assign({ date: S.date || S.boot.today, time: '09:00', durationMin: 60, postId: '', serviceId: '', service: '', masterId: '', client: '', phone: '', make: '', model: '', plate: '', vin: '', comment: '' }, pre || {});
    const svcs = S.boot.services.filter(s => s.active);
    const body = '<div id="ferr"></div><div class="row"><div class="f"><label>Дата</label><input type="date" id="b-date" value="' + b.date + '"></div><div class="f"><label>Время начала</label><input type="time" id="b-time" step="300" value="' + b.time + '"></div></div>' +
      '<div class="f"><label>Услуга (норма времени подставится сама)</label><select id="b-svc"><option value="">— выберите или впишите ниже —</option>' + svcs.map(s => '<option value="' + s.id + '"' + (String(b.serviceId) === String(s.id) ? ' selected' : '') + '>' + esc(s.name) + ' · ' + fmtH(s.norm_min) + ' · ' + money(s.price) + '</option>').join('') + '</select>' +
      '<input id="b-svcn" placeholder="Другая услуга (если нет в справочнике)" value="' + (b.serviceId ? '' : esc(b.service)) + '" style="margin-top:6px"></div>' +
      '<div class="row crm-row3"><div class="f"><label>Длительность, мин</label><input type="number" id="b-dur" min="5" max="720" step="5" value="' + b.durationMin + '"></div>' +
      '<div class="f"><label>Пост</label><select id="b-post"><option value="">Любой свободный</option>' + activePosts().map(p => '<option value="' + p.id + '"' + (String(b.postId) === String(p.id) ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select></div>' +
      '<div class="f"><label>Мастер</label><select id="b-mst"><option value="">—</option>' + S.boot.masters.filter(x => x.active).map(x => '<option value="' + x.id + '"' + (String(b.masterId) === String(x.id) ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select></div></div>' +
      '<div><button class="btn outline sm" type="button" id="b-find">Найти свободные окна</button><div id="b-slots" class="slots"></div></div>' +
      '<h3 style="margin-top:18px">Клиент и автомобиль</h3><div class="row"><div class="f"><label>Телефон</label><input id="b-phone" type="tel" inputmode="tel" placeholder="+7 …" value="' + esc(b.phone) + '"></div><div class="f"><label>Имя клиента</label><input id="b-client" value="' + esc(b.client) + '"></div></div>' +
      '<div class="row"><div class="f"><label>Марка</label><input id="b-make" value="' + esc(b.make) + '" placeholder="Ford"></div><div class="f"><label>Модель</label><input id="b-model" value="' + esc(b.model) + '" placeholder="Focus"></div></div>' +
      '<div class="row"><div class="f"><label>Госномер</label><input id="b-plate" value="' + esc(b.plate) + '" placeholder="А001АА00"></div><div class="f"><label>VIN (необязательно)</label><input id="b-vin" value="' + esc(b.vin) + '"></div></div>' +
      '<div class="f"><label>Комментарий</label><textarea id="b-com" rows="2">' + esc(b.comment) + '</textarea></div>';
    const ov = modal(editing ? 'Запись №' + editing : 'Новая запись', body, '<button class="btn" id="b-save">' + (editing ? 'Сохранить' : 'Записать') + '</button><button class="btn outline" data-x>Отмена</button>');
    let force = false; const g = id => $('#' + id, ov).value;
    $('#b-svc', ov).addEventListener('change', () => { const s = S.boot.services.find(x => String(x.id) === g('b-svc')); if (s) { $('#b-dur', ov).value = s.norm_min; $('#b-svcn', ov).value = ''; } });
    $('#b-find', ov).addEventListener('click', async () => {
      const r = await api('/freeSlots?date=' + g('b-date') + '&durationMin=' + (g('b-dur') || 60) + (g('b-post') ? '&postId=' + g('b-post') : '') + (editing ? '&exceptId=' + editing : ''));
      const box = $('#b-slots', ov); if (!r.ok) { box.innerHTML = '<span class="muted">' + esc(r.error) + '</span>'; return; }
      if (r.dayOff) { box.innerHTML = '<span class="muted">В этот день СТО не работает</span>'; return; }
      if (!r.all.length) { box.innerHTML = '<span class="muted">Свободных окон на ' + fmtH(r.durationMin) + ' в этот день нет</span>'; return; }
      const seen = {}; const list = (g('b-post') ? r.all : r.all.filter(x => !seen[x.time] && (seen[x.time] = 1))).slice(0, 24);
      box.innerHTML = list.map(s => '<span class="slot" data-t="' + s.time + '" data-p="' + s.postId + '">' + s.time + '<small>' + (g('b-post') ? '' : esc(s.post)) + '</small></span>').join('') + '<span class="muted small" style="align-self:center">Показаны ближайшие окна</span>';
    });
    ov.addEventListener('click', e => { const s = e.target.closest('.slot'); if (s) { $('#b-time', ov).value = s.dataset.t; $('#b-post', ov).value = s.dataset.p; if (s.dataset.d) $('#b-date', ov).value = s.dataset.d; $$('.slot', ov).forEach(x => x.classList.remove('on')); s.classList.add('on'); } });
    $('#b-phone', ov).addEventListener('blur', async () => {
      const d = g('b-phone').replace(/\D/g, ''); if (d.length < 10) return; const r = await api('/clients?q=' + d); if (r.ok && r.clients.length === 1) { const c = r.clients[0]; if (!g('b-client')) $('#b-client', ov).value = c.name; toast('Клиент найден: ' + c.name); }
    });
    $('#b-save', ov).addEventListener('click', async () => {
      const svc = g('b-svc'); const data = { date: g('b-date'), time: g('b-time'), durationMin: +g('b-dur'), postId: g('b-post') || null, masterId: g('b-mst') || null, serviceId: svc || null, service: svc ? undefined : g('b-svcn'),
        client: g('b-client'), phone: g('b-phone'), car: { make: g('b-make'), model: g('b-model'), plate: g('b-plate'), vin: g('b-vin') }, comment: g('b-com'), force };
      const btn = $('#b-save', ov); btn.disabled = true;
      const r = editing ? await api('/bookings/' + editing, 'PUT', data) : await api('/bookings', 'POST', data); btn.disabled = false;
      if (r.ok) { closeModal(); toast(editing ? 'Запись обновлена' : 'Запись создана'); go(S.tab); return; }
      let h = '<div class="err" style="margin:10px 0">' + esc(r.error || 'Ошибка');
      if (r.conflicts && r.conflicts.length) h += '<br>Пересекается: ' + r.conflicts.map(c => esc(c.time + '–' + c.end + ' ' + c.service + ' (' + (c.client || '—') + ')')).join('; ');
      h += '</div>';
      if (r.suggestions && r.suggestions.length) h += '<div class="slots">' + r.suggestions.map(s => '<span class="slot" data-t="' + s.time + '" data-p="' + s.postId + '">' + s.time + '<small>' + esc(s.post) + '</small></span>').join('') + '</div>';
      if (r.code === 'master_busy') { h += '<button class="btn outline sm" id="b-force" style="margin-top:6px">Всё равно записать</button>'; }
      const box = $('#ferr', ov); box.innerHTML = h; box.scrollIntoView({ block: 'nearest' }); const fb = $('#b-force', ov); if (fb) fb.onclick = () => { force = true; $('#b-save', ov).click(); };
    });
  }

  // ---------- booking card ----------
  async function openBooking(id) {
    let b = (S.tmp.bk || []).find(x => x.id === id); const r = await api('/bookings?from=2000-01-01&to=2100-01-01'); if (r.ok) b = r.bookings.find(x => x.id === id) || b;
    if (!b) return toastE('Запись не найдена');
    const owner = isOwner(); const nxt = S.boot.next[b.status] || [];
    const allow = owner ? nxt : nxt.filter(s => ['in_work', 'done'].includes(s)) .filter(() => S.boot.master && b.masterId === S.boot.master.id);
    const body = '<div style="margin-bottom:8px">' + stBadge(b.status, b.statusRu) + (b.demo ? '<span class="demo-b">demo</span>' : '') + '</div><dl class="crm-kv"><dt>Когда</dt><dd><b>' + fmtD(b.date) + ', ' + b.time + '–' + b.end + '</b> (' + fmtH(b.durationMin) + ')</dd><dt>Пост</dt><dd>' + esc(b.post || '—') + '</dd><dt>Услуга</dt><dd>' + esc(b.service) + (b.normMin ? ' <span class="muted">· норма ' + fmtH(b.normMin) + '</span>' : '') + '</dd>' +
      '<dt>Авто</dt><dd>' + esc(carTxt(b) || '—') + (b.vin ? '<br><span class="muted small">VIN ' + esc(b.vin) + '</span>' : '') + '</dd><dt>Клиент</dt><dd>' + esc(b.client || '—') + (b.phone ? ' · <a href="tel:' + esc(b.phone) + '">' + esc(b.phone) + '</a>' : '') + '</dd><dt>Мастер</dt><dd>' + esc(b.master || '—') + '</dd>' +
      (b.price ? '<dt>Стоимость</dt><dd>' + money(b.price) + '</dd>' : '') + (b.factMin != null ? '<dt>Факт</dt><dd>' + fmtH(b.factMin) + ' <span class="muted">(план ' + fmtH(b.durationMin) + ')</span></dd>' : '') + (b.comment ? '<dt>Комментарий</dt><dd>' + esc(b.comment) + '</dd>' : '') + (b.reminderAt ? '<dt>Напоминание</dt><dd class="muted">отмечено ' + esc(b.reminderAt.slice(0, 16).replace('T', ' ')) + '</dd>' : '') + '</dl><div id="fact"></div>';
    let foot = allow.map(s => '<button class="btn' + (s === 'in_work' ? '' : s === 'done' ? ' ok' : s === 'no_show' || s === 'cancelled' ? ' outline dng' : ' outline') + '" data-st="' + s + '">' + (s === 'planned' ? 'Вернуть в «Запланирована»' : s === 'in_work' ? 'В работу' : S.boot.statuses[s]) + '</button>').join('');
    if (owner) foot += '<button class="btn outline" data-edit>' + ic('edit') + ' Изменить</button><button class="btn outline" data-rem>' + ic('bell') + ' Напоминание</button><button class="btn outline dng" data-del>' + ic('trash') + ' Удалить</button>';
    const ov = modal('Запись №' + b.id, body, foot);
    ov.addEventListener('click', async e => {
      const stb = e.target.closest('[data-st]');
      if (stb) {
        const st = stb.dataset.st;
        if (st === 'done') { $('#fact', ov).innerHTML = '<div class="card" style="margin-top:10px"><label style="margin-top:0">Фактическое время работы, мин</label><div class="crm-bar" style="margin:0"><input type="number" id="fm" style="width:120px" min="1" value="' + (b.factMin || b.durationMin) + '"><button class="btn ok" id="fm-ok">Готово</button></div></div>'; $('#fm-ok', ov).onclick = () => setStatus(b.id, 'done', +$('#fm', ov).value); return; }
        return setStatus(b.id, st);
      }
      if (e.target.closest('[data-edit]')) { closeModal(); bookingForm({ date: b.date, time: b.time, durationMin: b.durationMin, postId: b.postId, serviceId: b.serviceId || '', service: b.service, masterId: b.masterId || '', client: b.client, phone: b.phone, make: (b.car || '').split(' ')[0] || '', model: (b.car || '').split(' ').slice(1).join(' '), plate: b.plate, vin: b.vin, comment: b.comment }, b.id); }
      if (e.target.closest('[data-rem]')) reminder(b.id);
      if (e.target.closest('[data-del]')) { if (confirm('Удалить запись безвозвратно? Лучше перевести в «Отменена».')) { await api('/bookings/' + b.id, 'DELETE'); closeModal(); toast('Запись удалена'); go(S.tab); } }
    });
  }
  async function setStatus(id, status, factMin) {
    const r = await api('/bookings/' + id + '/status', 'POST', { status, factMin }); if (!r.ok) { toastE(r.error || 'Ошибка'); return; }
    closeModal(); toast('Статус: ' + S.boot.statuses[status]); go(S.tab);
  }
  async function reminder(id) {
    const r = await api('/reminder/' + id); if (!r.ok) return toastE(r.error);
    const ov = modal('Напоминание клиенту', '<p class="muted small">Это заготовка. Система клиенту ничего не отправляет — скопируйте текст и отправьте сами (звонок, мессенджер, SMS).</p><textarea id="rt" rows="5">' + esc(r.text) + '</textarea>',
      '<button class="btn" id="rc">' + ic('copy') + ' Скопировать текст</button>' + (r.phone ? '<a class="btn outline" href="tel:' + esc(r.phone) + '">' + ic('phone') + ' Позвонить</a>' : '') + '<button class="btn outline" id="rm">' + ic('check') + ' Отметить: напомнили</button>');
    $('#rc', ov).onclick = () => { const t = $('#rt', ov); t.select(); try { navigator.clipboard.writeText(t.value); } catch (e) { document.execCommand('copy'); } toast('Скопировано'); };
    $('#rm', ov).onclick = async () => { await api('/reminder/' + id + '/mark', 'POST', {}); closeModal(); toast('Отмечено'); };
  }

  // ---------- clients ----------
  async function rClients(m) {
    const r = await api('/clients' + (S.tmp.cq ? '?q=' + encodeURIComponent(S.tmp.cq) : '')); const cl = r.clients || [];
    m.innerHTML = '<div class="crm-bar"><h2>Клиенты и автомобили</h2><div class="sp"></div><input id="cq" placeholder="Имя, телефон, госномер…" value="' + esc(S.tmp.cq || '') + '" style="max-width:340px"></div>' +
      (cl.length ? '<div class="card tw" style="padding:6px 8px"><table class="t"><tr><th>Клиент</th><th>Телефон</th><th class="hide-m">Автомобили</th><th class="crm-n">Визитов</th><th class="hide-m">Последний</th></tr>' + cl.map(c => '<tr class="cl" data-cl="' + c.id + '"><td><b>' + esc(c.name || 'Без имени') + '</b></td><td>' + esc(c.phone) + '</td><td class="hide-m small">' + esc(c.cars || '') + '</td><td class="crm-n">' + c.visits + '</td><td class="hide-m">' + (c.last_date ? fmtDL(c.last_date) : '') + '</td></tr>').join('') + '</table></div>' : '<div class="empty"><img src="/sto/design/img/empty-clients.webp" alt=""><h3>Клиентов пока нет</h3><p>Клиенты появятся автоматически при создании записей.</p></div>');
    bind(); const q = $('#cq'); if (q && S.tmp.cqf) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  }
  async function openClient(id) {
    const r = await api('/clients/' + id); if (!r.ok) return toastE(r.error);
    const c = r.client, s = r.stats;
    modal(esc(c.name || 'Клиент'), '<dl class="crm-kv"><dt>Телефон</dt><dd>' + (c.phone ? '<a href="tel:' + esc(c.phone) + '">' + esc(c.phone) + '</a>' : '—') + '</dd><dt>Визитов</dt><dd>' + s.done + ' выполнено из ' + s.total + (s.noShow ? ', не пришёл: ' + s.noShow : '') + '</dd><dt>Сумма</dt><dd>' + money(s.sum) + '</dd></dl>' +
      '<h3>Автомобили</h3>' + (r.cars.length ? r.cars.map(a => '<span class="chip">' + esc([a.make, a.model].filter(Boolean).join(' ')) + (a.plate ? ' · ' + esc(a.plate) : '') + (a.vin ? ' · VIN ' + esc(a.vin) : '') + '</span>').join('') : '<p class="muted">—</p>') +
      '<h3 style="margin-top:14px">История визитов</h3>' + (r.visits.length ? '<div class="tw"><table class="t">' + r.visits.map(v => '<tr class="cl" data-bk="' + v.id + '"><td>' + fmtDL(v.date) + '<br><span class="muted small">' + v.time + '</span></td><td>' + esc(v.service) + '<br><span class="muted small">' + esc(carTxt(v)) + '</span></td><td>' + stBadge(v.status, v.statusRu) + '</td><td class="crm-n">' + (v.price ? money(v.price) : '') + '</td></tr>').join('') + '</table></div>' : '<p class="muted">Нет записей</p>'), null, { wide: true });
  }

  // ---------- posts / settings ----------
  async function rPosts(m) {
    const s = S.boot.settings; const dn = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
    m.innerHTML = '<div class="crm-bar"><h2>Посты</h2></div><p class="crm-sub">Назовите посты как у вас принято: «Пост 1», «Подъёмник», «Шиномонтаж», «Токарный», «Реставрация реек».</p>' +
      '<div class="grid" id="postlist">' + S.boot.posts.map(p => '<div class="card' + (p.active ? '' : ' crm-card-off') + '"><div class="f"><label>Название</label><input data-pn="' + p.id + '" value="' + esc(p.name) + '"></div><div class="f"><label>Что делают (необязательно)</label><input data-pk="' + p.id + '" value="' + esc(p.kind) + '"></div><div class="crm-bar" style="margin:0"><button class="btn sm" data-psave="' + p.id + '">Сохранить</button><button class="btn outline sm" data-ptoggle="' + p.id + '">' + (p.active ? 'Убрать из сетки' : 'Вернуть') + '</button>' + (p.demo ? '<span class="demo-b">demo</span>' : '') + '</div></div>').join('') +
      '<div class="card crm-new"><h3>Новый пост</h3><div class="f"><label>Название</label><input id="np-n" placeholder="Например: Подъёмник 2"></div><div class="f"><label>Что делают</label><input id="np-k" placeholder="Развал-схождение"></div><button class="btn" id="np-add">' + ic('plus') + ' Добавить пост</button></div></div>' +
      '<h2 style="margin:26px 0 12px">График и настройки СТО</h2><div class="card"><div class="row"><div class="f"><label>Название СТО (для сообщений)</label><input id="s-name" value="' + esc(s.tenant_name) + '"></div><div class="f"><label>Шаг сетки окон</label><select id="s-step">' + [15, 30, 60].map(x => '<option' + (+s.step === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div></div>' +
      '<div class="row"><div class="f"><label>Открытие</label><input type="time" id="s-st" value="' + s.work_start + '"></div><div class="f"><label>Закрытие</label><input type="time" id="s-en" value="' + s.work_end + '"></div></div>' +
      '<div class="f"><label>Рабочие дни</label><div class="seg" id="s-days" style="flex-wrap:wrap">' + dn.map((d, i) => '<button type="button" data-d="' + (i + 1) + '" class="' + (s.work_days.includes(i + 1) ? 'on' : '') + '">' + d + '</button>').join('') + '</div></div>' +
      '<div class="f"><label>Шаблон напоминания ({client} {date} {time} {sto} {service} {car} {post})</label><textarea id="s-rem" rows="3">' + esc(s.reminder_template) + '</textarea></div><button class="btn" id="s-save">Сохранить настройки</button></div>';
    bind();
  }

  // ---------- services ----------
  async function rServices(m) {
    const sv = S.boot.services; const row = s => '<tr data-sid="' + (s ? s.id : '') + '"><td><input class="sn" value="' + esc(s ? s.name : '') + '" placeholder="Название услуги"></td><td style="width:120px"><input class="sm_" type="number" min="5" step="5" value="' + (s ? s.norm_min : '') + '" placeholder="мин"></td><td style="width:130px"><input class="sp_" type="number" min="0" step="50" value="' + (s ? s.price : '') + '" placeholder="₽"></td><td class="crm-n" style="width:170px"><button class="btn sm" data-ssave>' + (s ? 'Сохранить' : 'Добавить') + '</button>' + (s ? ' <button class="btn outline sm" data-stog="' + s.id + '">' + (s.active ? 'Скрыть' : 'Вернуть') + '</button>' : '') + '</td></tr>';
    m.innerHTML = '<div class="crm-bar"><h2>Услуги, нормы времени и цены</h2></div><p class="crm-sub">Норма времени подставляется в запись автоматически и идёт в расчёт норма-часов. 60 мин = 1 час, 90 = 1,5 часа.</p><div class="card tw crm-inp" style="padding:6px 8px"><table class="t"><tr><th>Услуга</th><th>Норма, мин</th><th>Цена, ₽</th><th></th></tr>' + sv.map(row).join('') + row(null) + '</table></div>';
    bind();
  }

  // ---------- staff ----------
  async function rStaff(m) {
    const t = S.boot.today; const from = monday(t); const r = await api('/bookings?from=' + from + '&to=' + addDays(from, 6)); const bk = r.bookings || []; const c = cfg();
    m.innerHTML = '<div class="crm-bar"><h2>Сотрудники</h2></div><p class="crm-sub">Сотрудник заходит в кабинет с телефона и видит только свои записи и свой пост. Привяжите вход (ID пользователя из кабинета СТО) в карточке.</p><div class="grid">' +
      S.boot.masters.map(x => {
        const mine = bk.filter(b => b.masterId === x.id && ['planned', 'in_work', 'done', 'issued'].includes(b.status)); const td = mine.filter(b => b.date === t); const wk = mine.reduce((a, b) => a + b.durationMin, 0); const cap = (c.en - c.st) * c.days.length; const p = Math.round(wk * 100 / cap);
        return '<div class="card' + (x.active ? '' : ' crm-card-off') + '"><div class="crm-bar" style="margin-bottom:6px"><b style="font-size:16px">' + esc(x.name) + '</b><div class="sp"></div>' + (x.demo ? '<span class="demo-b">demo</span>' : '') + '</div><div class="muted small">' + esc(x.speciality || '—') + (x.phone ? ' · ' + esc(x.phone) : '') + (x.user_id ? ' · вход №' + x.user_id : ' · вход не привязан') + '</div>' +
          '<div style="margin:10px 0">Сегодня: <b>' + td.length + ' зап.</b> · ' + fmtH(td.reduce((a, b) => a + b.durationMin, 0)) + '<br>Неделя: <b>' + fmtHd(wk) + '</b> из ' + fmtHd(cap) + ' (' + p + '%)<div class="ld"><i class="' + ldClass(p) + '" style="width:' + Math.min(100, p) + '%"></i></div></div><div class="crm-bar" style="margin:0"><button class="btn outline sm" data-mview="' + x.id + '">Расписание</button><button class="btn outline sm" data-medit="' + x.id + '">Изменить</button></div></div>';
      }).join('') + '<div class="card crm-new crm-add"><button class="btn" data-medit="0">' + ic('plus') + ' Добавить сотрудника</button></div></div>';
    bind();
  }
  function masterForm(id) {
    const x = id ? master(id) : { name: '', speciality: '', phone: '', user_id: '', active: 1 };
    const ov = modal(id ? 'Сотрудник' : 'Новый сотрудник', '<div id="ferr"></div><div class="f"><label>Имя</label><input id="m-n" value="' + esc(x.name) + '"></div><div class="row"><div class="f"><label>Специализация</label><input id="m-s" value="' + esc(x.speciality) + '" placeholder="Моторист, токарь…"></div><div class="f"><label>Телефон</label><input id="m-p" value="' + esc(x.phone) + '"></div></div><div class="f"><label>ID пользователя кабинета СТО (для входа с телефона)</label><input id="m-u" type="number" value="' + esc(x.user_id || '') + '"></div>' + (id ? '<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="m-a"' + (x.active ? ' checked' : '') + '> Работает</label>' : ''), '<button class="btn" id="m-ok">Сохранить</button><button class="btn outline" data-x>Отмена</button>');
    $('#m-ok', ov).onclick = async () => { const r = await api('/masters', 'POST', { id: id || undefined, name: $('#m-n', ov).value, speciality: $('#m-s', ov).value, phone: $('#m-p', ov).value, user_id: +$('#m-u', ov).value || null, active: id ? $('#m-a', ov).checked : undefined }); if (!r.ok) { $('#ferr', ov).innerHTML = '<div class="err">' + esc(r.error) + '</div>'; return; } await reload(); closeModal(); go('staff'); };
  }
  async function masterSchedule(id) {
    const t = S.boot.today; const r = await api('/bookings?from=' + t + '&to=' + addDays(t, 6) + '&masterId=' + id); const list = (r.bookings || []).filter(b => b.status !== 'cancelled');
    modal('Расписание: ' + esc(master(id).name), '<p class="muted small">Так видит свою неделю сотрудник на телефоне</p>' + groupByDay(list, false), null, { wide: true });
  }

  // ---------- report ----------
  async function rReport(m) {
    const t = S.boot.today; if (!S.rep.from) { S.rep.from = monday(t); S.rep.to = addDays(monday(t), 6); }
    const r = await api('/report?from=' + S.rep.from + '&to=' + S.rep.to); if (!r.ok) { m.innerHTML = '<div class="err">' + esc(r.error) + '</div>'; return; }
    const kpi = (icn, lbl, val, sub, cls) => '<div class="kpi"><div class="kh"><span class="ico-box ' + cls + '">' + ic(icn) + '</span>' + lbl + '</div><div class="kv">' + val + '</div><div class="ks">' + sub + '</div></div>';
    const T = r.totals; const bar = (v, cls) => '<div class="pb"><i class="' + (cls || '') + '" style="width:' + Math.min(100, v) + '%"></i></div>';
    const tbl = (rows, key) => '<div class="card tw" style="padding:6px 8px"><table class="t"><tr><th>' + (key === 'm' ? 'Сотрудник' : 'Пост') + '</th><th class="crm-n">Записей</th><th class="crm-n">План, ч</th><th class="crm-n">Норма, ч</th><th class="crm-n">Факт, ч</th><th style="min-width:130px">Загрузка</th></tr>' +
      rows.map(x => '<tr><td><b>' + esc(x.name) + '</b>' + (x.speciality ? '<br><span class="muted small">' + esc(x.speciality) + '</span>' : '') + '</td><td class="crm-n">' + x.count + '</td><td class="crm-n">' + fmtHd(x.planMin) + '</td><td class="crm-n">' + fmtHd(x.normMin) + '</td><td class="crm-n">' + (x.factCount ? fmtHd(x.factMin) + '<br><span class="muted small">план этих работ ' + fmtHd(x.factPlanMin) + '</span>' : '—') + '</td><td>' + (x.capacityMin ? pct(x.loadPct) + bar(x.loadPct) : '') + '</td></tr>').join('') + '</table></div>';
    const maxd = Math.max(1, ...(r.byDay || []).map(d => d.planMin));
    m.innerHTML = '<div class="crm-bar"><h2>' + (r.mine ? 'Мои человеко-часы' : 'Отчёт по человеко-часам') + '</h2><div class="sp"></div></div><div class="crm-bar"><div class="seg"><button data-rp="today">День</button><button data-rp="week">Неделя</button><button data-rp="month">Месяц</button></div><input type="date" id="rp-f" value="' + r.from + '" style="width:auto"><span class="muted">—</span><input type="date" id="rp-t" value="' + r.to + '" style="width:auto"></div>' +
      '<div class="kpis">' + kpi('list', 'записей за период', T.count, 'раб. дней: ' + r.workDays, '') + kpi('clock', 'план (записано)', fmtHd(T.planMin), 'норма: ' + fmtHd(T.normMin), 'cyan') + kpi('checkc', 'факт (выполнено)', T.factCount ? fmtHd(T.factMin) : '—', 'по ' + T.factCount + ' работам, их план ' + fmtHd(T.factPlanMin), 'ok') + (r.mine ? '' : kpi('gauge', 'загрузка постов', pct(T.loadPct), 'выручка по выполненным: ' + money(T.revenue), 'violet')) + '</div>' +
      '<div class="card" style="margin-bottom:16px"><div class="crm-stline"><b>Статусы</b>' + Object.entries(r.statuses).map(([k, v]) => '<span>' + stBadge(k) + v + '</span>').join('') + '</div></div>' +
      '<h3 style="margin-top:6px">По сотрудникам</h3>' + tbl(r.byMaster, 'm') + (r.byPost.length ? '<h3 style="margin-top:20px">По постам</h3>' + tbl(r.byPost, 'p') : '') +
      (r.byDay.length && r.byDay.length <= 31 ? '<h3 style="margin-top:20px">По дням (загрузка всех постов)</h3><div class="card"><div class="dchart">' + r.byDay.map(d => '<div><em>' + (d.workDay ? Math.round(d.loadPct) + '%' : '') + '</em><i style="height:' + Math.max(2, d.planMin * 100 / maxd * 0.85) + '%;' + (d.workDay ? '' : 'opacity:.25') + '"></i><small>' + d.date.slice(8) + '.' + d.date.slice(5, 7) + '</small></div>').join('') + '</div></div>' : '') +
      '<p class="muted small" style="margin-top:14px">План — длительность записей (без отменённых и неявок). Норма — нормативное время услуг из справочника. Факт — реальное время, введённое мастером при завершении работы. Загрузка поста = план / рабочие часы поста за период.</p>';
    bind();
  }

  // ---------- event binding ----------
  function bind() {
    const m = $('#main'); if (!m) return;
    $$('[data-nav]', m).forEach(b => b.onclick = () => { const n = +b.dataset.nav; const step = S.view === 'week' ? 7 : 1; S.date = n === 0 ? S.boot.today : addDays(S.date, n * step); go(S.tab); });
    const dp = $('#dpick', m); if (dp) dp.onchange = () => { if (dp.value) { S.date = dp.value; go(S.tab); } };
    $$('[data-view]', m).forEach(b => b.onclick = () => { S.view = b.dataset.view; go('cal'); });
    const ps = $('#psel', m); if (ps) ps.onchange = () => { S.postSel = ps.value; go('cal'); };
    $$('[data-new]', m).forEach(b => b.onclick = () => bookingForm({}));
    $$('[data-gotab]', m).forEach(b => b.onclick = () => go(b.dataset.gotab));
    $$('[data-godate]', m).forEach(b => b.onclick = () => { S.date = b.dataset.godate; S.view = 'day'; go('cal'); });
    $$('.cal-b', m).forEach(col => col.addEventListener('click', e => {
      if (e.target.closest('.bk') || !isOwner()) return; const c = cfg(); const K = isMob() ? 1 : 1.2; const y = e.clientY - col.getBoundingClientRect().top; let mm = c.st + Math.floor(y / K / c.step) * c.step; mm = Math.max(c.st, Math.min(c.en - c.step, mm));
      bookingForm({ date: col.dataset.date, time: toHM(mm), postId: col.dataset.post, durationMin: 60 });
    }));
    $$('[data-bk]', m).forEach(b => b.addEventListener('click', e => { if (e.target.closest('[data-q]') || e.target.closest('a')) return; openBooking(+b.dataset.bk); }));
    $$('[data-q]', m).forEach(b => b.onclick = e => { e.stopPropagation(); const id = +b.dataset.id; if (b.dataset.q === 'done') openBooking(id).then(() => { const x = $('[data-st="done"]'); if (x) x.click(); }); else setStatus(id, b.dataset.q); });
    $$('[data-range]', m).forEach(b => b.onclick = () => { S.filt.range = b.dataset.range; go(S.tab); });
    for (const [id, key] of [['f-range', 'range'], ['f-post', 'post'], ['f-master', 'master'], ['f-status', 'status']]) { const e = $('#' + id, m); if (e) e.onchange = () => { S.filt[key] = e.value; go('list'); }; }
    const fq = $('#f-q', m); if (fq) fq.oninput = () => { clearTimeout(S.tmp.tq); S.tmp.tq = setTimeout(() => { S.filt.q = fq.value; go('list').then(() => { const q = $('#f-q'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }); }, 350); };
    const cq = $('#cq', m); if (cq) cq.oninput = () => { clearTimeout(S.tmp.tq); S.tmp.tq = setTimeout(() => { S.tmp.cq = cq.value; S.tmp.cqf = 1; go('clients'); }, 350); };
    $$('[data-cl]', m).forEach(b => b.onclick = () => openClient(+b.dataset.cl));
    // posts
    $$('[data-psave]', m).forEach(b => b.onclick = async () => { const id = +b.dataset.psave; const r = await api('/posts', 'POST', { id, name: $('[data-pn="' + id + '"]').value, kind: $('[data-pk="' + id + '"]').value }); if (!r.ok) return toastE(r.error); await reload(); toast('Сохранено'); go('posts'); });
    $$('[data-ptoggle]', m).forEach(b => b.onclick = async () => { const p = post(+b.dataset.ptoggle); const r = await api('/posts', 'POST', { id: p.id, name: p.name, kind: p.kind, active: !p.active }); if (!r.ok) return toastE(r.error); await reload(); go('posts'); });
    const na = $('#np-add', m); if (na) na.onclick = async () => { const r = await api('/posts', 'POST', { name: $('#np-n').value, kind: $('#np-k').value }); if (!r.ok) return toastE(r.error); await reload(); toast('Пост добавлен'); go('posts'); };
    $$('#s-days button', m).forEach(b => b.onclick = () => b.classList.toggle('on'));
    const ss = $('#s-save', m); if (ss) ss.onclick = async () => { const days = $$('#s-days button.on').map(b => b.dataset.d); const r = await api('/settings', 'POST', { tenant_name: $('#s-name').value, step: $('#s-step').value, work_start: $('#s-st').value, work_end: $('#s-en').value, work_days: days, reminder_template: $('#s-rem').value }); if (!r.ok) return toastE(r.error); await reload(); toast('Настройки сохранены'); go('posts'); };
    // services
    $$('[data-ssave]', m).forEach(b => b.onclick = async () => { const tr = b.closest('tr'); const r = await api('/services', 'POST', { id: tr.dataset.sid || undefined, name: $('.sn', tr).value, norm_min: +$('.sm_', tr).value, price: +$('.sp_', tr).value }); if (!r.ok) return toastE(r.error); await reload(); toast('Сохранено'); go('services'); });
    $$('[data-stog]', m).forEach(b => b.onclick = async () => { const s = S.boot.services.find(x => x.id === +b.dataset.stog); await api('/services', 'POST', { id: s.id, name: s.name, norm_min: s.norm_min, price: s.price, active: !s.active }); await reload(); go('services'); });
    // staff
    $$('[data-medit]', m).forEach(b => b.onclick = () => masterForm(+b.dataset.medit));
    $$('[data-mview]', m).forEach(b => b.onclick = () => masterSchedule(+b.dataset.mview));
    // report
    $$('[data-rp]', m).forEach(b => b.onclick = () => { const t = S.boot.today; const k = b.dataset.rp; if (k === 'today') { S.rep.from = S.rep.to = t; } else if (k === 'week') { S.rep.from = monday(t); S.rep.to = addDays(monday(t), 6); } else { S.rep.from = t.slice(0, 8) + '01'; const d = new Date(t.slice(0, 8) + '01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); S.rep.to = d.toISOString().slice(0, 10); } go('report'); });
    const rf = $('#rp-f', m), rt = $('#rp-t', m); if (rf) rf.onchange = rt.onchange = () => { if (rf.value && rt.value) { S.rep.from = rf.value; S.rep.to = rt.value; go('report'); } };
  }
  document.addEventListener('click', e => {
    const t = e.target.closest('#tabs [data-tab]'); if (t) { go(t.dataset.tab); return; }
    if (e.target.closest('#ov [data-bk]')) { const id = +e.target.closest('[data-bk]').dataset.bk; openBooking(id); }
  });

  (async function start() {
    const r = await api('/bootstrap'); if (!r.ok) { root.innerHTML = '<div class="empty"><img src="/sto/design/img/empty-search.webp" alt=""><h3>Не удалось загрузить</h3><p>' + esc(r.error || 'Нет связи с сервером') + '</p><button class="btn outline" onclick="location.reload()">' + ic('refresh') + ' Обновить</button></div>'; return; }
    S.boot = r; S.date = r.today; S.tab = r.role === 'master' ? 'my' : 'cal'; if (r.role === 'master') S.filt.range = 'today'; go(S.tab);
  })();
})();
