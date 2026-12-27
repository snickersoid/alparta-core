// Self-service connection of the AI consultant from the customer account.
// The customer enables the trial consultant on their own: gets a key and widget code, step-by-step instructions for their platform,
// can change the site address and connect their own prices and stock through the parts-shop platform API (access is verified before saving).
// Widget settings live in the consultant service: widget_shops.json under WIDGET_DATA_DIR (re-read every 30 s),
// platform API credentials are in widget_shop_secrets.json (mode 600). Without credentials the shop works in 'foreign' mode: lookup and analogs
// come from our database, while price and stock are left for the manager to confirm (our own shop prices are never shown on a third-party site).
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { execFile } = require('child_process');
const dns = require('dns').promises, net = require('net');
// Audit: the feed URL is downloaded by our server, so loopback, private and service ranges are blocked (SSRF); per-user attempt limit
const privIp = ip => {
  if (net.isIPv6(ip)) { const l = ip.toLowerCase(); if (l.startsWith('::ffff:')) return privIp(l.slice(7)); return l === '::' || l === '::1' || /^f[cd]/.test(l) || /^fe[89ab]/.test(l); }
  const p = ip.split('.').map(Number); if (p.length !== 4 || p.some(x => !(x >= 0 && x <= 255))) return true;
  return p[0] === 0 || p[0] === 10 || p[0] === 127 || (p[0] === 100 && p[1] >= 64 && p[1] <= 127) || (p[0] === 169 && p[1] === 254) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) || (p[0] === 192 && p[1] === 0 && p[2] === 0) || (p[0] === 198 && (p[1] === 18 || p[1] === 19)) || p[0] >= 224;
};
async function publicHost(host) {
  host = String(host).replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (net.isIP(host)) return !privIp(host);
  try { const r = await dns.lookup(host, { all: true }); return r.length > 0 && r.every(x => !privIp(x.address)); } catch { return false; }
}
const _lim = new Map();
const limited = (key, max, win) => { const now = Date.now(), a = (_lim.get(key) || []).filter(t => now - t < win); a.push(now); _lim.set(key, a); return a.length > max; };
const DATA_DIR = process.env.WIDGET_DATA_DIR || './data/consultant';
const SHOPS = DATA_DIR + '/widget_shops.json';
const SECRETS = DATA_DIR + '/widget_shop_secrets.json';
const EGRESS = process.env.WIDGET_EGRESS_URL || '';
const INTERNAL_URL = process.env.WIDGET_INTERNAL_URL || '';
const INTERNAL_TOKEN_FILE = process.env.WIDGET_INTERNAL_TOKEN_FILE || DATA_DIR + '/internal_token';
const BUILDER = require('./widget_builder')({ readJson: (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } }, SHOPS, SECRETS, EGRESS, publicHost, limited });   // widget builder v2; egress to the platform API goes through a dedicated proxy, since a direct connection responds poorly
let FRANCH = null;   // MULTIFRANCH: offices of the franchise network (franchise_card.js)
const franch = () => FRANCH || (FRANCH = require('./franchise_card')({ readJson, writeJson, SHOPS, SECRETS, abcpCheck }));
const P30 = require('./promised30');   // 'promised a month' in outreach -> 30 days
const dayWord = n => (n % 10 === 1 && n % 100 !== 11) ? 'день' : ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) ? 'дня' : 'дней';   // TRIAL3: '3 days', '30 days'
const TRIAL_DAYS = require('./trial_config').daysFor('consultant');   // length comes from trial_config.js; a partner promo (users.promo_trial_days) may only lengthen it

const readJson = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } };
function writeJson(f, data, mode) {   // via a temporary file: the consultant re-reads the file every 30 seconds
  const tmp = f + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { mode: mode || 0o600 });   // shop settings files must not be readable by other users
  try { fs.chmodSync(tmp, fs.statSync(f).mode & 0o777); } catch { /* the file does not exist yet: keep mode */ }   // keep the permissions and ACL of the previous file
  fs.renameSync(tmp, f);   // NOTE: this line used to end up inside the comment above, so no shop settings save ever reached the file
}
function normSite(s) {
  s = String(s || '').trim(); if (!s) return null; if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try { const u = new URL(s); if (!/\./.test(u.hostname)) return null; return 'https://' + u.hostname.replace(/^www\./, ''); } catch { return null; }
}
const origins = site => { const h = new URL(site).hostname; return ['https://', 'http://'].flatMap(p => [p + h, p + 'www.' + h]).concat(['https://alparta.ru']); };
const PLATFORMS = ['ABCP', '1С-Битрикс', 'Tilda', 'WordPress', 'Bazon', 'Своя разработка', 'Другая'];
const fmt = d => new Date(d).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });

// block 'Connect the platform API': why, how it looks with and without the API (live consultant answers), where to get the data, the form
// block 'Your shop assortment': the consultant first searches the shop feed (its stock and chosen suppliers)
const FEEDS = DATA_DIR + '/shop_feeds.json';
// Do not show the customer the technical loader error (commands, paths, internal addresses). Details go to logs/feeds.log and the admin notification.
// The reason is shown only if the shop can fix it itself (the link answers 4xx, zip, empty feed).
function feedReason(e) {
  e = String(e || '');
  if (/^скачивание|curl|127\.0\.0\.1|\/tmp\//.test(e)) return '';
  const m = e.match(/выгрузка ответила (\d+)/); if (m) { const c = Number(m[1]); return c === 404 || c === 410 ? 'ссылка на выгрузку больше не открывается (ошибка ' + c + ')' : c >= 400 && c < 500 ? 'сайт с выгрузкой не отдал файл (ошибка ' + c + ')' : ''; }
  if (/zip|почти нет позиций/.test(e)) return e.replace(/\s*\(\d+\)$/, '');
  return '';
}
function feedNextRun() {   // cron load_feeds: 20 1,4,7,10,13,16,19 * * * in server time (Europe/Berlin)
  const hm = (d, tz) => new Intl.DateTimeFormat('ru-RU', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  let t = Math.ceil(Date.now() / 300000) * 300000;
  for (let i = 0; i < 300; i++, t += 300000) { const [h, m] = hm(new Date(t), 'Europe/Berlin').split(':').map(Number); if (m === 20 && [1, 4, 7, 10, 13, 16, 19].includes(h)) return hm(new Date(t), 'Europe/Moscow'); }
  return 'ближайшие часы';
}
function feedCard(key, esc) {
  let f = null; try { f = JSON.parse(fs.readFileSync(FEEDS, 'utf8'))[String(key).slice(0, 12)] || null; } catch {}
  const when = d => d ? new Date(d).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  const status = !f ? `<div class=hint style="border-color:#f3d79a;background:#fff8ea"><b>Ассортимент не подключён.</b> Консультант ищет по общему каталогу и может предложить деталь, которой нет у вас, вместо той, что лежит у вас на складе.</div>`
    : f.error && !f.count ? `<div class=hint style="border-color:#f1c7c4;background:#fdf1f0"><b>Выгрузка пока не загрузилась${f.failed ? ' (' + when(f.failed) + ')' : ''}.</b> ${feedReason(f.error) ? esc(feedReason(f.error)) + '. Проверьте ссылку и формат выгрузки.' : 'Сайт с выгрузкой не ответил вовремя.'} Повторим автоматически в ${feedNextRun()} по Москве. Если ошибка повторится, мы уже в курсе.</div>`
    : f.count && f.error ? `<div class=hint style="border-color:#f3d79a;background:#fff8ea"><b>✓ Ассортимент подключён:</b> ${Number(f.count).toLocaleString('ru-RU')} позиций.<br>Последняя попытка обновления не удалась${f.failed ? ' (' + when(f.failed) + ')' : ''}${feedReason(f.error) ? ': ' + esc(feedReason(f.error)) : ''}. Работаем на прошлой выгрузке от ${when(f.loaded)}, повторим автоматически в ${feedNextRun()} по Москве. Если ошибка повторится, мы уже в курсе.</div>`
    : f.count ? `<div class=hint style="border-color:#bfe8d1;background:#effaf4"><b>✓ Ассортимент подключён:</b> ${Number(f.count).toLocaleString('ru-RU')} позиций, обновлено ${when(f.loaded)}. Обновляется автоматически каждые 3 часа.</div>`
    : `<div class=hint><b>Загружаем выгрузку…</b> Обычно это 1–2 минуты. Обновите страницу.</div>`;
  return `<div class=card id=feed><h2 style=margin-top:0>Ассортимент вашего магазина</h2>${status}
  <p><b>Это главное, что поднимает продажи через консультанта.</b> Покупатель спрашивает деталь, и консультант первым предлагает то, что лежит у вас и отгрузится сегодня, с вашей ценой и ссылкой на товар. Меньше ответов «уточнит менеджер», меньше покупателей, ушедших к конкурентам, больше заказов прямо из окна консультанта.</p>
  <p>Дайте консультанту список того, что вы хотите продавать в первую очередь: ваш склад и склады ближайших партнёров. Тогда на вопрос «глушитель 2170 приора» он первым предложит глушитель, который лежит у вас, а не случайный из каталога.</p>
  <div class="grid g2" style=margin:10px 0>
    <div style="border:1px solid #f1c7c4;border-radius:14px;padding:12px;font-size:13.5px"><b style=color:#e0443a>Без выгрузки</b><br>«глушитель 2170 приора» → Atiho 90721S из общего каталога, срок 6 ч.</div>
    <div style="border:1px solid #bfe8d1;border-radius:14px;padding:12px;font-size:13.5px"><b style=color:#12a660>С выгрузкой</b><br>«глушитель 2170 приора» → Trialli EMM0121, 2 612 ₽, <b>на вашем складе, сегодня</b>, и подсказка, что EMM0122 — это хэтчбек.</div>
  </div>
  <h3>Как сделать выгрузку в ABCP</h3>
  <ol style="line-height:1.7;margin:6px 0 10px;padding-left:20px">
    <li>В панели <a href=https://cp.abcp.ru target=_blank rel=noopener>cp.abcp.ru</a> слева откройте <b>«Экспорт прайсов»</b> и нажмите <b>«Добавить прайс»</b>.</li>
    <li>Выберите свой склад и поставщиков, которых хотите продавать в первую очередь, и профиль цен для покупателей (обычно «Гость» или «Розница»).</li>
    <li>Формат — <b>YML (Яндекс Маркет)</b> или CSV, без архива. Включите <b>автогенерацию</b> раз в сутки и поставьте её <b>на ночь</b>, например на 03:00: так она бесплатна (см. ниже).</li>
    <li>Когда выгрузка соберётся, скопируйте <b>ссылку на файл</b> (значок ссылки рядом с «скачать», вида <code>ваш-сайт.ru/get_price?p=…</code>) и вставьте ниже.</li>
  </ol>
  <h3>Сколько стоит выгрузка в ABCP</h3>
  <div class=hint style="line-height:1.65">
    <div>🌙 <b>С 17:00 до 06:00 по Москве — бесплатно.</b> В это время ABCP собирает выгрузки без доплаты.</div>
    <div>☀️ <b>С 06:00 до 17:00 — платно сверх лимита тарифа:</b> ABCP берёт 101 ₽ за каждый миллион строк.</div>
    <div>⏰ Ставьте автогенерацию на ночь, например на 03:00. Мы забираем файл каждые 3 часа, так что утром консультант уже знает свежее наличие.</div>
    <div>📦 Не включайте всех поставщиков подряд: это миллионы строк. Достаточно своего склада и 2–3 ближайших партнёров, обычно это 10–50 тысяч позиций.</div>
  </div>
  <form method=post action=/lk/consultant/feed><div class=row><div style=flex:1><label>Ссылка на выгрузку</label><input name=url required placeholder="https://ваш-сайт.ru/get_price?p=..." value=""></div></div>
  <p class=muted style=font-size:13px>Ссылка нужна только консультанту: мы забираем файл раз в сутки и ищем по нему детали для ваших покупателей.</p>
  <button class="btn grad">${f ? 'Обновить ссылку и загрузить' : 'Подключить ассортимент'}</button></form></div>`;
}
function abcpCompare(sec, esc) {
  const bub = (who, text, bad) => `<div style="display:flex;gap:8px;margin:6px 0"><div style="flex:none;width:26px;height:26px;border-radius:50%;background:${bad ? '#fde8e7' : '#e3f6ec'};display:flex;align-items:center;justify-content:center;font-size:13px">${who}</div><div style="background:#f3f5f9;border-radius:12px;padding:8px 11px;font-size:13.5px;line-height:1.45">${text}</div></div>`;
  const q = t => `<div style="text-align:right;margin:6px 0"><span style="background:#2a78d6;color:#fff;border-radius:12px;padding:7px 11px;font-size:13.5px;display:inline-block">${t}</span></div>`;
  const status = sec
    ? `<div class=hint style="border-color:#bfe8d1;background:#effaf4"><b>✓ API ABCP подключён</b> (${esc(sec.host)}). Консультант называет ваши цены, наличие и сроки по складам. Чтобы сменить доступ, заполните форму ниже заново.</div>`
    : `<div class=hint style="border-color:#f3d79a;background:#fff8ea"><b>⚠️ API ABCP не подключён.</b> Консультант подбирает детали и аналоги, но не видит ваших цен и наличия и на каждый вопрос отправляет покупателя к менеджеру. Подключите API — это 3 минуты, и консультант начнёт продавать сам.</div>`;
  return `<div class=card id=abcp><h2 style=margin-top:0>Цены и наличие вашего магазина</h2>${status}
  <div class="grid g2" style=margin-top:14px>
    <div style="border:1px solid #f1c7c4;border-radius:14px;padding:12px"><b style=color:#e0443a>Без API ABCP</b>${q('mann w753')}${bub('🤖', 'MANN W753 — масляный фильтр на Renault Logan, Sandero, Duster. <b>Цену и наличие уточнит менеджер</b> магазина.', true)}<div class=muted style=font-size:12.5px>Покупатель уходит ждать менеджера или к конкуренту.</div></div>
    <div style="border:1px solid #bfe8d1;border-radius:14px;padding:12px"><b style=color:#12a660>С API ABCP</b>${q('mann w753')}${bub('🤖', 'MANN-FILTER W753 — <b>580 ₽, в наличии 5 шт., забрать сегодня</b> на складе пр-т Победы. Есть ещё 4 предложения от 580 до 720 ₽. <u>Положить в корзину</u>', false)}<div class=muted style=font-size:12.5px>Покупатель сразу видит цену и срок и кладёт в корзину.</div></div>
  </div>
  <h3 style=margin-top:18px>Где взять данные для API</h3>
  <ol style="line-height:1.7;margin:6px 0 10px;padding-left:20px">
    <li>Откройте панель управления вашего магазина ABCP: <a href=https://cp.abcp.ru target=_blank rel=noopener>cp.abcp.ru</a>.</li>
    <li>Слева нажмите <b>«Настройка»</b>.</li>
    <li>В списке настроек откройте <b>«Данные для доступа к API»</b> (в колонке со SMS, Telegram, WhatsApp).</li>
    <li>Скопируйте три значения из блока <b>«API-администратор»</b>: <b>Хост</b>, <b>Логин</b> и <b>MD5-пароль</b> — и вставьте их в форму ниже.</li>
  </ol>
  <p class=muted style=font-size:13px>Это не логин и пароль от панели — в разделе API свои данные. Если ABCP не пустит запрос, проверьте, что доступ к API не ограничен по IP-адресам, или добавьте адрес <b>EDGE_SERVER_IP</b>.</p>
  <form method=post action=/lk/consultant/abcp><div class=row><div><label>Хост</label><input name=host required placeholder="abcp1234.public.api.abcp.ru"></div><div><label>Логин</label><input name=login required autocomplete=off placeholder="api@..."></div><div><label>MD5-пароль</label><input name=password required autocomplete=off placeholder="32 знака из раздела API"></div></div>
  <p class=muted style=font-size:13px>Перед сохранением проверим доступ одним запросом. Доступ используется только для подбора: консультант ищет цены и наличие и ничего не меняет в вашем магазине.</p>
  <button class="btn grad">${sec ? 'Обновить доступ' : 'Подключить цены и наличие'}</button></form>${sec ? priceUserCard(sec, esc) : ''}</div>`;
}
// Under the platform API administrator, purchase prices are returned. A separate buyer with a retail profile is used for the prices in answers.
function priceUserCard(sec, esc) {
  const on = !!(sec.price_login && sec.price_md5);
  return `<div id=priceuser style="margin-top:22px;border-top:1px solid #e6e9f0;padding-top:16px"><h3 style=margin-top:0>Какие цены видит покупатель</h3>
  ${on ? `<div class=hint style="border-color:#bfe8d1;background:#effaf4"><b>✓ Цены берутся под покупателем ${esc(sec.price_login)}.</b> Консультант называет цены его профиля. Заказы, гараж и вход покупателей идут через API-администратора, как раньше.</div>`
       : `<div class=hint style="border-color:#f3d79a;background:#fff8ea">Сейчас цены берутся под API-администратором. У многих магазинов ABCP в этом случае показывает <b>закупочные цены</b>, без наценки.</div>`}
  <p style="line-height:1.6">Создайте в панели ABCP обычного покупателя, например <b>consultant@ваш-сайт</b>, и поставьте ему тот профиль цен, что у покупателей на сайте. Укажите ниже его логин и пароль, с которыми он входит на сайт. Консультант будет называть цены этого профиля, а заказы и вход покупателей останутся на API-администраторе.</p>
  <form method=post action=/lk/consultant/abcp-price><div class=row><div><label>Логин покупателя</label><input name=login autocomplete=off placeholder="consultant@ваш-сайт" value="${esc(sec.price_login || '')}"></div><div><label>Пароль</label><input name=password type=password autocomplete=new-password placeholder="${on ? 'оставьте пустым, чтобы не менять' : 'пароль покупателя'}"></div></div>
  <p class=muted style=font-size:13px>Проверим доступ одним запросом. Чтобы вернуть цены администратора, очистите логин и сохраните.</p>
  <button class="btn ghost">${on ? 'Обновить покупателя' : 'Брать цены под этим покупателем'}</button></form></div>`;
}
function abcpCheck(host, login, md5) {
  return new Promise(res => {
    const u = `https://${host}/search/brands?number=OC90&userlogin=${encodeURIComponent(login)}&userpsw=${md5}`;
    execFile('curl', ['-s', '-m', '25', '-x', EGRESS, '-w', '\n%{http_code}', u], { timeout: 30000 }, (err, out) => {
      if (err) return res({ ok: false, why: 'ABCP не ответил, попробуйте через минуту' });
      const i = String(out).lastIndexOf('\n'), body = String(out).slice(0, i), code = Number(String(out).slice(i + 1));
      if (code === 418) return res({ ok: false, why: 'ABCP не пускает запрос: в панели выключен доступ к API или он ограничен по IP-адресам (добавьте адрес EDGE_SERVER_IP)' });
      if (code === 401 || code === 403) return res({ ok: false, why: 'логин или MD5-пароль не подошли — скопируйте их из раздела «Данные для доступа к API» ещё раз' });
      try { const d = JSON.parse(body); if (d && d.errorCode !== undefined) return res({ ok: false, why: (d.errorMessage || 'ошибка') + ' (' + d.errorCode + ')' }); return res({ ok: true }); }
      catch { return res({ ok: false, why: code ? `ABCP ответил кодом ${code}: проверьте адрес API` : 'не удалось связаться с этим адресом' }); }
    });
  });
}

function instructions(platform, code, esc) {
  const ABCP = `<ol><li>Откройте панель управления ABCP вашего магазина.</li><li>Перейдите в раздел <b>«Внешний вид и контент»</b>.</li><li>Найдите инфоблок <b>bodyScripts</b> (скрипты внизу страницы) и откройте его.</li><li>Вставьте код в конец содержимого, ничего не удаляя, и сохраните.</li><li>Откройте свой сайт: через несколько секунд в правом нижнем углу появится кнопка консультанта.</li></ol>`;
  const BITRIX = `<ol><li>В админке Битрикса откройте шаблон сайта: «Настройки» → «Настройки продукта» → «Сайты» → «Шаблоны сайтов».</li><li>Откройте файл <b>footer.php</b> вашего шаблона.</li><li>Вставьте код перед строкой <code>&lt;/body&gt;</code> и сохраните.</li><li>Сбросьте кэш («Настройки» → «Автокэширование» → «Очистить»), откройте сайт.</li></ol>`;
  const TILDA = `<ol><li>Откройте проект в Tilda → «Настройки сайта» → «Ещё» → «HTML-код для вставки внутрь BODY» (или блок T123 на нужных страницах).</li><li>Вставьте код и сохраните.</li><li>Нажмите «Опубликовать все страницы» и откройте сайт.</li></ol>`;
  const WP = `<ol><li>В админке WordPress установите плагин вставки кода (например, WPCode) или откройте «Внешний вид» → «Редактор тем» → <b>footer.php</b>.</li><li>Вставьте код в раздел «Footer» плагина или перед <code>&lt;/body&gt;</code> в footer.php.</li><li>Сохраните и откройте сайт.</li></ol>`;
  const BAZON = `<ol><li>Откройте управление магазином в Bazon → настройки сайта, раздел со скриптами (там же, где стоят обратный звонок и счётчики).</li><li>Добавьте код в блок скриптов для всех страниц и сохраните.</li><li>Откройте сайт: справа внизу появится кнопка консультанта.</li></ol><p>У Bazon нет открытого API, поэтому цены и наличие консультант берёт из выгрузки склада (YML, XML или Excel): пришлите файл нам. Подробная инструкция: <a href=/help/connect/bazon/ target=_blank rel=noopener>alparta.ru/help/connect/bazon</a></p>`;
  const ANY = `<ol><li>Передайте код разработчику сайта или откройте шаблон сайта сами.</li><li>Вставьте строку перед закрывающим тегом <code>&lt;/body&gt;</code> на всех страницах.</li><li>Опубликуйте изменения и откройте сайт.</li></ol>`;
  const map = { 'ABCP': ABCP, '1С-Битрикс': BITRIX, 'Tilda': TILDA, 'WordPress': WP, 'Bazon': BAZON };
  const tabs = PLATFORMS.filter(p => p !== 'Другая').map(p => `<details${p === platform || (!map[platform] && p === 'Своя разработка') ? ' open' : ''} style="margin-top:8px"><summary style=cursor:pointer><b>${esc(p)}</b></summary>${map[p] || ANY}</details>`).join('');
  return `<pre class=code id=wcode>${esc(code)}</pre><p><button class="btn ghost sm" type=button data-copy=wcode>Скопировать код</button></p><h3 style=margin-top:18px>Куда вставить</h3>${tabs}
  <p class=muted style=margin-top:12px>Код безопасен: он только показывает кнопку консультанта и не меняет ничего на сайте. Окно работает только на вашем домене.</p>`;
}


// ---------- widget builder (maximum customisation without code changes) ----------
// All widget theme fields: colors, labels, icon, glare, rounding, position, greeting, quick buttons,
// popup hint and per-page hints. Saving writes to widget_shops.json - the widget on the customer site
// picks up the new look within 30 seconds without code changes.
const NCHIP = 12, NPT = 10;   // limit of quick-button rows and per-page hints
function designHtml(key, esc, action = '/lk/consultant/design') {   // builder v2 lives in widget_builder.js
  return BUILDER.designHtml(key, esc, { action, statsUrl: action.startsWith('/admin/widgets/') ? action + '/fx-stats' : '/lk/consultant/fx-stats', ordPrefix: action.startsWith('/admin/widgets/') ? action : '/lk/consultant' });
}
function saveDesign(shop, b, key) { return BUILDER.saveDesign(shop, b, key ? BUILDER.canLogin(key) : false); }

// ---------- consultant settings: working hours and hiding part numbers ----------
// Fields are written to widget_shops.json: workHours {tz, days {"1".."7": {from,to}|null}, textOpen, textClosed} and hideNumbers.
// The consultant service picks them up within 30 seconds. Without workHours and hideNumbers the behaviour is unchanged.
const WD_NAMES = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
const TZS = [['Europe/Kaliningrad', 'Калининград (МСК−1)'], ['Europe/Moscow', 'Москва (МСК)'], ['Europe/Samara', 'Самара (МСК+1)'], ['Asia/Yekaterinburg', 'Екатеринбург (МСК+2)'], ['Asia/Omsk', 'Омск (МСК+3)'],
  ['Asia/Krasnoyarsk', 'Красноярск (МСК+4)'], ['Asia/Irkutsk', 'Иркутск (МСК+5)'], ['Asia/Yakutsk', 'Якутск (МСК+6)'], ['Asia/Vladivostok', 'Владивосток (МСК+7)'], ['Asia/Magadan', 'Магадан (МСК+8)'],
  ['Asia/Kamchatka', 'Камчатка (МСК+9)'], ['Europe/Minsk', 'Минск'], ['Asia/Almaty', 'Алма-Ата']];
const DEF_HOURS = { 1: ['09:00', '19:00'], 2: ['09:00', '19:00'], 3: ['09:00', '19:00'], 4: ['09:00', '19:00'], 5: ['09:00', '19:00'], 6: ['10:00', '16:00'], 7: null };
const T_OK = t => /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(t || '').trim());
const T_PAD = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(t).trim()); return m ? m[1].padStart(2, '0') + ':' + m[2] : t; };
function hoursSummary(shop) {   // e.g. 'Mon-Fri 9:00-19:00, Sat 10:00-16:00, Sun closed' or ''
  const w = shop && shop.workHours; if (!w || !w.days) return '';
  const nm = ['', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'], sig = d => { const x = w.days[d]; return x && T_OK(x.from) && T_OK(x.to) ? String(x.from).replace(/^0/, '') + '–' + String(x.to).replace(/^0/, '') : 'выходной'; };
  if (![1, 2, 3, 4, 5, 6, 7].some(d => sig(d) !== 'выходной')) return '';
  const out = []; let d = 1; while (d <= 7) { let e = d; while (e < 7 && sig(e + 1) === sig(d)) e++; out.push((e > d ? nm[d] + '–' + nm[e] : nm[d]) + ' ' + sig(d)); d = e + 1; }
  return out.join(', ');
}
// CATALOG-SITE: 'the site has a vehicle catalog'. Empty = the consultant detects it itself (catalog_site.json), true/false = manual override.
function catalogAuto(shop) {
  try { const h = new URL(shop.site).host.toLowerCase(); const e = readJson(DATA_DIR + '/catalog_site.json', {})[h]; return e ? { ok: !!e.ok, why: e.why || '' } : null; } catch { return null; }
}
function catalogFieldset(shop, esc) {
  const a = catalogAuto(shop), man = typeof shop.siteCatalog === 'boolean' ? shop.siteCatalog : null;
  const now = a ? (a.ok ? 'каталог найден' : 'каталога нет') : 'ещё не проверяли, проверим при первом вопросе по VIN';
  return `<fieldset><legend>Каталог на сайте</legend>
  <label class=sw><input type=checkbox name=siteCatalog ${man === null ? (a && !a.ok ? '' : 'checked') : (man ? 'checked' : '')}><span>На сайте есть каталог запчастей по VIN<span class="muted sub">Если галочка стоит, консультант может давать ссылку на оригинальный каталог вашего сайта по VIN. Если снята, ссылку не даёт: сам определяет машину по VIN и подбирает детали. Сейчас определено автоматически: ${esc(now)}${a && a.why ? ' (' + esc(a.why) + ')' : ''}.</span></span></label>
  <label class=sw style=margin-top:10px><input type=checkbox name=catalogAuto ${man === null ? 'checked' : ''}><span>Определять автоматически<span class="muted sub">Проверяем страницу каталога на вашем сайте раз в сутки. Снимите, чтобы галочка выше действовала как есть.</span></span></label>
  </fieldset>`;
}
function settingsHtml(key, esc, action = '/lk/consultant/settings') {
  const shop = readJson(SHOPS, {})[key] || {}, w = shop.workHours, on = !!hoursSummary(shop);
  const day = d => { const x = on ? (w.days && w.days[d]) : (DEF_HOURS[d] ? { from: DEF_HOURS[d][0], to: DEF_HOURS[d][1] } : null); return x && T_OK(x.from) && T_OK(x.to) ? { off: false, from: T_PAD(x.from), to: T_PAD(x.to) } : { off: true, from: DEF_HOURS[1][0], to: DEF_HOURS[1][1] }; };
  const tz = (w && w.tz) || 'Europe/Moscow';
  return `<div class=card id=settings><h2>Настройки консультанта</h2><p class=muted>Подстройте консультанта под ваш магазин. Изменения действуют сразу, перезапускать и менять код на сайте не нужно.</p>
  <style>#sform fieldset{border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin:0 0 14px}#sform legend{font-weight:800;padding:0 6px}
  #sform .wd{max-width:560px;display:grid;grid-template-columns:minmax(110px,1fr) auto 150px 150px;justify-content:start;gap:8px 10px;align-items:center;padding:7px 0;border-top:1px solid var(--line)}#sform .wd:first-of-type{border-top:0}
  #sform .wd b{font-weight:700}#sform .wd label.off{display:flex;align-items:center;gap:6px;margin:0;font-weight:500;white-space:nowrap}#sform .wd input[type=time]{width:100%;min-width:0}
  #sform .wd.isoff input[type=time]{opacity:.35}#sform .sw{display:flex;gap:12px;align-items:flex-start;margin:0;font-weight:600;cursor:pointer}#sform .sw input{margin-top:3px;flex:none;width:20px;height:20px}
  #sform .sub{font-weight:400;display:block;margin-top:2px}
  @media(max-width:560px){#sform .wd{grid-template-columns:1fr 1fr;grid-template-areas:"n o" "f t"}#sform .wd b{grid-area:n}#sform .wd label.off{grid-area:o;justify-self:end}#sform .wd .f{grid-area:f}#sform .wd .t{grid-area:t}}</style>
  <form method=post action=${action} id=sform>
  <fieldset><legend>Время работы магазина</legend>
  <label class=sw><input type=checkbox name=workOn id=workOn ${on ? 'checked' : ''}><span>Консультант знает время работы<span class="muted sub">Когда он передаёт вопрос менеджеру или принимает заявку, он говорит, когда менеджер ответит: в рабочее время «скоро», в нерабочее — «когда магазин откроется». На вопрос «до скольки работаете» отвечает по этому расписанию.</span></span></label>
  <div id=wbox style="margin-top:12px">
  ${[1, 2, 3, 4, 5, 6, 7].map(d => { const x = day(d); return `<div class="wd${x.off ? ' isoff' : ''}"><b>${WD_NAMES[d - 1]}</b><label class=off><input type=checkbox name=d${d}_off ${x.off ? 'checked' : ''}> выходной</label><span class=f><input type=time name=d${d}_from value="${x.from}" aria-label="${WD_NAMES[d - 1]}, с"></span><span class=t><input type=time name=d${d}_to value="${x.to}" aria-label="${WD_NAMES[d - 1]}, до"></span></div>`; }).join('')}
  <div class=row style=margin-top:12px><div><label>Часовой пояс магазина</label><select name=tz>${TZS.map(([v, n]) => `<option value="${v}"${v === tz ? ' selected' : ''}>${n}</option>`).join('')}</select></div></div>
  <label>Что говорить в рабочее время (необязательно)</label><input name=textOpen maxlength=200 value="${esc((w && w.textOpen) || '')}" placeholder="Менеджер ответит в течение рабочего дня">
  <label>Что говорить в нерабочее время (необязательно)</label><input name=textClosed maxlength=200 value="${esc((w && w.textClosed) || '')}" placeholder="Менеджер ответит, когда магазин откроется: {когда}">
  <p class=muted style=font-size:12.5px;margin:6px 0 0>В тексте можно написать <code>{когда}</code>, оно заменится на «завтра с 9:00» или «в понедельник с 9:00». Оставьте поля пустыми, чтобы консультант говорил сам, как в подсказках.</p>
  </div></fieldset>
  <fieldset id=contactmode><legend>Как покупатель оставляет контакт</legend>
  ${[['any', 'Любой контакт (как сейчас)', 'телефон или почта, в окне и в чате'], ['phone_messenger', 'Телефон или мессенджер', 'номер телефона либо Telegram, WhatsApp, MAX; почту консультант не просит'], ['phone', 'Только телефон', 'в форме «Позвать менеджера» поле только под номер телефона (+7, с проверкой), консультант просит только номер, заявка без телефона не создаётся']].map(([v, t, h]) => `<label class=sw style="margin:6px 0"><input type=radio name=contactMode value=${v} ${(shop.contactMode || 'any') === v ? 'checked' : ''}><span>${t}<span class="muted sub">${h}</span></span></label>`).join('')}
  </fieldset>
  <fieldset><legend>Артикулы</legend>
  <label class=sw><input type=checkbox name=hideNumbers ${shop.hideNumbers ? 'checked' : ''}><span>Скрывать артикулы от покупателей<span class="muted sub">В ответах и карточках не будет номеров деталей (артикулов, OE, кроссов): консультант называет деталь словами, бренд, цену, срок и наличие. Покупатель может сам написать номер, консультант его поймёт. Ссылка «Посмотреть и добавить в корзину» остаётся; номер виден только в адресе этой ссылки.</span></span></label>
  </fieldset>
  ${catalogFieldset(shop, esc)}
  <button class="btn grad">Сохранить</button></form>
  <script>(function(){var f=document.getElementById('sform'),on=f.elements.workOn,box=document.getElementById('wbox');
  function upd(){box.style.display=on.checked?'':'none';for(var d=1;d<=7;d++){var o=f.elements['d'+d+'_off'],r=o.closest('.wd');r.className='wd'+(o.checked?' isoff':'');f.elements['d'+d+'_from'].disabled=o.checked;f.elements['d'+d+'_to'].disabled=o.checked}}
  f.addEventListener('change',upd);upd()})();</script></div>`;
}
function saveSettings(shop, b) {
  const txt = (k, n) => String(b[k] || '').replace(/[<>]/g, '').trim().slice(0, n);
  if (b.workOn) {
    const days = {}; let any = false;
    for (let d = 1; d <= 7; d++) {
      const f = String(b['d' + d + '_from'] || '').trim(), t = String(b['d' + d + '_to'] || '').trim();
      if (!b['d' + d + '_off'] && T_OK(f) && T_OK(t) && T_PAD(f) !== T_PAD(t)) { days[d] = { from: T_PAD(f), to: T_PAD(t) }; any = true; } else days[d] = null;
    }
    const tz = TZS.some(x => x[0] === b.tz) ? b.tz : 'Europe/Moscow';
    if (any) shop.workHours = { tz, days, textOpen: txt('textOpen', 200), textClosed: txt('textClosed', 200) }; else delete shop.workHours;
  } else delete shop.workHours;
  if (b.hideNumbers) shop.hideNumbers = true; else delete shop.hideNumbers;
  if (b.contactMode === 'phone' || b.contactMode === 'phone_messenger') shop.contactMode = b.contactMode; else delete shop.contactMode;   // PHONEONLY
  if (b.catalogAuto) delete shop.siteCatalog; else shop.siteCatalog = !!b.siteCatalog;   // CATALOG-SITE
}

function offersHtml(key, esc, action = '/lk/consultant/offers') {
  const shop = readJson(SHOPS, {})[key] || {};
  const list = Array.isArray(shop.offers) ? shop.offers : [];
  const active = list.filter(o => o && o.enabled !== false && o.text && Array.isArray(o.when) && o.when.length).length;
  const slots = list.concat([{}, {}]);
  const block = (o, i) => {
    const when = Array.isArray(o.when) ? o.when.join(', ') : '';
    return `<fieldset class=off><legend>Услуга ${i + 1}</legend>
    <label>Текст для покупателя — услуга и контакты, своими словами</label>
    <textarea name=offer${i}_text maxlength=1500 rows=3 placeholder="Например: Бесплатная диагностика подвески при заказе деталей от 3000 ₽. Запись: 8 800 000-00-00 или WhatsApp.">${esc(o.text || '')}</textarea>
    <div class=ofhint style="font-size:12.5px;color:#64748b;margin:5px 0 0;line-height:1.45">Ссылку можно вставить как есть или так: <b>[Ремонт стартеров](${esc(String(shop.site || 'https://ваш-сайт.ru').replace(/\/+$/, ''))}/startera)</b>. Телефон вида +7 (912) 000-00-00 станет кнопкой звонка. Из HTML работают &lt;a href&gt;, &lt;b&gt;, &lt;i&gt;, &lt;br&gt;, остальное покажется как текст.</div>
    <label>Когда предлагать — слова и темы через запятую (покупатель написал одно из них)</label>
    <input name=offer${i}_when value="${esc(when)}" placeholder="колодки, тормоз, диагностика, развал">
    <div class=row><div><label>Приоритет (выше — важнее)</label><input type=number name=offer${i}_priority value="${o.priority != null ? esc(String(o.priority)) : '0'}" min=0 max=100 style=max-width:140px></div>
    <div style=align-self:end><label class=ofsw><input type=checkbox name=offer${i}_first ${o.first ? 'checked' : ''}> предлагать в первую очередь (блок пойдёт в начало ответа)</label></div></div>
    ${o.text ? `<label class=ofsw><input type=checkbox name=offer${i}_del> удалить эту услугу</label>` : ''}</fieldset>`;
  };
  return `<div class=card id=offers><h2>Услуги и спецпредложения</h2>
  <p class=muted>Расскажите покупателю о ваших услугах и акциях прямо в чате. Когда он спросит на подходящую тему (например «колодки» или «диагностика»), консультант добавит ваш блок к ответу. ${active ? `Сейчас работает услуг: <b>${active}</b>.` : 'Пока ничего не настроено — покупатели видят обычные ответы.'}</p>
  <style>#offers .off{border:1px solid var(--line,#dfe5f0);border-radius:12px;padding:12px 14px;margin:0 0 14px}#offers .off legend{font-weight:800;padding:0 6px}#offers .off label{display:block;font-weight:600;margin:10px 0 4px}#offers .off fieldset>label:first-of-type{margin-top:0}#offers .off textarea,#offers .off input[type=text],#offers .off input:not([type]){display:block;width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--line,#dfe5f0);border-radius:8px;font:inherit;background:#fff;color:inherit}#offers .off textarea{min-height:70px;resize:vertical}#offers .off input[type=number]{padding:8px 10px;border:1px solid var(--line,#dfe5f0);border-radius:8px;font:inherit;background:#fff}#offers .off .row{display:flex;gap:14px;flex-wrap:wrap;align-items:flex-start}#offers .off label.ofsw{display:flex;gap:8px;align-items:flex-start;margin:8px 0 0;font-weight:400}#offers .off label.ofsw input{width:auto;margin-top:3px;flex:none;display:inline-block}</style>
  <form method=post action=${action}>${slots.map((o, i) => block(o || {}, i)).join('')}
  <p class=muted style=font-size:12.5px>Пустые услуги не сохраняются. Нужны и текст, и хотя бы одно слово-триггер — иначе услуга не предлагается.</p>
  <button class="btn grad">Сохранить услуги</button></form></div>`;
}
function saveOffers(shop, b) {
  const out = [];
  for (let i = 0; i < 12; i++) {
    const text = String(b['offer' + i + '_text'] || '').replace(/\r/g, '').trim().slice(0, 1500);
    if (!text || b['offer' + i + '_del']) continue;
    const when = String(b['offer' + i + '_when'] || '').split(/[,\n;]+/).map(x => x.trim().slice(0, 40)).filter(x => x.length >= 2).slice(0, 30);
    const priority = Math.max(0, Math.min(100, parseInt(b['offer' + i + '_priority'], 10) || 0));
    out.push({ when, text, priority, first: !!b['offer' + i + '_first'], enabled: true });
  }
  if (out.length) shop.offers = out.slice(0, 10); else delete shop.offers;
}

function setupHtml(user, key, r, esc, WIDGET_SRC) {
  const shop = readJson(SHOPS, {})[key] || {};
  const sec = readJson(SECRETS, {})[key];
  const code = `<script src="${WIDGET_SRC}" data-key="${key}" async></script>`;
  const trial = shop.trialUntil ? `<p class=muted>Пробный период до <b>${fmt(shop.trialUntil)}</b>. Чтобы продолжить после него, выберите тариф в разделе «Оплата и счета» или напишите нам.</p>` : '';
  return `<div class=card><h2>Ваш консультант готов</h2><p class=muted>Сайт: <b>${esc(shop.site || r.site || '')}</b>${shop.theme && shop.theme.title ? ` · название окна «${esc(shop.theme.title)}»` : ''}</p>${trial}
  ${instructions(shop.platform || 'ABCP', code, esc)}
  ${r.admin_note ? `<div class=hint style=margin-top:12px>${esc(r.admin_note)}</div>` : ''}</div>
  ${abcpCompare(sec, esc)}
  ${(() => { try { return franch().card(key, esc, '/lk/consultant/franchise', { src: WIDGET_SRC }); } catch (e) { console.error('[franchise] карточка', e.message); return ''; } })()}
  ${(() => { try { return require('./closed/shop_leads').card(key, esc, { userTg: user && user.tg_id }); } catch (e) { console.error('[leads] карточка', e.message); return ''; } })()}
  <div class=card id=live><h2>Живые диалоги</h2><p class=muted>Видно, с кем консультант разговаривает прямо сейчас. В любой момент можно ответить покупателю самому: «Вмешаться» — ИИ замолчит для этого покупателя, а ваши сообщения придут ему в то же окно на сайте. Закончили — «Вернуть автопилоту».</p><a class="btn grad" href=/lk/live>Открыть живые диалоги</a></div>
  ${feedCard(key, esc)}
  ${settingsHtml(key, esc)}
  ${(() => { try { return require('./antibot_card').card(key, esc); } catch (e) { console.error('[antibot] карточка', e.message); return ''; } })()}
  ${(() => { try { return require('./b24bridge').card(key, esc, user && user.id); } catch (e) { console.error('[b24] карточка', e.message); return ''; } })()}
  ${offersHtml(key, esc)}
  ${designHtml(key, esc)}
  <div class=card><h3>Сменить адрес сайта</h3><form method=post action=/lk/consultant/start><input type=hidden name=keep value=1><div class=row><div><label>Адрес сайта</label><input name=site required value="${esc(shop.site || '')}"></div><div><label>Платформа</label><select name=platform>${PLATFORMS.map(p => `<option${p === shop.platform ? ' selected' : ''}>${p}</option>`).join('')}</select></div></div><button class="btn ghost sm">Сохранить</button></form></div>
  <script src="${WIDGET_SRC}" data-key="${esc(key)}" async></script>`;
}

let db0 = null;   // DAYS14: base for the 'as promised' term (set by mount)
function startForm(user, esc) {
  return `<div class=card><h3>Включить пробный консультант сейчас</h3><p class=muted>Бесплатно на ${(n => n + ' ' + dayWord(n))(Math.max(TRIAL_DAYS, Number(user && user.promo_trial_days) || 0, user ? P30.daysForUser(db0, user) : 0))}, без звонков и согласований. Получите код для сайта и инструкцию сразу после нажатия.</p>
  <form method=post action=/lk/consultant/start><div class=row><div><label>Адрес сайта</label><input name=site required placeholder="https://ваш-магазин.ru" value="${esc(user.site || '')}"></div><div><label>Название магазина</label><input name=shop required value="${esc(user.company || '')}" placeholder="Например: Мой магазин"></div></div>
  <div class=row><div><label>Платформа сайта</label><select name=platform>${PLATFORMS.map(p => `<option>${p}</option>`).join('')}</select></div><div><label>Цвет кнопки (необязательно)</label><input name=color type=color value="#0a5bd8" style="height:44px;padding:4px"></div></div>
  <div style=margin-top:14px><button class="btn grad">Получить код консультанта</button></div></form></div>`;
}

module.exports = function mount(app, { db, requireUser, tgNotify, esc, layout, isAdmin, WIDGET_SRC }) {
  db0 = db;
  const err = (res, user, text) => res.status(400).send(layout('ИИ-консультант', `<div class=card><p class=err>${esc(text)}</p><p><a href=/lk/consultant>Вернуться</a></p></div>`, user, '/lk/consultant'));
  const myReq = uid => db.prepare("SELECT * FROM requests WHERE user_id=? AND product='consultant' AND widget_key IS NOT NULL ORDER BY id DESC").get(uid);

  // shared code that enables the trial consultant (customer account /lk/consultant/start and the admin action 'Enable consultant for a customer')
  function enableTrial(user, site, platform, name, opts) {
    opts = opts || {};
    const shops = readJson(SHOPS, null); if (!shops) return null;
    name = String(name || user.company || new URL(site).hostname).trim().slice(0, 60);
    const color = /^#[0-9a-f]{6}$/i.test(opts.color || '') ? opts.color : '#0a5bd8';
    const key = 'slf_' + crypto.randomBytes(10).toString('hex');
    let p30 = null; try { p30 = P30.checkUser(db, user, site); } catch (e) { console.error('[p30]', e.message); }   // a month promised in outreach (mail/messenger) -> 30 days
    const tdays = Math.max(TRIAL_DAYS, Number(user.promo_trial_days) || 0, P30.daysOfReason(p30));   // trial by partner promo code, if longer
    const until = new Date(Date.now() + tdays * 86400e3).toISOString();
    shops[key] = {
      name: name + ' (сам, пробный до ' + fmt(until) + ')', enabled: true, foreign: true, selfService: true, userId: user.id, trialUntil: until, platform,
      site, origins: origins(site), paths: platform === 'ABCP' ? { '/login': '/personal_cabinet', '/vin': '/vinquery', '/orders': '/orders' } : {},
      limitGuest: 15, limitIp: 60,
      identity: `Ты — консультант магазина автозапчастей «${name}», сайт ${new URL(site).hostname}${platform === 'ABCP' ? ' работает на платформе ABCP' : ''}. Если живые цены и наличие магазина не подключены, называй детали, оригинальные номера и аналоги, а цену и наличие предлагай уточнить у менеджера магазина.`,
      theme: { color, radius: 8, title: 'AI-помощник подбора', button: 'AI-помощник подбора', greeting: `Здравствуйте! Я AI-помощник подбора «${name}». Назовите номер детали, VIN или марку, модель и год машины — подберу детали и аналоги.`, login: false, teaserTitle: 'Подберу запчасть за минуту', teaser: 'Напишите или скажите голосом: VIN, номер детали или «колодки на Солярис 2018».', teaserDelay: 7 },
    };
    writeJson(SHOPS, shops);
    if (!user.site) db.prepare('UPDATE users SET site=? WHERE id=?').run(site, user.id);
    writeJson(SHOPS, shops);
    if (!user.site) db.prepare('UPDATE users SET site=? WHERE id=?').run(site, user.id);
    const note = `Пробный консультант включён ${opts.by ? '(' + opts.by + ') ' : 'самостоятельно '}на ${tdays} ${dayWord(tdays)} (до ${fmt(until)}).` + (p30 ? ' ' + P30.labelOfReason(p30) + '.' : '');
    const instr = note + '\nЧто сделать: откройте кабинет → «ИИ-консультант», скопируйте код и вставьте его на сайт перед </body> (инструкция по вашей платформе — там же). Чтобы консультант показывал ваши цены и наличие, подключите API ABCP или выгрузку — раздел «Цены и наличие» на той же странице.\nКод для сайта: <script src="' + WIDGET_SRC + '" data-key="' + key + '" async></script>';
    let reqId = opts.reqId || null;
    if (!opts.noRequest) {
      const info = db.prepare("INSERT INTO requests (user_id, product, tariff, kind, site, comment, status, admin_note, widget_key) VALUES (?, 'consultant', 'trial', 'connect', ?, ?, 'done', ?, ?)").run(user.id, site, 'Платформа: ' + platform + ' · подключено самостоятельно', note, key);
      reqId = info.lastInsertRowid;
    }
    tgNotify(`Заявка №${reqId}: ИИ-консультант, пробный — ${opts.by ? 'включил ' + opts.by : 'подключён самостоятельно'}\nКлиент: ${user.email}${user.company ? ', ' + user.company : ''}${user.phone ? ', ' + user.phone : ''}\nСайт: ${site} (${platform})\nКлюч: ${key}, пробный до ${fmt(until)}${p30 ? '\n' + p30 : ''}`).catch(() => {});
    return { key, until, tdays, note, instr };
  }

  app.post('/lk/consultant/start', requireUser, async (req, res) => {
    const site = normSite(req.body.site); if (!site) return err(res, req.user, 'Проверьте адрес сайта: например, https://ваш-магазин.ru');
    const platform = PLATFORMS.includes(req.body.platform) ? req.body.platform : 'Другая';
    const shops = readJson(SHOPS, null); if (!shops) return err(res, req.user, 'Сервис временно недоступен, попробуйте через минуту');
    const have = myReq(req.user.id);
    if (have && shops[have.widget_key]) {   // a key already exists: update the site address and platform
      const s = shops[have.widget_key]; s.site = site; s.origins = origins(site); s.platform = platform; writeJson(SHOPS, shops);
      db.prepare("UPDATE requests SET site=?, updated_at=datetime('now') WHERE id=?").run(site, have.id);
      if (site !== have.site) tgNotify(`Консультант: клиент ${req.user.email} сменил сайт на ${site} (ключ ${have.widget_key})`, { key: 'site:' + have.widget_key }).catch(() => {});
      return res.redirect('/lk/consultant?saved=1');
    }
    if (req.body.keep) return res.redirect('/lk/consultant');
    const e = enableTrial(req.user, site, platform, req.body.shop, { color: req.body.color });
    if (!e) return err(res, req.user, 'Сервис временно недоступен, попробуйте через минуту');
    res.redirect('/lk/consultant?new=1');
  });

  app.post('/lk/consultant/feed', requireUser, async (req, res) => {
    const have = myReq(req.user.id); if (!have) return res.redirect('/lk/consultant');
    if (limited('feed:' + req.user.id, 10, 3600e3)) return err(res, req.user, 'Слишком много попыток. Попробуйте через час.');
    const url = String(req.body.url || '').trim();
    let u; try { u = new URL(url); } catch { return err(res, req.user, 'Это не похоже на ссылку. Скопируйте ссылку на файл из «Экспорта прайсов» целиком.'); }
    if (!/^https?:$/.test(u.protocol) || url.length > 600) return err(res, req.user, 'Нужна ссылка вида https://ваш-сайт.ru/get_price?p=...');
    if (u.username || u.password || !(await publicHost(u.hostname))) return err(res, req.user, 'Ссылка должна вести на ваш сайт в интернете (не на внутренний адрес).');
    const k12 = String(have.widget_key).slice(0, 12);
    const all = readJson(FEEDS, {}); all[k12] = { url, name: 'из кабинета: ' + req.user.email, by: req.user.id, at: new Date().toISOString() };
    writeJson(FEEDS, all, 0o600);
    // load in the background: the file may be large
    const ch = require('child_process').spawn(process.execPath, ['feeds/load_feeds.mjs', k12], { cwd: process.env.CONSULTANT_DIR || '.', detached: true, stdio: 'ignore' }); ch.unref();
    tgNotify(`Консультант: клиент ${req.user.email} подключил выгрузку ассортимента (${u.hostname}), ключ ${have.widget_key}`, { key: 'feed:' + have.widget_key }).catch(() => {});
    res.redirect('/lk/consultant?feed=1#feed');
  });

  app.post('/lk/consultant/abcp', requireUser, async (req, res) => {
    const have = myReq(req.user.id); if (!have) return res.redirect('/lk/consultant');
    if (limited('abcp:' + req.user.id, 10, 3600e3)) return err(res, req.user, 'Слишком много попыток. Попробуйте через час.');
    let host = String(req.body.host || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (/^\d{2,7}$/.test(host)) host = 'id' + host + '.public.api.abcp.ru';
    if (!/^[a-z0-9-]{2,40}\.public\.api\.abcp\.ru$/i.test(host)) return err(res, req.user, 'Хост API ABCP должен быть вида abcp1234.public.api.abcp.ru — скопируйте его из раздела «Данные для доступа к API».');
    const login = String(req.body.login || '').trim().slice(0, 80), pass = String(req.body.password || '');
    if (!login || !pass) return err(res, req.user, 'Укажите логин и MD5-пароль API');
    // the platform panel shows the API password already as MD5 (32 chars) - take it as is; a plain password is converted to MD5 here
    const md5 = /^[0-9a-f]{32}$/i.test(pass.trim()) ? pass.trim().toLowerCase() : crypto.createHash('md5').update(pass).digest('hex');
    const chk = await abcpCheck(host.toLowerCase(), login, md5);
    if (!chk.ok) return err(res, req.user, 'ABCP не принял доступ: ' + chk.why + '.');
    const sec = readJson(SECRETS, {}); const было = sec[have.widget_key] || {};
    sec[have.widget_key] = { host: host.toLowerCase(), login, md5, by: req.user.id, at: new Date().toISOString(),
      ...(было.price_login && было.host === host.toLowerCase() ? { price_login: было.price_login, price_md5: было.price_md5 } : {}) };   // the buyer for prices is saved
    writeJson(SECRETS, sec, 0o600); try { fs.chmodSync(SECRETS, 0o600); } catch { /* */ }
    tgNotify(`Консультант: клиент ${req.user.email} подключил свои цены ABCP (${host}), ключ ${have.widget_key}`, { key: 'abcp:' + have.widget_key }).catch(() => {});
    res.redirect('/lk/consultant?abcp=1');
  });

  app.post('/lk/consultant/abcp-price', requireUser, async (req, res) => {   // buyer with a retail profile for prices
    const have = myReq(req.user.id); if (!have) return res.redirect('/lk/consultant');
    if (limited('abcpp:' + req.user.id, 10, 3600e3)) return err(res, req.user, 'Слишком много попыток. Попробуйте через час.');
    const sec = readJson(SECRETS, {}); const cur = sec[have.widget_key];
    if (!cur || !cur.host) return err(res, req.user, 'Сначала подключите API-администратора ABCP.');
    const login = String(req.body.login || '').trim().slice(0, 80), pass = String(req.body.password || '');
    if (!login) { delete cur.price_login; delete cur.price_md5; writeJson(SECRETS, sec, 0o600); return res.redirect('/lk/consultant?abcp=1#priceuser'); }
    if (!pass && cur.price_login === login && cur.price_md5) return res.redirect('/lk/consultant?abcp=1#priceuser');
    if (!pass) return err(res, req.user, 'Укажите пароль покупателя.');
    const md5 = /^[0-9a-f]{32}$/i.test(pass.trim()) ? pass.trim().toLowerCase() : crypto.createHash('md5').update(pass).digest('hex');
    const chk = await abcpCheck(cur.host, login, md5);
    if (!chk.ok) return err(res, req.user, 'ABCP не пустил покупателя: ' + chk.why.replace(/ — скопируйте их из раздела «Данные для доступа к API» ещё раз/, '') + '. Укажите логин и обычный пароль покупателя, с которыми он входит на сайт (не данные из раздела API); покупатель должен быть создан в панели ABCP и активен.'); // SUPPORT2
    cur.price_login = login; cur.price_md5 = md5; cur.price_at = new Date().toISOString();
    writeJson(SECRETS, sec, 0o600); try { fs.chmodSync(SECRETS, 0o600); } catch { /* */ }
    tgNotify(`Консультант: клиент ${req.user.email} указал покупателя для розничных цен (${login}), ключ ${have.widget_key}`, { key: 'abcpprice:' + have.widget_key }).catch(() => {});
    res.redirect('/lk/consultant?abcp=1#priceuser');
  });

  app.post('/lk/consultant/settings', requireUser, (req, res) => {   // working hours and hiding part numbers
    const have = myReq(req.user.id); if (!have) return res.redirect('/lk/consultant');
    const shops = readJson(SHOPS, null); const shop = shops && shops[have.widget_key]; if (!shop) return err(res, req.user, 'Консультант не найден, напишите нам');
    saveSettings(shop, req.body);
    writeJson(SHOPS, shops);
    res.redirect('/lk/consultant?settings=1#settings');
  });

  app.post('/lk/consultant/antibot', requireUser, (req, res) => {   // ANTIBOT: bot protection
    const have = myReq(req.user.id); if (!have) return res.redirect('/lk/consultant');
    const shops = readJson(SHOPS, null); const shop = shops && shops[have.widget_key]; if (!shop) return err(res, req.user, 'Консультант не найден, напишите нам');
    require('./antibot_card').save(shop, req.body || {});
    writeJson(SHOPS, shops);
    res.redirect('/lk/consultant?antibot=1#antibot');
  });

  app.post('/lk/consultant/offers', requireUser, (req, res) => {   // OFFERS: shop services module
    const have = myReq(req.user.id); if (!have) return res.redirect('/lk/consultant');
    const shops = readJson(SHOPS, null); const shop = shops && shops[have.widget_key]; if (!shop) return err(res, req.user, 'Консультант не найден, напишите нам');
    saveOffers(shop, req.body || {});
    writeJson(SHOPS, shops);
    res.redirect('/lk/consultant?offers=1#offers');
  });

  app.post('/lk/consultant/design', requireUser, (req, res) => {
    const have = myReq(req.user.id); if (!have) return res.redirect('/lk/consultant');
    const shops = readJson(SHOPS, null); const shop = shops && shops[have.widget_key]; if (!shop) return err(res, req.user, 'Окно не найдено, напишите нам');
    saveDesign(shop, req.body, have.widget_key);
    writeJson(SHOPS, shops);
    res.redirect('/lk/consultant?design=1#design');
  });


  // builder v2: preview, styles from the site, effect statistics
  const internalFx = async (key, days) => {
    try {
      const tok = fs.readFileSync(INTERNAL_TOKEN_FILE, 'utf8').trim();
      const r = await fetch(INTERNAL_URL + '/fx?shop=' + encodeURIComponent(String(key).slice(0, 12)) + '&days=' + Math.min(365, Math.max(1, Number(days) || 30)), { headers: { 'x-internal-token': tok }, signal: AbortSignal.timeout(20000) });
      return await r.json();
    } catch (e) { return { ok: false }; }
  };
  const isAdminU = u => { try { return isAdmin(u); } catch { return false; } };
  // ORDERS: orders placed through the consultant (consultant service orders module)
  const internalGet = async (path) => {
    try {
      const tok = fs.readFileSync(INTERNAL_TOKEN_FILE, 'utf8').trim();
      const r = await fetch(INTERNAL_URL + '/' + path, { headers: { 'x-internal-token': tok }, signal: AbortSignal.timeout(30000) });
      return await r.json();
    } catch (e) { return { ok: false }; }
  };
  const internalOrders = (key, days) => internalGet('orders?shop=' + encodeURIComponent(String(key).slice(0, 12)) + '&days=' + Math.min(365, Math.max(1, Number(days) || 30)));
  const internalOrderDialog = (key, order) => internalGet('order-dialog?shop=' + encodeURIComponent(String(key).slice(0, 12)) + '&order=' + encodeURIComponent(String(order || '').slice(0, 40)));
  const setOrderTrack = (key, on) => { const shops = readJson(SHOPS, null); if (!shops || !shops[key]) return; shops[key].orders = Object.assign({}, shops[key].orders, { abcp: !!on }); writeJson(SHOPS, shops); };
  BUILDER.mountRoutes(app, { requireUser, myReq, isAdmin: isAdminU, internalFx, internalOrders, internalOrderDialog, setOrderTrack });

  // LIVE: live dialogs and operator takeover (consultant service live module)
  const internalPost = async (p, body) => { try { const tok = fs.readFileSync(INTERNAL_TOKEN_FILE, 'utf8').trim(); const r = await fetch(INTERNAL_URL + '/' + p, { method: 'POST', headers: { 'x-internal-token': tok, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) }); return await r.json(); } catch (e) { return { ok: false, error: 'Консультант не ответил, попробуйте ещё раз' }; } };
  const tmL = d => { try { return new Date(d).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
  const nQ = n => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? 'вопрос' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'вопроса' : 'вопросов');
  app.get('/lk/consultant/live', requireUser, (req, res) => res.redirect('/lk/live' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '')));   // LIVETAB: moved to a tab
  app.get('/lk/consultant/live-old', requireUser, async (req, res, next) => { try {
    const have = myReq(req.user.id); if (!have) return res.redirect('/lk/consultant');
    const key = have.widget_key, k12 = key.slice(0, 12);
    const [d, t] = await Promise.all([internalGet('dialogs?shop=' + encodeURIComponent(k12) + '&days=2&limit=60'), internalGet('takeovers?shop=' + encodeURIComponent(key))]);
    const taken = new Map(((t && t.rows) || []).map(x => [x.visitor, x]));
    const hl = String(req.query.v || ''), now = Date.now();
    let rows = ((d && d.rows) || []).filter(x => x.visitor && !/^id\d+$/.test(x.visitor));
    rows = [...taken.values()].filter(x => !rows.some(r => r.visitor === x.visitor)).map(x => ({ visitor: x.visitor, last_at: x.last_client_at || x.at, n: 0, last_q: 'диалог у менеджера' })).concat(rows);
    const item = x => { const tk = taken.get(x.visitor), on = now - new Date(x.last_at) < 15 * 60e3;
      const st = tk ? '<span class="lv-b op">Отвечает менеджер</span>' : on ? '<span class="lv-b on">Идёт сейчас</span>' : '<span class=lv-b>' + esc(tmL(x.last_at)) + '</span>';
      const act = tk ? `<a class="btn sm" href="${esc(tk.url)}" target=_blank rel=noopener>Открыть переписку</a><form method=post action=/lk/consultant/live/release style=margin:0><input type=hidden name=v value="${esc(x.visitor)}"><button class="btn ghost sm">Вернуть автопилоту</button></form>`
        : `<form method=post action=/lk/consultant/live/take target=_blank style=margin:0><input type=hidden name=v value="${esc(x.visitor)}"><button class="btn sm">Вмешаться</button></form>`;
      return `<div class="lv${x.visitor === hl ? ' hl' : ''}"><div class=lv-h>${st}<span class=muted>${x.n ? nQ(x.n) : ''}${x.page ? ' · ' + esc(String(x.page).slice(0, 60)) : ''}</span></div><div class=lv-q>«${esc(String(x.last_q || x.first_q || '').slice(0, 220))}»</div><div class=lv-a>${act}<a class=muted href="/lk/analytics/dialog?shop=${encodeURIComponent(k12)}&v=${encodeURIComponent(x.visitor)}">весь диалог</a></div></div>`; };
    const list = rows.length ? `<div class=lvs>${rows.map(item).join('')}</div>` : `<div class=empty><div class=ei>💬</div><p>За последние двое суток диалогов не было.</p><p class=muted>Как только покупатель напишет в окно консультанта на сайте, разговор появится здесь.</p></div>`;
    const flash = req.query.released ? '<div class=card><p class=ok style=margin:0>✓ Диалог возвращён автопилоту: покупателю снова отвечает ИИ-консультант.</p></div>' : req.query.err ? `<div class=card><p class=err style=margin:0>${esc(req.query.err)}</p></div>` : '';
    const style = `<style>.lvs{display:grid;gap:10px}.lv{border:1px solid #e3e8f2;border-radius:14px;padding:12px 14px;background:#fff;color:#0f1b33}.lv.hl{border-color:#0a5bd8;box-shadow:0 0 0 2px rgba(10,91,216,.15)}.lv-h{display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:13px}.lv-b{display:inline-block;padding:2px 9px;border-radius:999px;background:#eef1f6;color:#5d6b85;font-weight:600;font-size:12px}.lv-b.on{background:#e6f6ec;color:#1d7a46}.lv-b.op{background:#fff3df;color:#8a5a00}.lv-q{margin:8px 0;font-size:15px;line-height:1.4;overflow-wrap:anywhere}.lv-a{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.lv-a>.muted{font-size:13px}</style>`;
    res.send(layout('Живые диалоги', style + flash + `<div class=card><p style=margin-top:0><a href=/lk/consultant>← ИИ-консультант</a></p><h2 style=margin-top:4px>Живые диалоги</h2><p class=muted>Разговоры покупателей с консультантом за двое суток, свежие сверху. «Вмешаться» — ИИ замолчит для этого покупателя и откроется страница переписки: пишете там, ответ приходит покупателю в окно на сайте. «Вернуть автопилоту» — покупателю снова отвечает ИИ. Страница обновляется сама раз в 30 секунд.</p>${list}</div><script>setTimeout(function(){location.reload()},30000)</script>`, req.user, '/lk/consultant'));
  } catch (e) { next(e); } });
  app.post('/lk/consultant/live/take', requireUser, async (req, res) => {
    const have = myReq(req.user.id); if (!have) return res.redirect('/lk/consultant');
    const v = String((req.body && req.body.v) || ''); if (!/^[a-z0-9]{4,40}$/i.test(v)) return res.redirect('/lk/consultant/live');
    const j = await internalPost('takeover', { key: have.widget_key, visitor: v, by: req.user.name || req.user.email });
    if (!j || !j.ok || !j.url) return res.redirect('/lk/live?err=' + encodeURIComponent((j && j.error) || 'Не получилось подключиться'));
    console.log('[live] вмешался', req.user.email, have.widget_key.slice(0, 12), v.slice(0, 8));
    res.redirect(j.url);
  });
  app.post('/lk/consultant/live/release', requireUser, async (req, res) => {
    const have = myReq(req.user.id); if (!have) return res.redirect('/lk/consultant');
    const v = String((req.body && req.body.v) || '');
    if (/^[a-z0-9]{4,40}$/i.test(v)) await internalPost('release', { key: have.widget_key, visitor: v });
    res.redirect('/lk/live?released=1');
  });

  // ---- admin: all consultant widgets and the builder for any of them ----
  const requireAdmin = (req, res, next) => requireUser(req, res, () => isAdmin(req.user) ? next() : res.status(403).send('Нет доступа'));
  try { franch().mount(app, { requireUser, requireAdmin, myReq, err, esc }); } catch (e) { console.error('[franchise] маршруты', e.message); }   // MULTIFRANCH
  app.post('/admin/widgets/:key/antibot', requireAdmin, (req, res) => {   // ANTIBOT
    const k = req.params.key, shops = readJson(SHOPS, null), shop = shops && shops[k]; if (!shop) return res.redirect('/admin/widgets');
    require('./antibot_card').save(shop, req.body || {}); writeJson(SHOPS, shops);
    res.redirect('/admin/widgets/' + encodeURIComponent(k) + '#antibot');
  });
  app.post('/admin/widgets/:key/offers', requireAdmin, (req, res) => {   // OFFERS
    const k = req.params.key, shops = readJson(SHOPS, null), shop = shops && shops[k]; if (!shop) return res.redirect('/admin/widgets');
    saveOffers(shop, req.body || {}); writeJson(SHOPS, shops);
    res.redirect('/admin/widgets/' + encodeURIComponent(k) + '#offers');
  });
  const kind = (k, s, sec) => s.selfService ? 'сам из кабинета' : s.foreign ? (sec[k] ? 'чужой, с ценами ABCP' : 'чужой, без цен') : (sec[k] ? 'с ценами ABCP' : 'собственный склад');
  app.get('/admin/widgets', requireAdmin, (req, res) => {
    const shops = readJson(SHOPS, {}), sec = readJson(SECRETS, {});
    const rows = Object.entries(shops).map(([k, s]) => `<tr><td><b>${esc(s.name || k)}</b><div class=muted style=font-size:12px>${esc(k)}</div></td><td>${s.site ? `<a href="${esc(s.site)}" target=_blank rel=noopener>${esc(s.site.replace(/^https?:\/\//, ''))}</a>` : ''}</td><td>${esc(kind(k, s, sec))}${s.trialUntil ? `<div class=muted style=font-size:12px>пробный до ${fmt(s.trialUntil)}</div>` : ''}</td><td>${s.enabled === false ? '<span class="badge gray">выключено</span>' : '<span class=badge>работает</span>'}</td><td style=font-size:12.5px>${hoursSummary(s) ? esc(hoursSummary(s)) : '<span class=muted>время работы не задано</span>'}<br>${s.hideNumbers ? '<b>артикулы скрыты</b>' : '<span class=muted>артикулы видны</span>'}</td><td><a class="btn ghost sm" href="/admin/widgets/${encodeURIComponent(k)}">Настроить окно</a></td></tr>`).join('');
    res.send(layout('Окна консультанта', `${req.query.saved ? '<div class=card><p class=ok style=margin:0>✓ Оформление сохранено. На сайте магазина окно обновится в течение 30 секунд.</p></div>' : ''}<div class=card><h2>Все подключённые окна</h2><p class=muted>Здесь можно поменять оформление окна любого магазина: и тех, кого подключали мы, и тех, кто подключился сам. Код на сайте магазина менять не нужно.</p><div class=tw><table><tr><th>Магазин</th><th>Сайт</th><th>Тип</th><th>Статус</th><th>Настройки</th><th></th></tr>${rows}</table></div></div>`, req.user, '/admin/widgets'));
  });
  app.get('/admin/widgets/:key', requireAdmin, (req, res) => {
    const k = req.params.key, s = readJson(SHOPS, {})[k]; if (!s) return res.redirect('/admin/widgets');
    const live = (s.origins || []).includes('https://alparta.ru');
    res.send(layout('Окно: ' + (s.name || k), `${req.query.saved ? '<div class=card><p class=ok style=margin:0>✓ Оформление сохранено. На сайте магазина окно обновится в течение 30 секунд.</p></div>' : ''}<div class=card><p><a href=/admin/widgets>← Все окна</a></p><h2>${esc(s.name || k)}</h2><p class=muted>Сайт: ${s.site ? `<a href="${esc(s.site)}" target=_blank rel=noopener>${esc(s.site)}</a>` : '—'} · ключ <code>${esc(k)}</code></p><pre class=code>${esc(`<script src="${WIDGET_SRC}" data-key="${k}" async></script>`)}</pre></div>
    ${(() => { try { return franch().card(k, esc, '/admin/widgets/' + encodeURIComponent(k) + '/franchise', { admin: true, src: WIDGET_SRC }); } catch (e) { return ''; } })()}
    ${settingsHtml(k, esc, '/admin/widgets/' + encodeURIComponent(k) + '/settings')}
    ${(() => { try { return require('./antibot_card').card(k, esc, '/admin/widgets/' + encodeURIComponent(k) + '/antibot'); } catch (e) { return ''; } })()}
    ${offersHtml(k, esc, '/admin/widgets/' + encodeURIComponent(k) + '/offers')}
    ${designHtml(k, esc, '/admin/widgets/' + encodeURIComponent(k))}${live ? `<script src="${WIDGET_SRC}" data-key="${esc(k)}" async></script>` : '<p class=muted>Живое окно в углу появится на этой странице после первого сохранения.</p>'}`, req.user, '/admin/widgets'));
  });
  app.post('/admin/widgets/:key/settings', requireAdmin, (req, res) => {
    const k = req.params.key, shops = readJson(SHOPS, null), shop = shops && shops[k]; if (!shop) return res.redirect('/admin/widgets');
    saveSettings(shop, req.body); writeJson(SHOPS, shops);
    console.log('[widgets] настройки', k, 'изменил', req.user.email);
    res.redirect('/admin/widgets/' + encodeURIComponent(k) + '?saved=1#settings');
  });
  app.post('/admin/widgets/:key', requireAdmin, (req, res) => {
    const k = req.params.key, shops = readJson(SHOPS, null), shop = shops && shops[k]; if (!shop) return res.redirect('/admin/widgets');
    saveDesign(shop, req.body, k); writeJson(SHOPS, shops);
    console.log('[widgets] оформление', k, 'изменил', req.user.email);
    res.redirect('/admin/widgets/' + encodeURIComponent(k) + '?saved=1#design');
  });

  // for the pre-connection page: the same 'without API / with API' comparison, but without the form (the form appears after the consultant is enabled)
  const abcpPreview = esc => abcpCompare(null, esc).replace(/<form[\s\S]*<\/form>/, '<p class=muted style=margin:0>Форма для этих данных появится здесь сразу после включения консультанта. Подготовьте их заранее — подключение займёт минуту.</p>');
  return { setupHtml, startForm, abcpPreview, enableTrial, normSite, PLATFORMS };
};
