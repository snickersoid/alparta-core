// Page for ABCP-based shops: /abcp - invitation mails link here. Own classes with the ab- prefix.
const CSS = `<style>
.ab{color:#1d2a3d}.ab h1{font-size:40px;line-height:1.15;margin:10px 0 14px;color:#0b1b33;letter-spacing:-.5px}.ab h1 span{background:linear-gradient(90deg,#1d4fd8,#18b0f5);-webkit-background-clip:text;background-clip:text;color:transparent}
.ab h2{font-size:26px!important;margin:56px 0 16px!important;color:#0b1b33;line-height:1.25!important}.ab p{line-height:1.7}.ab .ab-lead{font-size:18px;color:#45546b;max-width:760px}
.ab .ab-tag{display:inline-block;background:#eef4fd;color:#1f5fb0;border-radius:999px;padding:6px 14px;font-weight:700;font-size:13.5px}
.ab .ab-cta{display:flex;gap:12px;flex-wrap:wrap;margin:22px 0 8px}.ab .ab-btn{display:inline-flex;align-items:center;justify-content:center;border-radius:14px;padding:15px 24px;font-weight:800;font-size:16px;text-decoration:none;text-align:center}
.ab .ab-btn.p{background:linear-gradient(135deg,#1d4fd8,#2a78d6);color:#fff;box-shadow:0 10px 26px rgba(29,79,216,.28)}.ab .ab-btn.s{background:#eef3fb;color:#0b1b33}
.ab .ab-note{font-size:14px;color:#6b7a90}
.ab .ab-grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}.ab .ab-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.ab .ab-card{border:1px solid #e3e8f2;border-radius:18px;background:#fff;padding:20px}.ab .ab-card b{display:block;font-size:17px;color:#0b1b33;margin-bottom:6px}.ab .ab-card div{color:#45546b;font-size:15px;line-height:1.6}
.ab .ab-step{position:relative;padding-left:58px}.ab .ab-step i{position:absolute;left:18px;top:18px;width:30px;height:30px;border-radius:50%;background:#1d4fd8;color:#fff;font-style:normal;font-weight:800;display:flex;align-items:center;justify-content:center}
.ab .ab-shots{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-top:8px}.ab .ab-shots figure{margin:0}.ab .ab-shots img{width:100%;height:230px;object-fit:cover;object-position:top;border-radius:14px;border:1px solid #e3e8f2;background:#fff;display:block}
.ab .ab-shots figcaption{font-size:13.5px;color:#6b7a90;margin-top:6px}
.ab .ab-cmp{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.ab .ab-cmp .ab-card.bad{border-color:#f1c7c4}.ab .ab-cmp .ab-card.good{border-color:#bfe8d1}
.ab .ab-q{color:#1d4fd8;font-weight:700}.ab .ab-a{margin-top:6px}
.ab .ab-cases a{color:#1d4fd8;font-weight:700;text-decoration:none}
.ab .ab-price{border-radius:22px;padding:28px;background:linear-gradient(135deg,#0d2a66,#1d4fd8);color:#fff;display:grid;grid-template-columns:1.4fr 1fr;gap:20px;align-items:center}
.ab .ab-price b{font-size:28px;display:block;margin-bottom:6px}.ab .ab-price p{margin:0;opacity:.92}.ab .ab-price .ab-btn{background:#eb6834;color:#fff;width:100%}
.ab details{border:1px solid #e3e8f2;border-radius:14px;background:#fff;padding:14px 18px;margin-bottom:10px}.ab summary{font-weight:700;cursor:pointer;color:#0b1b33}.ab details p{margin:10px 0 0;color:#45546b}
@media(max-width:820px){.ab h1{font-size:29px}.ab .ab-grid3,.ab .ab-grid2,.ab .ab-cmp,.ab .ab-shots,.ab .ab-price{grid-template-columns:minmax(0,1fr)}.ab .ab-btn{width:100%}.ab h2{font-size:22px!important;margin-top:40px!important}}
</style>`;

const BODY = `<div class=ab>
<span class=ab-tag>Для магазинов на ABCP</span>
<h1>ИИ-консультант, который продаёт <span>с вашего склада</span></h1>
<p class=ab-lead>Окно на сайте вашего магазина отвечает покупателям сразу и круглосуточно: подбирает детали по номеру, VIN или машине, показывает ваши цены, наличие и сроки и первым предлагает то, что лежит у вас. Подключается к сайту на ABCP за пару минут.</p>
<div class=ab-cta><a class="ab-btn p" href="/register?p=consultant&utm_source=abcp_page">3 дня бесплатно — весь функционал</a><a class="ab-btn s" href="#how">Как подключить</a></div>
<p class=ab-note>Без оплаты и без программиста. Если удобнее — подключим сами.</p>

<h2>Что умеет консультант</h2>
<div class=ab-grid3>
  <div class=ab-card><b>🔎 Подбор как у опытного продавца</b><div>По номеру детали, VIN или словами: «колодки передние на Солярис 2017». Понимает голос, знает аналоги и оригинальные номера.</div></div>
  <div class=ab-card><b>💰 Ваши цены и наличие</b><div>Через API ABCP показывает цены, остатки по складам и сроки именно вашего магазина — покупатель не уходит «уточнять у менеджера».</div></div>
  <div class=ab-card><b>📦 Ваш склад — первым</b><div>Подключите выгрузку из «Экспорта прайсов», и консультант будет первым предлагать то, что лежит у вас и уедет сегодня.</div></div>
  <div class=ab-card><b>🌙 Работает ночью и в выходные</b><div>Вечером и в выходные покупатель получает ответ сразу, а не уходит к магазину, где ответили быстрее.</div></div>
  <div class=ab-card><b>🎨 Под ваш сайт</b><div>Цвета, текст кнопки, приветствие, подсказки на нужных страницах — в конструкторе, без правки кода.</div></div>
  <div class=ab-card><b>📊 Всё видно в кабинете</b><div>Диалоги покупателей, что спрашивают, чего не нашли, посещаемость и графики по дням.</div></div>
</div>

<h2>Без API ABCP и с ним</h2>
<div class=ab-cmp>
  <div class="ab-card bad"><b style=color:#c2392e>Без подключения API</b><div>Покупатель: «Есть W753 и сколько стоит?»<br>Консультант подбирает деталь и аналоги, но про цену и наличие отправляет к менеджеру.</div></div>
  <div class="ab-card good"><b style=color:#12a660>С API ABCP — 3 минуты</b><div>Покупатель: «Есть W753 и сколько стоит?»<br>«MANN-FILTER W753 — 580 ₽, 4 шт. на складе, заберёте сегодня. Есть аналог дешевле — Filtron OP643/3 за 410 ₽».</div></div>
</div>

<h2>Как это выглядит</h2>
<div class=ab-shots>
  <figure><a href=/news-img/3-chat.png target=_blank rel=noopener><img src=/news-img/3-chat-640.webp width=640 alt="Окно консультанта на сайте" loading=lazy></a><figcaption>Окно консультанта на сайте магазина</figcaption></figure>
  <figure><a href=/news-img/1c.png target=_blank rel=noopener><img src=/news-img/1c-640.webp width=640 alt="Конструктор окна" loading=lazy></a><figcaption>Конструктор: цвета, кнопка, подсказки</figcaption></figure>
  <figure><a href=/news-img/2c.png target=_blank rel=noopener><img src=/news-img/2c-640.webp width=640 alt="Код для ABCP" loading=lazy></a><figcaption>Код и инструкция для ABCP</figcaption></figure>
</div>

<h2 id=how>Как подключить</h2>
<div class=ab-grid2>
  <div class="ab-card ab-step"><i>1</i><b>Регистрация</b><div>Зарегистрируйтесь на alparta.ru и укажите адрес сайта. Сразу получите код окна и пошаговую инструкцию для ABCP.</div></div>
  <div class="ab-card ab-step"><i>2</i><b>Код на сайт</b><div>В панели ABCP: «Внешний вид и контент» → «bodyScripts», вставить строку кода, сохранить. Окно появится на сайте сразу.</div></div>
  <div class="ab-card ab-step"><i>3</i><b>Ваши цены</b><div>«Настройка» → «Данные для доступа к API»: перенесите хост, логин и пароль в кабинет. Консультант начнёт называть ваши цены и наличие.</div></div>
  <div class="ab-card ab-step"><i>4</i><b>Ваш склад первым</b><div>«Экспорт прайсов» → выгрузка своего склада. Генерируйте ночью: с 17:00 до 06:00 по Москве ABCP делает это бесплатно.</div></div>
</div>

<h2>Сколько стоит</h2>
<div class=ab-price><div><b>3 дня бесплатно</b><p>Весь функционал без ограничений: API ABCP, ваш склад первым, конструктор, кабинет со статистикой. Дальше — тариф «По факту» (4 ₽ за диалог, без абонплаты) или подписка от 4 900 ₽ в месяц; основной тариф «Магазин» с подбором по VIN, голосом и ботом в Telegram или MAX — 9 900 ₽ в месяц. Без автоматических списаний.</p><p style="margin-top:10px;font-weight:700">🎁 Первым 30 магазинам −30% на 12 месяцев, при оплате за год ещё −20%.</p></div>
  <a class=ab-btn href="/register?p=consultant&utm_source=abcp_page">Начать бесплатно</a></div>

<h2>Частые вопросы</h2>
<details><summary>Нужен ли программист?</summary><p>Нет. Код вставляется в настройки ABCP в одно поле, инструкция пошаговая. Если не хотите разбираться — подключим сами, нужен только временный доступ к панели.</p></details>
<details><summary>Безопасно ли давать доступ к API?</summary><p>Консультант использует API только для чтения цен и наличия. Доступ хранится в закрытом файле на нашем сервере, покупателям он не виден. Отозвать его можно в любой момент в панели ABCP.</p></details>
<details><summary>Сколько стоит выгрузка прайса в ABCP?</summary><p>С 17:00 до 06:00 по Москве ABCP собирает выгрузки бесплатно. Днём сверх лимита тарифа — 101 ₽ за миллион строк. Ставьте автогенерацию на ночь.</p></details>
<details><summary>Что если консультант ответит неправильно?</summary><p>Каждый диалог виден в кабинете. Напишите нам о неточности — мы исправим, и правка будет действовать во всех следующих ответах.</p></details>
<details><summary>Работает ли не на ABCP?</summary><p>Да: Битрикс, Tilda, WordPress и любой сайт, куда можно вставить код. Цены и наличие — через API ABCP или выгрузку прайса.</p></details>

<div class=ab-cta style="margin-top:34px"><a class="ab-btn p" href="/register?p=consultant&utm_source=abcp_page">3 дня бесплатно — весь функционал</a><a class="ab-btn s" href="https://t.me/NewALPARTABot" target=_blank rel=noopener>Задать вопрос в Telegram</a></div>
</div>`;

module.exports = function mount(app, page) {
  app.get('/abcp', (req, res) => {
    const key = process.env.WIDGET_DEMO_KEY;
    const vid = req.lang === 'en' ? '' : require('./video').block('abcp', true);   // video block
    const html = page('ИИ-консультант для магазина на ABCP — 3 дня бесплатно', CSS + BODY.replace('<h2>Что умеет консультант</h2>', vid + '<h2>Что умеет консультант</h2>'), req.user, { path: '/abcp', desc: 'ИИ-консультант для интернет-магазина автозапчастей на ABCP: подбор по VIN и номеру, ваши цены и наличие через API, ваш склад первым. Подключение за 2 минуты, 3 дня бесплатно.' });
    res.send(key ? html.replace('</body>', `<script src="/widget.js" data-key="${key}" async></script></body>`) : html);
  });
};
