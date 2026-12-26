/* ALPARTA Auto Shop · Work orders: cabinet UI (no build step). Routes via #: orders, o/<id>, norms, rates, payroll, cars, me */
(function () {
  const root = document.getElementById('wo'), BASE = root.dataset.base, API = BASE + '/api/wo';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => (Math.round((+n || 0) * 100) / 100).toLocaleString('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const rub = n => money(n) + ' ₽';
  const rd = s => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + '.' + m[2] + '.' + m[1] : ''; };
  const $ = (s, r) => (r || root).querySelector(s);
  // Disabled-control attributes with a tooltip that explains why the action is unavailable (one place for all work-order buttons)
  const offHint = (off, why) => off ? ' disabled title="' + esc(why) + '"' : '';
  let B = null, view = null;
  const api = (path, o) => fetch(API + path, o ? { method: o.method || 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(o.body || {}) } : {}).then(r => r.json().catch(() => ({ ok: false, error: 'Ошибка ответа' })));
  const get = path => api(path), post = (path, body) => api(path, { body }), put = (path, body) => api(path, { method: 'PUT', body }), del = path => api(path, { method: 'DELETE' });
  const IC = (n, c) => `<svg class="i${c ? ' ' + c : ''}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  function toast(msg, err) { if (window.stoToast) return window.stoToast(msg, err ? 'err' : 'ok'); const t = document.createElement('div'); t.className = 'toasts'; t.innerHTML = '<div class="toast ' + (err ? 'err' : 'ok') + '"></div>'; t.firstChild.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), err ? 4500 : 2200); }
  const SK = '<div class="sk b"></div><div class="sk b" style="margin-top:12px"></div><div class="sk b" style="margin-top:12px"></div>';
  const EMPTY = (img, h, p) => `<div class="empty" style="grid-column:1/-1"><img src="/sto/design/img/${img}.webp" alt=""><h3>${h}</h3><p>${p || ''}</p></div>`;
  const done = (r, okMsg) => { if (r && r.ok === false) { toast(r.error || 'Ошибка', true); return false; } if (okMsg) toast(okMsg); if (r && r.warning) toast(r.warning, true); return true; };
  const isM = () => B.role === 'master';
  const stName = s => (B.statuses.find(x => x.id === s) || {}).name || s;
  const stChip = s => `<span class="bd dot st-${esc(s)}">${esc(stName(s))}</span>`;
  const apChip = a => a === 'approved' ? '' : `<span class="bd sm ${{ draft: 'st-draft', pending: 'st-approval', rejected: 'st-rejected' }[a] || 'st-draft'}">${{ draft: 'не согласовано', pending: 'ждёт клиента', rejected: 'отказ' }[a] || a}</span>`;
  // part line status: reserve / to order / ordered / arrived / client's
  const partBadge = p => p.source === 'stock' ? '<span class="bd sm st-reserve">Резерв</span>' : p.source === 'order' ? (p.supplier ? '<span class="bd sm st-ordered">Заказано</span>' : '<span class="bd sm st-toorder">К заказу</span>') : p.source === 'client' ? '<span class="bd sm st-draft">Клиента</span>' : '<span class="bd sm st-draft">Прочее</span>';
  const mastersOpt = (sel, empty) => `<option value="">${empty || '— не назначен —'}</option>` + B.masters.filter(m => m.active || m.id == sel).map(m => `<option value="${m.id}" ${m.id == sel ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
  const plate = p => p ? `<span class="wo-plate">${esc(p)}</span>` : '';
  function modal(html, onMount) { const m = document.createElement('div'); m.className = 'modal-bg open'; m.innerHTML = '<div class="modal wo-md">' + html + '</div>'; m.onclick = e => { if (e.target === m) m.remove(); }; document.body.appendChild(m); if (onMount) onMount(m); return m; }
  const closeModal = m => m && m.remove();
  function val(el, n) { const e = el.querySelector('[name=' + n + ']'); return e ? e.value : undefined; }
  function form(el) { const o = {}; el.querySelectorAll('[name]').forEach(e => { o[e.name] = e.type === 'checkbox' ? e.checked : e.value; }); return o; }

  // ---------- finger signature ----------
  function sigPad(canvas) {
    const cx = canvas.getContext('2d'); cx.lineWidth = 5; cx.lineCap = 'round'; cx.strokeStyle = '#14205a'; let dr = false, dirty = false;
    const pos = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height]; };
    canvas.onpointerdown = e => { dr = true; canvas.setPointerCapture(e.pointerId); const [x, y] = pos(e); cx.beginPath(); cx.moveTo(x, y); e.preventDefault(); };
    canvas.onpointermove = e => { if (!dr) return; const [x, y] = pos(e); cx.lineTo(x, y); cx.stroke(); dirty = true; e.preventDefault(); };
    canvas.onpointerup = canvas.onpointercancel = () => { dr = false; };
    return { clear() { cx.clearRect(0, 0, canvas.width, canvas.height); dirty = false; }, empty: () => !dirty, png: () => canvas.toDataURL('image/png') };
  }

  // ---------- skeleton ----------
  const TABS = [['orders', 'Наряды', 0], ['norms', 'Нормо-часы', 1], ['rates', 'Расценки', 1], ['payroll', 'Зарплата', 1], ['cars', 'Автомобили', 1], ['fields', 'Поля наряда', 1], ['me', 'Мой отчёт', 0]];
  function shell(tab, html, hero) {
    root.innerHTML = `<div class="pagehead"><div><h1>Заказ-наряды</h1><p>${esc(B.tenantName || '')} · приёмка, работы по нормо-часам, согласование с клиентом, оплата, зарплата механиков</p></div></div><div class="kpis" id="kpis">${hero || ''}</div>
<div class="tabs">${TABS.filter(t => !(isM() && t[2])).map(t => `<a href="#${t[0]}" class="${tab === t[0] ? 'on' : ''}">${t[1]}</a>`).join('')}</div><div id="body">${html}</div>`;
  }
  async function kpis() {
    if (isM()) return; const s = await get('/summary'); if (!s.ok) return; const el = $('#kpis'); if (!el) return;
    const act = ['accepted', 'diagnostics', 'approval', 'in_work', 'ready'].reduce((a, k) => a + ((s.byStatus[k] || {}).n || 0), 0);
    const K = (ic, cl, l, v, sub, href) => `<${href ? 'a href="' + href + '"' : 'div'} class="kpi"><div class="kh"><span class="ico-box ${cl}">${IC(ic)}</span>${l}</div><div class="kv num">${v}</div><div class="ks">${sub}</div></${href ? 'a' : 'div'}>`;
    el.innerHTML = K('wrench', '', 'В работе сейчас', act, 'нарядов в цехе', '#orders') + K('ruble', 'ok', 'Выдано за месяц', money(s.issued.sum) + '<small>₽</small>', s.issued.n + ' нар.') + K('alert', 'warn', 'Долги клиентов', money(s.debt.sum) + '<small>₽</small>', s.debt.n + ' нар. к оплате', '#orders');
  }

  // ---------- order list ----------
  async function pageOrders() {
    const st = view.filter || 'active', q = view.q || '';
    shell('orders', `<div class="wo-bar"><div class="wo-find">${IC('search')}<input id="q" placeholder="Номер, клиент, госномер, телефон" value="${esc(q)}"></div>${isM() ? '' : `<button class="btn" id="new">${IC('plus')}Новый наряд</button>`}</div><div class="wo-chips" id="chips"></div><div id="list" class="wo-list">${SK}</div>`);
    kpis();
    const chips = [['active', 'Активные'], ['request', 'Заявка'], ['accepted', 'Приёмка'], ['diagnostics', 'Диагностика'], ['approval', 'Согласование'], ['in_work', 'В работе'], ['ready', 'Готово'], ['issued', 'Выданные'], ['debt', 'Долги'], ['all', 'Все']];
    $('#chips').innerHTML = chips.map(c => `<a class="wo-chip ${st === c[0] ? 'on' : ''}" data-f="${c[0]}">${c[1]}</a>`).join('');
    $('#chips').onclick = e => { const f = e.target.dataset && e.target.dataset.f; if (f) { view.filter = f; pageOrders(); } };
    let tm; $('#q').oninput = e => { clearTimeout(tm); tm = setTimeout(() => { view.q = e.target.value; loadList(); }, 250); };
    if ($('#new')) $('#new').onclick = () => newOrder();
    loadList();
    async function loadList() {
      const f = view.filter || 'active', p = new URLSearchParams(); if (f === 'active') p.set('active', '1'); else if (f === 'debt') { p.set('unpaid', '1'); p.set('status', 'ready,issued'); } else if (f !== 'all') p.set('status', f); if (view.q) p.set('q', view.q); p.set('limit', '200');
      const r = await get('/orders?' + p); const el = $('#list'); if (!el) return; if (!r.ok) { el.innerHTML = '<div class="err" style="grid-column:1/-1">' + esc(r.error || 'Ошибка') + '</div>'; return; }
      if (!r.orders.length) { el.innerHTML = EMPTY('empty-orders', 'Нарядов нет', isM() ? 'Вам пока ничего не назначено.' : 'Нажмите «Новый наряд», чтобы принять автомобиль.'); return; }
      el.innerHTML = r.orders.map(o => `<a class="wo-ord" href="#o/${o.id}"><div class="t"><b class="n">${esc(o.number)}</b>${stChip(o.status)}</div><div class="car">${esc(o.carTitle || '—')} ${plate(o.plate)}</div><div class="muted small">${esc(o.clientName || '')} ${esc(o.clientPhone || '')}</div>${o.complaint ? `<div class="small cmp">${esc(o.complaint.slice(0, 90))}</div>` : ''}
<div class="m"><span class="muted">${esc(o.mechanicName || 'без механика')}${o.pendingCount ? ' · <span class="bd sm st-approval">ждёт согласия: ' + o.pendingCount + '</span>' : ''}</span>${isM() ? `<b class="num">${o.hoursTotal} н/ч</b>` : `<b class="num">${rub(o.total)}${o.due > 0.009 && ['ready', 'issued'].includes(o.status) ? ' <span class="wo-debt small">долг ' + money(o.due) + '</span>' : ''}</b>`}</div></a>`).join('');
    }
  }

  // ---------- custom fields, required fields, help for VIN / body number / car history (2026-12-16) ----------
  const stdCfg = k => (B.std || []).find(s => s.key === k) || {};
  const stdShow = (k, val) => !stdCfg(k).hidden || (val != null && val !== '');
  const REQ = k => stdCfg(k).required ? ' <span class="wo-req" title="Обязательное поле">*</span>' : '';
  const looksVin = s => /^[A-HJ-NPR-Z0-9]{17}$/i.test(String(s || '').replace(/[\s-]/g, ''));
  const looksFrame = s => /^[A-Za-z]{1,4}\d{1,3}[A-Za-z]{0,3}\d?[A-Za-z]?[\s-]+\d{4,8}$/.test(String(s || '').trim());
  const cfInputs = (fields, dis) => (fields || []).map(f => {
    const nm = 'cf_' + f.id, v = f.value == null ? '' : f.value, d = dis ? ' disabled' : '', arch = f.active === false ? ' <span class="small muted">(поле убрано)</span>' : '';
    const lab = `<label>${esc(f.label)}${f.required ? ' <span class="wo-req">*</span>' : ''}${arch}</label>`, hint = f.hint ? `<div class="small muted wo-hint">${esc(f.hint)}</div>` : '';
    if (f.type === 'textarea') return `<div class="wo-wide">${lab}<textarea name="${nm}"${d}>${esc(v)}</textarea>${hint}</div>`;
    if (f.type === 'list') return `<div>${lab}<select name="${nm}"${d}><option value="">— не выбрано —</option>${(f.options || []).map(o => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}${v && !(f.options || []).includes(v) ? `<option selected>${esc(v)}</option>` : ''}</select>${hint}</div>`;
    return `<div>${lab}<input name="${nm}" type="${f.type === 'date' ? 'date' : 'text'}" ${f.type === 'number' ? 'inputmode="decimal"' : ''} value="${esc(v)}"${d}>${hint}</div>`;
  }).join('');
  const cfValues = el => { const o = {}; el.querySelectorAll('[name^=cf_]').forEach(e => { if (!e.disabled) o[e.name.slice(3)] = e.value; }); return o; };
  const qs = o => Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
  function askReason(text) {
    return new Promise(res => { modal(`<h2>Причина правки</h2><p class="muted small">${esc(text)}</p><textarea id="rs" placeholder="Например: клиент уточнил номер телефона"></textarea><div class="wo-row" style="margin-top:12px"><button class="btn" id="ok">Сохранить правку</button><button class="btn ghost" id="x">Отмена</button></div>`, m => {
      $('#x', m).onclick = () => { closeModal(m); res(null); };
      $('#ok', m).onclick = () => { const v = $('#rs', m).value.trim(); if (v.length < 3) return toast('Напишите причину — хотя бы пару слов', true); closeModal(m); res(v); };
    }); });
  }
  // Client lookup: fills in name, phone and (optionally) the client's car
  function clientPicker(host, onPick, onCar) {
    host.innerHTML = `<div class="wo-cpick"><input class="cp-q" placeholder="Имя или телефон клиента" autocomplete="off"><div class="cp-res"></div></div>`;
    const qi = $('.cp-q', host), rs = $('.cp-res', host); let tm, seq = 0, list = [];
    qi.oninput = () => { clearTimeout(tm); tm = setTimeout(async () => { const v = qi.value.trim(); if (v.length < 2) { rs.innerHTML = ''; return; } const n = ++seq; const r = await get('/clients/search?q=' + encodeURIComponent(v)); if (n !== seq) return; list = r.clients || [];
      rs.innerHTML = list.length ? list.map((c, i) => `<div class="cp-it"><a data-c="${i}"><b>${esc(c.name || '—')}</b> <span class="muted">${esc(c.phone || '')}</span></a>${(c.cars || []).map((x, j) => `<a class="wo-opt" data-c="${i}" data-car="${j}">${esc([x.make, x.model].filter(Boolean).join(' '))} ${esc(x.plate || '')}</a>`).join('')}</div>`).join('') : '<div class="muted small" style="padding:6px 2px">Такого клиента нет — впишите имя и телефон в полях выше, он сохранится с нарядом.</div>'; }, 250); };
    rs.onclick = e => { const a = e.target.closest('a'); if (!a || a.dataset.c == null) return; const c = list[+a.dataset.c]; onPick(c); if (a.dataset.car != null && onCar) onCar(c.cars[+a.dataset.car]); rs.innerHTML = ''; qi.value = ''; };
    setTimeout(() => qi.focus(), 30);
  }
  // VIN / body number / plate helper: decoding, car autofill, history and client. el - form container (fields with name=...)
  function vinAssist(el, o) {
    o = o || {}; const inp = n => el.querySelector('[name=' + n + ']'), fresh = o.mode === 'new';
    let ow = false;   // "Detect" in the order card overwrites fields; while typing - only empty and previously autofilled ones
    const setAuto = (n, v) => { const e = inp(n); if (!e || v == null || v === '') return false; if (e.value && e.dataset.auto !== '1' && !ow) return false; e.value = v; e.dataset.auto = '1'; return true; };
    el.addEventListener('input', e => { if (e.target.dataset) e.target.dataset.auto = ''; });
    const resEl = $('.wo-vinres', el), histEl = $('.wo-found', el); let seqD = 0, seqL = 0, lastKey = '';
    const chips = (arr, name) => arr.map(x => `<a class="wo-opt" data-set="${name}" data-v="${esc(x)}">${esc(x)}</a>`).join('');
    async function decode(force) {
      const v = (inp('vin').value || '').trim(); if (!v) { if (resEl) resEl.innerHTML = ''; return; }
      if (!force && !looksVin(v) && !looksFrame(v)) return;
      const n = ++seqD; resEl.innerHTML = '<div class="wo-vinwait"><span class="wo-spin sm"></span>Ищем в базах (каталог ALPARTA)…</div>';
      const r = await get('/vin/decode?vin=' + encodeURIComponent(v)); if (n !== seqD) return;
      if (!r.ok) { resEl.innerHTML = `<div class="warnbox">${esc(r.error || 'Не удалось определить')}${r.code === 'not_found' || r.code === 'bad_format' ? '' : ' Введите данные вручную.'}</div>`; if (r.code === 'not_found') inp('vin').value = r.vin || inp('vin').value; look(); return; }
      inp('vin').value = r.vin; ow = !!force && o.mode === 'card';
      const put = [['make', r.make], ['model', r.model], ['year', r.year], ['engine', r.engine], ['body', r.body], ['gearbox', r.gearbox]].filter(([k, x]) => setAuto(k, x));
      if (r.carClass && inp('carClass') && inp('carClass').querySelector('option[value="' + r.carClass + '"]') && (o.mode === 'card' || !inp('carClass').dataset.user)) setAuto('carClass', r.carClass);
      ow = false;
      if (r.yearHint && inp('year') && !inp('year').value) inp('year').placeholder = 'выпуск ' + r.yearHint;
      let dl = el.querySelector('#wo-eng-dl'); if (!dl) { dl = document.createElement('datalist'); dl.id = 'wo-eng-dl'; el.appendChild(dl); } dl.innerHTML = (r.engineOptions || []).map(x => `<option value="${esc(x)}">`).join(''); if (inp('engine')) inp('engine').setAttribute('list', 'wo-eng-dl');
      const title = [r.make, r.model].filter(Boolean).join(' ') + (r.year ? ', ' + r.year : '');
      resEl.innerHTML = `<div class="wo-vinok"><div class="hd"><span class="ico-box ok">${IC('check')}</span><div><b>${esc(title || 'Машина определена')}</b>${r.generation ? `<div class="small muted">${esc(r.generation)}</div>` : ''}</div>${r.accuracy ? `<span class="bd sm ${r.accuracy === 'высокая' ? 'ok' : 'st-approval'}">точность: ${esc(r.accuracy)}</span>` : ''}</div>
<div class="small">${[r.engine && 'двигатель: ' + esc(r.engine), r.body && 'кузов: ' + esc(r.body), r.gearbox && 'КПП: ' + esc(r.gearbox), r.kind === 'frame' ? 'номер кузова' : ''].filter(Boolean).join(' · ')}</div>
${(r.engineOptions || []).length ? `<div class="small muted" style="margin-top:6px">Двигатель по номеру не однозначен, выберите: ${chips(r.engineOptions, 'engine')}</div>` : ''}${(r.alt || []).length ? `<div class="small muted" style="margin-top:6px">Другая модель: ${chips(r.alt.map(x => x), 'model')}</div>` : ''}
${(r.notes || []).map(x => `<div class="small wo-note">${esc(x)}</div>`).join('')}<div class="small muted" style="margin-top:4px">Источники: ${esc((r.sources || []).join(', ') || '—')}${put.length ? ' · подставлено полей: ' + put.length : ''}</div></div>`;
      look();
    }
    async function look() {
      if (!fresh || !histEl) return; const vin = (inp('vin').value || '').trim(), pl = (inp('plate').value || '').trim(), key = vin + '|' + pl;
      if ((vin.replace(/[\s-]/g, '').length < 9) && pl.replace(/\s/g, '').length < 5) { histEl.innerHTML = ''; return; } if (key === lastKey) return; lastKey = key;
      const n = ++seqL; const r = await get('/vehicles/lookup?' + qs({ vin, plate: pl })); if (n !== seqL || !r.ok) return;
      if (!r.found) { histEl.innerHTML = r.plateOther ? `<div class="warnbox">Госномер ${esc(pl)} раньше был у другой машины (${esc([r.plateOther.make, r.plateOther.model].join(' '))}, VIN ${esc(r.plateOther.vin || '—')}, наряд ${esc(r.plateOther.number)}). История не подставлена: проверьте VIN.</div>` : `<div class="small muted">Раньше эту машину у нас не обслуживали — это новая карточка.</div>`; hid('clientId', ''); return; }
      const c = r.car; ['make', 'model', 'year', 'engine', 'body', 'gearbox'].forEach(k => setAuto(k, c[k])); if (c.vin && !inp('vin').value) setAuto('vin', c.vin); if (c.plate && !inp('plate').value) setAuto('plate', c.plate);
      if (c.carClass && inp('carClass')) setAuto('carClass', c.carClass);
      if (inp('mileage') && c.mileage) inp('mileage').placeholder = 'в прошлый раз ' + c.mileage;
      let applied = false; if (r.client && !(inp('clientName').value || '').trim() && !(inp('clientPhone').value || '').trim()) { setAuto('clientName', r.client.name); setAuto('clientPhone', r.client.phone); hid('clientId', r.client.id || ''); }
      if (r.client && (inp('clientName').value || '') === (r.client.name || '') && (inp('clientPhone').value || '') === (r.client.phone || '')) applied = true;
      const cl = r.client, hist = r.orders.filter(x => x.status !== 'request');
      histEl.innerHTML = `<div class="wo-foundbox"><div class="hd"><span class="ico-box">${IC('doc')}</span><div><b>Эта машина уже была у нас</b><div class="small muted">${r.visits ? 'Визитов: <b>' + r.visits + '</b>' + (r.lastVisit ? ' · последний ' + rd(r.lastVisit) : '') : 'Нарядов: ' + r.ordersCount + ' (выданных пока нет)'}${r.lastMileage ? ' · пробег ' + r.lastMileage + ' км' : ''}${r.spent ? ' · потрачено ' + rub(r.spent) : ''}</div></div></div>
${cl ? `<div class="cl"><div><span class="small muted">Владелец:</span> <b>${esc(cl.name || '—')}</b> ${esc(cl.phone || '')}${applied ? ' <span class="bd sm ok">подставлен</span>' : ''}</div><div class="wo-row">${applied ? '' : '<a class="btn soft sm" data-use>Подставить клиента</a>'}<a class="btn ghost sm" data-chg>Сменить клиента</a></div></div>` : ''}
${(r.otherClients || []).length ? `<div class="small muted">Раньше машину привозили: ${r.otherClients.map(x => esc(x.name || x.phone)).join(', ')}</div>` : ''}<div class="wo-cpwrap" hidden></div>
<details class="wo-hdet"><summary>История ремонтов (${hist.length})</summary>${hist.map(x => `<div class="wo-hrow"><a href="#o/${x.id}" target="_blank"><b>${esc(x.number)}</b></a> · ${rd(x.date)} ${stChip(x.status)}${x.mileage ? ' · ' + x.mileage + ' км' : ''} · ${money(x.total)} ₽${x.complaint ? `<div class="small muted">${esc(x.complaint.slice(0, 120))}</div>` : ''}<div class="small">${x.works.map(w => esc(w.name)).join('; ') || '—'}</div>${x.parts.length ? `<div class="small muted">Детали: ${x.parts.map(w => esc((w.brand ? w.brand + ' ' : '') + w.name) + (w.qty > 1 ? ' ×' + w.qty : '')).join('; ')}</div>` : ''}</div>`).join('')}</details></div>`;
      const use = $('[data-use]', histEl); if (use) use.onclick = () => { setAuto('clientName', cl.name); setAuto('clientPhone', cl.phone); hid('clientId', cl.id || ''); use.remove(); toast('Клиент подставлен'); };
      const chg = $('[data-chg]', histEl); if (chg) chg.onclick = () => { const w = $('.wo-cpwrap', histEl); w.hidden = !w.hidden; if (!w.hidden) clientPicker(w, pickClient, pickCar); };
    }
    function hid(n, v) { let h = el.querySelector('[name=' + n + ']'); if (!h) { h = document.createElement('input'); h.type = 'hidden'; h.name = n; el.appendChild(h); } h.value = v; }
    function pickClient(c) { const a = inp('clientName'), b = inp('clientPhone'); a.value = c.name || ''; b.value = c.phone || ''; a.dataset.auto = b.dataset.auto = ''; hid('clientId', c.id || ''); toast('Клиент: ' + (c.name || c.phone)); }
    function pickCar(x) { if (!x) return; ['make', 'model', 'year', 'plate', 'vin'].forEach(k => setAuto(k, x[k])); decode(false); }
    el.addEventListener('click', e => { const a = e.target.closest && e.target.closest('[data-set]'); if (!a) return; const t = inp(a.dataset.set); if (t) { t.value = a.dataset.v; t.dataset.auto = ''; } });
    const vi = inp('vin'); let tm; vi.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => decode(false), 450); }); vi.addEventListener('blur', () => decode(false));
    const pi = inp('plate'); if (pi) { let t2; pi.addEventListener('input', () => { clearTimeout(t2); t2 = setTimeout(look, 500); }); pi.addEventListener('blur', look); }
    const ca = inp('carClass'); if (ca) ca.addEventListener('change', () => { ca.dataset.user = '1'; });
    const btn = $('[data-vindec]', el); if (btn) btn.onclick = () => decode(true);
    return { decode, look, pickClient, hid };
  }

  function newOrder(pre) {
    pre = pre || {};
    const sh = (k, html) => stdShow(k, pre[k]) ? html : '';
    const m = modal(`<h2>Новый наряд</h2><div id="f" class="wo-nf">
<div class="wo-sec"><div class="wo-sech">Автомобиль</div>
<label>VIN или номер кузова${REQ('vin')} <span class="small muted">— подтянем марку, модель, год, двигатель, КПП</span></label><div class="wo-vinrow"><input name="vin" value="${esc(pre.vin || '')}" placeholder="VIN (17 знаков) или кузов: GRX130-1234567" autocomplete="off" autocapitalize="characters" spellcheck="false"><button class="btn soft" type="button" data-vindec>${IC('search')}Определить</button></div>
<div class="wo-vinres"></div>
<div class="wo-grid"><div><label>Госномер${REQ('plate')}</label><input name="plate" list="vl" autocomplete="off" value="${esc(pre.plate || '')}" placeholder="А022АА00"><datalist id="vl"></datalist></div>${sh('mileage', `<div><label>Пробег, км${REQ('mileage')}</label><input name="mileage" inputmode="numeric" value="${esc(pre.mileage || '')}"></div>`)}</div>
<div class="wo-found"></div>
<div class="wo-grid"><div><label>Марка</label><input name="make" placeholder="Toyota" value="${esc(pre.make || '')}"></div><div><label>Модель</label><input name="model" placeholder="Camry" value="${esc(pre.model || '')}"></div>${sh('year', `<div><label>Год${REQ('year')}</label><input name="year" inputmode="numeric" value="${esc(pre.year || '')}"></div>`)}
${sh('engine', `<div><label>Двигатель${REQ('engine')}</label><input name="engine" placeholder="2.5 л, 176 л.с."></div>`)}${sh('body', '<div><label>Кузов</label><input name="body" placeholder="седан"></div>')}${sh('gearbox', `<div><label>КПП${REQ('gearbox')}</label><input name="gearbox" placeholder="автомат / механика"></div>`)}</div>
<input type="hidden" name="carClass" value=""></div>
<div class="wo-sec"><div class="wo-sech">Клиент</div><div class="wo-grid"><div><label>Клиент</label><input name="clientName" value="${esc(pre.clientName || '')}" placeholder="Имя"></div><div><label>Телефон${REQ('clientPhone')}</label><input name="clientPhone" value="${esc(pre.clientPhone || '')}" inputmode="tel" placeholder="+7 …"></div></div>
<div class="wo-row" style="margin-top:6px"><a class="btn ghost sm" id="pickcl">${IC('search')}Найти клиента в базе</a></div><div id="cpwrap" hidden></div></div>
<div class="wo-sec"><div class="wo-sech">Обращение</div>${sh('complaint', `<label>С чем приехал (причина обращения)${REQ('complaint')}</label><textarea name="complaint">${esc(pre.complaint || '')}</textarea>`)}${sh('mechanicId', `<label>Механик</label><select name="mechanicId">${mastersOpt('')}</select>`)}
${(B.fields || []).length ? `<div class="wo-grid wo-cf">${cfInputs(B.fields)}</div>` : ''}</div>
<div class="wo-row" style="margin-top:14px"><button class="btn" id="go">Создать наряд</button><button class="btn ghost" id="x">Отмена</button></div></div>`, m => {
      $('#x', m).onclick = () => closeModal(m);
      const f = $('#f', m), A = vinAssist(f, { mode: 'new' });
      $('#pickcl', m).onclick = () => { const w = $('#cpwrap', m); w.hidden = !w.hidden; if (!w.hidden) clientPicker(w, c => { A.pickClient(c); w.hidden = true; }, x => { ['make', 'model', 'year', 'plate', 'vin'].forEach(k => { const e = $('[name=' + k + ']', m); if (e && x[k]) { e.value = x[k]; } }); A.decode(false); A.look(); }); };
      const pl = $('[name=plate]', m); let tmp; pl.addEventListener('input', () => { clearTimeout(tmp); tmp = setTimeout(async () => { if (pl.value.length < 2) return; const r = await get('/vehicles?q=' + encodeURIComponent(pl.value)); if (!r.ok) return; $('#vl', m).innerHTML = r.vehicles.map(v => `<option value="${esc(v.plate)}">${esc(v.make + ' ' + v.model + ' · ' + v.client_name)}</option>`).join(''); }, 250); });
      if (pre.vin || pre.plate) { A.decode(false); A.look(); }
      $('#go', m).onclick = async () => { const d = form(f); for (const k of Object.keys(d)) if (k.startsWith('cf_')) delete d[k]; d.fields = cfValues(f); d.status = 'accepted'; if (!d.clientId) delete d.clientId; const r = await post('/orders', d); if (done(r, 'Наряд создан')) { closeModal(m); location.hash = '#o/' + r.id; } };
    });
  }

  // ---------- order card ----------
  async function pageOrder(id) {
    shell('orders', SK);
    const r = await get('/orders/' + id); if (!r.ok) { $('#body').innerHTML = `<div class="err">${esc(r.error || 'Не найден')}</div><a class="btn ghost" href="#orders">${IC('arrowl')}К списку</a>`; return; }
    const o = r.order, lock = o.status === 'issued' || o.status === 'cancelled', master = isM();
    const chain = ['request', 'accepted', 'diagnostics', 'approval', 'in_work', 'ready', 'issued'], ci = chain.indexOf(o.status);
    const wApproved = o.works.filter(w => w.approval === 'approved'), hasPend = o.works.some(w => ['draft', 'pending'].includes(w.approval)) || o.parts.some(p => ['draft', 'pending'].includes(p.approval));
    const canSt = s => !master || ['diagnostics', 'in_work', 'ready'].includes(s);
    let h = `<div class="wo-row sp" style="margin-bottom:8px"><a class="btn ghost sm" href="#orders">${IC('arrowl')}Наряды</a><div class="wo-row"><a class="btn ghost sm" target="_blank" href="${esc(o.pdfUrl)}">${IC('print')}PDF наряда</a>${o.status === 'issued' ? `<a class="btn ghost sm" target="_blank" href="${esc(o.pdfUrl)}?type=act">${IC('doc')}PDF акта</a>` : ''}</div></div>
<div class="card"><div class="wo-row sp wo-hd"><div><h2 style="margin:0 0 4px">${esc(o.number)} ${stChip(o.status)}</h2><div class="muted small">${esc(o.carTitle)} ${plate(o.plate)} · ${esc(o.clientName)} ${esc(o.clientPhone)}</div></div>${master ? '' : `<div class="right wo-sum"><div class="wo-big num">${rub(o.total)}</div><div class="small ${o.due > 0.009 ? 'wo-debt' : 'wo-good'}">${o.due > 0.009 ? 'К оплате ' + money(o.due) + ' ₽' : (o.total > 0 ? 'Оплачено полностью' : '')}</div></div>`}</div>
<div class="wo-steps">${chain.map((s, i) => `<button class="wo-step ${i < ci ? 'done' : i === ci ? 'cur' : ''}" data-s="${s}" ${offHint(lock || !canSt(s) || s === o.status, lock ? '\u041d\u0430\u0440\u044f\u0434 \u0437\u0430\u043a\u0440\u044b\u0442' : s === o.status ? '\u0422\u0435\u043a\u0443\u0449\u0438\u0439 \u0441\u0442\u0430\u0442\u0443\u0441' : '\u0421\u0442\u0430\u0442\u0443\u0441 \u043c\u0435\u043d\u044f\u0435\u0442 \u0430\u0434\u043c\u0438\u043d\u0438\u0441\u0442\u0440\u0430\u0442\u043e\u0440')}>${esc(stName(s))}</button>`).join('')}</div>
${o.status === 'cancelled' ? '<div class="err">Наряд отменён</div>' : ''}${lock ? '' : `<div class="wo-row">${o.next[0] && canSt(o.next[0]) ? `<button class="btn" id="next">${esc(stName(o.next[0]))}${IC('arrowr')}</button>` : ''}${master ? '' : '<button class="btn soft-r sm" id="cancel">Отменить наряд</button>'}</div>`}
${o.pendingCount ? `<div class="warnbox">Есть позиции без согласия клиента: ${o.pendingCount}. ${hasPend ? 'Отправьте ссылку клиенту ниже.' : ''}</div>` : ''}</div>`;
    const dis = master ? ' disabled' : '', S = (k, v) => stdShow(k, v), G = (k, label, inner) => S(k, o[k]) ? `<div><label>${label}${REQ(k)}</label>${inner}</div>` : '';
    h += `<div class="card"><div class="wo-row sp"><h2 style="margin:0">Данные</h2>${master ? '' : `<a class="btn ghost sm" id="chcl">${IC('search')}Сменить клиента</a>`}</div>${lock ? `<div class="note">${o.status === 'issued' ? 'Наряд выдан: суммы, работы, детали и скидка заблокированы (акт проведён, склад списан). Данные клиента и авто, диагностику и свои поля править можно — каждая правка просит причину и пишется в журнал.' : 'Наряд отменён: менять нельзя.'}</div>` : ''}<div id="cpwrap" hidden></div>
<div id="info">${S('vin', o.vin) ? `<label>VIN или номер кузова${REQ('vin')}</label><div class="wo-vinrow"><input name="vin" value="${esc(o.vin)}" autocapitalize="characters" spellcheck="false"${dis}>${master ? '' : `<button class="btn soft" type="button" data-vindec title="Подтянуть марку, модель, год, двигатель, КПП по VIN или номеру кузова">${IC('search')}Определить</button>`}</div><div class="wo-vinres"></div>` : ''}
<div class="wo-grid"><div><label>Клиент</label><input name="clientName" value="${esc(o.clientName)}"${dis}></div><div><label>Телефон${REQ('clientPhone')}</label><input name="clientPhone" value="${esc(o.clientPhone)}" inputmode="tel"${dis}></div><div><label>Госномер${REQ('plate')}</label><input name="plate" value="${esc(o.plate)}"${dis}></div>
<div><label>Марка</label><input name="make" value="${esc(o.make)}"${dis}></div><div><label>Модель</label><input name="model" value="${esc(o.model)}"${dis}></div>${G('year', 'Год', `<input name="year" value="${esc(o.year || '')}" inputmode="numeric"${dis}>`)}${G('mileage', 'Пробег, км', `<input name="mileage" value="${esc(o.mileage || '')}" inputmode="numeric">`)}
${G('engine', 'Двигатель', `<input name="engine" value="${esc(o.engine)}"${dis}>`)}${G('body', 'Кузов', `<input name="body" value="${esc(o.body)}"${dis}>`)}${G('gearbox', 'КПП', `<input name="gearbox" value="${esc(o.gearbox)}"${dis}>`)}
${S('carClass', 1) ? `<div><label>Класс авто (влияет на нормо-часы)</label><select name="carClass"${dis}>${Object.entries(B.catalog.classes).map(([k, v]) => `<option value="${k}" ${k === o.carClass ? 'selected' : ''}>${esc(v.split('(')[0].trim())}</option>`).join('')}</select></div>` : ''}${S('mechanicId', o.mechanicId) ? `<div><label>Главный механик</label><select name="mechanicId"${dis}>${mastersOpt(o.mechanicId)}</select></div>` : ''}${master || !S('discountPct', o.discountPct) ? '' : `<div><label>Скидка на работы, %</label><input name="discountPct" value="${o.discountPct || 0}"${offHint(lock, '\u041f\u043e\u0441\u043b\u0435 \u0432\u044b\u0434\u0430\u0447\u0438 \u0441\u043a\u0438\u0434\u043a\u0430 \u0437\u0430\u0431\u043b\u043e\u043a\u0438\u0440\u043e\u0432\u0430\u043d\u0430')}></div>`}</div>
${S('complaint', o.complaint) ? `<label>Причина обращения${REQ('complaint')}</label><textarea name="complaint"${dis}>${esc(o.complaint)}</textarea>` : ''}${S('diagnosis', o.diagnosis) ? `<label>Диагностика / замечания мастера</label><textarea name="diagnosis">${esc(o.diagnosis)}</textarea>` : ''}${S('comment', o.comment) && !master ? `<label>Комментарий</label><textarea name="comment">${esc(o.comment)}</textarea>` : ''}
${(o.fields || []).length ? `<div class="wo-grid wo-cf" style="margin-top:6px">${cfInputs(o.fields, master)}</div>` : ''}<div style="margin-top:12px"><button class="btn sm" id="saveinfo">Сохранить данные</button></div></div></div>`;
    // works
    h += `<div class="card"><h2>Работы <span class="muted small">(нормо-часы — ориентир, правятся)</span></h2><div class="tw"><table><thead><tr><th>Работа</th><th>Механик</th><th class="right">Н/ч</th>${master ? '<th>Готово</th>' : '<th class="right">₽/н/ч</th><th class="right">Сумма</th>'}<th></th></tr></thead><tbody>`;
    o.works.forEach(w => { h += `<tr data-w="${w.id}"><td>${esc(w.name)} ${apChip(w.approval)}${w.extra ? ' <span class="small muted">доп.</span>' : ''}${w.grp ? `<div class="small muted">${esc(w.grp)}</div>` : ''}</td><td>${master || lock ? esc(o.mechanicNames[w.mechanicId] || o.mechanicName || '—') : `<select data-f="mechanicId">${mastersOpt(w.mechanicId, '— как в наряде —')}</select>`}</td>
<td class="n right">${master || lock ? w.hours : `<input data-f="hours" value="${w.hours}">`}</td>${master ? `<td><input type="checkbox" data-f="done" ${w.done ? 'checked' : ''}></td>` : `<td class="n right">${lock ? money(w.rate) : `<input data-f="rate" value="${w.rate}">`}</td><td class="n right">${lock ? money(w.price) : `<input data-f="price" value="${w.price}">`}</td>`}<td class="nowrap">${!lock && !master ? '<a class="btn ghost sm ico" data-wedit title="Изменить все поля работы">' + IC('edit') + '</a> ' : ''}${!lock && (!master || (w.approval !== 'approved')) ? '<a class="btn soft-r sm ico" data-del title="Удалить">' + IC('trash') + '</a>' : ''}</td></tr>`; });
    if (!o.works.length) h += '<tr><td colspan="6" class="muted">Работ пока нет</td></tr>';
    h += `</tbody>${master ? '' : `<tfoot><tr><td>Итого работы${o.discountPct ? ' (скидка ' + o.discountPct + '%)' : ''}</td><td></td><td class="right">${o.hoursTotal}</td><td></td><td class="right">${money(o.totalWorks)}</td><td></td></tr></tfoot>`}</table></div>`;
    if (!lock) h += `<div class="wo-row" style="margin-top:10px"><button class="btn sm" id="addnorm">${IC('plus')}Из справочника нормо-часов</button><button class="btn ghost sm" id="addwork">${IC('plus')}Своя работа</button></div>`;
    h += '</div>';
    // parts
    h += `<div class="card"><h2>Запчасти и материалы</h2><div class="tw"><table><thead><tr><th>Деталь</th><th>Откуда</th><th class="right">Кол.</th>${master ? '' : '<th class="right">Цена</th><th class="right">Сумма</th>'}<th></th></tr></thead><tbody>`;
    const SRC = { stock: 'Склад', order: 'Заказ у поставщика', client: 'Клиента', other: 'Прочее' };
    o.parts.forEach(p => { h += `<tr data-p="${p.id}"><td>${esc([p.brand, p.name].filter(Boolean).join(' '))} ${apChip(p.approval)}${p.article ? `<div class="small muted">${esc(p.article)}</div>` : ''}</td><td class="small">${partBadge(p)}${p.supplier || p.source === 'order' || p.source === 'stock' ? `<div class="muted">${p.supplier ? esc(p.supplier) : p.source === 'order' ? 'у поставщика' : 'со склада'}</div>` : ''}</td><td class="right">${p.qty}</td>${master ? '' : `<td class="right">${money(p.price)}</td><td class="right">${money(p.sum)}</td>`}<td class="nowrap">${!lock && !master ? '<a class="btn ghost sm ico" data-pedit title="Изменить все поля детали">' + IC('edit') + '</a> ' : ''}${!lock && (!master || p.approval !== 'approved') ? '<a class="btn soft-r sm ico" data-pdel title="Удалить">' + IC('trash') + '</a>' : ''}</td></tr>`; });
    if (!o.parts.length) h += '<tr><td colspan="6" class="muted">Деталей нет</td></tr>';
    h += `</tbody>${master ? '' : `<tfoot><tr><td>Итого запчасти</td><td></td><td></td><td></td><td class="right">${money(o.totalParts)}</td><td></td></tr></tfoot>`}</table></div>${lock ? '' : '<div class="wo-row" style="margin-top:10px"><button class="btn sm" id="addpart">' + IC('plus') + 'Деталь со склада / проценка</button><button class="btn ghost sm" id="addpartm">' + IC('plus') + 'Деталь вручную</button></div>'}</div>`;
    // approval
    if (!lock) { h += `<div class="card"><h2>Согласование с клиентом по ссылке</h2><p class="muted small">Дополнительные работы и детали, добавленные после приёмки, нужно согласовать. Клиент откроет ссылку на телефоне, отметит нужное и подпишет пальцем.</p><button class="btn ${hasPend ? '' : 'ghost'}" id="appr" ${offHint(!hasPend, '\u041d\u0435\u0442 \u043f\u043e\u0437\u0438\u0446\u0438\u0439, \u043e\u0436\u0438\u0434\u0430\u044e\u0449\u0438\u0445 \u0441\u043e\u0433\u043b\u0430\u0441\u0438\u044f \u043a\u043b\u0438\u0435\u043d\u0442\u0430')}>Отправить на согласование</button><div id="apprres"></div>`;
      o.approvals.slice(0, 3).forEach(a => h += `<div class="small muted" style="margin-top:6px">${rd(a.created_at)} · ${{ pending: 'ждём клиента', approved: 'согласовано', partial: 'согласовано частично', rejected: 'отказ', replaced: 'заменена новой ссылкой' }[a.status] || a.status}${a.client_comment ? ' · «' + esc(a.client_comment) + '»' : ''}${a.status === 'pending' ? ` · <a href="${BASE}/wo/a/${a.token}" target="_blank">открыть</a>` : ''}</div>`); h += '</div>'; }
    // payment
    if (!master) { h += `<div class="card"><h2>Оплата</h2>`; o.payments.forEach(p => h += `<div class="wo-row sp" style="padding:4px 0;border-bottom:1px solid var(--line)"><span>${rd(p.date)} · ${esc(p.methodRu)}${p.advance ? ' (аванс)' : ''}${p.comment ? ' · ' + esc(p.comment) : ''}</span><span><b>${rub(p.amount)}</b> <a class="btn soft-r sm" data-pd="${p.id}">отменить</a></span></div>`);
      if (!o.payments.length) h += '<div class="muted small">Платежей нет</div>';
      if (o.status !== 'cancelled' && (o.due > 0.009 || o.status !== 'issued')) h += `<div class="wo-grid" style="margin-top:8px;align-items:end"><div><label>Способ</label><select id="pm"><option value="cash">Наличные</option><option value="card">Карта</option><option value="bank">Безнал</option></select></div><div><label>Сумма, ₽</label><input id="pa" value="${o.due > 0 ? o.due : ''}" inputmode="decimal"></div><div><button class="btn ok" id="pay">Принять оплату</button></div></div><div class="small muted" style="margin-top:4px">${o.status === 'issued' ? 'Оплата проводится в бухгалтерию: Дт касса/счёт — Кт 62.' : 'До выдачи платёж считается авансом клиента (Дт касса — Кт 62).'}</div>`;
      h += '</div>'; }
    // signatures
    h += `<div class="card"><h2>Подпись клиента</h2><div class="wo-sigs">${o.signatures.map(s => `<figure><img src="${API}/orders/${o.id}/signature/${s.id}"><figcaption>${{ intake: 'Приёмка', approval: 'Согласование', issue: 'Выдача' }[s.kind]} · ${rd(s.at)}</figcaption></figure>`).join('') || '<span class="muted small">Подписей пока нет</span>'}</div>
<div style="margin-top:10px"><canvas id="sg" class="wo-sig" width="840" height="300"></canvas><div class="wo-row" style="margin-top:6px"><select id="sk" style="max-width:200px"><option value="intake">при приёмке</option><option value="issue">при выдаче</option></select><button class="btn sm" id="sgsave">Сохранить подпись</button><button class="btn ghost sm" id="sgclr">Очистить</button></div></div></div>`;
    h += '<div class="card"><h2>История автомобиля</h2><div id="vh" class="muted small">Загрузка…</div></div>';
    const jv = v => v === '' || v == null ? '—' : esc(String(v).length > 80 ? String(v).slice(0, 80) + '…' : v);
    const jrn = [].concat(o.history.map(x => ({ at: x.at, t: 'h', x })), (o.changes || []).map(x => ({ at: x.at, t: 'c', x }))).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    h += `<div class="card"><h2>Журнал изменений</h2><div class="wo-hist">${jrn.map(({ t, x }) => t === 'h' ? `<div><small>${esc(String(x.at).slice(0, 16))} · ${esc(x.user_name || '')}</small><br>${x.kind === 'status' ? (x.from_status ? stName(x.from_status) + ' → ' : '') + '<b>' + esc(stName(x.to_status)) + '</b>' : ''} ${esc(x.note || '')}</div>`
      : `<div><small>${esc(String(x.at).slice(0, 16))} · ${esc(x.user_name || '')}</small><br><b>${esc(x.label)}</b>: <span class="wo-old">${jv(x.old_value)}</span> → <span class="wo-new">${jv(x.new_value)}</span>${x.reason ? `<div class="small muted">причина: ${esc(x.reason)}</div>` : ''}</div>`).join('') || '<span class="muted small">Записей пока нет</span>'}</div></div>`;
    $('#body').innerHTML = h;
    bindOrder(o);
  }

  const master0 = () => isM();
  function bindOrder(o) {
    const rel = () => pageOrder(o.id), body = $('#body');
    body.querySelectorAll('.wo-step').forEach(b => b.onclick = () => setSt(b.dataset.s));
    if ($('#next')) $('#next').onclick = () => setSt(o.next[0]);
    if ($('#cancel')) $('#cancel').onclick = () => { if (confirm('Отменить наряд ' + o.number + '?')) setSt('cancelled'); };
    async function setSt(s, force) {
      const r = await post('/orders/' + o.id + '/status', { status: s, force });
      if (r.ok === false && (r.code === 'pending') && !isM()) { if (confirm(r.error + '\n\nВыдать всё равно (несогласованное в акт не попадёт)?')) return setSt(s, true); return; }
      if (r.ok === false && r.code === 'no_works' && !isM() && s === 'in_work') { if (confirm('Согласованных работ нет. Всё равно перевести в работу?')) return setSt(s, true); return; }
      if (done(r, 'Статус: ' + stName(s))) { rel(); }
    }
    const infoEl = $('#info'); if (infoEl && !master0()) { const A = vinAssist(infoEl, { mode: 'card' }); if ($('#chcl')) $('#chcl').onclick = () => { const w = $('#cpwrap'); w.hidden = !w.hidden; if (!w.hidden) clientPicker(w, c => { A.pickClient(c); w.hidden = true; }, x => { ['make', 'model', 'year', 'plate', 'vin'].forEach(k => { const e = infoEl.querySelector('[name=' + k + ']'); if (e && x[k]) e.value = x[k]; }); }); }; }
    if ($('#saveinfo')) $('#saveinfo').onclick = async () => {
      const d = form($('#info')); for (const k of Object.keys(d)) if (k.startsWith('cf_')) delete d[k]; d.fields = cfValues($('#info')); if (!d.clientId) delete d.clientId;
      let r = await put('/orders/' + o.id, d);
      if (r.code === 'reason') { const why = await askReason(r.error); if (!why) return; d.reason = why; r = await put('/orders/' + o.id, d); }
      if (done(r, r.changed && r.changed.length ? 'Сохранено, изменено: ' + r.changed.length : 'Изменений нет')) rel();
    };
    body.querySelectorAll('tr[data-w] [data-wedit]').forEach(b => b.onclick = () => editWork(o, o.works.find(x => x.id == b.closest('tr').dataset.w), rel));
    body.querySelectorAll('tr[data-p] [data-pedit]').forEach(b => b.onclick = () => editPart(o, o.parts.find(x => x.id == b.closest('tr').dataset.p), rel));
    // editing work lines
    body.querySelectorAll('tr[data-w]').forEach(tr => {
      const wid = tr.dataset.w;
      tr.querySelectorAll('[data-f]').forEach(inp => inp.onchange = async () => { const f = inp.dataset.f; let v = inp.type === 'checkbox' ? inp.checked : inp.value; const r = await put('/orders/' + o.id + '/works/' + wid, { [f]: v }); if (done(r)) rel(); });
      const d = tr.querySelector('[data-del]'); if (d) d.onclick = async () => { if (confirm('Удалить работу?')) { const r = await del('/orders/' + o.id + '/works/' + wid); if (done(r)) rel(); } };
    });
    body.querySelectorAll('tr[data-p] [data-pdel]').forEach(b => b.onclick = async () => { if (confirm('Удалить деталь?')) { const r = await del('/orders/' + o.id + '/parts/' + b.closest('tr').dataset.p); if (done(r)) rel(); } });
    if ($('#addnorm')) $('#addnorm').onclick = () => pickNorm(o, rel);
    if ($('#addwork')) $('#addwork').onclick = () => { const m = modal(`<h2>Своя работа</h2><div id="f"><label>Название</label><input name="name"><div class="wo-grid"><div><label>Нормо-часы</label><input name="hours" value="1"></div>${isM() ? '' : '<div><label>Цена н/ч</label><input name="rate" value="' + (B.catalog.rates[0] ? B.catalog.rates[0].rate : 1500) + '"></div>'}</div>${isM() ? '' : '<label>Механик</label><select name="mechanicId">' + mastersOpt(o.mechanicId) + '</select>'}<div class="wo-row" style="margin-top:12px"><button class="btn" id="go">Добавить</button><button class="btn ghost" id="x">Отмена</button></div></div>`, m => { $('#x', m).onclick = () => closeModal(m); $('#go', m).onclick = async () => { const r = await post('/orders/' + o.id + '/works', form($('#f', m))); if (done(r)) { closeModal(m); rel(); } }; }); };
    if ($('#addpart')) $('#addpart').onclick = () => pickPart(o, rel);
    if ($('#addpartm')) $('#addpartm').onclick = () => { const m = modal(`<h2>Деталь вручную</h2><div id="f"><label>Название</label><input name="name"><div class="wo-grid"><div><label>Артикул</label><input name="article"></div><div><label>Бренд</label><input name="brand"></div><div><label>Количество</label><input name="qty" value="1"></div>${isM() ? '' : '<div><label>Цена для клиента</label><input name="price" value="0"></div>' + (window.STO_LK && window.STO_LK.nobuy ? '' : '<div><label>Закупка</label><input name="cost" value="0"></div>') + ''}</div><label>Источник</label><select name="source"><option value="other">Прочее / купили сами</option><option value="client">Привёз клиент (в сумму не входит)</option></select><div class="wo-row" style="margin-top:12px"><button class="btn" id="go">Добавить</button><button class="btn ghost" id="x">Отмена</button></div></div>`, m => { $('#x', m).onclick = () => closeModal(m); $('#go', m).onclick = async () => { const r = await post('/orders/' + o.id + '/parts', form($('#f', m))); if (done(r)) { closeModal(m); rel(); } }; }); };
    if ($('#appr')) $('#appr').onclick = async () => {
      const r = await post('/orders/' + o.id + '/approval', {}); if (!done(r)) return;
      $('#apprres').innerHTML = `<div class="note">Ссылка для клиента (действует 72 часа):<div class="wo-link" id="lnk">${esc(r.url)}</div><div class="wo-row"><button class="btn sm" id="cp">Копировать ссылку</button><button class="btn ghost sm" id="cpt">Копировать текст для клиента</button></div></div>`;
      const cp = (t) => { (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('Скопировано'), () => { const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('Скопировано'); }); };
      $('#cp').onclick = () => cp(r.url); $('#cpt').onclick = () => cp(r.clientText);
    };
    if ($('#pay')) $('#pay').onclick = async () => { const r = await post('/orders/' + o.id + '/payments', { method: $('#pm').value, amount: $('#pa').value }); if (done(r, 'Оплата принята')) rel(); };
    body.querySelectorAll('[data-pd]').forEach(b => b.onclick = async () => { if (confirm('Отменить платёж? В бухгалтерии сделается сторно.')) { const r = await del('/orders/' + o.id + '/payments/' + b.dataset.pd); if (done(r)) rel(); } });
    const pad = sigPad($('#sg')); $('#sgclr').onclick = () => pad.clear();
    $('#sgsave').onclick = async () => { if (pad.empty()) return toast('Сначала распишитесь в поле', true); const r = await post('/orders/' + o.id + '/signature', { kind: $('#sk').value, png: pad.png(), name: o.clientName }); if (done(r, 'Подпись сохранена')) rel(); };
    get('/vehicles/history?orderId=' + o.id).then(r => { const el = $('#vh'); if (!el) return; if (!r.ok || r.orders.length < 2) { el.textContent = r.ok && r.visits ? `Визитов: ${r.visits}` : 'Раньше этот автомобиль у нас не обслуживался.'; if (r.ok && r.orders.length === 1) el.textContent = 'Это первый наряд по автомобилю.'; return; }
      el.innerHTML = `<div style="margin-bottom:6px">Визитов: <b>${r.visits}</b>${isM() ? '' : ' · потрачено: <b>' + rub(r.spent) + '</b>'}${r.lastMileage ? ' · последний пробег: ' + r.lastMileage + ' км' : ''}</div>` + r.orders.filter(x => x.id !== o.id).slice(0, 8).map(x => `<div style="padding:5px 0;border-top:1px solid var(--line)"><a href="#o/${x.id}"><b>${esc(x.number)}</b></a> · ${rd(x.issuedDate || x.openedAt)} · ${esc(stName(x.status))}${x.mileage ? ' · ' + x.mileage + ' км' : ''}<div>${x.works.map(w => esc(w.name)).join('; ') || '—'}</div>${x.parts && x.parts.length ? `<div class="small muted">Детали: ${x.parts.map(w => esc((w.brand ? w.brand + ' ' : '') + w.name) + (w.qty > 1 ? ' ×' + w.qty : '')).join('; ')}</div>` : ''}</div>`).join(''); });
  }

  // ---------- edit any order line as a whole ----------
  const changedOnly = (d, w, map) => { const o = {}; for (const [k, v] of Object.entries(d)) { const cur = map[k] !== undefined ? map[k] : w[k]; if (String(v) !== String(cur == null ? '' : cur)) o[k] = v; } return o; };
  function editWork(o, w, rel) {
    if (!w) return;
    modal(`<h2>Работа</h2><div id="f"><label>Название</label><input name="name" value="${esc(w.name)}"><div class="wo-grid"><div><label>Группа</label><input name="grp" value="${esc(w.grp)}"></div><div><label>Механик</label><select name="mechanicId">${mastersOpt(w.mechanicId, '— как в наряде —')}</select></div>
<div><label>Нормо-часы</label><input name="hours" value="${w.hours}" inputmode="decimal"></div><div><label>Цена н/ч, ₽</label><input name="rate" value="${w.rate}" inputmode="decimal"></div><div><label>Сумма, ₽</label><input name="price" value="${w.price}" inputmode="decimal"></div>
<div><label>Согласование</label><select name="approval">${[['approved', 'Согласовано'], ['draft', 'Не согласовано'], ['rejected', 'Отказ клиента']].map(a => `<option value="${a[0]}" ${a[0] === w.approval ? 'selected' : ''}>${a[1]}</option>`).join('')}</select></div></div>
<label>Заметка</label><input name="note" value="${esc(w.note || '')}"><div class="small muted" style="margin-top:6px">Меняете часы или цену н/ч, а сумму не трогаете — сумма пересчитается сама. Каждое изменение пишется в журнал.</div>
<div class="wo-row" style="margin-top:12px"><button class="btn" id="go">Сохранить</button><button class="btn ghost" id="x">Отмена</button></div></div>`, m => {
      $('#x', m).onclick = () => closeModal(m);
      $('#go', m).onclick = async () => { const d = changedOnly(form($('#f', m)), w, { mechanicId: w.mechanicId || '' }); if ((d.hours !== undefined || d.rate !== undefined) && d.price === undefined) delete d.price; if (!Object.keys(d).length) { closeModal(m); return; } const r = await put('/orders/' + o.id + '/works/' + w.id, d); if (done(r, 'Работа изменена')) { closeModal(m); rel(); } };
    });
  }
  function editPart(o, p, rel) {
    if (!p) return; const free = p.source === 'other' || p.source === 'client', nobuy = window.STO_LK && window.STO_LK.nobuy;
    modal(`<h2>Деталь</h2><div id="f"><label>Название</label><input name="name" value="${esc(p.name)}"><div class="wo-grid"><div><label>Бренд</label><input name="brand" value="${esc(p.brand || '')}"></div><div><label>Артикул</label><input name="article" value="${esc(p.article || '')}"></div>
<div><label>Количество</label><input name="qty" value="${p.qty}" inputmode="decimal"></div><div><label>Цена для клиента, ₽</label><input name="price" value="${p.price}" inputmode="decimal"></div>${nobuy ? '' : `<div><label>Закупка, ₽</label><input name="cost" value="${p.cost || 0}" inputmode="decimal"></div>`}<div><label>Поставщик</label><input name="supplier" value="${esc(p.supplier || '')}"></div>
<div><label>Источник</label>${free ? `<select name="source"><option value="other" ${p.source === 'other' ? 'selected' : ''}>Прочее / купили сами</option><option value="client" ${p.source === 'client' ? 'selected' : ''}>Привёз клиент (в сумму не входит)</option></select>` : `<input value="${p.source === 'stock' ? 'Со склада (резерв)' : 'Заказ у поставщика'}" disabled>`}</div>
<div><label>Согласование</label><select name="approval">${[['approved', 'Согласовано'], ['draft', 'Не согласовано'], ['rejected', 'Отказ клиента']].map(a => `<option value="${a[0]}" ${a[0] === p.approval ? 'selected' : ''}>${a[1]}</option>`).join('')}</select></div></div>
<label>Заметка</label><input name="note" value="${esc(p.note || '')}">${free ? '' : '<div class="small muted" style="margin-top:6px">Деталь связана со складом / заказом: количество и цена пересоздают резерв автоматически. Источник менять нельзя — удалите деталь и добавьте заново.</div>'}
<div class="wo-row" style="margin-top:12px"><button class="btn" id="go">Сохранить</button><button class="btn ghost" id="x">Отмена</button></div></div>`, m => {
      $('#x', m).onclick = () => closeModal(m);
      $('#go', m).onclick = async () => { const d = changedOnly(form($('#f', m)), p, {}); if (!Object.keys(d).length) { closeModal(m); return; } const r = await put('/orders/' + o.id + '/parts/' + p.id, d); if (done(r, 'Деталь изменена')) { closeModal(m); rel(); } };
    });
  }

  // ---------- order fields: custom fields and standard fields settings ----------
  async function pageFields() {
    shell('fields', SK); kpis();
    const r = await get('/fields'); if (!r.ok) { $('#body').innerHTML = `<div class="err">${esc(r.error || 'Нет доступа')}</div>`; return; }
    B.fields = r.fields.filter(f => f.active); B.std = r.std; const TY = r.types || {}, act = r.fields.filter(f => f.active), arch = r.fields.filter(f => !f.active);
    const row = (f, i) => `<div class="wo-frow" data-id="${f.id}"><div class="fm"><b>${esc(f.label)}</b> <span class="bd sm info">${esc((TY[f.type] || f.type).split(' (')[0])}</span>${f.required ? ' <span class="bd sm st-approval">обязательное</span>' : ''}${f.type === 'list' ? `<div class="small muted">${f.options.map(esc).join(' · ')}</div>` : ''}${f.hint ? `<div class="small muted">${esc(f.hint)}</div>` : ''}</div>
<div class="wo-row">${f.active ? `<a class="btn ghost sm ico" data-up title="Выше" ${i === 0 ? 'style="visibility:hidden"' : ''}>${IC('arrowl').replace('class="i"', 'class="i rot90"')}</a><a class="btn ghost sm ico" data-dn title="Ниже" ${i === act.length - 1 ? 'style="visibility:hidden"' : ''}>${IC('arrowr').replace('class="i"', 'class="i rot90"')}</a><a class="btn ghost sm ico" data-ed title="Изменить">${IC('edit')}</a><a class="btn soft-r sm ico" data-ar title="Убрать из наряда (значения в старых нарядах сохранятся)">${IC('trash')}</a>` : '<a class="btn ghost sm" data-rs>Вернуть</a>'}</div></div>`;
    $('#body').innerHTML = `<div class="note"><b>Как это работает.</b> Свои поля появляются в форме нового наряда и в карточке; можно сделать их обязательными (без них наряд не выдать). Убранное поле уходит в архив: уже внесённые значения не теряются. Стандартные поля можно скрыть или сделать обязательными в таблице ниже.<br><b>Правка выданного наряда.</b> Пока наряд не выдан, правится всё. После выдачи суммы, строки работ и деталей и скидка заблокированы (акт проведён, склад списан), а данные клиента и авто, диагностику и свои поля править можно только с указанием причины. Любое изменение пишется в журнал: кто, когда, было, стало.</div>
<div class="card"><div class="wo-row sp"><h2 style="margin:0">Свои поля наряда</h2><button class="btn" id="fadd">${IC('plus')}Добавить поле</button></div><div id="fl" style="margin-top:10px">${act.map(row).join('') || '<div class="muted small">Своих полей пока нет. Например: «Источник клиента», «Номер ключа», «Дата следующего ТО», «Страховая».</div>'}</div>${arch.length ? `<details style="margin-top:12px"><summary class="muted small" style="cursor:pointer">Убранные поля (${arch.length})</summary><div style="margin-top:8px">${arch.map(row).join('')}</div></details>` : ''}</div>
<div class="card"><h2>Стандартные поля</h2><div class="tw"><table><thead><tr><th>Поле</th><th class="center">Показывать</th><th class="center">Обязательное</th></tr></thead><tbody>${r.std.map(s => `<tr><td>${esc(s.label)}</td><td class="center"><input type="checkbox" data-sk="${s.key}" data-sf="hidden" ${s.hidden ? '' : 'checked'} ${s.canHide && !s.required ? '' : 'disabled'}></td><td class="center"><input type="checkbox" data-sk="${s.key}" data-sf="required" ${s.required ? 'checked' : ''} ${s.canRequire ? '' : 'disabled'}></td></tr>`).join('')}</tbody></table></div><div class="small muted" style="margin-top:8px">Клиент, марка и модель — основа наряда, их нельзя скрыть или сделать необязательными. Обязательные поля проверяются при создании наряда и перед выдачей.</div></div>`;
    const reload = () => pageFields(), byId = id => r.fields.find(f => f.id == id);
    const edit = f => { f = f || { type: 'text', options: [] }; modal(`<h2>${f.id ? 'Поле наряда' : 'Новое поле наряда'}</h2><div id="f"><label>Название</label><input name="label" value="${esc(f.label || '')}" placeholder="Например: Номер ключа"><div class="wo-grid"><div><label>Тип</label><select name="type">${Object.entries(TY).map(([k, v]) => `<option value="${k}" ${k === f.type ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div><div><label>&nbsp;</label><label class="wo-chk"><input type="checkbox" name="required" ${f.required ? 'checked' : ''}> Обязательное (без него наряд не выдать)</label></div></div>
<div id="optw" ${f.type === 'list' ? '' : 'hidden'}><label>Варианты списка (каждый с новой строки)</label><textarea name="options">${esc((f.options || []).join('\n'))}</textarea></div><label>Подсказка под полем (необязательно)</label><input name="hint" value="${esc(f.hint || '')}">
<div class="wo-row" style="margin-top:12px"><button class="btn" id="go">Сохранить</button><button class="btn ghost" id="x">Отмена</button></div></div>`, m => { const ty = $('[name=type]', m); ty.onchange = () => { $('#optw', m).hidden = ty.value !== 'list'; }; $('#x', m).onclick = () => closeModal(m);
      $('#go', m).onclick = async () => { const d = form($('#f', m)); if (f.id) d.id = f.id; const x = await post('/fields', d); if (done(x, 'Поле сохранено')) { closeModal(m); reload(); } }; }); };
    $('#fadd').onclick = () => edit();
    const ids = () => [...$('#fl').querySelectorAll('.wo-frow')].map(e => +e.dataset.id);
    $('#body').onclick = async e => {
      const a = e.target.closest('a'); if (!a) return; const rw = a.closest('.wo-frow'); if (!rw) return; const id = +rw.dataset.id;
      if (a.hasAttribute('data-ed')) return edit(byId(id));
      if (a.hasAttribute('data-ar')) { if (confirm('Убрать поле «' + byId(id).label + '» из нарядов? Значения в уже созданных нарядах сохранятся.')) { if (done(await del('/fields/' + id), 'Поле убрано')) reload(); } return; }
      if (a.hasAttribute('data-rs')) { if (done(await post('/fields/' + id + '/restore', {}), 'Поле возвращено')) reload(); return; }
      if (a.hasAttribute('data-up') || a.hasAttribute('data-dn')) { const l = ids(), i = l.indexOf(id), j = i + (a.hasAttribute('data-up') ? -1 : 1); if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; if (done(await post('/fields/order', { ids: l }))) reload(); }
    };
    $('#body').onchange = async e => { const c = e.target; if (!c.dataset || !c.dataset.sk) return; const v = c.dataset.sf === 'hidden' ? !c.checked : c.checked; const x = await post('/fields/std', { [c.dataset.sk]: { [c.dataset.sf]: v } }); if (done(x, 'Сохранено')) { B.std = x.std; pageFields(); } };
  }

  async function pickNorm(o, rel) {
    const m = modal(`<h2>Справочник нормо-часов</h2><p class="muted small" style="margin:0 0 6px">Часы пересчитаны под класс авто (${esc((B.catalog.classes[o.carClass] || '').split('(')[0])}). Значения — ориентир, можно поправить в строке наряда.</p><div class="wo-row"><input id="nq" placeholder="Поиск: масло, колодки, ГРМ…" style="flex:1"><select id="ng" style="max-width:210px"><option value="">Все группы</option>${B.catalog.groups.map(g => `<option>${esc(g.grp)}</option>`).join('')}</select></div><div id="nl" style="margin-top:8px;max-height:60vh;overflow:auto"></div><div class="wo-row" style="margin-top:8px"><button class="btn ghost" id="x">Закрыть</button></div>`, m => {
      $('#x', m).onclick = () => { closeModal(m); rel(); };
      const load = async () => { const p = new URLSearchParams({ q: $('#nq', m).value, grp: $('#ng', m).value, carClass: o.carClass, make: o.make, model: o.model, limit: 80 }); const r = await get('/norms?' + p); $('#nl', m).innerHTML = r.ok ? r.norms.map(n => `<div class="wo-row sp" style="padding:7px 0;border-bottom:1px solid var(--line)"><div style="flex:1"><b>${esc(n.name)}</b><div class="small muted">${esc(n.grp)} · ${n.hours} н/ч${isM() ? '' : ' × ' + money(n.rate) + ' = ' + money(n.price) + ' ₽'}${n.approx ? ' · ориентир' : ''}</div></div><button class="btn sm" data-n="${n.id}">+</button></div>`).join('') || '<div class="muted">Ничего не найдено</div>' : ''; };
      let tm; $('#nq', m).oninput = () => { clearTimeout(tm); tm = setTimeout(load, 200); }; $('#ng', m).onchange = load; load();
      $('#nl', m).onclick = async e => { const id = e.target.dataset && e.target.dataset.n; if (!id) return; const r = await post('/orders/' + o.id + '/works', { normId: id }); if (done(r, 'Работа добавлена')) e.target.innerHTML = IC('check'); };
    });
  }
  async function pickPart(o, rel) {
    const m = modal(`<h2>Деталь со склада / проценка</h2><p class="muted small" style="margin:0 0 6px">${B.partsOn ? 'Поиск по складу. Если детали нет — смотрите проценку у поставщиков в разделе «Запчасти» и добавьте деталь вручную с источником «заказ».' : 'Склад не подключён — добавляйте вручную.'}</p><div class="wo-row"><input id="pq" placeholder="Артикул или название" style="flex:1"><button class="btn" id="ps">Найти</button></div><div id="pl" style="margin-top:8px;max-height:55vh;overflow:auto"></div><div class="wo-row" style="margin-top:8px"><button class="btn ghost" id="x">Закрыть</button></div>`, m => {
      $('#x', m).onclick = () => { closeModal(m); rel(); };
      const go = async () => { const r = await get('/parts/search?q=' + encodeURIComponent($('#pq', m).value)); const it = (r.items || []); window.__woItems = it; $('#pl', m).innerHTML = it.length ? it.slice(0, 40).map((x, i) => `<div class="wo-row sp" style="padding:7px 0;border-bottom:1px solid var(--line)"><div style="flex:1"><b>${esc([x.brand, x.name].filter(Boolean).join(' '))}</b><div class="small muted">${esc(x.article || '')} · на складе: ${x.available != null ? x.available : (x.qty != null ? x.qty : '—')} · ${money(x.sell_price || x.price || 0)} ₽</div></div><button class="btn sm" data-i="${i}">${IC('plus')}В наряд</button></div>`).join('') : '<div class="muted">Ничего не найдено на складе</div>'; };
      $('#ps', m).onclick = go; $('#pq', m).onkeydown = e => { if (e.key === 'Enter') go(); };
      $('#pl', m).onclick = async e => { const i = e.target.dataset && e.target.dataset.i; if (i == null) return; const x = window.__woItems[+i]; const r = await post('/orders/' + o.id + '/parts', { itemId: x.id || x.item_id, name: x.name, article: x.article, brand: x.brand, qty: 1, price: x.sell_price || x.price || 0, cost: x.buy_price || x.cost || 0, source: 'stock' }); if (done(r, 'Деталь добавлена, резерв поставлен')) e.target.innerHTML = IC('check'); };
    });
  }

  // ---------- standard hours catalog ----------
  async function pageNorms() {
    shell('norms', `<div class="warnbox">Нормо-часы в справочнике — <b>ориентир</b> по типовым нормам, не заводские. Поправьте под ваш сервис. Для точной нормы по марке/модели добавьте строку с тем же названием и указанной маркой.</div>
<div class="card"><div class="wo-row"><input id="nq" placeholder="Поиск работы" style="flex:1;min-width:200px"><select id="ng" style="max-width:240px"><option value="">Все группы</option>${B.catalog.groups.map(g => `<option>${esc(g.grp)}</option>`).join('')}</select><select id="nc" style="max-width:240px">${Object.entries(B.catalog.classes).map(([k, v]) => `<option value="${k}" ${k === 'mid' ? 'selected' : ''}>Класс: ${esc(v.split('(')[0])}</option>`).join('')}</select>${isM() ? '' : '<button class="btn" id="nadd">' + IC('plus') + 'Работа</button>'}</div><div class="tw" style="margin-top:10px"><table><thead><tr><th>Работа</th><th>Группа</th><th class="right">Н/ч</th><th class="right">₽/н/ч</th><th class="right">Цена</th><th></th></tr></thead><tbody id="nt"></tbody></table></div></div>`);
    kpis();
    const load = async () => { const p = new URLSearchParams({ q: $('#nq').value, grp: $('#ng').value, carClass: $('#nc').value, all: '1', limit: 400 }); const r = await get('/norms?' + p); $('#nt').innerHTML = r.norms.map(n => `<tr><td>${esc(n.name)}${n.make ? ` <span class="bd sm info">${esc(n.make + ' ' + n.model)}</span>` : ''}${n.approx ? ' <span class="small muted">ориентир</span>' : ''}</td><td class="small muted">${esc(n.grp)}</td><td class="right">${n.hours}</td><td class="right">${money(n.rate)}</td><td class="right"><b>${money(n.price)}</b></td><td class="nowrap">${isM() ? '' : `<a class="btn ghost sm" data-e="${n.id}">изм.</a>`}</td></tr>`).join(''); window.__norms = r.norms; };
    let tm; $('#nq').oninput = () => { clearTimeout(tm); tm = setTimeout(load, 200); }; $('#ng').onchange = load; $('#nc').onchange = load; load();
    const edit = n => { n = n || {}; const m = modal(`<h2>${n.id ? 'Работа' : 'Новая работа'}</h2><div id="f"><label>Название</label><input name="name" value="${esc(n.name || '')}"><div class="wo-grid"><div><label>Нормо-часы (базовый класс)</label><input name="hours" value="${n.baseHours || n.hours || 1}"></div><div><label>Группа</label><input name="grp" list="gl" value="${esc(n.grp || '')}"><datalist id="gl">${B.catalog.groups.map(g => `<option>${esc(g.grp)}</option>`).join('')}</datalist></div><div><label>Марка (для точной нормы)</label><input name="make" value="${esc(n.make || '')}"></div><div><label>Модель</label><input name="model" value="${esc(n.model || '')}"></div></div><label>Примечание</label><input name="note" value="${esc(n.note || '')}"><label style="display:block;margin-top:8px"><input type="checkbox" name="approx" ${n.approx !== false ? 'checked' : ''}> ориентировочная норма</label><div class="wo-row" style="margin-top:12px"><button class="btn" id="go">Сохранить</button>${n.id ? '<button class="btn soft-r" id="rm">Убрать из справочника</button>' : ''}<button class="btn ghost" id="x">Отмена</button></div></div>`, m => { $('#x', m).onclick = () => closeModal(m); $('#go', m).onclick = async () => { const d = form($('#f', m)); if (n.id) d.id = n.id; const r = await post('/norms', d); if (done(r, 'Сохранено')) { closeModal(m); load(); } }; if ($('#rm', m)) $('#rm', m).onclick = async () => { if (confirm('Убрать работу из справочника?')) { await del('/norms/' + n.id); closeModal(m); load(); } }; }); };
    if ($('#nadd')) $('#nadd').onclick = () => edit(); $('#nt').onclick = e => { const id = e.target.dataset && e.target.dataset.e; if (id) edit(window.__norms.find(x => x.id == id)); };
  }

  // ---------- rates ----------
  async function pageRates() {
    const r = await get('/rates'); shell('rates', '');
    const CL = r.classes, rows = r.rates;
    $('#body').innerHTML = `<div class="card"><h2>Стоимость нормо-часа</h2><p class="muted small">Применяется самая точная строка: группа работ + класс авто, затем только группа, затем только класс, затем базовая. Цену в строке наряда всегда можно поправить.</p><div class="tw"><table><thead><tr><th>Название</th><th>Группа работ</th><th>Класс авто</th><th class="right">₽ за н/ч</th><th></th></tr></thead><tbody>${rows.map(x => `<tr><td>${esc(x.name)}</td><td>${esc(x.grp || 'любая')}</td><td>${x.car_class ? esc(CL[x.car_class].split('(')[0]) : 'любой'}</td><td class="right"><b>${money(x.rate)}</b></td><td class="nowrap"><a class="btn ghost sm" data-e="${x.id}">изм.</a></td></tr>`).join('')}</tbody></table></div><div style="margin-top:10px"><button class="btn" id="radd">${IC('plus')}Расценка</button></div></div>
<div class="card"><h2>Коэффициенты классов авто</h2><p class="muted small">Нормо-часы справочника умножаются на коэффициент класса (если нет точной нормы для марки).</p><div class="wo-grid" id="ck">${Object.entries(CL).map(([k, v]) => `<div><label>${esc(v.split('(')[0])}</label><input name="${k}" value="${r.classK[k]}"></div>`).join('')}</div><button class="btn sm" id="cksave" style="margin-top:10px">Сохранить коэффициенты</button></div>`;
    $('#cksave').onclick = async () => { const d = form($('#ck')); const x = await post('/class-k', d); done(x, 'Сохранено'); };
    const edit = x => { x = x || {}; const m = modal(`<h2>${x.id ? 'Расценка' : 'Новая расценка'}</h2><div id="f"><label>Название</label><input name="name" value="${esc(x.name || '')}"><label>Группа работ</label><select name="grp"><option value="">любая</option>${B.catalog.groups.map(g => `<option ${g.grp === x.grp ? 'selected' : ''}>${esc(g.grp)}</option>`).join('')}</select><label>Класс авто</label><select name="carClass"><option value="">любой</option>${Object.entries(CL).map(([k, v]) => `<option value="${k}" ${k === x.car_class ? 'selected' : ''}>${esc(v.split('(')[0])}</option>`).join('')}</select><label>Стоимость нормо-часа, ₽</label><input name="rate" value="${x.rate || ''}"><div class="wo-row" style="margin-top:12px"><button class="btn" id="go">Сохранить</button>${x.id ? '<button class="btn soft-r" id="rm">Удалить</button>' : ''}<button class="btn ghost" id="x">Отмена</button></div></div>`, m => { $('#x', m).onclick = () => closeModal(m); $('#go', m).onclick = async () => { const d = form($('#f', m)); if (x.id) d.id = x.id; const q = await post('/rates', d); if (done(q, 'Сохранено')) { closeModal(m); pageRates(); } }; if ($('#rm', m)) $('#rm', m).onclick = async () => { await del('/rates/' + x.id); closeModal(m); pageRates(); }; }); };
    $('#radd').onclick = () => edit(); $('#body').onclick = e => { const id = e.target.dataset && e.target.dataset.e; if (id) edit(rows.find(z => z.id == id)); };
  }

  // ---------- payroll ----------
  const monthStart = () => B.today.slice(0, 8) + '01';
  async function pagePayroll() {
    const sub = view.sub || 'calc';
    shell('payroll', `<div class="wo-sub">${[['calc', 'Расчёт'], ['st', 'Ведомости'], ['schemes', 'Схемы оплаты'], ['adj', 'Премии и штрафы'], ['pay', 'Выплаты']].map(x => `<a data-s="${x[0]}" class="${sub === x[0] ? 'on' : ''}">${x[1]}</a>`).join('')}</div><div id="sb"></div>`);
    $('.wo-sub').onclick = e => { if (e.target.dataset && e.target.dataset.s) { view.sub = e.target.dataset.s; pagePayroll(); } };
    kpis(); const sb = $('#sb');
    if (sub === 'calc') {
      sb.innerHTML = `<div class="card"><h2>Расчёт зарплаты по закрытым нарядам</h2><p class="muted small">В расчёт попадают работы выданных нарядов за период, которые ещё не вошли в ведомость.</p><div class="wo-row" style="align-items:end"><div><label>С</label><input type="date" id="pf" value="${view.pf || monthStart()}"></div><div><label>По</label><input type="date" id="pt" value="${view.pt || B.today}"></div><button class="btn" id="pc">Рассчитать</button></div><div id="pr" style="margin-top:12px"></div></div>`;
      const calc = async () => { view.pf = $('#pf').value; view.pt = $('#pt').value; const r = await get('/payroll/preview?from=' + view.pf + '&to=' + view.pt); const el = $('#pr'); if (!r.ok) { el.innerHTML = `<div class="err">${esc(r.error)}</div>`; return; }
        el.innerHTML = r.lines.length ? `${r.noScheme.length ? `<div class="warnbox">Не задана схема оплаты: ${esc(r.noScheme.join(', '))}. Задайте во вкладке «Схемы оплаты».</div>` : ''}<div class="tw"><table><thead><tr><th>Механик</th><th>Схема</th><th class="right">Нар.</th><th class="right">Н/ч</th><th class="right">Работы</th><th class="right">Начислено</th><th class="right">Премия</th><th class="right">Штраф</th><th class="right">К выплате</th></tr></thead><tbody>${r.lines.map(l => `<tr><td><b>${esc(l.name)}</b></td><td class="small">${esc(l.schemeRu)}</td><td class="right">${l.ordersN}</td><td class="right">${l.hours}</td><td class="right">${money(l.worksBase)}</td><td class="right">${money(l.byPercent + l.byHours + l.byParts + l.salary)}</td><td class="right">${money(l.bonus)}</td><td class="right">${money(l.fine)}</td><td class="right"><b>${money(l.total)}</b></td></tr>`).join('')}</tbody><tfoot><tr><td colspan="8">Итого</td><td class="right">${money(r.total)}</td></tr></tfoot></table></div><div style="margin-top:12px"><button class="btn ok" id="mk">Создать ведомость</button></div>` : '<div class="muted">За период нет закрытых нарядов и начислений.</div>';
        if ($('#mk')) $('#mk').onclick = async () => { const x = await post('/payroll/statements', { from: view.pf, to: view.pt, force: !!r.noScheme.length }); if (done(x, 'Ведомость создана (черновик)')) { view.sub = 'st'; pagePayroll(); } }; };
      $('#pc').onclick = calc; calc();
    } else if (sub === 'st') {
      const r = await get('/payroll/statements'); sb.innerHTML = r.statements.length ? r.statements.map(s => `<div class="card"><div class="wo-row sp"><div><b style="font-size:16px">${esc(s.number)}</b> · ${rd(s.from)} — ${rd(s.to)} <span class="bd dot ${s.status === 'paid' ? 'st-paid' : s.status === 'approved' ? 'st-in_work' : 'st-draft'}">${esc(s.statusRu)}</span></div><div><b>${rub(s.total)}</b> <span class="muted small">выплачено ${money(s.paid)}</span></div></div><div class="tw"><table><thead><tr><th>Механик</th><th class="right">Начислено</th><th class="right">Выплачено</th><th class="right">Осталось</th><th></th></tr></thead><tbody>${s.lines.map(l => `<tr><td>${esc(l.name)} <span class="muted small">${l.ordersN} нар., ${l.hours} н/ч</span></td><td class="right">${money(l.total)}</td><td class="right">${money(l.paid)}</td><td class="right"><b>${money(l.due)}</b></td><td>${s.status !== 'draft' && l.due > 0.009 ? `<a class="btn sm" data-pay="${s.id}|${l.masterId}|${l.due}|${esc(l.name)}">выплатить</a>` : ''}</td></tr>`).join('')}</tbody></table></div><div class="wo-row" style="margin-top:10px"><a class="btn ghost sm" target="_blank" href="${API}/payroll/statements/${s.id}/pdf">PDF ведомости</a>${s.status === 'draft' ? `<button class="btn ok sm" data-ap="${s.id}">Утвердить (начислить в бухгалтерии)</button>` : ''}<button class="btn soft-r sm" data-dl="${s.id}">Удалить</button></div></div>`).join('') : '<div class="card muted">Ведомостей пока нет. Сделайте расчёт и создайте ведомость.</div>';
      sb.onclick = async e => { const d = e.target.dataset || {}; if (d.ap) { const x = await post('/payroll/statements/' + d.ap + '/approve'); if (done(x, 'Утверждено, проводки Дт 26.5 Кт 70 созданы')) pagePayroll(); } else if (d.dl) { if (confirm('Удалить ведомость? Если она утверждена, в бухгалтерии будет сторно.')) { const x = await del('/payroll/statements/' + d.dl); if (done(x, 'Удалено')) pagePayroll(); } } else if (d.pay) { const [sid, mid, due, name] = d.pay.split('|'); payoutDlg(+mid, name, +due, +sid); } };
    } else if (sub === 'schemes') {
      const r = await get('/payroll/schemes'); const K = r.kinds;
      sb.innerHTML = `<div class="note">Схемы: процент от работ, ставка за нормо-час, оклад, оклад + процент или + ставка. Дополнительно — процент от запчастей в нарядах механика.</div>` + r.schemes.map(x => { const s = x.scheme || {}; return `<div class="card" data-m="${x.masterId}"><div class="wo-row sp"><b>${esc(x.name)}</b><span class="muted small">${esc(x.speciality || '')}</span></div><div class="wo-grid"><div><label>Схема</label><select name="kind">${Object.entries(K).map(([k, v]) => `<option value="${k}" ${k === (s.kind || 'percent') ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div><div><label>Процент от работ, %</label><input name="percent" value="${s.percent || 0}"></div><div><label>Ставка за н/ч, ₽</label><input name="hourlyRate" value="${s.hourlyRate || 0}"></div><div><label>Оклад в месяц, ₽</label><input name="salary" value="${s.salary || 0}"></div><div><label>% от запчастей</label><input name="partsPercent" value="${s.partsPercent || 0}"></div></div><button class="btn sm" data-sv style="margin-top:8px">Сохранить</button></div>`; }).join('');
      sb.onclick = async e => { if (!(e.target.dataset && 'sv' in e.target.dataset)) return; const c = e.target.closest('[data-m]'); const d = form(c); d.masterId = c.dataset.m; const x = await post('/payroll/schemes', d); done(x, 'Схема сохранена'); };
    } else if (sub === 'adj') {
      const r = await get('/payroll/adjustments'); sb.innerHTML = `<div class="card"><h2>Премия или штраф</h2><div id="af" class="wo-grid"><div><label>Механик</label><select name="masterId">${mastersOpt('', '— выберите —')}</select></div><div><label>Тип</label><select name="kind"><option value="bonus">Премия</option><option value="fine">Штраф</option></select></div><div><label>Сумма, ₽</label><input name="amount"></div><div><label>Дата</label><input type="date" name="date" value="${B.today}"></div><div style="grid-column:1/-1"><label>За что</label><input name="comment"></div></div><button class="btn" id="aadd" style="margin-top:10px">Добавить</button></div><div class="card"><div class="tw"><table><thead><tr><th>Дата</th><th>Механик</th><th>Тип</th><th class="right">Сумма</th><th>За что</th><th></th></tr></thead><tbody>${r.items.map(a => `<tr><td>${rd(a.date)}</td><td>${esc(a.masterName)}</td><td>${a.kind === 'fine' ? '<span class="wo-debt">штраф</span>' : '<span class="wo-good">премия</span>'}</td><td class="right">${money(a.amount)}</td><td>${esc(a.comment)}${a.statement_id ? ' <span class="muted small">(в ведомости)</span>' : ''}</td><td>${a.statement_id ? '' : `<a class="btn soft-r sm ico" data-d="${a.id}" title="Удалить">${IC('trash')}</a>`}</td></tr>`).join('')}</tbody></table></div></div>`;
      $('#aadd').onclick = async () => { const x = await post('/payroll/adjustments', form($('#af'))); if (done(x, 'Добавлено')) pagePayroll(); }; sb.onclick = async e => { const id = e.target.dataset && e.target.dataset.d; if (id) { const x = await del('/payroll/adjustments/' + id); if (done(x)) pagePayroll(); } };
    } else {
      const r = await get('/payroll/payouts'); sb.innerHTML = `<div class="card"><div class="wo-row sp"><h2 style="margin:0">Выплаты механикам</h2><button class="btn sm" id="adv">${IC('plus')}Аванс</button></div><div class="tw"><table><thead><tr><th>Дата</th><th>Механик</th><th>Вид</th><th>Способ</th><th class="right">Сумма</th><th></th></tr></thead><tbody>${r.payouts.map(p => `<tr><td>${rd(p.date)}</td><td>${esc(p.masterName)}</td><td>${p.kind === 'advance' ? 'аванс' : 'по ведомости'}</td><td>${esc(p.methodRu)}</td><td class="right"><b>${money(p.amount)}</b></td><td><a class="btn soft-r sm" data-d="${p.id}">отменить</a></td></tr>`).join('') || '<tr><td colspan="6" class="muted">Выплат нет</td></tr>'}</tbody></table></div></div>`;
      $('#adv').onclick = () => payoutDlg(0, '', 0, 0); sb.onclick = async e => { const id = e.target.dataset && e.target.dataset.d; if (id && confirm('Отменить выплату? В бухгалтерии будет сторно.')) { const x = await del('/payroll/payouts/' + id); if (done(x, 'Отменено')) pagePayroll(); } };
    }
  }
  function payoutDlg(mid, name, due, sid) {
    const m = modal(`<h2>${sid ? 'Выплата: ' + esc(name) : 'Аванс механику'}</h2><div id="f">${mid ? '' : `<label>Механик</label><select name="masterId">${mastersOpt('', '— выберите —')}</select>`}<div class="wo-grid"><div><label>Сумма, ₽</label><input name="amount" value="${due || ''}"></div><div><label>Способ</label><select name="method"><option value="cash">Наличные (касса)</option><option value="bank">Расчётный счёт</option><option value="card">Карта</option></select></div><div><label>Дата</label><input type="date" name="date" value="${B.today}"></div></div><div class="small muted" style="margin-top:6px">Проводка: Дт 70 «Расчёты с персоналом» — Кт касса/счёт.</div><div class="wo-row" style="margin-top:12px"><button class="btn ok" id="go">Выплатить</button><button class="btn ghost" id="x">Отмена</button></div></div>`, m => { $('#x', m).onclick = () => closeModal(m); $('#go', m).onclick = async () => { const d = form($('#f', m)); d.masterId = mid || d.masterId; if (sid) d.statementId = sid; const r = await post('/payroll/payouts', d); if (done(r, 'Выплата проведена')) { closeModal(m); pagePayroll(); } }; });
  }

  // ---------- cars ----------
  async function pageCars() {
    shell('cars', `<div class="card"><input id="cq" placeholder="Госномер, марка, клиент, VIN" value="${esc(view.cq || '')}"><div id="cl" style="margin-top:10px"></div></div>`); kpis();
    const load = async () => { view.cq = $('#cq').value; const r = await get('/vehicles?q=' + encodeURIComponent(view.cq || '')); $('#cl').innerHTML = r.vehicles.map(v => `<div class="wo-row sp" style="padding:8px 0;border-bottom:1px solid var(--line)"><div>${plate(v.plate)} <b>${esc(v.make + ' ' + v.model)}</b><div class="small muted">${esc(v.client_name)} ${esc(v.client_phone)} · визитов ${v.visits}</div></div><a class="btn ghost sm" data-h="${esc(v.plate)}">история</a></div>`).join('') || EMPTY('empty-search', 'Ничего не найдено', 'Измените запрос.'); };
    let tm; $('#cq').oninput = () => { clearTimeout(tm); tm = setTimeout(load, 250); }; load();
    $('#cl').onclick = async e => { const p = e.target.dataset && e.target.dataset.h; if (!p) return; const r = await get('/vehicles/history?plate=' + encodeURIComponent(p)); if (!r.ok) return toast(r.error, true);
      modal(`<h2>${esc(p)} · история</h2><div class="wo-cards"><div><b>${r.visits}</b><span>визитов</span></div><div><b>${money(r.spent)} ₽</b><span>потрачено</span></div><div><b>${r.lastMileage || '—'}</b><span>последний пробег</span></div></div>${r.orders.map(x => `<div style="padding:8px 0;border-top:1px solid var(--line)"><a href="#o/${x.id}" onclick="document.querySelector('.modal-bg').remove()"><b>${esc(x.number)}</b></a> · ${rd(x.issuedDate || x.openedAt)} ${stChip(x.status)} · ${money(x.total)} ₽${x.mileage ? ' · ' + x.mileage + ' км' : ''}<div class="small">${x.works.map(w => esc(w.name)).join('; ')}</div>${x.parts.length ? `<div class="small muted">Детали: ${x.parts.map(w => esc(w.name)).join('; ')}</div>` : ''}</div>`).join('')}<div style="margin-top:10px"><button class="btn ghost" onclick="this.closest('.modal-bg').remove()">Закрыть</button></div>`); };
  }

  // ---------- mechanic personal report ----------
  async function pageMe() {
    const f = view.mf || monthStart(), t = view.mt || B.today; const mid = isM() ? '' : (view.mid || (B.masters[0] || {}).id);
    shell('me', `<div class="card"><div class="wo-row" style="align-items:end">${isM() ? '' : `<div><label>Механик</label><select id="mm">${B.masters.map(m => `<option value="${m.id}" ${m.id == mid ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div>`}<div><label>С</label><input type="date" id="mf" value="${f}"></div><div><label>По</label><input type="date" id="mt" value="${t}"></div><button class="btn" id="mg">Показать</button></div></div><div id="mr"></div>`); kpis();
    const go = async () => { view.mf = $('#mf').value; view.mt = $('#mt').value; if ($('#mm')) view.mid = $('#mm').value; const r = await get('/me/report?from=' + view.mf + '&to=' + view.mt + (isM() ? '' : '&masterId=' + (view.mid || mid))); const el = $('#mr'); if (!r.ok) { el.innerHTML = `<div class="warnbox">${esc(r.error)}</div>`; return; } const T = r.totals;
      el.innerHTML = `<div class="wo-cards"><div><b>${T.orders}</b><span>нарядов закрыто</span></div><div><b>${T.hours}</b><span>нормо-часов</span></div><div><b>${money(T.worksBase)} ₽</b><span>сумма работ</span></div><div><b>${money(T.estimate)} ₽</b><span>заработок за период (оценка)</span></div><div><b class="${r.balance.owed > 0 ? 'wo-good' : ''}">${money(r.balance.owed)} ₽</b><span>начислено, но не выплачено</span></div></div>
<div class="note">Схема: <b>${esc(r.scheme ? r.scheme.kindRu : 'не задана')}</b>${r.scheme ? ` · ${r.scheme.percent ? r.scheme.percent + '% · ' : ''}${r.scheme.hourlyRate ? r.scheme.hourlyRate + ' ₽/н/ч · ' : ''}${r.scheme.salary ? 'оклад ' + money(r.scheme.salary) : ''}` : ''} ${T.salary ? `<br>Оклад за период: ${money(T.salary)} ₽` : ''} ${T.bonus ? `· премии: ${money(T.bonus)} ₽` : ''} ${T.fine ? `· штрафы: −${money(T.fine)} ₽` : ''}</div>
${r.currentOrders.length ? `<div class="card"><h2>Сейчас в работе</h2>${r.currentOrders.map(o => `<a class="wo-ord" href="#o/${o.id}" style="margin-bottom:8px"><div class="t"><b>${esc(o.number)}</b>${stChip(o.status)}</div><div class="car">${esc(o.make + ' ' + o.model)} ${plate(o.plate)}</div><div class="small muted">${esc(o.complaint || '')}</div></a>`).join('')}</div>` : ''}
<div class="card"><h2>Закрытые работы</h2><div class="tw"><table><thead><tr><th>Дата</th><th>Наряд</th><th>Работа</th><th class="right">Н/ч</th><th class="right">Сумма</th><th class="right">Мой заработок</th></tr></thead><tbody>${r.works.map(w => `<tr><td>${rd(w.date)}</td><td><a href="#o/${w.orderId}">${esc(w.number)}</a><div class="small muted">${esc(w.car)} ${esc(w.plate)}</div></td><td>${esc(w.work)}${w.inStatement ? ' <span class="small muted">в ведомости</span>' : ''}</td><td class="right">${w.hours}</td><td class="right">${money(w.base)}</td><td class="right"><b>${money(w.earn)}</b></td></tr>`).join('') || '<tr><td colspan="6" class="muted">Нет закрытых работ за период</td></tr>'}</tbody></table></div></div>
${r.adjustments.length ? `<div class="card"><h2>Премии и штрафы</h2>${r.adjustments.map(a => `<div>${rd(a.date)} · ${a.kind === 'fine' ? '<span class="wo-debt">штраф −' : '<span class="wo-good">премия +'}${money(a.amount)} ₽</span> ${esc(a.comment)}</div>`).join('')}</div>` : ''}
${r.payouts.length ? `<div class="card"><h2>Мои выплаты</h2>${r.payouts.map(p => `<div>${rd(p.date)} · <b>${money(p.amount)} ₽</b> · ${esc(p.methodRu)} · ${p.kind === 'advance' ? 'аванс' : 'по ведомости'}</div>`).join('')}</div>` : ''}`; };
    $('#mg').onclick = go; go();
  }

  // ---------- routing ----------
  function route() {
    const h = (location.hash || '#orders').slice(1), p = h.split('/'); view = view && view.name === p[0] ? view : { name: p[0] };
    if (isM() && ['norms', 'rates', 'payroll', 'cars', 'fields'].includes(p[0])) { location.hash = '#orders'; return; }
    ({ orders: pageOrders, o: () => pageOrder(+p[1]), norms: pageNorms, rates: pageRates, payroll: pagePayroll, cars: pageCars, fields: pageFields, me: pageMe }[p[0]] || pageOrders)();
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);
  get('/bootstrap').then(b => { if (b.ok === false) { root.innerHTML = '<div class="err">' + esc(b.error || 'Нет доступа') + '</div>'; return; } B = b; route(); });
})();
