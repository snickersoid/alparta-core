/* /admin/sto/crm — CRM overview across all service-station accounts (STO design system) */
(function () {
  'use strict';
  const root = document.getElementById('adm'); const BASE = root.dataset.base;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (n, c) => '<svg class="i' + (c ? ' ' + c : '') + '"><use href="#i-' + n + '"/></svg>';
  const fmtH = m => (Math.round((m || 0) / 6) / 10).toString().replace('.', ',') + ' ч';
  const ld = p => p >= 90 ? 'hi' : p >= 65 ? 'mid' : '';
  const kpi = (icn, lbl, val, sub, cls) => '<div class="kpi"><div class="kh"><span class="ico-box ' + (cls || '') + '">' + ic(icn) + '</span>' + lbl + '</div><div class="kv">' + val + '</div><div class="ks">' + sub + '</div></div>';
  const head = '<header class="top"><a class="logo" href="/admin/sto"><img class="m" src="/mark.png" alt=""><img class="w" src="/word-sm.png" alt="ALPARTA"></a><div class="tn">СТО · CRM · обзор<small>все кабинеты</small></div><div class="sp"></div><button type="button" class="iconbtn" data-theme-toggle aria-label="Тема">' + ic('moon') + '</button></header>';
  root.innerHTML = head + '<main class="main" style="margin:0 auto"><div class="sk h"></div><div class="sk b" style="margin-top:14px"></div></main>';
  async function load() {
    const r = await fetch(BASE + '/api/crm-admin/overview', { credentials: 'same-origin' }).then(x => x.json()).catch(() => ({ ok: false, error: 'Нет связи' }));
    if (!r.ok) { root.innerHTML = head + '<main class="main" style="margin:0 auto"><div class="err">' + esc(r.error || 'Ошибка') + '</div></main>'; return; }
    const T = r.tenants; const sum = k => T.reduce((a, x) => a + (x[k] || 0), 0);
    root.innerHTML = head + '<main class="main" style="margin:0 auto"><div class="pagehead"><div><h1>CRM по всем кабинетам</h1><p>Записи на посты, загрузка и неявки.</p></div></div>' +
      '<div class="kpis">' + kpi('factory', 'кабинетов СТО', T.length, '', '') + kpi('calendar', 'записей сегодня', sum('today'), 'в работе сейчас: ' + sum('todayInWork'), 'cyan') + kpi('list', 'записей на неделе', sum('week'), '', 'ok') + kpi('car', 'постов всего', sum('posts'), 'сотрудников: ' + sum('masters'), 'violet') + '</div>' +
      (T.length ? '<div class="card tw" style="padding:6px 8px"><table><tr><th>Кабинет</th><th class="right">Постов</th><th class="right">Сотр.</th><th class="right">Сегодня</th><th class="right">Неделя</th><th class="right">План / факт, ч</th><th style="min-width:150px">Загрузка недели</th><th class="right">Не пришли</th></tr>' +
        T.map(x => '<tr><td><b>' + esc(x.name) + '</b>' + (x.demo ? '<span class="demo-b">demo</span>' : '') + '<br><span class="muted small">кабинет №' + x.tenantId + ' · ' + x.weekFrom.slice(5) + ' — ' + x.weekTo.slice(5) + '</span></td><td class="right num">' + x.posts + '</td><td class="right num">' + x.masters + '</td><td class="right num">' + x.today + '</td><td class="right num">' + x.week + '</td><td class="right num">' + fmtH(x.weekPlanMin) + ' / ' + fmtH(x.weekFactMin) + '</td><td><b class="num">' + x.weekLoadPct + '%</b><div class="ld"><i class="' + ld(x.weekLoadPct) + '" style="width:' + Math.min(100, x.weekLoadPct) + '%"></i></div></td><td class="right num">' + (x.noShow ? '<span class="bd st-noshow">' + x.noShow + '</span>' : x.noShow) + '</td></tr>').join('') + '</table></div>' :
        '<div class="empty"><img src="/sto/design/img/empty-book.webp" alt=""><h3>Пока пусто</h3><p>Ни один кабинет не завёл посты и записи.</p></div>') +
      '<p class="muted small" style="margin-top:14px">Кабинет клиента: <a href="' + BASE + '/crm/">' + BASE + '/crm/</a>. Загрузка недели = занятое время постов / рабочие часы постов (пн–вс текущей недели).</p></main>';
  }
  load();
})();
