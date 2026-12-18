// Alparta: landing page and a single cabinet for auto-parts store services.
// E-mail registration with confirmation, product requests, invoices, request admin.
// Mail goes through an SMTP relay service; owner notifications go to Telegram.
const express = require('express');
const cookieParser = require('cookie-parser');
const Database = require('better-sqlite3');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { landing, page, head } = require('./landing');
const { PRODUCTS, PLANS, DISCOUNTS } = require('./catalog');
const i18n = require('./i18n');

const PORT = process.env.PORT || 3255;
const BASE_URL = process.env.BASE_URL || 'http://localhost:3255';
const ADMIN_EMAILS = String(process.env.ADMIN_EMAILS || 'owner@example.com').toLowerCase().split(/[\s,]+/).filter(Boolean);
const WIDGET_SRC = BASE_URL + '/widget.js';   // the consultant widget is served from the main domain
fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });
const SECRET_FILE = path.join(__dirname, 'data', 'secret.key');
if (!fs.existsSync(SECRET_FILE)) fs.writeFileSync(SECRET_FILE, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
const SECRET = fs.readFileSync(SECRET_FILE, 'utf8');
const SUPPORT_TG = process.env.SUPPORT_TG || 'NewALPARTABot';   // public support Telegram handle (without @)
const SUPPORT_PHONE = process.env.SUPPORT_PHONE || '';   // support phone, digits only (optional)
const SUPPORT_MAX_URL = process.env.SUPPORT_MAX_URL || '';   // support MAX link (optional)

// ---- mail and Telegram ----
// mail.js builds the letters (layout, languages, unsubscribe); raw means the letter is already in the right language, do not translate
async function sendMail(to, subject, html, opts = {}) {
  const url = process.env.MAIL_RELAY_URL, sec = process.env.MAIL_RELAY_SECRET;
  if (!url || !sec) { console.log('[mail] relay not configured:', subject, '->', to); return false; }
  if (!opts.raw && i18n.cur() === 'en') { subject = i18n.tr(subject); html = i18n.tr(html); }
  try {
    const r = await fetch(url + '/send', { method: 'POST', headers: { 'content-type': 'application/json', 'x-relay-secret': sec }, body: JSON.stringify({ to, subject, html, from: process.env.MAIL_FROM || 'Alparta <noreply@alparta.ru>', reply_to: opts.replyTo || 'info@alparta.ru', headers: opts.headers }), signal: AbortSignal.timeout(20000) });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.ok) { sendMail.lastId = d.id || null; return true; }   // relay Message-ID of the letter, logged by mail.js
    console.error('[mail] relay rejected:', r.status, d.error || ''); return false;
  } catch (e) { console.error('[mail]', e.message); return false; }
}
const _tgSeen = new Map(), _tgKeySent = new Map(), _tgPend = new Map();   // de-duplication of owner notifications
function tgNotify(text, opts) {
  opts = opts || {}; const now = Date.now();
  for (const [k, t] of _tgSeen) if (now - t > 600e3) _tgSeen.delete(k);
  for (const [k, t] of _tgKeySent) if (now - t > 86400e3) _tgKeySent.delete(k);
  if (opts.key) {   // one event per (key, type) per 24 h; updates within 3 min are merged into one message with the latest value
    if (_tgKeySent.has(opts.key)) return Promise.resolve(false);
    const p = _tgPend.get(opts.key);
    if (p) { p.text = text; return Promise.resolve(false); }
    const rec = { text }; _tgPend.set(opts.key, rec);
    rec.timer = setTimeout(() => { _tgPend.delete(opts.key); _tgKeySent.set(opts.key, Date.now()); tgNotifyRaw(rec.text).catch(() => {}); }, opts.debounce || 180e3);
    return Promise.resolve(true);
  }
  const h = String(text); if (_tgSeen.has(h)) return Promise.resolve(false);   // the same text is not repeated within 10 min
  _tgSeen.set(h, now); return tgNotifyRaw(text);
}
async function tgNotifyRaw(text) {
  const tok = process.env.TG_BOT_TOKEN, chats = String(process.env.OWNER_TG_ID || '0').split(',').map(x => x.trim()).filter(Boolean);   // owner and admins
  if (!tok) return false;
  if (/[\w.+-]+@example\.com/i.test(String(text))) return false;   // test cabinets *@example.com: no notifications
  const one = async chat => { try { const r = await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text: '[Alparta] ' + text, disable_web_page_preview: true }), signal: AbortSignal.timeout(10000) }); return r.ok; } catch (e) { console.error('[tg]', chat, e.message); return false; } };
  return (await Promise.all(chats.map(one))).some(Boolean);
}
const esc = s => String(s == null ? '' : s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
const mailShell = (title, body) => `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0f1b33"><img src="${BASE_URL}/word-sm.png" alt="Alparta" style="height:22px"><h3 style="margin:18px 0 10px">${title}</h3>${body}<hr style="border:0;border-top:1px solid #e3e8f2;margin:22px 0"><p style="color:#8a94a6;font-size:12px">Если вы не запрашивали это письмо, просто проигнорируйте его.</p></div>`;
const mailBtn = (href, text) => `<p><a href="${href}" style="display:inline-block;background:#0a5bd8;color:#fff;text-decoration:none;padding:12px 24px;border-radius:10px;font-weight:700">${text}</a></p><p style="color:#8a94a6;font-size:13px;word-break:break-all">Или откройте ссылку: ${href}</p>`;

// ---- database ----
const db = new Database(path.join(__dirname, 'data', 'alparta.db'), { timeout: 20000 });
db.pragma('journal_mode = WAL');
db.exec(`CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, pass_hash TEXT, pass_salt TEXT,
  name TEXT, company TEXT, inn TEXT, phone TEXT, telegram TEXT, site TEXT, email_verified INTEGER DEFAULT 0, verify_token TEXT, reset_token TEXT, reset_exp INTEGER,
  want TEXT, active INTEGER DEFAULT 1, created_at TEXT DEFAULT (datetime('now')), last_login TEXT, last_ip TEXT);
CREATE TABLE IF NOT EXISTS requests (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, product TEXT NOT NULL, tariff TEXT, kind TEXT DEFAULT 'connect',
  site TEXT, comment TEXT, status TEXT DEFAULT 'new', admin_note TEXT, widget_key TEXT, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS demo_log (id INTEGER PRIMARY KEY AUTOINCREMENT, q TEXT, found INTEGER, ip TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS leads (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, contact TEXT, site TEXT, product TEXT, ip TEXT, status TEXT DEFAULT 'new', created_at TEXT DEFAULT (datetime('now')));`);

for (const c of ['seen_at TEXT', 'tried_consultant INTEGER']) { try { db.exec('ALTER TABLE users ADD COLUMN ' + c); } catch {} }
const MAILTRACK = null;   // mail tracking module is not part of the public version
const mail = require('./mail')({ db, BASE_URL, SECRET, sendRaw: sendMail, mailtrack: MAILTRACK });
const fmtNow = () => new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
// ---- passwords, sessions, form protection ----
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[a-zA-Z]{2,}$/;
function passwordProblems(pw) {
  const p = [], s = String(pw || '');
  if (s.length < 8) p.push('минимум 8 символов');
  if (!/[a-zа-я]/.test(s)) p.push('строчная буква');
  if (!/[A-ZА-Я]/.test(s)) p.push('заглавная буква');
  if (!/\d/.test(s)) p.push('цифра');
  return p;
}
const hashPass = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
const sameHash = (a, b) => a && b && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const newSalt = () => crypto.randomBytes(16).toString('hex');
const _tries = new Map();
function tooMany(key, max = 10, win = 600e3) { const now = Date.now(); const a = (_tries.get(key) || []).filter(t => now - t < win); a.push(now); _tries.set(key, a); return a.length > max; }
setInterval(() => { const now = Date.now(); for (const [k, a] of _tries) if (!a.some(t => now - t < 600e3)) _tries.delete(k); }, 300e3).unref();
const clientIp = req => String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
function signSession(o) { const p = Buffer.from(JSON.stringify(o)).toString('base64url'); return p + '.' + crypto.createHmac('sha256', SECRET).update(p).digest('base64url'); }
function readSession(c) { if (!c) return null; const [p, sig] = c.split('.'); if (!p || !sig) return null; const good = crypto.createHmac('sha256', SECRET).update(p).digest('base64url'); if (!sameHash(sig, good)) return null; try { const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.exp > Date.now() ? o : null; } catch { return null; } }
const login = (res, u) => res.clearCookie('al_as') && res.cookie('al_sess', signSession({ uid: u.id, exp: Date.now() + 14 * 864e5 }), { httpOnly: true, sameSite: 'lax', secure: BASE_URL.startsWith('https'), maxAge: 14 * 864e5 });
const isAdmin = u => !!u && ADMIN_EMAILS.includes(u.email);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
// Consultant widget served from the main domain: the embed code for sites is <BASE_URL>/widget.js.
// /widget.js and /api/chat/* are proxied as-is to the consultant service (local port CONSULTANT_PORT).
// Mounted before all other handlers: requests come from store websites (foreign Origin) and must not be cut by form checks or translation.
app.use((req, res, next) => {
  if (req.path !== '/widget.js' && req.path !== '/api/chat' && !req.path.startsWith('/api/chat/')) return next();
  if (req.path.startsWith('/api/chat/internal')) return res.status(404).end();
  const h = { ...req.headers, host: process.env.CONSULTANT_HOST || '127.0.0.1' }; delete h.cookie; delete h['x-internal-token'];
  { const km = String(req.headers.cookie || '').match(/(?:^|;\s*)(kmc=[a-f0-9]{32})/); if (km && /^\/api\/chat\/(live\/c|handoff\/m)\//.test(req.path)) h.cookie = km[1]; }   // only the manager browser id is forwarded, used to claim a dialog
  const p = require('http').request({ host: '127.0.0.1', port: Number(process.env.CONSULTANT_PORT || 3097), path: req.originalUrl, method: req.method, headers: h }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  p.setTimeout(300000, () => p.destroy());
  p.on('error', () => {   // consultant is down: serve widget.js from disk (the window hides itself), API answers 503 with CORS so the site console has no CORS errors
    if (res.headersSent) return;
    if (req.path === '/widget.js') { try { return res.set({ 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }).send(require('fs').readFileSync(process.env.WIDGET_FALLBACK_FILE || path.join(__dirname, 'public', 'widget.js'))); } catch { return res.type('application/javascript').send('/* consultant temporarily unavailable */'); } }
    const o = req.get('origin'); if (o) res.set({ 'Access-Control-Allow-Origin': o, Vary: 'Origin', 'Access-Control-Allow-Headers': 'content-type, x-widget-key, x-visitor, x-visitor-token, x-fx, x-fp', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
    if (req.method === 'OPTIONS') return res.status(204).end();
    res.status(503).json({ ok: false, down: true });
  });
  req.pipe(p);
});
// browser extension API: /tetrika/api/* is proxied to a local service (127.0.0.1:3297); the service checks the token itself
app.use("/tetrika/api", (req, res) => {
  const h = { ...req.headers, host: "127.0.0.1" }; delete h.cookie;
  const p = require("http").request({ host: "127.0.0.1", port: 3297, path: req.url, method: req.method, headers: h }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  p.setTimeout(120000, () => p.destroy());
  p.on("error", () => { if (!res.headersSent) res.status(502).end(); });
  req.pipe(p);
});
require('./b24bridge').mountEvents(app);   // Bitrix24 events (open-lines bot), mounted before the redirect, form parsing and origin check
// canonical host: www and test hosts are redirected to it (except the health check)
const CANON = new URL(BASE_URL).host;
app.use((req, res, next) => { const h = String(req.headers.host || ''); if (h && h !== CANON && !h.startsWith('127.0.0.1') && req.path !== '/health') return res.redirect(301, BASE_URL + req.originalUrl); next(); });
app.use(cookieParser());
// Yandex Metrika snippet in all public HTML pages; admin, cabinet, API and client demos are excluded
let YM_SNIPPET = ''; try { YM_SNIPPET = fs.readFileSync(path.join(__dirname, 'metrika_snippet.html'), 'utf8'); } catch {}   // optional analytics snippet (not included)
app.use((req, res, next) => {
  if (/^\/(admin|lk|api|demo)(\/|$)/.test(req.path)) return next();
  if (/^\/sto\/(app|crm|wo|parts|book|acc|m|assist|bot|admin|cams|kn|zapis|login|api)(\/|$)/.test(req.path)) return next();   // service-station cabinet and customer pages with personal data (service book, approval, cameras, booking): no Metrika
  const send = res.send.bind(res);
  res.send = (body) => {
    if (typeof body === 'string' && body.includes('</head>') && !body.includes('mc.yandex.ru/metrika') && /^\s*(<!doctype|<html)/i.test(body)) body = body.replace('</head>', YM_SNIPPET + '</head>');
    return send(body);
  };
  next();
});
const NAV = require('./admin_nav'); app.use(NAV.mw);   // admin menu by modules with tabs
app.use(express.urlencoded({ extended: false, limit: '64kb' }));
// two languages: RU/EN by browser and switch button (i18n.js)
app.get('/site.js', i18n.siteJs(path.join(__dirname, 'public')));
app.use(i18n.middleware(BASE_URL));
const ADS = require('./ads')({ db, BASE_URL, isAdmin }); ADS.early(app);   // ads: utm/ad tags, /admin/promo/ads tab; site tweaks behind the ?icons=s2 flag
app.use(require('./icons3d_l2').mw);
app.use('/', express.static(path.join(__dirname, 'public'), { maxAge: '7d', setHeaders: (res, f) => { if (/[.](html|json)$|config[.]js$/.test(f)) res.setHeader('Cache-Control', 'no-cache'); if (/[\/]public[\/]p[\/]/.test(f)) res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive'); } }));   // private /p/ pages are not indexed
app.use((req, res, next) => { res.setHeader('X-Frame-Options', 'SAMEORIGIN'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin'); next(); });
// accept forms only from our own site
app.use((req, res, next) => {
  if (req.method !== 'POST') return next();
  if (req.path.startsWith('/api/cs/v1/')) return next();   // the price-history extension posts here without a site login; checked by install key
  const o = req.headers.origin || req.headers.referer || '';
  try { if (o && new URL(o).host !== req.headers.host) return res.status(403).send('Форма отправлена с чужого сайта'); } catch { return res.status(403).send('Плохой источник формы'); }
  next();
});
app.use((req, res, next) => { const s = readSession(req.cookies.al_sess); const u = s ? db.prepare('SELECT * FROM users WHERE id=?').get(s.uid) : null; req.user = u && u.active && u.email_verified ? u : null; next(); });
// "Sign in as customer": an admin opens a customer cabinet and sees it as they do. The al_as cookie is signed and lives 2 hours.
app.use((req, res, next) => {
  if (!isAdmin(req.user) || !req.cookies.al_as) return next();
  const s = readSession(req.cookies.al_as), t = s && s.admin === req.user.id ? db.prepare('SELECT * FROM users WHERE id=?').get(s.uid) : null;
  if (t) { t._as = req.user.email; req.realAdmin = req.user; req.user = t; }
  next();
});
// contracts, invoices and exports are not public by link: stored in data/private-files, /files/<id>/<name> is admin-only
app.get('/files/:id/:name', (req, res) => {
  const u = req.realAdmin || req.user; if (!isAdmin(u)) return res.status(404).send(notFound(req.user));
  if (!/^[a-f0-9]{12}$/.test(req.params.id) || req.params.name !== path.basename(req.params.name)) return res.status(404).end();
  res.sendFile(req.params.name, { root: path.join(__dirname, 'data', 'private-files', req.params.id), dotfiles: 'deny' }, e => { if (e && !res.headersSent) res.status(404).send(notFound(req.user)); });
});
app.get('/admin/as-exit', (req, res) => { res.clearCookie('al_as'); res.redirect('/admin'); });
const requireUser = (req, res, next) => req.user ? next() : res.redirect('/login?next=' + encodeURIComponent(req.originalUrl));
const requireAdmin = (req, res, next) => isAdmin(req.user) ? next() : res.status(404).send(notFound(req.user));
const safeNext = n => (typeof n === 'string' && n.length <= 300 && /^\/[a-z][\w\-./?=&%#:+~,;@!*()]*$/i.test(n) && !n.startsWith('//')) ? n : '/lk';   // own path with safe characters only (prevents XSS via next)

// ---- shared page fragments ----
const LOGO = `<a href=/ class=logo><img class=m src=/mark.png alt=""><img class=w src=/word-sm.png alt=Alparta></a>`;
const PW_FIELD = (name, label) => `<label>${label}</label><input name=${name} type=password minlength=8 required autocomplete=new-password placeholder="8+ символов, заглавная, строчная, цифра" oninput="pwm(this)"><div class=pwbar><i id=pwb_${name}></i></div>`;
const PW_SCRIPT = `<script>function pwm(e){var s=e.value,n=0;if(s.length>=8)n++;if(/[a-zа-я]/.test(s))n++;if(/[A-ZА-Я]/.test(s))n++;if(/\\d/.test(s))n++;var b=document.getElementById('pwb_'+e.name);b.style.width=n*25+'%';b.style.background=['#e0443a','#e0443a','#e69a0b','#e69a0b','#12a660'][n]}</script>`;
const auth = (title, body) => head((title || 'Кабинет') + ' — Alparta', title || 'Кабинет Alparta', { noindex: true }) + `<div class=auth2><div class=aside><a href=/ class=logo><img src=/mark.png style="height:40px;background:#fff;border-radius:10px;padding:5px" alt=""><img src=/word-white.png style=height:18px alt=Alparta></a>
  <h2>Один кабинет для всех сервисов</h2><p>База запчастей, проценка прайсов, ИИ-консультант и витрина для ABCP.</p>
  <ul><li>Проценка до 1 000 позиций бесплатно</li><li>Консультант — 3 дня бесплатно, весь функционал</li><li>Оплата по счёту, без карты</li><li>Ответим на заявку в течение рабочего дня</li></ul></div>
  <div class=form><div class=authcard>${LOGO}${title ? `<h2>${title}</h2>` : ''}${body}</div></div></div><script src=/site.js?v=${process.env.ASSET_V || 1} defer></script></body></html>`;
const notFound = user => page('Страница не найдена', `<div class=empty style=padding:40px><div style="font-size:84px;font-weight:800;background:var(--grad);-webkit-background-clip:text;background-clip:text;color:transparent">404</div><h2>Такой страницы нет</h2><p class=muted>Возможно, ссылка устарела или в адресе опечатка.</p><p style=margin-top:20px><a class="btn grad" href=/>На главную</a> <a class="btn ghost" href=${user ? '/lk' : '/login'}>${user ? 'В кабинет' : 'Войти'}</a></p></div>`, user, { noindex: true });
const pname = id => (PRODUCTS.find(p => p.id === id) || { name: { invoice: 'Счёт', extension: 'Расширение для браузера', help: 'Вопрос в поддержку' }[id] || id }).name;
const tname = (p, t) => (p === 'consultant' && t === 'payg') ? 'По факту' : ((PLANS[p] || { items: [] }).items.find(x => x.id === t) || {}).name || t || '';   // pay-as-you-go
const STATUS = { new: ['Новая', 'b'], work: ['В работе', 'o'], done: ['Готово', 'g'], rejected: ['Отклонена', 'r'], auto: ['Демо открыто автоматически', 'g'] };   // auto: database demo request kept for accounting
const stBadge = s => `<span class="badge ${(STATUS[s] || ['', 'gray'])[1]}">${(STATUS[s] || [s])[0]}</span>`;
const fmtDate = d => d ? new Date(d.replace(' ', 'T') + 'Z').toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

const MENU = [
  ['', [['/lk', '🏠', 'Обзор']]],
  ['Продукты', [['/lk/data', '🗄️', 'ALPARTA Data'], ['/lk/consultant', '💬', 'ИИ-консультант'], ['/lk/payg', '💰', 'Баланс «По факту»'], ['/lk/live', '🗨️', 'Живые диалоги'], ['/lk/sto', '🔧', 'Кабинет СТО (бета)'], ['/lk/catalog', '📚', 'ALPARTA Каталог'], ['/lk/store', '🛒', 'Витрина ABCP'], ['/lk/analytics', '📶', 'Статистика сайта'], ['/lk/leads', '📇', 'Заявки покупателей'], ['/lk/match-reports', '⚠️', 'Неверный подбор']]],
  ['Работа с базой', [['/lk/data/open?to=/lk/procenka', '🔎', 'Проценка списком'], ['/lk/data/open?to=/lk/reprice', '⚖️', 'Проценка прайса'], ['/lk/data/open?to=/lk/catalog', '📚', 'Каталог и поиск'], ['/lk/data/open?to=/lk/vin', '🚗', 'Подбор по VIN'], ['/lk/data/open?to=/lk/exports', '📥', 'Выгрузки'], ['/lk/data/open?to=/lk/monitor', '📡', 'Мониторинг цен']]]   /* the database "Assistant" moved to the Lab */,
  ['Аккаунт', [['/lk/requests', '📨', 'Мои заявки'], ['/lk/billing', '💳', 'Оплата и счета'], ['/lk/notifications', '🔔', 'Уведомления'], ['/lk/profile', '⚙️', 'Профиль'], ['/lk/partners', '🤝', 'Партнёрам'], ['/lk/help', '❓', 'Помощь']]],
];
const { verLabel, changelogHtml } = require('./version');
const AIC = require('./admin_icons');   // admin and cabinet icons
function layout(title, body, user, active) {
  // for admins the "Management" group comes first, funnels added
  const menu = (isAdmin(user) ? [['Управление', NAV.menu(user)]] : []).concat(isAdmin(user) ? MENU.map(([g, items]) => [g, items.filter(i => i[0] !== '/lk/analytics')]) : MENU);
  const answered = db.prepare("SELECT count(*) n FROM requests WHERE user_id=? AND admin_note IS NOT NULL AND status IN ('done','rejected') AND updated_at > coalesce(?, '')").get(user.id, user.seen_at || null).n;
  const badge = { '/lk/requests': answered ? String(answered) : '' };
  return AIC.page(head(title + ' — Alparta', title, { noindex: true }).replace('</head>', `<link rel=stylesheet href=/lk.css?v=${process.env.ASSET_V || 1}><link rel=stylesheet href=/admin-icons.css?v=${AIC.V}></head>`) + `<div id=lk-prog></div><div class=app><div class=shade id=shade></div><aside class=side id=side>${LOGO.replace('word-sm', 'word-white')}
  ${(() => { const act = NAV.activeHref(active), adm = isAdmin(user);   // admins get 6 modules; the customer cabinet is collapsed (open on /lk pages)
    const rg = gs => gs.map(([g, items]) => (g ? `<div class=grp>${g}</div>` : '') + items.map(([h, i, t, s]) => { s = s || badge[h]; return `<a class="item${act === h ? ' on' : ''}" href=${h}${act === h ? ' aria-current=page' : ''}><span class=i>${AIC.menu(h, i)}</span>${t}${s ? `<span class="s badge o" style=font-size:10.5px;padding:2px 7px>${s}</span>` : ''}</a>`; }).join('')).join('');
    return adm ? rg(menu.slice(0, 1)) + `<details class=lk-cl${String(active || '').startsWith('/lk') ? ' open' : ''}><summary class=grp>Кабинет клиента</summary>${rg(menu.slice(1))}</details><style>.side .lk-cl>summary{cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;margin-top:8px}.side .lk-cl>summary::-webkit-details-marker{display:none}.side .lk-cl>summary:after{content:'▸';font-size:12px}.side .lk-cl[open]>summary:after{content:'▾'}.side .lk-cl>summary:hover{color:#b7c6e3}</style>` : rg(menu); })()}
  <div class=kdside>Данные: <a href=https://alparta.ru/?utm_source=alparta-lk target=_blank rel=noopener>ALPARTA Data</a><br>Новости: <a href=https://t.me/alpartanews target=_blank rel=noopener>@alpartanews</a> · <a href=https://max.ru/ target=_blank rel=noopener>канал MAX</a> · <a href=https://t.me/NewALPARTABot target=_blank rel=noopener>бот</a> · <a href=https://max.ru/ target=_blank rel=noopener>MAX</a><br><a href=/changelog target=_blank>${verLabel()}</a></div><div class=lk-side-sup>Поддержка в Telegram:<br><a href=https://t.me/${SUPPORT_TG} target=_blank rel=noopener>@${SUPPORT_TG}</a>${SUPPORT_PHONE ? `<br>Телефон: <a href=tel:+${SUPPORT_PHONE}>+${SUPPORT_PHONE}</a><br><a href=https://wa.me/${SUPPORT_PHONE} target=_blank rel=noopener>WhatsApp</a>` : ''}${SUPPORT_MAX_URL ? ` · <a href=${SUPPORT_MAX_URL} target=_blank rel=noopener>MAX</a>` : ''}</div></aside><div class=main><div class=top><div style=display:flex;gap:12px;align-items:center><button class="burger side-b" data-side aria-label="Меню"><span></span><span></span><span></span></button><h1>${esc(title)}</h1></div>
  <div class=r>${isAdmin(user) && !user._as && !String(active || '').startsWith('/admin') ? '<a class="lk-tbtn adm" href=/admin title="Админка: клиенты, аутрич, продвижение, расходы">⚙️ <span class=t>Админка</span></a>' : ''}<a class="lk-tbtn tg hide-m" href=https://t.me/${SUPPORT_TG} target=_blank rel=noopener title="Поддержка в Telegram">✈️ <span class=t>Поддержка</span></a><a class=lk-tbtn href=/lk/requests title="Ответы по заявкам">🔔${answered ? `<i>${answered}</i>` : ''}</a><span class="muted lk-who">${esc(user.company || (user.tg_username ? '@' + user.tg_username : /@telegram\.alparta$/.test(user.email) ? (user.name || 'Telegram') : user.email))}</span><div class=av>${esc((user.name || user.email)[0].toUpperCase())}</div><a href=/ class="muted hide-m">На сайт</a>${user._as ? '<a class="lk-tbtn adm" href=/admin/as-exit title="Выйти из кабинета клиента">⬅ <span class=t>В админку</span></a>' : '<a href=/logout class=muted>Выйти</a>'}</div></div>
  <div class=wrap>${user._as ? `<div class=card style="position:sticky;top:8px;z-index:50;background:#fff7e6;color:#5a4300;border-color:#f3d79a;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center"><span>👁 Вы смотрите кабинет клиента <b>${esc(user.company || user.email)}</b> как он его видит.</span><a class="btn sm" href=/admin/as-exit>Вернуться в админку</a></div>` : ''}${NAV.tabsHtml(active, AIC.V)}${NAV.stripOld(body)}</div></div></div><style>.side-b{display:none!important}@media(max-width:760px){.side-b{display:flex!important}.top .hide-m,.top .lk-who{display:none}}</style><script>document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href]');if(!a||a.target||e.ctrlKey||e.metaKey||e.shiftKey)return;var h=a.getAttribute('href');if(!h||h.charAt(0)!=='/'||h.indexOf('#')>=0||/(xlsx|csv)$/.test(h))return;document.documentElement.classList.add('lk-going');});addEventListener('pageshow',function(){document.documentElement.classList.remove('lk-going');});</script><script src=/site.js?v=${process.env.ASSET_V || 1} defer></script></body></html>`);
}
function productState(uid, product) {
  const r = db.prepare('SELECT * FROM requests WHERE user_id=? AND product=? ORDER BY id DESC LIMIT 1').get(uid, product);
  if (!r) return { label: '<span class="badge gray">Не подключено</span>', r: null };
  if (r.status === 'done') return { label: '<span class="badge g">Подключено</span>', r };
  if (r.status === 'rejected') return { label: '<span class="badge r">Заявка отклонена</span>', r };
  return { label: '<span class="badge o">Заявка в работе</span>', r };
}
async function createRequest(user, f) {
  const info = db.prepare('INSERT INTO requests (user_id, product, tariff, kind, site, comment) VALUES (?,?,?,?,?,?)').run(user.id, f.product, f.tariff || null, f.kind || 'connect', (f.site || '').slice(0, 200) || null, (f.comment || '').slice(0, 2000) || null);
  try { const IH = require('./install_help'); if (IH.detect(f.comment || '')) IH.alertOwner({ who: user.email + (user.company ? ', ' + user.company : ''), channel: 'заявка/помощь в кабинете', text: f.comment, link: BASE_URL + '/admin/u/' + user.id, key: 'req:' + user.id }).catch(() => {}); } catch {}   // request for installation help
  await tgNotify(`Заявка №${info.lastInsertRowid}: ${pname(f.product)}${f.tariff ? ', тариф ' + tname(f.product, f.tariff) : ''}${f.kind && f.kind !== 'connect' ? ' (' + f.kind + ')' : ''}\nКлиент: ${user.email}${user.company ? ', ' + user.company : ''}${user.phone ? ', ' + user.phone : ''}${f.site ? '\nСайт: ' + f.site : ''}${f.comment ? '\nКомментарий: ' + f.comment : ''}\n${BASE_URL}/admin/r/${info.lastInsertRowid}`);
  if (!f.silent) mail.notify(user, 'requestCreated', { id: info.lastInsertRowid, product: pname(f.product), tariff: f.tariff ? tname(f.product, f.tariff) : '', kind: f.kind || 'connect', comment: f.comment }).catch(() => {});
  // auto-reply to a "support question" is handled by support_auto.js (switch: data/support_auto.off)
  return info.lastInsertRowid;
}

// cabinet (lk.js): overview, products, billing, help, source tags, customer funnel in the admin
const HOOKS = {};   // the partner program plugs the promo-code block into billing and the promo-code trial here
const LK = require('./lk')({ db, layout, esc, PRODUCTS, PLANS, DISCOUNTS, isAdmin, requireUser, requireAdmin, createRequest, fmtDate, stBadge, pname, tname, getSW: () => SW, WIDGET_SRC, BASE_URL, tgNotify, hooks: HOOKS });
// partner program (partners.js): /r/<code> links, /lk/partners cabinet, /admin/partners admin, /partners landing (partners_page.js)
const PARTNERS = require('./partners')({ db, layout, esc, PLANS, PRODUCTS, isAdmin, requireUser, requireAdmin, tgNotify, pname, tname, BASE_URL, SECRET, fmtDate });
HOOKS.billing = PARTNERS.billingBox; HOOKS.trialDays = PARTNERS.trialDays;
// invoices with PDF (invoices.js): form in /lk/billing, admin list /admin/invoices, "paid" mark
const INV = require('./invoices')({ db, layout, esc, PLANS, PRODUCTS, requireUser, requireAdmin, isAdmin, tgNotify, pname, tname, BASE_URL, mail, PARTNERS, fmtDate, DISCOUNTS });
HOOKS.invoices = INV.billingBlock; INV.routes(app);
// Online payments (pay.js + yookassa.js): card/SBP/wallets in /lk/billing, webhook /api/yookassa/webhook, /admin/payments, /payment page.
// Enabled for customers only with PAY_ENABLED=1 in .env, otherwise only admins can see and pay.
const PAY = require('./pay')({ db, layout, esc, PLANS, requireUser, requireAdmin, isAdmin, tgNotify, pname, tname, BASE_URL, mail, PARTNERS, LK, express, SECRET });
// pay-as-you-go plan (payg.js, payg_cfg.js): balance in /lk/payg, top-up via pay.js, per-dialog charge once a minute, /payg page, /admin/payg admin
const PAYG = require('./payg')({ db, layout, esc, requireUser, requireAdmin, isAdmin, tgNotify, BASE_URL, mail, express });
INV.setPayg(PAYG); PAYG.setPay(PAY); PAY.hooks.payg = PAYG; PAYG.routes(app); HOOKS.payg = PAYG;
PAY.routes(app); { const b0 = HOOKS.billing; HOOKS.billing = (u, q) => PAYG.miniCard(u) + (b0 ? b0(u, q) : ''); }
{ const b0 = HOOKS.billing; HOOKS.billing = (u, q) => PAY.billingBlock(u, q) + (b0 ? b0(u, q) : ''); } HOOKS.payOn = PAY.enabledFor;
PARTNERS.early(app); PARTNERS.routes(app); require('./partners_page')(app, PARTNERS);
require('./tariffs_page')(app);   // public /tariffs page (same PLANS as the home page and cabinet), /pricing redirects with 301
app.use(LK.track);
ADS.late(app);
LK.mount(app);

// ==================== PUBLIC PAGES ====================
// database figures on the home page come from one shared source so they stay consistent
require('./ln_events')(app, { db, layout, requireAdmin, esc });
const ICONS3D = require('./icons3d');   // 3D icon test: ?icons=<set>
app.get('/', (req, res) => res.send(ICONS3D.apply(landing({ user: req.user, lang: req.lang }), ICONS3D.pick(req, res))));
app.get('/health', (req, res) => res.json({ ok: true }));
app.get('/site.webmanifest', (req, res) => res.json({ name: 'Alparta', short_name: 'Alparta', start_url: '/lk', display: 'standalone', background_color: '#0a1a3f', theme_color: '#0a1a3f', icons: [{ src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }] }));
// page sitemap: public landing pages in Russian and English (/en/...) with hreflang
app.get('/sitemap-pages.xml', (req, res) => {
  const urls = ['/', '/autopilot', '/tariffs', '/partners', '/partners/oferta', '/partners/blogers', '/extension/', '/assistant', '/register', '/login', '/oferta', '/privacy', '/requisites', '/changelog', '/news', '/abcp', '/video', ...(process.env.CATALOG_PUBLIC === '1' ? ['/catalog'] : []), ...require('./news').NEWS.map(n => '/news/' + n.slug), ...require('./seo_articles').urls(db)];
  const en = u => '/en' + (u === '/' ? '/' : u);
  const alt = u => `<xhtml:link rel="alternate" hreflang="ru" href="${BASE_URL}${u}"/><xhtml:link rel="alternate" hreflang="en" href="${BASE_URL}${en(u)}"/><xhtml:link rel="alternate" hreflang="x-default" href="${BASE_URL}${u}"/>`;
  const one = (loc, u, pub) => `<url><loc>${BASE_URL}${encodeURI(loc)}</loc>${pub ? alt(u) : ''}<changefreq>${u === '/' ? 'weekly' : 'monthly'}</changefreq><priority>${u === '/' ? '1.0' : '0.5'}</priority></url>`;
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${urls.map(u => { const pub = i18n.isPub(u); return one(u, u, pub) + (pub ? one(en(u), u, true) : ''); }).join('')}</urlset>`);
});
// live database search on the home page: one card, photo, example cars. At most 20 requests per 10 minutes per address.
const PARTS = () => [process.env.KB_PARTS_URL, process.env.KB_PARTS_TOKEN];
// one-hour response cache: popular numbers (example buttons) answer instantly
const DEMO_CACHE = new Map();
app.get('/api/demo', async (req, res) => {
  const raw = String(req.query.q || '').trim().slice(0, 60);
  const ck = raw.toUpperCase().replace(/\s+/g, ' '), hit = DEMO_CACHE.get(ck);
  if (hit && Date.now() - hit.at < 3600e3 && !(req.query.fresh === '1' && clientIp(req) === '127.0.0.9')) { try { db.prepare('INSERT INTO demo_log (q, found, ip) VALUES (?,?,?)').run(raw, hit.body.card ? 1 : 0, clientIp(req)); } catch {} return res.json(hit.body); }
  if (tooMany('demo:' + clientIp(req), 20)) return res.status(429).json({ ok: false, error: 'Слишком много запросов. Попробуйте через несколько минут или зарегистрируйтесь — в кабинете ограничений меньше.' });
  const toks = raw.split(/\s+/).filter(Boolean); if (!toks.length) return res.json({ ok: false, error: 'Введите номер детали.' });
  const digits = t => (t.match(/\d/g) || []).length / t.length;
  let number = toks.reduce((a, t) => digits(t) > digits(a) ? t : a, toks[toks.length - 1]), brand = toks.filter(t => t !== number).join(' ');
  if (toks.length > 2 && toks.filter(t => /^\d+$/.test(t)).length >= 2) { number = toks.filter(t => /^\d+$/.test(t)).join(''); brand = toks.filter(t => !/^\d+$/.test(t)).join(' '); }
  const [U, T] = PARTS();
  try {
    const r = await fetch(U + '/parts/bulk?token=' + encodeURIComponent(T), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: [{ brand, number }] }), signal: AbortSignal.timeout(30000) });
    const d = await r.json(); const c = d.results && d.results[0] && d.results[0].cards && d.results[0].cards[0];
    try { db.prepare('INSERT INTO demo_log (q, found, ip) VALUES (?,?,?)').run(raw, c ? 1 : 0, clientIp(req)); } catch {}
    if (!c) { DEMO_CACHE.set(ck, { at: Date.now(), body: { ok: true, card: null } }); return res.json({ ok: true, card: null }); }
    let img = null, cars = [], carsInferred = false;
    const qs = `token=${encodeURIComponent(T)}&q=${encodeURIComponent(c.number)}&brand=${encodeURIComponent(c.brand)}`;
    const [lr, ar] = await Promise.allSettled([fetch(`${U}/parts/lookup?${qs}`, { signal: AbortSignal.timeout(8000) }).then(r => r.json()), fetch(`${U}/parts/applicability?${qs}`, { signal: AbortSignal.timeout(8000) }).then(r => r.json())]);
    try {
      const l = lr.value || {};
      const im = (l.items || l.rows || []).flatMap(x => x.images || []).find(i => i && i.id); if (im) img = '/pic/' + im.id + '.jpg';
    } catch {}
    try {
      const a = ar.value || {};
      const list = a.rows || a.items || a.cars || [];
      carsInferred = !!a.inferred_only;
      cars = [...new Set(list.map(x => ((x.make || x.mark) && String(x.model || '').toUpperCase().startsWith(String(x.make || x.mark).toUpperCase() + ' ') ? String(x.model) : [x.make || x.mark, x.model].filter(Boolean).join(' ')).replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+(седан|универсал|хэтчбек|Наклонная задняя часть|фургон|купе|кабриолет|кроссовер|минивэн|вэн)(\s|$).*$/i, '').trim()).filter(Boolean))].slice(0, 6);
    } catch {}
    const body = { ok: true, cars_inferred: carsInferred, card: { brand: c.brand, number: c.number, name: c.name, min_price: c.min_price ? Number(c.min_price) : null, offers: c.offers, low: !!c.price_offers_low, crosses: c.crosses, appl: c.appl, img }, cars };
    if (DEMO_CACHE.size > 2000) DEMO_CACHE.clear();
    DEMO_CACHE.set(ck, { at: Date.now(), body }); res.json(body);
  } catch (e) { console.error('[demo]', e.message); res.status(502).json({ ok: false, error: 'База сейчас не отвечает, попробуйте через минуту.' }); }
});
// photo by database row id (the database service downloads and caches it)
app.get('/pic/:id', async (req, res) => {
  const m = String(req.params.id).match(/^(\d{1,12})\.jpg$/); if (!m) return res.status(404).end();
  try { const r = await fetch(PARTS()[0] + '/parts/pic/' + m[1] + '.jpg', { signal: AbortSignal.timeout(30000) }); if (!r.ok) return res.status(404).end();
    res.setHeader('Content-Type', String(r.headers.get('content-type') || '').startsWith('image/') ? r.headers.get('content-type') : 'image/jpeg'); res.setHeader('Cache-Control', 'public, max-age=604800'); res.send(Buffer.from(await r.arrayBuffer())); } catch { res.status(404).end(); }
});
// part photos from the database (public, no token)
app.get('/img/:sha', async (req, res) => {
  const m = String(req.params.sha).match(/^([a-f0-9]{40})\.jpg$/); if (!m) return res.status(404).end();
  try { const r = await fetch(PARTS()[0] + '/parts/img/' + m[1] + '.jpg', { signal: AbortSignal.timeout(15000) }); if (!r.ok) return res.status(404).end();
    res.setHeader('Content-Type', String(r.headers.get('content-type') || '').startsWith('image/') ? r.headers.get('content-type') : 'image/jpeg'); res.setHeader('Cache-Control', 'public, max-age=604800'); res.send(Buffer.from(await r.arrayBuffer())); } catch { res.status(404).end(); }
});
app.get('/robots.txt', (req, res) => res.type('text/plain').send(BASE_URL.includes('localhost') ? 'User-agent: *\nDisallow: /\n' : 'User-agent: *\nDisallow: /lk\nDisallow: /admin\nDisallow: /*?hl=\nClean-param: hl\n\nSitemap: ' + BASE_URL + '/sitemap.xml\n'));
app.post('/lead', async (req, res) => {
  const b = req.body, wantsJson = /json/.test(req.headers.accept || '');
  if (b.website) return wantsJson ? res.json({ ok: true }) : res.redirect('/#lead');
  if (tooMany('lead:' + clientIp(req), 5, 3600e3)) return wantsJson ? res.status(429).json({ ok: false, error: 'Слишком много заявок с вашего адреса. Попробуйте позже.' }) : res.status(429).send(page('Заявка', '<p class=err>Слишком много заявок с вашего адреса. Попробуйте позже.</p>', req.user));
  const name = String(b.name || '').trim().slice(0, 80), contact = String(b.contact || '').trim().slice(0, 120);
  if (!name || !contact) return wantsJson ? res.status(400).json({ ok: false, error: 'Укажите имя и контакт.' }) : res.status(400).send(page('Заявка', '<p class=err>Укажите имя и контакт.</p><p><a href=/#lead>← Назад</a></p>', req.user));
  const site = String(b.site || '').trim().slice(0, 120), product = String(b.product || '').slice(0, 30);
  const id = db.prepare('INSERT INTO leads (name, contact, site, product, ip) VALUES (?,?,?,?,?)').run(name, contact, site, product, clientIp(req)).lastInsertRowid;
  await tgNotify(`${product === 'extension' ? 'Ждёт ссылку на расширение' : 'Заявка с сайта'} №${id}\nИмя: ${name}\nКонтакт: ${contact}${site ? '\nСайт: ' + site : ''}${product && product !== 'extension' ? '\nИнтересует: ' + (product === 'all' ? 'всё сразу' : pname(product)) : ''}`);
  if (EMAIL_RE.test(contact) && product !== 'extension') mail.notify({ email: contact.toLowerCase(), lang: req.lang }, 'leadThanks', { name }).catch(() => {});
  if (wantsJson) return res.json({ ok: true, id });
  res.send(page('Заявка принята', `<h2 style=font-size:30px>Спасибо, ${esc(name)}!</h2><p class=muted>Мы получили заявку и свяжемся с вами в течение рабочего дня.</p><p><a class=btn href=/>На главную</a> <a class="btn ghost" href=/register>Создать кабинет</a></p>`, req.user));
});
require('./diag_invest')(app, { db, tooMany, clientIp });   // investor requests for a diagnostics product landing
require('./closed/data_cabinet')(app);   // full ALPARTA Data cabinet: closed module (stub)
require('./news').register(app, page, esc);
require('./abcp')(app, page);
require('./video').mount(app, page, BASE_URL);   // /video page
require('./seo').register(app, db, page, esc);
require('./autopilot')(app);
require('./catalog_page')(app, { layout, requireUser, esc, db, mail, tgNotify, BASE_URL });   // ALPARTA Catalog module (/catalog, /lk/catalog), closed until public release
app.get('/changelog', (req, res) => res.send(page('Что нового', changelogHtml(esc), req.user, { path: '/changelog', desc: 'Версии Alparta и что изменилось' })));
require('./legal')(app);   // public offer /oferta, privacy policy /privacy, company details /requisites (requisites.js)

// ==================== REGISTRATION AND LOGIN ====================
app.get('/register', (req, res) => {
  if (req.user) return res.redirect('/lk');
  const p = PRODUCTS.find(x => x.id === req.query.p), t = String(req.query.t || '').replace(/[^a-z]/g, '');
  const xcode = /^[A-Za-z0-9_-]{16,40}$/.test(String(req.query.x || '')) ? String(req.query.x) : '';
  res.send(auth('Создать кабинет', `${p ? `<p class=muted style=text-align:center;margin:0 0 6px>Подключение: <b>${esc(p.name)}</b>${t && tname(p.id, t) ? ', тариф «' + esc(tname(p.id, t)) + '»' : ''}</p>` : req.query.p === 'partners' ? '<p class=muted style=text-align:center;margin:0 0 6px>Кабинет партнёра ALPARTA: ссылка и промокод — сразу после входа</p>' : '<p class=muted style=text-align:center;margin:0 0 6px>Один кабинет для всех сервисов Alparta</p>'}
  <form method=post action=/register><input type=hidden name=want value="${xcode ? 'x:' + xcode : p ? esc(p.id + ':' + t) : req.query.p === 'partners' ? 'partners:' : ''}">
  <label>Почта</label><input name=email type=email required autocomplete=email placeholder="you@company.ru">
  <label>Компания или магазин</label><input name=company maxlength=120 placeholder="Необязательно">
  <label>Промокод <span class=muted style=font-weight:400>(если есть)</span></label><input name=promo maxlength=20 value="${esc(PARTNERS.cookiePromo(req))}" style=text-transform:uppercase autocomplete=off>
  <p class=muted style="font-size:13px;margin:10px 0 0">Пароль вы зададите на следующем шаге, после подтверждения почты.</p>
  <label style="display:flex;gap:8px;align-items:flex-start;font-weight:500"><input type=checkbox name=agree required style=margin-top:4px><span>Принимаю <a href=/oferta target=_blank>условия</a> и <a href=/privacy target=_blank>политику данных</a></span></label>
  <label style="display:flex;gap:8px;align-items:flex-start;font-weight:500"><input type=checkbox name=news value=1 style=margin-top:4px><span>Присылать новости и предложения ALPARTA (можно отключить в любой момент)</span></label>
  <div style=margin-top:16px><button class="btn grad lg" style=width:100%>Создать кабинет</button></div></form>
  <p class=muted style=text-align:center;margin-top:16px>Уже есть кабинет? <a href=/login>Войти</a></p>`));
});
app.post('/register', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const back = m => res.status(400).send(auth('', `<p class=err>${m}</p><p><a href=/register>← Назад</a></p>`));
  if (tooMany('reg:' + clientIp(req), 10, 3600e3)) return back('Слишком много регистраций с вашего адреса. Попробуйте позже.');
  if (!EMAIL_RE.test(email)) return back('Укажите правильную почту.');
  if (!req.body.agree) return back('Нужно принять условия.');
  { const pr = PARTNERS.checkPromo(req.body.promo); if (pr.error) return back(esc(pr.error) + ' Исправьте промокод или оставьте поле пустым.'); }
  if (/@telegram\.alparta$/.test(email)) return back('Укажите настоящую почту.');   // service addresses used for Telegram login cannot be registered
  const ex = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if (ex && ex.email_verified) return back('Эта почта уже зарегистрирована. <a href=/login>Войти</a> или <a href=/forgot>восстановить пароль</a>.');
  const vt = crypto.randomBytes(24).toString('hex'), want = String(req.body.want || '').slice(0, 60);
  // no password is accepted at registration; the mailbox owner sets it after following the link (/verify),
  // so someone registering another person's address cannot leave a password; re-registration issues a new token and the old one expires
  if (ex) db.prepare('UPDATE users SET company=?, verify_token=?, want=? WHERE id=?').run(String(req.body.company || '').slice(0, 120), vt, want, ex.id);
  else db.prepare('INSERT INTO users (email, company, verify_token, want) VALUES (?,?,?,?)').run(email, String(req.body.company || '').slice(0, 120), vt, want);
  db.prepare('UPDATE users SET lang=?, notify=? WHERE email=?').run(req.lang || 'ru', JSON.stringify({ news: req.body.news ? 1 : 0 }), email);
  LK.saveSrcOnRegister(req, email);
  PARTNERS.onRegister(req, email);   // partner program: promo code from the form or the /r/<code> referral cookie
  const sent = await mail.notify({ email, lang: req.lang }, 'verify', { link: BASE_URL + '/verify?token=' + vt });
  res.send(auth('Почти готово', `<p class=ok style=text-align:center>Письмо отправлено на ${esc(email)}</p><p class=muted style=text-align:center>Откройте ссылку из письма: подтвердите почту и задайте пароль для входа. Не пришло? Подождите пару минут, проверьте «Спам» и «Промоакции» или <a href="/resend?email=${encodeURIComponent(email)}">отправьте ещё раз</a>. Если письма нет и после этого, напишите нам в Telegram <a href=https://t.me/${SUPPORT_TG} target=_blank rel=noopener>@${SUPPORT_TG}</a>: подключим кабинет вручную.</p><p style="text-align:center;margin:18px 0 0"><a class="btn ghost" href=https://meet.alparta.ru/ target=_blank rel=noopener data-ev=reg_meet>Записаться на созвон</a></p><p class=muted style="text-align:center;font-size:13px;margin:8px 0 0">Покажем сервис на ваших данных и подберём тариф. Это бесплатно.</p>${sent ? '' : '<p class=err style=text-align:center>Письмо пока не ушло, мы уже разбираемся. Попробуйте отправить ещё раз через пару минут.</p>'}`));
});
const VERIFY_BAD = '<p class=err>Ссылка недействительна или уже использована.</p><p><a href=/login>Войти</a> · <a href=/register>Создать кабинет</a></p>';
// the link from the e-mail opens a password form; the GET itself confirms nothing and sets no password
app.get('/verify', (req, res) => {
  const t = String(req.query.token || ''), u = t ? db.prepare('SELECT id, email FROM users WHERE verify_token=? AND email_verified=0').get(t) : null;
  if (!u) return res.send(auth('', VERIFY_BAD));
  res.send(auth('Задайте пароль', `<p class=muted style=text-align:center;margin:0 0 6px>Почта <b>${esc(u.email)}</b> подтверждается. Придумайте пароль для входа в кабинет.</p><form method=post action=/verify><input type=hidden name=token value="${esc(t)}">${PW_FIELD('password', 'Пароль')}<div style=margin-top:16px><button class="btn grad lg" style=width:100%>Подтвердить и войти</button></div></form>${PW_SCRIPT}`));
});
app.post('/verify', async (req, res) => {
  const t = String(req.body.token || ''), pw = String(req.body.password || ''), u = t ? db.prepare('SELECT * FROM users WHERE verify_token=? AND email_verified=0').get(t) : null;
  if (!u) return res.status(400).send(auth('', VERIFY_BAD));
  const pp = passwordProblems(pw); if (pp.length) return res.status(400).send(auth('', `<p class=err>Пароль не подходит: нужно ${pp.join(', ')}.</p><p><a href="/verify?token=${esc(t)}">← Назад</a></p>`));
  const salt = newSalt();
  db.prepare('UPDATE users SET pass_hash=?, pass_salt=?, email_verified=1, verify_token=NULL, last_login=datetime(\'now\'), last_ip=? WHERE id=?').run(hashPass(pw, salt), salt, clientIp(req), u.id);
  await tgNotify(`Новый кабинет: ${u.email}${u.company ? ', ' + u.company : ''}${u.want ? '\nПришёл за: ' + pname(u.want.split(':')[0]) : ''}`);
  mail.notify(u, 'welcome', {}).catch(() => {});
  login(res, u);
  if (String(u.want || '').startsWith('x:')) return res.redirect('/x/login?code=' + encodeURIComponent(u.want.slice(2)));
  const [p, t2] = String(u.want || '').split(':');
  if (p === 'partners') return res.redirect('/lk/partners?welcome=1');
  if (p === 'consultant' && t2 === 'payg') return res.redirect('/lk/consultant?t=payg&welcome=1');   // pay-as-you-go: widget code first (3 free days), balance in /lk/payg
  if (p === 'procenka') return res.redirect('/lk/procenka');
  if (p === 'data' && (!t2 || t2 === 'free')) { LK.autoDemoRequest(u, 'при регистрации'); return res.redirect('/lk/data?welcome=1'); }   // a request is still created for accounting; access is granted immediately
  res.redirect(p && PRODUCTS.find(x => x.id === p) ? `/lk/${p}?t=${encodeURIComponent(t2 || '')}&welcome=1` : '/lk?welcome=1');
});
app.get('/resend', async (req, res) => {
  const email = String(req.query.email || '').trim().toLowerCase(), u = email ? db.prepare('SELECT * FROM users WHERE email=?').get(email) : null;
  if (u && !u.email_verified && !tooMany('resend:' + email, 3)) { const v = crypto.randomBytes(24).toString('hex'); db.prepare('UPDATE users SET verify_token=? WHERE id=?').run(v, u.id); await mail.notify({ email, lang: u.lang || req.lang }, 'verify', { link: BASE_URL + '/verify?token=' + v }); }
  res.send(auth('', '<p class=ok>Если кабинет существует и не подтверждён, письмо отправлено ещё раз.</p><p><a href=/login>Войти</a></p>'));
});
app.get('/login', (req, res) => req.user ? res.redirect(isAdmin(req.user) && !req.query.next ? '/admin' : '/lk') : res.send(auth('Вход в кабинет', `<a class=tg-big href="/login/tg?next=${encodeURIComponent(safeNext(req.query.next))}"><svg viewBox="0 0 24 24" width=26 height=26 fill=currentColor aria-hidden=true><path d="M9.8 15.6l-.4 4.1c.6 0 .9-.3 1.2-.6l2.9-2.7 6 4.4c1.1.6 1.9.3 2.2-1L24 4.3c.4-1.6-.6-2.3-1.6-1.9L1.6 10.5c-1.5.6-1.5 1.4-.3 1.8l5.4 1.7L19.2 6c.6-.4 1.1-.2.7.2z"/></svg>Войти через Telegram</a>
  <p class=tg-hint>Откроется Telegram, нажмите «Запустить» — и вы в кабинете.</p>
  <div style="display:flex;align-items:center;gap:10px;margin:20px 0 6px;color:var(--muted);font-size:13px"><span style="flex:1;height:1px;background:var(--line)"></span>или по почте<span style="flex:1;height:1px;background:var(--line)"></span></div>
  <form method=post action=/login><input type=hidden name=next value="${esc(safeNext(req.query.next))}">
  <label>Почта</label><input name=email type=email required autocomplete=email><label>Пароль</label><input name=password type=password required autocomplete=current-password>
  <div style=margin-top:16px><button class="btn grad lg" style=width:100%>Войти</button></div></form>
  <p class=muted style=text-align:center;margin-top:16px><a href=/forgot>Забыли пароль?</a> · <a href=/register>Создать кабинет</a></p>`)));
app.post('/login', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (tooMany('login:' + email + ':' + clientIp(req))) return res.status(429).send(auth('', '<p class=err>Слишком много попыток. Подождите 10 минут или <a href=/forgot>восстановите пароль</a>.</p>'));
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if (!u || !u.pass_hash || !sameHash(u.pass_hash, hashPass(String(req.body.password || ''), u.pass_salt))) return res.status(401).send(auth('', '<p class=err>Неверная почта или пароль.</p><p><a href=/login>← Назад</a> · <a href=/forgot>Забыли пароль?</a></p>'));
  if (!u.active) return res.send(auth('', '<p class=err>Кабинет заблокирован. Напишите нам.</p>'));
  if (!u.email_verified) return res.send(auth('', `<p class=err>Почта не подтверждена.</p><p class=muted>Мы отправляли ссылку на ${esc(u.email)}. <a href="/resend?email=${encodeURIComponent(u.email)}">Отправить ещё раз</a>.</p>`));
  db.prepare('UPDATE users SET last_login=datetime(\'now\'), last_ip=? WHERE id=?').run(clientIp(req), u.id);
  login(res, u); res.redirect(safeNext(req.body.next));
});
app.get('/logout', (req, res) => { res.clearCookie('al_as'); if (req.user && req.user._as) return res.redirect('/admin');   // in "as customer" mode, "Log out" returns to the admin
  res.clearCookie('al_sess'); res.redirect(req.query.next ? safeNext(String(req.query.next)) : '/'); });
app.get('/forgot', (req, res) => res.send(auth('Восстановление пароля', `<form method=post action=/forgot><label>Почта</label><input name=email type=email required><div style=margin-top:16px><button class="btn grad lg" style=width:100%>Прислать ссылку</button></div></form><p class=muted style=text-align:center;margin-top:16px><a href=/login>Вернуться ко входу</a></p>`)));
app.post('/forgot', async (req, res) => {
  if (tooMany('forgot:' + clientIp(req), 5)) return res.status(429).send(auth('', '<p class=err>Слишком много запросов. Попробуйте через 10 минут.</p>'));
  const email = String(req.body.email || '').trim().toLowerCase(), u = email ? db.prepare('SELECT * FROM users WHERE email=?').get(email) : null;
  if (u) { const rt = crypto.randomBytes(24).toString('hex'); db.prepare('UPDATE users SET reset_token=?, reset_exp=? WHERE id=?').run(rt, Date.now() + 3600e3, u.id); await mail.notify({ email, lang: u.lang || req.lang }, 'reset', { link: BASE_URL + '/reset?token=' + rt }); }
  res.send(auth('', '<p class=ok>Если такая почта есть, мы отправили ссылку для сброса пароля.</p><p><a href=/login>Войти</a></p>'));
});
app.get('/reset', (req, res) => {
  const t = String(req.query.token || ''), u = t ? db.prepare('SELECT id FROM users WHERE reset_token=? AND reset_exp>?').get(t, Date.now()) : null;
  if (!u) return res.send(auth('', '<p class=err>Ссылка недействительна или истекла.</p><p><a href=/forgot>Запросить снова</a></p>'));
  res.send(auth('Новый пароль', `<form method=post action=/reset><input type=hidden name=token value="${esc(t)}">${PW_FIELD('password', 'Новый пароль')}<div style=margin-top:16px><button class="btn grad lg" style=width:100%>Сохранить</button></div></form>${PW_SCRIPT}`));
});
app.post('/reset', (req, res) => {
  const t = String(req.body.token || ''), pw = String(req.body.password || ''), u = t ? db.prepare('SELECT * FROM users WHERE reset_token=? AND reset_exp>?').get(t, Date.now()) : null;
  if (!u) return res.status(400).send(auth('', '<p class=err>Ссылка недействительна или истекла.</p><p><a href=/forgot>Запросить снова</a></p>'));
  const pp = passwordProblems(pw); if (pp.length) return res.status(400).send(auth('', `<p class=err>Пароль не подходит: нужно ${pp.join(', ')}.</p><p><a href="/reset?token=${esc(t)}">← Назад</a></p>`));
  const salt = newSalt(); db.prepare('UPDATE users SET pass_hash=?, pass_salt=?, reset_token=NULL, reset_exp=NULL, email_verified=1, verify_token=NULL WHERE id=?').run(hashPass(pw, salt), salt, u.id);
  mail.notify(u, 'passwordChanged', { when: fmtNow(), ip: clientIp(req) }).catch(() => {});
  res.send(auth('', '<p class=ok>Пароль изменён.</p><p><a class=btn href=/login>Войти</a></p>'));
});

// ==================== CABINET ====================
const welcome = req => req.query.welcome ? `<div class="card welcome"><h2>Добро пожаловать в Alparta!</h2><p style=margin:0>Почта подтверждена. Выберите тариф и отправьте заявку: мы подключим сервис и напишем вам.</p></div>` : '';
const tariffSelect = (p, cur) => `<label>Тариф</label><select name=tariff>${PLANS[p].items.map(t => `<option value=${t.id}${t.id === cur ? ' selected' : ''}>${t.name} — ${t.price === 0 ? 'бесплатно' : t.price ? t.price.toLocaleString('ru-RU') + ' ₽ ' + (t.per || '') : t.priceText + ' ' + (t.per || '')}</option>`).join('')}</select><p class=muted style="margin:8px 0 0;font-size:13.5px">🎁 ${DISCOUNTS}</p>`;

LK.routes(app);   // overview, data service, consultant, storefront, requests, billing, help: in lk.js
// trial expiry (disable on expiry, e-mails 3 days before and on the day) and the customer card /admin/u/:id
const P30 = require('./promised30');   // "month promised" in outreach
const TR = require('./trials')({ db, LK, isAdmin, tgNotify, mail, layout, esc, requireAdmin, fmtDate, pname, BASE_URL });
TR.routes(app);
// billing control: plan change in the cabinet, subscription expiry reminders, disable-on-expiry behind the billing_enforce flag
try { const BC = require('./billing_ctl')({ db, mail, tgNotify, layout, esc, requireUser, requireAdmin, isAdmin, LK, PAYG, TR, tname, BASE_URL }); BC.routes(app); PAYG.setSide(TR.sideChannels); { const b0 = HOOKS.billing; HOOKS.billing = (u, q) => BC.planCard(u) + (b0 ? b0(u, q) : ''); } } catch (e) { console.error('[billing_ctl] failed to start:', e.message); }

app.post('/lk/request', requireUser, async (req, res) => {
  const product = String(req.body.product || ''); if (!PRODUCTS.find(p => p.id === product)) return res.redirect('/lk');
  if (tooMany('req:' + req.user.id, 15, 3600e3)) return res.status(429).send(layout('Заявка', '<div class=card><p class=err>Слишком много заявок за час. Попробуйте позже.</p></div>', req.user, '/lk/requests'));
  const tariff = PLANS[product] && PLANS[product].items.find(t => t.id === req.body.tariff) ? req.body.tariff : null;
  let site = String(req.body.site || '').trim(); if (site && !/^https?:\/\//i.test(site)) site = 'https://' + site;
  if (site && !/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(site)) return res.status(400).send(layout('Заявка', '<div class=card><p class=err>Проверьте адрес сайта.</p><p><a href=javascript:history.back()>← Назад</a></p></div>', req.user, '/lk/' + product));
  const comment = [req.body.platform ? 'Платформа: ' + String(req.body.platform).slice(0, 40) : '', String(req.body.comment || '').trim()].filter(Boolean).join('\n');
  if (site && !req.user.site) db.prepare('UPDATE users SET site=? WHERE id=?').run(site.slice(0, 200), req.user.id);
  const id = await createRequest(req.user, { product, tariff, kind: req.body.kind === 'waitlist' ? 'waitlist' : 'connect', site, comment });
  res.redirect('/lk/requests?ok=' + id);
});

app.post('/lk/invoice', requireUser, async (req, res) => {
  const company = String(req.body.company || '').trim().slice(0, 160), inn = String(req.body.inn || '').replace(/\D/g, '');
  if (!company || !/^(\d{10}|\d{12})$/.test(inn)) return res.status(400).send(layout('Оплата', '<div class=card><p class=err>Укажите компанию и ИНН (10 или 12 цифр).</p><p><a href=/lk/billing>← Назад</a></p></div>', req.user, '/lk/billing'));
  db.prepare('UPDATE users SET company=?, inn=? WHERE id=?').run(company, inn, req.user.id);
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  const id = await createRequest(u, { product: 'invoice', kind: 'invoice', comment: `${String(req.body.what || '').slice(0, 200)}\n${company}, ИНН ${inn}${req.body.comment ? '\n' + String(req.body.comment).slice(0, 500) : ''}` + PARTNERS.invoiceNote(req) });
  res.redirect('/lk/billing?ok=' + id);
});

app.get('/lk/profile', requireUser, (req, res) => {
  const u = req.user;
  res.send(layout('Профиль', (req.query.ok ? '<div class=card><p class=ok style=margin:0>Сохранено.</p></div>' : '') + `<div class=card><h2>Контакты и компания</h2><form method=post action=/lk/profile>
  <div class=row><div><label>Имя</label><input name=name maxlength=80 value="${esc(u.name || '')}"></div><div><label>Компания или магазин</label><input name=company maxlength=120 value="${esc(u.company || '')}"></div></div>
  <div class=row><div><label>Телефон</label><input name=phone maxlength=30 value="${esc(u.phone || '')}" placeholder="+7"></div><div><label>Telegram</label><input name=telegram maxlength=60 value="${esc(u.telegram || '')}" placeholder="@username"></div></div>
  <div class=row><div><label>Сайт</label><input name=site maxlength=200 value="${esc(u.site || '')}"></div><div><label>ИНН</label><input name=inn maxlength=12 value="${esc(u.inn || '')}"></div></div>
  <label>${/@telegram\.alparta$/.test(u.email) ? 'Вход' : 'Почта'}</label><input value="${esc(/@telegram\.alparta$/.test(u.email) ? 'через Telegram' + (u.tg_username ? ' @' + u.tg_username : '') : u.email)}" disabled><div style=margin-top:14px><button class="btn grad">Сохранить</button></div></form></div>
  <div class=card><h2>Пароль</h2><form method=post action=/lk/password><label>Текущий пароль</label><input name=old type=password required autocomplete=current-password>${PW_FIELD('password', 'Новый пароль')}<div style=margin-top:14px><button class=btn>Сменить пароль</button></div></form>${PW_SCRIPT}</div>`, u, '/lk/profile'));
});
app.post('/lk/profile', requireUser, (req, res) => {
  const f = k => String(req.body[k] || '').trim().slice(0, k === 'site' ? 200 : 120);
  db.prepare('UPDATE users SET name=?, company=?, phone=?, telegram=?, site=?, inn=? WHERE id=?').run(f('name'), f('company'), f('phone'), f('telegram'), f('site'), f('inn').replace(/\D/g, ''), req.user.id);
  res.redirect('/lk/profile?ok=1');
});
app.post('/lk/password', requireUser, (req, res) => {
  const u = req.user, pw = String(req.body.password || '');
  if (!sameHash(u.pass_hash, hashPass(String(req.body.old || ''), u.pass_salt))) return res.status(400).send(layout('Профиль', '<div class=card><p class=err>Текущий пароль неверный.</p><p><a href=/lk/profile>← Назад</a></p></div>', u, '/lk/profile'));
  const pp = passwordProblems(pw); if (pp.length) return res.status(400).send(layout('Профиль', `<div class=card><p class=err>Пароль не подходит: нужно ${pp.join(', ')}.</p><p><a href=/lk/profile>← Назад</a></p></div>`, u, '/lk/profile'));
  const salt = newSalt(); db.prepare('UPDATE users SET pass_hash=?, pass_salt=? WHERE id=?').run(hashPass(pw, salt), salt, u.id);
  mail.notify(u, 'passwordChanged', { when: fmtNow(), ip: clientIp(req) }).catch(() => {});
  res.redirect('/lk/profile?ok=1');
});

app.post('/lk/help', requireUser, async (req, res) => {
  const c = String(req.body.comment || '').trim(); if (!c) return res.redirect('/lk/help');
  if (tooMany('help:' + req.user.id, 10, 3600e3)) return res.redirect('/lk/help');
  await createRequest(req.user, { product: 'help', kind: 'question', comment: c }); res.redirect('/lk/help?ok=1');
});

// ==================== ADMIN ====================
app.get('/admin', requireAdmin, (req, res) => {
  const f = ['new', 'work', 'done', 'rejected', 'auto'].includes(req.query.s) ? req.query.s : null;
  const reqs = db.prepare(`SELECT r.*, u.email, u.company, u.phone FROM requests r JOIN users u ON u.id=r.user_id ${f ? 'WHERE r.status=?' : "WHERE r.status IN ('new','work')"} ORDER BY r.id DESC LIMIT 300`).all(...(f ? [f] : []));
  const users = db.prepare('SELECT u.*, (SELECT count(*) FROM requests r WHERE r.user_id=u.id) n FROM users u ORDER BY u.id DESC LIMIT 300').all();
  const leads = db.prepare('SELECT * FROM leads ORDER BY id DESC LIMIT 200').all();
  const cnt = s => db.prepare('SELECT count(*) n FROM requests WHERE status=?').get(s).n;
  res.send(layout('Заявки и клиенты', `<div class="grid g4" style=margin-bottom:18px>${['new', 'work', 'done', 'rejected'].map(s => `<a class=tile href=/admin?s=${s} style=text-decoration:none><div class=k>${STATUS[s][0]}</div><div class=v>${cnt(s)}</div></a>`).join('')}</div>
  <div class=card><h2>Заявки${f ? ': ' + STATUS[f][0].toLowerCase() : ' в работе'}</h2>${f ? '<p><a href=/admin>← новые и в работе</a></p>' : `<p class=muted style=margin-top:0><a href=/admin?s=auto>Демо базы, открытые автоматически: ${cnt('auto')}</a></p>`}
  ${reqs.length ? `<div class=tw><table><tr><th>№</th><th>Дата</th><th>Клиент</th><th>Что</th><th>Сайт / комментарий</th><th>Статус</th><th></th></tr>${reqs.map(r => `<tr><td>${r.id}</td><td>${fmtDate(r.created_at)}</td><td>${esc(r.email)}<div class=muted style=font-size:13px>${esc([r.company, r.phone].filter(Boolean).join(', '))}</div></td><td>${esc(pname(r.product))}<div class=muted style=font-size:13px>${esc(tname(r.product, r.tariff))} ${esc(r.kind)}</div></td><td style=max-width:320px>${esc(r.site || '')}<div class=muted style=font-size:13px;white-space:pre-line>${esc((r.comment || '').slice(0, 300))}</div></td><td>${stBadge(r.status)}</td><td><a class="btn sm ghost" href=/admin/r/${r.id}>Открыть</a></td></tr>`).join('')}</table></div>` : '<p class=muted>Пусто.</p>'}</div>
  <div class=card><h2>Заявки с сайта (форма на главной)</h2>${leads.length ? `<div class=tw><table><tr><th>№</th><th>Дата</th><th>Имя</th><th>Контакт</th><th>Сайт</th><th>Интерес</th></tr>${leads.map(l => `<tr><td>${l.id}</td><td>${fmtDate(l.created_at)}</td><td>${esc(l.name)}</td><td>${esc(l.contact)}</td><td>${esc(l.site || '')}</td><td>${esc(l.product === 'all' ? 'всё' : l.product ? pname(l.product) : '')}</td></tr>`).join('')}</table></div>` : '<p class=muted>Пусто.</p>'}</div>
  <div class=card><h2>Клиенты</h2><div class=tw><table><tr><th>№</th><th>Почта</th><th>Компания</th><th>Контакты</th><th>Создан</th><th>Вход</th><th>Заявок</th><th></th></tr>${users.map(u => `<tr><td>${u.id}</td><td><a href=/admin/u/${u.id} title="Карточка клиента: пробные периоды, продление">${esc(u.email)}</a> ${u.email_verified ? '' : '<span class="badge gray">не подтв.</span>'}</td><td>${esc(u.company || '')}${u.inn ? `<div class=muted style=font-size:13px>ИНН ${esc(u.inn)}</div>` : ''}</td><td>${esc([u.phone, u.telegram, u.site].filter(Boolean).join(', '))}</td><td>${fmtDate(u.created_at)}</td><td>${fmtDate(u.last_login)}</td><td>${u.n}</td><td>${isAdmin(u) ? '' : `<form method=post action=/admin/as/${u.id}><button class="btn sm ghost" title="Открыть кабинет этого клиента его глазами">👁 Войти как клиент</button></form>`}</td></tr>`).join('')}</table></div></div>`, req.user, '/admin'));
});
app.post('/admin/as/:id', requireAdmin, (req, res) => {
  const t = db.prepare('SELECT id FROM users WHERE id=?').get(Number(req.params.id)); if (!t) return res.redirect('/admin');
  res.cookie('al_as', signSession({ uid: t.id, admin: req.user.id, exp: Date.now() + 2 * 3600e3 }), { httpOnly: true, sameSite: 'lax', secure: BASE_URL.startsWith('https'), maxAge: 2 * 3600e3 });
  res.redirect('/lk');
});
// shared auto-enable code for the consultant (SW.enableTrial, same as /lk/consultant/start)
function autoEnable(r, formSite) {
  const cu = db.prepare('SELECT * FROM users WHERE id=?').get(r.user_id);
  const site = SW.normSite(formSite || r.site || cu.site); if (!site) return { error: 'Не указан адрес сайта клиента. Введите его в заявке.' };
  const pm = /Платформа:\s*([^·\n]+?)\s*(?:·|$|\n)/.exec(r.comment || ''), platform = pm && SW.PLATFORMS.includes(pm[1].trim()) ? pm[1].trim() : 'Другая';
  const e = SW.enableTrial(cu, site, platform, cu.company || '', { noRequest: true, reqId: r.id, by: 'админ' });
  if (!e) return { error: 'Сервис консультанта временно недоступен, попробуйте через минуту.' };
  return { key: e.key, note: e.instr, site };
}
app.post('/admin/r/:id/enable', requireAdmin, async (req, res) => {
  const r = db.prepare('SELECT r.*, u.email FROM requests r JOIN users u ON u.id=r.user_id WHERE r.id=?').get(Number(req.params.id));
  if (!r || r.product !== 'consultant' || r.widget_key) return res.redirect('/admin/r/' + (r ? r.id : ''));
  const a = autoEnable(r, req.body.site); if (a.error) return res.status(400).send(layout('Заявка', `<div class=card><p class=err>${esc(a.error)}</p><p><a href=/admin/r/${r.id}>← Назад</a></p></div>`, req.user, '/admin'));
  const note = [r.admin_note, a.note].filter(Boolean).join('\n\n');
  db.prepare("UPDATE requests SET status='done', admin_note=?, widget_key=?, site=coalesce(site, ?), updated_at=datetime('now') WHERE id=?").run(note, a.key, a.site, r.id);
  const cu = db.prepare('SELECT * FROM users WHERE id=?').get(r.user_id);
  await mail.notify(cu, 'requestUpdate', { id: r.id, product: pname(r.product), status: 'done', kind: r.kind, note, link: '/lk/consultant' });
  res.redirect('/admin/r/' + r.id);
});
app.get('/admin/r/:id', requireAdmin, (req, res) => {
  const r = db.prepare('SELECT r.*, u.email, u.company, u.phone, u.telegram, u.inn, u.site usite FROM requests r JOIN users u ON u.id=r.user_id WHERE r.id=?').get(Number(req.params.id));
  if (!r) return res.status(404).send(notFound(req.user));
  res.send(layout('Заявка №' + r.id, `<div class=card><p><a href=/admin>← Все заявки</a></p><h2>${esc(pname(r.product))} ${r.tariff ? '· ' + esc(tname(r.product, r.tariff)) : ''} ${stBadge(r.status)}</h2>
  <p>Клиент: <a href=/admin/u/${r.user_id}><b>${esc(r.email)}</b></a> ${esc([r.company, r.inn && 'ИНН ' + r.inn, r.phone, r.telegram].filter(Boolean).join(', '))}</p>
  <p>Создана: ${fmtDate(r.created_at)} · вид: ${esc(r.kind)}</p>${(() => { if (r.product !== 'consultant') return ''; try { const w = P30.checkUser(db, db.prepare('SELECT * FROM users WHERE id=?').get(r.user_id), r.site); return w ? `<p><span class="badge o">${esc(P30.labelOfReason(w))}</span> <span class=muted style=font-size:13px>пробный давать на ${P30.daysOfReason(w)} дней · ${esc(String(w).replace(P30.labelOfReason(w) + ': ', ''))}</span></p>` : ''; } catch { return ''; } })()}${r.site ? `<p>Сайт: <a href="${esc(r.site)}" target=_blank rel=noopener>${esc(r.site)}</a></p>` : ''}${r.comment ? `<div class=hint style=white-space:pre-line>${esc(r.comment)}</div>` : ''}</div>
  ${r.product === 'consultant' && r.kind === 'connect' && !r.widget_key ? `<div class=card style="border-color:#9cc3f5;background:#f2f7ff"><h3>Подключить консультант клиенту</h3><p>Нажмите кнопку — консультант включится на 3 дня для сайта <b>${esc(r.site || r.usite || 'не указан — введите ниже')}</b>, ключ запишется в заявку, статус станет «Готово», клиенту уйдёт письмо с кодом для сайта и инструкцией.</p>
  <form method=post action=/admin/r/${r.id}/enable>${r.site || r.usite ? '' : '<label>Адрес сайта клиента</label><input name=site required placeholder="https://магазин.ru">'}<button class="btn grad lg">Включить консультант клиенту</button></form>${(() => { try { const w = P30.checkUser(db, db.prepare('SELECT * FROM users WHERE id=?').get(r.user_id), r.site); return w ? `<p class=muted style=font-size:13px>${esc(String(w))}: пробный будет на 30 дней.</p>` : ''; } catch { return ''; } })()}</div>` : ''}
  <div class=card><h3>${r.product === 'consultant' && r.kind === 'connect' && !r.widget_key ? 'Или ответить вручную' : 'Ответ клиенту'}</h3><form method=post action=/admin/r/${r.id}><label>Статус</label><select name=status>${Object.entries(STATUS).map(([k, v]) => `<option value=${k}${k === r.status ? ' selected' : ''}>${v[0]}</option>`).join('')}</select>${r.product === 'consultant' && r.kind === 'connect' && !r.widget_key ? '<p class=muted style="margin:6px 0 0;font-size:13px">Статус «Готово» без ключа включит консультант автоматически (как кнопка выше).</p>' : ''}
  <label>Сообщение клиенту (видно в кабинете и уходит на почту)</label><textarea name=admin_note rows=3>${esc(r.admin_note || '')}</textarea>
  ${r.product === 'consultant' ? `<label>Ключ виджета (из data/widget_shops.json консультанта)</label><input name=widget_key value="${esc(r.widget_key || '')}" placeholder="w_...">` : ''}
  ${r.kind === 'invoice' ? '<p class=muted style=margin:8px 0 0;font-size:13.5px>Для счёта: «В работе» — счёт выставлен, «Готово» — оплачен (клиент видит эти слова в разделе «Оплата и счета»).</p>' : ''}
  <label style="display:flex;gap:8px;font-weight:500"><input type=checkbox name=paid value=1${r.paid_at ? ' checked' : ''}> Оплата получена${r.paid_at ? ' (' + fmtDate(r.paid_at) + ')' : ''} — для воронки клиентов</label>
  ${PARTNERS.reqPayBox(r)}
  <label style="display:flex;gap:8px;font-weight:500"><input type=checkbox name=mail value=1 checked> Отправить письмо клиенту</label>
  <div style=margin-top:14px><button class="btn grad">Сохранить</button></div></form></div>`, req.user, '/admin'));
});
app.post('/admin/r/:id', requireAdmin, async (req, res) => {
  const r = db.prepare('SELECT r.*, u.email FROM requests r JOIN users u ON u.id=r.user_id WHERE r.id=?').get(Number(req.params.id));
  if (!r) return res.status(404).send(notFound(req.user));
  const status = STATUS[req.body.status] ? req.body.status : r.status; let note = String(req.body.admin_note || '').slice(0, 2000);
  let key = req.body.widget_key !== undefined ? String(req.body.widget_key || '').trim().replace(/[^\w-]/g, '').slice(0, 80) || null : r.widget_key;
  if (status === 'done' && r.status !== 'done' && r.product === 'consultant' && r.kind === 'connect' && !key) {   // "Done" without a key means: enable the consultant automatically
    const a = autoEnable(r); if (a.error) return res.status(400).send(layout('Заявка', `<div class=card><p class=err>${esc(a.error)}</p><p><a href=/admin/r/${r.id}>← Назад</a></p></div>`, req.user, '/admin'));
    key = a.key; note = note ? note + '\n\n' + a.note : a.note;
  }
  db.prepare("UPDATE requests SET status=?, admin_note=?, widget_key=?, updated_at=datetime('now') WHERE id=?").run(status, note || null, key, r.id);
  db.prepare("UPDATE requests SET paid_at=CASE WHEN ? THEN coalesce(paid_at, datetime('now')) ELSE NULL END WHERE id=?").run(req.body.paid ? 1 : 0, r.id);
  // partner program: payment amount -> payment record and a pending partner accrual (saving again does not record twice)
  if (req.body.paid && Number(req.body.pay_amount) > 0) PARTNERS.recordPayment({ user_id: r.user_id, request_id: r.id, amount: req.body.pay_amount, product: String(req.body.pay_product || r.product).slice(0, 30), tariff: String(req.body.pay_tariff || '').slice(0, 30), kind: req.body.pay_kind, days: req.body.pay_days, start_at: req.body.pay_start }, req.user.email);
  const LIM = { free: 1000, cabinet: 10000, start: 50000, business: 250000, enterprise: 1500000 };
  if (status === 'done' && r.status !== 'done' && r.product === 'data' && LIM[r.tariff]) db.prepare('UPDATE users SET pos_limit=?, pos_used=0, limit_warned=0 WHERE id=?').run(LIM[r.tariff], r.user_id);
  if (req.body.mail && (status !== r.status || note !== (r.admin_note || ''))) {
    const link = r.kind === 'invoice' ? '/lk/billing' : PRODUCTS.find(p => p.id === r.product) ? '/lk/' + r.product : '/lk/requests';
    const cu = db.prepare('SELECT * FROM users WHERE id=?').get(r.user_id);
    await mail.notify(cu, 'requestUpdate', { id: r.id, product: pname(r.product), status, kind: r.kind, note, link });
  }
  res.redirect('/admin/r/' + r.id);
});

require('./procenka')(app, { db, layout, requireUser, isAdmin, esc, tgNotify, mail });
const SW = require('./selfwidget')(app, { db, requireUser, tgNotify, esc, layout, isAdmin, WIDGET_SRC });
require('./b24bridge').mountCabinet(app, { db, requireUser, BASE_URL });   // cabinet: Bitrix24 open-lines channel
require('./livetab')(app, { db, layout, requireUser, isAdmin, esc });   // "Live dialogs" tab /lk/live
require('./cenoskop_api')(app, { requireUser, isAdmin });   // price-history extension (if the user enabled the cloud)
require('./lab')(app, { layout, requireAdmin, esc, tgNotify });   // lab: new tools, admins only for now
require('./prices')(app, { db, layout, requireUser, requireAdmin, esc, mail });
mail.mount(app, { layout, page, requireUser, requireAdmin });
require('./closed/analytics')(app, { db, layout, requireUser, requireAdmin, isAdmin, esc });
ADS.mount(app, { layout, requireAdmin, esc, tgNotify });
require("./metrics")(app, { db, layout, requireAdmin, esc, isAdmin });   // product metrics /admin/metrics (5 blocks, cohorts, sources); overview /admin/overview (cache data/overview_cache.json, every 10 min); "Ads" tab, before promo_admin (/admin/promo/:id)
require('./closed/auto_universe_admin')(app, { layout, requireAdmin, esc }); // "Auto-topic database" tab, before promo
require('./closed/community_admin')(app, { db, layout, requireAdmin, esc }); // "Communities" tab, before promo (otherwise /admin/promo/:id)
require('./closed/expenses_admin')(app, { layout, requireAdmin, esc });   // "Expenses" tab (/admin/expenses), data from the ops journal
require('./promo_admin')(app, { db, layout, requireAdmin, esc });
require('./assistant')(app);
require('./extlink')(app, { db, auth, esc, tgNotify, requireUser, clientIp, mail });
require('./stats')(app, { db });
require('./tglogin')(app, { db, auth, login, tgNotify, safeNext, SECRET, BASE_URL, isAdmin });
require('./b2b_spec')(app, { db, login, hashPass, sameHash, tooMany, clientIp, isAdmin });   // /b2b/spec: assistant for a special-equipment parts manager
try { global.STO = require('./sto/loader')(app, { db, layout, esc, isAdmin, tgNotify, SECRET, BASE_URL, notFound }); } catch (e) { console.error('[sto] loader failed to start:', e.message); }   // ALPARTA for service stations (sto/); remove this line to disable
try { global.BANKRECON = require('./closed/bankrecon')(app, { db, layout, esc, requireAdmin, tgNotify, BASE_URL, SECRET, sendMail, getMarkPaid: () => (INV && INV.markInvoicePaid) || (typeof PAYG !== 'undefined' && PAYG && PAYG.markInvoicePaid) || global.markInvoicePaid || null }); } catch (e) { console.error('[bankrecon] failed to start:', e.message); }   // automatic bank reconciliation and acts (/admin/bank), flag bankrecon/config.json; remove this line to disable
require('./seo_articles').register(app, db, page, esc);   // alparta.ru pages and articles (/stati, landings): after all routes, before the 404
app.use((req, res) => res.status(404).send(notFound(req.user)));
app.use((err, req, res, next) => { console.error('[err]', req.method, req.url, err && err.stack || err); res.status(500).send(page('Ошибка', '<h2>Что-то пошло не так</h2><p class=muted>Мы уже знаем об ошибке. Попробуйте ещё раз через минуту.</p>', null)); });
app.listen(PORT, '127.0.0.1', () => {
  console.log('[alparta] listening', PORT, BASE_URL);
  // warm up the live-search example buttons (and every 50 minutes) so the first visitor does not wait
  const warm = () => ['MANN W712/75', 'TRW GDB3480', '0451103316', 'LR004459'].reduce((p, q) => p.then(() => fetch(`http://127.0.0.1:${PORT}/api/demo?fresh=1&q=${encodeURIComponent(q)}`, { headers: { host: new URL(BASE_URL).host, 'x-real-ip': '127.0.0.9' } }).catch(() => {})), Promise.resolve());
  setTimeout(warm, 3000); setInterval(warm, 50 * 60e3).unref();
});
