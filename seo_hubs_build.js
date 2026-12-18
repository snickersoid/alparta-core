// Composition and texts of catalog sections: car makes and models (by card applicability), categories,
// part brands, "analogs of <original number>". Section text is written by an LLM from its real composition, with a shingle check.
// A section is published only when it has its own text and enough cards. Cards get links to their sections.
// Run: node seo_hubs_build.js [new texts per run=250] [new analog pages=40]
// Output: data/seo_hubs_last.json { fresh: [new URLs], changed: [URLs with changed composition] }
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const H = require('./seo_hubs');
const U = require('./seo_uniq');
const { slugBrand, slugNum } = require('./seo');
const { deepseek, uniqueText, api } = require('./seo_build');

const db = new Database(path.join(__dirname, 'data', 'alparta.db'), { timeout: 30000 });
H.initHubs(db);
const [TXT_MAX = '250', OE_MAX = '40'] = process.argv.slice(2);
const MIN = { cat: 3, make: 5, model: 3, brand: 3 };
const log = (...a) => console.log('[hubs]', new Date().toISOString().slice(11, 19), ...a);
const now = () => new Date().toISOString();
const sig = a => crypto.createHash('md5').update(a.join('|')).digest('hex').slice(0, 12);

function hubPrompt(kind, facts, avoid) {
  const what = { make: 'раздела каталога «запчасти для марки автомобиля»', model: 'раздела каталога «запчасти для модели автомобиля»', cat: 'раздела каталога «категория запчастей»',
    brand: 'раздела каталога «запчасти бренда-производителя»', oe: 'страницы «аналоги оригинального номера детали»' }[kind];
  return `Ты пишешь вступительный текст для ${what} на сайте ALPARTA (Россия, каталог автозапчастей с аналогами, применяемостью и ценами магазинов-партнёров).
Пиши по-русски, просто и по делу. Используй ТОЛЬКО факты ниже и общеизвестные сведения. Не выдумывай цены, гарантии, сроки службы в цифрах. Без рекламных штампов и без слов «наш магазин».
Текст должен быть своим именно для этого раздела: опирайся на конкретные цифры, модели, бренды и детали из фактов, не пиши фраз, подходящих к любому разделу.
${avoid ? `Не повторяй формулировки из этого чужого текста, пиши иначе: «${avoid.slice(0, 700)}»\n` : ''}Факты (JSON): ${JSON.stringify(facts)}
Верни строго JSON без пояснений:
{"intro": "3–4 предложения: что собрано в разделе и для кого, с цифрами и названиями из фактов",
 "body": "2–3 предложения: на что смотреть при подборе именно в этом разделе (поколения, двигатели, характеристики, оригинал или аналог)",
 "faq": [{"q": "вопрос покупателя", "a": "ответ 1–2 предложения"} — ровно 3 штуки, под этот раздел],
 "meta": "описание для поисковика до 160 символов"}`;
}

(async () => {
  const cards = db.prepare(`SELECT slug, brand, number, brand_slug, num_slug, name, data FROM seo_parts WHERE status='published'`).all().map(r => ({ ...r, d: JSON.parse(r.data) }));
  const bySlug = new Map(cards.map(c => [c.slug, c]));
  const want = new Map();   // kind:slug -> {kind, slug, data}
  const put = (kind, s, base) => { const k = kind + ':' + s; if (!want.has(k)) want.set(k, { kind, slug: s, data: { ...base, cards: new Set() } }); return want.get(k).data; };
  const oe = new Map();
  for (const c of cards) {
    const d = c.d;
    if (!d.cat) { d.cat = H.catOf(d.name, (d.analogs || []).map(a => a.name)); c.dirty = true; }
    if (d.cat) put('cat', d.cat, { name: H.CAT[d.cat].name }).cards.add(c.slug);
    put('brand', c.brand_slug, { name: d.brand }).cards.add(c.slug);
    for (const m of d.makes || []) {
      const mk = H.makeNorm(m.make); if (!mk || mk.length < 2) continue;
      const ms = H.lat(mk);
      put('make', ms, { name: H.showMake(mk) }).cards.add(c.slug);
      for (const raw of m.models) { const f = H.modelFam(mk, raw); if (!f) continue;
        const md = put('model', ms + '/' + H.lat(f), { makeName: H.showMake(mk), model: H.showModel(f), gens: new Set() }); md.cards.add(c.slug); if (md.gens.size < 12) md.gens.add(raw); }
    }
    for (const a of d.analogs || []) if (H.CAR_MAKERS.test(a.brand)) { const k = H.famKey(a.brand) + ':' + H.fix(a.number); if (!oe.has(k)) oe.set(k, { brand: H.showBrand(a.brand), number: a.number, name: a.name, cards: new Set() }); oe.get(k).cards.add(c.slug); }
  }
  // analog pages: original numbers that occur in several cards; the part itself has no card
  const cardKeys = new Set(cards.map(c => H.famKey(c.brand) + ':' + H.fix(c.number)));
  const oeHave = new Map(db.prepare(`SELECT slug, data FROM seo_hubs WHERE kind='oe'`).all().map(r => [r.slug, JSON.parse(r.data)]));
  const oeSkip = new Set(db.prepare(`SELECT key FROM seo_skip WHERE key LIKE 'oe:%' AND at > datetime('now','-30 days')`).all().map(r => r.key.slice(3)));
  let oeNew = 0;
  for (const [k, o] of [...oe].filter(([k]) => !cardKeys.has(k)).sort((a, b) => b[1].cards.size - a[1].cards.size)) {
    const s = slugBrand(o.brand) + '/' + slugNum(o.number);
    const old = oeHave.get(s);
    if (old) { const d = put('oe', s, old); for (const x of o.cards) d.cards.add(x); continue; }
    if (o.cards.size < 2 || oeNew >= Number(OE_MAX) || oeSkip.has(s)) continue;
    try {
      const an = await api(`/parts/analogs?q=${encodeURIComponent(o.number)}&brand=${encodeURIComponent(o.brand)}`);
      const ap = await api(`/parts/applicability?q=${encodeURIComponent(o.number)}&brand=${encodeURIComponent(o.brand)}`);
      const seen = new Set(), analogs = [];
      for (const a of an.rows || []) { const kk = H.famKey(a.brand) + ':' + H.fix(a.number); if (seen.has(kk) || H.famKey(a.brand) === H.famKey(o.brand)) continue; seen.add(kk);
        analogs.push({ brand: a.brand, number: a.number, name: String(a.name || '').replace(/\s+/g, ' ').slice(0, 90), min_price: Number(a.min_price) || null, offers: Number(a.offers) || 0 }); }
      analogs.sort((a, b) => (b.offers > 0) - (a.offers > 0) || b.offers - a.offers);
      if (analogs.length < 5) { db.prepare(`INSERT OR REPLACE INTO seo_skip (key, reason, at) VALUES (?,?,datetime('now'))`).run('oe:' + s, 'мало аналогов ' + analogs.length); continue; }
      const mk = new Map(); for (const r of ap.rows || []) { const m = H.makeNorm(r.make); const f = H.modelFam(m, String(r.model || '').replace(new RegExp('^' + m + '\\s+', 'i'), '')); if (m && f) mk.set(m + ' ' + f, { name: H.showMake(m) + ' ' + H.showModel(f), slug: H.lat(m) + '/' + H.lat(f) }); }
      const d = put('oe', s, { brand: o.brand, number: o.number, name: String(o.name || '').replace(/\([^)]*\)/g, '').trim().slice(0, 60), analogs: analogs.slice(0, 40), analogsTotal: analogs.length, makes: [...mk.values()].slice(0, 30), priceDate: new Date().toLocaleDateString('ru-RU') });
      for (const x of o.cards) d.cards.add(x);
      oeNew++; await new Promise(r => setTimeout(r, 400));
    } catch (e) { log('аналоги', o.brand, o.number, e.message.slice(0, 100)); }
  }

  // save composition; new and changed sections
  const have = new Map(db.prepare(`SELECT kind, slug, sig, status, txt FROM seo_hubs`).all().map(r => [r.kind + ':' + r.slug, r]));
  const popular = s => (bySlug.get(s) || { d: {} }).d.applTotal || 0;
  const changed = [];
  const rowsToText = [];
  for (const [k, h] of want) {
    const list = [...h.data.cards].sort((a, b) => popular(b) - popular(a));
    if (h.kind !== 'oe' && list.length < MIN[h.kind]) continue;
    if (h.kind === 'model') { const mk = want.get('make:' + h.slug.split('/')[0]); if (!mk || mk.data.cards.size < MIN.make) continue; }
    const data = { ...h.data, cards: list, count: list.length }; if (data.gens) data.gens = [...data.gens];
    if (h.kind === 'cat') { const mc = new Map(); for (const s of list) for (const m of (bySlug.get(s).d.makes || [])) { const mk = H.makeNorm(m.make); mc.set(mk, (mc.get(mk) || 0) + 1); }
      data.makes = [...mc].filter(([m]) => (want.get('make:' + H.lat(m)) || { data: { cards: new Set() } }).data.cards.size >= MIN.make).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([m, n]) => ({ name: H.showMake(m), slug: H.lat(m), n })); }
    const sg = sig(list), old = have.get(k);
    if (!old) db.prepare(`INSERT INTO seo_hubs (kind, slug, data, status, sig, updated_at) VALUES (?,?,?,'draft',?,?)`).run(h.kind, h.slug, JSON.stringify(data), sg, now());
    else if (old.sig !== sg) { db.prepare(`UPDATE seo_hubs SET data=?, sig=?, updated_at=? WHERE kind=? AND slug=?`).run(JSON.stringify(data), sg, now(), h.kind, h.slug); if (old.status === 'published') changed.push(H.hubUrl(h.kind, h.slug)); }
    if (!old || !old.txt) rowsToText.push({ kind: h.kind, slug: h.slug, data });
  }

  // texts for new sections (largest first)
  const ix = U.loadIndex(db), fresh = [];
  rowsToText.sort((a, b) => b.data.count - a.data.count);
  const ex = list => list.slice(0, 8).map(s => { const c = bySlug.get(s); return c ? `${c.d.brand} ${c.d.number} ${c.d.name || ''}`.trim() : ''; }).filter(Boolean);
  const countBy = (list, f) => { const m = new Map(); for (const s of list) { const c = bySlug.get(s); if (!c) continue; for (const v of [].concat(f(c))) if (v) m.set(v, (m.get(v) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([v, n]) => `${v}: ${n}`); };
  const catN = c => c.d.cat && H.CAT[c.d.cat] ? H.CAT[c.d.cat].name : null;
  let made = 0;
  const queue = rowsToText.slice(0, Number(TXT_MAX));
  const worker = async () => { for (let h; (h = queue.shift());) await textOne(h); };
  async function textOne(h) {
    const d = h.data, L = d.cards;
    const facts = h.kind === 'make' ? { make: d.name, parts_in_catalog: d.count, categories: countBy(L, catN), part_brands: countBy(L, c => c.d.brand), examples: ex(L) }
      : h.kind === 'model' ? { car: d.makeName + ' ' + d.model, generations_and_years: d.gens.slice(0, 8), parts_in_catalog: d.count, categories: countBy(L, catN), part_brands: countBy(L, c => c.d.brand), examples: ex(L) }
      : h.kind === 'cat' ? { category: d.name, parts_in_catalog: d.count, part_brands: countBy(L, c => c.d.brand), car_makes: (d.makes || []).slice(0, 8).map(m => `${m.name}: ${m.n}`), examples: ex(L) }
      : h.kind === 'brand' ? { brand: d.name, parts_in_catalog: d.count, categories: countBy(L, catN), car_makes: countBy(L, c => (c.d.makes || []).slice(0, 5).map(m => H.showMake(H.makeNorm(m.make)))), examples: ex(L) }
      : { original_number: d.brand + ' ' + d.number, name: d.name, analogs_total: d.analogsTotal, analog_brands: [...new Set(d.analogs.map(a => a.brand))].slice(0, 10), replacements_in_catalog: ex(L), cars: (d.makes || []).slice(0, 8).map(m => m.name) };
    try {
      const res = await uniqueText(av => hubPrompt(h.kind, facts, av), ix, 'h:' + h.kind + ':' + h.slug, t => { if (!t.intro || !Array.isArray(t.faq)) throw new Error('пустой текст'); });
      const ok = res.w.share <= U.LIMIT;
      db.prepare(`UPDATE seo_hubs SET txt=?, txt_en=NULL, status=?, published_at=coalesce(published_at, ?) WHERE kind=? AND slug=?`).run(JSON.stringify(res.t), ok ? 'published' : 'draft', ok ? now() : null, h.kind, h.slug);
      if (ok) { ix.add('h:' + h.kind + ':' + h.slug, U.txtOf(res.t)); if (h.kind !== 'brand') fresh.push(H.hubUrl(h.kind, h.slug)); else changed.push(H.hubUrl(h.kind, h.slug)); }
      made++; log('текст', h.kind, h.slug, Math.round(res.w.share * 100) + '%', ok ? 'опубликован' : 'черновик');
    } catch (e) { log('ошибка текста', h.kind, h.slug, e.message.slice(0, 120)); }
  }
  await Promise.all([1, 2, 3, 4].map(worker));
  // unpublish sections whose card count fell below the threshold
  const wantKeys = new Set([...want.keys()]);
  for (const r of db.prepare(`SELECT kind, slug, data FROM seo_hubs WHERE status='published'`).all()) {
    const n = JSON.parse(r.data).count || 0;
    if (!wantKeys.has(r.kind + ':' + r.slug) || (r.kind !== 'oe' && n < MIN[r.kind])) db.prepare(`UPDATE seo_hubs SET status='draft' WHERE kind=? AND slug=?`).run(r.kind, r.slug);
  }

  // give cards links to their sections and to the analog pages of original numbers
  const pub = db.prepare(`SELECT kind, slug, data FROM seo_hubs WHERE status='published' AND kind IN ('cat','model','oe')`).all().map(r => ({ ...r, d: JSON.parse(r.data) }));
  const links = new Map(), oeLink = new Map();
  for (const h of pub) {
    if (h.kind === 'oe') oeLink.set(H.famKey(h.d.brand) + ':' + H.fix(h.d.number), H.hubUrl('oe', h.slug));
    for (const s of h.d.cards) { if (!links.has(s)) links.set(s, []); links.get(s).push({ u: H.hubUrl(h.kind, h.slug), n: h.kind === 'cat' ? h.d.name : h.kind === 'model' ? h.d.makeName + ' ' + h.d.model : null, k: h.kind, c: h.d.count }); }
  }
  let linked = 0;
  for (const c of cards) {
    const l = (links.get(c.slug) || []).filter(x => x.n).sort((a, b) => (a.k === 'cat' ? -1 : 0) - (b.k === 'cat' ? -1 : 0) || b.c - a.c).slice(0, 12).map(x => ({ u: x.u, n: x.n }));
    let ch = c.dirty || JSON.stringify(l) !== JSON.stringify(c.d.hubs || []);
    c.d.hubs = l;
    for (const a of c.d.analogs || []) { const u = oeLink.get(H.famKey(a.brand) + ':' + H.fix(a.number)); if (u && !a.link) { a.link = u; ch = true; } }
    if (ch) { db.prepare(`UPDATE seo_parts SET data=? WHERE slug=?`).run(JSON.stringify(c.d), c.slug); linked++; }
  }
  // in analog tables on number pages - links to cards
  const cardLink = new Map(cards.map(c => [H.famKey(c.brand) + ':' + H.fix(c.number), '/zapchasti/' + c.slug]));
  for (const h of pub.filter(h => h.kind === 'oe')) { let ch = false; for (const a of h.d.analogs || []) { const u = cardLink.get(H.famKey(a.brand) + ':' + H.fix(a.number)); if (u && a.link !== u) { a.link = u; ch = true; } }
    if (ch) db.prepare(`UPDATE seo_hubs SET data=? WHERE kind='oe' AND slug=?`).run(JSON.stringify(h.d), h.slug); }

  const stat = Object.fromEntries(db.prepare(`SELECT kind, count(*) n FROM seo_hubs WHERE status='published' GROUP BY 1`).all().map(r => [r.kind, r.n]));
  log('разделов опубликовано:', JSON.stringify(stat), '| новых текстов:', made, '| новых:', fresh.length, '| изменён состав:', changed.length, '| карточек со ссылками обновлено:', linked);
  fs.writeFileSync(path.join(__dirname, 'data', 'seo_hubs_last.json'), JSON.stringify({ at: now(), fresh, changed, stat }));
})();
