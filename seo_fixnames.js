// One-off fix of card names: drop narrow price-list names ("Rear pads TOYOTA Auris...")
// and names from a foreign category, using the partName rules (seo_hubs.js). Name variants are re-fetched from the parts API.
// Run: node seo_fixnames.js [--dry]
const path = require('path');
const Database = require('better-sqlite3');
const H = require('./seo_hubs');
const { api } = require('./seo_build');
const db = new Database(path.join(__dirname, 'data', 'alparta.db'), { timeout: 30000 });
const DRY = process.argv.includes('--dry');
(async () => {
  let n = 0;
  for (const r of db.prepare(`SELECT slug, brand, number, name, data FROM seo_parts WHERE status IN ('published','pending')`).all()) {
    const d = JSON.parse(r.data);
    let names = [r.name];
    try { const lk = await api(`/parts/lookup?q=${encodeURIComponent(r.number)}&brand=${encodeURIComponent(r.brand)}`);
      names = [...(lk.items || []).filter(x => H.fix(x.number) === H.fix(r.number)).map(x => x.name), r.name]; } catch {}
    const nm = H.partName(names, r.brand, r.number, (d.analogs || []).map(a => a.name));
    const cat = H.catOf(nm, (d.analogs || []).map(a => a.name));
    if (nm && (nm !== r.name || cat !== d.cat)) {
      console.log(r.slug, '|', r.name, '→', nm, '|', d.cat, '→', cat);
      if (!DRY) { d.name = nm; d.cat = cat; db.prepare(`UPDATE seo_parts SET name=?, data=?, txt_en=NULL WHERE slug=?`).run(nm, JSON.stringify(d), r.slug); }
      n++;
    }
    await new Promise(s => setTimeout(s, 150));
  }
  console.log('исправлено названий:', n, DRY ? '(проба)' : '');
})();
