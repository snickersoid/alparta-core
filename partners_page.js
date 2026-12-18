// Partner program landing page alparta.ru/partners: for auto-community admins, Telegram channels, bloggers, service stations and car-brand clubs.
// Figures (percentage, discount, trial, minimum payout) come from the partner program settings (partners.js, /admin/partners/settings).
// Do not mention purchased databases or their names here.
const { head, header, footer, V } = require('./landing');

const CSS = `<style>
.pp-hero{position:relative;overflow:hidden;background:radial-gradient(900px 420px at 88% -10%,rgba(24,176,245,.32),transparent 60%),linear-gradient(160deg,#071330 0%,#0a1a3f 55%,#0d2a66 100%);color:#fff;padding:80px 0 88px}
.pp-hero .container{display:grid;grid-template-columns:1.1fr .9fr;gap:48px;align-items:center}
.pp-hero .k{display:inline-flex;gap:8px;align-items:center;background:rgba(79,195,255,.14);border:1px solid rgba(79,195,255,.35);color:#9fe0ff;font-weight:800;font-size:13px;letter-spacing:.06em;text-transform:uppercase;padding:6px 12px;border-radius:999px}
.pp-hero h1{font-size:46px;line-height:1.1;font-weight:800;margin:18px 0 0;color:#fff}.pp-hero h1 span{background:linear-gradient(90deg,#4fc3ff,#9fe0ff);-webkit-background-clip:text;background-clip:text;color:transparent}
.pp-hero p.sub{font-size:18.5px;color:#c4d3ef;margin:20px 0 28px;max-width:590px;line-height:1.55}
.pp-hero .btn.pp-ghost{background:rgba(255,255,255,.06)!important;color:#fff!important;border:1px solid rgba(255,255,255,.35)!important;box-shadow:none!important}.pp-hero .btn.pp-ghost:hover{background:rgba(255,255,255,.14)!important}
.pp-cta{display:flex;gap:12px;flex-wrap:wrap;align-items:center}
.pp-card{background:#0e1f45;border:1px solid rgba(159,224,255,.18);border-radius:22px;padding:24px;box-shadow:0 30px 80px rgba(0,0,0,.35);display:flex;flex-direction:column;gap:14px}
.pp-card .row1{display:flex;justify-content:space-between;align-items:baseline;gap:10px;color:#c4d3ef;font-size:14.5px;border-bottom:1px solid rgba(159,224,255,.12);padding-bottom:12px}
.pp-card .row1:last-of-type{border-bottom:0}.pp-card .row1 b{color:#fff;font-size:18px;white-space:nowrap}.pp-card .big{font-size:40px;font-weight:800;color:#fff;line-height:1}.pp-card .big small{font-size:16px;color:#9fe0ff;font-weight:700}
.pp-card .code{display:flex;align-items:center;justify-content:space-between;gap:10px;border:1px dashed rgba(159,224,255,.5);border-radius:12px;padding:10px 14px;color:#9fe0ff;font-weight:800;letter-spacing:.08em}.pp-card .code span{color:#c4d3ef;font-weight:600;letter-spacing:0;font-size:13.5px}
.pp-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}.pp-grid.c5{grid-template-columns:repeat(5,1fr)}
.pp-box{background:#fff;border:1px solid var(--line);border-radius:20px;padding:24px}
.pp-box .ic{width:46px;height:46px;border-radius:14px;background:linear-gradient(135deg,rgba(24,176,245,.14),rgba(10,91,216,.14));display:grid;place-items:center;font-size:23px;margin-bottom:14px}
.pp-box h3{font-size:17.5px;margin:0 0 8px}.pp-box p{color:var(--muted);margin:0;font-size:15px;line-height:1.55}
.pp-steps{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;counter-reset:s}
.pp-step{background:#fff;border:1px solid var(--line);border-radius:20px;padding:24px;counter-increment:s}
.pp-step:before{content:counter(s);display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:var(--grad);color:#fff;font-weight:800;margin-bottom:14px}
.pp-step h3{font-size:17px;margin:0 0 8px}.pp-step p{color:var(--muted);margin:0;font-size:15px;line-height:1.55}
.pp-st{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
.pp-st>div{border-radius:20px;padding:22px 24px;border:1px solid var(--line);background:#fff}.pp-st b{display:inline-block;font-size:13px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;padding:4px 10px;border-radius:999px;margin-bottom:10px}
.pp-st .w b{background:#fff2df;color:#b86e00}.pp-st .a b{background:#e3f6ec;color:#0c8a4e}.pp-st .c b{background:#fde9e7;color:#c0352c}.pp-st p{margin:0;color:#3a4a66;font-size:15px;line-height:1.55}
.pp-tbl{width:100%;border-collapse:separate;border-spacing:0;background:#fff;border:1px solid var(--line);border-radius:20px;overflow:hidden}
.pp-tbl th,.pp-tbl td{padding:14px 18px;text-align:left;border-bottom:1px solid var(--line);font-size:15px}.pp-tbl tr:last-child td{border-bottom:0}.pp-tbl th{background:#f5f8fd;font-size:13px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.pp-tbl td.m{font-weight:800;color:#0c8a4e;white-space:nowrap}.pp-tbl td.p{white-space:nowrap}
.pp-note{color:var(--muted);font-size:14px;margin:12px 0 0}
.pp-prod{display:grid;grid-template-columns:repeat(2,1fr);gap:18px}
.pp-prod .pp-box h3{display:flex;gap:10px;align-items:center}
.pp-rules{background:#fff;border:1px solid var(--line);border-radius:20px;padding:24px 28px}.pp-rules ol{margin:0;padding-left:20px;line-height:1.75;color:#24324d;font-size:15px}
@media(max-width:1020px){.pp-hero .container{grid-template-columns:1fr}.pp-grid,.pp-grid.c5,.pp-st{grid-template-columns:1fr 1fr}.pp-steps{grid-template-columns:1fr 1fr}}
@media(max-width:640px){.pp-hero{padding:52px 0 64px}.pp-hero h1{font-size:32px}.pp-hero p.sub{font-size:16.5px}.pp-grid,.pp-grid.c5,.pp-steps,.pp-st,.pp-prod{grid-template-columns:1fr}
  .pp-tbl th:nth-child(2),.pp-tbl td:nth-child(2){display:none}.pp-tbl th,.pp-tbl td{padding:12px 12px;font-size:14px}.pp-rules{padding:20px}}
</style>`;

const fmt = n => Number(n).toLocaleString('ru-RU');

function partnersHtml(user, P) {
  const pc = P.S('percent'), disc = P.S('promo_discount'), trial = P.S('promo_trial'), minp = P.S('min_payout'), days = P.S('cookie_days');
  const cta = user ? '/lk/partners' : '/register?p=partners';
  const ctaText = user ? 'Открыть кабинет партнёра' : 'Стать партнёром';
  const m = x => fmt(Math.round(x * pc / 100));
  const WHO = [
    ['👥', 'Админам автосообществ', 'Чаты и форумы, где есть продавцы запчастей и владельцы магазинов. Одна рекомендация — доход с каждой оплаты приведённого клиента.'],
    ['📣', 'Telegram-каналам', 'Каналы про автобизнес, запчасти, маркетплейсы и торговлю. Готовые тексты и баннеры — в кабинете.'],
    ['🎬', 'Блогерам', 'Обзоры, разборы и советы для автобизнеса. Ваш промокод даёт зрителям скидку, вам — процент с их оплат.'],
    ['🔧', 'СТО и сервисам', 'Вы знаете магазины, у которых берёте запчасти. Расскажите им о консультанте и проценке.'],
    ['🚙', 'Клубам марок', 'Клубы владельцев, где есть магазины-партнёры и продавцы. Участникам — скидка, клубу — доход.'],
  ];
  const PROD = [
    ['💬', 'ИИ-консультант для сайта магазина', 'Окно на сайте, бот в Telegram и MAX: подбирает запчасти по машине и VIN, показывает цены и наличие магазина. Можно попробовать бесплатно.', 'от 4 900 ₽ в месяц'],
    ['🗄️', 'База запчастей ALPARTA Data', 'Артикулы, кроссы, применяемость, фото и цены — в кабинете и по API. Для проценки, каталога и подбора.', 'от 2 900 ₽ в месяц'],
    ['📊', 'Проценка и прайсы', 'Загрузите прайс — увидите цену рынка, аналоги и где вы дороже конкурентов.', 'входит в тарифы базы'],
    ['🤖', 'Бот-автопилот для бизнеса', 'Сотрудник в Telegram: правит сайт, ведёт документы в 1С, делает SEO-страницы и отчёты. Подходит не только автобизнесу.', '10 000 ₽ в месяц'],
  ];
  const EX = [
    ['Магазин на консультанте, тариф «Магазин»', 9900, 1],
    ['Магазин на базе ALPARTA Data, тариф «Бизнес»', 24900, 1],
    ['Компания на боте-автопилоте', 10000, 1],
    ['5 магазинов на консультанте, тариф «Старт»', 4900, 5],
  ];
  const sumEx = EX.reduce((a, [, p, n]) => a + p * n, 0);
  const FAQ = [
    ['Кто может стать партнёром?', 'Любой, у кого есть кабинет ALPARTA. Регистрация бесплатная, партнёрство включается одной кнопкой в разделе «Партнёрам». Реквизиты нужны только для выплаты.'],
    ['С каких оплат начисляется процент?', `Со всех оплат приведённого клиента: подписки на консультанта и базу, бот-автопилот, витрина и доработки. Процент считается от суммы, которую клиент реально заплатил, с учётом скидки по промокоду.`],
    ['Почему начисление сначала «в ожидании»?', 'Мы начисляем деньги, которые клиент уже израсходовал и вернуть не может. Подписка за месяц становится доступной частями по прошедшим дням, разовая работа — когда она сделана. Так вам не придётся ничего возвращать, если клиент передумает.'],
    ['Что если клиент вернёт деньги?', 'Неизрасходованная часть начисления отменяется. То, что клиент успел израсходовать до возврата, остаётся у вас.'],
    ['Как клиент закрепляется за мной?', `По вашей ссылке (запоминаем на ${days} дней) или по промокоду при регистрации или при запросе счёта. Клиент закрепляется за первым партнёром, от которого пришёл, и больше не переходит к другому. Если покупатель назвал нашей команде ваш код или промокод, мы закрепим его за вами вручную.`],
    ['Где полные условия?', 'В <a href="/partners/oferta">оферте партнёра</a>: закрепление клиентов, начисления, выплаты, налоги и запрещённые способы привлечения. Регистрация в партнёрской программе означает согласие с офертой.'],
    ['Что получает клиент по промокоду?', `Скидку ${disc}% на первую оплату (пробный период у всех стандартный, 3 дня). Условия можно согласовать отдельно для вашего сообщества.`],
    ['Как и когда выплаты?', `Запросите выплату в кабинете, когда доступно от ${fmt(minp)} ₽. Выплачиваем вручную на реквизиты ИП, самозанятого или по договорённости, обычно в течение 5 рабочих дней.`],
    ['Можно ли привести себя или свой магазин?', 'Нет. Свой промокод к своему кабинету не применяется, а подозрительные привязки мы проверяем вручную.'],
  ];
  return head('Партнёрская программа ALPARTA — ' + pc + '% с оплат приведённых клиентов — Alparta',
    `Рекомендуйте ALPARTA магазинам автозапчастей и бизнесу: ${pc}% с оплат приведённых клиентов, промокод со скидкой ${disc}% для вашей аудитории, выплаты от ${fmt(minp)} ₽.`, { path: '/partners' })
    + CSS + header(user) + `<main id=main>
<section class="pp-hero"><div class="container"><div>
  <span class="k">🤝 Партнёрская программа</span>
  <h1>Рекомендуйте ALPARTA и получайте <span>${pc}% с оплат</span> клиентов</h1>
  <p class="sub">Для админов автосообществ, Telegram-каналов, блогеров, СТО и клубов марок. Ваша аудитория получает скидку по промокоду, вы — процент с каждой оплаты приведённого клиента.</p>
  <div class="pp-cta"><a class="btn grad lg" href="${cta}" data-ev=partners_join>${ctaText}</a><a class="btn lg pp-ghost" href="#how">Как это работает</a><a class="btn lg pp-ghost" href="/partners/blogers">Для блогеров и админов</a></div>
</div>
<div class="pp-card" aria-hidden="true">
  <div class="row1"><span>Ваш процент</span><span class="big">${pc}<small>%</small></span></div>
  <div class="row1"><span>Скидка вашей аудитории</span><b>−${disc}% на первую оплату</b></div>
  <div class="row1"><span>Пробный период для всех</span><b>3 дня</b></div>
  <div class="row1"><span>Выплата</span><b>от ${fmt(minp)} ₽</b></div>
  <div class="code">alparta.ru/r/ваш-код<span>ссылка и промокод — сразу</span></div>
</div></div></section>

<section><div class="container">
  <div class="sh rv"><div class="k">Кому подходит</div><h2>Если вас читают продавцы запчастей и владельцы бизнеса</h2><p>Платят за ALPARTA магазины автозапчастей и компании. Чем ближе ваша аудитория к ним, тем больше дохода.</p></div>
  <div class="pp-grid c5">${WHO.map(([i, t, p]) => `<div class="pp-box rv"><div class="ic">${i}</div><h3>${t}</h3><p>${p}</p></div>`).join('')}</div>
</div></section>

<section class="alt"><div class="container">
  <div class="sh rv"><div class="k">Что вы рекомендуете</div><h2>ALPARTA — сервисы для магазинов автозапчастей</h2><p>Один кабинет: консультант для сайта, база запчастей, проценка прайсов и бот-автопилот. Большую часть можно попробовать бесплатно, без звонков менеджеру.</p></div>
  <div class="pp-prod">${PROD.map(([i, t, p, pr]) => `<div class="pp-box rv"><h3><span>${i}</span>${t}</h3><p>${p}</p><p style="margin-top:10px;color:var(--navy,#0a1a3f);font-weight:700">${pr}</p></div>`).join('')}</div>
</div></section>

<section id="how"><div class="container">
  <div class="sh rv"><div class="k">Как это работает</div><h2>Четыре шага</h2></div>
  <div class="pp-steps">
    <div class="pp-step rv"><h3>Станьте партнёром</h3><p>Создайте кабинет и нажмите «Стать партнёром». Ссылка, промокод, тексты и баннеры появятся сразу.</p></div>
    <div class="pp-step rv"><h3>Расскажите аудитории</h3><p>Пост, сообщение в чат, видео — как вам удобно. Ссылка ведёт на сайт, промокод даёт скидку ${disc}%.</p></div>
    <div class="pp-step rv"><h3>Клиент закрепляется за вами</h3><p>По ссылке (запоминаем на ${days} дней) или по промокоду при регистрации или оплате.</p></div>
    <div class="pp-step rv"><h3>Получаете ${pc}%</h3><p>С каждой оплаты клиента. Переходы, регистрации, оплаты и начисления видны в кабинете.</p></div>
  </div>
</div></section>

<section class="alt" id="rules"><div class="container">
  <div class="sh rv"><div class="k">Начисления и выплаты</div><h2>Начисляем то, что клиент уже израсходовал</h2><p>Процент начисляется не в момент оплаты, а по мере того, как клиент пользуется оплаченным. Поэтому возвраты не забирают у вас уже доступные деньги.</p></div>
  <div class="pp-st rv"><div class="w"><b>В ожидании</b><p>Клиент оплатил, но период или пакет ещё не израсходован. Сумма видна в кабинете сразу после оплаты.</p></div>
    <div class="a"><b>Доступно</b><p>Подписка — частями по прошедшим дням оплаченного периода. Разовая работа — когда сделана. Пакет — по расходу или в конце срока.</p></div>
    <div class="c"><b>Отменено</b><p>Если клиент вернул деньги, отменяется только неизрасходованная часть. Доступное остаётся у вас.</p></div></div>
  <div class="pp-rules rv" style="margin-top:18px"><ol>
    <li>Партнёр получает ${pc}% от суммы, которую приведённый клиент реально оплатил.</li>
    <li>Клиент закрепляется за первым партнёром, по чьей ссылке или промокоду пришёл. Ссылка запоминается на ${days} дней.</li>
    <li>Скидка по промокоду действует на первую оплату клиента. Если клиент уже платил раньше, скидки нет, но оплаты всё равно закрепляются за партнёром.</li>
    <li>Привести самого себя или свой магазин нельзя. Подозрительные привязки проверяем вручную.</li>
    <li>Выплата по заявке из кабинета от ${fmt(minp)} ₽, вручную, обычно в течение 5 рабочих дней.</li>
    <li>Полные условия программы — в <a href="/partners/oferta">оферте партнёра</a>.</li>
  </ol></div>
</div></section>

<section><div class="container" style="max-width:960px">
  <div class="sh rv"><div class="k">Сколько можно заработать</div><h2>Примеры дохода в месяц</h2><p>${pc}% от ежемесячной оплаты клиента.</p></div>
  <div class="rv"><table class="pp-tbl"><tr><th>Клиенты</th><th>Платят в месяц</th><th>Вам в месяц</th></tr>
  ${EX.map(([t, p, n]) => `<tr><td>${t}</td><td class="p">${fmt(p * n)} ₽</td><td class="m">${m(p * n)} ₽</td></tr>`).join('')}
  <tr><td><b>Все вместе</b></td><td class="p"><b>${fmt(sumEx)} ₽</b></td><td class="m">${m(sumEx)} ₽</td></tr></table>
  <p class="pp-note">Цены — по текущим тарифам. В первый месяц клиент со скидкой по промокоду платит на ${disc}% меньше, процент считается от оплаченной суммы.</p></div>
</div></section>

<section class="alt"><div class="container" style="max-width:860px">
  <div class="sh rv"><div class="k">Вопросы</div><h2>Частые вопросы</h2></div>
  <div class="faq">${FAQ.map(([q, a]) => `<details class="rv"><summary>${q}</summary><p>${a}</p></details>`).join('')}</div>
</div></section>

<div class="container"><div class="leadbox rv"><div><h2>Начните сегодня</h2><p>Кабинет создаётся за минуту. Ссылка, промокод, готовые тексты и баннеры — сразу после кнопки «Стать партнёром».</p>
  <ul class="lead-pts"><li>${pc}% с оплат клиентов</li><li>Скидка ${disc}% для вашей аудитории</li><li>Статистика и выплаты в кабинете</li></ul></div>
  <div style="display:flex;flex-direction:column;gap:12px;justify-content:center"><a class="btn grad lg" href="${cta}" data-ev=partners_join_bottom>${ctaText}</a><a class="btn ghost lg" href="https://t.me/NewALPARTABot" target="_blank" rel="noopener">Обсудить условия в Telegram</a></div>
</div></div>
</main>${footer()}<script src="/site.js?v=${V()}" defer></script></body></html>`;
}

module.exports = (app, P) => { app.get('/partners', (req, res) => res.send(partnersHtml(req.user, P))); require('./partners_oferta')(app, P.S); require('./partners_blog')(app, P.S); };
