// ALPARTA payment invoices.
// In /lk/billing the client builds an invoice themselves (name, tax ID, plan or a custom amount) and instantly gets a PDF with bank details.
// The invoice is stored in the invoices table (+ a row in requests of kind invoice, so the client funnel and payment accounting keep working); the admin sees it and marks it paid in /admin/invoices.
// "Paid" does what the admin used to do by hand in /admin/r/:id: request set to Done, payment record (partners.recordPayment: partner commission), ALPARTA Data limit by plan.
// VAT: simplified tax regime, no VAT -- "without VAT" (REQ.vat). No card acquiring or online cash register (owner decision): invoice payment only.
// Rollback: the invoices table can be left as is.
// Bank-transfer top-ups for the pay-as-you-go plan: product "Balance top-up" (consultant:payg), company lookup by tax ID (official registry, cached in inn_cache),
//   GOST R 56042 QR code in the PDF, email to the client on issue, markInvoicePaid() -- the single "paid" entry point (admin UI and automatic bank reconciliation):
//   a pay-as-you-go invoice gets exactly one topup entry in payg_ledger with ref inv:<id> (idempotent), the widget pause is lifted, the client gets a "payment received, balance topped up" email.
//   Rollback: restore the previous invoices.js, payg.js, server.js and the DB backup (the new columns/table are harmless).
const fs = require('fs');
const REQ = require('./requisites');
const QRCode = require('qrcode');
const PCFG = require('./payg_cfg');
const { execFile } = require('child_process');

const FONT_R = ['/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'].find(f => fs.existsSync(f));
const FONT_B = ['/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'].find(f => fs.existsSync(f));
const LIM = { free: 1000, cabinet: 10000, start: 50000, business: 250000, enterprise: 1500000 };   // same as in /admin/r/:id (server.js)
const AUTOPILOT_PRICE = 10000;   // bot autopilot, 10,000 RUB per month (catalog.js, /autopilot)
const YEAR_DISCOUNT = 20;        // "yearly -20%" (catalog.js DISCOUNTS)
const MONTHS = [[1, '1 месяц'], [3, '3 месяца'], [6, '6 месяцев'], [12, '12 месяцев (скидка 20%)']];

const r2 = x => Math.round(x * 100) / 100;
const money = x => Number(x).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rub = x => Number(x).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';
const MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const sqlDate = s => new Date(String(s).replace(' ', 'T') + (/[Zz+]/.test(String(s)) ? '' : 'Z'));
const msk = d => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Moscow', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(d).map(x => [x.type, x.value])); return { y: +p.year, m: +p.month, d: +p.day }; };
const dShort = s => { const x = msk(sqlDate(s)); return String(x.d).padStart(2, '0') + '.' + String(x.m).padStart(2, '0') + '.' + x.y; };
const dLong = s => { const x = msk(sqlDate(s)); return x.d + ' ' + MON[x.m - 1] + ' ' + x.y + ' г.'; };

// amount in words (roubles and kopecks)
function words(n) {
  const ONES = [['', ''], ['один', 'одна'], ['два', 'две'], ['три', 'три'], ['четыре', 'четыре'], ['пять', 'пять'], ['шесть', 'шесть'], ['семь', 'семь'], ['восемь', 'восемь'], ['девять', 'девять']];
  const TEENS = ['десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать'];
  const TENS = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто'];
  const HUND = ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот', 'восемьсот', 'девятьсот'];
  const form = (k, a, b, c) => { k = Math.abs(k) % 100; const l = k % 10; return k > 10 && k < 20 ? c : l > 1 && l < 5 ? b : l === 1 ? a : c; };
  const tri = (k, fem) => { const o = []; o.push(HUND[Math.floor(k / 100)]); const t = k % 100; if (t >= 10 && t < 20) o.push(TEENS[t - 10]); else { o.push(TENS[Math.floor(t / 10)]); o.push(ONES[t % 10][fem ? 1 : 0]); } return o.filter(Boolean).join(' '); };
  let rubles = Math.floor(r2(n)), kop = Math.round((r2(n) - rubles) * 100);
  const parts = [];
  const bil = Math.floor(rubles / 1e9), mil = Math.floor(rubles / 1e6) % 1000, th = Math.floor(rubles / 1e3) % 1000, rest = rubles % 1000;
  if (bil) parts.push(tri(bil, false), form(bil, 'миллиард', 'миллиарда', 'миллиардов'));
  if (mil) parts.push(tri(mil, false), form(mil, 'миллион', 'миллиона', 'миллионов'));
  if (th) parts.push(tri(th, true), form(th, 'тысяча', 'тысячи', 'тысяч'));
  if (rest || !rubles) parts.push(rest ? tri(rest, false) : 'ноль');
  parts.push(form(rubles, 'рубль', 'рубля', 'рублей'));
  const s = parts.filter(Boolean).join(' ');
  return s.charAt(0).toUpperCase() + s.slice(1) + ' ' + String(kop).padStart(2, '0') + ' ' + form(kop, 'копейка', 'копейки', 'копеек');
}

module.exports = function invoices(deps) {
  const { db, layout, esc, PLANS, PRODUCTS, requireUser, requireAdmin, isAdmin, tgNotify, pname, tname, BASE_URL, mail, PARTNERS, fmtDate } = deps;
  const PDFDocument = require('pdfkit');

  db.exec(`CREATE TABLE IF NOT EXISTS invoices (id INTEGER PRIMARY KEY AUTOINCREMENT, num INTEGER NOT NULL UNIQUE, user_id INTEGER NOT NULL, request_id INTEGER,
    buyer TEXT NOT NULL, inn TEXT NOT NULL, kpp TEXT, address TEXT, product TEXT, tariff TEXT, months INTEGER, items TEXT NOT NULL, total REAL NOT NULL, discount_note TEXT,
    purpose TEXT, status TEXT DEFAULT 'issued', created_at TEXT DEFAULT (datetime('now')), paid_at TEXT, paid_by TEXT, cancelled_at TEXT);
    CREATE INDEX IF NOT EXISTS invoices_u ON invoices(user_id);
    CREATE TABLE IF NOT EXISTS inn_cache (inn TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at TEXT DEFAULT (datetime('now')));`);
  for (const c of ['paid_source TEXT', 'bank_ref TEXT', 'paid_amount REAL']) { try { db.exec('ALTER TABLE invoices ADD COLUMN ' + c); } catch {} }
  let PAYGM = null;   // payg.js (server.js: INV.setPayg(PAYG))
  const isPaygInv = r => r && r.product === 'consultant' && r.tariff === 'payg';
  const fakeMail = e => !e || /@telegram\.alparta$/i.test(e) || /@example[.]com$/i.test(e);

  const planPrice = (p, t) => { const it = PLANS[p] && PLANS[p].items.find(x => x.id === t); return it && it.price > 0 ? it : null; };
  const fixed = ['consultant', 'data'];
  // form options: [value, label, group]
  const options = () => {
    const out = [['Тариф «По факту»', [['payg:', `Пополнение баланса (тариф «По факту»), от ${rub(PCFG.settings().minTopup)}`]]]].concat(fixed.map(p => [PLANS[p].title, PLANS[p].items.filter(it => it.price > 0).map(it => [p + ':' + it.id, `${it.name} — ${rub(it.price)} / мес`])]));
    out.push(['Другое', [['autopilot:', `Бот-автопилот для бизнеса — ${rub(AUTOPILOT_PRICE)} / мес`], ['custom:', 'Другая услуга или сумма (по согласованию)']]]);
    return out;
  };
  const promoPct = uid => { const r = db.prepare('SELECT discount_pct pct, discount_payment_id pid, promo_id FROM partner_refs WHERE client_id=?').get(uid); return r && r.pct && !r.pid ? Number(r.pct) : 0; };

  // invoice composition from the form; { error } or { items, total, product, tariff, months, note, what }
  function compose(uid, b) {
    const [p, t] = String(b.what || '').split(':');
    let months = Math.max(1, Math.min(12, Number(b.months) || 1)); if (![1, 3, 6, 12].includes(months)) months = 1;
    const items = []; let product = p, tariff = t || null, name, price, what;
    if (p === 'custom') {
      const d = String(b.custom_desc || '').trim().slice(0, 200), sum = r2(Number(String(b.custom_sum || '').replace(/\s/g, '').replace(',', '.')));
      if (!d) return { error: 'Опишите, что оплачиваете.' };
      if (!(sum >= 1 && sum <= 1000000)) return { error: 'Сумма должна быть от 1 до 1 000 000 ₽.' };
      items.push({ name: 'Оплата услуг сервиса ALPARTA: ' + d, qty: 1, unit: 'усл.', price: sum, sum });
      return { items, total: sum, product: 'other', tariff: null, months: 1, note: '', what: d };
    }
    if (p === 'payg') {
      const S = PCFG.settings(), sum = Math.round(Number(String(b.payg_sum || '').replace(/\s/g, '').replace(',', '.')));
      if (!(sum >= S.minTopup)) return { error: `Минимальная сумма пополнения баланса — ${rub(S.minTopup)}.` };
      if (sum > 1000000) return { error: 'Сумма не больше 1 000 000 ₽. Для больших сумм напишите нам.' };
      items.push({ name: 'Оплата услуг сервиса ALPARTA: Пополнение баланса (тариф «По факту»)', qty: 1, unit: 'усл.', price: sum, sum });
      return { items, total: sum, product: 'consultant', tariff: 'payg', months: 1, note: '', what: 'Пополнение баланса, тариф «По факту»' };
    }
    if (p === 'autopilot') { name = 'Бот-автопилот для бизнеса'; price = AUTOPILOT_PRICE; what = name; tariff = null; }
    else { const it = fixed.includes(p) && planPrice(p, t); if (!it) return { error: 'Выберите тариф.' }; name = `${PLANS[p].title}, тариф «${it.name}»`; price = it.price; what = `${pname(p)}, тариф «${it.name}» — ${rub(it.price)} / мес`; }
    const gross = r2(price * months);
    items.push({ name: 'Оплата услуг сервиса ALPARTA: ' + name + (months > 1 ? `, ${months} мес.` : ', 1 мес.'), qty: months, unit: 'мес.', price, sum: gross });
    // discount: yearly -20% or a partner promo code on the first payment (the larger one applies, they do not stack)
    const pp = promoPct(uid), yr = months === 12 ? YEAR_DISCOUNT : 0, pct = Math.max(pp, yr);
    let total = gross, note = '';
    if (pct) { const d = r2(gross * pct / 100); total = r2(gross - d); note = pct === yr && yr >= pp ? 'за оплату года' : 'по промокоду партнёра'; items.push({ name: `Скидка ${pct}% (${note})`, qty: 1, unit: '', price: -d, sum: -d }); note = `скидка ${pct}% ${note}`; }
    return { items, total, product, tariff, months, note, what };
  }

  // ---------- PDF ----------
  // payment QR per GOST R 56042-2014 (ST0001 + 2 = UTF-8), amount in kopecks
  const purposeOf = inv => `Оплата по счёту №${inv.label || inv.num} от ${dShort(inv.created_at)}. Без НДС`;   // inv.label is the display number of ALPARTA Data invoices (inv.brand==='kd'), same PDF/QR
  const stString = inv => ['ST00012', 'Name=' + REQ.short, 'PersonalAcc=' + REQ.rs, 'BankName=' + REQ.bank, 'BIC=' + REQ.bik, 'CorrespAcc=' + REQ.ks, 'Sum=' + Math.round(inv.total * 100), 'Purpose=' + purposeOf(inv), 'PayeeINN=' + REQ.inn].map(x => x.replace(/\|/g, '/')).join('|');
  async function pdf(inv) {
    const qr = await QRCode.toBuffer(stString(inv), { errorCorrectionLevel: 'M', margin: 1, width: 420, type: 'png' });
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 36, info: { Title: `Счёт на оплату № ${inv.label || inv.num} от ${dShort(inv.created_at)}`, Author: REQ.short } });
      const chunks = []; doc.on('data', c => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
      doc.registerFont('R', FONT_R); doc.registerFont('B', FONT_B);
      const L = 36, W = 523, ink = '#111', NAME = String(process.env.YK_ITEM_NAME || 'Пополнение баланса').trim();
      const items = inv.brand === 'kd' && inv.itemName ? [{ name: inv.itemName, qty: 1, unit: 'усл.', price: inv.total, sum: inv.total }] : [{ name: NAME, qty: 1, unit: 'усл.', price: inv.total, sum: inv.total }];   // the PDF is generic, line item details stay in the DB
      doc.fillColor(ink).lineWidth(0.7).strokeColor('#000');
      // ALPARTA header
      doc.font('B').fontSize(15).text(inv.brand === 'kd' ? 'ALPARTA Data' : 'ALPARTA', L, 30, { continued: true }).font('R').fontSize(9).fillColor('#555').text(inv.brand === 'kd' ? '   данные для магазинов автозапчастей · ' + String(process.env.DATA_SITE_HOST || '') : '   сервисы для магазинов автозапчастей · alparta.ru', { baseline: 'alphabetic' });
      doc.fillColor(ink);
      // bank block
      const y0 = 56, c1 = 270, c2 = 40;
      const cell = (x, y, w, h) => doc.rect(x, y, w, h).stroke();
      cell(L, y0, c1, 40); cell(L + c1, y0, c2, 20); cell(L + c1, y0 + 20, c2, 20); cell(L + c1 + c2, y0, W - c1 - c2, 20); cell(L + c1 + c2, y0 + 20, W - c1 - c2, 20);
      doc.font('R').fontSize(9.5).text(REQ.bank, L + 4, y0 + 4, { width: c1 - 8 }); doc.fontSize(8).fillColor('#444').text('Банк получателя', L + 4, y0 + 27); doc.fillColor(ink).fontSize(9.5);
      doc.text('БИК', L + c1 + 4, y0 + 6); doc.text('Сч. №', L + c1 + 4, y0 + 26);
      doc.text(REQ.bik, L + c1 + c2 + 4, y0 + 6); doc.text(REQ.ks, L + c1 + c2 + 4, y0 + 26);
      const y1 = y0 + 40;
      cell(L, y1, c1 / 2, 20); cell(L + c1 / 2, y1, c1 / 2, 20); cell(L, y1 + 20, c1, 34); cell(L + c1, y1, c2, 54); cell(L + c1 + c2, y1, W - c1 - c2, 54);
      doc.text('ИНН ' + REQ.inn, L + 4, y1 + 6); doc.text('КПП —', L + c1 / 2 + 4, y1 + 6);
      doc.text(REQ.short, L + 4, y1 + 24, { width: c1 - 8 }); doc.fontSize(8).fillColor('#444').text('Получатель', L + 4, y1 + 44); doc.fillColor(ink).fontSize(9.5);
      doc.text('Сч. №', L + c1 + 4, y1 + 20); doc.text(REQ.rs, L + c1 + c2 + 4, y1 + 20);
      // title
      let y = y1 + 54 + 22;
      doc.font('B').fontSize(16).text(`Счёт на оплату № ${inv.label || inv.num} от ${dLong(inv.created_at)}`, L, y, { width: W });
      y += 26; doc.moveTo(L, y).lineTo(L + W, y).lineWidth(1.6).stroke(); doc.lineWidth(0.7); y += 10;
      const party = (label, text) => { doc.font('R').fontSize(9.5).fillColor('#444').text(label, L, y, { width: 78 }); doc.fillColor(ink).font('B').text(text, L + 84, y, { width: W - 84 }); y = Math.max(y + 16, doc.y + 6); };
      party('Поставщик:', `${REQ.full}, ИНН ${REQ.inn}, ОГРНИП ${REQ.ogrnip}, ${REQ.address}, тел.: ${REQ.phone}`);
      party('Покупатель:', [inv.buyer, 'ИНН ' + inv.inn, inv.kpp ? 'КПП ' + inv.kpp : '', inv.address || ''].filter(Boolean).join(', '));
      y += 4;
      // table
      const cols = [26, 0, 46, 38, 78, 82]; cols[1] = W - cols.reduce((a, b) => a + b, 0);
      const xs = []; cols.reduce((x, w) => (xs.push(x), x + w), L);
      const heads = ['№', 'Наименование', 'Кол-во', 'Ед.', 'Цена', 'Сумма'];
      doc.rect(L, y, W, 20).fillAndStroke('#eeeeee', '#000'); doc.fillColor(ink).font('B').fontSize(9);
      heads.forEach((h, i) => doc.text(h, xs[i] + 3, y + 6, { width: cols[i] - 6, align: i === 1 || i === 0 ? 'left' : i === 3 ? 'center' : 'right' }));
      y += 20; doc.font('R').fontSize(9.5);
      items.forEach((it, n) => {
        const h = Math.max(22, doc.heightOfString(it.name, { width: cols[1] - 8 }) + 10);
        cols.forEach((w, i) => doc.rect(xs[i], y, w, h).stroke());
        doc.text(String(n + 1), xs[0] + 3, y + 6, { width: cols[0] - 6 });
        doc.text(it.name, xs[1] + 4, y + 6, { width: cols[1] - 8 });
        doc.text(it.unit ? String(it.qty) : '', xs[2] + 3, y + 6, { width: cols[2] - 6, align: 'right' });
        doc.text(it.unit || '', xs[3] + 3, y + 6, { width: cols[3] - 6, align: 'center' });
        doc.text(money(it.price), xs[4] + 3, y + 6, { width: cols[4] - 8, align: 'right' });
        doc.text(money(it.sum), xs[5] + 3, y + 6, { width: cols[5] - 8, align: 'right' });
        y += h;
      });
      y += 8;
      const tot = (label, val, bold) => { doc.font(bold ? 'B' : 'R').fontSize(10); doc.text(label, L, y, { width: W - 90, align: 'right' }); doc.text(val, L + W - 86, y, { width: 82, align: 'right' }); y += 16; };
      tot('Итого:', money(inv.total), true); tot(REQ.vat.charAt(0).toUpperCase() + REQ.vat.slice(1) + ':', '—', false); tot('Всего к оплате:', money(inv.total), true);
      y += 4; doc.font('R').fontSize(9.5).text(`Всего наименований ${items.filter(i => i.sum > 0).length}, на сумму ${money(inv.total)} руб.`, L, y, { width: W }); y = doc.y + 2;
      doc.font('B').fontSize(10.5).text(words(inv.total), L, y, { width: W }); y = doc.y + 4;
      doc.moveTo(L, y).lineTo(L + W, y).lineWidth(1.2).stroke(); doc.lineWidth(0.7); y += 10;
      doc.font('B').fontSize(10).text('Назначение платежа: ', L, y, { continued: true }).font('R').text(purposeOf(inv) + '.', { width: W }); y = doc.y + 8;
      doc.font('R').fontSize(9).fillColor('#444').text(`НДС не облагается (упрощённая система налогообложения). Оплата счёта означает согласие с условиями публичной оферты: ${inv.brand === 'kd' ? String(process.env.DATA_SITE_URL || BASE_URL) : BASE_URL}/oferta. ${isPaygInv(inv) ? 'Баланс «По факту» пополняется после поступления оплаты на расчётный счёт.' : 'Тариф включается в день поступления оплаты на расчётный счёт.'} Вопросы по счёту: ${REQ.support}.`, L, y, { width: W });
      y = doc.y + 14; doc.fillColor(ink).font('R').fontSize(9.5).text(`Индивидуальный предприниматель ${REQ.fio}`, L, y, { width: W });
      y = doc.y + 18;
      doc.image(qr, L, y, { width: 104 });
      doc.font('B').fontSize(10).fillColor(ink).text('Оплата по QR-коду', L + 118, y + 8, { width: W - 118 });
      doc.font('R').fontSize(9).fillColor('#444').text('Откройте приложение своего банка, выберите оплату по QR-коду и наведите камеру. Получатель, счёт, сумма и назначение платежа подставятся сами. QR-код составлен по ГОСТ Р 56042.', L + 118, doc.y + 3, { width: W - 118 });
      doc.end();
    });
  }

  // ---------- creation ----------
  async function create(user, b) {
    const company = String(b.company || '').trim().slice(0, 160), inn = String(b.inn || '').replace(/\D/g, ''), kpp = String(b.kpp || '').replace(/\D/g, ''), address = String(b.address || '').trim().slice(0, 240);
    if (!company || !/^(\d{10}|\d{12})$/.test(inn)) return { error: 'Укажите название компании или ИП и ИНН (10 или 12 цифр).' };
    if (kpp && kpp.length !== 9) return { error: 'КПП состоит из 9 цифр (для ИП его нет, оставьте пустым).' };
    const recent = db.prepare("SELECT count(*) n FROM invoices WHERE user_id=? AND created_at > datetime('now','-1 hour')").get(user.id).n;
    if (recent >= 10 && !isAdmin(user)) return { error: 'Слишком много счетов за час. Попробуйте позже или напишите нам.' };
    const c = compose(user.id, b); if (c.error) return c;
    db.prepare('UPDATE users SET company=?, inn=? WHERE id=?').run(company, inn, user.id);
    const tx = db.transaction(() => {
      const num = (db.prepare('SELECT coalesce(max(num),0)+1 n FROM invoices').get().n);
      const reqId = db.prepare("INSERT INTO requests (user_id, product, tariff, kind, comment, status) VALUES (?,?,?,?,?,'work')").run(user.id, 'invoice', null, 'invoice',
        `${c.what}${c.months > 1 ? ', ' + c.months + ' мес.' : ''}\nСчёт №${num} на ${rub(c.total)}: ${company}, ИНН ${inn}${c.note ? '\n' + c.note : ''}`).lastInsertRowid;
      const id = db.prepare('INSERT INTO invoices (num, user_id, request_id, buyer, inn, kpp, address, product, tariff, months, items, total, discount_note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(num, user.id, reqId, company, inn, kpp || null, address || null, c.product, c.tariff, c.months, JSON.stringify(c.items), c.total, c.note || null).lastInsertRowid;
      return { id, num, reqId };
    });
    const r = tx();
    // notify the owner in Telegram: once per invoice; test clients and a repeat of the same amount from the same client within 10 minutes stay silent
    const dupe = db.prepare("SELECT 1 FROM invoices WHERE user_id=? AND total=? AND id<>? AND created_at > datetime('now','-10 minutes')").get(user.id, c.total, r.id);
    if (!fakeMail(user.email) && !dupe) await tgNotify(`🧾 Выставлен счёт №${r.num} на ${rub(c.total)}, ожидает оплаты\nКлиент: ${user.email}, ${company}, ИНН ${inn}\n${c.what}${c.months > 1 ? ', ' + c.months + ' мес.' : ''}${c.note ? ' (' + c.note + ')' : ''}\n${BASE_URL}/admin/invoices?st=issued`).catch(() => {});
    if (!fakeMail(user.email)) mail.notify(user, 'invoiceIssued', { id: r.id, num: r.num, total: c.total, payg: c.tariff === 'payg', what: c.what, purpose: `Оплата по счёту №${r.num} от ${dShort(new Date().toISOString())}. Без НДС` }).catch(e => console.error('[invoice mail]', e.message));
    return { ok: true, ...r, total: c.total };
  }

  const ST = { issued: ['Ожидает оплаты', 'o'], paid: ['Оплачен', 'g'], cancelled: ['Отменён', 'r'] };
  const badge = s => `<span class="badge ${(ST[s] || ['', 'gray'])[1]}">${(ST[s] || [s])[0]}</span>`;
  const CSS = `<style>.iv-form{display:grid;gap:12px}.iv-two{display:grid;grid-template-columns:1fr 1fr;gap:14px}.iv-three{display:grid;grid-template-columns:1.4fr 1fr 1fr;gap:14px}
  .iv-sum{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;background:#f2f7ff;border:1px solid #cfe0fb;border-radius:12px;padding:12px 16px}.iv-sum b{font-size:20px;color:#0a1a3f}
  .iv-act{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.iv-act form{margin:0}
  @media(max-width:700px){.iv-two,.iv-three{grid-template-columns:1fr}}</style>`;

  // /lk/billing block: bank details, form, invoice list
  function billingBlock(u, q) {
    q = q || {};
    const qp = String(q.p || ''), qt = String(q.t || ''); let sel = qp && (qp === 'payg' ? 'payg:' : qp === 'autopilot' ? 'autopilot:' : planPrice(qp, qt) ? qp + ':' + qt : '');
    if (!sel && !qp) { const pa = PAYGM && PAYGM.account(u.id); if (pa && pa.active) sel = 'payg:'; }   // pay-as-you-go clients get a top-up by default
    const rows = db.prepare('SELECT * FROM invoices WHERE user_id=? ORDER BY id DESC').all(u.id);
    const legacy = db.prepare("SELECT * FROM requests WHERE user_id=? AND kind='invoice' AND id NOT IN (SELECT request_id FROM invoices WHERE request_id IS NOT NULL) ORDER BY id DESC").all(u.id);
    const optHtml = options().map(([g, list]) => `<optgroup label="${esc(g)}">${list.map(([v, t]) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(t)}</option>`).join('')}</optgroup>`).join('');
    const flash = q.inv ? (() => { const r = db.prepare('SELECT num FROM invoices WHERE id=? AND user_id=?').get(Number(q.inv), u.id); return r ? `<div class="card" style="border-color:#bfe0c9;background:#f3fbf6"><b>Счёт № ${r.num} готов.</b> <a class="btn sm" href="/lk/invoice/${Number(q.inv)}.pdf" target=_blank>Скачать PDF</a> <span class=muted>${(() => { const x = db.prepare('SELECT product, tariff FROM invoices WHERE id=?').get(Number(q.inv)); return isPaygInv(x) ? 'Оплатите его с расчётного счёта (можно по QR-коду в PDF): после поступления денег баланс «По факту» пополнится, консультант включится сам.' : 'Оплатите его с расчётного счёта, тариф включим в день поступления оплаты.'; })()}</span></div>` : ''; })() : '';
    const err = q.err ? `<div class="card"><p class=err>${esc(String(q.err).slice(0, 200))}</p></div>` : '';
    return CSS + flash + err + `
      <div class="card lk-req"><div><h3>Реквизиты получателя</h3><p class=muted style=margin:0>${esc(REQ.full)}. Не облагается НДС. Они же в каждом счёте, ниже его можно сформировать за минуту. Полные реквизиты: <a href=/requisites>alparta.ru/requisites</a>.</p></div><div class=lk-req-box><div><span>Получатель</span><b>${esc(REQ.short)}</b></div><div><span>ИНН / ОГРНИП</span><b>${REQ.inn} / ${REQ.ogrnip}</b></div><div><span>Р/с</span><b>${REQ.rs}</b></div><div><span>Банк</span><b>${esc(REQ.bank)}</b></div><div><span>БИК / к/с</span><b>${REQ.bik} / ${REQ.ks}</b></div></div></div>
      <div class=card id=inv><h3>Выставить счёт</h3><p class=muted>Укажите, кто платит и что оплачиваете. PDF-счёт с реквизитами будет готов сразу и сохранится в списке ниже.</p>
      <form method=post action=/lk/invoice/new class=iv-form><div class=iv-two><div><label>Компания или ИП</label><input name=company id=iv-company required maxlength=160 value="${esc(u.company || '')}" placeholder="ООО «Ромашка» или ИП Иванов И. И."></div><div><label>ИНН</label><input name=inn id=iv-inn required inputmode=numeric pattern="\\d{10}|\\d{12}" title="10 или 12 цифр" value="${esc(u.inn || '')}" placeholder="10 или 12 цифр" oninput="ivInn(0)"> <span class=muted id=iv-innmsg style=font-size:13px>Название, КПП и адрес подставим по ИНН, их можно поправить.</span></div></div>
      <div class=iv-two><div><label>КПП <span class=muted style=font-weight:400>(для организаций, если есть)</span></label><input name=kpp id=iv-kpp inputmode=numeric maxlength=9 pattern="\\d{9}" title="9 цифр" placeholder="9 цифр"></div><div><label>Адрес покупателя <span class=muted style=font-weight:400>(по желанию)</span></label><input name=address id=iv-addr maxlength=240 placeholder="Индекс, город, улица, дом"></div></div>
      <div class=iv-two><div><label>За что счёт</label><select name=what id=iv-what required onchange="ivUpd()"><option value="">— выберите —</option>${optHtml}</select></div><div id=iv-mwrap><label>Период оплаты</label><select name=months id=iv-months onchange="ivUpd()">${MONTHS.map(([m, t]) => `<option value=${m}>${t}</option>`).join('')}</select></div></div>
      <div class=iv-two id=iv-custom style=display:none><div><label>Что оплачиваете</label><input name=custom_desc maxlength=200 placeholder="Например, настройка витрины по согласованию"></div><div><label>Сумма, ₽</label><input name=custom_sum inputmode=decimal placeholder="Например, 29900"></div></div>
      <div class=iv-two id=iv-payg style=display:none><div><label>Сумма пополнения, ₽</label><input name=payg_sum id=iv-psum inputmode=numeric value=5000 placeholder="от ${PCFG.settings().minTopup}" oninput="ivUpd()"></div><div class=muted style="align-self:end;font-size:13.5px">Сумма зачислится на баланс «По факту» после поступления оплаты. Минимум ${esc(rub(PCFG.settings().minTopup))}.</div></div>
      <div class=iv-sum><span class=muted id=iv-hint>Итоговая сумма — после выбора тарифа.</span><b id=iv-total></b></div>
      <div class=lk-form-f><button class="btn grad">Выставить счёт</button><span class=muted>🎁 ${esc(deps.DISCOUNTS)}. Скидка за год и скидка по промокоду партнёра применяются в счёте автоматически; остальные — напишите нам.</span></div></form>
      <script>var IVP=${JSON.stringify(Object.fromEntries([...fixed.flatMap(p => PLANS[p].items.filter(it => it.price > 0).map(it => [p + ':' + it.id, it.price])), ['autopilot:', AUTOPILOT_PRICE]]))},IVD=${promoPct(u.id)};
      var ivT=null;function ivInn(force){var i=document.getElementById('iv-inn').value.replace(/\\D/g,''),m=document.getElementById('iv-innmsg');if(i.length!==10&&i.length!==12)return;clearTimeout(ivT);ivT=setTimeout(function(){m.textContent='Ищем в ЕГРЮЛ…';fetch('/lk/inn/'+i,{credentials:'same-origin'}).then(function(r){return r.json()}).then(function(d){if(!d.ok){m.textContent=d.error||'Не нашли, заполните вручную.';return}[['iv-company',d.name],['iv-kpp',d.kpp],['iv-addr',d.address]].forEach(function(a){var e=document.getElementById(a[0]);if(a[1]&&!e.dataset.touched)e.value=a[1]});m.textContent='Нашли: '+d.name+'. Проверьте данные, при необходимости поправьте.'}).catch(function(){m.textContent='Поиск сейчас недоступен, заполните вручную.'})},force?0:400)}
      ['iv-company','iv-kpp','iv-addr'].forEach(function(x){document.getElementById(x).addEventListener('input',function(e){if(e.isTrusted)this.dataset.touched=1})});
      function ivUpd(){var w=document.getElementById('iv-what').value,m=+document.getElementById('iv-months').value||1,c=w==='custom:',pg=w==='payg:';document.getElementById('iv-custom').style.display=c?'grid':'none';document.getElementById('iv-payg').style.display=pg?'grid':'none';document.getElementById('iv-mwrap').style.visibility=c||pg?'hidden':'visible';var p=IVP[w],t=document.getElementById('iv-total'),h=document.getElementById('iv-hint');if(pg){var a=Math.round(+String(document.getElementById('iv-psum').value).replace(/\\s/g,'').replace(',','.')||0);t.textContent=a>=${PCFG.settings().minTopup}?a.toLocaleString('ru-RU')+' ₽':'';h.textContent=a>=${PCFG.settings().minTopup}?'Без скидки, без НДС':'Укажите сумму от ${PCFG.settings().minTopup} ₽';return}if(!p){t.textContent='';h.textContent=c?'Сумму укажите вручную.':'Итоговая сумма — после выбора тарифа.';return}var g=p*m,d=Math.max(IVD,m===12?${YEAR_DISCOUNT}:0),s=Math.round(g*(100-d))/100;t.textContent=s.toLocaleString('ru-RU')+' ₽';h.textContent=d?'С учётом скидки '+d+'%':'Без скидки'}
      ivUpd()</script></div>
      <div class=card><h3>Счета</h3>${rows.length ? `<div class=tw><table><tr><th>№</th><th>Дата</th><th>За что</th><th>Сумма</th><th>Статус</th><th></th></tr>${rows.map(r => { const it = JSON.parse(r.items)[0]; return `<tr><td>${r.num}</td><td>${dShort(r.created_at)}</td><td>${esc(it.name.replace('Оплата услуг сервиса ALPARTA: ', ''))}</td><td style=white-space:nowrap>${esc(rub(r.total))}</td><td>${badge(r.status)}${r.paid_at ? `<br><span class=muted style=font-size:12.5px>${dShort(r.paid_at)}</span>` : ''}</td><td><div class=iv-act><a class="btn ghost sm" href="/lk/invoice/${r.id}.pdf" target=_blank>PDF</a>${r.status === 'issued' ? `<form method=post action="/lk/invoice/${r.id}/cancel" onsubmit="return confirm('Отменить счёт № ${r.num}?')"><button class="btn ghost sm">Отменить</button></form>` : ''}</div></td></tr>`; }).join('')}</table></div>` : '<p class=muted style=margin:0>Счетов пока нет.</p>'}</div>
      ${legacy.length ? `<div class=card><h3>Прежние запросы счёта</h3><div class=tw><table><tr><th>№</th><th>Дата</th><th>Что</th><th>Статус</th><th>Ответ</th></tr>${legacy.map(r => `<tr><td>${r.id}</td><td>${fmtDate(r.created_at)}</td><td style=white-space:pre-line>${esc(r.comment || '')}</td><td>${r.status === 'done' ? 'Оплачен' : r.status === 'rejected' ? 'Отменён' : 'Ждём оплату'}</td><td>${esc(r.admin_note || '')}</td></tr>`).join('')}</table></div></div>` : ''}`;
  }

  async function sendPdf(req, res) {
    const inv = db.prepare('SELECT * FROM invoices WHERE id=?').get(Number(req.params.id));
    if (!inv || (inv.user_id !== req.user.id && !isAdmin(req.user))) return res.status(404).send('Не найдено');
    try { const buf = await pdf(inv); res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="alparta-invoice-${inv.num}.pdf"`, 'Cache-Control': 'private, no-store' }); res.send(buf); }
    catch (e) { console.error('[invoice pdf]', e); res.status(500).send('Не удалось собрать PDF, попробуйте позже.'); }
  }

  // Single "invoice paid" entry point: the admin button and automatic bank reconciliation. Idempotent: a repeated call credits nothing.
  // opts: { source: 'admin'|'bank'|..., by: who marked it (default source), bankRef: bank statement reference, amount: amount from the bank (rejected if it differs from the invoice) }
  // Returns { ok, already?, mismatch?, error?, row, credited?, extra, rec }. A "cancelled" invoice can also be closed by payment (the money arrived).
  async function markInvoicePaid(invoiceId, opts) {
    opts = opts || {};
    const source = String(opts.source || 'admin').slice(0, 40), by = String(opts.by || source).slice(0, 120), bankRef = opts.bankRef ? String(opts.bankRef).slice(0, 200) : null;
    const row0 = db.prepare('SELECT * FROM invoices WHERE id=?').get(Number(invoiceId));
    if (!row0) return { ok: false, error: 'Счёт не найден.' };
    if (row0.status === 'paid') return { ok: false, already: true, error: 'Счёт уже оплачен.', row: row0 };
    if (opts.amount != null && Math.abs(Number(opts.amount) - row0.total) > 0.009) return { ok: false, mismatch: true, error: `Сумма ${rub(opts.amount)} не совпадает со счётом ${rub(row0.total)}.`, row: row0 };
    const payg = isPaygInv(row0);
    if (payg && !PAYGM) return { ok: false, error: 'Модуль «По факту» не подключён.' };
    let credited = null;
    try {
      db.transaction(() => {   // status and payg_ledger entry are atomic; ref inv:<id> is unique
        const u = db.prepare("UPDATE invoices SET status='paid', paid_at=datetime('now'), paid_by=?, paid_source=?, bank_ref=?, paid_amount=? WHERE id=? AND status IN ('issued','cancelled')")
          .run(by, source, bankRef, opts.amount != null ? Number(opts.amount) : row0.total, row0.id);
        if (u.changes !== 1) throw Object.assign(new Error('already'), { already: true });
        if (payg) { credited = PAYGM.postInvoiceTopup(row0); if (credited.dup) throw Object.assign(new Error('already'), { already: true }); }
      })();
    } catch (e) {
      if (e.already) return { ok: false, already: true, error: 'Счёт уже оплачен.', row: db.prepare('SELECT * FROM invoices WHERE id=?').get(row0.id) };
      throw e;
    }
    const row = db.prepare('SELECT * FROM invoices WHERE id=?').get(row0.id);
    let rec = null, extra = '';
    if (row.request_id) {
      db.prepare("UPDATE requests SET status='done', paid_at=coalesce(paid_at, datetime('now')), updated_at=datetime('now'), admin_note=? WHERE id=?").run(`Оплата по счёту № ${row.num} получена, спасибо.`, row.request_id);
      const k = payg || row.product === 'other' ? { kind: 'service', days: 0 } : PARTNERS.kindFor(row.product, row.tariff);
      try { rec = PARTNERS.recordPayment({ user_id: row.user_id, request_id: row.request_id, amount: row.total, product: row.product, tariff: row.tariff || '', kind: k.kind, days: k.kind === 'period' ? k.days * (row.months || 1) : k.days, start_at: payg ? new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10) : undefined, note: 'Счёт № ' + row.num + (bankRef ? ' (' + source + ')' : '') }, by); } catch (e) { console.error('[invoice partner]', e.message); }
    }
    if (payg) { try { PAYGM.afterInvoiceTopup(row); } catch (e) { console.error('[invoice payg after]', e.message); } extra = `Баланс «По факту» пополнен на ${rub(row.total)}. `; }
    else {
      if (row.product === 'data' && LIM[row.tariff]) { db.prepare('UPDATE users SET pos_limit=?, pos_used=0, limit_warned=0 WHERE id=?').run(LIM[row.tariff], row.user_id); extra = 'Лимит ALPARTA Data включён по тарифу. '; }
      else if (row.product === 'consultant' || row.product === 'autopilot') extra = 'Тариф подключите вручную, как раньше (кабинет клиента / виджет). ';
      const cu = db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id);
      try { await mail.notify(cu, 'requestUpdate', { id: row.request_id, product: 'Счёт', status: 'done', kind: 'invoice', note: `Оплата по счёту № ${row.num} получена, спасибо.`, link: '/lk/billing' }); } catch {}
    }
    return { ok: true, row, credited: !!credited, extra, rec };
  }

  // ---------- lookup by tax ID (official tax registry, no keys; through a configured domestic egress proxy) ----------
  const cap = x => String(x || '').toLowerCase().replace(/(^|[\s\-.«"(])([а-яёa-z])/g, (m, a, b) => a + b.toUpperCase());
  const innOk = inn => { const d = inn.split('').map(Number), k = (a) => a.reduce((s, w, i) => s + w * d[i], 0) % 11 % 10;
    if (inn.length === 10) return k([2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[9];
    if (inn.length === 12) return k([7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[10] && k([3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[11]; return false; };
  const curl = (args, input) => new Promise((resolve, reject) => { const p = execFile('curl', ['-sS', '-m', '25', ...args], { maxBuffer: 4e6, timeout: 30000 }, (e, out) => e ? reject(e) : resolve(out)); if (input) p.stdin.end(input); });
  const PROXIES = String(process.env.INN_LOOKUP_PROXIES || '').split(',').map(x => x.trim()).filter(Boolean).map(x => ['-x', x]);   // comma-separated proxy URLs (domestic egress); empty = direct
  if (!PROXIES.length) PROXIES.push([]);
  async function viaRu(fn) { let last; for (const px of PROXIES) { try { return await fn(px); } catch (e) { last = e; } } throw last || new Error('нет выхода'); }
  async function egrul(inn) {
    return viaRu(async px => {
      const t = JSON.parse(await curl([...px, '-X', 'POST', 'https://egrul.nalog.ru/', '--data-urlencode', 'query=' + inn, '-d', 'vyp3CaptchaToken=&page=&region=&PreventChromeAutocomplete=']));
      if (!t.t) throw new Error('нет токена');
      for (let i = 0; i < 4; i++) { const r = JSON.parse(await curl([...px, 'https://egrul.nalog.ru/search-result/' + t.t])); if (r.rows) return r.rows.find(x => x.i === inn) || null; await new Promise(r => setTimeout(r, 800)); }
      throw new Error('нет результата');
    });
  }
  async function itsoftAddr(inn) {   // legal entity address from an open registry mirror (not available for sole proprietors)
    try {
      const j = JSON.parse(await curl(['-L', 'https://egrul.itsoft.ru/' + inn + '.json'])), a = j['СвЮЛ']['СвАдресЮЛ']['АдресРФ'], at = a['@attributes'] || {}, nm = k => a[k] && a[k]['@attributes'] || null;
      const parts = [at['Индекс'], nm('Регион') && cap(nm('Регион')['НаимРегион']), nm('Район') && (cap(nm('Район')['НаимРайон'])), nm('Город') && ((nm('Город')['ТипГород'] || 'г.').toLowerCase() + ' ' + cap(nm('Город')['НаимГород'])).replace(/\.\s/, '. '),
        nm('НаселПункт') && (String(nm('НаселПункт')['ТипНаселПункт'] || '').toLowerCase() + ' ' + cap(nm('НаселПункт')['НаимНаселПункт'])), nm('Улица') && (String(nm('Улица')['ТипУлица'] || '').toLowerCase() + ' ' + cap(nm('Улица')['НаимУлица'])),
        at['Дом'] && String(at['Дом']).toLowerCase(), at['Корпус'] && 'корп. ' + at['Корпус'], at['Кварт'] && 'кв. ' + at['Кварт']].filter(Boolean);
      return parts.join(', ').replace(/(^|, )Г\.(?=\S)/, '$1г. ').replace(/\bд\.(?=\d)/g, 'д. ').slice(0, 240);
    } catch { return ''; }
  }
  const lookups = new Map();   // user_id -> [request times], brute-force protection
  async function lookupInn(inn) {
    inn = String(inn || '').replace(/\D/g, '');
    if (!/^(\d{10}|\d{12})$/.test(inn) || !innOk(inn)) return { ok: false, error: 'ИНН не прошёл проверку, проверьте цифры.' };
    const c = db.prepare("SELECT data FROM inn_cache WHERE inn=? AND fetched_at > datetime('now','-30 days')").get(inn);
    if (c) return { ok: true, cached: true, ...JSON.parse(c.data) };
    let row; try { row = await egrul(inn); } catch (e) { console.error('[inn]', e.message); return { ok: false, error: 'Реестр сейчас недоступен, заполните вручную.' }; }
    if (!row) return { ok: false, error: 'По этому ИНН ничего не найдено, заполните вручную.' };
    const ip = row.k === 'fl', d = { inn, name: ip ? 'ИП ' + cap(row.n) : (row.c || row.n), full: row.n, kpp: ip ? '' : (row.p || ''), address: ip ? '' : await itsoftAddr(inn), kind: ip ? 'ip' : 'ul' };
    db.prepare("INSERT OR REPLACE INTO inn_cache (inn, data, fetched_at) VALUES (?,?,datetime('now'))").run(inn, JSON.stringify(d));
    return { ok: true, ...d };
  }

  // email to the client when an invoice is issued
  if (mail && mail.T) {
    const Cc = { ink: '#0f1b33', muted: '#6b7488', blue: '#0a5bd8' }, Pp = x => `<p style="margin:0 0 12px;font:15px/1.6 Arial,Helvetica,sans-serif;color:${Cc.ink}">${x}</p>`;
    const Bt = (h, t) => `<p style="margin:18px 0"><a href="${h}" style="display:inline-block;background:${Cc.blue};color:#fff;text-decoration:none;padding:12px 24px;border-radius:10px;font:700 15px Arial,Helvetica,sans-serif">${t}</a></p>`;
    mail.T.invoiceIssued = (d, lang, t) => ({ cat: 'billing', subject: t(`Счёт № ${d.num} на ${rub(d.total)} — ALPARTA`, `Invoice #${d.num} for ${rub(d.total)} — ALPARTA`), pre: t('Счёт готов, PDF по ссылке в письме', 'Your invoice is ready'),
      title: t(`Счёт № ${d.num} готов`, `Invoice #${d.num} is ready`),
      body: Pp(t(`Выставили счёт № ${d.num} на <b>${esc(rub(d.total))}</b>${d.payg ? ' (пополнение баланса «По факту»)' : ''}. PDF с реквизитами и QR-кодом для оплаты в приложении банка — по кнопке.`, `Invoice #${d.num} for <b>${esc(rub(d.total))}</b> is ready.`))
        + Pp(esc(d.purpose || '')) + Bt(BASE_URL + '/lk/invoice/' + d.id + '.pdf', t('Открыть счёт (PDF)', 'Open invoice (PDF)'))
        + Pp(d.payg ? t('После поступления оплаты на наш расчётный счёт баланс пополнится, консультант включится сам. Письмо об оплате придёт отдельно.', 'The balance will be topped up after payment arrives.') : t('Тариф включим в день поступления оплаты.', 'We will activate the plan on the day payment arrives.'))
        + Pp(`<span style="color:${Cc.muted};font-size:13px">${t('Все счета — в кабинете: Оплата и счета.', 'All invoices are in your account.')}</span>`) });
    if (mail.SAMPLE) mail.SAMPLE.invoiceIssued = { id: 1, num: 3, total: 5000, payg: true, purpose: 'Оплата по счёту №3 от 09.12.2026. Без НДС' };
  }

  function routes(app) {
    app.post('/lk/invoice/new', requireUser, async (req, res) => {
      const r = await create(req.user, req.body || {});
      if (r.error) return res.redirect('/lk/billing?err=' + encodeURIComponent(r.error) + '#inv');
      res.redirect('/lk/billing?inv=' + r.id + '#inv');
    });
    app.get('/lk/invoice/:id.pdf', requireUser, sendPdf);
    app.get('/lk/inn/:inn', requireUser, async (req, res) => {
      const h = (lookups.get(req.user.id) || []).filter(t => Date.now() - t < 3600e3); h.push(Date.now()); lookups.set(req.user.id, h);
      if (h.length > 40) return res.json({ ok: false, error: 'Слишком много запросов, попробуйте позже или заполните вручную.' });
      try { res.json(await lookupInn(req.params.inn)); } catch (e) { console.error('[inn]', e.message); res.json({ ok: false, error: 'Поиск сейчас недоступен, заполните вручную.' }); }
    });
    app.post('/lk/invoice/:id/cancel', requireUser, (req, res) => {
      const inv = db.prepare('SELECT * FROM invoices WHERE id=? AND user_id=?').get(Number(req.params.id), req.user.id);
      if (inv && inv.status === 'issued') { db.prepare("UPDATE invoices SET status='cancelled', cancelled_at=datetime('now') WHERE id=?").run(inv.id); if (inv.request_id) db.prepare("UPDATE requests SET status='rejected', updated_at=datetime('now') WHERE id=? AND status='work'").run(inv.request_id); }
      res.redirect('/lk/billing');
    });

    // admin: all invoices
    app.get('/admin/invoices', requireAdmin, (req, res) => {
      const st = ['issued', 'paid', 'cancelled'].includes(req.query.st) ? req.query.st : '';
      const pg = req.query.k === 'payg', list = db.prepare(`SELECT i.*, u.email, u.phone, u.telegram FROM invoices i JOIN users u ON u.id=i.user_id WHERE 1=1 ${st ? 'AND i.status=?' : ''} ${pg ? "AND i.product='consultant' AND i.tariff='payg'" : ''} ORDER BY i.id DESC LIMIT 300`).all(...(st ? [st] : []));
      const sum = db.prepare("SELECT status, count(*) n, coalesce(sum(total),0) s FROM invoices GROUP BY status").all(), by = Object.fromEntries(sum.map(x => [x.status, x]));
      const tab = (k, t) => `<a class="btn sm ${st === k && !pg ? '' : 'ghost'}" href="/admin/invoices${k ? '?st=' + k : ''}">${t}</a>`;
      res.send(layout('Счета', CSS + `${req.query.msg ? `<div class=card style="border-color:#bfe0c9;background:#f3fbf6">${esc(String(req.query.msg).slice(0, 300))}</div>` : ''}<div class=card><h2 style=margin:0>Счета на оплату</h2>
        <p class=muted>Ожидают оплаты: <b>${(by.issued || { n: 0 }).n}</b> на ${rub((by.issued || { s: 0 }).s)} · оплачено: <b>${(by.paid || { n: 0 }).n}</b> на ${rub((by.paid || { s: 0 }).s)}. Когда деньги пришли на р/с — нажмите «Оплачен» (или это сделает автосверка банка): заявка закроется, оплата запишется (партнёрские начисления), лимит ALPARTA Data включится по тарифу; счёт на пополнение «По факту» сразу зачислится на баланс клиента, повторное нажатие ничего не зачислит.</p>
        <div class=iv-act>${tab('', 'Все')}${tab('issued', 'Ожидают оплаты')}${tab('paid', 'Оплачены')}${tab('cancelled', 'Отменены')}<a class="btn sm ${pg ? '' : 'ghost'}" href="/admin/invoices?k=payg${st ? '&st=' + st : ''}">Пополнения «По факту»</a></div></div>
        <div class=card>${list.length ? `<div class=tw><table><tr><th>№</th><th>Дата</th><th>Клиент</th><th>За что</th><th>Сумма</th><th>Статус</th><th></th></tr>${list.map(r => { const it = JSON.parse(r.items)[0]; return `<tr><td><b>${r.num}</b></td><td>${dShort(r.created_at)}</td><td><a href=/admin/u/${r.user_id}>${esc(r.email)}</a><br>${esc(r.buyer)}, ИНН ${esc(r.inn)}${r.kpp ? ', КПП ' + esc(r.kpp) : ''}</td><td>${esc(it.name.replace('Оплата услуг сервиса ALPARTA: ', ''))}${r.bank_ref ? `<br><span class=muted style=font-size:12.5px>банк: ${esc(r.bank_ref)}</span>` : ''}${r.discount_note ? `<br><span class=muted style=font-size:12.5px>${esc(r.discount_note)}</span>` : ''}${r.request_id ? `<br><a href=/admin/r/${r.request_id} style=font-size:12.5px>заявка №${r.request_id}</a>` : ''}</td><td style=white-space:nowrap><b>${esc(rub(r.total))}</b></td><td>${badge(r.status)}${r.paid_at ? `<br><span class=muted style=font-size:12.5px>${dShort(r.paid_at)}${r.paid_by ? ', ' + esc(r.paid_by) : ''}</span>` : ''}</td>
          <td><div class=iv-act><a class="btn ghost sm" href="/lk/invoice/${r.id}.pdf" target=_blank>PDF</a>${r.status === 'issued' ? `<form method=post action="/admin/invoices/${r.id}/paid" onsubmit="return confirm('Деньги по счёту № ${r.num} (${esc(rub(r.total))}) поступили на расчётный счёт?')"><button class="btn grad sm">Оплачен</button></form><form method=post action="/admin/invoices/${r.id}/cancel" onsubmit="return confirm('Отменить счёт № ${r.num}?')"><button class="btn ghost sm">Отменить</button></form>` : ''}</div></td></tr>`; }).join('')}</table></div>` : '<p class=muted style=margin:0>Счетов пока нет.</p>'}</div>`, req.user, '/admin/invoices'));
    });
    app.post('/admin/invoices/:id/paid', requireAdmin, async (req, res) => {
      const r = await markInvoicePaid(Number(req.params.id), { source: 'admin', by: req.user.email });
      if (!r.ok) return res.redirect('/admin/invoices?msg=' + encodeURIComponent(r.error));
      res.redirect('/admin/invoices?msg=' + encodeURIComponent(`Счёт № ${r.row.num} отмечен оплаченным. ${r.extra}${r.rec && r.rec.commission ? 'Партнёру начислено ' + rub(r.rec.commission) + '.' : ''}`));
    });
    app.post('/admin/invoices/:id/cancel', requireAdmin, (req, res) => {
      const inv = db.prepare('SELECT * FROM invoices WHERE id=?').get(Number(req.params.id));
      if (inv && inv.status === 'issued') { db.prepare("UPDATE invoices SET status='cancelled', cancelled_at=datetime('now') WHERE id=?").run(inv.id); if (inv.request_id) db.prepare("UPDATE requests SET status='rejected', updated_at=datetime('now') WHERE id=? AND status='work'").run(inv.request_id); }
      res.redirect('/admin/invoices');
    });
  }

  return { routes, billingBlock, pdf, dShort, create, words, markInvoicePaid, lookupInn, stString, setPayg: p => { PAYGM = p; } };
};
module.exports.words = words;
