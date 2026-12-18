// ALPARTA advertising analytics: track conversions per channel (what worked, how much was spent).
// 1) early(app): visits with utm_*/ad= -> ad_visits table + al_ad cookie (first ad touch, 90 days); data-ev clicks with the cookie -> ad_events. Mount BEFORE express.static (the /extension/ page is static).
// 2) late(app): writes users.ad_src (source from the al_ad cookie) for a new client. saveSrcOnRegister in lk.js does the same at registration.
// 3) routes(app): "Advertising" admin tab /admin/promo/ads (manual spend, ad-network CSV import, expense ledger, CPA/ROMI table, xlsx), /api/internal/ads-summary for the bot's evening digest.
// Bot events are read from BOT_DATA_DIR/ad_events.jsonl (written by the bot); Telegram clients are linked to the site by e-mail tg<id>@telegram.alparta.
// Rollback: remove the three ADS.* calls in server.js and the admin nav entry; ad_* tables can stay.
const crypto = require('crypto');
const fs = require('fs');
const express = require('express');
const ExcelJS = require('exceljs');

const BOT_DIR = process.env.BOT_DATA_DIR || '';
const BOT_EV = BOT_DIR + '/ad_events.jsonl', BOT_USERS = BOT_DIR + '/users.json';   // empty BOT_DIR: files are not found, bot data is empty
const OPS = process.env.OPS_URL || '';   // optional internal expense ledger service
const BOT_URL = process.env.ALPARTA_BOT_URL || 'https://t.me/';
const BOT_UA = /bot|crawl|spider|slurp|preview|headless|lighthouse|curl|wget|python|node-fetch|axios|facebookexternalhit|yandex(?!browser)/i;
const SKIP_PATH = /^\/(api|admin|lk|img|pic|widget|go|unsub|health|kd|demo|r)(\/|$)|\.(js|css|png|jpe?g|webp|svg|gif|ico|woff2?|ttf|json|xml|txt|map|pdf|mp4)$/i;

const pickQ = (q, k) => { const v = q && q[k]; return String(Array.isArray(v) ? v[0] : v == null ? '' : v); };
const lc = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>"'`]/g, '').trim().toLowerCase().slice(0, n);
// touch from the URL: utm_* or ad=<campaign>[__<group>]
function touchOf(q) {
  const s = lc(pickQ(q, 'utm_source'), 60);
  if (s) return { s, m: lc(pickQ(q, 'utm_medium'), 40), c: lc(pickQ(q, 'utm_campaign'), 60), n: lc(pickQ(q, 'utm_content'), 60), t: lc(pickQ(q, 'utm_term'), 60) };
  const a = lc(pickQ(q, 'ad'), 90).replace(/[^a-z0-9_.-]/g, '');
  if (a) { const [c, n] = a.split('__'); return { s: 'ad', m: 'link', c: c || '', n: n || '', t: '' }; }
  return null;
}
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const unb64 = v => { try { return JSON.parse(Buffer.from(String(v), 'base64url').toString()); } catch { return null; } };
const msk = (t = Date.now()) => new Date(t + 3 * 3600e3).toISOString().slice(0, 10);
const j = s => { try { return JSON.parse(s); } catch { return null; } };
// bot key (ad_bot_vin__g1 / src_foo) -> label
function botKey(key) {
  const m = /^(ad|src)_([A-Za-z0-9_-]+)$/.exec(String(key || '')); if (!m) return null;
  const [c, n] = m[2].toLowerCase().split('__');
  return { s: 'bot', m: m[1], c: c || '', n: n || '' };
}

module.exports = function ads(deps) {
  const { db, BASE_URL } = deps;
  for (const c of ['ad_src TEXT']) { try { db.exec('ALTER TABLE users ADD COLUMN ' + c); } catch {} }
  db.exec(`CREATE TABLE IF NOT EXISTS ad_visits (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT DEFAULT (datetime('now')), day TEXT, vh TEXT, s TEXT, m TEXT, c TEXT, n TEXT, t TEXT, path TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS ad_visits_u ON ad_visits(day, vh, s, c, n, path);
    CREATE INDEX IF NOT EXISTS ad_visits_d ON ad_visits(day);
    CREATE TABLE IF NOT EXISTS ad_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT DEFAULT (datetime('now')), day TEXT, vh TEXT, ev TEXT, page TEXT, s TEXT, m TEXT, c TEXT, n TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS ad_events_u ON ad_events(day, vh, ev, s, c, n);
    CREATE TABLE IF NOT EXISTS ad_spend (id INTEGER PRIMARY KEY AUTOINCREMENT, d_from TEXT, d_to TEXT, s TEXT DEFAULT '', c TEXT, n TEXT DEFAULT '', platform TEXT DEFAULT '',
      amount REAL DEFAULT 0, imp INTEGER DEFAULT 0, clk INTEGER DEFAULT 0, note TEXT DEFAULT '', origin TEXT DEFAULT 'manual', ledger_id INTEGER, by TEXT, created_at TEXT DEFAULT (datetime('now')));
    CREATE UNIQUE INDEX IF NOT EXISTS ad_spend_ledger ON ad_spend(ledger_id) WHERE ledger_id IS NOT NULL;`);
  const insVisit = db.prepare('INSERT OR IGNORE INTO ad_visits (day, vh, s, m, c, n, t, path) VALUES (?,?,?,?,?,?,?,?)');
  const insEv = db.prepare('INSERT OR IGNORE INTO ad_events (day, vh, ev, page, s, m, c, n) VALUES (?,?,?,?,?,?,?,?)');

  const ipOf = req => String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const vh = req => crypto.createHash('sha1').update(ipOf(req) + '|' + (req.headers['user-agent'] || '') + '|' + msk()).digest('hex').slice(0, 16);

  function early(app) {
    app.use((req, res, next) => {
      try {
        const ua = req.headers['user-agent'] || '';
        if (req.method === 'GET' && !SKIP_PATH.test(req.path) && !BOT_UA.test(ua) && !(req.headers['purpose'] || req.headers['sec-purpose'] || '').includes('prefetch')) {
          const t = touchOf(req.query);
          if (t) {
            insVisit.run(msk(), vh(req), t.s, t.m, t.c, t.n, t.t, req.path.slice(0, 80));
            if (!req.cookies.al_ad) {
              const v = b64({ ...t, lp: req.path.slice(0, 80), at: msk() });
              res.cookie('al_ad', v, { maxAge: 90 * 864e5, sameSite: 'lax', httpOnly: true, secure: String(BASE_URL).startsWith('https') }); req.cookies.al_ad = v;
            }
          }
        } else if (req.method === 'POST' && req.path === '/api/ev' && req.cookies.al_ad && !BOT_UA.test(ua)) {
          const e = String((req.body && req.body.e) || ''), a = unb64(req.cookies.al_ad);
          if (a && a.s && /^[a-z0-9_.-]{2,48}$/.test(e) && e !== 'view') insEv.run(msk(), vh(req), e, String((req.body && req.body.p) || '').slice(0, 100), a.s, a.m || '', a.c || '', a.n || '');
        }
      } catch (e) { console.error("[ads]", e.message); }
      next();
    });
  }
  // new client without an ad source: store it from the cookie (e-mail registration does this itself; this is a safety net for Telegram login)
  function late(app) {
    app.use((req, res, next) => {
      try {
        const u = req.realAdmin ? null : req.user;
        if (u && u.ad_src == null && req.cookies.al_ad && Date.now() - new Date(String(u.created_at).replace(' ', 'T') + 'Z') < 3 * 864e5) {
          db.prepare('UPDATE users SET ad_src=? WHERE id=? AND ad_src IS NULL').run(JSON.stringify(unb64(req.cookies.al_ad) || {}), u.id);
        }
      } catch {}
      next();
    });
  }

  // ---------- bot data ----------
  const cache = {};
  const readCached = (f, parse) => { try { const st = fs.statSync(f); const c = cache[f]; if (c && c.m === st.mtimeMs) return c.v; const v = parse(fs.readFileSync(f, 'utf8')); cache[f] = { m: st.mtimeMs, v }; return v; } catch { return parse(''); } };
  const botEvents = () => readCached(BOT_EV, t => t.split('\n').filter(Boolean).map(l => j(l)).filter(Boolean));
  const botUsers = () => readCached(BOT_USERS, t => j(t) || {});

  // ---------- spend: ad-network CSV parsing ----------
  function parseCsv(text) {
    text = String(text || '').replace(/^﻿/, '');
    const lines = text.split(/\r?\n/).filter(l => l.trim());
    if (!lines.length) return [];
    const head = lines.slice(0, 20).join('\n'), cnt = ch => (head.match(new RegExp(ch === '\t' ? '\\t' : '\\' + ch, 'g')) || []).length;
    const d = [';', '\t', ','].sort((a, b) => cnt(b) - cnt(a))[0];
    return lines.map(l => { const out = []; let cur = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"') { if (l[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; } else if (ch === '"') q = true; else if (ch === d) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out.map(x => x.trim()); });
  }
  const num = v => { const s = String(v == null ? '' : v).replace(/[\s ]/g, '').replace(/[^\d,.\-]/g, '').replace(',', '.'); const x = parseFloat(s); return isFinite(x) ? x : 0; };
  const isoDate = v => { const s = String(v || '').trim(); let m; if ((m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s))) return m[1] + '-' + m[2] + '-' + m[3]; if ((m = /^(\d\d)\.(\d\d)\.(\d{4})/.exec(s))) return m[3] + '-' + m[2] + '-' + m[1]; return ''; };
  function importRows(text, o) {
    const rows = parseCsv(text); let hi = rows.findIndex(r => r.some(x => /^(показы|клики|расход|стоимость|impressions|clicks|cost|spend)/i.test(x)));
    if (hi < 0) return { err: 'Не нашёл строку заголовков: нужны колонки «Показы», «Клики» и «Расход» (или «Стоимость»).' };
    const H = rows[hi], find = (re, not) => H.findIndex(x => re.test(x) && !(not && not.test(x)));
    const ix = { date: find(/^(дата|день|date|day)$/i), camp: find(/кампани|campaign/i, /id|номер|№|тип|стратег/i), grp: find(/групп|площадк|placement|канал|channel|домен|site/i, /id|номер|№|тип/i),
      imp: find(/^(показы|impressions)/i), clk: find(/^(клики|clicks)/i), cost: find(/расход|стоимость|cost|spend/i, /ср\.|средн|avg|цена клика|cpc|за клик|за конв/i) };
    if (ix.cost < 0 && ix.imp < 0 && ix.clk < 0) return { err: 'Не нашёл колонки с расходом, показами или кликами.' };
    const out = [];
    for (const r of rows.slice(hi + 1)) {
      if (!r.length || /^(итого|всего|total|сумма)/i.test(r[0] || '')) continue;
      const cost = ix.cost >= 0 ? num(r[ix.cost]) : 0, imp = ix.imp >= 0 ? Math.round(num(r[ix.imp])) : 0, clk = ix.clk >= 0 ? Math.round(num(r[ix.clk])) : 0;
      if (!cost && !imp && !clk) continue;
      const day = ix.date >= 0 ? isoDate(r[ix.date]) : '';
      const c = o.c || (ix.camp >= 0 ? lc(r[ix.camp], 60) : ''), n = o.n || (ix.grp >= 0 ? lc(r[ix.grp], 60) : '');
      out.push({ d_from: day || o.d_from, d_to: day || o.d_to, c, n, amount: cost, imp, clk });
    }
    return { rows: out };
  }

  // ---------- report ----------
  const q1 = (sql, ...a) => { try { return db.prepare(sql).get(...a); } catch { return null; } };
  function attrOf(u, bu) {
    let a = j(u.ad_src); if (a && a.s) return { s: a.s, c: a.c || '', n: a.n || '' };
    const tg = /^tg(\d+)@telegram\.alparta$/.exec(u.email || '');
    if (tg && bu[tg[1]] && bu[tg[1]].src) return botKey(bu[tg[1]].src);
    a = j(u.src); if (a && a.s && !/^\(/.test(a.s) && !['organic', 'referral'].includes(a.m)) return { s: String(a.s).toLowerCase(), c: String(a.c || '').toLowerCase(), n: String(a.n || '').toLowerCase() };
    return null;
  }
  const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;
  function build({ from, to, view }) {
    const rows = new Map(), chan = view === 'chan';
    const R = (s, c, n) => { n = chan ? (n || '') : ''; const k = s + '\u0001' + c + '\u0001' + n; let r = rows.get(k); if (!r) rows.set(k, r = { s, c, n, spend: 0, imp: 0, clk: 0, visits: 0, extv: 0, inst: 0, rclk: 0, starts: 0, active: 0, ask5: 0, botext: 0, botsite: 0, regs: 0, trials: 0, inv: 0, pays: 0, rev: 0 }); return r; };
    for (const v of db.prepare('SELECT s,c,n,count(*) k, sum(path LIKE \'/extension%\') e FROM ad_visits WHERE day BETWEEN ? AND ? GROUP BY s,c,n').all(from, to)) { const r = R(v.s, v.c, v.n); r.visits += v.k; r.extv += v.e || 0; }
    for (const v of db.prepare('SELECT s,c,n,ev,count(*) k FROM ad_events WHERE day BETWEEN ? AND ? GROUP BY s,c,n,ev').all(from, to)) { const r = R(v.s, v.c, v.n); if (/^ext_install|^free_ext$/.test(v.ev)) r.inst += v.k; else if (/register|^plan_|store_request/.test(v.ev)) r.rclk += v.k; }
    // bot
    const sets = new Map();
    for (const e of botEvents()) {
      const d = msk(Date.parse(e.at)); if (d < from || d > to) continue; const t = botKey(e.key); if (!t) continue;
      const r = R(t.s, t.c, t.n); const kk = r.s + r.c + r.n;
      const add = (name) => { const key = kk + '|' + name; let st = sets.get(key); if (!st) sets.set(key, st = { r, name, u: new Set() }); st.u.add(e.uid); };
      if (e.ev === 'start') add('starts'); else if (['ask1', 'card', 'list'].includes(e.ev)) add('active'); if (e.ev === 'ask5') add('ask5'); if (e.ev === 'ext') add('botext'); if (e.ev === 'site') add('botsite');
    }
    for (const st of sets.values()) st.r[st.name] += st.u.size;
    // clients
    const bu = botUsers(), isAdmin = deps.isAdmin;
    const users = db.prepare("SELECT id,email,created_at,src,ad_src FROM users WHERE date(created_at,'+3 hours') BETWEEN ? AND ? AND email NOT LIKE '%@example.com'").all(from, to).filter(u => !(isAdmin && isAdmin(u)));
    for (const u of users) {
      const a = attrOf(u, bu); if (!a) continue; const r = R(a.s, a.c, a.n); r.regs++;
      if (q1("SELECT 1 x FROM requests WHERE user_id=? AND kind='connect' LIMIT 1", u.id) || q1("SELECT 1 x FROM lk_events WHERE user_id=? AND kind='data_open' LIMIT 1", u.id) || q1('SELECT 1 x FROM procenka_jobs WHERE user_id=? LIMIT 1', u.id)) r.trials++;
      r.inv += (q1('SELECT count(*) k FROM invoices WHERE user_id=? AND cancelled_at IS NULL', u.id) || {}).k || 0;
      const p = q1("SELECT count(*) k, coalesce(sum(amount),0) s FROM client_payments WHERE user_id=? AND coalesce(status,'ok')='ok' AND refunded_at IS NULL AND amount>0", u.id) || {};
      if (p.k) { r.pays++; r.rev += p.s; }
    }
    // spend (pro rata over the days of the period)
    const sp = db.prepare('SELECT * FROM ad_spend WHERE d_to >= ? AND d_from <= ?').all(from, to);
    for (const e of sp) {
      const tot = Math.max(1, dayDiff(e.d_from, e.d_to)), ov = Math.max(0, dayDiff(e.d_from > from ? e.d_from : from, e.d_to < to ? e.d_to : to)), k = ov / tot;
      const cands = [...rows.values()].filter(r => r.c === e.c && (!e.s || e.s === r.s) && (!chan || r.n === e.n));
      const r = cands.length ? cands.sort((a, b) => (b.visits + b.starts) - (a.visits + a.starts))[0] : R(e.s || '—', e.c, e.n);
      r.spend += e.amount * k; r.imp += e.imp * k; r.clk += e.clk * k;
    }
    const list = [...rows.values()].sort((a, b) => (b.spend - a.spend) || (b.visits + b.starts + b.regs) - (a.visits + a.starts + a.regs));
    const tot = { s: '', c: 'Итого', n: '' }; for (const k of ['spend', 'imp', 'clk', 'visits', 'extv', 'inst', 'rclk', 'starts', 'active', 'ask5', 'botext', 'botsite', 'regs', 'trials', 'inv', 'pays', 'rev']) tot[k] = list.reduce((a, r) => a + r[k], 0);
    return { list, tot };
  }
  const div = (a, b) => a > 0 && b > 0 ? a / b : null;
  const derive = r => ({ cpv: div(r.spend, r.clk || r.visits), cps: div(r.spend, r.starts), cpr: div(r.spend, r.regs), cpa: div(r.spend, r.pays), romi: r.spend > 0 ? (r.rev - r.spend) / r.spend : null });

  // ---------- page ----------
  const rub = v => v == null ? '—' : Math.round(v).toLocaleString('ru-RU') + ' ₽';
  const nn = v => v ? Math.round(v).toLocaleString('ru-RU') : '<span class=ad-z>0</span>';
  const pct = v => v == null ? '—' : (v >= 0 ? '+' : '') + Math.round(v * 100) + '%';
  const COLS = [['spend', 'Расход'], ['imp', 'Показы'], ['clk', 'Клики'], ['visits', 'Визиты'], ['inst', 'Установить'], ['starts', 'Старты бота'], ['active', 'Активные в боте'], ['ask5', '5+ вопросов'], ['regs', 'Регистрации'], ['trials', 'Пробные'], ['inv', 'Счета'], ['pays', 'Оплаты'], ['rev', 'Выручка']];

  function layoutPage(req, res, esc) {
    const today = msk(), isD = v => /^\d{4}-\d\d-\d\d$/.test(v || '');
    const days = Number(req.query.days) || 0;
    let to = isD(req.query.to) ? req.query.to : today, from = isD(req.query.from) ? req.query.from : msk(Date.now() - 29 * 864e5);
    if (days) { from = msk(Date.now() - (days - 1) * 864e5); to = today; }
    if (from > to) [from, to] = [to, from];
    const view = req.query.view === 'chan' ? 'chan' : 'camp';
    return { today, from, to, view };
  }

  function mount(app, { layout, requireAdmin, esc, tgNotify }) {
    const jsonBig = express.json({ limit: '4mb' });
    const back = (req, extra) => '/admin/promo/ads' + (req.body && req.body.ret ? '?' + String(req.body.ret).replace(/[^\w=&.\-]/g, '') : '') + (extra || '');

    async function ledger() {
      try {
        if (!OPS) return { ok: false, rows: [] };
        const r = await fetch(OPS + '/api/expenses', { signal: AbortSignal.timeout(4000) }); const all = await r.json();
        const used = new Set(db.prepare('SELECT ledger_id FROM ad_spend WHERE ledger_id IS NOT NULL').all().map(x => x.ledger_id));
        return { ok: true, rows: all.filter(x => x.direction === 'ALPARTA' && (x.category === 'реклама' || /реклам|директ|direct|таргет/i.test(x.comment || '')) && !used.has(x.id)) };
      } catch { return { ok: false, rows: [] }; }
    }

    app.get('/admin/promo/ads', requireAdmin, async (req, res) => {
      const P = layoutPage(req, res, esc), { list, tot } = build(P), led = await ledger();
      const qs = (o) => '?' + Object.entries({ from: P.from, to: P.to, view: P.view, ...o }).filter(([k, v]) => v && !(o.days && (k === 'from' || k === 'to'))).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
      const ret = `from=${P.from}&to=${P.to}&view=${P.view}`;
      const D = derive(tot), lab = r => `<td>${esc(r.s || '—')}</td><td><b>${esc(r.c || '—')}</b></td>` + (P.view === 'chan' ? `<td>${esc(r.n || '<вся кампания>')}</td>` : '');
      const rowTds = r => { const d = derive(r); return `${COLS.map(([k]) => `<td class=num>${k === 'spend' || k === 'rev' ? (r[k] ? rub(r[k]) : '<span class=ad-z>0</span>') : nn(r[k])}</td>`).join('')}<td class=num>${rub(d.cpv)}</td><td class=num>${rub(d.cps)}</td><td class=num>${rub(d.cpr)}</td><td class=num>${rub(d.cpa)}</td><td class=num><b class="${d.romi == null ? '' : d.romi >= 0 ? 'ad-up' : 'ad-dn'}">${pct(d.romi)}</b></td>`; };
      const spendList = db.prepare('SELECT * FROM ad_spend ORDER BY id DESC LIMIT 40').all();
      const camps = [...new Set(db.prepare("SELECT c FROM ad_visits WHERE c<>'' UNION SELECT c FROM ad_spend WHERE c<>''").all().map(x => x.c).concat(['bot_vin', 'ext_drivers', 'consultant_shops']))];
      const srcs = ['yandex_tg', 'bot', 'ad', 'vk', 'telegram'];
      const kp = [['Расход', rub(tot.spend)], ['Визиты', nn(tot.visits)], ['Старты бота', nn(tot.starts)], ['Регистрации', nn(tot.regs)], ['Оплаты', nn(tot.pays)], ['Выручка', rub(tot.rev)], ['ROMI', pct(D.romi)]];
      const html = `<style>
.ad-kp{display:grid;grid-template-columns:repeat(7,1fr);gap:10px;margin-bottom:16px}@media(max-width:1000px){.ad-kp{grid-template-columns:repeat(4,1fr)}}@media(max-width:560px){.ad-kp{grid-template-columns:repeat(2,1fr)}}
.ad-k{background:#fff;border:1px solid #e3e8f2;border-radius:14px;padding:12px 14px}.ad-k b{display:block;font-size:20px;color:#0f2a66;margin-top:2px}.ad-k span{font-size:12.5px;color:#5d6b85}
.ad-f{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:14px}.ad-f label{display:block;font-size:12.5px;color:#5d6b85;margin-bottom:3px}.ad-f input,.ad-f select{padding:8px 10px;border:1px solid #e3e8f2;border-radius:10px;font:inherit;background:#fff;color:inherit;max-width:100%}
.ad-p a{padding:6px 12px;border-radius:10px;background:#eef2f8;color:#0f2a66;font-size:13.5px;text-decoration:none}.ad-p a.on{background:#0a5bd8;color:#fff}.ad-p{display:flex;gap:6px;flex-wrap:wrap}
.ad-t{width:100%;border-collapse:collapse;font-size:12.5px}.ad-t th{font-size:11px;color:#5d6b85;font-weight:700;text-align:right;padding:8px 5px;border-bottom:2px solid #e3e8f2;white-space:normal;vertical-align:bottom}.ad-t th:nth-child(-n+${P.view === 'chan' ? 3 : 2}){text-align:left}
.ad-t td{padding:8px 5px;border-bottom:1px solid #eef2f8;white-space:nowrap}.ad-t td.num{text-align:right;font-variant-numeric:tabular-nums}.ad-t tr.tot td{font-weight:800;background:#f6f9ff}.ad-z{color:#b0b9cb}.ad-up{color:#0b7a45}.ad-dn{color:#b3261e}
.ad-g{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}@media(max-width:800px){.ad-g{grid-template-columns:repeat(2,1fr)}}.ad-g input,.ad-g select{width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #e3e8f2;border-radius:10px;font:inherit;background:#fff;color:inherit}.ad-g label{display:block;font-size:12.5px;color:#5d6b85;margin-bottom:3px}
.ad-code{background:#f3f6fb;border-radius:8px;padding:2px 6px;font-size:12.5px;word-break:break-all}.ad-sm td{font-size:13px;padding:6px 8px}details.ad-d summary{cursor:pointer;font-weight:700;color:#0a5bd8;margin-bottom:8px}
</style>
<p class=muted style=margin-top:0>Рекламные каналы и сколько они дали: от перехода по ссылке до оплаты. Расход вводите вручную или загрузите отчёт Директа. Клиенты считаются по дате регистрации в выбранном периоде (когорта): оплата, которая придёт позже, попадёт в строку своего источника.</p>
<form class=ad-f method=get action=/admin/promo/ads><div><label>С</label><input type=date name=from value="${P.from}"></div><div><label>По</label><input type=date name=to value="${P.to}"></div>
<div><label>Разбивка</label><select name=view><option value=camp${P.view === 'camp' ? ' selected' : ''}>по кампаниям</option><option value=chan${P.view === 'chan' ? ' selected' : ''}>по каналам и группам</option></select></div><button class="btn grad">Показать</button>
<div class=ad-p>${[[7, '7 дн.'], [30, '30 дн.'], [90, '90 дн.']].map(([d, t]) => `<a href="${qs({ days: d })}">${t}</a>`).join('')}<a href="/admin/promo/ads/export.xlsx${qs({})}">⬇ xlsx</a></div></form>
<div class=ad-kp>${kp.map(([t, v]) => `<div class=ad-k><span>${t}</span><b>${v}</b></div>`).join('')}</div>
<div class=card><div class=tw><table class=ad-t><thead><tr><th>Источник</th><th>Кампания</th>${P.view === 'chan' ? '<th>Группа / канал</th>' : ''}${COLS.map(([, t]) => `<th>${t}</th>`).join('')}<th>Цена визита</th><th>Цена старта</th><th>Цена регистр.</th><th>Цена оплаты</th><th>ROMI</th></tr></thead><tbody>
${list.map(r => `<tr>${lab(r)}${rowTds(r)}</tr>`).join('') || `<tr><td colspan=30 class=muted>За период нет данных. Переходы по ссылкам с метками появятся здесь сами.</td></tr>`}
<tr class=tot>${P.view === 'chan' ? '<td></td>' : ''}<td></td><td>Итого</td>${rowTds(tot)}</tr></tbody></table></div>
<p class=muted style="font-size:12.5px;margin:10px 0 0">Визиты — уникальные посетители по дням, перешедшие по ссылке с меткой. «Установить» — нажатия на кнопки установки на странице расширения. Таблица прокручивается вправо: дальше идут цены визита, старта, регистрации, оплаты и ROMI. Цена визита считается от кликов Директа, если они введены, иначе от визитов. Старты и активные в боте — уникальные люди. ROMI = (выручка − расход) / расход.</p></div>

<div class=card><h3 style=margin-top:0>Ввести расход</h3>
<form method=post action=/admin/promo/ads/spend><input type=hidden name=ret value="${ret}"><div class=ad-g>
<div><label>Период с</label><input type=date name=d_from value="${P.today}" required></div><div><label>по</label><input type=date name=d_to value="${P.today}" required></div>
<div><label>Сумма, ₽</label><input name=amount inputmode=decimal placeholder="например 5000" required></div><div><label>Площадка</label><input name=platform value="Яндекс Директ" maxlength=60></div>
<div><label>Источник (utm_source)</label><input name=s list=ad-src placeholder="yandex_tg; пусто — любой" maxlength=60></div><div><label>Кампания (utm_campaign)</label><input name=c list=ad-camp required placeholder="ext_drivers" maxlength=60></div>
<div><label>Группа / канал (utm_content)</label><input name=n placeholder="пусто — вся кампания" maxlength=60></div><div><label>Показы / клики (по желанию)</label><div style=display:flex;gap:6px><input name=imp inputmode=numeric placeholder="показы"><input name=clk inputmode=numeric placeholder="клики"></div></div>
</div><datalist id=ad-src>${srcs.map(x => `<option>${x}`).join('')}</datalist><datalist id=ad-camp>${camps.map(x => `<option>${esc(x)}`).join('')}</datalist>
<div style="margin-top:10px;display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap"><div style="flex:1;min-width:200px"><label style="font-size:12.5px;color:#5d6b85">Заметка</label><input name=note maxlength=200 style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #e3e8f2;border-radius:10px;font:inherit"></div><button class="btn grad">Добавить расход</button></div></form>
<p class=muted style="font-size:12.5px">Расход на период делится по дням, в таблице учитывается часть, попавшая в выбранные даты. Для бота пишите кампанию из ссылки без «ad_» (ad_bot_vin → bot_vin).</p></div>

<div class=card><details class=ad-d ${spendList.length ? '' : 'open'}><summary>Импорт отчёта Яндекс Директа (CSV)</summary>
<p class=muted style=margin-top:0>В Директе: Статистика → отчёт по кампаниям или по площадкам (Дата, Кампания, Показы, Клики, Расход) → скачать CSV. Подходит разделитель «;» и кодировка Windows-1251.
Если в отчёте одна кампания, впишите её название по нашим меткам ниже, иначе в таблицу попадёт название из файла (его придётся сопоставить вручную).</p>
<div class=ad-g><div><label>Файл CSV</label><input type=file id=ad-file accept=".csv,.txt,.tsv"></div><div><label>Источник</label><input id=ad-is value="yandex_tg"></div><div><label>Кампания по нашим меткам</label><input id=ad-ic placeholder="ext_drivers (пусто — из файла)"></div><div><label>Группа / канал</label><input id=ad-in placeholder="пусто — из файла или без"></div>
<div><label>Период, если нет колонки «Дата»: с</label><input type=date id=ad-if value="${P.from}"></div><div><label>по</label><input type=date id=ad-it value="${P.to}"></div><div><label>Площадка</label><input id=ad-ip value="Яндекс Директ"></div></div>
<div style=margin-top:10px><button class="btn ghost" type=button id=ad-go>Импортировать</button> <span id=ad-msg class=muted></span></div></details></div>

${led.rows.length || !led.ok ? `<div class=card><h3 style=margin-top:0>Из журнала расходов</h3>${!led.ok ? '<p class=muted>Журнал расходов сейчас недоступен.</p>' : `<p class=muted style=margin-top:0>Записи журнала с рекламой (статья «реклама» или слова «реклама», «Директ» в комментарии), которые ещё не учтены. Укажите кампанию и нажмите «Учесть».</p>
<div class=tw><table class="ad-t ad-sm"><tbody>${led.rows.map(x => `<tr><td>${esc(x.date)}</td><td class=num>${rub(x.amount_rub || (x.currency === 'RUB' ? x.amount : null))}</td><td style="white-space:normal">${esc(String(x.comment || '').slice(0, 120))}</td>
<td><form method=post action=/admin/promo/ads/ledger style=display:flex;gap:6px><input type=hidden name=ret value="${ret}"><input type=hidden name=id value=${x.id}><input name=c list=ad-camp placeholder="кампания" required style="width:130px;padding:6px 8px;border:1px solid #e3e8f2;border-radius:8px"><input name=n placeholder="группа" style="width:90px;padding:6px 8px;border:1px solid #e3e8f2;border-radius:8px"><button class="btn sm ghost">Учесть</button></form></td></tr>`).join('')}</tbody></table></div>`}</div>` : ''}

<div class=card><h3 style=margin-top:0>Введённый расход</h3><div class=tw><table class="ad-t ad-sm"><thead><tr><th>Период</th><th>Источник</th><th>Кампания</th><th>Группа</th><th>Площадка</th><th>Сумма</th><th>Показы</th><th>Клики</th><th>Откуда</th><th></th></tr></thead><tbody>
${spendList.map(e => `<tr><td>${esc(e.d_from)}${e.d_to !== e.d_from ? ' — ' + esc(e.d_to) : ''}</td><td>${esc(e.s || 'любой')}</td><td>${esc(e.c)}</td><td>${esc(e.n || '—')}</td><td>${esc(e.platform)}</td><td class=num>${rub(e.amount)}</td><td class=num>${nn(e.imp)}</td><td class=num>${nn(e.clk)}</td><td>${esc(e.origin === 'manual' ? 'вручную' : e.origin.startsWith('csv') ? 'CSV' : 'журнал')}${e.note ? ' · ' + esc(e.note) : ''}</td>
<td><form method=post action=/admin/promo/ads/spend/${e.id}/delete onsubmit="return confirm('Удалить запись о расходе?')"><input type=hidden name=ret value="${ret}"><button class="btn sm ghost">✕</button></form></td></tr>`).join('') || '<tr><td colspan=10 class=muted>Расход пока не вводили.</td></tr>'}</tbody></table></div></div>

<div class=card><details class=ad-d><summary>Какие метки ставить в ссылки рекламы</summary>
<p class=muted style=margin-top:0>Сайт: <span class=ad-code>?utm_source=yandex_tg&amp;utm_medium=cpm&amp;utm_campaign=ext_drivers&amp;utm_content=ГРУППА</span> — для каждого канала или группы своя группа в utm_content (латиницей, без пробелов). Первое касание сохраняется на 90 дней и привязывается к регистрации, пробному, счёту и оплате.<br>
Бот: <span class=ad-code>${BOT_URL}?start=ad_bot_vin__ГРУППА</span> — часть до «__» кампания, после — группа (до 56 знаков, A–Z, 0–9, «_» и «-»). Можно <span class=ad-code>start=src_название</span>.<br>
Короткий вариант для сайта: <span class=ad-code>?ad=кампания__группа</span> (источник будет «ad»).</p>
<p class=muted>Готовые ссылки: <span class=ad-code>https://alparta.ru/extension/?utm_source=yandex_tg&amp;utm_medium=cpm&amp;utm_campaign=ext_drivers&amp;utm_content=ГРУППА</span><br><span class=ad-code>https://alparta.ru/?utm_source=yandex_tg&amp;utm_medium=cpm&amp;utm_campaign=consultant_shops&amp;utm_content=ГРУППА</span><br><span class=ad-code>${BOT_URL}?start=ad_bot_vin__ГРУППА</span></p>
<p class=muted>Чтобы расход встал в нужную строку, в форме расхода впишите ту же кампанию и (для разбивки по каналам) ту же группу.</p></details></div>
<script>(function(){var b=document.getElementById('ad-go');if(!b)return;b.onclick=function(){var f=document.getElementById('ad-file').files[0],m=document.getElementById('ad-msg');if(!f){m.textContent='Выберите файл';return}
var r=new FileReader();r.onload=function(){var buf=r.result,t;try{t=new TextDecoder('utf-8',{fatal:true}).decode(buf)}catch(e){t=new TextDecoder('windows-1251').decode(buf)}
m.textContent='Загружаю…';fetch('/admin/promo/ads/import',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:t,s:v('ad-is'),c:v('ad-ic'),n:v('ad-in'),d_from:v('ad-if'),d_to:v('ad-it'),platform:v('ad-ip')})}).then(function(x){return x.json()}).then(function(d){if(d.ok){m.textContent='Добавлено строк: '+d.added;setTimeout(function(){location.reload()},900)}else m.textContent=d.error||'Ошибка'}).catch(function(){m.textContent='Не получилось загрузить'})};r.readAsArrayBuffer(f)};
function v(i){return document.getElementById(i).value}})();</script>`;
      res.send(layout('Реклама', html, req.user, '/admin/promo/ads'));
    });

    const clampDate = v => /^\d{4}-\d\d-\d\d$/.test(v || '') ? v : msk();
    app.post('/admin/promo/ads/spend', requireAdmin, (req, res) => {
      const b = req.body || {}, amount = num(b.amount), c = lc(b.c, 60);
      if (c && (amount > 0 || num(b.imp) || num(b.clk))) {
        let f = clampDate(b.d_from), t = clampDate(b.d_to); if (f > t) [f, t] = [t, f];
        db.prepare('INSERT INTO ad_spend (d_from,d_to,s,c,n,platform,amount,imp,clk,note,origin,by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(f, t, lc(b.s, 60), c, lc(b.n, 60), String(b.platform || '').slice(0, 60), amount, Math.round(num(b.imp)), Math.round(num(b.clk)), String(b.note || '').slice(0, 200), 'manual', req.user && req.user.email);
      }
      res.redirect(back(req));
    });
    app.post('/admin/promo/ads/spend/:id/delete', requireAdmin, (req, res) => { db.prepare('DELETE FROM ad_spend WHERE id=?').run(Number(req.params.id)); res.redirect(back(req)); });
    app.post('/admin/promo/ads/ledger', requireAdmin, async (req, res) => {
      const l = await ledger(), x = l.rows.find(r => String(r.id) === String((req.body || {}).id)), c = lc((req.body || {}).c, 60);
      const amt = x ? Number(x.amount_rub || (x.currency === 'RUB' ? x.amount : 0)) || 0 : 0;
      if (x && c && amt > 0) db.prepare('INSERT OR IGNORE INTO ad_spend (d_from,d_to,s,c,n,platform,amount,note,origin,ledger_id,by) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(x.date, x.date, '', c, lc(req.body.n, 60), 'журнал расходов', amt, String(x.comment || '').slice(0, 200), 'ledger', x.id, req.user && req.user.email);
      res.redirect(back(req));
    });
    app.post('/admin/promo/ads/import', requireAdmin, jsonBig, (req, res) => {
      const b = req.body || {};
      const out = importRows(b.text, { c: lc(b.c, 60), n: lc(b.n, 60), d_from: clampDate(b.d_from), d_to: clampDate(b.d_to) });
      if (out.err) return res.json({ ok: false, error: out.err });
      if (!out.rows.length) return res.json({ ok: false, error: 'В файле нет строк с расходом, показами или кликами.' });
      const s = lc(b.s, 60), pl = String(b.platform || 'Яндекс Директ').slice(0, 60), batch = 'csv:' + Date.now().toString(36);
      const ins = db.prepare('INSERT INTO ad_spend (d_from,d_to,s,c,n,platform,amount,imp,clk,note,origin,by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
      db.transaction(() => { for (const r of out.rows) ins.run(r.d_from, r.d_to, s, r.c || 'без-кампании', r.n, pl, r.amount, r.imp, r.clk, '', batch, req.user && req.user.email); })();
      res.json({ ok: true, added: out.rows.length });
    });

    app.get('/admin/promo/ads/export.xlsx', requireAdmin, async (req, res) => {
      const P = layoutPage(req, res, esc), { list, tot } = build(P), wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Реклама');
      const head = ['Источник', 'Кампания', 'Группа / канал', ...COLS.map(c => c[1]), 'Цена визита', 'Цена старта', 'Цена регистрации', 'Цена оплаты', 'ROMI'];
      ws.addRow(head).font = { bold: true };
      for (const r of [...list, { ...tot, n: '' }]) { const d = derive(r); ws.addRow([r.s, r.c, r.n, ...COLS.map(([k]) => Math.round(r[k] * 100) / 100), d.cpv, d.cps, d.cpr, d.cpa, d.romi].map(v => v == null ? '' : v)); }
      ws.columns.forEach(c => { c.width = 14; }); ws.getColumn(2).width = 22; ws.getColumn(3).width = 22; ws.addRow([]); ws.addRow([`Период ${P.from} — ${P.to}, разбивка: ${P.view === 'chan' ? 'по каналам' : 'по кампаниям'}`]);
      res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').set('Content-Disposition', `attachment; filename="ads-${P.from}_${P.to}.xlsx"`);
      await wb.xlsx.write(res); res.end();
    });

    // for the bot's evening digest (local requests only, with the bot secret)
    app.get('/api/internal/ads-summary', (req, res) => {
      if (!/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress) || !process.env.BOT_LINK_SECRET || req.get('x-link-secret') !== process.env.BOT_LINK_SECRET) return res.status(403).json({ ok: false });
      const to = msk(), from = msk(Date.now() - 864e5), { list } = build({ from, to, view: 'chan' });
      const lines = list.filter(r => r.s !== 'bot' && (r.visits || r.regs || r.pays || r.inst)).map(r => `${r.s}/${r.c}${r.n ? '/' + r.n : ''} — визитов ${r.visits}, установить ${r.inst}, регистраций ${r.regs}, оплат ${r.pays}`);
      res.json({ ok: true, lines });
    });
  }
  return { early, late, mount, build };
};
