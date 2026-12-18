/* Shop cabinet: load grid (drag and drop), service reminders and returns, clients and service books, posts/services, settings. */
(function () {
  'use strict';
  const root = document.getElementById('bk'); const ROLE = root.dataset.role; const OWNER = ROLE !== 'master'; const API = '/sto/api/book';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'], DOW = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'], DS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  const pad = n => String(n).padStart(2, '0'); const hm = m => pad(Math.floor(m / 60)) + ':' + pad(m % 60); const tm = s => { const [a, b] = s.split(':'); return +a * 60 + +b; };
  const addD = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const fd = s => { if (!s) return ''; const d = new Date(s + 'T00:00:00Z'); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()]; };
  const money = n => Math.round(n || 0).toLocaleString('ru-RU') + ' ₽';
  const j = async (u, o) => { try { const r = await fetch(u, o); if (r.status === 401) { location.href = '/sto/login'; return { ok: false, error: 'login' }; } return await r.json(); } catch (e) { return { ok: false, error: 'Нет связи с сервером' }; } };
  const post = (u, b, m) => j(API + u, { method: m || 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) });
  const get = u => j(API + u);
  const ic = (n, c) => '<svg class="i' + (c ? ' ' + c : '') + '"><use href="#i-' + n + '"/></svg>';
  function toast(t, bad) { if (window.stoToast) window.stoToast(t, bad ? 'err' : 'ok'); }
  const SK = '<div class="sk h"></div><div class="sk b" style="margin-top:14px"></div><div class="sk b" style="margin-top:12px"></div>';
  const ST = { planned: 'st-booked', in_work: 'st-in_work', done: 'st-done', issued: 'st-issued', no_show: 'st-noshow', cancelled: 'st-cancelled' };
  const empty = (img, h, p) => '<div class="empty"><img src="/sto/design/img/' + img + '.webp" alt=""><h3>' + h + '</h3><p>' + p + '</p></div>';
  function modal(html, onbind) { const o = document.createElement('div'); o.className = 'modal-bg open bk-ov'; o.innerHTML = `<div class="modal bk-md" role=dialog aria-modal=true>${html}</div>`; document.body.appendChild(o); const close = () => o.remove(); o.addEventListener('mousedown', e => { if (e.target === o) close(); }); o.querySelectorAll('[data-x]').forEach(b => b.onclick = close); if (onbind) onbind(o, close); return { o, close }; }
  const copy = async t => { try { await navigator.clipboard.writeText(t); toast('Скопировано'); } catch { prompt('Скопируйте:', t); } };

  let tab = (location.hash || '#grid').slice(1) || 'grid', date = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10), G = null;
  const TABS = [['grid', 'Сетка постов'], ['rem', 'Напоминания ТО'], ['cl', 'Клиенты и книжки'], ['cat', 'Посты и услуги'], ['set', 'Запись и бренд']].filter(t => OWNER || t[0] === 'grid');
  function shellDraw() { root.innerHTML = `<div class=tabs>${TABS.map(t => `<button data-tab="${t[0]}" class="${tab === t[0] ? 'on' : ''}">${ic(TI[t[0]])}${t[1]}${t[0] === 'cl' && unread ? `<i class=bk-un>${unread}</i>` : ''}</button>`).join('')}</div><div id=pane></div>`; root.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; location.hash = tab; shellDraw(); show(); }); }
  let unread = 0; const TI = { grid: 'grid', rem: 'bell', cl: 'users', cat: 'wrench', set: 'settings' };
  function show() { ({ grid: gridView, rem: remView, cl: clView, cat: catView, set: setView }[tab] || gridView)(); }

  // =============== GRID ===============
  const HS = 30;                       // height of one grid step, px
  async function gridView() {
    const pane = document.getElementById('pane'); pane.innerHTML = SK;
    const r = await get('/grid?date=' + date); if (!r.ok) { pane.innerHTML = `<div class=err>${esc(r.error || 'Ошибка')}</div>`; return; } G = r;
    const d = new Date(date + 'T00:00:00Z'); const ppm = HS / G.step; const H = (G.end - G.start) * ppm;
    const bs = G.bookings.filter(b => !['cancelled'].includes(b.status));
    const totalUsed = G.posts.reduce((a, p) => a + p.usedMin, 0), cap = G.posts.length * (G.end - G.start);
    let h = `<div class=gr-bar><button class="btn ghost sm" id=pv aria-label="Предыдущий день">${ic('chevl')}</button><div class=t>${d.getUTCDate()} ${MON[d.getUTCMonth()]}, ${DOW[d.getUTCDay()]}${date === G.today ? ' · сегодня' : ''}</div><button class="btn ghost sm" id=nx aria-label="Следующий день">${ic('chevr')}</button><input type=date class=bk-in id=dp value="${date}"><button class="btn ghost sm" id=td>Сегодня</button><span class=muted style="margin-left:auto">Загрузка дня: <b>${cap ? Math.round(totalUsed * 100 / cap) : 0}%</b> · ${(totalUsed / 60).toFixed(1)} нормо-ч из ${(cap / 60).toFixed(0)}</span></div>`;
    if (G.dayOff) h += `<div class=note>${ic('info')} В этот день СТО не работает по графику (настройки CRM). Записи можно добавлять вручную.</div>`;
    h += `<div class=gr-wrap><div class=gr style="grid-template-columns:54px repeat(${G.posts.length},minmax(150px,1fr));--hs:${HS}px">`;
    h += `<div class=gr-h style="min-width:54px;left:0;z-index:6;position:sticky"></div>` + G.posts.map(p => `<div class=gr-h><b>${esc(p.name)}</b><small>${esc(p.typeRu)} · ${p.count} зап. · ${(p.usedMin / 60).toFixed(1)} ч</small><div class=gr-bar2><i style="width:${p.load}%"></i></div></div>`).join('');
    let ticks = ''; for (let m = G.start; m < G.end; m += G.step) ticks += `<div style="height:${HS}px">${m % 60 === 0 || G.step >= 60 ? hm(m) : (m % 30 === 0 ? hm(m) : '')}</div>`;
    h += `<div class=gr-tm style="height:${H}px">${ticks}</div>`;
    h += G.posts.map(p => `<div class="gr-col${G.dayOff ? ' off' : ''}" data-p="${p.id}" style="height:${H}px">${bs.filter(b => b.postId === p.id).map(b => `<div class="bkg ${b.status}" draggable=${OWNER && ['planned', 'in_work'].includes(b.status)} data-b="${b.id}" style="top:${(b.startMin - G.start) * ppm}px;height:${Math.max(26, b.durationMin * ppm - 2)}px"><b>${b.time}–${b.end} ${esc(b.client || 'Без имени')}</b>${esc(b.service)}${b.car ? '<br>' + esc(b.car) : ''}${b.source === 'online' ? '<span class=src>онлайн</span>' : b.source === 'workorder' ? '<span class=src>наряд</span>' : ''}</div>`).join('')}</div>`).join('');
    h += '</div></div>';
    h += `<div class=lg><span><i style="background:var(--cyan-bg);border:1px solid var(--sky)"></i>запланирована</span><span><i style="background:var(--info-bg);border:1px solid var(--blue)"></i>в работе</span><span><i style="background:var(--ok-bg);border:1px solid var(--ok)"></i>готово</span><span><i style="background:var(--neutral-bg);border:1px solid var(--faint)"></i>выдано</span><span class=muted>Перетащите запись на другой пост или время · нажмите на пустую клетку, чтобы записать клиента</span></div>`;
    pane.innerHTML = h;
    const $ = s => pane.querySelector(s);
    $('#pv').onclick = () => { date = addD(date, -1); gridView(); }; $('#nx').onclick = () => { date = addD(date, 1); gridView(); }; $('#td').onclick = () => { date = G.today; gridView(); }; $('#dp').onchange = e => { if (e.target.value) { date = e.target.value; gridView(); } };
    if (date === G.today) { const n = new Date(Date.now() + 3 * 3600e3); const nm = n.getUTCHours() * 60 + n.getUTCMinutes(); if (nm >= G.start && nm <= G.end) pane.querySelectorAll('.gr-col').forEach(c => { const l = document.createElement('div'); l.className = 'gr-now'; l.style.top = (nm - G.start) * ppm + 'px'; c.appendChild(l); }); }
    const slotAt = (col, y) => { const m = Math.round((y / ppm) / G.step) * G.step + G.start; return Math.max(G.start, Math.min(G.end - G.step, m)); };
    let dragId = null, dragOff = 0;
    pane.querySelectorAll('.bkg').forEach(el => {
      el.onclick = e => { openBooking(+el.dataset.b); };
      el.ondragstart = e => { dragId = +el.dataset.b; dragOff = e.offsetY; el.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(dragId)); };
      el.ondragend = () => { el.classList.remove('dragging'); pane.querySelectorAll('.gr-col').forEach(c => c.classList.remove('over')); };
    });
    pane.querySelectorAll('.gr-col').forEach(col => {
      col.ondragover = e => { if (dragId) { e.preventDefault(); col.classList.add('over'); } }; col.ondragleave = () => col.classList.remove('over');
      col.ondrop = async e => { e.preventDefault(); col.classList.remove('over'); if (!dragId) return; const rect = col.getBoundingClientRect(); const m = slotAt(col, e.clientY - rect.top - dragOff + 2); const id = dragId; dragId = null; await doMove(id, { date, time: hm(m), postId: +col.dataset.p }); };
      col.onclick = e => { if (e.target !== col || !OWNER) return; const rect = col.getBoundingClientRect(); newBooking(+col.dataset.p, hm(slotAt(col, e.clientY - rect.top))); };
    });
  }
  async function doMove(id, d, force) {
    const r = await post('/move', Object.assign({ id }, d, force ? { force: true } : {}));
    if (r.ok) { toast('Запись перенесена' + (r.booking && r.booking.client ? ', клиенту ушло уведомление (тест)' : '')); return gridView(); }
    if (r.code === 'master_busy' && confirm(r.error + '\nВсё равно перенести?')) return doMove(id, d, true);
    toast(r.error || 'Не удалось', true); gridView();
  }
  function openBooking(id) {
    const b = G.bookings.find(x => x.id === id); if (!b) return; const can = OWNER;
    const { o, close } = modal(`<h2>${esc(b.time)}–${esc(b.end)} · ${esc(b.post)} <button class=iconbtn data-x aria-label="Закрыть">${ic('x')}</button></h2>
      <div class="card bk-c"><b>${esc(b.service)}</b> · ${b.durationMin} мин (норма ${b.normMin} мин)<br>${esc(b.client || '—')} ${b.phone ? '· <a href="tel:' + esc(b.phone) + '">' + esc(b.phone) + '</a>' : ''}<br>${esc(b.car)} ${esc(b.plate)}${b.comment ? '<br><i>' + esc(b.comment) + '</i>' : ''}<br><span class="bd dot ${ST[b.status] || 'st-planned'}">${esc(b.statusRu)}</span> ${b.master ? '· ' + esc(b.master) : ''} · ${b.source === 'online' ? 'онлайн-запись' : esc(b.source)}</div>
      <div class=bk-row>${['planned'].includes(b.status) ? '<button class=btn data-st=in_work>В работу</button>' : ''}${b.status === 'in_work' ? '<button class=btn data-st=done>Готово</button>' : ''}${b.status === 'done' ? '<button class=btn data-st=issued>Выдано</button>' : ''}${b.status === 'planned' ? '<button class="btn ghost" data-st=no_show>Не пришёл</button><button class="btn outline dng" data-st=cancelled>Отменить</button>' : ''}</div>
      ${can && G.hasWo && ['planned', 'in_work'].includes(b.status) ? '<div class=bk-row style="margin-top:8px"><button class="btn ghost" id=wo>Создать наряд из записи</button></div>' : ''}
      ${can && ['planned', 'in_work'].includes(b.status) ? `<h3>Перенести</h3><div class=bk-row><input type=date class=bk-in id=md value="${b.date}"><select id=mp>${G.posts.map(p => `<option value=${p.id} ${p.id === b.postId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select><button class="btn ghost sm" id=ms>Показать окна</button></div><div id=sl class=bk-row style="margin-top:8px"></div>` : ''}`, null);
    o.querySelectorAll('[data-st]').forEach(x => x.onclick = async () => { const r = await post('/booking/' + id + '/status', { status: x.dataset.st }); if (!r.ok) return toast(r.error, true); close(); gridView(); });
    const wb = o.querySelector('#wo'); if (wb) wb.onclick = async () => { const r = await post('/booking/' + id + '/order', {}); if (!r.ok) return toast(r.error || 'Не удалось создать наряд', true); toast('Наряд создан'); window.open('/sto/wo/', '_blank'); };
    const ms = o.querySelector('#ms'); if (ms) ms.onclick = async () => {
      const d = o.querySelector('#md').value, pid = +o.querySelector('#mp').value; const r = await get(`/slots?serviceId=${b.serviceId || ''}&date=${d}&exceptId=${id}&durationMin=${b.durationMin}`); const sl = o.querySelector('#sl');
      const times = (r.slots || []).filter(s => s.postId === pid || true); sl.innerHTML = times.length ? times.map(s => `<button class="btn ghost sm" data-t="${s.time}" data-p="${s.postId}">${s.time} · ${esc(s.post)}</button>`).join('') : '<span class=muted>Свободных окон нет</span>';
      sl.querySelectorAll('[data-t]').forEach(x => x.onclick = async () => { close(); await doMove(id, { date: d, time: x.dataset.t, postId: +x.dataset.p }); });
    };
  }
  function newBooking(postId, time) {
    const { o, close } = modal(`<h2>Новая запись <button class=iconbtn data-x aria-label="Закрыть">${ic('x')}</button></h2><div class=muted>${fd(date)}, ${time}, ${esc((G.posts.find(p => p.id === postId) || {}).name)}</div>
      <label class=bk-f>Услуга</label><select id=ns class=bk-in style="width:100%">${G.services.map(s => `<option value=${s.id} data-n=${s.norm}>${esc(s.name)} · ${s.norm} мин · ${money(s.price)}</option>`).join('')}</select>
      <div class=bk-row><div style="flex:1"><label class=bk-f>Клиент</label><input class="bk-in w" id=nc></div><div style="flex:1"><label class=bk-f>Телефон</label><input class="bk-in w" id=np type=tel></div></div>
      <div class=bk-row><div style="flex:1"><label class=bk-f>Авто</label><input class="bk-in w" id=na placeholder="Ford Focus"></div><div style="flex:1"><label class=bk-f>Госномер</label><input class="bk-in w" id=nl></div></div>
      <label class=bk-f>Время</label><input class=bk-in id=nt value="${time}" type=time step=300><div id=ne></div><div class=bk-row style="margin-top:14px"><button class=btn id=ny>Записать</button></div>`);
    o.querySelector('#ny').onclick = async () => {
      const sel = o.querySelector('#ns'); const car = o.querySelector('#na').value.trim().split(/\s+/);
      const r = await post('/booking', { date, time: o.querySelector('#nt').value, postId, serviceId: +sel.value, client: o.querySelector('#nc').value, phone: o.querySelector('#np').value, car: { make: car[0] || '', model: car.slice(1).join(' '), plate: o.querySelector('#nl').value }, source: 'crm' });
      if (!r.ok) { o.querySelector('#ne').innerHTML = `<div class=err>${esc(r.error)}${r.suggestions ? '<br>Ближайшие окна: ' + r.suggestions.slice(0, 4).map(s => s.time + ' ' + esc(s.post)).join(', ') : ''}</div>`; return; }
      close(); toast('Записано'); gridView();
    };
  }

  // =============== SERVICE REMINDERS ===============
  async function remView() {
    const pane = document.getElementById('pane'); pane.innerHTML = SK;
    const [st, due, rl, ob, se] = await Promise.all([get('/stats?days=90'), get('/due'), get('/rules'), get('/outbox'), get('/settings')]);
    const test = se.demo || se.settings.live !== '1';
    const lv = { overdue: ['danger', 'Пора'], soon: ['warn', 'Скоро'] };
    let h = test ? `<div class=plaque>${ic('info')}<div><b>Тестовый режим.</b> Клиентам ничего не отправляется: сообщения складываются в журнал ниже (${se.demo ? 'это демо-кабинет, реальные рассылки в нём запрещены' : 'включите «живую отправку» в настройках, когда подключите каналы'}). Каналы: Telegram, MAX, SMS, почта — по тому, что известно о клиенте. MAX идёт через общий шлюз с лимитами.</div></div>` : `<div class=ok>${ic('checkc')} <b>Живая отправка включена.</b> Telegram — через бот СТО; MAX/SMS/почта ставятся в очередь до подключения каналов.</div>`;
    const R = st.reminders || {}; h += `<h2>Возвраты клиентов <span class=muted style="font-weight:400;font-size:14px">за ${st.days} дней</span></h2><div class="bk-g bk-stats">
      <div class=bk-st><b>${st.clients}</b><span>клиентов с визитами</span></div><div class=bk-st><b>${st.returned} <small style="font-size:15px">(${st.returnRate}%)</small></b><span>вернулись повторно</span></div><div class=bk-st><b>${st.avgGap == null ? '—' : st.avgGap + ' дн.'}</b><span>средний интервал между визитами</span></div>
      <div class=bk-st><b>${st.repeatVisits}</b><span>повторных визитов (новых: ${st.newVisits})</span></div><div class=bk-st><b>${R.total || 0}</b><span>напоминаний сформировано</span></div><div class=bk-st><b>${R.booked || 0} <small style="font-size:15px">(${R.conversion || 0}%)</small></b><span>записались по напоминанию</span></div><div class=bk-st><b>${R.came || 0}</b><span>приехали после напоминания</span></div><div class=bk-st><b>${st.onlineBookings}</b><span>онлайн-записей</span></div></div>`;
    h += `<h3>Кому пора <span class=muted style="font-weight:400">— по пробегу, времени, сезону и рекомендациям мастеров</span></h3><div class=bk-row style="margin-bottom:8px"><button class=btn id=run>Сформировать напоминания сейчас</button><button class="btn ghost" id=dry>Только посмотреть, кому</button><button class="btn ghost" id=rb>Напоминания о записях</button></div>`;
    h += `<div class="card bk-c tw"><table><tr><th>Клиент</th><th>Авто</th><th>Что</th><th>Срок</th><th></th><th></th></tr>${due.items.map(i => `<tr><td>${esc(i.client)}<br><small class=muted>${esc(i.phone)}</small></td><td>${esc(i.car)}${i.curKm ? '<br><small class=muted>~' + Math.round(i.curKm).toLocaleString('ru-RU') + ' км</small>' : ''}</td><td>${esc(i.name)}${i.type === 'rec' ? ' <small class=muted>(рекомендация)</small>' : i.type === 'season' ? ' <small class=muted>(сезон)</small>' : ''}</td><td><small>${i.dueDate ? (i.daysLeft < 0 ? 'был ' : 'до ') + fd(i.dueDate) : ''}${i.dueKm ? '<br>' + (i.kmLeft < 0 ? 'перепробег ~' + Math.abs(Math.round(i.kmLeft / 100) * 100) : 'ещё ~' + Math.round(i.kmLeft / 100) * 100) + ' км' : ''}</small></td><td><span class="bd ${lv[i.level][0]}">${lv[i.level][1]}</span></td><td style="white-space:nowrap"><button class="btn ghost sm" data-pv='${esc(JSON.stringify({ carId: i.carId, type: i.type, key: i.ruleId || i.recId || i.season }))}'>Текст</button> <button class="btn sm" data-sd='${esc(JSON.stringify({ carId: i.carId, type: i.type, key: i.ruleId || i.recId || i.season }))}'>${test ? 'Тест' : 'Отправить'}</button></td></tr>`).join('') || `<tr><td colspan=6>${empty('empty-requests', 'Сейчас напоминать некому', 'Когда подойдёт срок ТО, сезонной смены резины или рекомендации мастера, клиенты появятся здесь.')}</td></tr>`}</table></div>`;
    h += `<h3>Правила ТО</h3><div class="card bk-c tw"><table><tr><th>Название</th><th>Слова поиска в работах</th><th>Месяцев</th><th>Км</th><th>Услуга для записи</th><th></th></tr>${rl.rules.map(r => `<tr data-r="${r.id}"><td><input class=bk-in value="${esc(r.name)}" data-k=name></td><td><input class=bk-in value="${esc(r.match)}" data-k=match></td><td><input class=bk-in type=number style="width:70px" value="${r.months}" data-k=months></td><td><input class=bk-in type=number style="width:90px" value="${r.km}" data-k=km></td><td><select data-k=service_id><option value="">авто</option>${rl.services.map(s => `<option value=${s.id} ${r.service_id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></td><td style="white-space:nowrap"><button class="btn ghost sm" data-sv>Сохранить</button> <button class="btn outline dng sm" data-dl aria-label="Удалить">${ic('trash')}</button></td></tr>`).join('')}<tr><td colspan=6><button class="btn ghost sm" id=nr>${ic('plus')} Добавить правило</button> <small class=muted>Сезонная смена резины включается автоматически по полю «резина» у машины: к зиме с 10 октября, к лету с 20 марта.</small></td></tr></table></div>`;
    h += `<h3>Журнал сообщений</h3><div class="card bk-c tw"><table><tr><th>Когда</th><th>Клиент</th><th>Тип</th><th>Канал</th><th>Статус</th><th>Текст</th></tr>${ob.items.map(o => `<tr><td><small>${esc((o.created_at || '').slice(5, 16))}</small></td><td>${esc(o.client_name || '')}</td><td><small>${esc({ to: 'ТО', season: 'Сезон', rec: 'Рекомендация', booking: 'Запись', booking_remind: 'Напоминание о записи', code: 'Код входа', chat: 'Чат', extra: 'Доп. работы' }[o.kind] || o.kind)}</small></td><td>${esc({ tg: 'Telegram', max: 'MAX', sms: 'SMS', email: 'Почта' }[o.channel] || '—')}</td><td><span class="bd ${o.status === 'test' ? 'info' : o.status === 'skipped' ? 'warn' : 'ok'}">${esc({ test: 'тест', skipped: 'нет канала', queued: 'в очереди', sent: 'отправлено' }[o.status] || o.status)}</span>${o.opened_at ? ' <span class="bd ok">открыл</span>' : ''}${o.booked_id ? ' <span class="bd ok">записался</span>' : ''}</td><td><small>${esc((o.text || '').slice(0, 150))}${o.text && o.text.length > 150 ? '…' : ''}</small></td></tr>`).join('') || `<tr><td colspan=6>${empty('empty-orders', 'Журнал пока пуст', 'Здесь появятся сообщения клиентам: напоминания о записи и о ТО.')}</td></tr>`}</table></div>`;
    pane.innerHTML = h;
    pane.querySelector('#run').onclick = async () => { const r = await post('/reminders/run', {}); toast(`Сформировано: ${r.made.length}, пропущено: ${r.skipped.length}` + (r.mode === 'test' ? ' (тест, ничего не отправлено)' : '')); remView(); };
    pane.querySelector('#dry').onclick = async () => { const r = await post('/reminders/run', { dry: true }); modal(`<h2>Кому ушло бы напоминание <button class=iconbtn data-x aria-label="Закрыть">${ic('x')}</button></h2>${r.made.map(m => `<div class="card bk-c"><b>${esc(m.client)}</b> — ${esc(m.item)}</div>`).join('') || '<p class=muted>Никому</p>'}<h3>Пропущены</h3>${r.skipped.map(m => `<div class=muted>${esc(m.client)} — ${esc(m.why)}</div>`).join('') || '<span class=muted>—</span>'}`); };
    pane.querySelector('#rb').onclick = async () => { const r = await post('/reminders/run-bookings', {}); toast('Напоминаний о записях: ' + r.sent.length); remView(); };
    pane.querySelectorAll('[data-pv]').forEach(b => b.onclick = async () => { const r = await post('/due/preview', JSON.parse(b.dataset.pv)); if (!r.ok) return toast(r.error, true); modal(`<h2>Текст напоминания <button class=iconbtn data-x aria-label="Закрыть">${ic('x')}</button></h2><div class=pre>${esc(r.text)}</div>${r.slot ? `<p class=muted>Подобранное окно: ${fd(r.slot.date)}, ${r.slot.time}, ${esc(r.slot.post)}</p>` : ''}<div class=bk-row><button class="btn ghost sm" data-c>Скопировать текст</button><a class="btn ghost sm" target=_blank href="${esc(r.link)}">Открыть как клиент</a></div>`, o => { o.querySelector('[data-c]').onclick = () => copy(r.text); }); });
    pane.querySelectorAll('[data-sd]').forEach(b => b.onclick = async () => { const r = await post('/due/send', JSON.parse(b.dataset.sd)); if (!r.ok) return toast(r.error, true); toast(r.status === 'test' ? 'Тест: записано в журнал, клиенту не отправлено' : r.status === 'skipped' ? 'У клиента нет канала связи' : 'Поставлено в очередь'); remView(); });
    const saveRule = async tr => { const v = {}; tr.querySelectorAll('[data-k]').forEach(x => v[x.dataset.k] = x.value); v.id = tr.dataset.r; const r = await post('/rules', v); toast(r.ok ? 'Сохранено' : r.error, !r.ok); };
    pane.querySelectorAll('[data-sv]').forEach(b => b.onclick = () => saveRule(b.closest('tr')));
    pane.querySelectorAll('[data-dl]').forEach(b => b.onclick = async () => { if (!confirm('Удалить правило?')) return; await post('/rules/' + b.closest('tr').dataset.r, {}, 'DELETE'); remView(); });
    pane.querySelector('#nr').onclick = async () => { const r = await post('/rules', { name: 'Новое правило', match: 'слово', months: 12, km: 10000 }); if (r.ok) remView(); };
  }

  // =============== CLIENTS AND BOOKS ===============
  async function clView() {
    const pane = document.getElementById('pane'); pane.innerHTML = SK;
    const r = await get('/clients'); unread = r.clients.reduce((a, c) => a + c.unread + c.pendingExtras * 0, 0);
    pane.innerHTML = `<div class=bk-row style="margin-bottom:10px"><input class="bk-in" id=q placeholder="Поиск по имени или телефону" style="flex:1;min-width:200px"></div><div class="card bk-c tw"><table id=ct></table></div>`;
    const draw = list => { if (!list.length) { pane.querySelector('#ct').innerHTML = `<tr><td>${empty('empty-clients', 'Клиентов не найдено', 'Клиенты появятся при записи на посты и из сервисных книжек.')}</td></tr>`; return; } pane.querySelector('#ct').innerHTML = '<tr><th>Клиент</th><th>Авто</th><th>Визитов</th><th>Последний</th><th></th></tr>' + list.map(c => `<tr data-c="${c.id}" style="cursor:pointer"><td><b>${esc(c.name)}</b><br><small class=muted>${esc(c.phone)}</small></td><td>${c.cars.map(x => esc(x.name)).join('<br>')}</td><td>${c.visits}</td><td>${esc(fd(c.lastVisit))}</td><td>${c.unread ? `<span class="bd danger">сообщений ${c.unread}</span> ` : ''}${c.pendingExtras ? `<span class="bd warn">ждёт согласия</span>` : ''}</td></tr>`).join(''); pane.querySelectorAll('[data-c]').forEach(t => t.onclick = () => openClient(+t.dataset.c)); };
    draw(r.clients); pane.querySelector('#q').oninput = async e => { const x = await get('/clients?q=' + encodeURIComponent(e.target.value)); draw(x.clients); };
  }
  async function openClient(id) {
    const r = await get('/clients/' + id); if (!r.ok) return toast(r.error, true); const c = r.client, ct = r.contact;
    const lv = { overdue: 'danger', soon: 'warn', ok: 'ok' };
    const { o } = modal(`<h2>${esc(c.name)} <button class=iconbtn data-x aria-label="Закрыть">${ic('x')}</button></h2><div class=muted>${esc(c.phone)}</div>
      <div class=bk-row style="margin:10px 0"><button class=btn id=lk>Ссылка в сервисную книжку</button><a class="btn ghost" target=_blank id=lka href="#">Открыть как клиент</a></div><div id=lkout></div>
      <h3>Автомобили и ТО</h3>${r.cars.map(x => `<div class="card bk-c"><b>${esc(x.name)}</b> <small class=muted>~${x.status.curKm ? x.status.curKm.toLocaleString('ru-RU') + ' км' : 'пробег неизвестен'} · резина: ${esc({ summer: 'летняя', winter: 'зимняя', all: 'всесезон', '': 'не указано' }[x.tires || ''])}</small>${x.status.items.map(i => `<div style="margin-top:4px"><span class="bd ${lv[i.level]}">${i.level === 'ok' ? 'норма' : i.level === 'soon' ? 'скоро' : 'пора'}</span> ${esc(i.name)} <small class=muted>${i.dueDate ? 'до ' + fd(i.dueDate) : ''}${i.dueKm ? ' / ' + i.dueKm.toLocaleString('ru-RU') + ' км' : ''}</small></div>`).join('')}
        <details style="margin-top:8px"><summary>История работ (${x.history.length})</summary>${x.history.map(h => `<div style="margin:6px 0;padding:6px 0;border-bottom:1px solid var(--line)"><b>${esc(fd(h.date))}</b> ${h.mileage ? '· ' + h.mileage.toLocaleString('ru-RU') + ' км' : ''} · ${esc(h.title)} · ${money(h.total)}</div>`).join('') || '<span class=muted>Пусто</span>'}</details>
        <details style="margin-top:6px"><summary>Добавить визит в книжку</summary><div class=bk-row style="margin-top:8px"><input type=date class=bk-in data-h=date value="${G ? G.today : ''}"><input class=bk-in data-h=title placeholder="Что сделали" style="flex:1;min-width:160px"><input class=bk-in type=number data-h=mileage placeholder="Пробег" style="width:100px"><input class=bk-in type=number data-h=total placeholder="Сумма" style="width:90px"></div><input class="bk-in w" data-h=rec placeholder="Рекомендация («через 3 месяца колодки»)" style="margin-top:6px"><button class="btn sm" style="margin-top:6px" data-addh="${x.id}">Добавить</button></details></div>`).join('') || '<div class=muted>Машин нет</div>'}
      <h3>Доп. работы на согласование</h3>${r.extras.map(e => `<div class="card bk-c"><b>${esc(e.title)}</b> · ${money(e.price)} <span class="bd ${e.status === 'approved' ? 'ok' : e.status === 'declined' ? 'danger' : 'warn'}">${esc({ pending: 'ждём ответа', approved: 'согласовано', declined: 'отказ' }[e.status])}</span></div>`).join('') || ''}
      <div class=bk-row><input class=bk-in id=et placeholder="Что нашли (замена пыльников…)" style="flex:1;min-width:180px"><input class=bk-in id=ep type=number placeholder="Цена, ₽" style="width:100px"><button class="btn sm" id=ea>Отправить клиенту</button></div>
      <h3>Рекомендации</h3>${r.recs.map(x => `<div>• ${esc(x.text)} <small class=muted>${x.due_date ? 'до ' + fd(x.due_date) : ''}${x.due_km ? ' / ' + x.due_km + ' км' : ''} · ${esc(x.status)}</small></div>`).join('') || '<span class=muted>Нет</span>'}
      <h3>Чат</h3><div class=msgbox id=mb>${r.msgs.map(m => `<div class="mb ${m.dir}">${esc(m.text)}</div>`).join('') || '<span class=muted>Сообщений нет</span>'}</div><div class=bk-row><input class=bk-in id=mt placeholder="Ответ клиенту…" style="flex:1"><button class="btn sm" id=ms>Отправить</button></div>
      <h3>Контакты для напоминаний</h3><div class=bk-row><input class=bk-in id=ctg placeholder="Telegram ID" value="${esc(ct.tg_id)}"><input class=bk-in id=cmx placeholder="MAX ID" value="${esc(ct.max_id)}"><input class=bk-in id=cem placeholder="Почта" value="${esc(ct.email)}"><label><input type=checkbox id=ccs ${ct.consent ? 'checked' : ''}> согласие на сообщения</label><button class="btn ghost sm" id=cs>Сохранить</button></div>`);
    const q = s => o.querySelector(s);
    q('#lk').onclick = async () => { const x = await post('/clients/' + id + '/link'); if (!x.ok) return toast(x.error, true); q('#lkout').innerHTML = `<div class=ok>Ссылка для клиента (действует ${x.days} дней, отправьте в сообщении СТО):<br><b>${esc(x.url)}</b><br><button class="btn ghost sm" id=cp style="margin-top:6px">Скопировать</button></div>`; q('#cp').onclick = () => copy(x.url); const a = q('#lka'); a.href = x.url; };
    q('#lka').onclick = async e => { if (q('#lka').getAttribute('href') === '#') { e.preventDefault(); const x = await post('/clients/' + id + '/link'); window.open(x.url, '_blank'); } };
    q('#ea').onclick = async () => { const x = await post('/clients/' + id + '/extra', { title: q('#et').value, price: q('#ep').value }); if (!x.ok) return toast(x.error, true); toast('Отправлено клиенту на согласование'); o.remove(); openClient(id); };
    q('#ms').onclick = async () => { const x = await post('/clients/' + id + '/msg', { text: q('#mt').value }); if (!x.ok) return toast(x.error, true); o.remove(); openClient(id); };
    q('#cs').onclick = async () => { const x = await post('/clients/' + id + '/contact', { tg_id: q('#ctg').value, max_id: q('#cmx').value, email: q('#cem').value, consent: q('#ccs').checked }); toast(x.ok ? 'Сохранено' : x.error, !x.ok); };
    o.querySelectorAll('[data-addh]').forEach(b => b.onclick = async () => { const box = b.closest('details'); const v = {}; box.querySelectorAll('[data-h]').forEach(x => v[x.dataset.h] = x.value); const body = { carId: +b.dataset.addh, date: v.date, title: v.title, mileage: v.mileage, total: v.total, recommendations: v.rec ? [v.rec] : [] }; const x = await post('/clients/' + id + '/history', body); if (!x.ok) return toast(x.error, true); toast('Визит добавлен в книжку'); o.remove(); openClient(id); });
    const mb = q('#mb'); mb.scrollTop = mb.scrollHeight;
  }

  // =============== POSTS AND SERVICES ===============
  async function catView() {
    const pane = document.getElementById('pane'); pane.innerHTML = SK; const r = await get('/posts'); const T = r.types;
    pane.innerHTML = `<h2>Справочник постов</h2><div class="card bk-c tw"><table><tr><th>Пост</th><th>Тип</th><th>Онлайн-запись</th><th></th></tr>${r.posts.map(p => `<tr data-p="${p.id}"><td><b>${esc(p.name)}</b><br><small class=muted>${esc(p.kind || '')}</small></td><td><select data-k=type>${Object.keys(T).map(k => `<option value=${k} ${p.type === k ? 'selected' : ''}>${esc(T[k])}</option>`).join('')}</select></td><td><label><input type=checkbox data-k=online ${p.online ? 'checked' : ''}> можно записываться</label></td><td><button class="btn ghost sm" data-sp>Сохранить</button></td></tr>`).join('')}</table><p class=muted style="margin:8px 0 0">Посты создаёт и переименовывает владелец в разделе «Запись» (CRM). Здесь — тип поста и доступность онлайн.</p></div>
      <h2>Услуги: на какие посты и как долго</h2><div class="card bk-c tw"><table><tr><th>Услуга</th><th>Норма</th><th>Подходящие посты</th><th>Онлайн</th><th></th></tr>${r.services.map(s => { const sel = (s.post_types || '').split(','); return `<tr data-s="${s.id}"><td>${esc(s.name)}</td><td>${(s.norm_min / 60).toFixed(1)} н-ч<br><small class=muted>${s.norm_min} мин</small></td><td>${Object.keys(T).map(k => `<label style="display:inline-block;margin-right:8px"><input type=checkbox data-t=${k} ${sel.includes(k) ? 'checked' : ''}> ${esc(T[k])}</label>`).join('')}</td><td><input type=checkbox data-k=online ${s.online ? 'checked' : ''}></td><td><button class="btn ghost sm" data-ss>Сохранить</button></td></tr>`; }).join('')}</table></div>`;
    pane.querySelectorAll('[data-sp]').forEach(b => b.onclick = async () => { const tr = b.closest('tr'); const x = await post('/posts/' + tr.dataset.p, { type: tr.querySelector('[data-k=type]').value, online: tr.querySelector('[data-k=online]').checked }); toast(x.ok ? 'Сохранено' : x.error, !x.ok); });
    pane.querySelectorAll('[data-ss]').forEach(b => b.onclick = async () => { const tr = b.closest('tr'); const x = await post('/services/' + tr.dataset.s, { post_types: [...tr.querySelectorAll('[data-t]:checked')].map(i => i.dataset.t).join(','), online: tr.querySelector('[data-k=online]').checked }); toast(x.ok ? 'Сохранено' : x.error, !x.ok); });
  }

  // =============== SETTINGS ===============
  async function setView() {
    const pane = document.getElementById('pane'); pane.innerHTML = SK; const r = await get('/settings'); const s = r.settings;
    pane.innerHTML = `<h2>Онлайн-запись и сервисная книжка</h2>
      <div class="card bk-c"><b>Ссылки для клиентов</b>
        <div style="margin-top:8px">Онлайн-запись: <a target=_blank href="${esc(r.urls.zapis)}">${esc(r.urls.zapis)}</a> <button class="btn ghost sm" data-cp="${esc(r.urls.zapis)}">копировать</button></div>
        <div style="margin-top:6px">Сервисная книжка (общий вход по телефону): <a target=_blank href="${esc(r.urls.kn)}">${esc(r.urls.kn)}</a> <button class="btn ghost sm" data-cp="${esc(r.urls.kn)}">копировать</button></div>
        <div style="margin-top:6px">Виджет для вашего сайта: <button class="btn ghost sm" data-cp='${esc(r.urls.embed)}'>скопировать код</button> <small class=muted>вставьте на страницу сайта</small></div>
        <div class=muted style="margin-top:8px;font-size:13px">Личная ссылка клиента в книжку (вход без кода) создаётся в карточке клиента. Для Telegram Mini App укажите ссылку книжки как кнопку «Открыть» в боте СТО.</div></div>
      <div class="card bk-c"><div class=bk-g>
        <div><label class=bk-f>Адрес в ссылке</label><input class="bk-in w" data-s=slug value="${esc(r.slug)}"></div>
        <div><label class=bk-f>Название СТО</label><input class="bk-in w" data-s=brand_name value="${esc(s.brand_name)}"></div>
        <div><label class=bk-f>Телефон</label><input class="bk-in w" data-s=phone value="${esc(s.phone)}"></div>
        <div><label class=bk-f>Адрес</label><input class="bk-in w" data-s=address value="${esc(s.address)}"></div>
        <div><label class=bk-f>Цвет бренда</label><input type=color class="bk-in w" data-s=brand_color value="${esc(s.brand_color)}" style="height:42px;padding:3px"></div>
        <div><label class=bk-f>Второй цвет</label><input type=color class="bk-in w" data-s=brand_color2 value="${esc(s.brand_color2)}" style="height:42px;padding:3px"></div>
        <div><label class=bk-f>Логотип (PNG/JPG/SVG до 150 КБ)</label><input type=file accept="image/*" id=lg class="bk-in w">${s.logo_data ? '<small class=muted>логотип загружен</small>' : '<small class=muted>без логотипа — буква на цветном фоне</small>'}</div>
        <div><label class=bk-f>Онлайн-запись</label><select data-s=online_on class=bk-in><option value=1 ${s.online_on === '1' ? 'selected' : ''}>включена</option><option value=0 ${s.online_on !== '1' ? 'selected' : ''}>выключена</option></select></div>
        <div><label class=bk-f>Горизонт записи, дней</label><input type=number class="bk-in w" data-s=horizon_days value="${esc(s.horizon_days)}"></div>
        <div><label class=bk-f>Не ближе чем за, часов</label><input type=number class="bk-in w" data-s=lead_hours value="${esc(s.lead_hours)}"></div>
        <div><label class=bk-f>Напомнить о записи за, часов</label><input type=number class="bk-in w" data-s=remind_hours value="${esc(s.remind_hours)}"></div>
        <div><label class=bk-f>Порядок каналов</label><input class="bk-in w" data-s=channels value="${esc(s.channels)}"><small class=muted>tg, max, sms, email — первый доступный у клиента</small></div>
        <div><label class=bk-f>Повторять напоминание не чаще, дней</label><input type=number class="bk-in w" data-s=repeat_days value="${esc(s.repeat_days)}"></div>
        <div><label class=bk-f>Живая отправка клиентам</label><select data-s=live class=bk-in ${r.demo ? 'disabled' : ''}><option value=0 ${s.live !== '1' ? 'selected' : ''}>выключена (тест)</option><option value=1 ${s.live === '1' ? 'selected' : ''}>включена</option></select>${r.demo ? '<small class=muted>в демо-кабинете запрещено</small>' : ''}</div>
      </div><div class=bk-row style="margin-top:14px"><button class=btn id=sv>Сохранить</button></div></div>`;
    pane.querySelectorAll('[data-cp]').forEach(b => b.onclick = () => copy(b.dataset.cp));
    let logo = null; pane.querySelector('#lg').onchange = e => { const f = e.target.files[0]; if (!f) return; if (f.size > 150000) { toast('Файл больше 150 КБ', true); e.target.value = ''; return; } const fr = new FileReader(); fr.onload = () => { logo = fr.result; toast('Логотип выбран, нажмите «Сохранить»'); }; fr.readAsDataURL(f); };
    pane.querySelector('#sv').onclick = async () => { const v = {}; pane.querySelectorAll('[data-s]').forEach(x => { if (!x.disabled) v[x.dataset.s] = x.value; }); if (logo) v.logo_data = logo; const x = await post('/settings', v); toast(x.ok ? 'Сохранено' : x.error, !x.ok); if (x.ok) setView(); };
  }

  if (OWNER) get('/clients').then(r => { if (r.ok) unread = r.clients.reduce((a, c) => a + c.unread, 0); shellDraw(); show(); });
  else { shellDraw(); show(); }
})();
