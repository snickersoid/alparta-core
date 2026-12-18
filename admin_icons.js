// Icons for the ALPARTA admin panel and client cabinet.
// Menu: colored volumetric tiles public/img/admin-icons/menu/<name>.webp.
// Content: emoji in page text are replaced with 3D icons (style s2) public/img/admin-icons/c/<name>.webp.
// Styles and hover effects: public/admin-icons.css.
const V = '2';
const TINT = { teal: '#1fb5a8', orange: '#f2772e', violet: '#8a5cf0', yellow: '#f2b52a', pink: '#ec4f9a', sky: '#22a4e6', green: '#25b061', white: '#dfe6f2', indigo: '#5b6ff0', coral: '#ef5050' };
// menu item path -> [file, tile color]
const MENU = {
  '/admin': ['requests', 'teal'],
  '/admin/overview': ['overview', 'indigo'],
  '/admin/metrics': ['analytics', 'green'],
  '/admin/clients-funnel': ['clients-funnel', 'orange'],
  '/admin/partners': ['partners', 'violet'],
  '/admin/funnel': ['site-funnel', 'yellow'],
  '/admin/widgets': ['widgets', 'pink'],
  '/admin/lab': ['lab', 'sky'],
  '/admin/expenses': ['billing', 'green'],
  '/admin/outreach-hub': ['outreach-hub', 'green'],
  '/admin/outreach': ['outreach', 'white'],
  '/admin/analytics': ['analytics', 'indigo'],
  '/admin/seo': ['seo', 'coral'],
  '/admin/promo': ['promo', 'yellow'],   // own color: teal is used by "Clients"
  '/admin/mail': ['mail', 'orange'],
  '/admin/newsletter': ['mail', 'sky'],
  '/lk': ['overview', 'violet'],
  '/lk/data': ['data', 'yellow'],
  '/lk/consultant': ['consultant', 'pink'],
  '/lk/store': ['store', 'sky'],
  '/lk/analytics': ['site-stats', 'green'],
  '/lk/data/open?to=/lk/procenka': ['procenka', 'white'],
  '/lk/data/open?to=/lk/reprice': ['reprice', 'indigo'],
  '/lk/data/open?to=/lk/catalog': ['catalog', 'coral'],
  '/lk/data/open?to=/lk/vin': ['vin', 'teal'],
  '/lk/data/open?to=/lk/exports': ['exports', 'orange'],
  '/lk/data/open?to=/lk/monitor': ['monitor', 'violet'],
  '/lk/data/open?to=/lk/assistant': ['assistant', 'yellow'],
  '/lk/requests': ['my-requests', 'pink'],
  '/lk/leads': ['requests', 'orange'],
  '/lk/live': ['widgets', 'teal'],   // LIVETAB; buyer requests
  '/lk/billing': ['billing', 'sky'],
  '/lk/notifications': ['notifications', 'green'],
  '/lk/profile': ['profile', 'white'],
  '/lk/partners': ['partners-lk', 'indigo'],
  '/lk/help': ['help', 'coral'],
};
function menu(href, emoji) {
  const m = MENU[href];
  if (!m) return emoji;
  return `<img class=ami src=/img/admin-icons/menu/${m[0]}.webp?v=${V} width=30 height=30 alt="" style=--g:${TINT[m[1]]}>`;
}

// emoji -> 3D content icon (s2: part taken from public/img/icons3d/s2, part drawn separately)
const EMO = {
  '✈': 'l2-tg', '🔔': 'l2-monitor', '👁': 'eye', '📷': 'camera', '📥': 'inbox', '✉': 'l2-mail', '📉': 'chartdown',
  '🔧': 'mechanic', '🚀': 'rocket', '🔎': 'l2-search', '🔍': 'l2-search', '🛒': 'l2-cart', '💰': 'pricing', '♻': 'l2-sync',
  '🧰': 'toolbox', '📱': 'telegram', '☎': 'phone', '📞': 'phone', '💬': 'consultant', '⏸': 'pause', '✍': 'pen', '📣': 'l2-news',
  '👥': 'l2-team', '📈': 'l2-growth', '➕': 'plus', '🔌': 'l2-api', '🗄': 'database', '📊': 'l2-report', '🤖': 'autopilot',
  '✅': 'check', '⚠': 'warning', '🌙': 'l2-night', '☀': 'sun', '⏰': 'l2-night', '📦': 'stock', '⚖': 'l2-compare',
  '📚': 'catalog', '🚗': 'l2-suv', '📡': 'l2-monitor', '🎁': 'l2-gift', '↩': 'undo',
};
const EMO_RE = new RegExp('(' + Object.keys(EMO).map(e => e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')\\uFE0F?', 'gu');
// page parts left untouched: scripts, styles, inputs, selects, comments and the tags themselves
const SKIP_RE = /(<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<textarea\b[\s\S]*?<\/textarea>|<select\b[\s\S]*?<\/select>|<title\b[\s\S]*?<\/title>|<pre\b[\s\S]*?<\/pre>|<[^>]*>)/i;
function content(html) {
  if (typeof html !== 'string' || !html) return html;
  const parts = html.split(SKIP_RE);
  for (let i = 0; i < parts.length; i += 2) {   // even parts are text between tags
    if (parts[i]) parts[i] = parts[i].replace(EMO_RE, (all, e) => `<img class=aic src=/img/admin-icons/c/${EMO[e]}.webp?v=${V} alt="${all}" draggable=false>`);
  }
  return parts.join('');
}
// whole cabinet page: the menu already has images; text is rewritten only after the main part starts
function page(html) {
  try {
    const k = html.indexOf('<div class=main>');
    if (k < 0) return html;
    return html.slice(0, k) + content(html.slice(k));
  } catch (e) { return html; }
}
module.exports = { V, menu, content, page };
