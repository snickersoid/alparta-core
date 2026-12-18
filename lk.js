// ALPARTA customer account (rebuilt 21.10.2026): dashboard, onboarding funnel, billing, clarity.
// Contains: account overview (what is connected, trial periods, usage, next step, checklist), ALPARTA Data and storefront product pages,
// the consultant page wrapper (connection steps on top of selfwidget.js), billing and invoices, help, notification feed,
// source tagging (utm) at sign-up and the funnel in the admin area /admin/clients-funnel.
// Styles live in public/lk.css (own lk- classes, the shared site.css is untouched). New phrases go to i18n_en.json.
const fs = require('fs');

const SHOPS = process.env.WIDGET_SHOPS_FILE || './data/widget_shops.json';
const SECRETS = process.env.WIDGET_SECRETS_FILE || './data/widget_shop_secrets.json';
const FEEDS = process.env.SHOP_FEEDS_FILE || './data/shop_feeds.json';
const KS = process.env.CONSULTANT_INTERNAL_URL || '';
const SUPPORT_TG = process.env.SUPPORT_TG || '';
const SUPPORT_URL = 'https://t.me/' + SUPPORT_TG;
const DATA_DEMO_DAYS = 3, CONS_TRIAL_DAYS = 3, CONS_TRIAL_LEGACY_DAYS = 30, CONS_TRIAL_14_FROM = Date.parse('2026-10-21T21:00:00Z'), TRIAL3_FROM = Date.parse('2026-11-25T17:12:00Z'), PRE3_DAYS = 14;   // TRIAL3 25.11.2026: new users get a 3-day trial; trials started before 25.11 17:12 UTC keep the previous 14 days. Defaults: data demo and consultant trial lengths (legacy trials issued before 22.10 without trialUntil get 30 days)
const FREE_TARIFFS = ['free', 'trial'];
// 21.10.2026: trial periods expire on schedule (trials.js). Own accounts and partners are exempt (listed in EXEMPT_EMAILS env),
// plus ADMIN_EMAILS, unlimited accounts (pos_limit >= 1e9) and clients flagged in their card (users.trial_exempt).
const EXEMPT_EMAILS = String(process.env.EXEMPT_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const KB_DB = process.env.KB_CABINET_DB || './data/kd_cabinet.db';

const readJson = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } };
const d10 = d => new Date(d).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric' });
const sqlDate = s => new Date(String(s).replace(' ', 'T') + (String(s).includes('Z') || String(s).includes('+') ? '' : 'Z'));
const daysLeft = until => Math.ceil((new Date(until) - Date.now()) / 864e5);
const n0 = v => Number(v || 0).toLocaleString('ru-RU');
const rub = v => Number(v).toLocaleString('ru-RU') + ' ₽';

module.exports = function lk(deps) {
  const { db, layout, esc, PRODUCTS, PLANS, DISCOUNTS, isAdmin, requireUser, requireAdmin, createRequest, fmtDate, stBadge, pname, tname, getSW, WIDGET_SRC, BASE_URL } = deps;
  // 21.10.2026: trial via partner promo code (users.promo_trial_days, partners.js): data demo longer than the standard 3 days
  const demoDays = (u, from) => { const std = from && from.getTime() < TRIAL3_FROM ? PRE3_DAYS : DATA_DEMO_DAYS; return deps.hooks && deps.hooks.trialDays ? deps.hooks.trialDays(u, std) : std; };

  // ---------- database: client source, events, payment marks ----------
  for (const c of ['src TEXT', 'data_until TEXT', 'trial_exempt INTEGER']) { try { db.exec('ALTER TABLE users ADD COLUMN ' + c); } catch {} }
  const exemptByList = u => !!u && (isAdmin(u) || Number(u.pos_limit) >= 1e9 || EXEMPT_EMAILS.includes(String(u.email || '').toLowerCase()));
  const exempt = u => exemptByList(u) || !!(u && u.trial_exempt);
  // user tariff in the ALPARTA Data cabinet (paid there means not a demo)
  let kdb = null;
  const kdTariff = email => { try { kdb = kdb || new (require('better-sqlite3'))(KB_DB, { readonly: true, fileMustExist: true }); const k = kdb.prepare('SELECT tariff FROM users WHERE lower(email)=?').get(String(email || '').toLowerCase()); return k ? k.tariff : null; } catch { return null; } };
  for (const c of ['paid_at TEXT']) { try { db.exec('ALTER TABLE requests ADD COLUMN ' + c); } catch {} }
  db.exec(`CREATE TABLE IF NOT EXISTS lk_events (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, kind TEXT, meta TEXT, at TEXT DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS lk_events_u ON lk_events(user_id, kind);`);
  const event = (uid, kind, meta) => db.prepare('INSERT INTO lk_events (user_id, kind, meta) VALUES (?,?,?)').run(uid, kind, meta ? String(meta).slice(0, 300) : null);
  const firstEvent = (uid, kind) => db.prepare('SELECT * FROM lk_events WHERE user_id=? AND kind=? ORDER BY id LIMIT 1').get(uid, kind);

  // ---------- source tag: first visit with utm or from an external site, al_src cookie for 90 days ----------
  const OWN = new URL(BASE_URL).host.replace(/^www\./, '');
  function track(req, res, next) {
    if (req.method === 'GET' && !req.cookies.al_src && !/^\/(api|pic|img|widget|go|unsub|health|kd)\b/.test(req.path)) {
      const q = req.query || {}; let src = null;
      if (q.utm_source) src = { s: String(q.utm_source).slice(0, 60), m: String(q.utm_medium || '').slice(0, 40), c: String(q.utm_campaign || '').slice(0, 60), n: String(q.utm_content || '').slice(0, 60), t: String(q.utm_term || '').slice(0, 60) };
      else {
        let h = ''; try { h = new URL(req.headers.referer || '').host.replace(/^www\./, ''); } catch {}
        if (h && h !== OWN && !h.endsWith('.' + OWN)) src = { s: h.slice(0, 60), m: /(^|\.)(yandex|google|bing|mail\.ru|duckduckgo)\./.test(h + '.') ? 'organic' : 'referral' };
      }
      if (src) { src.lp = req.path.slice(0, 80); src.at = new Date().toISOString().slice(0, 10); res.cookie('al_src', Buffer.from(JSON.stringify(src)).toString('base64url'), { maxAge: 90 * 864e5, sameSite: 'lax', httpOnly: true, secure: BASE_URL.startsWith('https') }); req.cookies.al_src = '-'; }
    }
    // new client (created in the last 3 days, source not yet recorded): store the tag or "direct visit"
    const u = req.realAdmin ? null : req.user;
    if (u && u.src == null && Date.now() - sqlDate(u.created_at) < 3 * 864e5) {
      let s = null; try { s = req.cookies.al_src && req.cookies.al_src !== '-' ? JSON.parse(Buffer.from(req.cookies.al_src, 'base64url').toString()) : null; } catch {}
      const v = JSON.stringify(s || { s: '(прямой заход)', m: /@telegram\.alparta$/.test(u.email) ? 'telegram' : '' });
      db.prepare('UPDATE users SET src=? WHERE id=? AND src IS NULL').run(v, u.id); u.src = v;
    }
    next();
  }
  // at sign-up: copy the tag from the cookie into the new record
  function saveSrcOnRegister(req, email) {
    let s = null; try { s = req.cookies.al_src ? JSON.parse(Buffer.from(req.cookies.al_src, 'base64url').toString()) : null; } catch {}
    db.prepare('UPDATE users SET src=? WHERE email=? AND src IS NULL').run(JSON.stringify(s || { s: '(прямой заход)', m: '' }), email);
    // 31.10.2026 ads: first ad touch (al_ad cookie, ads.js) goes to users.ad_src
    try { const a = req.cookies.al_ad ? Buffer.from(req.cookies.al_ad, 'base64url').toString() : null; if (a && JSON.parse(a).s) db.prepare('UPDATE users SET ad_src=? WHERE email=? AND ad_src IS NULL').run(a, email); } catch {}
  }

  // ---------- state of the client products ----------
  const lastReq = (uid, p) => db.prepare("SELECT * FROM requests WHERE user_id=? AND product=? AND kind='connect' ORDER BY id DESC LIMIT 1").get(uid, p);
  const paidOf = (uid, p) => db.prepare("SELECT * FROM requests WHERE user_id=? AND product=? AND kind='connect' AND status='done' AND tariff IS NOT NULL AND tariff NOT IN ('free','trial') ORDER BY id DESC LIMIT 1").get(uid, p);
  const planOf = (p, t) => ((PLANS[p] || { items: [] }).items.find(x => x.id === t)) || null;
  const priceText = it => it ? (it.price === 0 ? 'бесплатно' : it.price ? rub(it.price) + ' ' + (it.per || '') : (it.priceText || '') + ' ' + (it.per || '')).trim() : '';

  function state(u) {
    const shops = readJson(SHOPS, {}), secrets = readJson(SECRETS, {}), feeds = readJson(FEEDS, {});
    const S = {};
    // consultant
    {
      const r = lastReq(u.id, 'consultant'), paid = paidOf(u.id, 'consultant');
      const kr = db.prepare("SELECT * FROM requests WHERE user_id=? AND product='consultant' AND status='done' AND widget_key IS NOT NULL ORDER BY id DESC LIMIT 1").get(u.id);
      const key = kr && kr.widget_key, shop = key ? shops[key] || {} : null;
      const c = { r, key, shop, abcp: !!(key && secrets[key]), feed: !!(key && feeds[String(key).slice(0, 12)]), platform: shop && shop.platform };
      const pg = deps.hooks && deps.hooks.payg ? deps.hooks.payg.account(u.id) : null;   // PAYG 30.11.2026: client on the pay-as-you-go tariff (balance topped up at least once)
      if (pg && pg.active) Object.assign(c, { st: 'active', tariff: 'payg', payg: pg });
      else if (paid) Object.assign(c, { st: 'active', tariff: paid.tariff });
      else if (key && kr.tariff === 'trial') { const m = /до (\d{2})\.(\d{2})\.(\d{4})/.exec(kr.admin_note || '');   // trial granted manually: take the end date from the request reply
        const until = shop.trialUntil || (m ? new Date(`${m[3]}-${m[2]}-${m[1]}T20:59:59Z`).toISOString() : new Date(sqlDate(kr.updated_at).getTime() + (sqlDate(kr.updated_at).getTime() < CONS_TRIAL_14_FROM || (u.outreach30 && !/^14 /.test(u.outreach30)) ? CONS_TRIAL_LEGACY_DAYS : sqlDate(kr.updated_at).getTime() < TRIAL3_FROM ? PRE3_DAYS : CONS_TRIAL_DAYS) * 864e5).toISOString()); Object.assign(c, { st: 'trial', until, left: daysLeft(until), tariff: 'trial' }); }
      else if (key) Object.assign(c, { st: 'active', tariff: kr.tariff });
      else if (r && (r.status === 'new' || r.status === 'work')) c.st = 'pending';
      else if (r && r.status === 'rejected') c.st = 'rejected';
      else c.st = 'none';
      // 21.10.2026: trial ended (separate check, not inside the else-if chain)
      if (c.st === 'trial' && (c.left <= 0 || (shop && shop.enabled === false && shop.trialExpired))) { if (exempt(u)) c.st = 'active'; else c.st = 'expired'; }
      S.consultant = c;
    }
    // ALPARTA Data: demo opens immediately (first entry to the database), paid tariff by request
    {
      const r = lastReq(u.id, 'data'), paid = paidOf(u.id, 'data'), open = firstEvent(u.id, 'data_open');
      const unlimited = isAdmin(u) || Number(u.pos_limit) >= 1e9, kt = kdTariff(u.email), kdPaid = kt && !FREE_TARIFFS.includes(kt);
      const d = { r, open: !!open || unlimited };
      if (paid || unlimited || kdPaid) Object.assign(d, { st: 'active', tariff: paid ? paid.tariff : kdPaid ? kt : 'enterprise' });
      else if (open || u.data_until || (r && (r.status === 'done' || r.status === 'auto'))) { const from = open ? sqlDate(open.at) : r ? sqlDate(r.updated_at) : new Date(); const until = u.data_until || new Date(from.getTime() + demoDays(u, from) * 864e5).toISOString(); Object.assign(d, { st: 'trial', until, left: daysLeft(until), tariff: 'free' });
        if (d.left <= 0) { if (exempt(u)) d.st = 'active'; else d.st = 'expired'; } }
      else if (r && (r.status === 'new' || r.status === 'work')) d.st = 'pending';
      else d.st = 'none';
      if (r && (r.status === 'new' || r.status === 'work') && r.tariff && !FREE_TARIFFS.includes(r.tariff)) d.upgrade = r;
      S.data = d;
    }
    // storefront: by request only
    {
      const r = lastReq(u.id, 'store');
      S.store = { r, st: !r ? 'none' : r.status === 'done' ? 'active' : r.status === 'rejected' ? 'rejected' : 'pending', tariff: r && r.tariff };
    }
    // price check: always available, limited number of items
    {
      const unlimited = isAdmin(u) || Number(u.pos_limit) >= 1e9, lim = u.pos_limit ?? 1000, used = u.pos_used || 0;
      S.procenka = { st: 'active', unlimited, lim, used, left: Math.max(0, lim - used), jobs: db.prepare('SELECT count(*) n FROM procenka_jobs WHERE user_id=?').get(u.id).n };
    }
    S.autopilot = { r: lastReq(u.id, 'autopilot') }; S.autopilot.st = !S.autopilot.r ? 'none' : S.autopilot.r.status === 'done' ? 'active' : 'pending';
    S.paidAny = !!db.prepare("SELECT 1 FROM requests WHERE user_id=? AND (paid_at IS NOT NULL OR (kind='invoice' AND status='done') OR (kind='connect' AND status='done' AND tariff IS NOT NULL AND tariff NOT IN ('free','trial'))) LIMIT 1").get(u.id);
    S.invoiceOpen = db.prepare("SELECT * FROM requests WHERE user_id=? AND kind='invoice' AND status IN ('new','work') ORDER BY id DESC LIMIT 1").get(u.id);
    return S;
  }

  // ---------- shared pieces ----------
  const chip = (cls, text) => `<span class="lk-chip ${cls}">${text}</span>`;
  const meter = (pct, cls = '') => `<div class="lk-meter ${cls}"><i style="width:${Math.max(2, Math.min(100, Math.round(pct)))}%"></i></div>`;
  const trialLine = (until, total) => { const l = daysLeft(until); return `<div class=lk-tl><span>Пробный до <b>${d10(until)}</b></span><span class=${l <= 5 ? 'lk-warn' : ''}>${l > 0 ? 'осталось дней: ' + l : 'пробный закончился'}</span></div>${meter(Math.min(100, Math.max(0, l) / Math.max(total, l) * 100), l <= 5 ? 'warn' : '')}`; };
  const supportCard = (compact) => `<div class="card lk-support${compact ? ' compact' : ''}"><div class=lk-sup-ic>✈️</div><div style=flex:1;min-width:200px><b>Нужна помощь? Напишите нам в Telegram</b><p class=muted style=margin:2px 0 0>Поможем с подключением, тарифом и установкой кода. Отвечаем в рабочее время.</p></div><div class=lk-sup-act><a class="btn" style=background:#229ED9 href=${SUPPORT_URL} target=_blank rel=noopener>Написать @${SUPPORT_TG}</a><a class="btn ghost" href=/lk/help>Вопрос из кабинета</a></div></div>`;
  function planCards(p, { href, current, cta } = {}) {
    let P = PLANS[p]; if (!P) return '';
    if (p === 'consultant') P = Object.assign({}, P, { items: require('./payg_cfg').rowItems(P.items) });   // PAYG-ROW 01.12.2026
    return `${p === 'consultant' ? require('./payg_cfg').ROWCSS : ''}<div class=lk-plans>${P.items.map(t => `<div class="lk-plan${t.hot ? ' hot' : ''}${t.payg ? ' pgrow' : ''}${t.id === current ? ' cur' : ''}">${t.payg ? '<span class=lk-hot>Новый тариф</span>' : t.hot ? '<span class=lk-hot>Чаще выбирают</span>' : ''}<div class=lk-plan-n>${esc(t.name)}</div><div class=lk-plan-p>${t.price === 0 ? 'Бесплатно' : t.price ? rub(t.price) : esc(t.priceText || '')} <small>${esc(t.per || '')}</small></div><div class="muted lk-plan-s">${esc(t.sub || '')}</div><ul>${(t.feats || []).map(f => `<li>${esc(f)}</li>`).join('')}</ul>${t.id === current ? '<span class="btn ghost sm lk-plan-b" aria-disabled=true>Ваш тариф</span>' : `<a class="btn ${t.hot ? 'grad' : 'ghost'} sm lk-plan-b" href="${href(t)}">${cta ? cta(t) : 'Выбрать'}</a>`}</div>`).join('')}</div>
      ${P.note ? `<p class=lk-note>${esc(P.note)}</p>` : ''}${p === 'consultant' ? require('./payg_cfg').rowNote().replace('class=note','class=lk-note') : ''}<p class=lk-note>🎁 ${esc(DISCOUNTS)}</p>`;
  }
  const pageHead = (title, sub, right) => `<div class=lk-ph><div><h2>${title}</h2>${sub ? `<p class=muted>${sub}</p>` : ''}</div>${right ? `<div class=lk-ph-r>${right}</div>` : ''}</div>`;
  const endBox = (t, d, a) => `<div class=lk-endbox role=status><div class=lk-endbox-ic>⏳</div><div class=lk-endbox-t><b>${t}</b><p>${d}</p><div class=lk-endbox-a>${a.map(([h, x], i) => `<a class="btn ${i ? 'ghost' : 'grad'} sm" href="${h}">${x}</a>`).join('')}<a class="btn ghost sm" href=${SUPPORT_URL} target=_blank rel=noopener>Написать @${SUPPORT_TG}</a></div></div></div>`;
  const flash = (text, cls = 'ok') => `<div class="lk-flash ${cls}">${cls === 'ok' ? '✓' : 'ℹ️'} ${text}</div>`;

  // ---------- next step and checklist ----------
  function nextStep(u, S) {
    const c = S.consultant, d = S.data;
    const over = [c.st === 'expired' && !S.paidAny ? 'consultant' : null, d.st === 'expired' && !S.paidAny ? 'data' : null].filter(Boolean)[0];
    if (over) return { t: `Пробный период «${pname(over)}» закончился`, d: (over === 'consultant' ? 'Окно консультанта на вашем сайте больше не отвечает покупателям. ' : 'Доступ к демо базы закрыт. ') + 'Выберите тариф и запросите счёт — включим в день оплаты, все настройки сохранены. Первым 30 магазинам скидка 30% на год.', a: [['/lk/billing?p=' + over, 'Выбрать тариф и оплатить'], ...(over === 'consultant' ? [['/lk/payg', 'Платить по факту (4 ₽ за диалог)']] : []), ['/lk/' + over + '#plans', 'Сравнить тарифы']] };
    const ending = [c.st === 'trial' && !S.paidAny && c.left <= 7 ? ['consultant', c] : null, d.st === 'trial' && !S.paidAny && d.left <= 5 ? ['data', d] : null].filter(Boolean)[0];
    if (ending) { const [p, x] = ending; return { t: x.left > 0 ? `Пробный период «${pname(p)}» скоро закончится` : `Пробный период «${pname(p)}» закончился`, d: (x.left > 0 ? 'Осталось дней: ' + x.left + '. ' : '') + 'Выберите тариф и запросите счёт — подключение продолжит работать без перерыва. Первым 30 магазинам скидка 30% на год.', a: [['/lk/billing?p=' + p, 'Выбрать тариф и оплатить'], ['/lk/' + p + '#plans', 'Сравнить тарифы']] }; }
    if (!S.procenka.jobs && c.st === 'none' && !d.open) return { t: 'Начните с бесплатной проценки', d: 'Вставьте несколько номеров деталей или загрузите прайс: покажем цену рынка, аналоги и где вы дороже конкурентов. До 1&nbsp;000 позиций бесплатно.', a: [['/lk/procenka', 'Сделать проценку'], ['/lk/consultant', 'Или включить консультанта']] };
    if (c.st === 'trial' && !c.abcp && c.platform === 'ABCP') return { t: 'Подключите цены и наличие из ABCP', d: 'Сейчас консультант подбирает детали, но цену и наличие отправляет уточнять у менеджера. С API ABCP он сразу показывает ваши цены и кладёт товар в корзину — это 3 минуты.', a: [['/lk/consultant#abcp', 'Подключить ABCP'], [SUPPORT_URL, 'Помочь с настройкой']] };
    if (c.st === 'none') return { t: 'Включите ИИ-консультанта на сайт — 3 дня бесплатно', d: 'Окно на сайте подбирает запчасти по машине и VIN и отвечает покупателям круглосуточно. Код для сайта получите сразу, без звонков.', a: [['/lk/consultant', 'Включить консультанта'], ['/lk/consultant#demo', 'Сначала посмотреть демо']] };
    if (!d.open && d.st === 'none') return { t: 'Откройте базу ALPARTA Data', d: (demoDays(u) === 3 ? 'Демо-доступ открывается сразу: поиск по артикулу, кроссы, применяемость, подбор по VIN. 1&nbsp;000 запросов на 3 дня.' : 'Демо-доступ открывается сразу: поиск по артикулу, кроссы, применяемость, подбор по VIN. 1&nbsp;000 запросов на ' + demoDays(u) + ' дней.'), a: [['/lk/data/open?to=/lk', 'Открыть базу'], ['/lk/data', 'Что внутри']] };
    if (!(u.company && u.phone)) return { t: 'Заполните компанию и телефон', d: 'Чтобы выставить счёт и связаться с вами по подключению.', a: [['/lk/profile', 'Заполнить профиль']] };
    if (!S.paidAny && (c.st === 'trial' || d.st === 'trial')) return { t: 'Понравилось? Выберите тариф', d: 'Пробный период ещё идёт. Выберите тариф заранее — счёт придёт на почту, после оплаты всё продолжит работать без перерыва.', a: [['/lk/billing', 'Выбрать тариф'], ['/lk/help', 'Задать вопрос']] };
    return { t: 'Всё подключено', d: 'Следите за новостями сервиса в Telegram-канале и пишите нам, если нужно что-то ещё.', a: [['https://t.me/alpartanews', 'Новости @alpartanews'], ['/lk/help', 'Помощь']] };
  }
  function checklist(u, S) {
    const c = S.consultant;
    return [
      { ok: true, t: 'Создайте кабинет', d: 'готово — добро пожаловать', h: '/lk/profile' },
      { ok: S.procenka.jobs > 0, t: 'Сделайте первую проценку', d: 'список номеров или прайс — цена рынка и аналоги', h: '/lk/procenka' },
      { ok: S.data.open || S.data.st === 'active' || S.data.st === 'expired', t: 'Откройте базу ALPARTA Data', d: 'демо открывается сразу, без заявки', h: '/lk/data/open?to=/lk' },
      { ok: c.st === 'trial' || c.st === 'active' || c.st === 'expired', t: 'Включите пробный консультант', d: 'код для сайта — сразу после нажатия', h: '/lk/consultant' },
      { ok: null, id: 'installed', t: 'Поставьте код консультанта на сайт', d: 'отметится сам, когда окно увидит первый посетитель', h: '/lk/consultant#code', need: !!c.key },
      { ok: !!(u.company && u.phone && u.inn), t: 'Укажите компанию, ИНН и телефон', d: 'нужны для счёта', h: '/lk/profile' },
      { ok: S.paidAny, t: 'Выберите тариф и оплатите по счёту', d: 'после пробного периода', h: '/lk/billing' },
    ];
  }
  // feed: replies to requests, trial periods, limit
  function feed(u, S) {
    const items = [];
    const rows = db.prepare("SELECT * FROM requests WHERE user_id=? AND (admin_note IS NOT NULL OR status<>'new') ORDER BY updated_at DESC LIMIT 6").all(u.id);
    for (const r of rows) items.push({ at: r.updated_at, ic: r.status === 'done' ? '✅' : r.status === 'rejected' ? '⛔' : '🛠️', t: `${r.kind === 'invoice' ? 'Счёт' : 'Заявка'} №${r.id}: ${esc(pname(r.product))}`, d: (r.admin_note ? esc(r.admin_note).slice(0, 180) : ''), badge: stBadge(r.status), h: r.kind === 'invoice' ? '/lk/billing' : '/lk/requests', fresh: r.admin_note && (!u.seen_at || r.updated_at > u.seen_at) });
    if (S.data.st === 'expired') items.unshift({ ic: '⛔', t: `Демо базы ALPARTA Data закончилось ${d10(S.data.until)}`, d: 'Выберите тариф, чтобы снова открыть базу', h: '/lk/data#plans' });
    if (S.consultant.st === 'expired') items.unshift({ ic: '⛔', t: `Пробный период консультанта закончился ${d10(S.consultant.until)}`, d: 'Окно на сайте не отвечает покупателям. Выберите тариф, чтобы включить', h: '/lk/billing?p=consultant' });
    if (S.consultant.st === 'trial') items.unshift({ ic: '⏳', t: `Пробный период консультанта до ${d10(S.consultant.until)}`, d: S.consultant.left > 0 ? 'Осталось дней: ' + S.consultant.left : 'Пробный период закончился', h: '/lk/consultant' });
    if (!S.procenka.unlimited && S.procenka.left < S.procenka.lim * 0.1) items.unshift({ ic: '⚠️', t: 'Лимит проценки почти исчерпан', d: `Осталось позиций: ${n0(S.procenka.left)}`, h: '/lk/data#plans' });
    return items;
  }

  // demo request for bookkeeping (21.10.2026): access opens immediately, the request gets the status "Demo opened automatically"
  function autoDemoRequest(u, why) {
    if (isAdmin(u) || Number(u.pos_limit) >= 1e9) return null;
    if (db.prepare("SELECT 1 FROM requests WHERE user_id=? AND product='data' AND kind='connect' LIMIT 1").get(u.id)) return null;
    const until = new Date(Date.now() + demoDays(u) * 864e5);
    const info = db.prepare("INSERT INTO requests (user_id, product, tariff, kind, comment, status, admin_note) VALUES (?, 'data', 'free', 'connect', ?, 'auto', ?)")
      .run(u.id, 'Демо открыто автоматически ' + why, `Демо-доступ к базе открыт автоматически: 1 000 запросов на ${demoDays(u)} дней (до ${d10(until)}).`);
    deps.tgNotify && deps.tgNotify(`Заявка №${info.lastInsertRowid}: ALPARTA Data, демо — открыто автоматически ${why}\nКлиент: ${u.email}${u.company ? ', ' + u.company : ''}\n${BASE_URL}/admin/r/${info.lastInsertRowid}`).catch(() => {});
    return info.lastInsertRowid;
  }

  // ---------- pages ----------
  function mount(app) {
    // first entry to the ALPARTA Data database is the demo (the full cabinet is a closed module, see closed/README.md)
    app.get('/lk/data/open', requireUser, (req, res, next) => {
      const u = req.user;
      if (!exempt(u)) { const S = state(u); if (S.data.st === 'expired') return res.redirect('/lk/data?expired=1'); }
      if (!req.realAdmin && !firstEvent(u.id, 'data_open')) { event(u.id, 'data_open', req.query.to); autoDemoRequest(u, 'при первом входе в базу'); }
      next();
    });
  }

  function routes(app) {
    app.get('/lk/autopilot', requireUser, (req, res) => res.redirect('/autopilot'));

    // ===== OVERVIEW =====
    app.get('/lk', requireUser, (req, res) => {
      const u = req.user, S = state(u), ns = nextStep(u, S), steps = checklist(u, S);
      const known = steps.filter(s => s.ok !== null), nDone = known.filter(s => s.ok).length;
      const jobs = db.prepare('SELECT id, n, created_at, title FROM procenka_jobs WHERE user_id=? ORDER BY created_at DESC LIMIT 5').all(u.id);
      const hi = u.name || u.company || '';
      const P = id => PRODUCTS.find(p => p.id === id);
      const prodCard = (id, body, cta) => { const p = P(id); return `<div class=lk-prod><div class=lk-prod-h><div class=lk-ic>${p.icon}</div><div style=min-width:0><b>${esc(p.name)}</b>${body.chip}</div></div>${body.html || `<p class=muted>${esc(p.short)}</p>`}<div class=lk-prod-f>${cta}</div></div>`; };
      const c = S.consultant, d = S.data, pr = S.procenka, st = S.store;
      const cards = [
        prodCard('consultant', c.st === 'trial' ? { chip: chip('trial', 'Пробный период'), html: trialLine(c.until, CONS_TRIAL_DAYS) + `<div class=lk-mini id=lk-usage data-key="${esc(String(c.key || '').slice(0, 12))}"><span class=lk-skel style=width:70%></span><span class=lk-skel style=width:45%></span></div>` }
          : c.st === 'active' ? { chip: chip('on', 'Подключено' + (c.tariff ? ' · ' + esc(tname('consultant', c.tariff)) : '')), html: `<div class=lk-mini id=lk-usage data-key="${esc(String(c.key || '').slice(0, 12))}"><span class=lk-skel style=width:70%></span><span class=lk-skel style=width:45%></span></div>` }
          : c.st === 'pending' ? { chip: chip('wait', 'Заявка в работе') } : c.st === 'expired' ? { chip: chip('end', 'Пробный закончился'), html: `<p class=lk-end>Пробный период закончился ${d10(c.until)}. Окно на сайте не отвечает покупателям, настройки сохранены.</p>` } : { chip: chip('off', '3 дня бесплатно') },
          c.st === 'expired' ? `<a class="btn grad sm" href=/lk/billing?p=consultant>Выбрать тариф</a><a class="btn ghost sm" href=/lk/consultant>Настройки</a>` : c.key ? `<a class="btn sm" href=/lk/consultant>Настроить</a><a class="btn ghost sm" href=/lk/analytics>Статистика</a>` : `<a class="btn grad sm" href=/lk/consultant>Включить бесплатно</a><a class="btn ghost sm" href=/lk/consultant#demo>Демо</a>`),
        prodCard('data', d.st === 'active' ? { chip: chip('on', 'Подключено · ' + esc(tname('data', d.tariff))) } : d.st === 'expired' ? { chip: chip('end', 'Демо закончилось'), html: `<p class=lk-end>Демо-доступ закончился ${d10(d.until)}. Выберите тариф, чтобы снова открыть базу.</p>` } : d.st === 'trial' ? { chip: chip('trial', 'Демо-доступ'), html: trialLine(d.until, demoDays(u)) } : d.st === 'pending' ? { chip: chip('wait', 'Заявка в работе') } : { chip: chip('off', 'Демо сразу') },
          d.st === 'expired' ? `<a class="btn grad sm" href=/lk/data#plans>Выбрать тариф</a><a class="btn ghost sm" href=/lk/billing?p=data>Запросить счёт</a>` : d.open || d.st === 'active' ? `<a class="btn sm" href="/lk/data/open?to=/lk/catalog">Открыть базу</a><a class="btn ghost sm" href=/lk/data>Тарифы</a>` : `<a class="btn grad sm" href="/lk/data/open?to=/lk">Открыть демо</a><a class="btn ghost sm" href=/lk/data>Что внутри</a>`),
        prodCard('procenka', { chip: chip('on', 'Доступно'), html: pr.unlimited ? `<p class=muted>Проценок: <b>${n0(pr.jobs)}</b> · без лимита позиций</p>` : `<div class=lk-tl><span>Позиций использовано: <b>${n0(pr.used)}</b> из ${n0(pr.lim)}</span><span>${n0(pr.left)}</span></div>${meter(pr.used / Math.max(1, pr.lim) * 100, pr.left < pr.lim * 0.1 ? 'warn' : '')}<p class=muted style=margin-top:8px>Проценок: <b>${n0(pr.jobs)}</b></p>` },
          `<a class="btn ${pr.jobs ? '' : 'grad '}sm" href=/lk/procenka>${pr.jobs ? 'Новая проценка' : 'Сделать проценку'}</a><a class="btn ghost sm" href=/lk/prices>Мониторинг цен</a>`),
        prodCard('store', st.st === 'active' ? { chip: chip('on', 'Подключено') } : st.st === 'pending' ? { chip: chip('wait', 'Заявка в работе') } : { chip: chip('off', 'По заявке') },
          `<a class="btn ${st.st === 'none' ? '' : 'ghost '}sm" href=/lk/store>${st.st === 'none' ? 'Оставить заявку' : 'Открыть'}</a><a class="btn ghost sm" href=https://${process.env.WIDGET_HOST || 'alparta.ru'} target=_blank rel=noopener>Пример</a>`),
        prodCard('autopilot', S.autopilot.st === 'none' ? { chip: chip('new', 'Новое') } : { chip: chip(S.autopilot.st === 'active' ? 'on' : 'wait', S.autopilot.st === 'active' ? 'Подключено' : 'Заявка в работе') },
          `<a class="btn ghost sm" href=/autopilot>Подробнее</a>`),
      ].join('');
      const fd = feed(u, S);
      const hk0 = deps.hooks || {};   // PAYG 30.11.2026
      const body = (hk0.payg ? hk0.payg.banner(u) : '') + (req.query.welcome ? flash('Почта подтверждена, кабинет готов. Ниже — с чего начать.') : '') + `
      <div class=lk-hello><div><h2>${hi ? 'Здравствуйте, ' + esc(hi) + '!' : 'Здравствуйте!'}</h2><p class=muted>Все сервисы ALPARTA в одном кабинете: что подключено, сколько осталось и что сделать дальше.</p></div></div>
      <div class=lk-next><div class=lk-next-k>Что сделать дальше</div><h3>${ns.t}</h3><p>${ns.d}</p><div class="lk-next-a big">${(() => { const base = h => String(h).split('#')[0].split('?')[0], seen = new Set(), out = [];   /* 27.10.2026: до 3 крупных шагов */
        [ns.a[0], c.st === 'none' ? ['/lk/consultant#start', 'Подключить консультант'] : null, !d.open && d.st === 'none' ? ['/lk/data/open?to=/lk', 'Открыть базу (демо)'] : null, ns.a[1], ['/lk/billing', 'Как оплатить']].forEach(a => { if (a && !seen.has(base(a[0])) && out.length < 3) { seen.add(base(a[0])); out.push(a); } });
        return out.map(([h, t], i) => `<a class="btn lk-big ${i ? 'lk-btn-line' : 'lk-btn-white'}" href="${h}"${/^https?:/.test(h) ? ' target=_blank rel=noopener' : ''}><span class=lk-bn>${i + 1}</span><span>${t}</span></a>`).join(''); })()}</div></div>
      ${nDone < known.length || steps.some(s => s.ok === null && s.need) ? `<details class="card lk-onb" ${nDone < 4 ? 'open' : ''}><summary><div><h3>Подключение за 7 шагов</h3><span class=muted>Готово <b id=lk-onb-n>${nDone}</b> из ${steps.length}</span></div><div class=lk-ring style="--p:${Math.round(nDone / steps.length * 100)}"><span>${Math.round(nDone / steps.length * 100)}%</span></div></summary>
        <ol class=lk-steps>${steps.map((s, i) => `<li class="${s.ok ? 'done' : ''}"${s.id ? ` id=lk-st-${s.id} data-need=${s.need ? 1 : 0}` : ''}><a href="${s.h}"><span class=lk-dot>${s.ok ? '✓' : i + 1}</span><span class=lk-st-t><b>${s.t}</b><span class=muted>${s.d}</span></span><span class=lk-go>${s.ok ? 'Готово' : 'Перейти →'}</span></a></li>`).join('')}</ol><p class=muted style="margin:12px 0 0">Не знаете, с чего начать? <a href="/video?utm_source=lk&utm_medium=onboarding" target=_blank>Посмотрите ролик на 2,5 минуты</a>.</p></details>` : ''}
      <div class=lk-sec-h><h3>Ваши сервисы</h3><a href=/lk/billing class=muted>Тарифы и оплата →</a></div>
      <div class=lk-prods>${cards}</div>
      <div class=lk-two>
        <div class=card><div class=lk-sec-h style=margin:0><h3>Уведомления</h3><a href=/lk/notifications class=muted>Настроить</a></div>${fd.length ? `<ul class=lk-feed>${fd.map(x => `<li${x.fresh ? ' class=fresh' : ''}><a href="${x.h}"><span class=lk-feed-ic>${x.ic}</span><span class=lk-feed-t><b>${x.t}</b>${x.badge || ''}${x.d ? `<span class=muted>${x.d}</span>` : ''}</span>${x.at ? `<span class="muted lk-feed-d">${fmtDate(x.at).slice(0, 10)}</span>` : ''}</a></li>`).join('')}</ul>` : `<div class=lk-empty><div>🔔</div><p>Здесь появятся ответы по заявкам, счета и напоминания о пробном периоде.</p></div>`}</div>
        <div class=card><div class=lk-sec-h style=margin:0><h3>Последние проценки</h3><a href=/lk/procenka class=muted>Новая →</a></div>${jobs.length ? `<ul class=lk-feed>${jobs.map(j => `<li><a href=/lk/procenka/r/${j.id}><span class=lk-feed-ic>📊</span><span class=lk-feed-t><b>${j.title ? esc(j.title) : 'Проценка'} · позиций: ${n0(j.n)}</b><span class=muted>${fmtDate(j.created_at)}</span></span><span class="muted lk-feed-d">Открыть →</span></a></li>`).join('')}</ul>` : `<div class=lk-empty><div>📊</div><p>Проценок пока нет. Вставьте пару номеров — например, <b>MANN W712/75</b> или <b>TRW GDB3480</b>.</p><a class="btn sm" href=/lk/procenka>Сделать первую</a></div>`}</div>
      </div>
      ${supportCard(true)}
      <script>(function(){var b=document.getElementById('lk-usage');var st=document.getElementById('lk-st-installed');if(!b&&!st)return;
      fetch('/lk/api/usage',{credentials:'same-origin'}).then(function(r){return r.json()}).then(function(d){
        if(b){b.innerHTML=d.ok?'<div class=lk-kv><span>Посетителей с окном за 30 дней</span><b>'+d.views+'</b></div><div class=lk-kv><span>Вопросов покупателей</span><b>'+d.asks+'</b></div>':'<p class=muted>Статистика появится, когда окно увидят посетители сайта.</p>';}
        if(st&&st.getAttribute('data-need')==='1'&&d.ok&&d.views>0){st.className='done';st.querySelector('.lk-dot').textContent='✓';st.querySelector('.lk-go').textContent='Готово';var n=document.getElementById('lk-onb-n');if(n)n.textContent=+n.textContent+1;}
      }).catch(function(){if(b)b.innerHTML='<p class=muted>Статистика временно недоступна.</p>';});})();</script>`;
      res.send(layout('Обзор', body, u, '/lk'));
    });
    // consultant usage for the overview (loaded after the page, with a skeleton)
    app.get('/lk/api/usage', requireUser, async (req, res) => {
      const S = state(req.user), key = S.consultant.key; if (!key) return res.json({ ok: false });
      try {
        let tok = ''; try { tok = fs.readFileSync(process.env.CONSULTANT_INTERNAL_TOKEN_FILE || '', 'utf8').trim(); } catch {}
        const r = await fetch(`${KS}/stats?shop=${encodeURIComponent(String(key).slice(0, 12))}&days=30`, { headers: { 'x-internal-token': tok }, signal: AbortSignal.timeout(8000) });
        const st = await r.json(), e = st.events || {}, site = st.site || {};
        res.json({ ok: true, views: Math.max(site.visitors || 0, (e.view || {}).v || 0), asks: (e.ask || {}).n || 0 });
      } catch { res.json({ ok: false }); }
    });

    // ===== ALPARTA DATA =====
    app.get('/lk/data', requireUser, (req, res) => {
      const u = req.user, S = state(u), d = S.data, r = d.r;
      const cur = d.st === 'active' ? d.tariff : d.st === 'trial' || d.st === 'expired' ? 'free' : null, want = PLANS.data.items.find(t => t.id === req.query.t) ? req.query.t : (d.upgrade ? d.upgrade.tariff : 'start');
      const status = d.st === 'active' ? chip('on', 'Подключено · ' + esc(tname('data', d.tariff))) : d.st === 'expired' ? chip('end', 'Демо закончилось') : d.st === 'trial' ? chip('trial', 'Демо-доступ') : d.st === 'pending' ? chip('wait', 'Заявка в работе') : chip('off', 'Не подключено');
      const tools = [['/lk/data/open?to=/lk/procenka', '🔎', 'Проценка списком', 'номера → цена рынка и аналоги'], ['/lk/data/open?to=/lk/reprice', '⚖️', 'Проценка прайса', 'ваш прайс против рынка'], ['/lk/data/open?to=/lk/catalog', '📚', 'Каталог и поиск', 'артикулы, кроссы, OEM'], ['/lk/data/open?to=/lk/vin', '🚗', 'Подбор по VIN', 'детали под машину'], ['/lk/data/open?to=/lk/exports', '📥', 'Выгрузки', 'Excel, 1С, API'], ['/lk/data/open?to=/lk/monitor', '📡', 'Мониторинг цен', 'изменения у конкурентов']];
      res.send(layout('ALPARTA Data', (req.query.welcome ? flash('Почта подтверждена. Демо-доступ к базе открывается одной кнопкой ниже.') : '') + (d.st === 'expired' ? endBox('Пробный период закончился — выберите тариф', `Демо-доступ к базе ALPARTA Data закончился ${d10(d.until)}. Чтобы снова искать по артикулам, делать проценку и выгрузки, выберите тариф и запросите счёт — откроем доступ в день оплаты. Нужно ещё несколько дней на пробу — напишите нам.`, [['#plans', 'Выбрать тариф'], ['/lk/billing?p=data', 'Запросить счёт']]) : '') + `
      <div class=lk-hero2><div class=lk-hero2-t><div class=lk-ph-chip>${status}</div><h2>База автозапчастей ALPARTA Data</h2><p>Артикулы, кроссы, OEM-номера, применяемость, фото и цены поставщиков — в кабинете и по API.</p>
      ${d.st === 'trial' ? `<div class=lk-hero2-tl>${trialLine(d.until, demoDays(u))}</div>` : ''}
      <div class=lk-next-a>${d.st === 'expired' ? `<a class="btn lk-btn-white" href="#plans">Выбрать тариф →</a>` : d.open || d.st === 'active' ? `<a class="btn lk-btn-white" href="/lk/data/open?to=/lk">Открыть кабинет базы →</a>` : `<a class="btn lk-btn-white" href="/lk/data/open?to=/lk">Открыть демо бесплатно →</a>`}<a class="btn lk-btn-line" href=#plans>Тарифы</a></div>
      ${d.open || d.st === 'active' ? '' : (demoDays(u) === 3 ? '<p class=lk-hero2-s>Без заявки и звонков: 1&nbsp;000 запросов на 3 дня, вход под этой же почтой.</p>' : '<p class=lk-hero2-s>Без заявки и звонков: 1&nbsp;000 запросов на ' + demoDays(u) + ' дней, вход под этой же почтой.</p>')}</div></div>
      ${r && r.admin_note ? `<div class=card><h3>Ответ по заявке №${r.id} ${stBadge(r.status)}</h3><div class=hint>${esc(r.admin_note)}</div></div>` : ''}
      <div class=lk-sec-h><h3>Что можно делать в базе</h3></div>
      <div class=lk-tools>${tools.map(([h, i, t, s]) => `<a class=lk-tool href="${h}"><span class=lk-ic>${i}</span><span><b>${t}</b><span class=muted>${s}</span></span></a>`).join('')}</div>
      <div class=lk-sec-h id=plans><h3>Тарифы</h3><span class=muted>${cur ? 'Сейчас: ' + esc(tname('data', cur)) : ''}</span></div>
      ${planCards('data', { current: cur, href: t => t.id === 'free' ? '/lk/data/open?to=/lk' : '/lk/data?t=' + t.id + '#req', cta: t => t.id === 'free' ? 'Открыть демо' : 'Выбрать' })}
      <div class=card id=req><h3>${d.upgrade ? `Заявка №${d.upgrade.id} на тариф «${esc(tname('data', d.upgrade.tariff))}» в работе` : 'Перейти на платный тариф'}</h3><p class=muted>${d.upgrade ? 'Можно дополнить или изменить: отправьте новую заявку.' : 'Отправьте заявку — пришлём счёт на почту. После оплаты лимит тарифа включится в этот же день.'}</p>
      <form method=post action=/lk/request><input type=hidden name=product value=data><div class=row><div><label>Тариф</label><select name=tariff>${PLANS.data.items.filter(t => t.id !== 'free').map(t => `<option value=${t.id}${t.id === want ? ' selected' : ''}>${esc(t.name)} — ${esc(priceText(t))}</option>`).join('')}</select></div></div>
      <label>Комментарий</label><textarea name=comment rows=2 placeholder="Для чего нужна база: свой сайт, 1С, маркетплейсы, сколько позиций в прайсе"></textarea>
      <div class=lk-form-f><button class="btn grad">Отправить заявку</button><span class=muted>Уже есть аккаунт в базе ALPARTA Data? <a href=https://alparta.ru/kd/login target=_blank rel=noopener>Войти туда</a> — свяжем его с этим кабинетом.</span></div></form></div>
      ${supportCard(true)}`, u, '/lk/data'));
    });

    // ===== STOREFRONT =====
    app.get('/lk/store', requireUser, (req, res) => {
      const u = req.user, S = state(u), s = S.store, want = PLANS.store.items.find(t => t.id === req.query.t) ? req.query.t : (s.tariff || 'launch');
      res.send(layout('Витрина ABCP', `
      <div class=lk-hero2><div class=lk-hero2-t><div class=lk-ph-chip>${s.st === 'active' ? chip('on', 'Подключено') : s.st === 'pending' ? chip('wait', 'Заявка в работе') : chip('off', 'По заявке')}</div><h2>Витрина для магазина на ABCP</h2><p>Быстрый современный сайт поверх вашего ABCP: поиск с аналогами, карточки с фото и применяемостью, корзина, обмен с 1С, консультант внутри.</p>
      <div class=lk-next-a><a class="btn lk-btn-white" href=#req>${s.st === 'none' ? 'Оставить заявку →' : 'Дополнить заявку →'}</a><a class="btn lk-btn-line" href=https://${process.env.WIDGET_HOST || 'alparta.ru'} target=_blank rel=noopener>Посмотреть пример</a></div></div></div>
      ${s.r && s.r.admin_note ? `<div class=card><h3>Ответ по заявке №${s.r.id} ${stBadge(s.r.status)}</h3><div class=hint>${esc(s.r.admin_note)}</div></div>` : ''}
      <div class=lk-sec-h><h3>Как проходит запуск</h3></div>
      <div class=lk-flow>${[['Заявка', 'адрес сайта и пожелания'], ['Звонок 15 минут', 'склады, поставщики, 1С'], ['Расчёт и счёт', 'точная стоимость'], ['Запуск', 'от 5 рабочих дней']].map(([t, d], i) => `<div><span>${i + 1}</span><b>${t}</b><small class=muted>${d}</small></div>`).join('')}</div>
      <div class=lk-sec-h id=plans><h3>Тарифы</h3></div>
      ${planCards('store', { current: s.st === 'active' ? s.tariff : null, href: t => '/lk/store?t=' + t.id + '#req' })}
      <div class=card id=req><h3>${s.r ? 'Дополнить заявку' : 'Заявка на витрину'}</h3><form method=post action=/lk/request><input type=hidden name=product value=store>
      <div class=row><div><label>Ваш сайт на ABCP</label><input name=site required placeholder="https://ваш-магазин.ru" value="${esc(u.site || '')}"></div><div><label>Тариф</label><select name=tariff>${PLANS.store.items.map(t => `<option value=${t.id}${t.id === want ? ' selected' : ''}>${esc(t.name)} — ${esc(priceText(t))}</option>`).join('')}</select></div></div>
      <label>Что важно</label><textarea name=comment rows=3 placeholder="Сколько складов и поставщиков, нужен ли обмен с 1С, пожелания по дизайну"></textarea>
      <div class=lk-form-f><button class="btn grad">Отправить заявку</button><span class=muted>Ответим в течение рабочего дня.</span></div></form></div>
      ${supportCard(true)}`, u, '/lk/store'));
    });

    // ===== CONSULTANT: connection steps on top of selfwidget.js =====
    app.get('/lk/consultant', requireUser, (req, res) => {
      const u = req.user, SW = getSW();
      if (!u.tried_consultant && !req.realAdmin) db.prepare('UPDATE users SET tried_consultant=1 WHERE id=?').run(u.id);
      const S = state(u), c = S.consultant, key = c.key, r = c.r;
      const msg = req.query.welcome ? flash('Почта подтверждена. Включите пробный консультант — код для сайта появится сразу.') : req.query.new ? flash('Пробный консультант включён. Скопируйте код ниже и вставьте на сайт — инструкция под кодом.') : req.query.settings ? flash('Настройки консультанта сохранены. Они уже действуют.') : req.query.design ? flash('Оформление сохранено. На сайте окно обновится в течение 30 секунд.') : req.query.abcp ? flash('Доступ ABCP проверен и подключён: консультант показывает ваши цены и наличие.') : req.query.feed ? flash('Ссылка сохранена, загружаем выгрузку. Через 1–2 минуты обновите страницу: в блоке «Ассортимент вашего магазина» появится число позиций.') : req.query.saved ? flash('Адрес сайта сохранён.') : req.query.offers ? flash('Услуги и спецпредложения сохранены. Они уже действуют в чате.') : req.query.tested ? flash('Тест отправлен: ' + esc(String(req.query.tested).slice(0, 200))) : '';
      const steps = [[!!key, 'Включите пробный', '3 дня бесплатно', key ? '#code' : '#start'], [null, 'Вставьте код на сайт', 'одна строка', key ? '#code' : '#start'], [c.abcp || c.feed, 'Подключите цены', 'API ABCP или выгрузка', '#abcp'], [S.paidAny && c.st === 'active', 'Выберите тариф', 'оплата по счёту', '#plans']];
      const status = c.st === 'expired' ? chip('end', 'Пробный закончился') : c.st === 'trial' ? chip('trial', 'Пробный период') : c.st === 'active' ? chip('on', 'Подключено' + (c.tariff ? ' · ' + esc(tname('consultant', c.tariff)) : '')) : c.st === 'pending' ? chip('wait', 'Заявка в работе') : chip('off', 'Не подключено');
      // selfwidget blocks: attach the #code and #abcp anchors to their cards
      let sw = key ? SW.setupHtml(u, key, r && r.widget_key === key ? r : db.prepare('SELECT * FROM requests WHERE widget_key=? ORDER BY id DESC LIMIT 1').get(key), esc, WIDGET_SRC) : SW.startForm(u, esc).replace('<div class=card>', '<div class=card id=start>') + (SW.abcpPreview ? SW.abcpPreview(esc) : '');
      if (!/id=abcp/.test(sw)) sw = sw.replace(/<div class=card>(\s*<h3>Цены и наличие)/, '<div class=card id=abcp>$1');
      if (!/id=code/.test(sw)) sw = sw.replace('<div class=card>', '<div class=card id=code>');
      const hk = deps.hooks || {};   // PAYG 30.11.2026
      res.send(layout('ИИ-консультант', msg + (hk.payg ? hk.payg.banner(u) : '') + (c.st === 'expired' ? endBox('Пробный период закончился — выберите тариф', `Пробный период консультанта закончился ${d10(c.until)}. Окно на вашем сайте сейчас не показывается покупателям — без ошибок, просто скрыто. Все настройки, оформление и подключение цен сохранены: выберите тариф и запросите счёт, окно снова заработает в день оплаты.`, [['/lk/billing?p=consultant', 'Выбрать тариф и оплатить'], ['/lk/payg', 'Платить по факту от ' + (hk.payg ? hk.payg.settings().minTopup : 500) + ' ₽'], ['#plans', 'Сравнить тарифы']]) : '') + `
      <div class=lk-hero2><div class=lk-hero2-t><div class=lk-ph-chip>${status}</div><h2>ИИ-консультант для вашего сайта</h2><p>Окно на сайте подбирает запчасти по машине и VIN, показывает ваши цены и наличие, понимает голос и отвечает круглосуточно.</p>
      ${c.st === 'trial' ? `<div class=lk-hero2-tl>${trialLine(c.until, CONS_TRIAL_DAYS)}</div>` : ''}
      <div class=lk-next-a>${c.st === 'expired' ? '<a class="btn lk-btn-white" href=/lk/billing?p=consultant>Выбрать тариф →</a><a class="btn lk-btn-line" href=#plans>Тарифы</a>' : key ? '<a class="btn lk-btn-white" href=#code>Код для сайта →</a><a class="btn lk-btn-line" href=/lk/analytics>Статистика</a>' : '<a class="btn lk-btn-white" href=#start>Включить бесплатно →</a><a class="btn lk-btn-line" href=#demo>Попробовать демо</a>'}</div></div></div>
      <ol class=lk-stepper>${steps.map(([ok, t, d, h], i) => `<li class="${ok ? 'done' : ''}"><a href="${h}"><span class=lk-dot>${ok ? '✓' : i + 1}</span><b>${t}</b><small class=muted>${d}</small></a></li>`).join('')}</ol>
      ${sw}
      ${!key ? `<details class="card lk-more"${c.st === 'pending' ? ' open' : ''}><summary><b>${c.st === 'pending' ? `Заявка №${r.id} на настройку под ключ в работе` : 'Нет времени разбираться? Настроим под ключ'}</b><span class=muted>${c.st === 'pending' ? 'можно дополнить' : 'бесплатно в пробный период'}</span></summary>
        <form method=post action=/lk/request><input type=hidden name=product value=consultant><input type=hidden name=tariff value=trial>
        <div class=row><div><label>Адрес сайта</label><input name=site required placeholder="https://ваш-магазин.ru" value="${esc(u.site || '')}"></div><div><label>Платформа сайта</label><select name=platform><option>ABCP</option><option>1С-Битрикс</option><option>Tilda</option><option>Своя разработка</option><option>Другая</option></select></div></div>
        <label>Как получаете цены и наличие</label><textarea name=comment rows=2 placeholder="Например: прайс из ABCP, выгрузка из 1С, файл Excel"></textarea>
        <div class=lk-form-f><button class="btn grad">Отправить заявку</button><span class=muted>Настроим, пришлём код и поможем вставить.</span></div></form></details>` : ''}
      <div class=card id=demo><h3>Попробуйте прямо здесь</h3><p class=muted>${key ? 'Ваш консультант уже открыт на этой странице — кнопка в правом нижнем углу.' : 'Кнопка «Попробовать консультанта» в правом нижнем углу открывает настоящего консультанта. В демо он работает на складе и ценах демо-магазина, ссылки ведут на демо-сайт. У вас он будет показывать ваши цены и наличие и вести на ваш сайт.'}</p>
      <div class=lk-try>${['колодки передние на Солярис 2017', 'масляный фильтр на Октавию 1.8 TSI', 'GDB3480 аналоги'].map(q => `<span>«${q}»</span>`).join('')}</div></div>
      <div class=lk-sec-h id=plans><h3>Тарифы после пробного периода</h3><a class=muted href=/lk/billing?p=consultant>Оплата →</a></div>
      ${planCards('consultant', { current: c.st === 'active' && S.paidAny ? c.tariff : c.st === 'trial' ? 'trial' : null, href: t => t.id === 'trial' ? (key ? '#code' : '#start') : t.id === 'payg' ? '/lk/payg' : '/lk/billing?p=consultant&t=' + t.id, cta: t => t.id === 'trial' ? 'Включить' : t.id === 'payg' ? 'Открыть баланс' : 'Выбрать и оплатить' })}
      ${supportCard(true)}
      ${!key && process.env.WIDGET_DEMO_KEY ? `<script src="${WIDGET_SRC}" data-key="${esc(process.env.WIDGET_DEMO_KEY)}" async></script>` : ''}`, u, '/lk/consultant'));
    });

    // ===== BILLING AND INVOICES =====
    const INV_ST = { new: ['Запрошен', 'b'], work: ['Выставлен, ждём оплату', 'o'], done: ['Оплачен', 'g'], rejected: ['Отменён', 'r'] };
    app.get('/lk/billing', requireUser, (req, res) => {
      const u = req.user, S = state(u);
      const inv = db.prepare("SELECT * FROM requests WHERE user_id=? AND kind='invoice' ORDER BY id DESC").all(u.id);
      const rows = [];
      const add = (p, x) => { if (x.st === 'none') return; const it = planOf(p, x.tariff); rows.push({ p, name: pname(p), tariff: x.tariff ? tname(p, x.tariff) : '—', price: it ? priceText(it) : '—', state: x.st === 'trial' ? `Пробный до ${d10(x.until)}` : x.st === 'expired' ? `Пробный закончился ${d10(x.until)}` : x.st === 'active' ? 'Работает' : x.st === 'pending' ? 'Заявка в работе' : x.st === 'rejected' ? 'Отклонено' : '' }); };
      add('consultant', S.consultant); add('data', S.data); add('store', S.store);
      // what can be paid: all paid tariffs; tariff from the link (?p=&t=) or the current one
      const qp = String(req.query.p || ''), qt = String(req.query.t || '');
      const pickT = p => (p === qp && planOf(p, qt) ? qt : null) || (S[p] && S[p].tariff && !FREE_TARIFFS.includes(S[p].tariff) ? S[p].tariff : null);
      const selOpts = ['consultant', 'data', 'store'].map(p => `<optgroup label="${esc(pname(p))}">${PLANS[p].items.filter(t => !FREE_TARIFFS.includes(t.id)).map(t => `<option${(qp ? p === qp : true) && pickT(p) === t.id && !(!qp && p !== ['consultant', 'data', 'store'].find(x => pickT(x))) ? ' selected' : ''}>${esc(pname(p) + ', тариф «' + t.name + '» — ' + priceText(t))}</option>`).join('')}</optgroup>`).join('');
      res.send(layout('Оплата и счета', (req.query.ok ? flash(`Запрос счёта №${esc(req.query.ok)} отправлен. Счёт придёт на почту в течение рабочего дня, статус — ниже на этой странице.`) : '') + `
      ${pageHead('Оплата и счета', deps.hooks && deps.hooks.payOn && deps.hooks.payOn(u) ? 'Онлайн картой, СБП, SberPay и T-Pay или по счёту для юрлиц и ИП. Пробные периоды бесплатны и не продлеваются в платные сами.' : 'Работаем по счёту для юрлиц и ИП, без карты. Пробные периоды бесплатны и не продлеваются в платные сами.')}
      ${deps.hooks && deps.hooks.billing ? deps.hooks.billing(u, req.query) : ''}
      <div class=card><h3>Ваши подключения</h3>${rows.length ? `<div class=tw><table><tr><th>Сервис</th><th>Тариф</th><th>Цена</th><th>Состояние</th><th></th></tr>${rows.map(r => `<tr><td><b>${esc(r.name)}</b></td><td>${esc(r.tariff)}</td><td>${esc(r.price)}</td><td>${esc(r.state)}</td><td style=text-align:right><a class="btn ghost sm" href=/lk/billing?p=${r.p}#inv>Оплатить</a></td></tr>`).join('')}</table></div>` : `<div class=lk-empty><div>💳</div><p>Подключений пока нет. Начните с бесплатного: проценка, демо базы или консультант на 3 дня.</p><a class="btn sm" href=/lk>К обзору</a></div>`}</div>
      <div class=lk-sec-h><h3>Как оплатить</h3></div>
      <div class=lk-flow>${[['Выставьте счёт', 'форма ниже: компания, ИНН и тариф'], ['Скачайте PDF', 'счёт готов сразу и сохранится в списке'], ['Оплатите с расчётного счёта', 'в банке или в 1С по реквизитам из счёта'], ['Готово', 'включим тариф в день поступления оплаты']].map(([t, d], i) => `<div><span>${i + 1}</span><b>${t}</b><small class=muted>${d}</small></div>`).join('')}</div>
      ${deps.hooks && deps.hooks.invoices ? deps.hooks.invoices(u, req.query) : ''}
      ${supportCard(true)}`, u, '/lk/billing'));
    });

    // ===== HELP =====
    const FAQ = [['Сколько длится пробный период?', 'Консультант — 3 дня со всеми возможностями, база ALPARTA Data — 3 дня и 1&nbsp;000 запросов, проценка — 1&nbsp;000 позиций. Платный тариф сам не включается: после пробного выберите тариф и запросите счёт.'],
      ['Как вставить консультанта на сайт?', 'В разделе «ИИ-консультант» нажмите «Получить код», скопируйте одну строку и вставьте её на сайт. Для ABCP, Битрикса, Tilda и WordPress там же пошаговая инструкция. Не получается — напишите нам, вставим сами.'],
      ['Как консультант узнаёт мои цены и наличие?', 'Через API ABCP (хост, логин и MD5-пароль из панели) или по выгрузке прайса. Без этого он подбирает детали и аналоги, а цену предлагает уточнить у менеджера.'],
      ['Как оплатить?', 'По счёту на юрлицо или ИП: раздел «Оплата и счета» → «Выставить счёт» (PDF готов сразу). Тариф включаем в день поступления оплаты.'],
      ['Можно ли сменить тариф?', 'Да, в любой момент: выберите новый тариф на странице продукта или напишите нам.']];
    app.get('/lk/help', requireUser, (req, res) => res.send(layout('Помощь', (req.query.ok ? flash('Вопрос отправлен. Ответим на почту и в разделе «Мои заявки».') : '') + `
      ${pageHead('Помощь и поддержка', 'Быстрее всего — в Telegram. Можно и из кабинета: ответ придёт на почту.')}
      <div class=lk-two>
        <div class="card lk-tgcard"><div class=lk-sup-ic>✈️</div><h3>Telegram</h3><p class=muted>Пишите о подключении, тарифах, ошибках и пожеланиях.</p><a class=btn style=background:#229ED9 href=${SUPPORT_URL} target=_blank rel=noopener>Написать @${SUPPORT_TG}</a><p class=muted style=margin:12px 0 0;font-size:13.5px>Новости сервиса: <a href=https://t.me/alpartanews target=_blank rel=noopener>@alpartanews</a> · бот: <a href=https://t.me/NewALPARTABot target=_blank rel=noopener>@NewALPARTABot</a></p></div>
        <div class=card><h3>Вопрос из кабинета</h3><form method=post action=/lk/help><label>Вопрос</label><textarea name=comment rows=5 required maxlength=2000 placeholder="Опишите, что нужно. Если ошибка — что нажимали и что увидели."></textarea><div class=lk-form-f><button class="btn grad">Отправить</button><span class=muted>Отвечаем в рабочее время в течение дня.</span></div></form></div>
      </div>
      <div class=card><h3>Частые вопросы</h3><div class=lk-faq>${FAQ.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('')}</div></div>`, req.user, '/lk/help')));

    // ===== REQUESTS =====
    app.get('/lk/requests', requireUser, (req, res) => {
      const rows = db.prepare('SELECT * FROM requests WHERE user_id=? ORDER BY id DESC').all(req.user.id);
      if (!req.realAdmin) { db.prepare("UPDATE users SET seen_at=datetime('now') WHERE id=?").run(req.user.id); req.user.seen_at = new Date().toISOString().slice(0, 19).replace('T', ' '); }
      res.send(layout('Мои заявки', (req.query.ok ? flash(`Заявка №${esc(req.query.ok)} отправлена. Ответим в течение рабочего дня — здесь и на почту.`) : '') + pageHead('Мои заявки', 'Подключения, счета и вопросы в поддержку. Ответы приходят сюда и на почту.') + `<div class=card>${rows.length ? `<div class=tw><table><tr><th>№</th><th>Что</th><th>Тариф</th><th>Дата</th><th>Статус</th><th>Ответ</th></tr>${rows.map(r => `<tr><td>${r.id}</td><td>${esc(r.kind === 'invoice' ? 'Счёт' : r.kind === 'question' ? 'Вопрос' : pname(r.product))}${r.kind === 'waitlist' ? ' <span class=muted>(ожидание)</span>' : ''}${r.site ? `<div class=muted style=font-size:13px>${esc(r.site)}</div>` : ''}</td><td>${esc(tname(r.product, r.tariff))}</td><td>${fmtDate(r.created_at)}</td><td>${r.kind === 'invoice' ? `<span class="badge ${(INV_ST[r.status] || ['', 'gray'])[1]}">${(INV_ST[r.status] || [r.status])[0]}</span>` : stBadge(r.status)}</td><td style=max-width:320px>${esc(r.admin_note || '')}</td></tr>`).join('')}</table></div>` : `<div class=lk-empty><div>📨</div><p>Заявок пока нет. Большинство сервисов включается без заявки — прямо в кабинете.</p><a class="btn sm" href=/lk>К обзору</a></div>`}</div>`, req.user, '/lk/requests'));
    });

    // ===== ADMIN: FUNNEL =====
    app.get('/admin/clients-funnel', requireAdmin, (req, res) => res.send(layout('Воронка клиентов', funnelPage(req), req.user, '/admin/clients-funnel')));
  }

  // ---------- funnel: sign-ups -> confirmed -> tried -> connected -> paid ----------
  function srcName(s) { try { const o = JSON.parse(s || 'null'); if (!o) return '(до 21.10 — неизвестно)'; return o.s + (o.m ? ' / ' + o.m : '') + (o.c ? ' / ' + o.c : ''); } catch { return '(неизвестно)'; } }
  function funnelData(days) {
    const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
    const users = db.prepare("SELECT * FROM users WHERE substr(created_at,1,10) >= ? AND email NOT LIKE '%@example.com' ORDER BY id").all(since).filter(u => !isAdmin(u));
    const first = (sql, id) => { const r = db.prepare(sql).get(id); return r && r.at ? String(r.at).slice(0, 10) : null; };
    return users.map(u => {
      const tried = [first("SELECT min(created_at) at FROM procenka_jobs WHERE user_id=?", u.id), first("SELECT min(at) at FROM lk_events WHERE user_id=? AND kind='data_open'", u.id), first("SELECT min(created_at) at FROM requests WHERE user_id=? AND kind='connect'", u.id)].filter(Boolean).sort()[0] || null;
      const conn = first("SELECT min(updated_at) at FROM requests WHERE user_id=? AND kind='connect' AND status='done'", u.id);
      const paid = first("SELECT min(coalesce(paid_at, updated_at)) at FROM requests WHERE user_id=? AND (paid_at IS NOT NULL OR (kind='invoice' AND status='done') OR (kind='connect' AND status='done' AND tariff IS NOT NULL AND tariff NOT IN ('free','trial')))", u.id);
      return { u, reg: String(u.created_at).slice(0, 10), ver: !!u.email_verified, tried, conn, paid, src: srcName(u.src) };
    });
  }
  const dd = v => v ? v.slice(8, 10) + '.' + v.slice(5, 7) + '.' + v.slice(0, 4) : '—';
  function funnelPage(req) {
    const days = [7, 30, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const all = funnelData(days), srcF = String(req.query.src || ''), rows = srcF ? all.filter(x => x.src === srcF) : all;
    const ST = [['Регистрации', x => true], ['Подтвердили почту', x => x.ver], ['Попробовали', x => !!x.tried], ['Подключили', x => !!x.conn], ['Оплатили', x => !!x.paid]];
    const cnt = ST.map(([, f]) => rows.filter(f).length);
    const pc = (a, b) => b ? (Math.round(a / b * 1000) / 10).toLocaleString('ru-RU') + '%' : '—';
    // per day: sign-ups, tried, connected, paid (by event date)
    const dayList = []; for (let i = days - 1; i >= 0; i--) dayList.push(new Date(Date.now() - i * 864e5).toISOString().slice(0, 10));
    const SER = [['Регистрации', 'reg', '#2a78d6'], ['Попробовали', 'tried', '#eb6834'], ['Подключили', 'conn', '#1baf7a'], ['Оплатили', 'paid', '#eda100']];
    const by = Object.fromEntries(SER.map(([, k]) => [k, Object.fromEntries(dayList.map(d => [d, 0]))]));
    for (const x of rows) for (const [, k] of SER) if (x[k] && by[k][x[k]] != null) by[k][x[k]]++;
    const max = Math.max(1, ...SER.flatMap(([, k]) => Object.values(by[k])));
    const W = 1000, H = 240, padL = 34, padB = 26, padT = 10, gw = (W - padL) / dayList.length, bw = Math.max(2, Math.min(12, (gw - 4) / 4 - 2));
    const yt = Math.max(1, Math.ceil(max / 4)), ticks = [0, 1, 2, 3, 4].map(i => i * yt).filter(v => v <= Math.max(max, 4 * yt));
    const top = ticks[ticks.length - 1] || 1, Y = v => padT + (H - padT - padB) * (1 - v / top);
    const svg = `<svg viewBox="0 0 ${W} ${H}" class=lk-chart role=img aria-label="Воронка по дням">${ticks.map(v => `<line x1=${padL} x2=${W} y1=${Y(v)} y2=${Y(v)} stroke="#e8edf5"/><text x=${padL - 6} y=${Y(v) + 4} text-anchor=end font-size=11 fill="#5d6b85">${v}</text>`).join('')}
      ${dayList.map((d, i) => { const x0 = padL + i * gw + (gw - (bw + 2) * 4) / 2; const tip = `<b>${d.slice(8, 10)}.${d.slice(5, 7)}</b><br>` + SER.map(([n, k, col]) => `<i style=background:${col}></i>${n}: ${by[k][d]}`).join('<br>');
        return SER.map(([, k, col], j) => { const v = by[k][d]; return v ? `<path d="M${x0 + j * (bw + 2)},${Y(0)} V${Y(v) + 3} q0,-3 3,-3 h${bw - 6 > 0 ? bw - 6 : 0} q3,0 3,3 V${Y(0)} Z" fill="${col}"/>` : ''; }).join('') + `<rect class=lk-hit x=${padL + i * gw} y=${padT} width=${gw} height=${H - padT - padB} fill=transparent data-tip="${esc(tip)}"/>` + ((dayList.length <= 31 ? i % Math.ceil(dayList.length / 10) === 0 : i % Math.ceil(dayList.length / 8) === 0) ? `<text x=${padL + i * gw + gw / 2} y=${H - 8} text-anchor=middle font-size=11 fill="#5d6b85">${d.slice(8, 10)}.${d.slice(5, 7)}</text>` : ''); }).join('')}
      <line x1=${padL} x2=${W} y1=${Y(0)} y2=${Y(0)} stroke="#c9d3e3"/></svg>`;
    const srcs = {}; for (const x of all) { const s = srcs[x.src] || (srcs[x.src] = [0, 0, 0, 0, 0]); ST.forEach(([, f], i) => { if (f(x)) s[i]++; }); }
    const srcRows = Object.entries(srcs).sort((a, b) => b[1][0] - a[1][0]);
    return `<style>.lk-fun{display:grid;gap:10px}.lk-fun-r{display:grid;grid-template-columns:180px 1fr 150px;gap:12px;align-items:center}.lk-fun-b{height:30px;border-radius:0 6px 6px 0;background:#2a78d6;min-width:3px}.lk-fun-r .muted{font-size:12.5px}@media(max-width:760px){.lk-fun-r{grid-template-columns:1fr;gap:4px}}</style>
    ${pageHead('Воронка клиентов', 'Регистрация → подтвердили почту → попробовали (проценка, демо базы, пробный консультант или заявка) → подключили (заявка «Готово») → оплатили (счёт «Готово», отметка оплаты или платный тариф). Админы и тестовые адреса не считаются.', '<a class="btn ghost sm" href=/admin/funnel>Воронка сайта: посетители →</a>')}
    <form class=lk-filters method=get action=/admin/clients-funnel><div><label>Период</label><select name=days onchange=this.form.submit()>${[[7, '7 дней'], [30, '30 дней'], [90, '90 дней'], [365, 'год']].map(([v, t]) => `<option value=${v}${v === days ? ' selected' : ''}>${t}</option>`).join('')}</select></div><div><label>Источник</label><select name=src onchange=this.form.submit()><option value="">Все источники</option>${srcRows.map(([s]) => `<option${s === srcF ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></div></form>
    <div class=lk-kpis>${ST.map(([n], i) => `<div class=tile><div class=k>${n}</div><div class=v>${cnt[i]}</div><div class=muted style=font-size:12.5px>${i ? pc(cnt[i], cnt[i - 1]) + ' от предыдущего шага' : 'за ' + days + ' дн.'}</div></div>`).join('')}</div>
    <div class=card><h3>Воронка</h3><div class=lk-fun>${ST.map(([n], i) => `<div class=lk-fun-r><span><b>${n}</b></span><div class=lk-fun-b style=width:${Math.max(0.5, cnt[i] / Math.max(1, cnt[0]) * 100)}%></div><span><b>${cnt[i]}</b> <span class=muted>${pc(cnt[i], cnt[0])} от регистраций</span></span></div>`).join('')}</div></div>
    <div class=card><h3>По дням</h3><div class=lk-legend>${SER.map(([n, , col]) => `<span><i style=background:${col}></i>${n}</span>`).join('')}</div><div class=lk-viz>${svg}<div class=lk-tip></div></div>
      <details style=margin-top:10px><summary class=muted>Таблица по дням</summary><div class=tw style=margin-top:8px><table><tr><th>День</th>${SER.map(([n]) => `<th>${n}</th>`).join('')}</tr>${dayList.slice().reverse().filter(d => SER.some(([, k]) => by[k][d])).map(d => `<tr><td>${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}</td>${SER.map(([, k]) => `<td>${by[k][d]}</td>`).join('')}</tr>`).join('') || '<tr><td colspan=5 class=muted>Нет событий за период</td></tr>'}</table></div></details></div>
    <div class=card><h3>По источникам</h3><p class=muted style=margin-top:0>Источник — utm_source первого захода или сайт, с которого пришли (кука на 90 дней). Метки пишутся с 21.10.2026, у более ранних клиентов источник неизвестен.</p><div class=tw><table><tr><th>Источник</th>${ST.map(([n]) => `<th>${n}</th>`).join('')}<th>Рег. → оплата</th></tr>${srcRows.map(([s, v]) => `<tr><td><a href="/admin/clients-funnel?days=${days}&src=${encodeURIComponent(s)}">${esc(s)}</a></td>${v.map(n => `<td>${n}</td>`).join('')}<td><b>${pc(v[4], v[0])}</b></td></tr>`).join('') || '<tr><td colspan=7 class=muted>Нет регистраций за период</td></tr>'}</table></div></div>
    <div class=card><h3>Клиенты за период</h3><div class=tw><table><tr><th>Клиент</th><th>Источник</th><th>Регистрация</th><th>Попробовал</th><th>Подключил</th><th>Оплатил</th><th></th></tr>${rows.slice().reverse().slice(0, 200).map(x => `<tr><td>${esc(x.u.company || x.u.email)}<div class=muted style=font-size:12.5px>${esc(x.u.email)}${x.ver ? '' : ' · почта не подтверждена'}</div></td><td>${esc(x.src)}</td><td>${dd(x.reg)}</td><td>${dd(x.tried)}</td><td>${dd(x.conn)}</td><td>${dd(x.paid)}</td><td><form method=post action=/admin/as/${x.u.id}><button class="btn sm ghost">👁</button></form></td></tr>`).join('') || '<tr><td colspan=7 class=muted>Пусто</td></tr>'}</table></div></div>
    <script>document.querySelectorAll('.lk-viz').forEach(function(v){var t=v.querySelector('.lk-tip');v.querySelectorAll('.lk-hit').forEach(function(h){h.addEventListener('mousemove',function(e){t.innerHTML=h.getAttribute('data-tip');t.style.opacity=1;var b=v.getBoundingClientRect(),x=e.clientX-b.left;t.style.left=Math.min(x+14,b.width-170)+'px';t.style.top=(e.clientY-b.top-10)+'px';h.style.fill='rgba(10,91,216,.06)';});h.addEventListener('mouseleave',function(){t.style.opacity=0;h.style.fill='transparent';});});});</script>`;
  }

  return { track, saveSrcOnRegister, mount, routes, state, exempt, exemptByList, autoDemoRequest, planCards };
};
