/* Shop client service book: PWA / Telegram Mini App. Login via the link from the shop message (?k=...) or by phone with a code.
   Icons - sprite icons.js (window.ICON), illustrations - /sto/book/assets/img/*.webp. Logic and API unchanged. */
(function () {
  'use strict';
  const root = document.getElementById('app'); const slug = root.dataset.slug; const API = '/sto/api/kn/' + slug;
  const IC = window.ICON || (() => '');
  const IMG = '/sto/book/assets/img/';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'], DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  const MONS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const fd = s => { if (!s) return ''; const d = new Date(s + 'T00:00:00Z'); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + (d.getUTCFullYear() !== new Date().getFullYear() ? ' ' + d.getUTCFullYear() : ''); };
  const fdw = s => { const d = new Date(s + 'T00:00:00Z'); return DOW[d.getUTCDay()] + ', ' + d.getUTCDate() + ' ' + MON[d.getUTCMonth()]; };
  const money = n => Math.round(n || 0).toLocaleString('ru-RU') + ' ₽';
  const km = n => n ? Math.round(n).toLocaleString('ru-RU') + ' км' : '';
  const j = async (u, o) => { try { const r = await fetch(u, o); return await r.json(); } catch (e) { return { ok: false, error: 'Нет связи' }; } };
  const post = (u, b) => j(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) });
  const svcIcon = n => { n = String(n || '').toLowerCase(); return /масл|то\b|то /.test(n) ? 'drop' : /шин|колес|колёс|развал|резин|балансир|сезон/.test(n) ? 'tire' : /диагн|компьют|электр/.test(n) ? 'gauge' : /акб|аккум/.test(n) ? 'battery' : /тормоз|колод|диск/.test(n) ? 'brake' : /конди|климат|фреон/.test(n) ? 'snow' : 'wrench'; };
  const toast = t => { let e = document.getElementById('toast'); if (!e) { e = document.createElement('div'); e.id = 'toast'; e.className = 'toast'; document.body.appendChild(e); } e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), 3200); };
  let S = null, tab = (location.hash || '#home').slice(1) || 'home', carId = null;
  try { const tg = window.Telegram && window.Telegram.WebApp; if (tg && tg.initData !== undefined) { tg.ready(); tg.expand(); } } catch (e) { }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register(`/sto/kn/${slug}/sw.js`, { scope: `/sto/kn/${slug}/` }).catch(() => { });

  const skCard = '<div class=skc><span class="sk h"></span><span class="sk t"></span><span class="sk t" style="width:80%"></span></div>';
  const skList = n => skCard.repeat(n || 3);
  const emptySt = (img, ic, title, text, extra) => `<div class="card empty-st rise"><div class=art><img src="${IMG}${img}.webp" alt="" onerror="this.parentNode.classList.add('noimg');this.remove()">${IC(ic)}</div><b>${esc(title)}</b><p>${esc(text)}</p>${extra || ''}</div>`;

  async function load() { const r = await j(API + '/me'); if (!r.ok) { root.innerHTML = `<div class=login style="margin-top:20px"><div class=err>${IC('alert', 's')}<span>${esc(r.error || 'Ошибка')}</span></div></div>`; return; } S = r; document.title = S.brand.name + ' · сервисная книжка'; draw(); }
  const logo = () => S.brand.logo ? `<img class=logo src="${esc(S.brand.logo)}" alt="">` : `<div class=logo>${esc((S.brand.name.replace(/^СТО\s*/i, '')[0] || 'С').toUpperCase())}</div>`;
  const callBtn = () => S.brand.phone ? `<a class=call href="tel:${esc(S.brand.phone.replace(/[^\d+]/g, ''))}" aria-label="Позвонить в СТО">${IC('phone')}</a>` : '';
  const top = (hi, sub, small) => `<div class="k-top${small ? ' sm' : ''}"><div class=r>${logo()}<div><h1>${esc(S.brand.name)}</h1><div class=s>Сервисная книжка${S.brand.demo ? ' · демо' : ''}</div></div>${callBtn()}</div>${hi ? `<div class=hi>${hi}</div><div class=hs>${sub || ''}</div>` : ''}</div>`;
  const plat = () => `<div class=plat><a href="https://alparta.ru/sto/" target=_blank rel=noopener><i><svg viewBox="0 0 24 24"><path d="M5 19L12 5l7 14M8.2 14h7.6"/></svg></i>на платформе <b>ALPARTA</b></a></div>`;

  function draw() {
    if (!S.auth) return loginView();
    const pend = S.extras.filter(e => e.status === 'pending');
    const nav = [['home', 'Главная', 'home'], ['cars', 'Авто', 'car'], ['book', 'Запись', 'calcheck'], ['chat', 'Чат', 'chat'], ['docs', 'Документы', 'doc']];
    const badge = k => k === 'chat' && S.unread ? `<i>${S.unread}</i>` : k === 'home' && pend.length ? `<i>${pend.length}</i>` : '';
    const view = { home: homeView, cars: carsView, car: carView, book: bookView, chat: chatView, docs: docsView }[tab] || homeView;
    root.innerHTML = view() + `<nav class=k-nav aria-label="Разделы">${nav.map(n => `<a href="#${n[0]}" class="${(tab === n[0] || (tab === 'car' && n[0] === 'cars')) ? 'on' : ''}"${tab === n[0] ? ' aria-current=page' : ''}>${IC(n[2])}${n[1]}${badge(n[0])}</a>`).join('')}</nav>`;
    if (tab === 'chat') chatBind(); bindCommon(); window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h.startsWith('car/')) { tab = 'car'; carId = +h.slice(4); } else tab = h.split('?')[0] || 'home'; if (S) draw(); });
  if (tab.startsWith('car/')) { carId = +tab.slice(4); tab = 'car'; }

  // ---------- login ----------
  function loginView() {
    root.innerHTML = top('', '', true) + `<div class=login><div class="card rise"><img class=art src="${IMG}login.webp" alt="" onerror="this.remove()"><h2>Войдите в книжку</h2><p class=lead>Ваши машины, история работ, документы и запись — в одном месте.</p>
      <div id=st1><label class=f>Телефон, который вы оставляли в СТО</label><input class=i id=ph type=tel inputmode=tel autocomplete=tel placeholder="+7 978 …"><button class="btn block" id=sc style="margin-top:14px">Получить код${IC('chevr', 's')}</button></div>
      <div id=st2 class=hide><label class=f>Код из сообщения</label><input class="i code" id=cd inputmode=numeric autocomplete=one-time-code maxlength=6 placeholder="••••••"><button class="btn block" id=vc style="margin-top:14px">Войти</button></div><div id=er></div><div id=nt class="small muted" style="margin-top:10px"></div></div>
      <div class=hint>${IC('key', 's')}<span>Проще всего — открыть ссылку из сообщения от СТО: вход произойдёт сам.</span></div>${plat()}</div>`;
    const $ = s => root.querySelector(s);
    const bad = t => { $('#er').innerHTML = `<div class=err>${IC('alert', 's')}<span>${esc(t)}</span></div>`; };
    $('#sc').onclick = async () => { $('#er').innerHTML = ''; const b = $('#sc'); b.disabled = true; const r = await post(API + '/login/code', { phone: $('#ph').value }); b.disabled = false; if (!r.ok) { bad(r.error); return; } $('#st1').classList.add('hide'); $('#st2').classList.remove('hide'); $('#nt').innerHTML = esc(r.note || '') + (r.demoCode ? `<div class=okbox style="margin-top:8px">${IC('key', 's')}<span>Демо-код: <b style="font-size:22px;letter-spacing:3px">${esc(r.demoCode)}</b></span></div>` : ''); $('#cd').focus(); };
    $('#vc').onclick = async () => { $('#er').innerHTML = ''; const r = await post(API + '/login/verify', { phone: $('#ph').value, code: $('#cd').value }); if (!r.ok) { bad(r.error); return; } await load(); };
    $('#cd').onkeydown = e => { if (e.key === 'Enter') $('#vc').click(); }; $('#ph').onkeydown = e => { if (e.key === 'Enter') $('#sc').click(); };
  }

  // ---------- home ----------
  const lvText = i => i.level === 'overdue' ? 'Пора' : i.level === 'soon' ? 'Скоро' : 'В норме';
  const lvIcon = i => i.level === 'ok' ? 'check' : i.level === 'overdue' ? 'alert' : 'clock';
  function dueText(i) {
    const p = []; if (i.dueDate) p.push(i.daysLeft < 0 ? `срок был ${fd(i.dueDate)}` : `до ${fd(i.dueDate)}`); if (i.kmLeft != null && i.dueKm) p.push(i.kmLeft < 0 ? `пробег превышен на ~${Math.abs(Math.round(i.kmLeft / 100) * 100).toLocaleString('ru-RU')} км` : `ещё ~${(Math.round(i.kmLeft / 100) * 100).toLocaleString('ru-RU')} км`); return p.join(' · ');
  }
  function bookLink(c, it) { const q = new URLSearchParams(); if (it && it.serviceId) q.set('s', it.serviceId); q.set('car', c.id); q.set('first', 1); if (it && it.type === 'rec') q.set('rec', it.recId); return `#book?${q}`; }
  function homeView() {
    const name = (S.client.name || '').split(' ').filter(Boolean); const first = name.length > 1 ? name[name.length - 1].match(/(ов|ев|ин|ова|ева|ина|ский|ская|ко|юк)$/i) ? name[0] : (name[0].match(/(ов|ев|ин|ова|ева|ина|ский|ская|ко|юк)$/i) ? name[1] : name[0]) : (name[0] || '');
    const pend = S.extras.filter(e => e.status === 'pending');
    let h = top(`Здравствуйте${first ? ', ' + esc(first) : ''}!`, 'Всё про ваши машины и визиты в СТО') + '<div class=k-wrap>';
    h += `<div class=tiles><a class=tile href="#book"><span class=i>${IC('calcheck', 'l')}</span>Записаться</a><a class=tile href="#chat"><span class=i>${IC('chat', 'l')}</span>Чат${S.unread ? `<i class=n>${S.unread}</i>` : ''}</a><a class=tile href="#docs"><span class=i>${IC('doc', 'l')}</span>Документы</a>${S.brand.phone ? `<a class=tile href="tel:${esc(S.brand.phone.replace(/[^\d+]/g, ''))}"><span class=i>${IC('phone', 'l')}</span>Позвонить</a>` : `<a class=tile href="#cars"><span class=i>${IC('car', 'l')}</span>Авто</a>`}</div>`;
    if (pend.length) { h += '<div class=k-sec>Нужно ваше согласие</div>' + pend.map(extraCard).join(''); }
    if (S.bookings.length) { h += '<div class=k-sec>Ближайшая запись</div>' + S.bookings.map(b => { const d = new Date(b.date + 'T00:00:00Z'); return `<div class="card rise"><div class=tix><div class=dtb><small>${MONS[d.getUTCMonth()]}</small><b>${d.getUTCDate()}</b></div><div class=grow><div class=tt2>${esc(DOW[d.getUTCDay()])}, ${esc(b.time)}</div><div class=muted>${esc(b.service)}${b.car ? ' · ' + esc(b.car) : ''}</div></div></div><div class=row style="margin-top:12px"><a class="btn sm ghost" href="${esc(S.brand.zapis)}/b/${esc(b.token)}">${IC('repeat', 's')}Перенести или отменить</a></div></div>`; }).join(''); }
    h += '<div class=k-sec>Ближайшее ТО</div>';
    if (!S.cars.length) h += emptySt('empty-cars', 'car', 'Пока нет машин', 'Они появятся здесь после вашего первого визита в СТО.', `<a class="btn sm" style="margin-top:14px" href="#book">${IC('calcheck', 's')}Записаться на визит</a>`);
    for (const c of S.cars) {
      const it = c.status.next;
      if (!it) { h += `<div class="card next ok rise"><div class=top><div class=ti>${IC('check', 'l')}</div><div class=grow><div class=car-n>${esc(c.name)}</div><h3>${c.visits ? 'Всё спокойно' : 'Визитов пока нет'}</h3></div></div><div class=meta>${c.visits ? 'История пока небольшая — как только появятся работы, мы подскажем сроки.' : 'Как только вы приедете к нам, здесь появится история работ и сроки следующего ТО.'}</div></div>`; continue; }
      h += `<div class="card next ${it.level} rise"><div class=top><div class=ti>${IC(it.type === 'season' ? 'tire' : svcIcon(it.name), 'l')}</div><div class=grow><div class=car-n>${esc(c.name)}</div><h3>${esc(it.name)}</h3></div><span class="lv ${it.level}">${lvText(it)}</span></div><div class=meta>${esc(dueText(it) || (it.type === 'season' ? 'Сезонная смена резины' : ''))}${it.last ? ' · в прошлый раз ' + esc(fd(it.last.date)) + (it.last.km ? ', ' + km(it.last.km) : '') : ''}</div>${it.level !== 'ok' ? `<a class="btn block" href="${bookLink(c, it)}">${IC('calcheck', 's')}Записаться на ближайшее окно</a>` : ''}</div>`;
    }
    if (S.recs.length) h += '<div class=k-sec>Рекомендации мастеров</div>' + S.recs.map(r => `<div class="card rec rise"><div class=ri>${IC('spark')}</div><div class=grow><div>${esc(r.text)}</div><div class="small muted" style="margin-top:4px">${r.due_date ? 'Срок: ' + esc(fd(r.due_date)) : ''}${r.due_km ? ' · при ' + km(r.due_km) : ''}${r.status === 'booked' ? ' <span class="badge ok">записаны</span>' : ''}</div></div></div>`).join('');
    h += `<div class=kfoot>${S.brand.address ? `<div>${IC('pin', 's')} ${esc(S.brand.address)}</div>` : ''}${S.brand.phone ? '<a href="tel:' + esc(S.brand.phone.replace(/[^\d+]/g, '')) + '">' + esc(S.brand.phone) + '</a><br>' : ''}<a href="#" id=lo class=lo>${IC('logout', 's')}Выйти</a></div>${plat()}</div>`;
    return h;
  }
  function extraCard(e) {
    return `<div class="card ex rise"><div class=eh>${IC('alert', 's')}Дополнительные работы</div><div class=et>${esc(e.title)}</div>${e.details ? `<div class="small muted">${esc(e.details)}</div>` : ''}<div class=pr>${money(e.price)}</div><div class=acts><button class="btn ok" data-ex="${e.id}" data-a=1>${IC('check', 's')}Согласовать</button><button class="btn ghost" data-ex="${e.id}" data-a=0>Отказаться</button></div></div>`;
  }

  // ---------- cars ----------
  function carsView() {
    let h = top('Мои машины', 'Нажмите на машину — история работ и сроки ТО', true) + '<div class=k-wrap>';
    if (!S.cars.length) h += emptySt('empty-cars', 'car', 'Машин пока нет', 'Мы добавим вашу машину после первого визита в СТО.');
    for (const c of S.cars) { const it = c.status.next; h += `<a class="card car rise" href="#car/${c.id}"><div class=ic2>${IC('car', 'xl')}</div><div class=grow><b>${esc(c.name)}</b>${c.plate ? `<span class=plate>${esc(c.plate)}</span>` : ''}<div class="small muted" style="margin-top:4px">${c.mileage ? 'Пробег ~' + km(c.mileage) + ' · ' : ''}${c.visits} ${c.visits === 1 ? 'визит' : [2, 3, 4].includes(c.visits % 10) && ![12, 13, 14].includes(c.visits % 100) ? 'визита' : 'визитов'}</div></div>${it && it.level !== 'ok' ? `<span class="lv ${it.level}">${lvText(it)}</span>` : `<span class=chev>${IC('chevr')}</span>`}</a>`; }
    return h + '</div>';
  }
  let hist = null;
  function carView() {
    const c = S.cars.find(x => x.id === carId); if (!c) { tab = 'cars'; return carsView(); }
    let h = top(esc(c.name), (c.year ? c.year + ' г. · ' : '') + (c.vin ? 'VIN ' + esc(c.vin) : 'Сервисная история'), true) + '<div class=k-wrap>';
    h += `<a class="small" href="#cars" style="display:inline-flex;align-items:center;gap:4px;margin:2px 4px 8px;color:#fff;text-decoration:none;font-weight:700;position:relative;top:-8px;opacity:.95">${IC('chevl', 's')}Все машины</a>`;
    h += `<div class="card rise"><div class=small style="font-weight:700;color:var(--muted)">Пробег (примерно)</div><div class=row style="justify-content:space-between;align-items:flex-end"><b style="font-size:26px;letter-spacing:-.02em">${c.mileage ? km(c.mileage) : '—'}</b>${c.plate ? `<span class=plate>${esc(c.plate)}</span>` : ''}</div><div class=mil><input class=i id=mlg type=number inputmode=numeric placeholder="Точный пробег"><button class="btn sm" id=smlg>Обновить</button></div>
      <div class=small style="font-weight:700;color:var(--muted);margin-top:16px">Резина сейчас</div><div class=tires>${[['summer', 'Летняя', 'sun'], ['winter', 'Зимняя', 'snow'], ['all', 'Всесезон', 'tire']].map(t => `<button class="chip${c.tires === t[0] ? ' on' : ''}" data-tr="${t[0]}">${IC(t[2])}${t[1]}</button>`).join('')}</div></div>`;
    h += '<div class=k-sec>Что и когда</div>' + (c.status.items.length ? c.status.items.map(i => `<div class="card item ${i.level}"><div class=ii>${IC(svcIcon(i.name))}</div><div class=grow><b>${esc(i.name)}</b><div class="small muted">${esc(dueText(i))}${i.last ? (dueText(i) ? ' · ' : '') + 'делали ' + esc(fd(i.last.date)) : ''}</div></div><span class="lv ${i.level}">${lvText(i)}</span></div>`).join('') : emptySt('empty-recs', 'wrench', 'Сроки появятся после первых работ', 'Мы рассчитаем, когда делать ТО, по истории обслуживания.'));
    h += '<div class=k-sec>История работ</div><div id=hist class=tl>' + (hist && hist.id === c.id ? histHtml(hist.items) : skList(2)) + '</div></div>';
    if (!hist || hist.id !== c.id) j(`${API}/history/${c.id}`).then(r => { hist = { id: c.id, items: r.items || [] }; const el = document.getElementById('hist'); if (el) { el.innerHTML = histHtml(hist.items); if (!hist.items.length) el.classList.remove('tl'); } });
    return h;
  }
  const histHtml = items => items.length ? items.map(x => `<div class=it><div class=dt>${esc(fd(x.date))}${x.mileage ? ' · ' + km(x.mileage) : ''}</div><div class=tt>${esc(x.title)}</div><ul class=wk>${x.works.map(w => `<li><span>${esc(w.name)}</span><span>${money(w.price)}</span></li>`).join('')}${x.parts.map(p => `<li class=muted><span>${esc(p.name)}${p.qty > 1 ? ' × ' + p.qty : ''}</span><span>${money(p.price * p.qty)}</span></li>`).join('')}</ul><div class=tot><span class="small muted">${x.master ? 'Мастер ' + esc(x.master) : 'Итого'}</span><b>${money(x.total)}</b></div><div class=docs>${docLinks(x.id)}</div></div>`).join('') : emptySt('empty-history', 'list', 'Истории пока нет', 'Каждый визит в СТО появится здесь: что сделали, какие запчасти, сколько стоило.');
  const docLinks = id => [['order', 'Наряд', 'doc'], ['act', 'Акт', 'shield'], ['receipt', 'Чек', 'receipt']].map(d => `<a target=_blank rel=noopener href="/sto/kn/${slug}/doc/${id}/${d[0]}">${IC(d[2], 's')}${d[1]}</a>`).join('');

  // ---------- booking ----------
  function bookView() {
    const q = location.hash.includes('?') ? location.hash.split('?')[1] : ''; const p = new URLSearchParams(q); p.set('embed', 1); p.set('nohead', 1);
    return top('Запись в СТО', 'Выберите услугу и свободное окно', true) + `<div class="k-wrap fr"><iframe class=frame src="${esc(S.brand.zapis)}?${p}" title="Запись" loading=eager allowtransparency=true></iframe></div>`;
  }
  // ---------- chat ----------
  function chatView() { return top('Чат с СТО', 'Пишите — мастер ответит в рабочее время', true) + `<div class=k-wrap><div class=msgs id=ms><span class="sk b" style="width:70%"></span><span class="sk b" style="width:55%;align-self:flex-end"></span><span class="sk b" style="width:62%"></span></div></div><div class=sendbar><input class=i id=mt placeholder="Сообщение…" maxlength=1500 autocomplete=off><button class=btn id=sd aria-label="Отправить">${IC('send')}</button></div>`; }
  async function chatLoad() { const r = await j(API + '/msgs'); const el = document.getElementById('ms'); if (!el) return; const m = r.msgs || []; el.innerHTML = m.length ? m.map(x => `<div class="bub ${x.dir}">${esc(x.text)}<small>${esc((x.created_at || '').slice(5, 16).replace('T', ' '))}</small></div>`).join('') : emptySt('empty-chat', 'chat', 'Напишите первым', 'Задайте вопрос мастеру или уточните запись — мы ответим в рабочее время.'); el.lastElementChild && el.lastElementChild.scrollIntoView({ block: 'end' }); S.unread = 0; document.querySelectorAll('.k-nav i,.tile i.n').forEach(i => i.remove()); }
  function chatBind() { chatLoad(); const send = async () => { const i = document.getElementById('mt'); const t = i.value.trim(); if (!t) return; i.value = ''; const r = await post(API + '/msgs', { text: t }); if (r && r.ok === false) toast(r.error || 'Не отправилось'); chatLoad(); }; document.getElementById('sd').onclick = send; document.getElementById('mt').onkeydown = e => { if (e.key === 'Enter') send(); }; }
  // ---------- documents ----------
  let allDocs = null;
  function docsView() {
    const h = top('Документы', 'Наряды, акты и чеки по всем визитам', true) + `<div class=k-wrap><div id=dl>${skList(3)}</div></div>`;
    Promise.all(S.cars.map(c => j(`${API}/history/${c.id}`).then(r => (r.items || []).map(x => Object.assign({ car: c.name }, x))))).then(a => { allDocs = [].concat(...a).sort((x, y) => y.date.localeCompare(x.date)); const el = document.getElementById('dl'); if (el) el.innerHTML = allDocs.length ? allDocs.map(x => `<div class="card rise"><div class="row" style="justify-content:space-between;flex-wrap:nowrap"><b>${esc(x.title)}</b><b>${money(x.total)}</b></div><div class="small muted">${esc(fd(x.date))} · ${esc(x.car)} · № ${esc(x.number)}</div><div class=docs>${docLinks(x.id)}</div></div>`).join('') : emptySt('empty-docs', 'doc', 'Документов пока нет', 'Наряды, акты и чеки по каждому визиту будут появляться здесь автоматически.'); });
    return h;
  }

  function bindCommon() {
    root.querySelectorAll('[data-ex]').forEach(b => b.onclick = async () => { root.querySelectorAll('[data-ex]').forEach(x => x.disabled = true); const r = await post(`${API}/extras/${b.dataset.ex}`, { approve: b.dataset.a === '1' }); if (!r.ok) { toast(r.error || 'Не получилось'); } else toast(b.dataset.a === '1' ? 'Спасибо, работы согласованы' : 'Отказ передан в СТО'); await load(); });
    root.querySelectorAll('[data-tr]').forEach(b => b.onclick = async () => { await post(`${API}/car/${carId}`, { tires: b.dataset.tr }); await load(); });
    const sm = document.getElementById('smlg'); if (sm) sm.onclick = async () => { const v = document.getElementById('mlg').value; if (!v) return; const r = await post(`${API}/car/${carId}`, { mileage: v }); if (!r.ok) return toast(r.error || 'Не получилось'); toast('Пробег обновлён'); await load(); };
    const lo = document.getElementById('lo'); if (lo) lo.onclick = async e => { e.preventDefault(); await post(API + '/logout'); await load(); };
  }
  tab = tab.split('?')[0];
  load();
})();
