// ALPARTA 'Pay as you go' plan: internal customer balance in the account, prepayment through the payment provider (pay.js),
// charge per consultant dialog, low-balance reminders, a clear bot pause at zero. Connection works as usual: request -> widget key -> code on the site.
//
// How it works:
//   - Settings (dialog price, minimum top-up, buttons, reminder threshold) - payg_cfg.js, file data/payg.json, edited in /admin/payg.
//   - Tables in alparta.db: payg_accounts (balance, widget key, charge cursor), payg_ledger (journal: top-ups, charges, adjustments, refunds).
//   - Top-up: POST /lk/payg/topup -> provider payment (payments.product='payg') -> pay.js activate -> PAYG.creditFromPayment (once, per payments.id).
//   - Dialogs are counted from the widget dialog log (Postgres): a dialog = the first visitor message or a message after a pause longer than sessionHours (6 h) from the previous one.
//     Once a minute tick() charges the price for each new dialog after the cursor (cursor and balance change in one transaction, so a retry is safe).
//     Dialogs before the first top-up (trial) are not charged: on activation the cursor = the last dialog before the top-up.
//   - Balance below the dialog price -> paygPaused=true is set for the widget in widget_shops.json; the chat service answers the buyer with a polite 'consultant temporarily unavailable'
//     (the widget stays on the site, does not vanish silently, the dialog is not logged or charged). After a top-up the flag is cleared (up to 30 seconds for the widget cache).
//   - Low balance (fewer than lowDialogs dialogs) and zero -> e-mail to the customer and a notice in the account.
// Rollback: restore the *.bak files made at deploy time (tables are not dropped; they can be renamed with --archive-tables).
const fs = require('fs');
const CFG = require('./payg_cfg');
const { rub, esc } = CFG;
const SHOPS = (process.env.WIDGET_DATA_DIR || './data/consultant') + '/widget_shops.json';
const DIALOGS_TABLE = process.env.WIDGET_DIALOGS_TABLE || 'widget_dialogs';   // dialog log table in the consultant Postgres
const PROTECTED_KEYS = new RegExp(process.env.PAYG_PROTECTED_KEY_PREFIXES || '^(test_)');   // service widgets are left alone (as in trials.js)

const readJson = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } };
function writeJson(f, data) { const tmp = f + '.tmp-' + process.pid; fs.writeFileSync(tmp, JSON.stringify(data, null, 1)); fs.renameSync(tmp, f); }
const r2 = x => Math.round(Number(x) * 100) / 100;
const sqlDate = s => new Date(String(s).replace(' ', 'T') + (/[Zz+]/.test(String(s)) ? '' : 'Z'));
const d16 = s => s ? sqlDate(s).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const pgPass = () => process.env.DATA_DB_PASS || '';
const isTestU = u => !!u && /@example[.]com$/i.test(u.email);   // test customers: no owner notification
const fakeMail = e => !e || /@telegram\.alparta$/i.test(e) || /@example[.]com$/i.test(e);   // example.com - test customers, no e-mails sent to them

module.exports = function payg(deps) {
  const { db, layout, esc: _esc, requireUser, requireAdmin, isAdmin, tgNotify, BASE_URL, mail, express } = deps;
  const { page } = require('./landing');
  const hooks = { pay: null };   // PAY is set by server.js after creation: PAYG.setPay(PAY)

  db.exec(`CREATE TABLE IF NOT EXISTS payg_accounts (user_id INTEGER PRIMARY KEY, balance REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 0, activated_at TEXT, widget_key TEXT,
      cursor_id INTEGER, paused INTEGER NOT NULL DEFAULT 0, low_notified_at TEXT, zero_notified_at TEXT, dialogs_total INTEGER NOT NULL DEFAULT 0, charged_total REAL NOT NULL DEFAULT 0,
      topup_total REAL NOT NULL DEFAULT 0, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT);
    CREATE TABLE IF NOT EXISTS payg_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL, balance_after REAL NOT NULL, dialogs INTEGER, price REAL,
      payment_id INTEGER, ref TEXT UNIQUE, note TEXT, by TEXT, created_at TEXT DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS payg_ledger_u ON payg_ledger(user_id, id);
    CREATE TABLE IF NOT EXISTS billing_prefs (user_id INTEGER PRIMARY KEY, mode TEXT, at TEXT);`);   // BILLING: customer choice when switching plan (now/after)

  const userOf = id => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  const accOf = uid => db.prepare('SELECT * FROM payg_accounts WHERE user_id=?').get(uid) || null;
  const keyOf = uid => { const r = db.prepare("SELECT widget_key k FROM requests WHERE user_id=? AND product='consultant' AND status='done' AND widget_key IS NOT NULL ORDER BY id DESC LIMIT 1").get(uid); return r && r.k || null; };
  const who = u => u ? (u.company || u.email) : 'клиент';

  // ---------- consultant widget on the customer site ----------
  // paused=true -> the widget stays but answers 'temporarily unavailable'; paused=false -> lift it. Enable the widget if the trial has ended (the customer topped up).
  function applyShop(key, paused, uid) {
    if (!key || PROTECTED_KEYS.test(key)) return false;
    const shops = readJson(SHOPS, null); if (!shops || !shops[key]) return false;
    const s = shops[key]; let ch = false;
    // BILLING: plan switch without disabling the widget. The subscription is still active: 'Pay as you go' charges after it ends (paygFrom), or immediately by customer choice (mode=now, the subscription remainder is not recalculated)
    const pf = uid ? db.prepare('SELECT mode FROM billing_prefs WHERE user_id=?').get(uid) : null, subOn = !!(s.paidUntil && new Date(s.paidUntil) > new Date() && s.plan && s.plan !== 'trial' && s.plan !== 'payg');
    if (!s.payg) { s.payg = true; ch = true; if (subOn) { if (pf && pf.mode === 'now') s.paidUntil = new Date().toISOString(); else s.paygFrom = s.paidUntil; } }
    else if (subOn && s.paygFrom && pf && pf.mode === 'now') { delete s.paygFrom; s.paidUntil = new Date().toISOString(); ch = true; }
    if (s.enabled === false) { s.enabled = true; ch = true; }
    if (s.trialExpired) { delete s.trialExpired; ch = true; }
    if (paused && !s.paygPaused) { s.paygPaused = true; ch = true; }
    if (!paused && s.paygPaused) { delete s.paygPaused; ch = true; }
    if (ch) writeJson(SHOPS, shops);
    return ch;
  }

  // ---------- postings ----------
  const ensure = uid => { db.prepare('INSERT OR IGNORE INTO payg_accounts (user_id) VALUES (?)').run(uid); return accOf(uid); };
  // add/remove money; ref is an idempotency key (the same ref is not posted twice)
  const post = db.transaction((uid, kind, amount, o) => {
    o = o || {};
    if (o.ref && db.prepare('SELECT 1 FROM payg_ledger WHERE ref=?').get(o.ref)) return { dup: true, acc: accOf(uid) };
    const acc = ensure(uid), bal = r2(acc.balance + amount);
    db.prepare('INSERT INTO payg_ledger (user_id, kind, amount, balance_after, dialogs, price, payment_id, ref, note, by) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(uid, kind, r2(amount), bal, o.dialogs || null, o.price || null, o.paymentId || null, o.ref || null, o.note || null, o.by || null);
    const up = kind === 'topup' || kind === 'adjust' && amount > 0;
    db.prepare(`UPDATE payg_accounts SET balance=?, updated_at=datetime('now'),
        topup_total=topup_total+?, charged_total=charged_total+?, dialogs_total=dialogs_total+?,
        active=CASE WHEN ? THEN 1 ELSE active END, activated_at=CASE WHEN ? AND activated_at IS NULL THEN datetime('now') ELSE activated_at END
        WHERE user_id=?`).run(bal, kind === 'topup' ? amount : 0, kind === 'charge' ? -amount : 0, o.dialogs || 0, up ? 1 : 0, up ? 1 : 0, uid);
    return { ok: true, acc: accOf(uid) };
  });

  // called from pay.js after a successful payment (once per payment)
  function creditFromPayment(row, u) {
    const r = post(row.user_id, 'topup', row.amount, { paymentId: row.id, ref: 'pay:' + row.id, note: 'Пополнение через ЮKassa ' + (row.yk_id || ''), by: 'yookassa' });
    if (r.dup) return { dup: true, acc: r.acc };
    afterChange(row.user_id, { topup: row.amount });
    return { ok: true, acc: accOf(row.user_id) };
  }
  // payment refund (full or partial): the same amount is deducted from the balance (it may go negative: then the widget is paused until a top-up)
  function onRefund(row, amount) {
    const r = post(row.user_id, 'refund', -Math.abs(amount), { paymentId: row.id, ref: 'rf:' + row.id + ':' + Math.round(amount * 100) + ':' + Math.round((row.refunded || 0) * 100), note: 'Возврат платежа ' + (row.yk_id || ''), by: 'yookassa' });
    if (!r.dup) afterChange(row.user_id, {});
  }
  // top-up by invoice (invoices.js, markInvoicePaid): ONE topup posting with ref inv:<id> (a repeat is not posted).
  // postInvoiceTopup is called inside the invoice status transaction; afterInvoiceTopup - after commit (widget pause, e-mail, notification).
  const postInvoiceTopup = row => post(row.user_id, 'topup', row.total, { ref: 'inv:' + row.id, note: 'Пополнение по счёту № ' + row.num, by: 'invoice' });
  const afterInvoiceTopup = row => afterChange(row.user_id, { topup: row.total, invoice: row.num });
  function adjust(uid, amount, by, note) {
    amount = r2(amount); if (!amount) return { error: 'Сумма не может быть нулевой' };
    const u = userOf(uid); if (!u) return { error: 'Клиент не найден' };
    post(uid, 'adjust', amount, { note: note || 'Корректировка администратором', by, ref: 'adj:' + uid + ':' + Date.now() + ':' + Math.random().toString(36).slice(2, 6) });
    afterChange(uid, {}); return { ok: true, acc: accOf(uid) };
  }

  // BILLING: 'balance running out' threshold = about 3 days of work at the customer's average 14-day spend, but not less than lowDialogs dialogs
  const lowOf = uid => { const S = CFG.settings(), base = S.price * S.lowDialogs; let n = 0; try { n = db.prepare("SELECT coalesce(sum(dialogs),0) n FROM payg_ledger WHERE user_id=? AND kind='charge' AND created_at>=datetime('now','-14 day')").get(uid).n; } catch {} return r2(Math.max(base, n / 14 * 3 * S.price)); };
  const shopOf = key => (key && readJson(SHOPS, {})[key]) || {};
  const holding = key => { const s = shopOf(key); return !!(s.paygFrom && new Date(s.paygFrom) > new Date()); };   // subscription still active: no charges and no 'Pay as you go' pause yet
  const paygOn = key => { const s = shopOf(key); return !!s.payg && !holding(key); };
  let sideFn = null;   // Telegram/MAX to the customer (trials.sideChannels), set by server.js
  const side = (u, key, text) => { try { sideFn && sideFn(u, { consultant: { key } }, text).catch(() => {}); } catch {} };
  // the customer switches to 'Pay as you go' themselves: remember the choice; apply it immediately if there is already a balance, otherwise on the first top-up (the widget is not touched meanwhile)
  function switchTo(uid, mode) {
    mode = mode === 'now' ? 'now' : 'after';
    db.prepare("INSERT INTO billing_prefs (user_id, mode, at) VALUES (?,?,datetime('now')) ON CONFLICT(user_id) DO UPDATE SET mode=excluded.mode, at=excluded.at").run(uid, mode);
    const acc = accOf(uid), S = CFG.settings(), key = keyOf(uid);
    if (acc && acc.active && acc.balance >= S.price && key) { try { applyShop(key, false, uid); } catch (e) { console.error('[payg] switch', e.message); } return { applied: true }; }
    return { applied: false };
  }

  // after a balance change: widget key, pause/unpause, reset reminder flags, top-up notification
  function afterChange(uid, o) {
    const S = CFG.settings(), acc = accOf(uid); if (!acc) return;
    const key = keyOf(uid);
    if (key && key !== acc.widget_key) db.prepare('UPDATE payg_accounts SET widget_key=?, cursor_id=NULL WHERE user_id=?').run(key, uid);
    let paused = acc.balance < S.price; if (paused && holding(key)) paused = false;
    if (key) { try { applyShop(key, paused, uid); } catch (e) { console.error('[payg] applyShop', e.message); } }
    db.prepare('UPDATE payg_accounts SET paused=? WHERE user_id=?').run(paused ? 1 : 0, uid);
    if (acc.balance >= S.price) db.prepare('UPDATE payg_accounts SET zero_notified_at=NULL WHERE user_id=?').run(uid);
    if (acc.balance >= lowOf(uid)) db.prepare('UPDATE payg_accounts SET low_notified_at=NULL WHERE user_id=?').run(uid);
    if (o && o.topup) { const u = userOf(uid); if (u && !fakeMail(u.email)) mail.notify(u, 'paygTopup', { amount: o.topup, balance: accOf(uid).balance, price: S.price, hasKey: !!key, invoice: o.invoice || null }).catch(e => console.error('[payg mail]', e.message)); }
    if (o && o.topup && !isTestU(userOf(uid))) tgNotify(`💰 пополнение баланса «По факту» ${rub(o.topup)}${o.invoice ? ' по счёту № ' + o.invoice : ''}: ${who(userOf(uid))}, баланс ${rub(accOf(uid).balance)}${key ? '' : ' (сайт ещё не подключён)'}`).catch(() => {});
  }

  // ---------- charging per dialog ----------
  let busy = false;
  async function tick() {
    if (busy) return { skipped: true }; busy = true;
    const out = { accounts: 0, charged: 0, dialogs: 0 };
    let c = null;
    try {
      const S = CFG.settings();
      const accs = db.prepare('SELECT * FROM payg_accounts WHERE active=1').all(); if (!accs.length) return out;
      const { Client } = require('pg');
      c = new Client({ host: process.env.DATA_DB_HOST || '127.0.0.1', user: process.env.DATA_DB_USER || '', password: pgPass(), database: process.env.DATA_DB_NAME || '', connectionTimeoutMillis: 8000, statement_timeout: 20000 }); await c.connect();
      for (const acc of accs) {
        try {
          const key = keyOf(acc.user_id);
          if (!key || PROTECTED_KEYS.test(key)) continue;
          const shop = key.slice(0, 12); out.accounts++;
          let cursor = acc.cursor_id;
          if (key !== acc.widget_key || cursor == null) {   // first time with this widget: start from the first top-up, do not charge the past
            const from = new Date(sqlDate(acc.activated_at || new Date().toISOString())).toISOString();
            cursor = (await c.query('SELECT coalesce(max(id),0)::bigint m FROM ' + DIALOGS_TABLE + ' WHERE shop=$1 AND at < $2', [shop, from])).rows[0].m;
            db.prepare('UPDATE payg_accounts SET widget_key=?, cursor_id=? WHERE user_id=?').run(key, Number(cursor), acc.user_id);
          }
          { const sh = shopOf(key);   // BILLING: widget on a subscription (no payg flag) or the subscription is still active (paygFrom) - dialogs are not charged, the cursor just moves
            if (!sh.payg || (sh.paygFrom && new Date(sh.paygFrom) > new Date())) { const m = (await c.query('SELECT coalesce(max(id),0)::bigint m FROM ' + DIALOGS_TABLE + ' WHERE shop=$1', [shop])).rows[0].m; db.prepare('UPDATE payg_accounts SET cursor_id=? WHERE user_id=?').run(Number(m), acc.user_id); continue; } }
          const rows = (await c.query(`SELECT d.id, d.at, d.visitor, (SELECT max(p.at) FROM ${DIALOGS_TABLE} p WHERE p.shop=d.shop AND p.visitor=d.visitor AND p.id<d.id) prev
              FROM ${DIALOGS_TABLE} d WHERE d.shop=$1 AND d.id>$2 AND d.q IS NOT NULL ORDER BY d.id LIMIT 5000`, [shop, Number(cursor)])).rows;
          if (rows.length) {
            const gap = S.sessionHours * 3600e3;
            const n = rows.filter(r => !r.visitor || !r.prev || new Date(r.at) - new Date(r.prev) > gap).length, last = Number(rows[rows.length - 1].id);
            const apply = db.transaction(() => {
              const cur = accOf(acc.user_id);
              if (cur.cursor_id != null && Number(cur.cursor_id) >= last) return false;   // already accounted for by another pass
              if (n > 0) post(acc.user_id, 'charge', -r2(n * S.price), { dialogs: n, price: S.price, note: `Диалогов: ${n}`, by: 'auto' });
              db.prepare('UPDATE payg_accounts SET cursor_id=? WHERE user_id=?').run(last, acc.user_id);
              return true;
            });
            if (apply() && n > 0) { out.charged += r2(n * S.price); out.dialogs += n; }
          }
          evaluate(acc.user_id);
        } catch (e) { console.error('[payg] аккаунт', acc.user_id, e.message); }
      }
    } catch (e) { console.error('[payg] tick', e.message); out.error = e.message; }
    finally { busy = false; try { c && await c.end(); } catch {} }
    return out;
  }

  // pause/resume and reminders
  function evaluate(uid) {
    const S = CFG.settings(), acc = accOf(uid); if (!acc || !acc.active) return;
    const u = userOf(uid), key = keyOf(uid), low = lowOf(uid), paused = acc.balance < S.price;
    if (key && !paygOn(key)) return;   // BILLING: widget on a subscription or the subscription is still active - no 'Pay as you go' pauses and reminders
    if (paused !== !!acc.paused || (key && paused !== !!(readJson(SHOPS, {})[key] || {}).paygPaused)) {
      db.prepare('UPDATE payg_accounts SET paused=? WHERE user_id=?').run(paused ? 1 : 0, uid);
      if (key) { try { applyShop(key, paused, uid); } catch (e) { console.error('[payg] applyShop', e.message); } }
    }
    if (paused) {
      if (!acc.zero_notified_at) {
        db.prepare("UPDATE payg_accounts SET zero_notified_at=datetime('now'), low_notified_at=coalesce(low_notified_at, datetime('now')) WHERE user_id=?").run(uid);
        if (u && !fakeMail(u.email)) mail.notify(u, 'paygZero', { balance: acc.balance, price: S.price, min: S.minTopup }).catch(e => console.error('[payg mail]', e.message));
        if (!isTestU(u)) { tgNotify(`⚠️ баланс «По факту» закончился: ${who(u)}, консультант на паузе до пополнения`).catch(() => {}); side(u, key, `ALPARTA: баланс «По факту» закончился, консультант на вашем сайте на паузе. Пополните баланс от ${rub(S.minTopup)}, он включится сам: ${BASE_URL}/lk/payg#topup`); }
      }
    } else if (acc.balance < low && !acc.low_notified_at) {
      db.prepare("UPDATE payg_accounts SET low_notified_at=datetime('now') WHERE user_id=?").run(uid);
      if (u && !fakeMail(u.email)) mail.notify(u, 'paygLow', { balance: acc.balance, price: S.price, dialogs: Math.floor(acc.balance / S.price), min: S.minTopup }).catch(e => console.error('[payg mail]', e.message));
      if (!isTestU(u)) { tgNotify(`🪫 баланс «По факту» заканчивается: ${who(u)}, ${rub(acc.balance)} (≈ ${Math.floor(acc.balance / S.price)} диалогов)`, { key: 'paygLow:' + uid }).catch(() => {}); side(u, key, `ALPARTA: на балансе «По факту» осталось ${rub(acc.balance)} (≈ ${Math.floor(acc.balance / S.price)} диалогов). Пополните, чтобы консультант не остановился: ${BASE_URL}/lk/payg#topup`); }
    }
  }

  // ---------- e-mails ----------
  const C = { ink: '#0f1b33', muted: '#6b7488', blue: '#0a5bd8' };
  const P = s => `<p style="margin:0 0 12px;font:15px/1.6 Arial,Helvetica,sans-serif;color:${C.ink}">${s}</p>`;
  const BTN = (h, t) => `<p style="margin:18px 0"><a href="${h}" style="display:inline-block;background:${C.blue};color:#fff;text-decoration:none;padding:12px 24px;border-radius:10px;font:700 15px Arial,Helvetica,sans-serif">${t}</a></p>`;
  if (mail && mail.T) {
    mail.T.paygTopup = (d, lang, t) => ({ cat: 'billing', subject: d.invoice ? t(`Оплата по счёту № ${d.invoice} получена, баланс пополнен на ${rub(d.amount)} — ALPARTA`, `Invoice #${d.invoice} paid, balance topped up by ${rub(d.amount)} — ALPARTA`) : t(`Баланс пополнен на ${rub(d.amount)} — ALPARTA`, `Balance topped up by ${rub(d.amount)} — ALPARTA`), pre: t(`На балансе ${rub(d.balance)}`, `Balance: ${rub(d.balance)}`),
      title: t('Баланс пополнен', 'Balance topped up'),
      body: P(t(`Спасибо! Зачислено <b>${esc(rub(d.amount))}</b>. Сейчас на балансе <b>${esc(rub(d.balance))}</b> — это примерно ${Math.floor(d.balance / d.price)} диалогов по ${esc(rub(d.price))}.`, `Thank you! <b>${esc(rub(d.amount))}</b> was added. Balance: <b>${esc(rub(d.balance))}</b>.`))
        + P(d.hasKey ? t('Консультант на вашем сайте работает. Диалоги списываются с баланса автоматически, историю списаний видно в кабинете.', 'The assistant on your site is running. Dialogs are charged to the balance automatically.')
          : t('Осталось подключить консультанта к сайту: в кабинете включите окно и вставьте код — списания начнутся с первых диалогов покупателей.', 'Now connect the assistant to your site in your account.'))
        + P(`<span style="color:${C.muted};font-size:13px">${d.invoice ? t(`Оплата по счёту № ${d.invoice} получена, спасибо.`, `Payment for invoice #${d.invoice} received, thank you.`) : t('Кассовый чек придёт отдельным письмом от ЮKassa.', 'The receipt will arrive in a separate email.')}</span>`)
        + BTN(BASE_URL + (d.hasKey ? '/lk/payg' : '/lk/consultant'), d.hasKey ? t('Мой баланс', 'My balance') : t('Подключить консультанта', 'Connect the assistant')) });
    mail.T.paygLow = (d, lang, t) => ({ cat: 'billing', subject: t('Баланс консультанта заканчивается — ALPARTA', 'Your assistant balance is running low — ALPARTA'), pre: t(`Осталось ${rub(d.balance)}, примерно ${d.dialogs} диалогов`, `${rub(d.balance)} left`),
      title: t('Баланс заканчивается', 'Balance is running low'),
      body: P(t(`На балансе осталось <b>${esc(rub(d.balance))}</b> — этого хватит примерно на <b>${d.dialogs}</b> диалогов (по ${esc(rub(d.price))}).`, `Balance left: <b>${esc(rub(d.balance))}</b>.`))
        + P(t(`Чтобы консультант на вашем сайте не остановился, пополните баланс (от ${esc(rub(d.min))}). Если баланс закончится, окно останется на сайте, но будет вежливо отвечать покупателям, что консультант временно недоступен.`, `Top up to keep the assistant answering.`))
        + BTN(BASE_URL + '/lk/payg#topup', t('Пополнить баланс', 'Top up')) });
    mail.T.paygZero = (d, lang, t) => ({ cat: 'billing', subject: t('Баланс закончился, консультант на паузе — ALPARTA', 'Balance is empty, the assistant is paused — ALPARTA'), pre: t('Пополните баланс, и консультант сразу заработает', 'Top up and it resumes right away'),
      title: t('Консультант на паузе', 'The assistant is paused'),
      body: P(t(`Баланс закончился (${esc(rub(d.balance))}), поэтому консультант на вашем сайте приостановлен. Покупатели видят вежливое сообщение, что консультант временно недоступен, и могут позвонить в магазин или оформить заказ на сайте.`, `Your balance is empty, the assistant is paused.`))
        + P(t(`Пополните баланс от ${esc(rub(d.min))} — консультант включится сам в течение минуты, настройки и подключение сохранены.`, `Top up and it resumes within a minute.`))
        + BTN(BASE_URL + '/lk/payg#topup', t('Пополнить баланс', 'Top up')) });
    if (mail.SAMPLE) Object.assign(mail.SAMPLE, { paygTopup: { amount: 1000, balance: 1240, price: 4, hasKey: true }, paygLow: { balance: 80, price: 4, dialogs: 20, min: 500 }, paygZero: { balance: 2, price: 4, min: 500 } });   // e-mail preview in the admin
  }

  // ---------- customer account ----------
  const CSS = `<style>.pg-bal{display:flex;gap:22px;flex-wrap:wrap;align-items:center;justify-content:space-between}.pg-big{font-size:44px;font-weight:800;color:#0a1a3f;line-height:1.05}.pg-big small{font-size:16px;color:#5d6b85;font-weight:600}
  .pg-chip{display:inline-block;font-size:13px;font-weight:700;border-radius:999px;padding:4px 12px}.pg-chip.on{background:#e6f6ee;color:#0b7a45}.pg-chip.low{background:#fff4dc;color:#8a5a00}.pg-chip.off{background:#fde9e7;color:#b3261e}.pg-chip.new{background:#eef2fa;color:#41506b}
  .pg-presets{display:flex;gap:10px;flex-wrap:wrap;margin:10px 0}.pg-presets label{display:flex;align-items:center;gap:8px;border:1px solid #d6e0ef;border-radius:12px;padding:11px 18px;cursor:pointer;font-weight:700;margin:0}.pg-presets input{width:auto;margin:0}
  .pg-presets label:has(input:checked){border-color:#0a5bd8;background:#f2f7ff}.pg-own{display:flex;gap:8px;align-items:center}.pg-own input[type=number]{width:140px}
  .pg-warn{border:1px solid #f1d58f;background:#fff9e8;border-radius:14px;padding:14px 18px;margin-bottom:14px;color:#6b4a00}.pg-bad{border:1px solid #f0b8b3;background:#fff1ef;border-radius:14px;padding:14px 18px;margin-bottom:14px;color:#8a1f17}
  .pg-two{display:grid;grid-template-columns:1fr 1fr;gap:14px}@media(max-width:760px){.pg-two{grid-template-columns:1fr}.pg-big{font-size:36px}}</style>`;
  const KIND = { topup: ['Пополнение', 'g'], charge: ['Списание за диалоги', 'gray'], adjust: ['Корректировка', 'o'], refund: ['Возврат', 'r'] };

  function statusOf(S, acc, key) {
    if (!acc || !acc.active) return ['new', 'Не подключён'];
    if (acc.balance < S.price) return ['off', 'Баланс закончился: консультант на паузе'];
    if (acc.balance < lowOf(acc.user_id)) return ['low', 'Баланс заканчивается'];
    return key ? ['on', 'Работает'] : ['low', 'Баланс есть, сайт не подключён'];
  }

  // balance banner for the account overview, consultant page and payment
  function banner(u) {
    const S = CFG.settings(), acc = accOf(u.id); if (!acc || !acc.active) return '';
    if (acc.balance < S.price) return `${CSS}<div class=pg-bad><b>Баланс «По факту» закончился.</b> Консультант на вашем сайте на паузе: покупатели видят, что он временно недоступен. <a href=/lk/payg#topup><b>Пополнить баланс →</b></a></div>`;
    if (acc.balance < lowOf(u.id)) return `${CSS}<div class=pg-warn><b>Баланс заканчивается:</b> осталось ${esc(rub(acc.balance))} (≈ ${Math.floor(acc.balance / S.price)} диалогов). <a href=/lk/payg#topup><b>Пополнить →</b></a></div>`;
    return '';
  }
  function miniCard(u) {   // block in 'Payment and invoices': balance and link
    const S = CFG.settings(); if (!S.enabled) return '';
    const acc = accOf(u.id);
    return CSS + `<div class=card><h3 style=margin-top:0>Тариф «По факту» ${acc && acc.active ? '' : '<span class="badge gray">новый</span>'}</h3>${acc && acc.active ? `<p>Баланс: <b>${esc(rub(acc.balance))}</b> · ${esc(rub(S.price))} за диалог</p>` : `<p class=muted>Без абонентской платы: пополняете баланс от ${esc(rub(S.minTopup))}, платите ${esc(rub(S.price))} за диалог.</p>`}<p style=margin:0><a class="btn grad sm" href=/lk/payg>${acc && acc.active ? 'Баланс и пополнение' : 'Подробнее'}</a></p></div>`;
  }

  function lkPage(u, q) {
    const S = CFG.settings(), acc = accOf(u.id), key = keyOf(u.id), pay = hooks.pay, payOn = pay ? pay.enabledFor(u) : false;
    const st = statusOf(S, acc, key), bal = acc ? acc.balance : 0, rows = acc ? db.prepare('SELECT * FROM payg_ledger WHERE user_id=? ORDER BY id DESC LIMIT 60').all(u.id) : [];
    const flash = q.paid ? `<div class=card style="border-color:#bfe0c9;background:#f3fbf6"><p style=margin:0>✅ Спасибо! Как только банк подтвердит платёж (обычно секунды), баланс обновится. Если сумма ещё не видна, обновите страницу через минуту.</p></div>` : '';
    const err = q.err ? `<p class=err>${esc(String(q.err).slice(0, 300))}</p>` : '';
    const noKey = !key ? `<div class=pg-warn><b>Консультант ещё не подключён к сайту.</b> Баланс можно пополнить уже сейчас, но списания начнутся, когда окно появится на вашем сайте. <a href=/lk/consultant><b>Подключить консультанта →</b></a></div>` : '';
    const presets = S.presets.map((a, i) => `<label><input type=radio name=amt value=${a}${i === 0 ? ' checked' : ''} onchange=pgUpd()> ${esc(rub(a))}</label>`).join('') + `<label><input type=radio name=amt value=own onchange=pgUpd()> Своя сумма</label>`;
    return layout('Баланс «По факту»', `${CSS}${flash}<div class=lk-ph><div><h2>Тариф «По факту»</h2><p class=muted>Платите только за диалоги покупателей: ${esc(rub(S.price))} за диалог, без абонентской платы.</p></div></div>
      ${acc && acc.active ? banner(u) : ''}${noKey}
      <div class=card><div class=pg-bal><div><div class=muted style=margin-bottom:4px>Баланс</div><div class=pg-big>${esc(rub(bal))}</div><p class=muted style="margin:6px 0 0">≈ ${Math.max(0, Math.floor(bal / S.price)).toLocaleString('ru-RU')} диалогов по ${esc(rub(S.price))}${acc && acc.active ? ` · всего диалогов: ${acc.dialogs_total.toLocaleString('ru-RU')}` : ''}</p></div>
        <div><span class="pg-chip ${st[0]}">${esc(st[1])}</span>${key ? `<p class=muted style="margin:8px 0 0;font-size:13.5px">Окно консультанта: <code>${esc(key.slice(0, 12))}</code></p>` : ''}</div></div></div>
      <div class=card id=topup><h3 style=margin-top:0>Пополнить баланс</h3>${err}${S.enabled ? (payOn ? `<form method=post action=/lk/payg/topup><div class=pg-presets>${presets}</div>
        <div class=pg-own id=pg-own style=display:none><input type=number name=own min=${S.minTopup} max=${S.maxTopup} step=1 placeholder="от ${S.minTopup}" inputmode=numeric> <span class=muted>₽, от ${esc(rub(S.minTopup))} до ${esc(rub(S.maxTopup))}</span></div>
        <div class=pay-sum style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;background:#f2f7ff;border:1px solid #cfe0fb;border-radius:12px;padding:12px 16px;margin-top:12px"><span class=muted id=pg-hint></span><b style=font-size:20px id=pg-sum></b></div>
        <div class=lk-form-f style=margin-top:12px><button class="btn grad">Оплатить</button><a class="btn ghost" href="/lk/billing?p=payg#inv">Оплатить по счёту</a><span class=muted>Картой, через СБП, SberPay или T-Pay. Кассовый чек придёт на почту. Организациям и ИП: счёт для оплаты с расчётного счёта (от ${esc(rub(S.minTopup))}).</span></div>
        <p class=muted style="font-size:13px;margin:10px 0 0">Нажимая «Оплатить», вы принимаете <a href=/oferta>оферту</a>. Условия оплаты и возврата: <a href=/payment>alparta.ru/payment</a>. Платёж принимает ЮKassa, данные карты нам не передаются.</p></form>
        <script>var PGP=${S.price};function pgUpd(){var r=document.querySelector('input[name=amt]:checked'),own=document.getElementById('pg-own'),v=r?r.value:'';own.style.display=v==='own'?'flex':'none';var a=v==='own'?Number((own.querySelector('input').value)||0):Number(v);document.getElementById('pg-sum').textContent=a?a.toLocaleString('ru-RU')+' ₽':'';document.getElementById('pg-hint').textContent=a?'Хватит примерно на '+Math.floor(a/PGP).toLocaleString('ru-RU')+' диалогов':'Выберите сумму'}document.querySelector('#pg-own input').addEventListener('input',pgUpd);pgUpd()</script>`
        : '<p class=muted>Онлайн-оплата сейчас недоступна. Выставьте счёт и оплатите с расчётного счёта: <a href="/lk/billing?p=payg#inv"><b>счёт на пополнение</b></a>. Или напишите нам: info@alparta.ru, Telegram @NewALPARTABot.</p>') : '<p class=muted>Тариф временно закрыт для новых подключений.</p>'}</div>
      <div class=pg-two><div class=card><h3 style=margin-top:0>Как это работает</h3><ul style="margin:0;padding-left:20px;line-height:1.7"><li>С баланса списывается ${esc(rub(S.price))} за каждый диалог покупателя на вашем сайте.</li><li>Диалог — одна беседа: повторные вопросы того же посетителя в течение ${S.sessionHours} ч считаются одним диалогом.</li><li>Пробный период и диалоги до первого пополнения бесплатны.</li><li>Остаток не сгорает. Когда баланс заканчивается, мы предупредим по почте.</li></ul></div>
      <div class=card><h3 style=margin-top:0>Если баланс закончился</h3><p style=margin:0>Окно консультанта остаётся на сайте и вежливо отвечает покупателям, что консультант временно недоступен. Ничего не ломается и не пропадает: после пополнения консультант заработает сам в течение минуты, настройки и подключение сохраняются.</p><p class=muted style="margin:10px 0 0">Если диалогов больше ${CFG.breakEven(S).toLocaleString('ru-RU')} в месяц, выгоднее абонентский тариф «Старт»: <a href=/lk/billing?p=consultant>выбрать</a>.</p></div></div>
      <div class=card><h3 style=margin-top:0>История</h3>${rows.length ? `<div class=tw><table><tr><th>Дата</th><th>Операция</th><th>Сумма</th><th>Баланс после</th><th>Комментарий</th></tr>${rows.map(r => `<tr><td style=white-space:nowrap>${esc(d16(r.created_at))}</td><td>${esc((KIND[r.kind] || [r.kind])[0])}</td><td style=white-space:nowrap><b style="color:${r.amount >= 0 ? '#0b7a45' : '#24324d'}">${r.amount >= 0 ? '+' : '−'}${esc(rub(Math.abs(r.amount)))}</b></td><td style=white-space:nowrap>${esc(rub(r.balance_after))}</td><td class=muted>${esc(r.kind === 'charge' ? `${r.dialogs} диал. × ${rub(r.price)}` : r.kind === 'adjust' ? 'Корректировка' : r.note || '')}</td></tr>`).join('')}</table></div>` : '<p class=muted style=margin:0>Операций пока нет.</p>'}</div>`, u, '/lk/payg');
  }

  // ---------- public plan page ----------
  function publicPage(user) {
    const S = CFG.settings(), be = CFG.breakEven(S);
    const body = `${CFG.STYLE}<style>.pgp{max-width:860px;margin:0 auto;padding:32px 20px 60px}.pgp h1{font-size:34px;line-height:1.15;margin:0 0 10px;color:#0a1a3f}.pgp h2{font-size:22px;margin:34px 0 10px;color:#0a1a3f}.pgp p,.pgp li{font-size:16px;line-height:1.65;color:#24324d}
    .pgp .calc{border:1px solid #cfe0fb;border-radius:18px;padding:22px;background:#f7faff}.pgp .calc input[type=range]{width:100%}.pgp .res{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:14px}.pgp .res div{background:#fff;border:1px solid #dfe6f2;border-radius:14px;padding:12px 14px}.pgp .res b{display:block;font-size:22px;color:#0a1a3f}.pgp .res span{font-size:13px;color:#5d6b85}
    .pgp .steps{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:12px 0}.pgp .steps div{border:1px solid #dfe6f2;border-radius:14px;padding:14px;background:#fff}.pgp .steps i{display:inline-block;width:26px;height:26px;border-radius:50%;background:#0a5bd8;color:#fff;text-align:center;line-height:26px;font-style:normal;font-weight:700;margin-bottom:6px}
    @media(max-width:760px){.pgp .res,.pgp .steps{grid-template-columns:1fr}.pgp h1{font-size:28px}}</style>
    <div class=pgp><h1>Тариф «По факту»: ИИ-консультант без абонентской платы</h1><p>Пополняете баланс в кабинете и платите ${esc(rub(S.price))} за каждый диалог покупателя на вашем сайте. Нет диалогов — нет списаний. Подходит магазинам, у которых поток небольшой или нестабильный, и тем, кто хочет сначала посмотреть на реальный результат.</p>
    <p><a class="btn grad" href="/register?p=consultant&t=payg">Подключить по факту</a> <a class="btn ghost" href=/#pricing>Все тарифы</a></p>
    <h2>Сколько это будет стоить</h2><div class=calc><label><b id=pgc-n>300</b> диалогов в месяц</label><input type=range min=50 max=3000 step=50 value=300 id=pgc>
      <div class=res><div><b id=pgc-a></b><span>«По факту»</span></div><div><b id=pgc-b></b><span>Старт: 1 000 диалогов в месяц</span></div><div><b id=pgc-c></b><span>выгоднее</span></div></div>
      <p style="margin:12px 0 0;font-size:14px;color:#5d6b85">Диалог — одна беседа покупателя: повторные вопросы того же посетителя в течение ${S.sessionHours} ч считаются одним диалогом. Если диалогов больше ${be.toLocaleString('ru-RU')} в месяц, абонентский тариф «Старт» (4 900 ₽ в месяц, 1 000 диалогов) обойдётся дешевле: переходить можно в любой момент.</p></div>
    <script>var PGP=${S.price};function pgc(){var n=+document.getElementById('pgc').value,a=n*PGP,b=n<=1000?4900:4900+Math.ceil((n-1000)/1000)*2900,f=function(x){return x.toLocaleString('ru-RU')+' ₽'};document.getElementById('pgc-n').textContent=n.toLocaleString('ru-RU');document.getElementById('pgc-a').textContent=f(a);document.getElementById('pgc-b').textContent=f(b);document.getElementById('pgc-c').textContent=a<=b?'«По факту», на '+f(b-a):'«Старт», на '+f(a-b)}document.getElementById('pgc').addEventListener('input',pgc);pgc()</script>
    <h2>Как подключиться</h2><div class=steps><div><i>1</i><br><b>Регистрация</b><br><span class=muted>Почта и пароль, без карты</span></div><div><i>2</i><br><b>Код на сайт</b><br><span class=muted>Одна строка, поможем вставить</span></div><div><i>3</i><br><b>Пополнение</b><br><span class=muted>От ${esc(rub(S.minTopup))}: карта, СБП, SberPay, T-Pay</span></div><div><i>4</i><br><b>Работа</b><br><span class=muted>Списание за каждый диалог автоматически</span></div></div>
    <h2>Что важно знать</h2><ul><li><b>Первые 3 дня бесплатно.</b> Пробный период со всеми возможностями остаётся: списания начинаются только после первого пополнения.</li><li><b>Баланс не сгорает</b> и не привязан к месяцу.</li><li><b>Предупредим заранее.</b> Когда останется меньше ${S.lowDialogs} диалогов, придёт письмо, а в кабинете появится плашка.</li><li><b>Если баланс закончился,</b> окно остаётся на сайте и вежливо сообщает покупателям, что консультант временно недоступен. После пополнения оно включается само.</li><li><b>Все возможности консультанта</b> те же, что на платных тарифах: цены и наличие из ABCP, подбор по VIN, голос, передача менеджеру.</li><li>Чек по 54-ФЗ приходит на почту, условия возврата: <a href=/payment>alparta.ru/payment</a>.</li></ul>
    <p><a class="btn grad" href="/register?p=consultant&t=payg">Подключить по факту</a> ${user ? '<a class="btn ghost" href=/lk/payg>Мой баланс</a>' : '<a class="btn ghost" href=/login>Войти</a>'}</p></div>`;
    return page('Тариф «По факту»', body, user, { path: '/payg', desc: `ИИ-консультант для магазина автозапчастей без абонентской платы: ${rub(S.price)} за диалог, пополнение баланса от ${rub(S.minTopup)}, первые 3 дня бесплатно.` });
  }

  // ---------- admin ----------
  function adminPage(u, q) {
    const S = CFG.settings(), accs = db.prepare('SELECT a.*, u.email, u.company FROM payg_accounts a JOIN users u ON u.id=a.user_id ORDER BY a.updated_at DESC LIMIT 200').all();
    const sums = db.prepare('SELECT coalesce(sum(topup_total),0) t, coalesce(sum(charged_total),0) c, coalesce(sum(balance),0) b, count(*) n FROM payg_accounts WHERE active=1').get();
    const msg = q.msg ? `<div class=card style="border-color:#bfe0c9;background:#f3fbf6">${esc(String(q.msg).slice(0, 400))}</div>` : '';
    return layout('Тариф «По факту»', `${msg}<div class=card><h2 style=margin:0>Тариф «По факту» (баланс и списание за диалог)</h2><p class=muted>Клиентов с балансом: ${sums.n} · пополнено ${esc(rub(sums.t))} · списано ${esc(rub(sums.c))} · на балансах ${esc(rub(sums.b))}. Публичная страница: <a href=/payg>/payg</a>, у клиента: <a href=/lk/payg>/lk/payg</a>. Списание раз в минуту.</p>
      <form method=post action=/admin/payg/settings style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;align-items:end">
      <div><label>Цена диалога, ₽</label><input name=price type=number step=0.5 min=0.5 value="${S.price}"></div><div><label>Минимальное пополнение, ₽</label><input name=minTopup type=number min=10 value="${S.minTopup}"></div>
      <div><label>Максимальное пополнение, ₽</label><input name=maxTopup type=number min=10 value="${S.maxTopup}"></div><div><label>Кнопки сумм (через запятую)</label><input name=presets value="${esc(S.presets.join(', '))}"></div>
      <div><label>Напомнить, когда осталось диалогов</label><input name=lowDialogs type=number min=1 value="${S.lowDialogs}"></div><div><label>Диалог = сессия, часов</label><input name=sessionHours type=number step=1 min=1 max=72 value="${S.sessionHours}"></div>
      <div><label>Тариф для новых клиентов</label><select name=enabled><option value=1${S.enabled ? ' selected' : ''}>открыт</option><option value=0${S.enabled ? '' : ' selected'}>закрыт</option></select></div><div><button class="btn grad">Сохранить</button></div></form>
      <p class=muted style=font-size:13px;margin-bottom:0>Новая цена действует на диалоги, посчитанные после сохранения; прошлые списания не пересчитываются.</p></div>
      <div class=card><h3 style=margin-top:0>Клиенты</h3>${accs.length ? `<div class=tw><table><tr><th>Клиент</th><th>Баланс</th><th>Диалогов</th><th>Пополнено / списано</th><th>Окно</th><th>Статус</th><th>Корректировка</th></tr>${accs.map(a => `<tr><td><a href=/admin/u/${a.user_id}>${esc(a.email)}</a>${a.company ? '<br>' + esc(a.company) : ''}</td><td><b>${esc(rub(a.balance))}</b></td><td>${a.dialogs_total}</td><td>${esc(rub(a.topup_total))} / ${esc(rub(a.charged_total))}</td><td style=font-size:12.5px>${esc(String(a.widget_key || '—').slice(0, 14))}</td><td>${!a.active ? 'не активен' : a.balance < S.price ? '<span class="badge r">пауза</span>' : a.balance < S.price * S.lowDialogs ? '<span class="badge o">мало</span>' : '<span class="badge g">работает</span>'}</td>
        <td><form method=post action=/admin/payg/adjust style="display:flex;gap:6px"><input type=hidden name=uid value=${a.user_id}><input name=amount type=number step=1 placeholder="± ₽" style=width:90px required><input name=note placeholder=комментарий style=width:140px><button class="btn ghost sm">ОК</button></form></td></tr>`).join('')}</table></div>` : '<p class=muted style=margin:0>Пока никто не пополнял баланс.</p>'}</div>`, u, '/admin/payg');
  }

  function routes(app) {
    const form = express.urlencoded({ extended: false, limit: '8kb' });
    app.get('/payg', (req, res) => { if (!CFG.settings().enabled && !(req.user && isAdmin(req.user))) return res.redirect('/#pricing'); res.send(publicPage(req.user)); });
    app.get('/lk/payg', requireUser, (req, res) => res.send(lkPage(req.user, req.query)));
    app.post('/lk/payg/topup', requireUser, form, async (req, res) => {
      const u = req.user, S = CFG.settings(), pay = hooks.pay;
      if (!S.enabled && !accOf(u.id)) return res.redirect('/lk/payg?err=' + encodeURIComponent('Тариф временно закрыт для новых подключений.'));
      if (!pay || !pay.enabledFor(req.realAdmin || u) || (req.realAdmin && process.env.PAY_ENABLED !== '1')) return res.redirect('/lk/payg');
      const raw = String(req.body.amt) === 'own' ? req.body.own : req.body.amt, a = Math.round(Number(raw));
      const r = await pay.start(u, { product: 'payg', amount: a }, (req.realAdmin || u).email);
      if (r.error) return res.redirect('/lk/payg?err=' + encodeURIComponent(r.error) + '#topup');
      res.redirect(303, r.url);
    });
    app.get('/admin/payg', requireAdmin, (req, res) => res.send(adminPage(req.user, req.query)));
    app.post('/admin/payg/settings', requireAdmin, form, (req, res) => {
      const b = req.body; CFG.save({ price: b.price, minTopup: b.minTopup, maxTopup: b.maxTopup, presets: b.presets, lowDialogs: b.lowDialogs, sessionHours: b.sessionHours, enabled: b.enabled !== '0' });
      res.redirect('/admin/payg?msg=' + encodeURIComponent('Настройки сохранены'));
    });
    app.post('/admin/payg/adjust', requireAdmin, form, (req, res) => {
      const r = adjust(Number(req.body.uid), Number(req.body.amount), req.user.email, String(req.body.note || '').slice(0, 200));
      res.redirect('/admin/payg?msg=' + encodeURIComponent(r.error || `Баланс клиента: ${rub(r.acc.balance)}`));
    });
  }

  // top-up amount check (for pay.js)
  function checkTopup(amount) {
    const S = CFG.settings(), a = Math.round(Number(amount));
    if (!(a > 0)) return { error: 'Укажите сумму пополнения.' };
    if (a < S.minTopup) return { error: `Минимальное пополнение — ${rub(S.minTopup)}.` };
    if (a > S.maxTopup) return { error: `Максимальное пополнение за раз — ${rub(S.maxTopup)}. Для больших сумм напишите нам: можно оплатить по счёту.` };
    return { ok: true, amount: a };
  }

  setTimeout(() => tick().catch(e => console.error('[payg]', e.message)), 45e3).unref();
  setInterval(() => tick().catch(e => console.error('[payg]', e.message)), 60e3).unref();

  return { routes, tick, evaluate, creditFromPayment, postInvoiceTopup, afterInvoiceTopup, onRefund, adjust, checkTopup, banner, miniCard, account: accOf, keyOf, lowOf, holding, switchTo, shopOf, setSide: f => { sideFn = f; }, setPay: p => { hooks.pay = p; }, applyShop, settings: CFG.settings };
};
