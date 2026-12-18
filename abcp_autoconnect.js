// ABCP access auto-connect from conversations.
// A client sends a *.public.api.abcp.ru address, login and password (or MD5) via chat / Telegram / mail. We verify it with a single ABCP request;
// on success the credentials go into the widget secrets file under the shop's FULL widget key, the client gets "connected, please check",
// and the operator gets one notice without secrets. On a failed check the client is asked to re-check. If there is no widget key yet,
// the client is told how to register; after registration we connect automatically (retry via the abcp_autoconnect log, 3 days).
// Secrets are never printed: the log stores only a fingerprint (sha1 of login+md5); notices and logs go through maskSecrets.
const fs = require('fs'), crypto = require('crypto');
const { execFile } = require('child_process');

const SECRETS = process.env.WIDGET_SECRETS_FILE || '';
const SHOPS = process.env.WIDGET_SHOPS_FILE || '';
const EGRESS = process.env.ABCP_EGRESS_PROXY || '';
const PUBLIC_MAIL = /^(gmail\.com|googlemail\.com|mail\.ru|bk\.ru|list\.ru|inbox\.ru|internet\.ru|yandex\.[a-z]+|ya\.ru|rambler\.ru|icloud\.com|me\.com|outlook\.com|hotmail\.com|live\.com|yahoo\.com|proton(mail)?\.(me|com))$/i;

const HOST_RE = /([a-z0-9-]{2,40})\.public\.api\.abcp\.ru/i;
const LOGIN_RE = /(?:^|[\s:«"'(])(api@[a-z0-9._-]+)/i;
const LOGIN_WORD_RE = /логин\s*[:=-]?\s*([^\s,;«»"']{3,80})/i;
const MD5_RE = /(?:^|[^0-9a-f])([0-9a-f]{32})(?![0-9a-f])/i;
// Fix: the word "Спасибо!" used to give a false "password" ("пас" inside a word) - now only a standalone word with a separator
const PASS_RE = /(?<![а-яёa-z])(?:парол[ьяию]|password|pass|пасс?)(?![а-яёa-z])\s*[:=-]?\s*([^\s,;«»"']{4,80})/i;

const maskSecrets = t => String(t || '')
  .replace(/(^|[^0-9a-f])[0-9a-f]{32}(?![0-9a-f])/gi, '$1[скрыто]')
  .replace(/((?<![а-яёa-z])(?:парол[ьяию]|password|pass|пасс?)(?![а-яёa-z])\s*[:=-]?\s*)[^\s,;«»"']{4,80}/gi, '$1[скрыто]');

const looksLikeCreds = t => MD5_RE.test(t) || PASS_RE.test(t) || LOGIN_RE.test(t) || (HOST_RE.test(t) && /логин|парол|login|password/i.test(t));

// from incoming messages (old -> new) take the last value of each field
function extract(texts) {
  let host = null, login = null, md5 = null, pass = null;
  for (const raw of texts) {
    const t = String(raw || '');
    const h = t.match(HOST_RE); if (h) host = h[1].toLowerCase() + '.public.api.abcp.ru';
    const l = t.match(LOGIN_RE) || t.match(LOGIN_WORD_RE); if (l && !/public\.api\.abcp\.ru/i.test(l[1])) login = l[1].replace(/[.,;:!?)]+$/, '');
    const m = t.match(MD5_RE); if (m) { md5 = m[1].toLowerCase(); pass = null; }
    else { const p = t.match(PASS_RE); if (p && !/^api@/i.test(p[1])) { pass = p[1]; md5 = null; } }
  }
  if (!md5 && pass) md5 = crypto.createHash('md5').update(pass).digest('hex');
  // host from login: api@abcp84924 -> abcp84924, api@id5407 -> id5407 / abcp5407
  const hosts = [];
  if (host) hosts.push(host);
  const suf = login && /^api@([a-z0-9-]+)$/i.test(login) ? login.split('@')[1].toLowerCase() : null;
  if (suf) {
    hosts.push(suf + '.public.api.abcp.ru');
    const n = suf.match(/^(?:id|abcp)(\d+)$/); if (n) hosts.push('abcp' + n[1] + '.public.api.abcp.ru', 'id' + n[1] + '.public.api.abcp.ru');
  }
  return { hosts: [...new Set(hosts)], login, md5 };
}

function abcpCheck(host, login, md5) {
  return new Promise(res => {
    const u = `https://${host}/search/brands?number=OC90&userlogin=${encodeURIComponent(login)}&userpsw=${md5}`;
    execFile('curl', ['-s', '-m', '25', ...(EGRESS ? ['-x', EGRESS] : []), '-w', '\n%{http_code}', u], { timeout: 30000 }, (err, out) => {
      if (err) return res({ ok: false, temp: true, why: 'ABCP не ответил' });
      const i = String(out).lastIndexOf('\n'), body = String(out).slice(0, i), code = Number(String(out).slice(i + 1));
      if (code === 418) return res({ ok: false, why: 'в панели ABCP выключен доступ к API или он ограничен по IP-адресам (нужно разрешить адрес EDGE_SERVER_IP)' });
      if (code === 401 || code === 403) return res({ ok: false, why: 'логин или пароль API не подошли' });
      try { const d = JSON.parse(body); if (d && d.errorCode !== undefined) return res({ ok: false, why: String(d.errorMessage || 'ошибка ABCP').slice(0, 120) + ' (' + d.errorCode + ')' }); return res({ ok: true }); }
      catch { return res({ ok: false, why: code ? `ABCP ответил кодом ${code}` : 'адрес API не отвечает' }); }
    });
  });
}

const hostOf = s => { try { return new URL(/^https?:/i.test(s) ? s : 'https://' + s).host.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
const digits = s => String(s || '').replace(/\D/g, '').replace(/^8(\d{10})$/, '7$1');

// client -> account -> FULL widget key (as in selfwidget.js: requests.widget_key)
function findShop(db, { domain, phone, email, tg }) {
  const doms = new Set(), mails = new Set(), phones = new Set();
  if (domain) doms.add(hostOf(domain));
  if (email) { mails.add(String(email).toLowerCase()); const d = String(email).split('@')[1]; if (d && !PUBLIC_MAIL.test(d)) doms.add(d.toLowerCase()); }
  if (phone) phones.add(digits(phone));
  try {   // contact registry: all domains, mails and phones of the same shop
    const keys = [];
    for (const [k, v] of [['domain', domain && hostOf(domain)], ['phone', phone && '+' + digits(phone)], ['email', email && String(email).toLowerCase()], ['tg', tg && String(tg).toLowerCase().replace(/^@/, '')]]) {
      if (!v) continue; const r = db.prepare('SELECT shop_key FROM contact_keys WHERE kind=? AND value=?').get(k, v); if (r && r.shop_key) keys.push(r.shop_key);
    }
    for (const sk of new Set(keys)) for (const r of db.prepare('SELECT kind, value FROM contact_keys WHERE shop_key=?').all(sk)) {
      if (r.kind === 'domain') doms.add(hostOf(r.value)); else if (r.kind === 'email') { mails.add(r.value.toLowerCase()); const d = r.value.split('@')[1]; if (d && !PUBLIC_MAIL.test(d)) doms.add(d.toLowerCase()); }
      else if (r.kind === 'phone') phones.add(digits(r.value));
    }
  } catch { /* no registry - direct matches only */ }
  doms.delete('');
  const users = db.prepare(`SELECT u.id, u.email, u.site, u.phone, r.widget_key FROM users u JOIN requests r ON r.user_id=u.id AND r.product='consultant' AND r.widget_key IS NOT NULL ORDER BY r.id DESC`).all();
  let shops = {}; try { shops = JSON.parse(fs.readFileSync(SHOPS, 'utf8')); } catch { /* */ }
  for (const u of users) {
    const ed = String(u.email || '').toLowerCase().split('@')[1] || '';
    const hit = (u.site && doms.has(hostOf(u.site))) || mails.has(String(u.email || '').toLowerCase()) || (ed && !PUBLIC_MAIL.test(ed) && doms.has(ed)) || (u.phone && phones.has(digits(u.phone)))
      || (shops[u.widget_key] && shops[u.widget_key].site && doms.has(hostOf(shops[u.widget_key].site)));
    if (hit && shops[u.widget_key]) return { userId: u.id, key: u.widget_key, site: shops[u.widget_key].site || u.site || '' };
  }
  return null;
}

function ensure(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS abcp_autoconnect (id INTEGER PRIMARY KEY, channel TEXT, ref TEXT, domain TEXT, fp TEXT, status TEXT, why TEXT, widget_key TEXT, at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')))`);
  db.exec(`CREATE INDEX IF NOT EXISTS abcp_ac_ref ON abcp_autoconnect(channel, ref)`);
}

function saveSecret(key, host, login, md5, by) {
  const sec = JSON.parse(fs.readFileSync(SECRETS, 'utf8'));
  const prevRec = sec[key] || {};
  sec[key] = { host, login, md5, by, at: new Date().toISOString(), ...(prevRec.price_login && prevRec.host === host ? { price_login: prevRec.price_login, price_md5: prevRec.price_md5 } : {}) };
  const tmp = SECRETS + '.tmp-ac';
  fs.writeFileSync(tmp, JSON.stringify(sec, null, 2), { mode: 0o600 }); fs.chmodSync(tmp, 0o600); fs.renameSync(tmp, SECRETS);
}

// src: { channel: 'max'|'tg'|'mail', ref, domain, phone, email, tg, texts: [incoming in order], fresh: 'incoming after our last reply' }
// opts: { dry, notify(text), log(...), retry }. Returns null (not about access) or { status, reply, notice }.
async function handle(db, src, opts = {}) {
  ensure(db);
  const log = opts.log || (() => {});
  if (!opts.retry && !looksLikeCreds(src.fresh || '')) return null;
  const { hosts, login, md5 } = extract(src.texts || []);
  if (!login && !md5) return null;
  const fp = crypto.createHash('sha1').update(String(login) + '|' + String(md5) + '|' + hosts.join(',')).digest('hex').slice(0, 16);
  const prev = db.prepare(`SELECT * FROM abcp_autoconnect WHERE channel=? AND ref=? ORDER BY id DESC LIMIT 1`).get(src.channel, src.ref);
  if (prev && prev.fp === fp && prev.status !== 'no_key' && !opts.dry) return null;            // this data was already processed
  if (prev && prev.fp === fp && prev.status === 'no_key' && !opts.retry && !opts.dry) return null; // waiting for registration - retry every 10 minutes
  const dom = src.domain || (src.email ? String(src.email).split('@')[1] : '') || '';
  const shop = findShop(db, src);
  const rec = (status, why, key) => { if (opts.dry) return;
    if (prev && prev.fp === fp) db.prepare(`UPDATE abcp_autoconnect SET status=?, why=?, widget_key=?, updated_at=datetime('now') WHERE id=?`).run(status, why || null, key || null, prev.id);
    else db.prepare(`INSERT INTO abcp_autoconnect (channel, ref, domain, fp, status, why, widget_key) VALUES (?,?,?,?,?,?,?)`).run(src.channel, src.ref, dom, fp, status, why || null, key || null); };
  const where = { max: 'MAX', tg: 'Telegram', mail: 'почта' }[src.channel] || src.channel;

  if (!login || !md5 || !hosts.length) {
    const не = [!hosts.length && 'адрес API (вида abcp12345.public.api.abcp.ru)', !login && 'логин API', !md5 && 'пароль API (MD5)'].filter(Boolean).join(', ');
    rec('partial', 'нет: ' + не, shop && shop.key);
    return { status: 'partial', reply: `Спасибо! Для подключения не хватает: ${не}. Всё это есть в панели ABCP: «Настройка» → «Данные для доступа к API» — пришлите, пожалуйста, и я сразу подключу.`,
      notice: `🔑 ${where}: ${dom} прислал доступ ABCP не полностью (нет: ${не})` };
  }
  if (!shop) {
    if (opts.retry) return null;   // retry: still not registered - stay silent
    rec('no_key', 'нет учётки/ключа виджета');
    const s = dom ? `https://alparta.ru/abcp?s=${encodeURIComponent(dom)}` : 'https://alparta.ru/abcp';
    return { status: 'no_key', reply: `Спасибо, данные получили. Осталось зарегистрироваться в кабинете ALPARTA: ${s} — укажите адрес сайта, и сразу будет код окна для вставки в ABCP («Внешний вид и контент» → bodyScripts). Как только регистрация появится, доступ к ценам подключим сами, присылать его ещё раз не нужно.`,
      notice: `🔑 ${where}: ${dom} прислал доступ ABCP, но ещё не зарегистрирован — дали ссылку на регистрацию, подключим автоматически после неё` };
  }
  let chk = null, okHost = null;
  for (const h of hosts) { chk = await abcpCheck(h, login, md5); if (chk.ok) { okHost = h; break; } if (chk.temp) break; }
  if (!okHost) {
    if (chk && chk.temp) { log('ABCP не ответил, повторим', dom); return null; }   // temporary failure - handle on the next pass
    rec('fail', chk && chk.why, shop.key);
    return { status: 'fail', reply: `Проверили доступ — ABCP его не принял: ${chk ? chk.why : 'ошибка'}. Перепроверьте, пожалуйста, в панели ABCP «Настройка» → «Данные для доступа к API» адрес, логин и пароль (MD5) и пришлите ещё раз — подключу сразу.`,
      notice: `🔑 доступ ABCP не подошёл: ${dom} (${where}) — ${chk ? chk.why : 'ошибка'}; клиента попросили перепроверить` };
  }
  if (opts.dry) return { status: 'ok_dry', key: shop.key.slice(0, 12) + '…', host: okHost, reply: '(DRY) подключили бы', notice: `(DRY) 🔑 подключён доступ ABCP: ${dom}` };
  saveSecret(shop.key, okHost, login, md5, shop.userId);
  rec('ok', okHost, shop.key);
  log('доступ ABCP подключён', dom, shop.key.slice(0, 12));
  const site = hostOf(shop.site) || dom;
  return { status: 'ok', reply: `Доступ к API ABCP проверили и подключили — консультант на ${site} теперь показывает ваши цены, наличие и сроки. Проверьте, пожалуйста, на сайте: спросите любую деталь, и напишите, если что-то не так.`,
    notice: `🔑 подключён доступ ABCP: ${site} (${where}, ключ ${shop.key.slice(0, 12)}…)` };
}

// pending registrations (no_key) within 3 days: the channel re-reads the conversation and calls handle(..., { retry: true })
const pending = (db, channel) => { ensure(db); return db.prepare(`SELECT * FROM abcp_autoconnect WHERE channel=? AND status='no_key' AND at > datetime('now','-3 days') AND updated_at < datetime('now','-10 minutes')`).all(channel); };
const touch = (db, id) => db.prepare(`UPDATE abcp_autoconnect SET updated_at=datetime('now') WHERE id=?`).run(id);

module.exports = { handle, pending, touch, extract, looksLikeCreds, maskSecrets, findShop, abcpCheck };
