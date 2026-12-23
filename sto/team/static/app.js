"use strict";
// ALPARTA STO: mechanic app (Telegram Mini App + PWA). Single file, no build step.
(function () {
  const A = '/sto/api/team';
  const $app = document.getElementById('app');
  const TG = window.Telegram && Telegram.WebApp && Telegram.WebApp.initData ? Telegram.WebApp : null;
  if (TG) { try { TG.ready(); TG.expand(); TG.setHeaderColor('#ffffff'); } catch (e) { } }
  const S = { me: null, info: null, timers: [], poll: null, tick: null };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (sel, r) => (r || document).querySelector(sel);
  const $$ = (sel, r) => [...(r || document).querySelectorAll(sel)];
  const LI = { play: '<path d="M8 5.5v13l11-6.5z"/>', stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2.5"/>', clip: '<path d="M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L9.5 17.2a1.7 1.7 0 0 1-2.4-2.4L15 7"/>', at: '<circle cx="12" cy="12" r="3.5"/><path d="M15.5 8.5v5a2.5 2.5 0 0 0 5 0V12a8.5 8.5 0 1 0-3.5 6.9"/>' };
  const IC = (n, c) => LI[n] ? `<svg class="i${c ? ' ' + c : ''}" viewBox="0 0 24 24" aria-hidden="true">${LI[n]}</svg>` : `<svg class="i${c ? ' ' + c : ''}" aria-hidden="true"><use href="/sto/design/icons.svg#i-${n}"/></svg>`;
  const SCM = { in_work: 'st-in_work', wait_part: 'st-toorder', done: 'st-done', accepted: 'st-accepted', new: 'st-new', issued: 'st-arrived', rejected: 'st-rejected', pending: 'st-pending', approved: 'st-confirmed', declined: 'st-rejected', ordered: 'st-ordered' };
  const SC = x => SCM[x] || 'st-draft';
  const SKL = '<div class="sk b"></div><div class="sk b" style="margin-top:12px"></div><div class="sk b" style="margin-top:12px"></div>';
  const EMP = (img, t) => `<div class=empty><img src="/sto/design/img/${img}.webp" alt=""><p>${t}</p></div>`;
  const fmtMoney = n => Math.round(n || 0).toLocaleString('ru') + ' ₽';
  const hms = s => { s = Math.max(0, Math.floor(s)); return String(Math.floor(s / 3600)).padStart(2, '0') + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
  const hm = m => (m >= 60 ? Math.floor(m / 60) + ' ч ' : '') + (m % 60 ? m % 60 + ' мин' : '');
  const fdate = d => d ? d.slice(8, 10) + '.' + d.slice(5, 7) : '';
  const ftime = ts => ts ? new Date(ts.replace(' ', 'T') + 'Z').toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' }) : '';

  function toast(t) { let w = $('.toasts'); if (!w) { w = document.createElement('div'); w.className = 'toasts'; document.body.appendChild(w); } const e = document.createElement('div'); e.className = 'toast'; e.textContent = t; w.appendChild(e); setTimeout(() => e.remove(), 2800); }
  async function api(path, o = {}) {
    const opt = { method: o.method || 'GET', credentials: 'same-origin', headers: {} };
    if (o.body instanceof FormData) opt.body = o.body; else if (o.body) { opt.body = JSON.stringify(o.body); opt.headers['content-type'] = 'application/json'; }
    const r = await fetch(A + path, opt); let j = {}; try { j = await r.json(); } catch (e) { }
    if (r.status === 401) { const err = new Error('login'); err.login = true; throw err; }
    if (r.status === 423) { const err = new Error(j.error || 'locked'); err.locked = true; throw err; }
    if (!r.ok || j.ok === false) throw new Error(j.error || 'Ошибка ' + r.status);
    return j;
  }
  const act = async (fn, okMsg) => { try { const r = await fn(); if (okMsg) toast(okMsg); return r; } catch (e) { if (e.login) location.reload(); else if (e.locked) pinScreen(); else toast(e.message); return null; } };

  // ---------- login ----------
  function loginScreen(msg) {
    $app.innerHTML = `<div class=login><div class=lg-img style="background-image:url(/sto/design/img/login.webp)"></div><div class=lg-logo><img src=/mark.png width=40 height=40 alt=""><b>ALPARTA · СТО</b></div><h1>Вход в приложение мастера</h1><p class=muted>Вход по приглашению руководителя СТО.</p>${msg ? `<div class=err>${esc(msg)}</div>` : ''}
<div class=card><label>Код приглашения</label><input id=code placeholder="например, K7M2P9QX" autocapitalize=characters autocomplete=off><div class=btnrow><button class="btn block lg" id=go>Войти</button></div></div>
<p class="muted small">Ссылку или код выдаёт руководитель в разделе «Команда». Ссылка одноразовая и действует 24 часа. Если открыли приложение из Telegram, а вход не получился, пришлите руководителю свой Telegram.</p></div>`;
    $('#go').onclick = () => { const c = $('#code').value.trim(); if (c) location.href = '/sto/m/join?c=' + encodeURIComponent(c); };
  }
  // PIN screen shown when the server answers HTTP 423 (protected section locked) instead of leaving an empty page
  function pinScreen() {
    $app.innerHTML = `<div class=login><div class=lg-logo><img src=/mark.png width=40 height=40 alt=""><b>ALPARTA &middot; \u0421\u0422\u041e</b></div><h1>\u0420\u0430\u0437\u0434\u0435\u043b \u0437\u0430\u043a\u0440\u044b\u0442 \u041f\u0418\u041d-\u043a\u043e\u0434\u043e\u043c</h1><p class=muted>\u0412\u0432\u0435\u0434\u0438\u0442\u0435 \u041f\u0418\u041d-\u043a\u043e\u0434 \u0432\u043b\u0430\u0434\u0435\u043b\u044c\u0446\u0430, \u0447\u0442\u043e\u0431\u044b \u043f\u0440\u043e\u0434\u043e\u043b\u0436\u0438\u0442\u044c.</p><div class=card><label>\u041f\u0418\u041d-\u043a\u043e\u0434</label><input id=pin type=password autocomplete=off maxlength=64><div class=err id=pinerr hidden></div><div class=btnrow><button class="btn block lg" id=pingo>\u041e\u0442\u043a\u0440\u044b\u0442\u044c</button></div></div></div>`;
    const go = async () => {
      const b = $('#pingo'), er = $('#pinerr'); b.disabled = true; er.hidden = true;
      try { const r = await fetch('/sto/api/core/unlock', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: $('#pin').value }) }); const j = await r.json().catch(() => ({})); if (j.ok) return location.reload(); er.textContent = j.error || '\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c'; }
      catch (e) { er.textContent = '\u041d\u0435\u0442 \u0441\u0432\u044f\u0437\u0438, \u043f\u043e\u043f\u0440\u043e\u0431\u0443\u0439\u0442\u0435 \u0435\u0449\u0451 \u0440\u0430\u0437'; }
      er.hidden = false; b.disabled = false; $('#pin').value = ''; $('#pin').focus();
    };
    $('#pingo').onclick = go; $('#pin').addEventListener('keydown', ev => { if (ev.key === 'Enter') go(); }); $('#pin').focus();
  }
  // No network: show a retry screen instead of the login form with a raw fetch error
  function offlineScreen() {
    $app.innerHTML = `<div class=login><h1>\u041d\u0435\u0442 \u0441\u0432\u044f\u0437\u0438 \u0441 \u0441\u0435\u0440\u0432\u0435\u0440\u043e\u043c</h1><p class=muted>\u041f\u0440\u0438\u043b\u043e\u0436\u0435\u043d\u0438\u0435 \u043e\u0442\u043a\u0440\u043e\u0435\u0442\u0441\u044f, \u043a\u0430\u043a \u0442\u043e\u043b\u044c\u043a\u043e \u043f\u043e\u044f\u0432\u0438\u0442\u0441\u044f \u0438\u043d\u0442\u0435\u0440\u043d\u0435\u0442.</p><div class=btnrow><button class="btn block lg" id=retry>\u041f\u043e\u0432\u0442\u043e\u0440\u0438\u0442\u044c</button></div></div>`;
    $('#retry').onclick = () => { $app.innerHTML = '<div class=boot>\u0417\u0430\u0433\u0440\u0443\u0437\u043a\u0430\u2026</div>'; boot(); };
    window.addEventListener('online', () => boot(), { once: true });
  }
  async function boot() {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sto/m/sw.js', { scope: '/sto/m/' }).catch(() => { });
    try { S.info = await api('/me'); }
    catch (e) {
      if (e.locked) return pinScreen();
      if (e.name === 'TypeError') return offlineScreen();
      if (e.login && TG) { try { await fetch(A + '/tg-auth', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ initData: TG.initData }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); }); S.info = await api('/me'); } catch (e2) { return loginScreen(e2.message === 'login' ? '' : e2.message); } }
      else if (e.login) return loginScreen(); else return loginScreen(e.message);
    }
    S.me = S.info.me;
    if (TG && S.info.tgBot && !S.info.tgBound) api('/tg-bind', { method: 'POST', body: { initData: TG.initData } }).catch(() => { });
    window.addEventListener('hashchange', route); route();
    setInterval(refreshBadge, 20000);
  }

  // ---------- layout ----------
  const isLead = () => S.me.app_role !== 'mechanic';
  const staffName = id => (S.info.staff.find(s => s.id === id) || {}).name || '';
  function frame(title, sub, body, o = {}) {
    stopPoll();
    const tabs = [['#/', 'clipboard', 'Наряды'], ['#chat', 'chat', 'Чат'], ...(isLead() ? [['#reqs', 'box', 'Запросы'], ['#accept', 'car', 'Приёмка']] : []), ['#me', 'user', 'Я']];
    const cur = o.tab || location.hash;
    $app.innerHTML = `<header class=mtop>${o.back ? `<button class=mback onclick="history.back()" aria-label="Назад">${IC('chevl')}</button>` : `<img src=/mark.png alt="">`}<div class=tt><b>${esc(title)}</b><small>${esc(sub || '')}</small></div>${o.pill ? `<span class="bd st-draft">${esc(o.pill)}</span>` : ''}</header><main>${body}</main>
<nav class=mnav>${tabs.map(([h, i, n]) => `<a href="${h}" class="${(h === '#/' && (cur === '' || cur === '#' || cur === '#/' || /^#order/.test(cur))) || (h !== '#/' && cur.startsWith(h)) ? 'on' : ''}">${IC(i)}<span>${n}</span>${h === '#chat' ? '<span class=nb id=bdg style="display:none"></span>' : ''}${h === '#reqs' ? '<span class=nb id=bdr style="display:none"></span>' : ''}</a>`).join('')}</nav>`;
    refreshBadge();
  }
  async function refreshBadge() {
    if (!S.me) return;
    try {
      const s = await api('/chats'); const b = $('#bdg'); if (b) { b.style.display = s.total ? '' : 'none'; b.textContent = s.total > 99 ? '99+' : s.total; }
      if (isLead()) { const r = await api('/partreqs'); const n = r.items.filter(x => x.status === 'new').length; const b2 = $('#bdr'); if (b2) { b2.style.display = n ? '' : 'none'; b2.textContent = n; } }
    } catch (e) { }
  }
  function stopPoll() { clearInterval(S.poll); clearInterval(S.tick); S.poll = S.tick = null; }
  function route() {
    const h = location.hash || '#/'; window.scrollTo(0, 0);
    let m;
    if ((m = /^#order\/([abw]\d+)$/.exec(h))) return viewOrder(m[1]);
    if ((m = /^#chat\/(general|[abw]\d+)$/.exec(h))) return viewChat(m[1]);
    if (h === '#chat') return viewChats();
    if (h === '#reqs') return viewReqs();
    if (h === '#accept') return viewAccept();
    if (h === '#me') return viewMe();
    if (h === '#team') return viewTeam();
    return viewOrders();
  }

  // ---------- work-order list ----------
  let ordDate = null, ordScope = null;
  async function viewOrders() {
    ordDate = ordDate || S.info.today; if (!ordScope) ordScope = isLead() ? 'all' : 'mine';
    frame(S.info.tenant.name, S.me.name + ' · ' + S.info.roleTitle, SKL, { pill: S.info.tenant.demo ? 'демо' : '' });
    const r = await act(() => api(`/orders?date=${ordDate}&scope=${ordScope}`)); if (!r) return;
    const list = r.orders, today = ordDate === S.info.today;
    const cnt = k => list.filter(o => o.status === k).length;
    const body = `<div class=hero><h1>${today ? 'Сегодня' : fdate(ordDate)}, ${list.length} ${(n => n % 10 === 1 && n % 100 !== 11 ? 'наряд' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'наряда' : 'нарядов')(list.length)}</h1><p>в работе: ${cnt('in_work')} · ждут деталь: ${cnt('wait_part')} · готово: ${cnt('done')}</p></div>
<div class=row2 style="margin-bottom:12px"><input type=date id=dt value="${ordDate}">${isLead() ? `<select id=sc><option value=all ${ordScope === 'all' ? 'selected' : ''}>Все наряды</option><option value=mine ${ordScope === 'mine' ? 'selected' : ''}>Только мои</option></select>` : '<div></div>'}</div>
${list.length ? list.map(o => `<a class="card ord" href="#order/${o.ref}"><div style="display:flex;justify-content:space-between;gap:8px"><span class=t>${esc(o.title)}</span><span class="tm">${IC('clock','sm')}${esc(o.time || '')}</span></div>
<div class=s>${esc([o.car, o.plate].filter(Boolean).join(' · '))}${o.client ? ' · ' + esc(o.client) : ''}</div>
<div class=meta><span class="bd dot ${SC(o.status)}">${esc(o.statusText)}</span>${o.running ? '<span class=run>идёт работа</span>' : ''}<span class=s>норма ${hm(o.norm_min || 0) || '—'}</span>${o.assignee_name ? `<span class=s>· ${esc(o.assignee_name)}</span>` : isLead() ? '<span class="bd dot st-toorder">не назначен</span>' : ''}</div>
${(o.counts.preq || o.counts.extras) ? `<div class=meta>${o.counts.preq ? `<span class="bd dot st-new">запрос детали</span>` : ''}${o.counts.extras ? `<span class="bd dot st-pending">доп. работы ждут клиента</span>` : ''}</div>` : ''}</a>`).join('')
        : `${EMP('empty-orders', 'На эту дату нарядов нет.')}`}`;
    frame(S.info.tenant.name, S.me.name + ' · ' + S.info.roleTitle, body, { pill: S.info.tenant.demo ? 'демо' : '' });
    $('#dt').onchange = e => { ordDate = e.target.value || S.info.today; viewOrders(); };
    const sc = $('#sc'); if (sc) sc.onchange = e => { ordScope = e.target.value; viewOrders(); };
  }

  // ---------- work order ----------
  async function viewOrder(ref) {
    frame('Наряд', '', SKL, { back: true, tab: '#/' });
    const d = await act(() => api('/order/' + ref)); if (!d) return;
    const o = d.order, lead = isLead(), mine = o.assignee_id === S.me.id || lead;
    const T = { fact: o.fact_sec, at: Date.now(), running: o.running && o.running.staff_id === S.me.id, any: !!o.running };
    const kindName = { before: 'до', after: 'после', damage: 'повреждение', other: '' };
    const checkBlock = (kind, title) => {
      const st = d.check[kind] || {}; return `<div class="card ck"><h2>${title}</h2>${S.info.checklists[kind].map(([g, items]) => `<h3>${esc(g)}</h3>${items.map(([k, n]) => { const c = st[k] || {}; return `<div class=ckitem data-k="${kind}:${k}"><div class=n>${esc(n)}</div><div class=st4>${[['ok', 'check'], ['warn', 'alert'], ['bad', 'x'], ['na', 'minus']].map(([s, l]) => `<button class="${s} ${c.state === s ? 'on' : ''}" data-s=${s} aria-label="${s}">${IC(l)}</button>`).join('')}</div>${c.state && c.state !== 'ok' && c.state !== 'na' || c.note ? `<input placeholder="Комментарий" value="${esc(c.note || '')}" data-note>` : ''}</div>`; }).join('')}`).join('')}</div>`;
    };
    const pct = o.norm_min ? Math.min(100, Math.round(o.fact_sec / 60 / o.norm_min * 100)) : 0, over = o.norm_min && o.fact_sec / 60 > o.norm_min;
    const body = `<div class=card><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div><div class=ord style="font-weight:800;font-size:18px">${esc(o.title)}</div><div class=muted>${esc([o.car, o.plate].filter(Boolean).join(' · '))}</div></div><span class="bd dot ${SC(o.status)}">${esc(o.statusText)}</span></div>
${o.client ? `<div class=kv><span>Клиент</span><span>${esc(o.client)}${o.phone ? ` · <a href="tel:${esc(o.phone.replace(/[^\d+]/g, ''))}">${esc(o.phone)}</a>` : ''}</span></div>` : ''}
<div class=kv><span>Дата и время</span><span>${fdate(o.date)} ${esc(o.time || '')}</span></div><div class=kv><span>Норма</span><span>${hm(o.norm_min || 0) || '—'}</span></div>
${o.comment ? `<div class=kv><span>Комментарий</span><span style="text-align:right;max-width:65%">${esc(o.comment)}</span></div>` : ''}
${d.accept ? `<div class=kv><span>Пробег / топливо</span><span>${d.accept.mileage || '—'} км · ${esc(d.accept.fuel || '—')}</span></div>` : ''}
<div class=kv><span>Исполнитель</span><span>${esc(o.assignee_name || '—')}</span></div>
${lead ? `<label>Назначить исполнителя</label><select id=asg><option value="">— не назначен —</option>${S.info.staff.map(s => `<option value=${s.id} ${s.id === o.assignee_id ? 'selected' : ''}>${esc(s.name)} (${esc(S.info.roleTitles[s.app_role])})</option>`).join('')}</select>` : ''}
<div class=btnrow><a class="btn ghost" href="#chat/${o.ref}">${IC('chat')}Чат наряда</a></div></div>
${mine ? `<div class="card timer"><div class=norm>Факт по нормо-часам</div><div class=big id=tm>${hms(o.fact_sec)}</div><div class="bar${over ? ' over' : ''}"><i style="width:${pct}%"></i></div><div class=norm>норма ${hm(o.norm_min || 0) || '—'}${over ? ' · превышение' : ''}</div>
<div class=btnrow>${T.running ? `<button class="btn danger lg" id=tstop>${IC('stop')}Стоп</button>` : `<button class="btn ok lg" id=tstart ${T.any ? 'disabled' : ''}>${IC('play')}Старт работы</button>`}</div>${T.any && !T.running ? `<p class="muted small">Сейчас работу ведёт ${esc(staffName(o.running.staff_id))}</p>` : ''}
<div class=btnrow><button class="btn ghost" data-st=wait_part>Жду деталь</button><button class="btn ghost" data-st=in_work>В работе</button><button class="btn ok" data-st=done ${o.status === 'done' ? 'disabled' : ''}>${IC('check')}Готово</button></div></div>` : ''}
${o.kind === 'accept' || lead ? checkBlock('accept', IC('car') + 'Чек-лист приёмки') : ''}
${checkBlock('inspect', IC('search') + 'Чек-лист осмотра')}
<div class=card><h2>Фото и видео</h2><div class=up3><label class=btn>${IC('camera')}До<input type=file accept="image/*,video/*" capture=environment data-up=before multiple></label><label class=btn>${IC('camera')}После<input type=file accept="image/*,video/*" capture=environment data-up=after multiple></label><label class="btn ghost">${IC('plus')}Ещё<input type=file accept="image/*,video/*,application/pdf" data-up=other multiple></label></div>
${lead && o.kind === 'accept' ? `<div class=up3 style="margin-top:6px"><label class="btn outline" style="grid-column:1/-1">${IC('camera')}Фото повреждений<input type=file accept="image/*" capture=environment data-up=damage multiple></label></div>` : ''}
<div class=gal>${d.media.map(m => `<div class=it data-m=${m.id}>${m.mime.startsWith('video') ? `<video src="${A}/media/${m.id}" controls playsinline preload=metadata></video>` : m.mime.startsWith('image') ? `<a href="${A}/media/${m.id}" target=_blank><img loading=lazy src="${A}/media/${m.id}"></a>` : `<a href="${A}/media/${m.id}" target=_blank style="display:flex;height:100%;align-items:center;justify-content:center">PDF</a>`}${kindName[m.kind] ? `<span class=k>${kindName[m.kind]}</span>` : ''}</div>`).join('') || '<div class="muted small" style="grid-column:1/-1">Пока нет фото и видео «до/после».</div>'}</div></div>
<div class=card><h2>${IC('box')}Запрос детали со склада</h2><input id=pq placeholder="Название или артикул, например «колодки Duster»" autocomplete=off><div id=pqres></div><div class=row2><input id=pqn placeholder="Наименование" ><input id=pqq type=number min=1 value=1 inputmode=decimal></div><input id=pqnote placeholder="Комментарий (необязательно)" style="margin-top:8px"><div class=btnrow><button class="btn block" id=pqgo>Запросить</button></div>
<div class=lst>${d.partreqs.map(p => `<div class=it><div class=g><b>${esc(p.name)}</b> × ${p.qty}<div class="muted small">${esc(p.article || '')} ${esc(p.result_note || '')}</div></div><span class="bd dot ${SC(p.status)}">${{ new: 'запрошено', issued: 'выдано', rejected: 'отказ', ordered: 'заказано' }[p.status]}</span></div>`).join('')}</div></div>
${lead || d.extras.length ? `<div class=card><h2>${IC('plus')}Дополнительные работы</h2>${lead ? `<input id=xt placeholder="Что нужно сделать дополнительно"><div class=row2 style="margin-top:8px"><input id=xa type=number inputmode=numeric placeholder="Сумма, ₽"><button class="btn" id=xgo>Согласовать с клиентом</button></div><p class="muted small">Клиент получит ссылку для согласования, либо отметьте решение вручную после звонка.</p>` : ''}
<div class=lst>${d.extras.map(x => `<div class=it><div class=g><b>${esc(x.text)}</b><div>${fmtMoney(x.amount)} ${x.via ? `<span class="muted small">· ${esc(x.via)}</span>` : ''}</div>${x.status === 'pending' && lead ? `<div class=linkbox>${esc(x.link)}</div><div class=btnrow><button class="btn sm ghost" data-copy="${esc(x.link)}">Скопировать ссылку</button><button class="btn sm ok" data-dec=${x.id} data-v=1>Согласен (по телефону)</button><button class="btn sm danger" data-dec=${x.id} data-v=0>Отказ</button></div>` : ''}</div><span class="bd dot ${SC(x.status)}">${{ pending: 'ждём клиента', approved: 'согласовано', declined: 'отказ' }[x.status]}</span></div>`).join('')}</div></div>` : ''}`;
    frame(o.plate || o.car || 'Наряд', o.title, body, { back: true, tab: '#/', pill: o.statusText });
    if (T.running || o.fact_sec) S.tick = setInterval(() => { const e = $('#tm'); if (!e) return; const add = T.running ? (Date.now() - T.at) / 1000 : 0; e.textContent = hms(T.fact + add); }, 1000);
    const re = () => viewOrder(ref);
    if ($('#tstart')) $('#tstart').onclick = () => act(() => api(`/order/${ref}/timer`, { method: 'POST', body: { action: 'start' } }), 'Работа начата').then(re);
    if ($('#tstop')) $('#tstop').onclick = () => act(() => api(`/order/${ref}/timer`, { method: 'POST', body: { action: 'stop' } }), 'Остановлено').then(re);
    $$('[data-st]').forEach(b => b.onclick = () => { if (b.dataset.st === 'done' && !confirm('Отметить наряд готовым? Таймер остановится.')) return; act(() => api(`/order/${ref}/status`, { method: 'POST', body: { status: b.dataset.st } }), 'Статус обновлён').then(re); });
    if ($('#asg')) $('#asg').onchange = e => act(() => api(`/order/${ref}/assign`, { method: 'POST', body: { staff_id: e.target.value } }), 'Назначено').then(re);
    $$('.ckitem').forEach(el => { const [kind, key] = el.dataset.k.split(':'); const send = (state, note) => act(() => api(`/order/${ref}/check`, { method: 'POST', body: { kind, key, state, note } }));
      $$('.st4 button', el).forEach(b => b.onclick = async () => { const note = $('[data-note]', el) ? $('[data-note]', el).value : ''; await send(b.dataset.s, note); $$('.st4 button', el).forEach(x => x.classList.toggle('on', x === b)); if ((b.dataset.s === 'warn' || b.dataset.s === 'bad') && !$('[data-note]', el)) { const i = document.createElement('input'); i.placeholder = 'Комментарий'; i.dataset.note = 1; i.onchange = () => send(b.dataset.s, i.value); el.appendChild(i); i.focus(); } });
      const ni = $('[data-note]', el); if (ni) ni.onchange = () => { const on = $('.st4 button.on', el); if (on) send(on.dataset.s, ni.value); };
    });
    $$('[data-up]').forEach(inp => inp.onchange = async () => { const files = [...inp.files]; if (!files.length) return; toast('Загрузка…'); const fd = new FormData(); fd.append('kind', inp.dataset.up); for (const f of files) fd.append('files', await prep(f)); await act(() => api(`/order/${ref}/media`, { method: 'POST', body: fd }), 'Загружено'); re(); });
    // part request
    let to; $('#pq').oninput = e => { clearTimeout(to); const q = e.target.value.trim(); if (q.length < 2) { $('#pqres').innerHTML = ''; return; } to = setTimeout(async () => { try { const r = await api('/parts/search?q=' + encodeURIComponent(q)); $('#pqres').innerHTML = r.items.length ? `<div class=sug>${r.items.map((x, i) => `<div data-i=${i}><b>${esc(x.brand)} ${esc(x.article)}</b> ${esc(x.name)}<div class="muted small">на складе: ${x.qty == null ? '—' : x.qty}${x.price ? ' · ' + fmtMoney(x.price) : ''}</div></div>`).join('')}</div>` : '<div class="muted small" style="margin:6px 0">На складе не найдено, можно запросить закупку вручную.</div>'; $$('.sug div').forEach(d => d.onclick = () => { const x = r.items[+d.dataset.i]; $('#pqn').value = [x.brand, x.name].filter(Boolean).join(' '); $('#pqn').dataset.article = x.article; $('#pqres').innerHTML = ''; }); } catch (e2) { } }, 300); };
    $('#pqgo').onclick = () => { const name = $('#pqn').value.trim() || $('#pq').value.trim(); act(() => api(`/order/${ref}/partreq`, { method: 'POST', body: { name, article: $('#pqn').dataset.article || '', qty: $('#pqq').value, note: $('#pqnote').value } }), 'Запрос отправлен').then(re); };
    if ($('#xgo')) $('#xgo').onclick = () => act(() => api(`/order/${ref}/extra`, { method: 'POST', body: { text: $('#xt').value, amount: $('#xa').value } }), 'Создано, скопируйте ссылку клиенту').then(re);
    $$('[data-copy]').forEach(b => b.onclick = () => { navigator.clipboard && navigator.clipboard.writeText(b.dataset.copy).then(() => toast('Ссылка скопирована')).catch(() => toast('Выделите и скопируйте ссылку вручную')); });
    $$('[data-dec]').forEach(b => b.onclick = () => act(() => api(`/extra/${b.dataset.dec}/decide`, { method: 'POST', body: { approve: b.dataset.v === '1', via: 'по телефону' } }), 'Записано').then(re));
  }
  // compress photos before upload (videos and PDFs are left untouched)
  function prep(file) {
    return new Promise(res => {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 400 * 1024) return res(file);
      const img = new Image(), u = URL.createObjectURL(file);
      img.onload = () => { const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); c.toBlob(b => res(b ? new File([b], (file.name || 'photo').replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file), 'image/jpeg', .82); };
      img.onerror = () => res(file); img.src = u;
    });
  }

  // ---------- part requests (stock) ----------
  async function viewReqs() {
    frame('Запросы деталей', 'со склада', SKL);
    const r = await act(() => api('/partreqs')); if (!r) return;
    const body = `<h1 class=pg>Запросы деталей</h1>${r.items.length ? r.items.map(p => `<div class=card><div style="display:flex;justify-content:space-between;gap:8px"><div><b>${esc(p.name)}</b> × ${p.qty}<div class="muted small">${esc(p.who)} · ${esc(p.plate || p.ref)} · ${esc(p.article || 'без артикула')}</div>${p.note ? `<div class=small>${esc(p.note)}</div>` : ''}${p.result_note ? `<div class="small muted">${esc(p.result_note)}</div>` : ''}</div><span class="bd dot ${SC(p.status)}">${{ new: 'запрошено', issued: 'выдано', rejected: 'отказ', ordered: 'заказано' }[p.status]}</span></div>
${(p.status === 'new' || p.status === 'ordered') ? `<div class=btnrow><button class="btn sm ok" data-a=issue data-id=${p.id}>Выдать</button>${p.status === 'new' ? `<button class="btn sm ghost" data-a=order data-id=${p.id}>Заказать</button>` : ''}<button class="btn sm danger" data-a=reject data-id=${p.id}>Отказ</button><a class="btn sm ghost" href="#order/${p.ref}">Наряд</a></div>` : ''}</div>`).join('') : EMP('empty-requests', 'Запросов пока нет.')}`;
    frame('Запросы деталей', 'со склада', body);
    $$('[data-a]').forEach(b => b.onclick = () => { const a = b.dataset.a; const note = a === 'reject' ? prompt('Причина отказа') || '' : ''; act(() => api('/partreq/' + b.dataset.id, { method: 'POST', body: { action: a, note, skipStock: a === 'issue' && confirm('Списать со склада автоматически? ОК: да, Отмена: выдать без списания') ? false : a === 'issue' } }), 'Готово').then(viewReqs); });
  }

  // ---------- car intake ----------
  async function viewAccept() {
    frame('Приёмка авто', 'новый приём', `<h1 class=pg>Приёмка авто</h1><div class=card><label>Госномер</label><input id=ap placeholder="А022АА00" autocapitalize=characters><label>Марка и модель</label><input id=ac placeholder="Kia Rio"><div class=row2><div><label>Клиент</label><input id=an></div><div><label>Телефон</label><input id=aph type=tel></div></div>
<div class=row2><div><label>Пробег, км</label><input id=am type=number inputmode=numeric></div><div><label>Топливо</label><select id=af><option>пусто</option><option>1/4</option><option>1/2</option><option>3/4</option><option>полный</option></select></div></div><label>Жалобы клиента</label><textarea id=acm rows=3 placeholder="Что беспокоит, что просит сделать"></textarea>
<label>Норма на работы, мин</label><input id=anm type=number inputmode=numeric placeholder="например, 90"><div class=btnrow><button class="btn block" id=ago>Принять авто</button></div><p class="muted small">После приёма откроется наряд: добавьте фото повреждений, заполните чек-лист и назначьте исполнителя.</p></div>`, { tab: '#accept' });
    $('#ago').onclick = async () => { const r = await act(() => api('/accept', { method: 'POST', body: { plate: $('#ap').value, car: $('#ac').value, client: $('#an').value, phone: $('#aph').value, mileage: $('#am').value, fuel: $('#af').value, complaint: $('#acm').value, norm_min: $('#anm').value } }), 'Авто принято'); if (r) location.hash = '#order/' + r.ref; };
  }

  // ---------- chats ----------
  async function viewChats() {
    frame('Чат команды', S.info.tenant.name, SKL);
    const r = await act(() => api('/chats')); if (!r) return;
    frame('Чат команды', S.info.tenant.name, `<h1 class=pg>Чаты</h1>${r.chats.map(c => `<a class="card chatrow" href="#chat/${c.chat}"><div class=av>${IC(c.chat === 'general' ? 'users' : 'car')}</div><div class=g><b>${esc(c.title)}</b><span>${c.last ? (c.last.staff_id ? esc(staffName(c.last.staff_id).split(' ')[0]) + ': ' : '') + esc(c.last.text || '[вложение]') : 'Сообщений пока нет'}</span></div>${c.unread ? `<span class=un>${c.unread}</span>` : ''}</a>`).join('')}<p class="muted small">Чат наряда открывается из карточки наряда. Упомяните коллегу через @имя: он получит уведомление в Telegram.</p>`);
  }
  async function viewChat(chat) {
    stopPoll();
    const title = chat === 'general' ? 'Общий чат СТО' : 'Чат наряда';
    $app.innerHTML = `<header class=mtop><button class=mback onclick="history.back()" aria-label="Назад">${IC('chevl')}</button><div class=tt><b id=ct>${esc(title)}</b><small>${esc(S.info.tenant.name)}</small></div></header><div class=chatwrap><div class=msgs id=msgs></div><div id=mn></div><div class=compose><label class=ic style="margin:0">${IC('clip')}<input type=file id=cf accept="image/*,video/*,application/pdf" multiple hidden></label><button class=ic id=at aria-label="Упомянуть">${IC('at')}</button><textarea id=ci rows=1 placeholder="Сообщение"></textarea><button class="ic send" id=cs aria-label="Отправить">${IC('send')}</button></div></div>`;
    if (chat !== 'general') api('/order/' + chat).then(d => { $('#ct').textContent = (d.order.plate || d.order.car || chat) + ' · ' + d.order.title; }).catch(() => { });
    let last = 0, files = [];
    const mine = id => id === S.me.id;
    const fmt = t => esc(t).replace(/@([А-Яа-яЁёA-Za-z]+)/g, '<span class=mn>@$1</span>');
    const draw = (ms, replace) => {
      const box = $('#msgs'); if (!box) return; const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 120; if (replace) box.innerHTML = '';
      ms.forEach(m => { last = Math.max(last, m.id); const d = document.createElement('div'); d.className = 'msg' + (m.sys ? ' sys' : mine(m.staff_id) ? ' me' : '');
        d.innerHTML = m.sys ? esc(m.text) : `${mine(m.staff_id) ? '' : `<div class=w>${esc(staffName(m.staff_id) || 'Сотрудник')}</div>`}${fmt(m.text || '')}${m.media.map(f => f.mime.startsWith('video') ? `<video src="${A}/media/${f.id}" controls playsinline preload=metadata></video>` : f.mime.startsWith('image') ? `<a href="${A}/media/${f.id}" target=_blank><img loading=lazy src="${A}/media/${f.id}"></a>` : `<a href="${A}/media/${f.id}" target=_blank>${IC('doc')} ${esc(f.orig || 'файл')}</a>`).join('')}<div class=ts>${ftime(m.ts)}</div>`; box.appendChild(d); });
      if (replace || atEnd) box.scrollTop = box.scrollHeight;
    };
    const first = await act(() => api('/chat/' + chat)); if (!first) return; draw(first.messages, true);
    S.poll = setInterval(async () => { try { const r = await api(`/chat/${chat}?after=${last}`); if (r.messages.length) draw(r.messages); } catch (e) { } }, 4000);
    const ci = $('#ci'); ci.oninput = () => { ci.style.height = 'auto'; ci.style.height = Math.min(110, ci.scrollHeight) + 'px'; const m = /@([А-Яа-яЁёA-Za-z]*)$/.exec(ci.value); showMen(m ? m[1] : null); };
    function showMen(q) { const box = $('#mn'); if (q == null) { box.innerHTML = ''; return; } const list = S.info.staff.filter(s => s.id !== S.me.id && s.name.toLowerCase().startsWith(q.toLowerCase()) || (q === '' && s.id !== S.me.id)); box.innerHTML = list.length ? `<div class=mentions>${list.map(s => `<span data-n="${esc(s.name.split(/[\s(]/)[0])}">${esc(s.name)}</span>`).join('')}</div>` : ''; $$('[data-n]', box).forEach(sp => sp.onclick = () => { ci.value = ci.value.replace(/@([А-Яа-яЁёA-Za-z]*)$/, '') + '@' + sp.dataset.n + ' '; box.innerHTML = ''; ci.focus(); }); }
    $('#at').onclick = () => { ci.value += (ci.value && !/\s$/.test(ci.value) ? ' ' : '') + '@'; ci.focus(); showMen(''); };
    $('#cf').onchange = e => { files = [...e.target.files]; toast(files.length ? 'Вложений: ' + files.length : ''); };
    const send = async () => { const text = ci.value.trim(); if (!text && !files.length) return; const fd = new FormData(); fd.append('text', text); for (const f of files) fd.append('files', await prep(f)); $('#cs').disabled = true;
      const r = await act(() => api('/chat/' + chat, { method: 'POST', body: fd })); $('#cs').disabled = false; if (r) { ci.value = ''; ci.style.height = 'auto'; files = []; $('#cf').value = ''; $('#mn').innerHTML = ''; const n = await api(`/chat/${chat}?after=${last}`).catch(() => ({ messages: [] })); draw(n.messages); } };
    $('#cs').onclick = send; ci.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && window.innerWidth > 760) { e.preventDefault(); send(); } };
  }

  // ---------- profile, earnings ----------
  let earn = null;
  async function viewMe() {
    frame('Я', S.me.name, SKL);
    const now = new Date(), pad = n => String(n).padStart(2, '0'), iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    earn = earn || { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to: S.info.today, staff: S.me.id };
    const r = await act(() => api(`/earnings?from=${earn.from}&to=${earn.to}&staff=${earn.staff}`)); if (!r) return; const e = r.data;
    const body = `<div class=hero><h1>${esc(S.me.name)}</h1><p>${esc(S.info.roleTitle)} · ${esc(S.info.tenant.name)}</p></div>
<div class=card><h2>${IC('wallet')}Заработок за период</h2>${isLead() ? `<label>Сотрудник</label><select id=es>${S.info.staff.map(s => `<option value=${s.id} ${s.id === earn.staff ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>` : ''}
<div class=row2><div><label>С</label><input type=date id=ef value="${earn.from}"></div><div><label>По</label><input type=date id=et value="${earn.to}"></div></div>
<div class=big2 style="margin-top:12px">${fmtMoney(e.amount != null ? e.amount : e.total)}</div>
<div class=kv><span>Закрыто нарядов</span><b>${e.orders != null ? e.orders : '—'}</b></div><div class=kv><span>Нормо-часов закрыто</span><b>${e.normHours != null ? e.normHours : '—'}</b></div><div class=kv><span>Факт по таймеру, ч</span><b>${e.factHours != null ? e.factHours : '—'}</b></div>${e.rate != null ? `<div class=kv><span>Ставка за нормо-час</span><b>${fmtMoney(e.rate)}</b></div>` : ''}
<p class="muted small">${e.source === 'payroll' ? 'Расчёт из модуля зарплат.' : esc(e.note || '')}</p></div>
${isLead() ? `<a class="card chatrow" href="#team"><div class=av>${IC('users')}</div><div class=g><b>Команда и приглашения</b><span>добавить сотрудника, выдать ссылку входа, роли</span></div></a>` : ''}
${S.info.tgBot && !S.info.tgBound ? `<div class=card><b>Уведомления в Telegram</b><p class="muted small">Откройте это приложение из Telegram-бота СТО, и уведомления о нарядах, запросах и упоминаниях будут приходить в чат с ботом.</p></div>` : ''}
<div class=card><b>Добавить на экран телефона</b><p class="muted small">Откройте эту страницу в браузере телефона и выберите «Добавить на главный экран»: приложение будет работать как обычное, без Telegram.</p></div>
${S.info.canSwitch ? `<div class=card><h2>Демо: войти как</h2><div class=btnrow>${S.info.staff.map(s => `<button class="btn sm ghost" data-sw=${s.id}>${esc(s.name.split(' (')[0])}<br><small>${esc(S.info.roleTitles[s.app_role])}</small></button>`).join('')}</div></div>` : ''}
<div class=btnrow><a class="btn ghost" href="/sto/logout" onclick="return confirm('Выйти из приложения?')">Выйти</a></div>`;
    frame('Я', S.me.name, body, { tab: '#me' });
    const up = () => { earn.from = $('#ef').value; earn.to = $('#et').value; if ($('#es')) earn.staff = +$('#es').value; viewMe(); };
    ['ef', 'et', 'es'].forEach(i => { if ($('#' + i)) $('#' + i).onchange = up; });
    $$('[data-sw]').forEach(b => b.onclick = () => act(() => api('/demo-switch', { method: 'POST', body: { staff_id: +b.dataset.sw } })).then(r => { if (r) { earn = null; location.hash = '#/'; location.reload(); } }));
  }
  async function viewTeam() {
    frame('Команда', 'приглашения', SKL, { back: true, tab: '#me' });
    const r = await act(() => api('/team')); if (!r) return;
    const body = `<h1 class=pg>Команда</h1><div id=flash></div>${r.staff.map(s => `<div class=card><div style="display:flex;justify-content:space-between;align-items:center"><div><b>${esc(s.name)}</b><div class="muted small">${s.tg ? 'Telegram привязан' : 'Telegram не привязан'}${s.phone ? ' · ' + esc(s.phone) : ''}</div></div><span class="bd info">${esc(S.info.roleTitles[s.app_role])}</span></div>
<div class=row2 style="margin-top:8px">${s.app_role === 'manager' ? '<div></div>' : `<select data-role=${s.id}><option value=mechanic ${s.app_role === 'mechanic' ? 'selected' : ''}>Механик</option><option value=receiver ${s.app_role === 'receiver' ? 'selected' : ''}>Мастер-приёмщик</option></select>`}<input type=number placeholder="₽ за нормо-час" value="${s.rate || ''}" data-rate=${s.id} inputmode=numeric></div>
<div class=btnrow><button class="btn sm ghost" data-inv=${s.id}>Ссылка для входа</button></div></div>`).join('')}
<div class=card><h2>Пригласить сотрудника</h2><label>Имя</label><input id=in placeholder="Фамилия Имя"><div class=row2><div><label>Роль</label><select id=ir><option value=mechanic>Механик</option><option value=receiver>Мастер-приёмщик</option></select></div><div><label>Телефон</label><input id=ip type=tel></div></div><div class=btnrow><button class="btn block" id=igo>Создать приглашение</button></div></div>`;
    frame('Команда', 'приглашения', body, { back: true, tab: '#me' });
    const show = j => { $('#flash').innerHTML = `<div class=card><div class=okmsg style="margin-top:0">Приглашение готово (одноразовое, 24 часа)</div><div class=linkbox>${esc(j.url)}</div>${j.tgUrl ? `<div class=linkbox>Telegram: ${esc(j.tgUrl)}</div>` : ''}<p class="small muted">Код: <b>${esc(j.code)}</b>. Отправьте сотруднику ссылку: она откроет приложение (в Telegram или в браузере).</p><div class=btnrow><button class="btn sm ghost" id=cp>Скопировать</button></div></div>`; $('#cp').onclick = () => navigator.clipboard && navigator.clipboard.writeText(j.url).then(() => toast('Скопировано')); window.scrollTo(0, 0); };
    $$('[data-inv]').forEach(b => b.onclick = async () => { const j = await act(() => api('/team/invite', { method: 'POST', body: { staff_id: +b.dataset.inv } })); if (j) show(j); });
    $$('[data-role]').forEach(s => s.onchange = () => act(() => api('/team/role', { method: 'POST', body: { staff_id: +s.dataset.role, app_role: s.value } }), 'Роль изменена'));
    $$('[data-rate]').forEach(i => i.onchange = () => act(() => api('/team/rate', { method: 'POST', body: { staff_id: +i.dataset.rate, rate: i.value } }), 'Ставка сохранена'));
    $('#igo').onclick = async () => { const j = await act(() => api('/team/invite', { method: 'POST', body: { name: $('#in').value, app_role: $('#ir').value, phone: $('#ip').value } })); if (j) show(j); };
  }
  boot();
})();
