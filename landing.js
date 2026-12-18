// Alparta landing page.
// Order: first screen for two audiences (stores / buyers and service stations) with live database search -> database figures and what we add ->
// how to start -> products for stores -> product details -> free for everyone (bot, extension, catalog) ->
// plans -> FAQ -> lead form and contacts. News subscription and bots are in the first screen, after the search and in the footer.
// ALPARTA Data plans match the cabinet plans.
// Prices of all products and the discounts line come from PLANS and DISCOUNTS in catalog.js; do not change them here.
// Landing styles: public/landing.css (ln- classes), shared ones: site.css. Effects: public/site.js (respect prefers-reduced-motion).
// Button clicks with data-ev are counted (ln_events.js), report: /admin/funnel.
// All Russian phrases must be present in i18n_en.json, otherwise the English version will keep Russian text.
const fs = require('fs');
const path = require('path');
const { PLANS, PRODUCTS, DISCOUNTS } = require('./catalog');

const fmt = n => Number(n).toLocaleString('ru-RU').replace(/,/g, ' ');
const SITE = () => process.env.BASE_URL || 'https://alparta.ru';
const V = () => process.env.ASSET_V || '1';
// landing.css version comes from the file modification time, so .env does not need touching
let lnv = { at: 0, v: '1' };
const LV = () => { if (Date.now() - lnv.at > 30000) { try { lnv = { at: Date.now(), v: String(Math.round(fs.statSync(path.join(__dirname, 'public', 'landing.css')).mtimeMs / 1000)) }; } catch { lnv.at = Date.now(); } } return lnv.v; };

// channel and bot links: one place
const TG_BOT = 'https://t.me/NewALPARTABot', MAX_BOT = process.env.MAX_BOT_URL || '#';
const TG_CH = 'https://t.me/alpartanews', MAX_CH = process.env.MAX_CHANNEL_URL || '#';
const TG_ME = process.env.CONTACT_TG_URL || '#';
const TG_ME_NAME = process.env.CONTACT_TG || '';
const MAX_ME = process.env.CONTACT_MAX_URL || '#';
const PHONE = process.env.CONTACT_PHONE || '';              // display form, e.g. +7 000 000-00-00
const PHONE_RAW = PHONE.replace(/[^0-9]/g, '');             // digits only, for tel:/wa.me links
const TRIAL = '/register?p=consultant&t=trial';

// The Manrope font is self-hosted (public/fonts), no Google request: faster first screen and works where Google is unavailable
const FONTS = `<link rel=preload href=/fonts/manrope-cyr.woff2 as=font type=font/woff2 crossorigin><style>@font-face{font-family:Manrope;font-style:normal;font-weight:200 800;font-display:swap;src:url(/fonts/manrope-cyr.woff2) format('woff2');unicode-range:U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116}@font-face{font-family:Manrope;font-style:normal;font-weight:200 800;font-display:swap;src:url(/fonts/manrope-latx.woff2) format('woff2');unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF}@font-face{font-family:Manrope;font-style:normal;font-weight:200 800;font-display:swap;src:url(/fonts/manrope-lat.woff2) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}</style>`;

function head(title, desc, opts = {}) {
  const url = SITE() + encodeURI(opts.path || '/');
  return `<!doctype html><html lang=ru><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${title}</title><meta name=description content="${desc}">
${opts.noindex ? '<meta name=robots content="noindex,nofollow">' : `<link rel=canonical href="${url}">`}
<meta name=theme-color content="#0a1a3f"><meta name=color-scheme content="light only">
<link rel=icon href=/favicon.ico sizes=any><link rel=icon href=/favicon.png type=image/png><link rel=apple-touch-icon href=/apple-touch-icon.png><link rel=manifest href=/site.webmanifest>
${FONTS}
<link rel=stylesheet href=/site.css?v=${V()}><link rel=stylesheet href=/landing.css?v=${LV()}>
<meta property=og:type content=website><meta property=og:site_name content=Alparta><meta property=og:locale content=ru_RU>
<meta property=og:title content="${title}"><meta property=og:description content="${desc}"><meta property=og:url content="${url}"><meta property=og:image content="${SITE()}${opts.ogImage || '/og.jpg'}">
<meta property=og:image:width content=${opts.ogW || 1200}><meta property=og:image:height content=${opts.ogH || 630}><meta name=twitter:card content=summary_large_image>${opts.extraHead || ''}
</head><body class="${opts.bodyClass || ''}"><a class=skip href=#main>Перейти к содержимому</a>`;
}

// extension promo: pinned with the menu at the top of the screen, dismissal is remembered for a week (site.js)
const EXT_STORE = 'https://chromewebstore.google.com/detail/plonibmbdcpmclcjkbleemlilakhcegj';
const PROMO = `<div class=promo id=promo><div class=container><a href=/extension/ class=promo-in data-ev=promo_ext><span class=promo-ic><img src=/mark-96.png alt="" width=22 height=22></span><span class=promo-t><b class=promo-l>Новое: бесплатное расширение ALPARTA для браузера.</b><b class=promo-m>Расширение ALPARTA: аналоги любой детали</b> <span class=promo-s>Выделите номер детали на любом сайте — и сразу увидите аналоги, оригинальные номера и машины, на которые она ставится.</span></span><span class=promo-b>Установить<span class=promo-l> бесплатно</span> →</span></a><button class=promo-x type=button aria-label="Скрыть">✕</button></div></div>`;
const header = user => `<header class=hdr id=hdr>${PROMO}<div class=container>
  <a href=/ class=logo aria-label="Alparta — на главную"><img class=m src=/mark-96.png alt="" width=34 height=34><img class=w src=/word-sm-300.png alt=Alparta width=129 height=17></a>
  <nav class=nav id=nav aria-label="Основное меню">${user ? `${user._as ? '<a class=nav-login href=/admin/as-exit>⬅ В админку</a>' : ''}<a class=nav-login href=/lk>Кабинет</a>${(String(process.env.ADMIN_EMAILS || 'owner@example.com').toLowerCase().split(/[\s,]+/).includes(String(user.email || '').toLowerCase())) ? '<a class=nav-login href=/admin>Админка</a>' : ''}` : '<a class=nav-login href=/login>Войти / Кабинет</a>'}<a href=/#products>Магазинам</a><a href=/#free>Покупателям</a><a href=/tariffs>Тарифы</a><a href=/#faq>Вопросы</a>${process.env.CATALOG_PUBLIC === "1" ? "<a href=/catalog>Каталог</a>" : ""}<a href=/news>Новости</a></nav>
  <div class=act>${user ? `${user._as ? '<a class="btn ghost sm" href=/admin/as-exit title="Выйти из кабинета клиента">⬅ В админку</a>' : ''}<a class="btn sm login-btn" href=/lk><svg class=lg-ic viewBox="0 0 24 24" width=17 height=17 fill=none stroke=currentColor stroke-width=2 stroke-linecap=round aria-hidden=true><circle cx=12 cy=8 r=4></circle><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"></path></svg><span>Кабинет</span></a>` : `<a class="btn ghost sm login-btn" href=/login><svg class=lg-ic viewBox="0 0 24 24" width=17 height=17 fill=none stroke=currentColor stroke-width=2 stroke-linecap=round aria-hidden=true><circle cx=12 cy=8 r=4></circle><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"></path></svg><span>Войти</span></a><a class="btn sm" href=${TRIAL} data-ev=hdr_register>Попробовать<span class=ln-dsk>бесплатно</span></a>`}
  <button class=burger id=burger aria-label="Открыть меню" aria-expanded=false aria-controls=nav><span></span><span></span><span></span></button></div>
</div></header>`;

function planCards(key) {
  const p = Object.assign({}, PLANS[key]); if (key === 'consultant') p.items = require('./payg_cfg').rowItems(p.items);   // PAYG-ROW 01.12.2026
  return `${key === 'consultant' ? require('./payg_cfg').ROWCSS : ''}<div class="plans${p.items.length === 3 ? ' c3' : p.items.length === 5 ? ' c5' : ''}">${p.items.map(t => `<div class="plan${t.hot ? ' hot' : ''}${t.payg ? ' pgrow' : ''}">
    <h4>${t.name}</h4><div class=price>${t.price === 0 ? '0 ₽' : t.price ? fmt(t.price) + ' ₽' : t.priceText}${t.per ? ` <small>${t.per}</small>` : ''}</div>
    <div class=muted style=font-size:14px>${t.sub || ''}</div><ul>${t.feats.map(f => `<li>${f}</li>`).join('')}</ul>
    <a class="btn ${t.hot || t.payg ? 'grad' : 'ghost'}" href="/register?p=${key}&t=${t.id}" data-ev="plan_${key}_${t.id}">${t.cta || 'Подключить'}</a></div>`).join('')}</div>
    ${p.note ? `<p class=note>${p.note}</p>` : ''}${key === 'consultant' ? require('./payg_cfg').rowNote() : ''}`;
}

const KD = process.env.DATA_SITE_URL || '/data';
const BRANDS = ['BOSCH', 'MANN-FILTER', 'TRW', 'MAHLE', 'SACHS', 'LuK', 'FEBI BILSTEIN', 'VALEO', 'NGK', 'DENSO', 'GATES', 'CONTITECH', 'SKF', 'KYB', 'LEMFÖRDER', 'HELLA', 'FILTRON', 'NISSENS', 'BREMBO', 'ATE', 'TEXTAR', 'MONROE', 'INA', 'DAYCO', 'HENGST', 'KNECHT', 'SWAG', 'RUVILLE', 'CORTECO', 'ELRING', 'HAVAL', 'CHERY', 'GEELY'];

// "subscribe" and "bot" buttons as one piece so they look the same everywhere (place records where it was clicked)
const subBtns = place => `<a class="ln-chip tg" href=${TG_CH} target=_blank rel=noopener data-ev="sub_tg_${place}"><i aria-hidden=true>✈️</i>Новости в Telegram</a><a class="ln-chip mx" href=${MAX_CH} target=_blank rel=noopener data-ev="sub_max_${place}"><i aria-hidden=true>💬</i>Канал в MAX</a>`;
const botBtns = place => `<a class="ln-chip tg" href="${TG_BOT}?start=site_${place}" target=_blank rel=noopener data-ev="bot_tg_${place}"><i aria-hidden=true>🤖</i>Бот @NewALPARTABot</a><a class="ln-chip mx" href=${MAX_BOT} target=_blank rel=noopener data-ev="bot_max_${place}"><i aria-hidden=true>💬</i>Бот в MAX</a>`;

// FAQ: used both on the page and in the FAQPage markup for search engines
const FAQ = [
  ['Сколько стоит попробовать?', 'Ничего. ИИ-консультант — 3 дня бесплатно со всеми возможностями, демо базы и проценка — 1 000 позиций бесплатно. Поиск на сайте, бот @NewALPARTABot и расширение для браузера бесплатны всегда. Карта не нужна, автоматических списаний нет.'],
  ['Я не магазин, а покупатель или работаю в СТО. Мне это подходит?', 'Да. Проверить номер, найти аналоги и узнать, подходит ли деталь к машине, можно бесплатно: поиском на этой странице, в боте @NewALPARTABot (Telegram и MAX) или расширением для браузера. Регистрация не нужна.'],
  ['Нужен ли ABCP, чтобы пользоваться сервисами?', 'Нет. База, проценка и консультант работают с любым сайтом и любой учётной системой. Витрина сделана именно для магазинов на ABCP: она работает поверх вашего ABCP и не требует переезда.'],
  ['Откуда берутся данные в базе?', 'Мы круглосуточно собираем и сводим данные из открытых каталогов, прайсов поставщиков и справочников производителей, нормализуем бренды и номера. База пополняется каждый день: только что добавили около 9,8 млн новых артикулов с кроссами и применяемостью, сейчас добавляем китайские и турецкие марки.'],
  ['Есть ли запчасти для китайских машин?', 'Да, и их становится больше: добавляем около 737 тысяч карточек для Chery, Haval, Geely и других китайских марок из 47 источников. Если номера нет, мы ставим его в очередь на сбор.'],
  ['Консультант может ошибиться в номере детали?', 'Номера и цены консультант берёт только из базы и вашего прайса и не придумывает их. Если данных не хватает, он прямо говорит об этом и просит VIN или передаёт вопрос менеджеру.'],
  ['Как вставить консультанта на сайт?', 'Одна строка кода в шаблон сайта. На ABCP это делается в панели: «Внешний вид и контент», блок скриптов. Можем подключить сами — напишите нам в Telegram.'],
  ['Как оплатить?', 'Картой онлайн прямо в кабинете: выбрали тариф, оплатили, доступ включился сразу, чек придёт на почту. Либо по счёту на юрлицо или ИП: в разделе «Оплата и счета» укажите название и ИНН и выберите тариф, PDF-счёт с нашими реквизитами готов сразу. НДС не облагается.'],
  ['Есть обмен с 1С?', 'Да: выгрузки в форматах для 1С, YML-фид, API и вебхуки. Витрина умеет забирать остатки и цены вашего склада из 1С.'],
];

const VIDEO = require('./video');   // promo video
function landing({ user, lang }) {
  const K = kbNums();   // database figures come from live statistics, same as on /data
  const ld = [
    { '@context': 'https://schema.org', '@type': 'Organization', name: 'Alparta', url: SITE(), logo: SITE() + '/icon-512.png', email: 'info@alparta.ru', telephone: PHONE_RAW ? '+' + PHONE_RAW : undefined,
      description: 'Сервисы для магазинов автозапчастей: база запчастей по API, ИИ-консультант, проценка, витрина для ABCP.',
      sameAs: [TG_CH, TG_BOT, (PHONE_RAW ? 'https://wa.me/' + PHONE_RAW : null), MAX_ME].filter(Boolean), contactPoint: [{ '@type': 'ContactPoint', contactType: 'sales', url: TG_ME, telephone: PHONE_RAW ? '+' + PHONE_RAW : undefined, email: 'info@alparta.ru', availableLanguage: ['ru', 'en'] }] },
    { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Alparta', url: SITE(), inLanguage: 'ru' },
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
  ];
  return head('Alparta — база автозапчастей и ИИ-консультант для магазинов', 'Найдите любую автозапчасть: аналоги, OEM-номера, применяемость и цена рынка по 15+ млн артикулов. Магазинам — ИИ-консультант на сайт, проценка прайсов и API. 3 дня бесплатно.') + header(user) + `<main id=main>
<section class="hero ln-hero" aria-label="О сервисе"><div class=hero-bg aria-hidden=true><i class="blob b1"></i><i class="blob b2"></i><i class="blob b3"></i><i class=grid></i></div>
<div class=container><div class=ln-htext>
  <span class="ln-tag rv"><b><span>${K.A}</span> млн</b> артикулов · <b><span>${K.C}</span> млн</b> кроссов · ИИ-подбор</span>
  <h1 class=rv>Любая автозапчасть — <span>за секунду</span></h1>
  <p class="ln-sub rv">Аналоги, оригинальные номера, на какие машины подходит и цена рынка. Покупателям и СТО — бесплатно. Магазинам — ИИ-консультант, который продаёт с вашего склада, проценка прайсов и база по API.</p>
  <div class="ln-aud rv">
    <div class="ln-audc shop"><div class=ln-audh><i aria-hidden=true>🏪</i><b>У меня магазин запчастей</b></div><p>Консультант на сайт отвечает покупателям 24/7 и ведёт к заказу. Проценка покажет, где вы дороже рынка.</p>
      <a class="btn grad" href=${TRIAL} data-ev=hero_register>3 дня бесплатно →</a><span class=ln-audn>без карты и программиста</span></div>
    <div class="ln-audc buy"><div class=ln-audh><i aria-hidden=true>🔧</i><b>Ищу деталь или работаю в СТО</b></div><p>Проверьте номер в окне поиска или спросите бота: аналоги, оригинал и подходит ли к машине.</p>
      <div class=ln-audb>${botBtns('hero')}</div></div>
  </div>
</div>
<div class="ln-search rv" id=demo><div class=ln-sh><b>Проверьте любой номер</b><span>бесплатно, без регистрации</span></div>
  <form id=demoForm class=demo-form autocomplete=off><input id=demoQ name=q placeholder="Например: W712/75 или GDB3480" maxlength=60 required aria-label="Номер детали"><button class="btn grad" id=demoBtn>Найти</button></form>
  <div class=demo-chips>Примеры: <button type=button data-q="MANN W712/75">MANN W712/75</button><button type=button data-q="TRW GDB3480">TRW GDB3480</button><button type=button data-q="0451103316">0451103316</button><button type=button data-q="LR004459">LR004459</button></div>
  <div id=demoOut class=demo-out aria-live=polite><div class=ln-ph><div><b>Что покажем</b><span>Название, бренд и фото</span><span>Аналоги и OEM-номера</span><span>Машины, на которые подходит</span><span>Минимальная цена рынка</span></div></div></div>
</div></div></section>

<div class=container><div class=stats>
  <div class="stat rv"><b><span data-count=${K.num.A} data-dec=1>${K.A}</span> млн</b><span>артикулов запчастей</span></div>
  <div class="stat rv"><b><span data-count=${K.num.C} data-dec=${K.CD}>${K.C}</span>+ ${K.CU}</b><span>кроссов и OEM-номеров</span></div>
  <div class="stat rv"><b><span data-count=${K.num.P} data-dec=${K.PD}>${K.P}</span>+ ${K.PU}</b><span>связок «деталь — автомобиль»</span></div>
  <div class="stat rv"><b><span data-count=${K.num.I} data-dec=1>${K.I}</span> млн</b><span>фотографий деталей</span></div>
</div>
<div class="ln-grow rv"><div class=ln-growh><span class=ln-live aria-hidden=true></span><b>База пополняется каждый день.</b> Что добавили и добавляем:</div>
  <div class=ln-growl><div><b>+9,8 млн артикулов</b><span>новые номера с кроссами и применяемостью по маркам и моделям</span></div>
  <div><b>Китайские автомобили</b><span>≈737 тыс. карточек для Chery, Haval, Geely и других марок из 47 источников</span></div>
  <div><b>Турецкий рынок</b><span>каталоги турецких производителей и оригинальные номера</span></div></div></div>
<p class="kdline rv">Данные — технологическая база <a href=${KD} target=_blank rel=noopener>ALPARTA Data</a>: собирается и обновляется круглосуточно. Alparta — витрина и кабинет для работы с ней. <a href=/data>База в цифрах →</a></p></div>

<div class=marquee aria-label="Бренды в базе"><div class=track>${BRANDS.concat(BRANDS).map(b => `<span>${b}</span>`).join('')}</div></div>

${lang === 'en' ? '' : VIDEO.block('home')}

<section class=alt id=how><div class=container>
  <div class="sh rv"><div class=k>Как начать</div><h2>Три шага — и консультант работает на вашем сайте</h2><p>Без программиста и без оплаты вперёд. Если удобнее — подключим сами.</p></div>
  <div class=ln-steps>
    <div class="ln-step rv"><span>1</span><b>Проверьте базу</b><p>Найдите пару своих ходовых номеров в поиске выше — посмотрите, что знает база.</p></div>
    <div class="ln-step rv"><span>2</span><b>Создайте кабинет</b><p>Почта и пароль или вход через Telegram. 3 дня консультанта и 1 000 позиций проценки — бесплатно.</p></div>
    <div class="ln-step rv"><span>3</span><b>Вставьте одну строку</b><p>Код консультанта — в шаблон сайта, на ABCP — в панели. Цены и наличие подтянутся из вашего ABCP.</p></div>
  </div>
  <div class="ln-cta rv"><a class="btn grad lg" href=${TRIAL} data-ev=how_register>Создать кабинет — 3 дня бесплатно</a><a class="btn ghost lg" href=${TG_ME} target=_blank rel=noopener data-ev=how_tg_manager>Подключите нас — написать в Telegram</a></div>
</div></section>

<section id=products><div class=container>
  <div class="sh rv"><div class=k>Магазинам запчастей</div><h2>Всё, что нужно магазину, — в одном кабинете</h2><p>Каждый продукт работает сам по себе и вместе с остальными. Один вход, один кабинет, один счёт.</p></div>
  <div class=prods>${PRODUCTS.map(p => `<div class="prod rv"><span class="badge ${p.badgeCls}">${p.badge}</span><div class=ic aria-hidden=true>${p.icon}</div><h3>${p.name}</h3><p>${p.short}</p>
    <ul>${p.bullets.map(b => `<li>${b}</li>`).join('')}</ul>
    <div class=foot><a class=btn href="${p.cta || '/register?p=' + p.id}" data-ev="prod_${p.id}">${p.id === 'store' ? 'Оставить заявку' : p.id === 'procenka' ? 'Проценить бесплатно' : p.id === 'consultant' ? '3 дня бесплатно' : 'Подключить'}</a><a class="btn ghost" href=${p.more || '#' + p.id}>Подробнее</a></div></div>`).join('')}</div>
  <h3 class=rv style="margin:48px 0 0;font-size:20px">Ещё модули внутри кабинета</h3>
  <div class=mods>
    <div class="mod rv"><b>Переоценка склада</b><span>Загрузите свой прайс: покажем рынок по каждой позиции и посчитаем новую цену по вашим правилам.</span></div>
    <div class="mod rv"><b>Карточки WB и Ozon</b><span>Готовые карточки товаров с фото, применяемостью и характеристиками из базы.</span></div>
    <div class="mod rv"><b>Мониторинг цен</b><span>Список артикулов под наблюдением: сообщим, когда цена на рынке изменилась.</span></div>
    <div class="mod rv"><b>Выгрузки и 1С</b><span>Excel, CSV, JSON, YML-фид и обмен с 1С. Вебхуки для ваших систем.</span></div>
  </div>
</div></section>

<section class=alt><div class=container>
  <div class=detail id=consultant><div class="mock chat rv" id=chatMock><div class=bar><i></i><i></i><i></i></div><div class=mcap>Пример диалога</div>
    <div class="msg me">Нужны передние колодки на Солярис 2015</div>
    <div class=msg>Hyundai Solaris I, 2015. Подходят оригинал и аналоги. В наличии у вас: TRW — 1 850 ₽, Sangsin — 1 240 ₽. Положить в корзину?</div>
    <div class="msg me">А по VIN проверить можно?</div>
    <div class=msg>Пришлите VIN — сверю по каталогу и скажу точный номер.</div>
    <div class="typing"><i></i><i></i><i></i></div>
  </div><div class=rv>
    <span class="badge b">ИИ-консультант</span><h3>Консультант, который знает запчасти и ваш склад</h3>
    <p>Окно на вашем сайте: покупатель пишет или говорит голосом, что ему нужно. Консультант определяет машину, подбирает детали по нашей базе и каталогу, показывает ваши цены и наличие и ведёт к заказу. Ночью и в выходные тоже.</p>
    <div class=feat>
      <div><b>Подбор по машине и VIN</b>марка, модель, год или VIN</div>
      <div><b>Ваши цены и наличие</b>номера и цены не выдумывает</div>
      <div><b>Голос</b>покупатель просто говорит, что ищет</div>
      <div><b>Вход покупателя</b>по коду из письма: заказы и гараж</div>
      <div><b>Одна строка кода</b>на любой сайт, на ABCP — в панели</div>
      <div><b>Китайские марки без догадок</b>мотор не подтверждён: консультант уточняет, а не гадает</div>
      <div><b>Масла и жидкости от оригинала</b>сначала номер производителя авто, потом аналоги</div>
      <div><b>Неверный подбор</b>кнопка под ответом, заявки разбираются сами</div>
      <div><b>Подсказка и автораскрытие</b>привлекают покупателя, настраиваются в кабинете</div>
      <div><b>Уже у клиентов</b>Магазины автозапчастей и сервисы</div>
    </div>
    <p class=dcta><button class="btn grad" type=button id=tryConsultant data-ev=try_consultant>Поговорить с консультантом</button><a class="btn ghost" href=${TRIAL} data-ev=consultant_register>3 дня бесплатно</a><a class="btn ghost" href=/abcp>Для магазинов на ABCP →</a></p>
  </div></div>

  <div class=detail id=procenka><div class="mock rv"><div class=bar><i></i><i></i><i></i></div><div class=mcap>Пример проценки прайса</div>
    <table><tr><td>BOSCH 0451103316</td><td>420 ₽</td></tr><tr><td class=sub2>ваша цена 520 ₽</td><td class=up>+23,8%</td></tr><tr><td>MANN W712/75</td><td>327 ₽</td></tr><tr><td class=sub2>ваша цена 340 ₽</td><td>+4%</td></tr><tr><td>TRW GDB3480</td><td>2 602 ₽</td></tr><tr><td class=sub2>ваша цена 2 490 ₽</td><td class=down>−4,3%</td></tr></table>
  </div><div class=rv>
    <span class="badge b">Проценка и прайсы</span><h3>Проценка списком и прайсом</h3>
    <p>Вставьте номера или загрузите свой прайс в Excel. По каждой позиции покажем минимальную цену на рынке, число предложений и аналоги, а если в прайсе есть ваша цена — насколько она выше или ниже рынка. Результат скачивается в Excel.</p>
    <div class=feat>
      <div><b>До 500 строк за раз</b>списком или файлом .xlsx и .csv</div>
      <div><b>Колонки найдём сами</b>по заголовкам «Бренд», «Артикул», «Цена»</div>
      <div><b>Ваша цена против рынка</b>что поднять, а где вы дешевле всех</div>
      <div><b>Честная цена рынка</b>только свежие цены поставщиков, выбросы отсекаем, пометим, если предложений мало</div>
      <div><b>Цены вашего региона</b>склады рядом с вами и срок доставки, 89 регионов</div>
    </div>
    <p class=dcta><a class="btn grad" href="/register?p=procenka" data-ev=procenka_register>Проценить бесплатно</a></p>
  </div></div>

  <div class=detail id=data><div class=rv>
    <span class="badge b">ALPARTA Data</span><h3>Живая база автозапчастей по API</h3>
    <p>Не нужно собирать и склеивать прайсы и справочники. Один запрос возвращает деталь целиком: название, бренд, аналоги, оригинальные номера, на какие машины подходит, фото и цены поставщиков. Сбор данных идёт круглосуточно.</p>
    <div class=feat>
      <div><b>Поиск по артикулу</b>понимает «грязные» номера и разные написания брендов</div>
      <div><b>Кроссы и OEM</b>замены по любому номеру и номера автопроизводителей, ошибочные пары прячем сами</div>
      <div><b>Применяемость</b>марка, модель, двигатель, годы: легковые, грузовые, мото</div>
      <div><b>Подбор по VIN</b>и по марке-модели, гараж клиентов</div>
      <div><b>Проценка списком</b>сотня номеров — одна таблица</div>
      <div><b>REST API</b>токен, песочница, документация, вебхуки</div>
    </div>
    <p class=dcta><a class="btn grad" href="/register?p=data&t=free" data-ev=data_register>Демо-доступ бесплатно</a><a class="btn ghost" href=${KD} target=_blank rel=noopener>Сайт базы ALPARTA Data ↗</a></p>
  </div><div class="mock rv"><div class=bar><i></i><i></i><i></i></div><div class=mcap>Пример ответа API</div>
    <code>POST /kd/api/v1/bulk
{"items":[{"brand":"MANN","number":"W712/75"}]}

{ "name": "Фильтр масляный",
  "brand": "Mann+Hummel",
  "crosses": 1685, "appl": 1320,
  "imgs": 8, "min_price": 327, "offers": 468 }</code>
  </div></div>

  <div class=detail id=store><div class=rv>
    <span class="badge b">Витрина для ABCP</span><h3>Быстрая витрина для магазина на ABCP</h3>
    <p>Новый современный сайт поверх вашего ABCP. Заказы, клиенты и цены остаются в ABCP, а покупатель видит быстрый поиск, карточки с фото и применяемостью из нашей базы и встроенного консультанта.</p>
    <div class=feat>
      <div><b>Поиск с аналогами</b>по артикулу, с кроссами и подсказками</div>
      <div><b>Карточки деталей</b>фото, характеристики, применяемость</div>
      <div><b>Подбор по авто и VIN</b>каталог по марке и запрос по VIN</div>
      <div><b>Корзина и заказ</b>заказы уходят в ваш ABCP как обычно</div>
      <div><b>Обмен с 1С</b>остатки и цены вашего склада</div>
      <div><b>Консультант внутри</b>уже встроен и настроен</div>
    </div>
    <p class=dcta><a class="btn grad" href="/register?p=store" data-ev=store_request>Оставить заявку</a><a class="btn ghost" href=${process.env.WIDGET_HOST || '#'} target=_blank rel=noopener>Посмотреть пример</a></p>
  </div><div class="mock rv"><div class=bar><i></i><i></i><i></i></div><div class=mcap>Пример поиска на витрине</div>
    <div class=msearch><b>Поиск: 58101-1RA00</b><span>Колодки тормозные передние · 24 аналога</span></div>
    <table><tr><td>HYUNDAI/KIA 58101-1RA00 · оригинал</td><td>3 420 ₽</td></tr><tr><td>TRW GDB3480 · в наличии</td><td>1 850 ₽</td></tr><tr><td>Sangsin SP1188 · в наличии</td><td>1 240 ₽</td></tr><tr><td>Brembo P30 055 · 2 дня</td><td>2 960 ₽</td></tr></table>
  </div></div>
</div></section>

<section id=free><div class=container>
  <div class="sh rv"><div class=k>Покупателям и СТО</div><h2>Бесплатно для всех, кто ищет запчасти</h2><p>Без регистрации и оплаты: проверить номер, найти аналог подешевле и убедиться, что деталь подойдёт к машине.</p></div>
  <div class=ln-free>
    <div class="ln-fc ln-fbot rv" id=tg><div class=ln-fh><span class=ln-fi aria-hidden=true>🤖</span><div><b>Бот в Telegram и MAX</b><em>@NewALPARTABot</em></div></div>
      <ul><li>Номер детали — аналоги, оригинал и машины</li><li>Вопрос словами или голосом, понимает VIN</li><li>Список номеров или Excel — цена рынка по каждой позиции</li></ul>
      <div class=ln-fb>${botBtns('free')}</div></div>
    <div class="ln-fc rv" id=ext><div class=ln-fh><span class=ln-fi aria-hidden=true>🧩</span><div><b>Расширение для браузера</b><em>Chrome, Яндекс Браузер, Edge, Firefox</em></div></div>
      <ul><li>Выделите номер на любом сайте — рядом карточка детали</li><li>175 аналогов за секунду, без вкладок и копирования</li><li>Свой список деталей, чтобы сравнить цены позже</li></ul>
      <div class=ln-fb><a class="btn grad" href=/extension/ data-ev=free_ext>Установить бесплатно</a></div></div>
    <div class="ln-fc rv"><div class=ln-fh><span class=ln-fi aria-hidden=true>📚</span><div><b>Каталог запчастей</b><em>карточки с фото и применяемостью</em></div></div>
      <ul><li>Аналоги и оригинальные номера по брендам</li><li>На какие машины ставится деталь</li><li>Цена рынка и число предложений</li></ul>
      <div class=ln-fb><a class="btn ghost" href=/zapchasti data-ev=free_catalog>Открыть каталог</a><a class="btn ghost" href=/assistant data-ev=free_assistant>Спросить ИИ-консультанта</a></div></div>
  </div>
  <div class="ln-subbar rv"><div><b>Новости ALPARTA</b><span>Новые возможности, обновления базы и акции — коротко, раз в несколько дней.</span></div><div class=ln-subb>${subBtns('free')}</div></div>
</div></section>

<section class=alt id=pricing><div class=container>
  <div class="sh rv"><div class=k>Тарифы</div><h2>Платите только за то, чем пользуетесь</h2><p>Оплата по счёту для юрлиц и ИП. Тариф можно сменить в любой момент в кабинете.</p></div>
  <div class="tabs rv" role=tablist>${Object.entries(PLANS).sort((x, y) => (y[0] === "consultant") - (x[0] === "consultant")).map(([k, p], i) => `<button role=tab aria-selected=${i ? 'false' : 'true'} class="${i ? '' : 'on'}" data-k=${k}>${p.title}</button>`).join('')}</div>
  ${Object.keys(PLANS).sort((x, y) => (y === "consultant") - (x === "consultant")).map((k, i) => `<div class=pl role=tabpanel data-k=${k}${i ? ' hidden' : ''}>${planCards(k)}</div>`).join('')}
  <p class="disc rv">🎁 ${DISCOUNTS}</p>
  <style>.plans.c5{grid-template-columns:repeat(5,1fr);gap:12px}.plans.c5 .plan{padding:20px}.plans.c5 .price{font-size:28px;white-space:nowrap}.plans.c5 .price small{font-size:13px}.plans:not(.c3):not(.c5) .price{font-size:30px;white-space:nowrap}.disc{margin:18px 0 0;padding:14px 18px;border-radius:14px;background:#fff4e8;color:#7a3d0c;font-weight:700;font-size:15px;line-height:1.5}
  @media(max-width:1020px){.plans.c5{grid-template-columns:repeat(2,1fr)}}@media(max-width:760px){.plans.c5{grid-template-columns:1fr}}</style>
</div></section>

<section id=faq><div class=container>
  <div class="sh rv"><div class=k>Вопросы</div><h2>Частые вопросы</h2></div>
  <div class=faq>${FAQ.map(([q, a]) => `<details class=rv><summary>${q}</summary><p>${a}</p></details>`).join('')}</div>
</div></section>

<div class=container id=lead><div class="leadbox rv"><div><h2>Расскажите о своём магазине</h2><p>Оставьте контакт: покажем сервисы на ваших данных и подберём тариф. Ответим в течение рабочего дня.</p>
  <ul class=lead-pts><li>Разбор вашего прайса против рынка</li><li>Консультант на вашем складе</li><li>Расчёт тарифа под ваш объём</li></ul>
  <div class=ln-contacts><a href=tel:+${PHONE_RAW} data-ev=lead_phone><i aria-hidden=true>📞</i><span><b>Позвонить</b>${PHONE} — служебный номер ALPARTA</span></a><a href=${TG_ME} target=_blank rel=noopener data-ev=lead_tg_manager><i aria-hidden=true>✈️</i><span><b>Написать в Telegram</b>${TG_ME_NAME} — ответим быстрее всего</span></a><a href=https://telemost.yandex.ru/j/ID target=_blank rel=noopener data-ev=lead_telemost><i aria-hidden=true>🎥</i><span><b>Созвониться в Телемосте</b>видеосвязь Яндекса, без установки</span></a><a href=https://wa.me/${PHONE_RAW} target=_blank rel=noopener data-ev=lead_whatsapp><i aria-hidden=true>💬</i><span><b>WhatsApp</b>на том же номере ${PHONE}</span></a><a href=${MAX_ME} target=_blank rel=noopener data-ev=lead_max><i aria-hidden=true>💬</i><span><b>MAX</b>на том же номере ${PHONE}</span></a><a href=mailto:info@alparta.ru data-ev=lead_mail><i aria-hidden=true>✉️</i><span><b>Почта</b>info@alparta.ru</span></a></div></div>
  <form method=post action=/lead id=leadForm data-ev=lead_submit><input type=text name=name placeholder="Как к вам обращаться" required maxlength=80 aria-label="Имя">
  <input type=text name=contact placeholder="Телефон, почта или Telegram" required maxlength=120 aria-label="Контакт">
  <input type=text name=site placeholder="Сайт магазина (если есть)" maxlength=120 aria-label="Сайт">
  <select name=product aria-label="Что интересует"><option value="">Что интересует</option>${PRODUCTS.map(p => `<option value=${p.id}>${p.name}</option>`).join('')}<option value=all>Всё сразу</option></select>
  <input type=text name=website class=hp tabindex=-1 autocomplete=off aria-hidden=true>
  <button class="btn grad lg">Отправить заявку</button><span class=fine>Нажимая кнопку, вы соглашаетесь с <a href=/privacy>политикой обработки данных</a></span></form>
</div></div>
</main>
${footer()}
<button class=totop id=totop aria-label="Наверх">↑</button>
${process.env.WIDGET_DEMO_KEY ? `<script src="${process.env.WIDGET_HOST || ''}/widget.js" data-key="${process.env.WIDGET_DEMO_KEY}" async></script>` : ''}
<script src=/site.js?v=${V()} defer></script>
${ld.map(o => `<script type=application/ld+json>${JSON.stringify(o)}</script>`).join('')}
</body></html>`;
}

const { verLabel } = require('./version');
const { kbNums } = require('./kbnums');
const REQ = require('./requisites');
const footer = () => `<div class=ln-fsub><div class=container><div class=ln-fsubin><div><b>Будьте в курсе ALPARTA</b><span>Новости в канале, подбор деталей — в боте. Бесплатно.</span></div><div class=ln-fsubb>${subBtns('footer')}${botBtns('footer')}</div></div></div></div>
<footer><div class=container><div><a href=/ class=logo><img src=/mark-96.png style=height:30px alt="" width=30 height=30><img src=/word-white-300.png style=height:15px alt=Alparta width=114 height=15></a>
  <p style=max-width:340px;margin-top:14px>Сервисы для магазинов автозапчастей: консультант, проценка, витрина для ABCP и кабинет для работы с базой.</p>
  <p class=kdfoot>Работает на базе <a href=${KD} target=_blank rel=noopener>ALPARTA Data</a></p>
  <p class=ln-fcont>Связаться: <a href=tel:+${PHONE_RAW} data-ev=footer_phone>${PHONE}</a> · <a href=${TG_ME} target=_blank rel=noopener data-ev=footer_tg_manager>Telegram ${TG_ME_NAME}</a> · <a href=https://wa.me/${PHONE_RAW} target=_blank rel=noopener data-ev=footer_whatsapp>WhatsApp</a> · <a href=${MAX_ME} target=_blank rel=noopener data-ev=footer_max>MAX</a> · <a href=https://telemost.yandex.ru/j/ID target=_blank rel=noopener data-ev=footer_telemost>Созвон в Телемосте</a> · <a href=mailto:info@alparta.ru>info@alparta.ru</a></p><p>© ${new Date().getFullYear()} Alparta · <a href=/changelog>${verLabel()}</a></p><p class=ln-frq style="font-size:13px;opacity:.85;margin-top:6px">${REQ.footerLine}</p></div>
  <div class=cols><div><b>Продукты</b>${PRODUCTS.map(p => `<a href=${p.more || '/#' + p.id}>${p.name}</a>`).join('')}<a href=/abcp>Консультант для ABCP</a></div>
  <div><b>Экосистема</b><a href=${KD} target=_blank rel=noopener>ALPARTA Data — база запчастей</a><a href=/extension/>Расширение для браузера</a><a href=${TG_BOT} target=_blank rel=noopener>Telegram-бот @NewALPARTABot</a><a href=${MAX_BOT} target=_blank rel=noopener>Бот ALPARTA в MAX</a><a href=${TG_CH} target=_blank rel=noopener>Новости: канал @alpartanews</a><a href=${MAX_CH} target=_blank rel=noopener>Новости: канал ALPARTA в MAX</a><a href=/assistant>ИИ-консультант</a><a href=/tariffs>Тарифы</a><a href=/news>Новости Alparta</a><a href=/zapchasti>Каталог запчастей</a>${process.env.CATALOG_PUBLIC === "1" ? "<a href=/catalog>ALPARTA Каталог для Windows и веб</a>" : ""}<a href=/data>База в цифрах</a></div>
  <div><b>Документы</b><a href=/partners>Партнёрская программа</a><a href=/partners/oferta>Оферта партнёра</a><a href=/oferta>Публичная оферта</a><a href=/payment>Оплата и возврат</a><a href=/privacy>Политика данных</a><a href=/requisites>Реквизиты</a><a href=/login>Вход в кабинет</a></div></div>
</div></footer>`;

function page(title, inner, user, opts = {}) {
  return head(title + ' — Alparta', opts.desc || title, { path: opts.path, noindex: opts.noindex, ogImage: opts.ogImage, ogW: opts.ogW, ogH: opts.ogH, extraHead: opts.extraHead }) + header(user) + `<main id=main><section class=page><div class=container style=max-width:860px>${inner}</div></section></main>` + footer() + `<script src=/site.js?v=${V()} defer></script></body></html>`;
}

module.exports = { landing, page, head, header, footer, V, planCards };
