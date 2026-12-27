'use strict';
// ALPARTA for auto shops - staff permissions by section + "Protected sections" (PIN lock).
// Two independent things, one server-side check (middleware on /sto):
//  1) PERMISSIONS (sto_core_staff.perms): the owner ticks sections for an employee; no permission -> 403 "No access".
//  2) LOCK (sto_core_protect): the owner's PIN closes money sections even for a logged-in owner; without the mark -> 423.
// Rollback: remove require('./protect') in core/index.js (+ restart the process); perms/tpl columns and sto_core_protect*, sto_core_unlock tables are harmless.
const crypto = require('crypto');
// Allowed auto-lock lifetimes in minutes; the extended choices can be turned off with STO_PIN_TTL_EXT=0 (default lifetime stays 15).
const TTL_CHOICES = process.env.STO_PIN_TTL_EXT === '0' ? [5, 15, 30, 60] : [5, 15, 30, 60, 120, 240, 480];
const express = require('express');

const PERMS = [
  { id: 'crm', t: 'Запись и клиенты', d: 'Календарь, посты, клиенты, сетка и ТО, сервисные книжки', g: 'Клиенты и наряды' },
  { id: 'wo', t: 'Заказ-наряды', d: 'Наряды, приёмка, согласование, приём оплаты', g: 'Клиенты и наряды' },
  { id: 'works', t: 'Работы', d: 'Справочник работ и нормо-часов', g: 'Клиенты и наряды' },
  { id: 'team', t: 'Приложение мастера', d: 'Мини-приложение: наряды, таймер, чек-листы', g: 'Клиенты и наряды' },
  { id: 'pick', t: 'Подбор запчастей', d: 'Поиск по артикулу и VIN, корзины', g: 'Склад и запчасти' },
  { id: 'stock', t: 'Склад и товары', d: 'Остатки, ячейки, инвентаризация, номенклатура', g: 'Склад и запчасти' },
  { id: 'income', t: 'Приходы', d: 'Оприходование товара по накладной', g: 'Склад и запчасти' },
  { id: 'orders', t: 'Заказы поставщикам', d: 'Заказы и автозаказ', g: 'Склад и запчасти' },
  { id: 'buy', t: 'Поставщики и закупочные цены', d: 'Список поставщиков, закупка, наценка, маржа', g: 'Деньги', money: 1 },
  { id: 'acc', t: 'Бухгалтерия', d: 'Операции, акты, расчёты, проводки, отчёты', g: 'Деньги', money: 1 },
  { id: 'articles', t: 'Статьи доходов и расходов', d: 'Справочник статей и быстрый ввод', g: 'Деньги', money: 1 },
  { id: 'payroll', t: 'Зарплата и ведомость', d: 'Схемы оплаты, ведомости, выплаты механикам', g: 'Деньги', money: 1 },
  { id: 'reports', t: 'Деньги и отчёты', d: 'Выручка за день и 7 дней на главной, сводка по нарядам', g: 'Деньги', money: 1 },
  { id: 'assist', t: 'Заявки и ИИ-ассистент', d: 'Единый список заявок, воронка', g: 'Остальное' },
  { id: 'cams', t: 'Камеры', d: 'Камеры цеха и снимки', g: 'Остальное' },
  { id: 'bot', t: 'Бот', d: 'Привязка Telegram', g: 'Остальное' },
  { id: 'settings', t: 'Администрирование', d: 'Наценки и настройки, поставщики, ключи доступа', g: 'Остальное' },
];
const ALL = PERMS.map(p => p.id), LABEL = Object.fromEntries(PERMS.map(p => [p.id, p.t]));
const MASTER_OK = ['crm', 'wo', 'works', 'team', 'pick', 'stock', 'income', 'orders'];
const LOCKABLE = ['acc', 'articles', 'payroll', 'buy', 'reports'];   // what the owner may lock with a PIN (settings is always locked if the PIN is on)
const TPL = {
  owner: { name: 'Владелец', role: 'owner', perms: ALL },
  master: { name: 'Мастер', role: 'master', perms: MASTER_OK, note: 'Видит только свои наряды, без денег и закупки' },
  receiver: { name: 'Приёмщик', role: 'staff', perms: ['crm', 'wo', 'works', 'pick', 'stock', 'assist'], note: 'Запись, клиенты, наряды, подбор без закупки' },
  keeper: { name: 'Кладовщик', role: 'staff', perms: ['wo', 'pick', 'stock', 'income', 'orders', 'buy'], note: 'Склад, приходы, заказы и закупочные цены' },
  accountant: { name: 'Бухгалтер', role: 'staff', perms: ['acc', 'articles', 'payroll', 'reports'], note: 'Только деньги: бухгалтерия, статьи, зарплата' },
  manager: { name: 'Управляющий', role: 'staff', perms: ALL.filter(x => x !== 'settings'), note: 'Всё, кроме администрирования' },
};
function permSet(role, raw) {
  if (role === 'owner' || role === 'admin') return new Set(ALL);
  let a = null; if (raw) { try { a = JSON.parse(raw); } catch { } }
  if (!Array.isArray(a)) a = role === 'master' ? TPL.master.perms : TPL.receiver.perms;
  a = a.filter(x => ALL.includes(x)); if (role === 'master') a = a.filter(x => MASTER_OK.includes(x));
  return new Set(a);
}
// template + ticks -> role and set. "Master" (own work orders only) - nothing beyond master rights yet
function roleFor(tpl, perms) {
  if (tpl === 'owner') return { role: 'owner', perms: ALL, tpl };
  const p = perms.filter(x => ALL.includes(x));
  const master = tpl === 'master' && p.every(x => MASTER_OK.includes(x));
  return { role: master ? 'master' : 'staff', perms: p, tpl: TPL[tpl] ? tpl : 'custom' };
}

// ---- map "address -> required permission and lock" (first match). perm: string | array "any of" | null ----
const SKIP = /^\/sto\/(?:design\/|wo\/assets|wo\/a\/|cat\/assets|parts\/static|acc\/assets|cams\/(?:snap|preview)\/|api\/wo-public\/|zapis\/|kn\/|api\/zapis\/|api\/kn\/|api\/core\/|login|logout|app\/off)/;
const RULES = [
  [/^\/sto\/acc\/articles/, 'articles'], [/^\/sto\/api\/cat\/articles/, 'articles'],
  [/^\/sto\/(?:api\/)?acc(?:\/|$)/, 'acc'],
  [/^\/sto\/api\/wo\/payroll/, 'payroll'], [/^\/sto\/api\/wo\/me\/report/, 'payroll', { masterAs: 'wo' }], [/^\/sto\/api\/wo\/summary/, 'reports'],
  [/^\/sto\/wo\/?$/, ['wo', 'payroll']], [/^\/sto\/api\/wo\/(?:bootstrap|norms|rates|class-k)/, ['wo', 'payroll']], [/^\/sto\/api\/wo\//, 'wo'],
  [/^\/sto\/(?:api\/)?crm(?:\/|$)/, 'crm'], [/^\/sto\/(?:api\/)?book(?:\/|$)/, 'crm'],
  [/^\/sto\/works\/?$/, 'works'], [/^\/sto\/api\/cat\/works/, 'works'],
  [/^\/sto\/api\/cat\/goods\.(?:csv|xlsx)/, ['stock', 'buy'], { exportBuy: 1 }], [/^\/sto\/goods/, 'stock'], [/^\/sto\/api\/cat\/goods/, 'stock'],
  [/^\/sto\/parts\/pick/, 'pick'], [/^\/sto\/parts\/pricing/, 'pick'], [/^\/sto\/parts\/income/, 'income'], [/^\/sto\/parts\/(?:orders|auto)/, 'orders'], [/^\/sto\/parts\/(?:suppliers|markup)/, 'buy'],
  [/^\/sto\/parts(?:\/(?:stock|search|cells|inventory|wo))?\/?$/, ['stock', 'wo']],
  [/^\/sto\/api\/parts\/(?:suppliers|supplier-search|export\.csv)/, 'buy'], [/^\/sto\/api\/parts\/v2\/settings/, 'buy', { onlyPost: 1 }],
  [/^\/sto\/api\/parts\/orders/, 'orders'], [/^\/sto\/api\/parts\/v2\/auto/, 'orders'], [/^\/sto\/api\/parts\/v2\/(?:carts\/[^\/]+\/order|wo\/[^\/]+\/order)/, 'orders'],
  [/^\/sto\/api\/parts\/(?:income|import)/, 'income'],
  [/^\/sto\/api\/parts(?:\/|$)/, ['stock', 'pick', 'income', 'orders', 'wo']],
  [/^\/sto\/(?:api\/)?cams(?:\/|$)/, 'cams'], [/^\/sto\/(?:assist(?:\/|$)|api\/assist-cab(?:\/|$))/, 'assist'], [/^\/sto\/bot\/code/, null, { lock: 'settings' }], [/^\/sto\/bot(?:\/|$)/, 'bot'],
  [/^\/sto\/m(?:\/|$)/, 'team'], [/^\/sto\/api\/team(?:\/|$)/, 'team'],
  [/^\/sto\/admin(?:\/|$)/, 'settings', { lock: 'settings' }],
  [/^\/sto\/app\/(?:staff|protect)(?!\/reset)/, null, { lock: 'settings' }],
];
function classify(pth, method, role) {
  if (SKIP.test(pth)) return null;
  for (const [re, perm, o] of RULES) {
    if (!re.test(pth)) continue;
    if (o && o.onlyPost && method === 'GET') return null;
    let p = perm; if (role === 'master' && o && o.masterAs) p = o.masterAs;
    const first = Array.isArray(p) ? null : p;
    return { perm: p, lock: (o && o.lock) || (first && LOCKABLE.includes(first) ? first : null), exportBuy: !!(o && o.exportBuy) };
  }
  return null;
}
const anyOf = (set, p) => p == null || (Array.isArray(p) ? p.some(x => set.has(x)) : set.has(p));

// purchase/suppliers/margin: removed from any JSON response if there is no "buy" permission or the section is locked
const DROP = new Set(['base_price', 'buy', 'buy_price', 'buyPrice', 'margin', 'markup_pct', 'cost', 'cost_total', 'costTotal', 'marginPct', 'profit']);
const MASKS = new Set(['supplier', 'supplier_name', 'supplierName']);
function strip(x) {
  if (Array.isArray(x)) return x.map(strip);
  if (!x || typeof x !== 'object') return x;
  const o = {};
  for (const k of Object.keys(x)) { if (DROP.has(k)) continue; o[k] = MASKS.has(k) && x[k] ? '—' : strip(x[k]); }
  return o;
}

// ---- PIN: scrypt + salt ----
const hashPin = pin => { const salt = crypto.randomBytes(16); return 's1$' + salt.toString('base64') + '$' + crypto.scryptSync(String(pin), salt, 32, { N: 16384, r: 8, p: 1 }).toString('base64'); };
const checkPin = (pin, h) => {
  try { const [v, s, k] = String(h).split('$'); if (v !== 's1') return false; const a = crypto.scryptSync(String(pin), Buffer.from(s, 'base64'), 32, { N: 16384, r: 8, p: 1 }), b = Buffer.from(k, 'base64'); return a.length === b.length && crypto.timingSafeEqual(a, b); } catch { return false; }
};
const pinOk = p => /^\d{4,8}$/.test(p) || (p.length >= 6 && p.length <= 64);

function make(ctx, H) {
  const { db, esc, icon } = H;
  db.exec(`CREATE TABLE IF NOT EXISTS sto_core_protect (tenant_id INTEGER PRIMARY KEY, pin_hash TEXT, enabled INTEGER DEFAULT 1, sections TEXT DEFAULT '[]', ttl_min INTEGER DEFAULT 15, fails INTEGER DEFAULT 0, wait_until INTEGER DEFAULT 0, pin_ver INTEGER DEFAULT 1, updated_at TEXT DEFAULT (datetime('now')), updated_by TEXT);
CREATE TABLE IF NOT EXISTS sto_core_unlock (id TEXT PRIMARY KEY, tenant_id INTEGER, staff_id INTEGER, pin_ver INTEGER, expires_at INTEGER, abs_exp INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS sto_core_protect_log (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER, at TEXT DEFAULT (datetime('now')), kind TEXT, who TEXT, ip TEXT);`);
  for (const c of ['perms TEXT', 'tpl TEXT']) { try { db.exec('ALTER TABLE sto_core_staff ADD COLUMN ' + c); } catch { } }
  const ip = req => String(req.headers['x-real-ip'] || req.ip || '').slice(0, 45);
  const logEv = (tid, kind, who, req) => { try { db.prepare('INSERT INTO sto_core_protect_log(tenant_id,kind,who,ip) VALUES(?,?,?,?)').run(tid, kind, String(who || '').slice(0, 80), req ? ip(req) : ''); db.prepare("DELETE FROM sto_core_protect_log WHERE at < datetime('now','-60 day')").run(); } catch { } };
  const cfgOf = tid => db.prepare('SELECT * FROM sto_core_protect WHERE tenant_id=?').get(tid);
  const nowMs = () => Date.now();

  function getUnlock(req, s, c) {
    const id = req.cookies && req.cookies.sto_unl; if (!id || typeof id !== 'string' || id.length > 80) return null;
    const u = db.prepare('SELECT * FROM sto_core_unlock WHERE id=?').get(id), t = nowMs();
    if (!u || u.tenant_id !== s.tenantId || u.staff_id !== s.userId || u.pin_ver !== c.pin_ver || u.expires_at < t || u.abs_exp < t) return null;
    return u;
  }
  const slide = (lk, ms) => { if (!lk.unl) return; const t = nowMs(), e = Math.min(lk.unl.abs_exp, t + (ms || lk.ttl * 60000)); db.prepare('UPDATE sto_core_unlock SET expires_at=? WHERE id=?').run(e, lk.unl.id); lk.unl.expires_at = e; };
  // request lock state: on - whether protection is on, unlocked - whether there is a valid mark, sections - what is locked
  function info(req) {
    if (req._lk) return req._lk;
    const s = req.sto; let o = { on: false, unlocked: true, sections: new Set(), ttl: 15, exempt: true };
    if (s && s.role !== 'master' && !(s.role === 'admin' && !(s.tenant && s.tenant.is_demo))) {
      const c = cfgOf(s.tenantId);
      if (c && c.enabled && c.pin_hash) { let a = []; try { a = JSON.parse(c.sections || '[]'); } catch { } const secs = new Set(a.filter(x => LOCKABLE.includes(x)).concat(['settings'])); const u = getUnlock(req, s, c); o = { on: true, exempt: false, cfg: c, sections: secs, ttl: c.ttl_min || 15, unlocked: !!u, unl: u, until: u && u.expires_at }; }
    }
    return (req._lk = o);
  }
  const isLocked = (req, sec) => { const l = info(req); return l.on && !l.unlocked && l.sections.has(sec); };
  const can = (req, id) => !!(req.sto && req.sto.perms && req.sto.perms.has(id));
  const buyHidden = req => !can(req, 'buy') || isLocked(req, 'buy');
  const state = req => { const l = info(req); return { on: l.on, unlocked: l.on ? l.unlocked : true, ttl: l.ttl, warn: process.env.STO_PIN_WARN !== '0', locked: l.on && !l.unlocked ? [...l.sections] : [], nobuy: buyHidden(req), demo: !!(req.sto && req.sto.tenant && req.sto.tenant.is_demo) }; };

  // ---- PIN entry screen (inside the shell) and the "no access" refusal ----
  const pinForm = (t, hintDemo) => `<form data-pinform autocomplete=off><label for=pinf style="text-align:left">ПИН-код или пароль</label><input id=pinf name=pin type=password class=code autocomplete=off autocapitalize=off maxlength=64 placeholder="••••" autofocus required><div class=err data-pinerr hidden style="margin:10px 0 0"></div><p style="margin:14px 0 0"><button class="btn lg block">Открыть раздел</button></p>${hintDemo ? `<div class=note style="margin-top:14px;text-align:left">${icon('info', 'sm')} Демо-режим: ПИН-код <b>1234</b>. В рабочем кабинете владелец задаёт свой ПИН в «Защищённых разделах».</div>` : ''}</form>`;
  function lockPage(req, sec) {
    const demo = !!(req.sto.tenant && req.sto.tenant.is_demo), name = LABEL[sec] || 'Раздел';
    const body = `<div class=gate><div class=card><span class="ico-box accent" style="width:68px;height:68px;border-radius:20px;margin:0 auto 16px">${icon('lock')}</span><h1 style="font-size:22px">Раздел закрыт ПИН-кодом</h1><p class=muted>${sec === 'settings' ? 'Сотрудники, ключи доступа и настройки' : '«' + esc(name) + '»'} открываются только по ПИН-коду владельца. Запись клиентов, наряды и подбор запчастей работают без него.</p>${pinForm(0, demo)}<p class=hint style="margin:16px 0 0;display:flex;gap:8px;text-align:left">${icon('shield', 'sm')}<span>Забыли ПИН? Сбросить его может только владелец: войдите по новой ссылке входа, которую выдаёт менеджер ALPARTA, и нажмите «Сбросить ПИН» в «Защищённых разделах».</span></p><div class=acts style="margin-top:14px"><a class="btn ghost" href=/sto/app/>На главную</a></div></div></div>`;
    return H.shell(req, { title: 'Раздел защищён', active: 'home', body });
  }
  function noAccessPage(req, perm) {
    const nm = Array.isArray(perm) ? perm.map(x => LABEL[x]).join(' / ') : (LABEL[perm] || 'раздел');
    const body = `<div class=gate><div class=card><img src="/sto/design/img/empty-search.webp" alt=""><h1 style="font-size:22px">Нет доступа</h1><p class=muted>У вас нет доступа к разделу «${esc(nm)}». Доступ выдаёт владелец СТО в разделе «Сотрудники».</p><div class=acts><a class=btn href=/sto/app/>На главную</a></div></div></div>`;
    return H.shell(req, { title: 'Нет доступа', active: 'home', body });
  }
  function deny(req, res, kind, c, pth) {
    const api = pth.startsWith('/sto/api/') && !/\.(csv|xlsx)$/.test(pth);
    const sec = kind === 'locked' ? c.lockHit : (Array.isArray(c.perm) ? c.perm[0] : c.perm);
    if (api) return res.status(kind === 'locked' ? 423 : 403).json({ ok: false, code: kind === 'locked' ? 'locked' : 'forbidden', section: sec, error: kind === 'locked' ? 'Раздел закрыт ПИН-кодом: введите ПИН владельца' : 'Нет доступа к разделу «' + (LABEL[sec] || sec) + '»' });
    return res.status(kind === 'locked' ? 423 : 403).type('html').send(kind === 'locked' ? lockPage(req, sec) : noAccessPage(req, c.perm));
  }

  const middleware = (req, res, next) => {
    try {
      const pth = String(req.originalUrl || '').split('?')[0];
      if (/^\/sto\/(?:design\/|parts\/static|[a-z]+\/assets)/.test(pth)) return next();
      const s = H.resolve(req); if (!s) return next();
      req.sto = s;
      if (s.role === 'admin' && !(s.tenant && s.tenant.is_demo)) return next();
      const c = classify(pth, req.method, s.role), lk = info(req);
      if (c) {
        if (!anyOf(s.perms, c.perm)) return deny(req, res, 'forbidden', c, pth);
        if (c.lock && lk.on && !lk.unlocked && lk.sections.has(c.lock)) return deny(req, res, 'locked', Object.assign(c, { lockHit: c.lock }), pth);
        if (c.exportBuy && buyHidden(req)) return deny(req, res, can(req, 'buy') ? 'locked' : 'forbidden', Object.assign(c, { perm: 'buy', lockHit: 'buy' }), pth);
        if (c.lock && lk.on && lk.unlocked) slide(lk);
      }
      if (lk.on && lk.unlocked && req.method === 'GET' && !pth.startsWith('/sto/api/') && !pth.startsWith('/sto/design')) slide(lk);
      if (pth.startsWith('/sto/api/') && buyHidden(req)) { const j = res.json.bind(res); res.json = b => j(strip(b)); }
      next();
    } catch (e) { console.error('[sto/protect]', e); res.status(503).json({ ok: false, error: 'Проверка доступа недоступна' }); }
  };

  // ---- client script: lock button, PIN dialog, catching 423, auto-lock ----
  function clientJs(req) {
    const st = state(req);
    return `<script>window.STO_LK=${JSON.stringify(st)};(function(){var L=window.STO_LK,d=document;if(!L)return;
function post(u,b){return fetch(u,{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',body:JSON.stringify(b||{})}).then(function(r){return r.json().catch(function(){return{}}).then(function(j){j._s=r.status;return j})})}
function bind(f,done){f.addEventListener('submit',function(e){e.preventDefault();var er=f.querySelector('[data-pinerr]'),b=f.querySelector('button.btn');er.hidden=true;b.disabled=true;post('/sto/api/core/unlock',{pin:f.pin.value}).then(function(j){b.disabled=false;if(j.ok){if(done)done();else location.reload()}else{er.textContent=j.error||'Не удалось';er.hidden=false;f.pin.value='';f.pin.focus()}})})}
window.stoPinDialog=function(){if(d.querySelector('.pin-modal'))return;var m=d.createElement('div');m.className='modal-bg open pin-modal';m.innerHTML='<div class=modal style="max-width:400px;text-align:center"><span class="ico-box accent" style="width:56px;height:56px;border-radius:17px;margin:0 auto 12px"><svg class=i><use href="#i-lock"/></svg></span><h2>Введите ПИН-код</h2><p class=muted style="margin:0 0 12px">Раздел закрыт: откройте его ПИН-кодом владельца.</p><form data-pinform autocomplete=off><input name=pin type=password class=code autocomplete=off maxlength=64 placeholder="••••" required><div class=err data-pinerr hidden style="margin:10px 0 0"></div>'+(L.demo?'<div class=note style="margin-top:12px;text-align:left">Демо-режим: ПИН-код <b>1234</b></div>':'')+'<div class=acts><button type=button class="btn ghost" data-pinx>Отмена</button><button class=btn>Открыть</button></div></form></div>';d.body.appendChild(m);bind(m.querySelector('form'));m.querySelector('[data-pinx]').onclick=function(){m.remove()};setTimeout(function(){m.querySelector('input').focus()},50)};
d.querySelectorAll('[data-pinform]').forEach(function(f){bind(f)});
var lb=d.getElementById('lockbtn');if(lb)lb.onclick=function(){if(L.unlocked){post('/sto/api/core/lock').then(function(){location.reload()})}else window.stoPinDialog()};
d.addEventListener('click',function(e){var u=e.target.closest('[data-unlock]');if(u){e.preventDefault();window.stoPinDialog()}});
var ua=0;['click','keydown','touchstart'].forEach(function(ev){d.addEventListener(ev,function(){ua=Date.now()},true)});var of=window.fetch;window.fetch=function(){return of.apply(this,arguments).then(function(r){if(r.status===423&&Date.now()-ua<4000){r.clone().json().then(function(j){if(j&&j.code==='locked')window.stoPinDialog()}).catch(function(){})}return r})};
if(L.on&&L.unlocked){var act=Date.now(),sent=0;['mousemove','keydown','click','scroll','touchstart'].forEach(function(ev){d.addEventListener(ev,function(){act=Date.now()},{passive:true})});
function touch(){sent=Date.now();post('/sto/api/core/lock/touch')}
setTimeout(touch,1500);
setInterval(function(){var n=Date.now();if(n-act>L.ttl*60000){post('/sto/api/core/lock').then(function(){location.reload()});return}if(act>sent&&!d.hidden)touch()},20000);
function warnTick(){var left=L.ttl*60000-(Date.now()-act),w=d.getElementById('lockwarn');if(left>0&&left<=60000){if(!w){w=d.createElement('div');w.id='lockwarn';w.setAttribute('role','status');w.style.cssText='position:fixed;left:12px;right:12px;bottom:12px;z-index:9999;max-width:420px;margin:0 auto;background:#1c2433;color:#fff;border-radius:12px;padding:12px 14px;box-shadow:0 6px 24px rgba(0,0,0,.3);display:flex;gap:10px;align-items:center;font-size:14px';w.innerHTML='<span style="flex:1"></span><button type=button class="btn sm" data-lockkeep>\u041f\u0440\u043e\u0434\u043b\u0438\u0442\u044c</button>';d.body.appendChild(w);w.querySelector('[data-lockkeep]').onclick=function(){act=Date.now();touch();w.remove()}}w.firstChild.textContent='\u0417\u0430\u0449\u0438\u0449\u0451\u043d\u043d\u044b\u0435 \u0440\u0430\u0437\u0434\u0435\u043b\u044b \u0437\u0430\u043a\u0440\u043e\u044e\u0442\u0441\u044f \u0447\u0435\u0440\u0435\u0437 '+Math.ceil(left/1000)+' \u0441'}else if(w)w.remove()}
if(L.warn)setInterval(warnTick,1000);
d.addEventListener('visibilitychange',function(){if(!d.hidden)touch()});
window.addEventListener('pagehide',function(){try{navigator.sendBeacon('/sto/api/core/lock/soft',new Blob(['{}'],{type:'application/json'}))}catch(x){}})}
})();</script>`;
  }
  const lockBtn = req => { const l = info(req); if (!l.on) return ''; return `<button type=button class=iconbtn id=lockbtn title="${l.unlocked ? 'Закрыть замок: защищённые разделы снова закрыты' : 'Защищённые разделы закрыты. Открыть ПИН-кодом'}" aria-label="Замок">${icon(l.unlocked ? 'unlock' : 'lock')}</button>`; };

  return { PERMS, TPL, ALL, LABEL, LOCKABLE, MASTER_OK, permSet, roleFor, classify, info, isLocked, can, buyHidden, state, middleware, clientJs, lockBtn, lockPage, cfgOf, hashPin, checkPin, pinOk, logEv, getUnlock, slide, ip, strip };
}

function mount(app, ctx, L) {
  const { db, esc, icon, requireSto, requireOwner, shell } = ctx, html = (res, s) => res.type('html').send(s), J = express.json({ limit: '4kb' });
  const cookieOpts = { httpOnly: true, sameSite: 'lax', secure: ctx.secure, path: '/' };

  // ---- PIN: entry, lock, extension ----
  app.post('/sto/api/core/unlock', requireSto, J, (req, res) => {
    const s = req.sto, c = L.cfgOf(s.tenantId), who = s.name || ('#' + s.userId);
    if (!c || !c.enabled || !c.pin_hash) return res.json({ ok: true });
    const t = Date.now(), pin = String((req.body || {}).pin || '').slice(0, 64);
    if (c.wait_until > t) return res.status(429).json({ ok: false, wait: Math.ceil((c.wait_until - t) / 1000), error: 'Слишком много попыток. Подождите ' + Math.ceil((c.wait_until - t) / 1000) + ' с.' });
    if (!pin || !L.checkPin(pin, c.pin_hash)) {
      const f = (c.fails || 0) + 1; let wait = 0; if (f >= 5) wait = Math.min(3600, 30 * 2 ** (f - 5));
      db.prepare('UPDATE sto_core_protect SET fails=?, wait_until=? WHERE tenant_id=?').run(f, wait ? t + wait * 1000 : 0, s.tenantId); L.logEv(s.tenantId, 'fail', who, req);
      if (f % 5 === 0) ctx.notify(s.tenantId, `Внимание: в кабинете «${s.tenant.name}» ${f} раз неверно введён ПИН защищённых разделов (${who}, IP ${L.ip(req)}). Следующая попытка через ${wait} с. Если это не вы, смените ПИН.`);
      return res.status(403).json({ ok: false, left: f < 5 ? 5 - f : 0, wait, error: wait ? 'Неверный ПИН. Следующая попытка через ' + wait + ' с.' : 'Неверный ПИН-код. Осталось попыток до паузы: ' + (5 - f) });
    }
    db.prepare('UPDATE sto_core_protect SET fails=0, wait_until=0 WHERE tenant_id=?').run(s.tenantId);
    db.prepare('DELETE FROM sto_core_unlock WHERE expires_at<? OR abs_exp<?').run(t - 864e5, t);
    const id = require('crypto').randomBytes(24).toString('base64url'), ttl = (c.ttl_min || 15) * 60000;
    db.prepare('INSERT INTO sto_core_unlock(id,tenant_id,staff_id,pin_ver,expires_at,abs_exp,created_at) VALUES(?,?,?,?,?,?,?)').run(id, s.tenantId, s.userId, c.pin_ver, t + ttl, t + 8 * 3600e3, t);
    L.logEv(s.tenantId, 'unlock', who, req); res.cookie('sto_unl', id, cookieOpts); res.json({ ok: true, ttl: c.ttl_min });
  });
  const myUnlock = req => { const l = L.info(req); return l.on && l.unlocked ? l : null; };
  app.post('/sto/api/core/lock', requireSto, J, (req, res) => { const l = myUnlock(req); if (l) { db.prepare('DELETE FROM sto_core_unlock WHERE id=?').run(l.unl.id); L.logEv(req.sto.tenantId, 'lock', req.sto.name, req); } res.clearCookie('sto_unl', { path: '/' }); res.json({ ok: true }); });
  app.post('/sto/api/core/lock/touch', requireSto, J, (req, res) => { const l = myUnlock(req); if (l) { L.slide(l); return res.json({ ok: true, unlocked: true }); } res.json({ ok: true, unlocked: false }); });
  app.post('/sto/api/core/lock/soft', requireSto, J, (req, res) => { const l = myUnlock(req); if (l) db.prepare('UPDATE sto_core_unlock SET expires_at=MIN(expires_at,?) WHERE id=?').run(Date.now() + 70000, l.unl.id); res.json({ ok: true }); });
  app.get('/sto/api/core/lock/state', requireSto, (req, res) => res.json(Object.assign({ ok: true }, L.state(req), { until: (L.info(req) || {}).until || null })));

  // ---- "Protected sections" settings ----
  const fresh = req => { const c = ctx.verify(req.cookies && req.cookies.sto_sess); return !!c && c.iat > 0 && Date.now() - c.iat < 10 * 60e3; };
  const secBoxes = on => PERMS.filter(p => p.money).concat([]).map(p => `<label class=chk style="display:flex;gap:10px;align-items:flex-start;margin:0 0 10px;font-weight:600"><input type=checkbox name=sec_${p.id} value=1 ${on.has(p.id) ? 'checked' : ''} style="width:auto;margin-top:3px"><span>${esc(p.t)}<small class=muted style="display:block;font-weight:400">${esc(p.d)}</small></span></label>`).join('');
  function protectPage(req, flash) {
    const t = req.sto.tenant, c = L.cfgOf(t.id), on = !!(c && c.enabled && c.pin_hash), l = L.info(req);
    let secs = new Set(LOCKABLE); if (on) { try { secs = new Set(JSON.parse(c.sections || '[]')); } catch { } }
    const ttlSel = v => `<select name=ttl style="max-width:260px">${(TTL_CHOICES.includes(+v) || !+v ? TTL_CHOICES : TTL_CHOICES.concat([+v]).sort((a, b) => a - b)).map(m => `<option value=${m} ${+v === m ? 'selected' : ''}>${m >= 120 ? m / 60 + ' \u0447' : m + ' \u043c\u0438\u043d\u0443\u0442'} \u0431\u0435\u0437 \u0434\u0435\u0439\u0441\u0442\u0432\u0438\u0439</option>`).join('')}</select>`;
    const log = db.prepare('SELECT * FROM sto_core_protect_log WHERE tenant_id=? ORDER BY id DESC LIMIT 12').all(t.id);
    const KIND = { unlock: 'Открыт замок', lock: 'Замок закрыт', fail: 'Неверный ПИН', set: 'ПИН задан', change: 'ПИН изменён', off: 'Защита отключена', reset: 'ПИН сброшен', save: 'Настройки сохранены' };
    const demoNote = t.is_demo ? `<div class=note style="margin-bottom:14px">${icon('info', 'sm')} Демо-кабинет: защита включена с ПИН-кодом <b>1234</b>, чтобы показать, как это работает.</div>` : '';
    const setup = `<div class=card><h2>Включить защиту</h2><p class=muted style="margin:0 0 14px">Если за вашим компьютером работает сотрудник, закройте деньги ПИН-кодом: даже в вашем открытом кабинете эти разделы не откроются без ПИН. Запись, наряды и подбор запчастей остаются доступны.</p><form method=post action=/sto/app/protect><input type=hidden name=action value=setup><div class=row><div><label>ПИН-код (4–8 цифр) или пароль (от 6 знаков)</label><input name=pin type=password autocomplete=new-password maxlength=64 required></div><div><label>Повторите</label><input name=pin2 type=password autocomplete=new-password maxlength=64 required></div></div><h3 style="margin:18px 0 10px;font-size:16px">Что закрыть ПИН-кодом</h3>${secBoxes(secs)}<p class=hint style="margin:0 0 14px">«Сотрудники», ключи доступа и сами настройки защиты закрываются всегда.</p><label>Когда блокировать</label>${ttlSel(15)}<p style="margin:16px 0 0"><button class=btn>${icon('lock')}Включить защиту</button></p></form></div>`;
    const manage = on ? `<div class=card><div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><span class="ico-box ok">${icon('shield')}</span><div class=grow style="flex:1;min-width:200px"><b>Защита включена</b><div class=muted style="font-size:14px">${l.unlocked ? 'Сейчас открыто для вас до ' + new Date((l.until || Date.now()) + 3 * 3600e3).toISOString().slice(11, 16) + ' (МСК), если не будет действий.' : 'Сейчас закрыто.'}</div></div>${l.unlocked ? `<form method=post action=/sto/app/protect><input type=hidden name=action value=lock><button class="btn ghost">${icon('lock')}Закрыть замок сейчас</button></form>` : ''}</div></div>
<div class=card style="margin-top:16px"><h2>Что закрыто</h2><form method=post action=/sto/app/protect><input type=hidden name=action value=save>${secBoxes(secs)}<label>Блокировать через</label>${ttlSel(c.ttl_min)}<p style="margin:16px 0 0"><button class=btn>Сохранить</button></p></form></div>
<div class=card style="margin-top:16px"><h2>Сменить ПИН</h2><form method=post action=/sto/app/protect><input type=hidden name=action value=change><div class=row><div><label>Текущий ПИН</label><input name=cur type=password autocomplete=off maxlength=64 required></div><div><label>Новый ПИН</label><input name=pin type=password autocomplete=new-password maxlength=64 required></div><div><label>Повторите новый</label><input name=pin2 type=password autocomplete=new-password maxlength=64 required></div></div><p style="margin:14px 0 0"><button class=btn>Сменить ПИН</button></p></form>
<hr style="margin:20px 0"><h3 style="margin:0 0 8px;font-size:16px">Отключить защиту</h3><form method=post action=/sto/app/protect onsubmit="return confirm('Отключить защиту? Все разделы снова откроются без ПИН.')"><input type=hidden name=action value=off><div class=row><div><label>Текущий ПИН</label><input name=cur type=password autocomplete=off maxlength=64 required></div></div><p style="margin:14px 0 0"><button class="btn danger">Отключить защиту</button></p></form></div>` : '';
    const reset = on ? `<div class=card style="margin-top:16px"><h2>Забыли ПИН</h2>${fresh(req) ? `<p class=muted>Вы вошли по новой ссылке входа, поэтому можете сбросить ПИН. Защита выключится, после этого задайте новый ПИН.</p><form method=post action=/sto/app/protect/reset onsubmit="return confirm('Сбросить ПИН?')"><button class="btn danger">Сбросить ПИН</button></form>` : `<p class=muted style="margin:0">Сбросить ПИН может только владелец: попросите менеджера ALPARTA выдать новую ссылку входа, перейдите по ней и вернитесь на эту страницу. Сотрудник со старой сессией сбросить ПИН не сможет.</p>`}</div>` : '';
    const lg = log.length ? `<div class=card style="margin-top:16px"><h2>Журнал</h2><div class=tw><table><tr><th>Когда (UTC)</th><th>Событие</th><th>Кто</th><th>IP</th></tr>${log.map(r => `<tr><td>${esc(r.at)}</td><td>${esc(KIND[r.kind] || r.kind)}</td><td>${esc(r.who || '')}</td><td>${esc(r.ip || '')}</td></tr>`).join('')}</table></div></div>` : '';
    return shell(req, { title: 'Защищённые разделы', active: 'admin', body: `<div class=pagehead><div><h1>Защищённые разделы</h1><p class=muted>ПИН-код для общего компьютера: бухгалтерия, статьи, зарплата, закупка и деньги на главной открываются только после ввода ПИН.</p></div></div>${demoNote}${flash || ''}${on ? manage : setup}${reset}${lg}` });
  }
  const secsFrom = b => LOCKABLE.filter(id => b['sec_' + id]);
  const ttlFrom = b => TTL_CHOICES.includes(+b.ttl) ? +b.ttl : 15;
  app.get('/sto/app/protect', requireOwner, (req, res) => html(res, protectPage(req)));
  app.post('/sto/app/protect', requireOwner, (req, res) => {
    const s = req.sto, tid = s.tenantId, b = req.body || {}, c = L.cfgOf(tid), on = !!(c && c.enabled && c.pin_hash), who = s.name;
    const err = m => html(res, protectPage(req, `<div class=err>${esc(m)}</div>`)), ok = m => { req._lk = null; return html(res, protectPage(req, `<div class=ok style="word-break:normal">${esc(m)}</div>`)); };
    const act = String(b.action || '');
    const newUnlock = (cfg) => { const t = Date.now(), id = require('crypto').randomBytes(24).toString('base64url'); db.prepare('INSERT INTO sto_core_unlock(id,tenant_id,staff_id,pin_ver,expires_at,abs_exp,created_at) VALUES(?,?,?,?,?,?,?)').run(id, tid, s.userId, cfg.pin_ver, t + (cfg.ttl_min || 15) * 60000, t + 8 * 3600e3, t); res.cookie('sto_unl', id, cookieOpts); req.cookies = Object.assign({}, req.cookies, { sto_unl: id }); };
    if (act === 'setup') {
      if (on) return err('Защита уже включена');
      const pin = String(b.pin || ''), p2 = String(b.pin2 || ''); if (pin !== p2) return err('ПИН-коды не совпадают'); if (!L.pinOk(pin)) return err('ПИН: 4–8 цифр или пароль от 6 знаков');
      db.prepare('INSERT INTO sto_core_protect(tenant_id,pin_hash,enabled,sections,ttl_min,pin_ver,updated_by) VALUES(?,?,1,?,?,1,?) ON CONFLICT(tenant_id) DO UPDATE SET pin_hash=excluded.pin_hash,enabled=1,sections=excluded.sections,ttl_min=excluded.ttl_min,fails=0,wait_until=0,pin_ver=pin_ver+1,updated_by=excluded.updated_by,updated_at=datetime(\'now\')').run(tid, L.hashPin(pin), JSON.stringify(secsFrom(b)), ttlFrom(b), who);
      L.logEv(tid, 'set', who, req); newUnlock(L.cfgOf(tid)); return ok('ПИН задан, защита включена. Сейчас раздел открыт для вас; закроется после бездействия или по кнопке с замком в шапке.');
    }
    if (!on) return err('Защита не включена');
    if (act === 'save') { db.prepare("UPDATE sto_core_protect SET sections=?, ttl_min=?, updated_by=?, updated_at=datetime('now') WHERE tenant_id=?").run(JSON.stringify(secsFrom(b)), ttlFrom(b), who, tid); L.logEv(tid, 'save', who, req); return ok('Сохранено'); }
    if (act === 'lock') { const l = L.info(req); if (l.unl) db.prepare('DELETE FROM sto_core_unlock WHERE id=?').run(l.unl.id); res.clearCookie('sto_unl', { path: '/' }); L.logEv(tid, 'lock', who, req); return res.redirect('/sto/app/'); }
    if (act === 'change' || act === 'off') {
      if (c.wait_until > Date.now()) return err('Слишком много неверных попыток, подождите.');
      if (!L.checkPin(String(b.cur || ''), c.pin_hash)) { const f = (c.fails || 0) + 1, wait = f >= 5 ? Math.min(3600, 30 * 2 ** (f - 5)) : 0; db.prepare('UPDATE sto_core_protect SET fails=?, wait_until=? WHERE tenant_id=?').run(f, wait ? Date.now() + wait * 1000 : 0, tid); L.logEv(tid, 'fail', who, req); if (f % 5 === 0) ctx.notify(tid, `Внимание: в кабинете «${s.tenant.name}» несколько раз неверно введён текущий ПИН при смене настроек защиты.`); return err('Неверный текущий ПИН'); }
      if (act === 'off') { db.prepare("UPDATE sto_core_protect SET enabled=0, pin_hash=NULL, pin_ver=pin_ver+1, fails=0, wait_until=0, updated_by=?, updated_at=datetime('now') WHERE tenant_id=?").run(who, tid); res.clearCookie('sto_unl', { path: '/' }); L.logEv(tid, 'off', who, req); req._lk = null; return html(res, protectPage(req, '<div class=ok>Защита отключена</div>')); }
      const pin = String(b.pin || ''); if (pin !== String(b.pin2 || '')) return err('Новые ПИН-коды не совпадают'); if (!L.pinOk(pin)) return err('ПИН: 4–8 цифр или пароль от 6 знаков');
      db.prepare("UPDATE sto_core_protect SET pin_hash=?, pin_ver=pin_ver+1, fails=0, wait_until=0, updated_by=?, updated_at=datetime('now') WHERE tenant_id=?").run(L.hashPin(pin), who, tid); L.logEv(tid, 'change', who, req); newUnlock(L.cfgOf(tid)); return ok('ПИН изменён. Все прежние разблокировки сброшены.');
    }
    err('Неизвестное действие');
  });
  // PIN reset: only the owner with a "fresh" session (logged in by a new code/link no more than 10 minutes ago); an employee with an old session cannot
  app.post('/sto/app/protect/reset', requireSto, (req, res) => {
    if (!['owner', 'admin'].includes(req.sto.role) || !fresh(req)) return res.status(403).type('html').send(ctx.gatePage({ title: 'Сброс ПИН недоступен', text: 'Сбросить ПИН можно только сразу после входа по новой ссылке владельца. Попросите менеджера ALPARTA выдать ссылку.', actions: [{ href: '/sto/app/', t: 'На главную' }] }));
    db.prepare("UPDATE sto_core_protect SET enabled=0, pin_hash=NULL, pin_ver=pin_ver+1, fails=0, wait_until=0, updated_by=?, updated_at=datetime('now') WHERE tenant_id=?").run('сброс по новой ссылке', req.sto.tenantId);
    L.logEv(req.sto.tenantId, 'reset', req.sto.name, req); res.clearCookie('sto_unl', { path: '/' }); res.redirect('/sto/app/protect');
  });
  app.post('/admin/sto/t/:id/protect-reset', ctx.requireAdmin, (req, res) => {
    const tid = +req.params.id; db.prepare("UPDATE sto_core_protect SET enabled=0, pin_hash=NULL, pin_ver=pin_ver+1, fails=0, wait_until=0, updated_by='админ ALPARTA', updated_at=datetime('now') WHERE tenant_id=?").run(tid);
    L.logEv(tid, 'reset', 'админ ALPARTA', req); res.redirect('/admin/sto/t/' + tid);
  });

  // ---- staff permissions ----
  const GROUPS = ['Клиенты и наряды', 'Склад и запчасти', 'Деньги', 'Остальное'];
  function permsPage(req, s, flash) {
    const cur = L.permSet(s.role, s.perms), tpls = Object.entries(L.TPL).filter(([k]) => k !== 'owner');
    const groups = GROUPS.map(g => `<div class=card style="margin-bottom:14px"><h2 style="margin-bottom:12px">${esc(g)}</h2>${PERMS.filter(p => p.g === g).map(p => `<label style="display:flex;gap:10px;align-items:flex-start;margin:0 0 12px;font-weight:600;cursor:pointer"><input type=checkbox name=p_${p.id} value=1 ${cur.has(p.id) ? 'checked' : ''} style="width:auto;margin-top:3px"><span>${esc(p.t)}${p.money ? ` <span class="bd warn" style="margin-left:4px">деньги</span>` : ''}<small class=muted style="display:block;font-weight:400">${esc(p.d)}</small></span></label>`).join('')}</div>`).join('');
    const tplData = esc(JSON.stringify(Object.fromEntries(tpls.map(([k, v]) => [k, v.perms]))));
    return shell(req, { title: 'Права: ' + s.name, active: 'staff', body: `<p style="margin:0 0 8px"><a href=/sto/app/staff>← Сотрудники</a></p><div class=pagehead><div><h1>Права: ${esc(s.name)}</h1><p class=muted>Отметьте, что видит и открывает сотрудник. Проверка идёт на сервере: без права раздел не откроется и по прямой ссылке. Владелец всегда видит всё.</p></div></div>${flash || ''}
<form method=post action=/sto/app/staff/${s.id}/perms id=pf data-tpls="${tplData}"><div class=card style="margin-bottom:14px"><h2 style="margin-bottom:10px">Шаблон роли</h2><div style="display:flex;gap:8px;flex-wrap:wrap" id=tpls>${tpls.map(([k, v]) => `<button type=button class="btn ghost sm${s.tpl === k ? ' on' : ''}" data-tpl="${k}" title="${esc(v.note)}">${esc(v.name)}</button>`).join('')}</div><input type=hidden name=tpl id=tplv value="${esc(s.tpl || (s.role === 'master' ? 'master' : 'custom'))}"><p class=hint style="margin:12px 0 0">Шаблон только расставляет галочки. Дальше их можно править вручную. «Мастер» видит только свои наряды.</p></div>${groups}<p style="margin:0 0 30px"><button class=btn>Сохранить права</button> <a class="btn ghost" href=/sto/app/staff>Отмена</a></p></form>
<script>(function(){var f=document.getElementById('pf'),T=JSON.parse(f.dataset.tpls);document.getElementById('tpls').addEventListener('click',function(e){var b=e.target.closest('[data-tpl]');if(!b)return;var k=b.dataset.tpl;document.getElementById('tplv').value=k;f.querySelectorAll('input[type=checkbox]').forEach(function(c){c.checked=T[k].indexOf(c.name.slice(2))>=0});document.querySelectorAll('#tpls .btn').forEach(function(x){x.classList.toggle('on',x===b)})});f.addEventListener('change',function(e){if(e.target.type==='checkbox')document.getElementById('tplv').value='custom'})})();</script>` });
  }
  const staffOf = req => db.prepare('SELECT * FROM sto_core_staff WHERE id=? AND tenant_id=? AND active=1').get(+req.params.id, req.sto.tenantId);
  app.get('/sto/app/staff/:id/perms', requireOwner, (req, res) => { const s = staffOf(req); if (!s || s.role === 'owner') return res.redirect('/sto/app/staff'); html(res, permsPage(req, s)); });
  app.post('/sto/app/staff/:id/perms', requireOwner, (req, res) => {
    const s = staffOf(req); if (!s || s.role === 'owner') return res.redirect('/sto/app/staff');
    const b = req.body || {}, perms = ALL.filter(id => b['p_' + id]), r = L.roleFor(String(b.tpl || 'custom'), perms);
    db.prepare('UPDATE sto_core_staff SET role=?, perms=?, tpl=? WHERE id=?').run(r.role, JSON.stringify(r.perms), r.tpl, s.id);
    try { ctx.core.syncCrm(req.sto.tenantId); } catch { }
    L.logEv(req.sto.tenantId, 'save', 'права: ' + s.name, req);
    html(res, permsPage(req, db.prepare('SELECT * FROM sto_core_staff WHERE id=?').get(s.id), '<div class=ok style="word-break:normal">Права сохранены. Действуют сразу.</div>'));
  });
}

module.exports = { PERMS, TPL, ALL, LABEL, LOCKABLE, MASTER_OK, permSet, roleFor, classify, strip, hashPin, checkPin, make, mount };
