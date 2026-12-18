// "SEO for an ABCP shop" service: automatic site audit and an optimization pack for a one-time fee.
// Lab only (admins) for now. The audit runs from a remote audit host over ssh (AUDIT_SSH_TARGET, AUDIT_SCRIPT_PATH).
const { execFile } = require('child_process');
const ExcelJS = require('exceljs');
const multer = require('multer');

module.exports = function mountSeo(app, h) {
  const { requireAdmin, esc, page, db, deepseek, bulk, applic, analogs, attrs, readPrice } = h;
  const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
  db.exec(`CREATE TABLE IF NOT EXISTS seo_audits (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT DEFAULT (datetime('now')), domain TEXT, score INTEGER, report TEXT, by TEXT);
    CREATE TABLE IF NOT EXISTS seo_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT DEFAULT (datetime('now')), domain TEXT, shop TEXT, city TEXT, status TEXT, done INTEGER DEFAULT 0, total INTEGER DEFAULT 0, result TEXT, by TEXT);`);
  const DOM_RE = /^[a-z0-9][a-z0-9.-]{2,99}$/;   // domain limited to safe characters (it is passed as a command argument on the audit host)
  const audit = domain => !DOM_RE.test(String(domain)) ? Promise.resolve({ ok: false, error: 'неверный адрес сайта' }) : new Promise(res => execFile('ssh', ['-o', 'ConnectTimeout=15', '-o', 'BatchMode=yes', process.env.AUDIT_SSH_TARGET || '', 'timeout 280 node ' + (process.env.AUDIT_SCRIPT_PATH || 'seo_audit.mjs') + ' ' + JSON.stringify(domain)], { timeout: 300000, maxBuffer: 8e6 }, (err, out) => { try { res(JSON.parse(String(out).trim().split('\n').pop())); } catch { res({ ok: false, error: err ? err.message.slice(0, 200) : 'нет ответа' }); } }));
  // what the service does for each problem
  const FIX = [
    [/Страниц товаров в карте/, 'Включим в ABCP товарные страницы /vparts/ для всего ассортимента (у конкурента на ABCP — 200 000 таких страниц), настроим шаблоны заголовков и описаний, соберём карту сайта.'],
    [/Title главной|Description главной|H1 на главной/, 'Перепишем заголовок, описание и H1 главной под запросы «автозапчасти + город».'],
    [/Разметка организации/, 'Добавим разметку магазина (адрес, телефон, часы работы) — Яндекс покажет их прямо в выдаче.'],
    [/Разметка товара/, 'Добавим разметку товара: цена и наличие в выдаче Яндекса и Google.'],
    [/Title карточки|Description карточки|H1 на карточке|Текст на карточке/, 'Сгенерируем для ходовых позиций заголовки, описания и тексты с применимостью и номерами аналогов из нашей базы (190 млн связок «деталь — автомобиль»).'],
    [/Страницы товаров \/parts\/ открыты/, 'Откроем товарные страницы поисковикам в robots.txt.'],
    [/Есть карта сайта|robots/, 'Соберём и подключим карту сайта и robots.txt.'],
    [/Переадресация|зеркало/, 'Настроим единое зеркало и переадресацию на https.'],
    [/Скорость|Вес главной/, 'Облегчим главную: картинки, лишние скрипты.'],
    [/Open Graph/, 'Добавим превью для WhatsApp и Telegram.'],
  ];
  const fixFor = t => (FIX.find(([re]) => re.test(t)) || [, ''])[1];
  const col = s => s >= 80 ? '#1baf7a' : s >= 60 ? '#eb6834' : '#e0443a';

  app.get('/admin/lab/seo-audit', requireAdmin, (req, res) => {
    const last = db.prepare('SELECT id, at, domain, score FROM seo_audits ORDER BY id DESC LIMIT 30').all();
    const jobs = db.prepare('SELECT id, at, domain, status, done, total FROM seo_jobs ORDER BY id DESC LIMIT 20').all();
    res.send(page(req, 'SEO-аудит ABCP', `<div class=card><h2>🔎 SEO для магазина на ABCP — услуга</h2><p class=muted>1) Аудит: вводите адрес сайта магазина — через 1–2 минуты отчёт с баллом, проблемами и тем, что мы исправим. 2) Пакет оптимизации: по прайсу магазина готовим тексты карточек, посадочные страницы «запчасти на модель», карту сайта и товарный фид YML для Яндекса.</p>
      <form method=post><div class=row><div><label>Адрес сайта</label><input name=domain required placeholder="avto-shop.ru"></div></div><button class="btn grad" style=margin-top:10px>Провести аудит</button></form></div>
      ${last.length ? `<div class=card><h3>Аудиты</h3>${last.map(a => `<div class=row><a href=/admin/lab/seo-audit/${a.id}>${esc(a.domain)}</a><span><b style=color:${col(a.score)}>${a.score}/100</b> <span class=muted>${esc(a.at.slice(0, 16))}</span></span></div>`).join('')}</div>` : ''}
      <div class=card><h2>📦 Пакет оптимизации</h2><p class=muted>Прайс или список ходовых позиций магазина (Excel/CSV: бренд, номер, цена, количество). До 300 позиций за раз — на каждую ИИ пишет заголовок, описание, H1 и текст с применимостью и аналогами из нашей базы. Плюс посадочные страницы по самым частым моделям, карта сайта и YML-фид.</p>
      <form method=post action=/admin/lab/seo-pack enctype=multipart/form-data><div class=row><div><label>Сайт магазина</label><input name=domain required placeholder="example.com"></div><div><label>Название и город</label><input name=shop placeholder="Мой магазин, Москва"></div></div>
      <div class=row><div><label>Файл</label><input type=file name=f accept=".xlsx,.csv" required></div><div><label>Сколько позиций</label><input name=n value=50></div></div><button class="btn grad" style=margin-top:10px>Собрать пакет</button></form>
      ${jobs.length ? `<h3 style=margin-top:16px>Пакеты</h3>${jobs.map(j => `<div class=row><a href=/admin/lab/seo-pack/${j.id}>${esc(j.domain)}</a><span>${esc(j.status)} ${j.total ? j.done + '/' + j.total : ''} <span class=muted>${esc(j.at.slice(0, 16))}</span></span></div>`).join('')}` : ''}</div>`));
  });
  app.post('/admin/lab/seo-audit', requireAdmin, async (req, res) => {
    const d = String(req.body.domain || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase();
    const r = await audit(d);
    if (!r.ok) return res.send(page(req, 'SEO-аудит ABCP', `<div class=card><p class=err>Аудит не получился: ${esc(r.error || '')}</p><p><a href=/admin/lab/seo-audit>Назад</a></p></div>`));
    const id = db.prepare('INSERT INTO seo_audits (domain, score, report, by) VALUES (?,?,?,?)').run(d, r.score, JSON.stringify(r), req.user.email).lastInsertRowid;
    res.redirect('/admin/lab/seo-audit/' + id);
  });
  app.get('/admin/lab/seo-audit/:id', requireAdmin, (req, res) => {
    const a = db.prepare('SELECT * FROM seo_audits WHERE id=?').get(Number(req.params.id)); if (!a) return res.redirect('/admin/lab/seo-audit');
    const r = JSON.parse(a.report), groups = [...new Set(r.checks.map(c => c.group))], bad = r.checks.filter(c => c.ok === false).sort((x, y) => y.weight - x.weight);
    const sm = r.sitemap || {};
    res.send(page(req, 'SEO-аудит ' + a.domain, `<div class=card id=rep><div style="display:flex;gap:20px;align-items:center;flex-wrap:wrap"><div style="width:120px;height:120px;border-radius:50%;background:conic-gradient(${col(r.score)} ${r.score * 3.6}deg,#e8edf5 0);display:flex;align-items:center;justify-content:center"><div style="width:96px;height:96px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;font-size:30px;font-weight:800;color:${col(r.score)}">${r.score}</div></div>
      <div><h2 style=margin:0>SEO-аудит ${esc(a.domain)}</h2><p class=muted style=margin:4px 0>${esc(new Date(a.at + 'Z').toLocaleString('ru-RU'))} · ${r.abcp ? 'сайт на ABCP' : 'платформа не ABCP'} · проблем: ${bad.length}</p>
      <p style=margin:0>Страниц в карте сайта: <b>${(sm.total || 0).toLocaleString('ru-RU')}</b>, из них товаров: <b style=color:${(sm.parts || 0) >= 500 ? '#1baf7a' : '#e0443a'}>${(sm.parts || 0).toLocaleString('ru-RU')}</b></p></div></div></div>
      ${bad.length ? `<div class=card><h3>Что мешает магазину в поиске — и что мы сделаем</h3>${bad.map(c => `<div style="border-top:1px solid #e3e8f2;padding:9px 0"><b>⚠️ ${esc(c.title)}</b><div class=muted>${esc(c.tip)}</div>${fixFor(c.title) ? `<div style="margin-top:4px;color:#1d6f4f">✓ ${esc(fixFor(c.title))}</div>` : ''}</div>`).join('')}</div>` : ''}
      ${groups.map(g => `<div class=card><h3>${esc(g)}</h3>${r.checks.filter(c => c.group === g).map(c => `<div class=row><span>${c.ok === null ? '•' : c.ok ? '✅' : '⚠️'} ${esc(c.title)}</span><span class=muted style="text-align:right;max-width:55%">${esc(c.tip)}</span></div>`).join('')}</div>`).join('')}
      ${sm.sections ? `<div class=card><h3>Карта сайта по разделам</h3>${sm.sections.map(([k, n]) => `<div class=row><span>/${esc(k)}</span><b>${n.toLocaleString('ru-RU')}</b></div>`).join('')}</div>` : ''}
      <p><button class="btn ghost" onclick="window.print()">🖨 Сохранить отчёт в PDF</button> <a class="btn ghost" href=/admin/lab/seo-audit>← К услуге</a></p>`));
  });

  // ---------- optimization pack ----------
  const jobs = new Map();
  app.post('/admin/lab/seo-pack', requireAdmin, up.single('f'), async (req, res) => {
    if (!req.file) return res.redirect('/admin/lab/seo-audit');
    if (!DOM_RE.test(String(req.body.domain || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase())) return res.status(400).send(page(req, 'пакет', '<div class=card><p class=err>Неверный адрес сайта.</p><p><a href=/admin/lab/seo-audit>Назад</a></p></div>'));
    const domain = String(req.body.domain || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase(), shop = String(req.body.shop || domain).slice(0, 80), n = Math.min(300, Math.max(1, Number(req.body.n) || 50));
    let items; try { items = (await readPrice(req.file)).slice(0, n); } catch (e) { return res.send(page(req, 'пакет', `<div class=card><p class=err>Файл не прочитан: ${esc(e.message)}</p></div>`)); }
    const id = db.prepare("INSERT INTO seo_jobs (domain, shop, status, total, by) VALUES (?,?,?,?,?)").run(domain, shop, 'в работе', items.length, req.user.email).lastInsertRowid;
    res.redirect('/admin/lab/seo-pack/' + id);
    // in background: data from the base, AI texts in batches of 5 items
    (async () => {
      const out = [];
      try {
        const cards = []; for (let i = 0; i < items.length; i += 100) cards.push(...await bulk(items.slice(i, i + 100).map(x => ({ brand: x.brand, number: x.number }))).catch(() => []));
        for (let i = 0; i < items.length; i++) {
          const c = ((cards[i] || {}).cards || [])[0] || {};
          const [cars, an, at] = await Promise.all([applic(c.brand || items[i].brand, c.number || items[i].number), analogs(c.brand || items[i].brand, c.number || items[i].number), attrs(c.brand || items[i].brand, c.number || items[i].number)]);
          out.push({ ...items[i], brand: c.brand || items[i].brand, name: items[i].name || c.name || '', cars, an, at });
        }
        for (let i = 0; i < out.length; i += 5) {
          const chunk = out.slice(i, i + 5);
          const prompt = `Ты SEO-специалист магазина автозапчастей «${shop}». Для каждой детали ниже напиши JSON-массив объектов {"i":номер,"title":"до 70 символов","description":"до 160 символов","h1":"...","text":"500–800 знаков: что за деталь, на какие машины подходит, номера аналогов и оригинала, почему купить у нас"}. Только факты из данных, без выдуманных цен. Ответ — только JSON.\n` + chunk.map((x, k) => `${k}) ${x.brand} ${x.number}, ${x.name}. Характеристики: ${x.at || '—'}. Подходит: ${x.cars.slice(0, 15).join(', ') || '—'}. Аналоги: ${x.an.slice(0, 10).join(', ') || '—'}.`).join('\n');
          let arr = []; try { const t = await deepseek(prompt, 3500); arr = JSON.parse(t.replace(/^```(json)?|```$/gm, '').trim()); } catch {}
          chunk.forEach((x, k) => Object.assign(x, (Array.isArray(arr) ? arr.find(a => Number(a.i) === k) : null) || {}));
          db.prepare('UPDATE seo_jobs SET done=? WHERE id=?').run(Math.min(out.length, i + 5), id);
        }
        // landing pages: most frequent models in applicability x part type
        const freq = {}; out.forEach(x => x.cars.slice(0, 10).forEach(c => { const k = c.split(' ').slice(0, 2).join(' '); freq[k] = (freq[k] || 0) + 1; }));
        const models = Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([m]) => m);
        const kinds = [...new Set(out.map(x => (x.name || '').split(/\s+/).slice(0, 2).join(' ').toLowerCase()).filter(Boolean))].slice(0, 3);
        const landings = [];
        for (const m of models.slice(0, 6)) for (const k of kinds.slice(0, 2)) {
          const t = await deepseek(`Посадочная страница интернет-магазина автозапчастей «${shop}»: «${k} для ${m}». Дай JSON {"slug":"латиницей-через-дефис","title":"до 70","description":"до 160","h1":"...","text":"700–1000 знаков: какие бывают, как выбрать, подбор по VIN, доставка"}. Только JSON.`, 1500).catch(() => '');
          try { landings.push({ model: m, kind: k, ...JSON.parse(t.replace(/^```(json)?|```$/gm, '').trim()) }); } catch {}
        }
        db.prepare("UPDATE seo_jobs SET status='готово', done=total, result=? WHERE id=?").run(JSON.stringify({ items: out, landings }), id);
      } catch (e) { db.prepare("UPDATE seo_jobs SET status=? WHERE id=?").run('ошибка: ' + e.message.slice(0, 100), id); }
    })();
  });
  const getJob = id => db.prepare('SELECT * FROM seo_jobs WHERE id=?').get(Number(id));
  app.get('/admin/lab/seo-pack/:id', requireAdmin, (req, res) => {
    const j = getJob(req.params.id); if (!j) return res.redirect('/admin/lab/seo-audit');
    const r = j.result ? JSON.parse(j.result) : null;
    res.send(page(req, 'пакет SEO', `<div class=card><h2>📦 Пакет SEO: ${esc(j.domain)}</h2><p>${esc(j.status)} · ${j.done}/${j.total} позиций</p>${!r ? '<p class=muted>Страница обновится сама.</p><script>setTimeout(()=>location.reload(),8000)</script>' : `
      <p><a class="btn grad" href=/admin/lab/seo-pack/${j.id}/cards.xlsx>⬇ Тексты карточек (Excel)</a> <a class="btn ghost" href=/admin/lab/seo-pack/${j.id}/landings.xlsx>⬇ Посадочные страницы (${r.landings.length})</a> <a class="btn ghost" href=/admin/lab/seo-pack/${j.id}/sitemap.xml>⬇ Карта сайта</a> <a class="btn ghost" href=/admin/lab/seo-pack/${j.id}/yml.xml>⬇ YML-фид для Яндекса</a></p>
      <div class=tw><table><tr><th>Деталь</th><th>Title</th><th>Description</th></tr>${r.items.slice(0, 30).map(x => `<tr><td>${esc(x.brand)} ${esc(x.number)}</td><td>${esc(x.title || '—')}</td><td style=font-size:12px>${esc(x.description || '—')}</td></tr>`).join('')}</table></div>`}</div>`));
  });
  const xml = s => String(s == null ? '' : s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
  const url = (j, x) => `https://${j.domain}/search/${encodeURIComponent(x.brand)}/${encodeURIComponent(x.number)}`;
  async function sendXlsx(res, name, head, rows) { const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('SEO'); ws.addRow(head); rows.forEach(r => ws.addRow(r)); ws.columns.forEach(c => { c.width = 30; }); res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename=${name}`); await wb.xlsx.write(res); res.end(); }
  app.get('/admin/lab/seo-pack/:id/cards.xlsx', requireAdmin, async (req, res) => { const j = getJob(req.params.id); const r = j && j.result && JSON.parse(j.result); if (!r) return res.redirect('/admin/lab/seo-audit'); await sendXlsx(res, 'seo-kartochki.xlsx', ['Бренд', 'Номер', 'Название', 'Title', 'Description', 'H1', 'Текст', 'Применимость', 'Аналоги', 'Адрес'], r.items.map(x => [x.brand, x.number, x.name, x.title, x.description, x.h1, x.text, x.cars.join('; '), x.an.join('; '), url(j, x)])); });
  app.get('/admin/lab/seo-pack/:id/landings.xlsx', requireAdmin, async (req, res) => { const j = getJob(req.params.id); const r = j && j.result && JSON.parse(j.result); if (!r) return res.redirect('/admin/lab/seo-audit'); await sendXlsx(res, 'seo-posadochnye.xlsx', ['Модель', 'Деталь', 'Адрес (slug)', 'Title', 'Description', 'H1', 'Текст'], r.landings.map(x => [x.model, x.kind, x.slug, x.title, x.description, x.h1, x.text])); });
  app.get('/admin/lab/seo-pack/:id/sitemap.xml', requireAdmin, (req, res) => { const j = getJob(req.params.id); const r = j && j.result && JSON.parse(j.result); if (!r) return res.redirect('/admin/lab/seo-audit'); res.type('application/xml').setHeader('Content-Disposition', 'attachment; filename=sitemap-seo.xml'); res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${r.items.map(x => `<url><loc>${xml(url(j, x))}</loc><changefreq>weekly</changefreq></url>`).join('\n')}\n${r.landings.filter(l => l.slug).map(l => `<url><loc>https://${xml(j.domain)}/${xml(l.slug)}</loc><changefreq>monthly</changefreq></url>`).join('\n')}\n</urlset>`); });
  app.get('/admin/lab/seo-pack/:id/yml.xml', requireAdmin, (req, res) => {
    const j = getJob(req.params.id); const r = j && j.result && JSON.parse(j.result); if (!r) return res.redirect('/admin/lab/seo-audit');
    res.type('application/xml').setHeader('Content-Disposition', 'attachment; filename=yml-feed.xml');
    res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<yml_catalog date="${new Date().toISOString().slice(0, 16).replace('T', ' ')}"><shop><name>${xml(j.shop)}</name><company>${xml(j.shop)}</company><url>https://${xml(j.domain)}</url><currencies><currency id="RUR" rate="1"/></currencies><categories><category id="1">Автозапчасти</category></categories><offers>\n${r.items.filter(x => x.price).map((x, i) => `<offer id="${i + 1}" available="${x.qty === 0 ? 'false' : 'true'}"><url>${xml(url(j, x))}</url><price>${Math.round(x.price)}</price><currencyId>RUR</currencyId><categoryId>1</categoryId><name>${xml(x.name || x.title || x.brand + ' ' + x.number)}</name><vendor>${xml(x.brand)}</vendor><vendorCode>${xml(x.number)}</vendorCode><description>${xml(x.description || '')}</description>${x.cars.length ? `<param name="Применимость">${xml(x.cars.slice(0, 20).join(', '))}</param>` : ''}</offer>`).join('\n')}\n</offers></shop></yml_catalog>`);
  });
};
