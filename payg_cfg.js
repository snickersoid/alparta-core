// ALPARTA 'Pay as you go' plan: prepaid balance in the account, charge per consultant dialog.
// Only settings and markup pieces here, no dependencies: they are read by landing.js (landing), lk.js (account) and payg.js (logic, payment, charging).
// Settings live in data/payg.json (edited in /admin/payg); defaults: 4 RUB per dialog, minimum top-up 500 RUB, buttons 500 / 1000 / 2000 / custom amount.
// To roll back the whole plan, restore the pre-deploy backups.
const fs = require('fs');
const FILE = process.env.PAYG_CFG_FILE || './data/payg.json';
const DEF = { enabled: true, price: 4, minTopup: 500, maxTopup: 50000, presets: [500, 1000, 2000], lowDialogs: 25, sessionHours: 6 };
let cache = { at: 0, v: null };

function clean(o) {
  const s = Object.assign({}, DEF, o || {});
  s.enabled = s.enabled !== false && s.enabled !== 0 && s.enabled !== '0';
  s.price = Math.min(1000, Math.max(0.5, Math.round(Number(s.price) * 100) / 100 || DEF.price));
  s.minTopup = Math.min(100000, Math.max(10, Math.round(Number(s.minTopup)) || DEF.minTopup));
  s.maxTopup = Math.min(1000000, Math.max(s.minTopup, Math.round(Number(s.maxTopup)) || DEF.maxTopup));
  s.presets = (Array.isArray(s.presets) ? s.presets : String(s.presets || '').split(/[,\s;]+/)).map(Number).filter(x => x >= s.minTopup && x <= s.maxTopup).map(Math.round);
  if (!s.presets.length) s.presets = [s.minTopup, s.minTopup * 2, s.minTopup * 4].filter(x => x <= s.maxTopup);
  s.presets = [...new Set(s.presets)].sort((a, b) => a - b).slice(0, 6);
  s.lowDialogs = Math.min(10000, Math.max(1, Math.round(Number(s.lowDialogs)) || DEF.lowDialogs));
  s.sessionHours = Math.min(72, Math.max(1, Number(s.sessionHours) || DEF.sessionHours));
  return s;
}
function settings() {
  if (Date.now() - cache.at < 5000 && cache.v) return cache.v;
  let o = {}; try { o = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  cache = { at: Date.now(), v: clean(o) }; return cache.v;
}
function save(o) {
  const v = clean(Object.assign({}, settings(), o)), tmp = FILE + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 1)); fs.renameSync(tmp, FILE); cache = { at: 0, v: null }; return v;
}

const rub = x => Number(x).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';
const esc = s => String(s == null ? '' : s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

// customer balance account (the table is created by payg.js at site start); any failure means 'no account', the account page must not break
function account(db, uid) {
  try { return db.prepare('SELECT * FROM payg_accounts WHERE user_id=?').get(uid) || null; } catch { return null; }
}
// dialogs per month above which the 'Start' plan (4,900 RUB per 1,000 dialogs) is cheaper
const breakEven = (S, startPrice) => Math.round((startPrice || 4900) / S.price);

const STYLE = `<style>.pg-card{margin:22px 0 0;border:1px solid #cfe0fb;background:linear-gradient(135deg,#f2f7ff,#fff);border-radius:20px;padding:24px 26px;display:grid;grid-template-columns:1.1fr 1fr;gap:22px;align-items:center}
.pg-card h4{margin:0 0 4px;font-size:22px;color:#0a1a3f}.pg-card .pg-p{font-size:34px;font-weight:800;color:#0a5bd8;line-height:1.1;margin:6px 0 4px}.pg-card .pg-p small{font-size:15px;font-weight:600;color:#5d6b85}
.pg-card ul{margin:0;padding-left:20px;color:#24324d;font-size:15px;line-height:1.7}.pg-card .pg-s{color:#5d6b85;font-size:14.5px;margin:0 0 12px}
.pg-card .pg-a{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}.pg-tag{display:inline-block;background:#e6f6ee;color:#0b7a45;font-weight:700;font-size:12.5px;border-radius:999px;padding:3px 10px;margin-bottom:8px}
@media(max-width:760px){.pg-card{grid-template-columns:1fr;padding:20px}}</style>`;

// block for the landing (tab 'AI consultant' in the plans) and for the account
function card(kind) {
  const S = settings(); if (!S.enabled) return '';
  const be = breakEven(S).toLocaleString('ru-RU');
  const cta = kind === 'lk' ? `<a class="btn grad sm" href=/lk/payg>Открыть баланс</a><a class="btn ghost sm" href=/payg>Как это работает</a>` : `<a class="btn grad" href="/register?p=consultant&t=payg" data-ev="plan_consultant_payg">Подключить по факту</a><a class="btn ghost" href=/payg>Подробнее и калькулятор</a>`;
  return STYLE + `<div class=pg-card><div><span class=pg-tag>Новый тариф</span><h4>По факту</h4><div class=pg-p>${rub(S.price)} <small>за диалог</small></div>
    <p class=pg-s>Без абонентской платы: пополняете баланс от ${rub(S.minTopup)} и платите только за реальные диалоги покупателей. Подходит, когда диалогов немного или поток нестабильный.</p><div class=pg-a>${cta}</div></div>
    <div><ul><li>Пополнение картой, СБП, SberPay или T-Pay</li><li>Все возможности консультанта, как на платных тарифах</li><li>Остаток не сгорает, срок не ограничен</li><li>Предупредим заранее, когда баланс заканчивается</li><li>Если диалогов больше ${be} в месяц, выгоднее тариф «Старт»</li></ul></div></div>`;
}


// 'Pay as you go' plan: a card IN A ROW with the other consultant plans, between 'Trial' and 'Start'
function rowItems(items) {
  const S = settings(); if (!S.enabled) return items;
  const it = { id: 'payg', name: 'По факту', priceText: rub(S.price), per: 'за диалог', sub: 'Без абонплаты · новый тариф', tag: 'Новый', payg: true, cta: 'Подключить по факту',
    feats: ['Пополнение от ' + rub(S.minTopup) + ', платите только за диалоги', 'Все возможности консультанта', 'Остаток не сгорает', 'Дешевле «Старта» до ~' + breakEven(S).toLocaleString('ru-RU') + ' диалогов в месяц'] };
  const out = items.slice(), i = out.findIndex(x => x.id === 'trial');
  out.splice(i + 1, 0, it); return out;
}
const ROWCSS = `<style>.plan.pgrow{border:2px solid #12a660;position:relative;background:linear-gradient(180deg,#f2fbf6,#fff)}.plan.pgrow:before{content:"Новый тариф";position:absolute;top:-13px;left:24px;background:#12a660;color:#fff;font-size:12px;font-weight:800;padding:4px 12px;border-radius:20px}.plan.pgrow.hot:before{content:"Новый тариф"}
.lk-plan.pgrow{border:2px solid #12a660;background:linear-gradient(180deg,#f2fbf6,#fff)}.lk-plan.pgrow .lk-hot{background:#12a660}
@media(max-width:760px){.lk-plan.pgrow{flex-basis:84%}}</style>`;
const rowNote = () => { const S = settings(); return S.enabled ? `<p class=note style="margin-top:10px">Сколько выйдет по тарифу «По факту» именно у вас — <a href=/payg>калькулятор и подробности</a>.</p>` : ''; };

module.exports = { rowItems, ROWCSS, rowNote, settings, save, clean, account, card, rub, esc, breakEven, STYLE, FILE };
