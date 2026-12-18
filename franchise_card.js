// MULTIFRANCH: a franchise network of ABCP offices under one account and one widget key.
// The shop owner manages offices in the dashboard: list, add, disable, per-office ABCP API, per-office dialogs.
// Office settings: widget_shops.json[key].franchise.offices[id] = { name, phone, address, enabled };
// API credentials: widget_shop_secrets.json[key].franchisees[id] = { host, login, md5 } (file mode 600). The consultant re-reads the files every 30 s.
const fs = require('fs'), crypto = require('crypto');
const TOK = () => { try { return fs.readFileSync(process.env.INTERNAL_TOKEN_FILE || '', 'utf8').trim(); } catch { return ''; } };

module.exports = function franchise({ readJson, writeJson, SHOPS, SECRETS, abcpCheck }) {
  const idOk = s => /^\d{4,12}$/.test(String(s || ''));
  function card(key, esc, base, opts) {
    opts = opts || {};
    const shop = readJson(SHOPS, {})[key] || {}, sec = (readJson(SECRETS, {})[key] || {});
    const f = shop.franchise || null, fs_ = sec.franchisees || {};
    const head = f && f.head ? String(f.head) : '';
    if (!f && !opts.admin) return '';   // network mode is enabled by us on client request; a regular shop dashboard has no such card
    const offices = Object.entries((f && f.offices) || {}).filter(([, o]) => opts.admin || !o.test);
    const rows = offices.map(([id, o]) => {
      const c = fs_[id]; const ready = !!(c && c.host && c.login && c.md5);
      const st = o.enabled === false ? '<span class="badge gray">выключен</span>' : ready ? '<span class=badge>работает</span>' : '<span class="badge gray">ждёт данные API</span>';
      return `<tr><td><b>${esc(o.name || id)}</b>${o.test ? ' <span class="badge gray">тест</span>' : ''}<div class=muted style=font-size:12px>ID ${esc(id)}${o.phone ? ' · ' + esc(o.phone) : ''}${o.address ? ' · ' + esc(o.address) : ''}</div></td>
        <td>${ready ? esc(c.host) + '<div class=muted style=font-size:12px>логин ' + esc(c.login) + '</div>' : '<span class=muted>не указан</span>'}</td><td>${st}</td>
        <td class=fr-n data-fr="${esc(id)}">—</td>
        <td><details><summary class="btn ghost sm">Изменить</summary>${officeForm(id, o, c, esc, base)}</details>
        <form method=post action="${base}/office-toggle" style=margin-top:6px><input type=hidden name=id value="${esc(id)}"><button class="btn ghost sm">${o.enabled === false ? 'Включить' : 'Выключить'}</button></form></td></tr>`;
    }).join('');
    const code = `<script src="${opts.src || 'https://alparta.ru/widget.js'}" data-key="${key}" data-franchisee="ID_ОФИСА" async></script>`;
    return `<div class=card id=franchise><h2>Офисы сети (франчайзи)</h2>
    <p class=muted>Один аккаунт и один ключ окна на всю сеть. Окно само понимает, в каком офисе находится покупатель (номер офиса в коде, ссылка <code>?FranchiseeId=</code> или выбор города на сайте), и ищет цены, наличие и сроки <b>по API ABCP этого офиса</b> — с его поставщиками и наценками. Если у офиса не указаны данные API или он выключен, окно у него <b>не показывается</b> — товары головного офиса покупатели франчайзи не увидят.</p>
    ${f ? `<p style=margin:6px 0>Головной офис: <b>ID ${esc(head || '—')}</b> — работает по API, подключённому выше в разделе «Цены и наличие». Режим сети: <b>${f.enabled === false ? 'выключен' : 'включён'}</b>.</p>` : '<p class=muted>Режим сети выключен.</p>'}
    <div class=tw><table><tr><th>Офис</th><th>API ABCP</th><th>Статус</th><th>Диалогов за 30 дней</th><th></th></tr>
    ${head ? `<tr><td><b>${esc(f.headName || 'Головной офис')}</b><div class=muted style=font-size:12px>ID ${esc(head)}</div></td><td>${sec.host ? esc(sec.host) : '<span class=muted>не указан</span>'}</td><td><span class=badge>работает</span></td><td class=fr-n data-fr="${esc(head)}">—</td><td></td></tr>` : ''}
    ${rows || '<tr><td colspan=5 class=muted>Офисов пока нет</td></tr>'}</table></div>
    <p class=muted id=fr-total style=font-size:13px></p>
    <details style=margin-top:10px><summary class="btn grad sm">Добавить офис</summary>${officeForm('', {}, null, esc, base)}</details>
    <details style=margin-top:12px><summary><b>Где взять данные API офиса и код окна</b></summary>
    <ol style=font-size:14px><li>Войдите в панель ABCP <b>под учётной записью франчайзи</b> (у каждого офиса свой cp.abcp.ru-доступ).</li>
    <li>Раздел <b>«Сервисы» → «API» → «Данные для доступа к API»</b> (в некоторых панелях: «Настройки сайта» → «API»). Скопируйте <b>адрес API</b> (вида <code>abcp12345.public.api.abcp.ru</code>), <b>логин</b> и <b>пароль API</b> (32 знака MD5 или обычный пароль — подойдут оба).</li>
    <li>Если API ограничен по IP-адресам — добавьте адрес <b>EDGE_SERVER_IP</b>.</li>
    <li>Вставьте код окна в шаблон сайта офиса перед <code>&lt;/body&gt;</code> (если код выводится общий на все офисы — можно без <code>data-franchisee</code>, окно определит офис само):<pre class=code>${esc(code)}</pre></li></ol></details>
    ${f && opts.admin ? `<form method=post action="${base}/mode" style=margin-top:12px><div class=row><div><label>ID головного офиса в ABCP</label><input name=head value="${esc(head)}"></div><div><label>Режим сети</label><select name=enabled><option value=1${f.enabled !== false ? ' selected' : ''}>включён</option><option value=0${f.enabled === false ? ' selected' : ''}>выключен</option></select></div></div><button class="btn ghost sm">Сохранить режим</button></form>` : ''}
    ${!f && opts.admin ? `<form method=post action="${base}/mode" style=margin-top:12px><div class=row><div><label>ID головного офиса в ABCP</label><input name=head required></div></div><input type=hidden name=enabled value=1><button class="btn grad sm">Включить режим сети</button></form>` : ''}
    <script>(function(){fetch('${base}/stats',{credentials:'same-origin'}).then(function(r){return r.json()}).then(function(j){if(!j||!j.ok)return;var by={},t=0;(j.rows||[]).forEach(function(x){by[x.fr||'']=x;t+=x.dialogs});document.querySelectorAll('#franchise .fr-n').forEach(function(td){var id=td.getAttribute('data-fr'),x=by[id],d=x?x.dialogs:0,v=x?x.visitors:0;if(id==='${esc(head)}'&&by['']){d+=by[''].dialogs;v+=by[''].visitors}td.textContent=d+' (посетителей '+v+')'});var e=document.getElementById('fr-total');if(e)e.textContent='Всего по сети за 30 дней: '+t+' диалогов (лимит тарифа «Сеть» — 15 000 в месяц на всю сеть). Тариф и счёт — общие: на «Сети» все офисы работают в одном аккаунте без доплат за офисы.'}).catch(function(){})})();</script></div>`;
  }
  function officeForm(id, o, c, esc, base) {
    return `<form method=post action="${base}/office" style="margin-top:10px;padding:12px;border:1px solid #e5e7eb;border-radius:10px">
    <div class=row><div><label>ID офиса (франчайзи) в ABCP</label><input name=id required pattern="[0-9]{4,12}" value="${esc(id)}"${id ? ' readonly' : ''} placeholder="например 156180684"></div><div><label>Название офиса</label><input name=name required maxlength=80 value="${esc(o.name || '')}" placeholder="например Азов"></div></div>
    <div class=row><div><label>Телефон офиса</label><input name=phone maxlength=40 value="${esc(o.phone || '')}"></div><div><label>Адрес офиса</label><input name=address maxlength=160 value="${esc(o.address || '')}"></div></div>
    <div class=row><div><label>Адрес API ABCP</label><input name=host value="${esc((c && c.host) || '')}" placeholder="abcp12345.public.api.abcp.ru"></div><div><label>Логин API</label><input name=login value="${esc((c && c.login) || '')}"></div></div>
    <div class=row><div><label>Пароль API${c && c.md5 ? ' (оставьте пустым, чтобы не менять)' : ''}</label><input name=password type=password autocomplete=new-password></div><div></div></div>
    <button class="btn grad sm">Сохранить офис</button> <span class=muted style=font-size:12px>Доступ к API проверяется до сохранения.</span></form>`;
  }
  async function saveOffice(key, b) {
    const id = String(b.id || '').trim(); if (!idOk(id)) return 'ID офиса — это число из ABCP (4–12 цифр), например 156180684';
    const shops = readJson(SHOPS, null); const shop = shops && shops[key]; if (!shop) return 'Консультант не найден';
    if (!shop.franchise) return 'Режим сети не включён — напишите нам';
    if (String(shop.franchise.head) === id) return 'Это ID головного офиса: его API указывается в разделе «Цены и наличие»';
    const offs = shop.franchise.offices = shop.franchise.offices || {};
    if (!offs[id] && Object.keys(offs).length >= 60) return 'Слишком много офисов, напишите нам';
    const name = String(b.name || '').trim().slice(0, 80); if (!name) return 'Укажите название офиса';
    let host = String(b.host || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase();
    if (/^\d{2,7}$/.test(host)) host = 'id' + host + '.public.api.abcp.ru';
    const login = String(b.login || '').trim().slice(0, 80), pass = String(b.password || '');
    const sec = readJson(SECRETS, {}); const s = sec[key] = sec[key] || {}; const fr = s.franchisees = s.franchisees || {}; const old = fr[id];
    let newCreds = null;
    if (host || login || pass) {
      if (!/^[a-z0-9-]{2,40}\.public\.api\.abcp\.ru$/.test(host)) return 'Адрес API ABCP должен быть вида abcp12345.public.api.abcp.ru';
      if (!login) return 'Укажите логин API';
      const md5 = pass ? (/^[0-9a-f]{32}$/i.test(pass.trim()) ? pass.trim().toLowerCase() : crypto.createHash('md5').update(pass).digest('hex')) : (old && old.host === host && old.login === login ? old.md5 : '');
      if (!md5) return 'Укажите пароль API';
      const chk = await abcpCheck(host, login, md5); if (!chk.ok) return 'ABCP не принял доступ офиса: ' + chk.why;
      newCreds = { host, login, md5, at: new Date().toISOString() };
    }
    offs[id] = { ...(offs[id] || {}), name, phone: String(b.phone || '').trim().slice(0, 40), address: String(b.address || '').trim().slice(0, 160), enabled: offs[id] ? offs[id].enabled !== false : true };
    writeJson(SHOPS, shops);
    if (newCreds) { fr[id] = { ...(old || {}), ...newCreds }; writeJson(SECRETS, sec, 0o600); }
    return null;
  }
  function toggle(key, id) {
    const shops = readJson(SHOPS, null); const o = shops && shops[key] && shops[key].franchise && (shops[key].franchise.offices || {})[String(id)];
    if (!o) return; o.enabled = o.enabled === false; writeJson(SHOPS, shops);
  }
  function mode(key, b) {
    const shops = readJson(SHOPS, null); const shop = shops && shops[key]; if (!shop) return;
    const head = String(b.head || '').replace(/\D/g, '').slice(0, 12);
    shop.franchise = { ...(shop.franchise || { offices: {} }), head: head || (shop.franchise && shop.franchise.head) || '', enabled: String(b.enabled) !== '0' };
    writeJson(SHOPS, shops);
  }
  async function stats(key) {
    try { const r = await fetch((process.env.CHAT_INTERNAL_URL || '') + '/api/chat/internal/franchise-stats?days=30&shop=' + encodeURIComponent(String(key).slice(0, 12)), { headers: { 'x-internal-token': TOK() }, signal: AbortSignal.timeout(20000) }); return await r.json(); }
    catch (e) { return { ok: false }; }
  }
  // routes: base - /lk/consultant/franchise (own key) or /admin/widgets/:key/franchise
  function mount(app, { requireUser, requireAdmin, myReq, err, esc }) {
    const lk = '/lk/consultant/franchise';
    const keyOf = req => { const h = myReq(req.user.id); return h && h.widget_key; };
    app.get(lk + '/stats', requireUser, async (req, res) => { const k = keyOf(req); if (!k) return res.json({ ok: false }); res.json(await stats(k)); });
    app.post(lk + '/office', requireUser, async (req, res) => { const k = keyOf(req); if (!k) return res.redirect('/lk/consultant'); const e = await saveOffice(k, req.body || {}); if (e) return err(res, req.user, e); console.log('[franchise] офис', String((req.body || {}).id), 'ключ', k.slice(0, 12)); res.redirect('/lk/consultant?fr=1#franchise'); });
    app.post(lk + '/office-toggle', requireUser, (req, res) => { const k = keyOf(req); if (k) toggle(k, String((req.body || {}).id || '')); res.redirect('/lk/consultant#franchise'); });
    const ad = '/admin/widgets/:key/franchise', back = req => '/admin/widgets/' + encodeURIComponent(req.params.key) + '#franchise';
    app.get(ad + '/stats', requireAdmin, async (req, res) => res.json(await stats(req.params.key)));
    app.post(ad + '/office', requireAdmin, async (req, res) => { const e = await saveOffice(req.params.key, req.body || {}); if (e) return err(res, req.user, e); res.redirect(back(req)); });
    app.post(ad + '/office-toggle', requireAdmin, (req, res) => { toggle(req.params.key, String((req.body || {}).id || '')); res.redirect(back(req)); });
    app.post(ad + '/mode', requireAdmin, (req, res) => { mode(req.params.key, req.body || {}); res.redirect(back(req)); });
  }
  return { card, mount, saveOffice };
};
