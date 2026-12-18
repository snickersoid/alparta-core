// Landing funnel: see who clicks subscribe, the bot, or registration.
// Key page views are counted on the server (bots are filtered out by User-Agent); button clicks with data-ev are sent
// by site.js to POST /api/ev. Addresses are not stored, only a per-day fingerprint, to count unique visitors.
// Admin report: /admin/funnel (registrations, leads, database searches from own tables).
const crypto = require('crypto');
const VIEW_PATHS = new Set(['/', '/abcp', '/assistant', '/autopilot', '/register', '/extension/', '/news', '/video']);
// accounts of the owner, admins, partners and test accounts are counted separately in the funnel
const OWN_EMAILS = String(process.env.OWN_EMAILS || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
const ownList = () => [...new Set([...OWN_EMAILS, ...String(process.env.ADMIN_EMAILS || '').toLowerCase().split(/[\s,]+/),
  ...String(process.env.OWNER_TG_ID || '').split(/[\s,]+/).filter(Boolean).map(id => 'tg' + id + '@telegram.alparta')].filter(Boolean))];
const BOT_UA = /bot|crawl|spider|slurp|preview|headless|lighthouse|curl|wget|python|node-fetch|axios|facebookexternalhit|yandex(?!browser)/i;

module.exports = function mount(app, { db, layout, requireAdmin, esc }) {
  db.exec(`CREATE TABLE IF NOT EXISTS ln_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT DEFAULT (datetime('now')), ev TEXT, page TEXT, lang TEXT, vh TEXT);
    CREATE INDEX IF NOT EXISTS ln_events_at ON ln_events(at);`);
  const ins = db.prepare('INSERT INTO ln_events (ev, page, lang, vh) VALUES (?,?,?,?)');
  const ipOf = req => String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  // daily visitor fingerprint: address + browser + date; the address itself is not stored
  const vh = req => crypto.createHash('sha1').update(ipOf(req) + '|' + (req.headers['user-agent'] || '') + '|' + new Date().toISOString().slice(0, 10)).digest('hex').slice(0, 16);
  // at most 300 events per day per visitor
  const cnt = new Map(); let day = '';
  const allow = h => { const d = new Date().toISOString().slice(0, 10); if (d !== day) { cnt.clear(); day = d; } const n = (cnt.get(h) || 0) + 1; cnt.set(h, n); return n <= 300; };

  app.use((req, res, next) => {
    if (req.method === 'GET' && VIEW_PATHS.has(req.path) && !BOT_UA.test(req.headers['user-agent'] || '') && !req.query.embed && !(req.headers['purpose'] || req.headers['sec-purpose'] || '').includes('prefetch')) {
      try { const h = vh(req); if (allow(h)) ins.run('view', req.path, req.lang || '', h); } catch { /* counting must never break the page */ }
    }
    next();
  });

  // Warm up the English home page: translating it takes 2-4 s, the finished translation is cached (i18n.js).
  // Every 5 minutes we request the EN home page ourselves so the first visitor does not wait. The request is marked as a bot and is not counted.
  const warm = () => fetch((process.env.LOCAL_BASE || ('http://127.0.0.1:' + (process.env.PORT || 3000))) + '/en/', { headers: { 'user-agent': 'alparta-warm bot' } }).then(r => r.text()).catch(() => {});
  setTimeout(warm, 8000).unref(); setInterval(warm, 5 * 60e3).unref();

  app.post('/api/ev', (req, res) => {
    const e = String((req.body && req.body.e) || ''), p = String((req.body && req.body.p) || '').slice(0, 100);
    if (!/^[a-z0-9_.-]{2,48}$/.test(e) || e === 'view' || BOT_UA.test(req.headers['user-agent'] || '')) return res.status(204).end();
    try { const h = vh(req); if (allow(h)) ins.run(e, p, req.lang || '', h); } catch { /* silent */ }
    res.status(204).end();
  });

  // event names for the report
  const NAMES = [
    [/^view$/, 'Просмотр страницы'], [/^hero_register$/, 'Первый экран: «3 дня бесплатно»'], [/^hdr_register$/, 'Шапка: «Попробовать бесплатно»'],
    [/^how_register$/, '«Как начать»: создать кабинет'], [/_register$/, 'Регистрация (другие кнопки)'], [/^plan_/, 'Тарифы: кнопка тарифа'],
    [/^bot_tg_/, 'Бот @NewALPARTABot (Telegram)'], [/^bot_max_/, 'Бот в MAX'], [/^sub_tg_/, 'Подписка: канал @alpartanews'], [/^sub_max_/, 'Подписка: канал в MAX'],
    [/^demo_search$/, 'Поиск по базе на главной'], [/tg_manager$/, 'Написать менеджеру в Telegram'], [/^lead_submit$/, 'Отправка заявки'],
    [/^case_/, 'Переход на сайт кейса'], [/^try_consultant$/, '«Поговорить с консультантом»'], [/^video_/, 'Ролик ALPARTA (play/half/end, кнопки)'], [/^promo_ext$|^free_ext$/, 'Расширение для браузера'],
  ];
  const nameOf = e => (NAMES.find(([re]) => re.test(e)) || [0, ''])[1];

  app.get('/admin/funnel', requireAdmin, (req, res) => {
    const days = Math.min(90, Math.max(1, parseInt(req.query.d, 10) || 7));
    const since = `datetime('now','-${days} days')`;
    const n = (sql) => { try { return db.prepare(sql).get().n; } catch { return 0; } };
    const views = db.prepare(`SELECT page, count(*) n, count(DISTINCT vh) u FROM ln_events WHERE ev='view' AND at > ${since} GROUP BY page ORDER BY n DESC`).all();
    const evs = db.prepare(`SELECT ev, count(*) n, count(DISTINCT vh) u FROM ln_events WHERE ev<>'view' AND at > ${since} GROUP BY ev ORDER BY n DESC`).all();
    const landingU = n(`SELECT count(DISTINCT vh) n FROM ln_events WHERE ev='view' AND page='/' AND at > ${since}`);
    const regPageU = n(`SELECT count(DISTINCT vh) n FROM ln_events WHERE ev='view' AND page='/register' AND at > ${since}`);
    const own = ownList(), ph = own.map(() => '?').join(',') || "''";
    const usersAll = n(`SELECT count(*) n FROM users WHERE created_at > ${since}`);
    const users = (() => { try { return db.prepare(`SELECT count(*) n FROM users WHERE created_at > ${since} AND lower(email) NOT IN (${ph})`).get(...own).n; } catch { return 0; } })();
    const leads = n(`SELECT count(*) n FROM leads WHERE created_at > ${since}`);
    const demo = n(`SELECT count(*) n FROM demo_log WHERE created_at > ${since} AND ip <> '${String(process.env.DEMO_TEST_IP || '').replace(/[^0-9a-f.:]/gi, '')}'`);
    const sum = re => evs.filter(r => re.test(r.ev)).reduce((a, r) => a + r.u, 0);
    const funnel = [['Открыли главную (уникальные)', landingU], ['Искали деталь на главной', sum(/^demo_search$/)], ['Нажали «регистрация» (любая кнопка)', sum(/_register$|^plan_/)],
      ['Открыли страницу регистрации', regPageU], ['Создали кабинет (без своих и партнёров)', users], ['Нажали бот (Telegram или MAX)', sum(/^bot_/)], ['Нажали «подписаться» на канал', sum(/^sub_/)], ['Оставили заявку', leads]];
    const max = Math.max(1, ...funnel.map(f => f[1]));
    const tab = (rows, cols) => `<div class=card style=overflow:auto><table class=tbl style=width:100%><tr>${cols.map(c => `<th style=text-align:left>${c}</th>`).join('')}</tr>${rows.join('') || `<tr><td colspan=${cols.length} class=muted>Пока пусто</td></tr>`}</table></div>`;
    res.send(layout('Воронка лендинга', `<h1 style=font-size:26px;margin:0 0 6px>Воронка лендинга</h1>
      <p class=muted>За последние ${days} дн. · <a href=?d=1>сутки</a> · <a href=?d=7>7 дней</a> · <a href=?d=30>30 дней</a> · <a href=?d=90>90 дней</a>. Уникальные — по отпечатку посетителя за день, поисковые роботы не считаются.</p>
      <div class=card><h3 style=margin:0 0 12px>Путь посетителя</h3>${funnel.map(([t, v]) => `<div style="display:grid;grid-template-columns:minmax(0,260px) 1fr 60px;gap:12px;align-items:center;margin:6px 0"><span>${t}</span><span style="background:#eef3fb;border-radius:8px;height:14px;overflow:hidden"><i style="display:block;height:100%;width:${Math.round(v / max * 100)}%;background:linear-gradient(90deg,#0a5bd8,#18b0f5)"></i></span><b style=text-align:right>${v}</b></div>`).join('')}
      <p class=muted style=margin:12px 0 0;font-size:13px>Поисков по базе на главной всего (по журналу поиска): ${demo}. Кабинетов за период всего: ${usersAll}, из них свои, админов и партнёров: ${usersAll - users}.</p></div>
      <h3 style=margin:22px 0 10px>Нажатия кнопок</h3>${tab(evs.map(r => `<tr><td><code>${esc(r.ev)}</code></td><td>${esc(nameOf(r.ev))}</td><td>${r.n}</td><td>${r.u}</td></tr>`), ['Событие', 'Что это', 'Нажатий', 'Уникальных'])}
      <h3 style=margin:22px 0 10px>Просмотры страниц</h3>${tab(views.map(r => `<tr><td>${esc(r.page)}</td><td>${r.n}</td><td>${r.u}</td></tr>`), ['Страница', 'Просмотров', 'Уникальных'])}`, req.user, '/admin/funnel'));
  });
};
