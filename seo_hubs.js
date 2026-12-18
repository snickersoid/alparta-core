// Catalog sections of /zapchasti, aimed at different search queries.
//   /zapchasti/avto                         - all car makes
//   /zapchasti/avto/:make                   - make: models and parts
//   /zapchasti/avto/:make/:model            - model: parts by category (applicability from the database)
//   /zapchasti/kategoriya                   - all categories
//   /zapchasti/kategoriya/:cat              - category: filters, pads, spark plugs...
//   /zapchasti/analogi/:brand/:num          - "analogs of <original number>": which catalog parts replace it
// Section composition and texts (LLM, shingle check) are prepared by seo_hubs_build.js, table seo_hubs.
const CATS = [
  ['maslyanye-filtry', 'Масляные фильтры', 'масляный фильтр', /фильтр[а-я]*\s+масл|масл[а-я]*\s+фильтр|oil filter/i],
  ['vozdushnye-filtry', 'Воздушные фильтры', 'воздушный фильтр', /фильтр[а-я]*\s+воздуш|воздуш[а-я]*\s+фильтр|air filter/i],
  ['salonnye-filtry', 'Салонные фильтры', 'салонный фильтр', /фильтр[а-я]*\s+салон|салон[а-я]*\s+фильтр|cabin/i],
  ['toplivnye-filtry', 'Топливные фильтры', 'топливный фильтр', /фильтр[а-я]*\s+топлив|топлив[а-я]*\s+фильтр|fuel filter/i],
  ['prokladki', 'Прокладки', 'прокладка', /прокладк|gasket/i],
  ['salniki-i-uplotneniya', 'Сальники и уплотнения', 'сальник', /сальник|уплотн|колпачок|кольцо/i],
  ['tormoznye-kolodki', 'Тормозные колодки', 'тормозные колодки', /колодк|колодок|brake pad/i],
  ['tormoznye-diski', 'Тормозные диски', 'тормозной диск', /диск[а-я]*\s+тормоз|тормоз[а-я]*\s+диск|brake disc/i],
  ['svechi-nakalivaniya', 'Свечи накаливания', 'свеча накаливания', /накалив|glow/i],
  ['svechi-zazhiganiya', 'Свечи зажигания', 'свеча зажигания', /свеч|spark/i],
  ['remni-grm', 'Ремни и комплекты ГРМ', 'ремень ГРМ', /грм|зубчат|timing/i],
  ['remni-poliklinovye', 'Поликлиновые ремни', 'поликлиновой ремень', /поликлин|ручейк|ремень|v-ribbed/i],
  ['roliki-i-natyazhiteli', 'Ролики и натяжители', 'ролик', /ролик|натяжит|успокоит/i],
  ['amortizatory', 'Амортизаторы', 'амортизатор', /амортиз|shock/i],
  ['shchetki-stekloochistitelya', 'Щётки стеклоочистителя', 'щётка стеклоочистителя', /щетк|щётк|стеклоочист|wiper/i],
  ['avtolampy', 'Автолампы', 'лампа', /ламп|bulb/i],
  ['podshipniki-i-stupicy', 'Подшипники и ступицы', 'подшипник', /подшипник|ступиц|bearing/i],
  ['rulevye-tyagi', 'Рулевые тяги и наконечники', 'рулевая тяга', /тяг[аи]\s+рул|рулев[а-я]*\s+тяг|наконечник/i],
  ['stabilizatory', 'Стойки и втулки стабилизатора', 'стойка стабилизатора', /стабилиз/i],
  ['sajlentbloki-i-opory', 'Сайлентблоки и опоры', 'сайлентблок', /сайлентблок|опор[аы]|подушк/i],
  ['rychagi-i-sharovye', 'Рычаги и шаровые опоры', 'рычаг', /рычаг|шаров/i],
  ['pompy', 'Помпы (водяные насосы)', 'помпа', /помп|насос[а-я]*\s+водян|водян[а-я]*\s+насос|water pump/i],
  ['termostaty', 'Термостаты', 'термостат', /термостат/i],
  ['datchiki', 'Датчики', 'датчик', /датчик|sensor/i],
  ['gidrokompensatory', 'Гидрокомпенсаторы и толкатели', 'гидрокомпенсатор', /гидрокомпенс|толкател/i],
  ['sceplenie', 'Сцепление', 'комплект сцепления', /сцеплен|clutch/i],
  ['tehnicheskie-zhidkosti', 'Масла и жидкости', 'жидкость', /антифриз|масло\s|жидкост|тосол/i],
];
const CAT = Object.fromEntries(CATS.map(c => [c[0], { slug: c[0], name: c[1], one: c[2] }]));
function catOf(name, analogNames = []) {
  for (const c of CATS) if (c[3].test(name || '')) return c[0];
  const votes = new Map();
  for (const n of analogNames.slice(0, 30)) for (const c of CATS) if (c[3].test(n || '')) { votes.set(c[0], (votes.get(c[0]) || 0) + 1); break; }
  const best = [...votes].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 3 ? best[0] : null;
}

// Card name: in the database a part may have narrow names from shop price lists such as "Rear pads TOYOTA Auris TRW GDB3480".
// We take a name without car makes; if every variant has a make, cut at the first make; if the category by name disagrees
// with the category by analogs, use the generic category name. Nothing suitable - the generic category name.
const CAR_WORDS = ['toyota', 'lexus', 'nissan', 'infiniti', 'honda', 'acura', 'mazda', 'mitsubishi', 'subaru', 'suzuki', 'hyundai', 'kia', 'vw', 'volkswagen', 'audi', 'skoda', 'seat', 'bmw', 'mini', 'mercedes', 'mercedes-benz', 'mb', 'ford', 'opel', 'chevrolet', 'daewoo', 'renault', 'peugeot', 'citroen', 'fiat', 'volvo', 'porsche', 'lada', 'chery', 'geely', 'haval', 'changan', 'exeed', 'ssangyong', 'isuzu', 'dacia', 'chrysler', 'jeep', 'dodge', 'jaguar', 'land rover', 'range rover', 'scania', 'man', 'daf', 'iveco',
  'ваз', 'лада', 'газ', 'уаз', 'камаз', 'тойота', 'ниссан', 'хендай', 'хундай', 'хёндай', 'киа', 'фольксваген', 'ауди', 'шкода', 'бмв', 'мерседес', 'форд', 'опель', 'шевроле', 'рено', 'пежо', 'ситроен', 'фиат', 'вольво', 'мицубиси', 'мазда', 'хонда', 'субару', 'сузуки', 'солярис', 'нива', 'приора', 'гранта', 'веста', 'калина', 'логан', 'ларгус', 'газель', 'соболь', 'патриот', 'фокус', 'поло', 'рио'];
const CAR_RE = new RegExp('(^|[\\s,.(/\\[])(' + CAR_WORDS.map(w => w.replace(/[-\s]/g, '[-\\s]')).join('|') + ')(?=[\\s,.:;)/\\]-]|\\d|$)', 'i');
function partName(names, brand, number, analogNames = []) {
  const esc_re = w => String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const clean = n => { let x = String(n || '').replace(/\([^)]*\)/g, ' ').replace(/[*!\\]+/g, ' ');
    for (const w of [brand, number, ...String(brand || '').split(/[+\-\s/]/), 'FILTER']) if (w && w.length > 1) x = x.replace(new RegExp('(^|\\s)' + esc_re(w) + '(?=\\s|$)', 'gi'), ' ');
    return x.replace(/\s+/g, ' ').trim(); };
  const cut = n => { const m = CAR_RE.exec(n); return (m ? n.slice(0, m.index) : n).replace(/[\s,.;:\/-]+$/, '').replace(/\s+(для|на|к|с|задн\S*\s*$)$/i, '').trim(); };
  // candidates: each spelling as is and cut at the first car make; pick the most generic and readable one
  const cands = [];
  names.forEach((raw, i) => { const n = clean(raw); if (!/[а-яё]{4,}/i.test(n)) return;
    for (const [x, car] of [[n, CAR_RE.test(n)], [cut(n), false]]) if (x && x.length >= 4 && /[а-яё]{4,}/i.test(x)) cands.push({ x: x.slice(0, 70).trim(), car, last: i === names.length - 1 }); });
  const score = c => { const w = c.x.split(' ').length;
    return (c.car ? -10 : 0) + (w >= 2 && w <= 6 ? 3 : w === 1 ? 0 : -1) - (c.x.length > 55 ? 3 : 0) - (/^[^а-яё]*$/.test(c.x.replace(/[^А-ЯЁа-яё]/g, '')) || /[А-ЯЁ]{5}/.test(c.x) ? 1 : 0)
      - (c.x.match(/\b(?=[A-Za-z0-9-]*\d)(?=[A-Za-z0-9-]*[A-Za-z])[A-Za-z0-9-]{3,}\b|\[|\]|\//g) || []).length + (c.last ? 2 : 0) + (catOf(c.x) ? 1 : 0); };
  cands.sort((a, b) => score(b) - score(a));
  let name = cands.length ? cands[0].x : '';
  if (!name) { const c = catOf('', analogNames); name = c ? CAT[c].one : ''; }
  if (/^[А-ЯЁ\s\d.,-]+$/.test(name) && /[А-ЯЁ]{4}/.test(name)) name = name.charAt(0) + name.slice(1).toLowerCase();
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : name;
}

// brand families: one number under different spellings - one card
const FAM = { mann: 'mannhummel', mannfilter: 'mannhummel', mannhummel: 'mannhummel', febibilstein: 'febi', hyundai: 'hyundaikia', kia: 'hyundaikia', mobis: 'hyundaikia',
  hyundaikia: 'hyundaikia', volkswagen: 'vag', vw: 'vag', audi: 'vag', skoda: 'vag', vag: 'vag', kyb: 'kayaba', lemforder: 'lemforder', lemfoerder: 'lemforder', trw: 'trw', lucas: 'trw',
  mercedes: 'mercedesbenz', mercedesbenz: 'mercedesbenz', mb: 'mercedesbenz', victorreinz: 'victorreinz', reinz: 'victorreinz', toyota: 'toyota', lexus: 'toyota', nissan: 'nissan', infiniti: 'nissan',
  gm: 'gm', opel: 'gm', chevrolet: 'gm', psa: 'psa', peugeot: 'psa', citroen: 'psa', greatwall: 'haval', haval: 'haval', ngk: 'ngk', ngkntk: 'ngk' };
const normB = s => String(s || '').toLowerCase().replace(/[^a-z0-9а-я]/g, '');
const famKey = b => { const n = normB(b).replace(/hyundai\(?kia\)?/, 'hyundaikia'); return FAM[n] || n; };
const fix = s => String(s || '').replace(/[^0-9A-Za-zА-Яа-я]/g, '').toUpperCase();
const BRAND_SHOW = { ngk: 'NGK', vag: 'VAG', ina: 'INA', fag: 'FAG', luk: 'LuK', trw: 'TRW', ctr: 'CTR', gsp: 'GSP', swag: 'SWAG', sat: 'SAT', nsp: 'NSP', jtc: 'JTC', abs: 'ABS', bmw: 'BMW', gm: 'GM', psa: 'PSA',
  hyundaikia: 'Hyundai-KIA', mannhummel: 'Mann+Hummel', victorreinz: 'Victor Reinz', patron: 'PATRON', zekkert: 'Zekkert', masuma: 'Masuma', metaco: 'METACO', chery: 'CHERY', geely: 'GEELY', haval: 'HAVAL',
  changan: 'CHANGAN', exeed: 'EXEED', lifan: 'LIFAN', faw: 'FAW', jac: 'JAC', byd: 'BYD', lada: 'LADA', toyota: 'Toyota', nissan: 'Nissan', kayaba: 'Kayaba', febi: 'Febi', sangsinbrake: 'Sangsin', borsehung: 'BORSEHUNG', startvolt: 'STARTVOLT' };
const showBrand = b => BRAND_SHOW[normB(b)] || BRAND_SHOW[famKey(b)] || String(b || '').trim();

// makes and models from the card applicability
const MAKE_ALIAS = { VW: 'VOLKSWAGEN', 'VOLKSWAGEN VW': 'VOLKSWAGEN', MERCEDES: 'MERCEDES-BENZ', 'MERCEDES BENZ': 'MERCEDES-BENZ', 'GREAT WALL': 'GREAT WALL', 'ВАЗ': 'LADA', 'LADA (ВАЗ)': 'LADA', 'ROVER': 'ROVER', 'CITROËN': 'CITROEN', 'ŠKODA': 'SKODA' };
const makeNorm = m => { m = String(m || '').toUpperCase().replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim(); return MAKE_ALIAS[m] || m; };
const TWO = new Set(['GRAND', 'LAND', 'RANGE', 'SANTA', 'NEW', 'MODEL', 'CITY', 'PT', 'TOWN']);
const BODY = /\s(седан|универсал|хэтчбек|хетчбек|кабрио\S*|фургон|купе|пикап|вэн|минивэн|кроссовер|внедорожник|шасси|автобус|грузовик|тягач|платформа|самосвал|Avant|Variant|Estate|Kombi|Sportback|Tourer|Touring|Break|Wagon|Hatchback|Sedan|Coupe|Cabrio\S*|Roadster|Van)\b.*$/i;
function modelFam(make, m) {
  let s = ' ' + String(m || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(BODY, '').trim(); if (!s) return null;
  const w = s.split(' ');
  let fam = w[0];
  if (TWO.has(w[0].toUpperCase()) && w[1]) fam += ' ' + w[1];
  if (/^(I|II|III|IV|V|VI|VII|MK)$/i.test(fam)) return null;
  if (make === 'BMW' && /^\d$/.test(fam)) fam += ' серии';
  return fam.length > 1 || /\d/.test(fam) ? fam : null;
}
const nice = w => /^[A-Z]{4,}$/.test(w) ? w[0] + w.slice(1).toLowerCase() : w;
const showMake = m => ({ 'MERCEDES-BENZ': 'Mercedes-Benz', 'ALFA ROMEO': 'Alfa Romeo', 'LAND ROVER': 'Land Rover', 'GREAT WALL': 'Great Wall', 'ROLLS-ROYCE': 'Rolls-Royce', 'ASTON MARTIN': 'Aston Martin' })[m] || String(m).split(/([ -])/).map(nice).join('');
const showModel = m => String(m).split(/([ -])/).map(nice).join('');
const slug = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-z0-9а-я]+/gi, '-').replace(/^-+|-+$/g, '');
// Latin in the URL: Cyrillic is transliterated
const TR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
const lat = s => slug(String(s || '').toLowerCase().replace(/[а-яё]/g, c => TR[c] ?? (c === 'ё' ? 'e' : '')));

const HUB_CSS = `<style>.sp .sp-chips a{display:inline-block;margin:0 8px 8px 0;padding:7px 13px;border:1px solid #e3e8f2;border-radius:999px;background:#fff;color:#1d2a3d;text-decoration:none;font-size:14px}
.sp .sp-chips a:hover{border-color:#2a78d6}.sp .sp-chips a span{color:#6b7a90;margin-left:4px}.sp .sp-sec{margin-top:6px}.sp .sp-sec h3{font-size:17px;margin:22px 0 10px;color:#0b1b33}
.sp .sp-see{margin-top:26px;border:1px solid #e3e8f2;border-radius:16px;background:#f7f9fc;padding:14px 16px}.sp .sp-see b{display:block;margin-bottom:8px;color:#0b1b33}</style>`;

function register(app, db, page, esc, { CSS, cardHtml, jsonLdTags, out, txtOf }) {
  const hub = (kind, s) => db.prepare(`SELECT * FROM seo_hubs WHERE kind=? AND slug=? AND status='published'`).get(kind, s);
  // an unpublished section does not return 404 but 301-redirects to its parent; a nonexistent one still returns 404
  const gone = (req, res, next, kind, slug) => {
    try {
      if (!db.prepare(`SELECT 1 FROM seo_hubs WHERE kind=? AND slug=?`).get(kind, slug)) return next();
      let to = { make: '/zapchasti/avto', model: '/zapchasti/avto', cat: '/zapchasti/kategoriya', oe: '/zapchasti/analogi' }[kind];
      if (kind === 'model') { const mk = slug.split('/')[0]; if (hub('make', mk)) to = '/zapchasti/avto/' + mk; }
      if (kind === 'oe') { const [b, n] = slug.split('/'); if (db.prepare(`SELECT 1 FROM seo_parts WHERE status='published' AND brand_slug=? AND num_slug=?`).get(b, n)) to = '/zapchasti/' + b + '/' + n; }
      return res.redirect(301, to);
    } catch { return next(); }
  };
  const hubs = kind => db.prepare(`SELECT kind, slug, data, txt FROM seo_hubs WHERE kind=? AND status='published'`).all(kind).map(r => ({ ...r, d: JSON.parse(r.data) }));
  const cards = slugs => { if (!slugs.length) return []; const q = db.prepare(`SELECT * FROM seo_parts WHERE status='published' AND slug=?`); return slugs.map(s => q.get(s)).filter(Boolean); };
  const texts = t => [t.intro, t.body].filter(Boolean).map(p => `<p>${esc(p)}</p>`).join('');
  const faqHtml = t => (t.faq || []).length ? `<h2>Частые вопросы</h2><div class=sp-faq>${t.faq.map(f => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('')}</div>` : '';
  const hubOk = s => !!s && (String(s).includes('/') ? hub('model', s) : hub('make', s));
  const crumbsHtml = list => `<div class=sp-crumbs>${list.map(([n, u], i) => i < list.length - 1 ? `<a href=${u}>${esc(n)}</a>` : esc(n)).join(' / ')}</div>`;
  const ld = (list, t, extra) => {
    const out = [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: list.map(([n, u], i) => ({ '@type': 'ListItem', position: i + 1, name: n, item: 'https://alparta.ru' + u })) }];
    if ((t.faq || []).length) out.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: t.faq.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) });
    if (extra) out.push(extra);
    return jsonLdTags(out);
  };
  const itemList = rows => ({ '@context': 'https://schema.org', '@type': 'ItemList', itemListElement: rows.slice(0, 50).map((r, i) => ({ '@type': 'ListItem', position: i + 1, url: `https://alparta.ru/zapchasti/${r.brand_slug}/${r.num_slug}` })) });
  const send = (req, res, title, desc, p, html, list, t, extra) => out(req, res, page(title, CSS + HUB_CSS + `<div class=sp>${html}</div>`, req.user, { path: p, desc }).replace('</head>', ld(list, t, extra) + '</head>'));
  const byCat = rows => { const g = new Map(); for (const r of rows) { const c = JSON.parse(r.data).cat || 'drugoe'; if (!g.has(c)) g.set(c, []); g.get(c).push(r); } return [...g].sort((a, b) => b[1].length - a[1].length); };
  const catName = c => (CAT[c] || { name: 'Другие детали' }).name;

  app.get('/zapchasti/avto', (req, res) => {
    const mk = hubs('make').sort((a, b) => b.d.count - a.d.count);
    const list = [['Запчасти', '/zapchasti'], ['Марки автомобилей', '/zapchasti/avto']];
    send(req, res, 'Запчасти по маркам автомобилей', 'Каталог автозапчастей ALPARTA по маркам и моделям автомобилей: фильтры, тормоза, свечи, ремни и другие детали с аналогами и применяемостью.', '/zapchasti/avto',
      crumbsHtml(list) + `<h1>Запчасти по маркам автомобилей</h1><p class=muted style=font-size:17px>Выберите марку, затем модель: покажем детали из каталога, которые на неё ставятся по данным применяемости.</p>
      <div class=sp-chips style=margin-top:16px>${mk.map(h => `<a href=/zapchasti/avto/${h.slug}>${esc(h.d.name)}<span>${h.d.count}</span></a>`).join('')}</div>`, list, {});
  });
  app.get('/zapchasti/avto/:make', (req, res, next) => {
    const h = hub('make', req.params.make); if (!h) return gone(req, res, next, 'make', req.params.make);
    const d = JSON.parse(h.data), t = txtOf(h);
    const models = db.prepare(`SELECT slug, data FROM seo_hubs WHERE kind='model' AND status='published' AND slug LIKE ?`).all(req.params.make + '/%').map(r => ({ slug: r.slug, d: JSON.parse(r.data) })).sort((a, b) => b.d.count - a.d.count);
    const rows = cards(d.cards.slice(0, 60));
    const list = [['Запчасти', '/zapchasti'], ['Марки', '/zapchasti/avto'], [d.name, '/zapchasti/avto/' + h.slug]];
    send(req, res, `Запчасти на ${d.name}: аналоги и подбор по модели`, t.meta || `Запчасти на ${d.name}`, '/zapchasti/avto/' + h.slug,
      crumbsHtml(list) + `<h1>Запчасти на ${esc(d.name)}</h1><div class=sp-txt>${texts(t)}</div>
      ${models.length ? `<h2>Модели ${esc(d.name)}</h2><div class=sp-chips>${models.map(m => `<a href=/zapchasti/avto/${m.slug}>${esc(m.d.model)}<span>${m.d.count}</span></a>`).join('')}</div>` : ''}
      <h2>Детали для ${esc(d.name)}</h2>${byCat(rows).map(([c, rs]) => `<div class=sp-sec><h3>${CAT[c] && hub('cat', c) ? `<a href=/zapchasti/kategoriya/${c}>${esc(catName(c))}</a>` : esc(catName(c))}</h3><div class=sp-grid>${rs.map(r => cardHtml(r, esc)).join('')}</div></div>`).join('')}
      ${faqHtml(t)}`, list, t, itemList(rows));
  });
  app.get('/zapchasti/avto/:make/:model', (req, res, next) => {
    const h = hub('model', req.params.make + '/' + req.params.model); if (!h) return gone(req, res, next, 'model', req.params.make + '/' + req.params.model);
    const d = JSON.parse(h.data), t = txtOf(h);
    const rows = cards(d.cards.slice(0, 150));
    const list = [['Запчасти', '/zapchasti'], ['Марки', '/zapchasti/avto'], ...(hub('make', req.params.make) ? [[d.makeName, '/zapchasti/avto/' + req.params.make]] : []), [d.model, '/zapchasti/avto/' + h.slug]];
    const full = d.makeName + ' ' + d.model;
    send(req, res, `Запчасти на ${full}: фильтры, тормоза, свечи с аналогами`, t.meta || `Запчасти на ${full}`, '/zapchasti/avto/' + h.slug,
      crumbsHtml(list) + `<h1>Запчасти на ${esc(full)}</h1><div class=sp-txt>${texts(t)}</div>
      ${byCat(rows).map(([c, rs]) => `<div class=sp-sec><h3>${esc(catName(c))} для ${esc(full)}</h3><div class=sp-grid>${rs.map(r => cardHtml(r, esc)).join('')}</div></div>`).join('')}
      <p class=muted style="margin-top:14px;font-size:14px">Применимость взята из каталогов производителей; перед покупкой сверьте деталь по VIN — она зависит от двигателя и года выпуска.</p>
      ${faqHtml(t)}`, list, t, itemList(rows));
  });
  app.get('/zapchasti/kategoriya', (req, res) => {
    const cs = hubs('cat').sort((a, b) => b.d.count - a.d.count);
    const list = [['Запчасти', '/zapchasti'], ['Категории', '/zapchasti/kategoriya']];
    send(req, res, 'Категории автозапчастей', 'Категории каталога ALPARTA: фильтры, тормозные колодки и диски, свечи, ремни ГРМ, амортизаторы и другие детали с аналогами.', '/zapchasti/kategoriya',
      crumbsHtml(list) + `<h1>Категории автозапчастей</h1><p class=muted style=font-size:17px>Детали каталога по типам: в каждой категории — номера, аналоги, применяемость и фото.</p>
      <div class=sp-chips style=margin-top:16px>${cs.map(h => `<a href=/zapchasti/kategoriya/${h.slug}>${esc(h.d.name)}<span>${h.d.count}</span></a>`).join('')}</div>`, list, {});
  });
  app.get('/zapchasti/kategoriya/:cat', (req, res, next) => {
    const h = hub('cat', req.params.cat); if (!h) return gone(req, res, next, 'cat', req.params.cat);
    const d = JSON.parse(h.data), t = txtOf(h);
    const rows = cards(d.cards.slice(0, 200));
    const list = [['Запчасти', '/zapchasti'], ['Категории', '/zapchasti/kategoriya'], [d.name, '/zapchasti/kategoriya/' + h.slug]];
    send(req, res, `${d.name}: каталог с аналогами и применяемостью`, t.meta || d.name, '/zapchasti/kategoriya/' + h.slug,
      crumbsHtml(list) + `<h1>${esc(d.name)}</h1><div class=sp-txt>${texts(t)}</div>
      ${(d.makes || []).filter(m => hubOk(m.slug)).length ? `<h2>${esc(d.name)} по маркам авто</h2><div class=sp-chips>${d.makes.filter(m => hubOk(m.slug)).map(m => `<a href=/zapchasti/avto/${m.slug}>${esc(m.name)}<span>${m.n}</span></a>`).join('')}</div>` : ''}
      <h2>${esc(d.name)} в каталоге</h2><div class=sp-grid>${rows.map(r => cardHtml(r, esc)).join('')}</div>${faqHtml(t)}`, list, t, itemList(rows));
  });
  app.get('/zapchasti/analogi/:brand/:num', (req, res, next) => {
    const h = hub('oe', req.params.brand + '/' + req.params.num); if (!h) return gone(req, res, next, 'oe', req.params.brand + '/' + req.params.num);
    const d = JSON.parse(h.data), t = txtOf(h);
    const rows = cards(d.cards);
    const list = [['Запчасти', '/zapchasti'], ['Аналоги оригинальных номеров', '/zapchasti/analogi'], [`${d.brand} ${d.number}`, '/zapchasti/analogi/' + h.slug]];
    send(req, res, `Аналоги ${d.brand} ${d.number}${d.name ? ' — ' + d.name : ''}: чем заменить`, t.meta || `Аналоги ${d.brand} ${d.number}`, '/zapchasti/analogi/' + h.slug,
      crumbsHtml(list) + `<h1>Аналоги ${esc(d.brand)} ${esc(d.number)}${d.name ? ` <span class=muted style=font-weight:600>${esc(d.name)}</span>` : ''}</h1><div class=sp-txt>${texts(t)}</div>
      ${rows.length ? `<h2>Замены из каталога ALPARTA</h2><div class=sp-grid>${rows.map(r => cardHtml(r, esc)).join('')}</div>` : ''}
      ${(d.analogs || []).length ? `<h2>Все аналоги ${esc(d.number)}</h2><div class=sp-tw><table><tr><th>Бренд</th><th>Номер</th><th>Название</th><th style=text-align:right>Цена от</th></tr>
      ${d.analogs.map(a => `<tr><td>${esc(a.brand)}</td><td class=sp-n>${a.link ? `<a href="${a.link}">${esc(a.number)}</a>` : esc(a.number)}</td><td>${esc(a.name || '')}</td><td class=sp-p>${a.min_price ? Math.round(a.min_price).toLocaleString('ru-RU') + ' ₽' : '—'}</td></tr>`).join('')}</table></div>
      <p class=muted style="font-size:13.5px;margin-top:8px">Цены — минимальные на рынке по данным ALPARTA Data на ${esc(d.priceDate || '')}, без доставки. Перед заменой сверьте деталь по VIN.</p>` : ''}
      ${(d.makes || []).length ? `<h2>На какие машины ставится ${esc(d.number)}</h2><div class=sp-chips>${d.makes.map(m => m.slug && hubOk(m.slug) ? `<a href=/zapchasti/avto/${m.slug}>${esc(m.name)}</a>` : `<span class=muted>${esc(m.name)}</span>`).join(' ')}</div>` : ''}
      ${faqHtml(t)}`, list, t, itemList(rows));
  });
  app.get('/zapchasti/analogi', (req, res) => {
    const oe = hubs('oe').sort((a, b) => (b.d.cards || []).length - (a.d.cards || []).length);
    const list = [['Запчасти', '/zapchasti'], ['Аналоги оригинальных номеров', '/zapchasti/analogi']];
    send(req, res, 'Аналоги оригинальных запчастей по номеру', 'Чем заменить оригинальную деталь: аналоги оригинальных номеров Hyundai-KIA, VAG, Toyota, Renault и других марок из базы кроссов ALPARTA.', '/zapchasti/analogi',
      crumbsHtml(list) + `<h1>Аналоги оригинальных номеров</h1><p class=muted style=font-size:17px>Оригинальные номера автопроизводителей и их замены от производителей запчастей — по базе кроссов ALPARTA Data.</p>
      <div class=sp-chips style=margin-top:16px>${oe.map(h => `<a href=/zapchasti/analogi/${h.slug}>${esc(h.d.brand)} ${esc(h.d.number)}</a>`).join('')}</div>`, list, {});
  });
}

// sections for the sitemap
function sitemapRows(db) {
  const rows = db.prepare(`SELECT kind, slug, coalesce(updated_at, published_at) lm FROM seo_hubs WHERE status='published'`).all();
  const pre = { make: '/zapchasti/avto/', model: '/zapchasti/avto/', cat: '/zapchasti/kategoriya/', oe: '/zapchasti/analogi/' };
  const out = [['/zapchasti/avto'], ['/zapchasti/kategoriya'], ['/zapchasti/analogi']];
  for (const r of rows) if (pre[r.kind] && /^[^\/\s]+(\/[^\/\s]+)?$/.test(r.slug)) out.push([pre[r.kind] + encodeURI(r.slug), r.lm]);
  return out;
}
const hubUrl = (kind, s) => ({ make: '/zapchasti/avto/', model: '/zapchasti/avto/', cat: '/zapchasti/kategoriya/', oe: '/zapchasti/analogi/', brand: '/zapchasti/' })[kind] + s;

function initHubs(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS seo_hubs (kind TEXT, slug TEXT, data TEXT, txt TEXT, status TEXT DEFAULT 'draft', sig TEXT,
    created_at TEXT DEFAULT (datetime('now')), published_at TEXT, updated_at TEXT, PRIMARY KEY (kind, slug))`);
  for (const t of ['seo_hubs', 'seo_parts']) { try { db.exec(`ALTER TABLE ${t} ADD COLUMN txt_en TEXT`); } catch {} }   // English texts (seo_en.js)
  db.exec(`CREATE TABLE IF NOT EXISTS seo_skip (key TEXT PRIMARY KEY, reason TEXT, at TEXT DEFAULT (datetime('now')))`);
}

const CAR_MAKERS = /^(toyota|lexus|nissan|infiniti|honda|acura|mazda|mitsubishi|subaru|suzuki|hyundai|kia|hyundai-kia|hyundai\/kia|mobis|vag|volkswagen|vw|audi|skoda|seat|bmw|mini|mercedes|mercedes-benz|ford|gm|opel|chevrolet|renault|peugeot|citroen|psa|fiat|volvo|land rover|jaguar|porsche|lada|vaz|gaz|uaz|kamaz|chery|geely|haval|great wall|changan|exeed|omoda|jetour|tank|jac|faw|byd|lifan|dongfeng|baic|gac|daewoo|ssangyong|isuzu|dacia|chrysler|jeep|dodge)$/i;
module.exports = { partName, CAR_RE, CAR_MAKERS, HUB_CSS, CATS, CAT, catOf, famKey, fix, normB, showBrand, makeNorm, modelFam, showMake, showModel, slug, lat, register, sitemapRows, hubUrl, initHubs };
