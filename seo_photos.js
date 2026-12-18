// Photos of new cards before publication. Policy: photos with site watermarks are not published.
// 1) candidate photos (d.imgCand, d.imgWait) must actually be served via /pimg;
// 2) unchecked photos go to wm_vision.py (a vision model reviews sheets of 12 photos, flags in data/wm_flags.json);
// 3) only verified clean photos are attached to a card; a site/shop mark or a ruler removes the photo; no clean photos - card without photos.
// Photos that could not be checked yet stay in d.imgWait and are checked on the next run.
// Cards with status pending get published. Run: node seo_photos.js
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const Database = require('better-sqlite3');
const db = new Database(path.join(__dirname, 'data', 'alparta.db'), { timeout: 30000 });
const FLAGS = path.join(__dirname, 'data', 'wm_flags.json');
const SITE = /\.ru|\.com|сайт|магазин|линейк|адрес|url|www/i;   // same as in seo_applywm.js
const flagsNow = () => { try { return JSON.parse(fs.readFileSync(FLAGS, 'utf8')); } catch { return {}; } };
const log = (...a) => console.log('[photos]', new Date().toISOString().slice(11, 19), ...a);

(async () => {
  const rows = db.prepare(`SELECT slug, status, data FROM seo_parts WHERE status='pending' OR (status='published' AND json_extract(data,'$.imgWait') IS NOT NULL)`).all().map(r => ({ ...r, d: JSON.parse(r.data) }));
  let flags = flagsNow();
  const need = [];
  for (const r of rows) {
    const cand = [...new Set([...(r.d.imgCand || []), ...(r.d.imgWait || [])])].slice(0, 5), ok = [];
    for (const s of cand) {
      try { const x = await fetch(`http://127.0.0.1:3255/pimg/${s}.jpg`, { signal: AbortSignal.timeout(30000) }); if (x.ok && Number(x.headers.get('content-length') || 9999) > 1500) ok.push(s); } catch {}
    }
    r.ok = ok;
    for (const s of ok) if (!flags[s]) need.push(s);
  }
  log('карточек:', rows.length, '| фото на проверку знаков:', need.length);
  if (need.length) {
    const p = spawnSync('python3', [path.join(__dirname, 'wm_vision.py'), ...need], { cwd: __dirname, encoding: 'utf8', timeout: 60 * 60 * 1000 });
    log('wm_vision:', String(p.stdout || '').trim().split('\n').slice(-2).join(' | '), p.error ? p.error.message : '');
    flags = flagsNow();
  }
  let pub = 0, withImg = 0, removed = 0, waiting = 0;
  const now = new Date().toISOString();
  for (const r of rows) {
    const clean = r.ok.filter(s => flags[s] && !(flags[s].wm && SITE.test(flags[s].what || '')));
    const wait = r.ok.filter(s => !flags[s]);
    removed += r.ok.length - clean.length - wait.length;
    const d = r.d;
    d.images = [...new Set([...(d.images || []), ...clean])].slice(0, 6);
    d.imgClean = d.images.length;
    if (wait.length) { d.imgWait = wait; waiting++; } else delete d.imgWait;
    delete d.imgCand;
    if (d.images.length) withImg++;
    if (r.status === 'pending') { db.prepare(`UPDATE seo_parts SET status='published', published_at=?, data=? WHERE slug=?`).run(now, JSON.stringify(d), r.slug); pub++; }
    else db.prepare(`UPDATE seo_parts SET data=? WHERE slug=?`).run(JSON.stringify(d), r.slug);
  }
  log('опубликовано:', pub, '| с чистыми фото:', withImg, '| убрано фото со знаками:', removed, '| ждут проверки фото:', waiting);
  fs.writeFileSync(path.join(__dirname, 'data', 'seo_photos_last.json'), JSON.stringify({ at: now, published: pub, withImg, removed, waiting }));
})();
