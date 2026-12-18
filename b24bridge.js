// B24: ALPARTA AI consultant as a chat bot for Bitrix24 Open Channels.
// A shop connects its portal with an inbound webhook (scopes imbot, imopenlines, crm) in the cabinet at /lk/consultant#b24.
// We register a TYPE=O bot (imbot.register with CLIENT_ID); Bitrix sends events to <BASE_URL>/b24/event/<hid>,
// the reply comes from the same consultant engine (CHAT_URL; per-shop widget key: its catalog, contactMode, working hours),
// and is posted with imbot.message.add. Handoff to an operator (imopenlines.bot.session.operator) happens when the buyer asks for a human,
// leaves a phone number (flag), the limit is exhausted, or the consultant is unavailable. A CRM lead (crm.lead.add) is created by flag.
// Portal credentials live in data/b24_portals.json (mode 600) and are not committed. The log contains no texts, names or phone numbers.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), net = require('net'), dns = require('dns').promises;

const STORE = process.env.B24_STORE || path.join(__dirname, 'data', 'b24_portals.json');
const SHOPS = process.env.B24_SHOPS || path.join(__dirname, 'data', 'widget_shops.json');
const TOKEN_FILE = process.env.B24_TOKEN_FILE || path.join(__dirname, 'data', 'internal_token');
const CHAT_URL = process.env.B24_CHAT_URL || '';
const ALLOW_LOCAL = process.env.B24_TEST_ALLOW_LOCAL === '1';   // tests only: webhook on localhost
const BOT_CODE = 'alparta_consultant';
const HIST_TTL = 6 * 3600e3;   // same as the widget dialog session

// ---------- storage ----------
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
let кэш = null;
function store() { if (!кэш) кэш = readJson(STORE, { portals: {} }); if (!кэш.portals) кэш.portals = {}; return кэш; }
function save() {
  const tmp = STORE + '.tmp-' + process.pid;
  fs.mkdirSync(path.dirname(STORE), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(store(), null, 1), { mode: 0o600 });
  fs.chmodSync(tmp, 0o600); fs.renameSync(tmp, STORE);
}
const byKey = key => { const s = store(); for (const [hid, p] of Object.entries(s.portals)) if (p.key === key) return [hid, p]; return [null, null]; };
const shopOf = key => readJson(SHOPS, {})[key] || null;
let _tok = { at: 0, v: '' };
const internalToken = () => { if (Date.now() - _tok.at > 60000) { try { _tok = { at: Date.now(), v: fs.readFileSync(TOKEN_FILE, 'utf8').trim() }; } catch { _tok = { at: Date.now(), v: '' }; } } return _tok.v; };

// ---------- log without personal data ----------
const h8 = s => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 8);
const log = (...a) => console.log('[b24]', new Date().toISOString(), ...a);

// ---------- rate limiting ----------
const окна = new Map();
function много(k, max, win) { const t = Date.now(), a = (окна.get(k) || []).filter(x => t - x < win); a.push(t); окна.set(k, a); if (окна.size > 50000) окна.clear(); return a.length > max; }
setInterval(() => { const t = Date.now(); for (const [k, a] of окна) if (!a.length || t - a[a.length - 1] > 86400e3) окна.delete(k); }, 600e3).unref();

// ---------- event body parsing (form-urlencoded with keys like data[PARAMS][MESSAGE]) ----------
const ОПАСНО = new Set(['__proto__', 'constructor', 'prototype']);
function nest(pairs) {
  const out = {};
  for (const [k, v] of pairs) {
    const m = String(k).match(/^([^[\]]+)((?:\[[^\]]*\])*)$/); if (!m) continue;
    const ч = [m[1], ...[...m[2].matchAll(/\[([^\]]*)\]/g)].map(x => x[1])];
    if (ч.some(x => ОПАСНО.has(x)) || ч.length > 8) continue;
    let o = out;
    for (let i = 0; i < ч.length - 1; i++) { const p = ч[i]; if (typeof o[p] !== 'object' || o[p] === null) o[p] = {}; o = o[p]; }
    o[ч[ч.length - 1]] = v;
  }
  return out;
}
function parseBody(raw, ctype) {
  if (/json/i.test(ctype || '')) { try { return JSON.parse(raw); } catch { return {}; } }
  return nest(new URLSearchParams(raw));
}
const readBody = (req, limit) => new Promise((ok, bad) => {
  let n = 0; const ch = [];
  req.on('data', c => { n += c.length; if (n > limit) { bad(new Error('big')); req.destroy(); } else ch.push(c); });
  req.on('end', () => ok(Buffer.concat(ch).toString('utf8'))); req.on('error', bad);
});
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const normHost = s => String(s || '').toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, '');

// event verification: secret in the URL (hid) + portal domain + application_token (pinned by the first accepted event after bot registration)
function verify(p, ev) {
  const auth = (ev && ev.auth) || {};
  const dom = normHost(auth.domain);
  if (!dom || dom !== normHost(p.portal)) return 'domain';
  const mid = String(auth.member_id || '');
  if (p.memberId && mid && !safeEq(mid, p.memberId)) return 'member';
  let t = String(auth.application_token || '');
  if (!t) { const bot = Object.values(((ev.data || {}).BOT) || {})[0] || {}; t = String(bot.application_token || (bot.AUTH || {}).application_token || ''); }
  if (t && !/^[a-z0-9]{16,64}$/i.test(t)) return 'badtoken';
  if (p.appToken) return t && safeEq(t, p.appToken) ? '' : 'token';
  // no token in the event (happens with webhook bots): rely on the URL secret + domain; pin the first token if one arrives
  if (t || (!p.memberId && mid)) { if (t) { p.appToken = t; p.appTokenAt = new Date().toISOString(); } if (!p.memberId && mid) p.memberId = mid; save(); }
  p.seenEvents = true;
  return '';
}

// ---------- portal REST call (direct) ----------
function restBase(p) { return String(p.webhook).replace(/\/*$/, '/'); }
async function b24(p, method, params, ms = 15000) {
  const r = await fetch(restBase(p) + method + '.json', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'ALPARTA-B24/1.0' },
    body: JSON.stringify(params || {}), signal: AbortSignal.timeout(ms), redirect: 'error' });
  const j = await r.json().catch(() => ({}));
  if (j && j.error) { const e = new Error(String(j.error) + (j.error_description ? ': ' + String(j.error_description).slice(0, 160) : '')); e.code = j.error; throw e; }
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return j.result;
}

// ---------- text for Bitrix ----------
function toBB(s) {
  s = String(s || '').replace(/\r/g, '');
  s = s.replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => `[URL=${u}]${t.replace(/[[\]]/g, '')}[/URL]`);
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '[B]$1[/B]').replace(/^#{1,4}\s*(.+)$/gm, '[B]$1[/B]').replace(/^\s*[-*]\s+/gm, '• ');
  return s.replace(/<\/?[a-z][^>]*>/gi, '').replace(/\n{3,}/g, '\n\n').trim();
}
function cardsBB(cards, reply) {
  const нов = (cards || []).filter(c => c && c.brand && c.number && !String(reply || '').includes(String(c.number))).slice(0, 5);
  if (!нов.length) return '';
  return '\n\n' + нов.map(c => `• [B]${c.brand} ${c.number}[/B]${c.name ? ' — ' + String(c.name).slice(0, 70) : ''}${c.price ? ', ' + c.price : ''}${c.term ? ', ' + c.term : ''}${c.avail ? ', в наличии ' + c.avail : ''}${c.link ? ' [URL=' + c.link + ']открыть[/URL]' : ''}`).join('\n');
}
function chunks(s, n = 3800) { const out = []; s = String(s); while (s.length > n) { let i = s.lastIndexOf('\n', n); if (i < n / 2) i = n; out.push(s.slice(0, i)); s = s.slice(i).replace(/^\n+/, ''); } if (s) out.push(s); return out; }

// ---------- recognition ----------
const ЗОВ = /(^|\s)(позов\S*|позвать|соедин\S*|переключ\S*|перевед\S*|нуж[еноа]н?|хочу|дайте|можно|свяжите|свяжитесь)\s.{0,40}(оператор\S*|менеджер\S*|человек\S*|сотрудник\S*|продавц\S*|консультант\S*\s+(?:живо|настоящ)\S*)/i;
const ЗОВ_КОРОТКО = /^\s*(оператор|менеджер|человек|живой человек|живого человека|позовите менеджера|позовите оператора)[\s.!?]*$/i;
const хочетЧеловека = t => ЗОВ.test(t) || ЗОВ_КОРОТКО.test(t) || /не\s+(хочу|буду)\s+(с\s+)?(бот|робот|ии)/i.test(t);
const ТЕЛ = /(?:\+?7|8)[\s\-()]*\d{3}[\s\-()]*\d{3}[\s\-]*\d{2}[\s\-]*\d{2}(?!\d)/;
const ПОЧТА = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const контакт = t => { const ph = String(t).match(ТЕЛ), em = String(t).match(ПОЧТА); return ph || em ? { phone: ph ? ph[0].replace(/[^\d+]/g, '') : '', email: em ? em[0] : '' } : null; };

// ---------- dialogs ----------
const диалоги = new Map();   // hid|chat -> { h: [], at, conn, transferred }
setInterval(() => { const t = Date.now(); for (const [k, d] of диалоги) if (t - d.at > HIST_TTL) диалоги.delete(k); }, 600e3).unref();
const очереди = new Map();
function вОчередь(k, fn) { const prev = очереди.get(k) || Promise.resolve(); const next = prev.then(fn, fn).catch(e => log('ошибка обработки', e.message)).finally(() => { if (очереди.get(k) === next) очереди.delete(k); }); очереди.set(k, next); return next; }

async function askEngine(p, d, text) {
  const r = await fetch(CHAT_URL, { method: 'POST', signal: AbortSignal.timeout(180000), headers: { 'content-type': 'application/json', 'x-widget-key': p.key, 'x-visitor': d.visitor,
    'x-internal-token': internalToken(), 'x-channel': 'b24', 'user-agent': 'ALPARTA-B24/1.0' }, body: JSON.stringify({ message: text, history: d.h.slice(-12), page: 'bitrix24/' + (d.conn || 'chat') }) });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ...j };
}
async function send(p, dialogId, text) {
  for (const part of chunks(text)) await b24(p, 'imbot.message.add', { BOT_ID: p.botId, CLIENT_ID: p.clientId, DIALOG_ID: dialogId, MESSAGE: part, URL_PREVIEW: 'N' });
}
async function toOperator(p, d, why) {
  if (!d.lines || !d.chatId || d.transferred) return false;
  try { await b24(p, 'imopenlines.bot.session.operator', { CHAT_ID: Number(d.chatId), CLIENT_ID: p.clientId, BOT_ID: p.botId }); d.transferred = true; p.stat = p.stat || {}; p.stat.toOperator = (p.stat.toOperator || 0) + 1; log(p.hid.slice(0, 6), 'на оператора', why, 'чат', h8(d.chatId)); return true; }
  catch (e) { log(p.hid.slice(0, 6), 'перевод на оператора не удался', e.code || e.message); return false; }
}
async function leadAdd(p, d, c, user) {
  const comments = d.h.filter(x => x.role === 'user').slice(-6).map(x => '— ' + String(x.content).slice(0, 300)).join('\n');
  const fields = { TITLE: 'Заявка из открытой линии (ИИ-консультант)', SOURCE_ID: 'OTHER', SOURCE_DESCRIPTION: 'ИИ-консультант ALPARTA, ' + (d.conn || 'открытая линия'),
    COMMENTS: 'Вопросы покупателя:\n' + comments, OPENED: 'Y' };
  if (user && user.NAME) fields.NAME = String(user.NAME).slice(0, 80);
  if (c.phone) fields.PHONE = [{ VALUE: c.phone, VALUE_TYPE: 'WORK' }];
  if (c.email) fields.EMAIL = [{ VALUE: c.email, VALUE_TYPE: 'WORK' }];
  try { const id = await b24(p, 'crm.lead.add', { fields }); log(p.hid.slice(0, 6), 'лид создан', id); return id; } catch (e) { log(p.hid.slice(0, 6), 'лид не создан', e.code || e.message); return null; }
}

function dialogOf(p, prm) {
  const chatId = String(prm.CHAT_ID || prm.TO_CHAT_ID || String(prm.DIALOG_ID || '').replace(/^chat/, '') || '');
  const k = p.hid + '|' + (chatId || prm.DIALOG_ID);
  let d = диалоги.get(k);
  if (!d) { d = { h: [], at: Date.now(), visitor: ('b24' + p.hid.slice(0, 8) + (chatId || String(prm.DIALOG_ID || '')).replace(/\D/g, '')).slice(0, 40) }; диалоги.set(k, d); }
  d.at = Date.now(); d.chatId = chatId; d.dialogId = String(prm.DIALOG_ID || (chatId ? 'chat' + chatId : ''));
  d.lines = String(prm.CHAT_ENTITY_TYPE || '').toUpperCase() === 'LINES';
  d.conn = d.lines ? (String(prm.CHAT_ENTITY_ID || '').split('|')[0].replace(/[^a-z0-9_.-]/gi, '').slice(0, 30) || 'lines') : 'chat';
  return { k, d };
}

async function onMessage(p, ev) {
  const data = ev.data || {}, prm = data.PARAMS || {}, user = data.USER || {};
  if (String(prm.SYSTEM || 'N') === 'Y' || String(user.IS_BOT || 'N') === 'Y' || String(prm.FROM_USER_ID) === String(p.botId)) return;
  const { k, d } = dialogOf(p, prm);
  if (!d.dialogId) return;
  const text = String(prm.MESSAGE || '').replace(/\[(\/?)(b|i|u|s|br|url[^\]]*|user[^\]]*|quote|code)\]/gi, ' ').trim().slice(0, 2000);
  if (много('chatm:' + k, 6, 60e3) || много('chath:' + k, 60, 3600e3)) { log(p.hid.slice(0, 6), 'частота чата', h8(k)); return; }
  if (много('portal:' + p.hid, Number(p.maxHour) || 600, 3600e3)) { log(p.hid.slice(0, 6), 'частота портала'); await toOperator(p, d, 'portal-rate'); return; }
  p.lastEventAt = new Date().toISOString(); p.stat = p.stat || {}; p.stat.messages = (p.stat.messages || 0) + 1;
  const t0 = Date.now();
  if (!text) { await send(p, d.dialogId, 'Пришлите, пожалуйста, вопрос текстом: номер детали, VIN или марку, модель и год машины.'); return; }
  if (хочетЧеловека(text)) {
    if (d.lines) { await send(p, d.dialogId, 'Передаю ваш вопрос менеджеру магазина, он ответит здесь же.'); await toOperator(p, d, 'просит человека'); }
    else await send(p, d.dialogId, 'Здесь отвечает ИИ-консультант. В открытой линии магазина я передам диалог менеджеру.');
    return;
  }
  try { await b24(p, 'imbot.chat.sendTyping', { BOT_ID: p.botId, CLIENT_ID: p.clientId, DIALOG_ID: d.dialogId }, 5000); } catch { /* non-critical */ }
  let r;
  try { r = await askEngine(p, d, text); }
  catch (e) { log(p.hid.slice(0, 6), 'движок не ответил', e.message); if (!(await toOperator(p, d, 'движок недоступен'))) await send(p, d.dialogId, 'Консультант сейчас не ответил. Повторите, пожалуйста, вопрос через минуту.'); return; }
  if (r.status === 403 || r.status >= 500) { log(p.hid.slice(0, 6), 'движок', r.status); if (!(await toOperator(p, d, 'консультант отключён'))) await send(p, d.dialogId, 'Консультант сейчас недоступен, вопрос увидит менеджер магазина.'); return; }
  const reply = String(r.reply || '').trim();
  if (reply) {
    d.h.push({ role: 'user', content: text }, { role: 'assistant', content: reply }); d.h = d.h.slice(-16);
    await send(p, d.dialogId, toBB(reply) + cardsBB(r.cards, reply));
  }
  log(p.hid.slice(0, 6), 'ответ', d.conn, 'чат', h8(k), 'вопрос', text.length, 'зн.', 'ответ', reply.length, 'зн.', (Date.now() - t0) + ' мс', r.limit ? 'лимит:' + r.limit : '');
  const c = контакт(text);
  if (c) { p.stat.contacts = (p.stat.contacts || 0) + 1; if (p.crmLead) await leadAdd(p, d, c, user); if (p.operatorOnContact !== false) await toOperator(p, d, 'оставил контакт'); }
  else if (r.limit && r.limit !== 'challenge') await toOperator(p, d, 'лимит ' + r.limit);
  else if (!reply) await toOperator(p, d, 'пустой ответ');
}
async function onJoin(p, ev) {
  const prm = (ev.data || {}).PARAMS || {};
  const { d } = dialogOf(p, prm); if (!d.dialogId) return;
  d.transferred = false; d.h = [];
  const shop = shopOf(p.key) || {};
  const g = p.greeting || (shop.theme && shop.theme.greeting) || 'Здравствуйте! Я ИИ-консультант магазина. Напишите номер детали, VIN или марку, модель и год машины — подберу детали и аналоги. Нужен менеджер — напишите «менеджер».';
  await send(p, d.dialogId, toBB(g));
  log(p.hid.slice(0, 6), 'приветствие', d.conn);
}

// ---------- event route (mount in the server before form parsing and origin checks) ----------
function mountEvents(app) {
  app.post('/b24/event/:hid', async (req, res) => {
    const ip = String(req.ip || '');
    if (много('ip:' + ip, 600, 60e3)) return res.status(429).end();
    const hid = String(req.params.hid || ''); if (!/^[a-z0-9]{24,64}$/.test(hid)) return res.status(404).end();
    const p = store().portals[hid];
    if (!p || p.enabled === false) { await readBody(req, 65536).catch(() => ''); return res.status(404).end(); }
    let ev; try { ev = parseBody(await readBody(req, 131072), req.get('content-type')); } catch { return res.status(413).end(); }
    const why = verify(p, ev);
    if (why) { log(hid.slice(0, 6), 'событие отклонено', why, h8(ip)); return res.status(403).end(); }
    res.status(200).send('ok');   // Bitrix expects a fast reply; processing continues afterwards
    p.hid = hid;
    const e = String(ev.event || '').toUpperCase();
    const prm = (ev.data || {}).PARAMS || {};
    const k = hid + '|' + (prm.CHAT_ID || prm.TO_CHAT_ID || prm.DIALOG_ID || '');
    if (e === 'ONIMBOTMESSAGEADD') вОчередь(k, () => onMessage(p, ev).finally(() => { try { save(); } catch {} }));
    else if (e === 'ONIMBOTJOINCHAT') вОчередь(k, () => onJoin(p, ev));
    else if (e === 'ONIMBOTDELETE') { p.enabled = false; p.botDeletedAt = new Date().toISOString(); save(); log(hid.slice(0, 6), 'бот удалён в портале'); }
    else log(hid.slice(0, 6), 'событие', e.slice(0, 40));
  });
}

// ---------- connecting from the cabinet ----------
const privIp = ip => {
  if (net.isIPv6(ip)) { const l = ip.toLowerCase(); if (l.startsWith('::ffff:')) return privIp(l.slice(7)); return l === '::' || l === '::1' || /^f[cd]/.test(l) || /^fe[89ab]/.test(l); }
  const q = ip.split('.').map(Number); if (q.length !== 4 || q.some(x => !(x >= 0 && x <= 255))) return true;
  return q[0] === 0 || q[0] === 10 || q[0] === 127 || (q[0] === 100 && q[1] >= 64 && q[1] <= 127) || (q[0] === 169 && q[1] === 254) || (q[0] === 172 && q[1] >= 16 && q[1] <= 31) || (q[0] === 192 && q[1] === 168) || q[0] >= 224;
};
async function publicHost(host) {
  if (ALLOW_LOCAL) return true;
  host = String(host).toLowerCase(); if (!host || host === 'localhost' || /\.(local|localhost|internal)$/.test(host)) return false;
  if (net.isIP(host)) return !privIp(host);
  try { const r = await dns.lookup(host, { all: true }); return r.length > 0 && r.every(x => !privIp(x.address)); } catch { return false; }
}
// inbound webhook URL: https://portal/rest/<id>/<token>/ (a trailing method name is stripped)
function normWebhook(s) {
  s = String(s || '').trim();
  let u; try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' && !(ALLOW_LOCAL && u.protocol === 'http:')) return null;
  const m = u.pathname.match(/^\/rest\/(\d{1,9})\/([a-z0-9]{8,64})(?:\/|\/[a-z0-9_.]*)?$/i);
  if (!m || u.username || u.password) return null;
  return { url: `${u.protocol}//${u.host}/rest/${m[1]}/${m[2]}/`, host: u.host.toLowerCase() };
}
const mask = w => String(w || '').replace(/(\/rest\/\d+\/)([a-z0-9]{3})[a-z0-9]+(\/)/i, '$1$2…$3');

async function connect({ key, userId, webhook, baseUrl, crmLead, operatorOnContact }) {
  const w = normWebhook(webhook); if (!w) return { ok: false, error: 'Адрес вебхука не похож на входящий вебхук Битрикс24. Нужен вид https://ваш-портал.bitrix24.ru/rest/1/xxxxxxxxxxxx/' };
  if (!(await publicHost(w.host.replace(/:\d+$/, '')))) return { ok: false, error: 'Адрес портала недоступен из интернета.' };
  let [hid, p] = byKey(key);
  const fresh = !p || normHost(p.portal) !== normHost(w.host);
  const cand = { ...(p || {}), key, userId, webhook: w.url, portal: w.host, clientId: (!fresh && p && p.clientId) || crypto.randomBytes(16).toString('hex') };
  let scope;
  try { scope = await b24(cand, 'scope'); } catch (e) { return { ok: false, error: 'Портал не принял вебхук: ' + (e.code === 'invalid_token' || e.code === 'NO_AUTH_FOUND' ? 'вебхук не найден или удалён' : e.message) }; }
  const need = ['imbot', 'imopenlines'].filter(s => !(scope || []).includes(s));
  if (need.length) return { ok: false, error: 'У вебхука не хватает прав: ' + need.join(', ') + '. Отредактируйте вебхук в Битрикс24 и отметьте «Чат-боты (imbot)» и «Открытые линии (imopenlines)».' };
  if (crmLead && !(scope || []).includes('crm')) return { ok: false, error: 'Для создания лидов у вебхука нужно право CRM (crm), или снимите галочку «создавать лид».' };
  if (fresh) { if (p && p.botId) { try { await b24(p, 'imbot.unregister', { BOT_ID: p.botId, CLIENT_ID: p.clientId }); } catch { /* the old portal may have been deleted */ } } hid = crypto.randomBytes(16).toString('hex'); cand.appToken = null; cand.memberId = null; cand.botId = null; cand.lastEventAt = null; }
  const handler = String(baseUrl).replace(/\/$/, '') + '/b24/event/' + hid;
  const shop = shopOf(key) || {};
  const props = { NAME: 'ИИ-консультант', LAST_NAME: String(shop.shortName || shop.theme && shop.theme.title || '').replace(/\s*\(.*$/, '').slice(0, 40) || 'подбора запчастей', WORK_POSITION: 'Подбор автозапчастей по VIN и номеру · ALPARTA', COLOR: 'AZURE' };
  if (!cand.botId) {
    try {
      cand.botId = await b24(cand, 'imbot.register', { CODE: BOT_CODE, TYPE: 'O', OPENLINE: 'Y', CLIENT_ID: cand.clientId, EVENT_MESSAGE_ADD: handler, EVENT_WELCOME_MESSAGE: handler, EVENT_BOT_DELETE: handler, PROPERTIES: props });
    } catch (e) {
      let found = null; try { const list = await b24(cand, 'imbot.bot.list', { CLIENT_ID: cand.clientId }); found = Object.values(list || {}).find(b => b && b.CODE === BOT_CODE); } catch {}
      if (!found) return { ok: false, error: 'Битрикс24 не дал создать бота: ' + e.message };
      cand.botId = Number(found.ID);
    }
  } else {
    try { await b24(cand, 'imbot.update', { BOT_ID: cand.botId, CLIENT_ID: cand.clientId, FIELDS: { EVENT_MESSAGE_ADD: handler, EVENT_WELCOME_MESSAGE: handler, EVENT_BOT_DELETE: handler, PROPERTIES: props } }); } catch (e) { log(hid.slice(0, 6), 'imbot.update', e.code || e.message); }
  }
  cand.crmLead = !!crmLead; cand.operatorOnContact = operatorOnContact !== false; cand.enabled = true; cand.connectedAt = cand.connectedAt || new Date().toISOString(); cand.updatedAt = new Date().toISOString();
  delete cand.hid;
  const s = store(); for (const [h, x] of Object.entries(s.portals)) if (x.key === key && h !== hid) delete s.portals[h];
  s.portals[hid] = cand; save();
  log(hid.slice(0, 6), 'подключён портал', h8(w.host), 'бот', cand.botId);
  return { ok: true, hid, botId: cand.botId, lines: await lines(cand).catch(() => []) };
}
async function lines(p) {
  const list = await b24(p, 'imopenlines.config.list.get', { PARAMS: { select: ['ID', 'LINE_NAME', 'ACTIVE'] } });
  const out = [];
  for (const l of (list || []).slice(0, 20)) {
    let bot = null; try { const c = await b24(p, 'imopenlines.config.get', { CONFIG_ID: l.ID }); bot = c && c.WELCOME_BOT_ENABLE === 'Y' ? Number(c.WELCOME_BOT_ID) : null; } catch {}
    out.push({ id: Number(l.ID), name: String(l.LINE_NAME || 'Линия ' + l.ID).slice(0, 80), active: l.ACTIVE === 'Y', bot, ours: bot === Number(p.botId) });
  }
  return out;
}
async function bindLines(key, ids) {
  const [, p] = byKey(key); if (!p || !p.botId) return { ok: false, error: 'Сначала подключите портал.' };
  const want = new Set((ids || []).map(Number).filter(Boolean));
  const ls = await lines(p); const errs = [];
  for (const l of ls) {
    if (want.has(l.id) && !l.ours) { try { await b24(p, 'imopenlines.config.update', { CONFIG_ID: l.id, PARAMS: { WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: p.botId, WELCOME_BOT_JOIN: 'always', WELCOME_BOT_LEFT: 'queue' } }); } catch (e) { errs.push(l.name + ': ' + e.message); } }
    if (!want.has(l.id) && l.ours) { try { await b24(p, 'imopenlines.config.update', { CONFIG_ID: l.id, PARAMS: { WELCOME_BOT_ENABLE: 'N' } }); } catch (e) { errs.push(l.name + ': ' + e.message); } }
  }
  p.lines = [...want]; save();
  return { ok: !errs.length, error: errs.join('; '), lines: await lines(p).catch(() => ls) };
}
async function check(key) {
  const [hid, p] = byKey(key); const r = { ok: false, items: [] };
  const add = (ok, text) => r.items.push({ ok, text });
  if (!p) { add(false, 'Портал не подключён.'); return r; }
  let scope = null; try { scope = await b24(p, 'scope'); add(true, 'Вебхук работает, портал ' + p.portal); } catch (e) { add(false, 'Вебхук не отвечает: ' + e.message); return r; }
  const need = ['imbot', 'imopenlines'].filter(s => !scope.includes(s)); add(!need.length, need.length ? 'Не хватает прав: ' + need.join(', ') : 'Права imbot и imopenlines есть' + (scope.includes('crm') ? ', CRM тоже' : ' (CRM нет — лиды создаваться не будут)'));
  try { const list = await b24(p, 'imbot.bot.list', { CLIENT_ID: p.clientId }); const ok = Object.values(list || {}).some(b => Number(b.ID) === Number(p.botId)); add(ok, ok ? 'Бот «ИИ-консультант» есть в портале (id ' + p.botId + ')' : 'Бот не найден в портале — нажмите «Подключить» ещё раз'); } catch (e) { add(false, 'Список ботов не получен: ' + e.message); }
  let ls = []; try { ls = await lines(p); const our = ls.filter(l => l.ours); add(our.length > 0, our.length ? 'Бот отвечает первым на линиях: ' + our.map(l => l.name).join(', ') : 'Бот не назначен ни на одну открытую линию — отметьте линии ниже'); } catch (e) { add(false, 'Открытые линии не прочитаны: ' + e.message); }
  try { const h = await fetch(CHAT_URL + '/health', { signal: AbortSignal.timeout(5000) }).then(x => x.json()); add(!!h.ok, h.ok ? 'Консультант ALPARTA на связи' : 'Консультант ALPARTA не отвечает'); } catch { add(false, 'Консультант ALPARTA не отвечает'); }
  const shop = shopOf(key); add(!!(shop && shop.enabled !== false), shop && shop.enabled !== false ? 'Консультант магазина включён' : 'Консультант магазина выключен (пробный период или оплата)');
  add(!!(p.appToken || p.lastEventAt), (p.appToken || p.lastEventAt) ? 'События от портала приходят' + (p.lastEventAt ? ', последнее ' + new Date(p.lastEventAt).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' }) + ' МСК' : '') : 'Событий от портала ещё не было — напишите в подключённый канал');
  r.ok = r.items.every(x => x.ok); r.lines = ls; r.hid = hid;
  return r;
}
async function disconnect(key) {
  const [hid, p] = byKey(key); if (!p) return { ok: true };
  if (p.botId) { try { await b24(p, 'imbot.unregister', { BOT_ID: p.botId, CLIENT_ID: p.clientId }); } catch (e) { log(hid.slice(0, 6), 'imbot.unregister', e.code || e.message); } }
  p.enabled = false; p.botId = null; p.appToken = null; p.memberId = null; p.disconnectedAt = new Date().toISOString(); save();
  return { ok: true };
}

// ---------- cabinet card ----------
const flash = new Map();
function card(key, esc, uid) {
  const [, p] = byKey(key); const f = flash.get(uid); if (f) flash.delete(uid);
  const on = p && p.enabled !== false && p.botId;
  const st = on ? `<span class="st on">подключено</span> · портал <b>${esc(p.portal)}</b>, вебхук ${esc(mask(p.webhook))}` : '<span class="st off">не подключено</span>';
  const ls = (f && f.lines) || [];
  const res = f ? `<div class=${f.ok ? 'hint' : 'err'} style="margin:10px 0">${esc(f.text || '')}${f.items ? '<ul style="margin:6px 0 0 18px;padding:0">' + f.items.map(i => `<li>${i.ok ? '✅' : '⚠️'} ${esc(i.text)}</li>`).join('') + '</ul>' : ''}</div>` : '';
  const linesForm = on ? `<form method=post action=/lk/consultant/b24/lines style="margin-top:12px"><b>На каких открытых линиях консультант отвечает первым</b>
    ${ls.length ? ls.map(l => `<label style="display:flex;gap:8px;margin:4px 0"><input type=checkbox name=line value=${l.id} ${l.ours ? 'checked' : ''} style="width:auto"><span>${esc(l.name)}${l.active ? '' : ' (линия выключена)'}${l.bot && !l.ours ? ' — сейчас там другой бот' : ''}</span></label>`).join('') : '<p class=muted style=margin:4px 0>Список линий появится после «Проверить подключение».</p>'}
    ${ls.length ? '<button class="btn ghost sm">Сохранить линии</button>' : ''}</form>` : '';
  return `<div class=card id=b24><h2>Каналы: Битрикс24 Открытые линии</h2>
  <style>#b24 .st{display:inline-block;padding:2px 10px;border-radius:20px;font-weight:700;font-size:13px}#b24 .on{background:#e3f6ea;color:#0a7a3a}#b24 .off{background:#f1f3f7;color:#5b6475}#b24 ol{margin:6px 0 10px 18px;padding:0;line-height:1.6}</style>
  <p>Статус: ${st}</p>
  <p class=muted style=margin-top:0>Если WhatsApp, Telegram, VK, MAX, Авито и другие каналы уже собраны в Битрикс24 (Контакт-центр → Открытые линии), консультант встаёт в них первым: отвечает покупателю тем же подбором, что и окно на сайте (ваш ABCP, цены, наличие, настройки), а менеджеру передаёт диалог, когда покупатель просит человека или оставил телефон. Менеджер продолжает переписку в Битрикс24 как обычно.</p>
  <ol>
   <li>В Битрикс24 под администратором: <b>Приложения → Разработчикам → Другое → Входящий вебхук</b>.</li>
   <li>Права: <b>Чат-боты (imbot)</b>, <b>Открытые линии (imopenlines)</b>, если нужны лиды — <b>CRM (crm)</b>. Сохраните.</li>
   <li>Скопируйте адрес вебхука (вида https://ваш-портал.bitrix24.ru/rest/1/xxxxxxxx/) и вставьте ниже, нажмите «Подключить».</li>
   <li>Отметьте открытые линии, где консультант отвечает первым (или в Битрикс24: Контакт-центр → линия → «Чат-бот» → «ИИ-консультант», отключать бота при переводе на оператора).</li>
   <li>Напишите в подключённый канал (например, в Telegram магазина) номер детали или VIN — придёт ответ консультанта.</li>
  </ol>
  ${res}
  <form method=post action=/lk/consultant/b24>
   <div><label>Адрес входящего вебхука Битрикс24</label><input name=webhook type=password autocomplete=off placeholder="${on ? 'сохранён — вставьте новый, чтобы заменить' : 'https://ваш-портал.bitrix24.ru/rest/1/xxxxxxxx/'}" ${on ? '' : 'required'}></div>
   <label style="display:flex;gap:8px;margin:8px 0"><input type=checkbox name=operatorOnContact value=1 ${!p || p.operatorOnContact !== false ? 'checked' : ''} style="width:auto"><span>Передавать диалог менеджеру, когда покупатель оставил телефон или почту</span></label>
   <label style="display:flex;gap:8px;margin:8px 0"><input type=checkbox name=crmLead value=1 ${p && p.crmLead ? 'checked' : ''} style="width:auto"><span>Создавать лид в CRM с вопросами покупателя, когда он оставил контакт (если открытая линия уже создаёт лиды сама — не включайте)</span></label>
   <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button class="btn grad">${on ? 'Сохранить' : 'Подключить'}</button></div>
  </form>
  ${on ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><form method=post action=/lk/consultant/b24/check><button class="btn ghost sm">Проверить подключение</button></form><form method=post action=/lk/consultant/b24/off onsubmit="return confirm('Отключить консультанта от Битрикс24? Бот будет удалён из портала.')"><button class="btn ghost sm">Отключить</button></form></div>` : ''}
  ${linesForm}
  <p class=muted style="font-size:13px;margin-top:10px">Ответы в открытых линиях считаются диалогами консультанта так же, как в окне на сайте. Адрес вебхука хранится у нас в закрытом файле и никому не показывается.</p></div>`;
}
function mountCabinet(app, { db, requireUser, BASE_URL }) {
  const myKey = uid => { const r = db.prepare("SELECT widget_key FROM requests WHERE user_id=? AND product='consultant' AND widget_key IS NOT NULL ORDER BY id DESC").get(uid); return r && r.widget_key; };
  const back = (res) => res.redirect('/lk/consultant#b24');
  const guard = (req, res) => { if (много('cab:' + req.user.id, 20, 600e3)) { flash.set(req.user.id, { ok: false, text: 'Слишком много попыток, подождите 10 минут.' }); back(res); return null; } const k = myKey(req.user.id); if (!k) { res.redirect('/lk/consultant'); return null; } return k; };
  app.post('/lk/consultant/b24', requireUser, async (req, res) => {
    const key = guard(req, res); if (!key) return;
    const b = req.body || {}; const [, p] = byKey(key);
    try {
      if (!String(b.webhook || '').trim() && p && p.botId) { p.crmLead = !!b.crmLead; p.operatorOnContact = !!b.operatorOnContact; save(); flash.set(req.user.id, { ok: true, text: 'Настройки сохранены.' }); return back(res); }
      const r = await connect({ key, userId: req.user.id, webhook: b.webhook, baseUrl: BASE_URL, crmLead: !!b.crmLead, operatorOnContact: !!b.operatorOnContact });
      flash.set(req.user.id, r.ok ? { ok: true, text: 'Подключено: бот «ИИ-консультант» создан в портале. Отметьте линии, где он отвечает первым.', lines: r.lines } : { ok: false, text: r.error });
    } catch (e) { log('кабинет: подключение', e.message); flash.set(req.user.id, { ok: false, text: 'Не получилось подключить: ' + e.message }); }
    back(res);
  });
  app.post('/lk/consultant/b24/check', requireUser, async (req, res) => {
    const key = guard(req, res); if (!key) return;
    try { const r = await check(key); flash.set(req.user.id, { ok: r.ok, text: r.ok ? 'Всё работает.' : 'Есть что поправить:', items: r.items, lines: r.lines }); } catch (e) { flash.set(req.user.id, { ok: false, text: 'Проверка не удалась: ' + e.message }); }
    back(res);
  });
  app.post('/lk/consultant/b24/lines', requireUser, async (req, res) => {
    const key = guard(req, res); if (!key) return;
    const ids = [].concat(req.body && req.body.line || []);
    try { const r = await bindLines(key, ids); flash.set(req.user.id, { ok: r.ok, text: r.ok ? 'Линии сохранены.' : 'Часть линий не сохранилась: ' + r.error, lines: r.lines }); } catch (e) { flash.set(req.user.id, { ok: false, text: 'Не получилось сохранить линии: ' + e.message }); }
    back(res);
  });
  app.post('/lk/consultant/b24/off', requireUser, async (req, res) => {
    const key = guard(req, res); if (!key) return;
    await disconnect(key).catch(() => {}); flash.set(req.user.id, { ok: true, text: 'Отключено, бот удалён из портала.' }); back(res);
  });
}

module.exports = { mountEvents, mountCabinet, card, connect, check, bindLines, disconnect, _t: { nest, parseBody, verify, toBB, cardsBB, хочетЧеловека, контакт, normWebhook, store, save, reset: () => { кэш = null; диалоги.clear(); окна.clear(); } } };
