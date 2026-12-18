/* ALPARTA STO - Goods / Works / Income and expense articles (sto/cat). No build. Mode - data-mode of #cat: goods | works | articles */
(function () {
  const root = document.getElementById('cat'); if (!root) return;
  const BASE = root.dataset.base, MODE = root.dataset.mode, ROLE = root.dataset.role, PRIV = ROLE !== 'master' && root.dataset.nobuy !== '1', API = BASE + '/api/cat';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = n => (Math.round((+n || 0) * 100) / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  const rub = n => num(n) + ' ₽';
  const IC = (n, c) => `<svg class="i${c ? ' ' + c : ''}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const $ = (s, r) => (r || root).querySelector(s), $$ = (s, r) => [...(r || root).querySelectorAll(s)];
  const jfetch = async (url, o) => { try { const r = await fetch(API + url, o); const j = await r.json().catch(() => ({ ok: false, error: 'Ошибка ответа сервера' })); if (!r.ok && j.ok !== false) j.ok = false; if (r.status === 401) location.href = BASE + '/login'; return j; } catch (e) { return { ok: false, error: 'Нет связи с сервером' }; } };
  const get = u => jfetch(u), post = (u, b) => jfetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) }), del = u => jfetch(u, { method: 'DELETE' });
  const toast = (m, err) => { if (window.stoToast) return window.stoToast(m, err ? 'err' : 'ok'); alert(m); };
  const ok = (r, msg) => { if (!r || r.ok === false) { toast((r && r.error) || 'Ошибка', true); return false; } if (msg) toast(msg); if (r.warning) toast(r.warning, true); return true; };
  const SK = '<div class="sk b"></div><div class="sk b" style="margin-top:12px"></div><div class="sk b" style="margin-top:12px"></div>';
  const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };
  function modal(html, onMount, cls) {
    const m = document.createElement('div'); m.className = 'modal-bg open'; m.innerHTML = `<div class="modal cat-md ${cls || ''}" role="dialog" aria-modal="true">${html}</div>`;
    m.onclick = e => { if (e.target === m) m.remove(); }; document.body.appendChild(m);
    const esc_ = e => { if (e.key === 'Escape') { m.remove(); document.removeEventListener('keydown', esc_); } }; document.addEventListener('keydown', esc_);
    $$('[data-close]', m).forEach(b => b.onclick = () => m.remove()); if (onMount) onMount(m); return m;
  }
  const form = el => { const o = {}; $$('[name]', el).forEach(e => { if (e.type === 'checkbox') { if (e.dataset.arr) { (o[e.dataset.arr] = o[e.dataset.arr] || []); if (e.checked) o[e.dataset.arr].push(e.value); } else o[e.name] = e.checked; } else if (e.type !== 'file') o[e.name] = e.value; }); return o; };
  const confirmBox = (title, text, yes, danger) => new Promise(res => { const m = modal(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="acts"><button class="btn outline" data-no>Отмена</button><button class="btn ${danger ? 'danger' : ''}" data-yes>${esc(yes || 'Да')}</button></div>`, mm => { $('[data-no]', mm).onclick = () => { mm.remove(); res(false); }; $('[data-yes]', mm).onclick = () => { mm.remove(); res(true); }; }); });
  const promptBox = (title, label, val, yes) => new Promise(res => { const m = modal(`<h2>${esc(title)}</h2><label>${esc(label)}</label><input name="v" value="${esc(val || '')}" autocomplete="off"><div class="acts"><button class="btn outline" data-no>Отмена</button><button class="btn" data-yes>${esc(yes || 'Сохранить')}</button></div>`, mm => { const i = $('[name=v]', mm); i.focus(); i.select(); const go = () => { mm.remove(); res(i.value.trim()); }; $('[data-no]', mm).onclick = () => { mm.remove(); res(null); }; $('[data-yes]', mm).onclick = go; i.onkeydown = e => { if (e.key === 'Enter') go(); }; }); });
  const field = (label, inner, hint) => `<div class="cat-f"><label>${label}</label>${inner}${hint ? `<small class="hint">${hint}</small>` : ''}</div>`;
  const download = u => { location.href = API + u; };
  const dtoday = () => new Date().toISOString().slice(0, 10);
  const ymd = d => d.toISOString().slice(0, 10);

  // ---------- shared part: file upload and preview ----------
  function importDialog(kind, url, title, hint, after) {
    const m = modal(`<h2>${esc(title)}</h2><p class="cat-muted">${hint}</p><input type="file" name="file" accept=".csv,.xlsx,.txt"><div id="pv" class="cat-pv"></div><div class="acts"><button class="btn outline" data-close>Закрыть</button><button class="btn" id="go" disabled>Загрузить</button></div>`, mm => {
      const f = $('[name=file]', mm), pv = $('#pv', mm), go = $('#go', mm);
      const send = async dry => { const fd = new FormData(); fd.append('file', f.files[0]); fd.append('dry', dry ? '1' : '0'); const r = await fetch(API + url, { method: 'POST', body: fd }).then(x => x.json()).catch(() => ({ ok: false, error: 'Нет связи' })); return r; };
      f.onchange = async () => { if (!f.files[0]) return; pv.innerHTML = SK; const r = await send(true); if (r.ok === false) { pv.innerHTML = `<div class="warnbox">${esc(r.error)}</div>`; go.disabled = true; return; } pv.innerHTML = `<div class="note">Будет создано: <b>${r.created}</b>, обновлено: <b>${r.updated}</b>${r.skipped ? `, пропущено: <b>${r.skipped}</b>` : ''}.</div>${(r.errors || []).slice(0, 6).map(e => `<div class="cat-muted">${esc(e)}</div>`).join('')}`; go.disabled = !(r.created || r.updated); };
      go.onclick = async () => { go.disabled = true; const r = await send(false); if (ok(r, `Готово: создано ${r.created}, обновлено ${r.updated}`)) { mm.remove(); after(); } else go.disabled = false; };
    }); return m;
  }
  const exportMenu = (u, label) => `<div class="cat-dd"><button class="btn outline" data-dd>${IC('download')}${label || 'Экспорт'}</button><div class="cat-ddm"><a href="${API}${u}.xlsx">Excel (.xlsx)</a><a href="${API}${u}.csv">CSV (.csv)</a></div></div>`;
  document.addEventListener('click', e => { const b = e.target.closest('[data-dd]'); $$('.cat-dd.open').forEach(x => { if (!b || x !== b.parentNode) x.classList.remove('open'); }); if (b) b.parentNode.classList.toggle('open'); });

  /* =====================================================================  GOODS  */
  async function goodsView() {
    const B = await get('/goods/bootstrap'); if (B.ok === false) { root.innerHTML = `<div class="warnbox">${esc(B.error)}</div>`; return; }
    const S = { group: 'all', q: '', low: false, arch: false, off: 0, groups: B.groups };
    root.innerHTML = `<div class="pagehead"><div><h1>Товары</h1><p>Номенклатура: карточки товаров, группы, цены и остатки склада. Подбор запчастей и склад работают с теми же карточками.</p></div>
      <div class="cat-acts">${PRIV ? `<button class="btn" id="new">${IC('plus')}Новый товар</button><button class="btn outline" id="imp">${IC('upload')}Импорт</button>` : ''}${exportMenu('/goods')}<a class="btn outline" href="${BASE}/parts/income">${IC('inbox')}Оприходовать</a></div></div>
      <div class="cat-split"><aside class="card cat-groups" id="grp"></aside><section class="cat-main"><div class="cat-bar"><div class="tsearch cat-search">${IC('search')}<input id="q" placeholder="Артикул, наименование, бренд или кросс" autocomplete="off"></div>
      <div class="seg" id="flt"><button class="on" data-f="all">Все</button><button data-f="low">Мало на складе</button>${PRIV ? '<button data-f="arch">Архив</button>' : ''}</div></div><div id="kp" class="cat-kp"></div><div id="tb" class="cat-tb">${SK}</div><div id="pg" class="cat-pg"></div></section></div>`;
    const grp = $('#grp');
    const drawGroups = () => {
      const tot = S.groups.reduce((s, g) => s + g.n, 0);
      grp.innerHTML = `<div class="cat-gh"><b>Группы</b>${PRIV ? `<button class="iconbtn" id="gadd" title="Новая группа">${IC('plus')}</button>` : ''}</div><button class="cat-g ${S.group === 'all' ? 'on' : ''}" data-g="all"><span>Все товары</span><em>${tot}</em></button>` +
        S.groups.map(g => `<div class="cat-grow"><button class="cat-g ${S.group === g.name ? 'on' : ''}" data-g="${esc(g.name)}"><span>${esc(g.name || 'Без группы')}</span><em>${g.n}</em></button>${PRIV && g.name ? `<button class="iconbtn sm" data-gr="${esc(g.name)}" title="Переименовать или удалить">${IC('edit')}</button>` : ''}</div>`).join('');
      $$('[data-g]', grp).forEach(b => b.onclick = () => { S.group = b.dataset.g; S.off = 0; drawGroups(); load(); });
      $$('[data-gr]', grp).forEach(b => b.onclick = () => groupMenu(b.dataset.gr));
      const a = $('#gadd', grp); if (a) a.onclick = async () => { const n = await promptBox('Новая группа товаров', 'Название группы', '', 'Создать'); if (n && ok(await post('/goods-groups', { name: n }), 'Группа создана')) { await reloadGroups(); S.group = n; drawGroups(); load(); } };
    };
    const reloadGroups = async () => { const r = await get('/goods/bootstrap'); S.groups = r.groups || []; };
    async function groupMenu(name) {
      const m = modal(`<h2>Группа «${esc(name)}»</h2><div class="acts" style="justify-content:flex-start"><button class="btn outline" id="rn">Переименовать</button><button class="btn danger outline" id="rm">Удалить группу</button><button class="btn outline" data-close>Закрыть</button></div>`, mm => {
        $('#rn', mm).onclick = async () => { mm.remove(); const n = await promptBox('Переименовать группу', 'Новое название', name); if (n && n !== name && ok(await post('/goods-groups/rename', { from: name, to: n }), 'Переименовано')) { await reloadGroups(); if (S.group === name) S.group = n; drawGroups(); load(); } };
        $('#rm', mm).onclick = async () => { mm.remove(); if (await confirmBox('Удалить группу?', 'Удалить можно только пустую группу.', 'Удалить', true) && ok(await post('/goods-groups/delete', { name }), 'Группа удалена')) { await reloadGroups(); S.group = 'all'; drawGroups(); load(); } };
      });
    }
    async function load() {
      const tb = $('#tb'); tb.innerHTML = SK;
      const qs = new URLSearchParams({ q: S.q, group: S.group === 'all' ? 'all' : S.group, low: S.low ? '1' : '0', archived: S.arch ? '1' : '0', offset: S.off, limit: 100 });
      const r = await get('/goods?' + qs); if (r.ok === false) { tb.innerHTML = `<div class="warnbox">${esc(r.error)}</div>`; return; }
      $('#kp').innerHTML = `<span class="cat-chip">Найдено: <b>${r.total}</b></span>${PRIV ? `<span class="cat-chip">Стоимость остатков по закупке: <b>${rub(r.value)}</b></span>` : ''}`;
      if (!r.items.length) { tb.innerHTML = `<div class="empty"><img src="/sto/design/img/empty-box.webp" alt="" onerror="this.remove()"><h3>${S.q ? 'Ничего не найдено' : 'Здесь пока нет товаров'}</h3><p>${PRIV ? 'Добавьте товар кнопкой «Новый товар» или загрузите список из Excel.' : ''}</p></div>`; $('#pg').innerHTML = ''; return; }
      tb.innerHTML = `<div class="cat-scroll"><table><thead><tr><th>Артикул</th><th>Бренд</th><th>Наименование</th>${S.group === 'all' ? '<th>Группа</th>' : ''}<th class="r">Остаток</th>${PRIV ? '<th class="r">Закупка</th>' : ''}<th class="r">Продажа</th><th class="r">Кроссы</th></tr></thead><tbody>` +
        r.items.map(i => `<tr data-id="${i.id}" class="${i.archived ? 'cat-arch' : ''}"><td><b>${esc(i.article)}</b></td><td>${esc(i.brand)}</td><td>${esc(i.name)}</td>${S.group === 'all' ? `<td class="cat-muted">${esc(i.group)}</td>` : ''}<td class="r ${i.low ? 'cat-low' : ''}">${num(i.qty)} ${esc(i.unit)}${i.reserved ? `<small class="cat-muted"> (резерв ${num(i.reserved)})</small>` : ''}</td>${PRIV ? `<td class="r">${rub(i.buyPrice)}</td>` : ''}<td class="r">${rub(i.sellPrice)}</td><td class="r">${i.crossN || ''}</td></tr>`).join('') + '</tbody></table></div>';
      $$('tbody tr', tb).forEach(tr => tr.onclick = () => card(+tr.dataset.id));
      $('#pg').innerHTML = r.total > S.off + 100 || S.off ? `<button class="btn outline sm" id="pp" ${S.off ? '' : 'disabled'}>← Назад</button><span class="cat-muted">${S.off + 1}–${Math.min(r.total, S.off + 100)} из ${r.total}</span><button class="btn outline sm" id="pn" ${r.total > S.off + 100 ? '' : 'disabled'}>Дальше →</button>` : '';
      const pp = $('#pp'), pn = $('#pn'); if (pp) pp.onclick = () => { S.off = Math.max(0, S.off - 100); load(); }; if (pn) pn.onclick = () => { S.off += 100; load(); };
    }
    async function card(id) {
      const isNew = !id; let d = null;
      if (!isNew) { const r = await get('/goods/' + id); if (!ok(r)) return; d = r; }
      const it = isNew ? { article: '', brand: '', name: '', group: S.group !== 'all' ? S.group : '', unit: 'шт', minQty: 0, cell: '', buyPrice: '', sellPrice: '', qty: 0, reserved: 0, crosses: [] } : d.item;
      const dis = PRIV ? '' : 'disabled';
      const gopts = `<option value="">— без группы —</option>` + S.groups.filter(g => g.name).map(g => `<option ${g.name === it.group ? 'selected' : ''}>${esc(g.name)}</option>`).join('');
      const m = modal(`<h2>${isNew ? 'Новый товар' : esc(it.name)}</h2><div class="cat-grid" id="f">
        ${field('Артикул *', `<input name="article" value="${esc(it.article)}" ${dis}>`)}${field('Бренд', `<input name="brand" value="${esc(it.brand)}" ${dis}>`)}
        <div class="cat-f cat-w2"><label>Наименование *</label><input name="name" value="${esc(it.name)}" ${dis}></div>
        ${field('Группа', `<select name="group" ${dis}>${gopts}</select>`)}${field('Единица', `<input name="unit" list="units" value="${esc(it.unit)}" ${dis}><datalist id="units">${B.units.map(u => `<option>${u}</option>`).join('')}</datalist>`)}
        ${PRIV ? field('Закупка, ₽', `<input name="buyPrice" inputmode="decimal" value="${esc(it.buyPrice)}">`) : ''}${field('Продажа, ₽', `<input name="sellPrice" inputmode="decimal" value="${esc(it.sellPrice)}" ${dis}>`, PRIV && it.margin != null ? `Наценка ${it.margin}%` : '')}
        ${field('Мин. остаток', `<input name="minQty" inputmode="decimal" value="${esc(it.minQty)}" ${dis}>`, 'Ниже — товар попадёт в автозаказ')}${field('Ячейка', `<input name="cell" value="${esc(it.cell)}" ${dis}>`)}</div>
        ${isNew ? '<p class="cat-muted">Остаток появляется при оприходовании товара на складе (раздел «Приходы»).</p>' : `<div class="cat-stock"><div><small>На складе</small><b>${num(it.qty)} ${esc(it.unit)}</b></div><div><small>В резерве</small><b>${num(it.reserved)}</b></div><div><small>Доступно</small><b>${num(it.available)}</b></div><a class="btn outline sm" href="${BASE}/parts/?q=${encodeURIComponent(it.article)}">Открыть на складе</a></div>${(d.stocks && d.stocks.length > 1) ? '<p class="cat-muted" style="margin:6px 0 0">По складам: ' + d.stocks.map(s => esc(s.name) + ' — ' + num(s.q)).join(' · ') + '</p>' : ''}
        <h3>Кроссы (аналоги)</h3><div id="cr" class="cat-crosses"></div>${PRIV ? `<div class="cat-row"><input id="cra" placeholder="Артикул аналога"><input id="crb" placeholder="Бренд (необязательно)"><button class="btn sm" id="cradd">${IC('plus')}Добавить</button></div><button class="btn ghost sm" id="crcat">Подобрать кроссы из каталога ALPARTA</button><div id="crcatl"></div>` : ''}
        <h3>Движение</h3><div class="cat-moves">${(d.moves || []).slice(0, 8).map(x => `<div><span>${esc((x.at || '').slice(0, 10))}</span><span>${esc({ income: 'Приход', writeoff: 'Списание', adjust: 'Корректировка', reserve: 'Резерв' }[x.type] || x.type)}</span><b>${num(x.qty)}</b></div>`).join('') || '<span class="cat-muted">Движений пока нет</span>'}</div>`}
        <div class="acts">${PRIV && !isNew ? `<button class="btn danger outline" id="arch">${it.archived ? 'Вернуть из архива' : 'В архив'}</button>` : ''}<span style="flex:1"></span><button class="btn outline" data-close>Закрыть</button>${PRIV ? '<button class="btn" id="save">Сохранить</button>' : ''}</div>`, mm => {
        const renderCross = () => { const c = $('#cr', mm); if (!c) return; c.innerHTML = it.crosses.length ? it.crosses.map(x => `<span class="cat-tag">${esc(x.article)}${x.brand ? ' · ' + esc(x.brand) : ''}${PRIV ? `<button data-rm="${x.id}" title="Убрать">×</button>` : ''}</span>`).join('') : '<span class="cat-muted">Кроссов нет</span>'; $$('[data-rm]', c).forEach(b => b.onclick = async () => { if (ok(await del('/goods/crosses/' + b.dataset.rm))) { it.crosses = it.crosses.filter(x => x.id != b.dataset.rm); renderCross(); load(); } }); };
        if (!isNew) renderCross();
        const add = $('#cradd', mm); if (add) add.onclick = async () => { const a = $('#cra', mm).value.trim(); if (!a) return; const r = await post('/goods/' + id + '/crosses', { article: a, brand: $('#crb', mm).value.trim() }); if (ok(r)) { const g = await get('/goods/' + id); it.crosses = g.item.crosses; $('#cra', mm).value = ''; $('#crb', mm).value = ''; renderCross(); load(); } };
        const cc = $('#crcat', mm); if (cc) cc.onclick = async () => { const l = $('#crcatl', mm); l.innerHTML = SK; const r = await get('/goods/' + id + '/catalog-crosses'); if (r.ok === false) { l.innerHTML = `<div class="warnbox">${esc(r.error)}</div>`; return; } if (!r.analogs.length) { l.innerHTML = `<div class="cat-muted">${esc(r.note || r.error || 'Аналогов в каталоге не найдено')}</div>`; return; }
          l.innerHTML = r.analogs.map((a, i) => `<span class="cat-tag pick" data-i="${i}" title="Добавить в кроссы">+ ${esc(a.number)} · ${esc(a.brand)}</span>`).join(''); $$('[data-i]', l).forEach(b => b.onclick = async () => { const a = r.analogs[+b.dataset.i]; if (ok(await post('/goods/' + id + '/crosses', { article: a.number, brand: a.brand }))) { b.remove(); const g = await get('/goods/' + id); it.crosses = g.item.crosses; renderCross(); load(); } }); };
        const s = $('#save', mm); if (s) s.onclick = async () => { const f = form($('#f', mm)); if (isNew || true) { const r = await post('/goods', { ...f, id: isNew ? undefined : id }); if (ok(r, 'Сохранено')) { mm.remove(); await reloadGroups(); drawGroups(); load(); } } };
        const ar = $('#arch', mm); if (ar) ar.onclick = async () => { const r = it.archived ? await post('/goods/' + id + '/restore') : await del('/goods/' + id); if (ok(r, it.archived ? 'Возвращён из архива' : 'Перенесён в архив')) { mm.remove(); await reloadGroups(); drawGroups(); load(); } };
      }, 'cat-lg');
    }
    drawGroups(); load();
    $('#q').oninput = debounce(e => { S.q = e.target.value.trim(); S.off = 0; load(); }, 250);
    $$('#flt button').forEach(b => b.onclick = () => { $$('#flt button').forEach(x => x.classList.remove('on')); b.classList.add('on'); S.low = b.dataset.f === 'low'; S.arch = b.dataset.f === 'arch'; S.off = 0; load(); });
    const nw = $('#new'); if (nw) nw.onclick = () => card(0);
    const im = $('#imp'); if (im) im.onclick = () => importDialog('goods', '/goods/import', 'Импорт товаров', `Файл Excel или CSV. Колонки: <b>${B.head.join('; ')}</b>. Существующие товары (по артикулу и бренду) обновляются, новые создаются. Остатки при импорте не меняются — их ведёт склад.`, async () => { await reloadGroups(); drawGroups(); load(); });
  }

  /* =====================================================================  WORKS  */
  async function worksView() {
    const B = await get('/works/bootstrap'); if (B.ok === false) { root.innerHTML = `<div class="warnbox">${esc(B.error)}</div>`; return; }
    const S = { tab: 'list', group: 'all', q: '', arch: false, master: '', groups: B.groups, masters: B.masters, classes: B.classes, strict: B.strict };
    const mname = id => (S.masters.find(m => m.id === id) || {}).name || '#' + id;
    root.innerHTML = `<div class="pagehead"><div><h1>Работы</h1><p>Справочник работ автосервиса: название, группа, нормо-часы, цена, мастера. Попадает в наряды, подбор цены и зарплату мастеров.</p></div>
      <div class="cat-acts">${PRIV ? `<button class="btn" id="new">${IC('plus')}Новая работа</button><button class="btn outline" id="imp">${IC('upload')}Импорт</button>` : ''}${exportMenu('/works')}</div></div>
      <nav class="tabs"><a href="#" data-t="list" class="on">Справочник</a><a href="#" data-t="masters">Мастера и навыки</a><a href="${BASE}/wo#rates">Расценки нормо-часа</a></nav><div id="v"></div>`;
    $$('.tabs [data-t]').forEach(a => a.onclick = e => { e.preventDefault(); S.tab = a.dataset.t; $$('.tabs [data-t]').forEach(x => x.classList.toggle('on', x === a)); draw(); });
    const v = $('#v');
    const reload = async () => { const r = await get('/works/bootstrap'); S.groups = r.groups; S.masters = r.masters; S.strict = r.strict; };
    function draw() { S.tab === 'list' ? list() : mastersTab(); }
    function list() {
      v.innerHTML = `<div class="cat-split"><aside class="card cat-groups" id="grp"></aside><section class="cat-main"><div class="cat-bar"><div class="tsearch cat-search">${IC('search')}<input id="q" placeholder="Название работы" autocomplete="off" value="${esc(S.q)}"></div>
        <select id="mf"><option value="">Все мастера</option>${S.masters.filter(m => m.active).map(m => `<option value="${m.id}" ${S.master == m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
        <div class="seg" id="flt"><button class="${S.arch ? '' : 'on'}" data-f="a">Действующие</button>${PRIV ? `<button class="${S.arch ? 'on' : ''}" data-f="r">Архив</button>` : ''}</div></div><div id="tb" class="cat-tb"></div></section></div>`;
      drawGroups(); load();
      $('#q').oninput = debounce(e => { S.q = e.target.value.trim(); load(); }, 250);
      $('#mf').onchange = e => { S.master = e.target.value; load(); };
      $$('#flt button').forEach(b => b.onclick = () => { S.arch = b.dataset.f === 'r'; $$('#flt button').forEach(x => x.classList.toggle('on', x === b)); load(); });
    }
    function drawGroups() {
      const grp = $('#grp'), tot = S.groups.reduce((s, g) => s + g.active, 0);
      grp.innerHTML = `<div class="cat-gh"><b>Группы работ</b>${PRIV ? `<button class="iconbtn" id="gadd" title="Новая группа">${IC('plus')}</button>` : ''}</div><button class="cat-g ${S.group === 'all' ? 'on' : ''}" data-g="all"><span>Все работы</span><em>${tot}</em></button>` +
        S.groups.map(g => `<div class="cat-grow"><button class="cat-g ${S.group === g.name ? 'on' : ''}" data-g="${esc(g.name)}"><span>${esc(g.name)}</span><em>${g.active}</em></button>${PRIV ? `<button class="iconbtn sm" data-gr="${esc(g.name)}" title="Переименовать или удалить">${IC('edit')}</button>` : ''}</div>`).join('');
      $$('[data-g]', grp).forEach(b => b.onclick = () => { S.group = b.dataset.g; drawGroups(); load(); });
      $$('[data-gr]', grp).forEach(b => b.onclick = () => groupMenu(b.dataset.gr));
      const a = $('#gadd', grp); if (a) a.onclick = async () => { const n = await promptBox('Новая группа работ', 'Название группы', '', 'Создать'); if (n && ok(await post('/works-groups', { name: n }), 'Группа создана')) { await reload(); S.group = n; drawGroups(); load(); } };
    }
    function groupMenu(name) {
      modal(`<h2>Группа «${esc(name)}»</h2><p class="cat-muted">Переименование меняет группу у всех работ, расценок и навыков мастеров.</p><div class="acts" style="justify-content:flex-start"><button class="btn outline" id="rn">Переименовать</button><button class="btn danger outline" id="rm">Удалить группу</button><button class="btn outline" data-close>Закрыть</button></div>`, mm => {
        $('#rn', mm).onclick = async () => { mm.remove(); const n = await promptBox('Переименовать группу', 'Новое название', name); if (n && n !== name && ok(await post('/works-groups/rename', { from: name, to: n }), 'Переименовано')) { await reload(); if (S.group === name) S.group = n; drawGroups(); load(); } };
        $('#rm', mm).onclick = async () => { mm.remove(); if (await confirmBox('Удалить группу?', 'Удалить можно только пустую группу (без действующих работ).', 'Удалить', true) && ok(await post('/works-groups/delete', { name }), 'Группа удалена')) { await reload(); S.group = 'all'; drawGroups(); load(); } };
      });
    }
    async function load() {
      const tb = $('#tb'); tb.innerHTML = SK;
      const r = await get('/works?' + new URLSearchParams({ q: S.q, grp: S.group === 'all' ? '' : S.group, archived: S.arch ? '1' : '0', master: S.master, limit: 1000 }));
      if (r.ok === false) { tb.innerHTML = `<div class="warnbox">${esc(r.error)}</div>`; return; }
      if (!r.works.length) { tb.innerHTML = `<div class="empty"><h3>${S.arch ? 'Архив пуст' : 'Работ не найдено'}</h3><p>${PRIV && !S.arch ? 'Создайте работу кнопкой «Новая работа».' : ''}</p></div>`; return; }
      tb.innerHTML = `<div class="cat-scroll"><table><thead><tr><th>Работа</th><th>Группа</th><th class="r">Н/ч</th><th class="r">Цена</th><th>Классы авто</th><th>Мастера</th><th class="r">В нарядах</th></tr></thead><tbody>` + r.works.map(w => `<tr data-id="${w.id}">
        <td><b>${esc(w.name)}</b>${w.note ? `<div class="cat-muted">${esc(w.note)}</div>` : ''}</td><td class="cat-muted">${esc(w.grp)}</td><td class="r">${num(w.hours)}</td><td class="r">${rub(w.price)}${w.priceMode === 'fixed' ? '<small class="cat-muted"> фикс.</small>' : `<small class="cat-muted"> ${num(w.rate)}/ч</small>`}</td>
        <td class="cat-muted">${w.classes.length ? w.classes.map(c => esc((S.classes[c] || c).split(' ')[0])).join(', ') : 'любые'}</td><td>${w.masterIds.length ? w.masterIds.map(i => `<span class="cat-tag">${esc(mname(i))}</span>`).join('') : '<span class="cat-muted">не назначен</span>'}</td><td class="r">${w.used || ''}</td></tr>`).join('') + '</tbody></table></div>';
      $$('tbody tr', tb).forEach(tr => tr.onclick = () => card(+tr.dataset.id));
    }
    async function card(id) {
      const isNew = !id; let w;
      if (isNew) w = { name: '', grp: S.group !== 'all' ? S.group : (S.groups[0] || {}).name || '', hours: 1, fixedPrice: 0, classes: [], masterIds: [], note: '', overrides: [], used: 0, source: 'own', active: true };
      else { const r = await get('/works/' + id); if (!ok(r)) return; w = r.work; }
      const dis = PRIV ? '' : 'disabled';
      const m = modal(`<h2>${isNew ? 'Новая работа' : esc(w.name)}</h2><div class="cat-grid" id="f">
        <div class="cat-f cat-w2"><label>Название *</label><input name="name" value="${esc(w.name)}" ${dis}></div>
        ${field('Группа *', `<input name="grp" list="wg" value="${esc(w.grp)}" ${dis}><datalist id="wg">${S.groups.map(g => `<option>${esc(g.name)}</option>`).join('')}</datalist>`, 'Можно ввести новую группу')}
        ${field('Нормо-часы *', `<input name="hours" inputmode="decimal" value="${esc(w.hours)}" ${dis}>`)}
        ${field('Цена, ₽', `<input name="fixedPrice" inputmode="decimal" placeholder="по расценке" value="${w.fixedPrice || ''}" ${dis}>`, `Пусто — считается по расценке: ${num(w.rate || 0)} ₽/ч × нормо-часы${w.price ? ` = ${rub(w.price)}` : ''}`)}
        <div class="cat-f cat-w2"><label>Применимость по классу авто</label><div class="cat-chk">${Object.keys(S.classes).map(c => `<label><input type="checkbox" data-arr="classes" value="${c}" ${(w.classes.length === 0 || w.classes.includes(c)) ? 'checked' : ''} ${dis}> ${esc(S.classes[c].split(' ')[0])}</label>`).join('')}</div><small class="hint">Все отмечены — работа подходит любому авто.</small></div>
        <div class="cat-f cat-w2"><label>Мастер по умолчанию</label><div class="cat-chk">${S.masters.filter(x => x.active).map(x => `<label><input type="checkbox" data-arr="masterIds" value="${x.id}" ${w.masterIds.includes(x.id) ? 'checked' : ''} ${dis}> ${esc(x.name)}${x.skills.length && !x.skills.includes(w.grp) ? ' <small class="cat-muted">(нет навыка)</small>' : ''}</label>`).join('') || '<span class="cat-muted">Нет мастеров</span>'}</div><small class="hint">При добавлении работы в наряд подставляется мастер отсюда (если их несколько — наименее загруженный).</small></div>
        <div class="cat-f cat-w2"><label>Примечание</label><input name="note" value="${esc(w.note)}" ${dis}></div></div>
        ${isNew ? '' : `<h3>Точная норма по марке</h3><div id="ov" class="cat-crosses"></div>${PRIV ? `<div class="cat-row"><input id="om" placeholder="Марка (BMW)"><input id="omd" placeholder="Модель (необязательно)"><input id="oh" placeholder="Н/ч" inputmode="decimal" style="max-width:90px"><button class="btn sm" id="oadd">${IC('plus')}Добавить</button></div>` : ''}<p class="cat-muted">${w.used ? `Работа использована в нарядах: ${w.used}. ` : ''}${w.source === 'base' ? 'Из базового справочника ALPARTA.' : ''}</p>`}
        <div class="acts">${PRIV && !isNew ? (w.active ? `<button class="btn danger outline" id="rm">${w.used ? 'В архив' : 'Удалить'}</button>` : '<button class="btn outline" id="rs">Вернуть из архива</button>') : ''}<span style="flex:1"></span><button class="btn outline" data-close>Закрыть</button>${PRIV ? '<button class="btn" id="save">Сохранить</button>' : ''}</div>`, mm => {
        const ov = () => { const c = $('#ov', mm); if (!c) return; c.innerHTML = w.overrides.length ? w.overrides.map(o => `<span class="cat-tag">${esc(o.make)}${o.model ? ' ' + esc(o.model) : ''}: ${num(o.hours)} ч${PRIV ? `<button data-od="${o.id}">×</button>` : ''}</span>`).join('') : '<span class="cat-muted">Для остальных марок норма умножается на коэффициент класса авто</span>'; $$('[data-od]', c).forEach(b => b.onclick = async () => { if (ok(await del('/works/overrides/' + b.dataset.od))) { w.overrides = w.overrides.filter(o => o.id != b.dataset.od); ov(); } }); };
        ov();
        const oa = $('#oadd', mm); if (oa) oa.onclick = async () => { const r = await post('/works/' + id + '/overrides', { make: $('#om', mm).value, model: $('#omd', mm).value, hours: $('#oh', mm).value }); if (ok(r)) { const g = await get('/works/' + id); w.overrides = g.work.overrides; $('#om', mm).value = ''; $('#omd', mm).value = ''; $('#oh', mm).value = ''; ov(); } };
        $('#save', mm) && ($('#save', mm).onclick = async () => { const f = form($('#f', mm)); f.id = isNew ? undefined : id; f.classes = f.classes || []; f.masterIds = (f.masterIds || []).map(Number); if (ok(await post('/works', f), 'Сохранено')) { mm.remove(); await reload(); drawGroups(); load(); } });
        $('#rm', mm) && ($('#rm', mm).onclick = async () => { if (!await confirmBox(w.used ? 'Перенести в архив?' : 'Удалить работу?', w.used ? 'Работа уже есть в нарядах: она уйдёт в архив и пропадёт из подбора, старые наряды не изменятся.' : 'Работа будет удалена без возможности восстановления.', w.used ? 'В архив' : 'Удалить', true)) return; const r = await del('/works/' + id); if (ok(r, r.archived ? 'Перенесена в архив' : 'Удалена')) { mm.remove(); await reload(); drawGroups(); load(); } });
        $('#rs', mm) && ($('#rs', mm).onclick = async () => { if (ok(await post('/works/' + id + '/restore'), 'Возвращена из архива')) { mm.remove(); await reload(); drawGroups(); load(); } });
      }, 'cat-lg');
    }
    function mastersTab() {
      const gs = S.groups.map(g => g.name);
      v.innerHTML = `<div class="card"><h3>Навыки мастеров</h3><p class="cat-muted">Отметьте группы работ, которые умеет делать мастер. Если у мастера нет ни одной отметки — он универсал и может выполнять любые работы. При назначении мастера на работу без нужного навыка наряд покажет предупреждение.</p>
        <div class="cat-scroll"><table class="cat-mx"><thead><tr><th>Мастер</th>${gs.map(g => `<th class="cat-vh" title="${esc(g)}"><span>${esc(g)}</span></th>`).join('')}</tr></thead><tbody>` +
        S.masters.filter(m => m.active).map(m => `<tr><td><b>${esc(m.name)}</b><div class="cat-muted">${esc(m.speciality || '')}${m.defaults ? ` · по умолчанию на ${m.defaults} работах` : ''}</div></td>${gs.map(g => `<td class="c"><input type="checkbox" data-m="${m.id}" data-g="${esc(g)}" ${m.skills.includes(g) ? 'checked' : ''} ${PRIV ? '' : 'disabled'}></td>`).join('')}</tr>`).join('') + `</tbody></table></div>
        ${PRIV ? `<label class="cat-chk" style="margin-top:14px"><input type="checkbox" id="strict" ${S.strict ? 'checked' : ''}> Строгий режим: запретить назначать мастера на работу вне его навыков</label>` : ''}</div>`;
      $$('input[data-m]', v).forEach(c => c.onchange = async () => { const mid = +c.dataset.m, boxes = $$(`input[data-m="${mid}"]:checked`, v).map(x => x.dataset.g); const r = await post('/works/skills', { masterId: mid, groups: boxes }); if (ok(r)) { const mm = S.masters.find(x => x.id === mid); mm.skills = boxes; toast('Навыки сохранены'); } else c.checked = !c.checked; });
      const st = $('#strict', v); if (st) st.onchange = async () => { if (ok(await post('/works/strict', { on: st.checked }), st.checked ? 'Строгий режим включён' : 'Строгий режим выключен')) S.strict = st.checked; else st.checked = !st.checked; };
    }
    list();
    const nw = $('#new'); if (nw) nw.onclick = () => { S.tab = 'list'; card(0); };
    const im = $('#imp'); if (im) im.onclick = () => importDialog('works', '/works/import', 'Импорт работ', `Файл Excel или CSV. Колонки: <b>${B.head.join('; ')}</b>. Существующие работы (по названию и группе) обновляются, новые создаются. Мастеров указывайте по имени через запятую.`, async () => { await reload(); drawGroups(); load(); });
  }

  /* =====================================================================  ARTICLES  */
  async function articlesView() {
    const B = await get('/articles/bootstrap'); if (B.ok === false) { root.innerHTML = `<div class="warnbox">${esc(B.error)}</div>`; return; }
    const S = { tab: 'list', list: [], all: false };
    const tabs = [['list', 'Статьи'], ['op', 'Быстрый ввод'], ['report', 'Отчёт по статьям'], ['ops', 'Операции']];
    root.innerHTML = `<div class="pagehead"><div><h1>Статьи доходов и расходов</h1><p>Настраиваемый справочник: каждая статья привязана к счёту учёта. Прочие приходы и расходы вводятся по статье, проводки двойной записью создаются сами.</p></div>
      <div class="cat-acts"><a class="btn outline" href="${BASE}/acc">${IC('arrowl')}Бухгалтерия</a></div></div>
      <nav class="tabs">${tabs.map(([k, n]) => `<a href="#" data-t="${k}" class="${k === S.tab ? 'on' : ''}">${n}</a>`).join('')}</nav><div id="v"></div>`;
    const v = $('#v'); $$('.tabs [data-t]').forEach(a => a.onclick = e => { e.preventDefault(); S.tab = a.dataset.t; $$('.tabs [data-t]').forEach(x => x.classList.toggle('on', x === a)); draw(); });
    const draw = () => ({ list: listTab, op: opTab, report: reportTab, ops: opsTab })[S.tab]();
    const glOpt = (type, sel) => B.gl[type].map(a => `<option value="${a.code}" ${a.code === sel ? 'selected' : ''}>${esc(a.code)} · ${esc(a.name)}</option>`).join('');
    const loadList = async () => { const r = await get('/articles?archived=' + (S.all ? '1' : '0')); S.list = r.articles || []; };
    async function listTab() {
      v.innerHTML = SK; await loadList();
      const block = (type, title) => { const rows = S.list.filter(a => a.type === type && (S.all || !a.archived)), opt = S.all ? [] : S.list.filter(a => a.type === type && a.archived && a.optional); return `<section class="card cat-art"><div class="cat-gh"><b>${title}</b><button class="btn sm" data-add="${type}">${IC('plus')}Статья</button></div>` + (rows.map(a => `<div class="cat-ar ${a.archived ? 'cat-arch' : ''}" data-id="${a.id}"><div class="cat-ar1"><b>${esc(a.name)}</b><span class="cat-gl" title="${esc(a.glName)}">${esc(a.gl)}</span></div><div class="cat-muted">${esc(a.note)}</div>${a.ops ? `<div class="cat-muted">Операций: ${a.ops} на ${rub(a.sum)}</div>` : ''}</div>`).join('') || '<div class="cat-muted">Статей нет</div>') + (opt.length ? `<div class="cat-muted" style="margin-top:10px"><b>Есть не у всех — можно включить</b></div>` + opt.map(a => `<div class="cat-ar cat-arch" data-id="${a.id}"><div class="cat-ar1"><b>${esc(a.name)}</b><span class="cat-gl" title="${esc(a.glName)}">${esc(a.gl)}</span><button class="btn sm" data-on="${a.id}">Включить</button></div><div class="cat-muted">${esc(a.note)}</div></div>`).join('') : '') + '</section>'; };
      v.innerHTML = `<div class="cat-bar"><button class="btn outline" id="imp">${IC('upload')}Загрузить список</button>${exportMenu('/articles/export', 'Выгрузить')}<button class="btn ghost" id="defs">Добавить стандартные статьи</button><label class="cat-chk"><input type="checkbox" id="arc" ${S.all ? 'checked' : ''}> показать архив</label></div>
        <div class="cat-two">${block('income', 'Приходы (доходы)')}${block('expense', 'Расходы')}</div><p class="cat-muted">Счёт определяет, куда попадёт сумма в учёте. Смена счёта действует на новые операции; прошлые проводки не меняются (бухгалтерия хранит их неизменными).</p>`;
      $$('[data-on]', v).forEach(b => b.onclick = async e => { e.stopPropagation(); if (ok(await post('/articles/' + b.dataset.on + '/restore'), 'Статья включена')) listTab(); }); $$('[data-add]', v).forEach(b => b.onclick = () => edit(null, b.dataset.add)); $$('.cat-ar', v).forEach(r => r.onclick = () => edit(S.list.find(a => a.id == r.dataset.id)));
      $('#arc', v).onchange = e => { S.all = e.target.checked; listTab(); };
      $('#defs', v).onclick = async () => { const r = await post('/articles/defaults'); if (ok(r, r.added ? `Добавлено статей: ${r.added}` : 'Все стандартные статьи уже есть')) listTab(); };
      $('#imp', v).onclick = importList;
    }
    function edit(a, type) {
      const isNew = !a; a = a || { name: '', type, gl: type === 'income' ? '91.1' : '26.9', note: '' };
      modal(`<h2>${isNew ? 'Новая статья' : esc(a.name)}</h2><div id="f" class="cat-grid">
        <div class="cat-f cat-w2"><label>Название *</label><input name="name" value="${esc(a.name)}" ${a.auto ? 'disabled' : ''}>${a.auto ? '<small class="hint">Системная статья: название менять нельзя</small>' : ''}</div>
        ${field('Тип', `<select name="type" ${isNew ? '' : 'disabled'}><option value="income" ${a.type === 'income' ? 'selected' : ''}>Приход</option><option value="expense" ${a.type === 'expense' ? 'selected' : ''}>Расход</option></select>`)}
        <div class="cat-f cat-w2"><label>Счёт учёта *</label><select name="gl">${glOpt(a.type, a.gl)}</select><small class="hint" id="gh">Куда попадает сумма в бухгалтерии</small></div>
        <div class="cat-f cat-w2"><label>Описание</label><input name="note" value="${esc(a.note)}"></div></div>
        <div class="acts">${isNew || a.auto ? '' : (a.archived ? '<button class="btn outline" id="rs">Вернуть</button>' : '<button class="btn danger outline" id="rm">Убрать в архив</button>')}<span style="flex:1"></span><button class="btn outline" data-close>Закрыть</button><button class="btn" id="save">Сохранить</button></div>`, mm => {
        const ts = $('[name=type]', mm); ts.onchange = () => { $('[name=gl]', mm).innerHTML = glOpt(ts.value, ''); };
        $('#save', mm).onclick = async () => { const f = form($('#f', mm)); f.type = ts.value; f.id = a.id; if (a.auto) f.name = a.name; if (ok(await post('/articles', f), 'Сохранено')) { mm.remove(); await loadList(); if (S.tab === 'list') listTab(); } };
        const rm = $('#rm', mm); if (rm) rm.onclick = async () => { if (!await confirmBox('Убрать статью в архив?', 'Статья пропадёт из выбора. Прошлые операции и отчёты не изменятся — архив можно вернуть.', 'В архив', true)) return; if (ok(await del('/articles/' + a.id), 'Статья в архиве')) { mm.remove(); listTab(); } };
        const rs = $('#rs', mm); if (rs) rs.onclick = async () => { if (ok(await post('/articles/' + a.id + '/restore'), 'Статья возвращена')) { mm.remove(); listTab(); } };
      });
    }
    function importList() {
      modal(`<h2>Загрузить список статей</h2><p class="cat-muted">Вставьте список или загрузите Excel/CSV: <b>Название; приход или расход; счёт; примечание</b>. Счёт можно не указывать — подберём по названию (потом поправите). Существующие статьи обновятся, новые добавятся.</p>
        <textarea id="tx" rows="7" placeholder="Продажа металлолома; приход; 91.1&#10;Зарплата уборщицы; расход&#10;Аренда помещения; расход; 26.1"></textarea><div style="margin:8px 0"><input type="file" id="fl" accept=".csv,.xlsx,.txt"></div><div id="pv"></div><div class="acts"><button class="btn outline" data-close>Закрыть</button><button class="btn outline" id="chk">Проверить</button><button class="btn" id="go" disabled>Загрузить</button></div>`, mm => {
        const run = async dry => { const fd = new FormData(), f = $('#fl', mm); if (f.files[0]) fd.append('file', f.files[0]); fd.append('text', $('#tx', mm).value); fd.append('dry', dry ? '1' : '0'); return fetch(API + '/articles/import', { method: 'POST', body: fd }).then(x => x.json()).catch(() => ({ ok: false, error: 'Нет связи' })); };
        $('#chk', mm).onclick = async () => { const r = await run(true); const pv = $('#pv', mm); if (r.ok === false) { pv.innerHTML = `<div class="warnbox">${esc(r.error)}</div>`; return; } pv.innerHTML = `<div class="note">Новых: <b>${r.created}</b>, обновится: <b>${r.updated}</b>, пропущено: <b>${r.skipped}</b></div>` + r.items.map(i => `<div class="cat-muted">${i.type === 'income' ? '＋' : '－'} ${esc(i.name)} → счёт ${esc(i.gl)}${i.exists ? ' (есть)' : ''}</div>`).join('') + (r.errors || []).map(e => `<div class="cat-muted">${esc(e)}</div>`).join(''); $('#go', mm).disabled = !(r.created || r.updated); };
        $('#go', mm).onclick = async () => { const r = await run(false); if (ok(r, `Готово: добавлено ${r.created}, обновлено ${r.updated}`)) { mm.remove(); listTab(); } };
      });
    }
    // ---- quick entry ----
    async function opTab() {
      v.innerHTML = SK; await loadList();
      const art = S.list.filter(a => !a.auto || a.name === 'Взнос владельца');
      const opt = t => `<optgroup label="${t === 'income' ? 'Приходы' : 'Расходы'}">${art.filter(a => a.type === t).map(a => `<option value="${a.id}" data-t="${a.type}">${esc(a.name)}</option>`).join('')}</optgroup>`;
      v.innerHTML = `<div class="card cat-opf"><h3>Прочий приход или расход</h3><form id="f" class="cat-grid">
        <div class="cat-f cat-w2"><label>Статья *</label><select name="articleId" required>${opt('income')}${opt('expense')}</select><small class="hint" id="gh"></small></div>
        ${field('Сумма, ₽ *', '<input name="amount" inputmode="decimal" required placeholder="0">')}${field('Дата', `<input name="date" type="date" value="${dtoday()}">`)}
        ${field('Куда / откуда деньги *', `<select name="accountId">${B.accounts.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select>`)}
        ${field('Контрагент', `<input name="counterparty" list="cps" placeholder="Кто заплатил или кому заплатили"><datalist id="cps">${B.counterparties.map(c => `<option>${esc(c.name)}</option>`).join('')}</datalist>`)}
        <div class="cat-f cat-w2"><label>Комментарий</label><input name="comment" placeholder="Например: сдали лом, 120 кг"></div>
        <div class="cat-f cat-w2"><label>Фото чека</label><input type="file" name="photo" accept="image/*,application/pdf" capture="environment"><small class="hint">Снимите чек на телефон — он сохранится к операции</small></div>
        <div class="cat-f cat-w2"><div id="pvw" class="cat-post"></div></div><div class="cat-f cat-w2"><button class="btn" type="submit" id="sub">Записать операцию</button></div></form></div><div id="rec"></div>`;
      const f = $('#f', v), sel = f.articleId, upd = async () => {
        const a = S.list.find(x => x.id == sel.value); $('#gh').textContent = a ? `Счёт ${a.gl} · ${a.glName}${a.note ? '. ' + a.note : ''}` : '';
        if (!a) return; const amt = parseFloat(String(f.amount.value).replace(',', '.')); if (!(amt > 0)) { $('#pvw').innerHTML = '<small class="hint">Введите сумму — покажем, какая проводка получится.</small>'; return; } const r = await fetch(BASE + '/api/acc/ops/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: a.type, amount: amt, category: a.name, account_id: +f.accountId.value, counterparty: f.counterparty.value }) }).then(x => x.json()).catch(() => null);
        $('#pvw').innerHTML = r && r.lines ? `<small class="hint">Проводка:</small>` + r.lines.map(l => `<div class="cat-muted">${esc(l.text)}</div>`).join('') : '';
      };
      sel.onchange = upd; f.amount.oninput = debounce(upd, 400); f.accountId.onchange = upd; upd();
      f.onsubmit = async e => { e.preventDefault(); const btn = $('#sub'); btn.disabled = true; const fd = new FormData(f); const r = await fetch(API + '/articles/op', { method: 'POST', body: fd }).then(x => x.json()).catch(() => ({ ok: false, error: 'Нет связи' })); btn.disabled = false; if (ok(r, 'Операция записана')) { f.amount.value = ''; f.comment.value = ''; f.photo.value = ''; recent(); upd(); } };
      const recent = async () => { const r = await get('/articles/ops?limit=10'); $('#rec').innerHTML = `<div class="card"><h3>Последние операции</h3>${opsTable(r.ops || [])}</div>`; }; recent();
    }
    const opsTable = list => list.length ? `<div class="cat-scroll"><table><thead><tr><th>Дата</th><th>Статья</th><th>Счёт</th><th>Контрагент</th><th>Комментарий</th><th class="r">Сумма</th><th></th></tr></thead><tbody>${list.map(o => `<tr><td>${esc(o.date)}</td><td>${esc(o.category)}</td><td class="cat-muted">${esc(o.account || '')}</td><td class="cat-muted">${esc(o.cp_name || '')}</td><td class="cat-muted">${esc(o.comment || '')}</td><td class="r ${o.type === 'income' ? 'cat-in' : 'cat-out'}">${o.type === 'income' ? '+' : '−'}${rub(o.amount)}</td><td>${o.hasReceipt ? `<a href="${API}/articles/receipt/${o.id}" target="_blank" title="Фото чека">${IC('receipt')}</a>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="cat-muted">Операций пока нет</div>';
    // ---- report ----
    async function reportTab() {
      const now = new Date(), f0 = new Date(now.getFullYear(), now.getMonth(), 1), pf = new Date(now.getFullYear(), now.getMonth() - 1, 1), pl = new Date(now.getFullYear(), now.getMonth(), 0);
      const P = { month: [ymd(new Date(f0.getTime() - f0.getTimezoneOffset() * 6e4)), dtoday()], prev: [ymd(new Date(pf.getTime() - pf.getTimezoneOffset() * 6e4)), ymd(new Date(pl.getTime() - pl.getTimezoneOffset() * 6e4))], year: [now.getFullYear() + '-01-01', dtoday()] };
      v.innerHTML = `<div class="cat-bar"><div class="seg" id="pr"><button class="on" data-p="month">Этот месяц</button><button data-p="prev">Прошлый месяц</button><button data-p="year">С начала года</button></div><input type="date" id="from" value="${P.month[0]}"><input type="date" id="to" value="${P.month[1]}"><button class="btn outline" id="xl">${IC('download')}Excel</button></div><div id="rp">${SK}</div>`;
      const run = async () => {
        const r = await get(`/articles/report?from=${$('#from').value}&to=${$('#to').value}`); if (r.ok === false) { $('#rp').innerHTML = `<div class="warnbox">${esc(r.error)}</div>`; return; }
        const tbl = (g, cls) => g.rows.length ? `<table><tbody>${g.rows.map(x => `<tr><td>${esc(x.name)}</td><td class="cat-muted">${esc(x.gl)}</td><td class="cat-muted r">${x.n}</td><td class="r ${cls}">${rub(x.sum)}</td></tr>`).join('')}</tbody></table>` : '<div class="cat-muted">Нет операций</div>';
        $('#rp').innerHTML = `<div class="kpis"><div class="kpi"><div class="kh">Доходы</div><div class="kv cat-in">${rub(r.income.total)}</div></div><div class="kpi"><div class="kh">Расходы</div><div class="kv cat-out">${rub(r.expense.total)}</div></div><div class="kpi"><div class="kh">Прибыль</div><div class="kv ${r.profit < 0 ? 'cat-out' : 'cat-in'}">${rub(r.profit)}</div></div></div>
          ${(r.groups || []).map(g => `<div class="card" style="margin:8px 0"><b>${esc(g.name)}: <span class="${g.sum < 0 ? 'cat-out' : 'cat-in'}">${rub(g.sum)}</span></b> <span class="cat-muted">(${esc(g.note)})</span></div>`).join('')}
          <div class="cat-two"><section class="card"><h3>Доходы по статьям</h3>${tbl(r.income, 'cat-in')}</section><section class="card"><h3>Расходы по статьям</h3>${tbl(r.expense, 'cat-out')}</section></div>
          ${r.other.rows.length ? `<section class="card"><h3>Движение денег вне прибыли</h3><p class="cat-muted">Закупка запчастей, авансы клиентов, взносы и вывод владельца — это не доход и не расход периода.</p>${tbl(r.other, '')}</section>` : ''}<p class="cat-muted">${esc(r.note)}</p><div class="card"><b>Налогообложение: ${esc(r.taxModeName)}.</b> <span class="cat-muted">${esc(r.taxHint)} Режим меняется в <a href="${BASE}/acc">настройках бухгалтерии</a>.</span></div>`;
      };
      $$('#pr button').forEach(b => b.onclick = () => { $$('#pr button').forEach(x => x.classList.toggle('on', x === b)); $('#from').value = P[b.dataset.p][0]; $('#to').value = P[b.dataset.p][1]; run(); });
      $('#from').onchange = $('#to').onchange = () => { $$('#pr button').forEach(x => x.classList.remove('on')); run(); };
      $('#xl').onclick = () => download(`/articles/report.xlsx?from=${$('#from').value}&to=${$('#to').value}`); run();
    }
    async function opsTab() {
      v.innerHTML = `<div class="cat-bar"><select id="fa"><option value="">Все статьи</option>${S.list.length ? '' : ''}</select><div class="seg" id="ft"><button class="on" data-t="">Все</button><button data-t="income">Приходы</button><button data-t="expense">Расходы</button></div></div><div id="ol">${SK}</div>`;
      await loadList(); $('#fa').innerHTML += S.list.map(a => `<option value="${esc(a.name)}">${esc(a.name)}</option>`).join('');
      let t = '', ld = async () => { const r = await get(`/articles/ops?limit=200&type=${t}&article=${encodeURIComponent($('#fa').value)}`); $('#ol').innerHTML = opsTable(r.ops || []); };
      $('#fa').onchange = ld; $$('#ft button').forEach(b => b.onclick = () => { $$('#ft button').forEach(x => x.classList.toggle('on', x === b)); t = b.dataset.t; ld(); }); ld();
    }
    draw();
  }

  ({ goods: goodsView, works: worksView, articles: articlesView })[MODE]().catch(e => { console.error(e); root.innerHTML = '<div class="warnbox">Не удалось открыть раздел. Обновите страницу.</div>'; });
})();
