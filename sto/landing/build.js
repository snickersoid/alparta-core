// Builds the static landing pages (v2): node build.js -> index.html, buh/index.html
// Images: img/l-*.webp (prep-img.sh), screenshots img/s-*.webp (prep-shots.sh). Icons are inline SVG.
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');
const A = '/sto/lp', V = 'v=2';
const IMG = path.join(__dirname, 'img');
const dim = {};
const wh = f => { if (!dim[f]) { try { dim[f] = execSync(`identify -format "%w %h" "${path.join(IMG, f)}"`).toString().trim().split(' ').map(Number); } catch { dim[f] = [390, 800]; } } return dim[f]; };

// ---------- icons (24x24, stroke 1.75) ----------
const P = {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  cart: '<circle cx="9" cy="19.5" r="1.4"/><circle cx="18" cy="19.5" r="1.4"/><path d="M3 4h2.4l2.3 11h10.4l1.9-8H6.2"/>',
  wo: '<rect x="5.5" y="4.5" width="13" height="17" rx="2.2"/><path d="M9 4.5V3h6v1.5M9 12.5l2.2 2.2 3.8-4"/><path d="M9 18h6"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.6"/><path d="M10.5 18.5h3"/>',
  cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.6"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="M8 14h2M14 14h2M8 17h2"/>',
  book: '<path d="M12 6.5C10.4 5 8 4.5 4 4.5v14c4 0 6.4.5 8 2 1.6-1.5 4-2 8-2v-14c-4 0-6.4.5-8 2zM12 6.5v14"/>',
  cam: '<rect x="3" y="6.5" width="12.5" height="11" rx="2.6"/><path d="m15.5 11 5-3v8l-5-3z"/>',
  chat: '<path d="M20.5 11.8a8 8 0 0 1-11.6 7.1L3.5 20.5l1.7-4.9a8 8 0 1 1 15.3-3.8z"/><path d="M8.5 11.8h.01M12 11.8h.01M15.5 11.8h.01"/>',
  wallet: '<path d="M4 8V6.5A2.5 2.5 0 0 1 6.5 4H17v3"/><rect x="3.5" y="7" width="17" height="13" rx="2.6"/><path d="M16 13.5h2"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  bell: '<path d="M6 16.5V11a6 6 0 1 1 12 0v5.5l1.6 2H4.4zM10 21h4"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  users: '<circle cx="9" cy="8.5" r="3.3"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 5.5a3.2 3.2 0 0 1 0 6M18 14.8c1.8.7 3 2.4 3 5.2"/>',
  shield: '<path d="M12 3 5 6v5.5c0 4.2 2.9 7.6 7 9.5 4.1-1.9 7-5.3 7-9.5V6z"/><path d="m9 12 2.2 2.2L15 10"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1"/>',
  send: '<path d="M21 3 10.5 13.5M21 3l-6.5 18-4-7.5L3 9.5z"/>',
  wrench: '<path d="M14.5 6.5a4 4 0 0 1 5.2-3.2l-2.4 2.4.5 2 2 .5 2.4-2.4a4 4 0 0 1-5.2 5.1L8.6 20.2a2 2 0 0 1-2.8-2.8z"/>',
  file: '<path d="M7 3h7l4.5 4.5V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h4.5M9 13h6M9 16.5h6"/>',
  sync: '<path d="M20 12a8 8 0 0 0-14-5.3L4 9M4 4v5h5M4 12a8 8 0 0 0 14 5.3L20 15M20 20v-5h-5"/>',
  layers: '<path d="m12 3.5 9 4.8-9 4.8-9-4.8zM3 12.5l9 4.8 9-4.8M3 16.7l9 4.8 9-4.8"/>',
  box: '<path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5zM3.5 7.5 12 12l8.5-4.5M12 12v9"/>',
  gift: '<rect x="3.5" y="9" width="17" height="11" rx="2"/><path d="M12 9v11M3 9h18M12 9c-3 0-4.5-1-4.5-2.7S10 4 12 9zM12 9c3 0 4.5-1 4.5-2.7S14 4 12 9z"/>',
  money: '<rect x="3" y="6.5" width="18" height="11" rx="2.4"/><circle cx="12" cy="12" r="2.6"/><path d="M6.5 12h.01M17.5 12h.01"/>',
  mobile: '<rect x="7" y="2.5" width="10" height="19" rx="2.6"/><path d="M10.5 18.5h3"/>',
  zap: '<path d="M13 3 5 13.5h6l-1 7.5 8-10.5h-6z"/>',
};
const ic = (n, c = '') => `<svg class="i ${c}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[n]}</svg>`;
const ico = n => `<span class="s-ico">${ic(n)}</span>`;

// ---------- shared fragments ----------
const head = (title, desc, canon, og) => `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${title}</title><meta name="description" content="${desc}"><link rel="canonical" href="https://alparta.ru${canon}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${desc}"><meta property="og:type" content="website"><meta property="og:locale" content="ru_RU"><meta property="og:image" content="https://alparta.ru${A}/img/${og}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="theme-color" content="#07133a">
<link rel="icon" href="/favicon.png"><link rel="preload" href="/fonts/manrope-cyr.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="${A}/sto.css?${V}"></head><body>`;
const header = cur => `<header class="s-h"><div class="s-c"><a href="/" class="s-logo"><img class="m" src="/mark.png" alt="" width="30" height="30"><img class="w" src="/word-sm.png" alt="ALPARTA" height="15"><em>СТО</em></a>
<nav class="s-nav">${cur === 'buh' ? '<a href="/sto/">Всё для СТО</a><a href="#features">Функции</a><a href="#act">Акт и сверка</a><a href="#faq">Вопросы</a>' : '<a href="#modules">Возможности</a><a href="#client">У клиента</a><a href="#start">Как подключиться</a><a href="/sto/buh/">Бухгалтерия</a><a href="#faq">Вопросы</a>'}</nav>
<a class="s-btn grad sm" href="#lead">Заказать демо</a></div></header>`;
const DEMO = '/sto/zapis/demo';
const form = (src, title, sub) => `<section class="s-sec dark" id="lead"><div class="s-c s-form"><div><div class="s-k">Заявка</div><h2>${title}</h2><p class="s-lead">${sub}</p>
<ul class="s-ul" style="margin-top:22px"><li>${ic('check')}Ответим в течение рабочего дня</li><li>${ic('check')}Покажем на демо-кабинете и подключим под ваш сервис</li><li>${ic('check')}Ничего не нужно устанавливать</li></ul>
<a class="s-demo" href="${DEMO}" target="_blank" rel="noopener">${ic('eye')}Открыть демо-кабинет «Демо-СТО»${ic('arrow')}</a></div>
<form class="s-fc" id="lf" novalidate><label for="n">Как к вам обращаться</label><input id="n" name="name" maxlength="80" placeholder="Имя" autocomplete="name" required>
<label for="c">Телефон, Telegram или почта</label><input id="c" name="contact" maxlength="120" placeholder="+7 … или @username" autocomplete="tel" required>
<label for="s">Название автосервиса / сайт <span style="font-weight:500;color:#8a96ad">(необязательно)</span></label><input id="s" name="site" maxlength="120" placeholder="Например: СТО «Мастер», Бахчисарай">
<input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true"><button class="s-btn grad lg" type="submit">${src === 'buh' ? 'Попробовать бухгалтерию' : 'Заказать демо'}</button><div class="s-msg" id="lm" role="status"></div>
<p class="s-fsm">Нажимая кнопку, вы соглашаетесь с <a href="/privacy" target="_blank">политикой данных</a>. Без спама и автозвонков.</p></form></div></section>
<script>(function(){var f=document.getElementById('lf');if(!f)return;f.addEventListener('submit',function(e){e.preventDefault();var m=document.getElementById('lm');m.className='s-msg';
var d={name:f.name.value.trim(),contact:f.contact.value.trim(),site:f.site.value.trim(),website:f.website.value,product:'sto'};
if(!d.name||!d.contact){m.className='s-msg err';m.textContent='Укажите имя и контакт.';return}
var b=f.querySelector('button');b.disabled=true;
fetch('/lead',{method:'POST',headers:{'content-type':'application/json','accept':'application/json'},body:JSON.stringify(d)}).then(function(r){return r.json().catch(function(){return{ok:false}})}).then(function(j){b.disabled=false;
if(j&&j.ok){m.className='s-msg ok';m.textContent='Спасибо! Заявка принята, свяжемся в течение рабочего дня.';f.reset()}else{m.className='s-msg err';m.textContent=(j&&j.error)||'Не получилось отправить. Напишите нам в Telegram: @NewALPARTABot'}}).catch(function(){b.disabled=false;m.className='s-msg err';m.textContent='Нет связи. Попробуйте ещё раз.'})})})();</script>`;
const footer = `<footer class="s-f"><div class="s-c"><div>ALPARTA · автоматизация автосервисов и магазинов запчастей<br><span style="opacity:.7">© 2026 ALPARTA</span></div><div><a href="/">alparta.ru</a> · <a href="/sto/">Для СТО</a> · <a href="/sto/buh/">Бухгалтерия</a> · <a href="/privacy">Политика данных</a> · <a href="/oferta">Оферта</a></div></div></footer></body></html>`;
const faq = items => `<div class="s-faq">${items.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('')}</div>`;
const ul = items => `<ul class="s-ul">${items.map(t => `<li>${ic('check')}<span>${t}</span></li>`).join('')}</ul>`;

// ---------- device mockups (demo account screenshots) ----------
const ph = (f, alt, cls = '', eager = false) => { const [w, h] = wh(f + '.webp'); return `<div class="ph ${cls}"><img src="${A}/img/${f}.webp?${V}" alt="${alt}" width="${w}" height="${h}" ${eager ? 'fetchpriority="high"' : 'loading="lazy" decoding="async"'}></div>`; };
const dk = (f, alt, cls = '', eager = false) => { const [w, h] = wh(f + '.webp'); return `<div class="dk ${cls}"><img src="${A}/img/${f}.webp?${V}" alt="${alt}" width="${w}" height="${h}" ${eager ? 'fetchpriority="high"' : 'loading="lazy" decoding="async"'}></div>`; };
const fv = (bg, inner) => `<div class="fv"><img class="bgi" src="${A}/img/l-${bg}.webp?${V}" alt="" width="1024" height="768" loading="lazy" decoding="async">${inner}</div>`;

const feature = ({ id, icon, badge, title, text, bullets, vis, rev, link }) => `<div class="s-feat" id="${id}"><div class="s-mod${rev ? ' rev' : ''}"><div class="s-mt">${ico(icon)}${badge ? `<span class="s-badge">${badge}</span>` : ''}<h3>${title}</h3><p>${text}</p>${ul(bullets)}${link ? `<a class="s-btn ghost" href="${link[0]}">${link[1]}${ic('arrow')}</a>` : ''}</div>${vis}</div></div>`;

const CAPS = [
  ['parts', 'search', 'Подбор запчастей', 'каталоги и мультикорзина'], ['wo', 'wo', 'Заказ-наряды', 'нормо-часы и согласование'],
  ['master', 'phone', 'Приложение мастера', 'Mini App в телефоне'], ['booking', 'cal', 'Онлайн-запись', 'посты и свободные окна'],
  ['kniga', 'book', 'Сервисная книжка', 'история и напоминания о ТО'], ['cams', 'cam', 'Камеры цеха', 'клиент видит свою машину'],
  ['assist', 'chat', 'ИИ-ассистент', 'сайт, Telegram и MAX'], ['acc', 'wallet', 'Бухгалтерия', 'взаиморасчёты и акты'],
];

// ---------- Page /sto/ ----------
const heroVis = `<div class="s-hv">${dk('s-grid-d', 'Календарь постов автосервиса: записи по мастерам и подъёмникам', '', true)}${ph('s-kn-m', 'Сервисная книжка клиента в телефоне', '', true)}</div>`;
const sto = head('ALPARTA для автосервиса: запись, наряды, запчасти, книжка клиента и ИИ-ассистент', 'Система для владельцев СТО: подбор запчастей, заказ-наряды и нормо-часы, приложение мастера, онлайн-запись, сервисная книжка клиента, камеры цеха, ИИ-ассистент и бухгалтерия.', '/sto/', 'l-og.jpg') + header('sto') + `
<section class="s-hero"><div class="bg"><picture><source media="(max-width:700px)" srcset="${A}/img/l-hero-m.webp?${V}"><img src="${A}/img/l-hero.webp?${V}" alt="" width="1600" height="900" fetchpriority="high"></picture></div>
<div class="s-c"><div><div class="s-tag">${ic('wrench')}ALPARTA для автосервиса</div><h1>Вся работа СТО <span>в одной системе</span></h1>
<p class="s-sub">Подбор запчастей, заказ-наряды, запись на посты, приложение для мастеров и книжка для клиента, которая сама напоминает о ТО. Администратор отвечает на звонки реже, мастер видит задачу в телефоне, владелец видит деньги.</p>
<div class="s-cta"><a class="s-btn grad lg" href="#lead">Заказать демо${ic('arrow')}</a><a class="s-btn line lg" href="${DEMO}" target="_blank" rel="noopener">${ic('eye')}Демо-кабинет «Демо-СТО»</a></div>
<div class="s-pts"><span>${ic('shield')}Данные каждого СТО изолированы</span><span>${ic('phone')}Работает в телефоне, без установки</span><span>${ic('users')}Роли: владелец, администратор, мастер</span></div></div>${heroVis}</div></section>

<section class="s-sec alt" id="modules"><div class="s-c"><div class="s-k">Возможности</div><h2>Один кабинет вместо тетради, чатов и пяти программ</h2>
<p class="s-lead">Модули работают вместе: запись превращается в заказ-наряд, наряд берёт запчасти из корзины, акт и взаиморасчёты собираются сами.</p>
<div class="s-caps">${CAPS.map(([id, i, t, s]) => `<a class="s-cap" href="#${id}">${ico(i)}<span>${t}<small>${s}</small></span></a>`).join('')}</div></div></section>

<section class="s-sec" style="padding-top:36px"><div class="s-c">
${feature({
  id: 'parts', icon: 'search', title: 'Подбор запчастей: мультикорзина и режим «показать клиенту»',
  text: 'Ищите деталь по артикулу или VIN в каталогах ABCP и других поставщиков и сравнивайте цену, срок и наличие рядом со своим складом. Выбранное складывается в корзины — отдельные под каждый заказ.',
  bullets: ['Результаты поставщиков и свой склад в одной таблице', 'Несколько корзин: основная, под наряд, под заказ поставщику', 'Режим «показать клиенту»: только цена и срок, без закупки и наценки', 'Из корзины — в заказ-наряд или заказ поставщику'],
  vis: fv('parts', dk('s-parts-d', 'Подбор запчастей: результаты поставщиков и корзина', 'a') + ph('s-client-m', 'Режим «показать клиенту» в телефоне', 'r'))
})}
${feature({
  id: 'wo', icon: 'wo', rev: 1, title: 'Заказ-наряды и нормо-часы',
  text: 'От приёмки до выдачи автомобиля: работы по нормо-часам, запчасти из корзины, согласование дополнительных работ с клиентом, расчёт зарплаты мастеров.',
  bullets: ['Нормо-часы и расценки по видам работ', 'Статусы: заявка, приёмка, диагностика, согласование, в работе, готово', 'Клиент согласует доп. работы по ссылке с подписью пальцем', 'Расчёт зарплаты мастеров по схемам и отчёт по нарядам'],
  vis: fv('wo', dk('s-wo-d', 'Список заказ-нарядов с цветными статусами', 'a') + ph('s-wo-m', 'Согласование дополнительных работ клиентом', 'r'))
})}
${feature({
  id: 'master', icon: 'phone', title: 'Приложение мастера в телефоне',
  text: 'Мастер открывает Mini App в Telegram или ссылку в браузере и видит свою смену: ближайший пост, автомобиль, работы и сколько часов отработано. Звонить администратору не нужно.',
  bullets: ['Мои записи на сегодня, завтра и неделю', 'Кнопка «В работу» и отметка готовности', 'Отчёт «Мои часы» для расчёта зарплаты', 'Каждый видит только то, что разрешено его роли'],
  vis: fv('master', ph('s-master-m', 'Приложение мастера: записи на сегодня', 'p1') + ph('s-wo-m', 'Наряд в телефоне мастера', 'p2'))
})}
${feature({
  id: 'booking', icon: 'cal', rev: 1, title: 'Онлайн-запись и загрузка постов',
  text: 'Клиент записывается сам со страницы автосервиса или из виджета на вашем сайте. Вы видите календарь по постам и подъёмникам, окна и загрузку по часам.',
  bullets: ['Страница записи и виджет для вашего сайта', 'Свободные окна считаются по постам и длительности работ', 'Календарь по дням и неделям, перенос перетаскиванием', 'Клиент получает подтверждение и напоминание'],
  vis: fv('booking', dk('s-grid-d', 'Календарь постов: записи по мастерам', 'a') + ph('s-book-m', 'Страница онлайн-записи в телефоне клиента', 'r')),
  link: [DEMO, 'Попробовать запись на демо']
})}
${feature({
  id: 'kniga', icon: 'book', title: 'Сервисная книжка клиента: Mini App и PWA',
  text: 'У каждого клиента личная книжка по ссылке: его автомобили, история обслуживания, документы и чат с автосервисом. Её можно добавить на экран телефона как приложение.',
  bullets: ['История работ и заказ-нарядов по каждому автомобилю', 'Напоминания о ТО по пробегу и срокам', 'Запись в один шаг и чат с мастером', 'Согласование работ и документы в одном месте'],
  vis: fv('book', ph('s-kn-m', 'Главная страница сервисной книжки', 'p3') + ph('s-chat-m', 'Чат клиента с автосервисом', 'p4') + ph('s-book-m', 'Запись на обслуживание из книжки', 'p5'))
})}
${feature({
  id: 'cams', icon: 'cam', rev: 1, title: 'Камеры цеха: клиент смотрит свою машину',
  text: 'Пока автомобиль на посту, клиент открывает личную ссылку и видит прямой эфир именно своего поста. Меньше звонков «ну как там?» и больше доверия.',
  bullets: ['Видно только пост, где стоит автомобиль клиента', 'Ссылка действует на время работ и личная', 'Работает с камерами, которые уже висят в цехе', 'Подключается отдельным модулем'],
  vis: fv('cams', ph('s-cam-m', 'Клиент смотрит свой автомобиль на посту', 'c'))
})}
${feature({
  id: 'assist', icon: 'chat', title: 'ИИ-ассистент: виджет на сайт, Telegram и MAX',
  text: 'Отвечает клиентам по вашим услугам и прайсу в любое время, подсказывает свободные окна и собирает заявку. Сложные вопросы передаёт администратору.',
  bullets: ['Виджет на сайт одной строкой кода', 'Тот же ассистент в Telegram- и MAX-боте', 'Не обещает того, чего нет в прайсе и расписании', 'Заявка с контактом приходит вам сразу'],
  vis: fv('assist', ph('s-assist-m', 'ИИ-ассистент отвечает клиенту автосервиса', 'l') + ph('s-chat-m', 'Чат с автосервисом в сервисной книжке', 'r'))
})}
${feature({
  id: 'acc', icon: 'wallet', rev: 1, badge: 'Можно отдельно', title: 'Бухгалтерия и взаиморасчёты',
  text: 'Приход и расход, долги клиентов и поставщиков, акты выполненных работ, сверка и выгрузка для вашего бухгалтера. Понятно владельцу, а не только главбуху.',
  bullets: ['Касса, счета и операции по категориям', 'Взаиморасчёты с клиентами и поставщиками', 'Акты и сверка в PDF по данным наряда', 'Выгрузка за период для бухгалтера'],
  vis: fv('acc', dk('s-acc-d', 'Бухгалтерия: касса, счета и последние операции', 'a') + ph('s-acc-m', 'Бухгалтерия в телефоне владельца', 'r')),
  link: ['/sto/buh/', 'Подробнее о бухгалтерии']
})}
</div></section>

<section class="s-sec dark" id="client"><div class="s-c"><div class="s-k">Как это выглядит у клиента</div><h2>Клиенту не нужно звонить, чтобы узнать, что с машиной</h2>
<p class="s-lead">Всё, что видит ваш клиент, открывается по ссылке или в Mini App: без регистрации и установки.</p>
<div class="s-cl">
<figure>${ph('s-book-m', 'Запись на обслуживание')}<figcaption><em>1</em>Записывается сам<small>выбирает услугу и свободное окно</small></figcaption></figure>
<figure>${ph('s-wo-m', 'Согласование дополнительных работ')}<figcaption><em>2</em>Согласует работы<small>видит цену и подписывает в телефоне</small></figcaption></figure>
<figure>${ph('s-kn-m', 'Сервисная книжка')}<figcaption><em>3</em>Ведёт книжку<small>история, документы, напоминания о ТО</small></figcaption></figure>
<figure>${ph('s-cam-m', 'Камера поста')}<figcaption><em>4</em>Смотрит камеру<small>прямой эфир своего поста</small></figcaption></figure>
<figure>${ph('s-chat-m', 'Чат с автосервисом')}<figcaption><em>5</em>Пишет в чат<small>мастер или ассистент отвечает</small></figcaption></figure>
</div></div></section>

<section class="s-sec" id="start"><div class="s-c"><div class="s-k">Как подключиться</div><h2>Три шага до первой записи</h2>
<div class="s-steps"><div class="s-st"><em>1</em><b>Заявка и демо</b><span>Рассказываете про автосервис: сколько постов, какие поставщики, что мешает сильнее всего. Показываем демо-кабинет.</span></div>
<div class="s-st"><em>2</em><b>Настройка под вас</b><span>Заводим посты, услуги, нормо-часы, сотрудников и склад, подключаем поставщиков, бота и ассистента.</span></div>
<div class="s-st"><em>3</em><b>Работа в системе</b><span>Мастера открывают задачи в телефоне, клиенты записываются и получают книжку, вы видите загрузку и деньги.</span></div></div></div></section>

<section class="s-sec alt"><div class="s-c"><div class="s-cost"><div>${ico('gift')}<div class="s-k">Стоимость</div><h2>Стоимость — по запросу</h2>
<p class="s-lead">Состав зависит от набора модулей и числа постов, поэтому условия называем после короткого разговора. Оставьте заявку, и мы подготовим предложение под ваш автосервис.</p></div>
<div><a class="s-btn grad lg" href="#lead">Узнать условия${ic('arrow')}</a>${ul(['Можно начать с одного модуля и добавлять остальные', 'Бухгалтерию можно подключить отдельно', 'Подключение и перенос записей из тетради — вместе с нами'])}</div></div></div></section>

<section class="s-sec" id="faq"><div class="s-c"><div class="s-k">Вопросы</div><h2>Частые вопросы</h2>${faq([
  ['Нужно ли что-то устанавливать?', 'Нет. Кабинет работает в браузере, приложение мастера и книжка клиента открываются как Mini App в Telegram или по ссылке и могут стоять на экране телефона как приложение.'],
  ['У нас уже есть 1С или другая программа. Это мешает?', 'Нет. Можно начать с одного модуля, например записи или подбора запчастей, и не трогать остальное. Для бухгалтера есть выгрузка данных.'],
  ['Откуда берутся запчасти и цены?', 'Поставщики подключаются через каталоги, в том числе ABCP. Цены, сроки и наличие вы видите рядом со своим складом и можете показать клиенту без закупочной цены и наценки.'],
  ['Клиент увидит закупочные цены?', 'Нет. В режиме «показать клиенту» остаются только цена для клиента и срок, закупка и наценка скрыты.'],
  ['Как работают камеры?', 'Клиент получает личную ссылку на прямой эфир поста, где стоит его автомобиль. Другие участки цеха ему не показываются. Модуль подключается отдельно и работает с камерами, которые уже есть.'],
  ['Что умеет ИИ-ассистент и кто отвечает за ответы?', 'Он отвечает по вашим услугам и прайсу, подсказывает окна и собирает заявку. Если вопроса нет в данных, передаёт его администратору. Вы задаёте, что можно говорить клиентам.'],
  ['Сколько это стоит?', 'Стоимость зависит от набора модулей и числа постов. Оставьте заявку, и мы назовём условия под ваш автосервис.'],
  ['Кто видит данные автосервиса?', 'Данные каждого автосервиса изолированы. Сотрудники видят только то, что разрешено роли: мастер — свои записи и наряды, владелец — всё.'],
  ['Можно подключить только бухгалтерию?', 'Да. Подробности на отдельной странице: <a href="/sto/buh/">alparta.ru/sto/buh/</a>.']])}</div></section>
` + form('sto', 'Закажите демо — покажем на примере вашего автосервиса', 'Расскажем, как это работает на практике, и подключим нужные модули. Без обязательств и без установки программ.') + footer;
fs.writeFileSync(path.join(__dirname, 'index.html'), sto);

// ---------- Page /sto/buh/ ----------
fs.mkdirSync(path.join(__dirname, 'buh'), { recursive: true });
const buhFeat = [
  ['wallet', 'Приход и расход', 'Внесли операцию за 10 секунд: сумма, контрагент, категория. Голосом через бота тоже можно.'],
  ['users', 'Взаиморасчёты', 'По каждому клиенту и поставщику видно, кто кому и сколько должен, по датам.'],
  ['file', 'Акты выполненных работ', 'Работы и запчасти из наряда собираются в акт, готовый PDF — клиенту или на печать.'],
  ['sync', 'Сверка', 'Сверка с поставщиком или клиентом за период: суммы, оплаты, остаток. Без Excel и калькулятора.'],
  ['send', 'Выгрузка для бухгалтера', 'Все операции за период одним файлом. Ваш бухгалтер не переписывает руками.'],
];
const buh = head('Простая бухгалтерия для автосервиса и магазина запчастей — ALPARTA', 'Приход и расход, взаиморасчёты с клиентами и поставщиками, акты выполненных работ, сверка и выгрузка для бухгалтера. Без обучения.', '/sto/buh/', 'l-og.jpg') + header('buh') + `
<section class="s-hero"><div class="bg"><picture><source media="(max-width:700px)" srcset="${A}/img/l-acc-m.webp?${V}"><img src="${A}/img/l-acc-hero.webp?${V}" alt="" width="1600" height="900" fetchpriority="high"></picture></div>
<div class="s-c"><div><div class="s-tag">${ic('wallet')}ALPARTA · бухгалтерия</div><h1>Простая бухгалтерия для <span>автосервиса и магазина запчастей</span></h1>
<p class="s-sub">Видите, сколько заработали, кому должны и кто должен вам. Акт клиенту — в пару кликов, а бухгалтеру — готовая выгрузка. Без обучения.</p>
<div class="s-cta"><a class="s-btn grad lg" href="#lead">Заказать демо${ic('arrow')}</a><a class="s-btn line lg" href="#features">Функции</a></div>
<div class="s-pts"><span>${ic('layers')}Отдельный модуль, можно без остальных</span><span>${ic('link')}Связана с нарядами и складом</span></div></div>
<div class="s-hv">${dk('s-acc-d', 'Бухгалтерия: касса, счета и последние операции', '', true)}${ph('s-acc-m', 'Бухгалтерия в телефоне владельца', '', true)}</div></div></section>

<section class="s-sec alt" id="features"><div class="s-c"><div class="s-k">Что умеет</div><h2>Функции, которые нужны каждый день</h2>
<div class="s-fgrid">${buhFeat.map(([i, t, d]) => `<div class="s-fe">${ico(i)}<b>${t}</b><span>${d}</span></div>`).join('')}
<div class="s-fe hot">${ico('layers')}<b>Связана со складом и нарядами</b><span>Выполнили работу или продали запчасть — в учёте это уже есть. Приход товара сразу отражается как долг поставщику.</span></div></div></div></section>

<section class="s-sec" id="act"><div class="s-c"><div class="s-mod"><div class="s-mt">${ico('file')}<h3>Акт клиенту и сверка с поставщиком — за пару кликов</h3><p>Раньше акт и сверка занимали вечер у владельца или администратора. Теперь данные уже в системе: нужно только проверить и отправить.</p>
${ul(['Акт по наряду: работы, запчасти, итог, подпись', 'Сверка за период с любым контрагентом', 'Долги поставщикам и клиентов перед вами — в одном списке', 'Выгрузка за период для вашего бухгалтера'])}</div>
<div><div class="s-act"><h4>Акт выполненных работ № 113</h4><div class="sm">пример · вымышленные данные</div><table><tr><th>Работа / запчасть</th><th>Кол-во</th><th>Сумма</th></tr><tr><td>Замена передних колодок</td><td>1</td><td>1 800</td></tr><tr><td>Колодки TRW GDB3480</td><td>1</td><td>2 850</td></tr><tr><td>Диагностика ходовой</td><td>1</td><td>700</td></tr></table><div class="tot">Итого: 5 350 ₽</div><div class="sg"><span>Исполнитель ________</span><span>Заказчик ________</span></div></div></div></div></div></section>

<section class="s-sec alt"><div class="s-c"><div class="s-mod rev"><div class="s-mt">${ico('users')}<h3>Автосервис, магазин запчастей, небольшой бизнес</h3><p>Если нужен понятный управленческий учёт, а не главбух, это для вас. Подходит автосервису, магазину и складу запчастей, шиномонтажу, автоэлектрику и кузовному цеху.</p>${ul(['Операции вносит владелец или администратор', 'Бухгалтер получает готовую выгрузку', 'Можно подключить позже к записи, нарядам и складу'])}</div>
${fv('acc', ph('s-acc-m', 'Бухгалтерия в телефоне', 'c'))}</div></div></section>

<section class="s-sec"><div class="s-c"><div class="s-cost"><div>${ico('gift')}<div class="s-k">Стоимость</div><h2>Стоимость — по запросу</h2><p class="s-lead">Оставьте заявку, и мы назовём условия под ваш объём и набор модулей.</p></div><div><a class="s-btn grad lg" href="#lead">Узнать условия${ic('arrow')}</a></div></div></div></section>

<section class="s-sec alt" id="faq"><div class="s-c"><div class="s-k">Вопросы</div><h2>Частые вопросы</h2>${faq([
  ['Это замена 1С?', 'Нет. Это простой управленческий учёт для владельца. Для налоговой отчётности используйте выгрузку и ваш бухгалтерский сервис.'],
  ['Нужен ли бухгалтер, чтобы вести учёт?', 'Нет, операции вносит владелец или администратор. Бухгалтер получает готовую выгрузку.'],
  ['Можно ли без остальных модулей СТО?', 'Да, бухгалтерия подключается отдельно. Записи, наряды и склад можно добавить позже.'],
  ['Как формируется акт?', 'Из наряда: работы и запчасти подставляются автоматически, получаете PDF.'],
  ['Сколько стоит?', 'Стоимость по запросу: оставьте заявку, и мы назовём условия.']])}</div></section>
` + form('buh', 'Закажите демо бухгалтерии для вашего автосервиса', 'Оставьте контакт: покажем, как вносить операции, делать акты и сверку.') + footer;
fs.writeFileSync(path.join(__dirname, 'buh', 'index.html'), buh);
console.log('built');
