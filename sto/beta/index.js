// ALPARTA STO - BETA module. The shop module is open to everyone as a beta, free until the end-date set in config.
// The end date of the free period lives ONLY in sto/beta/config.json (free_until). After the date access is NOT closed and billing is not enabled automatically.
// Rollback: sto/disabled.json {"beta":true} or STO_DISABLE=beta (the /sto/start entry closes, banner and feedback disappear; existing cabinets keep working).
const fs = require('fs'), path = require('path');
const CFG_FILE = path.join(__dirname, 'config.json');
const cfg = () => { try { return Object.assign({ enabled: true, beta: true, free_until: '2026-12-31T23:59:59+03:00' }, JSON.parse(fs.readFileSync(CFG_FILE, 'utf8'))); } catch { return { enabled: true, beta: true, free_until: '2026-12-31T23:59:59+03:00' }; } };
const fmtDate = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', year: 'numeric' }); };
const KINDS = { idea: 'Идея', bug: 'Ошибка', question: 'Вопрос', other: 'Другое' };
module.exports = {
  name: 'beta',
  api: {},
  mount(app, ctx) {
    const { db, esc, requireSto, requireAdmin, state } = ctx;
    db.exec(`CREATE TABLE IF NOT EXISTS sto_feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER, staff_id INTEGER, user_name TEXT, tenant_name TEXT, kind TEXT DEFAULT 'other', text TEXT NOT NULL, page TEXT, contact TEXT, status TEXT DEFAULT 'new', created_at TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS sto_feedback_st ON sto_feedback(status, id);`);
    try { db.prepare('ALTER TABLE sto_core_tenants ADD COLUMN user_id INTEGER').run(); } catch { }
    try { db.prepare('CREATE INDEX IF NOT EXISTS sto_core_tenants_user ON sto_core_tenants(user_id)').run(); } catch { }
    const api = module.exports.api;
    api.config = cfg;
    api.isFree = () => true;   // shop billing does not exist; after free_until the decision is made manually (nothing turns on by itself)
    api.freeUntilText = () => fmtDate(cfg().free_until);
    const MODS = { crm: 1, wo: 1, parts: 1, acc: 1, bot: 1, team: 1, assist: 1, book: 1 };

    // ---- badge and banner in the shop cabinet (called from core.shell) ----
    ctx.betaBadge = () => cfg().beta ? '<span class="bd info" style="margin-left:8px;font-size:11px;letter-spacing:.4px;text-transform:uppercase;vertical-align:middle" title="Модуль в разработке">бета</span>' : '';
    ctx.betaBanner = req => {
      const c = cfg(); if (!c.beta) return '';
      const until = fmtDate(c.free_until);
      return `<div id=betabar style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;background:var(--info-bg,#e8f0fe);border:1px solid var(--line);border-radius:12px;padding:10px 14px;margin:0 0 16px;font-size:14px"><span class="bd info" style="font-size:11px;text-transform:uppercase">бета</span><span style="flex:1;min-width:220px">Модуль в разработке, бесплатно до Нового года${until ? ' (до ' + esc(until) + ')' : ''}. Будем рады обратной связи.</span><button type=button class="btn sm" onclick="document.getElementById('fbdlg').showModal()">Оставить отзыв</button></div>
<dialog id=fbdlg style="border:1px solid var(--line);border-radius:14px;padding:20px;max-width:460px;width:92%;background:var(--bg,#fff);color:inherit"><form id=fbform method=dialog style="display:grid;gap:10px"><h2 style="margin:0">Отзыв о модуле СТО</h2><p class=muted style="margin:0">Что не получилось, чего не хватает, что понравилось. Читаем всё.</p><select name=kind>${Object.entries(KINDS).map(([k, v]) => `<option value=${k}>${v}</option>`).join('')}</select><textarea name=text rows=5 maxlength=3000 required placeholder="Ваш отзыв" style="width:100%"></textarea><input name=contact maxlength=120 placeholder="Как с вами связаться (необязательно)"><div id=fbmsg class=muted></div><div style="display:flex;gap:8px;justify-content:flex-end"><button type=button class="btn ghost" onclick="document.getElementById('fbdlg').close()">Закрыть</button><button class=btn type=submit>Отправить</button></div></form></dialog>
<script>(function(){var f=document.getElementById('fbform');if(!f)return;f.addEventListener('submit',function(e){e.preventDefault();var m=document.getElementById('fbmsg');var d=new URLSearchParams(new FormData(f));d.set('page',location.pathname);fetch('/sto/api/beta/feedback',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:d,credentials:'same-origin'}).then(function(r){return r.json()}).then(function(j){if(j&&j.ok){m.textContent='Спасибо! Отзыв отправлен.';f.reset();setTimeout(function(){document.getElementById('fbdlg').close();m.textContent=''},1200)}else m.textContent=(j&&j.error)||'Не отправилось, попробуйте ещё раз'}).catch(function(){m.textContent='Нет связи'})})})();</script>`;
    };

    // ---- feedback ----
    const rl = new Map();
    app.post('/sto/api/beta/feedback', requireSto, (req, res) => {
      const s = req.sto, now = Date.now(), k = s.tenantId + ':' + s.userId, a = (rl.get(k) || []).filter(t => now - t < 3600e3);
      if (a.length >= 20) return res.status(429).json({ ok: false, error: 'Слишком много отзывов за час' }); a.push(now); rl.set(k, a);
      const b = req.body || {}, text = String(b.text || '').trim().slice(0, 3000); if (text.length < 3) return res.status(400).json({ ok: false, error: 'Напишите пару слов' });
      const kind = KINDS[b.kind] ? b.kind : 'other';
      db.prepare('INSERT INTO sto_feedback (tenant_id, staff_id, user_name, tenant_name, kind, text, page, contact) VALUES (?,?,?,?,?,?,?,?)').run(s.tenantId, s.userId || null, String(s.name || '').slice(0, 80), String(s.tenant.name || '').slice(0, 100), kind, text, String(b.page || '').slice(0, 200), String(b.contact || '').slice(0, 120));
      res.json({ ok: true });
    });
    const adminStyle = `<style>${require('../core/index.js').CSS_ADMIN}</style>`;
    app.get('/admin/sto/feedback', requireAdmin, (req, res) => {
      const st = ['new', 'done'].includes(req.query.s) ? req.query.s : '', kd = KINDS[req.query.k] ? req.query.k : '';
      const w = [], p = []; if (st) { w.push('status=?'); p.push(st); } if (kd) { w.push('kind=?'); p.push(kd); }
      const rows = db.prepare(`SELECT * FROM sto_feedback ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY id DESC LIMIT 300`).all(...p);
      const cnt = db.prepare("SELECT count(*) n FROM sto_feedback WHERE status='new'").get().n;
      const f = (label, q, on) => `<a class="btn ${on ? '' : 'ghost '}sm" href="/admin/sto/feedback${q}">${label}</a>`;
      const body = `<p style="margin:0 0 8px"><a href=/admin/sto>← Все кабинеты</a></p><h1 style="margin:0 0 4px">Фидбэк СТО (бета) ${cnt ? `<span class="badge o">${cnt} новых</span>` : ''}</h1><p class=muted style="margin:0 0 14px">Отзывы из кабинетов СТО. Бесплатный период до ${esc(fmtDate(cfg().free_until))} (настройка: sto/beta/config.json).</p>
<p style="margin:0 0 14px">${f('Все', '', !st && !kd)} ${f('Новые', '?s=new', st === 'new')} ${f('Обработанные', '?s=done', st === 'done')} &nbsp; ${Object.entries(KINDS).map(([k, v]) => f(v, '?k=' + k + (st ? '&s=' + st : ''), kd === k)).join(' ')}</p>
<div class=card><div class=tw><table><tr><th>№</th><th>Когда (UTC)</th><th>Кабинет / кто</th><th>Тип</th><th>Отзыв</th><th>Страница</th><th></th></tr>${rows.map(r => `<tr style="${r.status === 'done' ? 'opacity:.55' : ''}"><td>${r.id}</td><td>${esc(r.created_at)}</td><td><b>${esc(r.tenant_name || '')}</b><br>${esc(r.user_name || '')}${r.contact ? '<br>' + esc(r.contact) : ''}</td><td>${esc(KINDS[r.kind] || r.kind)}</td><td style="white-space:pre-wrap;max-width:460px">${esc(r.text)}</td><td>${esc(r.page || '')}</td><td>${r.status === 'new' ? `<form method=post action="/admin/sto/feedback/${r.id}/done"><button class="btn ghost sm">Обработано</button></form>` : 'обработано'}</td></tr>`).join('') || '<tr><td colspan=7>Пока нет отзывов</td></tr>'}</table></div></div>`;
      res.type('html').send(ctx.layout('Фидбэк СТО', adminStyle + body, req.user, '/admin/sto'));
    });
    app.post('/admin/sto/feedback/:id/done', requireAdmin, (req, res) => { db.prepare("UPDATE sto_feedback SET status='done' WHERE id=?").run(+req.params.id || 0); res.redirect('/admin/sto/feedback'); });

    // ---- open shop cabinet registration for any ALPARTA customer (login via /lk/sto or /sto/start) ----
    const page = (inner, title = 'Открыть кабинет СТО') => `<!doctype html><html lang=ru><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><meta name=robots content="noindex,nofollow"><title>${esc(title)} — ALPARTA для СТО</title><link rel=icon href=/mark.png>${ctx.THEME_JS}${ctx.DS_HEAD()}</head><body>${ctx.ICONS.sprite()}<div style="padding:18px"><a class=logo href=/sto/ style="display:inline-flex;gap:8px;align-items:center"><img src=/mark.png height=30 alt=""><img src=/word-sm.png height=17 alt=ALPARTA></a></div><div class=gate><div class=card style="max-width:480px;margin:0 auto">${inner}</div></div></body></html>`;
    const enter = (req, res, t) => {
      let s = db.prepare("SELECT * FROM sto_core_staff WHERE tenant_id=? AND role='owner' AND active=1 ORDER BY id LIMIT 1").get(t.id);
      if (!s) { const id = ctx.core.addStaff(t.id, { name: req.user.name || req.user.email.split('@')[0], role: 'owner' }); s = { id, role: 'owner' }; }
      db.prepare("UPDATE sto_core_staff SET last_login=datetime('now') WHERE id=?").run(s.id);
      ctx.setSession(res, { tid: t.id, sid: s.id, role: 'owner' }); res.redirect('/sto/app/');
    };
    const mine = u => db.prepare('SELECT id FROM sto_core_tenants WHERE user_id=? AND active=1 ORDER BY id LIMIT 1').get(u.id);
    const start = (req, res) => {
      const c = cfg();
      if (!req.user) return res.redirect('/login?next=' + encodeURIComponent('/sto/start'));
      const m = mine(req.user); if (m) return enter(req, res, ctx.core.getTenant(m.id));
      if (!c.enabled) return res.status(403).type('html').send(page('<h1 style="font-size:22px">Открытие новых кабинетов приостановлено</h1><p class=muted>Попробуйте позже.</p>'));
      const u = req.user;
      res.type('html').send(page(`<h1 style="font-size:22px">Кабинет СТО <span class="bd info" style="font-size:11px;text-transform:uppercase">бета</span></h1><p class=muted>Модуль в разработке, бесплатно до Нового года. Склад с проценкой, запись по постам, заказ-наряды, бухгалтерия, напоминания о ТО. Будем рады отзывам.</p><form method=post action=/sto/start style="display:grid;gap:10px"><label>Название СТО<input name=name required maxlength=100 value="${esc(u.company || '')}" placeholder="Например, АвтоМастер"></label><label>Город<input name=city maxlength=60></label><label>Телефон<input name=phone maxlength=40 value="${esc(u.phone || '')}"></label><button class=btn>Открыть кабинет</button></form>`));
    };
    app.get('/sto/start', start);
    app.get('/lk/sto', (req, res) => req.user ? res.redirect('/sto/start') : res.redirect('/login?next=' + encodeURIComponent('/sto/start')));
    app.post('/sto/start', (req, res) => {
      if (!req.user) return res.redirect('/login?next=' + encodeURIComponent('/sto/start'));
      if (!cfg().enabled) return res.status(403).send('Приостановлено');
      let m = mine(req.user);
      if (!m) {
        const b = req.body || {}, name = String(b.name || '').trim().slice(0, 100) || (req.user.company || req.user.name || req.user.email.split('@')[0]);
        const id = ctx.core.createTenant({ name, city: String(b.city || '').slice(0, 60), phone: String(b.phone || req.user.phone || '').slice(0, 40), plan: 'beta', modules: MODS });
        db.prepare('UPDATE sto_core_tenants SET user_id=? WHERE id=?').run(req.user.id, id);
        ctx.core.addStaff(id, { name: String(req.user.name || req.user.company || req.user.email.split('@')[0]).slice(0, 80), role: 'owner' });
        console.log('[sto-beta] новый кабинет', id, 'user', req.user.id);
        m = { id };
      }
      enter(req, res, ctx.core.getTenant(m.id));
    });
  }
};
