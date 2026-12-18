// 3D icons on the home page. Without a flag the home page is unchanged.
// Enable: https://alparta.ru/?icons=<set> - set = folder public/img/icons3d/<set>/ with files <name>-160.webp and <name>-320.webp.
//   The flag is remembered in the al_icons cookie for 30 days. Disable: ?icons=off.
// Current sets: tile (also 3d, link) - with a tile; s2 - no tile, background cut out with a shadow.
// A new style = a new folder (e.g. icons3d/free/) and a link ?icons=free. If a file is missing from the set, the emoji stays in place.
const fs = require('fs');
const path = require('path');
const DIR = path.join(__dirname, 'public', 'img', 'icons3d');
const okSet = s => typeof s === 'string' && /^[a-z0-9_-]{1,32}$/.test(s) && fs.existsSync(path.join(DIR, s));

// Set s2 is the default look for everyone (Russian and English versions). ?icons=off gives the old look for comparison (cookie for one day).
const DEFAULT_SET = 's2';
function pick(req, res) {
  const q = req.query && req.query.icons;
  if (typeof q === 'string') {
    if (q === 'off' || q === '0') { res.cookie('al_icons', 'off', { maxAge: 864e5, sameSite: 'lax', path: '/' }); return null; }
    if (okSet(q)) { if (q === DEFAULT_SET) res.clearCookie('al_icons', { path: '/' }); else res.cookie('al_icons', q, { maxAge: 30 * 864e5, sameSite: 'lax', path: '/' }); return q; }
  }
  const c = req.cookies && req.cookies.al_icons;
  if (c === 'off') return null;
  if (okSet(c)) return c;
  return okSet(DEFAULT_SET) ? DEFAULT_SET : null;   // also for the English version (/en/)
}

// what to replace and where: [home page HTML fragment, icon, kind]
const MAP = [
  ['<i aria-hidden=true>🏪</i>', 'shop', 'aud'],
  ['<i aria-hidden=true>🔧</i>', 'mechanic', 'aud'],
  ['<div class=ic aria-hidden=true>🗄️</div>', 'database', 'prod'],
  ['<div class=ic aria-hidden=true>💬</div>', 'consultant', 'prod'],
  ['<div class=ic aria-hidden=true>🛒</div>', 'showcase', 'prod'],
  ['<div class=ic aria-hidden=true>📊</div>', 'pricing', 'prod'],
  ['<div class=ic aria-hidden=true>🤖</div>', 'autopilot', 'prod'],
  ['<span class=ln-fi aria-hidden=true>🤖</span>', 'telegram', 'free'],
  ['<span class=ln-fi aria-hidden=true>🧩</span>', 'extension', 'free'],
  ['<span class=ln-fi aria-hidden=true>📚</span>', 'catalog', 'free'],
  ['<div><b>Подбор по машине и VIN</b>', 'vin', 'feat'],
  ['<div><b>Ваши цены и наличие</b>', 'stock', 'feat'],
  ['<div><b>Кроссы и OEM</b>', 'crosses', 'feat'],
  ['<div><b>Применяемость</b>', 'fitment', 'feat'],
  ['<div><b>Подбор по VIN</b>', 'vin', 'feat'],
  ['<div><b>Поиск с аналогами</b>', 'crosses', 'feat'],
  ['<div><b>Карточки деталей</b>', 'catalog', 'feat'],
  ['<div><b>Подбор по авто и VIN</b>', 'vin', 'feat'],
];

const CSS = `<style id=i3dcss>.i3d{display:block;width:100%;height:100%;object-fit:contain}.i3t .i3d{filter:drop-shadow(0 6px 10px rgba(10,26,63,.18))}
.prod .ic.i3c{width:84px;height:84px;background:none;box-shadow:none;border-radius:0}
.ln-fi.i3c{width:60px;height:60px;background:none;border-radius:0}
.ln-audh i.i3c{width:46px;height:46px;flex:none;display:block}.i3t .ln-audh i.i3c .i3d{filter:drop-shadow(0 4px 10px rgba(0,0,0,.35))}
.feat div.f3d{position:relative;padding-left:66px;min-height:72px}.feat .f3d>.i3d{position:absolute;left:12px;top:14px;width:42px;height:42px}
.i3f .prod .ic.i3c{width:112px;height:112px;margin:-14px 0 -10px -14px}.i3f .ln-fi.i3c{width:76px;height:76px;margin:-8px}.i3f .ln-audh i.i3c{width:58px;height:58px;margin:-6px}
.i3f .feat div.f3d{padding-left:74px}.i3f .feat .f3d>.i3d{width:56px;height:56px;left:10px;top:8px}
.i3dbar{position:fixed;left:12px;bottom:76px;z-index:60;background:#0a1a3f;color:#fff;font:600 12px/1.3 Manrope,sans-serif;padding:8px 12px;border-radius:10px;box-shadow:0 6px 18px rgba(10,26,63,.3);opacity:.92}.i3dbar a{color:#7fd3ff;margin-left:8px}</style>`;

function apply(html, set) {
  if (!set || typeof html !== 'string') return html;
  const has = n => fs.existsSync(path.join(DIR, set, n + '-160.webp'));
  const img = (n, eager) => `<img class=i3d src="/img/icons3d/${set}/${n}-160.webp" srcset="/img/icons3d/${set}/${n}-160.webp 1x, /img/icons3d/${set}/${n}-320.webp 2x" width=80 height=80 alt=""${eager ? '' : ' loading=lazy'} decoding=async>`;
  for (const [from, n, kind] of MAP) {
    if (!has(n) || !html.includes(from)) continue;
    let to;
    if (kind === 'aud') to = `<i aria-hidden=true class=i3c>${img(n, true)}</i>`;
    else if (kind === 'prod') to = `<div class="ic i3c" aria-hidden=true>${img(n)}</div>`;
    else if (kind === 'free') to = `<span class="ln-fi i3c" aria-hidden=true>${img(n)}</span>`;
    else to = from.replace('<div>', `<div class=f3d>${img(n)}`);
    html = html.split(from).join(to);
  }
  // a tiled set has an empty .tiled file in its folder - it gets the tile shadow; free-standing items do not need one (the image has its own)
  const bc = fs.existsSync(path.join(DIR, set, '.tiled')) ? 'i3t' : 'i3f';   // i3f - items without a tile: look smaller, so shown larger
  html = html.replace(/<body class="([^"]*)"/, '<body class="$1 ' + bc + '"');
  return html.replace('</head>', CSS + '</head>');
}

module.exports = { pick, apply };
