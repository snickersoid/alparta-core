// BILLING: the client switches plan on their own ("Shop" subscription <-> pay-as-you-go) and pays however is convenient; reminders everywhere.
//  - "Your plan" card in /lk/billing + /lk/plan page (switch to pay-as-you-go; returning to a subscription means paying for it, pay-as-you-go is paused, the balance is kept).
//  - Subscription end reminders: 3 days before, 1 day before, on the end day, 1 day after (billing mail + the client's Telegram/MAX + a notice to the owner).
//  - Widget shutdown on expiry: subscription + 3 grace days, if there is no pay-as-you-go. Behind the billing_enforce flag (default 0 = log only "would be disabled"). Enabled by the owner in /admin/billing.
//  - Pay-as-you-go: low-balance threshold is based on average spend (~3 days, not less than lowDialogs) in payg.js (lowOf); paygLow/paygZero reminders also go to Telegram/MAX.
// Rollback: remove the BILLING-CTL hookup in server.js and revert payg.js/pay.js/trials.js/server.js.
const fs = require('fs');
const SHOPS = process.env.BC_SHOPS || './data/widget_shops.json';
const PROTECTED_KEYS = new RegExp(process.env.BC_PROTECTED_KEYS || '^test_');   // widget keys that are never auto-disabled
const GRACE_DAYS = 3;
const readJson = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } };
function writeJson(f, data) { const tmp = f + '.tmp-' + process.pid; fs.writeFileSync(tmp, JSON.stringify(data, null, 1)); fs.renameSync(tmp, f); }
const rub = x => Number(x).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';
const d10 = d => new Date(d).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric' });
const dayOf = d => Math.floor((new Date(d).getTime() + 3 * 3600e3) / 864e5);   // day number in Moscow time
const mskHour = () => Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Moscow', hour: '2-digit', hour12: false }));
const fakeMail = e => !e || /@telegram\.alparta$/i.test(e) || /@example[.]com$/i.test(e);

module.exports = function billingCtl({ db, mail, tgNotify, layout, esc, requireUser, requireAdmin, isAdmin, LK, PAYG, TR, tname, BASE_URL }) {
  const express = require('express'), form = express.urlencoded({ extended: false, limit: '8kb' });
  db.exec(`CREATE TABLE IF NOT EXISTS billing_settings (k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE IF NOT EXISTS billing_notices (shop TEXT, until TEXT, kind TEXT, at TEXT DEFAULT (datetime('now')), PRIMARY KEY (shop, until, kind));
    CREATE TABLE IF NOT EXISTS billing_log (id INTEGER PRIMARY KEY AUTOINCREMENT, shop TEXT, user_id INTEGER, action TEXT, info TEXT, at TEXT DEFAULT (datetime('now')));`);
  db.prepare("INSERT OR IGNORE INTO billing_settings (k, v) VALUES ('billing_enforce', '0')").run();
  const getSet = (k, d) => { const r = db.prepare('SELECT v FROM billing_settings WHERE k=?').get(k); return r ? r.v : d; };
  const enforceOn = () => getSet('billing_enforce', '0') === '1';
  const log = (shop, uid, action, info) => db.prepare('INSERT INTO billing_log (shop, user_id, action, info) VALUES (?,?,?,?)').run(shop, uid || null, action, info || null);
  const userOfKey = (key, s) => { const r = db.prepare("SELECT user_id FROM requests WHERE widget_key=? AND product='consultant' ORDER BY id DESC LIMIT 1").get(key); const id = r ? r.user_id : (s && s.userId); return id ? db.prepare('SELECT * FROM users WHERE id=?').get(id) : null; };
  const exempt = u => { try { return isAdmin(u) || LK.exempt(u) || !!u.trial_exempt; } catch { return false; } };
  const planName = p => { try { return tname('consultant', p) || p; } catch { return p; } };

  // ---------- emails ----------
  const C = { ink: '#0f1b33', muted: '#6b7488', blue: '#0a5bd8' };
  const P = s => `<p style="margin:0 0 12px;font:15px/1.6 Arial,Helvetica,sans-serif;color:${C.ink}">${s}</p>`;
  const BTN = (h, t, alt) => `<a href="${h}" style="display:inline-block;background:${alt ? '#fff' : C.blue};color:${alt ? C.blue : '#fff'};border:${alt ? '1px solid ' + C.blue : '0'};text-decoration:none;padding:12px 22px;border-radius:10px;margin:0 8px 8px 0;font:700 15px Arial,Helvetica,sans-serif">${t}</a>`;
  const TXT = {
    s3: d => [`Подписка «${d.plan}» заканчивается через 3 дня`, `Оплачено до ${d.until}. Продлите заранее, чтобы консультант на сайте работал без перерыва.`],
    s1: d => [`Подписка «${d.plan}» заканчивается завтра`, `Оплачено до ${d.until}. Завтра срок оплаты истечёт: продлите подписку или перейдите на «По факту».`],
    s0: d => [`Сегодня заканчивается подписка «${d.plan}»`, `Оплачено до ${d.until} включительно. Продлите подписку сегодня или перейдите на «По факту».`],
    a1: d => [`Подписка «${d.plan}» закончилась`, `Срок оплаты истёк ${d.until}. ${d.enforce ? `Консультант отключится через ${d.grace} дн., если не продлить подписку и не перейти на «По факту».` : 'Продлите подписку или перейдите на «По факту», чтобы работа консультанта не прервалась.'}`],
    off: d => [`Консультант отключён: подписка «${d.plan}» не продлена`, `Срок оплаты истёк ${d.until}. Настройки сохранены: консультант включится сразу после продления подписки или пополнения баланса «По факту».`],
  };
  mail.T.subNotice = (d, lang, t) => { const [title, body] = TXT[d.kind](d); return { cat: 'billing', subject: title + ' — ALPARTA', pre: body.slice(0, 90), title,
    body: P(esc(body)) + P(`«По факту» — без абонплаты: ${esc(rub(d.price))} за диалог, пополнение от ${esc(rub(d.min))}, остаток не сгорает.`)
      + `<p style="margin:18px 0">${BTN(BASE_URL + d.extendLink, 'Продлить подписку')}${BTN(BASE_URL + '/lk/plan', 'Перейти на «По факту»', true)}</p>` }; };

  if (mail.SAMPLE) mail.SAMPLE.subNotice = { kind: 's3', plan: 'Магазин', until: '16.12.2026', price: 4, min: 1000, extendLink: '/lk/billing?p=consultant&t=shop#inv', enforce: 0, grace: 3 };   // without a sample /admin/mail returned 500

  // ---------- reminders and shutdown ----------
  let busy = false;
  async function tick() {
    if (busy) return; busy = true;
    try {
      const shops = readJson(SHOPS, null); if (!shops) return;
      const S = PAYG.settings(), now = Date.now(), enforce = enforceOn(); let changed = false;
      for (const [key, s] of Object.entries(shops)) {
        if (!s || PROTECTED_KEYS.test(key) || !s.paidUntil || !s.plan || s.plan === 'trial' || s.plan === 'payg') continue;
        if (s.payg && !(s.paygFrom && new Date(s.paygFrom) > now)) continue;   // already on pay-as-you-go (the subscription does not renew itself)
        const u = userOfKey(key, s); if (!u || exempt(u)) continue;
        const until = String(s.paidUntil), diff = dayOf(until) - dayOf(now);
        const base = { plan: planName(s.plan), until: d10(until), price: S.price, min: S.minTopup, extendLink: '/lk/billing?p=consultant&t=' + encodeURIComponent(s.plan) + '#inv', enforce, grace: GRACE_DAYS };
        // 1) reminders (daytime Moscow time; a missed step is sent once, never repeated)
        const kind = diff >= 2 && diff <= 3 ? 's3' : diff === 1 ? 's1' : diff === 0 ? 's0' : diff < 0 && diff >= -GRACE_DAYS ? 'a1' : null;
        const openInv = db.prepare("SELECT 1 FROM invoices WHERE user_id=? AND status='issued' LIMIT 1").get(u.id);   // the client already issued an invoice: do not nag
        if (kind && mskHour() >= 9 && mskHour() < 20 && !openInv && !db.prepare('SELECT 1 FROM billing_notices WHERE shop=? AND until=? AND kind=?').get(key, until, kind)) {
          db.prepare('INSERT OR IGNORE INTO billing_notices (shop, until, kind) VALUES (?,?,?)').run(key, until, kind);
          await notifyClient(u, key, kind, base);
          const lbl = { s3: 'истекает через 3 дня', s1: 'истекает завтра', s0: 'истекает сегодня', a1: 'истёк' }[kind];
          if (!fakeMail(u.email)) tgNotify(`⏳ у клиента ${u.company || u.email} ${lbl} тариф «${base.plan}» (до ${base.until}). Карточка: ${BASE_URL}/admin/u/${u.id}`, { key: 'subn:' + key + ':' + kind }).catch(() => {});
          log(key, u.id, 'notice:' + kind, u.email);
        }
        // 2) shutdown on expiry: subscription + 3 days, no pay-as-you-go with a balance
        if (diff < -GRACE_DAYS && s.enabled !== false) {
          const acc = PAYG.account(u.id);
          if (acc && acc.active && acc.balance >= S.price) continue;
          if (db.prepare("SELECT 1 FROM billing_log WHERE shop=? AND action IN ('disable','would_disable') AND info=?").get(key, until)) continue;
          if (enforce) {
            s.enabled = false; s.subExpired = new Date().toISOString(); changed = true; log(key, u.id, 'disable', until);
            await notifyClient(u, key, 'off', base);
            if (!fakeMail(u.email)) tgNotify(`⛔ окно отключено по сроку тарифа: ${u.company || u.email} (до ${base.until}), включится после оплаты`, { key: 'suboff:' + key }).catch(() => {});
          } else log(key, u.id, 'would_disable', until);
        }
      }
      if (changed) writeJson(SHOPS, shops);
    } catch (e) { console.error('[billing_ctl]', e.message); } finally { busy = false; }
  }
  async function notifyClient(u, key, kind, d) {
    d = Object.assign({}, d, { kind });
    if (!fakeMail(u.email)) { try { await mail.notify(u, 'subNotice', d); } catch (e) { console.error('[billing_ctl mail]', e.message); } }
    else return;
    const [title, body] = TXT[kind](d);
    try { await TR.sideChannels(u, { consultant: { key } }, `ALPARTA: ${title}. ${body} Продлить: ${BASE_URL}${d.extendLink}; «По факту»: ${BASE_URL}/lk/plan`); } catch {}
  }
  setTimeout(() => tick().catch(() => {}), 120e3).unref();
  setInterval(() => tick().catch(() => {}), 3600e3).unref();

  // ---------- client cabinet ----------
  const CSS = `<style>.bc-card{border:1px solid #cfe0fb;border-radius:16px;padding:18px 22px;background:linear-gradient(135deg,#f2f7ff,#fff);margin-bottom:14px}.bc-card h3{margin:0 0 6px}.bc-act{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px}.bc-bad{border-color:#f0b8b3;background:#fff1ef}.bc-opt{display:block;border:1px solid #dfe6f2;border-radius:12px;padding:12px 14px;margin:8px 0;cursor:pointer}.bc-opt input{margin-right:8px}</style>`;
  function stateOf(u) {
    const key = PAYG.keyOf(u.id); if (!key) return null;
    const s = (readJson(SHOPS, {}))[key] || null; if (!s) return null;
    const acc = PAYG.account(u.id), S = PAYG.settings(), subOn = !!(s.paidUntil && s.plan && s.plan !== 'trial' && s.plan !== 'payg' && new Date(s.paidUntil) > new Date());
    const subPlan = s.paidUntil && s.plan && s.plan !== 'trial' && s.plan !== 'payg';
    const hold = !!(s.paygFrom && new Date(s.paygFrom) > new Date());
    return { key, s, acc, S, subOn, subPlan, hold, payg: !!s.payg && !hold, paygUse: !!s.payg };
  }
  function planCard(u) {
    try {
      const st = stateOf(u); if (!st) return '';
      const { s, acc, S } = st, lnk = (h, t, g) => `<a class="btn ${g ? 'ghost ' : 'grad '}sm" href="${h}">${t}</a>`;
      let h;
      if (st.payg) {
        const bal = acc ? acc.balance : 0, n = Math.floor(bal / S.price);
        h = `<h3>Ваш тариф: «По факту»</h3><p style=margin:0>Баланс <b>${esc(rub(bal))}</b> (≈ ${n} диалогов по ${esc(rub(S.price))}). Срока нет, остаток не сгорает.</p><div class=bc-act>${lnk('/lk/payg#topup', 'Пополнить баланс')}${s.paidUntil ? lnk('/lk/billing?p=consultant&t=' + encodeURIComponent(s.plan || '') + '#inv', 'Вернуться на подписку', 1) : lnk('/lk/billing?p=consultant#inv', 'Вернуться на подписку', 1)}</div><p class=muted style="font-size:13px;margin:8px 0 0">Вернуться на подписку: оплачиваете подписку, «По факту» встаёт на паузу, баланс сохраняется.</p>`;
      } else if (st.subPlan) {
        const left = Math.ceil((new Date(s.paidUntil) - Date.now()) / 864e5), nm = planName(s.plan);
        h = `<h3>Ваш тариф: «${esc(nm)}»</h3><p style=margin:0>${st.subOn ? `Оплачено до <b>${d10(s.paidUntil)}</b>${left <= 5 ? ` (осталось дней: <b>${Math.max(left, 0)}</b>)` : ''}.` : `<b style=color:#b42318>Срок оплаты истёк ${d10(s.paidUntil)}.</b>`}${st.hold ? ` Баланс «По факту» подключён, списания начнутся после ${d10(s.paygFrom)}.` : ''}</p>
          <div class=bc-act>${lnk('/lk/billing?p=consultant&t=' + encodeURIComponent(s.plan) + '#inv', 'Продлить подписку')}${st.hold ? lnk('/lk/payg#topup', 'Пополнить «По факту»', 1) : lnk('/lk/plan', 'Перейти на «По факту»', 1)}</div>`;
      } else return '';
      return CSS + `<div class="bc-card${st.subPlan && !st.subOn && !st.payg ? ' bc-bad' : ''}">${h}</div>`;
    } catch (e) { console.error('[billing_ctl card]', e.message); return ''; }
  }
  function planPage(u, q) {
    const st = stateOf(u), S = PAYG.settings();
    let body;
    if (!st) body = `<div class=card><p>Консультант ещё не подключён к сайту. Тариф «По факту» можно выбрать при подключении: <a href=/lk/consultant>перейти к подключению</a>.</p></div>`;
    else if (st.payg) body = `<div class=card><h3 style=margin-top:0>Вы уже на тарифе «По факту»</h3><p>Баланс ${esc(rub(st.acc ? st.acc.balance : 0))}. <a href=/lk/payg#topup><b>Пополнить баланс →</b></a></p></div>`;
    else {
      const sub = st.subOn;
      body = `<div class=card><h3 style=margin-top:0>Переход на «По факту»</h3><p>Без абонентской платы: <b>${esc(rub(S.price))} за диалог</b>, пополнение от ${esc(rub(S.minTopup))} картой, СБП или по счёту. Окно консультанта на сайте не отключается при смене.</p>
        <form method=post action=/lk/plan/payg>
        ${sub ? `<label class=bc-opt><input type=radio name=mode value=after checked> <b>После окончания подписки</b> (${d10(st.s.paidUntil)}): подписка работает до конца срока, потом списания по «По факту». Пополнить баланс можно уже сейчас.</label>
        <label class=bc-opt><input type=radio name=mode value=now> <b>Сразу</b>: списания по диалогам с первого пополнения, остаток оплаченной подписки не пересчитывается и не возвращается.</label>`
        : `<p>${st.subPlan ? `Подписка закончилась ${d10(st.s.paidUntil)}.` : ''} Списания по «По факту» начнутся сразу после первого пополнения; пока баланса нет, ничего не списывается.</p><input type=hidden name=mode value=now>`}
        <div class=bc-act><button class="btn grad">Перейти на «По факту» и пополнить баланс</button><a class="btn ghost" href="/lk/billing?p=consultant#inv">Остаться на подписке</a></div></form>
        <p class=muted style="font-size:13px">Вернуться на подписку можно в любой момент: оплатите подписку, «По факту» встанет на паузу, баланс сохранится.</p></div>`;
    }
    // consultant plans right on the page (same PLANS and pay-as-you-go as on the home page and /lk/consultant; shared LK.planCards helper)
    let cards = ''; try { cards = `<h3 style="margin:26px 0 12px">Тарифы консультанта</h3>` + LK.planCards('consultant', { current: st && st.subPlan ? st.subPlan : (st && st.payg ? 'payg' : null), href: t => t.id === 'trial' ? '/lk/consultant' : t.id === 'payg' ? '/lk/payg' : '/lk/billing?p=consultant&t=' + t.id + '#inv', cta: t => t.id === 'trial' ? 'Включить' : t.id === 'payg' ? 'Подробнее' : 'Выбрать' }); } catch (e) { console.error('[plan cards]', e.message); }
    return layout('Тариф', `${CSS}<div class=lk-ph><div><h2>Смена тарифа</h2></div></div>${body}${cards}`, u, '/lk/billing');
  }
  function routes(app) {
    app.get('/lk/plan', requireUser, (req, res) => res.send(planPage(req.user, req.query)));
    app.post('/lk/plan/payg', requireUser, form, (req, res) => {
      const r = PAYG.switchTo(req.user.id, req.body.mode);
      try { log(PAYG.keyOf(req.user.id), req.user.id, 'switch_payg', req.body.mode); } catch {}
      if (!fakeMail(req.user.email)) tgNotify(`🔁 клиент ${req.user.company || req.user.email} переходит на «По факту» (${req.body.mode === 'now' ? 'сразу' : 'после подписки'})`, { key: 'swp:' + req.user.id }).catch(() => {});
      res.redirect('/lk/payg#topup');
    });
    // admin: expiry shutdown flag and what would happen
    app.get('/admin/billing', requireAdmin, (req, res) => {
      const shops = readJson(SHOPS, {}), now = Date.now();
      const rows = Object.entries(shops).filter(([k, s]) => s && s.paidUntil && s.plan && s.plan !== 'trial' && !PROTECTED_KEYS.test(k)).map(([k, s]) => { const u = userOfKey(k, s), acc = u && PAYG.account(u.id);
        return `<tr><td>${u ? `<a href=/admin/u/${u.id}>${esc(u.company || u.email)}</a>` : esc(s.name || k)}</td><td>${esc(s.plan)}</td><td>${d10(s.paidUntil)}</td><td>${Math.ceil((new Date(s.paidUntil) - now) / 864e5)}</td><td>${s.payg ? 'По факту' + (s.paygFrom && new Date(s.paygFrom) > now ? ' (после ' + d10(s.paygFrom) + ')' : '') + (acc ? ', ' + esc(rub(acc.balance)) : '') : '—'}</td><td>${s.enabled === false ? 'отключено' : 'работает'}</td></tr>`; }).join('');
      const lg = db.prepare('SELECT * FROM billing_log ORDER BY id DESC LIMIT 40').all().map(l => `<tr><td>${esc(l.at)}</td><td>${esc((l.shop || '').slice(0, 14))}</td><td>${esc(l.action)}</td><td>${esc(l.info || '')}</td></tr>`).join('');
      res.send(layout('Тарифы и сроки', `${req.query.ok ? '<div class=card><p class=ok style=margin:0>Сохранено.</p></div>' : ''}<div class=card><h2 style=margin-top:0>Отключение по сроку тарифа</h2>
        <p>Сейчас: <b>${enforceOn() ? 'ВКЛЮЧЕНО: окна подписчиков гасятся через ' + GRACE_DAYS + ' дня после срока, если нет «По факту» с балансом' : 'ВЫКЛЮЧЕНО: никого не отключаем, только пишем в журнал «отключили бы»'}</b>. Включайте после того, как напоминания отработали.</p>
        <form method=post action=/admin/billing/enforce><input type=hidden name=v value="${enforceOn() ? 0 : 1}"><button class="btn ${enforceOn() ? 'ghost' : 'grad'}">${enforceOn() ? 'Выключить отключение' : 'Включить отключение по сроку'}</button></form></div>
        <div class=card><h3 style=margin-top:0>Платные окна</h3><div class=tw><table><tr><th>Клиент</th><th>Тариф</th><th>Оплачено до</th><th>Дней</th><th>«По факту»</th><th>Окно</th></tr>${rows || '<tr><td colspan=6 class=muted>нет</td></tr>'}</table></div></div>
        <div class=card><h3 style=margin-top:0>Журнал</h3><div class=tw><table><tr><th>Когда (UTC)</th><th>Окно</th><th>Событие</th><th>Инфо</th></tr>${lg || '<tr><td colspan=4 class=muted>пусто</td></tr>'}</table></div></div>`, req.user, '/admin'));
    });
    app.post('/admin/billing/enforce', requireAdmin, form, (req, res) => {
      db.prepare("INSERT INTO billing_settings (k, v) VALUES ('billing_enforce', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(req.body.v === '1' ? '1' : '0'); log(null, null, 'enforce=' + (req.body.v === '1' ? 1 : 0), req.user.email);
      res.redirect('/admin/billing?ok=1');
    });
  }
  return { routes, tick, planCard, enforceOn };
};
