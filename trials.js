// End of trial periods: the data demo (3 days) and the trial consultant (3 days; 30 with a partner promo code)
// are really switched off when they expire, not just shown as a day counter.
// The term is computed by lk.js (state): consultant - shop.trialUntil in widget_shops.json (or a date from the request reply),
// data - first data open (event data_open) or a request "demo opened automatically" + 3 days, or users.data_until (extended by an admin).
// Hourly: 3 days before the end - an e-mail to the customer and a notification to admins; at the end - switch off and another e-mail/notification.
//   consultant: widget_shops.json enabled=false, trialExpired=date - the window simply does not appear on the customer's site (the widget gets ok:false),
//                the chat answers 403 "consultant is not connected on this site" - no errors on the customer's site;
//   data: in the data service cabinet a user on the free tariff gets active=0,
//         the /lk/data/open entry shows "trial period ended - choose a tariff".
// Not switched off: admins (ADMIN_EMAILS), unlimited, own accounts and partners (lk.js EXEMPT_EMAILS, users.trial_exempt), service windows (PROTECTED_KEYS).
// An admin extends or enables manually: customer card /admin/u/:id.
// Partner promo trial: the data demo term is computed by LK.state from users.promo_trial_days (partners.js), selfwidget.js sets trialUntil for the consultant - nothing needed here.
const fs = require('fs'), path = require('path');
const Database = require('better-sqlite3');
const SHOPS = process.env.WIDGET_SHOPS_FILE || '';
const KB_DB = process.env.DATA_CABINET_DB || '';
const PROTECTED_KEYS = /^(kls_|test_|alp_|alx_|alb_|ost_|apn_|akb_)/;   // own, demo and bot keys (internal and partner shops)
const DAY = 864e5;

const readJson = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } };
function writeJson(f, data) { const tmp = f + '.tmp-' + process.pid; fs.writeFileSync(tmp, JSON.stringify(data, null, 1)); fs.renameSync(tmp, f); }
const d10 = d => new Date(d).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric' });

const P30 = require('./promised30');   // "a month promised" in outreach -> 30-day consultant trial
module.exports = function trials({ db, LK, isAdmin, tgNotify, mail, layout, esc, requireAdmin, fmtDate, pname, BASE_URL }) {
  try { P30.start(db, { log: (...a) => console.log('[p30]', ...a), notify: tgNotify }); } catch (e) { console.error('[p30]', e.message); }
  db.exec(`CREATE TABLE IF NOT EXISTS trial_notices (user_id INTEGER, product TEXT, kind TEXT, until TEXT, at TEXT DEFAULT (datetime('now')), PRIMARY KEY (user_id, product, kind, until));
    CREATE TABLE IF NOT EXISTS trial_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, product TEXT, action TEXT, info TEXT, by TEXT, at TEXT DEFAULT (datetime('now')));`);
  let kdb = null; const kb = () => kdb || (kdb = new Database(KB_DB));
  const kdUser = email => { try { return kb().prepare('SELECT id, tariff, active, req_limit, req_used FROM users WHERE lower(email)=?').get(String(email || '').toLowerCase()); } catch { return null; } };
  const log = (uid, product, action, info, by) => db.prepare('INSERT INTO trial_log (user_id, product, action, info, by) VALUES (?,?,?,?,?)').run(uid, product, action, info || null, by || 'auto');
  const noticeOnce = (uid, product, kind, until) => db.prepare('INSERT OR IGNORE INTO trial_notices (user_id, product, kind, until) VALUES (?,?,?,?)').run(uid, product, kind, String(until)).changes > 0;

  // ---------- switch off / on ----------
  function disableConsultant(u, key) {
    if (!key || PROTECTED_KEYS.test(key)) return false;
    const shops = readJson(SHOPS, null); if (!shops || !shops[key] || shops[key].enabled === false) return false;
    shops[key].enabled = false; shops[key].trialExpired = new Date().toISOString(); writeJson(SHOPS, shops);
    log(u.id, 'consultant', 'disable', key); return true;
  }
  function disableData(u) {
    const k = kdUser(u.email); if (!k || k.tariff !== 'free' || !k.active) return false;   // paid and unlimited in the data service are not touched
    kb().prepare('UPDATE users SET active=0 WHERE id=? AND tariff=\'free\'').run(k.id); log(u.id, 'data', 'disable', 'kd user ' + k.id); return true;
  }
  // extend by days from today or from the current end (whichever is later) and switch back on
  function extend(u, product, days, by) {
    const S = LK.state(u), x = S[product], now = Date.now();
    const base = Math.max(now, x && x.until ? new Date(x.until).getTime() : 0), until = new Date(base + days * DAY).toISOString();
    if (product === 'consultant') {
      const key = x && x.key; if (!key) return { ok: false, error: 'У клиента нет окна консультанта' };
      if (PROTECTED_KEYS.test(key)) return { ok: false, error: 'Служебное окно, срок не ведётся' };
      const shops = readJson(SHOPS, null); if (!shops || !shops[key]) return { ok: false, error: 'Окно не найдено в widget_shops.json' };
      Object.assign(shops[key], { enabled: true, trialUntil: until }); delete shops[key].trialExpired;
      shops[key].name = String(shops[key].name || '').replace(/пробный до \d{2}\.\d{2}\.\d{4}/, 'пробный до ' + d10(until));
      writeJson(SHOPS, shops);
    } else {
      db.prepare('UPDATE users SET data_until=? WHERE id=?').run(until, u.id);
      const k = kdUser(u.email); if (k && k.tariff === 'free' && !k.active) kb().prepare('UPDATE users SET active=1 WHERE id=?').run(k.id);
    }
    log(u.id, product, 'extend', `+${days} дн., до ${d10(until)}`, by);
    return { ok: true, until };
  }

  // ---------- hourly check ----------
  // a) one e-mail instead of two (consultant and data together); b) chain after the trial ends: +1, +3, +7 days
  // (e-mail, plus Telegram and MAX if the shop has a link); c) the chain stops if the customer paid, replied, requested an invoice or was extended after a reply;
  // d) the owner is notified in Telegram only about shops with 20+ consultant dialogs.
  const REPLYTO = process.env.REPLY_TO_EMAIL || 'info@alparta.ru';   // replies to e-mails are read by the outreach service: to the owner and to support
  const STEPS = [1, 3, 7], GAP = 2 * DAY, MAXAGE = 10 * DAY, BIG = 20;
  const pgPass = () => process.env.DATA_DB_PASS || '';
  async function dialogCounts(keys) {   // number of consultant window dialogs (consultant Postgres), the window key in the table is truncated to 12 characters
    const ks = [...new Set(keys.filter(Boolean).map(k => String(k).slice(0, 12)))]; if (!ks.length) return {};
    let c; try {
      const { Client } = require('pg'); c = new Client({ host: process.env.DATA_DB_HOST || '127.0.0.1', user: process.env.DATA_DB_USER || '', password: pgPass(), database: process.env.DATA_DB_NAME || '', connectionTimeoutMillis: 8000, statement_timeout: 8000 });
      await c.connect(); const r = await c.query('SELECT shop, count(*)::int n FROM alparta_widget_dialogs WHERE shop = ANY($1) GROUP BY shop', [ks]);
      return Object.fromEntries(r.rows.map(x => [x.shop, x.n]));
    } catch (e) { console.error('[trials] диалоги', e.message); return {}; } finally { try { c && await c.end(); } catch {} }
  }
  async function widgetUsage(key) {   // visitors and questions of the window for all time + 3 latest questions
    let c; try {
      const { Client } = require('pg'); c = new Client({ host: process.env.DATA_DB_HOST || '127.0.0.1', user: process.env.DATA_DB_USER || '', password: pgPass(), database: process.env.DATA_DB_NAME || '', connectionTimeoutMillis: 8000, statement_timeout: 8000 });
      await c.connect(); const k = String(key).slice(0, 12);
      const a = (await c.query('SELECT count(*)::int q, count(DISTINCT visitor)::int v FROM alparta_widget_dialogs WHERE shop=$1', [k])).rows[0];
      const ex = (await c.query("SELECT q FROM alparta_widget_dialogs WHERE shop=$1 AND length(q) BETWEEN 6 AND 120 ORDER BY at DESC LIMIT 30", [k])).rows.map(r => String(r.q).trim()).filter((x, i, arr) => x && arr.indexOf(x) === i).slice(0, 3);
      return a && a.v > 0 ? { visitors: a.v, questions: a.q, examples: ex } : null;
    } catch (e) { console.error('[trials] usage', e.message); return null; } finally { try { c && await c.end(); } catch {} }
  }
  const wantsBilling = u => { try { return mail.prefs(u).billing !== 0; } catch { return true; } };
  const sqlT = s => new Date(String(s).replace(' ', 'T') + (/[zZ]|[+]\d\d/.test(String(s)) ? '' : 'Z')).getTime();
  const recentTrialMail = u => { const r = db.prepare("SELECT max(created_at) t FROM mail_log WHERE user_id=? AND kind IN ('trialNotice','trialAfter','trialfu')").get(u.id); return r && r.t ? Date.now() - sqlT(r.t) < GAP : false; };
  const repliedAfter = (u, sinceIso) => {
    const em = String(u.email || '').toLowerCase(); if (!em || /@telegram[.]alparta$/.test(em)) return false;
    try { if (db.prepare("SELECT 1 FROM outreach_replies WHERE lower(from_addr)=? AND kind IN ('reply','no') AND at > ? LIMIT 1").get(em, sinceIso)) return true; } catch {}
    try { if (db.prepare("SELECT 1 FROM requests WHERE user_id=? AND created_at > ? AND (kind='invoice' OR product IN ('invoice','help')) LIMIT 1").get(u.id, String(sinceIso).replace('T', ' ').slice(0, 19))) return true; } catch {}
    try { if (db.prepare("SELECT 1 FROM trial_log WHERE user_id=? AND action='extend' AND by='reply' LIMIT 1").get(u.id)) return true; } catch {}
    return false;
  };
  const siteHost = s => { try { return new URL(/^https?:/.test(s) ? s : 'https://' + s).hostname.replace(/^www[.]/, '').toLowerCase(); } catch { return ''; } };
  const tgTok = () => process.env.TG_BOT_TOKEN;
  async function tgSendTo(id, text) { const tok = tgTok(); if (!tok || !id) return false; try { const r = await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: id, text, disable_web_page_preview: true }), signal: AbortSignal.timeout(10000) }); return r.ok; } catch { return false; } }
  // customer channels other than e-mail: Telegram (account link or the shop bot) and MAX (dialog via site or phone)
  async function sideChannels(u, S, text) {
    const sent = [];
    const ids = new Set(); if (u.tg_id) ids.add(String(u.tg_id));
    const shops = readJson(SHOPS, {}), key = S.consultant && S.consultant.key; const lead = key && shops[key] && shops[key].leads;
    if (lead && Array.isArray(lead.tg)) for (const t of lead.tg) if (t && t.id) ids.add(String(t.id));
    for (const id of ids) if (await tgSendTo(id, text)) sent.push('tg:' + id);
    try {
      const host = siteHost(u.site || (key && shops[key] && shops[key].site) || ''), ph = String(u.phone || '').replace(/\D/g, '').replace(/^8/, '7').slice(-10);
      const d = db.prepare("SELECT * FROM max_dialogs WHERE chat_id IS NOT NULL AND coalesce(status,'') NOT IN ('refused') AND ((?<>'' AND lower(replace(domain,'www.','')) = ?) OR (?<>'' AND phone LIKE '%'||?)) ORDER BY last_in_at IS NULL, id LIMIT 1").get(host, host, ph, ph);
      if (d) { db.prepare("INSERT INTO max_messages (dialog_id, dir, text, manual, status, by_user) VALUES (?,?,?,?,?,?)").run(d.id, 'out', text, 1, 'queued', 'Команда ALPARTA'); sent.push('max:' + d.id); }
    } catch (e) { console.error('[trials] max', e.message); }
    return sent;
  }
  const names = items => [...new Set(items.map(i => i.p === 'consultant' ? 'ИИ-консультант' : 'база ALPARTA Data'))].join(' и ');
  function chainText(step, items, user) {
    const nm = names(items), cons = items.some(i => i.p === 'consultant'), link = BASE_URL + '/lk/billing?p=' + (cons ? 'consultant' : 'data');
    const pgl = cons ? ` Без абонплаты есть тариф «По факту»: 4 ₽ за диалог, пополнение от 500 ₽, ${BASE_URL}/payg.` : '';   // PAYG-ROW 01.12.2026
    if (step === 1) return `Пробный период «${nm}» закончился. Если что-то не понравилось или не получилось, просто ответьте на это сообщение, разберёмся и поправим. Нужно ещё время? Ответьте «продлить», и мы продлим пробный на неделю. Если готовы продолжить, оплата здесь: ${link}.${pgl}`;
    if (step === 3) return `«${nm}» пока выключен, все настройки сохранены, включим в день оплаты. Если мешало подключение или что-то не вышло, подключим за вас бесплатно: пришлите доступ к админке ABCP или напишите, где у вас вставляется код. Продлить пробный на неделю: ответьте «продлить». Тариф: ${link}.${pgl}`;
    return `Это последнее напоминание про «${nm}», больше писать не будем. Настройки сохранены: если решите вернуться, выберите тариф здесь: ${link}.${pgl} Нужна ещё неделя пробы? Ответьте «продлить».`;
  }
  const bigNote = async (u, items, S, what) => {   // to the owner: only those with 20+ dialogs, so they can write personally
    const c = items.find(i => i.p === 'consultant' && i.x.key); if (!c) return;
    const n = (await dialogCounts([c.x.key]))[String(c.x.key).slice(0, 12)] || 0; if (n < BIG) return;
    await tgNotify(`${what} «ИИ-консультант» ${d10(c.x.until)}: диалогов было ${n}. Можно написать лично.\nКлиент: ${u.email}${u.company ? ', ' + u.company : ''}${u.phone ? ', ' + u.phone : ''}\nКарточка: ${BASE_URL}/admin/u/${u.id}`, { key: 'trialbig:' + u.id + ':' + what });
  };
  // test of the "Network" (franchisee) mode - franchise.testUntil in widget_shops.json; when it expires the mode is switched off unless the tariff is "Network".
  function franchiseTestSweep() {
    try {
      const shops = readJson(SHOPS, null); if (!shops) return; let ch = false;
      for (const [k, s] of Object.entries(shops)) {
        const f = s && s.franchise; if (!f || !f.testUntil || f.enabled === false || s.plan === 'net') continue;
        if (Date.now() > new Date(f.testUntil).getTime()) { f.enabled = false; f.testEnded = new Date().toISOString(); ch = true; log(s.userId || 0, 'franchise', 'test-end', k); tgNotify(`Тест режима «Сеть» закончился, режим сети выключен: ${s.name || k} (${k.slice(0, 12)}). Клиент остаётся на своём тарифе.`).catch(() => {}); }
      }
      if (ch) writeJson(SHOPS, shops);
    } catch (e) { console.error('[trials] franchise', e.message); }
  }
  async function tick() {
    franchiseTestSweep();
    const users = db.prepare('SELECT * FROM users WHERE active=1 AND email_verified=1').all();
    for (const u of users) {
      if (isAdmin(u) || LK.exempt(u) || /@example[.]com$/i.test(u.email)) continue;   // test addresses are left alone
      let S; try { S = LK.state(u); } catch (e) { console.error('[trials]', u.id, e.message); continue; }
      const soon = [], soon1 = [], ended = [], gone = [];
      for (const p of ['consultant', 'data']) {
        const x = S[p]; if (!x || !x.until) continue;
        if (x.st === 'trial' && x.left > 0 && x.left <= 1) {   // 3-day trial, so there is one reminder - 1 day before the end (last 24 hours), then an e-mail on the end day; previously 3 days (soon) and 1 day (soon1) before
          const has = k => db.prepare("SELECT 1 FROM trial_notices WHERE user_id=? AND product=? AND kind=? AND until=?").get(u.id, p, k, String(x.until));
          if (!has('soon')) soon.push({ p, x, k: 'soon' });
          if (x.left <= 1 && !has('soon1')) soon1.push({ p, x, k: 'soon1' });
        }
        if (x.st === 'expired') {
          const off = p === 'consultant' ? disableConsultant(u, x.key) : disableData(u);
          gone.push({ p, x });
          if (!db.prepare("SELECT 1 FROM trial_notices WHERE user_id=? AND product=? AND kind='end' AND until=?").get(u.id, p, String(x.until))) ended.push({ p, x, off });
        }
      }
      // one e-mail for everything (consultant and data together)
      const send = async (items, isEnd) => {
        const cons = items.some(i => i.p === 'consultant'), nm = items.map(i => pname(i.p)).join(' и '), x0 = items.slice().sort((a, b) => new Date(a.x.until) - new Date(b.x.until))[0].x;
        const link = cons ? (isEnd ? '/lk/billing?p=consultant' : '/lk/consultant') : (isEnd ? '/lk/billing?p=data' : '/lk/data');
        const left = Math.min(...items.map(i => i.x.left || 0));
        // in the trial-end e-mail: how many visitors actually asked the consultant on the site
        let usage = null; try { const ck = items.find(i => i.p === 'consultant' && i.x.key); if (ck) usage = await widgetUsage(ck.x.key); } catch {}
        mail.notify(u, 'trialNotice', { product: nm, until: d10(x0.until), left: isEnd ? 0 : left, ended: isEnd, link, cons, usage }, { replyTo: REPLYTO }).catch(() => {});
        for (const i of items) { if (isEnd) noticeOnce(u.id, i.p, 'end', i.x.until); else { noticeOnce(u.id, i.p, 'soon', i.x.until); if (i.x.left <= 1) noticeOnce(u.id, i.p, 'soon1', i.x.until); } }
        await bigNote(u, items, S, isEnd ? 'Пробный закончился:' : 'Пробный заканчивается:');
      };
      // dedup: a "soon" e-mail at most once per 20 hours (consultant and data may expire at different hours)
      const recentSoon = () => { const r = db.prepare("SELECT max(created_at) t FROM mail_log WHERE user_id=? AND kind='trialNotice'").get(u.id); return r && r.t ? Date.now() - sqlT(r.t) < 20 * 3600e3 : false; };
      const pend = soon1.length ? soon.concat(soon1.filter(i => !soon.some(s0 => s0.p === i.p))) : soon;
      if (pend.length) {
        if (recentSoon()) { for (const i of pend) { noticeOnce(u.id, i.p, 'soon', i.x.until); if (i.x.left <= 1) noticeOnce(u.id, i.p, 'soon1', i.x.until); } }
        else await send(pend, false);
      }
      if (ended.length) await send(ended, true);
      // chain +1, +3, +7 (stops on: paid, replied, invoice, extended after a reply, unsubscribed from "Billing and limits")
      if (!gone.length || S.consultant.st === 'active' || S.data.st === 'active' || ['trial'].includes(S.consultant.st) || ['trial'].includes(S.data.st)) continue;
      const first = gone.reduce((m, i) => Math.min(m, new Date(i.x.until).getTime()), Infinity);
      const el = Date.now() - first; if (el < DAY) continue;
      const due = []; // steps that are due and not yet sent
      for (const k of STEPS) { const fresh = gone.filter(i => Date.now() - new Date(i.x.until).getTime() >= k * DAY && !db.prepare("SELECT 1 FROM trial_notices WHERE user_id=? AND product=? AND kind=? AND until=?").get(u.id, i.p, 'a' + k, String(i.x.until))); if (fresh.length) due.push(k); }
      if (!due.length) continue;
      const mark = () => { for (const k of STEPS) for (const i of gone) if (Date.now() - new Date(i.x.until).getTime() >= k * DAY) noticeOnce(u.id, i.p, 'a' + k, i.x.until); };
      const K = Math.max(...due);
      if (el > MAXAGE + K * DAY || repliedAfter(u, new Date(first).toISOString()) || !wantsBilling(u)) { mark(); continue; }   // long ended, replied/paying, unsubscribed: close silently
      if (recentTrialMail(u)) continue;   // at most once per 2 days after any trial e-mail; the step stays until the next check
      const items = gone; const cons = items.some(i => i.p === 'consultant');
      const txt = chainText(K, items, u);
      mark();
      const subj = K === 7 ? `Последнее напоминание: «${names(items)}»` : K === 3 ? `«${names(items)}» выключен, настройки сохранены` : `Пробный закончился: что не сложилось?`;
      let mailed = false;
      try { mailed = await mail.notify(u, 'trialAfter', { step: K, product: names(items), until: d10(items[0].x.until), cons, link: '/lk/billing?p=' + (cons ? 'consultant' : 'data'), text: txt, subject: subj }, { replyTo: REPLYTO }); } catch (e) { console.error('[trials] chain mail', e.message); }
      const side = await sideChannels(u, S, txt);
      log(u.id, '-', 'chain', `+${K} дн.: почта ${mailed ? 'да' : 'нет'}, ${side.join(',') || 'без Telegram/MAX'}`);
    }
  }
  setTimeout(() => tick().catch(e => console.error('[trials]', e.message)), 60e3).unref();
  setInterval(() => tick().catch(e => console.error('[trials]', e.message)), 3600e3).unref();

  // ---------- admin customer card ----------
  const ST = { trial: ['Пробный идёт', 'o'], expired: ['Пробный закончился', 'r'], active: ['Подключено', 'g'], pending: ['Заявка в работе', 'b'], none: ['Не подключено', 'gray'], rejected: ['Отклонено', 'r'] };
  const badge = s => `<span class="badge ${(ST[s] || ['', 'gray'])[1]}">${(ST[s] || [s])[0]}</span>`;
  function routes(app) {
    app.get('/admin/u/:id', requireAdmin, (req, res) => {
      const u = db.prepare('SELECT * FROM users WHERE id=?').get(Number(req.params.id)); if (!u) return res.redirect('/admin');
      const S = LK.state(u), shops = readJson(SHOPS, {}), k = kdUser(u.email), ex = isAdmin(u) || LK.exempt(u);
      const reqs = db.prepare('SELECT * FROM requests WHERE user_id=? ORDER BY id DESC LIMIT 30').all(u.id);
      const logs = db.prepare('SELECT * FROM trial_log WHERE user_id=? ORDER BY id DESC LIMIT 20').all(u.id);
      let p30 = null; try { p30 = P30.checkUser(db, u); if (p30) P30.extendTrials(db, () => {}, u.id); } catch (e) { console.error('[p30]', e.message); }
      const block = (p, x, extra) => `<div class=card><h3 style=margin-top:0>${esc(pname(p))} ${badge(x.st)}</h3>
        ${x.until ? `<p>Пробный до <b>${d10(x.until)}</b>${x.st === 'trial' ? ` · осталось дней: ${x.left}` : ''}</p>` : '<p class=muted>Пробный период не ведётся.</p>'}${extra}
        ${ex ? '<p class=muted>Свой или партнёр — пробный не отключается.</p>' : (x.until || x.st === 'expired') ? `<form method=post action=/admin/u/${u.id}/trial style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end"><input type=hidden name=p value=${p}>
          <div><label>Продлить на, дней</label><input name=days type=number min=1 max=365 value=${p === 'data' ? 14 : 30} style=width:120px></div>
          <button class="btn grad sm">${x.st === 'expired' ? 'Включить и продлить' : 'Продлить пробный'}</button></form>` : ''}</div>`;
      const c = S.consultant, sh = c.key ? shops[c.key] || {} : null;
      res.send(layout('Клиент ' + u.email, (req.query.ok ? `<div class=card><p class=ok style=margin:0>${esc(req.query.ok)}</p></div>` : '') + (req.query.err ? `<div class=card><p class=err style=margin:0>${esc(req.query.err)}</p></div>` : '') + `
      <div class=card><p><a href=/admin>← Заявки и клиенты</a></p><h2 style=margin:0>${esc(u.company || u.email)}</h2><p class=muted>${esc(u.email)} · ${esc([u.name, u.phone, u.telegram, u.site, u.inn && 'ИНН ' + u.inn].filter(Boolean).join(', '))}</p>
      <p>Кабинет создан ${fmtDate(u.created_at)} · вход ${fmtDate(u.last_login) || '—'}</p>${p30 ? `<p><span class="badge o">${esc(P30.labelOfReason(p30))}</span> <span class=muted style=font-size:13px>${esc(String(p30).replace(P30.labelOfReason(p30) + ': ', ''))}</span></p>` : ''}
      <form method=post action=/admin/u/${u.id}/exempt style=display:inline><input type=hidden name=v value=${u.trial_exempt ? 0 : 1}><button class="btn ghost sm"${isAdmin(u) || LK.exemptByList(u) ? ' disabled title="Админ, безлимит или свой/партнёр по списку — всегда без отключения"' : ''}>${ex ? (u.trial_exempt ? 'Снять отметку «свой/партнёр»' : 'Свой/партнёр: пробный не отключается') : 'Отметить как своего/партнёра (не отключать)'}</button></form>
      ${isAdmin(u) ? '' : ` <form method=post action=/admin/as/${u.id} style=display:inline><button class="btn ghost sm">👁 Войти как клиент</button></form>`}</div>
      <div class="grid g2">${block('consultant', c, c.key ? `<p class=muted style=font-size:13.5px>Окно: <code>${esc(c.key)}</code> · ${!shops[c.key] ? 'нет в списке окон консультанта' : sh.enabled === false ? '<b style=color:#e0443a>выключено</b>' + (sh.trialExpired ? ' ' + d10(sh.trialExpired) : '') : 'работает'}${sh && sh.site ? ' · ' + esc(sh.site) : ''}</p>` : '')}
      ${block('data', S.data, k ? `<p class=muted style=font-size:13.5px>Кабинет базы: тариф ${esc(k.tariff)}, запросов ${Number(k.req_used).toLocaleString('ru-RU')} из ${Number(k.req_limit).toLocaleString('ru-RU')} · ${k.active ? 'доступ открыт' : '<b style=color:#e0443a>доступ закрыт</b>'}</p>` : '<p class=muted style=font-size:13.5px>В базу ещё не входил.</p>')}</div>
      <div class=card><h3 style=margin-top:0>Заявки</h3>${reqs.length ? `<div class=tw><table><tr><th>№</th><th>Дата</th><th>Что</th><th>Статус</th></tr>${reqs.map(r => `<tr><td><a href=/admin/r/${r.id}>${r.id}</a></td><td>${fmtDate(r.created_at)}</td><td>${esc(pname(r.product))} <span class=muted>${esc(r.tariff || '')} ${esc(r.kind)}</span></td><td>${esc(r.status)}</td></tr>`).join('')}</table></div>` : '<p class=muted>Нет заявок.</p>'}</div>
      <div class=card><h3 style=margin-top:0>Пробные: журнал</h3>${logs.length ? `<ul>${logs.map(l => `<li>${fmtDate(l.at)} — ${esc(pname(l.product))}: ${l.action === 'disable' ? 'отключено по сроку' : l.action === 'extend' ? 'продлено ' + esc(l.info || '') : esc(l.action + ' ' + (l.info || ''))} <span class=muted>(${esc(l.by)})</span></li>`).join('')}</ul>` : '<p class=muted>Пусто.</p>'}</div>`, req.user, '/admin'));
    });
    app.post('/admin/u/:id/trial', requireAdmin, (req, res) => {
      const u = db.prepare('SELECT * FROM users WHERE id=?').get(Number(req.params.id)); if (!u) return res.redirect('/admin');
      const p = req.body.p === 'data' ? 'data' : 'consultant', days = Math.min(365, Math.max(1, Math.round(Number(req.body.days) || 0)));
      const r = extend(u, p, days, req.user.email);
      if (r.ok) tgNotify(`Пробный «${pname(p)}» продлён до ${d10(r.until)} (+${days} дн.)\nКлиент: ${u.email}\nКто: ${req.user.email}`).catch(() => {});
      res.redirect(`/admin/u/${u.id}?` + (r.ok ? 'ok=' + encodeURIComponent(`${pname(p)}: пробный до ${d10(r.until)}${p === 'consultant' ? ', окно на сайте снова отвечает (до 30 секунд)' : ', доступ к базе открыт'}`) : 'err=' + encodeURIComponent(r.error)));
    });
    app.post('/admin/u/:id/exempt', requireAdmin, (req, res) => {
      const id = Number(req.params.id); db.prepare('UPDATE users SET trial_exempt=? WHERE id=?').run(req.body.v === '1' ? 1 : null, id);
      log(id, '-', req.body.v === '1' ? 'exempt' : 'unexempt', null, req.user.email);
      res.redirect(`/admin/u/${id}?ok=` + encodeURIComponent(req.body.v === '1' ? 'Отмечен как свой/партнёр: пробные не отключаются' : 'Отметка снята'));
    });
  }
  return { routes, tick, extend, PROTECTED_KEYS, sideChannels };
};
