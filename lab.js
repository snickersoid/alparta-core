const __dsFetch = (u, i) => (process.env.LLM_FETCH_MODULE ? require(process.env.LLM_FETCH_MODULE).dsFetch(u, i, 'alparta') : fetch(u, i)); // optional LLM fallback wrapper
// ALPARTA Lab: experimental tools from auto-parts market research. Admins only
// (site: /admin/lab; bot: admin commands). Hidden from regular users.
// Tool data lives in a separate database, data/lab.db. The consultant, the parts base and the dialog log are reached via private internal URLs.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os');
const { execFile } = require('child_process');
const Database = require('better-sqlite3');
const multer = require('multer');
const ExcelJS = require('exceljs');

const KS = process.env.CONSULTANT_API_URL || '';
const ITOKEN = () => { try { return process.env.INTERNAL_TOKEN || (process.env.INTERNAL_TOKEN_FILE ? fs.readFileSync(process.env.INTERNAL_TOKEN_FILE, 'utf8').trim() : ''); } catch { return ''; } };
const envOf = f => { try { return Object.fromEntries(fs.readFileSync(f, 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])); } catch { return {}; } };
const BOT_ENV = () => process.env.BOT_ENV_FILE ? envOf(process.env.BOT_ENV_FILE) : {}, LLM_ENV = () => process.env.LLM_ENV_FILE ? envOf(process.env.LLM_ENV_FILE) : {};

module.exports = function mount(app, { layout, requireAdmin, esc, tgNotify }) {
  const db = new Database(path.join(__dirname, 'data', 'lab.db'));
  db.pragma('journal_mode = WAL');
  db.exec(`CREATE TABLE IF NOT EXISTS pick_errors (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT DEFAULT (datetime('now')), shop TEXT, kind TEXT, brand TEXT, number TEXT, car TEXT, vin TEXT, supplier TEXT, reason TEXT, cost INTEGER, by TEXT);
    CREATE TABLE IF NOT EXISTS illiquid (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT DEFAULT (datetime('now')), shop TEXT, brand TEXT, number TEXT, name TEXT, qty INTEGER, price INTEGER, note TEXT, active INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS fitments (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT DEFAULT (datetime('now')), who TEXT, who_name TEXT, service TEXT, brand TEXT, number TEXT, car TEXT, vin TEXT, fits INTEGER, comment TEXT, photo TEXT, photo_hash TEXT, status TEXT DEFAULT 'new', points INTEGER DEFAULT 0, note TEXT);
    CREATE TABLE IF NOT EXISTS points (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT DEFAULT (datetime('now')), who TEXT, service TEXT, delta INTEGER, reason TEXT, ref INTEGER);
    CREATE INDEX IF NOT EXISTS ill_num ON illiquid(number); CREATE INDEX IF NOT EXISTS fit_hash ON fitments(photo_hash);`);
  const PHOTOS = path.join(__dirname, 'data', 'lab_photos'); fs.mkdirSync(PHOTOS, { recursive: true });
  const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024 } });
  const fix = s => String(s || '').toUpperCase().replace(/[^0-9A-ZА-Я]/g, '');
  const rub = v => v == null || v === '' ? '—' : Math.round(Number(v)).toLocaleString('ru-RU') + ' ₽';

  // ---------- shared helpers ----------
  async function ks(p, q) {
    const u = new URL(KS + '/lab' + p); for (const [k, v] of Object.entries(q || {})) if (v != null && v !== '') u.searchParams.set(k, v);
    const r = await fetch(u, { headers: { 'x-internal-token': ITOKEN() }, signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error('выгрузка ' + r.status); return r.json();
  }
  async function consult(message, visitor) {   // consultant with shop prices (ALPARTA bot key)
    const e = BOT_ENV();
    const r = await fetch(KS, { method: 'POST', headers: { 'content-type': 'application/json', 'x-widget-key': e.WIDGET_KEY, 'x-visitor': 'lab-' + visitor }, body: JSON.stringify({ message, history: [] }), signal: AbortSignal.timeout(180000) });
    return r.json();
  }
  async function deepseek(prompt, max = 1500) {
    const key = (process.env.DEEPSEEK_API_KEY || LLM_ENV().DEEPSEEK_API_KEY); if (!key) throw new Error('нет ключа ИИ');
    const r = await __dsFetch('https://api.deepseek.com/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: JSON.stringify({ model: 'deepseek-chat', temperature: 0.4, max_tokens: max, messages: [{ role: 'user', content: prompt }] }), signal: AbortSignal.timeout(120000) });
    const d = await r.json(); return (d.choices && d.choices[0] && d.choices[0].message.content || '').trim();
  }
  const KB = () => [process.env.KB_PARTS_URL, process.env.KB_PARTS_TOKEN];
  async function bulk(items) {
    const [U, T] = KB(); const r = await fetch(U + '/parts/bulk?token=' + encodeURIComponent(T), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items }), signal: AbortSignal.timeout(120000) });
    return (await r.json()).results || [];
  }
  // compact applicability: popular makes first, model without body/engine codes, no repeated make names
  const POPULAR = ['LADA', 'ВАЗ', 'HYUNDAI', 'KIA', 'RENAULT', 'VOLKSWAGEN', 'TOYOTA', 'SKODA', 'NISSAN', 'CHERY', 'HAVAL', 'GEELY', 'CHEVROLET', 'FORD', 'MITSUBISHI', 'MAZDA', 'DAEWOO', 'OPEL', 'BMW', 'MERCEDES-BENZ', 'AUDI', 'LEXUS', 'HONDA', 'SUBARU', 'SUZUKI', 'PEUGEOT', 'CITROEN', 'DATSUN', 'UAZ', 'GAZ', 'CHANGAN', 'EXEED', 'OMODA', 'JETOUR', 'TANK', 'VOLVO', 'INFINITI', 'LAND ROVER', 'JEEP', 'SSANGYONG'];
  async function applic(brand, number) {
    const [U, T] = KB(); try { const a = await (await fetch(`${U}/parts/applicability?token=${encodeURIComponent(T)}&q=${encodeURIComponent(number)}&brand=${encodeURIComponent(brand || '')}`, { signal: AbortSignal.timeout(15000) })).json();
      const by = new Map();
      for (const x of (a.rows || a.items || a.cars || [])) {
        const make = String(x.make || x.mark || '').trim().toUpperCase(); if (!make) continue;
        let model = String(x.model || '').replace(/\s*\(.*?\)\s*/g, ' ').trim();
        if (model.toUpperCase().startsWith(make + ' ')) model = model.slice(make.length + 1);   // "BEDFORD BEDFORD KB" -> "KB"
        model = model.replace(/\s+\d[.,]\d.*$/, '').replace(/\s+(седан|универсал|хэтчбек|хетчбек|купе|кабрио\w*|фургон|автобус|пикап|вэн|Наклонная задняя часть|кабина\w*).*$/i, '').trim();
        if (!model) continue; if (!by.has(make)) by.set(make, new Set()); by.get(make).add(model);
      }
      const rank = m => { const i = POPULAR.indexOf(m); return i < 0 ? 99 : i; };
      return [...by.entries()].sort((x, y) => rank(x[0]) - rank(y[0]) || y[1].size - x[1].size).flatMap(([m, ms]) => [...ms].slice(0, 6).map(md => (m.charAt(0) + m.slice(1).toLowerCase()) + ' ' + md)).slice(0, 40);
    } catch { return []; }
  }
  async function analogs(brand, number) {   // analog and OEM numbers from the base (/parts/analogs)
    const [U, T] = KB(); try { const a = await (await fetch(`${U}/parts/analogs?token=${encodeURIComponent(T)}&q=${encodeURIComponent(number)}&brand=${encodeURIComponent(brand || '')}`, { signal: AbortSignal.timeout(15000) })).json();
      return (a.rows || []).slice(0, 15).map(x => [x.brand, x.number].filter(Boolean).join(' ')); } catch { return []; }
  }
  async function attrs(brand, number) {   // part attributes (/parts/lookup)
    const [U, T] = KB(); try { const l = await (await fetch(`${U}/parts/lookup?token=${encodeURIComponent(T)}&q=${encodeURIComponent(number)}&brand=${encodeURIComponent(brand || '')}`, { signal: AbortSignal.timeout(15000) })).json();
      const it = (l.items || [])[0] || {}; return Object.entries(it.attributes || {}).map(([k, v]) => k + ': ' + v).join('; ') + (it.country ? '; страна: ' + it.country : ''); } catch { return ''; }
  }
  // OCR on photos (tesseract): VIN, plate number, make from the vehicle registration card
  function ocr(buf) {
    return new Promise(res => {
      const f = path.join(os.tmpdir(), 'lab_' + crypto.randomBytes(6).toString('hex'));
      fs.writeFileSync(f, buf);
      execFile('tesseract', [f, 'stdout', '-l', 'rus+eng', '--psm', '6'], { timeout: 60000, maxBuffer: 4e6 }, (err, out) => { fs.unlink(f, () => {}); res(err ? '' : String(out || '')); });
    });
  }
  const LAT = { 'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'У': 'Y', 'Х': 'X' };
  function findIds(text) {
    const up = String(text || '').toUpperCase(), vins = new Set(), plates = new Set();
    const toLat = t => t.replace(/[АВЕКМНОРСТУХ]/g, c => LAT[c]);
    for (const line of up.split('\n')) {
      const toks = line.split(/\s+/).map(t => toLat(t).replace(/[^A-Z0-9]/g, '')).filter(Boolean);
      // VIN: a standalone 17-character word (or two adjacent ones if OCR split it), without I, O, Q
      const cands = [...toks, ...toks.slice(1).map((t, i) => toks[i] + t)];
      for (const c0 of cands) { if (c0.length !== 17) continue; const c = c0.replace(/O/g, '0').replace(/Q/g, '0').replace(/I/g, '1'); if (/^[A-HJ-NPR-Z0-9]{17}$/.test(c) && /\d/.test(c) && /[A-Z]/.test(c) && /\d{4}$/.test(c)) vins.add(c); }
    }
    // plate number: letter, 3 digits, 2 letters, region; OCR confuses O and 0
    const L = '[АВЕКМНОРСТУХABEKMHOPCTYX0]';
    for (const m of up.replace(/\s+/g, '').matchAll(new RegExp(L + '\\d{3}' + L + L + '\\d{2,3}', 'g'))) {
      const t = m[0], fixL = ch => ch === '0' ? 'О' : (Object.entries(LAT).find(([, l]) => l === ch) || [ch])[0];
      plates.add(fixL(t[0]) + t.slice(1, 4) + fixL(t[4]) + fixL(t[5]) + t.slice(6));
    }
    const make = (up.match(/МАРКА[,\s]*МОДЕЛЬ\s*([A-ZА-Я0-9 -]{3,60})/) || [])[1] || '';
    return { vins: [...vins], plates: [...plates], make: make.trim() };
  }
  const cardsTable = cards => cards && cards.length ? `<div class=tw><table><tr><th>Бренд</th><th>Номер</th><th>Название</th><th>Цена</th><th>Наличие</th></tr>${cards.map(c => `<tr><td>${esc(c.brand)}</td><td><a href="${esc(c.link || '#')}" target=_blank>${esc(c.number)}</a></td><td>${esc(c.name || '')}</td><td>${esc(c.price || '')}</td><td>${esc([c.avail ? c.avail + ' шт.' : '', c.term].filter(Boolean).join(', '))}</td></tr>`).join('')}</table></div>` : '';
  const md = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target=_blank>$1</a>').replace(/\n/g, '<br>');
  const page = (req, title, body) => layout('Лаборатория: ' + title, `<p><a href=/admin/lab>← Лаборатория</a></p>${body}`, req.user, '/admin/lab');

  // ---------- lab home ----------
  const TOOLS = [
    ['photo', '📷', 'Подбор по фото СТС или VIN', 'Фото СТС, таблички VIN или кузова → VIN и госномер → подбор с ценами и наличием.', 'работает'],
    ['feed', '📥', 'Все обращения в одном окне', 'Вопросы из окон консультанта на всех сайтах, бота и заявки сайта в одной ленте с ответом ИИ. Авито, MAX и Telegram магазинов — после подключения их аккаунтов.', 'работает частично'],
    ['to', '🔔', 'Напоминания о ТО', 'Машина или VIN и пробег → набор деталей для ТО с ценами и готовый текст напоминания клиенту.', 'работает'],
    ['missed', '📉', 'Упущенный спрос', 'Что спрашивали у консультанта, а у магазина не нашлось. Что завезти. Сверяется с неликвидом других магазинов.', 'работает'],
    ['errors', '↩️', 'Ошибки подбора и возвраты', 'Учёт по артикулу, марке, поставщику; правки экспертов из автопилотов. Основа своей базы применимости.', 'работает'],
    ['service', '🔧', 'Заказ-наряд для автосервиса', '«Солярис 2017, колодки перед, ТО-60» → детали с ценами магазина и заказ-наряд для клиента. В боте — команда /service.', 'работает'],
    ['seo-audit', '🚀', 'SEO для магазина на ABCP — услуга', 'Аудит любого сайта по адресу с отчётом для клиента и пакет оптимизации: тексты карточек, посадочные страницы, карта сайта, YML-фид для Яндекса. Будет платной разовой услугой.', 'работает'],
    ['seo', '🔎', 'SEO-текст для одной детали', 'Заголовок, описание и текст карточки с применимостью и оригинальными номерами; страницы «деталь на модель».', 'работает'],
    ['avito', '🛒', 'Выгрузка на Авито и Дром', 'Прайс → объявления с названием, применимостью и номерами: XML для автозагрузки Авито и CSV для Дрома.', 'работает'],
    ['margin', '💰', 'Проценка с защитой маржи', 'Ваша закупка против рынка: где маржа ниже порога. Рейтинг поставщиков по вероятности поставки и срокам.', 'работает'],
    ['illiquid', '♻️', 'Обмен неликвидом', 'Магазины выкладывают залежавшееся; система показывает, кто это искал.', 'работает'],
    ['fitments', '🧰', 'Механики — наши агенты', 'Механики присылают боту фото детали, номер, машину и «подошла / не подошла», получают баллы. Модерация и баллы здесь.', 'работает (в боте /fit)'],
    ['mobile', '📱', 'Мобильная версия сайта на ABCP', 'Тема для сайта магазина на ABCP: быстрый мобильный каталог, подбор, кнопка консультанта.', 'нужно решение'],
    ['phone', '☎️', 'ИИ на телефоне', 'Отвечает на звонок «сколько стоит и есть ли», берёт VIN, присылает подбор в мессенджер.', 'нужно решение'],
  ];
  // tools moved out of the ALPARTA Data cabinet (/kd): not data-base work but external tools; clients see "coming soon" in /kd
  const KD_TOOLS = [
    ['/lk/mp', '🏷️', 'Карточки WB / Ozon', 'По списку артикулов собирает карточки для Wildberries, Ozon и Маркета: название, бренд, характеристики, фото, рыночная цена.'],
    ['/lk/assistant', '🤖', 'Помощник и диалоги', 'ИИ-агент кабинета базы с голосом: история диалогов по всем разделам. Встроенный помощник на страницах базы остался у клиентов.'],
  ];
  app.get('/admin/lab', requireAdmin, (req, res) => {
    const col = s => /нужно/.test(s) ? '#eb6834' : /частично/.test(s) ? '#2a78d6' : '#1baf7a';
    res.send(layout('Лаборатория', `<div class=card><h2 style=margin-top:0>Лаборатория ALPARTA</h2><p class=muted>Новые инструменты из исследования рынка. Видят только админы: на сайте здесь, в боте ALPARTA — команда /lab. Обычным пользователям недоступно, пока не проверим.</p></div>
      <div class="grid g3" style=gap:12px>${TOOLS.map(([k, ic, t, d, st]) => `<a class=card href=/admin/lab/${k} style="text-decoration:none;color:inherit;margin:0;display:block"><div style=font-size:26px>${ic}</div><h3 style=margin:6px 0>${t}</h3><p class=muted style=margin:0>${d}</p><div style="margin-top:8px;font-size:12px;font-weight:700;color:${col(st)}">● ${st}</div></a>`).join('')}</div>
      <div class=card style=margin-top:16px><h2 style=margin-top:0>Перенесены из ALPARTA Data</h2><p class=muted>22.10.2026 из кабинета базы (alparta.ru/kd) убраны инструменты, которые не про работу с базой. Здесь они открываются и работают как раньше (вход в кабинет базы под вашей учёткой); клиенты видят «скоро в ALPARTA».</p></div>
      <div class="grid g3" style=gap:12px>${KD_TOOLS.map(([to, ic, t, d]) => `<a class=card href="/lk/data/open?to=${to}" style="text-decoration:none;color:inherit;margin:0;display:block"><div style=font-size:26px>${ic}</div><h3 style=margin:6px 0>${t}</h3><p class=muted style=margin:0>${d}</p><div style="margin-top:8px;font-size:12px;font-weight:700;color:#1baf7a">● работает, только админы</div></a>`).join('')}</div>`, req.user, '/admin/lab'));
  });

  // ---------- 1. pick by registration-card photo / VIN ----------
  async function photoPick(buf, what, who) {
    const text = await ocr(buf), ids = findIds(text);
    const id = ids.vins[0] || ids.plates[0];
    let ans = null;
    if (id) ans = await consult(`${ids.vins[0] ? 'VIN ' + ids.vins[0] : 'Госномер ' + ids.plates[0]}${ids.make ? ' (' + ids.make + ')' : ''}. ${what || 'Определи машину и предложи расходники для ТО: масляный, воздушный и салонный фильтры, колодки.'}`, who).catch(e => ({ reply: 'Консультант не ответил: ' + e.message }));
    return { text, ids, ans };
  }
  app.get('/admin/lab/photo', requireAdmin, (req, res) => res.send(page(req, 'подбор по фото', `<div class=card><h2>📷 Подбор по фото СТС или VIN</h2><p class=muted>Сфотографируйте СТС (сторону с VIN), табличку VIN или номер на кузове. Распознаём VIN и госномер, консультант определяет машину по заводскому каталогу и подбирает детали с ценами и наличием магазина.</p>
    <form method=post enctype=multipart/form-data><input type=file name=f accept="image/*" required><div style=margin-top:8px><label>Что подобрать (необязательно)</label><input name=what placeholder="например: колодки передние и диски"></div><button class="btn grad" style=margin-top:10px>Распознать и подобрать</button></form></div>`)));
  app.post('/admin/lab/photo', requireAdmin, up.single('f'), async (req, res) => {
    if (!req.file) return res.redirect('/admin/lab/photo');
    const r = await photoPick(req.file.buffer, String(req.body.what || '').slice(0, 300), req.user.id);
    res.send(page(req, 'подбор по фото', `<div class=card><h2>📷 Результат</h2>
      <div class=row><span>VIN</span><b>${esc(r.ids.vins.join(', ') || 'не распознан')}</b></div><div class=row><span>Госномер</span><b>${esc(r.ids.plates.join(', ') || '—')}</b></div>${r.ids.make ? `<div class=row><span>Марка, модель</span><b>${esc(r.ids.make)}</b></div>` : ''}
      ${r.ans ? `<div class=hint style=margin-top:10px>${md(r.ans.reply || '')}</div>${cardsTable(r.ans.cards)}` : '<p class=err>VIN и госномер на фото не нашлись. Снимите ближе и ровнее, без бликов.</p>'}
      <details style=margin-top:10px><summary class=muted>Распознанный текст</summary><pre style=white-space:pre-wrap>${esc(r.text.slice(0, 3000))}</pre></details><p><a href=/admin/lab/photo>Ещё фото</a></p></div>`));
  });

  // ---------- 2. all inquiries in one feed ----------
  app.get('/admin/lab/feed', requireAdmin, async (req, res) => {
    let rows = []; try { rows = (await ks('/feed', { limit: 200 })).rows; } catch (e) { rows = []; }
    let bot = []; try { bot = fs.readFileSync(process.env.BOT_LOG_FILE || path.join(__dirname, 'data', 'bot-log.jsonl'), 'utf8').trim().split('\n').slice(-200).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(x => x && (x.q || x.text)); } catch {}
    const items = [...rows.map(r => ({ at: r.at, src: '💬 ' + r.shopName, who: r.client || r.visitor || '', q: r.q, a: r.a })), ...bot.map(b => ({ at: b.at || b.t || b.time, src: '✈️ ALPARTA bot', who: b.user || b.from || b.id || '', q: b.q || b.text, a: b.a || b.reply || '' }))]
      .filter(x => x.at).sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 300);
    res.send(page(req, 'все обращения', `<div class=card><h2>📥 Все обращения в одном окне</h2><p class=muted>Окна консультанта на всех сайтах и бот ALPARTA. Ответ ИИ уже готов — менеджеру остаётся проверить. Авито, MAX и Telegram магазинов добавим, когда подключим их аккаунты (нужен доступ от магазина).</p>
      ${items.map(x => `<div style="border-top:1px solid #e3e8f2;padding:10px 0"><div class=muted style=font-size:12.5px>${esc(new Date(x.at).toLocaleString('ru-RU'))} · ${esc(x.src)}${x.who ? ' · ' + esc(String(x.who).slice(0, 30)) : ''}</div><div style=margin-top:3px><b>${esc(String(x.q || '').slice(0, 400))}</b></div>${x.a ? `<details><summary class=muted>Ответ ИИ</summary><div class=hint>${md(String(x.a).slice(0, 1500))}</div></details>` : ''}</div>`).join('') || '<p class=muted>Пока пусто.</p>'}</div>`));
  });

  // ---------- 3. maintenance reminders ----------
  app.get('/admin/lab/to', requireAdmin, (req, res) => res.send(page(req, 'напоминания о ТО', toForm())));
  const toForm = (v = {}) => `<div class=card><h2>🔔 Напоминание о ТО</h2><p class=muted>Машина (или VIN) и пробег → набор деталей под эту машину с ценами и готовый текст клиенту в мессенджер.</p>
    <form method=post><div class=row><div><label>Машина или VIN</label><input name=car required value="${esc(v.car || '')}" placeholder="Hyundai Solaris 2017 1.6 или VIN"></div><div><label>Пробег, км</label><input name=km value="${esc(v.km || '')}" placeholder="60000"></div></div>
    <div class=row><div><label>Имя клиента</label><input name=name value="${esc(v.name || '')}"></div><div><label>Магазин</label><input name=shop value="${esc(v.shop || '')}"></div></div><button class="btn grad" style=margin-top:10px>Собрать набор ТО</button></form></div>`;
  app.post('/admin/lab/to', requireAdmin, async (req, res) => {
    const b = req.body, car = String(b.car || '').slice(0, 120), km = Number(String(b.km || '').replace(/\D/g, '')) || null;
    const ans = await consult(`${car}${km ? ', пробег ' + km + ' км' : ''}. Плановое ТО${km ? '-' + Math.round(km / 1000) : ''}: подбери масло моторное, масляный фильтр, воздушный фильтр, салонный фильтр${km && km % 30000 < 5000 ? ', свечи зажигания' : ''}. По одному лучшему варианту на позицию с ценой.`, req.user.id).catch(e => ({ reply: 'Консультант не ответил: ' + e.message, cards: [] }));
    const sum = (ans.cards || []).reduce((a, c) => a + (Number(String(c.price || '').replace(/\D/g, '')) || 0), 0);
    const msg = `${b.name ? b.name + ', здравствуйте!' : 'Здравствуйте!'} Это ${b.shop || 'магазин'}. По пробегу вашему автомобилю ${car} пора на плановое ТО${km ? ' (' + km.toLocaleString('ru-RU') + ' км)' : ''}. Мы уже подобрали набор: ${(ans.cards || []).slice(0, 5).map(c => `${c.name || c.brand + ' ' + c.number}`).join('; ')}${sum ? `. Всё вместе — около ${sum.toLocaleString('ru-RU')} ₽` : ''}. Отложить для вас? Ответьте «да» — соберём к вашему приезду.`;
    res.send(page(req, 'напоминания о ТО', toForm(b) + `<div class=card><h3>Набор для ТО</h3><div class=hint>${md(ans.reply || '')}</div>${cardsTable(ans.cards)}
      <h3>Текст напоминания</h3><textarea rows=5 style=width:100% id=tomsg>${esc(msg)}</textarea><button class="btn ghost sm" type=button data-copy=tomsg>Скопировать</button>
      <p class=muted>Автоматическая рассылка по истории покупок — после подключения истории заказов магазина (ABCP) и канала отправки (Telegram/MAX/SMS): это решение магазина.</p></div>`));
  });


  // ---------- 4. missed demand ----------
  app.get('/admin/lab/missed', requireAdmin, async (req, res) => {
    const days = Number(req.query.days) || 30; let rows = []; try { rows = (await ks('/missed', { days, shop: req.query.shop })).rows; } catch {}
    const norm = q => String(q || '').toLowerCase().replace(/[^\wа-яё ]+/gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    const groups = {}; for (const r of rows) { const k = norm(r.q); (groups[k] = groups[k] || { q: r.q, n: 0, shops: new Set(), last: r.at, a: r.a }).n++; groups[k].shops.add(r.shopName); }
    const list = Object.values(groups).sort((a, b) => b.n - a.n);
    // matches with other shops' dead stock: part number from the question or the answer
    const ill = db.prepare('SELECT * FROM illiquid WHERE active=1').all(), byNum = {}; ill.forEach(i => (byNum[fix(i.number)] = byNum[fix(i.number)] || []).push(i));
    const hits = q => { const out = []; for (const t of String(q).toUpperCase().split(/[^0-9A-Z-]+/)) { const k = fix(t); if (k.length >= 5 && byNum[k]) out.push(...byNum[k]); } return out; };
    res.send(page(req, 'упущенный спрос', `<div class=card><h2>📉 Упущенный спрос за ${days} дн.</h2><p class=muted>Что спрашивали у консультанта на всех сайтах, а у магазина не нашлось или ответ ушёл менеджеру. ${rows.length} вопросов, ${list.length} разных. <a href="?days=7">7 дн.</a> · <a href="?days=30">30 дн.</a> · <a href="?days=90">90 дн.</a></p>
      <div class=tw><table><tr><th>Спрашивали</th><th>Раз</th><th>Где</th><th>Последний</th><th>Есть в неликвиде</th></tr>${list.slice(0, 300).map(g => { const h = hits(g.q + ' ' + g.a); return `<tr><td>${esc(g.q.slice(0, 160))}<details><summary class=muted style=font-size:12px>ответ</summary><div style=font-size:12.5px>${md(String(g.a || '').slice(0, 400))}</div></details></td><td><b>${g.n}</b></td><td>${esc([...g.shops].join(', '))}</td><td>${esc(new Date(g.last).toLocaleDateString('ru-RU'))}</td><td>${h.length ? h.map(i => `${esc(i.shop)}: ${esc(i.brand)} ${esc(i.number)} · ${i.qty || '?'} шт.`).join('<br>') : ''}</td></tr>`; }).join('')}</table></div>
      <p><a class="btn ghost sm" href="/admin/lab/missed.csv?days=${days}">⬇ Скачать CSV</a></p></div>`));
  });
  app.get('/admin/lab/missed.csv', requireAdmin, async (req, res) => {
    let rows = []; try { rows = (await ks('/missed', { days: Number(req.query.days) || 30 })).rows; } catch {}
    res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename=upushchenny-spros.csv');
    res.send('﻿' + [['Когда', 'Магазин', 'Вопрос', 'Ответ'], ...rows.map(r => [new Date(r.at).toLocaleString('ru-RU'), r.shopName, r.q, r.a])].map(r => r.map(v => `"${String(v || '').replace(/"/g, '""')}"`).join(';')).join('\r\n'));
  });

  // ---------- 5. pick errors and returns ----------
  app.get('/admin/lab/errors', requireAdmin, async (req, res) => {
    const rows = db.prepare('SELECT * FROM pick_errors ORDER BY id DESC LIMIT 500').all();
    let fixes = []; try { fixes = (await ks('/fixes')).rows; } catch {}
    const top = (k) => Object.entries(rows.reduce((a, r) => { const v = r[k] || '—'; a[v] = (a[v] || 0) + 1; return a; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const box = (t, arr) => `<div class=card style=margin:0><h3 style=margin-top:0>${t}</h3>${arr.map(([k, n]) => `<div class=row><span>${esc(k)}</span><b>${n}</b></div>`).join('') || '<p class=muted>нет данных</p>'}</div>`;
    res.send(page(req, 'ошибки подбора', `<div class=card><h2>↩️ Ошибки подбора и возвраты</h2><p class=muted>Каждая запись — опыт: какая деталь не встала на какую машину и почему. Отсюда растёт своя база применимости, особенно по китайским машинам. Правки экспертов из автопилотов магазинов — внизу.</p>
      <form method=post><div class=row><div><label>Что случилось</label><select name=kind><option>не подошла</option><option>возврат</option><option>брак</option><option>не тот бренд/номер</option><option>долгая поставка</option></select></div><div><label>Магазин</label><input name=shop value=""></div></div>
      <div class=row><div><label>Бренд</label><input name=brand></div><div><label>Номер детали</label><input name=number required></div></div>
      <div class=row><div><label>Машина</label><input name=car placeholder="Chery Tiggo 7 Pro 2022 1.5T"></div><div><label>VIN</label><input name=vin></div></div>
      <div class=row><div><label>Поставщик</label><input name=supplier></div><div><label>Убыток, ₽</label><input name=cost inputmode=numeric></div></div>
      <label>Причина</label><input name=reason placeholder="другой разъём; рестайлинг с 2023"><button class="btn grad" style=margin-top:10px>Записать</button></form></div>
      <div class="grid g3" style=gap:12px>${box('По маркам машин', top('car'))}${box('По поставщикам', top('supplier'))}${box('По брендам деталей', top('brand'))}</div>
      <div class=card><h3>Журнал (${rows.length})</h3><div class=tw><table><tr><th>Когда</th><th>Что</th><th>Деталь</th><th>Машина</th><th>Поставщик</th><th>Причина</th><th>Убыток</th></tr>${rows.map(r => `<tr><td>${esc(r.at.slice(0, 10))}</td><td>${esc(r.kind)}</td><td>${esc(r.brand || '')} ${esc(r.number)}</td><td>${esc(r.car || '')} ${r.vin ? '<div class=muted>' + esc(r.vin) + '</div>' : ''}</td><td>${esc(r.supplier || '')}</td><td>${esc(r.reason || '')}</td><td>${rub(r.cost)}</td></tr>`).join('')}</table></div></div>
      <div class=card><h3>Правки экспертов (${fixes.length})</h3>${fixes.length ? `<div class=tw><table><tr><th>№</th><th>Магазин</th><th>Машина</th><th>Деталь</th><th>Неверно</th><th>Верно</th></tr>${fixes.map(f => `<tr><td>${f.id}</td><td>${esc(f.shop || '')}</td><td>${esc([f.make, f.model, f.engine].filter(Boolean).join(' '))}</td><td>${esc(f.part || '')}</td><td>${esc((f.wrong || []).map(x => (x.brand || '') + ' ' + x.number).join(', '))}</td><td>${esc((f.right_ || []).map(x => (x.brand || '') + ' ' + x.number).join(', '))}</td></tr>`).join('')}</table></div>` : '<p class=muted>Пока нет. Их записывают автопилоты магазинов, когда продавец пишет «консультант ответил неверно».</p>'}</div>`));
  });
  app.post('/admin/lab/errors', requireAdmin, (req, res) => {
    const b = req.body, t = (k, n) => String(b[k] || '').trim().slice(0, n);
    db.prepare('INSERT INTO pick_errors (shop, kind, brand, number, car, vin, supplier, reason, cost, by) VALUES (?,?,?,?,?,?,?,?,?,?)').run(t('shop', 60), t('kind', 40), t('brand', 60), t('number', 60), t('car', 120), t('vin', 20).toUpperCase(), t('supplier', 80), t('reason', 400), Number(String(b.cost || '').replace(/\D/g, '')) || null, req.user.email);
    res.redirect('/admin/lab/errors');
  });

  // ---------- 6. work order for a car service ----------
  async function serviceOrder(text, who) {
    const ans = await consult(`Я механик автосервиса. ${text}. Подбери детали для этой работы: по одному надёжному варианту на позицию, с ценой и наличием. Укажи, какие работы нужны.`, who);
    const works = await deepseek(`Механик написал: «${text}». Перечисли работы для заказ-наряда (без деталей), по строке на работу, в формате «Название работы | нормочасы». Только список, 2–8 строк, нормочасы ориентировочные.`, 400).catch(() => '');
    return { ans, works: works.split('\n').map(l => l.replace(/^[\s\d.)*-]+/, '').split('|').map(x => x.trim())).filter(x => x[0] && x[0].length > 3).slice(0, 10) };
  }
  app.get('/admin/lab/service', requireAdmin, (req, res) => res.send(page(req, 'заказ-наряд', svcForm())));
  const svcForm = (v = {}) => `<div class=card><h2>🔧 Заказ-наряд для автосервиса</h2><p class=muted>Механик пишет как есть — получает детали с ценами магазина и заказ-наряд для клиента. В боте то же самое — команда /service.</p>
    <form method=post><label>Задача</label><input name=text required value="${esc(v.text || '')}" placeholder="Солярис 2017, колодки перед, ТО-60"><div class=row><div><label>Автосервис</label><input name=svc value="${esc(v.svc || '')}"></div><div><label>Нормочас, ₽</label><input name=rate value="${esc(v.rate || '2000')}"></div></div><button class="btn grad" style=margin-top:10px>Собрать</button></form></div>`;
  app.post('/admin/lab/service', requireAdmin, async (req, res) => {
    const b = req.body, text = String(b.text || '').slice(0, 300), rate = Number(b.rate) || 2000;
    const r = await serviceOrder(text, req.user.id).catch(e => ({ ans: { reply: 'Не получилось: ' + e.message, cards: [] }, works: [] }));
    const parts = (r.ans.cards || []).slice(0, 12), pSum = parts.reduce((a, c) => a + (Number(String(c.price || '').replace(/\D/g, '')) || 0), 0), wSum = r.works.reduce((a, w) => a + (Number(String(w[1] || '').replace(',', '.').replace(/[^\d.]/g, '')) || 0) * rate, 0);
    res.send(page(req, 'заказ-наряд', svcForm(b) + `<div class=card id=wo><div style="display:flex;justify-content:space-between"><h2 style=margin:0>Заказ-наряд</h2><span class=muted>${new Date().toLocaleDateString('ru-RU')}</span></div><p>${esc(b.svc || 'Автосервис')} · ${esc(text)}</p>
      <h3>Работы</h3><div class=tw><table><tr><th>Работа</th><th>Н/ч</th><th>Сумма</th></tr>${r.works.map(w => `<tr><td>${esc(w[0])}</td><td>${esc(w[1] || '')}</td><td>${rub((Number(String(w[1] || '').replace(',', '.').replace(/[^\d.]/g, '')) || 0) * rate)}</td></tr>`).join('')}</table></div>
      <h3>Запчасти</h3>${cardsTable(parts)}<div class=row style=margin-top:10px><span>Работы</span><b>${rub(wSum)}</b></div><div class=row><span>Запчасти</span><b>${rub(pSum)}</b></div><div class=row><span><b>Итого</b></span><b>${rub(wSum + pSum)}</b></div>
      <p><button class="btn ghost sm" type=button onclick="window.print()">🖨 Печать</button></p></div><div class=card><h3>Ответ консультанта</h3><div class=hint>${md(r.ans.reply || '')}</div></div>`));
  });

  // ---------- 7. SEO for ABCP ----------
  app.get('/admin/lab/seo', requireAdmin, (req, res) => res.send(page(req, 'SEO', seoForm())));
  const seoForm = (v = {}) => `<div class=card><h2>🔎 SEO для сайта на ABCP</h2><p class=muted>Номер детали → заголовок, описание и текст карточки с применимостью и оригинальными номерами. Или «деталь + модель» → текст посадочной страницы.</p>
    <form method=post><div class=row><div><label>Бренд и номер</label><input name=num value="${esc(v.num || '')}" placeholder="Filtron OP617"></div><div><label>или страница «деталь на модель»</label><input name=landing value="${esc(v.landing || '')}" placeholder="колодки на Hyundai Solaris 2017"></div></div><div class=row><div><label>Магазин и город</label><input name=shop value="${esc(v.shop || '')}"></div></div><button class="btn grad" style=margin-top:10px>Сгенерировать</button></form></div>`;
  app.post('/admin/lab/seo', requireAdmin, async (req, res) => {
    const b = req.body; let facts = '', out = '';
    try {
      if (b.num) {
        const toks = String(b.num).trim().split(/\s+/), number = toks.pop(), brand = toks.join(' ');
        const r = (await bulk([{ brand, number }]))[0] || {}, c = (r.cards || [])[0] || {};
        const [cars, an, at] = await Promise.all([applic(c.brand || brand, c.number || number), analogs(c.brand || brand, c.number || number), attrs(c.brand || brand, c.number || number)]);
        facts = `Деталь: ${c.brand || brand} ${c.number || number}, ${c.name || ''}. Характеристики: ${at || '—'}. Аналоги и OEM: ${an.join(', ') || '—'}. Применимость: ${cars.join('; ') || '—'}. Минимальная цена рынка: ${c.min_price || '—'} ₽.`;
        out = await deepseek(`Ты SEO-специалист магазина автозапчастей «${b.shop}». По фактам ниже напиши для карточки товара на сайте:\n1) Title до 70 символов\n2) Meta description до 160 символов\n3) H1\n4) Текст карточки 600–900 знаков: что это за деталь, на какие машины подходит (перечисли), оригинальные номера и аналоги, почему купить у нас (наличие, проверка по VIN). Без воды и выдумок — только факты ниже.\nФакты: ${facts}`, 1500);
      } else if (b.landing) {
        out = await deepseek(`Ты SEO-специалист магазина автозапчастей «${b.shop}». Напиши посадочную страницу «${b.landing}»: Title до 70 символов, Meta description до 160, H1, вступление 300–500 знаков, список из 5–8 подзаголовков H2 (виды, бренды, как выбрать, по VIN, доставка), FAQ из 4 вопросов с ответами. Не выдумывай цены и номера.`, 1800);
      }
    } catch (e) { out = 'Не получилось: ' + e.message; }
    res.send(page(req, 'SEO', seoForm(b) + `<div class=card>${facts ? `<p class=muted>${esc(facts.slice(0, 900))}</p>` : ''}<textarea rows=22 style=width:100% id=seo>${esc(out)}</textarea><button class="btn ghost sm" type=button data-copy=seo>Скопировать</button></div>`));
  });

  // ---------- 8. export to classifieds ----------
  async function readPrice(file) {
    const rows = [];
    if (/\.xlsx$/i.test(file.originalname)) { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(file.buffer); wb.worksheets[0].eachRow(r => rows.push(r.values.slice(1).map(v => v && v.text != null ? v.text : v && v.result != null ? v.result : v))); }
    else { const t = file.buffer.toString('utf8').replace(/^﻿/, ''); const sep = (t.split('\n')[0].match(/;/g) || []).length >= (t.split('\n')[0].match(/,/g) || []).length ? ';' : ','; for (const l of t.split(/\r?\n/)) if (l.trim()) rows.push(l.split(sep).map(x => x.replace(/^"|"$/g, '').trim())); }
    const head = (rows[0] || []).map(h => String(h || '').toLowerCase()); const idx = re => head.findIndex(h => re.test(h));
    let ib = idx(/бренд|производ|brand|марка/), inum = idx(/артикул|номер|код|number|article/), ip = idx(/цена|price|стоим/), iq = idx(/кол|остат|qty|налич/), iname = idx(/наимен|назван|name|товар/);
    const start = inum >= 0 ? 1 : 0; if (inum < 0) { ib = 0; inum = 1; ip = 2; iq = 3; }
    return rows.slice(start).map(r => ({ brand: String(r[ib] || '').trim(), number: String(r[inum] || '').trim(), price: Number(String(r[ip] || '').replace(',', '.').replace(/[^\d.]/g, '')) || null, qty: Number(String(r[iq] || '').replace(/\D/g, '')) || null, name: iname >= 0 ? String(r[iname] || '').trim() : '' })).filter(x => x.number).slice(0, 2000);
  }
  const LAST = new Map();   // admin's last export (in memory, for one hour)
  app.get('/admin/lab/avito', requireAdmin, (req, res) => res.send(page(req, 'Авито и Дром', `<div class=card><h2>🛒 Выгрузка на Авито и Дром</h2><p class=muted>Прайс (Excel или CSV: бренд, номер, цена, количество) → объявления с названием детали, применимостью и номерами аналогов. С заполненной применимостью звонков в разы больше. До 2000 строк.</p>
    <form method=post enctype=multipart/form-data><input type=file name=f accept=".xlsx,.csv" required><div class=row><div><label>Адрес магазина (для Авито)</label><input name=addr value=""></div><div><label>Телефон</label><input name=phone></div></div><button class="btn grad" style=margin-top:10px>Подготовить объявления</button></form></div>`)));
  app.post('/admin/lab/avito', requireAdmin, up.single('f'), async (req, res) => {
    if (!req.file) return res.redirect('/admin/lab/avito');
    let items; try { items = await readPrice(req.file); } catch (e) { return res.send(page(req, 'Авито и Дром', `<div class=card><p class=err>Не получилось прочитать файл: ${esc(e.message)}</p></div>`)); }
    const out = [];
    for (let i = 0; i < items.length; i += 100) { const r = await bulk(items.slice(i, i + 100).map(x => ({ brand: x.brand, number: x.number }))).catch(() => []); r.forEach((x, k) => { const c = (x.cards || [])[0] || {}; out.push({ ...items[i + k], name: items[i + k].name || c.name || '', brand: c.brand || items[i + k].brand, crosses: [] }); }); }
    for (const x of out.slice(0, 300)) { [x.cars, x.crosses] = await Promise.all([applic(x.brand, x.number).catch(() => []), analogs(x.brand, x.number).catch(() => [])]); x.crosses = x.crosses.slice(0, 10); }
    LAST.set(req.user.id, { at: Date.now(), out, addr: req.body.addr, phone: req.body.phone });
    const ok = out.filter(x => x.name).length, withCars = out.filter(x => x.cars && x.cars.length).length;
    res.send(page(req, 'Авито и Дром', `<div class=card><h2>Готово: ${out.length} позиций</h2><p>С названием: <b>${ok}</b>, с применимостью: <b>${withCars}</b> (применимость ищем для первых 300 позиций).</p>
      <p><a class="btn grad" href=/admin/lab/avito.xml>⬇ Авито: XML автозагрузки</a> <a class="btn ghost" href=/admin/lab/drom.csv>⬇ Дром: CSV</a></p>
      <div class=tw><table><tr><th>Бренд</th><th>Номер</th><th>Название</th><th>Цена</th><th>Подходит</th></tr>${out.slice(0, 50).map(x => `<tr><td>${esc(x.brand)}</td><td>${esc(x.number)}</td><td>${esc(x.name)}</td><td>${rub(x.price)}</td><td style=font-size:12px>${esc((x.cars || []).slice(0, 6).join(', '))}</td></tr>`).join('')}</table></div>
      <p class=muted>Формат Авито — «Запчасти и аксессуары», раздел «Запчасти». Перед загрузкой проверьте в кабинете Авито категории и тип объявлений: требования Авито к полям могут меняться.</p></div>`));
  });
  const xml = s => String(s == null ? '' : s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
  app.get('/admin/lab/avito.xml', requireAdmin, (req, res) => {
    const L = LAST.get(req.user.id); if (!L) return res.redirect('/admin/lab/avito');
    res.type('application/xml').setHeader('Content-Disposition', 'attachment; filename=avito.xml');
    res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<Ads formatVersion="3" target="Avito.ru">\n${L.out.filter(x => x.price).map(x => `<Ad><Id>${xml(fix(x.brand) + '-' + fix(x.number))}</Id><Category>Запчасти и аксессуары</Category><GoodsType>Запчасти</GoodsType><AdType>Товар приобретен на продажу</AdType><Condition>Новое</Condition><Address>${xml(L.addr)}</Address>${L.phone ? `<ContactPhone>${xml(L.phone)}</ContactPhone>` : ''}<Title>${xml((x.name || 'Запчасть') .slice(0, 40) + ' ' + x.brand + ' ' + x.number).slice(0, 50)}</Title><Description><![CDATA[${x.name || ''} ${x.brand} ${x.number}.\n${x.cars && x.cars.length ? 'Подходит: ' + x.cars.join(', ') + '.\n' : ''}${x.crosses && x.crosses.length ? 'Номера аналогов и оригинала: ' + x.crosses.join(', ') + '.\n' : ''}${x.qty ? 'В наличии: ' + x.qty + ' шт.\n' : ''}Проверим совместимость по VIN.]]></Description><Price>${Math.round(x.price)}</Price><Brand>${xml(x.brand)}</Brand><OEM>${xml(x.number)}</OEM></Ad>`).join('\n')}\n</Ads>`);
  });
  app.get('/admin/lab/drom.csv', requireAdmin, (req, res) => {
    const L = LAST.get(req.user.id); if (!L) return res.redirect('/admin/lab/avito');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename=drom.csv');
    res.send('﻿' + [['Наименование', 'Производитель', 'Номер', 'Цена', 'Наличие', 'Применимость', 'Номера аналогов'], ...L.out.map(x => [x.name, x.brand, x.number, x.price, x.qty, (x.cars || []).join('; '), (x.crosses || []).join('; ')])].map(r => r.map(v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`).join(';')).join('\r\n'));
  });

  // ---------- 10. price check with margin protection and supplier rating ----------
  app.get('/admin/lab/margin', requireAdmin, async (req, res) => {
    let sup = []; try { sup = (await ks('/suppliers')).rows; } catch {}
    const score = s => Math.round((Number(s.probability) || 0) * 0.7 + Math.max(0, 30 - (Number(s.delivery_hours) || 72) / 4) + (s.returns ? 5 : 0));
    const ranked = sup.filter(s => s.enabled).map(s => ({ ...s, sc: score(s) })).sort((a, b) => b.sc - a.sc);
    res.send(page(req, 'маржа и поставщики', `<div class=card><h2>💰 Проценка с защитой маржи</h2><p class=muted>Список: бренд, номер, ваша закупочная цена (по строке). Покажу рыночную цену и где маржа ниже порога.</p>
      <form method=post><textarea name=list rows=8 style=width:100% placeholder="Filtron OP617 410&#10;MANN W712/75 520"></textarea><div class=row><div><label>Минимальная наценка, %</label><input name=min value=25></div></div><button class="btn grad" style=margin-top:10px>Проверить</button></form></div>
      <div class=card><h2>Рейтинг поставщиков магазина</h2><p class=muted>По данным ABCP: вероятность поставки, срок, возвраты. Отказы и опоздания по реальным заказам добавим, когда подключим историю заказов.</p>
      <div class=tw><table><tr><th>#</th><th>Поставщик</th><th>Склад</th><th>Вероятность</th><th>Срок, ч</th><th>Возвраты</th><th>Балл</th></tr>${ranked.slice(0, 80).map((s, i) => `<tr><td>${i + 1}</td><td>${esc(s.name || s.supplier_id)}</td><td style=font-size:12px>${esc(s.description || '')}</td><td>${s.probability != null ? s.probability + '%' : '—'}</td><td>${s.delivery_hours ?? '—'}${s.max_hours ? '–' + s.max_hours : ''}</td><td>${s.returns ? 'да' : 'нет'}</td><td><b>${s.sc}</b></td></tr>`).join('')}</table></div></div>`));
  });
  app.post('/admin/lab/margin', requireAdmin, async (req, res) => {
    const min = Number(req.body.min) || 25;
    const items = String(req.body.list || '').split('\n').map(l => l.trim().split(/\s+/)).filter(t => t.length >= 2).slice(0, 300).map(t => { const cost = Number(String(t[t.length - 1]).replace(',', '.')); const hasCost = Number.isFinite(cost) && t.length >= 3; const number = hasCost ? t[t.length - 2] : t[t.length - 1]; return { brand: t.slice(0, hasCost ? -2 : -1).join(' '), number, cost: hasCost ? cost : null }; });
    const r = await bulk(items.map(x => ({ brand: x.brand, number: x.number }))).catch(() => []);
    const rows = items.map((x, i) => { const c = ((r[i] || {}).cards || [])[0] || {}; const mkt = Number(c.min_price) || null; const m = x.cost && mkt ? Math.round((mkt / x.cost - 1) * 100) : null; return { ...x, name: c.name, mkt, m, bad: m != null && m < min }; });
    res.send(page(req, 'маржа', `<div class=card><h2>Результат: порог ${min}%</h2><p>Ниже порога: <b style=color:#e0443a>${rows.filter(x => x.bad).length}</b> из ${rows.length}</p><div class=tw><table><tr><th>Деталь</th><th>Закупка</th><th>Рынок (мин.)</th><th>Наценка до рынка</th></tr>${rows.map(x => `<tr style="${x.bad ? 'background:#fdecea' : ''}"><td>${esc(x.brand)} ${esc(x.number)}<div class=muted style=font-size:12px>${esc(x.name || '')}</div></td><td>${rub(x.cost)}</td><td>${rub(x.mkt)}</td><td><b style="color:${x.bad ? '#e0443a' : '#1baf7a'}">${x.m != null ? x.m + '%' : '—'}</b></td></tr>`).join('')}</table></div><p><a href=/admin/lab/margin>Назад</a></p></div>`));
  });

  // ---------- 11. dead-stock exchange ----------
  app.get('/admin/lab/illiquid', requireAdmin, (req, res) => {
    const q = String(req.query.q || '').trim(), rows = q ? db.prepare("SELECT * FROM illiquid WHERE active=1 AND (number LIKE ? OR name LIKE ? OR brand LIKE ?) ORDER BY id DESC LIMIT 500").all('%' + q + '%', '%' + q + '%', '%' + q + '%') : db.prepare('SELECT * FROM illiquid WHERE active=1 ORDER BY id DESC LIMIT 500').all();
    res.send(page(req, 'неликвид', `<div class=card><h2>♻️ Обмен неликвидом</h2><p class=muted>Магазины выкладывают залежавшееся; на странице «Упущенный спрос» видно, кто это искал. Загрузка файлом: Excel или CSV с колонками бренд, номер, название, количество, цена.</p>
      <form method=post enctype=multipart/form-data><div class=row><div><label>Магазин</label><input name=shop required value=""></div><div><label>Файл</label><input type=file name=f accept=".xlsx,.csv" required></div></div><button class="btn grad" style=margin-top:10px>Загрузить</button></form></div>
      <div class=card><form><input name=q value="${esc(q)}" placeholder="Поиск по номеру, бренду, названию"></form><div class=tw style=margin-top:10px><table><tr><th>Магазин</th><th>Деталь</th><th>Кол-во</th><th>Цена</th><th>Добавлено</th></tr>${rows.map(r => `<tr><td>${esc(r.shop)}</td><td>${esc(r.brand || '')} ${esc(r.number)}<div class=muted style=font-size:12px>${esc(r.name || '')}</div></td><td>${r.qty || ''}</td><td>${rub(r.price)}</td><td>${esc(r.at.slice(0, 10))}</td></tr>`).join('') || '<tr><td colspan=5 class=muted>Пока пусто</td></tr>'}</table></div></div>`));
  });
  app.post('/admin/lab/illiquid', requireAdmin, up.single('f'), async (req, res) => {
    if (!req.file) return res.redirect('/admin/lab/illiquid');
    const items = await readPrice(req.file).catch(() => []), shop = String(req.body.shop || '').slice(0, 60);
    const ins = db.prepare('INSERT INTO illiquid (shop, brand, number, name, qty, price) VALUES (?,?,?,?,?,?)');
    db.transaction(() => { for (const x of items) ins.run(shop, x.brand, x.number, x.name, x.qty, x.price); })();
    res.redirect('/admin/lab/illiquid');
  });

  // ---------- 13. mechanics as field agents ----------
  const POINTS = { base: 10, fits: 5, notfits: 15, chinese: 10, vin: 5, photo: 5 };
  const CHINA = /chery|haval|geely|changan|exeed|omoda|jetour|tank|jac|faw|great wall|dongfeng|baic|gac|jaecoo|voyah|zeekr|li auto|kaiyi|livan|чери|хавал|джили|чанган|эксид|омода|джетур|танк|жак|фав|донгфенг|баик|livan/i;
  function scoreFit(f) { let p = POINTS.base + (f.fits === 0 ? POINTS.notfits : POINTS.fits); if (CHINA.test(f.car || '')) p += POINTS.chinese; if (f.vin) p += POINTS.vin; if (f.photo) p += POINTS.photo; return p; }
  app.get('/admin/lab/fitments', requireAdmin, (req, res) => {
    const rows = db.prepare('SELECT * FROM fitments ORDER BY id DESC LIMIT 300').all();
    const lb = db.prepare('SELECT who, max(service) service, sum(delta) pts, count(*) n FROM points GROUP BY who ORDER BY pts DESC LIMIT 30').all();
    res.send(page(req, 'механики', `<div class=card><h2>🧰 Механики — наши агенты</h2><p class=muted>Механики (пока только админы — для проверки) присылают в боте ALPARTA командой /fit фото детали, номер, машину или VIN и «подошла / не подошла». Здесь — проверка и баллы. Баллы: ${POINTS.base} за запись, +${POINTS.fits} «подошла», +${POINTS.notfits} «не подошла» с объяснением, +${POINTS.chinese} китайская машина, +${POINTS.vin} VIN, +${POINTS.photo} фото. Повторы фото отсекаются по отпечатку.</p></div>
      <div class=card><h3>Таблица баллов</h3>${lb.length ? lb.map(r => `<div class=row><span>${esc(r.service || r.who)}</span><b>${r.pts} баллов · ${r.n}</b></div>`).join('') : '<p class=muted>Пока пусто.</p>'}</div>
      <div class=card><h3>Записи (${rows.length})</h3><div class=tw><table><tr><th>Когда</th><th>Кто</th><th>Деталь</th><th>Машина</th><th>Итог</th><th>Фото</th><th>Статус</th><th></th></tr>${rows.map(f => `<tr><td>${esc(f.at.slice(0, 16))}</td><td>${esc(f.who_name || f.who)}<div class=muted style=font-size:12px>${esc(f.service || '')}</div></td><td>${esc(f.brand || '')} ${esc(f.number || '')}</td><td>${esc(f.car || '')}${f.vin ? '<div class=muted style=font-size:12px>' + esc(f.vin) + '</div>' : ''}</td><td>${f.fits === 1 ? '✅ подошла' : f.fits === 0 ? '❌ не подошла' : '—'}${f.comment ? '<div class=muted style=font-size:12px>' + esc(f.comment) + '</div>' : ''}</td><td>${f.photo ? `<a href="/admin/lab/fitphoto/${f.id}" target=_blank>фото</a>` : ''}</td><td>${esc(f.status)}${f.points ? ' · ' + f.points : ''}</td><td>${f.status === 'new' ? `<form method=post action=/admin/lab/fitments/${f.id} style=display:flex;gap:4px><button class="btn ghost sm" name=ok value=1>✓</button><button class="btn ghost sm" name=ok value=0>✕</button></form>` : ''}</td></tr>`).join('')}</table></div></div>`));
  });
  app.get('/admin/lab/fitphoto/:id', requireAdmin, (req, res) => { const f = db.prepare('SELECT photo FROM fitments WHERE id=?').get(Number(req.params.id)); if (!f || !f.photo) return res.status(404).end(); res.sendFile(path.join(PHOTOS, path.basename(f.photo))); });
  app.post('/admin/lab/fitments/:id', requireAdmin, (req, res) => {
    const f = db.prepare('SELECT * FROM fitments WHERE id=?').get(Number(req.params.id)); if (!f || f.status !== 'new') return res.redirect('/admin/lab/fitments');
    if (req.body.ok === '1') { const p = scoreFit(f); db.prepare("UPDATE fitments SET status='принято', points=? WHERE id=?").run(p, f.id); db.prepare('INSERT INTO points (who, service, delta, reason, ref) VALUES (?,?,?,?,?)').run(f.who, f.service || f.who_name, p, 'запись о посадке детали', f.id); }
    else db.prepare("UPDATE fitments SET status='отклонено' WHERE id=?").run(f.id);
    res.redirect('/admin/lab/fitments');
  });

  // ---------- pending product decisions ----------
  for (const [k, t, body] of [['mobile', '📱 Мобильная версия сайта на ABCP', 'Что можно сделать: свою тему для сайта на ABCP — быстрый мобильный каталог, подбор по VIN и машине, крупная кнопка консультанта, корзина в один экран. ABCP позволяет менять шаблон и стили через «Внешний вид и контент». Нужно решение: делаем ли тему как продукт (цена 20–40 тыс. ₽ за установку), и на каком магазине пилот. Нужен доступ к шаблонам ABCP пилотного магазина.'], ['phone', '☎️ ИИ на телефоне', 'Как устроено: номер у оператора телефонии с голосовым роботом (Voximplant, Zadarma, Mango, Exolve), распознавание речи → наш консультант → синтез речи; по запросу — подбор в Telegram/MAX. Нужно решение: оператор и номер (платно, от 1–3 тыс. ₽ в месяц плюс минуты), и на каком магазине пилот.']])
    app.get('/admin/lab/' + k, requireAdmin, (req, res) => res.send(page(req, t, `<div class=card><h2>${t}</h2><p>${body}</p></div>`)));

  // ---------- for the bot: same tools on a private address (loopback only, bot link secret) ----------
  const botOnly = (req, res, next) => { const ip = String(req.socket.remoteAddress || ''); if (!/^(::ffff:)?127\.0\.0\.1$|^::1$/.test(ip) || req.get('x-link-secret') !== process.env.BOT_LINK_SECRET) return res.status(404).end(); next(); };
  const express = require('express');
  app.post('/api/lab/photo', botOnly, express.raw({ type: '*/*', limit: '12mb' }), async (req, res) => { try { const r = await photoPick(req.body, String(req.query.what || ''), 'bot' + (req.query.uid || '')); res.json({ ok: true, ids: r.ids, reply: r.ans && r.ans.reply, cards: r.ans && r.ans.cards }); } catch (e) { res.json({ ok: false, error: e.message }); } });
  app.post('/api/lab/service', botOnly, express.json(), async (req, res) => { try { const r = await serviceOrder(String(req.body.text || '').slice(0, 300), 'bot' + req.body.uid); res.json({ ok: true, reply: r.ans.reply, cards: r.ans.cards, works: r.works }); } catch (e) { res.json({ ok: false, error: e.message }); } });
  app.post('/api/lab/fit', botOnly, express.raw({ type: '*/*', limit: '12mb' }), async (req, res) => {
    try {
      const m = JSON.parse(decodeURIComponent(String(req.get('x-fit') || '%7B%7D'))), buf = req.body && req.body.length ? req.body : null;
      let photo = null, hash = null;
      if (buf) { hash = crypto.createHash('sha256').update(buf).digest('hex'); const dup = db.prepare('SELECT id FROM fitments WHERE photo_hash=?').get(hash); if (dup) return res.json({ ok: false, error: 'Это фото уже присылали (запись №' + dup.id + ').' }); photo = hash.slice(0, 24) + '.jpg'; fs.writeFileSync(path.join(PHOTOS, photo), buf); }
      const vin = (String(m.text || '').toUpperCase().match(/\b[A-HJ-NPR-Z0-9]{17}\b/) || [])[0] || null;
      const fits = /не\s*подош|не\s*встал|не\s*подходит|❌/i.test(m.text || '') ? 0 : /подош|встал|подходит|✅/i.test(m.text || '') ? 1 : null;
      const num = (String(m.text || '').match(/\b[A-Z0-9][A-Z0-9-]{3,}[0-9][A-Z0-9-]*\b/i) || [])[0] || null;
      const r = db.prepare('INSERT INTO fitments (who, who_name, service, number, car, vin, fits, comment, photo, photo_hash) VALUES (?,?,?,?,?,?,?,?,?,?)').run(String(m.uid), String(m.name || '').slice(0, 60), String(m.service || '').slice(0, 80), num && num !== vin ? num : null, String(m.text || '').replace(vin || '§', '').slice(0, 120), vin, fits, String(m.text || '').slice(0, 500), photo, hash);
      res.json({ ok: true, id: r.lastInsertRowid, fits, vin, num, points: scoreFit({ fits, car: m.text, vin, photo }) });
      tgNotify(`🧰 Механик прислал посадку №${r.lastInsertRowid}: ${String(m.text || '').slice(0, 120)}${photo ? ' (+фото)' : ''}. Проверить: /admin/lab/fitments`).catch(() => {});
    } catch (e) { res.json({ ok: false, error: e.message }); }
  });
  // "SEO for an ABCP shop" service: audit and optimization pack (separate file)
  require('./lab_seo')(app, { requireAdmin, esc, page, db, deepseek, bulk, applic, analogs, attrs, readPrice });
};
