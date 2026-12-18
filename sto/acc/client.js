(function () {
'use strict';
var APP = document.getElementById('app'), BASE = APP.dataset.base, API = BASE + '/api/acc';
var S = { settings: {}, accounts: [], categories: [], cps: [], balance: { accounts: [], total: 0 }, standalone: true };
var view = location.hash.slice(1) || 'home';
var NAV = [['home', 'home', 'Обзор'], ['money', 'wallet', 'Деньги'], ['settle', 'users', 'Расчёты'], ['docs', 'doc', 'Акты'], ['goods', 'box', 'Товар'], ['reports', 'chart', 'Отчёты'], ['journal', 'list', 'Проводки'], ['osv', 'receipt', 'ОСВ'], ['articles', 'tag', 'Статьи', '/sto/acc/articles'], ['settings', 'settings', 'Настройки']];   // "Articles" - a standalone page, sto/cat
function ic(n, c) { return '<svg class="i' + (c ? ' ' + c : '') + '"><use href="#i-' + n + '"/></svg>'; }
function emp(t, img) { return '<div class="empty"><img src="/sto/design/img/' + (img || 'empty-orders') + '.webp" alt=""><p>' + t + '</p></div>'; }
function skel() { return '<div class="sk h"></div><div class="sk b" style="margin-top:14px"></div><div class="sk b" style="margin-top:14px"></div>'; }
var STATE = { money: { period: 'days30', type: '', account: '', q: '' }, settle: { tab: 'clients' }, docs: { kind: '' }, rep: { period: 'days30' } };

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function fmt(n) { return (Math.round((+n || 0) * 100) / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function fmt0(n) { return (Math.round(+n || 0)).toLocaleString('ru-RU'); }
function rd(s) { if (!s) return ''; var p = s.split('-'); return p[2] + '.' + p[1] + '.' + p[0]; }
function iso(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function today() { return iso(new Date()); }
function range(p) {
  var n = new Date(), y = n.getFullYear(), m = n.getMonth();
  if (p === 'month') return [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))];
  if (p === 'prev') return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
  if (p === 'quarter') { var q = Math.floor(m / 3) * 3; return [iso(new Date(y, q, 1)), iso(new Date(y, q + 3, 0))]; }
  if (p === 'year') return [iso(new Date(y, 0, 1)), iso(new Date(y, 11, 31))];
  if (p === 'all') return ['2000-01-01', iso(n)];
  if (p === 'days30') { var d3 = new Date(n); d3.setDate(d3.getDate() - 29); return [iso(d3), iso(n)]; }
  if (p === 'week') { var d = new Date(n); d.setDate(d.getDate() - 6); return [iso(d), iso(n)]; }
  return [iso(new Date(y, m, 1)), iso(n)];
}
function $(s, r) { return (r || document).querySelector(s); }
function toast(t, err) { if (window.stoToast) window.stoToast(t, err ? 'err' : 'ok'); else alert(t); }
function api(path, opt) {
  opt = opt || {}; var o = { method: opt.method || 'GET', headers: {}, credentials: 'same-origin' };
  if (opt.body) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(opt.body); }
  return fetch(API + path, o).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || ('Ошибка ' + r.status)); return j; }); });
}
function fail(e) { toast(e.message || String(e), true); }
function loadState() { return api('/state').then(function (s) { S.settings = s.settings; S.accounts = s.accounts; S.categories = s.categories; S.cps = s.counterparties; S.balance = s.balance; S.standalone = s.standalone; }); }

/* ---------- modal window ---------- */
function modal(html, cls) { var m = $('#modal'); m.innerHTML = '<div class="modal acc-modal ' + (cls || '') + '">' + html + '</div>'; m.classList.add('open'); m.onmousedown = function (e) { if (e.target === m) closeModal(); }; document.body.style.overflow = 'hidden'; }
function closeModal() { var m = $('#modal'); m.classList.remove('open'); m.innerHTML = ''; document.body.style.overflow = ''; }
window.__acc = { close: closeModal };

/* ---------- layout ---------- */
function shell() {
  var nav = NAV.map(function (n) { return '<button data-v="' + n[0] + '" class="' + (view === n[0] ? 'on' : '') + '">' + ic(n[1]) + '<span>' + n[2] + '</span></button>'; }).join('');
  APP.innerHTML = '<div class="tabs acc-nav" role="tablist">' + nav + '</div><div id="view"></div>';
  APP.querySelectorAll('.acc-nav button').forEach(function (b) { b.onclick = function () { var n = NAV.filter(function (x) { return x[0] === b.dataset.v; })[0]; if (n && n[3]) { location.href = n[3]; return; } go(b.dataset.v); }; });
}
function go(v) { view = v; location.hash = v; shell(); render(); window.scrollTo(0, 0); }
function render() {
  var f = { home: home, money: money, settle: settle, docs: docs, goods: goods, reports: reports, journal: journal, osv: osv, settings: settings }[view] || home;
  var v = $('#view'); v.innerHTML = skel();
  Promise.resolve(f(v)).catch(fail);
}
function head(title, sub, actions) { return '<div class="pagehead"><div><h1>' + title + '</h1>' + (sub ? '<p>' + sub + '</p>' : '') + '</div><div class="acc-actions">' + (actions || '') + '</div></div>'; }
function opts(list, sel, empty) { return (empty != null ? '<option value="">' + empty + '</option>' : '') + list.map(function (x) { return '<option value="' + esc(x.id != null ? x.id : x) + '"' + ((x.id != null ? x.id : x) == sel ? ' selected' : '') + '>' + esc(x.name != null ? x.name : x) + '</option>'; }).join(''); }
function bind(id, fn) { var e = document.getElementById(id); if (e) e.onclick = fn; }
function stackTbl(h, rows, cls) { return '<div class="tbl-wrap"><table class="tbl stack ' + (cls || '') + '"><thead><tr>' + h.map(function (x) { return '<th' + (x[1] ? ' class="' + x[1] + '"' : '') + '>' + x[0] + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>'; }
function td(l, v, c) { return '<td data-l="' + l + '"' + (c ? ' class="' + c + '"' : '') + '>' + v + '</td>'; }

/* ---------- Overview ---------- */
function home(v) {
  return Promise.all([api('/ops?limit=8'), api('/settlements'), api('/reports?from=' + range('days30')[0] + '&to=' + today())]).then(function (r) {
    var ops = r[0].ops, st = r[1], rep = r[2]; S.balance = r[0].balance;
    var empty = !ops.length && !S.settings.inn && !S.settings.name;
    var cards = S.balance.accounts.map(function (a) { return '<div class="kpi"><div class="l">' + ic({ cash: 'wallet', bank: 'receipt', card: 'dollar' }[a.kind] || 'wallet') + ' ' + esc(a.name) + '</div><div class="v ' + (a.balance < 0 ? 'neg' : '') + '">' + fmt0(a.balance) + ' ₽</div></div>'; }).join('');
    v.innerHTML = '<div class="dash-hero"><div class="tx"><h1>' + esc(S.settings.name || 'Простая бухгалтерия') + '</h1><p>Приход и расход, долги поставщикам и клиентов, акты и отчёты для бухгалтера. Без 1С, в одном окне.</p>' + (empty ? '<div class="acts"><button class="btn ghost" id="demo">Показать на примере (демо-данные)</button></div>' : '<span class="bd info">Сегодня ' + rd(today()) + '</span>') + '</div><div class="im" style="background-image:url(/sto/design/img/dash.webp)"></div></div>' +
      '<div class="big"><button class="btn ok" id="bi">' + ic('plus') + ' Приход</button><button class="btn danger" id="be">' + ic('minus') + ' Расход</button><button class="btn" id="ba">' + ic('doc') + ' Новый акт</button></div>' +
      '<div class="kpis"><div class="kpi total"><div class="l">Наличие денег, всего</div><div class="v">' + fmt0(S.balance.total) + ' ₽</div><div class="s">на ' + rd(today()) + '</div></div>' + cards + '</div>' +
      '<div class="kpis"><div class="kpi"><div class="l">Нам должны клиенты</div><div class="v pos">' + fmt0(st.owe_us) + ' ₽</div><div class="s">' + st.clients.filter(function (x) { return x.balance > 0; }).length + ' клиент(ов)</div></div><div class="kpi"><div class="l">Мы должны поставщикам</div><div class="v neg">' + fmt0(st.we_owe) + ' ₽</div><div class="s">' + st.suppliers.filter(function (x) { return x.balance > 0; }).length + ' поставщик(ов)</div></div><div class="kpi"><div class="l">Прибыль за 30 дней</div><div class="v ' + (rep.profit < 0 ? 'neg' : 'pos') + '">' + fmt0(rep.profit) + ' ₽</div><div class="s">приход ' + fmt0(rep.income) + ' · расход ' + fmt0(rep.expense) + '</div></div></div>' +
      '<div class="card"><div class="row sp"><h2>Последние операции</h2><button class="btn ghost sm" id="all">Все операции →</button></div>' + (ops.length ? opsTable(ops, true) : emp('Операций пока нет. Нажмите «Приход» или «Расход».')) + '</div>';
    bind('bi', function () { opForm('income'); }); bind('be', function () { opForm('expense'); }); bind('ba', function () { actForm('act'); }); bind('all', function () { go('money'); });
    bind('demo', function () { api('/demo', { method: 'POST' }).then(function () { return loadState(); }).then(function () { shell(); render(); toast('Демо-данные загружены'); }).catch(fail); });
    bindOpDel(v);
  });
}

/* ---------- Money ---------- */
function opsTable(ops, small) {
  var rows = ops.map(function (o) {
    return '<tr>' + td('Дата', rd(o.date)) + td('Тип', '<span class="bd ' + (o.type === 'income' ? 'ok">Приход' : 'danger">Расход') + '</span>') + td('Сумма', '<b class="' + (o.type === 'income' ? 'pos' : 'neg') + '">' + (o.type === 'income' ? '+' : '−') + fmt(o.amount) + '</b>', 'num') + td('Счёт', esc(o.account_name || '')) + td('Категория', esc(o.category || '')) + td('Контрагент', esc(o.cp_name || '—')) + (small ? '' : td('Комментарий', esc(o.comment || '') + (o.demo ? ' <span class="bd violet">demo</span>' : ''))) + (small ? '' : '<td class="acts"><button class="btn ghost sm" data-je="op:' + o.id + '" data-t="' + (o.type === 'income' ? 'Приход' : 'Расход') + ' №' + o.id + ' · ' + esc(o.category || '') + '">Проводки</button> <button class="btn warn sm" data-del="' + o.id + '">Удалить</button></td>') + '</tr>';
  });
  return stackTbl([['Дата'], ['Тип'], ['Сумма', 'num'], ['Счёт'], ['Категория'], ['Контрагент']].concat(small ? [] : [['Комментарий'], ['']]), rows, 'ops');
}
function bindOpDel(root) { root.querySelectorAll('[data-del]').forEach(function (b) { b.onclick = function () { if (confirm('Удалить операцию? Проводки не стираются: делается красное сторно, остатки пересчитаются.')) api('/ops/' + b.dataset.del, { method: 'DELETE' }).then(function () { return loadState(); }).then(render).catch(fail); }; }); }
function money(v) {
  var f = STATE.money, r = range(f.period);
  var qs = '?from=' + r[0] + '&to=' + r[1] + (f.type ? '&type=' + f.type : '') + (f.account ? '&account=' + f.account : '') + (f.q ? '&q=' + encodeURIComponent(f.q) : '');
  return api('/ops' + qs).then(function (d) {
    var inc = 0, exp = 0; d.ops.forEach(function (o) { if (o.type === 'income') inc += o.amount; else exp += o.amount; });
    v.innerHTML = head('Деньги', 'Приход и расход по кассе, счёту и карте', '<button class="btn ok" id="bi">' + ic('plus') + ' Приход</button><button class="btn danger" id="be">' + ic('minus') + ' Расход</button><a class="btn ghost" href="' + API + '/ops.xlsx' + qs + '">' + ic('download') + ' Excel</a>') +
      '<div class="kpis">' + d.balance.accounts.map(function (a) { return '<div class="kpi"><div class="l">' + esc(a.name) + '</div><div class="v">' + fmt0(a.balance) + ' ₽</div></div>'; }).join('') + '</div>' +
      '<div class="card"><div class="filters"><select id="fp">' + [['week', '7 дней'], ['days30', '30 дней'], ['month', 'Этот месяц'], ['prev', 'Прошлый месяц'], ['quarter', 'Квартал'], ['year', 'Год'], ['all', 'Всё время']].map(function (p) { return '<option value="' + p[0] + '"' + (f.period === p[0] ? ' selected' : '') + '>' + p[1] + '</option>'; }).join('') + '</select><select id="ft"><option value="">Приход и расход</option><option value="income"' + (f.type === 'income' ? ' selected' : '') + '>Только приход</option><option value="expense"' + (f.type === 'expense' ? ' selected' : '') + '>Только расход</option></select><select id="fa">' + opts(S.accounts, f.account, 'Все счета') + '</select><input id="fq" placeholder="Поиск: контрагент, комментарий" value="' + esc(f.q) + '"></div>' +
      '<div class="row sp" style="margin-bottom:8px"><span class="muted">За период: приход <b class="pos">' + fmt(inc) + '</b> · расход <b class="neg">' + fmt(exp) + '</b> · итого <b>' + fmt(inc - exp) + '</b> ₽</span></div>' + (d.ops.length ? opsTable(d.ops) : emp('За выбранный период операций нет.')) + '</div>';
    ['fp', 'ft', 'fa'].forEach(function (id) { $('#' + id).onchange = function () { STATE.money.period = $('#fp').value; STATE.money.type = $('#ft').value; STATE.money.account = $('#fa').value; render(); }; });
    $('#fq').onchange = function () { STATE.money.q = this.value; render(); };
    bind('bi', function () { opForm('income'); }); bind('be', function () { opForm('expense'); }); bindOpDel(v);
  });
}
function cpList() { return '<datalist id="cps">' + S.cps.map(function (c) { return '<option value="' + esc(c.name) + '">'; }).join('') + '</datalist>'; }
function opForm(type, pre) {
  pre = pre || {};
  modal('<h2>Новая операция</h2><div class="acc-seg"><button class="in ' + (type === 'income' ? 'on' : '') + '" data-t="income">' + ic('plus') + ' Приход</button><button class="out ' + (type === 'expense' ? 'on' : '') + '" data-t="expense">' + ic('minus') + ' Расход</button></div>' +
    '<div class="grid2 two"><div class="fld"><label>Сумма, ₽</label><input id="oa" type="number" step="0.01" inputmode="decimal" placeholder="0.00" value="' + (pre.amount || '') + '"></div><div class="fld"><label>Дата</label><input id="od" type="date" value="' + (pre.date || today()) + '"></div></div>' +
    '<div class="grid2"><div class="fld"><label>Куда / откуда (счёт)</label><select id="oc">' + opts(S.accounts, pre.account) + '</select></div><div class="fld"><label>Категория</label><input id="ok" list="cats" value="' + esc(pre.category || '') + '" placeholder="Выберите или впишите новую"><datalist id="cats"></datalist></div></div>' +
    '<div class="fld"><label id="ol">Контрагент (от кого / кому)</label><input id="op" list="cps" value="' + esc(pre.cp || '') + '" placeholder="Клиент или поставщик">' + cpList() + '</div><div class="fld"><label>Комментарий</label><input id="om" value="' + esc(pre.comment || '') + '" placeholder="Например: оплата по акту, аренда, зарплата"></div>' +
    '<div class="note pv" id="oprev">Проводки появятся после ввода суммы…</div><details class="adv"><summary>Для бухгалтера: выбрать счёт вручную</summary><div class="fld"><label>Корреспондирующий счёт (для прихода — Кт, для расхода — Дт)</label><select id="ogl"><option value="">Автоматически</option></select></div></details><div class="acts"><button class="btn ghost" onclick="__acc.close()">Отмена</button><button class="btn" id="osave">Сохранить</button></div>', '');
  var t = type, upd = null;
  loadCoa().then(function () { var g = $('#ogl'); if (g) g.innerHTML = accOpts(COA.coa, '', 'Автоматически', true); }); upd = wirePreview(function () { return t; }); upd();
  function cats() { $('#cats').innerHTML = S.categories.filter(function (c) { return c.type === t; }).map(function (c) { return '<option value="' + esc(c.name) + '">'; }).join(''); }
  cats();
  document.querySelectorAll('.acc-seg button').forEach(function (b) { b.onclick = function () { t = b.dataset.t; document.querySelectorAll('.acc-seg button').forEach(function (x) { x.classList.toggle('on', x === b); }); cats(); $('#ok').value = ''; if (upd) upd(); }; });
  $('#osave').onclick = function () {
    api('/ops', { method: 'POST', body: { type: t, amount: $('#oa').value, date: $('#od').value, account: $('#oc').value, category: $('#ok').value, counterparty: $('#op').value, comment: $('#om').value, gl: $('#ogl').value } })
      .then(function () { closeModal(); return loadState(); }).then(function () { render(); toast('Операция сохранена'); }).catch(fail);
  };
  setTimeout(function () { var a = $('#oa'); if (a) a.focus(); }, 50);
}

/* ---------- Settlements ---------- */
function settle(v) {
  return api('/settlements').then(function (s) {
    var tab = STATE.settle.tab, list = tab === 'clients' ? s.clients : s.suppliers;
    var rows = list.map(function (x) {
      var b = x.balance, txt = tab === 'clients' ? (b > 0 ? 'должен нам' : b < 0 ? 'аванс клиента' : 'расчёт закрыт') : (b > 0 ? 'мы должны' : b < 0 ? 'переплата' : 'расчёт закрыт');
      return '<tr>' + td(tab === 'clients' ? 'Клиент' : 'Поставщик', '<b>' + esc(x.name) + '</b>') + td(tab === 'clients' ? 'Начислено (акты)' : 'Поставлено', fmt(x.charged), 'num') + td('Оплачено', fmt(x.paid), 'num') + td('Остаток', '<b class="' + (b > 0 ? (tab === 'clients' ? 'pos' : 'neg') : '') + '">' + fmt(Math.abs(b)) + '</b> <span class="muted">' + txt + '</span>', 'num') +
        '<td class="acts">' + (b > 0 ? '<button class="btn sm ' + (tab === 'clients' ? 'green' : 'red') + '" data-pay="' + x.id + '" data-n="' + esc(x.name) + '" data-b="' + b + '">' + (tab === 'clients' ? 'Принять оплату' : 'Оплатить') + '</button> ' : '') + '<button class="btn ghost sm" data-rec="' + x.id + '" data-n="' + esc(x.name) + '">Акт сверки</button></td></tr>';
    });
    v.innerHTML = head('Взаиморасчёты', 'Кто кому должен: клиенты — по актам, поставщики — по накладным прихода', '<a class="btn ghost" href="' + API + '/settlements.xlsx">' + ic('download') + ' Excel</a>') +
      '<div class="kpis"><div class="kpi"><div class="l">Нам должны клиенты</div><div class="v pos">' + fmt0(s.owe_us) + ' ₽</div></div><div class="kpi"><div class="l">Мы должны поставщикам</div><div class="v neg">' + fmt0(s.we_owe) + ' ₽</div></div></div>' +
      '<div class="tabs"><button data-tab="clients" class="' + (tab === 'clients' ? 'on' : '') + '">Клиенты</button><button data-tab="suppliers" class="' + (tab === 'suppliers' ? 'on' : '') + '">Поставщики</button></div>' +
      '<div class="card">' + (rows.length ? stackTbl([[tab === 'clients' ? 'Клиент' : 'Поставщик'], [tab === 'clients' ? 'Начислено' : 'Поставлено', 'num'], ['Оплачено', 'num'], ['Остаток', 'num'], ['']], rows) : emp(tab === 'clients' ? 'Пока нет актов.' : 'Пока нет приходов товара от поставщиков (раздел «Товар»).')) + '</div>';
    v.querySelectorAll('[data-tab]').forEach(function (b) { b.onclick = function () { STATE.settle.tab = b.dataset.tab; render(); }; });
    v.querySelectorAll('[data-pay]').forEach(function (b) { b.onclick = function () { opForm(tab === 'clients' ? 'income' : 'expense', { amount: b.dataset.b, cp: b.dataset.n, category: tab === 'clients' ? 'Оплата работ' : 'Закупка запчастей', comment: tab === 'clients' ? 'Оплата от клиента' : 'Оплата поставщику' }); }; });
    v.querySelectorAll('[data-rec]').forEach(function (b) { b.onclick = function () { reconForm(b.dataset.rec, b.dataset.n); }; });
  });
}
function reconForm(id, name) {
  var r = range('year');
  modal('<h2>Акт сверки</h2><p class="muted" style="margin-top:-8px">' + esc(name) + '</p><div class="grid2"><div class="fld"><label>С</label><input id="rf" type="date" value="' + r[0] + '"></div><div class="fld"><label>По</label><input id="rt" type="date" value="' + today() + '"></div></div><div id="rprev"></div><div class="acts"><button class="btn ghost" onclick="__acc.close()">Закрыть</button><a class="btn ghost" id="rx" target="_blank">' + ic('download') + ' Excel</a><a class="btn" id="rp" target="_blank">' + ic('doc') + ' PDF</a></div>');
  function upd() {
    var q = '?from=' + $('#rf').value + '&to=' + $('#rt').value;
    $('#rx').href = API + '/reconciliation/' + id + '/xlsx' + q; $('#rp').href = API + '/reconciliation/' + id + '/pdf' + q;
    api('/reconciliation/' + id + '/data' + q).then(function (d) {
      $('#rprev').innerHTML = '<div class="note">Сальдо на начало: <b>' + fmt(d.opening) + '</b> · начислено: <b>' + fmt(d.turnDebit) + '</b> · оплачено: <b>' + fmt(d.turnCredit) + '</b> · на конец: <b>' + fmt(d.closing) + ' ₽</b></div>' +
        (d.rows.length ? '<div class="tbl-wrap"><table class="tbl"><tr><th>Дата</th><th>Документ</th><th class="num">Начислено</th><th class="num">Оплачено</th></tr>' + d.rows.map(function (x) { return '<tr><td>' + rd(x.date) + '</td><td>' + esc(x.label) + '</td><td class="num">' + (x.debit ? fmt(x.debit) : '') + '</td><td class="num">' + (x.credit ? fmt(x.credit) : '') + '</td></tr>'; }).join('') + '</table></div>' : emp('За период движений нет.'));
    }).catch(fail);
  }
  $('#rf').onchange = upd; $('#rt').onchange = upd; upd();
}

/* ---------- Acts and invoices ---------- */
function docs(v) {
  var k = STATE.docs.kind;
  return api('/acts' + (k ? '?kind=' + k : '')).then(function (list) {
    var rows = list.map(function (a) {
      var st = a.status === 'paid' ? '<span class="bd ok">Оплачен</span>' : a.status === 'partial' ? '<span class="bd warn">Частично, долг ' + fmt(a.due) + '</span>' : '<span class="bd danger">Не оплачен</span>';
      return '<tr>' + td('Номер', '<b>' + esc(a.number) + '</b> <span class="muted">' + (a.kind === 'invoice' ? 'счёт' : 'акт') + '</span>' + (a.demo ? ' <span class="bd violet">demo</span>' : '')) + td('Дата', rd(a.date)) + td('Клиент', esc(a.client_name) + (a.car ? '<br><span class="muted">' + esc(a.car) + (a.plate ? ', ' + esc(a.plate) : '') + '</span>' : '')) + td('Сумма', '<b>' + fmt(a.total) + '</b>', 'num') + td('Статус', st) +
        '<td class="acts"><a class="btn ghost sm" target="_blank" href="' + API + '/acts/' + a.id + '/pdf">PDF</a> ' + (a.kind === 'act' ? '<button class="btn ghost sm" data-je="act:' + a.id + '" data-t="Акт ' + esc(a.number) + '">Проводки</button> ' : '') + (a.kind === 'act' ? '<button class="btn ghost sm" data-inv="' + a.id + '">Счёт</button> ' : '') + (a.status !== 'paid' ? '<button class="btn ok sm" data-pay="' + a.id + '" data-due="' + a.due + '">Оплата</button> ' : '') + '<button class="btn warn sm" data-del="' + a.id + '">' + ic('x') + '</button></td></tr>';
    });
    v.innerHTML = head('Акты и счета', 'Акт выполненных работ, заказ-наряд и счёт на оплату — с печатью в PDF', '<button class="btn" id="na">' + ic('doc') + ' Новый акт</button><button class="btn ghost" id="ni">' + ic('receipt') + ' Новый счёт</button>') +
      '<div class="tabs">' + [['', 'Все'], ['act', 'Акты'], ['invoice', 'Счета']].map(function (t) { return '<button data-k="' + t[0] + '" class="' + (k === t[0] ? 'on' : '') + '">' + t[1] + '</button>'; }).join('') + '</div>' +
      (!S.settings.inn ? '<div class="note warn">Заполните реквизиты СТО (ИНН, счёт, адрес) в разделе «Настройки» — они попадают в шапку акта и счёта.</div>' : '') +
      '<div class="card">' + (rows.length ? stackTbl([['Номер'], ['Дата'], ['Клиент'], ['Сумма', 'num'], ['Статус'], ['']], rows) : emp('Актов пока нет. Нажмите «Новый акт».')) + '</div>';
    v.querySelectorAll('[data-k]').forEach(function (b) { b.onclick = function () { STATE.docs.kind = b.dataset.k; render(); }; });
    bind('na', function () { actForm('act'); }); bind('ni', function () { actForm('invoice'); });
    v.querySelectorAll('[data-inv]').forEach(function (b) { b.onclick = function () { api('/acts/' + b.dataset.inv + '/invoice', { method: 'POST' }).then(function (a) { window.open(API + '/acts/' + a.id + '/pdf', '_blank'); render(); toast('Счёт ' + a.number + ' создан'); }).catch(fail); }; });
    v.querySelectorAll('[data-pay]').forEach(function (b) { b.onclick = function () { payForm('/acts/' + b.dataset.pay + '/pay', b.dataset.due, 'Принять оплату от клиента', 'Проводка: Дт 50/51/57 (деньги) — Кт 62 (расчёты с покупателями)'); }; });
    v.querySelectorAll('[data-del]').forEach(function (b) { b.onclick = function () { if (confirm('Удалить документ? Его проводки сторнируются (красное сторно), привязанные оплаты останутся в журнале денег.')) api('/acts/' + b.dataset.del, { method: 'DELETE' }).then(render).catch(fail); }; });
  });
}
function payForm(path, due, title, hint) {
  modal('<h2>' + title + '</h2>' + (hint ? '<div class="note">' + hint + '</div>' : '') + '<div class="grid2"><div class="fld"><label>Сумма, ₽</label><input id="pa" type="number" step="0.01" value="' + due + '"></div><div class="fld"><label>Дата</label><input id="pd" type="date" value="' + today() + '"></div></div><div class="fld"><label>Счёт</label><select id="pc">' + opts(S.accounts, '') + '</select></div><div class="acts"><button class="btn ghost" onclick="__acc.close()">Отмена</button><button class="btn" id="ps">Записать</button></div>', 'sm');
  $('#ps').onclick = function () { api(path, { method: 'POST', body: { amount: $('#pa').value, date: $('#pd').value, account: $('#pc').value } }).then(function () { closeModal(); return loadState(); }).then(function () { render(); toast('Оплата записана в журнал денег'); }).catch(fail); };
}
function liRow(kind, d) {
  d = d || {};
  return '<div class="li ' + (kind === 'parts' ? 'p' : '') + '" data-kind="' + kind + '"><input class="n" placeholder="' + (kind === 'works' ? 'Работа, например: Замена масла' : 'Запчасть (начните вводить название или артикул)') + '" value="' + esc(d.name || '') + '" ' + (kind === 'parts' ? 'list="stk"' : '') + ' data-art="' + esc(d.article || '') + '" data-brand="' + esc(d.brand || '') + '" data-sid="' + esc(d.stockId || '') + '"><input class="q" type="number" step="0.01" value="' + (d.qty || 1) + '"><input class="pr" type="number" step="0.01" placeholder="Цена" value="' + (d.price || '') + '"><button class="x" type="button">' + ic('x') + '</button></div>';
}
function actForm(kind) {
  var st = S.settings, isInv = kind === 'invoice';
  modal('<h2>' + (isInv ? 'Новый счёт на оплату' : 'Новый акт выполненных работ') + '</h2>' +
    (isInv ? '<div class="note">Счёт на оплату — не хозяйственная операция, проводок не создаёт. Они появятся при оплате.</div>' : '<div class="note">Проводки акта: Дт 62 — Кт 90.1.1 (работы), Кт 90.1.2 (запчасти), при НДС — Кт 68.2; списание запчастей Дт 90.2 — Кт 41.</div>') + '<div class="note" id="crmhint">Работы можно подтянуть из записи CRM: <a href="#" id="crmload">выбрать запись</a></div>' +
    '<div class="grid2"><div class="fld"><label>Клиент (имя или организация)</label><input id="ac" list="cps" placeholder="Иванов Пётр / ООО «…»">' + cpList() + '</div><div class="fld"><label>Телефон</label><input id="ap" inputmode="tel"></div></div>' +
    '<div class="grid3"><div class="fld"><label>ИНН (для организаций)</label><input id="ai"></div><div class="fld"><label>Автомобиль</label><input id="acar" placeholder="Toyota Camry"></div><div class="fld"><label>Гос. номер</label><input id="apl"></div></div>' +
    '<div class="grid2 two"><div class="fld"><label>Дата</label><input id="ad" type="date" value="' + today() + '"></div><div class="fld"><label>Пробег, км (необязательно)</label><input id="am" inputmode="numeric"></div></div>' +
    '<h3 style="margin:6px 0">Работы</h3><div id="wl"></div><button class="btn ghost sm" id="aw" type="button">' + ic('plus') + ' Работа</button>' +
    '<h3 style="margin:14px 0 6px">Запчасти и материалы <span class="muted" style="font-weight:500">(со склада: ' + (S.standalone ? 'склад бухгалтерии' : 'модуль «Запчасти»') + ')</span></h3><datalist id="stk"></datalist><div id="pl"></div><button class="btn ghost sm" id="ap2" type="button">' + ic('plus') + ' Запчасть</button>' +
    '<div class="sum" id="asum">Итого: 0,00 ₽</div><div class="fld"><label>Примечание</label><input id="acm"></div>' +
    '<div class="acts"><button class="btn ghost" onclick="__acc.close()">Отмена</button><button class="btn" id="asv">Создать и открыть PDF</button></div>');
  var wl = $('#wl'), pl = $('#pl'), stock = {};
  function addRow(box, k, d) { var t = document.createElement('div'); t.innerHTML = liRow(k, d); var el = t.firstChild; box.appendChild(el); el.querySelector('.x').onclick = function () { el.remove(); sum(); }; el.oninput = sum; if (k === 'parts') el.querySelector('.n').oninput = function () { pick(el); }; }
  function sum() { var s = 0; document.querySelectorAll('#modal .li').forEach(function (r) { s += (+r.querySelector('.q').value || 0) * (+r.querySelector('.pr').value || 0); }); $('#asum').textContent = 'Итого: ' + fmt(s) + ' ₽' + (+st.vat ? ' (в т.ч. НДС ' + st.vat + '%)' : ' (без НДС)'); }
  function pick(el) {
    var n = el.querySelector('.n'), key = n.value.trim(); var hit = stock[key]; if (hit) { n.dataset.art = hit.article || ''; n.dataset.brand = hit.brand || ''; n.dataset.sid = hit.id || ''; el.querySelector('.pr').value = hit.price || hit.cost || ''; n.value = hit.name; sum(); return; }
    if (key.length < 2) return; api('/stock?q=' + encodeURIComponent(key)).then(function (r) { r.items.forEach(function (i) { stock[i.name + (i.article ? ' · ' + i.article : '')] = i; stock[i.name] = i; }); $('#stk').innerHTML = r.items.map(function (i) { return '<option value="' + esc(i.name) + '" label="' + esc((i.brand || '') + ' ' + (i.article || '') + ' · остаток ' + i.qty + ' · ' + fmt(i.price) + ' ₽') + '">'; }).join(''); }).catch(function () {});
  }
  $('#aw').onclick = function () { addRow(wl, 'works'); }; $('#ap2').onclick = function () { addRow(pl, 'parts'); };
  addRow(wl, 'works');
  $('#crmload').onclick = function (e) {
    e.preventDefault(); api('/bookings').then(function (r) {
      if (!r.bookings.length) { $('#crmhint').innerHTML = 'Записи CRM сегодня не найдены или модуль CRM не подключён — заполните вручную.'; return; }
      $('#crmhint').innerHTML = 'Запись: <select id="crmsel"><option value="">— выберите —</option>' + r.bookings.map(function (b, i) { return '<option value="' + i + '">' + esc((b.time || '') + ' ' + (b.client || '') + ' · ' + (b.car || '') + ' · ' + (b.service || '')) + '</option>'; }).join('') + '</select>';
      $('#crmsel').onchange = function () { var b = r.bookings[this.value]; if (!b) return; $('#ac').value = b.client || ''; $('#ap').value = b.phone || ''; $('#acar').value = b.car || ''; wl.innerHTML = ''; addRow(wl, 'works', { name: b.service || 'Работы по записи', qty: 1, price: b.price || '' }); sum(); window.__bk = b.id; };
    }).catch(fail);
  };
  $('#asv').onclick = function () {
    function collect(box, kind) { var out = []; box.querySelectorAll('.li').forEach(function (r) { var n = r.querySelector('.n'); if (n.value.trim()) out.push({ name: n.value.trim(), qty: +r.querySelector('.q').value || 1, price: +r.querySelector('.pr').value || 0, article: n.dataset.art, brand: n.dataset.brand, stockId: n.dataset.sid || null }); }); return out; }
    var body = { kind: kind, client: { name: $('#ac').value, phone: $('#ap').value, inn: $('#ai').value }, car: $('#acar').value, plate: $('#apl').value, date: $('#ad').value, mileage: $('#am').value, works: collect(wl), parts: collect(pl), comment: $('#acm').value, bookingId: window.__bk || null };
    var w = window.open('', '_blank');
    api('/acts', { method: 'POST', body: body }).then(function (a) { closeModal(); return loadState().then(function () { if (w) w.location = API + '/acts/' + a.id + '/pdf'; docs_after(a); }); }).catch(function (e) { if (w) w.close(); fail(e); });
  };
  function docs_after(a) { if (view !== 'docs') go('docs'); else render(); toast((a.kind === 'invoice' ? 'Счёт ' : 'Акт ') + a.number + ' создан'); }
}

/* ---------- Goods ---------- */
function goods(v) {
  return Promise.all([api('/supplies'), api('/stock')]).then(function (r) {
    var sups = r[0], stock = r[1];
    var rows = sups.map(function (s) {
      var st = s.due <= 0 ? '<span class="bd ok">Оплачено</span>' : s.paid > 0 ? '<span class="bd warn">Долг ' + fmt(s.due) + '</span>' : '<span class="bd danger">Долг ' + fmt(s.due) + '</span>';
      return '<tr>' + td('Накладная', '<b>' + esc(s.number || '№' + s.id) + '</b>' + (s.demo ? ' <span class="bd violet">demo</span>' : '')) + td('Дата', rd(s.date)) + td('Поставщик', esc(s.supplier_name)) + td('Позиций', s.items.length) + td('Сумма', '<b>' + fmt(s.total) + '</b>', 'num') + td('Оплата', st) +
        '<td class="acts"><button class="btn ghost sm" data-je="supply:' + s.id + '" data-t="Накладная ' + esc(s.number || '№' + s.id) + '">Проводки</button> ' + (s.due > 0 ? '<button class="btn danger sm" data-pay="' + s.id + '" data-due="' + s.due + '">Оплатить</button> ' : '') + '<button class="btn warn sm" data-del="' + s.id + '">' + ic('x') + '</button></td></tr>';
    });
    var srows = stock.items.map(function (i) { return '<tr>' + td('Название', esc(i.name)) + td('Артикул', esc((i.brand || '') + ' ' + (i.article || ''))) + td('Остаток', '<b>' + i.qty + '</b>', 'num') + td('Закупка', fmt(i.cost), 'num') + td('Розница', fmt(i.price), 'num') + '</tr>'; });
    v.innerHTML = head('Товар', 'Приход товара от поставщика = долг поставщику + остаток на складе', '<button class="btn" id="ns">' + ic('plus') + ' Приход товара</button>') +
      (stock.source === 'stub' ? '<div class="note">Модуль «Запчасти» не подключён: остатки ведутся здесь, простым списком. После подключения модуля склада остатки и приход придут из него, а бухгалтерия будет записывать долг поставщику автоматически.</div>' : '<div class="note">Остатки берутся из модуля «Запчасти». Приход, оформленный там, автоматически создаёт долг поставщику здесь.</div>') +
      '<div class="card"><h2>Приходные накладные</h2>' + (rows.length ? stackTbl([['Накладная'], ['Дата'], ['Поставщик'], ['Позиций'], ['Сумма', 'num'], ['Оплата'], ['']], rows) : emp('Приходов пока нет.')) + '</div>' +
      '<div class="card"><h2>Наличие на складе</h2><div class="fld"><input id="sq" placeholder="Поиск по названию или артикулу"></div><div id="stl">' + (srows.length ? stackTbl([['Название'], ['Артикул'], ['Остаток', 'num'], ['Закупка', 'num'], ['Розница', 'num']], srows) : emp('Склад пуст.')) + '</div></div>';
    bind('ns', supplyForm);
    v.querySelectorAll('[data-pay]').forEach(function (b) { b.onclick = function () { payForm('/supplies/' + b.dataset.pay + '/pay', b.dataset.due, 'Оплата поставщику', 'Проводка: Дт 60 (расчёты с поставщиками) — Кт 50/51/57 (деньги)'); }; });
    v.querySelectorAll('[data-del]').forEach(function (b) { b.onclick = function () { if (confirm('Удалить накладную? Проводка прихода сторнируется. Остатки на складе не меняются.')) api('/supplies/' + b.dataset.del, { method: 'DELETE' }).then(render).catch(fail); }; });
    $('#sq').oninput = function () { var q = this.value; api('/stock?q=' + encodeURIComponent(q)).then(function (s) { $('#stl').innerHTML = s.items.length ? stackTbl([['Название'], ['Артикул'], ['Остаток', 'num'], ['Закупка', 'num'], ['Розница', 'num']], s.items.map(function (i) { return '<tr>' + td('Название', esc(i.name)) + td('Артикул', esc((i.brand || '') + ' ' + (i.article || ''))) + td('Остаток', '<b>' + i.qty + '</b>', 'num') + td('Закупка', fmt(i.cost), 'num') + td('Розница', fmt(i.price), 'num') + '</tr>'; })) : emp('Ничего не найдено.'); }); };
  });
}
function supplyForm() {
  modal('<h2>Приход товара от поставщика</h2><div class="note">Проводка: Дт 41 (товары) — Кт 60 (расчёты с поставщиками). Оплата отдельно: Дт 60 — Кт деньги.</div><div class="grid2"><div class="fld"><label>Поставщик</label><input id="su" list="cps" placeholder="Название поставщика">' + cpList() + '</div><div class="fld"><label>№ накладной</label><input id="sn"></div></div><div class="grid2"><div class="fld"><label>Дата</label><input id="sd" type="date" value="' + today() + '"></div><div class="fld"><label>Оплачено сразу, ₽ (если оплатили)</label><input id="sp" type="number" step="0.01" placeholder="0"></div></div>' +
    '<div class="fld"><label>Со счёта</label><select id="sa">' + opts(S.accounts, '') + '</select></div><h3 style="margin:6px 0">Товары</h3><div id="sl"></div><button class="btn ghost sm" id="sadd" type="button">' + ic('plus') + ' Позиция</button><div class="sum" id="ssum">Итого: 0,00 ₽</div><div class="acts"><button class="btn ghost" onclick="__acc.close()">Отмена</button><button class="btn" id="ssv">Принять товар</button></div>');
  var box = $('#sl');
  function sum() { var s = 0; box.querySelectorAll('.si').forEach(function (r) { s += (+r.querySelector('.q').value || 0) * (+r.querySelector('.pr').value || 0); }); $('#ssum').textContent = 'Итого: ' + fmt(s) + ' ₽'; }
  function add() { var d = document.createElement('div'); d.className = 'li si'; d.innerHTML = '<input class="n" placeholder="Название"><input class="q" type="number" step="0.01" value="1"><input class="pr" type="number" step="0.01" placeholder="Цена"><button class="x" type="button">' + ic('x') + '</button><input class="a" placeholder="Артикул" style="grid-column:1/3"><input class="b" placeholder="Бренд" style="grid-column:3/5">'; box.appendChild(d); d.oninput = sum; d.querySelector('.x').onclick = function () { d.remove(); sum(); }; }
  $('#sadd').onclick = add; add();
  $('#ssv').onclick = function () {
    var items = []; box.querySelectorAll('.si').forEach(function (r) { var n = r.querySelector('.n').value.trim(); if (n) items.push({ name: n, qty: +r.querySelector('.q').value || 1, price: +r.querySelector('.pr').value || 0, article: r.querySelector('.a').value, brand: r.querySelector('.b').value }); });
    api('/supplies', { method: 'POST', body: { supplier: $('#su').value, number: $('#sn').value, date: $('#sd').value, paid: $('#sp').value, account: $('#sa').value, items: items } })
      .then(function () { closeModal(); return loadState(); }).then(function () { render(); toast('Товар принят, долг поставщику записан'); }).catch(fail);
  };
}

/* ---------- Reports ---------- */
function reports(v) {
  var p = STATE.rep.period, r = range(p);
  return api('/reports?from=' + r[0] + '&to=' + r[1]).then(function (d) {
    function bars(list, red) { var mx = Math.max.apply(null, list.map(function (x) { return x.sum; }).concat([1])); return list.length ? list.map(function (x) { return '<div class="cat"><div class="t"><span>' + esc(x.name) + '</span><b>' + fmt(x.sum) + '</b></div><div class="bar ' + (red ? 'r' : '') + '"><i style="width:' + Math.max(2, x.sum / mx * 100) + '%"></i></div></div>'; }).join('') : emp('Нет данных'); }
    var mxd = Math.max.apply(null, d.days.map(function (x) { return Math.max(x.income, x.expense); }).concat([1]));
    var chart = d.days.length ? '<div class="chart">' + d.days.map(function (x) { return '<div class="c" title="' + rd(x.date) + ': +' + fmt0(x.income) + ' / −' + fmt0(x.expense) + '"><i class="i" style="height:' + x.income / mxd * 48 + '%"></i><i class="e" style="height:' + x.expense / mxd * 48 + '%"></i></div>'; }).join('') + '</div><div class="muted" style="font-size:12px;margin-top:4px"><span class="pos">■</span> приход &nbsp; <span class="neg">■</span> расход по дням</div>' : '';
    v.innerHTML = head('Отчёты', rd(d.from) + ' — ' + rd(d.to), '<a class="btn ghost" href="' + API + '/reports.xlsx?from=' + d.from + '&to=' + d.to + '">' + ic('download') + ' Excel для бухгалтера</a>') +
      '<div class="tabs">' + [['days30', '30 дней'], ['month', 'Этот месяц'], ['prev', 'Прошлый месяц'], ['quarter', 'Квартал'], ['year', 'Год'], ['all', 'Всё время']].map(function (t) { return '<button data-p="' + t[0] + '" class="' + (p === t[0] ? 'on' : '') + '">' + t[1] + '</button>'; }).join('') + '</div>' +
      '<div class="kpis"><div class="kpi"><div class="l">Доходы (получено денег)</div><div class="v pos">' + fmt0(d.income) + ' ₽</div></div><div class="kpi"><div class="l">Расходы</div><div class="v neg">' + fmt0(d.expense) + ' ₽</div></div><div class="kpi total"><div class="l">Прибыль</div><div class="v">' + fmt0(d.profit) + ' ₽</div><div class="s">доходы − расходы</div></div></div>' +
      '<div class="kpis"><div class="kpi"><div class="l">Выручка по актам: работы</div><div class="v">' + fmt0(d.revenue.works) + ' ₽</div></div><div class="kpi"><div class="l">Выручка по актам: запчасти</div><div class="v">' + fmt0(d.revenue.parts) + ' ₽</div></div><div class="kpi"><div class="l">Актов за период</div><div class="v">' + d.revenue.acts + '</div><div class="s">на ' + fmt0(d.revenue.total) + ' ₽</div></div></div>' +
      '<div class="card">' + chart + '</div>' +
      '<div class="grid2" style="gap:14px"><div class="card"><h2>Доходы по категориям</h2>' + bars(d.incomeByCategory) + '</div><div class="card"><h2>Расходы по категориям</h2>' + bars(d.expenseByCategory, true) + '</div></div>' +
      '<div class="grid2" style="gap:14px"><div class="card"><h2>Кто должен нам</h2>' + (d.debtors.length ? d.debtors.map(function (x) { return '<div class="row sp" style="padding:6px 0;border-bottom:1px solid #edf1f8"><span>' + esc(x.name) + '</span><b class="pos">' + fmt(x.balance) + '</b></div>'; }).join('') : emp('Долгов нет')) + '</div><div class="card"><h2>Кому должны мы</h2>' + (d.creditors.length ? d.creditors.map(function (x) { return '<div class="row sp" style="padding:6px 0;border-bottom:1px solid #edf1f8"><span>' + esc(x.name) + '</span><b class="neg">' + fmt(x.balance) + '</b></div>'; }).join('') : emp('Долгов нет')) + '</div></div>';
    v.querySelectorAll('[data-p]').forEach(function (b) { b.onclick = function () { STATE.rep.period = b.dataset.p; render(); }; });
  });
}

/* ---------- Settings ---------- */
function settings(v) {
  var s = S.settings;
  function f(id, label, val, ph) { return '<div class="fld"><label>' + label + '</label><input id="s_' + id + '" value="' + esc(val || '') + '" placeholder="' + (ph || '') + '"></div>'; }
  v.innerHTML = head('Настройки', 'Реквизиты СТО попадают в шапку актов и счетов') +
    '<div class="card"><h2>Реквизиты СТО</h2><div class="grid2"><div class="fld"><label>Форма</label><select id="s_form">' + ['ИП', 'ООО', 'Самозанятый'].map(function (x) { return '<option' + (s.form === x ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select></div>' + f('name', 'Название / ФИО ИП', s.name) + '</div><div class="grid3">' + f('inn', 'ИНН', s.inn) + f('kpp', 'КПП (для ООО)', s.kpp) + f('ogrn', 'ОГРН / ОГРНИП', s.ogrn) + '</div>' + f('address', 'Адрес', s.address) + '<div class="grid2">' + f('phone', 'Телефон', s.phone) + f('director', 'Руководитель / ИП (для подписи)', s.director) + '</div>' +
    '<h3 style="margin:8px 0">Банк</h3><div class="grid2">' + f('bank', 'Банк', s.bank) + f('bik', 'БИК', s.bik) + f('account', 'Расчётный счёт', s.account) + f('corr', 'Корр. счёт', s.corr) + '</div>' +
    '<div class="grid3"><div class="fld"><label>НДС</label><select id="s_vat"><option value="0"' + (+s.vat ? '' : ' selected') + '>Без НДС (УСН/патент)</option><option value="20"' + (+s.vat === 20 ? ' selected' : '') + '>НДС 20%</option></select></div>' + '<div class="fld"><label>Налогообложение</label><select id="s_tax_mode">' + [['patent', 'Патент'], ['usn_income', 'УСН доходы'], ['usn_dr', 'УСН доходы − расходы']].map(function (m) { return '<option value="' + m[0] + '"' + ((s.tax_mode || 'patent') === m[0] ? ' selected' : '') + '>' + m[1] + '</option>'; }).join('') + '</select></div>' + f('act_prefix', 'Префикс номера акта', s.act_prefix) + f('inv_prefix', 'Префикс номера счёта', s.inv_prefix) + '</div><button class="btn" id="ssave">Сохранить реквизиты</button></div>' +
    '<div class="card"><h2>Счета и начальные остатки</h2><p class="muted" style="margin-top:-4px">Остаток на день начала учёта (проводка Дт 50/51/57 — Кт 80). Дальше он считается сам по проводкам.</p>' + S.accounts.map(function (a) { return '<div class="row" style="margin-bottom:8px"><div style="flex:1;min-width:150px"><b>' + esc(a.name) + '</b></div><input type="number" step="0.01" data-op="' + a.id + '" value="' + a.opening + '" style="width:150px"></div>'; }).join('') + '<div class="row"><button class="btn ghost sm" id="sop">Сохранить остатки</button><button class="btn ghost sm" id="sna">' + ic('plus') + ' Добавить счёт</button></div></div>' +
    '<div class="card"><h2>Демо-данные</h2><p class="muted" style="margin-top:-4px">Вымышленные клиенты, акты и операции «СТО Демо» для знакомства. Помечены demo, реальные данные не затрагиваются.</p><div class="row"><button class="btn ghost" id="sdm">Загрузить демо</button><button class="btn warn" id="sdx">Удалить демо-данные</button></div></div>';
  bind('ssave', function () { var b = {}; ['form', 'name', 'inn', 'kpp', 'ogrn', 'address', 'phone', 'director', 'bank', 'bik', 'account', 'corr', 'vat', 'tax_mode', 'act_prefix', 'inv_prefix'].forEach(function (k) { b[k] = $('#s_' + k).value; }); api('/settings', { method: 'POST', body: b }).then(function () { return loadState(); }).then(function () { shell(); render(); toast('Реквизиты сохранены'); }).catch(fail); });
  bind('sop', function () { Promise.all([].map.call(v.querySelectorAll('[data-op]'), function (i) { return api('/accounts/' + i.dataset.op + '/opening', { method: 'POST', body: { opening: i.value } }); })).then(function () { return loadState(); }).then(function () { toast('Остатки сохранены'); }).catch(fail); });
  bind('sna', function () { modal('<h2>Новый счёт</h2><div class="fld"><label>Название</label><input id="na_n" placeholder="Например: Сбербанк, карта директора"></div><div class="fld"><label>Тип</label><select id="na_k"><option value="bank">Расчётный счёт / безнал</option><option value="card">Карта</option><option value="cash">Наличные</option></select></div><div class="fld"><label>Начальный остаток, ₽</label><input id="na_o" type="number" step="0.01" value="0"></div><div class="acts"><button class="btn ghost" onclick="__acc.close()">Отмена</button><button class="btn" id="na_s">Добавить</button></div>', 'sm'); $('#na_s').onclick = function () { api('/accounts', { method: 'POST', body: { name: $('#na_n').value, kind: $('#na_k').value, opening: $('#na_o').value } }).then(function () { closeModal(); return loadState(); }).then(render).catch(fail); }; });
  bind('sdm', function () { if (confirm('Загрузить демо-данные? Прежние демо-данные будут заменены.')) api('/demo', { method: 'POST' }).then(function () { return loadState(); }).then(function () { shell(); render(); toast('Демо загружено'); }).catch(fail); });
  bind('sdx', function () { if (confirm('Удалить все демо-данные?')) api('/demo', { method: 'DELETE' }).then(function () { return loadState(); }).then(function () { render(); toast('Демо удалено'); }).catch(fail); });
}

/* ---------- DOUBLE ENTRY: postings and accountant reports ---------- */
var J = { tab: 'list', from: '', to: '', account: '', q: '', kind: '' };
var O = { tab: 'osv', from: '', to: '', level: 'sub', code: '50', cp: '', date: '' };
(function () { var r = range('month'); J.from = O.from = r[0]; J.to = O.to = r[1]; O.date = today(); })();
var COA = null;
function loadCoa(force) { if (COA && !force) return Promise.resolve(COA); return api('/coa').then(function (d) { COA = d; return d; }); }
function leaf(a) { return !a.grp && !a.archived; }
function accOpts(list, sel, empty, onlyLeaf) { return (empty != null ? '<option value="">' + empty + '</option>' : '') + list.filter(function (a) { return !onlyLeaf || leaf(a); }).map(function (a) { return '<option value="' + esc(a.code) + '"' + (a.code === sel ? ' selected' : '') + '>' + esc(a.code + ' ' + a.name) + '</option>'; }).join(''); }
function f0(n) { return n ? fmt(n) : ''; }
function sdate(d) { return d && d < '1901' ? 'вход. остаток' : rd(d); }
function chip(code, name) { return '<span class="chip" title="' + esc(name || '') + '">' + esc(code) + '</span>'; }

function periodBar(S_, rerender) {
  var q = [['month', 'Месяц'], ['prev', 'Прошлый'], ['quarter', 'Квартал'], ['year', 'Год'], ['all', 'Всё время']];
  return '<div class="card pbar"><div class="row"><div class="fld" style="margin:0;min-width:140px"><label>С</label><input type="date" id="pf" value="' + S_.from + '"></div><div class="fld" style="margin:0;min-width:140px"><label>По</label><input type="date" id="pt" value="' + S_.to + '"></div>' +
    '<div class="tabs" style="margin:0;align-self:flex-end">' + q.map(function (x) { return '<button data-pq="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div></div></div>';
}
function bindPeriod(v, S_) {
  var pf = $('#pf', v), pt = $('#pt', v); if (!pf) return;
  pf.onchange = function () { S_.from = pf.value; render(); }; pt.onchange = function () { S_.to = pt.value; render(); };
  v.querySelectorAll('[data-pq]').forEach(function (b) { b.onclick = function () { var r = range(b.dataset.pq); S_.from = r[0]; S_.to = r[1]; render(); }; });
}

/* ----- which postings an operation creates (for hints) ----- */
var HELP = [
  ['Приход денег от клиента по акту', 'Дт 50/51/57', 'Кт 62', 'деньги поступили, долг клиента уменьшился'],
  ['Приход денег (аванс, оплата без акта)', 'Дт 50/51/57', 'Кт 62', 'по контрагенту; без контрагента — на счёт доходов по категории (90.1.1 работы, 90.1.2 запчасти, 91.1 прочее)'],
  ['Взнос владельца', 'Дт 50/51/57', 'Кт 80', 'категория «Взнос владельца»'],
  ['Расход: аренда, связь, инструмент, прочее', 'Дт 26.x', 'Кт 50/51/57', 'расход по категории (реклама — 44.1)'],
  ['Расход: зарплата', 'Дт 26.5 → Кт 70, затем Дт 70', 'Кт 50/51/57', 'две проводки: начислили и выплатили'],
  ['Расход: налоги и взносы', 'Дт 26.6 → Кт 68.1, затем Дт 68.1', 'Кт 50/51/57', 'две проводки: начислили и уплатили'],
  ['Приход товара от поставщика', 'Дт 41', 'Кт 60', 'запчасти на складе, долг поставщику'],
  ['Оплата поставщику', 'Дт 60', 'Кт 50/51/57', 'долг поставщику уменьшился'],
  ['Акт выполненных работ', 'Дт 62', 'Кт 90.1.1 (работы), Кт 90.1.2 (запчасти)', 'выручка; при НДС 20% — отдельно Кт 68.2'],
  ['Списание запчастей по акту', 'Дт 90.2', 'Кт 41', 'себестоимость по цене закупки из накладных'],
  ['Счёт на оплату', '—', '—', 'проводок нет: это не хозяйственная операция'],
  ['Удаление операции, акта, накладной', 'сторно', '(красное)', 'те же проводки со знаком минус; ничего не стирается'],
  ['Входящий остаток по счёту (кассе, р/с, карте)', 'Дт 50/51/57', 'Кт 80', 'при вводе или изменении начального остатка']
];

/* ----- document postings view ----- */
function showEntries(docType, docId, title) {
  api('/entries?doc_type=' + docType + '&doc_id=' + docId + '&limit=100').then(function (d) {
    var sum = 0; d.entries.forEach(function (e) { sum += e.amount; });
    modal('<h2>Проводки</h2><p class="muted" style="margin-top:-8px">' + esc(title || '') + '</p>' + (d.entries.length ? entriesTbl(d.entries, false) + '<div class="note">Дт = Кт: ' + fmt(sum) + ' = ' + fmt(sum) + ' ' + ic('check') + ' Удаление документа не стирает проводки — делает красное сторно.</div>' : emp('Проводок нет (счёт на оплату не является хозяйственной операцией).')) + '<div class="acts"><button class="btn ghost" onclick="__acc.close()">Закрыть</button><button class="btn" id="goj">Весь журнал →</button></div>');
    bind('goj', function () { closeModal(); go('journal'); });
  }).catch(fail);
}
document.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-je]'); if (b) { var p = b.dataset.je.split(':'); showEntries(p[0], p[1], b.dataset.t); } });

function entriesTbl(list, withAct) {
  var rows = list.map(function (e) {
    var tag = e.storno_of ? ' <span class="bd danger">сторно</span>' : e.kind === 'manual' ? ' <span class="bd warn">ручная</span>' : e.kind === 'opening' ? ' <span class="bd info">остаток</span>' : '';
    if (e.stornoed) tag += ' <span class="bd info">сторнирована</span>';
    return '<tr class="' + (e.storno_of ? 'red' : '') + (e.stornoed ? ' dead' : '') + '">' + td('Дата', sdate(e.date)) + td('Документ-основание', esc(e.doc_label || '') + tag) + td('Дт', chip(e.dt, e.dt_name) + ' <span class="muted sm">' + esc(e.dt_name) + '</span>') + td('Кт', chip(e.kt, e.kt_name) + ' <span class="muted sm">' + esc(e.kt_name) + '</span>') +
      td('Сумма', '<b class="' + (e.amount < 0 ? 'neg' : '') + '">' + fmt(e.amount) + '</b>', 'num') + td('Комментарий', esc((e.cp_name ? e.cp_name + ' · ' : '') + (e.comment || ''))) +
      (withAct ? '<td class="acts">' + (e.kind === 'manual' && !e.storno_of && !e.stornoed ? '<button class="btn warn sm" data-st="' + e.id + '">Сторно</button>' : '') + '</td>' : '') + '</tr>';
  });
  return stackTbl([['Дата'], ['Документ-основание'], ['Дт'], ['Кт'], ['Сумма', 'num'], ['Комментарий']].concat(withAct ? [['']] : []), rows, 'led');
}

/* ----- Postings ----- */
function journal(v) {
  return loadCoa().then(function () {
    var tabs = [['list', 'Журнал проводок'], ['coa', 'План счетов'], ['help', 'Как это работает'], ['check', 'Сверка']];
    var t = J.tab, h = head('Проводки', 'Двойная запись: каждая операция = Дт одного счёта и Кт другого на одну сумму', '<button class="btn" id="jman">' + ic('plus') + ' Ручная проводка</button><a class="btn ghost" href="' + API + '/ledger/pack.xlsx?from=' + J.from + '&to=' + J.to + '">' + ic('download') + ' Всё для бухгалтера (Excel)</a>') +
      '<div class="tabs">' + tabs.map(function (x) { return '<button data-jt="' + x[0] + '" class="' + (t === x[0] ? 'on' : '') + '">' + x[1] + '</button>'; }).join('') + '</div>';
    function done() {
      bind('jman', manualForm);
      v.querySelectorAll('[data-jt]').forEach(function (b) { b.onclick = function () { J.tab = b.dataset.jt; render(); }; });
    }
    if (t === 'list') {
      var qs = '?from=' + J.from + '&to=' + J.to + (J.account ? '&account=' + encodeURIComponent(J.account) : '') + (J.q ? '&q=' + encodeURIComponent(J.q) : '') + (J.kind ? '&kind=' + J.kind : '') + '&limit=400';
      return api('/entries' + qs).then(function (d) {
        v.innerHTML = h + periodBar(J) + '<div class="card"><div class="filters"><select id="jacc">' + accOpts(COA.coa, J.account, 'Все счета', false) + '</select><select id="jk"><option value="">Все проводки</option><option value="manual"' + (J.kind === 'manual' ? ' selected' : '') + '>Только ручные</option><option value="storno"' + (J.kind === 'storno' ? ' selected' : '') + '>Только сторно</option></select><input id="jq" placeholder="Поиск: документ, комментарий" value="' + esc(J.q) + '"></div>' +
          '<div class="row sp" style="margin-bottom:8px"><span class="muted">Проводок: <b>' + d.total + '</b> · оборот ' + fmt(d.sum) + ' ₽ · <span class="pos">Дт = Кт ' + ic('check') + '</span></span><a class="btn ghost sm" href="' + API + '/entries.xlsx' + qs + '">' + ic('download') + ' Excel</a></div>' +
          (d.entries.length ? entriesTbl(d.entries, true) : emp('За период проводок нет.')) + '</div>';
        $('#jacc').onchange = function () { J.account = this.value; render(); }; $('#jk').onchange = function () { J.kind = this.value; render(); }; $('#jq').onchange = function () { J.q = this.value; render(); };
        v.querySelectorAll('[data-st]').forEach(function (b) { b.onclick = function () { if (confirm('Сделать сторно этой ручной проводки? Появится красная проводка со знаком минус.')) api('/entries/' + b.dataset.st + '/storno', { method: 'POST' }).then(function () { return loadState(); }).then(function () { render(); toast('Сторно выполнено'); }).catch(fail); }; });
        bindPeriod(v, J); done();
      });
    }
    if (t === 'coa') {
      return loadCoa(true).then(function () {
        var SEC = { bal: 'Баланс', inc: 'Доходы', exp: 'Расходы' };
        var rows = COA.coa.map(function (a) { return '<tr class="' + (a.archived ? 'dead' : '') + (a.grp ? ' grp' : '') + '">' + td('Код', '<b style="padding-left:' + (a.code.split('.').length - 1) * 14 + 'px">' + esc(a.code) + '</b>') + td('Название', esc(a.name) + (a.grp ? ' <span class="muted sm">группа</span>' : '') + (a.archived ? ' <span class="bd info">скрыт</span>' : '')) + td('Раздел', SEC[a.section] || a.section) + '<td class="acts"><button class="btn ghost sm" data-ce="' + esc(a.code) + '">Изменить</button></td></tr>'; });
        var catR = COA.categories.map(function (c) { return '<div class="row catmap"><div style="flex:1;min-width:150px"><span class="bd ' + (c.type === 'income' ? 'ok' : 'danger') + '">' + (c.type === 'income' ? 'приход' : 'расход') + '</span> ' + esc(c.name) + '</div><select data-cg="' + c.id + '" style="max-width:290px">' + accOpts(COA.coa, c.gl || '', 'Автоматически', true) + '</select></div>'; }).join('');
        v.innerHTML = h + '<div class="note">План счетов упрощён по российскому: 50 касса, 51 расчётный счёт, 57 карта/эквайринг, 41 товары, 60 поставщики, 62 покупатели, 90 выручка и себестоимость, 26/44 расходы, 70 персонал, 68 налоги, 80 капитал. Можно добавлять свои субсчета (например 26.7 «Охрана»).</div>' +
          '<div class="row sp" style="margin-bottom:8px"><h2>План счетов</h2><button class="btn sm" id="cadd">' + ic('plus') + ' Добавить счёт</button></div><div class="card">' + stackTbl([['Код'], ['Название'], ['Раздел'], ['']], rows, 'coa') + '</div>' +
          '<div class="card"><h2>Категории простого режима → счета</h2><p class="muted" style="margin-top:-4px">На какой счёт попадает операция с этой категорией. «Автоматически» — по умолчанию (см. «Как это работает»).</p>' + catR + '</div>';
        v.querySelectorAll('[data-cg]').forEach(function (s_) { s_.onchange = function () { api('/categories/gl', { method: 'POST', body: { id: s_.dataset.cg, gl: s_.value } }).then(function () { return loadCoa(true); }).then(function () { toast('Привязка сохранена'); }).catch(fail); }; });
        bind('cadd', function () { coaForm(); }); v.querySelectorAll('[data-ce]').forEach(function (b) { b.onclick = function () { coaForm(COA.coa.filter(function (a) { return a.code === b.dataset.ce; })[0]); }; });
        done();
      });
    }
    if (t === 'help') {
      v.innerHTML = h + '<div class="note">В простом режиме («Приход», «Расход», «Акт», «Товар») вы ничего не проводите руками: проводки делаются сами. Вот что и куда пишется.</div><div class="card">' +
        stackTbl([['Операция'], ['Дебет'], ['Кредит'], ['Смысл']], HELP.map(function (x) { return '<tr>' + td('Операция', '<b>' + x[0] + '</b>') + td('Дебет', x[1]) + td('Кредит', x[2]) + td('Смысл', '<span class="muted">' + x[3] + '</span>') + '</tr>'; }), 'help') + '</div>' +
        '<div class="card"><h2>Три правила</h2><p>1. Каждая проводка — сумма, списанная с одного счёта (Кт) и записанная на другой (Дт). Дт всегда равен Кт.</p><p>2. Проводки не удаляются и не редактируются. Ошибку исправляют красным сторно (та же проводка со знаком минус) и новой верной.</p><p>3. Отчёты (ОСВ, баланс, прибыль) считаются только из проводок, поэтому сходятся всегда.</p></div>';
      done(); return;
    }
    return api('/ledger/verify').then(function (d) {
      v.innerHTML = h + '<div class="note ' + (d.ok ? '' : 'warn') + '">' + (d.ok ? '' + ic('check') + ' Всё сходится: старые отчёты простого режима и проводки дают одинаковые суммы, Дт = Кт, баланс сходится.' : 'Есть расхождения — покажите бухгалтеру или напишите в поддержку.') + (d.manual ? ' Ручных проводок: ' + d.manual + ' (в сверке с простым режимом не участвуют).' : '') + '</div><div class="card">' +
        stackTbl([['Проверка'], ['Простой режим / эталон', 'num'], ['Проводки', 'num'], ['']], d.checks.map(function (c) { return '<tr>' + td('Проверка', esc(c.name)) + td('Простой режим', fmt(c.old), 'num') + td('Проводки', fmt(c.now), 'num') + td('Итог', c.ok ? '<span class="bd ok">' + ic('check') + ' совпало</span>' : '<span class="bd danger">' + ic('x') + ' ' + esc(c.detail || 'расхождение') + '</span>') + '</tr>'; }), 'chk') + '</div>';
      done();
    });
  });
}
function manualForm() {
  loadCoa().then(function () {
    modal('<h2>Ручная проводка</h2><div class="note">Для бухгалтера. Выберите счёт дебета и счёт кредита, сумму и основание. Проводка не удаляется: исправляется сторно.</div>' +
      '<div class="grid2"><div class="fld"><label>Дата</label><input id="md" type="date" value="' + today() + '"></div><div class="fld"><label>Сумма, ₽</label><input id="ma" type="number" step="0.01" inputmode="decimal" placeholder="0.00"></div></div>' +
      '<div class="grid2"><div class="fld"><label>Дебет (Дт)</label><select id="mdt">' + accOpts(COA.coa, '', 'Выберите счёт', true) + '</select></div><div class="fld"><label>Кредит (Кт)</label><select id="mkt">' + accOpts(COA.coa, '', 'Выберите счёт', true) + '</select></div></div>' +
      '<div class="fld"><label>Контрагент (если нужен учёт по 60, 62, 76)</label><input id="mcp" list="cps" placeholder="необязательно">' + cpList() + '</div><div class="fld"><label>Основание / комментарий</label><input id="mc" placeholder="Например: корректировка по акту сверки"></div>' +
      '<div class="acts"><button class="btn ghost" onclick="__acc.close()">Отмена</button><button class="btn" id="msave">Провести</button></div>');
    $('#msave').onclick = function () {
      if ($('#mdt').value && $('#mdt').value === $('#mkt').value) return toast('Дебет и кредит не могут быть одним счётом', true);
      var cp = S.cps.filter(function (c) { return c.name.toLowerCase() === $('#mcp').value.trim().toLowerCase(); })[0];
      api('/entries', { method: 'POST', body: { date: $('#md').value, amount: $('#ma').value, dt: $('#mdt').value, kt: $('#mkt').value, cp_id: cp && cp.id, comment: $('#mc').value } }).then(function () { closeModal(); return loadState(); }).then(function () { render(); toast('Проводка записана'); }).catch(fail);
    };
  });
}
function coaForm(a) {
  var isNew = !a; a = a || { code: '', name: '', section: 'exp', kind: 'A' };
  modal('<h2>' + (isNew ? 'Новый счёт' : 'Счёт ' + esc(a.code)) + '</h2><div class="grid2"><div class="fld"><label>Код</label><input id="cc" value="' + esc(a.code) + '" ' + (isNew ? 'placeholder="например 26.7"' : 'disabled') + '></div><div class="fld"><label>Раздел</label><select id="cs" ' + (isNew ? '' : 'disabled') + '><option value="exp"' + (a.section === 'exp' ? ' selected' : '') + '>Расходы</option><option value="inc"' + (a.section === 'inc' ? ' selected' : '') + '>Доходы</option><option value="bal"' + (a.section === 'bal' ? ' selected' : '') + '>Баланс (активы/обязательства)</option></select></div></div>' +
    '<div class="fld"><label>Название</label><input id="cn" value="' + esc(a.name) + '"></div>' + (isNew ? '' : '<label class="chk"><input type="checkbox" id="car"' + (a.archived ? ' checked' : '') + '> Скрыть счёт (проводки по нему остаются)</label>') +
    '<div class="acts"><button class="btn ghost" onclick="__acc.close()">Отмена</button><button class="btn" id="csave">Сохранить</button></div>', 'sm');
  $('#csave').onclick = function () {
    api('/coa', { method: 'POST', body: { code: $('#cc').value, name: $('#cn').value, section: $('#cs').value, kind: a.kind, archived: $('#car') ? $('#car').checked : 0 } }).then(function () { closeModal(); return loadCoa(true); }).then(function () { render(); toast('Счёт сохранён'); }).catch(fail);
  };
}

/* ----- Trial balance and reports ----- */
function osv(v) {
  return loadCoa().then(function () {
    var t = O.tab, TABS = [['osv', 'ОСВ'], ['card', 'Карточка счёта'], ['analysis', 'Анализ счёта'], ['balance', 'Баланс'], ['pnl', 'Прибыли и убытки'], ['s60', 'Расчёты 60'], ['s62', 'Расчёты 62']];
    var xl = { osv: '/ledger/osv.xlsx?from=' + O.from + '&to=' + O.to + '&level=' + O.level, card: '/ledger/card.xlsx?code=' + O.code + '&from=' + O.from + '&to=' + O.to + (O.cp ? '&cp=' + O.cp : ''), analysis: '/ledger/analysis.xlsx?code=' + O.code + '&from=' + O.from + '&to=' + O.to, balance: '/ledger/balance.xlsx?date=' + O.to, pnl: '/ledger/pnl.xlsx?from=' + O.from + '&to=' + O.to, s60: '/ledger/settle.xlsx?account=60&from=' + O.from + '&to=' + O.to, s62: '/ledger/settle.xlsx?account=62&from=' + O.from + '&to=' + O.to }[t];
    var h = head('ОСВ и отчёты для бухгалтера', 'Всё считается из проводок за выбранный период', '<a class="btn ghost" href="' + API + xl + '">' + ic('download') + ' Excel</a><a class="btn" href="' + API + '/ledger/pack.xlsx?from=' + O.from + '&to=' + O.to + '">' + ic('download') + ' Всё для бухгалтера</a>') +
      '<div class="tabs">' + TABS.map(function (x) { return '<button data-ot="' + x[0] + '" class="' + (t === x[0] ? 'on' : '') + '">' + x[1] + '</button>'; }).join('') + '</div>' + periodBar(O);
    function fin() { v.querySelectorAll('[data-ot]').forEach(function (b) { b.onclick = function () { O.tab = b.dataset.ot; render(); }; }); bindPeriod(v, O); }
    function sal(dt, kt) { return dt ? fmt(dt) : kt ? fmt(kt) : ''; }
    if (t === 'osv') return api('/ledger/osv?from=' + O.from + '&to=' + O.to + '&level=' + O.level).then(function (d) {
      var rows = d.rows.map(function (r) { return '<tr class="' + (r.grp ? 'grp' : '') + '" data-card="' + esc(r.code) + '">' + td('Счёт', '<b style="padding-left:' + r.depth * 12 + 'px">' + esc(r.code) + '</b>') + td('Наименование', esc(r.name)) + td('Сальдо Дт нач.', f0(r.open_dt), 'num') + td('Сальдо Кт нач.', f0(r.open_kt), 'num') + td('Оборот Дт', f0(r.turn_dt), 'num') + td('Оборот Кт', f0(r.turn_kt), 'num') + td('Сальдо Дт кон.', f0(r.close_dt), 'num') + td('Сальдо Кт кон.', f0(r.close_kt), 'num') + '</tr>'; });
      rows.push('<tr class="tot">' + td('Счёт', '') + td('Наименование', '<b>ИТОГО</b>') + ['open_dt', 'open_kt', 'turn_dt', 'turn_kt', 'close_dt', 'close_kt'].map(function (k, i) { return td(['Сальдо Дт нач.', 'Сальдо Кт нач.', 'Оборот Дт', 'Оборот Кт', 'Сальдо Дт кон.', 'Сальдо Кт кон.'][i], '<b>' + fmt(d.total[k]) + '</b>', 'num'); }).join('') + '</tr>');
      v.innerHTML = h + '<div class="card"><div class="row sp" style="margin-bottom:8px"><span class="' + (d.ok ? 'pos' : 'neg') + '"><b>' + (d.ok ? '' + ic('check') + ' Дт = Кт: обороты и сальдо сходятся' : '' + ic('x') + ' Не сходится!') + '</b></span><div class="tabs" style="margin:0"><button data-lv="sub" class="' + (O.level === 'sub' ? 'on' : '') + '">По субсчетам</button><button data-lv="main" class="' + (O.level === 'main' ? 'on' : '') + '">Только счета</button></div></div>' +
        (d.rows.length ? stackTbl([['Счёт'], ['Наименование'], ['Сальдо Дт нач.', 'num'], ['Сальдо Кт нач.', 'num'], ['Оборот Дт', 'num'], ['Оборот Кт', 'num'], ['Сальдо Дт кон.', 'num'], ['Сальдо Кт кон.', 'num']], rows, 'osvt') : emp('Нет данных за период.')) + '<p class="muted sm">Нажмите на строку — откроется карточка счёта.</p></div>';
      v.querySelectorAll('[data-lv]').forEach(function (b) { b.onclick = function () { O.level = b.dataset.lv; render(); }; });
      v.querySelectorAll('[data-card]').forEach(function (r) { r.onclick = function () { O.code = r.dataset.card; O.tab = 'card'; render(); }; }); fin();
    });
    if (t === 'card' || t === 'analysis') {
      var sel = '<div class="card"><div class="row"><div class="fld" style="margin:0;flex:1;min-width:220px"><label>Счёт</label><select id="ocode">' + accOpts(COA.coa, O.code, null, false) + '</select></div>' + (t === 'card' ? '<div class="fld" style="margin:0;flex:1;min-width:180px"><label>Контрагент (необяз.)</label><select id="ocp">' + opts(S.cps, O.cp, 'Все') + '</select></div>' : '') + '</div></div>';
      var bindSel = function () { $('#ocode').onchange = function () { O.code = this.value; render(); }; if ($('#ocp')) $('#ocp').onchange = function () { O.cp = this.value; render(); }; };
      if (t === 'card') return api('/ledger/card?code=' + O.code + '&from=' + O.from + '&to=' + O.to + (O.cp ? '&cp=' + O.cp : '')).then(function (d) {
        var ds = function (x) { return x > 0 ? fmt(x) + ' Д' : x < 0 ? fmt(-x) + ' К' : '0,00'; };
        var rows = d.rows.map(function (r) { return '<tr class="' + (r.storno ? 'red' : '') + '">' + td('Дата', rd(r.date)) + td('Документ', esc(r.doc_label || '') + (r.cp_name ? '<br><span class="muted sm">' + esc(r.cp_name) + '</span>' : '')) + td('Корр. счёт', chip(r.corr, r.corr_name) + ' <span class="muted sm">' + esc(r.corr_name) + '</span>') + td('Дебет', f0(r.debit), 'num') + td('Кредит', f0(r.credit), 'num') + td('Сальдо', ds(r.balance), 'num') + '</tr>'; });
        v.innerHTML = h + sel + '<div class="card"><h2>Счёт ' + esc(d.code) + ' · ' + esc(d.name) + '</h2><div class="kpis"><div class="kpi"><div class="l">Сальдо на начало</div><div class="v">' + ds(d.opening) + '</div></div><div class="kpi"><div class="l">Оборот Дт / Кт</div><div class="v sm">' + fmt(d.turn_dt) + ' / ' + fmt(d.turn_kt) + '</div></div><div class="kpi total"><div class="l">Сальдо на конец</div><div class="v">' + ds(d.closing) + '</div></div></div>' + (rows.length ? stackTbl([['Дата'], ['Документ'], ['Корр. счёт'], ['Дебет', 'num'], ['Кредит', 'num'], ['Сальдо', 'num']], rows, 'led') : emp('За период движений нет.')) + '</div>'; bindSel(); fin();
      });
      return api('/ledger/analysis?code=' + O.code + '&from=' + O.from + '&to=' + O.to).then(function (d) {
        var part = function (title, list, tot, side) { return '<div class="card"><h2>' + title + '</h2>' + (list.length ? stackTbl([['Корр. счёт'], ['Наименование'], ['Сумма', 'num']], list.map(function (x) { return '<tr>' + td('Корр. счёт', chip(x.corr, x.name)) + td('Наименование', esc(x.name)) + td('Сумма', fmt(x.sum), 'num') + '</tr>'; }).concat(['<tr class="tot">' + td('Корр. счёт', '') + td('Наименование', '<b>Оборот ' + side + '</b>') + td('Сумма', '<b>' + fmt(tot) + '</b>', 'num') + '</tr>']), 'led') : emp('Оборотов нет.')) + '</div>'; };
        v.innerHTML = h + sel + '<div class="note">Анализ счёта ' + esc(d.code) + ' «' + esc(d.name) + '»: с какими счетами он корреспондирует за период.</div><div class="grid2" style="gap:14px">' + part('Дебет ' + d.code + ' ← Кт счетов', d.debit, d.turn_dt, 'Дт') + part('Кредит ' + d.code + ' → Дт счетов', d.credit, d.turn_kt, 'Кт') + '</div>'; bindSel(); fin();
      });
    }
    if (t === 'balance') return api('/ledger/balance?date=' + O.to).then(function (d) {
      var side = function (title, list, tot) { return '<div class="card"><h2>' + title + '</h2>' + list.map(function (x) { return '<div class="row sp bl"><span>' + (x.code ? chip(x.code) + ' ' : '') + esc(x.name) + '</span><b class="' + (x.sum < 0 ? 'neg' : '') + '">' + fmt(x.sum) + '</b></div>'; }).join('') + '<div class="row sp bl tot"><b>ИТОГО</b><b>' + fmt(tot) + '</b></div></div>'; };
      v.innerHTML = h + '<div class="note ' + (d.ok ? '' : 'warn') + '">Баланс на <b>' + rd(d.date) + '</b> (дата «По»). Упрощённый: из проводок, без закрытия периода — прибыль показана отдельной строкой. ' + (d.ok ? '<b>' + ic('check') + ' Актив = Пассив</b>' : '<b>' + ic('x') + ' Не сходится</b>') + '</div><div class="grid2" style="gap:14px">' + side('Актив', d.assets, d.total_assets) + side('Пассив', d.passives, d.total_passives) + '</div>'; fin();
    });
    if (t === 'pnl') return api('/ledger/pnl?from=' + O.from + '&to=' + O.to).then(function (d) {
      var sec = function (title, g) { return '<div class="row sp bl hd"><b>' + title + '</b><b>' + fmt(g.total) + '</b></div>' + g.rows.map(function (x) { return '<div class="row sp bl sub"><span>' + chip(x.code) + ' ' + esc(x.name) + '</span><span>' + fmt(x.sum) + '</span></div>'; }).join(''); };
      var tot = function (title, n, big) { return '<div class="row sp bl tot ' + (big ? 'big2' : '') + '"><b>' + title + '</b><b class="' + (n < 0 ? 'neg' : 'pos') + '">' + fmt(n) + '</b></div>'; };
      v.innerHTML = h + '<div class="card"><h2>Отчёт о прибылях и убытках</h2><p class="muted" style="margin-top:-6px">' + rd(d.from) + ' — ' + rd(d.to) + ' · по начислению (из актов и расходов), не по движению денег</p>' + sec('Выручка', d.revenue) + sec('Себестоимость продаж', d.cost) + tot('Валовая прибыль', d.gross) + sec('Расходы (44, 26)', d.opex) + tot('Прибыль от продаж', d.operating) + sec('Прочие доходы', d.other_income) + sec('Прочие расходы', d.other_expense) + tot('Прибыль до налога на прибыль / УСН', d.profit, 1) + '</div>'; fin();
    });
    var acct = t === 's60' ? '60' : '62';
    return api('/ledger/settle?account=' + acct + '&from=' + O.from + '&to=' + O.to).then(function (d) {
      var rows = d.rows.map(function (r) { return '<tr>' + td(acct === '60' ? 'Поставщик' : 'Покупатель', '<b>' + esc(r.name) + '</b>') + td('Сальдо Дт нач.', f0(r.open_dt), 'num') + td('Сальдо Кт нач.', f0(r.open_kt), 'num') + td('Оборот Дт', f0(r.turn_dt), 'num') + td('Оборот Кт', f0(r.turn_kt), 'num') + td('Сальдо Дт кон.', f0(r.close_dt), 'num') + td('Сальдо Кт кон.', f0(r.close_kt), 'num') + '</tr>'; });
      rows.push('<tr class="tot">' + td('Контрагент', '<b>ИТОГО</b>') + ['open_dt', 'open_kt', 'turn_dt', 'turn_kt', 'close_dt', 'close_kt'].map(function (k, i) { return td(['Сальдо Дт нач.', 'Сальдо Кт нач.', 'Оборот Дт', 'Оборот Кт', 'Сальдо Дт кон.', 'Сальдо Кт кон.'][i], '<b>' + fmt(d.total[k]) + '</b>', 'num'); }).join('') + '</tr>');
      v.innerHTML = h + '<div class="note">Счёт <b>' + acct + ' «' + esc(d.name) + '»</b>. ' + (acct === '62' ? 'Сальдо по Дт — клиент должен нам, по Кт — аванс клиента.' : 'Сальдо по Кт — мы должны поставщику, по Дт — аванс поставщику.') + '</div><div class="card">' + (d.rows.length ? stackTbl([[acct === '60' ? 'Поставщик' : 'Покупатель'], ['Сальдо Дт нач.', 'num'], ['Сальдо Кт нач.', 'num'], ['Оборот Дт', 'num'], ['Оборот Кт', 'num'], ['Сальдо Дт кон.', 'num'], ['Сальдо Кт кон.', 'num']], rows, 'osvt') : emp('Нет расчётов.')) + '</div>'; fin();
    });
  });
}

/* ----- postings hint in the operation form ----- */
function wirePreview(getType) {
  var timer = null;
  function upd() {
    clearTimeout(timer); timer = setTimeout(function () {
      if (!$('#op')) return; var cp = $('#op').value.trim();
      api('/ops/preview', { method: 'POST', body: { type: getType(), amount: $('#oa').value, account: $('#oc').value, category: $('#ok').value, counterparty: cp, gl: $('#ogl') ? $('#ogl').value : '' } }).then(function (d) {
        var b = $('#oprev'); if (b) b.innerHTML = '<b>Проводки, которые сделает эта операция:</b>' + d.lines.map(function (l) { return '<div class="pl">' + chip(l.dt, l.dt_name) + ' Дт ' + esc(l.dt_name) + ' <span class="arrow">→</span> ' + chip(l.kt, l.kt_name) + ' Кт ' + esc(l.kt_name) + (d.amount_set ? ' <b>' + fmt(l.amount) + ' ₽</b>' : '') + '</div>'; }).join('');
      }).catch(function () { });
    }, 250);
  }
  ['oa', 'oc', 'ok', 'op', 'ogl'].forEach(function (id) { var e = $('#' + id); if (e) { e.oninput = upd; e.onchange = upd; } });
  return upd;
}

loadState().then(function () { shell(); render(); }).catch(function (e) { APP.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
window.addEventListener('hashchange', function () { var h = location.hash.slice(1); if (h && h !== view && NAV.some(function (n) { return n[0] === h; })) { view = h; shell(); render(); } });
})();
