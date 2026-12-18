// "Bot autopilot" service page: which tasks it solves, example deployments, no programmers or designers needed for the owner.
// Examples are generic; client names are not disclosed.
const { head, header, footer, V } = require('./landing');

const CSS = `<style>
.ap-hero{position:relative;overflow:hidden;background:radial-gradient(900px 420px at 88% -10%,rgba(24,176,245,.32),transparent 60%),linear-gradient(160deg,#071330 0%,#0a1a3f 55%,#0d2a66 100%);color:#fff;padding:80px 0 88px}
.ap-hero .container{display:grid;grid-template-columns:1.08fr .92fr;gap:48px;align-items:center}
.ap-hero .k{display:inline-flex;gap:8px;align-items:center;background:rgba(79,195,255,.14);border:1px solid rgba(79,195,255,.35);color:#9fe0ff;font-weight:800;font-size:13px;letter-spacing:.06em;text-transform:uppercase;padding:6px 12px;border-radius:999px}
.ap-hero h1{font-size:46px;line-height:1.1;font-weight:800;margin:18px 0 0;color:#fff}.ap-hero h1 span{background:linear-gradient(90deg,#4fc3ff,#9fe0ff);-webkit-background-clip:text;background-clip:text;color:transparent}
.ap-hero p.sub{font-size:18.5px;color:#c4d3ef;margin:20px 0 28px;max-width:590px;line-height:1.55}
.ap-hero .btn.ap-ghost{background:rgba(255,255,255,.06)!important;color:#fff!important;border:1px solid rgba(255,255,255,.35)!important;box-shadow:none!important}.ap-hero .btn.ap-ghost:hover{background:rgba(255,255,255,.14)!important}
.ap-cta{display:flex;gap:12px;flex-wrap:wrap;align-items:center}.ap-price{color:#c4d3ef;font-size:15px}.ap-price b{color:#fff;font-size:20px}
.ap-chat{background:#0e1f45;border:1px solid rgba(159,224,255,.18);border-radius:22px;padding:18px;box-shadow:0 30px 80px rgba(0,0,0,.35);display:flex;flex-direction:column;gap:10px}
.ap-chat .ap-top{background:transparent;display:flex;align-items:center;gap:10px;padding-bottom:10px;border-bottom:1px solid rgba(159,224,255,.12);color:#fff;font-weight:700}.ap-chat .ap-top i{width:34px;height:34px;border-radius:50%;background:linear-gradient(135deg,#18b0f5,#0a5bd8);display:grid;place-items:center;font-style:normal}
.ap-chat .ap-top small{display:block;color:#7fd0a8;font-weight:600;font-size:12px}
.ap-m{max-width:86%;padding:10px 13px;border-radius:15px;font-size:14px;line-height:1.45;color:#e9f1ff}.ap-m.me{align-self:flex-end;background:#2b5bd7;border-bottom-right-radius:5px}.ap-m.bot{align-self:flex-start;background:#1a2f5e;border-bottom-left-radius:5px}
.ap-m b{color:#fff}.ap-m .ok{color:#7fd0a8;font-weight:700}
.ap-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
.ap-card{background:#fff;border:1px solid var(--line);border-radius:20px;padding:26px;transition:transform .25s,box-shadow .25s}.ap-card:hover{transform:translateY(-3px);box-shadow:0 18px 44px rgba(10,26,63,.08)}
.ap-card .ic{width:46px;height:46px;border-radius:14px;background:linear-gradient(135deg,rgba(24,176,245,.14),rgba(10,91,216,.14));display:grid;place-items:center;font-size:23px;margin-bottom:14px}
.ap-card h3{font-size:18px;margin:0 0 8px}.ap-card p{color:var(--muted);margin:0;font-size:15px;line-height:1.55}
.ap-steps{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;counter-reset:s}
.ap-step{background:#fff;border:1px solid var(--line);border-radius:20px;padding:26px;counter-increment:s;position:relative}
.ap-step:before{content:counter(s);display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:var(--grad);color:#fff;font-weight:800;margin-bottom:14px}
.ap-step h3{font-size:17.5px;margin:0 0 8px}.ap-step p{color:var(--muted);margin:0;font-size:15px;line-height:1.55}
.ap-cases{display:grid;grid-template-columns:repeat(2,1fr);gap:18px}
.ap-case{background:#fff;border:1px solid var(--line);border-radius:20px;padding:24px 26px;display:flex;flex-direction:column;gap:10px}
.ap-case .tag{align-self:flex-start;font-size:12px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;color:var(--blue);background:rgba(10,91,216,.08);padding:4px 10px;border-radius:999px}
.ap-case h3{font-size:18px;margin:0}.ap-case ul{margin:0;padding-left:18px;color:#3a4a66;font-size:15px;line-height:1.6}
.ap-vs{display:grid;grid-template-columns:1fr 1fr;gap:18px}
.ap-vs div{border-radius:20px;padding:24px 26px}.ap-vs .was{background:#fff;border:1px solid var(--line)}.ap-vs .now{background:linear-gradient(160deg,#071330,#0d2a66);color:#fff}
.ap-vs h3{margin:0 0 12px;font-size:18px}.ap-vs ul{margin:0;padding-left:18px;line-height:1.75;font-size:15px}.ap-vs .was ul{color:var(--muted)}.ap-vs .now ul{color:#d6e3fb}
.ap-plan{display:grid;grid-template-columns:1.1fr .9fr;gap:18px;align-items:stretch}
.ap-plan .plan{border:2px solid transparent;background:linear-gradient(#fff,#fff) padding-box,var(--grad) border-box}
.ap-plan .ap-side{background:#fff;border:1px solid var(--line);border-radius:20px;padding:26px;display:flex;flex-direction:column;gap:10px}.ap-plan .ap-side h4{margin:0;font-size:18px;color:var(--navy,#0a1a3f)}.ap-plan .ap-side p{margin:0;color:var(--muted);font-size:15px;line-height:1.55}
@media(max-width:1020px){.ap-hero .container{grid-template-columns:1fr}.ap-grid,.ap-steps{grid-template-columns:1fr 1fr}.ap-plan{grid-template-columns:1fr}}
@media(max-width:640px){.ap-hero{padding:52px 0 64px}.ap-hero h1{font-size:32px}.ap-hero p.sub{font-size:16.5px}.ap-grid,.ap-steps,.ap-cases,.ap-vs{grid-template-columns:1fr}}
</style>`;

const DO = [
  ['🌐', 'Сайт без программиста', 'Тексты, цены, баннеры, новые разделы и страницы, исправления — одним сообщением. Сам публикует и присылает ссылку на результат.'],
  ['📑', '1С и документы', 'Накладные поставщиков по фото или файлу, поиск товара, остатки, сверки, выгрузки в Excel, печатные формы. Помнит, как у вас принято.'],
  ['📈', 'Продвижение', 'SEO-страницы под реальные запросы с уникальными текстами, ежедневные позиции в Яндексе, новости на сайте и посты в Telegram.'],
  ['⭐', 'Клиенты и отзывы', 'Сразу присылает новые отзывы с Яндекс Карт и готовит ответ. ИИ-консультант на сайте подбирает товар и отвечает покупателям круглосуточно.'],
  ['📊', 'Отчёты и контроль', 'Продажи, долги, поставщики, позиции сайта — по запросу или каждое утро по расписанию. Без выгрузок вручную.'],
  ['👥', 'Вся команда', 'У сотрудников свой бот со своими правами. Опасные действия — удаление, деньги, рассылки — только после вашего «да».'],
];
const STEPS = [
  ['Подключаем к вашим системам', 'Сайт (ABCP, Bitrix, свой движок), 1С, таблицы, Telegram. Обычно 1–3 дня.'],
  ['Учим правилам вашего бизнеса', 'Поставщики, наценки, как оформлять документы, каким языком писать. Бот запоминает и не переспрашивает каждый раз.'],
  ['Вы ставите задачи — он делает', 'Текстом, голосом или фото. В ответ — готовый результат: ссылка на страницу, файл, отчёт. Каждое действие сохраняется в истории.'],
];
const CASES = [
  ['Магазин автозапчастей', 'интернет-магазин', ['Сайт на ABCP ведёт бот: 79 SEO-страниц и каталог «Товары в наличии» на 700 страниц с уникальными текстами', 'Технические правки сайта и новости — по сообщению в Telegram', 'Консультант на сайте отвечает покупателям по наличию склада']],
  ['Бухгалтерия', '1С', ['Два бота: у главного бухгалтера и у сотрудницы, у каждой свои права', 'Приход от поставщиков по фото накладной, поиск товара в 1С', 'Печатные формы и обработки 1С без Конфигуратора']],
  ['Сеть автомагазинов', 'несколько точек', ['Новые отзывы со всех точек на Яндекс Картах — сразу в Telegram', 'SEO-страницы по маркам: через два дня после выкладки — в первой десятке Яндекса по части запросов', 'Ежедневный съём позиций и отчёты владельцу']],
  ['Онлайн-игры в Telegram', 'несколько проектов', ['Гейм-дизайнер присылает голосовое — бот правит игру и выкладывает обновление', 'Следит за серверами и сам поднимает упавшее', 'Ведёт журнал изменений для команды']],
];

function autopilotHtml(user) {
  const chat = `<div class="ap-chat" aria-hidden="true">
  <div class="ap-top"><i>🤖</i><div>Автопилот магазина<small>в сети</small></div></div>
  <div class="ap-m me">Поставь на главную баннер: скидка 10% на масла до конца месяца</div>
  <div class="ap-m bot">Готово ✅ Баннер на главной, ссылка ведёт в раздел масел. Прислать скриншот?</div>
  <div class="ap-m me">🎤 Пришла накладная от поставщика, заведи приход</div>
  <div class="ap-m bot">Приход создан в 1С, 18 позиций. Две позиции новые — завёл карточки. <span class="ok">Проведено</span></div>
  <div class="ap-m me">Как у нас позиции в Яндексе?</div>
  <div class="ap-m bot">За неделю +6 запросов в первой десятке Яндекса. Отчёт с графиком — в файле 📎</div>
</div>`;
  return head('Бот-автопилот для бизнеса — сайт, 1С и продвижение по сообщению в Telegram — Alparta',
    'Бот-автопилот в Telegram: правит сайт, ведёт документы в 1С, продвигает в поиске и отчитывается. Без программистов и дизайнеров. 10 000 ₽ в месяц.', { path: '/autopilot' })
    + CSS + header(user) + `<main id=main>
<section class="ap-hero"><div class="container"><div>
  <span class="k">🤖 Новая услуга</span>
  <h1>Бот-автопилот: <span>сотрудник в Telegram</span>, который делает работу сам</h1>
  <p class="sub">Пишете ему как сотруднику — текстом, голосом или фото. Он правит сайт, ведёт документы в 1С, продвигает в поиске, следит за отзывами и присылает отчёты. Программист, дизайнер и контент-менеджер для текущих задач больше не нужны.</p>
  <div class="ap-cta"><a class="btn grad lg" href="#lead">Подключить автопилот</a><a class="btn lg ap-ghost" href="#how">Как это работает</a><span class="ap-price"><b>10 000 ₽</b> в месяц</span></div>
</div>${chat}</div></section>

<section><div class="container">
  <div class="sh rv"><div class="k">Что он делает</div><h2>Задачи, на которые раньше нужен был отдельный человек</h2><p>Работает в десятках проектов: магазины, бухгалтерия, онлайн-игры, агентства. Один бот закрывает рутину целой команды.</p></div>
  <div class="ap-grid">${DO.map(([i, t, p]) => `<div class="ap-card rv"><div class="ic">${i}</div><h3>${t}</h3><p>${p}</p></div>`).join('')}</div>
</div></section>

<section class="alt" id="how"><div class="container">
  <div class="sh rv"><div class="k">Как это работает</div><h2>Три шага до работающего автопилота</h2></div>
  <div class="ap-steps">${STEPS.map(([t, p]) => `<div class="ap-step rv"><h3>${t}</h3><p>${p}</p></div>`).join('')}</div>
</div></section>

<section><div class="container">
  <div class="sh rv"><div class="k">Где уже работает</div><h2>Примеры внедрений</h2><p>Реальные проекты, где автопилот работает каждый день.</p></div>
  <div class="ap-cases">${CASES.map(([t, w, li]) => `<div class="ap-case rv"><span class="tag">${w}</span><h3>${t}</h3><ul>${li.map((x) => `<li>${x}</li>`).join('')}</ul></div>`).join('')}</div>
</div></section>

<section class="alt"><div class="container">
  <div class="sh rv"><div class="k">Что меняется</div><h2>Владелец управляет бизнесом, а не подрядчиками</h2></div>
  <div class="ap-vs rv"><div class="was"><h3>Было</h3><ul><li>Правка на сайте — ждать программиста неделю</li><li>Баннер — дизайнер, согласования, счёт</li><li>Накладные в 1С — часами вручную</li><li>Отчёт — собрать из трёх систем</li><li>Отзывы на Картах — увидеть через неделю</li></ul></div>
  <div class="now"><h3>Стало</h3><ul><li>Написал в Telegram — через минуты готово</li><li>Баннер и тексты делает сам, в стиле сайта</li><li>Накладная по фото — приход в 1С</li><li>Отчёт приходит сам каждое утро</li><li>Новый отзыв — сразу в Telegram с готовым ответом</li></ul></div></div>
</div></section>

<section><div class="container">
  <div class="sh rv"><div class="k">Тариф</div><h2>Один тариф, всё включено</h2></div>
  <div class="ap-plan rv"><div class="plan hot"><h4>Автопилот</h4><div class="price">10 000 ₽ <small>/ мес</small></div><div class="muted" style="font-size:14px">Для одного бизнеса и его команды</div>
    <ul><li>Бот в Telegram для вас и сотрудников, у каждого свои права</li><li>Подключение к сайту, 1С и таблицам</li><li>Правила вашего бизнеса в памяти бота</li><li>Задачи по расписанию и утренние отчёты</li><li>История всех действий и откат изменений</li></ul>
    <a class="btn grad" href="#lead">Подключить</a></div>
  <div class="ap-side"><h4>Под ключ</h4><p>Новые модули, сайт с нуля, нестандартные интеграции и большие проекты — считаем отдельно после разговора.</p>
    <h4 style="margin-top:8px">Безопасность</h4><p>Доступы — только те, что нужны для задач. Перед любой правкой бот сохраняет копию. Удаление, деньги и рассылки — только после вашего подтверждения.</p></div></div>
</div></section>

<section class="alt"><div class="container" style="max-width:860px">
  <div class="sh rv"><div class="k">Вопросы</div><h2>Частые вопросы</h2></div>
  <div class="faq">
    <details class="rv"><summary>Нужно ли что-то устанавливать?</summary><p>Нет. Бот живёт в Telegram, к вашему сайту и 1С подключаемся мы. Вам нужен только телефон.</p></details>
    <details class="rv"><summary>А если бот ошибётся?</summary><p>Перед каждой правкой сохраняется копия, любое изменение откатывается одним сообщением. Важные действия бот не делает без вашего «да».</p></details>
    <details class="rv"><summary>С какими сайтами работает?</summary><p>ABCP, Bitrix, WordPress, Tilda и сайты на своём движке. Если сайта нет — сделаем.</p></details>
    <details class="rv"><summary>Могут ли пользоваться сотрудники?</summary><p>Да. У каждого свой доступ и свои права: например, бухгалтер заводит приходы, но не меняет сайт.</p></details>
  </div>
</div></section>

<div class="container" id="lead"><div class="leadbox rv"><div><h2>Подключим автопилот под ваш бизнес</h2><p>Оставьте контакт: разберём ваши задачи, покажем бота в работе и подключим за несколько дней.</p>
  <ul class="lead-pts"><li>Разбор ваших текущих задач</li><li>Демонстрация на вашем сайте</li><li>Запуск за 1–3 дня</li></ul></div>
  <form method="post" action="/lead"><input type="text" name="name" placeholder="Как к вам обращаться" required maxlength="80" aria-label="Имя">
  <input type="text" name="contact" placeholder="Телефон, почта или Telegram" required maxlength="120" aria-label="Контакт">
  <input type="text" name="site" placeholder="Сайт (если есть)" maxlength="120" aria-label="Сайт">
  <input type="hidden" name="product" value="autopilot"><input type="text" name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
  <button class="btn grad lg">Отправить заявку</button><span class="fine">Нажимая кнопку, вы соглашаетесь с <a href="/privacy">политикой обработки данных</a></span></form>
</div></div>
</main>${footer()}<script src="/site.js?v=${V()}" defer></script></body></html>`;
}

module.exports = (app) => { app.get('/autopilot', (req, res) => res.send(autopilotHtml(req.user))); };
