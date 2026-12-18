// Landing page for bloggers, auto-community admins, channels and car-brand clubs: alparta.ru/partners/blogers.
// Built in the style of the main page: lively hero (hero-bg from site.css), large percentage figure,
// 3D icons from set s2 (public/img/icons3d/s2), card hovers, calculator with branded sliders and number animation,
// sample posts with a "Copy" button, FAQ. Effects come from site.js (.rv, data-count, data-copy); everything respects prefers-reduced-motion.
// The page is Russian-only: i18n.js (RU_ONLY) does not translate /partners, /partners/blogers, /partners/oferta and does not show the EN switch.
// Prices come from catalog.js, database figures from kbnums.js, percentage and discount from the partner program settings.
// The accrual term is deliberately NOT mentioned here: it is only in the offer. The calculator counts "per month", no guarantees.
const fs = require('fs');
const path = require('path');
const { head, header, footer, V } = require('./landing');
const { PLANS } = require('./catalog');
const { kbNums } = require('./kbnums');

// 3D icons from set s2: up to 48 px use 64/128 files, larger use 160/320; no file - empty
const IDIR = path.join(__dirname, 'public', 'img', 'icons3d', 's2');
const ex = f => { try { return fs.existsSync(path.join(IDIR, f)); } catch { return false; } };
function ic(n, px, cls, eager) {
  const a = px <= 48 && ex(n + '-64.webp') ? [64, 128] : [160, 320];
  if (!ex(`${n}-${a[0]}.webp`)) return '';
  const P = '/img/icons3d/s2/';
  return `<img class="pbi${cls ? ' ' + cls : ''}" src="${P}${n}-${a[0]}.webp" srcset="${P}${n}-${a[0]}.webp 1x, ${P}${n}-${a[1]}.webp 2x" width=${px} height=${px} alt=""${eager ? '' : ' loading=lazy'} decoding=async>`;
}

const CSS = `<style>
.pb-hero{padding:92px 0 120px}
.pb-hero .container{grid-template-columns:1.1fr .9fr;gap:56px}
.pb-tag{display:inline-flex;gap:8px;align-items:center;background:rgba(79,195,255,.14);border:1px solid rgba(79,195,255,.35);color:#9fe0ff;font-weight:800;font-size:13px;letter-spacing:.06em;text-transform:uppercase;padding:5px 14px 5px 6px;border-radius:999px}
.pb-tag .pbi{width:28px;height:28px}
.pb-hero h1{font-size:48px;line-height:1.08;margin:20px 0 0;color:#fff}
.pb-hero p.sub{font-size:18.5px;line-height:1.55;margin:20px 0 28px}
.pb-cta{display:flex;gap:12px;flex-wrap:wrap;align-items:center}
.pb-hero .btn.pb-ghost{background:rgba(255,255,255,.06)!important;color:#fff!important;border:1px solid rgba(255,255,255,.35)!important;box-shadow:none!important}.pb-hero .btn.pb-ghost:hover{background:rgba(255,255,255,.14)!important}
.pb-pills{display:flex;flex-wrap:wrap;gap:8px;margin-top:22px}.pb-pills span{display:inline-flex;align-items:center;gap:7px;font-size:13.5px;font-weight:700;color:#cfe4ff;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);border-radius:999px;padding:6px 12px}
.pb-pills span:before{content:"";width:7px;height:7px;border-radius:50%;background:#4fd3a0;box-shadow:0 0 0 3px rgba(79,211,160,.18)}
/* big figure */
.pb-big{position:relative;background:linear-gradient(160deg,rgba(255,255,255,.10),rgba(255,255,255,.03));border:1px solid rgba(159,224,255,.25);border-radius:28px;padding:30px 30px 24px;box-shadow:0 40px 90px rgba(0,0,0,.35),inset 0 1px 0 rgba(255,255,255,.12);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
.pb-big:before{content:"";position:absolute;inset:-1px;border-radius:28px;padding:1.5px;background:linear-gradient(140deg,#4fc3ff,rgba(79,195,255,0) 40%,rgba(79,195,255,0) 60%,#0a5bd8);-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none}
.pb-bigt{color:#9fe0ff;font-weight:800;font-size:13px;letter-spacing:.08em;text-transform:uppercase}
.pb-num{font-size:150px;line-height:.95;font-weight:800;letter-spacing:-.04em;margin:6px 0 4px;background:linear-gradient(100deg,#ffffff 10%,#9fe0ff 45%,#4fc3ff 80%);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 10px 30px rgba(24,176,245,.35))}
.pb-num small{font-size:.5em;letter-spacing:0}
.pb-bigs{color:#c4d3ef;font-size:16px;margin:0 0 18px;max-width:300px}
.pb-rows{display:grid;gap:0}.pb-rows div{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:11px 0;border-top:1px solid rgba(159,224,255,.14);color:#c4d3ef;font-size:14.5px}.pb-rows b{color:#fff;font-size:16.5px;text-align:right}
.pb-code{margin-top:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;border:1px dashed rgba(159,224,255,.5);border-radius:12px;padding:10px 14px;color:#9fe0ff;font-weight:800;letter-spacing:.04em;font-size:15px}.pb-code span{color:#9fb4d8;font-weight:600;letter-spacing:0;font-size:13px}
.pb-big .pb-fl{left:auto;margin:0}.pb-fl{position:absolute;pointer-events:none;filter:drop-shadow(0 16px 26px rgba(0,0,0,.35));animation:bob2 6s ease-in-out infinite}
.pb-fl.f1{width:118px;height:118px;right:-30px;top:-48px}.pb-fl.f2{width:96px;height:96px;right:44px;top:118px;animation-delay:-3s}
/* shared cards */
.pb-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
.pb-card{position:relative;background:#fff;border:1px solid var(--line);border-radius:22px;padding:26px;display:flex;flex-direction:column;gap:10px;overflow:hidden}
.pb-card:after{content:"";position:absolute;inset:0;border-radius:22px;padding:1.5px;background:var(--grad);-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;opacity:0;transition:opacity .25s;pointer-events:none}
.pb-card h3{font-size:19px;font-weight:800;margin:0;color:var(--navy)}.pb-card p{color:var(--muted);margin:0;font-size:15px;line-height:1.55}
.pb-card .pb-ic{width:84px;height:84px;margin:-10px 0 0 -10px}.pb-card .pb-ic .pbi{width:84px;height:84px}
.pb-price{margin-top:auto;padding-top:8px}.pb-price span{display:inline-block;font-weight:800;font-size:14.5px;color:#0a3fa8;background:linear-gradient(120deg,rgba(10,63,168,.08),rgba(24,176,245,.12));border-radius:10px;padding:7px 12px}
.pb-price span.free{color:#0c8a4e;background:#e3f6ec}
.pbi{display:block;object-fit:contain;transition:transform .25s ease,filter .25s ease}
@media (hover:hover) and (prefers-reduced-motion:no-preference){
 .pb-card,.pb-step,.pb-post,.pb-ban a{transition:opacity .7s ease,transform .7s cubic-bezier(.2,.7,.2,1),translate .2s ease,box-shadow .2s ease}
 .pb-card:hover,.pb-step:hover,.pb-post:hover{translate:0 -4px;box-shadow:0 20px 50px rgba(10,26,63,.10);transition-delay:0s!important}
 .pb-card:hover:after{opacity:1}
 .pb-card:hover .pbi,.pb-step:hover .pbi{transform:scale(1.08) rotate(-4deg);filter:brightness(1.06) saturate(1.08)}
 .pb-ban a:hover{translate:0 -4px;box-shadow:0 22px 50px rgba(10,26,63,.18);transition-delay:0s!important}.pb-ban a:hover img{transform:scale(1.04)}
}
/* who it is for */
.pb-who{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
.pb-who .pb-card{padding-top:22px}
.pb-lbl{align-self:flex-start;font-size:12px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;padding:4px 10px;border-radius:999px}.pb-lbl.p{background:#e8f0ff;color:#0a5bd8}.pb-lbl.f{background:#e3f6ec;color:#0c8a4e}
.pb-who .pb-card.main{background:linear-gradient(160deg,#071330,#0d2a66);border-color:transparent;color:#fff}.pb-who .pb-card.main h3{color:#fff}.pb-who .pb-card.main p{color:#c4d3ef}.pb-who .pb-card.main .pb-lbl{background:rgba(79,195,255,.18);color:#9fe0ff}
.pb-hint{display:flex;gap:12px;align-items:center;margin:18px 0 0;padding:14px 18px;border-radius:16px;background:#f2f7ff;border:1px solid #dbe7fb;color:#33476b;font-size:15px}.pb-hint .pbi{width:40px;height:40px;flex:none}
/* calculator */
.pb-calc{display:grid;grid-template-columns:1.1fr .9fr;gap:0;background:#fff;border:1px solid var(--line);border-radius:26px;overflow:hidden;box-shadow:0 30px 70px rgba(10,26,63,.08)}
.pb-in{padding:32px 34px}
.pb-f{margin-bottom:26px}.pb-f:last-child{margin-bottom:0}
.pb-f label{display:flex;justify-content:space-between;align-items:baseline;gap:12px;font-weight:700;font-size:15.5px;color:var(--navy);margin:0 0 12px}
.pb-f output{flex:none;font-weight:800;font-size:17px;color:#0a5bd8;background:#eef4ff;border-radius:9px;padding:3px 10px;min-width:64px;text-align:center;font-variant-numeric:tabular-nums}
.pb-f small{display:block;color:var(--muted);font-size:13.5px;margin-top:10px;line-height:1.45}
.pb-f input[type=range]{-webkit-appearance:none;appearance:none;display:block;width:100%;height:8px;min-height:0;padding:0;border:0;box-shadow:none;border-radius:99px;margin:12px 0;outline:none;cursor:pointer;background:linear-gradient(90deg,#0a3fa8 0%,#0a5bd8 calc(var(--p,50%) * .6),#18b0f5 var(--p,50%),#e3e8f2 var(--p,50%))}
.pb-f input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:26px;height:26px;border-radius:50%;background:#fff;border:3px solid #0a5bd8;box-shadow:0 4px 14px rgba(10,91,216,.35);transition:transform .15s}
.pb-f input[type=range]::-moz-range-thumb{width:20px;height:20px;border-radius:50%;background:#fff;border:3px solid #0a5bd8;box-shadow:0 4px 14px rgba(10,91,216,.35)}
.pb-f input[type=range]:hover::-webkit-slider-thumb,.pb-f input[type=range]:focus-visible::-webkit-slider-thumb{transform:scale(1.15)}
.pb-f input[type=range]:focus-visible{box-shadow:0 0 0 4px rgba(10,91,216,.18)}
.pb-sel{position:relative}.pb-sel:after{content:"";position:absolute;right:16px;top:50%;width:9px;height:9px;border-right:2.5px solid #0a5bd8;border-bottom:2.5px solid #0a5bd8;transform:translateY(-70%) rotate(45deg);pointer-events:none}
.pb-sel select{-webkit-appearance:none;appearance:none;width:100%;padding:13px 44px 13px 14px;border:1.5px solid var(--line);border-radius:12px;font:inherit;font-weight:600;font-size:15px;background:#f8faff;color:var(--navy);cursor:pointer;transition:border-color .2s}
.pb-sel select:focus{border-color:#0a5bd8;outline:none;box-shadow:0 0 0 4px rgba(10,91,216,.12)}
.pb-res{position:relative;overflow:hidden;background:linear-gradient(160deg,#071330 0%,#0a1a3f 55%,#0d2a66 100%);color:#fff;padding:32px 34px;display:flex;flex-direction:column}
.pb-res:before{content:"";position:absolute;right:-110px;top:-110px;width:320px;height:320px;border-radius:50%;background:var(--grad);opacity:.28;filter:blur(36px)}
.pb-res>*{position:relative}.pb-res .pb-deco{position:absolute;right:22px;bottom:70px;width:120px;height:120px;opacity:.9;filter:drop-shadow(0 16px 26px rgba(0,0,0,.35));pointer-events:none}
.pb-rw{display:flex;justify-content:space-between;gap:10px;color:#c4d3ef;font-size:15px;padding:11px 0;border-bottom:1px solid rgba(159,224,255,.14)}.pb-rw b{color:#fff;font-variant-numeric:tabular-nums}
.pb-sumt{margin-top:22px;font-size:13px;color:#9fe0ff;font-weight:800;text-transform:uppercase;letter-spacing:.06em}
.pb-sum{font-size:56px;font-weight:800;line-height:1.05;margin:6px 0 0;font-variant-numeric:tabular-nums;background:linear-gradient(100deg,#fff 20%,#9fe0ff 70%,#4fc3ff);-webkit-background-clip:text;background-clip:text;color:transparent;white-space:nowrap}
.pb-sum.bump{animation:pbbump .45s cubic-bezier(.2,.8,.2,1)}@keyframes pbbump{0%{transform:scale(1)}40%{transform:scale(1.04)}100%{transform:scale(1)}}
.pb-note{margin-top:auto;padding-top:18px;font-size:13px;color:#9fb4d8;line-height:1.5}.pb-note a{color:#9fe0ff}
.pb-warn{display:inline-flex;align-items:center;gap:6px;margin-top:14px;align-self:flex-start;font-size:12.5px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;color:#ffd58a;background:rgba(255,196,80,.12);border:1px solid rgba(255,196,80,.3);border-radius:999px;padding:4px 10px}
/* steps */
.pb-steps{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;position:relative}
.pb-steps:before{content:"";position:absolute;left:12%;right:12%;top:62px;height:2px;background:linear-gradient(90deg,transparent,#b9cdf3 15%,#b9cdf3 85%,transparent);z-index:0}
.pb-step{position:relative;z-index:1;background:#fff;border:1px solid var(--line);border-radius:22px;padding:24px}
.pb-step .pbi{width:92px;height:92px;margin:-14px 0 4px -14px}
.pb-step h3{font-size:18px;font-weight:800;margin:0 0 8px;color:var(--navy)}.pb-step p{color:var(--muted);margin:0;font-size:15px;line-height:1.55}
/* banners and texts */
.pb-ban{display:grid;grid-template-columns:1.25fr 1fr .7fr;gap:16px;align-items:stretch}
.pb-ban a{display:flex;flex-direction:column;border:1px solid var(--line);border-radius:18px;overflow:hidden;background:#0a1a3f;text-decoration:none;color:var(--navy)}
.pb-ban .im{flex:1;display:grid;place-items:center;overflow:hidden;background:radial-gradient(circle at 50% 30%,#12306e,#071330);min-height:200px;padding:12px}
.pb-ban img{display:block;max-width:100%;max-height:260px;object-fit:contain;border-radius:8px;box-shadow:0 12px 30px rgba(0,0,0,.35);transition:transform .35s ease}
.pb-ban .cap{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px 14px;background:#fff;font-size:14px;font-weight:700}
.pb-ban .cap i{font-style:normal;color:#0a5bd8;font-size:13px;white-space:nowrap}
.pb-posts{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:22px}
.pb-post{display:flex;flex-direction:column;background:#fff;border:1px solid var(--line);border-radius:18px;padding:18px}
.pb-post .hd{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px}.pb-post h4{margin:0;font-size:15.5px;color:var(--navy)}
.pb-post pre{white-space:pre-wrap;font:inherit;font-size:14.5px;line-height:1.55;margin:0;color:#24324d;background:#f5f8fd;border-radius:12px;padding:14px;border-left:3px solid #18b0f5}
.pb-copy{flex:none;display:inline-flex;align-items:center;gap:6px;border:0;cursor:pointer;font:inherit;font-weight:700;font-size:13.5px;color:#fff;background:var(--grad);border-radius:10px;padding:8px 13px;box-shadow:0 6px 16px rgba(10,91,216,.25);transition:filter .2s,transform .15s}.pb-copy:hover{filter:brightness(1.08)}.pb-copy:active{transform:translateY(1px)}
.pb-sm{margin:14px 0 0;color:var(--muted);font-size:14px}
.pb-link{color:#0a5bd8;font-weight:700}
.pb-lead .lead-pts{margin-bottom:6px}
@media(max-width:1020px){.pb-hero .container{grid-template-columns:1fr}.pb-big{max-width:520px}.pb-grid,.pb-who{grid-template-columns:1fr 1fr}.pb-calc{grid-template-columns:1fr}.pb-ban{grid-template-columns:1fr 1fr}.pb-posts{grid-template-columns:1fr}.pb-steps{grid-template-columns:1fr}.pb-steps:before{display:none}}
@media(max-width:640px){.pb-hero{padding:46px 0 92px}.pb-hero h1{font-size:31px}.pb-hero p.sub{font-size:16.5px}.pb-hero .btn.lg{width:100%}
 .pb-big{padding:22px 20px 18px;border-radius:22px}.pb-big:before{border-radius:22px}.pb-num{font-size:104px}.pb-fl.f1{width:76px;height:76px;right:-4px;top:-26px}.pb-fl.f2{width:70px;height:70px;right:20px;top:86px}.pb-res .pb-deco{display:none}.pb-sel select{font-size:14px;padding-right:38px}
 .pb-rows div{font-size:14px}.pb-rows b{font-size:15px}
 .pb-grid,.pb-who,.pb-ban{grid-template-columns:1fr}.pb-card{padding:22px}.pb-card .pb-ic,.pb-card .pb-ic .pbi{width:68px;height:68px}
 .pb-in,.pb-res{padding:24px 20px}.pb-sum{font-size:44px}.pb-f label{font-size:15px}
 .pb-ban .im{min-height:170px}.pb-post .hd{flex-wrap:wrap}}
@media(prefers-reduced-motion:reduce){.pb-fl{animation:none}.pbi{transition:none}}
</style>`;

const fmt = n => Number(n).toLocaleString('ru-RU');
const num = x => { const v = parseInt(String(x).replace(/[^0-9]/g, ''), 10); return Number.isFinite(v) ? v : 0; };
const plan = (k, id) => { const i = PLANS[k].items.find(x => x.id === id); return i ? (i.price != null ? i.price : num(i.priceText)) : 0; };

function html(user, S) {
  const pc = S('percent'), disc = S('promo_discount'), trial = S('promo_trial'), minp = S('min_payout'), days = S('cookie_days');
  const cta = user ? '/lk/partners' : '/register?p=partners';
  const ctaText = user ? 'Открыть кабинет партнёра' : 'Стать партнёром';
  const k = kbNums();
  const OPT = [
    ['ИИ-консультант «Старт»', plan('consultant', 'start')], ['ИИ-консультант «Магазин»', plan('consultant', 'shop')], ['ИИ-консультант «Сеть»', plan('consultant', 'net')],
    ['ALPARTA Data API «Старт»', plan('data', 'start')], ['ALPARTA Data API «Бизнес»', plan('data', 'business')],
    ['Бот-автопилот', 10000], ['Витрина: сопровождение (от)', plan('store', 'support')], ['SEO «Рост» (от)', plan('store', 'growth')],
  ].filter(x => x[1] > 0);
  const PROD = [
    ['consultant', 'ИИ-консультант для сайта магазина', 'Окно на сайте и бот в Telegram или MAX: подбирает запчасти по номеру, VIN и словами, показывает цены и наличие магазина, отвечает круглосуточно. Собирает контакты покупателей, приносит заявки.', `от ${fmt(plan('consultant', 'start'))} ₽ в месяц, 3 дня бесплатно`],
    ['database', 'ALPARTA Data: API к базе запчастей', `Для разработчиков, учётных систем и сайтов магазинов. В базе ${k.A} ${k.AU} артикулов, ${k.C} ${k.CU} кроссов и аналогов, ${k.P} ${k.PU} связей «деталь — автомобиль», ${k.I} ${k.IU} фото.`, `от ${fmt(plan('data', 'start'))} ₽ в месяц`],
    ['pricing', 'Проценка и инструменты базы', 'Загрузите прайс и увидите цену рынка, аналоги и где вы дороже конкурентов. Каталог, подбор по VIN, мониторинг цен, выгрузки.', 'в кабинете ALPARTA'],
    ['autopilot', 'Бот-автопилот для бизнеса', 'Сотрудник в Telegram: правит сайт, ведёт документы в 1С, делает SEO-страницы и присылает отчёты. Подходит и не только автобизнесу.', '10 000 ₽ в месяц'],
    ['showcase', 'Витрина и SEO для магазина на ABCP', 'Быстрый современный сайт поверх вашего ABCP, посадочные страницы под запросы Яндекса, каталог «Товары в наличии».', `сопровождение от ${fmt(plan('store', 'support'))} ₽, SEO от ${fmt(plan('store', 'growth'))} ₽ в месяц`],
    ['extension', 'Расширение для браузера', 'Выделили номер детали на любом сайте — увидели аналоги, оригинал и подходящие машины. Без регистрации.', 'бесплатно'],
  ];
  const TXT = [
    ['Пост в канал или чат', `Если вы продаёте запчасти или у вас автомагазин, посмотрите ALPARTA.\n\nИИ-консультант на сайт отвечает покупателям по номеру, VIN и словами, показывает ваши цены и наличие и приносит заявки. 3 дня можно пользоваться бесплатно.\n\nПо моему промокоду — скидка ${disc}% на первую оплату.\n\nalparta.ru/r/ваш-код`],
    ['Для автовладельцев и СТО', `Нужна деталь, а номер не знаете? Бесплатный бот ALPARTA подбирает запчасти по VIN или описанию, показывает аналоги и к каким машинам подходит деталь. И расширение для браузера: выделили номер на любом сайте — увидели аналоги.\n\nalparta.ru/r/ваш-код`],
    ['Короткое сообщение', `Магазинам запчастей: ИИ-консультант на сайт, проценка прайса и база кроссов — ALPARTA. Консультант можно попробовать бесплатно. Промокод ВАШКОД даёт скидку ${disc}% на первую оплату. alparta.ru/r/ваш-код`],
  ];
  const BAN = [['banner-1200x630.png', 'Для поста', '1200×630'], ['banner-1080x1080.png', 'Квадрат', '1080×1080'], ['banner-1080x1920.png', 'Для сторис', '1080×1920']];
  const FAQ = [
    ['Кто может стать партнёром?', 'Любой, у кого есть кабинет ALPARTA: админ чата или форума, автор канала, блогер, СТО, клуб марки. Регистрация бесплатная, партнёрство включается одной кнопкой. Реквизиты нужны только для выплаты.'],
    ['С каких оплат я получаю процент?', `Со всех оплат приведённого клиента за платные сервисы: консультант, база по API, бот-автопилот, витрина и SEO. ${pc}% считается от суммы, которую клиент реально заплатил, с учётом скидки по промокоду.`],
    ['Аудитория у меня — автовладельцы, а не магазины. Есть смысл?', 'Да. Автовладельцам и СТО полезны бесплатные бот и расширение, а среди ваших читателей почти всегда есть продавцы запчастей и владельцы сервисов. Процент приносят оплаты магазинов и компаний.'],
    ['Как клиент закрепляется за мной?', `По вашей ссылке alparta.ru/r/ваш-код (запоминаем на ${days} дней) или по промокоду при регистрации или запросе счёта. Клиент закрепляется за первым партнёром и больше не переходит к другому.`],
    ['Что получает моя аудитория?', `Скидку ${disc}% на первую оплату (пробный период у всех стандартный, 3 дня). Условия можно согласовать отдельно для вашего сообщества.`],
    ['Когда и как выплаты?', `Начисление становится доступным по мере того, как клиент пользуется оплаченным. Запросите выплату в кабинете, когда накопится от ${fmt(minp)} ₽ — выплачиваем вручную, обычно в течение 5 рабочих дней.`],
    ['Где полные условия?', 'В <a class="pb-link" href="/partners/oferta">оферте партнёра</a>. Общий обзор программы — на странице <a class="pb-link" href="/partners">партнёрской программы</a>.'],
  ];
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const ld = { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a.replace(/<[^>]+>/g, '') } })) };
  return head('Партнёрам-блогерам и админам автосообществ — ALPARTA', `Рекомендуйте ALPARTA аудитории автобизнеса и автовладельцев: ${pc}% с платежей приведённых клиентов, промокод для вашей аудитории, калькулятор дохода и готовые материалы.`, { path: '/partners/blogers' })
    + CSS + header(user) + `<main id=main>
<section class="hero pb-hero" aria-label="Партнёрам"><div class=hero-bg aria-hidden=true><i class="blob b1"></i><i class="blob b2"></i><i class="blob b3"></i><i class=grid></i></div>
<div class="container"><div>
  <span class="pb-tag rv">${ic('l2-handshake', 28, '', true)}Блогерам, админам и клубам</span>
  <h1 class=rv>Ваша аудитория — автобизнес и автовладельцы. <span>Зарабатывайте ${pc}%</span> с их оплат</h1>
  <p class="sub rv">ALPARTA — сервисы для магазинов автозапчастей и бесплатные инструменты для автовладельцев. Вы рекомендуете, аудитория получает скидку по вашему промокоду, вы — ${pc}% с платежей приведённых клиентов.</p>
  <div class="pb-cta rv"><a class="btn grad lg" href="${cta}" data-ev=blog_join>${ctaText}</a><a class="btn lg pb-ghost" href="#calc">Посчитать доход</a></div>
  <div class="pb-pills rv"><span>Ссылка и промокод сразу</span><span>Готовые тексты и баннеры</span><span>Статистика в кабинете</span></div>
</div>
<div class="pb-big rv">${ic('l2-gift', 118, 'pb-fl f1', true)}${ic('l2-growth', 92, 'pb-fl f2', true)}
  <div class=pb-bigt>Ваш доход</div>
  <div class=pb-num><span data-count=${pc}>${pc}</span><small>%</small></div>
  <p class=pb-bigs>с каждой оплаты клиента, который пришёл от вас</p>
  <div class=pb-rows><div><span>Аудитории по промокоду</span><b>−${disc}% на первую оплату</b></div><div><span>Пробный период для всех</span><b>3 дня</b></div><div><span>Выплата по заявке</span><b>от ${fmt(minp)} ₽</b></div></div>
  <div class=pb-code>alparta.ru/r/ваш-код<span>ваша ссылка</span></div>
</div>
</div></section>

<div class=container><div class=stats>
  <div class="stat rv"><b><span data-count=${pc}>${pc}</span>%</b><span>с оплат приведённых клиентов</span></div>
  <div class="stat rv"><b>−<span data-count=${disc}>${disc}</span>%</b><span>скидка вашей аудитории на первую оплату</span></div>
  <div class="stat rv"><b><span data-count=${disc}>${disc}</span>%</b><span>скидка на первую оплату по промокоду</span></div>
  <div class="stat rv"><b><span data-count=${k.num.A} data-dec=1>${k.A}</span> ${k.AU}</b><span>артикулов в базе запчастей</span></div>
</div></div>

<section><div class="container">
  <div class="sh rv"><div class="k">Что рекомендуете</div><h2>Один бренд — шесть продуктов для автобизнеса</h2><p>Всё в одном кабинете, большую часть можно попробовать бесплатно. Партнёрский процент идёт с оплат всех платных сервисов.</p></div>
  <div class="pb-grid">${PROD.map(([i, t, p, pr]) => `<div class="pb-card rv"><div class=pb-ic aria-hidden=true>${ic(i, 84)}</div><h3>${t}</h3><p>${p}</p><div class=pb-price><span${pr === 'бесплатно' ? ' class=free' : ''}>${pr}</span></div></div>`).join('')}</div>
</div></section>

<section class="alt"><div class="container">
  <div class="sh rv"><div class="k">Кому это нужно</div><h2>Что получает ваша аудитория</h2><p>Бесплатные инструменты помогают аудитории и приводят её на ALPARTA, платные сервисы подключают магазины и бизнес.</p></div>
  <div class="pb-who">
    <div class="pb-card main rv"><div class=pb-ic aria-hidden=true>${ic('shop', 84)}</div><span class="pb-lbl p">Платно, с пробным периодом</span><h3>Магазины запчастей</h3><p>Консультант на сайт, проценка, база по API, витрина и SEO. Это основные платящие клиенты: именно их оплаты приносят вам процент.</p></div>
    <div class="pb-card rv"><div class=pb-ic aria-hidden=true>${ic('mechanic', 84)}</div><span class="pb-lbl p">Платно и бесплатно</span><h3>СТО и сервисы</h3><p>Бесплатный бот и расширение для подбора деталей. Тем, кто сам продаёт запчасти или ведёт бизнес, — консультант и автопилот.</p></div>
    <div class="pb-card rv"><div class=pb-ic aria-hidden=true>${ic('l2-suv', 84)}</div><span class="pb-lbl f">Бесплатно</span><h3>Автовладельцы</h3><p>Бот @NewALPARTABot в Telegram и MAX, расширение для браузера, поиск и каталог на alparta.ru: номер детали → аналоги, оригинал и машины.</p></div>
  </div>
</div></section>

<section id="calc"><div class="container">
  <div class="sh rv"><div class="k">Калькулятор</div><h2>Сколько можно зарабатывать в месяц</h2><p>Подставьте свои цифры. Это оценка по вашим вводным, а не обещание: реальный результат зависит от вашей аудитории и подачи.</p></div>
  <div class="pb-calc rv" data-pc="${pc}">
    <div class=pb-in>
      <div class="pb-f"><label for="c-aud">Охват за месяц (просмотры постов, зрители) <output id="o-aud"></output></label><input id="c-aud" type="range" min="1000" max="500000" step="1000" value="20000"><small>Сколько человек в месяц видят ваши рекомендации ALPARTA.</small></div>
      <div class="pb-f"><label for="c-ctr">Доля переходов по ссылке <output id="o-ctr"></output></label><input id="c-ctr" type="range" min="0.2" max="10" step="0.1" value="2"><small>Сколько из увидевших переходят на alparta.ru. Обычно 1–5%.</small></div>
      <div class="pb-f"><label for="c-buy">Доля перешедших, которые начинают платить <output id="o-buy"></output></label><input id="c-buy" type="range" min="0.1" max="10" step="0.1" value="1"><small>Сколько из перешедших магазинов и компаний подключают платный сервис.</small></div>
      <div class="pb-f"><label for="c-tar">Средний платёж клиента в месяц</label><div class=pb-sel><select id="c-tar">${OPT.map(([n, p]) => `<option value="${p}"${p === 9900 && n.includes('Магазин') ? ' selected' : ''}>${n} — ${fmt(p)} ₽</option>`).join('')}</select></div><small>Цены из каталога сайта. Можно взять среднюю по нескольким тарифам.</small></div>
    </div>
    <div class="pb-res" aria-live="polite">
      <div class="pb-rw"><span>Переходов в месяц</span><b id="r-vis">0</b></div>
      <div class="pb-rw"><span>Платящих клиентов</span><b id="r-cl">0</b></div>
      <div class="pb-rw"><span>Оплаты клиентов в месяц</span><b id="r-rev">0 ₽</b></div>
      <div class="pb-sumt">Ваш доход в месяц, ${pc}%</div><div class="pb-sum" id="r-inc">0 ₽</div>
      <span class=pb-warn>Оценка, не гарантия</span>
      ${ic('l2-growth', 120, 'pb-deco')}<div class="pb-note">Доход начисляется по мере того, как клиент пользуется оплаченным, подробности — в <a href="/partners/oferta">оферте партнёра</a>.</div>
    </div>
  </div>
</div></section>

<section class="alt"><div class="container">
  <div class="sh rv"><div class="k">Как это работает</div><h2>Три шага до первого клиента</h2></div>
  <div class="pb-steps">
    <div class="pb-step rv">${ic('l2-d1', 92)}<h3>Станьте партнёром</h3><p>Создайте кабинет, поставьте галочку «Принимаю условия оферты» и нажмите кнопку. Ссылка и промокод появятся сразу.</p></div>
    <div class="pb-step rv">${ic('l2-d2', 92)}<h3>Расскажите аудитории</h3><p>Пост, сторис, видео, сообщение в чат. Ссылка alparta.ru/r/ваш-код закрепляет клиента, промокод даёт скидку ${disc}% на первую оплату.</p></div>
    <div class="pb-step rv">${ic('l2-d3', 92)}<h3>Получайте ${pc}%</h3><p>Со всех оплат приведённых клиентов. Переходы, регистрации и начисления видны в кабинете, выплата по заявке от ${fmt(minp)} ₽.</p></div>
  </div>
</div></section>

<section><div class="container">
  <div class="sh rv"><div class="k">Материалы</div><h2>Баннеры и тексты для поста</h2><p>В кабинете партнёра тексты уже содержат вашу ссылку и промокод. Здесь образцы — скачайте баннер или скопируйте текст.</p></div>
  <div class="pb-ban">${BAN.map(([f, n, s]) => `<a class=rv href="/pbanners/${f}" target="_blank" download data-ev=blog_banner><span class=im><img src="/pbanners/${f}" alt="Баннер ALPARTA: ${n.toLowerCase()}, ${s}" loading="lazy"></span><span class=cap>${n} · ${s}<i>⬇ Скачать</i></span></a>`).join('')}</div>
  <div class="pb-posts">${TXT.map(([h, x], i) => `<div class="pb-post rv"><div class=hd><h4>${h}</h4><button type=button class=pb-copy data-copy="pbt${i}" data-ev=blog_copy>Скопировать</button></div><pre id="pbt${i}">${esc(x)}</pre></div>`).join('')}</div>
</div></section>

<section class="alt"><div class="container" style="max-width:860px">
  <div class="sh rv"><div class="k">Вопросы</div><h2>Частые вопросы</h2></div>
  <div class="faq">${FAQ.map(([q, a]) => `<details class="rv"><summary>${q}</summary><p>${a}</p></details>`).join('')}</div>
</div></section>

<section style="padding:72px 0 56px"><div class="container"><div class="leadbox pb-lead rv"><div><h2>Начните сегодня</h2><p>Кабинет создаётся за минуту, ссылка и промокод — сразу. Условия программы — в <a class="pb-link" style="color:#9fe0ff" href="/partners/oferta">оферте партнёра</a>, общий обзор — на странице <a class="pb-link" style="color:#9fe0ff" href="/partners">партнёрской программы</a>.</p>
  <ul class="lead-pts"><li>${pc}% с оплат приведённых клиентов</li><li>Скидка ${disc}% на первую оплату для вашей аудитории</li><li>Переходы и начисления — в кабинете</li></ul></div>
  <div style="display:flex;flex-direction:column;gap:12px;justify-content:center;position:relative;z-index:1"><a class="btn grad lg" href="${cta}" data-ev=blog_join_bottom>${ctaText}</a><a class="btn ghost lg" href="https://t.me/NewALPARTABot" target="_blank" rel="noopener" data-ev=blog_tg>Обсудить условия в Telegram</a></div></div></div></section>
</main>${footer()}
<button class=totop id=totop aria-label="Наверх">↑</button>
<script>(function(){var $=function(i){return document.getElementById(i)},box=document.querySelector('.pb-calc');if(!box)return;var pc=Number(box.getAttribute('data-pc'))||15;
var reduce=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function f(n){return Math.round(n).toLocaleString('ru-RU')}
function fill(el){var p=(el.value-el.min)/(el.max-el.min)*100;el.style.setProperty('--p',p+'%')}
var cur=0,raf=0,sum=$('r-inc');
function show(to){cancelAnimationFrame(raf);if(reduce){cur=to;sum.textContent=f(to)+' ₽';return}
var from=cur,t0=null,d=550;sum.classList.remove('bump');void sum.offsetWidth;if(Math.abs(to-from)>1)sum.classList.add('bump');
(function st(ts){if(!t0)t0=ts;var k=Math.min(1,(ts-t0)/d);k=1-Math.pow(1-k,3);cur=from+(to-from)*k;sum.textContent=f(cur)+' ₽';if(k<1)raf=requestAnimationFrame(st)})(performance.now())}
function calc(){var a=+$('c-aud').value,c=+$('c-ctr').value,b=+$('c-buy').value,t=+$('c-tar').value;
['c-aud','c-ctr','c-buy'].forEach(function(i){fill($(i))});
var vis=a*c/100,cl=vis*b/100,rev=cl*t,inc=rev*pc/100;
$('o-aud').textContent=f(a);$('o-ctr').textContent=c.toFixed(1).replace('.',',')+'%';$('o-buy').textContent=b.toFixed(1).replace('.',',')+'%';
$('r-vis').textContent=f(vis);$('r-cl').textContent=cl<10?(Math.round(cl*10)/10).toLocaleString('ru-RU'):f(cl);$('r-rev').textContent=f(rev)+' ₽';show(inc)}
['c-aud','c-ctr','c-buy','c-tar'].forEach(function(i){$(i).addEventListener('input',calc)});calc()})();</script>
<script src="/site.js?v=${V()}" defer></script>
<script type=application/ld+json>${JSON.stringify(ld)}</script></body></html>`;
}

module.exports = (app, S) => { app.get('/partners/blogers', (req, res) => res.send(html(req.user, S))); };
