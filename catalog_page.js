// "ALPARTA Catalog" module on the site: landing page /catalog and the account section /lk/catalog.
// Until the client and API go live, the page is hidden from search engines and not in the common menu (CATALOG_PUBLIC=1 enables it).
const { head, header, footer, V } = require('./landing');

const PUBLIC = () => process.env.CATALOG_PUBLIC === '1';
const APP = process.env.CATALOG_APP_URL || 'https://catalog.alparta.ru';
const CSS = `<style>
.cg-hero{background:radial-gradient(900px 420px at 88% -10%,rgba(24,176,245,.32),transparent 60%),linear-gradient(160deg,#071330 0%,#0a1a3f 55%,#0d2a66 100%);color:#fff;padding:76px 0 84px}
.cg-hero .container{display:grid;grid-template-columns:1fr 1.1fr;gap:44px;align-items:center}
.cg-hero h1{font-size:44px;line-height:1.1;font-weight:800;margin:14px 0 0;color:#fff}.cg-hero h1 span{background:linear-gradient(90deg,#4fc3ff,#9fe0ff);-webkit-background-clip:text;background-clip:text;color:transparent}
.cg-hero .k{display:inline-block;background:rgba(79,195,255,.14);border:1px solid rgba(79,195,255,.35);color:#9fe0ff;font-weight:800;font-size:13px;letter-spacing:.06em;text-transform:uppercase;padding:6px 12px;border-radius:999px}
.cg-hero p.sub{font-size:18px;color:#c4d3ef;margin:18px 0 26px;line-height:1.55;max-width:560px}
.cg-cta{display:flex;gap:12px;flex-wrap:wrap}.cg-hero .btn.cg-ghost{background:rgba(255,255,255,.06)!important;color:#fff!important;border:1px solid rgba(255,255,255,.35)!important;box-shadow:none!important}
.cg-shot{border-radius:16px;border:1px solid rgba(255,255,255,.2);box-shadow:0 30px 80px rgba(0,0,0,.4);width:100%;height:auto;display:block}
.cg-shells{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}.cg-sh{background:#fff;border:1px solid var(--line);border-radius:20px;padding:16px;display:flex;flex-direction:column;gap:10px}
.cg-sh img{width:100%;height:auto;border-radius:12px;border:1px solid var(--line);aspect-ratio:1366/800;object-fit:cover;object-position:top left}.cg-sh h3{margin:4px 0 0;font-size:19px}.cg-sh p{margin:0;color:var(--muted);font-size:15px;line-height:1.5}
.cg-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:16px}.cg-n{background:#fff;border:1px solid var(--line);border-radius:18px;padding:20px}.cg-n b{display:block;font-size:30px;color:var(--blue,#0a5bd8)}.cg-n span{color:var(--muted);font-size:14.5px}
.cg-feat{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}.cg-f{background:#fff;border:1px solid var(--line);border-radius:18px;padding:22px}.cg-f h3{margin:0 0 6px;font-size:17.5px}.cg-f p{margin:0;color:var(--muted);font-size:15px;line-height:1.55}
.cg-plans{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}.cg-pl{background:#fff;border:1px solid var(--line);border-radius:20px;padding:24px}.cg-pl.hot{border-color:#0a5bd8;box-shadow:0 18px 44px rgba(10,91,216,.14)}
.cg-pl h4{margin:0;font-size:19px}.cg-pl .pr{font-size:30px;font-weight:800;margin:8px 0 2px}.cg-pl .pr small{font-size:14px;font-weight:500;color:var(--muted)}.cg-pl ul{margin:12px 0 0;padding-left:18px;color:#3a4a66;font-size:15px;line-height:1.7}
.cg-two{display:grid;grid-template-columns:1fr 1fr;gap:18px}.cg-box{background:#fff;border:1px solid var(--line);border-radius:20px;padding:26px}.cg-box h3{margin:0 0 8px}.cg-box p{color:var(--muted);margin:0 0 14px;line-height:1.55}
.cg-note{color:var(--muted);font-size:14px;margin-top:14px}.cg-buy{margin-top:16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}.cg-buy small{color:var(--muted)}
@media(max-width:900px){.cg-hero .container,.cg-shells,.cg-plans,.cg-two,.cg-feat{grid-template-columns:1fr}.cg-grid{grid-template-columns:1fr 1fr}.cg-hero h1{font-size:32px}.cg-hero{padding:48px 0 56px}}
</style>`;

const NUMS = [['29,4 млн', 'артикулов в базе'], ['735', 'марок легковых и LCV'], ['90 тыс.', 'модификаций автомобилей'], ['300 млн', 'связей кроссов и аналогов']];
const FEAT = [
  ['🔎', 'Поиск по номеру', 'Артикул, OEM или аналог: сразу все бренды-совпадения, замены и кроссы с ценами.'],
  ['🚗', 'Подбор по VIN и авто', 'Расшифровка VIN, марка, модель, модификация и дерево узлов с русскими названиями.'],
  ['🧩', 'Применимость и аналоги', 'Для каждой детали: на какие машины подходит, годы, двигатель и аналоги разных брендов.'],
  ['🖼️', 'Фото и характеристики', 'Фотографии деталей и технические параметры, где они есть в базе.'],
  ['💰', 'Цены и наличие', 'Цены рынка и предложения поставщиков, заказ в ALPARTA одним кликом.'],
  ['🗂️', 'Настройте под себя', 'Панели, колонки, закреплённые марки и узлы, компактный режим, избранное и печать. Всё запоминается.'],
];
const PLANS = [
  ['Старт', '1 490 ₽', '1 рабочее место', ['Поиск по номеру, кроссы, дерево узлов', 'VIN: 100 в месяц', 'Офлайн-пакеты: 3 марки', 'Экспорт до 50 строк']],
  ['Профи', '3 990 ₽', '3 рабочих места', ['Всё из «Старт»', 'VIN: 1 000 в месяц', 'Офлайн-пакеты: 15 марок', 'Цены до 5 поставщиков, заказ в один клик'], true],
  ['Команда', '9 900 ₽', '10 рабочих мест', ['Всё из «Профи»', 'VIN без лимита, все марки офлайн', 'Общие настройки вида для сотрудников', 'Приоритетная поддержка']],
];
const ID = { 'Старт': 'start', 'Профи': 'pro', 'Команда': 'team' }, YEAR = { 'Старт': '14 900 ₽', 'Профи': '39 900 ₽', 'Команда': '99 000 ₽' };
const SHOTS = [
  ['classic', 'Классика', 'Привычная раскладка старых дисковых каталогов: дерево слева, плотная таблица, аналоги и применимость снизу. Работа с клавиатуры.'],
  ['modern', 'ALPARTA', 'Современный вид в стиле сайта: карточки с фото, светлая и тёмная тема, удобно с телефона.'],
  ['counter', 'Прилавок', 'Минимум лишнего для быстрого подбора за прилавком: крупный поиск и таблица.'],
];

function catalogHtml(user) {
  const title = 'ALPARTA Каталог: электронный каталог запчастей в браузере и на Windows';
  const desc = 'Каталог автозапчастей: поиск по номеру и VIN, аналоги, применимость, цены. Три оболочки на выбор. Работайте в браузере или в программе для Windows, одна подписка.';
  return head(title, desc, { path: '/catalog', noindex: !PUBLIC(), extraHead: CSS }) + header(user) + `<main id=main>
<section class=cg-hero><div class=container><div><span class=k>Новое · ALPARTA Каталог</span><h1>Каталог запчастей, который <span>настраивается под вас</span></h1>
<p class=sub>Работайте в браузере или в программе для Windows, одна подписка. Выберите оболочку: «Классика», «ALPARTA» или «Прилавок». Результат через 20–30 секунд после первого входа.</p>
<div class=cg-cta><a class="btn grad lg" href="/lk/catalog/trial">Попробовать 7 дней</a><a class="btn lg cg-ghost" href="${APP}/">Открыть в браузере</a><a class="btn lg cg-ghost" href="${APP}/download/">Скачать для Windows</a><a class="btn lg cg-ghost" href="#plans">Тарифы</a></div>
<p class=cg-note style="color:#9fb4dd">Пробный период 7 дней, без карты: личный ключ на 1 рабочее место, один на аккаунт.</p></div>
<img class=cg-shot src="/img/catalog/shell-modern-dark.png" alt="ALPARTA Каталог, оболочка ALPARTA, тёмная тема" width=1366 height=800></div></section>

<section><div class=container><div class="sh rv"><div class=k>Три оболочки</div><h2>Один каталог, интерфейс на ваш вкус</h2></div>
<div class=cg-shells>${SHOTS.map(([k, n, d]) => `<div class="cg-sh rv"><img src="/img/catalog/shell-${k}.png" alt="Оболочка ${n}" loading=lazy><h3>${n}</h3><p>${d}</p></div>`).join('')}</div>
<p class=cg-note>Оболочку можно сменить в любой момент в меню «Вид». При первом входе короткий мастер из 4 шагов (его можно пропустить) подберёт стартовый экран, колонки и офлайн-марки.</p></div></section>

<section class=alt><div class=container><div class="sh rv"><div class=k>Что внутри</div><h2>База, которой можно пользоваться каждый день</h2></div>
<div class=cg-grid>${NUMS.map(([n, t]) => `<div class="cg-n rv"><b>${n}</b><span>${t}</span></div>`).join('')}</div>
<div class=cg-feat style="margin-top:18px">${FEAT.map(([i, t, d]) => `<div class="cg-f rv"><div style="font-size:24px">${i}</div><h3>${t}</h3><p>${d}</p></div>`).join('')}</div>
<p class=cg-note>Данные: база ALPARTA 2026, OEM-связи и кроссы. Схем-разборок (взрыв-схем) в этой версии нет.</p></div></section>

<section id=plans><div class=container><div class="sh rv"><div class=k>Тарифы</div><h2>Одна подписка: браузер и Windows</h2></div>
<div class=cg-plans>${PLANS.map(([n, p, s, f, hot]) => `<div class="cg-pl rv${hot ? ' hot' : ''}"><h4>${n}</h4><div class=pr>${p} <small>/ мес</small></div><div class=muted>${s}</div><ul>${f.map(x => `<li>${x}</li>`).join('')}</ul><div class=cg-buy><a class="btn ${hot ? 'grad' : ''}" href="/lk/billing?p=catalog&t=${ID[n]}#pay">Выбрать «${n}»</a><small>${YEAR[n]} в год</small></div></div>`).join('')}</div>
<p class=cg-note>За год: цена равна 10 месяцам. Оплата картой, СБП, SberPay или T-Pay в кабинете, кассовый чек приходит на почту. Ключ приходит сразу после оплаты.</p></div></section>

<section class=alt><div class=container><div class=cg-two>
<div class="cg-box rv"><h3>В браузере</h3><p>Ничего не устанавливайте: войдите по аккаунту ALPARTA или ключу лицензии. Работает на компьютере и телефоне.</p><a class="btn grad" href="${APP}/">Открыть каталог</a></div>
<div class="cg-box rv"><h3>Программа для Windows</h3><p>Входит в ту же подписку. Офлайн-пакеты по маркам, быстрая работа и автообновление. Без интернета работает до 14 дней, затем нужна проверка подписки.</p><a class=btn href="${APP}/download/">Скачать установщик</a></div>
</div></div></section>
</main>${footer()}<script src="/site.js?v=${V()}" defer></script></body></html>`;
}

const STATUS = { none: ['Нет подписки', 'gray'], trial: ['Пробный период', 'o'], active: ['Активна', 'g'], grace: ['Льготные 3 дня', 'o'], expired: ['Истекла', 'r'] };
const CSS2 = `<style>.ck-key{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:6px 0 12px}.ck-key code{font-size:18px;font-weight:700;letter-spacing:.04em;background:#f2f7ff;border:1px solid #cfe0fb;border-radius:10px;padding:10px 14px;user-select:all;word-break:break-all}
.ck-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:10px 0 14px}.ck-grid div{background:#f6f8fc;border:1px solid #e3e8f2;border-radius:12px;padding:12px 14px}.ck-grid b{display:block;font-size:20px;margin-top:2px}.ck-grid span{font-size:13px;color:#6b7488}
.ck-act{display:flex;gap:10px;flex-wrap:wrap;margin-top:6px}.ck-plans{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.ck-pl{border:1px solid #d6e0ef;border-radius:14px;padding:14px}.ck-pl.cur{border-color:#0a5bd8;background:#f2f7ff}.ck-pl h4{margin:0 0 4px}.ck-pl .pr{font-size:20px;font-weight:800}
@media(max-width:700px){.ck-grid,.ck-plans{grid-template-columns:1fr}.ck-seat td,.ck-seat th{padding:8px 5px;font-size:13px}.ck-seat .btn{padding:6px 9px}}</style>`;

function lkHtml(user, esc, CL, L, q) {
  const row = L.row, st = CL.status(row), has = !!(row && row.license_key), left = has ? Math.ceil((new Date(row.expires_at).getTime() - Date.now()) / 864e5) : 0;
  const stb = STATUS[st] || STATUS.none, used = L.seats.length;
  const msg = (q.ok ? `<div class=card style="border-color:#bfe0c9;background:#f3fbf6"><p class=ok style=margin:0>${esc(String(q.ok).slice(0, 300))}</p></div>` : '') + (q.err ? `<div class=card><p class=err style=margin:0>${esc(String(q.err).slice(0, 300))}</p></div>` : '');
  const plans = Object.values(CL.CAT).map(p => `<div class="ck-pl${has && row.plan === p.id ? ' cur' : ''}"><h4>${p.name}${has && row.plan === p.id ? ' · ваш' : ''}</h4><div class=pr>${CL.rub(p.price)} <small class=muted>/ мес</small></div><div class=muted style=font-size:13px>${p.seats} ${p.seats === 1 ? 'место' : p.seats < 5 ? 'места' : 'мест'} · год ${CL.rub(p.year)}</div><div class=ck-act><a class="btn sm${has && row.plan === p.id ? '' : ' grad'}" href="/lk/billing?p=catalog&t=${p.id}#pay">${has && row.plan === p.id ? 'Продлить' : has && row.plan !== 'trial' ? 'Перейти' : 'Оплатить'}</a></div></div>`).join('');
  let top;
  if (has) {
    const buyPlan = row.plan === 'trial' ? 'pro' : row.plan;
    top = `<div class=card><h3 style=margin-top:0>ALPARTA Каталог <span class="badge ${stb[1]}">${stb[0]}</span></h3>
<p class=muted style=margin:0>Ключ лицензии: вводится в браузере и в программе для Windows при первом входе.</p>
<div class=ck-key><code id=ckkey>${esc(row.license_key)}</code><button class="btn ghost sm" type=button onclick="navigator.clipboard&&navigator.clipboard.writeText(document.getElementById('ckkey').textContent).then(function(){this.textContent='Скопировано'}.bind(this))">Копировать</button></div>
<div class=ck-grid><div><span>Тариф</span><b>${esc(CL.planName(row.plan))}</b></div><div><span>Рабочие места</span><b>${used} из ${esc(String(row.seats || 1))}</b></div><div><span>${st === 'expired' ? 'Закончился' : 'Действует до'}</span><b>${CL.d10(row.expires_at)}</b>${st !== 'expired' ? `<span>${left > 0 ? 'осталось ' + left + ' дн.' : 'сегодня последний день'}</span>` : ''}</div></div>
<div class=ck-act><a class="btn grad" href="/lk/billing?p=catalog&t=${buyPlan}#pay">Продлить</a><a class="btn ghost" href="#ckplans">Сменить тариф</a><a class="btn" href="${CL.APP}/#k=${encodeURIComponent(row.license_key)}" target=_blank rel=noopener>Открыть в браузере</a><a class="btn" href="${CL.APP}/download/" target=_blank rel=noopener>Скачать для Windows</a></div></div>`;
  } else {
    top = `<div class=card><h3 style=margin-top:0>ALPARTA Каталог <span class="badge ${stb[1]}">${stb[0]}</span></h3><p class=muted style=margin-top:0>Каталог запчастей в браузере и в программе для Windows, одна подписка. Попробуйте 7 дней без карты: личный ключ на 1 рабочее место, он приходит сюда и на почту.</p>
<div class=ck-act><form method=post action=/lk/catalog/trial style=margin:0><button class="btn grad">Попробовать 7 дней</button></form><a class="btn ghost" href="#ckplans">Выбрать тариф</a><a class="btn" href="/catalog">О каталоге</a><a class="btn" href="${CL.APP}/download/" target=_blank rel=noopener>Скачать для Windows</a></div></div>`;
  }
  const seatRows = L.seats.length ? `<div class=tw><table class=ck-seat><tr><th>Устройство</th><th>Последний вход</th><th></th></tr>${L.seats.map(s => `<tr><td>${esc(s.name || s.device_id.slice(0, 18))}<br><span class=muted style=font-size:12.5px>${s.platform === 'windows' ? 'Windows' : 'Браузер'}</span></td><td>${s.last_seen ? new Date(s.last_seen).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''}</td><td><form method=post action=/lk/catalog/unbind style=margin:0 onsubmit="return confirm('Отвязать это устройство? Место освободится.')"><input type=hidden name=device value="${esc(s.device_id)}"><button class="btn ghost sm">Отвязать</button></form></td></tr>`).join('')}</table></div>`
    : `<p class=muted style=margin:0>${has ? (L.err ? 'Служба каталога сейчас не отвечает, список мест появится позже.' : 'Мест пока нет: первый вход в каталог займёт место.') : 'Мест пока нет.'}</p>`;
  return CSS2 + msg + top + `<div class=card><h3 style=margin-top:0>Рабочие места</h3><p class=muted style=margin-top:0>Одно место занимает один браузер или один компьютер с программой. Отвязать устройство можно здесь, до 3 замен в месяц.</p>${seatRows}</div>
<div class=card id=ckplans><h3 style=margin-top:0>Тарифы</h3><div class=ck-plans>${plans}</div><p class=muted style="font-size:13px;margin:10px 0 0">За год 10 месяцев по цене 12. При смене тарифа остаток оплаченного срока пересчитывается по цене. Оплата картой, СБП, SberPay или T-Pay, <a href=/lk/billing>раздел «Оплата и счета»</a>.</p></div>`;
}

module.exports = (app, ctx) => {
  const { layout, requireUser, esc, db } = ctx;
  const CL = require('./catalog_lic')(ctx);
  app.get('/catalog', (req, res) => res.send(catalogHtml(req.user)));
  app.get('/lk/catalog', requireUser, async (req, res) => {
    const L = await CL.live(req.user.id).catch(() => ({ row: CL.get(req.user.id), seats: [], err: 'x' }));
    res.send(layout('ALPARTA Каталог', lkHtml(req.user, esc, CL, L, req.query), req.user, '/lk/catalog'));
  });
  const trial = async (req, res) => {
    let r; try { r = await CL.issueTrial(req.user, req.headers['x-real-ip'] || req.ip); } catch (e) { console.error('[catalog trial]', e); r = { error: 'Не удалось выдать ключ, попробуйте позже или напишите info@alparta.ru.' }; }
    res.redirect('/lk/catalog?' + (r.error ? 'err=' : 'ok=') + encodeURIComponent(r.error || 'Пробный ключ готов, мы отправили его на почту.'));
  };
  app.post('/lk/catalog/trial', requireUser, trial);
  app.get('/lk/catalog/trial', requireUser, trial);
  app.post('/lk/catalog/unbind', requireUser, async (req, res) => {
    const r = await CL.unbind(req.user.id, String(req.body.device || '').slice(0, 120));
    res.redirect('/lk/catalog?' + (r.error ? 'err=' : 'ok=') + encodeURIComponent(r.error || 'Устройство отвязано, место свободно.'));
  });
  app.get('/catalog.json', (req, res) => res.json({ public: PUBLIC() }));
};
module.exports.PUBLIC = PUBLIC;
