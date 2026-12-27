// Online payment of ALPARTA tariffs via the payment gateway: card, instant bank transfer, SberPay, T-Pay.
// Clients only when PAY_ENABLED=1 in the site .env (receipts handled with the accountant). While PAY_ENABLED is not 1, only admins see and use the block.
// What it does:
//   /lk/billing        "Pay online" block (service, tariff, month or year, discounts) and the client's payment history
//   POST /lk/pay/create creates a payment in the gateway (fiscal receipt, Idempotence-Key) and redirects the client to the payment page
//   /lk/pay/return     "Payment succeeded / failed" page (status is re-requested from the gateway)
//   POST /api/yookassa/webhook  notifications payment.succeeded / payment.canceled / refund.succeeded: the body is not trusted, the payment is re-fetched by id; repeats are harmless
//   /admin/payments    all online payments, refunds, test payment
// Payment succeeded -> request marked "Done" with the tariff (the cabinet treats the tariff as paid), record in client_payments (summary in /admin/overview: Payments, Revenue, MRR; partner accruals),
//   the data service limit / consultant window are enabled, e-mail to the client, message to admins in the notification bot.
// Discounts (catalog.js DISCOUNTS): -20% for a year, -30% for the first 30 shops for 12 months, consultant + data service -15%, partner promo code - the single largest one is applied (same as invoices.js).
// Rollback: tables payments, payment_refunds, yk_events can be kept.
const fs = require('fs'), crypto = require('crypto');
const Database = require('better-sqlite3');
const YK = require('./pay_provider').get();   // gateway adapter, see pay_provider.js
const WH = require('./pay_webhook');
const PST = require('./pay_status');
const GUARD = require('./pay_guard');
const RCP = require('./pay_receipt');

const SHOPS = process.env.WIDGET_SHOPS_FILE || './data/widget_shops.json';
const KB_DB = process.env.DATA_CABINET_DB || './data/cabinet.db';
const LIM = { cabinet: 10000, start: 50000, business: 250000, enterprise: 1500000 };   // same as in /admin/r/:id and TARIFFS of the data service cabinet
const PERIODS = { month: { months: 1, days: 30, label: '1 месяц', short: 'мес.' }, year: { months: 12, days: 365, label: '12 месяцев', short: 'год' } };
const PRODUCTS_PAY = ['consultant', 'data', 'catalog'];
const PAYGCFG = require('./payg_cfg');   // PAYG tariff: balance top-up
const hooks = { payg: null };   // server.js: PAY.hooks.payg = PAYG   // + ALPARTA Catalog (catalog_lic.js)
const CATLIC = require('./catalog_lic');
const DAY = 864e5;

const r2 = x => Math.round(Number(x) * 100) / 100;
const rub = x => Number(x).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';
const sqlDate = s => new Date(String(s).replace(' ', 'T') + (/[Zz+]/.test(String(s)) ? '' : 'Z'));
const d10 = d => d ? new Date(typeof d === 'string' && !/T/.test(d) ? sqlDate(d) : d).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
const mskDay = t => new Date(t + 3 * 3600e3).toISOString().slice(0, 10);
const readJson = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } };
function writeJson(f, data) { const tmp = f + '.tmp-' + process.pid; fs.writeFileSync(tmp, JSON.stringify(data, null, 1)); fs.renameSync(tmp, f); }
const fakeMail = e => !e || /@telegram\.alparta$/i.test(e);

module.exports = function pay(deps) {
  const { db, layout, esc, requireUser, requireAdmin, isAdmin, tgNotify, BASE_URL, mail, PARTNERS, LK, express, SECRET } = deps;
  const PLANS = Object.assign({}, deps.PLANS, { catalog: CATLIC.PLANS_CAT });
  const pname = id => id === 'catalog' ? 'ALPARTA Каталог' : deps.pname(id), tname = (p, t) => p === 'catalog' ? (CATLIC.CAT[t] ? CATLIC.CAT[t].name : t) : deps.tname(p, t);
  const CL = CATLIC(deps);

  db.exec(`CREATE TABLE IF NOT EXISTS payments (id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT UNIQUE NOT NULL, yk_id TEXT UNIQUE, user_id INTEGER NOT NULL,
      product TEXT, plan TEXT, period TEXT, months INTEGER, days INTEGER, amount REAL NOT NULL, gross REAL, discount_pct REAL, discount_note TEXT, description TEXT,
      status TEXT DEFAULT 'new', paid INTEGER DEFAULT 0, method TEXT, method_title TEXT, saved_method_id TEXT, receipt_status TEXT, receipt_json TEXT, confirmation_url TEXT,
      applied_at TEXT, period_start TEXT, period_end TEXT, request_id INTEGER, client_payment_id INTEGER, refunded REAL DEFAULT 0, cancel_reason TEXT, error TEXT,
      test INTEGER DEFAULT 0, by TEXT, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT, paid_at TEXT, raw TEXT);
    CREATE INDEX IF NOT EXISTS payments_u ON payments(user_id);
    CREATE TABLE IF NOT EXISTS payment_refunds (id INTEGER PRIMARY KEY AUTOINCREMENT, yk_id TEXT UNIQUE, payment_id INTEGER, amount REAL, status TEXT, receipt_status TEXT,
      by TEXT, note TEXT, error TEXT, created_at TEXT DEFAULT (datetime('now')), done_at TEXT);
    CREATE TABLE IF NOT EXISTS yk_events (id INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT, obj_id TEXT, ip TEXT, ok INTEGER, note TEXT, at TEXT DEFAULT (datetime('now')));`);

  const enabled = () => process.env.PAY_ENABLED === '1';
  const enabledFor = u => !!u && (enabled() || isAdmin(u));
  const logEv = (event, id, ip, ok, note) => { try { db.prepare('INSERT INTO yk_events (event, obj_id, ip, ok, note) VALUES (?,?,?,?,?)').run(event || null, id || null, ip || null, ok ? 1 : 0, note ? String(note).slice(0, 300) : null); } catch {} };
  // One ledger row per gateway payment when PAY_CREDIT_GUARD=1 (retry safety, see pay_guard.js); otherwise a plain recordPayment call.
  const recordOnce = (row, args) => GUARD.recordOnce({ db, partners: PARTNERS, row, args, by: 'yookassa', enabled: process.env.PAY_CREDIT_GUARD === '1' });
  const userOf = id => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  const who = u => u ? (u.company || u.email) : 'клиент';

  // ---------- price and discounts ----------
  const planOf = (p, t) => PRODUCTS_PAY.includes(p) && PLANS[p] ? PLANS[p].items.find(x => x.id === t && x.price > 0) || null : null;
  const promoPct = uid => { try { const r = db.prepare('SELECT discount_pct pct, discount_payment_id pid FROM partner_refs WHERE client_id=?').get(uid); return r && r.pct && !r.pid ? Number(r.pct) : 0; } catch { return 0; } };
  function first30(u) {   // first 30 shops get -30% for 12 months from the first payment
    if (process.env.YK_FIRST30 === '0') return false;
    const rows = db.prepare("SELECT p.user_id, min(p.created_at) f, u.email FROM client_payments p JOIN users u ON u.id=p.user_id WHERE coalesce(p.status,'ok')='ok' AND p.amount>0 AND coalesce(p.product,'') NOT IN ('test','catalog') GROUP BY p.user_id ORDER BY f").all()
      .filter(r => !isAdmin(r) && !/@example[.]com$/i.test(r.email)).slice(0, 30);
    const mine = rows.find(r => r.user_id === u.id);
    if (mine) return Date.now() - sqlDate(mine.f).getTime() < 365 * DAY;
    return rows.length < 30;
  }
  function bundle(u, product) {   // consultant + data service: the other service is already paid and its period is running
    const other = product === 'consultant' ? 'data' : 'consultant', now = mskDay(Date.now());
    return !!db.prepare("SELECT 1 FROM client_payments WHERE user_id=? AND product=? AND coalesce(status,'ok')='ok' AND kind='period' AND start_at<=? AND date(start_at, '+' || days || ' days')>? LIMIT 1").get(u.id, other, now, now);
  }
  function discountsFor(u) { return { promo: promoPct(u.id), first30: first30(u) }; }
  function quote(u, product, plan, period, D) {
    const it = planOf(product, plan), P = PERIODS[period];
    if (!it || !P) return { error: 'Выберите сервис, тариф и период.' };
    D = D || discountsFor(u);
    const gross = r2(it.price * P.months), list = [];
    if (product === 'catalog') {   // catalog tariffs: a year = 10 months, no other discounts
      const amount = period === 'year' ? it.yearPrice : it.price, pct = Math.round((1 - amount / gross) * 1000) / 10;
      return { product, plan, period, months: P.months, days: P.days, it, gross, pct, note: pct ? 'за оплату года' : '', amount, description: `ALPARTA: ${PLANS[product].title}, тариф «${it.name}», ${P.months === 12 ? '12 мес.' : '1 мес.'}` };
    }
    if (period === 'year') list.push([20, 'за оплату года']);
    if (D.first30) list.push([30, 'первым 30 магазинам']);
    if (D.promo) list.push([D.promo, 'по промокоду партнёра']);
    if (bundle(u, product)) list.push([15, 'консультант + ALPARTA Data']);
    list.sort((a, b) => b[0] - a[0]);
    const best = list[0] || null, pct = best ? best[0] : 0, amount = r2(gross * (100 - pct) / 100);
    const description = `ALPARTA: ${PLANS[product].title}, тариф «${it.name}», ${P.months === 12 ? '12 мес.' : '1 мес.'}`;
    return { product, plan, period, months: P.months, days: P.days, it, gross, pct, note: best ? best[1] : '', amount, description };
  }

  // ---------- payment creation ----------
  async function start(u, q, by) {
    const isTest = q.test === true;
    let c;
    if (q.product === 'payg') {   // PAYG: balance top-up, arbitrary amount
      if (!hooks.payg) return { error: 'Тариф «По факту» сейчас недоступен.' };
      const v = hooks.payg.checkTopup(q.amount); if (v.error) return v;
      c = { product: 'payg', plan: 'topup', period: 'once', months: 0, days: 0, gross: v.amount, pct: 0, note: '', amount: v.amount, description: 'ALPARTA: пополнение баланса «По факту»' };
    } else if (isTest) { const a = r2(q.amount || 10); if (!(a >= 1 && a <= 1000)) return { error: 'Тестовая сумма от 1 до 1 000 ₽' }; c = { product: 'test', plan: 'test', period: 'once', months: 0, days: 0, gross: a, pct: 0, note: '', amount: a, description: 'ALPARTA: тестовый платёж (возврат)' }; }
    else { c = quote(u, String(q.product || ''), String(q.plan || ''), String(q.period || '')); if (c.error) return c; }
    const email = fakeMail(u.email) ? null : u.email, phone = !email && u.phone ? String(u.phone).replace(/\D/g, '').replace(/^8(\d{10})$/, '7$1') : null;
    if (!email && !(phone && /^7\d{10}$/.test(phone))) return { error: 'Укажите почту в профиле: на неё придёт кассовый чек.' };
    const recent = db.prepare("SELECT count(*) n FROM payments WHERE user_id=? AND created_at > datetime('now','-1 hour')").get(u.id).n;
    if (recent >= 15 && !isAdmin(u)) return { error: 'Слишком много попыток оплаты за час. Попробуйте позже или напишите нам.' };
    const uid = crypto.randomUUID();
    const items = [{ description: c.description, amount: c.amount, quantity: 1 }];
    const rc = YK.receipt({ email, phone, items });
    const id = db.prepare('INSERT INTO payments (uid, user_id, product, plan, period, months, days, amount, gross, discount_pct, discount_note, description, status, receipt_json, test, by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(uid, u.id, c.product, c.plan, c.period, c.months, c.days, c.amount, c.gross, c.pct || null, c.note || null, c.description, 'new', JSON.stringify(rc), isTest ? 1 : 0, by || u.email).lastInsertRowid;
    try {
      const p = await YK.createPayment({ amount: c.amount, description: c.description, return_url: `${BASE_URL}/lk/pay/return?id=${uid}`, email, phone, items, save: !isTest, idem: uid,
        metadata: { local: uid, user_id: String(u.id), product: c.product, plan: c.plan, period: c.period } });
      db.prepare("UPDATE payments SET yk_id=?, status=?, confirmation_url=?, updated_at=datetime('now') WHERE id=?").run(p.id, p.status, p.confirmation && p.confirmation.confirmation_url || null, id);
      return { ok: true, id, uid, yk_id: p.id, url: p.confirmation && p.confirmation.confirmation_url, amount: c.amount, status: p.status };
    } catch (e) {
      db.prepare("UPDATE payments SET status='error', error=?, updated_at=datetime('now') WHERE id=?").run(String(e.message).slice(0, 500) + (e.data ? ' ' + JSON.stringify(e.data).slice(0, 500) : ''), id);
      console.error('[yk create]', e.message, e.data ? JSON.stringify(e.data) : '');
      return { error: 'Платёжная система не приняла платёж: ' + e.message, data: e.data };
    }
  }

  // ---------- status handling (from webhook, return page and reconciliation) ----------
  async function syncPayment(ykId) { return applyPayment(await YK.getPayment(ykId)); }
  async function applyPayment(p) {
    let row = db.prepare('SELECT * FROM payments WHERE yk_id=?').get(p.id);
    if (!row && p.metadata && p.metadata.local) row = db.prepare('SELECT * FROM payments WHERE uid=? AND yk_id IS NULL').get(String(p.metadata.local));
    if (!row) return { unknown: true };
    const refunded = p.refunded_amount ? Number(p.refunded_amount.value) : 0;
    const status = row.status === 'refunded' ? 'refunded' : p.status;
    db.prepare(`UPDATE payments SET yk_id=coalesce(yk_id, ?), status=?, paid=?, method=?, method_title=?, receipt_status=?, refunded=?, cancel_reason=coalesce(?, cancel_reason),
        saved_method_id=coalesce(?, saved_method_id), paid_at=CASE WHEN ?='succeeded' THEN coalesce(paid_at, datetime('now')) ELSE paid_at END, updated_at=datetime('now'), raw=? WHERE id=?`)
      .run(p.id, status, p.paid ? 1 : 0, p.payment_method ? p.payment_method.type : null, YK.methodTitle(p.payment_method), p.receipt_registration || null, refunded,
        p.cancellation_details ? `${p.cancellation_details.party}: ${p.cancellation_details.reason}` : null, p.payment_method && p.payment_method.saved ? p.payment_method.id : null,
        p.status, JSON.stringify(p).slice(0, 8000), row.id);
    if (p.status === 'succeeded' && p.paid) {
      const amountOk = Math.abs(Number(p.amount.value) - row.amount) < 0.005 && p.amount.currency === 'RUB' && (!p.metadata || !p.metadata.user_id || Number(p.metadata.user_id) === row.user_id);
      if (!amountOk) { await tgNotify(`⚠️ ЮKassa: платёж ${p.id} не совпал с заказом (${p.amount.value} ${p.amount.currency} против ${row.amount}). Тариф не включён, проверьте ${BASE_URL}/admin/payments`); return { mismatch: true }; }
      if (db.prepare("UPDATE payments SET applied_at=datetime('now') WHERE id=? AND applied_at IS NULL").run(row.id).changes) {
        try { await activate(db.prepare('SELECT * FROM payments WHERE id=?').get(row.id)); }
        catch (e) { console.error('[yk activate]', e); db.prepare('UPDATE payments SET error=? WHERE id=?').run('activate: ' + e.message, row.id); await tgNotify(`⚠️ Оплата ${rub(row.amount)} прошла, но тариф не включился: ${e.message}\n${BASE_URL}/admin/payments`); }
      }
    }
    return { ok: true, status: p.status };
  }

  function kdUpsert(u, plan) {   // data service cabinet: tariff, limit, access
    const kdb = new Database(KB_DB);
    try {
      const email = String(u.email || '').toLowerCase(), k = kdb.prepare('SELECT id FROM users WHERE lower(email)=?').get(email);
      if (k) kdb.prepare('UPDATE users SET tariff=?, req_limit=?, req_used=0, active=1 WHERE id=?').run(plan, LIM[plan], k.id);
      else { const salt = crypto.randomBytes(16).toString('hex');
        kdb.prepare('INSERT INTO users (email, pass_hash, pass_salt, role, company, tariff, api_token, req_limit, active, email_verified) VALUES (?,?,?,?,?,?,?,?,1,1)')
          .run(email, crypto.scryptSync(crypto.randomBytes(18).toString('hex'), salt, 64).toString('hex'), salt, 'client', u.company || '', plan, crypto.randomBytes(24).toString('hex'), LIM[plan]); }
    } finally { kdb.close(); }
  }

  async function activate(row) {
    const u = userOf(row.user_id); if (!u) throw new Error('нет пользователя ' + row.user_id);
    if (row.test) {   // test: only record the payment, no tariff
      const rec = recordOnce(row, { user_id: u.id, amount: row.amount, product: 'test', tariff: '', kind: 'service', days: 0, note: 'ЮKassa ' + row.yk_id + ' (тест)' });
      db.prepare('UPDATE payments SET client_payment_id=? WHERE id=?').run(rec && rec.id || null, row.id);
      await tgNotify(`💳 оплата ${rub(row.amount)}: ${who(u)}, тестовый платёж (${row.method_title || row.method || 'ЮKassa'})`);
      return;
    }
    if (row.product === 'payg') {   // PAYG: balance top-up (balance, consultant window, e-mail - in payg.js)
      const A = hooks.payg.creditFromPayment(row, u);
      const rec = A.dup ? null : recordOnce(row, { user_id: u.id, amount: row.amount, product: 'consultant', tariff: 'payg', kind: 'service', days: 0, start_at: mskDay(Date.now()), note: 'ЮKassa ' + row.yk_id + ' (пополнение баланса)' });
      db.prepare('UPDATE payments SET client_payment_id=? WHERE id=?').run(rec && rec.id || null, row.id);
      return;
    }
    if (row.product === 'catalog') {   // ALPARTA Catalog: license in the catalog service, key for the client
      const A = await CL.activatePaid(row, u), tn = tname('catalog', row.plan);
      const rec = recordOnce(row, { user_id: u.id, amount: row.amount, product: 'catalog', tariff: row.plan, kind: 'period', days: row.days, start_at: mskDay(Date.now()), note: 'ЮKassa ' + row.yk_id });
      db.prepare('UPDATE payments SET period_start=?, period_end=?, client_payment_id=? WHERE id=?').run(new Date().toISOString(), new Date(A.end).toISOString(), rec && rec.id || null, row.id);
      try { await mail.notify(u, 'paymentOk', { amount: row.amount, what: `ALPARTA Каталог, тариф «${tn}»`, until: d10(new Date(A.end).toISOString()), method: row.method_title || '' }); } catch (e) { console.error('[yk mail]', e.message); }
      await tgNotify(`💳 оплата ${rub(row.amount)}: ${who(u)}, ALPARTA Каталог «${tn}», ${row.period === 'year' ? 'год' : 'месяц'} (${A.kind}); ключ ${A.row.license_key} отправлен${rec && rec.commission ? '; партнёру ' + rub(rec.commission) : ''}`);
      return;
    }
    const cur = db.prepare("SELECT max(period_end) e FROM payments WHERE user_id=? AND product=? AND applied_at IS NOT NULL AND status='succeeded' AND refunded < amount AND id<>?").get(u.id, row.product, row.id).e;
    const startT = Math.max(Date.now(), cur ? new Date(cur).getTime() : 0), endT = startT + row.days * DAY;
    const pe = new Date(endT).toISOString(), plan = PLANS[row.product].items.find(x => x.id === row.plan), tn = plan ? plan.name : row.plan;
    const S = LK.state(u), key = row.product === 'consultant' ? S.consultant && S.consultant.key : null;
    const note = `Оплачено онлайн (ЮKassa): ${rub(row.amount)}, тариф «${tn}» до ${d10(pe)}. Спасибо!`;
    const reqId = db.prepare("INSERT INTO requests (user_id, product, tariff, kind, comment, status, admin_note, widget_key, paid_at, updated_at) VALUES (?,?,?,'connect',?,'done',?,?,datetime('now'),datetime('now'))")
      .run(u.id, row.product, row.plan, `Онлайн-оплата №${row.id}: ${row.description}${row.discount_note ? ', скидка ' + row.discount_pct + '% ' + row.discount_note : ''}`, note, key || null).lastInsertRowid;
    const rec = recordOnce(row, { user_id: u.id, request_id: reqId, amount: row.amount, product: row.product, tariff: row.plan, kind: 'period', days: row.days, start_at: mskDay(startT), note: 'ЮKassa ' + row.yk_id });
    let extra = '';
    if (row.product === 'data' && LIM[row.plan]) {
      db.prepare('UPDATE users SET pos_limit=?, pos_used=0, limit_warned=0, data_until=? WHERE id=?').run(LIM[row.plan], pe, u.id);
      try { kdUpsert(u, row.plan); extra = 'лимит базы включён'; } catch (e) { extra = 'кабинет базы не обновился: ' + e.message; }
    }
    if (row.product === 'consultant') {
      if (key) { const shops = readJson(SHOPS, null);
        if (shops && shops[key]) { Object.assign(shops[key], { enabled: true, paidUntil: pe, plan: row.plan }); delete shops[key].trialExpired; delete shops[key].payg; delete shops[key].paygPaused; delete shops[key].paygFrom; delete shops[key].subExpired; try { db.prepare('DELETE FROM billing_prefs WHERE user_id=?').run(row.user_id); } catch {}   /* back on subscription: PAYG is paused, balance is kept */ writeJson(SHOPS, shops); extra = 'окно консультанта включено'; }
        else extra = 'окно ' + key + ' не найдено, включить руками'; }
      else extra = 'окна консультанта ещё нет — помочь подключить';
    }
    db.prepare('UPDATE payments SET period_start=?, period_end=?, request_id=?, client_payment_id=? WHERE id=?').run(new Date(startT).toISOString(), pe, reqId, rec && rec.id || null, row.id);
    try { await mail.notify(u, 'paymentOk', { amount: row.amount, what: `${pname(row.product)}, тариф «${tn}»`, until: d10(pe), method: row.method_title || '' }); } catch (e) { console.error('[yk mail]', e.message); }
    await tgNotify(`💳 оплата ${rub(row.amount)}: ${who(u)}, ${pname(row.product)} «${tn}», ${row.period === 'year' ? 'год' : 'месяц'}${row.discount_pct ? ' (−' + row.discount_pct + '%)' : ''}\n${extra}${rec && rec.commission ? '; партнёру ' + rub(rec.commission) : ''}`);
  }

  // ---------- refunds ----------
  async function refund(row, amount, by, note) {
    if (!row || !['succeeded'].includes(row.status)) return { error: 'Вернуть можно только прошедший платёж.' };
    const left = r2(row.amount - (row.refunded || 0)), amt = r2(amount ? Math.min(Number(amount), left) : left);
    if (!(amt > 0)) return { error: 'Нечего возвращать.' };
    const rc = row.receipt_json ? JSON.parse(row.receipt_json) : {}, cu = rc.customer || {};
    try {
      const r = await YK.createRefund({ payment_id: row.yk_id, amount: amt, description: note || ('Возврат: ' + row.description), email: cu.email, phone: cu.phone,
        items: [{ description: row.description, amount: amt, quantity: 1 }], idem: `rf-${row.id}-${Math.round((row.refunded || 0) * 100)}-${Math.round(amt * 100)}` });
      db.prepare('INSERT OR IGNORE INTO payment_refunds (yk_id, payment_id, amount, status, by, note) VALUES (?,?,?,?,?,?)').run(r.id, row.id, amt, r.status, by || null, note || null);
      await applyRefund(r);
      return { ok: true, id: r.id, status: r.status, amount: amt };
    } catch (e) {
      console.error('[yk refund]', e.message, e.data ? JSON.stringify(e.data) : '');
      return { error: 'ЮKassa не приняла возврат: ' + e.message };
    }
  }
  async function syncRefund(id) { return applyRefund(await YK.getRefund(id)); }
  async function applyRefund(r) {
    const row = db.prepare('SELECT * FROM payments WHERE yk_id=?').get(r.payment_id); if (!row) return { unknown: true };
    db.prepare('INSERT OR IGNORE INTO payment_refunds (yk_id, payment_id, amount, status) VALUES (?,?,?,?)').run(r.id, row.id, Number(r.amount.value), r.status);
    db.prepare('UPDATE payment_refunds SET status=?, receipt_status=? WHERE yk_id=?').run(r.status, r.receipt_registration || null, r.id);
    if (r.status !== 'succeeded' || !db.prepare("UPDATE payment_refunds SET done_at=datetime('now') WHERE yk_id=? AND done_at IS NULL").run(r.id).changes) return { ok: true, status: r.status };
    const p = await YK.getPayment(row.yk_id), refunded = p.refunded_amount ? Number(p.refunded_amount.value) : Number(r.amount.value), full = refunded >= row.amount - 0.005;
    db.prepare("UPDATE payments SET refunded=?, status=CASE WHEN ? THEN 'refunded' ELSE status END, updated_at=datetime('now') WHERE id=?").run(refunded, full ? 1 : 0, row.id);
    const u = userOf(row.user_id);
    if (row.product === 'payg' && hooks.payg) { try { hooks.payg.onRefund(row, Number(r.amount.value)); } catch (e) { console.error('[payg refund]', e.message); } }   // PAYG: deduct the refund from the balance
    if (full) {
      if (row.client_payment_id) PARTNERS.refund(row.client_payment_id, true, 'возврат через ЮKassa', 'yookassa');
      if (row.request_id) db.prepare("UPDATE requests SET status='rejected', paid_at=NULL, admin_note=?, updated_at=datetime('now') WHERE id=?").run(`Оплата ${rub(row.amount)} возвращена.`, row.request_id);
      const other = db.prepare("SELECT 1 FROM payments WHERE user_id=? AND product=? AND status='succeeded' AND id<>? AND period_end > ?").get(row.user_id, row.product, row.id, new Date().toISOString());
      if (!row.test && !other && u) {
        if (row.product === 'catalog') { try { await CL.onRefund(u, row.id); } catch (e) { console.error('[catalog refund]', e.message); } }
        if (row.product === 'data') { db.prepare('UPDATE users SET pos_limit=1000 WHERE id=? AND pos_limit=?').run(u.id, LIM[row.plan] || -1); try { const kdb = new Database(KB_DB); kdb.prepare("UPDATE users SET tariff='free', req_limit=1000 WHERE lower(email)=? AND tariff=?").run(String(u.email).toLowerCase(), row.plan); kdb.close(); } catch {} }
        if (row.product === 'consultant') { const shops = readJson(SHOPS, null); for (const k of Object.keys(shops || {})) if (shops[k].paidUntil && row.request_id && db.prepare('SELECT 1 FROM requests WHERE id=? AND widget_key=?').get(row.request_id, k)) { delete shops[k].paidUntil; delete shops[k].plan; writeJson(SHOPS, shops); } }
      }
    }
    try { if (u) await mail.notify(u, 'paymentRefund', { amount: Number(r.amount.value), what: row.description, full }); } catch {}
    await tgNotify(`↩️ возврат ${rub(Number(r.amount.value))}: ${who(u)}, ${row.test ? 'тестовый платёж' : row.description}${full ? '' : ' (частичный)'}`);
    return { ok: true, status: r.status, full };
  }

  // ---------- e-mails ----------
  const C = { ink: '#0f1b33', muted: '#6b7488', ok: '#12a660', blue: '#0a5bd8', line: '#e3e8f2' };
  const P = s => `<p style="margin:0 0 12px;font:15px/1.6 Arial,Helvetica,sans-serif;color:${C.ink}">${s}</p>`;
  const BTN = (h, t) => `<p style="margin:18px 0"><a href="${h}" style="display:inline-block;background:${C.blue};color:#fff;text-decoration:none;padding:12px 24px;border-radius:10px;font:700 15px Arial,Helvetica,sans-serif">${t}</a></p>`;
  if (mail && mail.T) {
    mail.T.paymentOk = (d, lang, t) => ({ cat: 'account', subject: t(`Оплата ${rub(d.amount)} получена — ALPARTA`, `Payment of ${rub(d.amount)} received — ALPARTA`), pre: t(`Тариф действует до ${d.until}`, `Your plan is active until ${d.until}`),
      title: t('Оплата получена', 'Payment received'),
      body: P(t(`Спасибо! Оплата <b>${esc(rub(d.amount))}</b>${d.method ? ' (' + esc(d.method) + ')' : ''} прошла.`, `Thank you! Your payment of <b>${esc(rub(d.amount))}</b> went through.`))
        + P(t(`${esc(d.what)} — действует до <b>${esc(d.until)}</b>.`, `${esc(d.what)} — active until <b>${esc(d.until)}</b>.`))
        + P(`<span style="color:${C.muted};font-size:13px">${t('Кассовый чек придёт отдельным письмом. История оплат — в кабинете, раздел «Оплата и счета».', 'The receipt will arrive in a separate email. Payment history is in your account.')}</span>`)
        + BTN(BASE_URL + '/lk/billing', t('Оплата и счета', 'Payments')) });
    mail.T.paymentRefund = (d, lang, t) => ({ cat: 'account', subject: t(`Возврат ${rub(d.amount)} — ALPARTA`, `Refund of ${rub(d.amount)} — ALPARTA`), pre: t('Деньги вернутся на карту или счёт', 'The money will return to your card or account'),
      title: t('Возврат оформлен', 'Refund issued'),
      body: P(t(`Оформили возврат <b>${esc(rub(d.amount))}</b> по оплате «${esc(d.what)}». Деньги вернутся тем же способом, которым вы платили, обычно в течение нескольких дней (зависит от банка).`, `We have refunded <b>${esc(rub(d.amount))}</b>. The money returns the same way you paid, usually within a few days.`))
        + BTN(BASE_URL + '/lk/billing', t('Оплата и счета', 'Payments')) });
  }

  // ---------- cabinet ----------
  const ST = { new: ['Создаётся', 'gray'], pending: ['Ждём оплату', 'o'], waiting_for_capture: ['Подтверждается', 'o'], succeeded: ['Оплачен', 'g'], canceled: ['Не прошёл', 'r'], refunded: ['Возврат', 'r'], error: ['Ошибка', 'r'] };
  const UST = { created: ST.new, pending: ST.pending, paid: ST.succeeded, canceled: ST.canceled, refunded: ST.refunded, failed: ST.error };   // unified status -> label and color
  const badge = (s, kind) => { const e = ST[s] || UST[PST.unify(s, kind)] || [s, 'gray']; return `<span class="badge ${e[1]}">${e[0]}</span>`; };
  const CSS = `<style>.pay-grid{display:grid;grid-template-columns:1.3fr 1fr;gap:14px}.pay-per{display:flex;gap:8px;flex-wrap:wrap}.pay-per label{display:flex;gap:8px;align-items:center;border:1px solid #d6e0ef;border-radius:10px;padding:9px 14px;cursor:pointer;font-weight:600;margin:0}
  .pay-per input{width:auto;margin:0}.pay-sum{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;background:#f2f7ff;border:1px solid #cfe0fb;border-radius:12px;padding:12px 16px;margin-top:12px}
  .pay-sum b{font-size:22px;color:#0a1a3f}.pay-sum s{color:#8a94a6;margin-right:8px}.pay-m{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}.pay-m span{font-size:12.5px;font-weight:700;border:1px solid #d6e0ef;border-radius:999px;padding:4px 10px;color:#24324d;background:#fff}
  .pay-test{display:inline-block;white-space:nowrap;font-size:12.5px;font-weight:700;color:#8a5a00;background:#fff4dc;border:1px solid #f1d58f;border-radius:999px;padding:3px 10px;margin-left:8px;vertical-align:middle}
  @media(max-width:700px){.pay-grid{grid-template-columns:1fr}}</style>`;

  function billingBlock(u, q) {
    if (!enabledFor(u)) return '';
    q = q || {};
    const D = discountsFor(u), opts = [], prices = {};
    for (const p of PRODUCTS_PAY) for (const it of PLANS[p].items.filter(x => x.price > 0)) {
      const k = p + ':' + it.id; opts.push([p, k, `${it.name} — ${rub(it.price)} / мес`]);
      for (const per of Object.keys(PERIODS)) { const c = quote(u, p, it.id, per, D); prices[k + ':' + per] = [c.gross, c.amount, c.pct, c.note]; }
    }
    const qp = String(q.p || ''), qt = String(q.t || ''), sel = planOf(qp, qt) ? qp + ':' + qt : planOf(qp, 'start') ? qp + ':start' : '';
    const optHtml = PRODUCTS_PAY.map(p => `<optgroup label="${esc(PLANS[p].title)}">${opts.filter(o => o[0] === p).map(o => `<option value="${o[1]}"${o[1] === sel ? ' selected' : ''}>${esc(o[2])}</option>`).join('')}</optgroup>`).join('');
    const err = q.pay_err ? `<p class=err>${esc(String(q.pay_err).slice(0, 300))}</p>` : '';
    const rows = db.prepare("SELECT * FROM payments WHERE user_id=? AND status<>'new' ORDER BY id DESC LIMIT 50").all(u.id);
    const hist = rows.length ? `<div class=card id=payhist><h3>Онлайн-оплаты</h3><div class=tw><table><tr><th>№</th><th>Дата</th><th>За что</th><th>Сумма</th><th>Способ</th><th>Статус</th><th>Действует до</th></tr>${rows.map(r => `<tr><td>${r.id}</td><td>${d10(r.created_at)}</td><td>${esc(r.description.replace(/^ALPARTA: /, ''))}${r.discount_pct ? `<br><span class=muted style=font-size:12.5px>скидка ${r.discount_pct}% ${esc(r.discount_note || '')}</span>` : ''}</td><td style=white-space:nowrap><b>${esc(rub(r.amount))}</b>${r.refunded ? `<br><span class=muted style=font-size:12.5px>возврат ${esc(rub(r.refunded))}</span>` : ''}</td><td>${esc(r.method_title || '—')}</td><td>${badge(r.status)}${r.status === 'pending' && r.confirmation_url ? ` <a href="${esc(r.confirmation_url)}">оплатить</a>` : ''}${process.env.PAY_RECEIPT_LINK !== '0' && RCP.canView(r, u, false) ? ` <a href="/lk/pay/receipt?id=${esc(r.uid)}">чек</a>` : ''}</td><td>${r.period_end && r.status === 'succeeded' ? d10(r.period_end) : '—'}</td></tr>`).join('')}</table></div></div>` : '';
    return CSS + `<div class=card id=pay><h3>Оплатить онлайн${enabled() ? '' : '<span class=pay-test>тест: видно только админам</span>'}</h3>
      <p class=muted>Картой, через СБП, SberPay или T-Pay. Тариф включится сразу после оплаты, кассовый чек придёт на ${esc(fakeMail(u.email) ? 'телефон' : u.email)}. Юрлицам и ИП удобнее по счёту — форма ниже.</p>${err}
      <form method=post action=/lk/pay/create><div class=pay-grid><div><label>Сервис и тариф</label><select name=what id=pay-what required onchange=payUpd()><option value="">— выберите —</option>${optHtml}</select></div>
      <div><label>Период</label><div class=pay-per><label><input type=radio name=period value=month checked onchange=payUpd()> Месяц</label><label><input type=radio name=period value=year onchange=payUpd()> Год (выгоднее)</label></div></div></div>
      <div class=pay-sum><span class=muted id=pay-hint>Выберите тариф</span><span><s id=pay-old></s><b id=pay-total></b></span></div>
      <div class=lk-form-f style=margin-top:12px><button class="btn grad" id=pay-btn disabled>Оплатить</button><span class=muted>🎁 Скидки не суммируются, применяем наибольшую: за год −20%, первым 30 магазинам −30% на год, консультант + ALPARTA Data −15%, промокод партнёра.</span></div>
      <div class=pay-m><span>Банковская карта</span><span>СБП</span><span>SberPay</span><span>T-Pay</span><span>ЮMoney</span></div>
      <p class=muted style="font-size:13px;margin:10px 0 0">Нажимая «Оплатить», вы принимаете <a href=/oferta>оферту</a>. Условия оплаты и возврата: <a href=/payment>alparta.ru/payment</a>. Платёж принимает ЮKassa, данные карты нам не передаются.</p></form>
      <script>var PAYP=${JSON.stringify(prices)};function payUpd(){var w=document.getElementById('pay-what').value,per=(document.querySelector('input[name=period]:checked')||{}).value||'month',x=PAYP[w+':'+per],t=document.getElementById('pay-total'),o=document.getElementById('pay-old'),h=document.getElementById('pay-hint'),b=document.getElementById('pay-btn');
      if(!x){t.textContent='';o.textContent='';h.textContent='Выберите тариф';b.disabled=true;return}b.disabled=false;t.textContent=x[1].toLocaleString('ru-RU')+' ₽';o.textContent=x[2]?x[0].toLocaleString('ru-RU')+' ₽':'';h.textContent=(per==='year'?'За 12 месяцев':'За 1 месяц')+(x[2]?', скидка '+x[2]+'% '+x[3]:'')}payUpd()</script></div>` + hist;
  }

  const page = (u, title, html) => layout(title, `<div class=card style="max-width:640px;margin:0 auto;text-align:center;padding:34px 24px">${html}</div>`, u, '/lk/billing');

  function routes(app) {
    app.post('/lk/pay/create', requireUser, async (req, res) => {
      const u = req.user;
      if (!enabledFor(req.realAdmin || u) || (req.realAdmin && !enabled())) return res.redirect('/lk/billing');
      const [product, plan] = String(req.body.what || '').split(':');
      const r = await start(u, { product, plan, period: req.body.period === 'year' ? 'year' : 'month' }, (req.realAdmin || u).email);
      if (r.error) return res.redirect('/lk/billing?pay_err=' + encodeURIComponent(r.error) + '#pay');
      res.redirect(303, r.url);
    });

    app.get('/lk/pay/return', requireUser, async (req, res) => {
      const row = db.prepare('SELECT * FROM payments WHERE uid=?').get(String(req.query.id || ''));
      const u = req.user;
      if (!row || (row.user_id !== u.id && !isAdmin(req.realAdmin || u))) return res.redirect('/lk/billing');
      if (row.yk_id && !PST.isFinal(row.status)) { try { await syncPayment(row.yk_id); } catch (e) { console.error('[yk return]', e.message); } }
      const r = db.prepare('SELECT * FROM payments WHERE id=?').get(row.id);
      if (r.status === 'succeeded' || r.status === 'refunded') return res.send(page(u, 'Оплата прошла', `<div style=font-size:52px>✅</div><h2>Оплата прошла</h2><p><b>${esc(rub(r.amount))}</b> — ${esc(r.description.replace(/^ALPARTA: /, ''))}${r.method_title ? ' · ' + esc(r.method_title) : ''}</p>
        ${r.test ? '<p class=muted>Тестовый платёж: тариф не меняется, деньги вернём.</p>' : r.product === 'payg' ? '<p>Баланс пополнен: консультант заработает в течение минуты, если был на паузе.</p>' : r.period_end ? `<p>Тариф включён и действует до <b>${d10(r.period_end)}</b>.</p>` : '<p class=muted>Включаем тариф, это займёт до минуты.</p>'}
        <p class=muted>Кассовый чек придёт на почту от ЮKassa. Письмо с подтверждением — от ALPARTA.</p><p><a class="btn grad" href=${r.product === 'payg' ? '/lk/payg' : '/lk'}>${r.product === 'payg' ? 'К балансу' : 'В кабинет'}</a> <a class="btn ghost" href=/lk/billing#payhist>История оплат</a></p>`));
      if (r.status === 'canceled' || r.status === 'error') {
        const why = { insufficient_funds: 'недостаточно средств', card_expired: 'истёк срок карты', expired_on_confirmation: 'время на оплату истекло', canceled_by_merchant: 'платёж отменён', '3d_secure_failed': 'не пройдено подтверждение банка', payment_method_limit_exceeded: 'превышен лимит по карте', fraud_suspected: 'банк заподозрил мошенничество', call_issuer: 'банк отклонил оплату', general_decline: 'банк отклонил оплату', permission_revoked: 'отозвано разрешение' }[String(r.cancel_reason || '').split(': ')[1]] || '';
        return res.send(page(u, 'Оплата не прошла', `<div style=font-size:52px>⚠️</div><h2>Оплата не прошла</h2><p>${why ? 'Причина: ' + esc(why) + '. ' : ''}Деньги не списаны.</p><p class=muted>Попробуйте ещё раз другим способом — СБП, SberPay, T-Pay или другой картой. Если не получается, напишите нам: info@alparta.ru, Telegram @NewALPARTABot.</p><p><a class="btn grad" href=/lk/billing#pay>Попробовать ещё раз</a> <a class="btn ghost" href=/lk/billing#inv>Оплатить по счёту</a></p>`));
      }
      return res.send(page(u, 'Ждём подтверждение оплаты', `<div style=font-size:52px>⏳</div><h2>Ждём подтверждение оплаты</h2><p>Если вы уже оплатили, банк подтвердит платёж в течение пары минут — страница обновится сама.</p>${r.confirmation_url ? `<p><a class="btn grad" href="${esc(r.confirmation_url)}">Перейти к оплате</a></p>` : ''}<p><a class=btn-link href=/lk/billing#payhist>История оплат</a></p><script>setTimeout(function(){location.reload()},5000)</script>`));
    });

    // Gateway notifications. The body is not trusted: only event and object.id are taken, the object itself is re-fetched.
    // Receipt page: built from the stored receipt, opened by the payer or an admin (PAY_RECEIPT_LINK=0 hides it).
    app.get('/lk/pay/receipt', requireUser, (req, res) => {
      const row = db.prepare('SELECT * FROM payments WHERE uid=?').get(String(req.query.id || ''));
      const u = req.user;
      if (process.env.PAY_RECEIPT_LINK === '0' || !RCP.canView(row, u, isAdmin(req.realAdmin || u))) return res.redirect('/lk/billing');
      const v = RCP.view(row);
      const lines = v.items.map(i => `<tr><td>${esc(i.name)}</td><td>${esc(rub(i.sum))}</td></tr>`).join('');
      res.send(page(u, 'Кассовый чек', `<h2>Кассовый чек № ${v.number}</h2><p class=muted>${esc(d10(v.date))}${v.method ? ' · ' + esc(v.method) : ''}</p>
        <div class=tw><table><tr><th>За что</th><th>Сумма</th></tr>${lines}</table></div>
        <p><b>${esc(rub(v.total))}</b>${v.refunded ? `<br><span class=muted>возврат ${esc(rub(v.refunded))}</span>` : ''}</p>
        <p class=muted>Кассовый чек придёт на почту от ЮKassa${v.customer ? ' (' + esc(v.customer) + ')' : ''}.</p><p><a class="btn grad" href=/lk/billing#payhist>В кабинет</a></p>`));
    });

    const isLocal = req => /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress || '') && !req.headers['x-real-ip'];   // the reverse proxy always sets X-Real-IP
    app.post('/api/yookassa/webhook', express.json({ limit: '64kb', type: () => true }), async (req, res) => {
      const ip = String(req.headers['x-real-ip'] || req.socket.remoteAddress || ''), b = req.body || {}, ev = String(b.event || '').slice(0, 40), id = String(b.object && b.object.id || '').slice(0, 64);
      const chk = WH.check({ body: b, ip, local: isLocal(req), ipCheck: process.env.YK_IP_CHECK !== '0', ipAllowed: YK.ipAllowed });
      if (!chk.ok) { logEv(ev, id, ip, 0, chk.note); return res.status(chk.status).json({ ok: false }); }
      if (WH.isReplay(db, ev, id)) { logEv(ev, id, ip, 1, 'replay skipped'); return res.json({ ok: true, replay: true }); }
      try {
        const r = ev.startsWith('refund.') ? await syncRefund(id) : await syncPayment(id);
        logEv(ev, id, ip, 1, r.unknown ? 'не наш платёж' : r.status || ''); res.json({ ok: true });
      } catch (e) { logEv(ev, id, ip, 0, e.message); console.error('[yk webhook]', e.message); res.status(500).json({ ok: false }); }
    });

    // internal, for yk_cli.js (from the server itself only): test payment, refund, reconciliation
    app.post('/api/yookassa/internal', express.json({ limit: '16kb' }), async (req, res) => {
      const tok = crypto.createHmac('sha256', SECRET).update('yk-internal').digest('hex');
      if (!isLocal(req) || String(req.headers['x-yk-internal'] || '') !== tok) return res.status(404).end();
      const b = req.body || {};
      try {
        if (b.action === 'test') { const u = db.prepare('SELECT * FROM users WHERE lower(email)=?').get(String(b.email || '').toLowerCase()); if (!u || !isAdmin(u)) return res.json({ error: 'нужен админ' }); return res.json(await start(u, { test: true, amount: b.amount || 10 }, 'cli')); }
        if (b.action === 'refund') { const row = db.prepare('SELECT * FROM payments WHERE yk_id=? OR id=?').get(String(b.id), Number(b.id) || -1); return res.json(await refund(row, b.amount, 'cli', b.note)); }
        if (b.action === 'sync') { const row = db.prepare('SELECT * FROM payments WHERE yk_id=? OR id=?').get(String(b.id), Number(b.id) || -1); if (!row) return res.json({ error: 'нет платежа' }); await syncPayment(row.yk_id); return res.json(db.prepare('SELECT id, yk_id, status, paid, amount, refunded, method_title, receipt_status, applied_at, period_end, request_id, client_payment_id, error FROM payments WHERE id=?').get(row.id)); }
        res.json({ error: 'action: test | refund | sync' });
      } catch (e) { res.json({ error: e.message, data: e.data }); }
    });

    // admin
    app.get('/admin/payments', requireAdmin, (req, res) => {
      const list = db.prepare('SELECT p.*, u.email, u.company FROM payments p JOIN users u ON u.id=p.user_id ORDER BY p.id DESC LIMIT 300').all();
      const ok = db.prepare("SELECT count(*) n, coalesce(sum(amount-refunded),0) s FROM payments WHERE status='succeeded' AND test=0").get();
      const ev = db.prepare('SELECT * FROM yk_events ORDER BY id DESC LIMIT 15').all();
      const c = YK.cfg();
      res.send(layout('Онлайн-оплаты', CSS + `${req.query.msg ? `<div class=card style="border-color:#bfe0c9;background:#f3fbf6">${esc(String(req.query.msg).slice(0, 500))}</div>` : ''}
        <div class=card><h2 style=margin:0>Онлайн-оплаты (ЮKassa)</h2><p class=muted>Клиентам ${enabled() ? '<b style=color:#12a660>включено</b>' : '<b>выключено</b> (PAY_ENABLED≠1, видят только админы)'} · прошло ${ok.n} на ${rub(ok.s)} (без тестов) · чек: vat_code ${c.vat_code}, СНО ${c.tax_system_code || 'не передаём'}, ${c.payment_subject}/${c.payment_mode} · автоплатежи ${c.save_method ? 'вкл.' : 'выкл.'}</p>
        <p class=muted style=font-size:13.5px>Вебхук: <code>${BASE_URL}/api/yookassa/webhook</code> — события payment.succeeded, payment.canceled, refund.succeeded.</p>
        <form method=post action=/admin/payments/test style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap"><div><label>Тестовый платёж от вашего имени, ₽</label><input name=amount value=10 type=number min=1 max=1000 style=width:120px></div><button class="btn sm">Создать и перейти к оплате</button></form></div>
        <div class=card>${list.length ? `<div class=tw><table><tr><th>№</th><th>Дата</th><th>Клиент</th><th>За что</th><th>Сумма</th><th>Статус</th><th>Чек</th><th></th></tr>${list.map(r => `<tr><td>${r.id}${r.test ? '<br><span class=muted style=font-size:12px>тест</span>' : ''}</td><td>${d10(r.created_at)}</td><td><a href=/admin/u/${r.user_id}>${esc(r.email)}</a>${r.company ? '<br>' + esc(r.company) : ''}</td><td>${esc(r.description.replace(/^ALPARTA: /, ''))}${r.discount_pct ? `<br><span class=muted style=font-size:12.5px>−${r.discount_pct}% ${esc(r.discount_note || '')}</span>` : ''}${r.period_end ? `<br><span class=muted style=font-size:12.5px>до ${d10(r.period_end)}</span>` : ''}<br><span class=muted style=font-size:11.5px>${esc(r.yk_id || '')}</span>${r.error ? `<br><span class=err style=font-size:12.5px>${esc(r.error.slice(0, 300))}</span>` : ''}</td>
          <td style=white-space:nowrap><b>${esc(rub(r.amount))}</b>${r.refunded ? `<br><span class=muted style=font-size:12.5px>возврат ${esc(rub(r.refunded))}</span>` : ''}</td><td>${badge(r.status)}<br><span class=muted style=font-size:12.5px>${esc(r.method_title || '')}</span></td><td>${esc(r.receipt_status || '—')}</td>
          <td>${r.status === 'succeeded' ? `<form method=post action=/admin/payments/${r.id}/refund onsubmit="return confirm('Вернуть ${esc(rub(r.amount - (r.refunded || 0)))} клиенту ${esc(r.email)}?')"><button class="btn ghost sm">Возврат</button></form>` : r.yk_id && r.status !== 'refunded' ? `<form method=post action=/admin/payments/${r.id}/sync><button class="btn ghost sm">Обновить</button></form>` : ''}</td></tr>`).join('')}</table></div>` : '<p class=muted style=margin:0>Онлайн-оплат пока нет.</p>'}</div>
        <div class=card><h3>Уведомления ЮKassa</h3>${ev.length ? `<div class=tw><table><tr><th>Когда</th><th>Событие</th><th>Объект</th><th>IP</th><th>Итог</th></tr>${ev.map(e => `<tr><td>${esc(e.at)}</td><td>${esc(e.event || '')}</td><td style=font-size:12.5px>${esc(e.obj_id || '')}</td><td>${esc(e.ip || '')}</td><td>${e.ok ? '✅' : '⛔'} ${esc(e.note || '')}</td></tr>`).join('')}</table></div>` : '<p class=muted style=margin:0>Ещё не приходили.</p>'}</div>`, req.user, '/admin/payments'));
    });
    app.post('/admin/payments/test', requireAdmin, async (req, res) => {
      const r = await start(req.user, { test: true, amount: req.body.amount }, req.user.email);
      if (r.error) return res.redirect('/admin/payments?msg=' + encodeURIComponent(r.error));
      res.redirect(303, r.url);
    });
    app.post('/admin/payments/:id/refund', requireAdmin, async (req, res) => {
      const row = db.prepare('SELECT * FROM payments WHERE id=?').get(Number(req.params.id));
      const r = await refund(row, null, req.user.email);
      res.redirect('/admin/payments?msg=' + encodeURIComponent(r.error || `Возврат ${rub(r.amount)}: ${r.status === 'succeeded' ? 'выполнен' : 'в обработке (' + r.status + ')'}`));
    });
    app.post('/admin/payments/:id/sync', requireAdmin, async (req, res) => {
      const row = db.prepare('SELECT * FROM payments WHERE id=?').get(Number(req.params.id));
      let msg = 'Обновлено';
      try { if (row && row.yk_id) await syncPayment(row.yk_id); } catch (e) { msg = e.message; }
      res.redirect('/admin/payments?msg=' + encodeURIComponent(msg));
    });
  }

  // reconciliation every 10 minutes, in case a notification did not arrive (or the webhook is not yet enabled in the gateway)
  async function reconcile() {
    for (const r of db.prepare("SELECT yk_id FROM payments WHERE yk_id IS NOT NULL AND status IN ('pending','waiting_for_capture') AND created_at > datetime('now','-3 days')").all()) { try { await syncPayment(r.yk_id); } catch (e) { console.error('[yk reconcile]', e.message); } }
    for (const r of db.prepare("SELECT yk_id FROM payment_refunds WHERE status='pending' AND created_at > datetime('now','-7 days')").all()) { try { await syncRefund(r.yk_id); } catch (e) { console.error('[yk reconcile rf]', e.message); } }
  }
  setInterval(() => reconcile().catch(() => {}), 600e3).unref();

  return { routes, billingBlock, enabledFor, start, refund, syncPayment, syncRefund, quote, hooks };
};
