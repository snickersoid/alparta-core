// Public tariffs page. Prices, terms and discounts come from catalog.js (PLANS, DISCOUNTS) via the landing's planCards,
// the same source as the home page and the account area. Nothing is defined here.
const { head, header, footer, V, planCards } = require('./landing');
const { PLANS, DISCOUNTS } = require('./catalog');
module.exports = (app) => {
  app.get('/pricing', (req, res) => res.redirect(301, '/tariffs'));
  app.get('/tariffs', (req, res) => {
    const keys = Object.keys(PLANS).sort((x, y) => (y === 'consultant') - (x === 'consultant'));
    const css = `<style>.plans.c5{grid-template-columns:repeat(5,1fr);gap:12px}.plans.c5 .plan{padding:20px}.plans.c5 .price{font-size:28px;white-space:nowrap}.plans.c5 .price small{font-size:13px}.plans:not(.c3):not(.c5) .price{font-size:30px;white-space:nowrap}.disc{margin:18px 0 0;padding:14px 18px;border-radius:14px;background:#fff4e8;color:#7a3d0c;font-weight:700;font-size:15px;line-height:1.5}
  .tf-sec{margin:34px 0 0}.tf-sec h2{margin:0 0 14px}
  @media(max-width:1020px){.plans.c5{grid-template-columns:repeat(2,1fr)}}@media(max-width:760px){.plans.c5{grid-template-columns:1fr}}</style>`;
    const body = `<main id=main><section class=alt><div class=container>
  <div class=sh><div class=k>Тарифы</div><h1 style="font-size:clamp(28px,4vw,42px);margin:6px 0 10px">Платите только за то, чем пользуетесь</h1><p>Оплата по счёту для юрлиц и ИП. Тариф можно сменить в любой момент в кабинете.</p></div>
  ${keys.map(k => `<div class=tf-sec id=${k}><h2>${PLANS[k].title}</h2>${planCards(k)}</div>`).join('')}
  <p class=disc>🎁 ${DISCOUNTS}</p>${css}
  <p style="margin-top:22px">Не уверены, какой тариф нужен? <a href=https://meet.alparta.ru/ target=_blank rel=noopener>Запишитесь на созвон</a> или <a href=/#lead>оставьте заявку</a>.</p>
</div></section></main>`;
    res.send(head('Тарифы ALPARTA: ИИ-консультант, база запчастей, витрина ABCP — Alparta', 'Цены и условия: ИИ-консультант для магазина автозапчастей, ALPARTA Data, витрина ABCP. Оплата по счёту, пробный период.', { path: '/tariffs' }) + header(req.user) + body + footer() + `<script src=/site.js?v=${V()} defer></script></body></html>`);
  });
};
