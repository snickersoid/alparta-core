// Site tweaks, second wave: pictures and icons in the s2 style on the home page and inner pages.
// The s2 set is the default look on the Russian version; ?icons=off restores the old look for comparison.
// Images: public/img/icons3d/s2/l2-*.webp (icons 64/128/160/320, hero image l2-hero-*).
// Hooked up with one line in server.js after i18n.middleware.
// The same look applies to the English version (/en/...): replacements are made on the Russian HTML before translation (the res.send wrapper sits outside i18n).
const fs = require('fs');
const path = require('path');
const ICONS3D = require('./icons3d');
const SET = 's2';
const DIR = path.join(__dirname, 'public', 'img', 'icons3d', SET);
const P = `/img/icons3d/${SET}/`;
const ex = f => { try { return fs.existsSync(path.join(DIR, f)); } catch { return false; } };

// icon image: up to 48 px use the 64/128 files, larger ones 160/320; no file -> empty string (replacement is skipped)
function ic(n, px, cls, eager) {
  const small = px <= 48 && ex(n + '-64.webp');
  const a = small ? [64, 128] : [160, 320];
  if (!ex(`${n}-${a[0]}.webp`)) return '';
  return `<img class="l2i${cls ? ' ' + cls : ''}" src="${P}${n}-${a[0]}.webp" srcset="${P}${n}-${a[0]}.webp 1x, ${P}${n}-${a[1]}.webp 2x" width=${px} height=${px} alt=""${eager ? '' : ' loading=lazy'} decoding=async>`;
}

// [what to find, what to replace it with (function; '' = skip)]
const CHIPS = [
  ['<i aria-hidden=true>🤖</i>Бот @NewALPARTABot', () => w(ic('l2-tg-ns', 30, '', true), '<i aria-hidden=true class=l2ci>', '</i>Бот @NewALPARTABot')],
  ['<i aria-hidden=true>💬</i>Бот в MAX', () => w(ic('l2-max-ns', 30, '', true), '<i aria-hidden=true class=l2ci>', '</i>Бот в MAX')],
  ['<i aria-hidden=true>✈️</i>Новости в Telegram', () => w(ic('l2-tg-ns', 30), '<i aria-hidden=true class=l2ci>', '</i>Новости в Telegram')],
  ['<i aria-hidden=true>💬</i>Канал в MAX', () => w(ic('l2-max-ns', 30), '<i aria-hidden=true class=l2ci>', '</i>Канал в MAX')],
  ['<div class=ln-fsubin><div><b>Будьте в курсе ALPARTA</b>', () => w(ic('l2-news', 60), '<div class=ln-fsubin><div class=l2nw>', '<b>Будьте в курсе ALPARTA</b>')],
];
const w = (img, a, b) => img ? a + img + b : '';

// home page: product details - an icon for each item (some items are already handled by icons3d.js)
const FEAT = [['Неверный подбор', 'l2-wrongmatch'], ['Подсказка и автораскрытие', 'l2-autoopen'], ['Голос', 'l2-voice'], ['Вход покупателя', 'l2-login'], ['Одна строка кода', 'l2-code'], ['Уже у клиентов', 'l2-clients'],
  ['До 500 строк за раз', 'l2-rows'], ['Колонки найдём сами', 'l2-columns'], ['Ваша цена против рынка', 'l2-compare'], ['Честная цена рынка', 'l2-fair'],
  ['Поиск по артикулу', 'l2-search'], ['Проценка списком', 'l2-pricelist'], ['REST API', 'l2-api'],
  ['Корзина и заказ', 'l2-cart'], ['Обмен с 1С', 'l2-sync'], ['Консультант внутри', 'consultant']];
const MODS = [['Переоценка склада', 'l2-reprice'], ['Карточки WB и Ozon', 'l2-wbcards'], ['Мониторинг цен', 'l2-monitor'], ['Выгрузки и 1С', 'l2-sync']];

const HOME = [
  ...FEAT.map(([t, n]) => [`<div><b>${t}</b>`, () => w(ic(n, 80, 'i3d'), '<div class=f3d>', `<b>${t}</b>`)]),
  ...MODS.map(([t, n]) => [`<div class="mod rv"><b>${t}</b>`, () => w(ic(n, 68), '<div class="mod rv l2mod">', `<b>${t}</b>`)]),
  ...[1, 2, 3].map(k => [`<div class="ln-step rv"><span>${k}</span>`, () => w(ic('l2-d' + k, 88), '<div class="ln-step rv l2step"><span class=l2num>', '</span>')]),
  ['<div class="ln-subbar rv"><div><b>Новости ALPARTA</b>', () => w(ic('l2-news', 60), '<div class="ln-subbar rv"><div class=l2nw>', '<b>Новости ALPARTA</b>')],
  ['<i aria-hidden=true>✈️</i><span><b>Написать в Telegram</b>', () => w(ic('l2-tg-ns', 40), '<i aria-hidden=true class=l2cc>', '</i><span><b>Написать в Telegram</b>')],
  ['<i aria-hidden=true>💬</i><span><b>MAX</b>', () => w(ic('l2-max-ns', 40), '<i aria-hidden=true class=l2cc>', '</i><span><b>MAX</b>')],
  ['<i aria-hidden=true>✉️</i><span><b>Почта</b>', () => w(ic('l2-mail-ns', 40), '<i aria-hidden=true class=l2cc>', '</i><span><b>Почта</b>')],
  ['<p class="disc rv">🎁 ', () => w(ic('l2-gift', 34), '<p class="disc rv l2disc">', ' ')],
];

const HERO_OPEN = '<div class="ln-search rv" id=demo>';
const HERO_CLOSE = '</div></div></section>\n\n<div class=container><div class=stats>';
function hero(html) {
  if (!ex('l2-hero-640.webp') || !html.includes(HERO_OPEN) || !html.includes(HERO_CLOSE)) return html;
  const ss = ['640', '1000', '1400'].filter(x => ex(`l2-hero-${x}.webp`)).map(x => `${P}l2-hero-${x}.webp ${x === '1400' ? 1183 : x}w`).join(', ');
  const img = `<img src="${P}l2-hero-1000.webp" srcset="${ss}" sizes="(max-width:1020px) 92vw, 520px" width=1000 height=669 alt="" fetchpriority=high decoding=async>`;
  return html.replace(HERO_OPEN, `<div class=l2right><div class=l2hero aria-hidden=true>${img}</div>${HERO_OPEN}`).replace(HERO_CLOSE, '</div>' + HERO_CLOSE);
}

// /abcp
const ABCP = [['🔎', 'l2-search'], ['💰', 'stock'], ['📦', 'l2-warehouse'], ['🌙', 'l2-night'], ['🎨', 'l2-palette'], ['📊', 'l2-report']]
  .map(([e, n]) => [`<div class=ab-card><b>${e} `, () => w(ic(n, 52), '<div class="ab-card l2ab"><b>', '')])
  .concat([['🎁 Первым 30', () => w(ic('l2-gift', 30, 'l2inl'), '', 'Первым 30')]]);
// /autopilot
const AP = [['🌐', 'Сайт без программиста', 'l2-website'], ['📑', '1С и документы', 'l2-docs'], ['📈', 'Продвижение', 'l2-growth'], ['⭐', 'Клиенты и отзывы', 'l2-reviews'], ['📊', 'Отчёты и контроль', 'l2-report'], ['👥', 'Вся команда', 'l2-team']]
  .map(([e, t, n]) => [`<div class="ic">${e}</div><h3>${t}</h3>`, () => w(ic(n, 72), '<div class="ic l2ic">', `</div><h3>${t}</h3>`)])
  .concat([
    ['<span class="k">🤖 Новая услуга</span>', () => w(ic('autopilot', 24, 'l2inl', true), '<span class="k">', ' Новая услуга</span>')],
    ['<div class="ap-top"><i>🤖</i>', () => w(ic('autopilot', 34, '', true), '<div class="ap-top"><i class=l2av>', '</i>')],
    ...[['Подключаем к вашим системам', 1], ['Учим правилам вашего бизнеса', 2], ['Вы ставите задачи — он делает', 3]]
      .map(([t, k]) => [`<div class="ap-step rv"><h3>${t}</h3>`, () => w(ic('l2-d' + k, 84, 'l2stn'), '<div class="ap-step rv l2st">', `<h3>${t}</h3>`)]),
  ]);
// /extension/
const EXT = [['🔁', 'Аналоги других брендов', 'crosses'], ['🏷️', 'Оригинальные номера', 'l2-oemtag'], ['🚗', 'На какие машины ставится', 'fitment'], ['🔄', 'Замены номеров', 'l2-renumber'], ['✨', 'Значки на сайтах запчастей', 'l2-badge'], ['☆', 'Свой список деталей', 'l2-favlist']]
  .map(([e, t, n]) => [`<div class="ic">${e}</div><h3>${t}</h3>`, () => w(ic(n, 72), '<div class="ic l2ic">', `</div><h3>${t}</h3>`)])
  .concat([
    ['<div class="ic" style="background:#fff;flex:0 0 48px;margin:0">💬</div>', () => w(ic('consultant', 64), '<div class="ic l2ic l2icw" style="background:#fff;flex:0 0 72px;margin:0">', '</div>')],
    ...[['Установите расширение', 1], ['Выделите номер детали', 2], ['Нажмите «Найти в ALPARTA»', 3]]
      .map(([t, k]) => [`<div class="step rv"><b>${t}</b>`, () => w(ic('l2-d' + k, 84, 'l2stn'), '<div class="step rv l2st">', `<b>${t}</b>`)]),
    ['<div class="pic">🔒</div>', () => w(ic('l2-lock', 72), '<div class="pic l2pic">', '</div>')],
    ['rel="noopener"><b>Chrome</b>', () => w(ic('l2-chrome', 40), 'rel="noopener">', '<b>Chrome</b>')],
    ['rel="noopener"><b>Firefox</b>', () => w(ic('l2-firefox', 40), 'rel="noopener">', '<b>Firefox</b>')],
    ['<a class="ver" id="verCh"', () => ex('l2-chrome-64.webp') ? '<a class="ver l2ver" id="verCh"' : ''],
    ['<a class="ver" id="verFf"', () => ex('l2-firefox-64.webp') ? '<a class="ver l2ver" id="verFf"' : ''],
  ]);
// /partners
const PP = [['👥', 'Админам автосообществ', 'l2-team'], ['📣', 'Telegram-каналам', 'l2-news'], ['🎬', 'Блогерам', 'l2-video'], ['🔧', 'СТО и сервисам', 'mechanic'], ['🚙', 'Клубам марок', 'l2-suv']]
  .map(([e, t, n]) => [`<div class="ic">${e}</div><h3>${t}</h3>`, () => w(ic(n, 72), '<div class="ic l2ic">', `</div><h3>${t}</h3>`)])
  .concat([['💬', 'consultant'], ['🗄️', 'database'], ['📊', 'pricing'], ['🤖', 'autopilot']]
    .map(([e, n]) => [`<h3><span>${e}</span>`, () => w(ic(n, 44), '<h3><span class=l2hs>', '</span>')]))
  .concat([['Станьте партнёром', 1], ['Расскажите аудитории', 2], ['Клиент закрепляется за вами', 3], ['Получаете 15%', 4]]
    .map(([t, k]) => [`<div class="pp-step rv"><h3>${t}</h3>`, () => w(ic('l2-d' + k, 84, 'l2stn'), '<div class="pp-step rv l2st">', `<h3>${t}</h3>`)]))
  .concat([['<span class="k">🤝 Партнёрская программа</span>', () => w(ic('l2-handshake', 24, 'l2inl', true), '<span class="k">', ' Партнёрская программа</span>')]]);
// catalog /zapchasti, /data and cards: icons in block headings (the same on all catalog pages)
const SP_MAP = { '🔎': 'l2-search', '🚗': 'fitment', '🛒': 'l2-cart', '🏪': 'shop', '📊': 'l2-report', '🏭': 'l2-factory', '🔁': 'crosses', '💰': 'pricing', '🗄': 'database', '🗄️': 'database', '🤖': 'l2-tg' };
const LOGIN = [['✈️ Войти через Telegram', () => w(ic('l2-tg-ns', 30, '', true), '<span class=l2tgb>', '</span>Войти через Telegram')]];

function rep(html, list) {
  for (const [from, fn] of list) {
    if (!html.includes(from)) continue;
    const to = fn();
    if (to) html = html.split(from).join(to);
  }
  return html;
}

const CSS = `<style id=l2css>
.l2i{display:block;object-fit:contain}
.ln-chip i.l2ci{width:30px;height:30px;display:block;flex:none;margin:-7px 0 -7px -5px}.ln-chip i.l2ci .l2i{width:30px;height:30px;filter:drop-shadow(0 1px 1px rgba(5,15,40,.35))}
.l2nw{position:relative;padding-left:66px;min-height:56px}.l2nw>.l2i{position:absolute;left:-4px;top:50%;margin-top:-30px;width:60px;height:60px}
.ln-contacts i.l2cc{width:42px;height:42px;display:block;flex:none}.ln-contacts i.l2cc .l2i{width:42px;height:42px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}
.disc.l2disc{display:flex;align-items:center;gap:12px}.disc.l2disc .l2i{width:34px;height:34px;flex:none}
.ln-step.l2step span.l2num{width:88px;height:88px;background:none;box-shadow:none;border-radius:0;margin:-18px 0 0 -16px}.ln-step.l2step span.l2num .l2i{width:88px;height:88px}
.mod.l2mod>.l2i{width:68px;height:68px;margin:-12px 0 4px -10px}
.l2right{display:flex;flex-direction:column;min-width:0}
.l2hero{position:relative;margin:-34px -46px -62px;z-index:0;pointer-events:none}.l2hero:before{content:"";position:absolute;inset:8% 6%;background:radial-gradient(closest-side,rgba(79,195,255,.28),transparent);z-index:-1}
.l2hero img{display:block;width:100%;height:auto}.l2right .ln-search{position:relative;z-index:1}
.ab-card.l2ab b .l2i{width:52px;height:52px;margin:-6px 0 8px -6px}
.l2inl{display:inline-block;vertical-align:middle;margin:-5px 4px -3px 0}
.ap-card .ic.l2ic,.pp-box .ic.l2ic,.xc .ic.l2ic{width:80px;height:80px;background:none;box-shadow:none;border-radius:0;margin:-12px 0 4px -12px}.xc .ic.l2ic.l2icw{width:72px;height:72px;border-radius:18px;margin:0;padding:4px}
.xc:hover .ic.l2ic{transform:rotate(-4deg) scale(1.05)}.l2ic .l2i{width:100%;height:100%}
.ap-step.l2st:before,.step.l2st:before,.pp-step.l2st:before{display:none}.l2st .l2stn{width:84px;height:84px;margin:-16px 0 2px -14px}
.ap-chat .ap-top i.l2av{background:#fff;overflow:hidden}.ap-chat .ap-top i.l2av .l2i{width:30px;height:30px}
.privacy .pic.l2pic{background:none}.privacy .pic.l2pic .l2i{width:72px;height:72px}
a.l2ver{display:grid!important;grid-template-columns:40px minmax(0,1fr);column-gap:12px;align-items:center}a.l2ver>.l2i{width:40px;height:40px;grid-row:span 2}a.l2ver b,a.l2ver span{grid-column:2}
.l2chr:before{content:"";display:inline-block;width:30px;height:30px;margin:-8px 10px -6px -6px;vertical-align:middle;background:url(${P}l2-chrome-64.webp) center/30px no-repeat}
.l2ff .l2chr:before{background-image:url(${P}l2-firefox-64.webp)}
.pp-prod .pp-box h3 span.l2hs{flex:none;width:44px;height:44px}.l2hs .l2i{width:44px;height:44px}
.sp .l2sp{display:block;width:44px;height:44px;margin:-4px 0 6px -4px}.sp .sp-cta .l2sp{width:40px;height:40px;background:#fff;border-radius:12px;padding:3px}
.l2tgb{display:inline-block;width:30px;height:30px;vertical-align:middle;margin:-8px 8px -4px -4px}.l2tgb .l2i{width:30px;height:30px;filter:drop-shadow(0 1px 1px rgba(5,15,40,.35))}
@media(max-width:640px){.xc[style*="grid-column"]{flex-wrap:wrap}.xc[style*="grid-column"]>div[style*="flex:1"]{flex-basis:100%!important}.ln-chip i.l2ci,.ln-chip i.l2ci .l2i{width:28px;height:28px}}
.ln-chip.tg i.l2ci .l2i{filter:drop-shadow(0 0 1.5px rgba(255,255,255,.9)) drop-shadow(0 1px 2px rgba(5,15,40,.3))}
.btn,.ln-chip,.l2lg{transition:background-color .2s ease,box-shadow .2s ease,translate .2s ease,color .2s ease}
.l2i,.i3d{transition:transform .22s ease,filter .22s ease}
@media (hover:hover) and (prefers-reduced-motion:no-preference){
 :is(.mod,.ln-fc,.ln-step,.feat>div,.pp-box,.ab-card,.sp-mk,.sp-how>div,.step,.ap-step,.pp-step,.stat){transition:opacity .7s ease,transform .7s cubic-bezier(.2,.7,.2,1),translate .2s ease,box-shadow .2s ease,border-color .2s ease}
 :is(.mod,.ln-fc,.ln-step,.feat>div,.pp-box,.ab-card,.sp-mk,.sp-how>div,.step,.ap-step,.pp-step,.stat):hover{translate:0 -3px;box-shadow:0 16px 36px rgba(10,26,63,.10);transition-delay:0s!important}
 :is(.prod,.mod,.ln-fc,.ln-step,.ln-case,.feat>div,.pp-box,.ab-card,.sp-mk,.sp-how>div,.step,.ap-step,.pp-step,.ap-card,.xc,.ln-audc):hover :is(.l2i,.i3d){transform:scale(1.07) rotate(-3deg);filter:brightness(1.08) saturate(1.08)}
 .ln-chip:hover .l2i{transform:scale(1.1) rotate(-6deg)}
 .btn:hover,.l2lg:hover{translate:0 -1px}
}
@media (prefers-reduced-motion:reduce){.l2i,.i3d,.btn,.ln-chip{transition:none}}
.i3dbar{position:fixed;left:12px;bottom:76px;z-index:60;background:#0a1a3f;color:#fff;font:600 12px/1.3 Manrope,sans-serif;padding:8px 12px;border-radius:10px;box-shadow:0 6px 18px rgba(10,26,63,.3);opacity:.92}.i3dbar a{color:#7fd3ff;margin-left:8px}
@media(max-width:1020px){.l2right{display:contents}.l2hero{order:3;margin:0 auto -30px;max-width:400px;width:100%}}
@media(max-width:640px){.l2hero{max-width:250px;margin:-8px auto -22px}
 .ap-card .ic.l2ic,.pp-box .ic.l2ic,.xc .ic.l2ic{width:60px;height:60px}}
</style>`;

function apply(html, opts = {}) {
  if (typeof html !== 'string' || html.includes('id=l2css')) return html;
  const p = opts.path || '';
  const before = html;
  html = rep(html, CHIPS);
  if (p === '/') {
    html = hero(html);
    html = rep(html, HOME);
  }
  if (p === '/abcp') html = rep(html, ABCP);
  if (p === '/autopilot') html = rep(html, AP);
  if (p === '/extension/' || p === '/extension/index.html') {
    html = rep(html, EXT).split('class="btn grad lg js-install"').join('class="btn grad lg js-install l2chr"');
    html = html.replace('</body>', '<script>if(/firefox/i.test(navigator.userAgent))document.documentElement.classList.add("l2ff")</script></body>');
  }
  if (p === '/partners') html = rep(html, PP);
  if (p === '/login' || p === '/register') html = rep(html, LOGIN);
  if (p === '/data' || p.startsWith('/zapchasti')) {
    html = html.replace(/<(div class=sp-mk|div|a[^>]*)><b>(🔎|🚗|🛒|🏪|📊|🏭|🔁|💰|🗄️|🗄|🤖) /g, (m, tag, e) => {
      const img = ic(SP_MAP[e], 44, 'l2sp');
      return img ? `<${tag}><b>${img}` : m;
    });
  }
  if (html === before) return html;
  html = html.replace('</head>', CSS + '</head>');
  return html;
}

// mounted in server.js after i18n.middleware: s2 flag -> patch the HTML response; /extension/ is static, so the file is read directly
function mw(req, res, next) {
  if (req.method !== 'GET') return next();
  const p = req.path;
  if (/^\/(lk|admin|api|pic|img|fonts|files|news-img)(\/|$)/.test(p) || (/\.[a-z0-9]+$/i.test(p) && !/\/index\.html$/.test(p))) return next();
  // on the home page the route sets the cookie (icons3d.pick), here we only read it; on other pages pick() does it itself
  let set;
  if (p === '/') {
    const q = req.query && req.query.icons, c = req.cookies && req.cookies.al_icons;
    set = typeof q === 'string' ? (q === 'off' || q === '0' ? null : q) : c === 'off' ? null : (c || SET);   // also for the English version
  } else set = ICONS3D.pick(req, res);
  if (set !== SET) return next();
  const opts = { path: p };
  if (p === '/extension/' || p === '/extension/index.html') {
    try {
      const html = fs.readFileSync(path.join(__dirname, 'public', 'extension', 'index.html'), 'utf8');
      res.set('Cache-Control', 'no-cache');
      // the extension page has no English text (the same Russian file was served before) - bypass translation, like static content
      if (req.lang === 'en') return res.type('html').end(apply(html, opts));
      return res.type('html').send(apply(html, opts));
    } catch { return next(); }
  }
  const send = res.send.bind(res);
  res.send = body => {
    if (typeof body === 'string' && /^\s*<!doctype html/i.test(body)) { try { body = apply(body, opts); } catch (e) { console.error('icons3d_l2', e.message); } }
    return send(body);
  };
  next();
}

module.exports = { mw, apply };
