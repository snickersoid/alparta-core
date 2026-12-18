const __dsFetch = (u, i) => fetch(u, i);   // plain fetch; plug an LLM fallback wrapper here if needed
// Build SEO part cards: data from the parts data API + unique LLM text -> table seo_parts (alparta.db).
// Run: node seo_build.js <candidates.csv: brand,number[,score]> [how many=100] [max per brand=12] [mode=1]
//   mode 1 - publish immediately, 0 - draft, pending - wait for the photo check (daily pipeline seo_daily.sh)
//   node seo_build.js --uniq - rewrite texts of published cards whose shingle overlap with another page is above the threshold
// Photos are optional (photos with site watermarks are not published - then the card has no photos);
// one card per brand family (MANN / MANN-FILTER / Mann+Hummel); original numbers (incl. Chery, Geely, Haval)
// pass without applicability if there are at least 8 analogs; the text is checked with shingles and rewritten on overlap.
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { init, slugBrand, slugNum, API, TOKEN, indexNow } = require('./seo');
const H = require('./seo_hubs');
const U = require('./seo_uniq');

const db = new Database(path.join(__dirname, 'data', 'alparta.db'), { timeout: 30000 });
init(db); H.initHubs(db);
const env = Object.fromEntries((() => { try { return fs.readFileSync(process.env.PARTS_ENV_FILE || path.join(__dirname, 'parts.env'), 'utf8'); } catch { return ''; } })().split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
const DS_KEY = process.env.DEEPSEEK_API_KEY || env.DEEPSEEK_API_KEY;
const { fix, normB, famKey, CAR_MAKERS } = H;
const log = (...a) => console.log('[seo]', new Date().toISOString().slice(11, 19), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function api(p) {
  const r = await fetch(`${API}${p}${p.includes('?') ? '&' : '?'}token=${encodeURIComponent(TOKEN)}`, { signal: AbortSignal.timeout(90000) });
  const j = await r.json(); if (!j.ok) throw new Error(p.split('?')[0] + ': ' + (j.error || r.status)); return j;
}

// different openings so that cards do not start the same way
const ANGLES = ['начни с того, какую задачу деталь решает в машине', 'начни с назначения детали и узла, где она стоит', 'начни с характеристик из фактов',
  'начни с того, на какие машины деталь ставится чаще всего', 'начни с того, почему у этой детали много аналогов', 'начни с того, по каким признакам её узнают при замене'];

async function deepseek(prompt, temp = 0.8) {
  const r = await __dsFetch('https://api.deepseek.com/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + DS_KEY },
    body: JSON.stringify({ model: 'deepseek-chat', temperature: temp, max_tokens: 1500, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt }] }), signal: AbortSignal.timeout(120000) });
  const j = await r.json();
  if (!j.choices) throw new Error('DeepSeek: ' + JSON.stringify(j).slice(0, 150));
  return JSON.parse(j.choices[0].message.content);
}

function cardPrompt(facts, avoid) {
  return `Ты пишешь текст для карточки автозапчасти в каталоге ALPARTA (Россия). Пиши по-русски, просто и по делу, для владельца машины и продавца запчастей.
Используй ТОЛЬКО факты ниже и общеизвестные сведения о таком типе деталей. Не выдумывай цены, гарантии, сроки службы в цифрах, страну производства, если её нет в фактах. Без рекламных штампов («лучший», «высочайшее качество»), без слов «наш магазин».
Текст должен быть своим для этой детали: называй конкретные модели машин, характеристики и бренды аналогов из фактов, не пиши общих фраз, подходящих к любой детали. ${ANGLES[Math.floor(Math.random() * ANGLES.length)]}.
${avoid ? `Не повторяй формулировки из этого чужого текста, пиши иначе: «${avoid.slice(0, 700)}»\n` : ''}Факты (JSON): ${JSON.stringify(facts)}
Верни строго JSON без пояснений:
{"intro": "2–3 предложения: что это за деталь, для чего, бренд и номер, основные характеристики из фактов",
 "usage": "2–3 предложения: на какие машины ставится (назови 3–5 марок и моделей из фактов, если они есть), что учесть при подборе",
 "tips": "2–3 предложения: как выбрать аналог и проверить совместимость, когда менять такую деталь (в общем виде)",
 "faq": [{"q": "вопрос покупателя", "a": "ответ 1–2 предложения"} — ровно 3 штуки, вопросы сформулируй под эту деталь: про аналоги, про подбор по VIN/машине, про замену],
 "meta": "описание для поисковика до 160 символов: бренд, номер, название, число аналогов и что есть применяемость"}`;
}

// text + uniqueness check (up to 3 attempts); ix - shingle index, key - key of this page
async function uniqueText(makePrompt, ix, key, check) {
  let avoid = '', best = null;
  for (let i = 0; i < 3; i++) {
    const t = await deepseek(makePrompt(avoid), 0.8 + i * 0.15);
    if (check) check(t);
    t.meta = String(t.meta || '').slice(0, 170);
    const w = ix.worst(U.txtOf(t), key);
    if (!best || w.share < best.w.share) best = { t, w };
    if (w.share <= U.LIMIT) break;
    avoid = w.key ? textOfKey(w.key) : '';
  }
  return best;
}
function textOfKey(k) {
  const [kind, ...rest] = k.split(':');
  const r = kind === 'p' ? db.prepare('SELECT txt FROM seo_parts WHERE slug=?').get(rest.join(':')) : db.prepare('SELECT txt FROM seo_hubs WHERE kind=? AND slug=?').get(rest[0], rest.slice(1).join(':'));
  return r ? U.txtOf(r.txt) : '';
}

function cleanModel(make, model) {
  let m = String(model || '').trim();
  const mk = String(make || '').trim();
  if (mk && m.toUpperCase().startsWith(mk.toUpperCase() + ' ')) m = m.slice(mk.length + 1);
  return m.replace(/^ROMEO\s+/i, '');
}

const existing = new Set(db.prepare(`SELECT brand, number FROM seo_parts`).all().map(r => famKey(r.brand) + ':' + fix(r.number)));
const skipped = new Set(db.prepare(`SELECT key FROM seo_skip WHERE at > datetime('now','-30 days')`).all().map(r => r.key));
const skip = (key, reason) => { db.prepare(`INSERT INTO seo_skip (key, reason, at) VALUES (?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET reason=excluded.reason, at=excluded.at`).run(key, reason); return { skip: reason }; };

async function buildOne(brand, number, ix, MODE) {
  const ckey = famKey(brand) + ':' + fix(number);
  const lk = await api(`/parts/lookup?q=${encodeURIComponent(number)}&brand=${encodeURIComponent(brand)}`);
  const same = (lk.items || []).filter(x => fix(x.number) === fix(number));
  const fam = same.filter(x => famKey(x.brand) === famKey(brand));
  const pool = fam.length ? fam : same.length === 1 ? same : [];
  if (!pool.length) return skip(ckey, 'нет карточки');
  // among brand spellings pick the one with more photos and a Russian name
  pool.sort((a, b) => (/[а-я]{4}/i.test(b.name || '') - /[а-я]{4}/i.test(a.name || '')) || ((b.images || []).length - (a.images || []).length));
  const it = pool[0];
  const key = famKey(it.brand) + ':' + fix(it.number);
  if (existing.has(key)) return { skip: 'уже есть' };
  const images = [...new Set(pool.flatMap(x => (x.images || []).filter(i => i.sha).sort((a, b) => (b.main === true) - (a.main === true)).map(i => i.sha)))];
  const an = await api(`/parts/analogs?q=${encodeURIComponent(it.number)}&brand=${encodeURIComponent(it.brand)}`);
  const ap = await api(`/parts/applicability?q=${encodeURIComponent(it.number)}&brand=${encodeURIComponent(it.brand)}`);
  const seen = new Set(), analogs = [];
  for (const a of an.rows || []) {
    const k = famKey(a.brand) + ':' + fix(a.number); if (seen.has(k) || famKey(a.brand) === famKey(it.brand)) continue; seen.add(k);
    analogs.push({ brand: a.brand, number: a.number, name: String(a.name || '').replace(/\s+/g, ' ').slice(0, 90), min_price: Number(a.min_price) || null, offers: Number(a.offers) || 0 });
  }
  // analogs that are actually sold come first
  analogs.sort((a, b) => (b.offers > 0) - (a.offers > 0) || b.offers - a.offers);
  const oeTotal = analogs.filter(a => CAR_MAKERS.test(a.brand)).length;
  const byMake = new Map();
  for (const r of ap.rows || []) {
    const mk = String(r.make || '').trim().toUpperCase(); if (!mk) continue;
    const m = cleanModel(r.make, r.model) + (r.years ? ` (${String(r.years).replace(/\s+/g, ' ').trim()})` : '');
    if (!byMake.has(mk)) byMake.set(mk, new Set()); byMake.get(mk).add(m);
  }
  const makes = [...byMake.entries()].map(([make, s]) => ({ make, models: [...s] })).sort((a, b) => b.models.length - a.models.length);
  const isOE = CAR_MAKERS.test(it.brand);
  const applN = (ap.rows || []).length;
  if (analogs.length < 5) return skip(ckey, 'мало аналогов ' + analogs.length);
  if (applN < 3 && !(isOE && analogs.length >= 8)) return skip(ckey, 'мало применяемости ' + applN);
  const esc_re = w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const cleanName = n => { let x = String(n || '').replace(/\([^)]*\)/g, ' ');
    for (const w of [it.brand, it.number, ...String(it.brand).split(/[+\-\s]/), 'FILTER']) if (w && w.length > 1) x = x.replace(new RegExp('(^|\\s)' + esc_re(w) + '(?=\\s|$)', 'gi'), ' ');
    return x.replace(/[*!\\]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80); };
  // name without car makes and without a foreign category (see partName in seo_hubs.js)
  const name = H.partName([...pool.map(x => x.name), ...same.map(x => x.name)], it.brand, it.number, analogs.map(a => a.name)) || cleanName(it.name);
  if (!name) return skip(ckey, 'нет названия');
  const showB = H.showBrand(it.brand);
  const cat = H.catOf(name, analogs.map(a => a.name));
  const data = { brand: showB, number: it.number, name, cat, country: it.country || null, attributes: it.attributes || {}, images: [], imgCand: images.slice(0, 5),
    analogs: analogs.slice(0, 40), analogsTotal: analogs.length, oeTotal, makes: makes.slice(0, 30), applTotal: applN,
    minPrice: it.min_price ? Number(it.min_price) : null, priceDate: new Date().toLocaleDateString('ru-RU') };
  const facts = { brand: showB, number: it.number, name, type: cat ? H.CAT[cat].one : undefined, country: it.country, attributes: Object.fromEntries(Object.entries(it.attributes || {}).slice(0, 10)),
    original: isOE || undefined, analogs_count: analogs.length, top_analogs: analogs.slice(0, 6).map(a => a.brand + ' ' + a.number), cars: makes.slice(0, 6).map(m => m.make + ': ' + m.models.slice(0, 3).join('; ')), applicability_rows: applN };
  const bs = slugBrand(showB), ns = slugNum(it.number), slug = bs + '/' + ns;
  if (db.prepare('SELECT 1 FROM seo_parts WHERE slug=?').get(slug)) return { skip: 'уже есть' };
  const res = await uniqueText(av => cardPrompt(facts, av), ix, 'p:' + slug, t => { if (!t.intro || !Array.isArray(t.faq)) throw new Error('пустой текст'); });
  const txt = res.t;
  let status = MODE === '1' ? 'published' : MODE === 'pending' ? 'pending' : 'draft';
  if (res.w.share > U.LIMIT) { status = 'draft'; data.uniqWait = Math.round(res.w.share * 100); }
  if (MODE === '1') data.images = images.slice(0, 6);
  db.prepare(`INSERT INTO seo_parts (slug, brand, number, brand_slug, num_slug, name, data, txt, status, published_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(slug, showB, it.number, bs, ns, name, JSON.stringify(data), JSON.stringify(txt), status, status === 'published' ? new Date().toISOString() : null);
  existing.add(key);
  if (status !== 'draft') ix.add('p:' + slug, U.txtOf(txt));
  return { ok: slug, status, uniq: Math.round(res.w.share * 100), analogs: analogs.length, appl: applN, imgs: images.length, cat };
}

// links from analog tables to already published cards (cross-linking)
function relink() {
  const pages = new Map(db.prepare(`SELECT brand, number, brand_slug, num_slug FROM seo_parts WHERE status='published'`).all().map(r => [famKey(r.brand) + ':' + fix(r.number), '/zapchasti/' + r.brand_slug + '/' + r.num_slug]));
  let n = 0;
  for (const r of db.prepare(`SELECT slug, data FROM seo_parts`).all()) {
    const d = JSON.parse(r.data); let ch = false;
    for (const a of d.analogs || []) { const l = pages.get(famKey(a.brand) + ':' + fix(a.number)); if (l && a.link !== l) { a.link = l; ch = true; n++; } }
    if (ch) db.prepare(`UPDATE seo_parts SET data=? WHERE slug=?`).run(JSON.stringify(d), r.slug);
  }
  return n;
}

// rewrite non-unique texts of published cards
async function uniqFix(limit = 200) {
  const ix = U.loadIndex(db); let n = 0;
  const rows = db.prepare(`SELECT * FROM seo_parts WHERE status IN ('published','pending')`).all()
    .map(r => ({ r, w: ix.worst(U.txtOf(r.txt), 'p:' + r.slug) })).filter(x => x.w.share > U.LIMIT).sort((a, b) => b.w.share - a.w.share).slice(0, limit);
  for (const { r, w } of rows) {
    const d = JSON.parse(r.data);
    const facts = { brand: d.brand, number: d.number, name: d.name, type: d.cat && H.CAT[d.cat] ? H.CAT[d.cat].one : undefined, attributes: Object.fromEntries(Object.entries(d.attributes || {}).slice(0, 10)),
      analogs_count: d.analogsTotal, top_analogs: (d.analogs || []).slice(0, 6).map(a => a.brand + ' ' + a.number), cars: (d.makes || []).slice(0, 6).map(m => m.make + ': ' + m.models.slice(0, 3).join('; ')), applicability_rows: d.applTotal };
    try {
      const first = textOfKey(w.key);
      const res = await uniqueText(av => cardPrompt(facts, av || first), ix, 'p:' + r.slug, t => { if (!t.intro || !Array.isArray(t.faq)) throw new Error('пустой текст'); });
      if (res.w.share < w.share) { db.prepare('UPDATE seo_parts SET txt=?, txt_en=NULL WHERE slug=?').run(JSON.stringify(res.t), r.slug); ix.add('p:' + r.slug, U.txtOf(res.t)); n++; }
      log('уник', r.slug, Math.round(w.share * 100) + '% →', Math.round(res.w.share * 100) + '%');
    } catch (e) { log('уник ошибка', r.slug, e.message.slice(0, 120)); }
  }
  return n;
}

module.exports = { relink, uniqFix, deepseek, uniqueText, textOfKey, api };

if (require.main === module) (async () => {
  const [csv, N = '100', PER = '12', MODE = '1'] = process.argv.slice(2);
  if (csv === '--uniq') { log('переписано текстов:', await uniqFix(Number(N) || 200)); return; }
  const ix = U.loadIndex(db);
  const rows = fs.readFileSync(csv, 'utf8').split('\n').map(l => l.split(',')).filter(x => x[0] && x[1]);
  const per = new Map(); let made = 0, tried = 0; const fresh = [];
  const perB = new Map(db.prepare(`SELECT brand, count(*) n FROM seo_parts WHERE created_at > datetime('now','-20 hours') GROUP BY 1`).all().map(r => [famKey(r.brand), r.n]));
  for (const [brand, number] of rows) {
    if (made >= Number(N) || tried >= Number(N) * 8) break;
    const fk = famKey(brand);
    if ((per.get(fk) || 0) + (perB.get(fk) || 0) >= Number(PER)) continue;
    const ck = fk + ':' + fix(number);
    if (existing.has(ck) || skipped.has(ck)) continue;
    tried++;
    try {
      const r = await buildOne(brand, number, ix, MODE);
      if (r.ok) { made++; if (r.status !== 'draft') fresh.push('/zapchasti/' + r.ok); per.set(fk, (per.get(fk) || 0) + 1); log('✓', made, r.ok, JSON.stringify(r)); }
      else log('–', brand, number, r.skip);
    } catch (e) { log('ошибка', brand, number, e.message.slice(0, 150)); await sleep(3000); }
    await sleep(400);   // be gentle to the data service
  }
  log('готово: сделано', made, 'из попыток', tried, '| перелинковка:', relink());
  if (MODE === '1' && fresh.length) log('IndexNow:', JSON.stringify(await indexNow([...fresh, '/zapchasti', '/data'])));
  fs.writeFileSync(path.join(__dirname, 'data', 'seo_build_last.json'), JSON.stringify({ at: new Date().toISOString(), made, tried, fresh }));
})();
