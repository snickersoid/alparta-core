// ALPARTA partner (referral) program.
// Program rules:
//   - the partner earns a percentage (default in settings, may be overridden per partner) of payments made by the referred client;
//   - accruals per client last months_limit months from the client's FIRST PAYMENT (partner_refs.first_pay_at; the term does not run before the first payment); afterwards the binding is marked expired (partner_refs.expired_at); the term is not shown publicly, only in the offer at /partners/oferta;
//   - accrual happens not at payment time but as the client's money is spent: subscription - in parts by elapsed days of the paid period,
//     one-off service - when marked as "rendered", package (dialogs etc.) - by units consumed or at the end of the package term.
//     Until spent - "pending"; spent - "available"; a refund cancels the remainder (or everything, if so marked);
//   - promo codes: each partner has their own (several allowed), a discount on the first payment (default 10%) (extended trial is disabled: everyone gets the standard trial);
//   - link alparta.ru/r/<code>, 60-day cookie, binding on registration or payment; the first binding is kept; self-referral is not allowed;
//   - manual payouts: the partner submits a request above the minimum amount, an admin marks it "paid".
// Payments in ALPARTA are currently invoice-only, so the admin records the client's payment (request card /admin/r/:id or /admin/partners/payments).
// Promo trial: users.promo_trial_days, read by lk.js (demo database) and selfwidget.js (consultant); expiry handling - trials.js via LK.state.
const crypto = require('crypto');

const DAY = 864e5;
const DEF = { percent: 15, min_payout: 1000, cookie_days: 60, promo_discount: 10, promo_trial: 0, months_limit: 6 };
const OFFER_VERSION = require('./partners_oferta').VERSION;
const rub = v => (Math.round(Number(v || 0) * 100) / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';
const r2 = v => Math.round(Number(v || 0) * 100) / 100;
const d10 = d => d ? new Date(String(d).length === 10 ? d + 'T12:00:00Z' : String(d).replace(' ', 'T') + (/Z|\+/.test(String(d)) ? '' : 'Z')).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
const ts = d => new Date(String(d).length === 10 ? d + 'T00:00:00+03:00' : String(d).replace(' ', 'T') + (/Z|\+/.test(String(d)) ? '' : 'Z')).getTime();
const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);   // date in Moscow time
const TEST = e => /@example[.]com$/i.test(String(e || ''));   // test cabinets: no admin notifications
const BOT_UA = /bot|crawl|spider|preview|telegrambot|whatsapp|vkshare|facebookexternal|slurp|curl|python|wget/i;

// payment kinds: how "spent" is computed
const KIND = { period: 'Подписка за период', service: 'Разовая услуга', usage: 'Пакет (по расходу)' };
// defaults for catalog tariffs: payment kind and number of days
function kindFor(product, tariff) {
  if (product === 'store' && (tariff === 'launch' || tariff === 'custom')) return { kind: 'service', days: 0 };
  if (product === 'consultant' && tariff === 'extra') return { kind: 'usage', days: 30, units: 1000 };
  if (product === 'hours') return { kind: 'service', days: 0 };
  return { kind: 'period', days: 30 };
}

module.exports = function partners(deps) {
  const { db, layout, esc, PLANS, PRODUCTS, isAdmin, requireUser, requireAdmin, tgNotify, pname, tname, BASE_URL, SECRET, fmtDate } = deps;

  db.exec(`
    CREATE TABLE IF NOT EXISTS partner_settings (k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE IF NOT EXISTS partners (user_id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, percent REAL, status TEXT DEFAULT 'active', payout_details TEXT, note TEXT, created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS partner_promos (id INTEGER PRIMARY KEY AUTOINCREMENT, partner_id INTEGER NOT NULL, code TEXT UNIQUE NOT NULL, discount_pct REAL, trial_days INTEGER,
      valid_until TEXT, max_uses INTEGER, active INTEGER DEFAULT 1, note TEXT, created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS partner_clicks (id INTEGER PRIMARY KEY AUTOINCREMENT, partner_id INTEGER, promo_id INTEGER, at TEXT DEFAULT (datetime('now')), ip TEXT, ua TEXT, ref TEXT);
    CREATE INDEX IF NOT EXISTS partner_clicks_p ON partner_clicks(partner_id, at);
    CREATE TABLE IF NOT EXISTS partner_refs (client_id INTEGER PRIMARY KEY, partner_id INTEGER NOT NULL, via TEXT, promo_id INTEGER, discount_pct REAL, trial_days INTEGER,
      discount_payment_id INTEGER, suspect TEXT, at TEXT DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS partner_refs_p ON partner_refs(partner_id);
    CREATE TABLE IF NOT EXISTS client_payments (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, request_id INTEGER, product TEXT, tariff TEXT, amount REAL NOT NULL,
      kind TEXT DEFAULT 'period', start_at TEXT, days INTEGER, units_total INTEGER, units_used INTEGER DEFAULT 0, done_at TEXT, discount_pct REAL,
      status TEXT DEFAULT 'ok', refunded_at TEXT, refund_note TEXT, note TEXT, by TEXT, created_at TEXT DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS client_payments_u ON client_payments(user_id);
    CREATE TABLE IF NOT EXISTS partner_commissions (id INTEGER PRIMARY KEY AUTOINCREMENT, payment_id INTEGER UNIQUE NOT NULL, partner_id INTEGER NOT NULL, client_id INTEGER NOT NULL,
      percent REAL NOT NULL, amount REAL NOT NULL, status TEXT DEFAULT 'active', frozen_earned REAL, created_at TEXT DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS partner_comm_p ON partner_commissions(partner_id);
    CREATE TABLE IF NOT EXISTS partner_payouts (id INTEGER PRIMARY KEY AUTOINCREMENT, partner_id INTEGER NOT NULL, amount REAL NOT NULL, details TEXT, status TEXT DEFAULT 'requested',
      admin_note TEXT, created_at TEXT DEFAULT (datetime('now')), done_at TEXT, by TEXT);`);
  try { db.exec('ALTER TABLE users ADD COLUMN promo_trial_days INTEGER'); } catch {}
  for (const q of ['ALTER TABLE partner_refs ADD COLUMN expired_at TEXT', 'ALTER TABLE partners ADD COLUMN offer_version TEXT', 'ALTER TABLE partners ADD COLUMN offer_at TEXT', 'ALTER TABLE partners ADD COLUMN offer_ip TEXT']) { try { db.exec(q); } catch {} }
  try { db.exec('ALTER TABLE partner_refs ADD COLUMN first_pay_at TEXT'); } catch {}

  // ---------- settings ----------
  const S = k => { const r = db.prepare('SELECT v FROM partner_settings WHERE k=?').get(k); return r ? Number(r.v) : DEF[k]; };
  const setS = (k, v) => db.prepare('INSERT INTO partner_settings (k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, String(v));

  // accrual term per client: months_limit calendar months from binding (partner_refs.at); 0 = unlimited.
  // expired_at is a derived mark: set when the term has passed, cleared if the term is extended in settings.
  function expireRefs() {
    const lim = S('months_limit');
    try {
      if (!(lim > 0)) return db.prepare('UPDATE partner_refs SET expired_at=NULL WHERE expired_at IS NOT NULL').run().changes;
      const a = db.prepare("UPDATE partner_refs SET expired_at=datetime('now') WHERE expired_at IS NULL AND first_pay_at IS NOT NULL AND datetime(first_pay_at, '+' || ? || ' months') <= datetime('now')").run(lim).changes;
      const b = db.prepare("UPDATE partner_refs SET expired_at=NULL WHERE expired_at IS NOT NULL AND (first_pay_at IS NULL OR datetime(first_pay_at, '+' || ? || ' months') > datetime('now'))").run(lim).changes;
      return a + b;
    } catch (e) { console.error('[partners] expireRefs', e.message); return 0; }
  }
  const termEnd = at => { const lim = S('months_limit'); if (!(lim > 0)) return null; const d = new Date(ts(at)); d.setUTCMonth(d.getUTCMonth() + lim); return d; };
  setInterval(expireRefs, 3600e3).unref(); setTimeout(expireRefs, 5000).unref();

  // ---------- codes ----------
  const ABC = 'abcdefghjkmnpqrstuvwxyz23456789';
  const rnd = (n, abc = ABC) => Array.from(crypto.randomBytes(n), b => abc[b % abc.length]).join('');
  const LINK_RE = /^[a-z0-9][a-z0-9-]{2,23}$/, PROMO_RE = /^[A-Z0-9]{4,20}$/;
  const newLinkCode = () => { for (;;) { const c = rnd(6); if (!db.prepare('SELECT 1 FROM partners WHERE code=?').get(c)) return c; } };
  const newPromoCode = () => { for (;;) { const c = 'ALP' + rnd(5, 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'); if (!db.prepare('SELECT 1 FROM partner_promos WHERE code=?').get(c)) return c; } };
  const partnerOf = uid => db.prepare('SELECT * FROM partners WHERE user_id=?').get(uid);
  const pct = p => p && p.percent != null ? Number(p.percent) : S('percent');
  const promoDiscount = pr => pr.discount_pct != null ? Number(pr.discount_pct) : S('promo_discount');
  const promoTrial = pr => 0;   // everyone gets the standard trial; a partner promo code only gives a discount on the first payment (bonus trial disabled for new activations; already granted users.promo_trial_days are left untouched)
  const promoUses = id => db.prepare('SELECT count(*) n FROM partner_refs WHERE promo_id=?').get(id).n;
  // promo code usable right now (or the reason text why it cannot be used)
  function findPromo(code) {
    const c = String(code || '').trim().toUpperCase(); if (!c) return { none: true };
    const pr = db.prepare('SELECT * FROM partner_promos WHERE code=?').get(c);
    if (!pr) return { error: 'Промокод не найден. Проверьте написание.' };
    const p = partnerOf(pr.partner_id);
    if (!pr.active || !p || p.status !== 'active') return { error: 'Промокод больше не действует.' };
    if (pr.valid_until && today() > pr.valid_until) return { error: 'Срок действия промокода закончился.' };
    if (pr.max_uses && promoUses(pr.id) >= pr.max_uses) return { error: 'Промокод уже использован максимальное число раз.' };
    return { promo: pr, partner: p };
  }

  // ---------- referral cookie ----------
  const sign = o => { const p = Buffer.from(JSON.stringify(o)).toString('base64url'); return p + '.' + crypto.createHmac('sha256', SECRET).update('ref' + p).digest('base64url').slice(0, 22); };
  const unsign = c => { try { const [p, s] = String(c || '').split('.'); if (!p || !s || crypto.createHmac('sha256', SECRET).update('ref' + p).digest('base64url').slice(0, 22) !== s) return null; const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.t + S('cookie_days') * DAY > Date.now() ? o : null; } catch { return null; } };
  const ipHash = req => crypto.createHash('sha256').update(String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim() + 'pt').digest('hex').slice(0, 16);

  // ---------- client binding ----------
  // the first binding is kept; self-referral is not allowed; admins and test accounts are not bound
  function bind(client, partnerId, via, promo, req) {
    if (!client || !partnerId || client.id === partnerId || isAdmin(client)) return { ok: false, error: client && client.id === partnerId ? 'Нельзя применить свой собственный промокод.' : 'Нельзя привязать' };
    const ex = db.prepare('SELECT * FROM partner_refs WHERE client_id=?').get(client.id);
    if (ex) return { ok: false, exists: ex, error: 'Вы уже пришли по приглашению партнёра — промокод не нужен.' };
    const p = partnerOf(partnerId); if (!p || p.status !== 'active') return { ok: false, error: 'Партнёр не активен' };
    const owner = db.prepare('SELECT * FROM users WHERE id=?').get(partnerId);
    // suspicious: same address as the partner (login from one device) - bind but flag for the admin
    let suspect = null;
    const ip = req ? String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
    if (owner && ip && owner.last_ip === ip) suspect = 'тот же IP, что у партнёра';
    const paidBefore = db.prepare("SELECT count(*) n FROM client_payments WHERE user_id=? AND status='ok'").get(client.id).n;
    db.prepare('INSERT INTO partner_refs (client_id, partner_id, via, promo_id, discount_pct, trial_days, suspect) VALUES (?,?,?,?,?,?,?)')
      .run(client.id, partnerId, via, promo ? promo.id : null, promo && !paidBefore ? promoDiscount(promo) : null, promo ? promoTrial(promo) : null, suspect);
    if (promo && promoTrial(promo) > 0) db.prepare('UPDATE users SET promo_trial_days=? WHERE id=?').run(promoTrial(promo), client.id);
    // admins get only suspicious bindings (regular ones are visible in /admin/partners); test @example.com addresses are skipped silently
    if (suspect && !TEST(client.email)) tgNotify(`Партнёрка: клиент ${client.email} привязан к партнёру ${owner ? owner.email : partnerId} (${via === 'promo' ? 'промокод ' + promo.code : via === 'link' ? 'по ссылке /r/' + p.code : via})${suspect ? '\n⚠️ ' + suspect : ''}`).catch(() => {});
    return { ok: true };
  }
  const refOf = uid => db.prepare('SELECT r.*, p.code pcode, pr.code promo FROM partner_refs r LEFT JOIN partners p ON p.user_id=r.partner_id LEFT JOIN partner_promos pr ON pr.id=r.promo_id WHERE r.client_id=?').get(uid);
  // by referral cookie: only new cabinets (created after the click), no later than 3 days after creation
  function bindFromCookie(req, u) {
    const c = unsign(req.cookies && req.cookies.al_ref); if (!c || !u) return null;
    const created = ts(u.created_at);
    if (created < c.t - 120e3 || Date.now() - created > 3 * DAY) return null;
    if (db.prepare('SELECT 1 FROM partner_refs WHERE client_id=?').get(u.id)) return null;
    let promo = null;
    if (c.pr) { const f = findPromo(c.pr); if (f.promo && f.promo.partner_id === c.p) promo = f.promo; }
    return bind(u, c.p, promo ? 'promo' : 'link', promo, req);
  }

  // ---------- money: how much has been spent ----------
  function earnedFrac(pay, now = Date.now()) {
    if (pay.kind === 'service') return pay.done_at ? 1 : 0;
    const start = ts(pay.start_at || pay.created_at), days = Number(pay.days) || 0;
    const ended = days > 0 && now >= start + days * DAY;
    if (pay.kind === 'usage') { if (ended) return 1; const t = Number(pay.units_total) || 0; return t ? Math.max(0, Math.min(1, (Number(pay.units_used) || 0) / t)) : 0; }
    if (!days) return 1;
    return Math.max(0, Math.min(1, Math.floor((now - start) / DAY) / days));   // by full elapsed days
  }
  function commState(c, pay) {
    if (c.status === 'cancelled') { const e = r2(c.frozen_earned || 0); return { earned: e, pending: 0, cancelled: r2(c.amount - e), st: 'cancelled' }; }
    const e = r2(c.amount * earnedFrac(pay)); return { earned: e, pending: r2(c.amount - e), cancelled: 0, st: e >= c.amount ? 'available' : e > 0 ? 'partial' : 'pending' };
  }
  const CST = { pending: ['В ожидании', 'o'], partial: ['Частично доступно', 'b'], available: ['Доступно', 'g'], cancelled: ['Отменено', 'r'] };
  const cBadge = s => `<span class="badge ${CST[s][1]}">${CST[s][0]}</span>`;
  function commissions(where, ...args) {
    return db.prepare(`SELECT c.*, p.product, p.tariff, p.amount pay_amount, p.kind, p.start_at, p.days, p.units_total, p.units_used, p.done_at, p.created_at pay_created, p.status pay_status, u.email client_email, u.company client_company
      FROM partner_commissions c JOIN client_payments p ON p.id=c.payment_id LEFT JOIN users u ON u.id=c.client_id ${where} ORDER BY c.id DESC`).all(...args).map(c => ({ ...c, ...commState(c, c) }));
  }
  function totals(pid) {
    const cs = commissions('WHERE c.partner_id=?', pid);
    const t = { pending: 0, earned: 0, cancelled: 0, total: 0 };
    for (const c of cs) { t.pending += c.pending; t.earned += c.earned; t.cancelled += c.cancelled; if (c.status !== 'cancelled') t.total += c.amount; }
    const po = db.prepare("SELECT coalesce(sum(CASE WHEN status='paid' THEN amount END),0) paid, coalesce(sum(CASE WHEN status='requested' THEN amount END),0) req FROM partner_payouts WHERE partner_id=?").get(pid);
    t.paid = po.paid; t.requested = po.req; t.available = r2(t.earned - po.paid - po.req);
    for (const k of Object.keys(t)) t[k] = r2(t[k]);
    return { t, cs };
  }

  // client payment: recorded by the admin; if the client is bound to a partner - accrual
  function recordPayment(f, by) {
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(f.user_id); if (!u) return { ok: false, error: 'Клиент не найден' };
    const amount = r2(f.amount); if (!(amount > 0)) return { ok: false, error: 'Сумма должна быть больше нуля' };
    if (f.request_id && db.prepare('SELECT 1 FROM client_payments WHERE request_id=?').get(f.request_id)) return { ok: false, error: 'По этой заявке оплата уже записана' };
    const kind = KIND[f.kind] ? f.kind : 'period';
    const start = /^\d{4}-\d{2}-\d{2}$/.test(f.start_at || '') ? f.start_at : today();
    const days = kind === 'service' ? 0 : Math.max(0, Math.min(1100, Math.round(Number(f.days) || 0))) || (kind === 'period' ? 30 : 0);
    const ref = refOf(u.id);
    const disc = ref && ref.discount_pct && !ref.discount_payment_id ? ref.discount_pct : null;
    const id = db.prepare('INSERT INTO client_payments (user_id, request_id, product, tariff, amount, kind, start_at, days, units_total, units_used, done_at, discount_pct, note, by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(u.id, f.request_id || null, f.product || null, f.tariff || null, amount, kind, start, days, kind === 'usage' ? Math.max(1, Math.round(Number(f.units_total) || 1)) : null, 0, kind === 'service' && f.done ? new Date().toISOString() : null, disc, String(f.note || '').slice(0, 300) || null, by || null).lastInsertRowid;
    if (disc) db.prepare('UPDATE partner_refs SET discount_payment_id=? WHERE client_id=?').run(id, u.id);
    let comm = null, expired = false;
    if (ref) {
      if (!ref.first_pay_at) db.prepare('UPDATE partner_refs SET first_pay_at=? WHERE client_id=?').run(start + ' 12:00:00', u.id);   // the accrual term runs from the first payment
      expireRefs();
      const p = partnerOf(ref.partner_id);
      const fresh = db.prepare('SELECT expired_at FROM partner_refs WHERE client_id=?').get(u.id);
      const inTime = !(fresh && fresh.expired_at);
      if (p && p.status === 'active' && !inTime) expired = true;
      if (p && p.status === 'active' && inTime) {
        const percent = pct(p); comm = r2(amount * percent / 100);
        db.prepare('INSERT INTO partner_commissions (payment_id, partner_id, client_id, percent, amount) VALUES (?,?,?,?,?)').run(id, ref.partner_id, u.id, percent, comm);
      }
    }
    return { ok: true, id, commission: comm, discount: disc, expired };
  }
  // refund: accrual is cancelled; the already spent part stays with the partner unless "cancel all" is checked
  function refund(payId, full, note, by) {
    const pay = db.prepare('SELECT * FROM client_payments WHERE id=?').get(payId); if (!pay || pay.status !== 'ok') return false;
    db.prepare("UPDATE client_payments SET status='refunded', refunded_at=datetime('now'), refund_note=? WHERE id=?").run(String(note || '').slice(0, 300) || (full ? 'полный возврат' : 'возврат остатка'), payId);
    const c = db.prepare('SELECT * FROM partner_commissions WHERE payment_id=?').get(payId);
    if (c && c.status === 'active') db.prepare("UPDATE partner_commissions SET status='cancelled', frozen_earned=? WHERE id=?").run(full ? 0 : r2(c.amount * earnedFrac(pay)), c.id);
    return true;
  }

  // ---------- shared pieces ----------
  const CSS = `<style>
  .pt-link{display:flex;gap:8px;align-items:stretch;flex-wrap:wrap}.pt-link input{flex:1 1 260px;font-weight:700;font-size:16px;color:#0a1a3f;background:#f5f8fd}
  .pt-codes{display:flex;flex-wrap:wrap;gap:10px;margin-top:6px}.pt-code{display:flex;align-items:center;gap:10px;border:1px dashed #9fbbe6;background:#f5f9ff;border-radius:12px;padding:8px 10px 8px 14px}
  .pt-code b{font-size:18px;letter-spacing:.06em;color:#0a1a3f}.pt-code small{color:#5d6b85;display:block;font-size:12.5px}
  .pt-cp{border:0;background:#0a5bd8;color:#fff;border-radius:9px;padding:8px 12px;font-weight:700;cursor:pointer;font:inherit;font-size:13.5px}.pt-cp.ok{background:#12a660}
  .pt-texts{display:grid;gap:12px}.pt-text{border:1px solid #e3e8f2;border-radius:14px;padding:14px 16px;background:#fff}.pt-text h4{margin:0 0 8px;font-size:15px;color:#0a1a3f;display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap}
  .pt-text pre{white-space:pre-wrap;font:inherit;font-size:14.5px;line-height:1.55;margin:0;color:#24324d;background:#f7f9fc;border-radius:10px;padding:12px}
  .pt-banners{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.pt-banners a{display:block;border:1px solid #e3e8f2;border-radius:12px;overflow:hidden;background:#f5f8fd;text-decoration:none;color:#24324d;font-size:13px}
  .pt-banners img{display:block;width:100%;height:150px;object-fit:contain;background:#0a1a3f}.pt-banners span{display:block;padding:8px 10px}
  .pt-kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:18px}.pt-kpis .tile .v{font-size:24px}.pt-kpis .tile small{color:#5d6b85;font-size:12.5px}
  .pt-kpis .tile.g .v{color:#0c8a4e}.pt-kpis .tile.o .v{color:#b86e00}
  .pt-rules{margin:0;padding-left:20px;line-height:1.7;color:#24324d}
  .pt-join{display:grid;grid-template-columns:1.2fr .8fr;gap:16px;align-items:stretch}.pt-join .card{margin:0}
  .pt-inline{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end}.pt-inline>div{min-width:110px}.pt-inline input,.pt-inline select{margin:0}
  .pt-mini{font-size:12.5px;color:#5d6b85}
  td .pt-inline{flex-wrap:nowrap}
  @media(max-width:900px){.pt-kpis{grid-template-columns:1fr 1fr}.pt-banners{grid-template-columns:1fr 1fr}.pt-join{grid-template-columns:1fr}}
  @media(max-width:520px){.pt-banners{grid-template-columns:1fr}.pt-code{width:100%;justify-content:space-between}td .pt-inline{flex-wrap:wrap}}
  </style>`;
  const COPY_JS = `<script>document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('[data-copy]');if(!b)return;e.preventDefault();var v=b.getAttribute('data-copy');if(v.charAt(0)==='#'){var el=document.querySelector(v);v=el?(el.value||el.textContent):''}
  var done=function(){var t=b.textContent;b.classList.add('ok');b.textContent='Скопировано';setTimeout(function(){b.classList.remove('ok');b.textContent=t},1600)};
  if(navigator.clipboard&&window.isSecureContext){navigator.clipboard.writeText(v).then(done,function(){fb()})}else fb();
  function fb(){var ta=document.createElement('textarea');ta.value=v;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy');done()}catch(x){}document.body.removeChild(ta)}});</script>`;
  const flash = (t, cls = 'ok') => `<div class="lk-flash ${cls}">${cls === 'ok' ? '✓' : 'ℹ️'} ${t}</div>`;
  const maskEmail = e => { e = String(e || ''); if (/@telegram\.alparta$/.test(e)) return 'вход через Telegram'; const [a, d] = e.split('@'); return (a || '').slice(0, 2) + '***@' + (d || ''); };
  const linkUrl = p => BASE_URL.replace(/^https?:\/\//, '') + '/r/' + p.code;
  const prodName = (p, t) => p ? pname(p) + (t && tname(p, t) && tname(p, t) !== t ? ', «' + tname(p, t) + '»' : t ? ', ' + t : '') : '—';
  const howEarned = c => c.kind === 'service' ? (c.done_at ? 'услуга оказана ' + d10(c.done_at) : 'после оказания услуги') : c.kind === 'usage' ? `${Number(c.units_used || 0)} из ${Number(c.units_total || 0)} ед., до ${d10(new Date(ts(c.start_at) + c.days * DAY).toISOString())}` : `${Math.min(c.days, Math.max(0, Math.floor((Date.now() - ts(c.start_at)) / DAY)))} из ${c.days} дн. с ${d10(c.start_at)}`;

  const TEXTS = (link, promo, disc, trial) => [
    ['Пост в канал или сообщество магазинов', `Кто продаёт автозапчасти — посмотрите ALPARTA.\n\nЭто набор сервисов для магазина:\n— ИИ-консультант на сайт и в Telegram: подбирает детали по машине и VIN и показывает ваши цены и наличие;\n— проценка прайса: где вы дороже рынка и где теряете маржу;\n— база запчастей с кроссами и применяемостью, по API и в кабинете.\n\nКонсультант можно включить бесплатно и проверить на своём сайте.${promo ? `\n\nПо промокоду ${promo}: скидка ${disc}% на первую оплату.` : ''}\n\n${link}`],
    ['Короткое сообщение в чат', `Магазинам запчастей: ИИ-консультант на сайт, проценка прайса и база кроссов — ALPARTA. Консультант можно попробовать бесплатно.${promo ? ` Промокод ${promo} — скидка ${disc}% на первую оплату.` : ''} ${link}`],
    ['Для владельцев бизнеса: бот-автопилот', `Если вы тратите время на правки сайта, 1С и отчёты — есть бот-автопилот от ALPARTA. Пишете ему в Telegram как сотруднику: он правит сайт, заводит накладные в 1С, делает SEO-страницы и присылает отчёты. 10 000 ₽ в месяц вместо программиста и контент-менеджера.${promo ? `\n\nПромокод ${promo} — скидка ${disc}% на первый месяц.` : ''}\n\n${link}`],
  ];
  const BANNERS = [['banner-1200x630.png', 'Для поста, 1200×630'], ['banner-1080x1080.png', 'Квадрат, 1080×1080'], ['banner-1080x1920.png', 'Для сторис, 1080×1920']];

  // ---------- partner cabinet ----------
  function partnerPage(req) {
    const u = req.user, p = partnerOf(u.id);
    const q = req.query;
    const msg = (q.ok ? flash(esc(q.ok)) : '') + (q.err ? flash(esc(q.err), 'err') : '') + (q.welcome ? flash('Кабинет создан. Нажмите «Стать партнёром» — ссылка и промокод появятся сразу.') : '');
    if (!p) {
      return CSS + msg + `<div class=lk-ph><div><h2>Партнёрская программа</h2><p class=muted>Рекомендуйте ALPARTA магазинам и бизнесу — получайте ${S('percent')}% с их оплат.</p></div></div>
      <div class=pt-join><div class=card><h3>Как это работает</h3><ol class=pt-rules>
        <li>Получаете свою ссылку <b>${esc(BASE_URL.replace(/^https?:\/\//, ''))}/r/…</b> и промокод.</li>
        <li>Участники вашего сообщества получают скидку ${S('promo_discount')}% на первую оплату (пробный период у всех стандартный, 3 дня).</li>
        <li>С каждой оплаты приведённого клиента вам начисляется ${S('percent')}%. Начисление становится доступным по мере того, как клиент использует оплаченный период.</li>
        <li>Выплата по заявке от ${rub(S('min_payout'))}.</li></ol>
        <p class=muted style=margin-bottom:0>Подробно — на странице <a href=/partners target=_blank>alparta.ru/partners</a>.</p></div>
        <div class=card style="display:flex;flex-direction:column;justify-content:center;gap:12px"><h3 style=margin:0>Стать партнёром</h3><p class=muted style=margin:0>Одна кнопка — и ссылка с промокодом готовы. Договор и реквизиты понадобятся только для выплаты.</p>
        <form method=post action=/lk/partners/join><label style="display:flex;gap:8px;font-weight:500;align-items:flex-start"><input type=checkbox name=agree value=1 required style=margin-top:4px><span>Принимаю <a href=/partners/oferta target=_blank>условия оферты партнёра</a></span></label><button class="btn grad lg" style=width:100%;margin-top:10px>Стать партнёром</button></form></div></div>`;
    }
    expireRefs();
    const { t, cs } = totals(u.id);
    const promos = db.prepare('SELECT * FROM partner_promos WHERE partner_id=? ORDER BY id').all(u.id);
    const live = promos.filter(x => x.active && (!x.valid_until || today() <= x.valid_until));
    const main = live[0];
    const link = 'https://' + linkUrl(p);
    const clicks = db.prepare('SELECT count(*) n, count(DISTINCT ip) v FROM partner_clicks WHERE partner_id=?').get(u.id);
    const clicks30 = db.prepare("SELECT count(*) n FROM partner_clicks WHERE partner_id=? AND at >= datetime('now','-30 days')").get(u.id).n;
    const refs = db.prepare('SELECT r.*, us.email, us.company, us.email_verified, us.created_at ucreated, pr.code promo FROM partner_refs r JOIN users us ON us.id=r.client_id LEFT JOIN partner_promos pr ON pr.id=r.promo_id WHERE r.partner_id=? ORDER BY r.at DESC').all(u.id);
    const payBy = {}; for (const c of cs) { const x = payBy[c.client_id] || (payBy[c.client_id] = { sum: 0, comm: 0, n: 0 }); if (c.pay_status === 'ok') { x.sum += c.pay_amount; x.n++; } x.comm += c.status === 'cancelled' ? c.earned : c.amount; }
    const paying = Object.values(payBy).filter(x => x.n).length;
    const payouts = db.prepare('SELECT * FROM partner_payouts WHERE partner_id=? ORDER BY id DESC').all(u.id);
    const open = payouts.find(x => x.status === 'requested');
    const minP = S('min_payout');
    const PST = { requested: ['Заявка принята', 'o'], paid: ['Выплачено', 'g'], rejected: ['Отклонена', 'r'] };
    const T = TEXTS(link, main && main.code, main ? promoDiscount(main) : 0, main ? promoTrial(main) : 0);
    return CSS + msg + `<div class=lk-ph><div><h2>Партнёрская программа</h2><p class=muted>Ваш процент — <b>${pct(p)}%</b> с оплат приведённых клиентов. Начисления становятся доступными по мере расхода оплаченного периода.</p></div><div class=lk-ph-r><a class="btn ghost sm" href=/partners target=_blank>Условия программы</a></div></div>
    ${p.status !== 'active' ? flash('Партнёрство приостановлено. Новые клиенты не привязываются. Напишите нам, если это ошибка.', 'err') : ''}
    <div class=pt-kpis>
      <div class="tile o"><div class=k>В ожидании</div><div class=v>${rub(t.pending)}</div><small>клиент ещё не израсходовал оплату</small></div>
      <div class="tile g"><div class=k>Доступно</div><div class=v>${rub(Math.max(0, t.available))}</div><small>можно запросить выплату</small></div>
      <div class=tile><div class=k>Выплачено</div><div class=v>${rub(t.paid)}</div><small>${t.requested ? 'ещё в заявке: ' + rub(t.requested) : 'за всё время'}</small></div>
      <div class=tile><div class=k>Клиенты</div><div class=v>${refs.length}</div><small>платят: ${paying} · переходов: ${clicks.n}</small></div>
    </div>
    <div class=lk-two style=margin-top:0>
      <div class=card><h3>Ваша ссылка</h3><div class=pt-link><input id=pt-link value="${esc(link)}" readonly onclick=this.select()><button class=pt-cp data-copy="#pt-link">Копировать</button></div>
        <p class=pt-mini style=margin-bottom:0>Кто перейдёт по ссылке и создаст кабинет в течение ${S('cookie_days')} дней, закрепляется за вами. Можно вести на любую страницу: добавьте в конец <code>?to=/autopilot</code> или <code>?to=/abcp</code>.</p>
        <details style=margin-top:10px><summary class=pt-mini>Изменить адрес ссылки</summary><form method=post action=/lk/partners/code class=pt-inline style=margin-top:8px><div style=flex:1><label>Адрес после /r/</label><input name=code value="${esc(p.code)}" pattern="[a-z0-9][a-z0-9\\-]{2,23}" title="3–24 символа: латиница в нижнем регистре, цифры, дефис" required></div><button class="btn ghost sm">Сохранить</button></form><p class=pt-mini>Старая ссылка перестанет работать.</p></details></div>
      <div class=card><h3>Промокоды</h3>${live.length ? `<div class=pt-codes>${live.map(x => `<div class=pt-code><div><b>${esc(x.code)}</b><small>−${promoDiscount(x)}% на первую оплату${x.valid_until ? ' · до ' + d10(x.valid_until) : ''}${x.max_uses ? ' · ' + promoUses(x.id) + ' из ' + x.max_uses : ''}</small></div><button class=pt-cp data-copy="${esc(x.code)}">Копировать</button></div>`).join('')}</div>` : '<p class=muted>Действующих промокодов нет.</p>'}
        <p class=pt-mini>Клиент вводит промокод при регистрации или при запросе счёта. Ссылка с промокодом сразу: <code>${esc(linkUrl(p))}?promo=${esc(main ? main.code : 'КОД')}</code></p>
        ${promos.length < 5 ? `<details><summary class=pt-mini>Добавить свой промокод</summary><form method=post action=/lk/partners/promo class=pt-inline style=margin-top:8px><div style=flex:1><label>Промокод</label><input name=code maxlength=20 placeholder="Например, AUTOCLUB" pattern="[A-Za-z0-9]{4,20}" title="4–20 латинских букв и цифр" required style=text-transform:uppercase></div><button class="btn ghost sm">Добавить</button></form><p class=pt-mini>Условия по коду такие же, как у основного. Другие условия — по договорённости с нами.</p></details>` : ''}</div>
    </div>
    <div class=card style=margin-top:18px><h3>Готовые тексты для поста</h3><p class=muted style=margin-top:0>Ссылка и промокод уже вставлены. Поправьте под свою аудиторию — главное, чтобы ссылка осталась.</p>
      <div class=pt-texts>${T.map(([h, x], i) => `<div class=pt-text><h4>${h}<button class=pt-cp data-copy="#pt-t${i}">Копировать</button></h4><pre id=pt-t${i}>${esc(x)}</pre></div>`).join('')}</div></div>
    <div class=card><h3>Баннеры</h3><p class=muted style=margin-top:0>Нажмите, чтобы открыть в полном размере и сохранить. Промокод и ссылку добавьте в текст поста.</p>
      <div class=pt-banners>${BANNERS.map(([f, n]) => `<a href=/pbanners/${f} target=_blank download><img src=/pbanners/${f} alt="${n}" loading=lazy><span>⬇ ${n}</span></a>`).join('')}</div></div>
    <div class=card><h3>Переходы, регистрации, оплаты</h3><div class=pt-kpis style=margin-bottom:12px><div class=tile><div class=k>Переходы</div><div class=v>${clicks.n}</div><small>уникальных: ${clicks.v} · за 30 дней: ${clicks30}</small></div><div class=tile><div class=k>Регистрации</div><div class=v>${refs.length}</div><small>подтвердили почту: ${refs.filter(r => r.email_verified).length}</small></div><div class=tile><div class=k>Платят</div><div class=v>${paying}</div><small>оплат: ${cs.filter(c => c.pay_status === 'ok').length}</small></div><div class=tile><div class=k>Начислено всего</div><div class=v>${rub(t.total)}</div><small>${t.cancelled ? 'отменено возвратами: ' + rub(t.cancelled) : 'без возвратов'}</small></div></div>
      ${refs.length ? `<div class=tw><table><tr><th>Клиент</th><th>Пришёл</th><th>Как</th><th>Оплаты</th><th>Ваше начисление</th></tr>${refs.map(r => { const x = payBy[r.client_id]; return `<tr><td>${esc(maskEmail(r.email))}${r.email_verified ? '' : ' <span class="badge gray">не подтвердил почту</span>'}</td><td>${d10(r.at)}${r.expired_at ? '<div class=pt-mini>закрепление завершено</div>' : ''}</td><td>${r.via === 'promo' ? 'промокод ' + esc(r.promo || '') : r.via === 'link' ? 'по ссылке' : 'вручную'}</td><td>${x && x.n ? rub(x.sum) : '<span class=muted>пока нет</span>'}</td><td>${x ? rub(x.comm) : '—'}</td></tr>`; }).join('')}</table></div>` : '<div class=lk-empty><div>🤝</div><p>Пока никто не пришёл. Поделитесь ссылкой или промокодом — клиенты появятся здесь.</p></div>'}</div>
    <div class=card><h3>Начисления</h3>${cs.length ? `<div class=tw><table><tr><th>Дата оплаты</th><th>Клиент</th><th>Услуга</th><th>Оплата</th><th>${'%'}</th><th>Начисление</th><th>Израсходовано</th><th>Статус</th></tr>${cs.map(c => `<tr><td>${d10(c.start_at || c.pay_created)}</td><td>${esc(maskEmail(c.client_email))}</td><td>${esc(prodName(c.product, c.tariff))}<div class=pt-mini>${KIND[c.kind] || ''}</div></td><td>${rub(c.pay_amount)}</td><td>${c.percent}%</td><td><b>${rub(c.amount)}</b>${c.status === 'cancelled' && c.earned ? `<div class=pt-mini>осталось ${rub(c.earned)}</div>` : ''}</td><td>${c.status === 'cancelled' ? 'возврат' : howEarned(c)}<div class=pt-mini>доступно ${rub(c.earned)}</div></td><td>${cBadge(c.st)}</td></tr>`).join('')}</table></div>` : '<p class=muted style=margin:0>Начислений пока нет. Они появятся после первой оплаты приведённого клиента.</p>'}</div>
    <div class=card id=payout><h3>Выплата</h3>
      ${open ? `<p>Заявка на <b>${rub(open.amount)}</b> от ${fmtDate(open.created_at)} принята — выплатим и отметим здесь.</p>` : t.available >= minP ? `<form method=post action=/lk/partners/payout><div class=row><div><label>Сумма, ₽</label><input name=amount type=number min=${minP} max=${Math.floor(t.available)} step=1 value=${Math.floor(t.available)} required></div><div><label>Куда выплатить</label><input name=details maxlength=300 required value="${esc(p.payout_details || '')}" placeholder="Реквизиты ИП/самозанятого или как с вами связаться"></div></div><div class=lk-form-f><button class="btn grad">Запросить выплату</button><span class=muted>Минимум ${rub(minP)}. Выплачиваем вручную, обычно в течение 5 рабочих дней.</span></div></form>` : `<p class=muted style=margin:0>Выплату можно запросить, когда доступно не меньше ${rub(minP)}. Сейчас доступно ${rub(Math.max(0, t.available))}.</p>`}
      ${payouts.length ? `<div class=tw style=margin-top:12px><table><tr><th>Дата</th><th>Сумма</th><th>Статус</th><th>Комментарий</th></tr>${payouts.map(x => `<tr><td>${fmtDate(x.created_at)}</td><td>${rub(x.amount)}</td><td><span class="badge ${PST[x.status][1]}">${PST[x.status][0]}</span>${x.done_at ? `<div class=pt-mini>${fmtDate(x.done_at)}</div>` : ''}</td><td>${esc(x.admin_note || '')}</td></tr>`).join('')}</table></div>` : ''}</div>
    <div class=card><h3>Как считаются начисления</h3><ul class=pt-rules>
      <li><b>В ожидании</b> — клиент оплатил, но оплаченный период или пакет ещё не израсходован.</li>
      <li><b>Доступно</b> — деньги клиента израсходованы: подписка — частями по прошедшим дням периода, разовая услуга — когда она оказана, пакет — по расходу или по окончании срока.</li>
      <li><b>Отменено</b> — клиент вернул деньги. Уже израсходованная до возврата часть остаётся у вас.</li>
      <li>Себя привести нельзя. Клиент закрепляется за первым партнёром, по чьей ссылке или промокоду пришёл.</li>
      <li>Полные условия — в <a href=/partners/oferta target=_blank>оферте партнёра</a>${p.offer_at ? ` (вы приняли её ${d10(p.offer_at)}, версия ${esc(p.offer_version || '')})` : ''}.</li></ul></div>
    ${COPY_JS}`;
  }

  // ---------- admin ----------
  const PST = { requested: ['Ждёт выплаты', 'o'], paid: ['Выплачено', 'g'], rejected: ['Отклонена', 'r'] };
  const adminNav = act => `<div class=lk-filters style="gap:8px">${[['/admin/partners', 'Партнёры'], ['/admin/partners/payments', 'Оплаты и начисления'], ['/admin/partners/payouts', 'Заявки на выплату'], ['/admin/partners/settings', 'Настройки']].map(([h, t]) => `<a class="btn ${act === h ? '' : 'ghost '}sm" href=${h}>${t}</a>`).join('')}</div>`;
  const back = (res, url, ok, err) => res.redirect(url + (url.includes('?') ? '&' : '?') + (ok ? 'ok=' + encodeURIComponent(ok) : 'err=' + encodeURIComponent(err)));
  const amsg = q => (q.ok ? flash(esc(q.ok)) : '') + (q.err ? flash(esc(q.err), 'err') : '');
  const userLink = (id, email) => `<a href=/admin/u/${id}>${esc(email || ('#' + id))}</a>`;
  function promoForm(x, pid) {
    const v = (k, d) => x && x[k] != null ? esc(x[k]) : d;
    return `<form method=post action=${x ? '/admin/partners/promo/' + x.id : '/admin/partners/' + pid + '/promo'} class=pt-inline>
      <div><label>Код</label><input name=code value="${v('code', '')}" placeholder="авто" maxlength=20 style="width:140px;text-transform:uppercase"></div>
      <div><label>Скидка, %</label><input name=discount_pct type=number min=0 max=100 step=1 value="${v('discount_pct', '')}" placeholder="${S('promo_discount')}" style=width:90px></div>
      <div><label>Пробный, дн.</label><input name=trial_days type=number min=0 max=365 value="${v('trial_days', '')}" placeholder="${S('promo_trial')}" style=width:90px></div>
      <div><label>Действует до</label><input name=valid_until type=date value="${v('valid_until', '')}" style=width:150px></div>
      <div><label>Лимит</label><input name=max_uses type=number min=0 value="${v('max_uses', '')}" placeholder="без" style=width:80px></div>
      ${x ? `<div><label>Вкл.</label><select name=active style=width:80px><option value=1${x.active ? ' selected' : ''}>да</option><option value=0${x.active ? '' : ' selected'}>нет</option></select></div>` : ''}
      <button class="btn ${x ? 'ghost' : 'grad'} sm">${x ? 'Сохранить' : 'Создать'}</button></form>`;
  }
  const promoVals = b => ({
    discount_pct: b.discount_pct === '' || b.discount_pct == null ? null : Math.max(0, Math.min(100, Number(b.discount_pct) || 0)),
    trial_days: b.trial_days === '' || b.trial_days == null ? null : Math.max(0, Math.min(365, Math.round(Number(b.trial_days) || 0))),
    valid_until: /^\d{4}-\d{2}-\d{2}$/.test(b.valid_until || '') ? b.valid_until : null,
    max_uses: Number(b.max_uses) > 0 ? Math.round(Number(b.max_uses)) : null,
  });
  // payment block in the request card /admin/r/:id (inside the "Reply to client" form)
  function reqPayBox(r) {
    const pay = db.prepare('SELECT * FROM client_payments WHERE request_id=?').get(r.id);
    const ref = refOf(r.user_id), pu = ref ? db.prepare('SELECT email FROM users WHERE id=?').get(ref.partner_id) : null;
    const refLine = ref ? `<p class=pt-mini style="margin:6px 0">🤝 Клиент партнёра <a href=/admin/partners/${ref.partner_id}>${esc(pu ? pu.email : ref.partner_id)}</a> (${ref.via === 'promo' ? 'промокод ' + esc(ref.promo || '') : ref.via === 'link' ? 'по ссылке' : 'вручную'}).${ref.discount_pct && !ref.discount_payment_id ? ` <b>Положена скидка ${ref.discount_pct}% на первую оплату</b> — учтите в счёте.` : ''}</p>` : '';
    if (pay) { const c = db.prepare('SELECT * FROM partner_commissions WHERE payment_id=?').get(pay.id); return refLine + `<p class=pt-mini style="margin:6px 0">Оплата записана: <b>${rub(pay.amount)}</b>, ${KIND[pay.kind]}${pay.days ? ', ' + pay.days + ' дн. с ' + d10(pay.start_at) : ''}${pay.status === 'refunded' ? ' — <b>возврат</b>' : ''}${c ? `, партнёру ${c.percent}% = ${rub(c.amount)}` : ''}. <a href=/admin/partners/payments#p${pay.id}>Открыть</a></p>`; }
    let prod = r.product, tar = r.tariff;
    if (r.kind === 'invoice') { const txt = String(r.comment || ''); for (const p of ['consultant', 'data', 'store']) if (txt.startsWith(pname(p))) { prod = p; const t = (PLANS[p].items.find(t => txt.includes('«' + t.name + '»')) || {}).id; if (t) tar = t; } }
    const it = PLANS[prod] && PLANS[prod].items.find(t => t.id === tar), k = kindFor(prod, tar);
    const prods = [...PRODUCTS.map(p => [p.id, p.name]), ['hours', 'Работы (часы разработчика)'], ['other', 'Другое']];
    return refLine + `<div style="border:1px solid #e3e8f2;border-radius:12px;padding:10px 12px;margin-top:8px"><div class=pt-mini style=margin-bottom:4px>Записать оплату (нужно для партнёрских начислений и учёта). Заполните сумму и отметьте «Оплата получена».</div><div class=pt-inline>
      <div><label>Сумма, ₽</label><input name=pay_amount type=number min=0 step=0.01 value="${it && it.price ? Math.round(it.price * (ref && ref.discount_pct && !ref.discount_payment_id ? (100 - ref.discount_pct) / 100 : 1)) : ''}" style=width:120px></div>
      <div><label>Услуга</label><select name=pay_product>${prods.map(([id, n]) => `<option value=${id}${id === prod ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      <div><label>Тариф</label><input name=pay_tariff value="${esc(tar || '')}" style=width:100px></div>
      <div><label>Как расходуется</label><select name=pay_kind>${Object.entries(KIND).map(([id, n]) => `<option value=${id}${id === k.kind ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
      <div><label>Дней</label><input name=pay_days type=number min=0 value="${k.days}" style=width:80px title="30 — месяц, 365 — год"></div>
      <div><label>С даты</label><input name=pay_start type=date value="${today()}" style=width:150px></div></div></div>`;
  }

  // ---------- routes ----------
  function early(app) {
    // referral link click: /r/<link code> or /r/<promo code>, optional ?promo=CODE and ?to=/page
    app.get('/r/:code', (req, res) => {
      const raw = String(req.params.code || '').slice(0, 40);
      let p = db.prepare("SELECT * FROM partners WHERE code=? AND status='active'").get(raw.toLowerCase()), promo = null;
      if (!p) { const f = findPromo(raw); if (f.promo) { promo = f.promo; p = f.partner; } }
      if (p && req.query.promo) { const f = findPromo(req.query.promo); if (f.promo && f.promo.partner_id === p.user_id) promo = f.promo; }
      const to = typeof req.query.to === 'string' && /^\/[a-z0-9/_-]*$/i.test(req.query.to) && !req.query.to.startsWith('//') ? req.query.to : '/';
      if (!p) return res.redirect(to);
      const ua = String(req.headers['user-agent'] || '');
      if (!BOT_UA.test(ua)) {
        const ip = ipHash(req);
        if (!db.prepare("SELECT 1 FROM partner_clicks WHERE partner_id=? AND ip=? AND at >= datetime('now','-1 day')").get(p.user_id, ip))
          db.prepare('INSERT INTO partner_clicks (partner_id, promo_id, ip, ua, ref) VALUES (?,?,?,?,?)').run(p.user_id, promo ? promo.id : null, ip, ua.slice(0, 200), String(req.headers.referer || '').slice(0, 200));
      }
      const cur = unsign(req.cookies && req.cookies.al_ref);
      const opts = { maxAge: S('cookie_days') * DAY, sameSite: 'lax', httpOnly: true, secure: BASE_URL.startsWith('https') };
      if (!cur) res.cookie('al_ref', sign({ p: p.user_id, pr: promo ? promo.code : null, t: Date.now() }), opts);
      else if (cur.p === p.user_id && promo && !cur.pr) res.cookie('al_ref', sign({ ...cur, pr: promo.code }), opts);
      if (!req.cookies.al_src) res.cookie('al_src', Buffer.from(JSON.stringify({ s: 'partner', m: 'ref', c: p.code, lp: '/r', at: new Date().toISOString().slice(0, 10) })).toString('base64url'), { maxAge: 90 * DAY, sameSite: 'lax', httpOnly: true, secure: BASE_URL.startsWith('https') });
      res.redirect(to);
    });
    // a new user logged in (including via Telegram) with a referral cookie - bind
    app.use((req, res, next) => {
      if (req.user && !req.realAdmin && req.cookies && req.cookies.al_ref && req.method === 'GET') { try { bindFromCookie(req, req.user); } catch (e) { console.error('[partners] bind', e.message); } }
      next();
    });
  }

  function routes(app) {
    // ===== cabinet =====
    app.get('/lk/partners', requireUser, (req, res) => res.send(layout('Партнёрам', partnerPage(req), req.user, '/lk/partners')));
    app.post('/lk/partners/join', requireUser, (req, res) => {
      const u = req.user; if (req.realAdmin) return back(res, '/lk/partners', null, 'В режиме просмотра клиента нельзя');
      if (!partnerOf(u.id) && req.body.agree !== '1') return back(res, '/lk/partners', null, 'Чтобы стать партнёром, примите условия оферты.');
      if (!partnerOf(u.id)) {
        const oip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim().slice(0, 64);
        db.prepare('INSERT INTO partners (user_id, code, offer_version, offer_at, offer_ip) VALUES (?,?,?,datetime(\'now\'),?)').run(u.id, newLinkCode(), OFFER_VERSION, oip);
        db.prepare('INSERT INTO partner_promos (partner_id, code) VALUES (?,?)').run(u.id, newPromoCode());
        if (!TEST(u.email)) tgNotify(`Новый партнёр: ${u.email}${u.company ? ', ' + u.company : ''}${u.telegram ? ', ' + u.telegram : ''}\n${BASE_URL}/admin/partners/${u.id}`).catch(() => {});
      }
      back(res, '/lk/partners', 'Готово! Ваша ссылка и промокод — ниже.');
    });
    app.post('/lk/partners/code', requireUser, (req, res) => {
      const p = partnerOf(req.user.id); if (!p) return res.redirect('/lk/partners');
      const c = String(req.body.code || '').trim().toLowerCase();
      if (!LINK_RE.test(c)) return back(res, '/lk/partners', null, 'Адрес: 3–24 символа, латиница в нижнем регистре, цифры, дефис.');
      if (c !== p.code && (db.prepare('SELECT 1 FROM partners WHERE code=?').get(c) || db.prepare('SELECT 1 FROM partner_promos WHERE code=?').get(c.toUpperCase()))) return back(res, '/lk/partners', null, 'Такой адрес уже занят.');
      db.prepare('UPDATE partners SET code=? WHERE user_id=?').run(c, p.user_id);
      back(res, '/lk/partners', 'Ссылка изменена: ' + linkUrl({ code: c }));
    });
    app.post('/lk/partners/promo', requireUser, (req, res) => {
      const p = partnerOf(req.user.id); if (!p) return res.redirect('/lk/partners');
      const c = String(req.body.code || '').trim().toUpperCase();
      if (!PROMO_RE.test(c)) return back(res, '/lk/partners', null, 'Промокод: 4–20 латинских букв и цифр.');
      if (db.prepare('SELECT count(*) n FROM partner_promos WHERE partner_id=?').get(p.user_id).n >= 5) return back(res, '/lk/partners', null, 'Не больше 5 промокодов. Напишите нам, если нужно больше.');
      if (db.prepare('SELECT 1 FROM partner_promos WHERE code=?').get(c) || db.prepare('SELECT 1 FROM partners WHERE code=?').get(c.toLowerCase())) return back(res, '/lk/partners', null, 'Такой промокод уже занят.');
      db.prepare('INSERT INTO partner_promos (partner_id, code) VALUES (?,?)').run(p.user_id, c);
      back(res, '/lk/partners', 'Промокод ' + c + ' добавлен.');
    });
    app.post('/lk/partners/payout', requireUser, (req, res) => {
      const p = partnerOf(req.user.id); if (!p || req.realAdmin) return res.redirect('/lk/partners');
      const { t } = totals(p.user_id), amount = Math.floor(Number(req.body.amount) || 0), details = String(req.body.details || '').trim().slice(0, 300);
      if (db.prepare("SELECT 1 FROM partner_payouts WHERE partner_id=? AND status='requested'").get(p.user_id)) return back(res, '/lk/partners#payout', null, 'Предыдущая заявка ещё в работе.');
      if (amount < S('min_payout')) return back(res, '/lk/partners#payout', null, 'Минимальная сумма выплаты — ' + rub(S('min_payout')) + '.');
      if (amount > t.available) return back(res, '/lk/partners#payout', null, 'Доступно только ' + rub(t.available) + '.');
      if (!details) return back(res, '/lk/partners#payout', null, 'Укажите, куда выплатить.');
      db.prepare('INSERT INTO partner_payouts (partner_id, amount, details) VALUES (?,?,?)').run(p.user_id, amount, details);
      db.prepare('UPDATE partners SET payout_details=? WHERE user_id=?').run(details, p.user_id);
      if (!TEST(req.user.email)) tgNotify(`Партнёр ${req.user.email} просит выплату ${rub(amount)}\nКуда: ${details}\n${BASE_URL}/admin/partners/payouts`).catch(() => {});
      back(res, '/lk/partners#payout', 'Заявка на выплату ' + rub(amount) + ' отправлена.');
    });
    // client promo code after registration (in the billing section)
    app.post('/lk/promo', requireUser, (req, res) => {
      if (req.realAdmin) return res.redirect('/lk/billing');
      const f = findPromo(req.body.promo);
      if (f.none) return res.redirect('/lk/billing');
      if (f.error) return res.redirect('/lk/billing?promo_err=' + encodeURIComponent(f.error) + '#promo');
      const r = bind(req.user, f.partner.user_id, 'promo', f.promo, req);
      res.redirect('/lk/billing?' + (r.ok ? 'promo_ok=1' : 'promo_err=' + encodeURIComponent(r.error)) + '#promo');
    });

    // ===== admin =====
    app.get('/admin/partners', requireAdmin, (req, res) => {
      const ps = db.prepare('SELECT p.*, u.email, u.company, u.telegram FROM partners p JOIN users u ON u.id=p.user_id ORDER BY p.created_at DESC').all();
      const rows = ps.map(p => ({ p, ...totals(p.user_id), clicks: db.prepare('SELECT count(*) n FROM partner_clicks WHERE partner_id=?').get(p.user_id).n, refs: db.prepare('SELECT count(*) n FROM partner_refs WHERE partner_id=?').get(p.user_id).n, promos: db.prepare('SELECT code FROM partner_promos WHERE partner_id=? AND active=1').all(p.user_id).map(x => x.code) }));
      const sum = k => r2(rows.reduce((a, x) => a + x.t[k], 0));
      const openPo = db.prepare("SELECT count(*) n, coalesce(sum(amount),0) s FROM partner_payouts WHERE status='requested'").get();
      res.send(layout('Партнёры', CSS + amsg(req.query) + `<div class=lk-ph><div><h2>Партнёрская программа</h2><p class=muted>Процент по умолчанию ${S('percent')}%, срок начислений по клиенту ${S('months_limit') || 'без ограничения'} мес., минимальная выплата ${rub(S('min_payout'))}, кука ${S('cookie_days')} дней. Лендинг: <a href=/partners target=_blank>/partners</a>.</p></div></div>${adminNav('/admin/partners')}
      <div class=pt-kpis><div class=tile><div class=k>Партнёров</div><div class=v>${ps.length}</div><small>клиентов привязано: ${rows.reduce((a, x) => a + x.refs, 0)}</small></div><div class="tile o"><div class=k>В ожидании</div><div class=v>${rub(sum('pending'))}</div></div><div class="tile g"><div class=k>Доступно к выплате</div><div class=v>${rub(sum('available'))}</div></div><div class=tile><div class=k>Заявки на выплату</div><div class=v>${openPo.n}</div><small>${openPo.n ? '<a href=/admin/partners/payouts>на ' + rub(openPo.s) + ' →</a>' : 'выплачено: ' + rub(sum('paid'))}</small></div></div>
      <div class=card><h3>Партнёры</h3>${rows.length ? `<div class=tw><table><tr><th>Партнёр</th><th>Ссылка / промокоды</th><th>%</th><th>Переходы</th><th>Клиенты</th><th>В ожидании</th><th>Доступно</th><th>Выплачено</th><th></th></tr>${rows.map(x => `<tr><td>${userLink(x.p.user_id, x.p.email)}<div class=pt-mini>${esc([x.p.company, x.p.telegram].filter(Boolean).join(', '))}${x.p.status !== 'active' ? ' · <b>приостановлен</b>' : ''}</div></td><td>/r/${esc(x.p.code)}<div class=pt-mini>${esc(x.promos.join(', '))}</div></td><td>${pct(x.p)}%${x.p.percent != null ? '<div class=pt-mini>свой</div>' : ''}</td><td>${x.clicks}</td><td>${x.refs}</td><td>${rub(x.t.pending)}</td><td>${rub(x.t.available)}</td><td>${rub(x.t.paid)}</td><td><a class="btn ghost sm" href=/admin/partners/${x.p.user_id}>Открыть</a></td></tr>`).join('')}</table></div>` : '<p class=muted>Партнёров пока нет. Любой пользователь становится партнёром кнопкой в разделе «Партнёрам» кабинета.</p>'}</div>
      <div class=card><h3>Сделать партнёром или привязать клиента вручную</h3><form method=post action=/admin/partners/make class=pt-inline><div style=flex:1><label>Почта пользователя</label><input name=email required placeholder="user@mail.ru"></div><button class="btn ghost sm">Сделать партнёром</button></form>
      <form method=post action=/admin/partners/bind class=pt-inline style=margin-top:12px><div style=flex:1><label>Почта клиента</label><input name=client required></div><div style=flex:1><label>Партнёр: почта, код ссылки или промокод</label><input name=partner required placeholder="почта, код после /r/ или промокод"></div><button class="btn ghost sm">Привязать</button></form><p class=pt-mini>Привязка вручную — для клиентов, которые пришли от партнёра, но не по ссылке, или назвали продавцу код партнёра. Если вписан промокод, клиент получает его скидку или пробный период. Первая привязка не перезаписывается; срок начислений считается от первой оплаты клиента.</p></div>`, req.user, '/admin/partners'));
    });
    app.post('/admin/partners/make', requireAdmin, (req, res) => {
      const u = db.prepare('SELECT * FROM users WHERE lower(email)=?').get(String(req.body.email || '').trim().toLowerCase()); if (!u) return back(res, '/admin/partners', null, 'Пользователь не найден');
      if (!partnerOf(u.id)) { db.prepare('INSERT INTO partners (user_id, code) VALUES (?,?)').run(u.id, newLinkCode()); db.prepare('INSERT INTO partner_promos (partner_id, code) VALUES (?,?)').run(u.id, newPromoCode()); }
      res.redirect('/admin/partners/' + u.id);
    });
    app.post('/admin/partners/bind', requireAdmin, (req, res) => {
      // client by e-mail; partner by e-mail, by link code (/r/code) or by the promo code the client gave the seller
      const c = db.prepare('SELECT * FROM users WHERE lower(email)=?').get(String(req.body.client || '').trim().toLowerCase());
      const key = String(req.body.partner || '').trim(); let p = null, promo = null;
      if (key) {
        p = db.prepare('SELECT * FROM users WHERE lower(email)=?').get(key.toLowerCase());
        if (!p) { const pl = db.prepare('SELECT user_id FROM partners WHERE code=?').get(key.toLowerCase()); if (pl) p = db.prepare('SELECT * FROM users WHERE id=?').get(pl.user_id); }
        if (!p) { const f = findPromo(key); if (f.promo) { promo = f.promo; p = db.prepare('SELECT * FROM users WHERE id=?').get(f.partner.user_id); } else if (f.error) return back(res, '/admin/partners', null, f.error); }
      }
      if (!c || !p || !partnerOf(p.id)) return back(res, '/admin/partners', null, 'Клиент или партнёр не найден');
      const r = bind(c, p.id, promo ? 'promo' : 'admin', promo, null); r.ok ? back(res, '/admin/partners/' + p.id, 'Клиент привязан' + (promo ? ' по промокоду ' + promo.code : '')) : back(res, '/admin/partners', null, r.exists ? 'Клиент уже привязан к партнёру #' + r.exists.partner_id : r.error);
    });
    app.get('/admin/partners/payments', requireAdmin, (req, res) => {
      const pays = db.prepare(`SELECT p.*, u.email, c.id cid, c.partner_id, c.percent, c.amount camount, c.status cstatus, c.frozen_earned, pu.email pemail FROM client_payments p JOIN users u ON u.id=p.user_id
        LEFT JOIN partner_commissions c ON c.payment_id=p.id LEFT JOIN users pu ON pu.id=c.partner_id ORDER BY p.id DESC LIMIT 500`).all();
      const prods = [...PRODUCTS.map(p => [p.id, p.name]), ['hours', 'Работы (часы разработчика)'], ['other', 'Другое']];
      res.send(layout('Оплаты и начисления', CSS + amsg(req.query) + `<div class=lk-ph><div><h2>Оплаты клиентов и начисления партнёрам</h2><p class=muted>Оплата по счёту записывается здесь или в карточке заявки (галочка «Оплата получена» + сумма). Если клиент привязан к партнёру, сразу появляется начисление «в ожидании».</p></div></div>${adminNav('/admin/partners/payments')}
      <div class=card><h3>Записать оплату</h3><form method=post action=/admin/partners/payments class=pt-inline>
        <div style=flex:1;min-width:200px><label>Почта клиента</label><input name=email required></div><div><label>Сумма, ₽</label><input name=amount type=number min=1 step=0.01 required style=width:120px></div>
        <div><label>Услуга</label><select name=product>${prods.map(([id, n]) => `<option value=${id}>${esc(n)}</option>`).join('')}</select></div><div><label>Тариф</label><input name=tariff style=width:100px placeholder="start"></div>
        <div><label>Как расходуется</label><select name=kind>${Object.entries(KIND).map(([id, n]) => `<option value=${id}>${n}</option>`).join('')}</select></div>
        <div><label>Дней</label><input name=days type=number min=0 value=30 style=width:80px></div><div><label>Единиц в пакете</label><input name=units_total type=number min=0 style=width:100px placeholder="для пакета"></div>
        <div><label>С даты</label><input name=start_at type=date value=${today()} style=width:150px></div><div style=flex:1;min-width:180px><label>Комментарий</label><input name=note maxlength=300></div>
        <button class="btn grad sm">Записать</button></form>
        <p class=pt-mini>Подписка — «доступно» растёт по прошедшим дням периода. Разовая услуга — доступно после кнопки «Услуга оказана». Пакет — по израсходованным единицам или целиком по окончании срока.</p></div>
      <div class=card><h3>Оплаты</h3>${pays.length ? `<div class=tw><table><tr><th>№</th><th>Клиент</th><th>Услуга</th><th>Сумма</th><th>Расход</th><th>Партнёр</th><th>Начисление</th><th>Действия</th></tr>${pays.map(p => { const cs = p.cid ? commState({ amount: p.camount, status: p.cstatus, frozen_earned: p.frozen_earned }, p) : null; return `<tr id=p${p.id}><td>${p.id}<div class=pt-mini>${d10(p.created_at)}</div></td><td>${userLink(p.user_id, p.email)}</td><td>${esc(prodName(p.product, p.tariff))}<div class=pt-mini>${KIND[p.kind]}${p.request_id ? ' · <a href=/admin/r/' + p.request_id + '>заявка ' + p.request_id + '</a>' : ''}${p.discount_pct ? ' · скидка ' + p.discount_pct + '%' : ''}</div></td><td>${rub(p.amount)}${p.status === 'refunded' ? '<div><span class="badge r">возврат</span></div>' : ''}</td><td>${p.status === 'refunded' ? esc(p.refund_note || '') + '<div class=pt-mini>' + fmtDate(p.refunded_at) + '</div>' : howEarned(p)}</td><td>${p.partner_id ? `<a href=/admin/partners/${p.partner_id}>${esc(p.pemail)}</a>` : '—'}</td><td>${cs ? `${rub(p.camount)} (${p.percent}%) ${cBadge(cs.st)}<div class=pt-mini>доступно ${rub(cs.earned)}</div>` : '—'}</td><td>${p.status === 'ok' ? `${p.kind === 'service' && !p.done_at ? `<form method=post action=/admin/partners/payments/${p.id}/done><button class="btn sm">Услуга оказана</button></form>` : ''}${p.kind === 'usage' ? `<form method=post action=/admin/partners/payments/${p.id}/units class=pt-inline><input name=units_used type=number min=0 value=${p.units_used || 0} style=width:90px><button class="btn ghost sm">Расход</button></form>` : ''}
        <details><summary class=pt-mini>Возврат</summary><form method=post action=/admin/partners/payments/${p.id}/refund style=margin-top:6px onsubmit="return confirm('Оформить возврат по оплате №${p.id}?')"><input name=note placeholder="причина" maxlength=200><label style="display:flex;gap:6px;font-weight:500;font-size:13px"><input type=checkbox name=full value=1> отменить и уже израсходованную часть</label><button class="btn ghost sm">Возврат</button></form></details>` : ''}</td></tr>`; }).join('')}</table></div>` : '<p class=muted>Оплат пока нет.</p>'}</div>`, req.user, '/admin/partners'));
    });
    app.post('/admin/partners/payments', requireAdmin, (req, res) => {
      const b = req.body, u = db.prepare('SELECT * FROM users WHERE lower(email)=?').get(String(b.email || '').trim().toLowerCase());
      if (!u) return back(res, '/admin/partners/payments', null, 'Клиент с такой почтой не найден');
      const r = recordPayment({ user_id: u.id, amount: b.amount, product: String(b.product || '').slice(0, 30), tariff: String(b.tariff || '').slice(0, 30), kind: b.kind, days: b.days, units_total: b.units_total, start_at: b.start_at, note: b.note }, req.user.email);
      r.ok ? back(res, '/admin/partners/payments', `Оплата №${r.id} записана${r.commission != null ? ', партнёру начислено ' + rub(r.commission) + ' (в ожидании)' : ''}${r.discount ? ', использована скидка ' + r.discount + '%' : ''}${r.expired ? '. Срок начислений по этому клиенту закончился, партнёру ничего не начислено' : ''}`) : back(res, '/admin/partners/payments', null, r.error);
    });
    app.post('/admin/partners/payments/:id/done', requireAdmin, (req, res) => { db.prepare("UPDATE client_payments SET done_at=datetime('now') WHERE id=? AND kind='service' AND done_at IS NULL").run(Number(req.params.id)); back(res, '/admin/partners/payments', 'Отмечено: услуга оказана, начисление доступно'); });
    app.post('/admin/partners/payments/:id/units', requireAdmin, (req, res) => { db.prepare("UPDATE client_payments SET units_used=? WHERE id=? AND kind='usage'").run(Math.max(0, Math.round(Number(req.body.units_used) || 0)), Number(req.params.id)); back(res, '/admin/partners/payments', 'Расход обновлён'); });
    app.post('/admin/partners/payments/:id/refund', requireAdmin, (req, res) => { const ok = refund(Number(req.params.id), !!req.body.full, req.body.note, req.user.email); ok ? back(res, '/admin/partners/payments', 'Возврат оформлен, начисление отменено') : back(res, '/admin/partners/payments', null, 'Оплата не найдена или уже возвращена'); });
    app.get('/admin/partners/payouts', requireAdmin, (req, res) => {
      const rows = db.prepare('SELECT x.*, u.email FROM partner_payouts x JOIN users u ON u.id=x.partner_id ORDER BY (x.status=\'requested\') DESC, x.id DESC LIMIT 300').all();
      res.send(layout('Заявки на выплату', CSS + amsg(req.query) + `<div class=lk-ph><div><h2>Заявки на выплату</h2><p class=muted>Выплаты вручную. После перевода отметьте «Выплачено» — партнёр увидит это в кабинете.</p></div></div>${adminNav('/admin/partners/payouts')}
      <div class=card>${rows.length ? `<div class=tw><table><tr><th>№</th><th>Дата</th><th>Партнёр</th><th>Сумма</th><th>Куда</th><th>Доступно сейчас</th><th>Статус</th><th></th></tr>${rows.map(x => `<tr><td>${x.id}</td><td>${fmtDate(x.created_at)}</td><td><a href=/admin/partners/${x.partner_id}>${esc(x.email)}</a></td><td><b>${rub(x.amount)}</b></td><td style=max-width:260px>${esc(x.details || '')}</td><td>${rub(totals(x.partner_id).t.available + (x.status === 'requested' ? x.amount : 0))}</td><td><span class="badge ${PST[x.status][1]}">${PST[x.status][0]}</span>${x.done_at ? `<div class=pt-mini>${fmtDate(x.done_at)}</div>` : ''}${x.admin_note ? `<div class=pt-mini>${esc(x.admin_note)}</div>` : ''}</td><td>${x.status === 'requested' ? `<form method=post action=/admin/partners/payouts/${x.id} class=pt-inline><input name=note placeholder="комментарий" maxlength=200 style=width:140px><button class="btn grad sm" name=st value=paid>Выплачено</button><button class="btn ghost sm" name=st value=rejected>Отклонить</button></form>` : ''}</td></tr>`).join('')}</table></div>` : '<p class=muted>Заявок нет.</p>'}</div>`, req.user, '/admin/partners'));
    });
    app.post('/admin/partners/payouts/:id', requireAdmin, (req, res) => {
      const st = req.body.st === 'paid' ? 'paid' : req.body.st === 'rejected' ? 'rejected' : null; if (!st) return res.redirect('/admin/partners/payouts');
      db.prepare("UPDATE partner_payouts SET status=?, admin_note=?, done_at=datetime('now'), by=? WHERE id=? AND status='requested'").run(st, String(req.body.note || '').slice(0, 200) || null, req.user.email, Number(req.params.id));
      back(res, '/admin/partners/payouts', st === 'paid' ? 'Отмечено как выплачено' : 'Заявка отклонена, сумма снова доступна партнёру');
    });
    app.get('/admin/partners/settings', requireAdmin, (req, res) => {
      const F = [['percent', 'Процент партнёру по умолчанию, %'], ['min_payout', 'Минимальная выплата, ₽'], ['cookie_days', 'Срок куки перехода, дней'], ['promo_discount', 'Скидка по промокоду по умолчанию, %'], ['promo_trial', 'Пробный по промокоду по умолчанию, дней'], ['months_limit', 'Срок начислений по клиенту от закрепления, месяцев (0 — без срока; публично не пишем, только в оферте)']];
      res.send(layout('Партнёры: настройки', CSS + amsg(req.query) + `<div class=lk-ph><div><h2>Настройки партнёрской программы</h2><p class=muted>Значения по умолчанию. У партнёра можно задать свой процент, у промокода — свою скидку и пробный период.</p></div></div>${adminNav('/admin/partners/settings')}
      <div class=card><form method=post action=/admin/partners/settings><div class=row>${F.map(([k, n]) => `<div><label>${n}</label><input name=${k} type=number min=0 step=1 value="${S(k)}"></div>`).join('')}</div><div style=margin-top:14px><button class="btn grad">Сохранить</button></div></form>
      <p class=pt-mini>Пробный по промокоду отключён с 07.12.2026: у всех стандартные 3 дня, промокод даёт только скидку на первую оплату (поля пробного не действуют).</p></div>`, req.user, '/admin/partners'));
    });
    app.post('/admin/partners/settings', requireAdmin, (req, res) => {
      for (const k of Object.keys(DEF)) if (req.body[k] !== undefined && req.body[k] !== '') setS(k, Math.max(0, Number(req.body[k]) || 0));
      back(res, '/admin/partners/settings', 'Сохранено');
    });
    app.get('/admin/partners/:uid', requireAdmin, (req, res) => {
      const uid = Number(req.params.uid), p = partnerOf(uid), u = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
      if (!p || !u) return res.redirect('/admin/partners');
      expireRefs();
      const { t, cs } = totals(uid);
      const promos = db.prepare('SELECT * FROM partner_promos WHERE partner_id=? ORDER BY id').all(uid);
      const refs = db.prepare('SELECT r.*, us.email, us.company, pr.code promo FROM partner_refs r JOIN users us ON us.id=r.client_id LEFT JOIN partner_promos pr ON pr.id=r.promo_id WHERE r.partner_id=? ORDER BY r.at DESC').all(uid);
      const payouts = db.prepare('SELECT * FROM partner_payouts WHERE partner_id=? ORDER BY id DESC').all(uid);
      const clicks = db.prepare('SELECT count(*) n FROM partner_clicks WHERE partner_id=?').get(uid).n;
      res.send(layout('Партнёр ' + u.email, CSS + amsg(req.query) + `<div class=card><p><a href=/admin/partners>← Все партнёры</a></p><h2 style=margin:0>${esc(u.company || u.email)}</h2><p class=muted>${userLink(u.id, u.email)} · ${esc([u.name, u.phone, u.telegram].filter(Boolean).join(', '))} · партнёр с ${d10(p.created_at)} · ${p.offer_at ? 'оферта принята ' + d10(p.offer_at) + ' (версия ' + esc(p.offer_version || '') + ')' : '<b>оферта не принята</b>'} · ссылка <a href=/r/${esc(p.code)} target=_blank>/r/${esc(p.code)}</a> · переходов ${clicks}</p>
        <form method=post action=/admin/partners/${uid} class=pt-inline><div><label>Процент, %</label><input name=percent type=number min=0 max=100 step=0.5 value="${p.percent != null ? p.percent : ''}" placeholder="${S('percent')} (общий)" style=width:150px></div><div><label>Статус</label><select name=status><option value=active${p.status === 'active' ? ' selected' : ''}>активен</option><option value=blocked${p.status === 'active' ? '' : ' selected'}>приостановлен</option></select></div><div style=flex:1;min-width:200px><label>Заметка</label><input name=note value="${esc(p.note || '')}" maxlength=300></div><button class="btn grad sm">Сохранить</button></form>
        <p class=pt-mini>Новый процент действует для следующих оплат; уже записанные начисления не пересчитываются.</p></div>
      <div class=pt-kpis><div class="tile o"><div class=k>В ожидании</div><div class=v>${rub(t.pending)}</div></div><div class="tile g"><div class=k>Доступно</div><div class=v>${rub(t.available)}</div></div><div class=tile><div class=k>Выплачено</div><div class=v>${rub(t.paid)}</div><small>${t.requested ? 'в заявке ' + rub(t.requested) : ''}</small></div><div class=tile><div class=k>Отменено</div><div class=v>${rub(t.cancelled)}</div></div></div>
      <div class=card><h3>Промокоды</h3><div style=display:grid;gap:10px>${promos.map(x => `<div>${promoForm(x)}<div class=pt-mini>использований: ${promoUses(x.id)} · создан ${d10(x.created_at)}</div></div>`).join('')}</div>
        <h4 style="margin:18px 0 6px">Новый промокод</h4>${promoForm(null, uid)}<p class=pt-mini>Пустые поля — значения по умолчанию из настроек (${S('promo_discount')}% и ${S('promo_trial')} дн.). Код пустой — сгенерируется сам.</p></div>
      <div class=card><h3>Клиенты партнёра</h3>${refs.length ? `<div class=tw><table><tr><th>Клиент</th><th>Когда</th><th>Как</th><th>Скидка</th><th>Пробный</th><th></th></tr>${refs.map(r => `<tr><td>${userLink(r.client_id, r.email)}<div class=pt-mini>${esc(r.company || '')}</div>${r.suspect ? `<div><span class="badge r">${esc(r.suspect)}</span></div>` : ''}</td><td>${fmtDate(r.at)}${S('months_limit') > 0 ? (r.first_pay_at ? `<div class=pt-mini>${r.expired_at ? '<b>срок начислений истёк</b> ' : 'начисления до '}${d10(termEnd(r.first_pay_at).toISOString())}</div>` : '<div class=pt-mini>срок начислений пойдёт с первой оплаты</div>') : ''}</td><td>${r.via === 'promo' ? 'промокод ' + esc(r.promo || '') : r.via === 'link' ? 'ссылка' : 'вручную'}</td><td>${r.discount_pct ? r.discount_pct + '% ' + (r.discount_payment_id ? '(использована)' : '(ещё нет оплаты)') : '—'}</td><td>${r.trial_days ? r.trial_days + ' дн.' : '—'}</td><td><form method=post action=/admin/partners/unbind/${r.client_id} onsubmit="return confirm('Отвязать клиента от партнёра? Уже записанные начисления останутся.')"><button class="btn ghost sm">Отвязать</button></form></td></tr>`).join('')}</table></div>` : '<p class=muted>Клиентов нет.</p>'}</div>
      <div class=card><h3>Начисления</h3>${cs.length ? `<div class=tw><table><tr><th>Оплата</th><th>Клиент</th><th>Услуга</th><th>Сумма</th><th>Начисление</th><th>Расход</th><th>Статус</th></tr>${cs.map(c => `<tr><td><a href=/admin/partners/payments#p${c.payment_id}>№${c.payment_id}</a><div class=pt-mini>${d10(c.start_at)}</div></td><td>${userLink(c.client_id, c.client_email)}</td><td>${esc(prodName(c.product, c.tariff))}</td><td>${rub(c.pay_amount)}</td><td>${rub(c.amount)} (${c.percent}%)</td><td>${c.status === 'cancelled' ? 'возврат' : howEarned(c)}<div class=pt-mini>доступно ${rub(c.earned)}</div></td><td>${cBadge(c.st)}</td></tr>`).join('')}</table></div>` : '<p class=muted>Начислений нет.</p>'}</div>
      <div class=card><h3>Выплаты</h3>${payouts.length ? `<div class=tw><table><tr><th>Дата</th><th>Сумма</th><th>Куда</th><th>Статус</th></tr>${payouts.map(x => `<tr><td>${fmtDate(x.created_at)}</td><td>${rub(x.amount)}</td><td>${esc(x.details || '')}</td><td><span class="badge ${PST[x.status][1]}">${PST[x.status][0]}</span></td></tr>`).join('')}</table></div>` : '<p class=muted>Выплат нет.</p>'}</div>`, req.user, '/admin/partners'));
    });
    app.post('/admin/partners/:uid', requireAdmin, (req, res) => {
      const uid = Number(req.params.uid); if (!partnerOf(uid)) return res.redirect('/admin/partners');
      const percent = req.body.percent === '' || req.body.percent == null ? null : Math.max(0, Math.min(100, Number(req.body.percent) || 0));
      db.prepare('UPDATE partners SET percent=?, status=?, note=? WHERE user_id=?').run(percent, req.body.status === 'blocked' ? 'blocked' : 'active', String(req.body.note || '').slice(0, 300) || null, uid);
      back(res, '/admin/partners/' + uid, 'Сохранено');
    });
    app.post('/admin/partners/:uid/promo', requireAdmin, (req, res) => {
      const uid = Number(req.params.uid); if (!partnerOf(uid)) return res.redirect('/admin/partners');
      let c = String(req.body.code || '').trim().toUpperCase(); if (!c) c = newPromoCode();
      if (!PROMO_RE.test(c)) return back(res, '/admin/partners/' + uid, null, 'Промокод: 4–20 латинских букв и цифр');
      if (db.prepare('SELECT 1 FROM partner_promos WHERE code=?').get(c)) return back(res, '/admin/partners/' + uid, null, 'Такой промокод уже есть');
      const v = promoVals(req.body);
      db.prepare('INSERT INTO partner_promos (partner_id, code, discount_pct, trial_days, valid_until, max_uses) VALUES (?,?,?,?,?,?)').run(uid, c, v.discount_pct, v.trial_days, v.valid_until, v.max_uses);
      back(res, '/admin/partners/' + uid, 'Промокод ' + c + ' создан');
    });
    app.post('/admin/partners/promo/:id', requireAdmin, (req, res) => {
      const x = db.prepare('SELECT * FROM partner_promos WHERE id=?').get(Number(req.params.id)); if (!x) return res.redirect('/admin/partners');
      let c = String(req.body.code || '').trim().toUpperCase() || x.code;
      if (!PROMO_RE.test(c)) return back(res, '/admin/partners/' + x.partner_id, null, 'Промокод: 4–20 латинских букв и цифр');
      if (c !== x.code && db.prepare('SELECT 1 FROM partner_promos WHERE code=?').get(c)) return back(res, '/admin/partners/' + x.partner_id, null, 'Такой промокод уже есть');
      const v = promoVals(req.body);
      db.prepare('UPDATE partner_promos SET code=?, discount_pct=?, trial_days=?, valid_until=?, max_uses=?, active=? WHERE id=?').run(c, v.discount_pct, v.trial_days, v.valid_until, v.max_uses, req.body.active === '0' ? 0 : 1, x.id);
      back(res, '/admin/partners/' + x.partner_id, 'Промокод ' + c + ' сохранён');
    });
    app.post('/admin/partners/unbind/:cid', requireAdmin, (req, res) => {
      const r = db.prepare('SELECT * FROM partner_refs WHERE client_id=?').get(Number(req.params.cid)); if (!r) return res.redirect('/admin/partners');
      db.prepare('DELETE FROM partner_refs WHERE client_id=?').run(r.client_id);
      back(res, '/admin/partners/' + r.partner_id, 'Клиент отвязан');
    });
  }

  // ---------- for other modules ----------
  // promo code in the registration form: check before the cabinet is created
  const checkPromo = code => findPromo(code);
  // after the cabinet is created (POST /register): promo code from the form, otherwise the referral cookie
  function onRegister(req, email) {
    try {
      const u = db.prepare('SELECT * FROM users WHERE email=?').get(email); if (!u) return;
      const f = findPromo(req.body && req.body.promo);
      if (f.promo) return bind(u, f.partner.user_id, 'promo', f.promo, req);
      return bindFromCookie(req, u);
    } catch (e) { console.error('[partners] register', e.message); }
  }
  // promo code from the cookie (to prefill the registration form)
  const cookiePromo = req => { const c = unsign(req.cookies && req.cookies.al_ref); return c && c.pr ? c.pr : ''; };
  // block in the "Billing and invoices" section
  function billingBox(u, q = {}) {
    const ref = refOf(u.id);
    const msg = (q.promo_ok ? flash('Промокод применён.') : '') + (q.promo_err ? flash(esc(q.promo_err), 'err') : '');
    if (ref) {
      const left = ref.discount_pct && !ref.discount_payment_id;
      if (!left && !ref.promo) return msg;
      return msg + `<div class=card id=promo style="border-color:#bfe0c9;background:#f3fbf6"><b>🎁 ${ref.promo ? 'Промокод ' + esc(ref.promo) : 'Приглашение партнёра'}</b>${left ? `<p style="margin:4px 0 0">Скидка <b>${ref.discount_pct}%</b> на первую оплату — учтём в счёте автоматически.</p>` : '<p class=muted style="margin:4px 0 0">Скидка на первую оплату уже использована.</p>'}</div>`;
    }
    if (db.prepare("SELECT 1 FROM client_payments WHERE user_id=? AND status='ok'").get(u.id) || isAdmin(u)) return msg;
    return msg + `<div class=card id=promo><form method=post action=/lk/promo class=pt-inline><div style=flex:1;min-width:200px><label>Есть промокод?</label><input name=promo maxlength=20 placeholder="Например, ALPXXXXX" style=text-transform:uppercase required></div><button class="btn ghost">Применить</button></form><p class=muted style="margin:8px 0 0;font-size:13.5px">Промокод партнёра даёт скидку на первую оплату. Его можно указать и в комментарии к счёту.</p></div>` + CSS;
  }
  // invoice request: promo code from the form, discount line into the comment
  function invoiceNote(req) {
    const u = req.user; if (req.body && req.body.promo) { const f = findPromo(req.body.promo); if (f.promo) bind(u, f.partner.user_id, 'promo', f.promo, req); }
    const ref = refOf(u.id);
    return ref && ref.discount_pct && !ref.discount_payment_id ? `\nПромокод ${ref.promo || '(приглашение партнёра)'}: скидка ${ref.discount_pct}% на первую оплату` : '';
  }
  // promo trial for a product: days (or the default)
  const trialDays = (u, std) => Math.max(std, Number(u && u.promo_trial_days) || 0);

  return { early, routes, expireRefs, recordPayment, refund, reqPayBox, onRegister, checkPromo, cookiePromo, billingBox, invoiceNote, trialDays, totals, earnedFrac, kindFor, S };
};
