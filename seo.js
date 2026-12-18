// SEO pages for parts and the data showcase.
//   /zapchasti                      - catalog of published parts by brand
//   /zapchasti/:brand               - parts of a brand
//   /zapchasti/:brand/:number       - card: photos, attributes, unique text, applicability, analogs, FAQ
//   /data                           - live statistics of the parts data service and latest cards
//   /pimg/:sha.jpg                  - part photos from our database (disk cache)
//   /sitemap-parts.xml              - sitemap of published cards
// Pages are prepared by seo_build.js (data from the parts API + LLM text) and published in batches.
// Sections by car make/model, category and "analogs <number>" live in seo_hubs.js; the daily pipeline is seo_daily.sh.
const fs = require('fs');
const path = require('path');

const KB_STATS = process.env.KB_STATS_FILE || path.join(__dirname, 'data', 'kb_stats.json');
const IMG_CACHE = path.join(__dirname, 'data', 'pimg');
const env = (() => { try { return Object.fromEntries(fs.readFileSync(process.env.PARTS_ENV_FILE || path.join(__dirname, 'parts.env'), 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])); } catch { return {}; } })();
const API = process.env.PARTS_API_URL || env.PARTS_API_URL || '', TOKEN = process.env.PARTS_API_TOKEN || env.PARTS_API_TOKEN || '';

const slugBrand = b => String(b || '').toLowerCase().replace(/\+/g, '-').replace(/[^a-z0-9а-яё]+/gi, '-').replace(/^-+|-+$/g, '');
const slugNum = n => String(n || '').toLowerCase().replace(/[^a-z0-9а-яё]/gi, '');
const nice = n => { n = String(n || '').trim(); return n && n === n.toUpperCase() && /[А-ЯЁ]{3}/.test(n) ? n.charAt(0) + n.slice(1).toLowerCase() : n; };
const fmt = n => Number(n || 0).toLocaleString('ru-RU');
const big = n => n >= 1e9 ? (n / 1e9).toFixed(1).replace('.', ',') + ' млрд' : n >= 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' млн' : n >= 1e4 ? Math.round(n / 1e3) + ' тыс.' : fmt(n);

function init(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS seo_parts (
    slug TEXT PRIMARY KEY, brand TEXT, number TEXT, brand_slug TEXT, num_slug TEXT, name TEXT,
    data TEXT, txt TEXT, status TEXT DEFAULT 'draft', created_at TEXT DEFAULT (datetime('now')), published_at TEXT)`);
  db.exec(`CREATE INDEX IF NOT EXISTS seo_parts_brand ON seo_parts(brand_slug, status)`);
}

const CSS = `<style>
.sp{color:#1d2a3d}.sp h1{font-size:30px;line-height:1.2;margin:6px 0 8px;color:#0b1b33}.sp h2{font-size:21px!important;margin:30px 0 12px!important;color:#0b1b33;line-height:1.3!important}
.sp .sp-crumbs{font-size:14px;color:#6b7a90}.sp .sp-crumbs a{color:#2a78d6}.sp .muted{color:#6b7a90}
.sp .sp-top{display:grid;grid-template-columns:minmax(0,360px) 1fr;gap:28px;margin-top:18px;align-items:start}
.sp .sp-ph{border:1px solid #e3e8f2;border-radius:16px;background:#fff;padding:14px}.sp .sp-ph img.main{width:100%;height:300px;object-fit:contain;display:block}
.sp .sp-thumbs{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}.sp .sp-thumbs img{width:62px;height:62px;object-fit:contain;border:1px solid #e3e8f2;border-radius:10px;background:#fff;cursor:pointer}
.sp .sp-facts{border:1px solid #e3e8f2;border-radius:16px;background:#fff;padding:6px 18px}.sp .sp-facts div{display:flex;justify-content:space-between;gap:14px;padding:9px 0;border-bottom:1px solid #eef2f8;font-size:15px}
.sp .sp-facts div:last-child{border-bottom:0}.sp .sp-facts b{font-weight:600;color:#0b1b33;text-align:right}
.sp .sp-pill{display:inline-flex;gap:6px;align-items:center;background:#eef4fd;color:#1f5fb0;border-radius:999px;padding:5px 12px;font-size:13.5px;font-weight:600;margin:0 6px 6px 0}
.sp .sp-txt p{line-height:1.7;margin:0 0 12px;font-size:16px}
.sp table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e3e8f2;border-radius:14px;overflow:hidden;font-size:14.5px}
.sp th{background:#f3f6fb;text-align:left;font-weight:600;padding:10px 12px;color:#45546b}.sp td{padding:9px 12px;border-top:1px solid #eef2f8;vertical-align:top}
.sp td.sp-n{font-weight:700;white-space:nowrap}.sp td.sp-p{white-space:nowrap;text-align:right}.sp .sp-tw{overflow-x:auto;border-radius:14px}
.sp .sp-makes{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}.sp .sp-mk{border:1px solid #e3e8f2;border-radius:14px;background:#fff;padding:12px 14px}
.sp .sp-mk b{display:block;margin-bottom:6px;color:#0b1b33}.sp .sp-mk div{font-size:13.5px;color:#45546b;line-height:1.55}
.sp .sp-faq details{border:1px solid #e3e8f2;border-radius:12px;background:#fff;padding:12px 16px;margin-bottom:10px}.sp .sp-faq summary{font-weight:600;cursor:pointer;color:#0b1b33}.sp .sp-faq p{margin:10px 0 0;line-height:1.65}
.sp .sp-cta{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px;margin-top:30px}.sp .sp-cta a{display:block;border-radius:14px;padding:16px;text-decoration:none;color:#fff;background:linear-gradient(135deg,#1d4fd8,#2a78d6)}
.sp .sp-cta a.sp-o{background:linear-gradient(135deg,#eb6834,#f39a3d)}.sp .sp-cta a.sp-g{background:linear-gradient(135deg,#0f8a5f,#1baf7a)}.sp .sp-cta b{display:block;font-size:16px;margin-bottom:4px}.sp .sp-cta span{font-size:13.5px;opacity:.92}
.sp .sp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:14px}.sp .sp-card{display:block;border:1px solid #e3e8f2;border-radius:14px;background:#fff;padding:12px;text-decoration:none;color:#1d2a3d;transition:border-color .15s,box-shadow .15s}
.sp .sp-card:hover{border-color:#2a78d6;box-shadow:0 6px 20px rgba(42,120,214,.12)}.sp .sp-card img{width:100%;height:130px;object-fit:contain;display:block;margin-bottom:8px}.sp .sp-card b{display:block;color:#0b1b33;font-size:15px}.sp .sp-card span{font-size:13px;color:#6b7a90;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.sp .sp-four{grid-template-columns:repeat(2,minmax(0,1fr))}@media(max-width:760px){.sp .sp-four{grid-template-columns:1fr}}
.sp .sp-kpi{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;margin-top:18px}.sp .sp-k{border:1px solid #e3e8f2;border-radius:16px;background:#fff;padding:18px}
.sp .sp-k .sp-v{font-size:30px;font-weight:800;color:#0b1b33;letter-spacing:-.5px}.sp .sp-k .sp-l{color:#45546b;margin-top:2px}.sp .sp-k .sp-d{color:#12a660;font-weight:600;font-size:14px;margin-top:8px}
.sp .sp-live{display:inline-flex;align-items:center;gap:8px;font-size:14px;color:#12a660;font-weight:600}.sp .sp-live i{width:9px;height:9px;border-radius:50%;background:#1baf7a;box-shadow:0 0 0 0 rgba(27,175,122,.6);animation:pl 1.6s infinite}
@keyframes pl{0%{box-shadow:0 0 0 0 rgba(27,175,122,.6)}70%{box-shadow:0 0 0 10px rgba(27,175,122,0)}100%{box-shadow:0 0 0 0 rgba(27,175,122,0)}}
.sp .sp-buy{border:1px solid #e3e8f2;border-radius:16px;background:#fff;overflow:hidden}.sp .sp-buy .r{display:grid;grid-template-columns:150px 1fr auto auto;gap:14px;align-items:center;padding:12px 16px;border-top:1px solid #eef2f8}
.sp .sp-buy .r:first-child{border-top:0}.sp .sp-buy .sh{font-weight:700;color:#0b1b33}.sp .sp-buy .sh span{display:block;font-weight:400;font-size:12.5px;color:#6b7a90}
.sp .sp-buy .it{font-size:14px;color:#45546b;min-width:0}.sp .sp-buy .it b{color:#0b1b33}.sp .sp-buy .tag{display:inline-block;font-size:11.5px;background:#fff3e8;color:#b5561d;border-radius:6px;padding:1px 7px;margin-left:6px;font-weight:600}
.sp .sp-buy .pr{font-weight:800;color:#0b1b33;white-space:nowrap;text-align:right}.sp .sp-buy .pr span{display:block;font-weight:500;font-size:12.5px;color:#12a660}.sp .sp-buy .pr span.no{color:#6b7a90}
.sp .sp-buy a.b{background:#1baf7a;color:#fff;border-radius:10px;padding:9px 16px;text-decoration:none;font-weight:700;white-space:nowrap}.sp .sp-buy .ft{padding:10px 16px;background:#f7f9fc;font-size:13px;color:#6b7a90}
.sp .sp-fit{margin-top:14px;border-radius:16px;padding:18px;background:linear-gradient(135deg,#0d2a66,#1d4fd8);color:#fff}.sp .sp-fit b{font-size:18px;display:block;margin-bottom:4px}.sp .sp-fit p{margin:0 0 12px;opacity:.9;font-size:14.5px}
.sp .sp-fit form{display:flex;gap:10px;flex-wrap:wrap}.sp .sp-fit input{flex:1;min-width:220px;border:0;border-radius:10px;padding:12px 14px;font-size:15px;color:#0b1b33}.sp .sp-fit button{border:0;border-radius:10px;padding:12px 18px;font-weight:700;background:#eb6834;color:#fff;cursor:pointer;font-size:15px}
.sp .sp-search{display:flex;gap:10px;margin:18px 0 6px;flex-wrap:wrap}.sp .sp-search input{flex:1;min-width:220px;border:1px solid #cfd8e6;border-radius:12px;padding:13px 15px;font-size:16px}.sp .sp-search button{border:0;border-radius:12px;padding:13px 20px;background:#2a78d6;color:#fff;font-weight:700;font-size:15px;cursor:pointer}
.sp .sp-how{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:16px}.sp .sp-how div{border:1px solid #e3e8f2;border-radius:14px;background:#fff;padding:14px;font-size:14px;color:#45546b}.sp .sp-how b{display:block;color:#0b1b33;margin-bottom:4px;font-size:15px}
@media(max-width:760px){.sp .sp-buy .r{grid-template-columns:1fr auto;gap:8px 12px}.sp .sp-buy .it{grid-column:1/-1;order:3}.sp .sp-buy a.b{grid-column:1/-1;order:4;text-align:center}.sp .sp-how{grid-template-columns:1fr}}
.sp .sp-noimg{height:130px;margin-bottom:8px;border-radius:10px;background:#f3f6fb;color:#9aa7ba;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:15px;letter-spacing:.3px}
.sp .sp-brands a{display:inline-block;margin:0 8px 8px 0;padding:7px 13px;border:1px solid #e3e8f2;border-radius:999px;background:#fff;color:#1d2a3d;text-decoration:none;font-size:14px}.sp .sp-brands a:hover{border-color:#2a78d6}
@media(max-width:760px){.sp .sp-top{grid-template-columns:1fr}.sp h1{font-size:24px}.sp .sp-ph img.main{height:240px}.sp .sp-k .sp-v{font-size:25px}}
</style>`;

const HB = require('./seo_hubs');
const I18N = require('./i18n');
const isEn = () => I18N.cur() === 'en';
// English version: own text from txt_en (seo_en.js) when it is ready
const txtOf = r => JSON.parse((isEn() && r.txt_en) || r.txt || '{}');
// English version of catalog pages: dictionary translation of a whole page took 2-3 s.
// The finished translation is cached in memory and on disk (data/en_cache) keyed by the Russian page fingerprint and the dictionary version.
// dyn - live values (/data): the page contains markers ⟦n⟧, the template translation is cached, values are substituted afterwards.
const EN_DIR = path.join(__dirname, 'data', 'en_cache');
const EN_MEM = new Map();
function out(req, res, html, dyn) {
  if (req.lang !== 'en' || !I18N.trPage) {
    if (dyn) html = html.replace(/⟦(\d+)⟧/g, (m, i) => dyn[i]);
    return res.send(html);
  }
  const key = require('crypto').createHash('sha1').update(html + '|' + I18N.mapVer()).digest('hex');
  let body = EN_MEM.get(key);
  if (!body) {
    const f = path.join(EN_DIR, key.slice(0, 2), key + '.html');
    try { body = fs.readFileSync(f, 'utf8'); } catch {
      body = I18N.trPage(html, req);
      try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFile(f, body, () => {}); } catch {}
    }
    if (EN_MEM.size >= 3000) EN_MEM.delete(EN_MEM.keys().next().value);
    EN_MEM.set(key, body);
  }
  if (dyn) body = body.replace(/⟦(\d+)⟧/g, (m, i) => I18N.tr(String(dyn[i])));
  return res.send(body + '<!--i18n:done-->');
}
const jsonLdTags = list => list.map(o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`).join('');
const jsq = s => String(s || '').replace(/[\\'"<>]/g, ' ');
function buyHtml(d, esc) {
  const ps = d.partners || [];
  if (!ps.length) return `<h2>Где купить</h2><div class=sp-buy><div class=ft>Пока нет предложений магазинов-партнёров. Спросите наличие и цены у консультанта или в <a href=https://t.me/NewALPARTABot target=_blank rel=noopener>боте ALPARTA</a>. Вы магазин? <a href=/register?p=consultant>Подключитесь</a> — и ваши предложения появятся здесь.</div></div>`;
  const utm = u => u + (u.includes('?') ? '&' : '?') + 'utm_source=alparta&utm_medium=catalog';
  return `<h2>Где купить ${esc(d.number)}</h2><div class=sp-buy>${ps.map(o => `<div class=r><div class=sh>${esc(o.shop)}<span>${esc(o.site)}</span></div>
    <div class=it><b>${esc(o.brand)} ${esc(o.number)}</b>${o.exact ? '' : '<span class=tag>аналог</span>'}<br>${esc(String(o.name || '').slice(0, 90))}</div>
    <div class=pr>${fmt(Math.round(o.price))} ₽<span class="${o.available ? '' : 'no'}">${o.available ? 'в наличии' : 'под заказ'}</span></div>
    <a class=b href="${esc(utm(o.url))}" target=_blank rel="noopener nofollow sponsored">Купить</a></div>`).join('')}
    <div class=ft>Цены и наличие — из каталогов магазинов-партнёров ALPARTA на ${esc(new Date(d.partnersAt || Date.now()).toLocaleDateString('ru-RU'))}. Вы магазин? <a href=/register?p=consultant>Подключитесь</a>, и ваши предложения появятся в каталоге.</div></div>`;
}
function partHtml(r, esc) {
  const d = JSON.parse(r.data || '{}'), t = txtOf(r); d.name = (isEn() && t.name) || nice(d.name);
  const imgs = (d.images || []).slice(0, 6);
  const pimg = s => `/pimg/${s}.jpg`;
  const facts = [['Бренд', d.brand], ['Номер', d.number], d.country && ['Страна бренда', d.country], ...Object.entries(d.attributes || {}).filter(([k]) => !/(_src|_id|_flag|_hash)$/i.test(k) && !/^(_|source$|template$|id$|uid$|sku$|hash$|url$|lang$|used$|in_stock$|price_eur$|fig$|pnc$|name_en$|[a-z]+_scheme$|bmw_unit$|haval_unit$|ford_base$)/i.test(k)).slice(0, 10)].filter(Boolean);
  const makes = d.makes || [];
  const analogs = (d.analogs || []).slice(0, 30);
  const faq = t.faq || [];
  return CSS + HB.HUB_CSS + `<div class=sp>
  <div class=sp-crumbs><a href=/zapchasti>Запчасти</a> / <a href=/zapchasti/${r.brand_slug}>${esc(d.brand)}</a> / ${esc(d.number)}</div>
  <h1>${esc(d.brand)} ${esc(d.number)} — ${esc(d.name || 'запчасть')}</h1>
  <div><span class=sp-pill>🔁 ${fmt(d.analogsTotal || analogs.length)} аналогов</span><span class=sp-pill>🚗 ${d.applTotal >= 500 ? '500+' : fmt(d.applTotal || 0)} модификаций авто</span>${imgs.length ? `<span class=sp-pill>📷 ${imgs.length} фото</span>` : ''}${d.oeTotal ? `<span class=sp-pill>🏷 ${fmt(d.oeTotal)} оригинальных номеров</span>` : ''}</div>
  <div class=sp-top>
    <div class=sp-ph>${imgs.length ? `<img class=sp-main id=spmain onerror="this.style.display='none'" src="${pimg(imgs[0])}" alt="${esc(d.brand + ' ' + d.number + ' ' + (d.name || ''))}" width=330 height=300>
      ${imgs.length > 1 ? `<div class=sp-thumbs>${imgs.map(s => `<img src="${pimg(s)}" alt="" loading=lazy onerror="this.style.display='none'" onclick="document.getElementById('spmain').src=this.src">`).join('')}</div>` : ''}` : `<div class=muted style="height:200px;display:flex;align-items:center;justify-content:center">Фото пока нет</div>`}</div>
    <div class=sp-facts>${facts.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
  </div>
  ${buyHtml(d, esc)}
  <div class=sp-fit><b>🚗 Подойдёт ли ${esc(d.number)} к вашей машине?</b><p>Напишите VIN или марку, модель и год — ИИ-консультант проверит совместимость и предложит замену, если не подходит.</p>
    <form onsubmit="var v=this.q.value.trim();if(!v)return false;var m='Подойдёт ли ${esc(jsq(d.brand + ' ' + d.number + ' ' + (d.name || '')))} к моей машине: '+v+'?';if(window.alpartaConsultant){window.alpartaConsultant.ask(m)}else{location.href='https://t.me/NewALPARTABot'}return false"><input name=q placeholder="VIN или, например, Kia Rio 2017 1.6" aria-label="VIN или машина"><button>Проверить</button></form></div>
  ${t.intro ? `<h2>Что это за деталь</h2><div class=sp-txt>${[t.intro, t.usage].filter(Boolean).map(p => `<p>${esc(p)}</p>`).join('')}</div>` : ''}
  ${makes.length ? `<h2>На какие машины подходит ${esc(d.number)}</h2>
  <div class=sp-makes>${makes.slice(0, 18).map(m => `<div class=sp-mk><b>${esc(m.make)}</b><div>${m.models.slice(0, 8).map(x => esc(x)).join('<br>')}${m.models.length > 8 ? `<br><span class=muted>и ещё ${m.models.length - 8}</span>` : ''}</div></div>`).join('')}</div>
  <p class=muted style="margin-top:10px;font-size:14px">Перед покупкой сверьте деталь по VIN: применяемость зависит от двигателя и года выпуска.</p>` : ''}
  ${analogs.length ? `<h2>Аналоги и заменители ${esc(d.number)}</h2>
  <div class=sp-tw><table><tr><th>Бренд</th><th>Номер</th><th>Название</th><th style=text-align:right>Цена от</th></tr>
  ${analogs.map(a => `<tr><td>${esc(a.brand)}</td><td class=sp-n>${a.link ? `<a href="${a.link}">${esc(a.number)}</a>` : esc(a.number)}</td><td>${esc(a.name || '')}</td><td class=sp-p>${a.min_price ? fmt(Math.round(a.min_price)) + ' ₽' : '—'}</td></tr>`).join('')}
  </table></div><p class=muted style="font-size:13.5px;margin-top:8px">Цены — минимальные на рынке по данным ALPARTA Data на ${esc(d.priceDate || '')}, без доставки.</p>` : ''}
  ${t.tips ? `<h2>Как выбрать и на что смотреть</h2><div class=sp-txt><p>${esc(t.tips)}</p></div>` : ''}
  ${faq.length ? `<h2>Частые вопросы</h2><div class=sp-faq>${faq.map(f => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('')}</div>` : ''}
  ${(d.hubs || []).length ? `<div class=sp-see><b>Разделы каталога с ${esc(d.number)}</b><div class=sp-chips>${d.hubs.map(h => `<a href="${esc(h.u)}">${esc(h.n)}</a>`).join('')}</div></div>` : ''}
  <div class=sp-cta>
    <a href=https://t.me/NewALPARTABot target=_blank rel=noopener><b>🤖 Подобрать в боте</b><span>Номер, VIN или вопрос словами — аналоги и цены за секунды</span></a>
    <a class=sp-o href="/extension/"><b>🧩 Расширение для браузера</b><span>Аналоги любой детали прямо на сайте магазина</span></a>
    <a class=sp-g href=/#products><b>🗄 Данные для магазинов</b><span>Кроссы, применяемость и фото по API ALPARTA Data</span></a>
  </div></div>`;
}

function jsonLd(r) {
  const d = JSON.parse(r.data || '{}'), t = txtOf(r);
  const url = 'https://alparta.ru/zapchasti/' + r.brand_slug + '/' + r.num_slug;
  const prod = { '@context': 'https://schema.org', '@type': 'Product', name: `${d.brand} ${d.number} ${d.name || ''}`.trim(), brand: { '@type': 'Brand', name: d.brand }, mpn: d.number, sku: d.number,
    description: t.meta || '', url };
  if ((d.images || []).length) prod.image = d.images.slice(0, 3).map(s => 'https://alparta.ru/pimg/' + s + '.jpg');
  // Offer only if a partner shop sells the part (price from its catalog)
  const ex = (d.partners || []).filter(p => p.exact && p.price > 0);
  if (ex.length) { const pr = ex.map(p => p.price);
    prod.offers = ex.length === 1 ? { '@type': 'Offer', priceCurrency: 'RUB', price: String(Math.round(pr[0])), availability: ex[0].available ? 'https://schema.org/InStock' : 'https://schema.org/BackOrder', url, seller: { '@type': 'Organization', name: ex[0].shop } }
      : { '@type': 'AggregateOffer', priceCurrency: 'RUB', lowPrice: String(Math.round(Math.min(...pr))), highPrice: String(Math.round(Math.max(...pr))), offerCount: ex.length, availability: ex.some(p => p.available) ? 'https://schema.org/InStock' : 'https://schema.org/BackOrder' }; }
  const crumbs = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Запчасти', item: 'https://alparta.ru/zapchasti' },
    { '@type': 'ListItem', position: 2, name: d.brand, item: 'https://alparta.ru/zapchasti/' + r.brand_slug },
    { '@type': 'ListItem', position: 3, name: d.number, item: url }] };
  const out = [prod, crumbs];
  if ((t.faq || []).length) out.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: t.faq.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) });
  return jsonLdTags(out);
}

const cardHtml = (r, esc) => { const d = JSON.parse(r.data || '{}'); d.name = (isEn() && r.txt_en && JSON.parse(r.txt_en).name) || nice(d.name); return `<a class=sp-card href=/zapchasti/${r.brand_slug}/${r.num_slug}>${(d.images || [])[0] ? `<img src="/pimg/${d.images[0]}.jpg" alt="" loading=lazy>` : `<div class=sp-noimg>${esc(d.number)}</div>`}<b>${esc(d.brand)} ${esc(d.number)}</b><span>${esc(d.name || '')}</span></a>`; };

function readStats() { try { return JSON.parse(fs.readFileSync(KB_STATS, 'utf8')); } catch { return null; } }

function dataHtml(db, esc, dyn) {
  const D = v => { if (!dyn) return v; dyn.push(v); return '⟦' + (dyn.length - 1) + '⟧'; };
  const k = readStats() || { stats: {}, rates_per_day: {} }, s = k.stats || {}, rt = k.rates_per_day || {};
  const latest = db.prepare(`SELECT * FROM seo_parts WHERE status='published' ORDER BY published_at DESC, rowid DESC LIMIT 12`).all();
  const kpi = [['articles', 'деталей в каталоге'], ['crosses', 'кроссов и аналогов'], ['applicability', 'связок «деталь — автомобиль»'], ['images', 'фотографий деталей'], ['prices', 'деталей с ценой рынка'], ['brands', 'брендов производителей']];
  // history over the last hours: growth of the number of parts
  const h = (k._history || []).filter(x => x.s && x.s.articles).slice(-60);
  let spark = '';
  if (h.length > 3) {
    const v = h.map(x => x.s.crosses || x.s.articles), mn = Math.min(...v), mx = Math.max(...v), W = 600, H = 70;
    const pts = v.map((y, i) => `${(i / (v.length - 1) * W).toFixed(1)},${(H - 4 - (mx > mn ? (y - mn) / (mx - mn) : .5) * (H - 10)).toFixed(1)}`).join(' ');
    spark = `<div class=sp-k style="margin-top:14px"><div class=sp-l>Рост базы кроссов за последние ${Math.round((h[h.length - 1].t - h[0].t) / 60000)} минут: <b style=color:#0b1b33>+${fmt(v[v.length - 1] - v[0])}</b></div>
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:80px;margin-top:8px" preserveAspectRatio=none><polyline points="${pts}" fill=none stroke=#2a78d6 stroke-width=2.5 vector-effect=non-scaling-stroke /></svg></div>`;
  }
  return CSS + `<div class=sp>
  <span class=sp-live><i></i> База обновляется прямо сейчас</span>
  <h1 style="margin-top:10px">База запчастей ALPARTA Data</h1>
  <p class=muted style="font-size:17px;max-width:760px">Каждый день мы собираем и сверяем каталоги производителей, оригинальные каталоги автомобилей и цены рынка: находим кроссы, применяемость и фото, чистим дубли и ошибки. На этой базе работают консультант, бот и расширение ALPARTA.</p>
  <div class=sp-kpi>${kpi.map(([key, l]) => `<div class=sp-k><div class=sp-v>${D(big(s[key] || 0))}</div><div class=sp-l>${l}</div>${rt[key] ? `<div class=sp-d>+${D(big(rt[key]))} за сутки</div>` : ''}</div>`).join('')}</div>
  ${spark ? D(spark) : ''}
  <h2>Что мы собираем</h2>
  <div class="sp-makes sp-four">
    <div class=sp-mk><b>🏭 Каталоги производителей</b><div>Номера, характеристики, фото и применяемость от брендов запчастей: фильтры, тормоза, подвеска, ремни, электрика.</div></div>
    <div class=sp-mk><b>🚗 Оригинальные каталоги</b><div>Номера оригинальных деталей по моделям, двигателям и годам: Hyundai и Kia, VAG, BMW, Ford, Volvo, Peugeot, Haval и другие.</div></div>
    <div class=sp-mk><b>🔁 Кроссы и аналоги</b><div>Связи «оригинал — аналог» из нескольких независимых источников, с проверкой и семействами брендов.</div></div>
    <div class=sp-mk><b>💰 Цены рынка</b><div>Минимальная цена и число предложений по каждой детали, обновляются ежедневно.</div></div>
  </div>
  ${latest.length ? `<h2>Новые карточки в каталоге</h2><div class=sp-grid>${latest.map(r => cardHtml(r, esc)).join('')}</div><p style=margin-top:14px><a href=/zapchasti>Весь каталог →</a></p>` : ''}
  <div class=sp-cta>
    <a href=/register?p=data><b>🗄 Подключить ALPARTA Data</b><span>Кабинет и API: кроссы, применяемость, фото, цены</span></a>
    <a class=sp-o href=https://t.me/NewALPARTABot target=_blank rel=noopener><b>🤖 Попробовать в боте</b><span>Пришлите номер детали — покажем аналоги</span></a>
  </div>
  <p class=muted style="font-size:13px;margin-top:18px">Данные на ${D(esc(new Date(k.ts || Date.now()).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })))} МСК.</p></div>`;
}

const WIDGET = process.env.WIDGET_DEMO_KEY ? `<script src="/widget.js" data-key="${process.env.WIDGET_DEMO_KEY}" async></script>` : '';
function register(app, db, page, esc) {
  init(db);
  const pub = (sql, ...a) => db.prepare(sql).all(...a);
  app.get('/data', (req, res) => { const dyn = []; out(req, res, page('База запчастей ALPARTA Data — живая статистика', dataHtml(db, esc, dyn), req.user, { path: '/data', desc: 'Сколько деталей, кроссов, применяемости и фото в базе ALPARTA Data прямо сейчас и как быстро она растёт.' }), dyn); });
  app.get('/zapchasti', (req, res) => {
    const brands = pub(`SELECT brand_slug, max(brand) brand, count(*) n FROM seo_parts WHERE status='published' GROUP BY brand_slug ORDER BY n DESC`);
    const latest = pub(`SELECT * FROM seo_parts WHERE status='published' ORDER BY published_at DESC, rowid DESC LIMIT 24`);
    out(req, res, page('Каталог автозапчастей: аналоги, применяемость, фото', CSS + `<div class=sp><h1>Каталог автозапчастей</h1>
      <p class=muted style=font-size:17px>Открытый каталог базы ALPARTA Data: найдите деталь, проверьте, подойдёт ли она к вашей машине, и купите у магазинов-партнёров ALPARTA.</p>
      <form class=sp-search onsubmit="var v=this.q.value.trim();if(!v)return false;if(window.alpartaConsultant){window.alpartaConsultant.ask(v)}else{location.href='https://t.me/NewALPARTABot'}return false"><input name=q placeholder="Номер детали, VIN или «колодки на Солярис 2017»" aria-label="Поиск детали"><button>Найти</button></form>
      <div class=sp-how><div><b>🔎 Найти</b>По номеру, VIN или словами: аналоги, оригинальные номера и фото из базы на 15 млн деталей.</div><div><b>🚗 Проверить</b>ИИ-консультант сверит деталь с вашей машиной и подскажет замену.</div><div><b>🛒 Купить</b>Цены и наличие у магазинов-партнёров — с переходом прямо к товару.</div></div>
      ${(() => { const mk = db.prepare(`SELECT slug, data FROM seo_hubs WHERE kind='make' AND status='published'`).all().map(r => ({ s: r.slug, d: JSON.parse(r.data) })).sort((a, b) => b.d.count - a.d.count).slice(0, 30);
        const cs = db.prepare(`SELECT slug, data FROM seo_hubs WHERE kind='cat' AND status='published'`).all().map(r => ({ s: r.slug, d: JSON.parse(r.data) })).sort((a, b) => b.d.count - a.d.count);
        const oe = db.prepare(`SELECT count(*) n FROM seo_hubs WHERE kind='oe' AND status='published'`).get().n;
        return (cs.length ? `<h2>Категории</h2><div class=sp-brands>${cs.map(c => `<a href=/zapchasti/kategoriya/${c.s}>${esc(c.d.name)} <span class=muted>${c.d.count}</span></a>`).join('')}</div>` : '')
          + (mk.length ? `<h2>Марки автомобилей</h2><div class=sp-brands>${mk.map(c => `<a href=/zapchasti/avto/${c.s}>${esc(c.d.name)} <span class=muted>${c.d.count}</span></a>`).join('')}<a href=/zapchasti/avto>Все марки →</a></div>` : '')
          + (oe ? `<p style=margin-top:6px><a href=/zapchasti/analogi>Аналоги оригинальных номеров (${oe}) →</a></p>` : '')
          + (() => { const g = db.prepare("SELECT slug, h1 FROM seo_pages WHERE project_id=3 AND status='published' ORDER BY id LIMIT 8").all(); return g.length ? `<h2>Руководства по подбору</h2><div class=sp-brands>${g.map(x => `<a href=/${x.slug}>${esc(x.h1)}</a>`).join('')}<a href=/stati>Все статьи →</a></div>` : ''; })(); })()}
      <h2>Бренды</h2><div class=sp-brands>${brands.map(b => `<a href=/zapchasti/${b.brand_slug}>${esc(b.brand)} <span class=muted>${b.n}</span></a>`).join('')}</div>
      <h2>Новые карточки</h2><div class=sp-grid>${latest.map(r => cardHtml(r, esc)).join('')}</div>
      <div class=sp-cta><a href=/register?p=consultant><b>🏪 Для магазинов</b><span>Подключите консультанта — ваши цены и наличие появятся в каталоге и приведут покупателей</span></a><a class=sp-o href=/data><b>📊 База в цифрах</b><span>Сколько деталей, кроссов и фото в базе прямо сейчас</span></a></div></div>`.replace('</div></div>`', '</div></div>`'), req.user, { path: '/zapchasti', desc: 'Каталог автозапчастей ALPARTA: аналоги, кроссы, оригинальные номера, применяемость по автомобилям и фото.' }).replace('</body>', WIDGET + '</body>'));
  });
  HB.initHubs(db);
  HB.register(app, db, page, esc, { CSS, cardHtml, jsonLdTags, out, txtOf });
  app.get('/zapchasti/:brand', (req, res, next) => {
    const rows = pub(`SELECT * FROM seo_parts WHERE status='published' AND brand_slug=? ORDER BY name, number`, req.params.brand);
    if (!rows.length) {   // different letter case (FILTRON) -> 301 to lower case; brand removed/merged -> 301 to the catalog
      const bl = req.params.brand.toLowerCase();
      if (bl !== req.params.brand) return res.redirect(301, '/zapchasti/' + encodeURIComponent(bl));
      if (db.prepare(`SELECT 1 FROM seo_parts WHERE brand_slug=? LIMIT 1`).get(req.params.brand)) return res.redirect(301, '/zapchasti');
      return next();
    }
    const b = JSON.parse(rows[0].data).brand;
    const h = db.prepare(`SELECT txt, txt_en FROM seo_hubs WHERE kind='brand' AND slug=? AND status='published'`).get(req.params.brand), t = h ? txtOf(h) : {};
    const groups = new Map(); for (const r of rows) { const c = JSON.parse(r.data).cat || ''; if (!groups.has(c)) groups.set(c, []); groups.get(c).push(r); }
    const crumbs = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Запчасти', item: 'https://alparta.ru/zapchasti' }, { '@type': 'ListItem', position: 2, name: b, item: 'https://alparta.ru/zapchasti/' + req.params.brand }] };
    const ld = [crumbs]; if ((t.faq || []).length) ld.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: t.faq.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) });
    out(req, res, page(`Запчасти ${b}: аналоги и применяемость`, CSS + HB.HUB_CSS + `<div class=sp><div class=sp-crumbs><a href=/zapchasti>Запчасти</a> / ${esc(b)}</div><h1>Запчасти ${esc(b)}</h1>
      ${t.intro ? `<div class=sp-txt>${[t.intro, t.body].filter(Boolean).map(p => `<p>${esc(p)}</p>`).join('')}</div>` : `<p class=muted>${rows.length} карточек с аналогами и применяемостью.</p>`}
      ${[...groups].sort((a, b) => b[1].length - a[1].length).map(([c, rs]) => `<div class=sp-sec>${groups.size > 1 ? `<h3>${HB.CAT[c] && db.prepare(`SELECT 1 FROM seo_hubs WHERE kind='cat' AND slug=? AND status='published'`).get(c) ? `<a href=/zapchasti/kategoriya/${c}>${esc(HB.CAT[c].name)}</a>` : (HB.CAT[c] ? esc(HB.CAT[c].name) : 'Другие детали')}</h3>` : ''}<div class=sp-grid style=margin-top:12px>${rs.map(r => cardHtml(r, esc)).join('')}</div></div>`).join('')}
      ${(t.faq || []).length ? `<h2>Частые вопросы</h2><div class=sp-faq>${t.faq.map(f => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('')}</div>` : ''}</div>`, req.user, { path: '/zapchasti/' + req.params.brand, desc: t.meta || `Запчасти ${b}: номера, аналоги, применяемость по автомобилям — каталог ALPARTA.` }).replace('</head>', jsonLdTags(ld) + '</head>'));
  });
  app.get('/zapchasti/:brand/:num', (req, res, next) => {
    const r = db.prepare(`SELECT * FROM seo_parts WHERE status='published' AND brand_slug=? AND num_slug=?`).get(req.params.brand, req.params.num);
    if (!r) {   // letter case -> 301; card removed -> 301 to the brand page (if any), otherwise 404
      const bl = req.params.brand.toLowerCase(), nl = req.params.num.toLowerCase();
      if (bl !== req.params.brand || nl !== req.params.num) { const r2 = db.prepare(`SELECT 1 FROM seo_parts WHERE status='published' AND brand_slug=? AND num_slug=?`).get(bl, nl); if (r2) return res.redirect(301, '/zapchasti/' + encodeURIComponent(bl) + '/' + encodeURIComponent(nl)); }
      if (db.prepare(`SELECT 1 FROM seo_parts WHERE brand_slug=? AND num_slug=?`).get(req.params.brand, req.params.num) && db.prepare(`SELECT 1 FROM seo_parts WHERE status='published' AND brand_slug=?`).get(req.params.brand)) return res.redirect(301, '/zapchasti/' + encodeURIComponent(req.params.brand));
      return next();
    }
    const d = JSON.parse(r.data), t = txtOf(r); d.name = (isEn() && t.name) || nice(d.name);
    let base = `${d.brand} ${d.number} ${d.name || ''}`.replace(/\s+/g, ' ').trim(); if (base.length > 54) base = base.slice(0, 54).replace(/\s+\S*$/, '');
    const title = base + (base.length <= 32 ? ': аналоги, применяемость, фото' : base.length <= 46 ? ': аналоги и фото' : '');
    const html = page(title, partHtml(r, esc), req.user, { path: `/zapchasti/${r.brand_slug}/${r.num_slug}`, desc: t.meta || `${d.brand} ${d.number}: ${d.analogsTotal} аналогов, применяемость, фото.` });
    out(req, res, html.replace('</head>', jsonLd(r) + '</head>').replace('</body>', WIDGET + '</body>'));
  });
  app.get('/pimg/:sha.jpg', async (req, res) => {
    const sha = String(req.params.sha); if (!/^[0-9a-f]{40}$/.test(sha)) return res.status(404).end();
    const f = path.join(IMG_CACHE, sha + '.jpg');
    try { if (fs.existsSync(f)) return res.set('Cache-Control', 'public, max-age=2592000').type('jpg').sendFile(f); } catch {}
    try {
      const r = await fetch(`${API}/parts/img/${sha}.jpg`, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) return res.status(404).end();
      const buf = Buffer.from(await r.arrayBuffer()); fs.mkdirSync(IMG_CACHE, { recursive: true }); fs.writeFileSync(f, buf);
      res.set('Cache-Control', 'public, max-age=2592000').type('jpg').send(buf);
    } catch { res.status(502).end(); }
  });
  // sitemap index
  app.get('/sitemap.xml', (req, res) => {
    const last = (db.prepare(`SELECT max(published_at) m FROM seo_parts WHERE status='published'`).get().m || new Date().toISOString()).slice(0, 10);
    const sm = (p, lm) => `<sitemap><loc>https://alparta.ru${p}</loc>${lm ? `<lastmod>${lm}</lastmod>` : ''}</sitemap>`;
    const lastH = (db.prepare(`SELECT max(coalesce(updated_at, published_at)) m FROM seo_hubs WHERE status='published'`).get().m || '').slice(0, 10);
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sm('/sitemap-pages.xml')}${sm('/sitemap-parts.xml', last)}${lastH ? sm('/sitemap-hubs.xml', lastH) : ''}</sitemapindex>`);
  });
  // YML product feed: cards with a partner shop price (minimum), link points to the catalog card
  app.get('/feed/yml.xml', (req, res) => {
    const x = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const rows = pub(`SELECT * FROM seo_parts WHERE status='published'`).map(r => ({ r, d: JSON.parse(r.data), t: JSON.parse(r.txt || '{}') })).filter(o => (o.d.partners || []).some(p => p.exact));
    const cats = new Map(); const catOf = n => { const k = nice(n || 'Запчасти').split(/\s+/).slice(0, 2).join(' ').replace(/[^А-Яа-яЁёA-Za-z0-9 -]/g, '') || 'Запчасти'; if (!cats.has(k)) cats.set(k, cats.size + 1); return cats.get(k); };
    const offers = rows.map(({ r, d, t }) => {
      const p = d.partners.filter(p => p.exact).sort((a, b) => a.price - b.price)[0];
      return `<offer id="${x(r.slug.replace(/[^a-z0-9]/gi, ''))}" available="${p.available ? 'true' : 'false'}"><url>https://alparta.ru/zapchasti/${r.brand_slug}/${r.num_slug}</url><price>${Math.round(p.price)}</price><currencyId>RUR</currencyId><categoryId>${catOf(d.name)}</categoryId>${(d.images || []).slice(0, 3).map(s => `<picture>https://alparta.ru/pimg/${s}.jpg</picture>`).join('')}<name>${x(`${d.brand} ${d.number} ${nice(d.name || '')}`.trim())}</name><vendor>${x(d.brand)}</vendor><vendorCode>${x(d.number)}</vendorCode><description><![CDATA[${String(t.meta || t.intro || '').replace(/]]>/g, '')}]]></description><sales_notes>Продаётся в магазинах-партнёрах ALPARTA</sales_notes><param name="Аналогов">${d.analogsTotal || 0}</param></offer>`;
    });
    const now = new Date().toISOString().slice(0, 16).replace('T', ' ');
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><yml_catalog date="${now}"><shop><name>ALPARTA</name><company>ALPARTA</company><url>https://alparta.ru/</url><currencies><currency id="RUR" rate="1"/></currencies><categories>${[...cats].map(([n, id]) => `<category id="${id}">${x(n)}</category>`).join('')}</categories><offers>${offers.join('')}</offers></shop></yml_catalog>`);
  });
  // IndexNow key
  if (INDEXNOW_KEY) app.get('/' + INDEXNOW_KEY + '.txt', (req, res) => res.type('text/plain').send(INDEXNOW_KEY));
  app.get('/sitemap-hubs.xml', (req, res) => {
    const u = (loc, lm) => `<url><loc>https://alparta.ru${loc}</loc>${lm ? `<lastmod>${String(lm).slice(0, 10)}</lastmod>` : ''}</url>`;
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${HB.sitemapRows(db).map(([l, m]) => u(l, m)).join('')}</urlset>`);
  });
  app.get('/sitemap-parts.xml', (req, res) => {
    const rows = pub(`SELECT brand_slug, num_slug, published_at FROM seo_parts WHERE status='published'`);
    const brands = [...new Set(rows.map(r => r.brand_slug))];
    const lastAll = rows.reduce((m, r) => (r.published_at || '') > m ? r.published_at : m, '');
    const u = (loc, lm) => `<url><loc>https://alparta.ru${loc}</loc>${lm ? `<lastmod>${lm.slice(0, 10)}</lastmod>` : ''}</url>`;
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${u('/data')}${u('/zapchasti', lastAll)}${brands.map(b => u('/zapchasti/' + encodeURI(b))).join('')}${rows.map(r => u(`/zapchasti/${encodeURI(r.brand_slug)}/${encodeURI(r.num_slug)}`, r.published_at)).join('')}</urlset>`);
  });
}

// ---- IndexNow: search engines learn about new and changed pages immediately ----
const INDEXNOW_KEY = (() => { try { return fs.readFileSync(path.join(__dirname, 'data', 'indexnow.key'), 'utf8').trim(); } catch { return ''; } })();
async function indexNow(paths) {
  const base = process.env.BASE_URL || 'https://alparta.ru';
  if (!INDEXNOW_KEY || !/alparta\.ru$/.test(new URL(base).host) || !paths.length) return { skipped: true };
  const host = new URL(base).host, out = {};
  for (let i = 0; i < paths.length; i += 9000) {
    const body = JSON.stringify({ host, key: INDEXNOW_KEY, keyLocation: `${base}/${INDEXNOW_KEY}.txt`, urlList: paths.slice(i, i + 9000).map(p => base + p) });
    for (const ep of ['https://yandex.com/indexnow', 'https://api.indexnow.org/indexnow']) {
      try { const r = await fetch(ep, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body, signal: AbortSignal.timeout(30000) }); out[ep] = r.status; } catch (e) { out[ep] = e.message; }
    }
  }
  return out;
}
module.exports = { register, init, slugBrand, slugNum, API, TOKEN, indexNow };
