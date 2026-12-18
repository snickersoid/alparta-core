// ALPARTA admin menu: modules with tabs (merged from many separate menu items to keep the admin panel compact).
// Page URLs are unchanged: an old link opens the same section, now as a tab of its module (nothing is redirected or broken).
// The active tab is determined by the request path (AsyncLocalStorage; mw is installed in server.js before the routes).
const { AsyncLocalStorage } = require('async_hooks');
const als = new AsyncLocalStorage();
const mw = (req, res, next) => als.run({ path: req.path }, next);
const curPath = () => { const s = als.getStore(); return s && s.path; };

// tabs: [path, title, image (menu/<name> or c/<name>), path check (default: path or path/...)]
const MODULES = [
  { href: '/admin/overview', emoji: '📊', title: 'Сводка', tabs: [] },
  { href: '/admin/metrics', emoji: '🧮', title: 'Метрики', tabs: [] },   // product metrics by cohorts and sources; general dashboard
  { href: '/admin', emoji: '🛠️', title: 'Клиенты', tabs: [
    ['/admin', 'Заявки', 'menu/requests', p => p === '/admin' || /^\/admin\/(r|u|as)\//.test(p)],
    ['/admin/clients-funnel', 'Воронка клиентов', 'menu/clients-funnel'],
    ['/admin/funnel', 'Воронка сайта', 'menu/site-funnel'],
    ['/admin/invoices', 'Счета', 'menu/requests'],
    ['/admin/bank', 'Банк и акты', 'menu/requests'],   // bank reconciliation
    ['/admin/payments', 'Онлайн-оплаты', 'menu/requests'],
    ['/admin/partners', 'Партнёры', 'menu/partners'],
    ['/admin/mail', 'Письма клиентам', 'menu/mail'],
    ['/admin/newsletter', 'Рассылка клиентам', 'menu/mail'],   // client newsletter
  ] },
  { href: '/admin/outreach-hub', emoji: '🎯', title: 'Аутрич', tabs: [
    ['/admin/outreach-hub', 'Все каналы', 'menu/outreach-hub', p => p === '/admin/outreach-hub'],
    ['/admin/outreach', 'Почта', 'menu/outreach', p => p === '/admin/outreach' || p.startsWith('/admin/outreach/')],
    ['/admin/outreach-hub/tg-accounts', 'Telegram', 'c/telegram', p => p.startsWith('/admin/outreach-hub/tg')],
    ['/admin/outreach-hub/max', 'MAX', 'c/phone', p => p.startsWith('/admin/outreach-hub/max')],
    ['/admin/outreach-hub/communities', 'Сообщества', 'c/l2-news'],
    ['/admin/outreach-hub/partner-replies', 'Ответы сообществ', 'c/l2-news'],
    ['/admin/outreach-hub/contacts', 'Контакты и пересечения', 'c/l2-team'],
    ['/admin/outreach-hub/referred', 'Переданные контакты', 'c/l2-report'],
  ] },
  { href: '/admin/promo', emoji: '📣', title: 'Продвижение', tabs: [
    ['/admin/promo', 'Площадки', 'menu/promo', p => p === '/admin/promo' || /^\/admin\/promo\/\d/.test(p)],
    ['/admin/promo/ads', 'Реклама', 'menu/analytics'],
    ['/admin/promo/communities', 'Сообщества', 'c/l2-news'],
    ['/admin/promo/universe', 'База автотематики', 'c/l2-team'],
    ['/admin/promo/ad-prices', 'Прайс рекламы', 'c/l2-report'],
  ] },
  { href: '/admin/widgets', emoji: '💬', title: 'Консультант', tabs: [
    ['/admin/widgets', 'Окна на сайтах', 'menu/widgets'],
    ['/admin/analytics', 'Диалоги и статистика', 'menu/analytics'],
    ['/admin/leads', 'Заявки покупателей', 'menu/requests'],
    ['/admin/match-reports', 'Неверный подбор', 'menu/requests'],
  ] },
  { href: '/admin/seo', emoji: '📈', title: 'SEO', tabs: [
    ['/admin/seo', 'Проекты и позиции', 'menu/seo', p => (p === '/admin/seo' || p.startsWith('/admin/seo/')) && !p.startsWith('/admin/seo/daily')],
    ['/admin/seo/daily', 'Ежедневная работа', 'c/l2-report'],
  ] },
  { href: '/admin/expenses', emoji: '💰', title: 'Расходы', tabs: [] },
  { href: '/admin/lab', emoji: '🧪', title: 'Лаборатория', tabs: [] },
  { href: '/admin/quality', emoji: '🧹', title: 'Качество базы', tabs: [] },   // quarantine for broken cross-references
  { href: '/admin/sto', emoji: '🔧', title: 'СТО', only: true, tabs: [   // ALPARTA for car services: restricted to listed admins (STO_ADMINS)
    ['/admin/sto', 'Кабинеты', 'menu/store', p => p === '/admin/sto' || /^\/admin\/sto\/(t|as)\//.test(p)],
    ['/admin/sto/crm', 'Запись', 'menu/requests'],
    ['/admin/sto/parts', 'Склад и запчасти', 'menu/catalog'],
    ['/admin/sto/acc', 'Бухгалтерия', 'menu/billing'],
    ['/admin/sto/bot', 'Бот', 'menu/assistant'],
    ['/admin/sto/feedback', 'Фидбэк СТО', 'menu/requests'],   // car-service beta
  ] },
];
const hit = (t, p) => (t[3] ? t[3](p) : p === t[0] || p.startsWith(t[0] + '/'));
function find(p) {
  if (!p || !p.startsWith('/admin')) return null;
  for (const m of MODULES) for (const t of m.tabs) if (hit(t, p)) return { m, t };
  for (const m of MODULES) if (m.href !== '/admin' && (p === m.href || p.startsWith(m.href + '/'))) return { m, t: null };   // "/admin" matches only through its own tabs
  return null;
}
// "Management" menu items for layout(): [path, emoji, title]
const stoOk = u => !!u && (process.env.STO_ADMINS || '').toLowerCase().split(/[\s,]+/).includes(String(u.email).toLowerCase());
const menu = user => MODULES.filter(m => !m.only || stoOk(user)).map(m => [m.href, m.emoji, m.title]);
// which menu item to highlight: the module of the current page (otherwise by `active`)
function activeHref(active) {
  const f = find(curPath()) || find(active);
  return f ? f.m.href : active;
}
const CSS = `<style>.amod{display:flex;gap:6px;margin:-4px 0 18px;border-bottom:1px solid #e3e8f2;flex-wrap:wrap;row-gap:2px;overflow:visible}
.amod a{display:inline-flex;align-items:center;gap:7px;white-space:nowrap;padding:9px 14px;border-radius:12px 12px 0 0;color:#3a4766;text-decoration:none;font-weight:700;font-size:14px;margin-bottom:-1px;border:1px solid transparent}
.amod a:hover{background:#f3f6fb;color:#0a5bd8;text-decoration:none}.amod a.on{background:#fff;border-color:#e3e8f2 #e3e8f2 #fff;color:#0a5bd8}
.amod img{width:22px;height:22px;border-radius:7px;object-fit:contain}
@media(max-width:560px){.amod{gap:2px;margin:-6px -4px 14px;flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden;scrollbar-width:none}.amod::-webkit-scrollbar{display:none}.amod a{padding:8px 10px;font-size:13px;gap:5px}.amod img{width:18px;height:18px}}</style>`;
// module tab strip above the page content
function tabsHtml(active, V) {
  const p = curPath() || active, f = find(p) || find(active);
  if (!f || f.m.tabs.length < 2) return '';
  return CSS + `<nav class=amod aria-label="${f.m.title}">` + f.m.tabs.map(t => `<a href=${t[0]}${f.t === t ? ' class=on aria-current=page' : ''}><img src=/img/admin-icons/${t[2]}.webp?v=${V || 1} alt="" width=22 height=22>${t[1]}</a>`).join('') + '</nav>';
}
// old in-page tab strips (Promotion, SEO) are replaced by the shared module strip
function stripOld(body) {
  if (typeof body !== 'string') return body;
  return body.replace(/<nav class=ptabs>[\s\S]*?<\/nav>/, '').replace(/<div class=sd-tabs>(?:<a [^>]*>[^<]*<\/a>)+<\/div>/, '');
}
module.exports = { mw, menu, activeHref, tabsHtml, stripOld, MODULES, find, curPath };
