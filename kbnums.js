// Database figures for page texts: single source is kb_stats.json (live ALPARTA Data statistics, also shown by /data).
// Rounded down: below 100 million to tenths ("15,7"), above that to whole numbers ("243"). Read at most once a minute.
const fs = require('fs');
const FILE = process.env.KB_STATS_FILE || './data/kb_stats.json';
const FALL = { articles: 15761124, crosses: 243696118, applicability: 212815699, images: 6729679 };
let cache = null, at = 0;
function mln(n) { if (n >= 1e9) { return (Math.floor(n / 1e7) / 100).toFixed(2).replace('.', ','); } const v = n / 1e6; return v >= 100 ? String(Math.floor(v)) : (Math.floor(v * 10) / 10).toFixed(1).replace('.', ','); }
// From one billion: in billions with two decimals ("1,19"); the unit is in the *U fields
function unit(n) { return n >= 1e9 ? 'млрд' : 'млн'; }
function kbNums() {
  if (cache && Date.now() - at < 60000) return cache;
  let s = FALL;
  try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (j && j.stats && j.stats.articles) s = j.stats; } catch { /* keep the last known values */ }
  const raw = { articles: s.articles || FALL.articles, crosses: s.crosses || FALL.crosses, applicability: s.applicability || FALL.applicability, images: s.images || FALL.images };
  cache = { raw, A: mln(raw.articles), C: mln(raw.crosses), P: mln(raw.applicability), I: mln(raw.images),
    AU: unit(raw.articles), CU: unit(raw.crosses), PU: unit(raw.applicability), IU: unit(raw.images),
    PD: raw.applicability >= 1e9 ? 2 : 0, CD: raw.crosses >= 1e9 ? 2 : 0,
    num: { A: mln(raw.articles).replace(',', '.'), C: mln(raw.crosses).replace(',', '.'), P: mln(raw.applicability).replace(',', '.'), I: mln(raw.images).replace(',', '.') } };
  at = Date.now();
  return cache;
}
module.exports = { kbNums };
