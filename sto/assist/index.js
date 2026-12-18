'use strict';
const PB = require('../core/pubbrand');
// ASSIST module (ALPARTA for auto shops): 24/7 AI assistant + unified lead list (CRM) with a funnel.
// Channels: shop website widget, shop Telegram bot, MAX. Contract SPEC.md: module.exports = { name, mount(app, ctx), api }.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const migrate = require('./schema');
const makeStore = require('./store');
const createEngine = require('./engine');
const { createChannels, tokenOf } = require('./channels');

const DATA = process.env.STO_ASSIST_DATA || path.join(__dirname, '..', '..', 'data', 'sto-assist');
const SEC = process.env.STO_SECRETS_DIR || './.secrets';
let live = null;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function mount(app, ctx) {
  const express = require('express');
  const db = ctx.db, base = ctx.base || '/sto'; migrate(db);
  const store = makeStore(db);
  const crm = ctx.api && ctx.api.crm && ctx.api.crm.freeSlots ? Object.assign({}, ctx.api.crm, { settings: t => { const o = {}; for (const r of db.prepare('SELECT key,value FROM sto_crm_settings WHERE tenant_id=?').all(+t)) o[r.key] = r.value; return o; } }) : null;
  const tenantName = t => { const r = db.prepare('SELECT name FROM sto_core_tenants WHERE id=?').get(+t); return ((r && r.name) || 'СТО').replace(/\s*\(демо\)\s*/i, ''); };
  const engine = createEngine({ db, store, crm, ctx });
  const channels = createChannels({ db, store, engine, dataDir: path.join(DATA, 'files'), tenantName });
  live = { store, engine, channels, db };
  fs.mkdirSync(path.join(DATA, 'files'), { recursive: true });
  const requireSto = ctx.requireSto, J = express.json({ limit: '9mb' });
  const T = req => +req.sto.tenantId;
  const ownerOnly = (req, res, next) => ['owner', 'admin', 'staff'].includes(req.sto.role) ? next() : res.status(403).json({ ok: false, error: 'Только для владельца или администратора' });
  const wrap = fn => async (req, res) => { try { const r = await fn(req, res); if (r !== undefined) res.status(r && r.ok === false ? (r.code || 400) : 200).json(r); } catch (e) { console.error('[sto/assist]', e && e.stack || e); res.status(500).json({ ok: false, error: 'Внутренняя ошибка' }); } };
  const noidx = res => res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' });

  // ---- simple request rate limit (memory) ----
  const hits = new Map();
  const limited = (k, max, ms) => { const now = Date.now(); const a = (hits.get(k) || []).filter(x => now - x < ms); a.push(now); hits.set(k, a); if (hits.size > 5000) for (const [kk, v] of hits) if (!v.length || now - v[v.length - 1] > ms) hits.delete(kk); return a.length > max; };
  const cors = (req, res, next) => { res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Max-Age': '600' }); if (req.method === 'OPTIONS') return res.sendStatus(204); next(); };
  const ip = req => String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();

  // ---------- public: widget ----------
  const PUB = base + '/api/assist';
  app.options(/^\/sto\/api\/assist(-cab)?\/.*/, cors);
  app.get(PUB + '/config', cors, (req, res) => {
    const t = store.tenantByKey(req.query.key); if (!t) return res.status(404).json({ ok: false });
    const st = store.allSettings(t); res.json({ ok: true, name: tenantName(t), persona: st.persona_name || 'Ассистент', greeting: st.greeting || `Здравствуйте! Я ИИ-ассистент автосервиса «${tenantName(t)}». Подскажу по услугам и ценам, найду свободное время и запишу вас. Что случилось с автомобилем?`, enabled: st.enabled !== '0', brand: (() => { const b = PB.brandOf(db, t); return { color: b.color, color2: b.color2, logo: b.logo }; })() });
  });
  const saveDataUrl = (t, u) => {
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(u || '')); if (!m) return null;
    const buf = Buffer.from(m[2], 'base64'); if (buf.length > 4e6 || buf.length < 100) return null;
    const ok = (m[1] === 'jpeg' && buf[0] === 0xff && buf[1] === 0xd8) || (m[1] === 'png' && buf[0] === 0x89 && buf[1] === 0x50) || (m[1] === 'webp' && buf.slice(8, 12).toString() === 'WEBP'); if (!ok) return null;
    const d = path.join(DATA, 'files', String(t)); fs.mkdirSync(d, { recursive: true }); const n = Date.now().toString(36) + crypto.randomBytes(3).toString('hex') + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]); fs.writeFileSync(path.join(d, n), buf); return `${base}/assist/file/${t}/${n}`;
  };
  app.post(PUB + '/chat', cors, J, wrap(async req => {
    const b = req.body || {}; const t = store.tenantByKey(b.key); if (!t) return { ok: false, code: 404, error: 'unknown key' };
    { const tt = ctx.getTenant(t); if (!tt || !tt.active || !(tt.mods && tt.mods.assist)) return { ok: true, replies: ['Ассистент сейчас недоступен. Позвоните в СТО, пожалуйста.'], sid: b.sid }; }   // audit: module disabled in the plan
    if (store.get(t, 'enabled', '1') === '0') return { ok: true, replies: ['Ассистент сейчас отключён. Позвоните в СТО, пожалуйста.'], sid: b.sid };
    const sid = /^[A-Za-z0-9]{16,40}$/.test(String(b.sid || '')) ? b.sid : crypto.randomBytes(12).toString('hex');
    if (limited('ip:' + ip(req), 40, 60000) || limited('s:' + sid, 15, 60000)) return { ok: false, code: 429, error: 'Слишком часто, подождите минуту' };
    if (db.prepare("SELECT COUNT(*) c FROM sto_ast_msgs WHERE tenant_id=? AND role='user' AND ts > datetime('now','-1 day')").get(t).c > (+store.get(t, 'daily_cap', 3000))) return { ok: true, sid, replies: ['Сегодня очень много обращений. Позвоните в СТО или оставьте телефон — мастер перезвонит.'] }; // daily cap against AI spend
    const text = String(b.text || '').slice(0, 1500); const photos = (Array.isArray(b.photos) ? b.photos.slice(0, 2) : []).map(u => saveDataUrl(t, u)).filter(Boolean);
    if (!text.trim() && !photos.length) return { ok: false, code: 400, error: 'пустое сообщение' };
    const r = await engine.handle(t, { channel: 'widget', ext: sid, display: String(b.name || '').slice(0, 60), text, photos });
    return { ok: true, sid, replies: r.replies, leadId: undefined, booked: r.booked ? { date: r.booked.date, time: r.booked.time } : undefined };
  }));
  app.get(PUB + '/poll', cors, wrap(async req => {   // master replies into the widget
    const t = store.tenantByKey(req.query.key); const sid = String(req.query.sid || ''); if (!t || !/^[A-Za-z0-9]{16,40}$/.test(sid)) return { ok: false, code: 404 };
    if (limited('poll:' + sid, 30, 60000)) return { ok: true, msgs: [] };
    const after = +req.query.after || 0;
    return { ok: true, msgs: db.prepare("SELECT id,text,ts FROM sto_ast_msgs WHERE session_id=? AND role='staff' AND id>? ORDER BY id LIMIT 20").all(store.session(t, 'widget', sid).id, after) };
  }));
  // bridge for a personal MAX/other external transport account: same brain, per-cabinet secret (settings.bridge_secret)
  app.post(PUB + '/inbound', J, wrap(async req => {
    const b = req.body || {}; const t = +b.tenant; const sec = t && store.get(t, 'bridge_secret');
    if (!sec || String(req.headers['x-sto-secret'] || '') !== sec) return { ok: false, code: 403, error: 'forbidden' };
    if (!['max', 'telegram'].includes(b.channel) || !b.ext) return { ok: false, code: 400, error: 'channel/ext' };
    const r = await engine.handle(t, { channel: b.channel, ext: String(b.ext).slice(0, 64), display: String(b.name || '').slice(0, 60), text: String(b.text || ''), contact: b.phone ? { phone: b.phone, verified: !!b.phone_verified } : null });
    return { ok: true, replies: r.replies, askContact: r.askContact, human: !!r.human };
  }));
  app.get(base + '/assist/widget.js', (req, res) => { res.set({ 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=120', 'Access-Control-Allow-Origin': '*' }); res.sendFile(path.join(__dirname, 'public', 'widget.js')); });
  app.get(base + '/assist/demo', (req, res) => { noidx(res); const t = +req.query.tenant || (db.prepare('SELECT id FROM sto_core_tenants WHERE is_demo=1 ORDER BY id').get() || {}).id; if (!t) return res.status(404).send('Not found'); res.type('html').send(fs.readFileSync(path.join(__dirname, 'public', 'demo.html'), 'utf8').replace(/__KEY__/g, store.widgetKey(t)).replace(/__NAME__/g, esc(tenantName(t))).replace(/__VARS__/g, PB.vars(PB.brandOf(db, t))).replace(/__MARK__/g, () => PB.mark(PB.brandOf(db, t)))); });
  app.use(base + '/assist/assets', express.static(path.join(__dirname, 'public'), { maxAge: 0 }));
  app.get(base + '/assist/file/:t/:name', requireSto, (req, res) => {
    if (+req.params.t !== T(req) || !/^[\w.-]+$/.test(req.params.name)) return res.status(404).end();
    const f = path.join(DATA, 'files', String(+req.params.t), req.params.name); if (!fs.existsSync(f)) return res.status(404).end(); res.set('Cache-Control', 'private, max-age=3600'); res.sendFile(f);
  });

  // ---------- cabinet: leads, funnel ----------
  const pageBody = () => { const v = fs.statSync(path.join(__dirname, 'public', 'app.js')).mtimeMs | 0; return `<link rel=stylesheet href="${base}/assist/assets/app.css?v=${v}"><div id=ast data-base="${base}"><div class=ast-skel><span class="sk h"></span><span class="sk b"></span><span class="sk b"></span></div></div><script src="${base}/assist/assets/app.js?v=${v}"></script>`; };
  const showPage = (req, res) => { if (req.sto.role === 'master') return res.redirect('/sto/app/'); noidx(res); res.type('html').send(ctx.shell(req, { title: 'Заявки и ассистент', active: 'assist', body: pageBody() })); };
  app.get(base + '/assist', requireSto, showPage); app.get(base + '/assist/', requireSto, showPage);

  const leadOut = l => ({ id: l.id, source: l.source, sourceRu: store.SOURCE_RU[l.source] || l.source, status: l.status, statusRu: store.STATUS_RU[l.status], name: l.name, phone: l.phone, phoneVerified: !!l.phone_verified, car: l.car, plate: l.plate, vin: l.vin, vinInfo: l.vin_info, problem: l.problem, wish: l.wish, photos: l.photos, bookingId: l.booking_id, workorderId: l.workorder_id, escalated: !!l.escalated, escalateReason: l.escalate_reason, assignee: l.assignee, note: l.note, demo: !!l.demo, createdAt: l.created_at, updatedAt: l.updated_at, lastMsgAt: l.last_msg_at });
  app.get(PUB + '-cab/bootstrap', requireSto, wrap(req => { const t = T(req); const st = store.allSettings(t); const ch = channels.status(t);
    return { ok: true, role: req.sto.role, tenantName: tenantName(t), statuses: store.STATUSES.map(s => ({ id: s, name: store.STATUS_RU[s] })), sources: store.SOURCE_RU, funnel: store.funnel(t),
      settings: { persona_name: st.persona_name || '', greeting: st.greeting || '', faq: st.faq || '', enabled: st.enabled !== '0' }, widgetKey: store.widgetKey(t), channels: ch, host: ctx.BASE_URL || '', hasWorkorders: !!(ctx.api && ctx.api.workorders), staff: db.prepare('SELECT name FROM sto_core_staff WHERE tenant_id=? AND active=1').all(t).map(x => x.name) }; }));
  app.get(PUB + '-cab/leads', requireSto, ownerOnly, wrap(req => ({ ok: true, leads: store.listLeads(T(req), { status: req.query.status, source: req.query.source, q: String(req.query.q || '').slice(0, 60), escalated: req.query.escalated === '1' }).map(leadOut), funnel: store.funnel(T(req)) })));
  app.get(PUB + '-cab/leads/:id', requireSto, ownerOnly, wrap(req => {
    const l = store.getLead(T(req), req.params.id); if (!l) return { ok: false, code: 404, error: 'Не найдена' };
    const bk = l.booking_id ? db.prepare('SELECT date,start_min,service_name,status FROM sto_crm_bookings WHERE id=? AND tenant_id=?').get(l.booking_id, T(req)) : null;
    const sess = l.session_id ? db.prepare('SELECT channel,human FROM sto_ast_sessions WHERE id=?').get(l.session_id) : null;
    return { ok: true, lead: leadOut(l), messages: store.leadMsgs(T(req), l.id), booking: bk && { date: bk.date, time: String(Math.floor(bk.start_min / 60)).padStart(2, '0') + ':' + String(bk.start_min % 60).padStart(2, '0'), service: bk.service_name, status: bk.status }, human: !!(sess && sess.human), canReply: !!sess };
  }));
  app.post(PUB + '-cab/leads', requireSto, ownerOnly, J, wrap(req => {   // manual lead (phone call/on site)
    const b = req.body || {}, t = T(req); const demo = req.sto.tenant.is_demo ? 1 : 0;
    const id = db.prepare('INSERT INTO sto_ast_leads(tenant_id,source,name,phone,phone_norm,car,problem,wish,demo) VALUES(?,?,?,?,?,?,?,?,?)').run(t, b.source === 'phone' ? 'phone' : 'manual', store.clean(b.name, 80), store.clean(b.phone, 30), store.normPhone(b.phone), store.clean(b.car, 120), store.clean(b.problem, 1500), store.clean(b.wish, 120), demo).lastInsertRowid;
    store.event(t, id, 'created', 'manual ' + req.sto.name); return { ok: true, id };
  }));
  app.post(PUB + '-cab/leads/:id', requireSto, ownerOnly, J, wrap(req => {
    const t = T(req), id = +req.params.id, b = req.body || {}; const l = store.getLead(t, id); if (!l) return { ok: false, code: 404, error: 'Не найдена' };
    const p = {}; for (const k of ['name', 'phone', 'car', 'plate', 'vin', 'problem', 'wish', 'note', 'assignee']) if (b[k] !== undefined) p[k] = k === 'note' || k === 'assignee' ? store.clean(b[k], 500) : b[k];
    // an empty value is also allowed for note/assignee; for the rest the store ignores empty ones - clear them directly
    for (const k of ['name', 'phone', 'car', 'plate', 'vin', 'problem', 'wish']) if (b[k] === '') db.prepare(`UPDATE sto_ast_leads SET ${k}='' WHERE id=? AND tenant_id=?`).run(id, t);
    store.updateLead(t, id, p); if (b.status) { const r = store.setStatus(t, id, b.status, req.sto.name); if (!r.ok) return { ok: false, error: r.error }; }
    if (b.escalated === false) store.updateLead(t, id, { escalated: 0 });
    return { ok: true, lead: leadOut(store.getLead(t, id)) };
  }));
  app.post(PUB + '-cab/leads/:id/reply', requireSto, ownerOnly, J, wrap(async req => {
    const t = T(req), id = +req.params.id, text = store.clean((req.body || {}).text, 3000); const l = store.getLead(t, id); if (!l || !text) return { ok: false, code: 400, error: 'Нет заявки или текста' };
    const s = l.session_id && db.prepare('SELECT * FROM sto_ast_sessions WHERE id=?').get(l.session_id); if (!s) return { ok: false, error: 'У заявки нет диалога с клиентом (ручная) — позвоните клиенту' };
    store.addMsg(t, s.id, 'staff', text, l.id);
    let delivered = s.channel === 'widget' ? 'widget' : false; if (s.channel !== 'widget') { try { delivered = await channels.sendToClient(t, s.channel, s.ext_id, text) ? s.channel : false; } catch (e) { return { ok: false, error: 'Не удалось отправить в ' + s.channel + ': ' + e.message }; } }
    db.prepare('UPDATE sto_ast_sessions SET human=1, updated_at=CURRENT_TIMESTAMP WHERE id=?').run(s.id);
    if (l.status === 'new') store.setStatus(t, id, 'work', req.sto.name);
    return { ok: true, delivered: !!delivered, note: delivered ? undefined : 'Канал клиента сейчас не подключён, сообщение сохранено в диалоге' };
  }));
  app.post(PUB + '-cab/leads/:id/ai', requireSto, ownerOnly, wrap(req => { const l = store.getLead(T(req), +req.params.id); if (!l || !l.session_id) return { ok: false, code: 404 }; db.prepare('UPDATE sto_ast_sessions SET human=0 WHERE id=?').run(l.session_id); return { ok: true }; }));
  app.post(PUB + '-cab/leads/:id/book', requireSto, ownerOnly, J, wrap(req => {
    const t = T(req), l = store.getLead(t, +req.params.id), b = req.body || {}; if (!l) return { ok: false, code: 404, error: 'Не найдена' }; if (!crm) return { ok: false, error: 'Модуль записи не подключён' };
    const r = crm.createBooking(t, { date: b.date, time: b.time, service: b.service || l.problem.slice(0, 80), client: l.name, phone: l.phone, car: [l.car, l.plate].filter(Boolean).join(' '), comment: 'Из заявки №' + l.id, source: l.source === 'widget' ? 'site' : l.source, demo: l.demo });
    if (!r.ok) return { ok: false, error: r.error, suggestions: r.suggestions }; store.updateLead(t, l.id, { booking_id: r.id, status: 'booked' }); store.event(t, l.id, 'booked', `#${r.id} manual`); return { ok: true, bookingId: r.id };
  }));
  app.post(PUB + '-cab/leads/:id/order', requireSto, ownerOnly, J, wrap(req => {   // lead -> work order (create if the work-order module is connected, otherwise just record the stage)
    const t = T(req), l = store.getLead(t, +req.params.id), b = req.body || {}; if (!l) return { ok: false, code: 404, error: 'Не найдена' };
    let woId = b.workorderId ? String(b.workorderId).slice(0, 40) : l.workorder_id || '';
    const wo = ctx.api && (ctx.api.workorders || ctx.api.wo);
    if (!woId && wo) { try { const fn = wo.createFromLead || wo.createFromBooking || wo.create; if (fn) { const r = fn.call(wo, t, wo.createFromLead ? { leadId: l.id, name: l.name, phone: l.phone, car: l.car, plate: l.plate, vin: l.vin, problem: l.problem, bookingId: l.booking_id } : wo.createFromBooking ? l.booking_id : { client: l.name, phone: l.phone, car: l.car, plate: l.plate, vin: l.vin, comment: l.problem }); const x = r && r.then ? null : r; if (x && (x.id || x.number)) woId = String(x.number || x.id); } } catch (e) { return { ok: false, error: 'Наряд не создан: ' + e.message }; } }
    store.updateLead(t, l.id, { status: 'order', workorder_id: woId || undefined }); store.event(t, l.id, 'order', woId || 'manual'); return { ok: true, workorderId: woId || null };
  }));
  app.post(PUB + '-cab/settings', requireSto, ownerOnly, J, wrap(req => { const b = req.body || {}, t = T(req); for (const k of ['persona_name', 'greeting', 'faq']) if (b[k] !== undefined) store.set(t, k, store.clean(b[k], k === 'faq' ? 4000 : 400)); if (b.enabled !== undefined) store.set(t, 'enabled', b.enabled ? '1' : '0'); return { ok: true }; }));
  // connecting the shop bot: the owner pastes a token from @BotFather (Telegram) or a bot from the MAX cabinet (platform.max.ru); the token is written to a 0600 file
  app.post(PUB + '-cab/channel', requireSto, ownerOnly, J, wrap(async req => {
    const t = T(req), kind = String((req.body || {}).kind), token = String((req.body || {}).token || '').trim();
    if (!['tg', 'max'].includes(kind) || token.length < 20 || /\s/.test(token)) return { ok: false, error: 'Укажите тип канала и токен' };
    const API = kind === 'tg' ? `${process.env.STO_TG_API || 'https://api.telegram.org'}/bot${token}/getMe` : `${process.env.STO_MAX_API || 'https://platform-api.max.ru'}/me`;
    let me; try { const r = await fetch(API, { headers: kind === 'max' ? { Authorization: token } : {}, signal: AbortSignal.timeout(15000) }); const j = await r.json(); if (kind === 'tg' ? !j.ok : !r.ok) return { ok: false, error: 'Токен не принят площадкой' }; me = kind === 'tg' ? j.result : j; } catch (e) { return { ok: false, error: 'Не удалось проверить токен: ' + e.message }; }
    fs.mkdirSync(SEC, { recursive: true }); fs.writeFileSync(path.join(SEC, `sto-assist-${kind}-${t}.token`), token + '\n', { mode: 0o600 });
    const old = channels.running[`${kind}:${t}`]; if (old) old.stop(); setTimeout(() => kind === 'tg' ? channels.startTg(t) : channels.startMax(t), 500);
    store.event(t, null, 'channel', kind + ' ' + (me.username || me.name || '')); return { ok: true, bot: me.username || me.name || '' };
  }));
  app.post(PUB + '-cab/bridge-secret', requireSto, ownerOnly, wrap(req => { const s = crypto.randomBytes(18).toString('hex'); store.set(T(req), 'bridge_secret', s); return { ok: true, secret: s, tenant: T(req) }; }));

  // start channels (after the server starts, without blocking loading)
  if (!process.env.STO_ASSIST_NO_CHANNELS) setTimeout(() => { try { channels.startAll(db.prepare('SELECT id FROM sto_core_tenants WHERE active=1').all().map(r => r.id)); } catch (e) { console.error('[sto/assist] channels', e.message); } }, 4000);
}

const api = {
  // for other modules: accept a request (e.g. a shop landing form) into the unified lead list
  createLead(tenantId, o) {
    if (!live) throw new Error('sto/assist не смонтирован'); const s = live.store; o = o || {};
    const demo = (live.db.prepare('SELECT is_demo FROM sto_core_tenants WHERE id=?').get(+tenantId) || {}).is_demo ? 1 : 0;
    const id = live.db.prepare('INSERT INTO sto_ast_leads(tenant_id,source,name,phone,phone_norm,car,problem,wish,demo) VALUES(?,?,?,?,?,?,?,?,?)').run(+tenantId, ['widget', 'telegram', 'max', 'manual', 'phone'].includes(o.source) ? o.source : 'widget', s.clean(o.name, 80), s.clean(o.phone, 30), s.normPhone(o.phone), s.clean(o.car, 120), s.clean(o.problem, 1500), s.clean(o.wish, 120), demo).lastInsertRowid;
    s.event(+tenantId, id, 'created', 'api'); return { ok: true, id };
  },
  funnel: t => live && live.store.funnel(+t),
  chat: (t, o) => live.engine.handle(+t, o),
  statusFor: (t, phoneNorm) => live.engine.statusFor(+t, phoneNorm),
};
module.exports = { name: 'assist', mount, api };
