// Check SEO card photos: clean photos first, watermarked third-party ones last,
// every photo must actually be served (/pimg); a card without a working photo becomes a draft.
// Run: node seo_fiximg.js
const path = require('path');
const Database = require('better-sqlite3');
const { API, TOKEN } = require('./seo');
const db = new Database(path.join(__dirname, 'data', 'alparta.db'), { timeout: 30000 });
const normB = s => String(s || '').toLowerCase().replace(/[^a-z0-9а-я]/g, '');
const fix = s => String(s || '').replace(/[^0-9A-Za-zА-Яа-я]/g, '').toUpperCase();
const WM = /watermarked-source\.example/i;   // photos from such hosts may carry a watermark (configure host pattern)
(async () => {
  let ok = 0, hidden = 0;
  for (const r of db.prepare(`SELECT slug, brand, number, data FROM seo_parts WHERE status='published'`).all()) {
    const d = JSON.parse(r.data);
    let imgs = [];
    try {
      const j = await (await fetch(`${API}/parts/lookup?q=${encodeURIComponent(r.number)}&brand=${encodeURIComponent(r.brand)}&token=${encodeURIComponent(TOKEN)}`, { signal: AbortSignal.timeout(60000) })).json();
      const it = (j.items || []).find(x => normB(x.brand) === normB(r.brand) && fix(x.number) === fix(r.number));
      imgs = ((it && it.images) || []).filter(i => i.sha).map(i => ({ sha: i.sha, wm: WM.test(i.url || ''), main: !!i.main }));
    } catch { imgs = d.images.map(s => ({ sha: s, wm: true })); }
    imgs.sort((a, b) => (a.wm - b.wm) || (b.main - a.main));
    const good = [];
    for (const i of imgs) {
      if (good.length >= 6) break;
      try { const x = await fetch(`http://127.0.0.1:3255/pimg/${i.sha}.jpg`, { signal: AbortSignal.timeout(30000) }); if (x.ok && Number(x.headers.get('content-length') || 9999) > 1500) good.push(i); } catch {}
    }
    d.images = good.map(i => i.sha); d.imgClean = good.filter(i => !i.wm).length;
    if (!good.length) { db.prepare(`UPDATE seo_parts SET status='draft', data=? WHERE slug=?`).run(JSON.stringify(d), r.slug); hidden++; console.log('в черновик (нет рабочего фото):', r.slug); }
    else { db.prepare(`UPDATE seo_parts SET data=? WHERE slug=?`).run(JSON.stringify(d), r.slug); ok++; }
  }
  const clean = db.prepare(`SELECT count(*) n FROM seo_parts WHERE status='published' AND json_extract(data,'$.imgClean') > 0`).get().n;
  console.log('итог: опубликовано', ok, 'в черновик', hidden, '| с фото из других источников:', clean);
})();
