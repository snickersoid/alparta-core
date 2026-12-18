// ALPARTA demo video: own player, files served from /media/video/ (nginx serves them directly with Range and cache; the app is the fallback).
// Contains: player markup for the home page, /abcp and the /video page, and the /video page itself (Russian only). Client code: public/video.js.
const B = '/media/video/alparta-demo-v1';
const SRC = { hd: B + '-1080.mp4', sd: B + '-720.mp4', poster: B + '-poster.webp', og: B + '-og.jpg' };
const SIZE = { hd: '24 МБ', sd: '12 МБ' };
const DUR = '2:27';
const VV = 1;

const CSS = `<style>
.vp{position:relative;aspect-ratio:16/9;border-radius:18px;overflow:hidden;background:#0a1a3f;box-shadow:0 18px 44px rgba(10,26,63,.22);border:1px solid #d7e1f3}
.vp video{position:absolute;inset:0;width:100%;height:100%;display:block;background:#0a1a3f;object-fit:contain}
.vp-play{position:absolute;inset:0;width:100%;height:100%;border:0;margin:0;padding:0;background:rgba(7,19,48,.12);cursor:pointer;display:flex;align-items:center;justify-content:center;transition:background .2s}
.vp-play:hover{background:rgba(7,19,48,.28)}.vp-play:focus-visible{outline:3px solid #18b0f5;outline-offset:-6px}
.vp-ic{width:84px;height:84px;border-radius:50%;background:linear-gradient(135deg,#1d4fd8,#18b0f5);display:flex;align-items:center;justify-content:center;box-shadow:0 10px 30px rgba(29,79,216,.45);transition:transform .2s}
.vp-play:hover .vp-ic{transform:scale(1.07)}.vp-ic svg{width:34px;height:34px;margin-left:5px;fill:#fff}
.vp-lb{position:absolute;left:16px;bottom:14px;background:rgba(11,27,51,.82);color:#fff;font-weight:700;font-size:14px;padding:7px 13px;border-radius:999px;line-height:1.2}
.vp.vp-on .vp-play{display:none}
.vp-err{position:absolute;left:0;right:0;bottom:0;background:#fff3f1;color:#8a2a20;font-size:14px;padding:10px 14px;display:none}.vp-err a{color:#1d4fd8;font-weight:700}
.vp.vp-bad .vp-err{display:block}
.vp-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;margin-top:12px;font-size:14px;color:#5a6b82}
.vp-bar button{border:1px solid #d3dcee;background:#fff;color:#0b1b33;border-radius:999px;padding:7px 14px;font:inherit;font-weight:700;cursor:pointer}
.vp-bar button[aria-pressed=true]{background:#1d4fd8;border-color:#1d4fd8;color:#fff}.vp-bar button:focus-visible{outline:3px solid #18b0f5;outline-offset:2px}
@media(max-width:560px){.vp{border-radius:12px}.vp-ic{width:64px;height:64px}.vp-ic svg{width:26px;height:26px}.vp-lb{left:10px;bottom:10px;font-size:13px}}
</style>`;

// player markup: where is a placement label for analytics (home, abcp, page)
const player = (id, where) => `<div class=vp id=${id} data-vp data-where=${where} data-hd=${SRC.hd} data-sd=${SRC.sd}>
<video preload=none playsinline poster=${SRC.poster} src=${SRC.hd} width=1280 height=720 aria-label="Ролик: как ALPARTA помогает магазину автозапчастей"></video>
<button type=button class=vp-play aria-label="Смотреть ролик, ${DUR}"><span class=vp-ic><svg viewBox="0 0 24 24" aria-hidden=true><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.4-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/></svg></span></button>
<div class=vp-err>Не удалось загрузить ролик. <a href=${SRC.sd} download>Скачать файл</a> или попробуйте позже.</div></div>
<div class=vp-bar data-vpbar=${id}><span>Качество:</span><button type=button data-q=sd aria-pressed=false>720p · ${SIZE.sd}</button><button type=button data-q=hd aria-pressed=true>1080p · ${SIZE.hd}</button></div>
<noscript><p><a href=${SRC.hd}>Смотреть ролик (mp4)</a></p></noscript>`;
const SCRIPT = `<script src=/video.js?v=${VV} defer></script>`;

// block for the home page and /abcp (not rendered in the English version)
function block(where, inline) {
  if (inline) return `${CSS}<div style="margin:34px 0 0"><h2 style="margin-top:0!important">Посмотрите за 2 минуты</h2><p class=ab-lead style="margin-bottom:16px">Как консультант отвечает покупателю ночью, подбирает детали и показывает цены вашего склада. Ролик на 2,5 минуты.</p>${player('vp-' + where, where)}<p style="margin:10px 0 0;font-size:14px"><a href="/video?utm_source=site&utm_medium=${where}" data-ev=video_${where}_page style="color:#1d4fd8;font-weight:700;text-decoration:none">Страница ролика</a></p></div>${SCRIPT}`;
  const href = where === 'abcp' ? '/register?p=consultant&utm_source=abcp_page' : '/register?p=consultant&t=trial';
  return `${CSS}<section class=alt id=video><div class=container><div class=vidblk>
<div class=vidtx><div style="color:#1d4fd8;font-weight:800;letter-spacing:.04em;text-transform:uppercase;font-size:13px">Видео</div><h2 style="margin:8px 0 12px">Посмотрите за 2 минуты</h2>
<p style="color:#45546b;line-height:1.65;font-size:17px;margin:0 0 16px">Ролик для владельцев магазинов: как консультант отвечает покупателю ночью, как работают поиск по базе, проценка прайса, кабинет и бот-автопилот.</p>
<div style="display:flex;gap:10px;flex-wrap:wrap"><a class="btn grad" href="${href}" data-ev=video_${where}_register>3 дня бесплатно</a><a class="btn ghost" href="/video?utm_source=site&utm_medium=${where}" data-ev=video_${where}_page>Страница ролика</a></div></div>
<div class=vidpl>${player('vp-' + where, where)}</div></div></div></section>
<style>.vidblk{display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1.2fr);gap:40px;align-items:center}@media(max-width:860px){.vidblk{grid-template-columns:minmax(0,1fr);gap:22px}}</style>${SCRIPT}`;
}

const CHAPTERS = [
  [0, 'Ночью покупатель уходит к конкуренту'], [20, 'ИИ-консультант на сайте магазина'], [50, 'Поиск по базе запчастей'], [65, 'Проценка вашего прайса'],
  [79, 'Кабинет с базой: переоценка, VIN, мониторинг'], [98, 'Витрина для магазина на ABCP'], [107, 'Бот-автопилот в Telegram'], [122, 'Бесплатно для покупателей: бот и расширение'], [138, 'Кто уже работает и как подключиться'],
];
const mmss = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

const PAGE_CSS = `<style>
.vpg{color:#1d2a3d}.vpg h1{font-size:38px;line-height:1.15;margin:10px 0 14px;color:#0b1b33;letter-spacing:-.4px}
.vpg h1 span{background:linear-gradient(90deg,#1d4fd8,#18b0f5);-webkit-background-clip:text;background-clip:text;color:transparent}
.vpg h2{font-size:24px!important;margin:44px 0 14px!important;color:#0b1b33;line-height:1.25!important}
.vpg p{line-height:1.7}.vpg .vg-lead{font-size:18px;color:#45546b;max-width:760px;margin-bottom:22px}
.vpg .vg-tag{display:inline-block;background:#eef4fd;color:#1f5fb0;border-radius:999px;padding:6px 14px;font-weight:700;font-size:13.5px}
.vpg .vg-cta{display:flex;gap:12px;flex-wrap:wrap;margin:22px 0 6px}.vpg .vg-btn{display:inline-flex;align-items:center;justify-content:center;border-radius:14px;padding:15px 24px;font-weight:800;font-size:16px;text-decoration:none;text-align:center}
.vpg .vg-btn.p{background:linear-gradient(135deg,#1d4fd8,#2a78d6);color:#fff;box-shadow:0 10px 26px rgba(29,79,216,.28)}.vpg .vg-btn.s{background:#eef3fb;color:#0b1b33}
.vpg .vg-note{font-size:14px;color:#6b7a90}
.vpg .vg-ch{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.vpg .vg-ch button{width:100%;display:flex;gap:12px;align-items:center;text-align:left;border:1px solid #e3e8f2;border-radius:12px;background:#fff;padding:11px 14px;font:inherit;color:#0b1b33;cursor:pointer}
.vpg .vg-ch button:hover{border-color:#9db8ee}.vpg .vg-ch button:focus-visible{outline:3px solid #18b0f5;outline-offset:2px}
.vpg .vg-ch b{color:#1d4fd8;min-width:40px;font-variant-numeric:tabular-nums}
.vpg .vg-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.vpg .vg-card{border:1px solid #e3e8f2;border-radius:18px;background:#fff;padding:20px}
.vpg .vg-card b{display:block;font-size:17px;color:#0b1b33;margin-bottom:6px}.vpg .vg-card div{color:#45546b;font-size:15px;line-height:1.6}
.vpg .vg-cases a,.vpg .vg-note a{color:#1d4fd8;font-weight:700;text-decoration:none}
@media(max-width:820px){.vpg h1{font-size:28px}.vpg .vg-ch,.vpg .vg-grid{grid-template-columns:minmax(0,1fr)}.vpg .vg-btn{width:100%}.vpg h2{font-size:21px!important;margin-top:34px!important}}
</style>`;

const TITLE = 'Видеообзор: как ALPARTA помогает магазину автозапчастей';
const DESC = 'Ролик на 2,5 минуты: ИИ-консультант на сайте магазина, поиск по базе запчастей, проценка прайса, кабинет и бот-автопилот. Смотреть без регистрации.';

const body = () => `<div class=vpg>
<span class=vg-tag>Видео · ${DUR}</span>
<h1>Как ALPARTA помогает <span>магазину автозапчастей</span></h1>
<p class=vg-lead>Короткий ролик для владельцев и менеджеров магазинов: что делает ИИ-консультант на сайте, как устроены поиск по базе, проценка прайса, кабинет и бот-автопилот. Показаны рабочие экраны сервиса на демо-данных.</p>
${player('vp-page', 'page')}
<div class=vg-cta><a class="vg-btn p" href="/register?p=consultant&t=trial" data-ev=video_page_register>3 дня бесплатно</a><a class="vg-btn s" href="https://t.me/NewALPARTABot" target=_blank rel=noopener data-ev=video_page_tg_manager>Задать вопрос в Telegram</a></div>
<p class=vg-note>Без карты и программиста. Ролик можно переслать коллегам: ссылка на эту страницу постоянная.</p>

<h2>Что в ролике</h2>
<ul class=vg-ch>${CHAPTERS.map(([t, n]) => `<li><button type=button data-seek=${t} data-for=vp-page><b>${mmss(t)}</b><span>${n}</span></button></li>`).join('')}</ul>

<h2>Коротко о том, что показано</h2>
<div class=vg-grid>
<div class=vg-card><b>ИИ-консультант на сайте</b><div>Покупатель пишет номер как придётся, VIN или машину, а консультант отвечает по вашей базе и вашему складу: цены, наличие, аналоги. Работает ночью и в выходные.</div></div>
<div class=vg-card><b>Проценка прайса</b><div>Загружаете прайс из Excel и видите цену рынка рядом со своей: где вы дороже, а где можно поднять. Готовая таблица скачивается обратно в Excel.</div></div>
<div class=vg-card><b>Кабинет с базой</b><div>Переоценка склада по вашему правилу, подбор по VIN, мониторинг цен и подключение базы по API для программистов.</div></div>
<div class=vg-card><b>Бот-автопилот в Telegram</b><div>Сотрудник в мессенджере: ставит баннер на главную, заводит накладную в 1С и делает другие задачи по вашему сообщению. 10 000 ₽ в месяц.</div></div>
</div>
<p class=vg-cases style="margin-top:18px">Если ваш магазин на ABCP, посмотрите <a href="/abcp">страницу для магазинов на ABCP</a>.</p>

<div class=vg-cta style="margin-top:30px"><a class="vg-btn p" href="/register?p=consultant&t=trial" data-ev=video_page_register2>Попробовать: 3 дня бесплатно</a><a class="vg-btn s" href="/#pricing">Тарифы</a></div>
<p class=vg-note>Ролик не загружается? <a href=${SRC.hd} download>Скачать файл (${SIZE.hd})</a> или <a href=${SRC.sd} download>лёгкую версию (${SIZE.sd})</a>.</p>
</div>${SCRIPT}`;

function mount(app, page, BASE_URL) {
  app.get('/video', (req, res) => {
    const ld = JSON.stringify({ '@context': 'https://schema.org', '@type': 'VideoObject', name: TITLE, description: DESC, thumbnailUrl: [BASE_URL + SRC.og], uploadDate: '2026-10-31T12:00:00+03:00', duration: 'PT2M27S', contentUrl: BASE_URL + SRC.hd, inLanguage: 'ru' });
    res.send(page(TITLE, PAGE_CSS + CSS + body(), req.user, { path: '/video', desc: DESC, ogImage: SRC.og, ogW: 1280, ogH: 720, extraHead: `<script type="application/ld+json">${ld}</script>` }));
  });
}
module.exports = { mount, block, SRC };
