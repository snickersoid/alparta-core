"use strict";
// ALPARTA for service stations — TEAM module: mechanic app (Telegram Mini App + PWA) and team chat.
// App roles: manager / receiver (service advisor) / mechanic. Stored in sto_team_roles,
// by default: core owner/admin -> manager, master -> mechanic. Contract: module.exports={name,mount(app,ctx),api}.
// Rollback: add "team":true to sto/disabled.json (or STO_DISABLE=team) and restart the app.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const migrate = require('./schema');
const createOrders = require('./orders');

const DIR = __dirname, UP = path.join(DIR, 'uploads');
const MIME_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'application/pdf': 'pdf' };
const ROLE_TITLE = { manager: 'Руководитель', receiver: 'Мастер-приёмщик', mechanic: 'Механик' };
const CHECK = {
  accept: [['Кузов', [['bumper_f', 'Передний бампер'], ['hood', 'Капот'], ['glass', 'Лобовое стекло'], ['side_l', 'Левый борт и двери'], ['side_r', 'Правый борт и двери'], ['bumper_r', 'Задний бампер, багажник'], ['roof', 'Крыша'], ['wheels', 'Диски и колёса']]],
    ['Салон и комплектность', [['dash', 'Приборная панель: ошибки, лампы'], ['fuel', 'Уровень топлива'], ['kit', 'Запаска, домкрат, аптечка'], ['docs', 'Документы, ключи'], ['things', 'Личные вещи, ценности']]]],
  inspect: [['Двигатель и жидкости', [['oil', 'Масло двигателя'], ['coolant', 'Охлаждающая жидкость'], ['brakef', 'Тормозная жидкость'], ['leaks', 'Течи, потение'], ['belts', 'Ремни и ролики']]],
    ['Ходовая и тормоза', [['pads', 'Тормозные колодки и диски'], ['susp', 'Подвеска'], ['steer', 'Рулевое управление'], ['tires', 'Шины: протектор, давление']]],
    ['Электрика', [['batt', 'АКБ'], ['lights', 'Освещение']]]],
};
const STATES = ['ok', 'warn', 'bad', 'na'];
const KINDS = ['before', 'after', 'damage', 'other'];

module.exports = {
  name: 'team',
  api: {},
  mount(app, ctx) {
    const express = require('express');
    const multer = require('multer');
    const db = ctx.db, esc = ctx.esc;
    migrate(db); fs.mkdirSync(UP, { recursive: true });
    const orders = createOrders(ctx);
    const json = express.json({ limit: '256kb' });
    const BASE = String(ctx.BASE_URL || process.env.BASE_URL || 'https://alparta.ru');
    const tz = orders.tzDate;
    const bad = (res, msg, code = 400) => res.status(code).json({ ok: false, error: msg });

    // ---------- roles ----------
    const roleOf = (t, staffId, coreRole) => {
      if (coreRole === 'owner' || coreRole === 'admin') return 'manager';
      const r = db.prepare('SELECT app_role FROM sto_team_roles WHERE tenant_id=? AND staff_id=?').get(t, staffId);
      return r ? r.app_role : 'mechanic';
    };
    const staffList = t => db.prepare('SELECT id,name,role,tg_id,phone,active FROM sto_core_staff WHERE tenant_id=? AND active=1 ORDER BY CASE role WHEN \'owner\' THEN 0 ELSE 1 END,id').all(t)
      .map(s => ({ id: s.id, name: s.name, phone: s.phone || '', tg: !!s.tg_id, app_role: roleOf(t, s.id, s.role) }));
    const me = req => ({ id: req.sto.userId, name: req.sto.name, app_role: roleOf(req.sto.tenantId, req.sto.userId, req.sto.role), core_role: req.sto.role });
    const noMoney = x => Array.isArray(x) ? x.map(noMoney) : (x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([k]) => !(k === 'price' && 'ref' in x && 'kind' in x)).map(([k, v]) => [k, noMoney(v)])) : x);
    const guard = (req, res, next) => ctx.requireSto(req, res, () => { req.me = me(req); if (req.me.app_role === 'mechanic') { const j = res.json.bind(res); res.json = b => j(noMoney(b)); } next(); });   // audit fix: a mechanic does not see the work-order amount
    const only = (...roles) => (req, res, next) => roles.includes(req.me.app_role) ? next() : bad(res, 'Недостаточно прав', 403);
    const isLead = u => u.app_role !== 'mechanic';
    const canSeeOrder = (req, o) => o && (isLead(req.me) || o.assignee_id === req.me.id);
    const mustOrder = (req, res) => {
      const o = orders.get(req.sto.tenantId, String(req.params.ref || '')); if (!o) { bad(res, 'Наряд не найден', 404); return null; }
      if (!canSeeOrder(req, o)) { bad(res, 'Нет доступа к наряду', 403); return null; } return o;
    };

    // ---------- Telegram notifications (plain text via the STO bot; without a token, log only) ----------
    const botToken = () => process.env.STO_BOT_TOKEN || '';
    async function notifyStaff(t, ids, text, opts = {}) {
      for (const id of [...new Set(ids)].filter(Boolean)) {
        try {
          const s = db.prepare('SELECT tg_id FROM sto_core_staff WHERE id=? AND tenant_id=? AND active=1').get(id, t); if (!s) continue;
          let status = 'skipped';
          if (s.tg_id && botToken() && !ctx.getTenant(t).is_demo) {
            const body = { chat_id: s.tg_id, text: String(text).slice(0, 3800), disable_web_page_preview: true };
            if (BASE.startsWith('https')) body.reply_markup = { inline_keyboard: [[{ text: 'Открыть приложение', web_app: { url: BASE + '/sto/m/' + (opts.hash || '') } }]] };
            const r = await fetch(`https://api.telegram.org/bot${botToken()}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
            status = r && r.ok ? 'sent' : 'error';
          }
          db.prepare('INSERT INTO sto_team_notif(tenant_id,staff_id,text,status) VALUES(?,?,?,?)').run(t, id, String(text).slice(0, 500), status);
        } catch (e) { console.error('[team] notify', e.message); }
      }
    }
    const leads = (t, exceptId) => staffList(t).filter(s => s.app_role !== 'mechanic' && s.id !== exceptId).map(s => s.id);
    const orderLabel = o => `${o.plate || o.car || o.ref}${o.title ? ' · ' + o.title : ''}`.slice(0, 90);

    // ---------- chat ----------
    const sysMsg = (t, chat, text) => db.prepare('INSERT INTO sto_team_msgs(tenant_id,chat,staff_id,text,sys) VALUES(?,?,?,?,1)').run(t, chat, null, text).lastInsertRowid;
    function parseMentions(t, text) {
      const out = [];
      for (const s of staffList(t)) {
        const first = s.name.split(/[\s(]/)[0].toLowerCase();
        if (first.length > 2 && new RegExp('@' + first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![а-яёa-z])', 'i').test(text)) out.push(s.id);
      }
      return out;
    }
    const chatOk = (req, chat) => chat === 'general' || (/^[abw]\d+$/.test(chat) && (() => { const o = orders.get(req.sto.tenantId, chat); return o && canSeeOrder(req, o); })());
    const mediaFor = (t, ids) => ids.length ? db.prepare(`SELECT id,msg_id,kind,mime,size,orig,ref FROM sto_team_media WHERE tenant_id=? AND msg_id IN (${ids.map(() => '?').join(',')})`).all(t, ...ids) : [];
    function postMessage(req, chat, text, mediaIds) {
      const t = req.sto.tenantId, ment = parseMentions(t, text);
      const id = db.prepare('INSERT INTO sto_team_msgs(tenant_id,chat,staff_id,text,mentions) VALUES(?,?,?,?,?)').run(t, chat, req.me.id, text, JSON.stringify(ment)).lastInsertRowid;
      for (const m of mediaIds || []) db.prepare('UPDATE sto_team_media SET msg_id=? WHERE id=? AND tenant_id=?').run(id, m, t);
      db.prepare('INSERT INTO sto_team_reads(tenant_id,staff_id,chat,last_id) VALUES(?,?,?,?) ON CONFLICT(tenant_id,staff_id,chat) DO UPDATE SET last_id=MAX(last_id,excluded.last_id)').run(t, req.me.id, chat, id);
      // notifications: to mentioned users; in a work-order chat also to the assignee
      let to = ment.filter(x => x !== req.me.id), where = chat === 'general' ? 'общий чат' : 'наряд ' + chat;
      if (chat !== 'general') { const o = orders.get(t, chat); if (o) { where = orderLabel(o); if (o.assignee_id && o.assignee_id !== req.me.id) to.push(o.assignee_id); } }
      const snip = (text || (mediaIds && mediaIds.length ? '[вложение]' : '')).slice(0, 200);
      notifyStaff(t, to, `${req.me.name} (${where}): ${snip}`, { hash: chat === 'general' ? '#chat' : '#order/' + chat });
      return id;
    }
    const msgsOut = (t, rows) => { const med = mediaFor(t, rows.map(r => r.id)); return rows.map(r => ({ id: r.id, staff_id: r.staff_id, text: r.text, sys: !!r.sys, ts: r.ts, mentions: JSON.parse(r.mentions || '[]'), media: med.filter(m => m.msg_id === r.id) })); };

    // ---------- file upload ----------
    const upload = multer({
      storage: multer.diskStorage({
        destination: (req, f, cb) => { const d = path.join(UP, String(req.sto.tenantId)); fs.mkdirSync(d, { recursive: true }); cb(null, d); },
        filename: (req, f, cb) => cb(null, crypto.randomBytes(12).toString('hex') + '.' + (MIME_EXT[f.mimetype] || 'bin')),
      }),
      limits: { fileSize: 80 * 1024 * 1024, files: 6 },
      fileFilter: (req, f, cb) => cb(null, !!MIME_EXT[f.mimetype]),
    });
    const saveFiles = (req, ref, kind, note, files) => (files || []).map(f => db.prepare('INSERT INTO sto_team_media(tenant_id,ref,staff_id,kind,mime,size,file,orig,note) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(req.sto.tenantId, ref, req.me.id, KINDS.includes(kind) ? kind : 'other', f.mimetype, f.size, path.join(String(req.sto.tenantId), f.filename), String(f.originalname || '').slice(0, 120), String(note || '').slice(0, 300)).lastInsertRowid);
    const up = (req, res, next) => guard(req, res, () => upload.array('files', 6)(req, res, err => (req.body = req.body || {}, err) ? bad(res, err.code === 'LIMIT_FILE_SIZE' ? 'Файл больше 80 МБ' : 'Ошибка загрузки: ' + err.message) : next()));

    // ================= API =================
    const A = '/sto/api/team';
    app.get(A + '/me', guard, (req, res) => {
      const t = req.sto.tenantId, tn = req.sto.tenant;
      res.json({ ok: true, me: req.me, roleTitle: ROLE_TITLE[req.me.app_role], tenant: { id: t, name: tn.name, city: tn.city, demo: !!tn.is_demo }, staff: staffList(t), today: tz(),
        canSwitch: !!(tn.is_demo && ctx.stoAdminUser(req)), tgBot: !!botToken(), tgBound: !!(db.prepare('SELECT tg_id FROM sto_core_staff WHERE id=?').get(req.me.id) || {}).tg_id, checklists: CHECK, statuses: orders.STAT, roleTitles: ROLE_TITLE });
    });

    // --- work orders ---
    const decorate = (t, o) => {
      const tm = db.prepare('SELECT COALESCE(SUM(CASE WHEN stopped_at IS NULL THEN CAST((julianday(\'now\')-julianday(started_at))*86400 AS INTEGER) ELSE sec END),0) s FROM sto_team_timers WHERE tenant_id=? AND ref=?').get(t, o.ref).s;
      const run = db.prepare('SELECT staff_id,started_at FROM sto_team_timers WHERE tenant_id=? AND ref=? AND stopped_at IS NULL').get(t, o.ref);
      const cnt = db.prepare('SELECT (SELECT COUNT(*) FROM sto_team_media WHERE tenant_id=? AND ref=?) media, (SELECT COUNT(*) FROM sto_team_partreq WHERE tenant_id=? AND ref=? AND status IN (\'new\',\'ordered\')) preq, (SELECT COUNT(*) FROM sto_team_extras WHERE tenant_id=? AND ref=? AND status=\'pending\') extras').get(t, o.ref, t, o.ref, t, o.ref);
      return Object.assign({}, o, { fact_sec: tm, running: run ? { staff_id: run.staff_id, since: run.started_at } : null, counts: cnt });
    };
    app.get(A + '/orders', guard, (req, res) => {
      const t = req.sto.tenantId, date = /^\d{4}-\d\d-\d\d$/.test(req.query.date || '') ? req.query.date : tz();
      const all = isLead(req.me) && req.query.scope !== 'mine';
      const list = orders.list(t, { date, staffId: req.me.id, all }).map(o => decorate(t, o));
      res.json({ ok: true, date, scope: all ? 'all' : 'mine', orders: list });
    });
    app.get(A + '/order/:ref', guard, (req, res) => {
      const o = mustOrder(req, res); if (!o) return; const t = req.sto.tenantId, ref = o.ref;
      const check = {}; for (const r of db.prepare('SELECT kind,item_key,state,note FROM sto_team_check WHERE tenant_id=? AND ref=?').all(t, ref)) (check[r.kind] = check[r.kind] || {})[r.item_key] = { state: r.state, note: r.note };
      res.json({ ok: true, order: decorate(t, o), check,
        media: db.prepare('SELECT id,kind,mime,size,note,staff_id,ts FROM sto_team_media WHERE tenant_id=? AND ref=? ORDER BY id').all(t, ref),
        timers: db.prepare('SELECT id,staff_id,started_at,stopped_at,sec FROM sto_team_timers WHERE tenant_id=? AND ref=? ORDER BY id DESC LIMIT 20').all(t, ref),
        partreqs: db.prepare('SELECT * FROM sto_team_partreq WHERE tenant_id=? AND ref=? ORDER BY id DESC').all(t, ref),
        extras: db.prepare('SELECT id,text,amount,status,via,client_note,ts,decided_ts,token FROM sto_team_extras WHERE tenant_id=? AND ref=? ORDER BY id DESC').all(t, ref).map(x => { const l = BASE + '/sto/m/ok/' + x.token; delete x.token; x.link = l; return x; }),
        accept: /^a/.test(ref) ? db.prepare('SELECT * FROM sto_team_accept WHERE tenant_id=? AND id=?').get(t, +ref.slice(1)) : null });
    });
    const stopTimers = (t, ref, staffId) => {
      const rows = db.prepare('SELECT id FROM sto_team_timers WHERE tenant_id=? AND ref=? AND stopped_at IS NULL' + (staffId ? ' AND staff_id=' + (+staffId) : '')).all(t, ref);
      for (const r of rows) db.prepare("UPDATE sto_team_timers SET stopped_at=datetime('now'), sec=CAST((julianday('now')-julianday(started_at))*86400 AS INTEGER) WHERE id=?").run(r.id);
      return rows.length;
    };
    const setStatus = (req, o, status) => {
      const t = req.sto.tenantId; orders.setStatus(t, o.ref, status);
      sysMsg(t, o.ref, `${req.me.name}: статус «${orders.STAT[status] || status}»`);
      if (status === 'done') { stopTimers(t, o.ref); notifyStaff(t, leads(t, req.me.id), `Готово: ${orderLabel(o)} (${req.me.name})`, { hash: '#order/' + o.ref }); }
    };
    app.post(A + '/order/:ref/status', guard, json, (req, res) => {
      const o = mustOrder(req, res); if (!o) return; const st = String((req.body || {}).status || '');
      if (!orders.STAT[st]) return bad(res, 'Неверный статус'); setStatus(req, o, st); res.json({ ok: true });
    });
    app.post(A + '/order/:ref/assign', guard, only('manager', 'receiver'), json, (req, res) => {
      const o = mustOrder(req, res); if (!o) return; const t = req.sto.tenantId, sid = +(req.body || {}).staff_id || null;
      const st = sid && staffList(t).find(s => s.id === sid); if (sid && !st) return bad(res, 'Сотрудник не найден');
      orders.assign(t, o.ref, sid, req.me.id);
      if (sid) { sysMsg(t, o.ref, `${req.me.name} назначил(а) наряд: ${st.name}`); notifyStaff(t, [sid].filter(x => x !== req.me.id), `Вам назначен наряд: ${orderLabel(o)}`, { hash: '#order/' + o.ref }); }
      res.json({ ok: true });
    });
    app.post(A + '/order/:ref/timer', guard, json, (req, res) => {
      const o = mustOrder(req, res); if (!o) return; const t = req.sto.tenantId, act = (req.body || {}).action;
      if (act === 'start') {
        if (db.prepare('SELECT 1 FROM sto_team_timers WHERE tenant_id=? AND staff_id=? AND stopped_at IS NULL').get(t, req.me.id)) return bad(res, 'У вас уже идёт другая работа: остановите её');
        db.prepare("INSERT INTO sto_team_timers(tenant_id,ref,staff_id,started_at) VALUES(?,?,?,datetime('now'))").run(t, o.ref, req.me.id);
        if (o.status !== 'in_work') setStatus(req, o, 'in_work');
      } else if (act === 'stop') {
        const cur = db.prepare('SELECT started_at FROM sto_team_timers WHERE tenant_id=? AND ref=? AND staff_id=? AND stopped_at IS NULL').get(t, o.ref, req.me.id); stopTimers(t, o.ref, req.me.id);
        if (cur) orders.onTimerStop(t, o.ref, req.me.id, Math.round((Date.now() - new Date(cur.started_at.replace(' ', 'T') + 'Z').getTime()) / 60000));
      } else return bad(res, 'action: start|stop');
      res.json({ ok: true, order: decorate(t, orders.get(t, o.ref)) });
    });
    app.post(A + '/order/:ref/check', guard, json, (req, res) => {
      const o = mustOrder(req, res); if (!o) return; const b = req.body || {}, kind = b.kind;
      if (!CHECK[kind]) return bad(res, 'kind'); const keys = CHECK[kind].flatMap(g => g[1].map(i => i[0]));
      if (!keys.includes(b.key) || !STATES.includes(b.state)) return bad(res, 'Неверный пункт');
      db.prepare('INSERT INTO sto_team_check(tenant_id,ref,kind,item_key,state,note,staff_id,ts) VALUES(?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(tenant_id,ref,kind,item_key) DO UPDATE SET state=excluded.state, note=excluded.note, staff_id=excluded.staff_id, ts=CURRENT_TIMESTAMP')
        .run(req.sto.tenantId, o.ref, kind, b.key, b.state, String(b.note || '').slice(0, 300), req.me.id);
      res.json({ ok: true });
    });
    app.post(A + '/order/:ref/media', up, (req, res) => {
      const o = mustOrder(req, res); if (!o) return; if (!req.files || !req.files.length) return bad(res, 'Нет файла (фото, видео или PDF)');
      const k = req.body.kind, ids = saveFiles(req, o.ref, k, req.body.note, req.files);
      sysMsg(req.sto.tenantId, o.ref, `${req.me.name} добавил(а) ${ids.length} ${k === 'before' ? 'фото/видео «до»' : k === 'after' ? 'фото/видео «после»' : k === 'damage' ? 'фото повреждений' : 'вложений'}`);
      res.json({ ok: true, ids });
    });
    app.get(A + '/media/:id', guard, (req, res) => {
      const m = db.prepare('SELECT * FROM sto_team_media WHERE id=? AND tenant_id=?').get(+req.params.id, req.sto.tenantId); if (!m) return res.status(404).end();
      if (m.ref !== 'general') { const o = orders.get(req.sto.tenantId, m.ref); if (o && !canSeeOrder(req, o)) return res.status(403).end(); }
      const f = path.join(UP, m.file); if (!f.startsWith(UP) || !fs.existsSync(f)) return res.status(404).end();
      res.set('Content-Type', m.mime); res.set('X-Content-Type-Options', 'nosniff'); res.set('Content-Security-Policy', "default-src 'none'; sandbox"); res.set('Cache-Control', 'private, max-age=86400'); res.sendFile(f);
    });
    app.delete(A + '/media/:id', guard, (req, res) => {
      const m = db.prepare('SELECT * FROM sto_team_media WHERE id=? AND tenant_id=?').get(+req.params.id, req.sto.tenantId); if (!m) return bad(res, 'Нет', 404);
      if (m.staff_id !== req.me.id && req.me.app_role !== 'manager') return bad(res, 'Недостаточно прав', 403);
      db.prepare('DELETE FROM sto_team_media WHERE id=?').run(m.id); try { fs.unlinkSync(path.join(UP, m.file)); } catch { } res.json({ ok: true });
    });
    // part request from stock
    app.get(A + '/parts/search', guard, async (req, res) => {
      const q = String(req.query.q || '').trim(); if (q.length < 2) return res.json({ ok: true, items: [] });
      try {
        const p = ctx.api && ctx.api.parts; const r = p && p.searchStock ? await p.searchStock(req.sto.tenantId, q) : []; const arr = Array.isArray(r) ? r : (r && (r.items || r.stock || r.own)) || [];
        res.json({ ok: true, items: arr.slice(0, 12).map(x => ({ article: x.article || '', brand: x.brand || '', name: x.name || '', qty: x.qty, price: x.price || x.sale_price || null })) });
      } catch (e) { res.json({ ok: true, items: [], note: 'Склад недоступен' }); }
    });
    app.post(A + '/order/:ref/partreq', guard, json, (req, res) => {
      const o = mustOrder(req, res); if (!o) return; const b = req.body || {}, t = req.sto.tenantId;
      const name = String(b.name || '').trim().slice(0, 160); if (!name) return bad(res, 'Укажите, какая деталь нужна');
      const qty = Math.max(0.01, +b.qty || 1);
      const id = db.prepare('INSERT INTO sto_team_partreq(tenant_id,ref,staff_id,article,name,qty,note) VALUES(?,?,?,?,?,?,?)').run(t, o.ref, req.me.id, String(b.article || '').slice(0, 60), name, qty, String(b.note || '').slice(0, 300)).lastInsertRowid;
      sysMsg(t, o.ref, `${req.me.name} запросил(а) со склада: ${name} × ${qty}`);
      if (o.status === 'in_work') orders.setStatus(t, o.ref, 'wait_part');
      notifyStaff(t, leads(t, req.me.id), `Запрос детали: ${name} × ${qty} — ${orderLabel(o)} (${req.me.name})`, { hash: '#reqs' });
      res.json({ ok: true, id });
    });
    app.get(A + '/partreqs', guard, (req, res) => {
      const t = req.sto.tenantId, lead = isLead(req.me), sl = staffList(t);
      const rows = db.prepare('SELECT * FROM sto_team_partreq WHERE tenant_id=? ' + (lead ? '' : 'AND staff_id=? ') + 'ORDER BY (status IN (\'new\',\'ordered\')) DESC, id DESC LIMIT 60').all(...(lead ? [t] : [t, req.me.id]));
      res.json({ ok: true, items: rows.map(r => Object.assign(r, { who: (sl.find(s => s.id === r.staff_id) || {}).name || '', plate: ((orders.get(t, r.ref) || {}).plate) || '' })) });
    });
    app.post(A + '/partreq/:id', guard, only('manager', 'receiver'), json, async (req, res) => {
      const t = req.sto.tenantId, r = db.prepare('SELECT * FROM sto_team_partreq WHERE id=? AND tenant_id=?').get(+req.params.id, t); if (!r) return bad(res, 'Нет', 404);
      const act = (req.body || {}).action, st = { issue: 'issued', reject: 'rejected', order: 'ordered' }[act]; if (!st) return bad(res, 'action');
      const note = String((req.body || {}).note || '').slice(0, 300);
      // audit fix: for a work order from the wo module, the issued part is added as a line to the order (reservation, total, act, write-off on issue); previously it was just written off stock without reaching the client's invoice or accounting
      const mw = /^w(\d+)$/.exec(String(r.ref || '')); let viaWo = false;
      if (act === 'issue' && mw && ctx.api.wo && ctx.api.wo.addPart && ctx.api.parts && ctx.api.parts.findItemByArticle && r.article && !(req.body || {}).skipStock) {
        const it = ctx.api.parts.findItemByArticle(t, r.article, '');
        if (it) {
          const price = it.sell_price > 0 ? it.sell_price : (ctx.api.parts.sellPriceFor ? ctx.api.parts.sellPriceFor(t, it.buy_price) : 0);
          const w = ctx.api.wo.addPart(t, +mw[1], { name: it.name || r.name, article: it.article, brand: it.brand || '', qty: r.qty, price, cost: it.buy_price || 0, itemId: it.id, source: 'stock', approval: 'approved', note: 'По запросу механика' }, { userId: req.me.id, name: req.me.name });
          if (!w || w.ok === false) return bad(res, 'Не удалось добавить в наряд: ' + ((w && w.error) || '') + ' (можно выдать без списания)');
          viaWo = true;
        }
      }
      if (act === 'issue' && !viaWo && ctx.api.parts && ctx.api.parts.writeOff && r.article && !(req.body || {}).skipStock) {
        try { await ctx.api.parts.writeOff(t, { article: r.article, qty: r.qty, refType: 'order', refId: r.ref }); } catch (e) { return bad(res, 'Склад: ' + e.message + ' (можно выдать без списания)'); }
      }
      db.prepare("UPDATE sto_team_partreq SET status=?, resolved_by=?, result_note=?, resolved_ts=datetime('now') WHERE id=?").run(st, req.me.id, note, r.id);
      const txt = { issued: 'выдана со склада', rejected: 'отказ', ordered: 'заказана у поставщика' }[st];
      sysMsg(t, r.ref, `Деталь «${r.name}»: ${txt}${note ? ' — ' + note : ''}`);
      if (act === 'issue') { const o = orders.get(t, r.ref); if (o && o.status === 'wait_part') orders.setStatus(t, r.ref, 'in_work'); }
      notifyStaff(t, [r.staff_id], `Ваш запрос «${r.name}»: ${txt}${note ? ' — ' + note : ''}`, { hash: '#order/' + r.ref });
      res.json({ ok: true });
    });
    // extra work: client approval via link or manually
    // audit fix: approved extra work is added as a line to the work order (previously it stayed as text only, so the order total and act did not include it)
    const pushExtraToWo = x => {
      try {
        const m = /^w(\d+)$/.exec(String(x.ref || '')); const w = ctx.api && ctx.api.wo; if (!m || !w || !w.addWork) return;
        const r = w.addWork(x.tenant_id, +m[1], { name: String(x.text || 'Доп. работы').slice(0, 300), hours: 0, price: Math.max(0, +x.amount || 0), approval: 'approved', note: 'Доп. работы согласованы клиентом (приложение мастера)' }, { userId: 0, name: 'Приложение мастера' });
        if (r && r.ok === false) sysMsg(x.tenant_id, x.ref, 'Доп. работы согласованы, но в наряд не добавлены: ' + (r.error || 'ошибка') + '. Добавьте строку вручную.');
        else sysMsg(x.tenant_id, x.ref, 'Доп. работы добавлены в наряд (' + Math.round(+x.amount || 0) + ' ₽)');
      } catch (e) { console.error('[team] extra->wo', e.message); }
    };
    app.post(A + '/order/:ref/extra', guard, only('manager', 'receiver'), json, (req, res) => {
      const o = mustOrder(req, res); if (!o) return; const b = req.body || {}, t = req.sto.tenantId; const text = String(b.text || '').trim().slice(0, 500); if (!text) return bad(res, 'Опишите доп. работы');
      const token = crypto.randomBytes(16).toString('hex');
      const id = db.prepare('INSERT INTO sto_team_extras(tenant_id,ref,staff_id,text,amount,token) VALUES(?,?,?,?,?,?)').run(t, o.ref, req.me.id, text, Math.max(0, +b.amount || 0), token).lastInsertRowid;
      sysMsg(t, o.ref, `Доп. работы на согласование: ${text} — ${+b.amount || 0} ₽`);
      res.json({ ok: true, id, link: BASE + '/sto/m/ok/' + token });
    });
    app.post(A + '/extra/:id/decide', guard, only('manager', 'receiver'), json, (req, res) => {
      const t = req.sto.tenantId, x = db.prepare('SELECT * FROM sto_team_extras WHERE id=? AND tenant_id=?').get(+req.params.id, t); if (!x) return bad(res, 'Нет', 404);
      if (x.status !== 'pending') return bad(res, 'Уже решено'); const ok = !!(req.body || {}).approve, via = String((req.body || {}).via || 'по телефону').slice(0, 40);
      const up1 = db.prepare("UPDATE sto_team_extras SET status=?, via=?, decided_ts=datetime('now') WHERE id=? AND status='pending'").run(ok ? 'approved' : 'declined', via, x.id); if (!up1.changes) return bad(res, 'Уже решено'); if (ok) pushExtraToWo(x);
      sysMsg(t, x.ref, `Доп. работы «${x.text}»: клиент ${ok ? 'согласен' : 'отказался'} (${via}), записал(а) ${req.me.name}`);
      const o = orders.get(t, x.ref); notifyStaff(t, [o && o.assignee_id].filter(i => i && i !== req.me.id), `Доп. работы ${ok ? 'согласованы' : 'отклонены'}: ${x.text}`, { hash: '#order/' + x.ref });
      res.json({ ok: true });
    });
    const shellPublic = msg => `<!doctype html><html lang=ru><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><meta name=robots content="noindex"><title>ALPARTA СТО</title><link rel=stylesheet href=/sto/design/tokens.css><link rel=stylesheet href=/sto/design/components.css><link rel=stylesheet href=/sto/m/static/app.css?v=4></head><body class=pub><div class=pubbox><div class=pubhead><img src=/mark.png width=36 height=36 alt=""><div><b>ALPARTA · СТО</b><small>Приложение мастера</small></div></div><div class=card><p>${esc(msg)}</p></div></div></body></html>`;
    const clientPage = (x, o, tn, msg) => `<!doctype html><html lang=ru><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><meta name=robots content="noindex,nofollow"><title>Согласование работ</title><link rel=stylesheet href=/sto/design/tokens.css><link rel=stylesheet href=/sto/design/components.css><link rel=stylesheet href=/sto/m/static/app.css?v=4></head><body class=pub><div class=pubbox>
<div class=pubhead><img src=/mark.png width=36 height=36 alt=""><div><b>${esc(tn.name)}</b><small>Согласование дополнительных работ</small></div></div>
<div class=card><p class=muted>${esc(o ? ((o.car || '') + ' ' + (o.plate || '')) : '')}</p><h2 style="margin:6px 0">${esc(x.text)}</h2><div class=bigprice>${Math.round(x.amount).toLocaleString('ru')} ₽</div>
${msg ? `<div class=okmsg>${esc(msg)}</div>` : x.status !== 'pending' ? `<div class=okmsg>${x.status === 'approved' ? 'Вы согласовали эти работы.' : 'Вы отказались от этих работ.'}</div>` :
      `<form method=post><textarea name=note placeholder="Комментарий (необязательно)" rows=2></textarea><div class=btnrow><button class="btn ok" name=d value=yes>Согласен</button><button class="btn outline" name=d value=no>Отказаться</button></div></form>`}</div></div></body></html>`;
    app.get('/sto/m/ok/:token', (req, res) => {
      const x = db.prepare('SELECT * FROM sto_team_extras WHERE token=?').get(String(req.params.token || '')); if (!x) return res.status(404).send(shellPublic('Ссылка недействительна'));
      res.set('X-Robots-Tag', 'noindex'); res.send(clientPage(x, orders.get(x.tenant_id, x.ref), ctx.getTenant(x.tenant_id)));
    });
    app.post('/sto/m/ok/:token', express.urlencoded({ extended: false, limit: '8kb' }), (req, res) => {
      const x = db.prepare('SELECT * FROM sto_team_extras WHERE token=?').get(String(req.params.token || '')); if (!x) return res.status(404).send(shellPublic('Ссылка недействительна'));
      let msg = ''; if (x.status === 'pending') {
        const ok = (req.body || {}).d === 'yes'; const note = String((req.body || {}).note || '').slice(0, 300);
        const up2 = db.prepare("UPDATE sto_team_extras SET status=?, via='по ссылке', client_note=?, decided_ts=datetime('now') WHERE id=? AND status='pending'").run(ok ? 'approved' : 'declined', note, x.id); if (!up2.changes) { return res.send(clientPage(db.prepare('SELECT * FROM sto_team_extras WHERE id=?').get(x.id), orders.get(x.tenant_id, x.ref), ctx.getTenant(x.tenant_id), '')); } if (ok) pushExtraToWo(x);
        sysMsg(x.tenant_id, x.ref, `Доп. работы «${x.text}»: клиент ${ok ? 'согласился' : 'отказался'} по ссылке${note ? ': ' + note : ''}`);
        const o = orders.get(x.tenant_id, x.ref); notifyStaff(x.tenant_id, [x.staff_id, o && o.assignee_id, ...leads(x.tenant_id)], `Клиент ${ok ? 'согласовал' : 'отклонил'} доп. работы: ${x.text} (${o ? orderLabel(o) : x.ref})`, { hash: '#order/' + x.ref });
        msg = ok ? 'Спасибо! Работы согласованы.' : 'Принято, работы не будут выполнены.';
      }
      res.send(clientPage(db.prepare('SELECT * FROM sto_team_extras WHERE id=?').get(x.id), orders.get(x.tenant_id, x.ref), ctx.getTenant(x.tenant_id), msg));
    });
    // car intake
    app.post(A + '/accept', guard, only('manager', 'receiver'), json, (req, res) => {
      const b = req.body || {}, t = req.sto.tenantId; const plate = String(b.plate || '').trim().toUpperCase().slice(0, 20), car = String(b.car || '').trim().slice(0, 80);
      if (!plate && !car) return bad(res, 'Укажите госномер или марку авто');
      const id = db.prepare('INSERT INTO sto_team_accept(tenant_id,staff_id,plate,car,client,phone,mileage,fuel,complaint,date,norm_min) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .run(t, req.me.id, plate, car, String(b.client || '').slice(0, 80), String(b.phone || '').slice(0, 30), +b.mileage || null, String(b.fuel || '').slice(0, 10), String(b.complaint || '').slice(0, 800), tz(), Math.max(0, +b.norm_min || 0)).lastInsertRowid;
      const ref = 'a' + id; orders.setStatus(t, ref, 'accepted');
      const wref = orders.createWoOrder(t, { plate, car, client: b.client, phone: b.phone, complaint: b.complaint, mileage: b.mileage }, req.me.id);
      if (wref) { db.prepare('UPDATE sto_team_accept SET order_ref=? WHERE id=?').run(wref, id); db.prepare('UPDATE sto_team_check SET ref=ref WHERE 0'); }
      const fin = wref || ref; if (wref) orders.setStatus(t, wref, 'accepted');
      sysMsg(t, fin, `Приёмка: ${req.me.name} принял(а) ${car} ${plate}`);
      res.json({ ok: true, ref: fin, acceptRef: ref });
    });
    // earnings
    app.get(A + '/earnings', guard, (req, res) => {
      const t = req.sto.tenantId; let from = String(req.query.from || ''), to = String(req.query.to || '');
      const d = new Date(); if (!/^\d{4}-\d\d-\d\d$/.test(from)) from = tz(new Date(d.getFullYear(), d.getMonth(), 1)); if (!/^\d{4}-\d\d-\d\d$/.test(to)) to = tz();
      const sid = isLead(req.me) && +req.query.staff ? +req.query.staff : req.me.id;
      res.json({ ok: true, from, to, staff_id: sid, data: orders.earnings(t, sid, from, to) });
    });
    // chat
    app.get(A + '/chats', guard, (req, res) => {
      const t = req.sto.tenantId, id = req.me.id;
      const unread = chat => db.prepare('SELECT COUNT(*) c FROM sto_team_msgs WHERE tenant_id=? AND chat=? AND sys=0 AND COALESCE(staff_id,0)<>? AND id>COALESCE((SELECT last_id FROM sto_team_reads WHERE tenant_id=? AND staff_id=? AND chat=?),0)').get(t, chat, id, t, id, chat).c;
      const last = chat => db.prepare('SELECT m.text,m.ts,m.sys,m.staff_id FROM sto_team_msgs m WHERE m.tenant_id=? AND m.chat=? ORDER BY id DESC LIMIT 1').get(t, chat);
      const out = [{ chat: 'general', title: 'Общий чат СТО', unread: unread('general'), last: last('general') }];
      const refs = db.prepare('SELECT chat FROM sto_team_msgs WHERE tenant_id=? AND chat<>\'general\' GROUP BY chat ORDER BY MAX(id) DESC LIMIT 40').all(t).map(r => r.chat);
      for (const ref of refs) { const o = orders.get(t, ref); if (!o || !canSeeOrder(req, o)) continue; out.push({ chat: ref, title: `${o.plate || o.car || ref} · ${o.title}`, unread: unread(ref), last: last(ref) }); }
      res.json({ ok: true, chats: out, total: out.reduce((s, c) => s + c.unread, 0) });
    });
    app.get(A + '/chat/:chat', guard, (req, res) => {
      const t = req.sto.tenantId, chat = req.params.chat; if (!chatOk(req, chat)) return bad(res, 'Чат недоступен', 403);
      const after = +req.query.after || 0;
      const rows = after ? db.prepare('SELECT * FROM sto_team_msgs WHERE tenant_id=? AND chat=? AND id>? ORDER BY id LIMIT 200').all(t, chat, after)
        : db.prepare('SELECT * FROM (SELECT * FROM sto_team_msgs WHERE tenant_id=? AND chat=? ORDER BY id DESC LIMIT 80) ORDER BY id').all(t, chat);
      if (rows.length) db.prepare('INSERT INTO sto_team_reads(tenant_id,staff_id,chat,last_id) VALUES(?,?,?,?) ON CONFLICT(tenant_id,staff_id,chat) DO UPDATE SET last_id=MAX(last_id,excluded.last_id)').run(t, req.me.id, chat, rows[rows.length - 1].id);
      res.json({ ok: true, messages: msgsOut(t, rows) });
    });
    app.post(A + '/chat/:chat', up, (req, res) => {
      const t = req.sto.tenantId, chat = req.params.chat; if (!chatOk(req, chat)) return bad(res, 'Чат недоступен', 403);
      const text = String(req.body.text || '').trim().slice(0, 2000); if (!text && !(req.files || []).length) return bad(res, 'Пустое сообщение');
      const ids = saveFiles(req, chat, 'other', '', req.files); const id = postMessage(req, chat, text, ids); res.json({ ok: true, id });
    });
    // team: invitations and roles (manager)
    app.get(A + '/team', guard, only('manager'), (req, res) => {
      const t = req.sto.tenantId; res.json({ ok: true, staff: staffList(t).map(s => Object.assign(s, { rate: (db.prepare('SELECT rate FROM sto_team_roles WHERE tenant_id=? AND staff_id=?').get(t, s.id) || {}).rate || 0 })), botUsername: process.env.STO_BOT_USERNAME || null });
    });
    app.post(A + '/team/invite', guard, only('manager'), json, (req, res) => {
      const t = req.sto.tenantId, b = req.body || {}; let sid = +b.staff_id; const role = ['receiver', 'mechanic'].includes(b.app_role) ? b.app_role : 'mechanic';
      if (!sid) { const name = String(b.name || '').trim().slice(0, 80); if (!name) return bad(res, 'Укажите имя'); sid = ctx.core.addStaff(t, { name, role: 'master', phone: String(b.phone || '').slice(0, 30) }); }
      const s = db.prepare('SELECT * FROM sto_core_staff WHERE id=? AND tenant_id=? AND active=1').get(sid, t); if (!s) return bad(res, 'Нет такого сотрудника', 404);
      if (s.role !== 'owner' && (!b.staff_id || b.app_role)) db.prepare('INSERT INTO sto_team_roles(tenant_id,staff_id,app_role) VALUES(?,?,?) ON CONFLICT(tenant_id,staff_id) DO UPDATE SET app_role=excluded.app_role').run(t, sid, role);
      const l = ctx.core.issueLogin(t, sid, 1440);
      const url = BASE + '/sto/m/join?c=' + l.code, botU = process.env.STO_BOT_USERNAME;
      res.json({ ok: true, staff_id: sid, code: l.code, url, tgUrl: botU ? `https://t.me/${botU}?startapp=${l.code}` : null });
    });
    app.post(A + '/team/role', guard, only('manager'), json, (req, res) => {
      const t = req.sto.tenantId, b = req.body || {}, sid = +b.staff_id; const s = db.prepare('SELECT * FROM sto_core_staff WHERE id=? AND tenant_id=?').get(sid, t);
      if (!s || s.role === 'owner' || !['receiver', 'mechanic'].includes(b.app_role)) return bad(res, 'Нельзя изменить');
      db.prepare('INSERT INTO sto_team_roles(tenant_id,staff_id,app_role) VALUES(?,?,?) ON CONFLICT(tenant_id,staff_id) DO UPDATE SET app_role=excluded.app_role').run(t, sid, b.app_role);
      res.json({ ok: true });
    });
    app.post(A + '/team/rate', guard, only('manager'), json, (req, res) => {
      const t = req.sto.tenantId, sid = +(req.body || {}).staff_id, rate = Math.max(0, +(req.body || {}).rate || 0);
      const s = db.prepare('SELECT role FROM sto_core_staff WHERE id=? AND tenant_id=?').get(sid, t); if (!s) return bad(res, 'Нет', 404);
      db.prepare('INSERT INTO sto_team_roles(tenant_id,staff_id,app_role,rate) VALUES(?,?,?,?) ON CONFLICT(tenant_id,staff_id) DO UPDATE SET rate=excluded.rate').run(t, sid, roleOf(t, sid, s.role) === 'receiver' ? 'receiver' : 'mechanic', rate);
      res.json({ ok: true });
    });
    app.get(A + '/summary', guard, (req, res) => {
      const t = req.sto.tenantId; const o = orders.list(t, { date: tz(), staffId: req.me.id, all: isLead(req.me) });
      const un = db.prepare('SELECT COUNT(*) c FROM sto_team_msgs m WHERE m.tenant_id=? AND m.sys=0 AND COALESCE(m.staff_id,0)<>? AND m.id>COALESCE((SELECT last_id FROM sto_team_reads r WHERE r.tenant_id=m.tenant_id AND r.staff_id=? AND r.chat=m.chat),0) AND (m.chat=\'general\' OR m.chat IN (SELECT \'b\'||id FROM sto_crm_bookings WHERE tenant_id=m.tenant_id) OR m.chat LIKE \'a%\')').get(t, req.me.id, req.me.id).c;
      res.json({ ok: true, orders: o.length, unread: un });
    });

    // ================= login and app shell =================
    // invitation: one-time link (code from core.issueLogin) -> session -> app
    app.get('/sto/m/join', (req, res) => {
      if (/bot|crawler|spider|preview|facebookexternalhit|slackbot|telegram/i.test(req.get('user-agent') || '')) return res.status(200).send('ok');
      const c = String(req.query.c || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, ''); if (!c) return res.redirect('/sto/m/');
      const r = db.prepare('SELECT * FROM sto_core_logins WHERE code_hash=?').get(crypto.createHash('sha256').update('stoc:' + c).digest('hex'));
      const fresh = r && !r.used && Date.now() - new Date(r.created_at.replace(' ', 'T') + 'Z').getTime() < r.ttl_min * 60e3;
      if (!fresh) return res.status(400).send(shellPublic('Код недействителен или уже использован. Попросите руководителя выдать новую ссылку.'));
      const t = ctx.getTenant(r.tenant_id), s = db.prepare('SELECT * FROM sto_core_staff WHERE id=? AND active=1').get(r.staff_id); if (!t || !t.active || !s) return res.status(400).send(shellPublic('Кабинет отключён.'));
      if (!db.prepare('UPDATE sto_core_logins SET used=1 WHERE code_hash=? AND used=0').run(r.code_hash).changes) return res.status(400).send(shellPublic('Код уже использован.'));
      db.prepare("UPDATE sto_core_staff SET last_login=datetime('now') WHERE id=?").run(s.id);
      ctx.setSession(res, { tid: t.id, sid: s.id, role: s.role }, 90); res.redirect('/sto/m/');
    });
    // login from Telegram Mini App: verify the initData signature with the STO bot token
    function tgCheck(initData) {
      const tok = botToken(); if (!tok || !initData) return null;
      const p = new URLSearchParams(initData), h = p.get('hash'); p.delete('hash'); if (!h) return null;
      const dcs = [...p.entries()].map(([k, v]) => k + '=' + v).sort().join('\n');
      const secret = crypto.createHmac('sha256', 'WebAppData').update(tok).digest();
      const calc = crypto.createHmac('sha256', secret).update(dcs).digest('hex');
      if (calc.length !== h.length || !crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(h))) return null;
      if (Date.now() / 1000 - (+p.get('auth_date') || 0) > 86400 * 3) return null;
      try { return JSON.parse(p.get('user')); } catch { return null; }
    }
    app.post(A + '/tg-auth', json, (req, res) => {
      const u = tgCheck(String((req.body || {}).initData || '')); if (!u) return bad(res, 'Проверка Telegram не пройдена', 401);
      const f = ctx.core.findTenantByTelegram(u.id); if (!f || !f.staff) return bad(res, 'Ваш Telegram не привязан к сотруднику. Откройте приглашение от руководителя.', 403);
      ctx.setSession(res, { tid: f.tenant.id, sid: f.staff.id, role: f.staff.role }, 90); res.json({ ok: true });
    });
    app.post(A + '/tg-bind', guard, json, (req, res) => {   // an employee logged in via invitation opened the app in Telegram: bind tg_id
      const u = tgCheck(String((req.body || {}).initData || '')); if (!u) return bad(res, 'Подпись Telegram не прошла', 401);
      const other = db.prepare('SELECT id FROM sto_core_staff WHERE tg_id=? AND id<>? AND active=1').get(String(u.id), req.me.id); if (other) return bad(res, 'Этот Telegram уже привязан к другому сотруднику');
      db.prepare('UPDATE sto_core_staff SET tg_id=? WHERE id=? AND tenant_id=?').run(String(u.id), req.me.id, req.sto.tenantId); res.json({ ok: true });
    });
    const appHtml = `<!doctype html><html lang=ru><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no"><meta name=robots content="noindex,nofollow">
<meta name=theme-color content="#ffffff"><meta name=apple-mobile-web-app-capable content=yes><meta name=mobile-web-app-capable content=yes><meta name=apple-mobile-web-app-status-bar-style content=default><link rel=manifest href=/sto/m/manifest.webmanifest><link rel=apple-touch-icon href=/apple-touch-icon.png>
<title>Мастер · ALPARTA СТО</title><link rel=stylesheet href=/sto/design/tokens.css><link rel=stylesheet href=/sto/design/components.css><link rel=stylesheet href=/sto/m/static/app.css?v=4><script>(function(){var h=location.hash+navigator.userAgent;if(/tgWebAppData|Telegram/i.test(h)||window.TelegramWebviewProxy)document.write('<script src="https://telegram.org/js/telegram-web-app.js"><\\/script>')})()</script></head><body><div id=app><div class=boot>Загрузка…</div></div><script src=/sto/m/static/app.js?v=5></script></body></html>`;
    app.get('/sto/m/manifest.webmanifest', (req, res) => res.type('application/manifest+json').send(JSON.stringify({ name: 'ALPARTA СТО — мастер', short_name: 'СТО мастер', start_url: '/sto/m/', scope: '/sto/m/', display: 'standalone', background_color: '#f4f7fc', theme_color: '#ffffff', lang: 'ru',
      icons: [{ src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' }] })));
    app.get('/sto/m/sw.js', (req, res) => { res.set('Service-Worker-Allowed', '/sto/m/'); res.type('js').sendFile(path.join(DIR, 'static', 'sw.js')); });
    app.use('/sto/m/static', express.static(path.join(DIR, 'static'), { maxAge: '5m', index: false }));
    app.get(['/sto/m', '/sto/m/'], (req, res) => { res.set('Cache-Control', 'no-store'); res.send(appHtml); });

    // module admin page
    app.get('/admin/sto/team', ctx.requireAdmin, (req, res) => {
      const rows = db.prepare('SELECT t.id,t.name,(SELECT COUNT(*) FROM sto_team_msgs m WHERE m.tenant_id=t.id) msgs,(SELECT COUNT(*) FROM sto_team_media x WHERE x.tenant_id=t.id) media,(SELECT COUNT(*) FROM sto_team_notif n WHERE n.tenant_id=t.id AND n.status=\'sent\') sent,(SELECT COUNT(*) FROM sto_team_notif n WHERE n.tenant_id=t.id AND n.status=\'skipped\') skipped FROM sto_core_tenants t').all();
      res.send(ctx.layout('Приложение мастера', `<h1>Приложение мастера и чат</h1><p>Вход сотрудников: <code>/sto/m/</code> (Telegram Mini App и PWA). Токен бота СТО: <b>${botToken() ? 'задан' : 'не задан — уведомления в Telegram пока только в журнал'}</b>.</p><table style="border-collapse:collapse"><tr><th>Кабинет</th><th>Сообщений</th><th>Файлов</th><th>TG отправлено</th><th>пропущено</th></tr>${rows.map(r => `<tr><td>${esc(r.name)}</td><td>${r.msgs}</td><td>${r.media}</td><td>${r.sent}</td><td>${r.skipped}</td></tr>`).join('')}</table><h2>Демо «Демо-СТО»: войти в приложение как</h2><p>${db.prepare('SELECT s.id,s.name FROM sto_core_staff s JOIN sto_core_tenants t ON t.id=s.tenant_id WHERE t.is_demo=1 AND s.active=1').all().map(s => `<a class="btn" style="margin:4px" href="/admin/sto/team/as/${s.id}">${esc(s.name)} — ${ROLE_TITLE[roleOf(1, s.id, (db.prepare('SELECT role FROM sto_core_staff WHERE id=?').get(s.id) || {}).role)]}</a>`).join(' ')}</p>`, req.user, '/admin/sto'));
    });

    // demo: the ALPARTA owner switches between demo employees (manager / advisor / mechanic)
    const switchTo = (req, res, sid) => {
      const s = db.prepare('SELECT * FROM sto_core_staff WHERE id=? AND active=1').get(sid), t = s && ctx.getTenant(s.tenant_id);
      if (!s || !t || !t.is_demo) return false;
      ctx.setSession(res, { tid: t.id, sid: s.id, role: s.role }, 1); return true;
    };
    app.get('/admin/sto/team/as/:sid', ctx.requireAdmin, (req, res) => switchTo(req, res, +req.params.sid) ? res.redirect('/sto/m/') : res.status(404).send('Только демо-кабинет'));
    app.post(A + '/demo-switch', guard, json, (req, res) => ctx.stoAdminUser(req) && req.sto.tenant.is_demo && switchTo(req, res, +(req.body || {}).staff_id) ? res.json({ ok: true }) : bad(res, 'Недоступно', 403));
    // demo accounts (demo account only)
    const runSeed = () => { try { require('./seed')(ctx, { orders, tz, sysMsg }); } catch (e) { console.error('[team] seed', e.message); } };
    setTimeout(runSeed, 6000);   // after the work-orders (wo) module demo data
    Object.assign(module.exports.api, { notifyStaff, roleOf, postSystemMessage: sysMsg, ordersAdapter: orders });
  },
};
