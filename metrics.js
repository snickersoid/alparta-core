// ALPARTA product metrics (cohorts and sources).
// /admin/metrics - 5 blocks: Acquisition, Activation, Sales, Retention, Product health + cuts by registration week and by source.
// Read-only. Computed in the background/on demand and cached in data/metrics_cache.json (10-minute cache, ?refresh=1 recomputes).
// Sources: alparta.db (users, requests, client_payments, payments, invoices, payg_*, mail_messages, outreach_log, partner_*, support_tasks, lead_outcomes),
// Postgres of the consultant (widget dialogs/events/leads/orders, match reports/decisions, handoffs), widget_shops.json,
// data/overview_cache.json (Telegram/MAX/communities by day), data/meet_stats.json (call bookings, pushed by another server), pm2.
// Test and service customers are excluded (see EXCL below).
// Cache files data/metrics_cache.json and the lead_outcomes table can be safely deleted.
// CLI check: node metrics.js --json
const fs = require('fs'), path = require('path');
const { execFile } = require('child_process');

const DATA = path.join(__dirname, 'data');
const CACHE = path.join(DATA, 'metrics_cache.json');
const SHOPS = process.env.WIDGET_SHOPS_FILE || '';
const EXCL = new Set([2, 9, 10, 16, 116, 129]);   // own and test accounts
const COLD = ['abcp1', 'abcp2', 'abcp3', 'nonabcp2', 'nosite1', 'service', 'service1'];   // cold e-mails to shops and services
const WARM = ['payg', 'whatsnew', 'winback', 'referred', 'trial_chain'];   // e-mails to people who already know us
const EVERY = 10 * 60e3;
const SRC_ORDER = ['Email', 'Telegram', 'MAX', 'Партнёры', 'Органика и сайты', 'Из продуктов ALPARTA', 'Прямой заход / неизвестно'];

const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const jp = s => { try { return JSON.parse(s || 'null'); } catch { return null; } };
const ts = s => (s instanceof Date ? s.getTime() : s ? Date.parse(String(s).replace(' ', 'T').replace(/(\.\d+)?Z?$/, 'Z')) || 0 : 0);   // SQLite UTC string -> ms
const msk = t => new Date(t + 3 * 3600e3).toISOString().slice(0, 10);
const weekOf = t => { const d = new Date(t + 3 * 3600e3); const dow = (d.getUTCDay() + 6) % 7; return new Date(d.getTime() - dow * 864e5).toISOString().slice(0, 10); };   // Monday (Moscow time)
const pct = (a, b) => (b ? Math.round(1000 * a / b) / 10 : null);
const med = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// registration source -> one of the groups (see SRC_ORDER). Principle: first the registration tag (users.src: utm / referring site / 90-day cookie),
// then the partner link (partner_refs), then an e-mail the address received BEFORE registration (mail_messages log), then Telegram bot login.
function srcOf(u, ctx) {
  const raw = u.src, o = jp(raw);
  if (raw && !o) {   // string labels written by the outreach scripts
    if (/partner/i.test(raw)) return ['Партнёры', raw];
    if (/^tg/i.test(raw)) return ['Telegram', raw];
    if (/^max/i.test(raw)) return ['MAX', raw];
    return ['Из продуктов ALPARTA', raw];
  }
  const s = String((o && o.s) || '').toLowerCase(), m = String((o && o.m) || '').toLowerCase();
  if (ctx.partner.has(u.id)) return ['Партнёры', 'реф-ссылка/промокод'];
  if (s === 'email') return ['Email', (o.c || 'без кампании')];
  if (/^(tg|telegram|t\.me|tgbot)$/.test(s) || m === 'telegram') {
    const direct = s.startsWith('(прям');
    if (!direct) return ['Telegram', s];
  }
  if (s === 'max') return ['MAX', ''];
  if (m === 'organic' || m === 'referral') return ['Органика и сайты', s];
  if (/^(widget|abcp_page|extension|extension-side|site|lk|alparta\.ru)$/.test(s)) return ['Из продуктов ALPARTA', s];
  if (ctx.mailedBefore.has(u.id)) return ['Email', 'письмо до регистрации (по журналу)'];
  if (/@telegram\.alparta$/.test(u.email)) return ['Telegram', 'вход через бота'];
  if (!raw) return ['Прямой заход / неизвестно', 'метка не записана'];
  return ['Прямой заход / неизвестно', s || ''];
}

function pgClient() {
  const { Client } = require('pg');
  const pass = process.env.DATA_DB_PASS || '';
  return new Client({ host: process.env.DATA_DB_HOST || '127.0.0.1', user: process.env.DATA_DB_USER || '', password: pass, database: process.env.DATA_DB_NAME || '', statement_timeout: 40000, connectionTimeoutMillis: 20000, keepAlive: true });
}
const pm2list = () => new Promise(ok => execFile('pm2', ['jlist'], { timeout: 15000, maxBuffer: 20e6 }, (e, so) => { try { ok(JSON.parse(so)); } catch { ok([]); } }));

let state = { busy: null, mem: null };

async function compute(deps, days = 30) {
  const { db, isAdmin } = deps;
  const errors = [], safe = async (n, f) => { try { return await f(); } catch (e) { errors.push(n + ': ' + String(e.message || e).slice(0, 140)); return null; } };
  const q = (sql, ...a) => { try { return db.prepare(sql).all(...a); } catch (e) { errors.push(String(e.message).slice(0, 120)); return []; } };
  const now = Date.now(), sinceMs = now - days * 864e5, sinceSql = new Date(sinceMs).toISOString().slice(0, 19).replace('T', ' ');
  db.exec("CREATE TABLE IF NOT EXISTS lead_outcomes (id INTEGER PRIMARY KEY AUTOINCREMENT, shop TEXT NOT NULL, lead_id INTEGER, outcome TEXT NOT NULL, note TEXT, source TEXT DEFAULT 'shop', at TEXT DEFAULT (datetime('now')))");

  // ---------- customers ----------
  const allUsers = q('SELECT * FROM users ORDER BY id');
  const users = allUsers.filter(u => !EXCL.has(u.id) && !/@example\.com$/i.test(u.email));
  const uid = new Set(users.map(u => u.id));
  const reqs = {}; for (const r of q('SELECT * FROM requests')) (reqs[r.user_id] || (reqs[r.user_id] = [])).push(r);
  const ws = rj(SHOPS, {});
  const keyOf = u => {
    for (const [k, v] of Object.entries(ws)) if ((v.userId === u.id || v.user_id === u.id) && /^slf/.test(k)) return k;
    for (const r of reqs[u.id] || []) if (r.widget_key && /^slf/.test(r.widget_key) && !/nokey/.test(r.widget_key)) return r.widget_key;
    return null;
  };
  const partner = new Set(q('SELECT client_id FROM partner_refs').map(r => r.client_id));
  const mailedBefore = new Set();
  for (const r of q("SELECT u.id FROM users u JOIN mail_messages m ON lower(m.to_email)=lower(u.email) AND m.sent_at < u.created_at WHERE m.campaign IN (" + COLD.concat(WARM).map(x => `'${x}'`).join(',') + ')')) mailedBefore.add(r.id);
  const ctx = { partner, mailedBefore };

  // money per user (client_payments = what granted access; payg top-ups are there too as kind=service)
  const pay = {}, payRows = q("SELECT * FROM client_payments WHERE status='ok' AND coalesce(product,'')<>'test'");
  for (const p of payRows) if (uid.has(p.user_id)) (pay[p.user_id] || (pay[p.user_id] = [])).push(p);
  const paygAcc = {}; for (const r of q('SELECT * FROM payg_accounts')) paygAcc[r.user_id] = r;

  // ---------- consultant Postgres ----------
  const PG = { dlg: [], first: [], weekly: [], qual: null, tools: [], rep: null, repWeek: [], dec: [], leads: [], leadsW: [], orders: [], ho: [], act: [], dayAct: [] };
  await safe('Postgres', async () => {
    const c = pgClient(); try { await c.connect(); } catch { await new Promise(r => setTimeout(r, 3000)); await c.connect(); }
    try {
      const T = "visitor !~ '^(support|test|probe)'";
      PG.dlg = (await c.query(`SELECT left(shop,12) k, count(*)::int n, count(distinct visitor)::int v, min(at) f, max(at) l, count(distinct (at AT TIME ZONE 'Europe/Moscow')::date)::int dd,
        count(*) filter (where limit_hit)::int lim FROM alparta_widget_dialogs WHERE shop ~ '^slf' AND ${T} GROUP BY 1`)).rows;
      PG.first = (await c.query("SELECT left(shop,12) k, min(at) f FROM alparta_widget_events WHERE shop ~ '^slf' AND bot IS NOT TRUE AND event IN ('pv','view','open','teaser') GROUP BY 1")).rows;
      PG.weekly = (await c.query(`SELECT to_char(date_trunc('week', at AT TIME ZONE 'Europe/Moscow'),'YYYY-MM-DD') w, left(shop,12) k, count(*)::int n FROM alparta_widget_dialogs WHERE shop ~ '^slf' AND ${T} AND at > now() - interval '70 days' GROUP BY 1,2`)).rows;
      PG.dayAct = (await c.query(`SELECT left(shop,12) k, (at AT TIME ZONE 'Europe/Moscow')::date d, count(*)::int n FROM alparta_widget_dialogs WHERE shop ~ '^slf' AND ${T} GROUP BY 1,2`)).rows;
      PG.qual = (await c.query(`SELECT left(shop,12) k, count(*)::int n, count(*) filter (where cards=0)::int c0, count(*) filter (where limit_hit)::int lim, count(*) filter (where ms>20000)::int slow,
        coalesce(percentile_cont(0.5) within group (order by ms),0)::int p50, coalesce(percentile_cont(0.95) within group (order by ms),0)::int p95 FROM alparta_widget_dialogs WHERE shop ~ '^slf' AND ${T} AND at > now() - ($1 || ' days')::interval GROUP BY 1`, [days])).rows;
      PG.tools = (await c.query(`SELECT left(d.shop,12) k, e->>'t' t, CASE WHEN e->>'r' LIKE 'ошибка: цены, наличие и заказы этого магазина%' THEN 'nodata' WHEN e->>'r' LIKE 'ошибка: инструмент не успел%' OR e->>'r' LIKE '%отвечает долго%' OR e->>'r' LIKE '%не отвечает%' THEN 'timeout'
        WHEN e->>'r' LIKE 'ошибка: нужен VIN%' OR e->>'r' LIKE 'ошибка: марку%' THEN 'input' WHEN e->>'r' LIKE 'ошибка%' THEN 'other_err' ELSE 'ok' END cls, count(*)::int n
        FROM alparta_widget_dialogs d, jsonb_array_elements(CASE WHEN jsonb_typeof(d.tool_log)='array' THEN d.tool_log ELSE '[]'::jsonb END) e WHERE d.shop ~ '^slf' AND d.at > now() - ($1 || ' days')::interval GROUP BY 1,2,3`, [days])).rows;
      PG.rep = (await c.query("SELECT left(shop,12) k, status, expert, count(*)::int n, count(*) filter (where at > now() - ($1 || ' days')::interval)::int np FROM alparta_match_reports GROUP BY 1,2,3", [days])).rows;
      PG.dec = (await c.query("SELECT verdict, source, count(*)::int n, count(*) filter (where at > now() - ($1 || ' days')::interval)::int np FROM alparta_match_decisions GROUP BY 1,2", [days])).rows;
      PG.leads = (await c.query("SELECT left(shop,12) k, id, visitor, at, status FROM alparta_widget_leads WHERE shop ~ '^slf'")).rows;
      PG.orders = (await c.query(`SELECT left(shop,12) k, via, count(*)::int n, count(*) filter (where visitor is not null)::int att, count(*) filter (where canceled)::int canc,
        coalesce(sum(sum) filter (where not canceled),0)::float s, coalesce(sum(sum) filter (where visitor is not null and not canceled),0)::float sa, min(order_at) f, max(order_at) l,
        count(*) filter (where order_at > now() - ($1 || ' days')::interval)::int np, count(*) filter (where visitor is not null and order_at > now() - ($1 || ' days')::interval)::int nap FROM alparta_widget_orders GROUP BY 1,2`, [days])).rows;
      PG.leadOrd = (await c.query("SELECT count(distinct l.id)::int n FROM alparta_widget_leads l JOIN alparta_widget_orders o ON o.shop=l.shop AND o.visitor=l.visitor AND o.visitor IS NOT NULL AND NOT o.canceled AND o.order_at >= l.at")).rows[0];
      PG.ho = (await c.query("SELECT left(shop_key,12) k, coalesce(origin,'client') origin, count(*)::int n, count(distinct visitor)::int v, count(*) filter (where at > now() - ($1 || ' days')::interval)::int np FROM alparta_handoffs GROUP BY 1,2", [days])).rows;
    } finally { await c.end().catch(() => {}); }
  });
  const dlgBy = Object.fromEntries(PG.dlg.map(r => [r.k, r]));
  const firstBy = Object.fromEntries(PG.first.map(r => [r.k, r]));

  // ---------- users: rows ----------
  const rows = users.map(u => {
    const k = keyOf(u), k12 = k ? k.slice(0, 12) : null, sh = k ? ws[k] : null, d = k12 ? dlgBy[k12] : null, f = k12 ? firstBy[k12] : null;
    const rq = (reqs[u.id] || []).filter(r => r.product === 'consultant');
    const ps = pay[u.id] || [], pg = paygAcc[u.id];
    const paidTot = ps.reduce((s, p) => s + p.amount, 0);
    const [grp, det] = srcOf(u, ctx);
    const reg = ts(u.created_at);
    return {
      id: u.id, email: u.email, company: u.company || '', reg, week: weekOf(reg), grp, det, k, k12, sh,
      tried: rq.length > 0, window: !!(f || d || (sh && sh.enabled)), loaded: !!f, firstLoad: f ? ts(f.f) : 0,
      asked: !!(d && d.n > 0), n: d ? d.n : 0, vis: d ? d.v : 0, firstQ: d ? ts(d.f) : 0, lastQ: d ? ts(d.l) : 0,
      paid: paidTot > 0 || !!(pg && pg.topup_total > 0), paidSum: paidTot, pays: ps, payg: !!(pg && (pg.active || pg.topup_total > 0)), paygActive: !!(pg && pg.active),
      enabled: !!(sh && sh.enabled), paidUntil: sh && sh.paidUntil ? ts(sh.paidUntil) : 0, trialUntil: sh && sh.trialUntil ? ts(sh.trialUntil) : 0,
    };
  });
  const regs = rows;

  // ---------- 2. Activation: cohorts by week and by source ----------
  const stage = r => [true, r.tried, r.loaded || r.asked, r.asked, r.n >= 10 && r.vis >= 3, r.paid];
  const STAGES = ['Регистрации', 'Подключали консультанта', 'Окно на сайте', '1-й вопрос посетителя', 'Устойчиво (≥10 вопросов, ≥3 посетителей)', 'Заплатили'];
  const agg = list => { const a = [0, 0, 0, 0, 0, 0]; for (const r of list) stage(r).forEach((x, i) => { if (x) a[i]++; }); return a; };
  const cohorts = {}; for (const r of regs) (cohorts[r.week] || (cohorts[r.week] = [])).push(r);
  const cohortRows = Object.keys(cohorts).sort().map(w => ({ w, a: agg(cohorts[w]), rev: cohorts[w].reduce((s, r) => s + r.paidSum, 0), ttq: med(cohorts[w].filter(r => r.firstQ).map(r => (r.firstQ - r.reg) / 3600e3)) }));
  const bySrc = {}; for (const r of regs) (bySrc[r.grp] || (bySrc[r.grp] = [])).push(r);
  const srcRows = SRC_ORDER.filter(s => bySrc[s]).map(s => ({ s, a: agg(bySrc[s]), rev: bySrc[s].reduce((x, r) => x + r.paidSum, 0), det: Object.entries(bySrc[s].reduce((m, r) => { const k = r.det || '—'; m[k] = (m[k] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 6) }));
  const ttqAll = med(regs.filter(r => r.firstQ).map(r => (r.firstQ - r.reg) / 3600e3));
  const act = { stages: STAGES, total: agg(regs), cohorts: cohortRows, src: srcRows, srcUnknown: regs.filter(r => r.grp === 'Прямой заход / неизвестно').length, ttq: ttqAll, period: agg(regs.filter(r => r.reg >= sinceMs)), periodN: regs.filter(r => r.reg >= sinceMs).length };

  // ---------- 3. Sales (payment-provider reconciliation + bank transfers) ----------
  const yk = q("SELECT * FROM payments WHERE paid=1 AND coalesce(test,0)=0").filter(p => uid.has(p.user_id));
  const bn = q("SELECT * FROM invoices WHERE status='paid'").filter(i => uid.has(i.user_id));
  const ykSum = yk.reduce((s, p) => s + p.amount, 0), bnSum = bn.reduce((s, i) => s + i.total, 0), cpSum = payRows.filter(p => uid.has(p.user_id)).reduce((s, p) => s + p.amount, 0);
  const payers = regs.filter(r => r.paid);
  const tariffs = {}; for (const r of regs) for (const p of r.pays) { const t = (p.kind === 'service' ? 'По факту (пополнение)' : ({ start: 'Старт', shop: 'Магазин', net: 'Сеть', trial: 'Пробный' }[p.tariff] || p.tariff || '?')); const o = tariffs[t] || (tariffs[t] = { n: 0, sum: 0, clients: new Set() }); o.n++; o.sum += p.amount; o.clients.add(r.id); }
  const byMonth = {}; for (const r of regs) for (const p of r.pays) { const m = String(p.created_at || p.start_at).slice(0, 7); byMonth[m] = (byMonth[m] || 0) + p.amount; }
  const sales = {
    payersN: payers.length, regN: regs.length, triedN: regs.filter(r => r.tried).length, askedN: regs.filter(r => r.asked).length,
    conv: pct(payers.length, regs.length), convTried: pct(payers.length, regs.filter(r => r.tried).length), convAsked: pct(payers.length, regs.filter(r => r.asked).length),
    revenue: cpSum, arpu: payers.length ? Math.round(cpSum / payers.length) : 0, arpuAll: regs.length ? Math.round(cpSum / regs.length) : 0,
    ykN: yk.length, ykSum, bnN: bn.length, bnSum, cpSum, diff: Math.round((ykSum + bnSum - cpSum) * 100) / 100,
    ykRows: yk.map(p => ({ id: p.user_id, at: p.paid_at || p.created_at, plan: p.plan || p.description || '', amount: p.amount, method: p.method_title || p.method || '' })),
    bnRows: bn.map(i => ({ id: i.user_id, at: i.paid_at, plan: i.tariff || i.purpose || '', amount: i.total, buyer: i.buyer })),
    tariffs: Object.entries(tariffs).map(([t, o]) => ({ t, n: o.n, sum: o.sum, clients: o.clients.size })).sort((a, b) => b.sum - a.sum),
    byMonth: Object.entries(byMonth).sort(), inv: q("SELECT status, count(*) n, coalesce(sum(total),0) s FROM invoices GROUP BY 1"),
    cancelledYk: q("SELECT count(*) n FROM payments WHERE coalesce(test,0)=0 AND status='canceled'")[0].n,
    bySrc: srcRows.map(s => ({ s: s.s, reg: s.a[0], paid: s.a[5], rev: s.rev })),
  };

  // ---------- 4. Retention ----------
  const dayAct = {}; for (const r of PG.dayAct) (dayAct[r.k] || (dayAct[r.k] = [])).push([Date.parse(r.d), r.n]);
  const wkAct = {}; for (const r of PG.weekly) { const o = wkAct[r.w] || (wkAct[r.w] = { shops: new Set(), n: 0 }); if (!regs.length || rows.some(x => x.k12 === r.k) ) { o.shops.add(r.k); o.n += r.n; } }
  const nowMs = Date.now(), DAY = 864e5;
  const activated = regs.filter(r => r.asked);
  const win = (r, a, b) => (dayAct[r.k12] || []).some(([d, n]) => d - 3 * 3600e3 >= r.firstQ + a * DAY - 1 && d - 3 * 3600e3 < r.firstQ + b * DAY);
  const cohortAge = (list, d) => list.filter(r => nowMs - r.firstQ >= d * DAY);
  const e30 = cohortAge(activated, 30), e60 = cohortAge(activated, 60);
  const active = (n) => regs.filter(r => r.lastQ && nowMs - r.lastQ <= n * DAY);
  const payingNow = regs.filter(r => (r.paidUntil && r.paidUntil > nowMs && r.paid) || r.paygActive);
  const multi = regs.filter(r => r.pays.filter(p => p.kind !== 'service').length >= 2);
  const everPaid = regs.filter(r => r.paid);
  const churned = everPaid.filter(r => !(r.paidUntil > nowMs) && !r.paygActive);
  const retention = {
    activeShops7: active(7).length, activeShops30: active(30).length, activatedN: activated.length,
    payingNow: payingNow.length, payingList: payingNow.map(r => ({ id: r.id, name: r.company || r.email, until: r.paidUntil, payg: r.paygActive })),
    expiring7: regs.filter(r => r.paid && r.paidUntil > nowMs && r.paidUntil - nowMs < 7 * DAY).map(r => ({ id: r.id, name: r.company || r.email, until: r.paidUntil })),
    renewals: multi.length, everPaid: everPaid.length, churned: churned.length, churnedList: churned.map(r => r.company || r.email),
    d30: { n: e30.length, kept: e30.filter(r => win(r, 30, 37)).length }, d60: { n: e60.length, kept: e60.filter(r => win(r, 60, 67)).length },
    trialEnded: regs.filter(r => r.tried && !r.enabled && !r.paid).length, trialRunning: regs.filter(r => r.enabled && !r.paid).length,
    weeks: Object.keys(wkAct).sort().map(w => ({ w, shops: wkAct[w].shops.size, n: wkAct[w].n })),
    vol: { total: regs.reduce((s, r) => s + r.n, 0), medianPerAsked: med(activated.map(r => r.n)) },
    // "actual": balance and spend
    payg: q('SELECT count(*) n, sum(active) act, coalesce(sum(topup_total),0) top, coalesce(sum(charged_total),0) ch, coalesce(sum(dialogs_total),0) dl FROM payg_accounts WHERE user_id NOT IN (2,9,10,16,116,129)')[0],
  };

  // ---------- 1. Acquisition ----------
  const em = (camps, since) => {
    const ph = camps.map(() => '?').join(',');
    return q(`SELECT campaign, count(*) sent, sum(status='delivered_presumed') deliv, sum(status='accepted') pend, sum(status='bounced_hard') hard, sum(status='bounced_soft') soft, sum(status='unsubscribed') unsub, sum(reply_at IS NOT NULL) rep, sum(first_real_open_at IS NOT NULL) opened, sum(clicks_total>0) clicked
      FROM mail_messages WHERE campaign IN (${ph}) AND sent_at >= ? GROUP BY 1`, ...camps, since);
  };
  const sumE = a => a.reduce((o, r) => { for (const k of ['sent', 'deliv', 'pend', 'hard', 'soft', 'unsub', 'rep', 'opened', 'clicked']) o[k] = (o[k] || 0) + (r[k] || 0); return o; }, {});
  const emailCold = { all: sumE(em(COLD, '2000')), per: sumE(em(COLD, sinceSql)), byCamp: em(COLD, '2000') };
  const emailWarm = { all: sumE(em(WARM, '2000')), per: sumE(em(WARM, sinceSql)), byCamp: em(WARM, '2000') };
  const hotMail = q("SELECT count(*) n FROM outreach WHERE interest='yes'")[0].n;
  const ov = rj(path.join(DATA, 'overview_cache.json'), null);
  const sumM = (k, from) => { if (!ov || !ov.M || !ov.M[k] || !ov.days) return 0; let s = 0; ov.days.forEach((d, i) => { if (d >= from) s += ov.M[k][i] || 0; }); return s; };
  const fromD = msk(sinceMs), chan = k => ({ sent: sumM(k + '_sent', '2000'), rep: sumM(k + '_rep', '2000'), hot: sumM(k + '_hot', '2000'), sentP: sumM(k + '_sent', fromD), repP: sumM(k + '_rep', fromD), hotP: sumM(k + '_hot', fromD) });
  const meet = rj(path.join(DATA, 'meet_stats.json'), null);
  const part = { partners: q('SELECT count(*) n FROM partners')[0].n, clicks: q('SELECT count(*) n FROM partner_clicks')[0].n, refs: q('SELECT count(*) n FROM partner_refs')[0].n, payFirst: q('SELECT count(*) n FROM partner_refs WHERE first_pay_at IS NOT NULL')[0].n };
  const acq = { days, emailCold, emailWarm, hotMail, tg: chan('tg'), max: chan('max'), com: chan('com'), ovAt: ov ? ov.at : null, meet, part, regsPeriod: regs.filter(r => r.reg >= sinceMs).length,
    regByCh: SRC_ORDER.map(s => ({ s, n: (bySrc[s] || []).length, np: (bySrc[s] || []).filter(r => r.reg >= sinceMs).length })) };

  // ---------- 5. Health ----------
  const realK = new Set(rows.map(r => r.k12).filter(Boolean));
  const inReal = r => realK.has(r.k);
  const Q = PG.qual ? PG.qual.filter(inReal) : [];
  const qn = Q.reduce((s, r) => s + r.n, 0);
  const tl = {}; for (const r of PG.tools.filter(inReal)) { const o = tl[r.cls] || (tl[r.cls] = { n: 0, by: {} }); o.n += r.n; o.by[r.t] = (o.by[r.t] || 0) + r.n; }
  const toolTot = Object.values(tl).reduce((s, o) => s + o.n, 0);
  const toolFail = r => PG.tools.filter(x => inReal(x) && (x.cls === 'timeout' || x.cls === 'other_err')).reduce((m, x) => { m[x.t] = (m[x.t] || 0) + x.n; return m; }, {});
  const toolAll = PG.tools.filter(inReal).reduce((m, x) => { m[x.t] = (m[x.t] || 0) + x.n; return m; }, {});
  const integr = Object.entries(toolFail()).map(([t, n]) => ({ t, fail: n, all: toolAll[t], rate: pct(n, toolAll[t]) })).sort((a, b) => b.fail - a.fail).slice(0, 8);
  const repAll = PG.rep ? PG.rep.filter(inReal) : [];
  const rp = f => repAll.filter(f).reduce((s, r) => s + r.n, 0), rpp = f => repAll.filter(f).reduce((s, r) => s + r.np, 0);
  const decV = {}; for (const r of PG.dec) { decV[r.verdict] = decV[r.verdict] || [0, 0]; decV[r.verdict][0] += r.n; decV[r.verdict][1] += r.np; }
  const hoR = PG.ho.filter(inReal), hoN = hoR.reduce((s, r) => s + r.np, 0), hoAllN = hoR.reduce((s, r) => s + r.n, 0);
  const leadsR = PG.leads.filter(inReal), leadsP = leadsR.filter(l => new Date(l.at).getTime() >= sinceMs);
  const st = q("SELECT status, count(*) n, sum(created_at >= ?) np FROM support_tasks GROUP BY 1", sinceSql);
  const mailRecent = q("SELECT count(*) sent, sum(status='bounced_hard') hard, sum(status='bounced_soft') soft, sum(status='unsubscribed') unsub FROM mail_messages WHERE sent_at >= datetime('now','-7 day')")[0];
  const maxAcc = q("SELECT acc, count(*) n, max(last_out_at) lo, max(last_in_at) li FROM max_dialogs GROUP BY 1");
  const pm = await safe('pm2', pm2list) || [];
  const svc = ['alparta', 'alparta-bot', 'alparta-outreach', 'alparta-max', 'alparta-maxout-b', 'alparta-maxout-d', 'alparta-maxout-i', ...String(process.env.PM2_EXTRA_SERVICES || '').split(',').map(x => x.trim()).filter(Boolean)].map(n => { const p = pm.find(x => x.name === n); return { n, st: p ? p.pm2_env.status : 'нет', rs: p ? p.pm2_env.restart_time : 0, up: p && p.pm2_env.pm_uptime ? Math.round((nowMs - p.pm2_env.pm_uptime) / 3600e3) : 0 }; });
  const health = {
    dialogs: qn, noCards: Q.reduce((s, r) => s + r.c0, 0), limit: Q.reduce((s, r) => s + r.lim, 0), slow: Q.reduce((s, r) => s + r.slow, 0),
    p50: med(Q.map(r => r.p50)), p95: Q.length ? Math.max(...Q.map(r => r.p95)) : 0,
    toolTot, toolCls: Object.fromEntries(Object.entries(tl).map(([k, o]) => [k, o.n])), integr,
    reports: { all: rp(() => true), per: rpp(() => true), human: rp(r => r.status === 'human'), fixed: rp(r => r.status === 'fixed'), open: rp(r => r.status === 'new' || r.status === 'work'), expert: rp(r => r.expert) },
    dec: decV, ho: { per: hoN, all: hoAllN, operator: hoR.filter(r => r.origin === 'operator').reduce((s, r) => s + r.np, 0) },
    leads: { all: leadsR.length, per: leadsP.length, byShop: Object.entries(leadsR.reduce((m, l) => { m[l.k] = (m[l.k] || 0) + 1; return m; }, {})).map(([k, n]) => ({ k, n })) },
    support: st, mailRecent, maxAcc, svc,
  };

  // ---------- Request -> order (research result) ----------
  const ordRows = PG.orders.filter(r => realK.has(r.k));
  const nameK = k => { const ru = rows.find(r => r.k12 === k); if (ru && ru.company) return ru.company; const e = Object.entries(ws).find(([x]) => x.slice(0, 12) === k); return e ? String(e[1].name || e[1].site || k).replace(/\s*\((?:сам|пробн)[^)]*\)\s*/g, ' ').trim() : k; };
  const orders = {
    shops: Object.entries(ws).filter(([k, v]) => /^slf/.test(k) && v.orders && v.orders.abcp).map(([k, v]) => ({ k: k.slice(0, 12), name: nameK(k.slice(0, 12)), abcp: true, enabled: v.enabled !== false })),
    byShop: Object.values(ordRows.reduce((m, r) => { const o = m[r.k] || (m[r.k] = { k: r.k, name: nameK(r.k), n: 0, att: 0, s: 0, sa: 0, np: 0, nap: 0, canc: 0 }); o.n += r.n; o.att += r.att; o.s += r.s; o.sa += r.sa; o.np += r.np; o.nap += r.nap; o.canc += r.canc; return m; }, {})).sort((a, b) => b.n - a.n),
    leadsWithOrder: PG.leadOrd ? PG.leadOrd.n : 0, leadsTotal: leadsR.length,
    outcomes: q('SELECT outcome, count(*) n FROM lead_outcomes GROUP BY 1'),
    activeShops30: active(30).length, withTracking: Object.values(ws).filter(v => v.orders && v.orders.abcp && v.enabled !== false).length,
  };

  return { at: Date.now(), days, errors, users: { total: allUsers.length, real: users.length, excluded: allUsers.length - users.length, list: rows.map(r => ({ id: r.id, grp: r.grp, tried: r.tried, asked: r.asked, n: r.n, paid: r.paid, k: r.k12 })) }, acq, act, sales, retention, health, orders };
}

// Timestamped cache: if any cache is not older than 6 hours the page is served immediately (the "computed at" mark is on the page),
// and a stale one (older than 10 minutes) is recomputed in the background. An empty cache or ?refresh=1 computes and waits.
const STALE_MAX = 6 * 3600e3;
function kick(deps, days, f) {
  if (!state.busy) state.busy = {};
  if (!state.busy[days]) state.busy[days] = compute(deps, days).then(r => { (state.mem = state.mem || {})[days] = r; try { fs.writeFileSync(f, JSON.stringify(r)); } catch {} return r; }).finally(() => { delete state.busy[days]; });
  return state.busy[days];
}
async function getData(deps, days, force) {
  days = [7, 30, 90].includes(days) ? days : 30;
  const f = path.join(DATA, `metrics_cache_${days}.json`);
  if (!force) {
    const c = (state.mem && state.mem[days]) || rj(f, null);
    if (c) {
      (state.mem = state.mem || {})[days] = c;
      const age = Date.now() - c.at;
      if (age >= EVERY) kick(deps, days, f).catch(() => {});   // refresh in the background
      if (age < STALE_MAX) return c;
    }
  }
  return kick(deps, days, f);
}

// ---------- page ----------
const nf = n => (n == null || isNaN(n) ? '—' : Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' '));
const rub = n => nf(n) + ' ₽';
const pc = (a, b) => { const p = pct(a, b); return p == null ? '—' : p.toString().replace('.', ',') + '%'; };
const hh = h => (h == null ? '—' : h < 1 ? '<1 ч' : h < 48 ? Math.round(h) + ' ч' : Math.round(h / 24) + ' дн.');
const dtm = t => (t ? new Date(t + 3 * 3600e3).toISOString().slice(0, 10).split('-').reverse().join('.') : '—');
const CSS = `<style>.mx h2{margin:26px 0 6px}.mx h3{margin:16px 0 6px}.mx .k{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px;margin:10px 0}.mx .kp{border:1px solid #e3e8f2;border-radius:12px;padding:10px 12px;background:#fff}.mx .kp b{display:block;font-size:24px;line-height:1.2}.mx .kp span{font-size:12.5px;color:#5b6783}
.mx .na{background:#fff7e0;border:1px dashed #e0b84a;border-radius:10px;padding:8px 12px;margin:8px 0;font-size:13.5px}.mx td,.mx th{white-space:nowrap}.mx .w{white-space:normal}.mx .tw{overflow-x:auto}.mx .bar{display:inline-block;height:8px;background:#2a78d6;border-radius:4px;vertical-align:middle}
.mx .ok{color:#14803c}.mx .bad{color:#b3261e}.mx details{margin:6px 0}.mx .nav a{margin-right:12px}@media (prefers-color-scheme:dark){.mx .kp{background:#161c26;border-color:#2b3541}.mx .kp span{color:#9fb0c3}.mx .na{background:#2a2410;border-color:#6b5a1e}}</style>`;
function render(D, days, esc) {
  const kp = (v, l, s) => `<div class=kp><b>${v}</b><span>${l}${s ? '<br>' + s : ''}</span></div>`;
  const na = t => `<div class=na>⚠ ${t}</div>`;
  const A = D.acq, ac = D.act, S = D.sales, Rt = D.retention, H = D.health, O = D.orders;
  const tbl = (head, rows) => `<div class=tw><table><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table></div>`;
  const nav = `<div class=nav>${[7, 30, 90].map(d => `<a href="/admin/metrics?days=${d}"${d === days ? ' style=font-weight:800' : ''}>${d} дн.</a>`).join('')} <a href="/admin/metrics?days=${days}&refresh=1">пересчитать</a> · <span class=muted>посчитано ${new Date(D.at + 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ')} МСК · клиентов в расчёте ${D.users.real} из ${D.users.total} (служебные и тестовые ${D.users.excluded} исключены)</span></div>`;
  // 1
  const ec = A.emailCold, ew = A.emailWarm;
  const emRow = (n, o, hot) => [n, nf(o.sent), nf(o.deliv + (o.pend || 0) * 0) + ` (${pc(o.deliv, o.sent - o.pend)})`, nf(o.hard) + ` (${pc(o.hard, o.sent - o.pend)})`, nf(o.rep) + ` (${pc(o.rep, o.sent - o.pend)})`, nf(o.unsub), hot != null ? nf(hot) : '—'];
  const chRow = (n, c) => [n, nf(c.sentP) + ` <span class=muted>(всего ${nf(c.sent)})</span>`, 'нет данных доставки', nf(c.repP) + ` (${pc(c.repP, c.sentP)}) <span class=muted>(всего ${nf(c.rep)})</span>`, nf(c.hotP) + ` <span class=muted>(всего ${nf(c.hot)})</span>`];
  const b1 = `<h2>1. Привлечение</h2><p class=muted>Что отправили и что ответили. Цифры за ${days} дн. и за всё время. Доставлено по почте — «презюмируемо» (72 ч без возврата письма).</p>
  <h3>Почта (журнал mail_messages)</h3>${tbl(['Поток', 'Отправлено', 'Доставлено', 'Жёсткие возвраты', 'Ответы', 'Отписки', 'Заинтересованные'], [
    emRow(`Холодные, за ${days} дн.`, ec.per), emRow('Холодные, всё время', ec.all, A.hotMail), emRow(`Знакомым (payg, что нового, возврат), за ${days} дн.`, ew.per), emRow('Знакомым, всё время', ew.all)])}
  <p class=muted style=margin:4px>Заинтересованные по почте — отметка interest=yes в базе аутрича (без даты, поэтому только всё время). Реальные открытия: холодные ${nf(ec.all.opened)} из ${nf(ec.all.sent)} (Apple/Gmail-прокси и боты отсеяны).</p>
  <h3>Telegram, MAX, сообщества (по сводке, обновляется раз в 10 мин)</h3>${tbl(['Канал', 'Написали', 'Доставлено', 'Ответили', 'Заинтересованные'], [chRow('Telegram (магазины)', A.tg), chRow('MAX', A.max), chRow('Сообщества / партнёры-площадки', A.com)])}
  ${na('Доставка в Telegram и MAX не измеряется: успешная отправка = «написали»; факт прочтения мессенджеры не отдают. Различие «ответил» и «заинтересован» ведёт аутрич-кабинет (отметка hot), в сводке сообщества пока без «заинтересованных».')}
  <h3>Демо / звонки</h3>${A.meet ? `<div class=k>${kp(nf(A.meet.real), 'записей на звонок (без тестов)'), kp(nf(A.meet.confirmed), 'подтверждённых'), kp(nf(A.meet.upcoming), 'впереди')}</div><p class=muted>Данные сервера Встреч (89), обновлено ${esc(A.meet.at || '')}.</p>` : na('Записи на звонок: файл data/meet_stats.json ещё не пришёл с сервера 89.')}
  <h3>Откуда пришли регистрации</h3>${tbl(['Источник', `Регистраций за ${days} дн.`, 'Всего'], A.regByCh.map(r => [esc(r.s), r.np, r.n]))}
  <p class=muted>Партнёры: ${A.part.partners} партнёра, переходов по реф-ссылкам ${A.part.clicks}, привязано клиентов ${A.part.refs}, из них заплатили ${A.part.payFirst}.</p>`;
  // 2
  const st = ac.stages, cr = a => a.map((x, i) => i ? `${x} <span class=muted>(${pc(x, a[i - 1])})</span>` : x);
  const b2 = `<h2>2. Активация</h2><p class=muted>Шаги от регистрации до первого вопроса посетителя. В скобках — доля от предыдущего шага. «Окно загрузилось» — первое событие виджета на сайте клиента (не бот). Вопросы тестов команды не считаются.</p>
  <div class=k>${kp(nf(ac.total[0]), 'регистраций всего', `за ${days} дн.: ${ac.periodN}`)}${kp(pc(ac.total[3], ac.total[0]), 'дошли до первого вопроса посетителя', `${ac.total[3]} из ${ac.total[0]}`)}${kp(pc(ac.total[4], ac.total[0]), 'устойчивое использование', `${ac.total[4]} из ${ac.total[0]}`)}${kp(hh(ac.ttq), 'медианное время от регистрации до первого вопроса', 'часто это тест самого клиента')}</div>
  <h3>По неделям регистрации (когорты)</h3>${tbl(['Неделя с'].concat(st.map(s => s)).concat(['Выручка', 'Медиана до 1-го вопроса']), ac.cohorts.map(c => [dtm(Date.parse(c.w))].concat(c.a.map((x, i) => i ? `${x} <span class=muted>(${pc(x, c.a[0])})</span>` : x)).concat([rub(c.rev), hh(c.ttq)])))}
  <p class=muted>Проценты в когортах — от числа регистраций недели. Выборка маленькая (десятки клиентов): смотреть на абсолютные числа.</p>
  <h3>По источнику</h3>${tbl(['Источник'].concat(st).concat(['Выручка', 'Из чего состоит']), ac.src.map(s => [esc(s.s)].concat(s.a.map((x, i) => i ? `${x} <span class=muted>(${pc(x, s.a[0])})</span>` : x)).concat([rub(s.rev), `<div style="white-space:normal;min-width:240px;font-size:12.5px">${s.det.map(d => esc(d[0]) + ' ' + d[1]).join(', ')}</div>`])))}
  ${ac.srcUnknown ? na(`У ${ac.srcUnknown} из ${ac.total[0]} регистраций источник не определён: нет метки (кука al_src живёт 90 дней, без перехода по ссылке с utm она пустая). Метка пишется штатно при первом заходе (utm / сайт-источник / реф-ссылка партнёра), входы через бота Telegram и письмо, полученное до регистрации, определяются по журналам.`) : ''}`;
  // 3
  const b3 = `<h2>3. Продажи</h2><p class=muted>Деньги за всё время, без тестовых платежей. Сверка: ЮKassa (таблица payments) + безнал (счета, отмеченные «Оплачен») против фактически выданного доступа (client_payments).</p>
  <div class=k>${kp(nf(S.payersN), 'платящих клиентов', `из ${S.regN} регистраций`)}${kp(pc(S.payersN, S.regN), 'конверсия регистрация → оплата')}${kp(pc(S.payersN, S.triedN), 'пробовали → оплатили', `${S.payersN} из ${S.triedN}`)}${kp(pc(S.payersN, S.askedN), 'начали использовать → оплатили', `${S.payersN} из ${S.askedN}`)}${kp(rub(S.revenue), 'выручка (брутто)')}${kp(rub(S.arpu), 'ARPU на платящего', `на любого зарегистрированного: ${rub(S.arpuAll)}`)}</div>
  <h3>Тарифы</h3>${tbl(['Тариф', 'Платежей', 'Клиентов', 'Сумма'], S.tariffs.map(t => [esc(t.t), t.n, t.clients, rub(t.sum)]))}
  <h3>Сверка</h3>${tbl(['Источник', 'Платежей', 'Сумма'], [['ЮKassa (оплачено, не тест)', S.ykN, rub(S.ykSum)], ['Безнал (счета «Оплачен»)', S.bnN, rub(S.bnSum)], ['Итого по платёжным источникам', S.ykN + S.bnN, rub(S.ykSum + S.bnSum)], ['Выдано доступа (client_payments)', '', rub(S.cpSum)], ['Расхождение', '', `<b class="${Math.abs(S.diff) < 1 ? 'ok' : 'bad'}">${rub(S.diff)}</b>`]])}
  <details><summary>Платежи по строкам</summary>${tbl(['Клиент №', 'Дата', 'Что', 'Сумма', 'Способ'], S.ykRows.map(p => [p.id, esc(String(p.at || '').slice(0, 10)), esc(p.plan), rub(p.amount), esc(p.method)]).concat(S.bnRows.map(p => [p.id, esc(String(p.at || '').slice(0, 10)), esc(p.plan), rub(p.amount), 'безнал, ' + esc(p.buyer || '')])))}</details>
  <p class=muted>Отменённых платежей ЮKassa (брошенные оплаты): ${S.cancelledYk}. По месяцам: ${S.byMonth.map(([m, s]) => m + ' — ' + rub(s)).join('; ') || '—'}.</p>
  <h3>По источнику</h3>${tbl(['Источник', 'Регистраций', 'Заплатили', 'Выручка', 'Конверсия'], S.bySrc.map(s => [esc(s.s), s.reg, s.paid, rub(s.rev), pc(s.paid, s.reg)]))}
  ${na('Комиссия ЮKassa и фактическое зачисление на р/с здесь не считаются (нужна выписка банка): зачисления сверяются вручную по выписке. Себестоимость диалога и маржа по тарифам — в задаче «Экономика тарифов» (поток 2), не здесь.')}`;
  // 4
  const b4 = `<h2>4. Удержание</h2><p class=muted>Платящих клиентов пока мало, а первые периодные подписки заканчиваются в декабре: продлений, оттока платящих и «по факту» за 30/60 дней ещё не набралось. Для пробных считаем «дожили ли до 30/60 дня после первого вопроса».</p>
  <div class=k>${kp(nf(Rt.payingNow), 'платят сейчас', 'подписка действует или «по факту» активен')}${kp(nf(Rt.renewals), 'продлений', 'клиентов с ≥2 периодными оплатами')}${kp(nf(Rt.churned), 'ушедших платящих', `из ${Rt.everPaid} когда-либо платящих`)}${kp(nf(Rt.activeShops7), 'активных магазинов за 7 дн.', 'были вопросы посетителей')}${kp(nf(Rt.activeShops30), 'активных за 30 дн.', `из ${Rt.activatedN} начавших`)}${kp(Rt.d30.n ? pc(Rt.d30.kept, Rt.d30.n) : '—', 'удержание на 30-й день', `${Rt.d30.kept} из ${Rt.d30.n} (были вопросы на 30–37 день)`)}${kp(Rt.d60.n ? pc(Rt.d60.kept, Rt.d60.n) : '—', 'удержание на 60-й день', `${Rt.d60.kept} из ${Rt.d60.n}`)}</div>
  <h3>Кто платит и когда конец периода</h3>${tbl(['Клиент', 'Действует до', ''], Rt.payingList.map(p => [esc(p.name) + ` <span class=muted>№${p.id}</span>`, p.payg ? 'по факту (баланс)' : dtm(p.until), (Rt.expiring7.some(e => e.id === p.id) ? '<b class=bad>заканчивается в ближайшие 7 дней</b>' : '')]))}
  <h3>Объём использования по неделям (диалоги посетителей, последние 10 недель)</h3>${tbl(['Неделя с', 'Магазинов с вопросами', 'Вопросов'], Rt.weeks.slice(-10).map(w => [dtm(Date.parse(w.w)), w.shops, nf(w.n)]))}
  <p class=muted>Пробные: идут ${Rt.trialRunning}, закончились без оплаты ${Rt.trialEnded}. «По факту»: аккаунтов ${Rt.payg.n}, активных ${Rt.payg.act || 0}, пополнено ${rub(Rt.payg.top)}, списано ${rub(Rt.payg.ch)} за ${nf(Rt.payg.dl)} диалогов. Всего вопросов посетителей у клиентов: ${nf(Rt.vol.total)}, медиана на начавшего ${Rt.vol.medianPerAsked == null ? '—' : nf(Rt.vol.medianPerAsked)}.</p>
  ${na('Оттока платящих и продлений пока нет в данных: первая периодная оплата — 09.11, её срок выходит 09.12. Метрика заработает после первых окончаний периода; считается автоматически.')}`;
  // 5
  const hl = H, tc = hl.toolCls, tt = hl.toolTot || 1;
  const b5 = `<h2>5. Здоровье продукта</h2><p class=muted>Окно: ${days} дн. Данные: журнал диалогов консультанта (кроме тестов), заявки «Неверный подбор», передачи человеку, журналы рассылок и службы.</p>
  <div class=k>${kp(nf(hl.dialogs), 'вопросов посетителей')}${kp(pc(hl.noCards, hl.dialogs), 'ответ без карточек товара', `${hl.noCards} из ${hl.dialogs} (часть — уточняющие вопросы, не ошибка)`)}${kp(pc(hl.reports.per, hl.dialogs), '«Неверный подбор» на вопросы', `заявок за период: ${hl.reports.per}, всего ${hl.reports.all}`)}${kp(pc(tc.timeout || 0, tt), 'вызовов инструментов с таймаутом/«каталог не отвечает»', `${tc.timeout || 0} из ${hl.toolTot}`)}${kp(pc(tc.nodata || 0, tt), 'вызовов без данных магазина (не подключены цены/наличие)', `${tc.nodata || 0} из ${hl.toolTot}`)}${kp(pc(hl.ho.per, hl.dialogs), 'передач человеку на вопросы', `передач: ${hl.ho.per} (из них менеджер вмешался: ${hl.ho.operator})`)}${kp(nf(hl.leads.per), 'заявок покупателей (контакт оставлен)', `всего ${hl.leads.all}`)}${kp(hl.p50 == null ? '—' : (hl.p50 / 1000).toFixed(1).replace('.', ',') + ' с', 'медианное время ответа', `доля дольше 20 с: ${pc(hl.slow, hl.dialogs)}`)}</div>
  <h3>Заявки «Неверный подбор»: что с ними</h3><p>Новых/в работе: ${hl.reports.open}; исправлено: ${hl.reports.fixed}; нужен человек: ${hl.reports.human}; от менеджеров-экспертов: ${hl.reports.expert}. Автоматический разбор: ${Object.entries(hl.dec).map(([v, a]) => esc({ human: 'передал человеку', auto_fix: 'исправил сам', second_failed: 'повторный разбор не помог', second_work: 'повторный разбор в работе' }[v] || v) + ' ' + a[0] + ' (за период ' + a[1] + ')').join(', ') || 'решений нет'}.</p>
  <h3>Доступность интеграций (вызовы инструментов консультанта)</h3>${tbl(['Инструмент', 'Вызовов', 'Сбоев/таймаутов', 'Доля'], hl.integr.map(i => [esc(i.t), nf(i.all), nf(i.fail), pc(i.fail, i.all)]))}
  <p class=muted>Сбой = инструмент не ответил вовремя или заводской каталог недоступен. «Нужен VIN» и «нет данных магазина» ошибками не считаются: первое — запрос уточнения, второе — у магазина не подключены цены и наличие.</p>
  <h3>Стабильность каналов</h3>${tbl(['Что', 'Состояние'], [['Почта за 7 дн.', `отправлено ${nf(hl.mailRecent.sent)}, жёстких возвратов ${nf(hl.mailRecent.hard)} (${pc(hl.mailRecent.hard, hl.mailRecent.sent)}), отписок ${nf(hl.mailRecent.unsub)}`]].concat(hl.svc.map(s => [esc(s.n), `${s.st === 'online' ? '<span class=ok>работает</span>' : '<b class=bad>' + esc(s.st) + '</b>'} · перезапусков ${s.rs}${s.up ? ' · аптайм ' + s.up + ' ч' : ''}`])).concat(hl.maxAcc.map(a => [`MAX-аккаунт ${esc(a.acc || '?')}`, `диалогов ${a.n}, последнее исходящее ${esc(String(a.lo || '—').slice(0, 16))}` + (a.lo && Date.now() - ts(a.lo) > 3 * 864e5 ? ' · <b class=bad>не отправлял более 3 суток (аккаунт неактивен/разлогинен)</b>' : ' · <span class=ok>отправляет</span>')])))}
  <h3>Обращения в поддержку</h3>${tbl(['Статус', 'Всего', `За ${days} дн.`], hl.support.map(s => [esc(s.status), s.n, s.np || 0]))}`;
  // task 2
  const b6 = `<h2>6. Заявка → заказ (что мы знаем о судьбе заявок)</h2><p class=muted>Консультант собирает контакт покупателя («заявка»). Заказ магазин оформляет у себя, мы видим его только там, где подключён опрос заказов ABCP (по API-доступу магазина) или счётчик на странице «спасибо за заказ».</p>
  <div class=k>${kp(nf(O.withTracking), 'магазинов с опросом заказов ABCP', `из ${O.activeShops30} активных за 30 дней`)}${kp(nf(O.leadsTotal), 'заявок покупателей всего')}${kp(nf(O.leadsWithOrder), 'заявок, по которым нашёлся заказ', 'тот же браузер покупателя, после заявки')}${kp(O.outcomes.length ? O.outcomes.map(o => o.outcome + ' ' + o.n).join(', ') : '0', 'ответов магазинов «стала заказом?»', 'опрос выключен')}</div>
  ${tbl(['Магазин', 'Заказов магазина', 'Из них привязано к диалогу', 'Сумма привязанных', `Привязано за ${days} дн.`], O.byShop.map(s => [esc(s.name), nf(s.n), `${nf(s.att)} (${pc(s.att, s.n)})`, rub(s.sa), `${s.nap} из ${s.np}`]))}
  ${na('Привязка идёт только к покупателям, которые зашли в окно под одним браузером или оставили почту/телефон, и считается честно (один разговор — один заказ, 30 дней). Остальные заказы магазина показаны как «заказы магазина», а не как заказы от ALPARTA. Остальным магазинам заказы недоступны без их ABCP-доступа и согласия: их нельзя считать.')}`;
  return CSS + `<div class=mx><div class=card><h1 style="margin:0 0 6px">Метрики продукта</h1>${nav}</div>${[b1, b2, b3, b4, b5, b6].map(b => `<div class=card>${b}</div>`).join('')}${D.errors.length ? `<div class=card><p class=muted>Не удалось прочитать: ${esc(D.errors.join('; '))}</p></div>` : ''}</div>`;
}

module.exports = function mount(app, deps) {
  const { layout, requireAdmin, esc } = deps;
  app.get('/admin/metrics', requireAdmin, async (req, res, next) => {
    try { const days = Number(req.query.days) || 30; const D = await getData(deps, days, !!req.query.refresh); res.send(layout('Метрики продукта', render(D, [7, 30, 90].includes(days) ? days : 30, esc), req.user, '/admin/metrics')); } catch (e) { next(e); }
  });
  app.get('/admin/metrics.json', requireAdmin, async (req, res, next) => { try { res.json(await getData(deps, Number(req.query.days) || 30, !!req.query.refresh)); } catch (e) { next(e); } });
  setTimeout(() => getData(deps, 30, false).catch(() => {}), 20000);   // warm up the cache after start
};
module.exports.compute = compute;

if (require.main === module) {   // node metrics.js --json
  const Database = require('better-sqlite3');
  const db = new Database(path.join(DATA, 'alparta.db'), { readonly: false });
  compute({ db, isAdmin: () => false }, Number(process.argv[3]) || 30).then(r => { console.log(process.argv.includes('--json') ? JSON.stringify(r, null, 1) : 'ok'); process.exit(0); }).catch(e => { console.error(e); process.exit(1); });
}
