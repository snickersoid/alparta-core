// Remove photos with site/shop watermarks or a ruler from SEO cards (data/wm_flags.json produced by wm_vision.py).
// Manufacturer marks (brand logo, brand pattern) are kept. A card without clean photos becomes a draft with wm_wait=1 (waiting for a manufacturer photo).
const fs = require('fs'), path = require('path');
const Database = require('better-sqlite3');
const db = new Database(path.join(__dirname, 'data', 'alparta.db'), { timeout: 30000 });
const flags = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'wm_flags.json'), 'utf8'));
const SITE = /\.ru|\.com|сайт|магазин|линейк|адрес|url|www/i;
const bad = sha => { const f = flags[sha]; return f && f.wm && SITE.test(f.what || ''); };
let kept = 0, drafted = [], removed = 0;
for (const r of db.prepare(`SELECT slug, data FROM seo_parts WHERE status='published'`).all()) {
  const d = JSON.parse(r.data);
  const before = (d.images || []).length;
  d.images = (d.images || []).filter(s => !bad(s));
  removed += before - d.images.length;
  if (!d.images.length) { d.wm_wait = 1; db.prepare(`UPDATE seo_parts SET status='draft', data=? WHERE slug=?`).run(JSON.stringify(d), r.slug); drafted.push(r.slug); }
  else { db.prepare(`UPDATE seo_parts SET data=? WHERE slug=?`).run(JSON.stringify(d), r.slug); kept++; }
}
console.log('убрано фото:', removed, '| карточек осталось:', kept, '| в черновик (ждут фото производителя):', drafted.length);
console.log(drafted.join(' '));
