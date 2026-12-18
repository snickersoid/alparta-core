// Summary of the daily catalog run: analog cross-linking, IndexNow for new and changed URLs,
// a line in the shared SEO log data/seo_daily_log.jsonl ({date, site, done, urls}).
// Run: node seo_finish.js <ISO start time of the run>
const fs = require('fs'), path = require('path');
const Database = require('better-sqlite3');
const { indexNow } = require('./seo');
const { relink } = require('./seo_build');
const db = new Database(path.join(__dirname, 'data', 'alparta.db'), { timeout: 30000 });
const since = process.argv[2] || new Date(Date.now() - 20 * 3600e3).toISOString();
const rd = f => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'data', f), 'utf8')); } catch { return {}; } };

(async () => {
  const links = relink();
  const cards = db.prepare(`SELECT slug FROM seo_parts WHERE status='published' AND published_at >= ?`).all(since).map(r => '/zapchasti/' + r.slug);
  const hubs = rd('seo_hubs_last.json'), ph = rd('seo_photos_last.json'), bl = rd('seo_build_last.json');
  const hubNew = (hubs.at || '') >= since ? hubs.fresh || [] : [], hubCh = (hubs.at || '') >= since ? hubs.changed || [] : [];
  const urls = [...cards, ...hubNew];
  const ping = [...new Set([...urls, ...hubCh, '/zapchasti'])];
  const inx = ping.length > 1 ? await indexNow(ping) : { skipped: true };
  const tot = db.prepare(`SELECT status, count(*) n FROM seo_parts GROUP BY 1`).all().map(r => r.status + ' ' + r.n).join(', ');
  const hs = Object.entries(hubs.stat || {}).map(([k, n]) => ({ cat: 'категорий', make: 'марок', model: 'моделей', brand: 'брендов с текстом', oe: 'страниц аналогов' }[k] + ' ' + n)).join(', ');
  const done = [
    `Каталог /zapchasti: опубликовано новых карточек ${cards.length} (из них с чистыми фото ${ph.withImg ?? '—'}, убрано фото со знаками ${ph.removed ?? 0}), кандидатов проверено ${bl.tried ?? '—'}`,
    `Новых разделов ${hubNew.length}, обновлён состав ${hubCh.length}; всего разделов: ${hs || '—'}`,
    `Перелинковка аналогов: ${links} ссылок; IndexNow: ${ping.length} адресов (${JSON.stringify(inx)})`,
    `Всего карточек: ${tot}`,
  ];
  const line = { date: new Date().toISOString().slice(0, 10), site: 'alparta.ru', done, urls: urls.map(u => 'https://alparta.ru' + u), at: new Date().toISOString() };
  fs.appendFileSync(path.join(__dirname, 'data', 'seo_daily_log.jsonl'), JSON.stringify(line) + '\n');
  console.log(done.join('\n'));
})();
