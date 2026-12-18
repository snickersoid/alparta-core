// ALPARTA for auto shops (STO) - CORE module: shop cabinets (tenants), staff, one-time link/code login,
// the "STO" tab in the admin panel (platform administrators only), cabinet shell at /sto/app/.
// Rollback: remove the sto/loader include line from server.js and restart the process.
const crypto = require('crypto');
const PROT = require('./protect');   // staff permissions + PIN lock

const MODULES = [   // cabinet menu order
  { id: 'crm', icon: 'calendar', title: 'Запись', desc: 'Посты, услуги, календарь, загрузка мастеров', path: '/sto/crm/', roles: ['owner', 'master', 'admin'] },
  { id: 'wo', icon: 'clipboard', title: 'Заказ-наряды', desc: 'Нормо-часы, наряды, согласование, зарплата механиков', path: '/sto/wo/', roles: ['owner', 'master', 'admin'] },
  { id: 'parts', icon: 'box', title: 'Склад и запчасти', desc: 'Остатки, приход, кроссы по каталогу ALPARTA, поставщики', path: '/sto/parts/', roles: ['owner', 'master', 'admin'] },
  { id: 'book', icon: 'grid', title: 'Сетка и ТО', desc: 'Сетка постов, онлайн-запись, напоминания о ТО, сервисные книжки клиентов', path: '/sto/book/', roles: ['owner', 'master', 'admin'] },
  { id: 'acc', icon: 'wallet', title: 'Бухгалтерия', desc: 'Доходы, расходы, расчёты, акты', path: '/sto/acc/', roles: ['owner', 'admin'] },
  { id: 'team', icon: 'phone', title: 'Приложение мастера', desc: 'Наряды, таймер, чек-листы, фото, чат команды (Telegram Mini App)', path: '/sto/m/', roles: ['owner', 'master', 'admin'] },
  { id: 'assist', icon: 'chat', title: 'Заявки и ИИ-ассистент', desc: 'Единый список заявок (сайт, Telegram, MAX), ИИ-ассистент 24/7, воронка', path: '/sto/assist/', roles: ['owner', 'admin'] },
  { id: 'cams', icon: 'camera', title: 'Камеры', desc: 'Камеры цеха: клиент смотрит свой автомобиль, снимки в наряд (опция)', path: '/sto/cams/', roles: ['owner', 'admin'] },
  { id: 'bot', icon: 'bot', title: 'Бот', desc: 'Telegram-бот управления, голосовой ввод', path: '/sto/bot/', roles: ['owner', 'admin'] },
];
const STO_ADMINS_DEFAULT = [];   // platform administrators: set via env STO_ADMINS (comma-separated logins)

const fs = require('fs'), path = require('path');
const DD = path.join(__dirname, 'design');
const ICONS = require('./design/icons');
const { icon } = ICONS;
// design system: tokens.css + components.css (sto/core/design/, described in README.md); also served as /sto/design/*
const readCss = () => ['tokens.css', 'components.css'].map(f => { try { return fs.readFileSync(path.join(DD, f), 'utf8'); } catch { return ''; } }).join('\n');
const CSS = readCss();
const dsVer = () => { try { return Math.round(Math.max(...['tokens.css', 'components.css', 'icons.js'].map(f => fs.statSync(path.join(DD, f)).mtimeMs)) / 1000).toString(36); } catch { return '1'; } };
const DS_HEAD = () => `<link rel=stylesheet href="/sto/design/tokens.css?v=${dsVer()}"><link rel=stylesheet href="/sto/design/components.css?v=${dsVer()}">`;
const THEME_JS = `<script>try{var t=localStorage.getItem('sto_theme');if(t)document.documentElement.setAttribute('data-theme',t)}catch(e){}</script>`;
const UI_JS = `<script>(function(){var d=document;window.stoToast=function(m,k){var w=d.querySelector('.toasts');if(!w){w=d.createElement('div');w.className='toasts';d.body.appendChild(w)}var t=d.createElement('div');t.className='toast '+(k||'');t.textContent=m;w.appendChild(t);setTimeout(function(){t.remove()},3600)};
d.addEventListener('click',function(e){var p=d.querySelector('.prof');if(p){var b=e.target.closest('.prof>button');if(b){p.classList.toggle('open');return}if(!e.target.closest('.pmenu'))p.classList.remove('open')}
var th=e.target.closest('[data-theme-toggle]');if(th){var n=d.documentElement.getAttribute('data-theme')==='dark'?'light':'dark';d.documentElement.setAttribute('data-theme',n);try{localStorage.setItem('sto_theme',n)}catch(x){}}
var mo=e.target.closest('[data-more]');if(mo){d.querySelector('.bsheet').classList.toggle('open')}else if(e.target.classList&&e.target.classList.contains('bsheet')){e.target.classList.remove('open')}});})();</script>`;
const initials = n => String(n || '?').replace(/\(.*?\)/g, '').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?';
const ROLE_RU = { owner: 'владелец', admin: 'админ ALPARTA', master: 'мастер', staff: 'сотрудник' };
const roleRu = sto => (sto.tpl && PROT.TPL[sto.tpl] && sto.role !== 'owner' ? PROT.TPL[sto.tpl].name.toLowerCase() : ROLE_RU[sto.role]) || '';
const WO_ST = { request: 'Заявка', accepted: 'Приёмка', diagnostics: 'Диагностика', approval: 'Согласование', in_work: 'В работе', ready: 'Готово', issued: 'Выдан', cancelled: 'Отменён' };
const fmtRub = n => Math.round(+n || 0).toLocaleString('ru-RU').replace(/\u00a0/g, ' ');

module.exports = {
  name: 'core',
  MODULES,
  // ctx is built once by the loader; host = what server.js provides
  buildCtx(host) {
    const { db, layout, esc, isAdmin, tgNotify, SECRET, BASE_URL, notFound } = host;
    const secure = String(BASE_URL || '').startsWith('https');
    const adminList = String(process.env.STO_ADMINS || STO_ADMINS_DEFAULT.join(',')).toLowerCase().split(/[\s,]+/).filter(Boolean);
    const state = { notifier: null, status: {} };
    const hmac = s => crypto.createHmac('sha256', SECRET).update('sto:' + s).digest('base64url');
    const sign = o => { const p = Buffer.from(JSON.stringify(o)).toString('base64url'); return p + '.' + hmac(p); };
    const verify = c => {
      if (!c || typeof c !== 'string') return null; const [p, s] = c.split('.'); if (!p || !s) return null;
      const g = hmac(p); if (s.length !== g.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(g))) return null;
      try { const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.exp > Date.now() ? o : null; } catch { return null; }
    };
    const stoAdminUser = req => { const u = req.realAdmin || req.user; return !!u && isAdmin(u) && adminList.includes(String(u.email).toLowerCase()); };
    const deny404 = (req, res) => res.status(404).send(notFound ? notFound(req.user) : 'Not found');
    const requireAdmin = (req, res, next) => stoAdminUser(req) ? next() : deny404(req, res);

    const getTenant = id => { const t = db.prepare('SELECT * FROM sto_core_tenants WHERE id=?').get(id); if (t) { try { t.mods = JSON.parse(t.modules || '{}'); } catch { t.mods = {}; } } return t; };
    const listStaff = tid => db.prepare("SELECT * FROM sto_core_staff WHERE tenant_id=? ORDER BY active DESC, CASE role WHEN 'owner' THEN 0 ELSE 1 END, id").all(tid);
    const findTenantByTelegram = tgId => {
      const id = String(tgId || '').replace(/\D/g, ''); if (!id) return null;
      const s = db.prepare('SELECT * FROM sto_core_staff WHERE tg_id=? AND active=1').get(id);
      if (s) { const t = getTenant(s.tenant_id); return t && t.active ? { tenant: t, staff: s, role: s.role } : null; }
      const t = db.prepare('SELECT id FROM sto_core_tenants WHERE owner_tg=? AND active=1').get(id);
      return t ? { tenant: getTenant(t.id), staff: null, role: 'owner' } : null;
    };

    // one-time staff login code/link (only a hash in the DB, lives 24 hours, single use)
    const hashCode = c => crypto.createHash('sha256').update('stoc:' + c).digest('hex');
    function issueLogin(tenantId, staffId, ttlMin = 1440) {
      const code = Array.from(crypto.randomBytes(8)).map(b => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('');
      db.prepare("DELETE FROM sto_core_logins WHERE created_at < datetime('now','-3 day')").run();
      db.prepare('INSERT INTO sto_core_logins (code_hash, tenant_id, staff_id, ttl_min) VALUES (?,?,?,?)').run(hashCode(code), tenantId, staffId, ttlMin);
      return { code, url: `${BASE_URL}/sto/login?c=${code}` };
    }
    const setSession = (res, o, days = 30) => res.cookie('sto_sess', sign({ ...o, iat: Date.now(), exp: Date.now() + days * 864e5 }), { httpOnly: true, sameSite: 'lax', secure, maxAge: days * 864e5, path: '/' });

    function resolve(req) {
      const c = verify(req.cookies && req.cookies.sto_sess); if (!c) return null;
      const t = getTenant(c.tid); if (!t || !t.active) return null;
      if (c.role === 'admin') return stoAdminUser(req) ? { tenantId: t.id, userId: 0, role: 'admin', tenant: t, name: 'Админ ALPARTA', perms: PROT.permSet('admin') } : null;
      const s = db.prepare('SELECT * FROM sto_core_staff WHERE id=? AND tenant_id=? AND active=1').get(c.sid, t.id);
      return s ? { tenantId: t.id, userId: s.id, role: s.role, tenant: t, staff: s, name: s.name, tpl: s.tpl || null, perms: PROT.permSet(s.role, s.perms) } : null;
    }
    const requireSto = (req, res, next) => {
      const r = resolve(req);
      if (r) { req.sto = r; return next(); }
      if (req.path.startsWith('/sto/api/') || (req.originalUrl || '').startsWith('/sto/api/')) return res.status(401).json({ ok: false, error: 'login' });
      res.redirect('/sto/login');
    };
    const requireOwner = (req, res, next) => requireSto(req, res, () => ['owner', 'admin'].includes(req.sto.role) ? next() : res.status(403).send('Только для владельца СТО'));

    const modOn = (t, id) => !!(t && t.mods && t.mods[id]) && !!(state.status[id] && state.status[id].ok);
    const modsFor = sto => MODULES.filter(m => m.roles.includes(sto.role));

    // cabinet menu: stock moved out of "parts" into separate sections, parts selection - a quick button, administration separate
    function navItems(sto) {
      const t = sto.tenant, role = sto.role, priv = role !== 'master', P = sto.perms || PROT.permSet(role), has = id => P.has(id);
      const byId = Object.fromEntries(MODULES.map(m => [m.id, { ...m, on: modOn(t, m.id) }]));
      const pOn = modOn(t, 'parts'), catOn = !!(state.status.cat && state.status.cat.ok);   // "Goods", "Works", "Articles" (sto/cat)
      const out = [{ id: 'home', icon: 'home', title: 'Главная', path: '/sto/app/', on: true }];
      if (has('pick')) out.push({ id: 'pick', icon: 'search', title: 'Подбор запчастей', path: '/sto/parts/pick', on: pOn, cls: 'hl', desc: 'Поиск по артикулу и VIN, цены поставщиков, мультикорзина, режим «показать клиенту»', also: ['pricing'] });
      if (has('crm')) out.push(byId.crm);
      if (has('wo')) out.push(byId.wo);
      if (!has('wo') && has('payroll')) out.push({ id: 'payroll', icon: 'wallet', title: 'Зарплата', path: '/sto/wo/#payroll', on: !!byId.wo.on, desc: 'Схемы оплаты, ведомости, выплаты механикам' });
      if (has('works')) out.push({ id: 'works', icon: 'wrench', title: 'Работы', path: '/sto/works', on: !!byId.wo.on && catOn, desc: 'Справочник работ: нормо-часы, цены, мастера и навыки' });
      let sepS = false; const S = o => { if (!sepS) { o.sep = 'Склад и закупки'; sepS = true; } out.push(o); };
      if (has('stock')) S({ id: 'stock', icon: 'box', title: 'Склад', path: '/sto/parts/', on: pOn, desc: 'Остатки, ячейки, инвентаризация, резервы под наряды', also: ['search', 'cells', 'inventory', 'partswo'] });
      if (has('stock')) S({ id: 'goods', icon: 'tag', title: 'Товары', path: '/sto/goods', on: pOn && catOn, desc: 'Номенклатура: карточки товаров, группы, цены, кроссы, импорт и экспорт' });
      if (has('income')) S({ id: 'income', icon: 'download', title: 'Приходы', path: '/sto/parts/income', on: pOn, desc: 'Оприходование товара по накладной' });
      if (has('orders')) S({ id: 'orders', icon: 'truck', title: 'Заказы поставщикам', path: '/sto/parts/orders', on: pOn, desc: 'Заявки и заказы поставщикам, приём на склад' });
      if (has('orders') && priv) S({ id: 'auto', icon: 'refresh', title: 'Автозаказ', path: '/sto/parts/auto', on: pOn, desc: 'Что заказать по минимальным остаткам' });
      let first = true; const E = o => { out.push(first ? { ...o, sep: 'Ещё' } : o); first = false; };
      if (has('crm')) E({ ...byId.book });
      if (has('acc')) E(byId.acc);
      if (has('articles') && priv) E({ id: 'articles', icon: 'receipt', title: 'Статьи', path: '/sto/acc/articles', on: !!byId.acc.on && catOn, desc: 'Статьи доходов и расходов, быстрый ввод, отчёт по статьям' });
      for (const id of ['team', 'assist', 'cams', 'bot']) if (has(id)) E(byId[id]);
      if (has('settings') && priv) out.push({ id: 'admin', icon: 'settings', title: 'Администрирование', path: '/sto/admin/', on: true, sep: 'Настройки', desc: 'Наценки, поставщики, сотрудники, ключи доступа, тариф', also: ['staff', 'markup', 'suppliers'] });
      return out;
    }
    // cabinet shell: ctx.shell(req, {title, body, active:'crm'|'home'|'staff'|'parts'...}) - shop design system: header, left menu with icons, bottom menu on phones
    function shell(req, { title, body, active, head }) {
      const sto = req.sto, t = sto.tenant;
      const items = navItems(sto), lkx = ctx.lock.info(req), NAVLK = { payroll: 'payroll', acc: 'acc', articles: 'articles', admin: 'settings' }, isLk = i => lkx.on && !lkx.unlocked && lkx.sections.has(NAVLK[i.id]);
      const isOn = i => active === i.id || (i.also || []).includes(active);
      const href = i => i.on ? i.path : '/sto/app/off?m=' + encodeURIComponent(i.id);
      const side = items.map(i => (i.sep ? `<div class=sep>${esc(i.sep)}</div>` : '') + `<a href="${href(i)}" class="${isOn(i) ? 'on' : ''}${i.on ? '' : ' off'}${i.cls ? ' ' + i.cls : ''}" ${i.on ? '' : 'title="Не подключено в тарифе"'}>${icon(i.icon)}<span>${esc(i.title)}</span>${i.on ? (isLk(i) ? icon('lock', 'sm') : '') : icon('lock', 'sm')}</a>`).join('');
      const BN = ['home', 'pick', 'crm', 'wo', 'stock'], bnl = { stock: 'Склад', pick: 'Подбор', crm: 'Запись', wo: 'Наряды', home: 'Главная' };
      const bn = BN.map(id => items.find(i => i.id === id)).filter(Boolean).map(i => `<a href="${href(i)}" class="${isOn(i) ? 'on' : ''}${i.on ? '' : ' off'}${i.id === 'pick' ? ' hl' : ''}">${icon(i.icon)}<span>${esc(bnl[i.id] || i.title)}</span></a>`).join('') + `<button type=button data-more>${icon('menu')}<span>Ещё</span></button>`;
      const sheet = items.map(i => (i.sep ? `<div class=sep>${esc(i.sep)}</div>` : '') + `<a href="${href(i)}">${icon(i.icon)}<span>${esc(i.title)}</span>${i.on ? (isLk(i) ? icon('lock', 'sm') : '') : icon('lock', 'sm')}</a>`).join('');
      const pk = items.find(i => i.id === 'pick'), pickBtn = pk && pk.on ? `<a class=pickbtn href="${pk.path}">${icon('search')}<span>Подбор запчастей</span></a>` : '';
      const search = pk && pk.on ? `<form class=tsearch action="${pk.path}" method=get role=search>${icon('search')}<input name=q placeholder="Артикул, VIN или название детали" autocomplete=off aria-label="Поиск запчастей"></form>` : '';
      const priv = ['owner', 'admin'].includes(sto.role);
      return `<!doctype html><html lang=ru><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name=robots content="noindex,nofollow"><meta name=theme-color content="#0a5bd8"><title>${esc(title)} — ALPARTA для СТО</title><link rel=icon href=/mark.png>${THEME_JS}${DS_HEAD()}${head || ''}</head><body>${ICONS.sprite()}
<header class=top><a class=logo href=/sto/app/><img class=m src=/mark.png alt=""><img class=w src=/word-sm.png alt=ALPARTA></a><div class=tn>${esc(t.name)}${ctx.betaBadge ? ctx.betaBadge() : ''}<small>${esc(t.city || '')}${t.is_demo ? ' · демо' : ''}</small></div><div class=sp></div>${search}${pickBtn}${ctx.lock.lockBtn(req)}<button type=button class=iconbtn data-theme-toggle title="Светлая / тёмная тема" aria-label="Тема">${icon('moon')}</button>
<div class=prof><button type=button aria-label="Профиль"><span class=ava>${esc(initials(sto.name))}</span><span class=pn>${esc(sto.name)}<small>${esc(roleRu(sto))}</small></span>${icon('chevd', 'sm')}</button><div class=pmenu>${priv ? `<a href=/sto/app/staff>${icon('users')}Сотрудники и права</a><a href=/sto/app/protect>${icon('shield')}Защищённые разделы</a>${sto.perms && sto.perms.has('settings') ? `<a href=/sto/admin/>${icon('settings')}Администрирование</a>` : ''}<hr>` : ''}${sto.role === 'admin' ? `<a href=/admin/sto>${icon('arrowl')}В админку ALPARTA</a>` : ''}<button type=button data-theme-toggle>${icon('sun')}Сменить тему</button><a href=/sto/logout>${icon('logout')}Выйти</a></div></div></header>
<div class=wrap><nav class=side aria-label="Разделы">${side}</nav><main class=main>${ctx.betaBanner ? ctx.betaBanner(req) : ''}${body}</main></div><nav class=bnav>${bn}</nav><div class=bsheet><div class=sh>${sheet}</div></div>${UI_JS}${ctx.lock.clientJs(req)}</body></html>`;
    }
    // access / "not connected" screen: a single design instead of bare 403/404 (ctx.gate(req,res,{title,text,icon,img,actions,status}))
    function gatePage({ title, text, img, actions, standalone, code }) {
      const body = `<div class=gate><div class=card>${img ? `<img src="/sto/design/img/${img}.webp" alt="">` : ''}<h1 style="font-size:22px">${esc(title)}</h1><p class=muted>${text}</p><div class=acts>${(actions || [{ href: '/sto/app/', t: 'На главную' }]).map((x, i) => `<a class="btn${i ? ' ghost' : ''}" href="${esc(x.href)}">${esc(x.t)}</a>`).join('')}</div></div></div>`;
      return `<!doctype html><html lang=ru><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><meta name=robots content="noindex,nofollow"><title>${esc(title)} — ALPARTA для СТО</title><link rel=icon href=/mark.png>${THEME_JS}${DS_HEAD()}</head><body>${ICONS.sprite()}<div style="padding:18px"><a class=logo href=/sto/app/ style="display:inline-flex;gap:8px;align-items:center"><img src=/mark.png height=30 alt=""><img src=/word-sm.png height=17 alt=ALPARTA></a></div>${body}</body></html>`;
    }
    const gate = (req, res, o) => res.status(o.status || 403).type('html').send(gatePage(o));

    // notification to the shop owner in Telegram (text only). The bot module may replace it via ctx.setNotifier.
    async function notify(tenantId, text) {
      try {
        const t = getTenant(tenantId); if (!t) return false;
        if (state.notifier) return await state.notifier(tenantId, String(text), t);
        if (t.is_demo || !t.owner_tg || !process.env.TG_BOT_TOKEN) { console.log('[sto-notify skipped]', tenantId, String(text).slice(0, 80)); return false; }
        const r = await fetch(`https://api.telegram.org/bot${process.env.TG_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: t.owner_tg, text: String(text).slice(0, 3900), disable_web_page_preview: true }) });
        return r.ok;
      } catch (e) { console.error('[sto-notify]', e.message); return false; }
    }

    const api = {
      getTenant, listStaff, findTenantByTelegram, issueLogin,
      createTenant(o) {
        const r = db.prepare('INSERT INTO sto_core_tenants (name, city, phone, owner_tg, plan, modules, is_demo) VALUES (?,?,?,?,?,?,?)')
          .run(o.name, o.city || '', o.phone || '', String(o.owner_tg || '').replace(/\D/g, '') || null, o.plan || 'trial', JSON.stringify(o.modules || { crm: 1, wo: 1, parts: 1, acc: 1, bot: 1, team: 1, assist: 1, book: 1 }), o.is_demo ? 1 : 0);
        return Number(r.lastInsertRowid);
      },
      addStaff(tid, o) {
        const r = db.prepare('INSERT INTO sto_core_staff (tenant_id, name, role, tg_id, phone, perms, tpl) VALUES (?,?,?,?,?,?,?)').run(tid, o.name, o.role === 'owner' ? 'owner' : o.role === 'staff' ? 'staff' : 'master', String(o.tg_id || '').replace(/\D/g, '') || null, o.phone || '', o.perms ? JSON.stringify(o.perms) : null, o.tpl || null);
        return Number(r.lastInsertRowid);
      },
    };
    // sync of core staff with CRM masters (sto_crm_masters.user_id = sto_core_staff.id)
    api.syncCrm = function (tid) {
      try {
        if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='sto_crm_masters'").get()) return 0;
        const staff = tid ? db.prepare('SELECT * FROM sto_core_staff WHERE tenant_id=?').all(tid) : db.prepare('SELECT * FROM sto_core_staff').all(); let n = 0;
        for (const st of staff) {
          const cur = db.prepare('SELECT * FROM sto_crm_masters WHERE tenant_id=? AND user_id=?').get(st.tenant_id, st.id);
          if (!st.active) { if (cur && cur.active) { db.prepare('UPDATE sto_crm_masters SET active=0 WHERE id=?').run(cur.id); n++; } continue; }
          if (st.role !== 'master') continue;
          if (cur) { if (!cur.active) { db.prepare('UPDATE sto_crm_masters SET active=1 WHERE id=?').run(cur.id); n++; } continue; }
          const same = db.prepare('SELECT id FROM sto_crm_masters WHERE tenant_id=? AND lower(name)=lower(?) AND (user_id IS NULL OR user_id=0)').get(st.tenant_id, st.name);
          if (same) db.prepare('UPDATE sto_crm_masters SET user_id=?, active=1 WHERE id=?').run(st.id, same.id);
          else db.prepare('INSERT INTO sto_crm_masters(tenant_id,name,phone,user_id) VALUES(?,?,?,?)').run(st.tenant_id, st.name, st.phone || '', st.id);
          n++;
        }
        return n;
      } catch (e) { console.error('[sto] syncCrm', e.message); return 0; }
    };
    const _addStaff = api.addStaff; api.addStaff = (tid, o) => { const id = _addStaff(tid, o); api.syncCrm(tid); return id; };
    // Telegram bot binding code: 6 digits, 30 minutes, single use
    const hb = c => crypto.createHash('sha256').update('stob:' + c).digest('hex');
    api.issueBotCode = (tenantId, staffId) => {
      db.prepare("DELETE FROM sto_core_botcodes WHERE created_at < datetime('now','-1 day')").run();
      for (let i = 0; i < 20; i++) { const code = String(crypto.randomInt(100000, 1000000)); try { db.prepare('INSERT INTO sto_core_botcodes (code_hash, tenant_id, staff_id) VALUES (?,?,?)').run(hb(code), tenantId, staffId); return code; } catch { } }
      throw new Error('не удалось выдать код');
    };
    api.redeemBotCode = (code, tgId, o) => {
      const r = db.prepare('SELECT * FROM sto_core_botcodes WHERE code_hash=? AND used=0').get(hb(String(code).trim()));
      if (!r || Date.now() - new Date(r.created_at.replace(' ', 'T') + 'Z').getTime() > 30 * 60e3) return null;
      const s = db.prepare('SELECT * FROM sto_core_staff WHERE id=? AND tenant_id=? AND active=1').get(r.staff_id, r.tenant_id), t = getTenant(r.tenant_id); if (!s || !t || !t.active) return null;
      if (!db.prepare('UPDATE sto_core_botcodes SET used=1 WHERE code_hash=? AND used=0').run(r.code_hash).changes) return null;
      const id = String(tgId || '').replace(/\D/g, ''); if (!id) return null;
      db.prepare('UPDATE sto_core_staff SET tg_id=? WHERE id=?').run(id, s.id);
      if (s.role === 'owner' && !t.owner_tg) db.prepare('UPDATE sto_core_tenants SET owner_tg=? WHERE id=?').run(id, t.id);
      let postId = null; try { const m = db.prepare('SELECT * FROM sto_crm_masters WHERE tenant_id=? AND user_id=?').get(t.id, s.id); if (m) postId = (db.prepare('SELECT id FROM sto_crm_posts WHERE tenant_id=? ORDER BY id LIMIT 1').get(t.id) || {}).id || null; } catch { }
      return { tenantId: t.id, userId: s.id, role: s.role, name: s.name, postId };
    };
    module.exports.api = api;
    const ctx = { PROT, gate, gatePage, icon, ICONS, fmtRub, DS_HEAD, THEME_JS, UI_JS, resolve, navItems, getTenant, db, requireAdmin, requireSto, requireOwner, notify, base: '/sto', shell, esc, layout, stoAdminUser, setNotifier: fn => { state.notifier = fn; }, core: api, MODULES, modOn, state, setSession, sign, verify, secure, BASE_URL, tgNotify, deny404 };
    ctx.lock = PROT.make(ctx, { db, esc, icon, resolve, shell: (...a) => shell(...a) });
    ctx.can = (req, id) => ctx.lock.can(req, id);
    return ctx;
  },

  mount(app, ctx) {
    app.use('/sto', ctx.lock.middleware);   // permissions and lock - before all modules
    const { db, esc, layout, requireAdmin, requireSto, requireOwner, shell, core: api, MODULES: MODS, state, setSession, deny404, BASE_URL } = ctx;
    const html = (res, s) => res.type('html').send(s);
    // ---- schema ----
    db.exec(`CREATE TABLE IF NOT EXISTS sto_core_tenants (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, city TEXT, phone TEXT, owner_tg TEXT, plan TEXT DEFAULT 'trial', modules TEXT DEFAULT '{}', is_demo INTEGER DEFAULT 0, active INTEGER DEFAULT 1, note TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS sto_core_staff (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, name TEXT NOT NULL, role TEXT DEFAULT 'master', tg_id TEXT, phone TEXT, active INTEGER DEFAULT 1, last_login TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS sto_core_staff_t ON sto_core_staff(tenant_id);CREATE INDEX IF NOT EXISTS sto_core_staff_tg ON sto_core_staff(tg_id);
CREATE TABLE IF NOT EXISTS sto_core_botcodes (code_hash TEXT PRIMARY KEY, tenant_id INTEGER, staff_id INTEGER, used INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS sto_core_logins (code_hash TEXT PRIMARY KEY, tenant_id INTEGER, staff_id INTEGER, ttl_min INTEGER DEFAULT 1440, used INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')));`);
    for (const c of ["perms TEXT", "tpl TEXT"]) { try { db.exec("ALTER TABLE sto_core_staff ADD COLUMN " + c); } catch { } }
    // demo cabinet (fictional data)
    if (!db.prepare('SELECT 1 FROM sto_core_tenants WHERE is_demo=1').get()) {
      const tid = api.createTenant({ name: 'СТО Демо', city: 'Город (демо)', phone: '+7 978 000-00-00 (демо)', plan: 'demo', is_demo: 1 });
      api.addStaff(tid, { name: 'Владелец (демо)', role: 'owner', phone: '+7 978 000-00-01' });
      api.addStaff(tid, { name: 'Мастер Сергей (демо)', role: 'master' });
      api.addStaff(tid, { name: 'Мастер Андрей (демо)', role: 'master' });
    }

    PROT.mount(app, ctx, ctx.lock);
    try { const dt = db.prepare('SELECT id FROM sto_core_tenants WHERE is_demo=1 ORDER BY id').get(); if (dt && !ctx.lock.cfgOf(dt.id)) { db.prepare('INSERT INTO sto_core_protect(tenant_id,pin_hash,enabled,sections,ttl_min,pin_ver,updated_by) VALUES(?,?,1,?,15,1,?)').run(dt.id, PROT.hashPin('1234'), JSON.stringify(PROT.LOCKABLE), 'демо'); } } catch (e) { console.error('[sto] demo protect', e.message); }
    // ---- audit: a module disabled in the plan/cabinet flag is closed not only in the menu but also for API/pages (previously a disabled module kept working via a direct link) ----
    const GATE = [[/^\/sto\/(?:api\/)?crm(?:\/|$)/, 'crm'], [/^\/sto\/api\/wo\//, 'wo'], [/^\/sto\/wo\/?$/, 'wo'], [/^\/sto\/(?:api\/)?parts(?:\/|$)/, 'parts'], [/^\/sto\/(?:api\/)?acc(?:\/|$)/, 'acc'],
      [/^\/sto\/(?:api\/)?book(?:\/|$)/, 'book'], [/^\/sto\/api\/assist-cab(?:\/|$)/, 'assist'], [/^\/sto\/assist\/?$/, 'assist'], [/^\/sto\/api\/team(?:\/|$)/, 'team'],
      [/^\/sto\/api\/cams(?:\/|$)/, 'cams'], [/^\/sto\/cams\/?$/, 'cams'], [/^\/sto\/cams\/(?:snap|preview)\//, 'cams'], [/^\/sto\/(?:api\/)?(?:zapis|kn)\//, 'book'], [/^\/sto\/bot\/?$/, 'bot']];
    app.use('/sto', (req, res, next) => {
      try {
        const pth = String(req.originalUrl || '').split('?')[0]; let mod = null; for (const [re, id] of GATE) if (re.test(pth)) { mod = id; break; } if (!mod) return next();
        let t = null; const ms = /^\/sto\/(?:api\/)?(?:zapis|kn)\/([^\/]+)/.exec(pth);
        if (ms) { const r = db.prepare("SELECT tenant_id FROM sto_book_settings WHERE key='slug' AND value=?").get(String(ms[1]).toLowerCase()); t = r && api.getTenant(r.tenant_id); }
        else { const r = ctx.resolve(req); if (!r || r.role === 'admin') return next(); t = r.tenant; }
        if (!t || (t.mods && t.mods[mod])) return next();
        if (pth.startsWith('/sto/api/')) return res.status(403).json({ ok: false, code: 'module_off', error: 'Модуль не подключён в тарифе этого кабинета' });
        return ms ? res.status(404).type('html').send(gatePage({ title: 'Страница недоступна', text: 'Эта страница сейчас закрыта. Если вы клиент — позвоните в сервис, который дал вам ссылку.', img: 'empty-search', actions: [] })) : res.redirect('/sto/app/off?m=' + mod);
      } catch (e) { next(); }
    });
    // ---- staff login ----
    const tries = new Map();
    const tooMany = ip => { const now = Date.now(), a = (tries.get(ip) || []).filter(t => now - t < 600e3); a.push(now); tries.set(ip, a); return a.length > 12; };
    app.get(['/sto/design/tokens.css', '/sto/design/components.css', '/sto/design/icons.svg', '/sto/design/img/:f'], (req, res, next) => {
      const f = req.path.replace('/sto/design/', ''); if (/\.\./.test(f)) return next();
      if (f === 'icons.svg') return res.type('image/svg+xml').set('Cache-Control', 'public,max-age=3600').send(ICONS.sprite().replace('style="display:none" ', ''));
      res.set('Cache-Control', 'public,max-age=86400'); res.sendFile(path.join(DD, f), e => { if (e && !res.headersSent) res.status(404).end(); });
    });
    const loginPage = (err) => `<!doctype html><html lang=ru><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><meta name=robots content="noindex"><meta name=theme-color content="#0a5bd8"><title>Вход — ALPARTA для СТО</title><link rel=icon href=/mark.png>${THEME_JS}${DS_HEAD()}</head><body>${ICONS.sprite()}<div class=auth><div class=aside><div class=bgim style="background-image:url(/sto/design/img/login.webp)"></div><div style="display:flex;align-items:center;gap:8px"><img src=/mark.png height=34 alt="" style="filter:brightness(1.8)"><img src=/word-sm.png height=18 alt=ALPARTA style="filter:brightness(5)"></div><div><h2>Кабинет СТО: запись, наряды, склад и деньги в одном месте</h2><p>Подбор запчастей по артикулу и VIN, наряды с согласованием клиента, приложение для мастеров и ИИ-ассистент для заявок.</p></div></div>
<div class=box><div class=form><div class=logo><img class=m src=/mark.png alt=""><img class=w src=/word-sm.png alt=ALPARTA></div><h1>Вход в кабинет СТО</h1><p class=muted style="margin:0 0 14px">Введите код входа или откройте ссылку, которую вам прислал владелец СТО или бот.</p>${err ? `<div class=err>${esc(err)}</div>` : ''}<form method=get action=/sto/login><label for=c>Код входа</label><input id=c class=code name=c autocomplete=one-time-code autocapitalize=characters placeholder="K7M2XQ9P" required><p style="margin:16px 0 0"><button class="btn lg block">Войти ${icon('arrowr')}</button></p></form><p class=hint style="margin-top:16px;display:flex;gap:8px">${icon('shield', 'sm')}<span>Код одноразовый и действует 24 часа. Новый код выдаёт владелец СТО или бот.</span></p></div></div></div></body></html>`;
    app.get('/sto/login', (req, res) => {
      const c = String(req.query.c || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!c) return html(res, loginPage());
      if (/bot|crawler|spider|preview|facebookexternalhit|slackbot|telegram/i.test(req.get('user-agent') || '')) return res.status(200).send('ok');
      if (tooMany(String(req.headers['x-real-ip'] || req.ip))) return res.status(429).send(loginPage('Слишком много попыток, подождите 10 минут.'));
      const r = db.prepare('SELECT * FROM sto_core_logins WHERE code_hash=?').get(crypto.createHash('sha256').update('stoc:' + c).digest('hex'));
      const fresh = r && !r.used && Date.now() - new Date(r.created_at.replace(' ', 'T') + 'Z').getTime() < r.ttl_min * 60e3;
      if (!fresh) return res.status(400).send(loginPage('Код недействителен или уже использован.'));
      const t = api.getTenant(r.tenant_id), s = db.prepare('SELECT * FROM sto_core_staff WHERE id=? AND active=1').get(r.staff_id);
      if (!t || !t.active || !s) return res.status(400).send(loginPage('Кабинет отключён. Напишите владельцу СТО.'));
      if (!db.prepare('UPDATE sto_core_logins SET used=1 WHERE code_hash=? AND used=0').run(r.code_hash).changes) return res.status(400).send(loginPage('Код уже использован.'));
      db.prepare("UPDATE sto_core_staff SET last_login=datetime('now') WHERE id=?").run(s.id);
      setSession(res, { tid: t.id, sid: s.id, role: s.role }); res.redirect('/sto/app/');
    });
    app.get('/sto/logout', (req, res) => { res.clearCookie('sto_sess', { path: '/' }); res.redirect('/sto/login'); });

    // ---- shop cabinet ----
    const sq = (sql, ...a) => { try { return db.prepare(sql).all(...a); } catch { return []; } };
    const sq1 = (sql, ...a) => { try { return db.prepare(sql).get(...a) || {}; } catch { return {}; } };
    const msk = (off = 0) => new Date(Date.now() + 3 * 3600e3 + off * 864e5).toISOString().slice(0, 10);
    const dayRu = d => ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'][new Date(d + 'T12:00:00Z').getUTCDay()];
    function dashData(req, noMoney) {
      const t = req.sto.tenantId, role = req.sto.role, priv = role !== 'master', today = msk(), D = {};
      const cnt = sq("SELECT status, count(*) n FROM sto_wo_orders WHERE tenant_id=? AND status NOT IN ('issued','cancelled') GROUP BY status", t);
      D.woActive = cnt.reduce((a, r) => a + r.n, 0); D.woByStatus = Object.fromEntries(cnt.map(r => [r.status, r.n]));
      D.woToday = sq1("SELECT count(*) n FROM sto_wo_orders WHERE tenant_id=? AND date(opened_at)=?", t, today).n || 0;
      D.woReady = D.woByStatus.ready || 0;
      D.woList = sq("SELECT id,number,status,client_name,make,model,plate,total FROM sto_wo_orders WHERE tenant_id=? AND status NOT IN ('issued','cancelled') ORDER BY CASE status WHEN 'ready' THEN 0 WHEN 'in_work' THEN 1 WHEN 'approval' THEN 2 ELSE 3 END, id DESC LIMIT 6", t);
      const st = sq("SELECT key,value FROM sto_crm_settings WHERE tenant_id=?", t).reduce((o, r) => (o[r.key] = r.value, o), {}), tm = v => { const m = /^(\d+):(\d+)/.exec(v || ''); return m ? +m[1] * 60 + +m[2] : null; };
      const span = Math.max(60, (tm(st.work_end) ?? 1200) - (tm(st.work_start) ?? 480));
      D.posts = sq("SELECT p.id, p.name, coalesce((SELECT sum(duration_min) FROM sto_crm_bookings b WHERE b.tenant_id=p.tenant_id AND b.post_id=p.id AND b.date=? AND b.status NOT IN ('cancelled','noshow')),0) m, (SELECT count(*) FROM sto_crm_bookings b WHERE b.tenant_id=p.tenant_id AND b.post_id=p.id AND b.date=? AND b.status NOT IN ('cancelled','noshow')) n FROM sto_crm_posts p WHERE p.tenant_id=? AND p.active=1 ORDER BY p.sort,p.id", today, today, t).map(r => ({ name: r.name, n: r.n, pct: Math.min(100, Math.round(r.m / span * 100)) }));
      D.load = D.posts.length ? Math.round(D.posts.reduce((a, p) => a + p.pct, 0) / D.posts.length) : 0;
      D.bookings = sq1("SELECT count(*) n FROM sto_crm_bookings WHERE tenant_id=? AND date=? AND status NOT IN ('cancelled','noshow')", t, today).n || 0;
      if (priv && !noMoney) {
        const days = [6, 5, 4, 3, 2, 1, 0].map(i => msk(-i)), by = Object.fromEntries(sq("SELECT date d, sum(amount) s FROM sto_wo_payments WHERE tenant_id=? AND date>=? GROUP BY date", t, days[0]).map(r => [r.d, r.s]));
        D.week = days.map(d => ({ d, s: Math.round(by[d] || 0) })); D.money = D.week[6].s; D.moneyWeek = D.week.reduce((a, x) => a + x.s, 0);
      }
      D.leadsNew = sq1("SELECT count(*) n FROM sto_ast_leads WHERE tenant_id=? AND status='new'", t).n || 0;
      D.leads = sq("SELECT id,name,car,problem,source FROM sto_ast_leads WHERE tenant_id=? AND status='new' ORDER BY id DESC LIMIT 4", t);
      try { const p = ctx.api && ctx.api.parts; D.low = p && p.lowStock ? p.lowStock(t) || [] : []; } catch { D.low = []; }
      return D;
    }
    const emptyBox = (img, h, p, a) => `<div class=empty><img src="/sto/design/img/${img}.webp" alt="" loading=lazy><h3>${h}</h3><p>${p}</p>${a || ''}</div>`;
    app.get('/sto/app/', requireSto, (req, res) => {
      const t = req.sto.tenant, role = req.sto.role, priv = role !== 'master', has = id => req.sto.perms.has(id), lkr = ctx.lock.isLocked(req, 'reports'), D = dashData(req, !has('reports') || lkr), on = id => ctx.modOn(t, id);
      const hh = +new Date(Date.now() + 3 * 3600e3).toISOString().slice(11, 13), hello = hh < 5 ? 'Доброй ночи' : hh < 12 ? 'Доброе утро' : hh < 18 ? 'Добрый день' : 'Добрый вечер';
      const firstName = String(req.sto.name || '').replace(/\(.*?\)/g, '').trim().split(/\s+/)[0] || '';
      const dateRu = new Date(Date.now() + 3 * 3600e3).toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
      const kpi = (href, ic, cls, label, val, unit, sub) => `<a class=kpi href="${href}"><div class=kh><span class="ico-box ${cls}">${icon(ic)}</span>${label}</div><div class=kv>${val}${unit ? `<small>${unit}</small>` : ''}</div><div class=ks>${sub}</div></a>`;
      const kpis = [
        has('wo') && on('wo') && kpi('/sto/wo/', 'clipboard', '', 'Наряды в работе', D.woActive, '', `сегодня открыто ${D.woToday} · к выдаче ${D.woReady}`),
        has('crm') && on('crm') && kpi('/sto/crm/', 'gauge', 'cyan', 'Загрузка постов', D.load, '%', `записей на сегодня: ${D.bookings}`),
        priv && has('reports') && on('wo') && (lkr ? `<a class="kpi locked" href=# data-unlock title="Открыть ПИН-кодом"><div class=kh><span class="ico-box accent">${icon('lock')}</span>Деньги за день</div><div class=kv>${icon('lock')}<small>скрыто</small></div><div class=ks>за 7 дней — скрыто. Нажмите, чтобы ввести ПИН</div></a>` : kpi('/sto/acc/', 'wallet', 'ok', 'Деньги за день', fmtRub(D.money), '₽', `за 7 дней: ${fmtRub(D.moneyWeek)} ₽`)),
        priv && has('assist') && on('assist') && kpi('/sto/assist/', 'chat', 'violet', 'Новые заявки', D.leadsNew, '', D.leadsNew ? 'ждут ответа' : 'все разобраны'),
        (has('orders') || has('stock')) && on('parts') && kpi(has('orders') ? '/sto/parts/auto' : '/sto/parts/', 'truck', 'accent', 'Детали к заказу', D.low.length, '', D.low.length ? 'ниже минимального остатка' : 'остатков хватает'),
      ].filter(Boolean).join('');
      const max = D.week ? Math.max(1, ...D.week.map(x => x.s)) : 1;
      const chart = D.week ? (D.moneyWeek ? `<div class=bars>${D.week.map((x, i) => `<div class="bc${i === 6 ? ' today' : ''}"><span class=bv>${x.s ? Math.round(x.s / 1000) + 'к' : ''}</span><div class=bar style="height:${Math.max(2, Math.round(x.s / max * 100))}%"></div><span class=bl>${dayRu(x.d)}</span></div>`).join('')}</div>` : emptyBox('empty-orders', 'Платежей пока нет', 'Когда клиент оплатит наряд, выручка появится на графике.')) : '';
      const loadBox = D.posts.length ? `<div class=load>${D.posts.map(p => `<div class=lr><span>${esc(p.name)}</span><div class=lt><i class="${p.pct > 85 ? 'hi' : ''}" style="width:${p.pct}%"></i></div><b class=num>${p.pct}%</b></div>`).join('')}</div>` : emptyBox('empty-book', 'Постов пока нет', 'Добавьте посты и услуги в разделе «Запись».', on('crm') ? '<a class="btn sm" href=/sto/crm/>Настроить запись</a>' : '');
      const woBox = D.woList.length ? D.woList.map(o => `<a class=list-li href="/sto/wo/#o${o.id}"><span class="ico-box ${o.status === 'ready' ? 'ok' : ''}" style="width:38px;height:38px">${icon('car')}</span><div class=grow><b>${esc(o.number)} · ${esc((o.make + ' ' + o.model).trim() || o.plate || 'автомобиль')}</b><span>${esc(o.client_name || '—')}${o.plate ? ' · ' + esc(o.plate) : ''}</span></div><span class="bd st-${o.status}">${WO_ST[o.status] || o.status}</span></a>`).join('') : emptyBox('empty-orders', 'Открытых нарядов нет', 'Новые наряды создаются из записи, заявки или вручную.', on('wo') ? '<a class="btn sm" href=/sto/wo/>Создать наряд</a>' : '');
      const leadBox = D.leads.length ? D.leads.map(l => `<a class=list-li href="/sto/assist/"><span class="ico-box violet" style="width:38px;height:38px">${icon('chat')}</span><div class=grow><b>${esc(l.name || 'Клиент')}${l.car ? ' · ' + esc(l.car) : ''}</b><span>${esc(String(l.problem || '').slice(0, 70) || l.source)}</span></div>${icon('chevr', 'sm')}</a>`).join('') : emptyBox('empty-requests', 'Новых заявок нет', 'Заявки с сайта, из Telegram и MAX появятся здесь.');
      const lowBox = D.low.length ? D.low.slice(0, 5).map(x => `<a class=list-li href="/sto/parts/auto"><span class="ico-box accent" style="width:38px;height:38px">${icon('box')}</span><div class=grow><b>${esc(x.name)}</b><span>${esc(x.brand || '')} ${esc(x.article || '')}</span></div><span class="bd st-toorder">${+x.qty}/${+x.min} шт</span></a>`).join('') : emptyBox('empty-stock', 'Всё в наличии', 'Позиции ниже минимального остатка появятся здесь.');
      const staff = api.listStaff(t.id).filter(s => s.active), canStock = has('stock') || has('orders');
      const lowCard = `<div class=card><h2>Детали к заказу</h2>${lowBox}</div>`;
      const moneyCard = has('reports') ? (lkr ? `<div class=card><h2>Деньги за 7 дней</h2><div class="empty lockbox"><span class="ico-box accent">${icon('lock')}</span><h3>Деньги скрыты</h3><p>Выручка за день и за 7 дней открывается ПИН-кодом владельца.</p><a class="btn sm" href=# data-unlock>${icon('lock')}Ввести ПИН</a></div></div>` : `<div class=card><h2>Деньги за 7 дней</h2>${chart}</div>`) : (canStock ? lowCard : '');
      const leadCard = has('assist') ? `<div class=card><h2>Новые заявки</h2>${leadBox}</div>` : '';
      html(res, shell(req, {
        title: 'Главная', active: 'home', body: `<section class=dash-hero><div class=tx><h1>${hello}${firstName ? ', ' + esc(firstName) : ''}</h1><p>${esc(t.name)} · ${esc(dateRu)}${t.is_demo ? ' · демо-кабинет с вымышленными данными' : ''}</p><div class=acts>${has('wo') && on('wo') ? `<a class="btn warm" href=/sto/wo/>${icon('plus')}Новый наряд</a>` : ''}${has('crm') && on('crm') ? `<a class="btn ghost" href=/sto/crm/>${icon('calendar')}Запись</a>` : ''}${has('pick') && on('parts') ? `<a class="btn ghost" href=/sto/parts/pick>${icon('search')}Подбор запчастей</a>` : ''}</div></div><div class=im style="background-image:url(/sto/design/img/dash.webp)"></div></section>
<div class=kpis>${kpis}</div>
${has('wo') || has('crm') ? `<div class=dgrid>${has('wo') ? `<div class=card><h2>Наряды сегодня</h2>${woBox}</div>` : ''}${has('crm') ? `<div class=card><h2>Загрузка постов</h2>${loadBox}</div>` : ''}</div>` : ''}
${moneyCard || leadCard ? `<div class=dgrid>${moneyCard || (canStock ? lowCard : '')}${leadCard}</div>` : ''}
${['owner', 'admin'].includes(role) ? `<div class=dgrid>${has('reports') && canStock ? lowCard : ''}<div class=card><h2>Команда</h2>${staff.map(s => `<div class=list-li><span class=ava>${esc(initials(s.name))}</span><div class=grow><b>${esc(s.name)}</b><span>${s.role === 'owner' ? 'владелец' : ((PROT.TPL[s.tpl] && PROT.TPL[s.tpl].name.toLowerCase()) || (s.role === 'staff' ? 'сотрудник' : 'мастер'))}</span></div><span class="bd ${s.tg_id ? 'ok' : 'neutral'}">${s.tg_id ? 'Telegram' : 'без Telegram'}</span></div>`).join('')}<p style="margin:12px 0 0"><a class="btn ghost sm" href=/sto/app/staff>${icon('users')}Управлять сотрудниками</a></p></div></div>` : ''}`,
      }));
    });
    // module not connected in the cabinet plan
    app.get('/sto/app/off', requireSto, (req, res) => {
      const m = MODS.find(x => x.id === String(req.query.m || '')) || { title: 'Раздел' };
      const priv = req.sto.role !== 'master';
      html(res, shell(req, { title: m.title, active: 'home', body: `<div class=gate><div class=card><img src="/sto/design/img/onboarding.webp" alt=""><h1 style="font-size:22px">«${esc(m.title)}» не подключено в тарифе</h1><p class=muted>${esc(m.desc || '')}</p><p class=muted>${priv ? 'Раздел можно подключить: изменить тариф и набор модулей поможет менеджер ALPARTA.' : 'Раздел не подключён в тарифе вашего СТО. Спросите у владельца.'}</p><div class=acts>${priv ? '<a class=btn href="/sto/admin/#tariff">Тариф и модули</a>' : ''}<a class="btn ghost" href=/sto/app/>На главную</a></div></div></div>` }));
    });
    const staffPage = (req, flash) => {
      const t = req.sto.tenant, staff = api.listStaff(t.id);
      return shell(req, {
        title: 'Сотрудники', active: 'staff', body: `<div class=pagehead><div><h1>Сотрудники</h1><p class=muted>Вход без пароля: выдайте человеку одноразовую ссылку или код (24 часа). Что видит каждый сотрудник, настраивается кнопкой «Права»; владелец видит всё.</p></div><a class="btn ghost" href=/sto/app/protect>${icon('shield')}Защищённые разделы</a></div>${flash || ''}
<div class=card><div class=tw><table><tr><th>Имя</th><th>Роль</th><th>Telegram ID</th><th>Телефон</th><th></th></tr>${staff.map(s => `<tr style="${s.active ? '' : 'opacity:.5'}"><td><b>${esc(s.name)}</b></td><td><span class="bd ${s.role === 'owner' ? 'violet' : s.role === 'staff' ? 'cyan' : 'info'}">${esc(s.role === 'owner' ? 'Владелец' : (PROT.TPL[s.tpl] && PROT.TPL[s.tpl].name) || (s.role === 'staff' ? 'Сотрудник' : 'Мастер'))}</span>${s.role !== 'owner' ? `<div class=muted style="font-size:12px;margin-top:4px">${PROT.permSet(s.role, s.perms).size} из ${PROT.ALL.length} разделов</div>` : '<div class=muted style="font-size:12px;margin-top:4px">все разделы</div>'}</td><td>${esc(s.tg_id || '')}</td><td>${esc(s.phone || '')}</td><td>${s.active ? `${s.role !== 'owner' ? `<a class="btn sm" href=/sto/app/staff/${s.id}/perms>${icon('users')}Права</a> ` : ''}<form method=post action=/sto/bot/code style=display:inline><input type=hidden name=staff value=${s.id}><button class="btn sm ghost">Код для бота</button></form> <form method=post action=/sto/app/staff/${s.id}/link style=display:inline><button class="btn sm ghost">Ссылка для входа</button></form> <form method=post action=/sto/app/staff/${s.id}/off style=display:inline onsubmit="return confirm('Отключить сотрудника?')"><button class="btn sm ghost">Отключить</button></form>` : '<span class="bd neutral">отключён</span>'}</td></tr>`).join('')}</table></div></div>
<div class=card style="margin-top:16px"><h2>Добавить сотрудника</h2><form method=post action=/sto/app/staff><div class=row><div><label>Имя</label><input name=name required maxlength=80></div><div><label>Роль (шаблон прав)</label><select name=tpl>${Object.entries(PROT.TPL).map(([k, v]) => `<option value=${k}>${esc(v.name)}</option>`).join('')}</select></div><div><label>Telegram ID (необязательно)</label><input name=tg_id inputmode=numeric maxlength=20></div><div><label>Телефон</label><input name=phone maxlength=30></div></div><p style="margin:14px 0 0"><button class=btn>Добавить</button></p></form></div>`,
      });
    };
    const flashLink = (l, who) => `<div class=ok>Ссылка для входа (${esc(who)}, одноразовая, 24 часа):<br><b><a href="${esc(l.url)}">${esc(l.url)}</a></b><br>Код: <b>${esc(l.code)}</b> — введите на странице ${esc(BASE_URL)}/sto/login<br><span style="font-size:13px">Передайте только этому сотруднику.</span></div>`;
    app.get('/sto/admin/', requireOwner, (req, res) => {
      const t = req.sto.tenant, pOn = ctx.modOn(t, 'parts');
      const cards = [
        pOn && ['tag', 'Наценки и настройки', 'Наценка СТО по диапазонам, округление, предпочтение при автозаказе', '/sto/parts/markup'],
        pOn && ['factory', 'Поставщики', 'ABCP-подключения, прайс-листы, поставщики «по звонку»', '/sto/parts/suppliers'],
        ['users', 'Сотрудники', 'Мастера и владельцы, одноразовые ссылки для входа', '/sto/app/staff'],
        ctx.modOn(t, 'bot') && ['key', 'Ключи доступа и бот', 'Код привязки Telegram-бота, вход сотрудников', '/sto/bot/'],
      ].filter(Boolean).map(([ic, n, d, h]) => `<a class="card mod" href="${h}"><span class=ico-box>${icon(ic)}</span><b>${esc(n)}</b><p>${esc(d)}</p></a>`).join('');
      let mods = []; try { mods = MODS.filter(m => t.mods && t.mods[m.id]).map(m => m.title); } catch { }
      html(res, shell(req, { title: 'Администрирование', active: 'admin', body: `<div class=pagehead><div><h1>Администрирование</h1><p>Настройки кабинета отдельно от ежедневной работы.</p></div></div><div class=grid>${cards}</div>
<h2 id=tariff style="margin-top:26px">Тариф</h2><div class=card><p style="margin:0">Тариф: <span class="bd ok">${esc(t.plan || '—')}</span>${t.is_demo ? ' · демо-кабинет' : ''}</p><p class=muted style="margin:8px 0 0">Подключённые модули: ${esc(mods.join(', ') || '—')}. Изменить тариф и набор модулей можно через менеджера ALPARTA.</p></div>` }));
    });
    app.get('/sto/app/staff', requireOwner, (req, res) => html(res, staffPage(req)));
    app.post('/sto/app/staff', requireOwner, (req, res) => {
      const name = String(req.body.name || '').trim().slice(0, 80); if (!name) return html(res, staffPage(req, '<div class=err>Укажите имя</div>'));
      const tk = PROT.TPL[req.body.tpl] ? req.body.tpl : 'master', tp = PROT.TPL[tk];
      const id = api.addStaff(req.sto.tenantId, { name, role: tp.role, perms: tp.role === 'owner' ? null : tp.perms, tpl: tk, tg_id: req.body.tg_id, phone: String(req.body.phone || '').slice(0, 30) });
      html(res, staffPage(req, flashLink(api.issueLogin(req.sto.tenantId, id), name)));
    });
    app.post('/sto/app/staff/:id/link', requireOwner, (req, res) => {
      const s = db.prepare('SELECT * FROM sto_core_staff WHERE id=? AND tenant_id=? AND active=1').get(+req.params.id, req.sto.tenantId); if (!s) return res.redirect('/sto/app/staff');
      html(res, staffPage(req, flashLink(api.issueLogin(s.tenant_id, s.id), s.name)));
    });
    app.post('/sto/app/staff/:id/off', requireOwner, (req, res) => {
      db.prepare('UPDATE sto_core_staff SET active=0 WHERE id=? AND tenant_id=? AND NOT (role=\'owner\' AND (SELECT count(*) FROM sto_core_staff WHERE tenant_id=? AND role=\'owner\' AND active=1)<2)').run(+req.params.id, req.sto.tenantId, req.sto.tenantId);
      api.syncCrm(req.sto.tenantId); res.redirect('/sto/app/staff');
    });
    // "Bot" section: Telegram binding by a one-time code (if the bot module does not provide its own page)
    app.get('/sto/bot/', requireSto, (req, res) => {
      if (!ctx.modOn(req.sto.tenant, 'bot') || req.sto.role === 'master') return res.redirect('/sto/app/');
      html(res, botPage(req));
    });
    app.post('/sto/bot/code', requireSto, (req, res) => {
      const t = req.sto.tenant; let sid = +req.body.staff || req.sto.userId;
      if (req.sto.role === 'master') sid = req.sto.userId;
      const s = db.prepare('SELECT * FROM sto_core_staff WHERE id=? AND tenant_id=? AND active=1').get(sid, t.id); if (!s) return res.redirect('/sto/bot/');
      html(res, botPage(req, `<div class=ok>Код привязки для «${esc(s.name)}»: <b style="font-size:26px;letter-spacing:4px">${api.issueBotCode(t.id, s.id)}</b><br>Действует 30 минут, один раз. Отправьте его боту в Telegram одним сообщением.</div>`));
    });
    function botPage(req, flash) {
      const t = req.sto.tenant, staff = api.listStaff(t.id).filter(s => s.active), st = (ctx.modules.bot || {});
      return shell(req, { title: 'Бот', active: 'bot', body: `<div class=pagehead><div><h1>Telegram-бот</h1><p>Записывайте клиентов, смотрите остатки и деньги голосом или текстом. Бот отвечает только текстом.</p></div></div>${flash || ''}
<div class=card><h2>Привязать Telegram</h2><ol style="margin:0 0 12px;padding-left:20px"><li>Нажмите «Получить код» у нужного сотрудника.</li><li>Откройте бота СТО в Telegram и отправьте ему этот код.</li></ol><div class=tw><table><tr><th>Сотрудник</th><th>Роль</th><th>Telegram</th><th></th></tr>${staff.filter(s => req.sto.role !== 'master' || s.id === req.sto.userId).map(s => `<tr><td>${esc(s.name)}</td><td>${s.role === 'owner' ? 'владелец' : 'мастер'}</td><td>${s.tg_id ? '<span class="bd ok dot">привязан</span>' : '<span class="bd neutral">нет</span>'}</td><td><form method=post action=/sto/bot/code><input type=hidden name=staff value=${s.id}><button class="btn sm ghost">Получить код</button></form></td></tr>`).join('')}</table></div></div>`
      });
    }
    // JSON for modules: who am I
    app.get('/sto/api/core/me', requireSto, (req, res) => res.json({ ok: true, tenant: { id: req.sto.tenantId, name: req.sto.tenant.name, modules: req.sto.tenant.mods }, user: { id: req.sto.userId, name: req.sto.name, role: req.sto.role } }));

    // ---- admin: "STO" tab ----
    const AMODS = [['crm', 'Запись'], ['parts', 'Склад и запчасти'], ['acc', 'Бухгалтерия'], ['bot', 'Бот'], ['cams', 'Камеры (опция)'], ['team', 'Приложение мастера']];
    const statusBadge = id => { const s = state.status[id]; return s ? (s.ok ? '<span class="badge g">подключён</span>' : '<span class="badge o">не подключён</span>') : '<span class="badge gray">нет модуля</span>'; };
    const adminStyle = `<style>${require('./index.js').CSS_ADMIN}</style>`;
    const adminPage = (req, title, body) => layout(title, adminStyle + body, req.user, '/admin/sto');
    const tenantsPage = (req, flash) => {
      const ts = db.prepare('SELECT t.*, (SELECT count(*) FROM sto_core_staff s WHERE s.tenant_id=t.id AND s.active=1) n FROM sto_core_tenants t ORDER BY is_demo, id').all();
      return adminPage(req, 'СТО', `<h1 style="margin:0 0 4px">Кабинеты СТО</h1><p class=muted style="margin:0 0 14px">Видно только администраторам платформы.</p>${flash || ''}
<div class=card><h2>Модули</h2><p style="margin:0">${AMODS.map(([id, n]) => `<a class="btn ghost sm" href="/admin/sto/${id}">${n}</a> ${statusBadge(id)}`).join(' &nbsp; ')}</p><p style="margin:10px 0 0"><a class="btn ghost sm" href="/admin/sto/compare">Сравнение с конкурентами и цены</a></p></div>
<div class=card><h2>Кабинеты</h2><div class=tw><table><tr><th>№</th><th>Название</th><th>Город</th><th>Сотр.</th><th>Модули</th><th>Тариф</th><th></th></tr>${ts.map(t => { let m = {}; try { m = JSON.parse(t.modules); } catch { } return `<tr style="${t.active ? '' : 'opacity:.5'}"><td>${t.id}</td><td><a href="/admin/sto/t/${t.id}"><b>${esc(t.name)}</b></a> ${t.is_demo ? '<span class="badge o">демо</span>' : ''}</td><td>${esc(t.city || '')}</td><td>${t.n}</td><td>${AMODS.filter(([id]) => m[id]).map(([, n]) => n).join(', ') || '—'}</td><td>${esc(t.plan || '')}</td><td><a class="btn sm" href="/admin/sto/as/${t.id}" target=_blank>Открыть кабинет</a></td></tr>`; }).join('')}</table></div></div>
<div class=card><h2>Создать кабинет СТО</h2><form method=post action=/admin/sto/tenant><div class=row><div><label>Название</label><input name=name required maxlength=100></div><div><label>Город</label><input name=city maxlength=60></div><div><label>Телефон</label><input name=phone maxlength=40></div><div><label>Telegram ID владельца</label><input name=owner_tg inputmode=numeric maxlength=20></div><div><label>Имя владельца</label><input name=owner_name maxlength=80></div></div><p style="margin:14px 0 0"><button class=btn>Создать</button></p></form></div>`);
    };
    app.get('/admin/sto', requireAdmin, (req, res) => html(res, tenantsPage(req)));
    app.post('/admin/sto/tenant', requireAdmin, (req, res) => {
      const name = String(req.body.name || '').trim().slice(0, 100); if (!name) return html(res, tenantsPage(req, '<div class=err>Укажите название</div>'));
      const id = api.createTenant({ name, city: String(req.body.city || '').slice(0, 60), phone: String(req.body.phone || '').slice(0, 40), owner_tg: req.body.owner_tg });
      api.addStaff(id, { name: String(req.body.owner_name || 'Владелец').slice(0, 80), role: 'owner', tg_id: req.body.owner_tg });
      res.redirect('/admin/sto/t/' + id);
    });
    app.get('/admin/sto/as/:id', requireAdmin, (req, res) => {
      const t = api.getTenant(+req.params.id); if (!t) return deny404(req, res);
      setSession(res, { tid: t.id, role: 'admin' }, 1); res.redirect('/sto/app/');
    });
    const tenantPage = (req, t, flash) => {
      const staff = api.listStaff(t.id);
      return adminPage(req, t.name, `<p style="margin:0 0 8px"><a href=/admin/sto>← Все кабинеты</a></p><h1 style="margin:0 0 4px">${esc(t.name)} ${t.is_demo ? '<span class="badge o">демо</span>' : ''}</h1><p style="margin:0 0 14px"><a class=btn href="/admin/sto/as/${t.id}" target=_blank>Открыть кабинет как владелец СТО</a> <a class="btn ghost" href="/sto/login" target=_blank>Страница входа</a></p>${flash || ''}
<div class=card><h2>Защищённые разделы (ПИН)</h2><p class=muted style="margin:0 0 10px">${(() => { const c = ctx.lock.cfgOf(t.id); return c && c.enabled && c.pin_hash ? 'Защита включена.' : 'Защита выключена.'; })()} Если владелец забыл ПИН, сбросьте его здесь и выдайте ему новую ссылку входа.</p><form method=post action="/admin/sto/t/${t.id}/protect-reset" onsubmit="return confirm('Сбросить ПИН этого кабинета?')"><button class="btn ghost sm">Сбросить ПИН</button></form></div>
<div class=card><h2>Данные и модули</h2><form method=post action="/admin/sto/t/${t.id}"><div class=row><div><label>Название</label><input name=name value="${esc(t.name)}" required></div><div><label>Город</label><input name=city value="${esc(t.city || '')}"></div><div><label>Телефон</label><input name=phone value="${esc(t.phone || '')}"></div><div><label>Telegram ID владельца</label><input name=owner_tg value="${esc(t.owner_tg || '')}"></div><div><label>Тариф</label><input name=plan value="${esc(t.plan || '')}"></div></div>
<p style="margin:14px 0 6px"><b>Включённые модули</b></p><p style="margin:0">${AMODS.map(([id, n]) => `<label style="display:inline-flex;gap:8px;align-items:center;margin:0 18px 6px 0;font-size:15px;font-weight:600"><input type=checkbox name=m_${id} value=1 ${t.mods[id] ? 'checked' : ''} style="width:auto"> ${n} ${statusBadge(id)} <a href="/admin/sto/${id}" style="font-weight:400;font-size:13px">страница</a></label>`).join('')}</p>
<p style="margin:14px 0 0"><label style="display:inline-flex;gap:8px;align-items:center;font-size:15px"><input type=checkbox name=active value=1 ${t.active ? 'checked' : ''} style="width:auto"> Кабинет активен</label></p><p style="margin:14px 0 0"><button class=btn>Сохранить</button></p></form></div>
<div class=card><h2>Сотрудники</h2><div class=tw><table><tr><th>№</th><th>Имя</th><th>Роль</th><th>Telegram ID</th><th>Телефон</th><th>Вход</th><th></th></tr>${staff.map(s => `<tr style="${s.active ? '' : 'opacity:.5'}"><td>${s.id}</td><td>${esc(s.name)}</td><td>${s.role === 'owner' ? 'владелец' : 'мастер'}</td><td>${esc(s.tg_id || '')}</td><td>${esc(s.phone || '')}</td><td>${esc(s.last_login || '—')}</td><td>${s.active ? `<form method=post action="/admin/sto/t/${t.id}/link/${s.id}" style=display:inline><button class="btn sm ghost">Ссылка входа</button></form>` : ''}</td></tr>`).join('')}</table></div>
<h2 style="margin-top:18px">Добавить сотрудника</h2><form method=post action="/admin/sto/t/${t.id}/staff"><div class=row><div><label>Имя</label><input name=name required></div><div><label>Роль</label><select name=role><option value=master>Мастер</option><option value=owner>Владелец</option></select></div><div><label>Telegram ID</label><input name=tg_id inputmode=numeric></div><div><label>Телефон</label><input name=phone></div></div><p style="margin:14px 0 0"><button class=btn>Добавить</button></p></form></div>`);
    };
    app.get('/admin/sto/t/:id', requireAdmin, (req, res) => { const t = api.getTenant(+req.params.id); if (!t) return deny404(req, res); html(res, tenantPage(req, t)); });
    app.post('/admin/sto/t/:id', requireAdmin, (req, res) => {
      const t = api.getTenant(+req.params.id); if (!t) return deny404(req, res); const b = req.body, mods = {}; AMODS.forEach(([id]) => { if (b['m_' + id]) mods[id] = 1; });
      db.prepare('UPDATE sto_core_tenants SET name=?, city=?, phone=?, owner_tg=?, plan=?, modules=?, active=? WHERE id=?').run(String(b.name || t.name).slice(0, 100), String(b.city || '').slice(0, 60), String(b.phone || '').slice(0, 40), String(b.owner_tg || '').replace(/\D/g, '') || null, String(b.plan || '').slice(0, 40), JSON.stringify(mods), b.active ? 1 : 0, t.id);
      html(res, tenantPage(req, api.getTenant(t.id), '<div class=ok>Сохранено</div>'));
    });
    app.post('/admin/sto/t/:id/staff', requireAdmin, (req, res) => {
      const t = api.getTenant(+req.params.id); if (!t) return deny404(req, res); const name = String(req.body.name || '').trim().slice(0, 80);
      if (!name) return html(res, tenantPage(req, t, '<div class=err>Укажите имя</div>'));
      const id = api.addStaff(t.id, { name, role: req.body.role, tg_id: req.body.tg_id, phone: String(req.body.phone || '').slice(0, 30) });
      html(res, tenantPage(req, t, flashLink(api.issueLogin(t.id, id), name)));
    });
    app.post('/admin/sto/t/:id/link/:sid', requireAdmin, (req, res) => {
      const t = api.getTenant(+req.params.id), s = t && db.prepare('SELECT * FROM sto_core_staff WHERE id=? AND tenant_id=? AND active=1').get(+req.params.sid, t.id); if (!s) return deny404(req, res);
      html(res, tenantPage(req, t, flashLink(api.issueLogin(t.id, s.id), s.name)));
    });
    // module page stub in admin if the module is not connected (the module route, if any, is registered later and does not interfere: this one goes last via deferred registration)
    // after all modules are connected: CRM demo and master sync
    ctx.afterMount = () => {
      try {
        const crm = ctx.api && ctx.api.crm, demo = db.prepare('SELECT id FROM sto_core_tenants WHERE is_demo=1 ORDER BY id').get();
        if (crm && crm.seedDemo && demo && ctx.state.status.crm && ctx.state.status.crm.ok && !db.prepare('SELECT 1 FROM sto_crm_masters WHERE tenant_id=?').get(demo.id)) {
          const ms = db.prepare("SELECT id FROM sto_core_staff WHERE tenant_id=? AND role='master' ORDER BY id").all(demo.id).map(r => r.id);
          console.log('[sto] seedDemo crm', JSON.stringify(crm.seedDemo(demo.id, { masterUserIds: [ms[0] || null, null, ms[1] || null, null, null] })));
        }
        const one = (m, tbl, fn) => { try { const a = ctx.api[m]; if (a && a[fn] && demo && ctx.state.status[m] && ctx.state.status[m].ok && !db.prepare('SELECT 1 FROM ' + tbl + ' WHERE tenant_id=?').get(demo.id)) Promise.resolve(a[fn](demo.id)).then(r => console.log('[sto] seedDemo', m, JSON.stringify(r || '').slice(0, 100))).catch(e => console.error('[sto] seedDemo', m, e.message)); } catch (e) { console.error('[sto] seedDemo', m, e.message); } };
        one('parts', 'sto_parts_items', 'seedDemo'); one('acc', 'sto_acc_acts', 'seedDemo'); one('cams', 'sto_cams_cameras', 'seedDemo'); setTimeout(() => one('wo', 'sto_wo_orders', 'seedDemo'), 5000);
      } catch (e) { console.error('[sto] seedDemo', e.message); }
      api.syncCrm();
    };
    ctx.registerAdminFallbacks = () => AMODS.forEach(([id, n]) => app.get('/admin/sto/' + id, requireAdmin, (req, res) => html(res, adminPage(req, n, `<p style="margin:0 0 8px"><a href=/admin/sto>← Все кабинеты</a></p><h1>${n}</h1><div class=card><p>Модуль «${n}» ещё не подключён к ALPARTA. Когда он будет готов, эта страница заработает автоматически.</p></div>`))));
  },
  api: null,
};
module.exports.CSS_PUBLIC = CSS;
module.exports.CSS_ADMIN = `.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:0 14px}.row input,.row select{width:100%}.ok{background:#e3f6ec;border:1px solid #b7e4cb;color:#0b6b3d;padding:12px 14px;border-radius:12px;margin-bottom:14px;word-break:break-all}.err{background:#fdeceb;border:1px solid #f4c3bf;color:#a3231a;padding:12px 14px;border-radius:12px;margin-bottom:14px}.card{margin-bottom:16px}.btn.sm{padding:6px 12px;font-size:14px}`;
