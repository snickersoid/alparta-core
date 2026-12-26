// ALPARTA Catalog: licenses in the account area. Shared module for pay.js (payment) and catalog_page.js (account, trial period).
// Catalog API service: CATALOG_API_URL (base URL including /v1; admin endpoints under /admin/*) with an X-Admin-Token taken from CATALOG_ADMIN_TOKEN (never sent to the browser).
// Table catalog_license: one row per customer (license_key, plan, seats, expires_at, license_id, trial_used, last_payment_id, remind_for).
// Rules: paying for the same plan extends the term from the current end; changing plan: new term from today + the remainder of the old one, recalculated by price; a trial key becomes a paid one after payment (same key).
const fs = require('fs');
const DAY = 864e5;
const TRIAL = require('./trial_config');
const API = process.env.CATALOG_API_URL || '', APP = process.env.CATALOG_APP_URL || 'https://catalog.alparta.ru';
const CAT = {
  start: { id: 'start', name: 'Старт', price: 1490, year: 14900, seats: 1, sub: 'Один специалист', feats: ['1 рабочее место: браузер и Windows', 'Поиск по номеру, кроссы, дерево узлов', 'VIN: 100 в месяц', 'Офлайн-пакеты: 3 марки'], lim: { rpm: 120, vin_per_day: 20, search_per_day: 3000, offline_packs: 3 } },
  pro: { id: 'pro', name: 'Профи', price: 3990, year: 39900, seats: 3, sub: 'СТО или магазин', hot: true, feats: ['3 рабочих места', 'Всё из «Старт»', 'VIN: 1 000 в месяц', 'Офлайн-пакеты: 15 марок', 'Цены до 5 поставщиков'], lim: { rpm: 120, vin_per_day: 100, search_per_day: 5000, offline_packs: 15 } },
  team: { id: 'team', name: 'Команда', price: 9900, year: 99000, seats: 10, sub: 'Сеть или большое СТО', feats: ['10 рабочих мест', 'Всё из «Профи»', 'VIN без лимита, все марки офлайн', 'Общие настройки вида для сотрудников'], lim: { rpm: 240, vin_per_day: 1000, search_per_day: 20000, offline_packs: 99 } },
};
const TRIAL_LIM = { rpm: 60, vin_per_day: 100, search_per_day: 1000, offline_packs: 2, replace_per_month: 3 };
const PLANS_CAT = { title: 'ALPARTA Каталог', note: 'Одна подписка: браузер и программа для Windows. За год 10 месяцев по цене 12.',
  items: Object.values(CAT).map(p => ({ id: p.id, name: p.name, price: p.price, yearPrice: p.year, seats: p.seats, per: '/ мес', sub: p.sub, hot: p.hot, feats: p.feats })) };

let SINGLETON = null;
module.exports = function init(deps) {
  if (SINGLETON) return SINGLETON;
  const { db, mail, tgNotify, BASE_URL, esc } = deps;
  const rub = x => Number(x).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';
  const d10 = d => d ? new Date(d).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
  db.exec('CREATE TABLE IF NOT EXISTS catalog_license (user_id INTEGER PRIMARY KEY, license_key TEXT, plan TEXT, seats INTEGER, expires_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)');
  for (const c of ['license_id INTEGER', 'trial_used INTEGER DEFAULT 0', 'trial_at TEXT', 'last_payment_id INTEGER', 'remind_for TEXT', 'period TEXT', 'updated_at TEXT']) { try { db.exec('ALTER TABLE catalog_license ADD COLUMN ' + c); } catch {} }
  db.exec('CREATE TABLE IF NOT EXISTS catalog_trial_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, ip TEXT, at TEXT DEFAULT (datetime(\'now\')))');

  let TOK = null;
  const token = () => { if (!TOK) TOK = process.env.CATALOG_ADMIN_TOKEN || ''; return TOK; };
  async function api(method, path, body) {
    const r = await fetch(API + path, { method, headers: { 'x-admin-token': token(), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) { const e = new Error((j.error && j.error.message) || ('HTTP ' + r.status)); e.code = j.error && j.error.code; throw e; }
    return j;
  }
  const get = uid => db.prepare('SELECT * FROM catalog_license WHERE user_id=?').get(uid) || null;
  const planName = id => id === 'trial' ? 'Пробный период' : (CAT[id] ? CAT[id].name : id || '');
  const status = row => {   // active | trial | grace | expired
    if (!row || !row.license_key) return 'none';
    const now = Date.now(), exp = new Date(row.expires_at).getTime();
    if (now <= exp) return row.plan === 'trial' ? 'trial' : 'active';
    return now <= exp + 3 * DAY ? 'grace' : 'expired';
  };
  const upsert = (uid, f) => {
    const ex = get(uid);
    if (!ex) db.prepare('INSERT INTO catalog_license (user_id, license_key, plan, seats, expires_at, license_id, trial_used, trial_at, last_payment_id, period, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,datetime(\'now\'))')
      .run(uid, f.key || null, f.plan || null, f.seats || 1, f.expires_at || null, f.license_id || null, f.trial ? 1 : 0, f.trial ? new Date().toISOString() : null, f.payment_id || null, f.period || null);
    else db.prepare('UPDATE catalog_license SET license_key=coalesce(?,license_key), plan=coalesce(?,plan), seats=coalesce(?,seats), expires_at=coalesce(?,expires_at), license_id=coalesce(?,license_id), trial_used=CASE WHEN ? THEN 1 ELSE trial_used END, trial_at=CASE WHEN ? THEN ? ELSE trial_at END, last_payment_id=coalesce(?,last_payment_id), period=coalesce(?,period), remind_for=NULL, updated_at=datetime(\'now\') WHERE user_id=?')
      .run(f.key || null, f.plan || null, f.seats || null, f.expires_at || null, f.license_id || null, f.trial ? 1 : 0, f.trial ? 1 : 0, new Date().toISOString(), f.payment_id || null, f.period || null, uid);
    return get(uid);
  };

  // ---------- emails and Telegram ----------
  const C = { ink: '#0f1b33', muted: '#6b7488', blue: '#0a5bd8' };
  const P = s => `<p style="margin:0 0 12px;font:15px/1.6 Arial,Helvetica,sans-serif;color:${C.ink}">${s}</p>`;
  const BTN = (h, t) => `<p style="margin:10px 0"><a href="${h}" style="display:inline-block;background:${C.blue};color:#fff;text-decoration:none;padding:12px 24px;border-radius:10px;font:700 15px Arial,Helvetica,sans-serif">${t}</a></p>`;
  const KEYBOX = k => `<p style="margin:0 0 14px"><span style="display:inline-block;background:#f2f7ff;border:1px solid #cfe0fb;border-radius:10px;padding:12px 18px;font:700 18px Consolas,monospace;color:${C.ink};letter-spacing:.04em">${esc(k)}</span></p>`;
  if (mail && mail.T) {
    mail.T.catalogKey = (d, lang, t) => ({ cat: 'account', subject: t(`Ваш ключ ALPARTA Каталог: ${d.title}`, `Your ALPARTA Catalog key: ${d.title}`), pre: t(`Действует до ${d.until}`, `Valid until ${d.until}`), title: t(d.head, d.head),
      body: P(esc(d.lead)) + KEYBOX(d.key) + P(`Тариф: <b>${esc(d.plan)}</b>, рабочих мест: <b>${d.seats}</b>, действует до <b>${esc(d.until)}</b>.`)
        + P('Ключ вводится при первом входе в каталог. Ссылка ниже откроет каталог в браузере уже с вашим ключом.')
        + BTN(`${APP}/#k=${encodeURIComponent(d.key)}`, 'Открыть в браузере') + BTN(`${APP}/download/`, 'Скачать для Windows')
        + P(`<span style="color:${C.muted};font-size:13px">Ключ, рабочие места, продление и смена тарифа: <a href="${BASE_URL}/lk/catalog">${BASE_URL.replace(/^https?:\/\//, '')}/lk/catalog</a>. Одно рабочее место занимает один браузер или один компьютер.</span>`) });
    mail.T.catalogEnding = (d, lang, t) => ({ cat: 'account', subject: t(`ALPARTA Каталог: подписка заканчивается ${d.until}`, `ALPARTA Catalog: subscription ends ${d.until}`), pre: t('Продлите, чтобы не потерять доступ', 'Renew to keep access'), title: t(d.trial ? 'Пробный период заканчивается' : 'Подписка заканчивается', 'Your access ends soon'),
      body: P(d.trial ? `Пробный период каталога закончится <b>${esc(d.until)}</b>. Выберите тариф, и тот же ключ продолжит работать.` : `Подписка «${esc(d.plan)}» заканчивается <b>${esc(d.until)}</b>. После окончания ещё 3 дня всё работает, затем остаётся только поиск по номеру.`)
        + BTN(`${BASE_URL}/lk/billing?p=catalog&t=${encodeURIComponent(d.planId || 'pro')}#pay`, 'Продлить') });
  }
  async function tgToUser(u, text) {
    const tok = process.env.TG_BOT_TOKEN; if (!tok || !u || !u.tg_id) return false;
    try { const r = await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: u.tg_id, text, disable_web_page_preview: true }), signal: AbortSignal.timeout(10000) }); return r.ok; } catch { return false; }
  }
  async function deliver(u, row, head, lead) {   // email + Telegram to the customer with the key and links
    const until = d10(row.expires_at), pn = planName(row.plan);
    try { await mail.notify(u, 'catalogKey', { head, lead, title: pn, key: row.license_key, plan: pn, seats: row.seats, until }, { force: true }); } catch (e) { console.error('[catalog mail]', e.message); }
    await tgToUser(u, `${head}\n\n${lead}\n\nКлюч: ${row.license_key}\nТариф: ${pn}, рабочих мест: ${row.seats}, до ${until}\n\nОткрыть в браузере: ${APP}/#k=${encodeURIComponent(row.license_key)}\nСкачать для Windows: ${APP}/download/\nКабинет: ${BASE_URL}/lk/catalog`);
  }

  // ---------- trial period ----------
  async function issueTrial(u, ip) {
    const ex = get(u.id);
    if (ex && ex.license_key && ex.plan !== 'trial') return { error: 'У вас уже есть подписка на каталог.' };
    if (ex && ex.trial_used) return { error: 'Пробный период уже использован: он даётся один раз на аккаунт.' };
    if (!u.email_verified) return { error: 'Подтвердите почту (письмо со ссылкой отправлено при регистрации), затем возьмите пробный период.' };
    ip = String(ip || '').slice(0, 64);
    if (ip && db.prepare("SELECT count(*) n FROM catalog_trial_log WHERE ip=? AND at > datetime('now','-1 day')").get(ip).n >= 3) return { error: 'С этого адреса сегодня уже выдано несколько пробных ключей. Напишите нам: info@alparta.ru.' };
    const tdays = TRIAL.daysFor('catalog');
    const exp = new Date(Date.now() + tdays * DAY).toISOString();
    const j = await api('POST', '/admin/licenses', { owner: u.company || u.email, contact: u.email, plan: 'trial', seats: 1, expires_at: exp, grace_days: 0, limits: TRIAL_LIM, ref: 'trial-u' + u.id, notes: 'trial ' + tdays + ' days, ALPARTA cabinet' });
    const L = j.license;
    const row = upsert(u.id, { key: L.key, plan: 'trial', seats: 1, expires_at: new Date(L.expires_at).toISOString(), license_id: L.id, trial: true });
    db.prepare('INSERT INTO catalog_trial_log (user_id, ip) VALUES (?,?)').run(u.id, ip || null);
    await deliver(u, row, 'Пробный период ALPARTA Каталог', 'Пробный доступ на ' + tdays + ' дней: одно рабочее место, браузер и Windows. Карта не нужна.');
    await tgNotify(`🎁 Каталог: пробный ключ на ${tdays} дней, ${u.company || u.email}`, { key: 'cat-trial-' + u.id });
    return { ok: true, row };
  }

  // ---------- payment ----------
  // row: a payments record (plan, days, id, yk_id, amount). Returns { row, end, kind }
  async function activatePaid(pay, u) {
    const P0 = CAT[pay.plan]; if (!P0) throw new Error('неизвестный тариф каталога ' + pay.plan);
    const cur = get(u.id), now = Date.now(), days = pay.days || 30;
    if (cur && cur.last_payment_id === pay.id) return { row: cur, end: new Date(cur.expires_at).getTime(), kind: 'repeat' };
    let startT = now, kind = 'new';
    if (cur && cur.license_id && cur.expires_at) {
      const rem = new Date(cur.expires_at).getTime() - now;
      if (cur.plan === 'trial') kind = 'from-trial';
      else if (rem > 0 && cur.plan === pay.plan) { startT = now + rem; kind = 'renew'; }
      else if (rem > 0 && CAT[cur.plan]) { startT = now + Math.min(rem * CAT[cur.plan].price / P0.price, rem * 3); kind = 'change'; }
      else kind = cur.plan === pay.plan ? 'renew' : 'change';
    }
    const endT = Math.round(startT + days * DAY), expires_at = new Date(endT).toISOString();
    const limits = Object.assign({ replace_per_month: 3 }, P0.lim);
    let L;
    for (let a = 0; ; a++) {
      try {
        if (cur && cur.license_id) { await api('PATCH', '/admin/licenses/' + cur.license_id, { plan: pay.plan, seats: P0.seats, expires_at, status: 'active', grace_days: 3, limits }); L = { id: cur.license_id, key: cur.license_key }; }
        else { const j = await api('POST', '/admin/licenses', { owner: u.company || u.email, contact: u.email, plan: pay.plan, seats: P0.seats, expires_at, grace_days: 3, limits, ref: 'pay-' + (pay.yk_id || pay.id), notes: `оплата №${pay.id}` }); L = j.license; }
        break;
      } catch (e) { if (a >= 2) throw e; await new Promise(r => setTimeout(r, 2500)); }
    }
    const row = upsert(u.id, { key: L.key, plan: pay.plan, seats: P0.seats, expires_at, license_id: L.id, payment_id: pay.id, period: pay.period });
    const lead = { new: 'Спасибо за оплату! Подписка включена, ключ ниже.', renew: 'Спасибо! Подписка продлена, ключ остался прежним.', change: 'Спасибо! Тариф изменён, ключ остался прежним.', 'from-trial': 'Спасибо за оплату! Пробный ключ стал рабочим, ничего вводить заново не нужно.' }[kind] || 'Подписка включена.';
    await deliver(u, row, kind === 'renew' ? 'Подписка продлена' : kind === 'change' ? 'Тариф каталога изменён' : 'Подписка ALPARTA Каталог включена', lead);
    return { row, end: endT, kind };
  }
  async function onRefund(u, payId) {   // full refund: close access unless another paid part remains
    const cur = get(u.id); if (!cur || !cur.license_id) return;
    const other = db.prepare("SELECT 1 FROM payments WHERE user_id=? AND product='catalog' AND status='succeeded' AND id<>? AND refunded < amount LIMIT 1").get(u.id, payId);
    if (other) return;
    try { await api('PATCH', '/admin/licenses/' + cur.license_id, { expires_at: new Date().toISOString(), grace_days: 0 }); upsert(u.id, { expires_at: new Date().toISOString() }); } catch (e) { console.error('[catalog refund]', e.message); }
  }

  // ---------- account ----------
  async function live(uid) {   // fresh license and seat data from the service
    const row = get(uid); if (!row || !row.license_id) return { row, seats: [], lic: null };
    let lic = null, seats = [];
    try { lic = (await api('GET', '/admin/licenses/' + row.license_id)).license; seats = (await api('GET', `/admin/licenses/${row.license_id}/seats`)).seats; } catch (e) { return { row, seats: [], lic: null, err: e.message }; }
    if (lic && lic.expires_at && new Date(lic.expires_at).toISOString() !== row.expires_at) upsert(uid, { expires_at: new Date(lic.expires_at).toISOString(), plan: lic.plan, seats: lic.seats });
    return { row: get(uid), seats, lic };
  }
  async function unbind(uid, dev) {
    const row = get(uid); if (!row || !row.license_id) return { error: 'Лицензии нет.' };
    try { await api('DELETE', `/admin/licenses/${row.license_id}/seats/${encodeURIComponent(dev)}`); return { ok: true }; }
    catch (e) { return { error: e.code === 'replace_limit' ? e.message + '. Напишите нам, освободим место вручную.' : 'Не удалось отвязать: ' + e.message }; }
  }

  // expiry reminders: trial 2 days ahead, paid 3 days ahead (once per term)
  async function remind() {
    const rows = db.prepare("SELECT * FROM catalog_license WHERE license_key IS NOT NULL AND expires_at IS NOT NULL").all();
    for (const r of rows) {
      const left = new Date(r.expires_at).getTime() - Date.now(), lim = (r.plan === 'trial' ? TRIAL.soonLeadDays(r.expires_at) : 3) * DAY;
      if (left <= 0 || left > lim || r.remind_for === r.expires_at) continue;
      const u = db.prepare('SELECT * FROM users WHERE id=?').get(r.user_id); if (!u) continue;
      db.prepare('UPDATE catalog_license SET remind_for=? WHERE user_id=?').run(r.expires_at, r.user_id);
      try { await mail.notify(u, 'catalogEnding', { until: d10(r.expires_at), plan: planName(r.plan), planId: r.plan === 'trial' ? 'pro' : r.plan, trial: r.plan === 'trial' }, { force: true }); } catch {}
      await tgToUser(u, `ALPARTA Каталог: ${r.plan === 'trial' ? 'пробный период' : 'подписка'} заканчивается ${d10(r.expires_at)}. Продлить: ${BASE_URL}/lk/billing?p=catalog&t=${r.plan === 'trial' ? 'pro' : r.plan}#pay`);
    }
  }
  setInterval(() => remind().catch(e => console.error('[catalog remind]', e.message)), 6 * 3600e3).unref();

  SINGLETON = { CAT, PLANS_CAT, APP, get, status, planName, issueTrial, activatePaid, onRefund, live, unbind, rub, d10, upsert, api };
  return SINGLETON;
};
module.exports.CAT = CAT; module.exports.PLANS_CAT = PLANS_CAT;
