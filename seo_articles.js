// Pages and articles for alparta.ru itself (connected to the SEO pipeline).
// Texts are written by an external daily generator job (LLM, shingle check) and stored in seo_pages (project_id = 3, status = published),
// so they are visible in the admin at /admin/seo/page/<id>. URLs: landing pages - /<slug> (single segment), articles - /stati/<slug>, index - /stati.
// Database figures are substituted at render time from kbnums.js: the text contains markers {{ART}}, {{CROSS}}, {{APPL}}, {{IMG}}.
const { kbNums } = require('./kbnums');
const PID = 3;
const RESERVED = new Set(['lk', 'admin', 'api', 'news', 'data', 'zapchasti', 'stati', 'assistant', 'abcp', 'autopilot', 'partners', 'extension', 'register', 'login', 'logout', 'oferta', 'privacy', 'changelog', 'sitemap.xml', 'robots.txt', 'health', 'pic', 'img', 'pimg', 'feed', 'en', 'r', 'p', 'verify', 'resend', 'reset', 'files', 'fonts', 'demo']);

const CSS = `<style>
.sa{color:#1d2a3d;max-width:860px;margin:0 auto}.sa h1{font-size:32px;line-height:1.2;margin:8px 0 10px;color:#0b1b33}
.sa h2{font-size:22px!important;line-height:1.3!important;margin:30px 0 12px!important;color:#0b1b33}.sa h3{font-size:17px;margin:20px 0 8px;color:#0b1b33}
.sa p,.sa li{font-size:16.5px;line-height:1.7}.sa p{margin:0 0 13px}.sa ul,.sa ol{padding-left:22px;margin:0 0 14px}.sa li{margin-bottom:6px}
.sa .sa-crumbs{font-size:14px;color:#6b7a90}.sa .sa-crumbs a{color:#2a78d6}.sa a{color:#1f63c4}
.sa .sa-lead{font-size:18.5px;line-height:1.6;color:#33445c;margin:0 0 18px}.sa .sa-meta{font-size:13.5px;color:#6b7a90;margin:0 0 18px}
.sa table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e3e8f2;font-size:15px;margin:0 0 16px}.sa th{background:#f3f6fb;text-align:left;padding:10px 12px;color:#45546b}.sa td{padding:9px 12px;border-top:1px solid #eef2f8;vertical-align:top}
.sa .sa-box{border:1px solid #cfe0f7;border-radius:14px;background:#f2f7fe;padding:14px 18px;margin:18px 0}.sa .sa-box p{margin:0}
.sa details{border:1px solid #e3e8f2;border-radius:12px;background:#fff;padding:12px 16px;margin-bottom:10px}.sa summary{font-weight:600;cursor:pointer;color:#0b1b33}.sa details p{margin:10px 0 0}
.sa .sa-cta{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin:34px 0 8px}.sa .sa-cta a{display:block;border-radius:14px;padding:16px;text-decoration:none;color:#fff;background:linear-gradient(135deg,#1d4fd8,#2a78d6)}
.sa .sa-cta a.o{background:linear-gradient(135deg,#0f8a5f,#1baf7a)}.sa .sa-cta b{display:block;font-size:16px;margin-bottom:4px}.sa .sa-cta span{font-size:13.5px;opacity:.93}
.sa .sa-rel{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}.sa .sa-rel a{display:block;border:1px solid #e3e8f2;border-radius:14px;background:#fff;padding:14px;text-decoration:none;color:#1d2a3d}
.sa .sa-rel a:hover{border-color:#2a78d6}.sa .sa-rel b{display:block;color:#0b1b33;font-size:15.5px;margin-bottom:4px}.sa .sa-rel span{font-size:13.5px;color:#5d6b85;line-height:1.5}
@media(max-width:640px){.sa h1{font-size:25px}.sa .sa-lead{font-size:17px}.sa p,.sa li{font-size:16px}.sa table{display:block;overflow-x:auto}}
</style>`;

function init(db) {
  // minimal schema so an empty database works; pages are filled by an external generator job (not included)
  db.exec("CREATE TABLE IF NOT EXISTS seo_pages (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER, slug TEXT, kind TEXT, title TEXT, h1 TEXT, description TEXT, html TEXT, status TEXT DEFAULT 'draft', created_at TEXT DEFAULT (datetime('now')), published_at TEXT, refreshed_at TEXT)");
  const cols = db.prepare('PRAGMA table_info(seo_pages)').all().map(c => c.name);
  if (cols.length && !cols.includes('refreshed_at')) db.exec('ALTER TABLE seo_pages ADD COLUMN refreshed_at TEXT');
}
const pub = db => db.prepare("SELECT * FROM seo_pages WHERE project_id=? AND status='published' ORDER BY COALESCE(refreshed_at, published_at) DESC, id DESC").all(PID);
const pathOf = r => '/' + r.slug;                                   // slug already contains "stati/..." for articles
const urls = db => { try { return pub(db).map(pathOf).concat(['/stati']); } catch { return []; } };
const ru = s => String(s || '').slice(0, 10).split('-').reverse().join('.');
function nums(html) {
  const k = kbNums();
  return String(html).replace(/\{\{(ART|CROSS|APPL|IMG)\}\}/g, (m, t) => ({ ART: `${k.A} ${k.AU}`, CROSS: `${k.C} ${k.CU}`, APPL: `${k.P} ${k.PU}`, IMG: `${k.I} млн` })[t]);
}
function faqLd(html) {
  const out = []; const re = /<details><summary>([\s\S]*?)<\/summary><p>([\s\S]*?)<\/p><\/details>/g; let m;
  while ((m = re.exec(html))) out.push({ '@type': 'Question', name: m[1].replace(/<[^>]+>/g, ''), acceptedAnswer: { '@type': 'Answer', text: m[2].replace(/<[^>]+>/g, '') } });
  return out;
}
const ld = list => list.map(o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`).join('');

function register(app, db, page, esc) {
  init(db);
  const rel = (r, all) => {
    const same = all.filter(x => x.id !== r.id && x.kind === r.kind), other = all.filter(x => x.id !== r.id && x.kind !== r.kind);
    return [...other.slice(0, 2), ...same.slice(0, 2), ...other.slice(2)].slice(0, 4);
  };
  const card = x => `<a href="${pathOf(x)}"><b>${esc(x.h1)}</b><span>${esc((x.description || '').slice(0, 130))}</span></a>`;
  const cta = `<div class=sa-cta><a href=/assistant><b>Спросить консультанта</b><span>Номер, VIN или «колодки на Солярис 2017» — подберёт и покажет аналоги</span></a>
    <a href="/" class=o><b>Проверить номер детали</b><span>Живой поиск на главной: карточка, аналоги, на какие машины ставится</span></a>
    <a href=/abcp><b>Для магазина</b><span>Консультант на ваш сайт, 3 дня бесплатно</span></a></div>`;
  function show(req, res, r) {
    const all = pub(db), isArt = r.slug.startsWith('stati/');
    const crumbs = [['Alparta', '/'], isArt ? ['Статьи', '/stati'] : null, [r.h1, pathOf(r)]].filter(Boolean);
    const crumbHtml = crumbs.map(([n, u], i) => i < crumbs.length - 1 ? `<a href="${u}">${esc(n)}</a>` : esc(n)).join(' / ');
    const body = nums(r.html), faq = faqLd(body), url = 'https://alparta.ru' + pathOf(r);
    const upd = r.refreshed_at || r.published_at || r.created_at;
    const list = [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs.map(([n, u], i) => ({ '@type': 'ListItem', position: i + 1, name: n, item: 'https://alparta.ru' + u })) }];
    if (isArt) list.push({ '@context': 'https://schema.org', '@type': 'Article', headline: r.h1, description: r.description, mainEntityOfPage: url, datePublished: String(r.published_at || r.created_at).slice(0, 10), dateModified: String(upd).slice(0, 10), author: { '@type': 'Organization', name: 'Alparta' }, publisher: { '@type': 'Organization', name: 'Alparta', url: 'https://alparta.ru' } });
    if (faq.length) list.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq });
    const html = page(r.title, CSS + `<div class=sa><div class=sa-crumbs>${crumbHtml}</div><h1>${esc(r.h1)}</h1><p class=sa-meta>Обновлено ${ru(upd)}</p>${body}${cta}
      <h2>Читайте также</h2><div class=sa-rel>${rel(r, all).map(card).join('')}</div></div>`, req.user, { path: pathOf(r), desc: r.description });
    res.send(html.replace('</head>', ld(list) + '</head>'));
  }
  app.get('/stati', (req, res) => {
    const all = pub(db), arts = all.filter(x => x.slug.startsWith('stati/')), lands = all.filter(x => !x.slug.startsWith('stati/'));
    const html = page('Статьи и руководства по подбору автозапчастей', CSS + `<div class=sa><div class=sa-crumbs><a href="/">Alparta</a> / Статьи</div><h1>Статьи и руководства</h1>
      <p class=sa-lead>Как подобрать запчасть по VIN и по номеру, чем аналог отличается от оригинала и как магазину автозапчастей не терять покупателей на подборе. Пишем по практике работы с базой и консультантом.</p>
      ${lands.length ? `<h2>Разделы сервисов</h2><div class=sa-rel>${lands.map(card).join('')}</div>` : ''}
      ${arts.length ? `<h2>Статьи</h2><div class=sa-rel>${arts.map(card).join('')}</div>` : ''}${cta}</div>`, req.user, { path: '/stati', desc: 'Руководства по подбору автозапчастей по VIN и артикулу, кроссам и аналогам, а также материалы для магазинов автозапчастей.' });
    res.send(html);
  });
  app.get('/stati/:s', (req, res, next) => { const r = db.prepare("SELECT * FROM seo_pages WHERE project_id=? AND status='published' AND slug=?").get(PID, 'stati/' + req.params.s); if (!r) return next(); show(req, res, r); });
  // top-level landing pages: register last so they do not intercept service routes
  app.get('/:slug', (req, res, next) => {
    const s = req.params.slug; if (RESERVED.has(s) || !/^[a-z0-9-]{4,80}$/.test(s)) return next();
    const r = db.prepare("SELECT * FROM seo_pages WHERE project_id=? AND status='published' AND slug=?").get(PID, s); if (!r) return next(); show(req, res, r);
  });
}
module.exports = { register, urls, RESERVED, PID };
