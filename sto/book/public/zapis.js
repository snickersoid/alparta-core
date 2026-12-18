/* Client online booking: choose service -> date -> free slot -> contacts. Works via link and in the embedded widget (?embed=1).
   Icons - sprite icons.js (window.ICON), illustrations - /sto/book/assets/img/*.webp. Logic and API unchanged. */
(function () {
  'use strict';
  const root = document.getElementById('app'); const slug = root.dataset.slug; const manage = root.dataset.manage || '';
  const Q = new URLSearchParams(location.search); const API = '/sto/api/zapis';
  const IC = window.ICON || (() => '');
  const IMG = '/sto/book/assets/img/';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'], MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const MONN = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  const pd = s => new Date(s + 'T00:00:00Z');
  const fmtDate = s => { const d = pd(s); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ', ' + DOW[d.getUTCDay()]; };
  const money = n => n ? Math.round(n).toLocaleString('ru-RU') + ' ₽' : '';
  const hm = m => m >= 60 ? Math.floor(m / 60) + ' ч' + (m % 60 ? ' ' + m % 60 + ' мин' : '') : m + ' мин';
  const j = async (u, o) => { try { const r = await fetch(u, o); return await r.json(); } catch (e) { return { ok: false, error: 'Нет связи. Проверьте интернет и повторите.' }; } };
  const post = (u, b) => j(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const svcIcon = n => { n = String(n).toLowerCase(); return /масл|то\b|то /.test(n) ? 'drop' : /шин|колес|колёс|развал|резин|балансир/.test(n) ? 'tire' : /диагн|компьют|электр|чек/.test(n) ? 'gauge' : /акб|аккум/.test(n) ? 'battery' : /тормоз|колод|диск/.test(n) ? 'brake' : /конди|климат|фреон/.test(n) ? 'snow' : 'wrench'; };
  let info = null, st = { svc: null, date: null, time: null, days: [], slots: [], me: null, car: {}, name: '', phone: '', comment: '', pre: null };

  function head() {
    const b = info.brand; const logo = b.logo ? `<img class=logo src="${esc(b.logo)}" alt="">` : `<div class=logo>${esc((b.name.replace(/^СТО\s*/i, '')[0] || 'С').toUpperCase())}</div>`;
    return `<div class=zh>${logo}<div class=grow><h1>${esc(b.name)}</h1><div class=a>${b.address ? `<span>${IC('pin', 's')}${esc(b.address)}</span>` : ''}${b.phone ? `<a href="tel:${esc(b.phone.replace(/[^\d+]/g, ''))}">${IC('phone', 's')}${esc(b.phone)}</a>` : ''}</div>${b.demo ? '<span class=demo-b>Демо: запись тестовая</span>' : ''}</div></div>`;
  }
  const plat = () => `<div class=plat><a href="https://alparta.ru/sto/" target=_blank rel=noopener><i><svg viewBox="0 0 24 24"><path d="M5 19L12 5l7 14M8.2 14h7.6"/></svg></i>на платформе <b>ALPARTA</b></a></div>`;
  const wrap = h => `<div class=z>${Q.get('nohead') ? '' : head()}${h}${Q.get('nohead') ? '' : plat()}</div>`;
  const steps = n => `<div class=stp><b class="on"></b><b class="${n > 1 ? 'on' : ''}"></b><b class="${n > 2 ? 'on' : ''}"></b><small>Шаг ${n} из 3</small></div>`;
  const errBox = t => `<div class=err>${IC('alert', 's')}<span>${esc(t)}</span></div>`;

  async function start() {
    const r = await j(`${API}/${slug}/info`); if (!r.ok) { root.innerHTML = `<div class=z>${errBox(r.error || 'Страница недоступна')}</div>`; return; }
    info = r; document.title = (manage ? 'Ваша запись · ' : 'Запись · ') + info.brand.name;
    if (manage) return manageView();
    if (!info.onlineOn) { root.innerHTML = wrap(`<div class="card empty-st"><b>Онлайн-запись отключена</b><p>Позвоните нам${info.brand.phone ? ' по номеру <a href="tel:' + esc(info.brand.phone.replace(/[^\d+]/g, '')) + '"><b style="display:inline">' + esc(info.brand.phone) + '</b></a>' : ''} — подберём время.</p></div>`); return; }
    const me = await j(`${API}/${slug}/me?${Q.get('k') ? 'k=' + encodeURIComponent(Q.get('k')) + '&' : ''}${Q.get('ref') ? 'ref=' + encodeURIComponent(Q.get('ref')) : ''}`);
    if (me.ok && me.client) { st.me = me.client; st.name = me.client.name || ''; st.phone = me.client.phone || ''; const car = me.client.cars.find(c => String(c.id) === Q.get('car')) || me.client.cars[0]; if (car) st.car = { make: car.make, model: car.model, plate: car.plate }; }
    const s = Q.get('s'); if (s && info.services.find(x => String(x.id) === s)) {
      st.svc = info.services.find(x => String(x.id) === s);
      if (Q.get('d') && Q.get('t')) { st.pre = { date: Q.get('d'), time: Q.get('t') }; }
      await loadDays();
      if (!st.pre && Q.get('first')) { const fd0 = st.days.find(d => d.free > 0); if (fd0) { await loadSlots(fd0.date); if (st.slots.length) st.pre = { date: fd0.date, time: st.slots[0].time }; } }
      if (st.pre) { await loadSlots(st.pre.date); const ok = st.slots.some(x => x.time === st.pre.time); if (ok) { st.date = st.pre.date; st.time = st.pre.time; } else st.pre.lost = true; }
    }
    render();
  }

  async function loadDays() { const r = await j(`${API}/${slug}/days?serviceId=${st.svc.id}`); st.days = r.ok ? r.days : []; }
  async function loadSlots(d) { const r = await j(`${API}/${slug}/slots?serviceId=${st.svc.id}&date=${d}`); st.slots = r.ok ? r.slots : []; return r; }

  const daysHtml = (days, sel, big) => {
    let lastM = -1, out = '';
    const parts = days.map(d => { const dt = pd(d.date); const m = dt.getUTCMonth(); const lab = m !== lastM ? `<span class=mon style="flex:none;align-self:center;writing-mode:vertical-rl;transform:rotate(180deg);margin:0 -2px">${MONN[m].slice(0, 3)}</span>` : ''; lastM = m; return lab + `<div class="day${d.free ? '' : ' off'}${sel === d.date ? ' on' : ''}" data-d="${d.date}" role=button tabindex=0><small>${DOW[dt.getUTCDay()]}</small><b>${dt.getUTCDate()}</b><em>${d.dayOff ? 'выходной' : d.free ? (big ? d.free + ' окон' : '&nbsp;') : 'занято'}</em></div>`; });
    return parts.join('');
  };
  const timesHtml = (slots, sel) => {
    if (!slots.length) return `<div class=none>${IC('clock', 's')}На этот день свободных окон нет — выберите другой</div>`;
    const g = [['Утро', 0, 12], ['День', 12, 17], ['Вечер', 17, 24]]; let h = '';
    for (const [n, a, b] of g) { const li = slots.filter(x => { const hh = +String(x.time).split(':')[0]; return hh >= a && hh < b; }); if (li.length) h += `<div class=tg style="grid-column:1/-1">${IC(n === 'Вечер' ? 'moon' : 'sun', 's')}${n}</div>` + li.map(x => `<button class="chip${sel === x.time ? ' on' : ''}" data-t="${x.time}">${x.time}</button>`).join(''); }
    return h;
  };

  function render() {
    let h = '';
    const final = st.svc && st.date && st.time;
    if (st.pre && final && !st.editing) {
      h += steps(3) + `<div class=pre><span class=k>${IC('spark', 's')}Мы подобрали окно для вас</span><b>${esc(fmtDate(st.date))}, ${esc(st.time)}</b><div class=d>${esc(st.svc.name)} · ${hm(st.svc.minutes)}${st.svc.price ? ' · от ' + money(st.svc.price) : ''}</div><div class=row style="margin-top:12px"><button class="btn sm ghost" id=chg>${IC('repeat', 's')}Выбрать другое время</button></div></div>`;
    } else {
      h += steps(!st.svc ? 1 : !final ? 2 : 3);
      if (st.pre && st.pre.lost) h += errBox('Подобранное окно уже занято — выберите другое время ниже.');
      h += `<div class=step><h2><i>1</i> Что нужно сделать</h2><div class=svcs>${info.services.map(s => `<button class="svc${st.svc && st.svc.id === s.id ? ' on' : ''}" data-s="${s.id}"><span class=si>${IC(svcIcon(s.name), 'l')}</span><span class=st><b>${esc(s.name)}</b><span class=sm><span>${IC('clock', 's')}${hm(s.minutes)}</span></span></span>${s.price ? `<span class=pr>от ${money(s.price)}</span>` : ''}<span class=ck>${IC('check')}</span></button>`).join('')}</div></div>`;
      if (st.svc) {
        h += `<div class=step><h2><i>2</i> Когда удобно</h2>${st.days.length ? `<div class=days>${daysHtml(st.days, st.date, true)}</div>` : `<div class=days>${'<span class="sk b" style="width:62px;height:76px;flex:none;border-radius:18px"></span>'.repeat(7)}</div>`}`;
        if (st.date) h += `<div class=times id=times>${timesHtml(st.slots, st.time)}</div>`;
        h += '</div>';
      }
    }
    if (final) {
      h += `<div class=step><h2><i>${st.pre && !st.editing ? '1' : '3'}</i> Ваши данные</h2><div class="card fcard">
      <label class=f style="margin-top:12px">Имя</label><input class=i id=nm value="${esc(st.name)}" autocomplete=name placeholder="Как к вам обращаться">
      <label class=f>Телефон</label><input class=i id=ph value="${esc(st.phone)}" type=tel inputmode=tel autocomplete=tel placeholder="+7 ___ ___-__-__">
      <div class=two><div><label class=f>Марка</label><input class=i id=mk value="${esc(st.car.make || '')}" placeholder="Toyota"></div><div><label class=f>Модель</label><input class=i id=md value="${esc(st.car.model || '')}" placeholder="Camry"></div></div>
      <label class=f>Госномер <span class=muted style="font-weight:500">(необязательно)</span></label><input class=i id=pl value="${esc(st.car.plate || '')}" placeholder="А001АА00">
      <label class=f>Комментарий <span class=muted style="font-weight:500">(необязательно)</span></label><textarea class=i id=cm rows=2 placeholder="Например: стук спереди на кочках">${esc(st.comment)}</textarea>
      <input class=hp id=web tabindex=-1 autocomplete=off>
      <div id=er></div><div class=legal style="text-align:left;margin:12px 0 0">Нажимая «Записаться», вы соглашаетесь, что СТО свяжется с вами по записи. Напоминания можно отключить в любой момент.</div></div></div>
      <div class=cta><button class="btn block" id=go>${IC('calcheck')}Записаться · ${esc(fmtDate(st.date))}, ${esc(st.time)}</button></div>`;
    }
    root.innerHTML = wrap(h); bind();
  }

  function bind() {
    const $ = s => root.querySelector(s);
    const chg = $('#chg'); if (chg) chg.onclick = () => { st.editing = true; render(); };
    root.querySelectorAll('[data-s]').forEach(b => b.onclick = async () => { st.svc = info.services.find(x => String(x.id) === b.dataset.s); st.date = st.time = null; st.slots = []; st.days = []; st.pre = null; render(); await loadDays(); render(); setTimeout(() => { const d = root.querySelector('.days'); if (d) d.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 40); });
    root.querySelectorAll('[data-d]').forEach(b => { const go = async () => { if (b.classList.contains('off')) return; keep(); st.date = b.dataset.d; st.time = null; await loadSlots(st.date); const sl = (root.querySelector('.days') || {}).scrollLeft; render(); const dd = root.querySelector('.days'); if (dd && sl) dd.scrollLeft = sl; setTimeout(() => { const t = $('#times'); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, 30); }; b.onclick = go; b.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }; });
    root.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { keep(); st.time = b.dataset.t; const sl = (root.querySelector('.days') || {}).scrollLeft; render(); const dd = root.querySelector('.days'); if (dd && sl) dd.scrollLeft = sl; setTimeout(() => { const g = $('#nm'); if (g) g.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 30); });
    const go = $('#go'); if (go) go.onclick = submit;
  }
  function keep() { const g = id => (root.querySelector('#' + id) || {}).value; if (root.querySelector('#nm')) { st.name = g('nm'); st.phone = g('ph'); st.car = { make: g('mk'), model: g('md'), plate: g('pl') }; st.comment = g('cm'); } }
  async function submit() {
    keep(); const er = root.querySelector('#er'), go = root.querySelector('#go'); er.innerHTML = ''; go.disabled = true; const gl = go.innerHTML; go.innerHTML = '<span class=spin></span> Записываем…';
    const r = await post(`${API}/${slug}/book`, { serviceId: st.svc.id, date: st.date, time: st.time, name: st.name, phone: st.phone, car: st.car, comment: st.comment, website: (root.querySelector('#web') || {}).value, ref: Q.get('ref'), recId: Q.get('rec') });
    if (!r.ok) {
      go.disabled = false; go.innerHTML = gl;
      if (r.code === 'slot_taken') { await loadSlots(st.date); st.time = null; st.editing = true; render(); root.querySelector('.z').insertAdjacentHTML('afterbegin', errBox(r.error)); return; }
      er.innerHTML = errBox(r.error || 'Не получилось записаться'); er.scrollIntoView({ behavior: 'smooth', block: 'center' }); return;
    }
    const b = r.booking; const ics = 'data:text/calendar;charset=utf8,' + encodeURIComponent(['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'DTSTART:' + b.date.replace(/-/g, '') + 'T' + b.time.replace(':', '') + '00', 'DTEND:' + b.date.replace(/-/g, '') + 'T' + b.end.replace(':', '') + '00', 'SUMMARY:' + info.brand.name + ' — ' + b.service, 'LOCATION:' + (info.brand.address || ''), 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'));
    const ad = info.brand.address;
    root.innerHTML = wrap(`<div class="card done rise"><img class=art src="${IMG}booked.webp" alt="" onerror="this.remove()"><div class=ck>${IC('check')}</div><h2>Вы записаны!</h2>
      <div class=tk><div>${IC('cal')}<p style="margin:0"><b>${esc(fmtDate(b.date))}, ${esc(b.time)}</b><span>${esc(b.service)}</span></p></div>${b.car ? `<div>${IC('car')}<p style="margin:0"><b>${esc(b.car)}</b><span>Автомобиль</span></p></div>` : ''}${ad ? `<div>${IC('pin')}<p style="margin:0"><b>${esc(ad)}</b><span>Адрес СТО</span></p></div>` : ''}</div>
      <p class="small muted" style="margin:0">За день до визита пришлём напоминание. Изменить или отменить запись можно по ссылке.</p>
      <div class=acts><a class=btn href="${esc(r.manage)}">${IC('list', 's')}Моя запись</a><a class="btn sm ghost" download="zapis.ics" href="${ics}">${IC('cal', 's')}В календарь</a>${ad ? `<a class="btn sm ghost" target=_blank rel=noopener href="https://yandex.ru/maps/?text=${encodeURIComponent(ad)}">${IC('pin', 's')}Как добраться</a>` : '<span></span>'}</div></div>`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function manageView() {
    const r = await j(`${API}/b/${manage}`); if (!r.ok) { root.innerHTML = wrap(`<div class="card empty-st"><b>Запись не найдена</b><p>${esc(r.error || 'Проверьте ссылку из сообщения.')}</p></div>`); return; }
    let b = r.booking, mv = false, days = [], slots = [], date = null, ask = false, note = '';
    const draw = () => {
      const cx = b.status === 'cancelled';
      let h = note + `<div class="card bk${cx ? ' cx' : ''} rise"><div class=hd><span>Ваша запись</span><span class="badge ${b.status === 'planned' ? 'ok' : b.status === 'cancelled' ? 'bad' : ''}">${esc(b.statusRu)}</span></div><div class=bd><div class=when>${esc(fmtDate(b.date))}, ${esc(b.time)}</div>
        <div class=tk style="margin-top:14px"><div>${IC('wrench')}<p style="margin:0"><b>${esc(b.service)}</b><span>Услуга</span></p></div>${b.car || b.plate ? `<div>${IC('car')}<p style="margin:0"><b>${esc(b.car || '')}${b.plate ? ' ' + esc(b.plate) : ''}</b><span>Автомобиль</span></p></div>` : ''}${info.brand.address ? `<div>${IC('pin')}<p style="margin:0"><b>${esc(info.brand.address)}</b><span>Адрес СТО</span></p></div>` : ''}</div>`;
      if (b.status === 'planned' && !ask) h += `<div class=acts><button class="btn sm" id=mv>${IC('repeat', 's')}Перенести</button><button class="btn sm danger" id=cn>${IC('x', 's')}Отменить запись</button></div>`;
      if (ask) h += `<div class=err style="display:block;margin-top:14px"><b>Отменить запись?</b><div class=row style="margin-top:10px"><button class="btn sm danger" id=cny>Да, отменить</button><button class="btn sm ghost" id=cnn>Оставить</button></div></div>`;
      if (cx && info.onlineOn) h += `<div class=acts><a class=btn href="/sto/zapis/${esc(slug)}">${IC('plus', 's')}Записаться заново</a></div>`;
      h += '</div></div>';
      if (mv) {
        h += `<div class=step style="margin-top:18px"><h2>Выберите новое время</h2><div class=days>${daysHtml(days, date, false)}</div>${date ? `<div class=times>${timesHtml(slots, null)}</div>` : ''}</div>`;
      }
      h += '<div id=er></div>'; root.innerHTML = wrap(h);
      const $ = s => root.querySelector(s);
      const cn = $('#cn'); if (cn) cn.onclick = () => { ask = true; draw(); };
      const cnn = $('#cnn'); if (cnn) cnn.onclick = () => { ask = false; draw(); };
      const cny = $('#cny'); if (cny) cny.onclick = async () => { cny.disabled = true; const x = await post(`${API}/b/${manage}/cancel`, {}); ask = false; if (x.ok) { b.status = 'cancelled'; b.statusRu = 'Отменена'; mv = false; draw(); } else { draw(); $('#er').innerHTML = errBox(x.error); } };
      const mvb = $('#mv'); if (mvb) mvb.onclick = async () => { mv = true; const dr = await j(API + '/b/' + manage + '/days'); days = dr.ok ? dr.days : []; draw(); setTimeout(() => { const e = root.querySelector('.days'); if (e) e.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 40); };
      root.querySelectorAll('[data-d]').forEach(e => { const go = async () => { date = e.dataset.d; const x = await j(`${API}/b/${manage}/slots?date=${date}`); slots = x.ok ? x.slots : []; draw(); }; e.onclick = go; e.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } }; });
      root.querySelectorAll('[data-t]').forEach(e => e.onclick = async () => { const x = await post(`${API}/b/${manage}/move`, { date, time: e.dataset.t }); if (x.ok) { b = Object.assign(b, { date, time: e.dataset.t }); mv = false; note = `<div class=okbox>${IC('check', 's')}<span>Запись перенесена на ${esc(fmtDate(date))}, ${esc(e.dataset.t)}</span></div>`; draw(); } else $('#er').innerHTML = errBox(x.error); });
    };
    draw();
  }
  start();
})();
