'use strict';
const ExcelJS = require('exceljs');
const { r2, ruDate } = require('./util');
const HEAD = { font: { bold: true, color: { argb: 'FFFFFFFF' } }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0A5BD8' } } };
function sheet(wb, name, cols, rows, money) {
  const ws = wb.addWorksheet(name.slice(0, 30)); ws.columns = cols.map(c => ({ header: c.h, key: c.k, width: c.w || 16 }));
  ws.getRow(1).eachCell(c => Object.assign(c, HEAD)); ws.views = [{ state: 'frozen', ySplit: 1 }];
  rows.forEach(r => ws.addRow(r)); (money || []).forEach(k => { ws.getColumn(k).numFmt = '#,##0.00'; });
  return ws;
}
async function buf(wb) { return Buffer.from(await wb.xlsx.writeBuffer()); }

async function opsXlsx(ops) {
  const wb = new ExcelJS.Workbook();
  sheet(wb, 'Операции', [{ h: 'Дата', k: 'd', w: 12 }, { h: 'Тип', k: 't', w: 10 }, { h: 'Сумма', k: 's' }, { h: 'Счёт', k: 'a', w: 22 }, { h: 'Категория', k: 'c', w: 24 }, { h: 'Контрагент', k: 'p', w: 28 }, { h: 'Комментарий', k: 'm', w: 44 }],
    ops.map(o => ({ d: ruDate(o.date), t: o.type === 'income' ? 'Приход' : 'Расход', s: o.type === 'income' ? o.amount : -o.amount, a: o.account_name, c: o.category, p: o.cp_name, m: o.comment })), ['s']);
  return buf(wb);
}
async function reportXlsx(r, st) {
  const wb = new ExcelJS.Workbook();
  const ws = sheet(wb, 'Итоги', [{ h: 'Показатель', k: 'n', w: 44 }, { h: 'Сумма, ₽', k: 'v', w: 18 }], [
    { n: `Период: ${ruDate(r.from)} — ${ruDate(r.to)}`, v: '' }, { n: 'Доходы (поступило денег)', v: r.income }, { n: 'Расходы (выплачено)', v: r.expense }, { n: 'Прибыль (доходы − расходы)', v: r.profit },
    { n: 'Выручка по актам: работы', v: r.revenue.works }, { n: 'Выручка по актам: запчасти', v: r.revenue.parts }, { n: 'Выручка по актам: всего', v: r.revenue.total },
    { n: 'Нам должны (клиенты)', v: r.owe_us }, { n: 'Мы должны (поставщики)', v: r.we_owe }, { n: 'Остаток денег на счетах', v: r.balance.total }], ['v']);
  ws.getRow(4).font = { bold: true };
  sheet(wb, 'Доходы по категориям', [{ h: 'Категория', k: 'n', w: 36 }, { h: 'Сумма', k: 'v' }], r.incomeByCategory.map(x => ({ n: x.name, v: x.sum })), ['v']);
  sheet(wb, 'Расходы по категориям', [{ h: 'Категория', k: 'n', w: 36 }, { h: 'Сумма', k: 'v' }], r.expenseByCategory.map(x => ({ n: x.name, v: x.sum })), ['v']);
  sheet(wb, 'По дням', [{ h: 'Дата', k: 'd', w: 12 }, { h: 'Приход', k: 'i' }, { h: 'Расход', k: 'e' }], r.days.map(d => ({ d: ruDate(d.date), i: d.income, e: d.expense })), ['i', 'e']);
  sheet(wb, 'Нам должны', [{ h: 'Клиент', k: 'n', w: 36 }, { h: 'Начислено', k: 'c' }, { h: 'Оплачено', k: 'p' }, { h: 'Долг', k: 'b' }], r.debtors.map(x => ({ n: x.name, c: x.charged, p: x.paid, b: x.balance })), ['c', 'p', 'b']);
  sheet(wb, 'Мы должны', [{ h: 'Поставщик', k: 'n', w: 36 }, { h: 'Поставлено', k: 'c' }, { h: 'Оплачено', k: 'p' }, { h: 'Долг', k: 'b' }], r.creditors.map(x => ({ n: x.name, c: x.charged, p: x.paid, b: x.balance })), ['c', 'p', 'b']);
  return buf(wb);
}
async function reconXlsx(rc, st) {
  const wb = new ExcelJS.Workbook(); const sup = rc.side === 'supplier';
  const ws = sheet(wb, 'Акт сверки', [{ h: 'Дата', k: 'd', w: 12 }, { h: 'Документ', k: 'l', w: 56 }, { h: sup ? 'Поставлено' : 'Начислено', k: 'a' }, { h: 'Оплачено', k: 'b' }, { h: 'Сальдо', k: 'c' }],
    [{ l: 'Сальдо на начало периода', c: rc.opening }, ...rc.rows.map(r => ({ d: ruDate(r.date), l: r.label, a: r.debit || null, b: r.credit || null, c: r.balance })), { l: 'Обороты за период', a: rc.turnDebit, b: rc.turnCredit }, { l: 'Сальдо на конец периода', c: rc.closing }], ['a', 'b', 'c']);
  ws.addRow([]); ws.addRow([`Контрагент: ${rc.cp.name}`]); ws.addRow([`Организация: ${[st.form, st.name].filter(Boolean).join(' ')}, ИНН ${st.inn || ''}`]);
  return buf(wb);
}
async function settlementsXlsx(s) {
  const wb = new ExcelJS.Workbook();
  sheet(wb, 'Поставщики', [{ h: 'Поставщик', k: 'n', w: 36 }, { h: 'Поставлено', k: 'c' }, { h: 'Оплачено', k: 'p' }, { h: 'Мы должны', k: 'b' }], s.suppliers.map(x => ({ n: x.name, c: x.charged, p: x.paid, b: x.balance })), ['c', 'p', 'b']);
  sheet(wb, 'Клиенты', [{ h: 'Клиент', k: 'n', w: 36 }, { h: 'Начислено по актам', k: 'c', w: 20 }, { h: 'Оплачено', k: 'p' }, { h: 'Должен нам', k: 'b' }], s.clients.map(x => ({ n: x.name, c: x.charged, p: x.paid, b: x.balance })), ['c', 'p', 'b']);
  return buf(wb);
}

// ---------- double entry: exports for the accountant
const num = n => (n ? n : null);
const bold = ws => { ws.eachRow((row) => { if (row.getCell(1).value && /^(ИТОГО|Итого|Сальдо)/.test(String(row.getCell(1).value))) row.font = { bold: true }; }); };
function addEntries(wb, list) {
  sheet(wb, 'Проводки', [{ h: 'Дата', k: 'd', w: 12 }, { h: 'Документ-основание', k: 'doc', w: 44 }, { h: 'Дт', k: 'dt', w: 9 }, { h: 'Кт', k: 'kt', w: 9 }, { h: 'Сумма', k: 's' }, { h: 'Контрагент', k: 'cp', w: 28 }, { h: 'Комментарий', k: 'c', w: 50 }, { h: 'Вид', k: 'k', w: 12 }],
    list.map(e => ({ d: e.date < '1901' ? 'вход. ост.' : ruDate(e.date), doc: e.doc_label, dt: e.dt, kt: e.kt, s: e.amount, cp: e.cp_name, c: e.comment, k: e.storno_of ? 'сторно' : ({ manual: 'ручная', opening: 'остаток', auto: 'авто' }[e.kind] || e.kind) })), ['s']);
}
function addOsv(wb, r) {
  const ws = sheet(wb, 'ОСВ', [{ h: 'Счёт', k: 'c', w: 10 }, { h: 'Наименование', k: 'n', w: 44 }, { h: 'Сальдо Дт (начало)', k: 'od', w: 18 }, { h: 'Сальдо Кт (начало)', k: 'ok', w: 18 }, { h: 'Оборот Дт', k: 'td', w: 16 }, { h: 'Оборот Кт', k: 'tk', w: 16 }, { h: 'Сальдо Дт (конец)', k: 'cd', w: 18 }, { h: 'Сальдо Кт (конец)', k: 'ck', w: 18 }],
    [...r.rows.map(x => ({ c: x.code, n: (x.depth ? '  '.repeat(x.depth) : '') + x.name, od: num(x.open_dt), ok: num(x.open_kt), td: num(x.turn_dt), tk: num(x.turn_kt), cd: num(x.close_dt), ck: num(x.close_kt) })), { c: 'ИТОГО', n: 'по всем счетам (Дт = Кт: ' + (r.ok ? 'да' : 'НЕТ') + ')', od: r.total.open_dt, ok: r.total.open_kt, td: r.total.turn_dt, tk: r.total.turn_kt, cd: r.total.close_dt, ck: r.total.close_kt }], ['od', 'ok', 'td', 'tk', 'cd', 'ck']);
  ws.addRow([]); ws.addRow([`Период: ${ruDate(r.from)} — ${ruDate(r.to)}`]); bold(ws); return ws;
}
function addBalance(wb, b) {
  const ws = sheet(wb, 'Баланс', [{ h: 'Актив', k: 'an', w: 44 }, { h: 'Сумма, ₽', k: 'as', w: 16 }, { h: 'Пассив', k: 'pn', w: 54 }, { h: 'Сумма, ₽', k: 'ps', w: 16 }],
    (() => { const n = Math.max(b.assets.length, b.passives.length), out = []; for (let i = 0; i < n; i++) { const a = b.assets[i], p = b.passives[i]; out.push({ an: a ? (a.code + ' ' + a.name) : '', as: a ? a.sum : null, pn: p ? ((p.code ? p.code + ' ' : '') + p.name) : '', ps: p ? p.sum : null }); } out.push({ an: 'ИТОГО АКТИВ', as: b.total_assets, pn: 'ИТОГО ПАССИВ', ps: b.total_passives }); return out; })(), ['as', 'ps']);
  ws.addRow([]); ws.addRow([`Баланс на ${ruDate(b.date)}. Упрощённый, из проводок (без закрытия периода).`]); bold(ws); return ws;
}
function addPnl(wb, p) {
  const rows = []; const sec = (title, g) => { rows.push({ n: title, v: g.total, b: 1 }); g.rows.forEach(x => rows.push({ n: '   ' + x.code + ' ' + x.name, v: x.sum })); };
  sec('Выручка', p.revenue); sec('Себестоимость продаж', p.cost); rows.push({ n: 'Валовая прибыль', v: p.gross, b: 1 }); sec('Расходы (44, 26)', p.opex); rows.push({ n: 'Прибыль от продаж', v: p.operating, b: 1 });
  sec('Прочие доходы', p.other_income); sec('Прочие расходы', p.other_expense); rows.push({ n: 'ЧИСТАЯ ПРИБЫЛЬ (до налога на прибыль/УСН)', v: p.profit, b: 1 });
  const ws = sheet(wb, 'ОПУ', [{ h: 'Статья', k: 'n', w: 58 }, { h: 'Сумма, ₽', k: 'v', w: 18 }], rows, ['v']);
  ws.eachRow((row, i) => { if (i > 1 && rows[i - 2] && rows[i - 2].b) row.font = { bold: true }; });
  ws.addRow([]); ws.addRow([`Период: ${ruDate(p.from)} — ${ruDate(p.to)}`]); return ws;
}
function addSettle(wb, r) {
  const ws = sheet(wb, 'Расчёты ' + r.account, [{ h: r.account === '60' ? 'Поставщик' : 'Покупатель', k: 'n', w: 38 }, { h: 'Сальдо Дт (начало)', k: 'od', w: 18 }, { h: 'Сальдо Кт (начало)', k: 'ok', w: 18 }, { h: 'Оборот Дт', k: 'td' }, { h: 'Оборот Кт', k: 'tk' }, { h: 'Сальдо Дт (конец)', k: 'cd', w: 18 }, { h: 'Сальдо Кт (конец)', k: 'ck', w: 18 }],
    [...r.rows.map(x => ({ n: x.name, od: num(x.open_dt), ok: num(x.open_kt), td: num(x.turn_dt), tk: num(x.turn_kt), cd: num(x.close_dt), ck: num(x.close_kt) })), { n: 'ИТОГО', od: r.total.open_dt, ok: r.total.open_kt, td: r.total.turn_dt, tk: r.total.turn_kt, cd: r.total.close_dt, ck: r.total.close_kt }], ['od', 'ok', 'td', 'tk', 'cd', 'ck']);
  ws.addRow([]); ws.addRow([`Счёт ${r.account} «${r.name}». Период: ${ruDate(r.from)} — ${ruDate(r.to)}`]); bold(ws); return ws;
}
const wbOf = () => new ExcelJS.Workbook();
async function entriesXlsx(list) { const wb = wbOf(); addEntries(wb, list); return buf(wb); }
async function osvXlsx(r) { const wb = wbOf(); addOsv(wb, r); return buf(wb); }
async function balanceXlsx(b) { const wb = wbOf(); addBalance(wb, b); return buf(wb); }
async function pnlXlsx(p) { const wb = wbOf(); addPnl(wb, p); return buf(wb); }
async function settleLedgerXlsx(r) { const wb = wbOf(); addSettle(wb, r); return buf(wb); }
async function cardXlsx(c) {
  const wb = wbOf(); const sd = v => ({ dt: v > 0 ? v : null, kt: v < 0 ? -v : null });
  const ws = sheet(wb, 'Карточка ' + c.code, [{ h: 'Дата', k: 'd', w: 12 }, { h: 'Документ', k: 'doc', w: 44 }, { h: 'Корр. счёт', k: 'corr', w: 30 }, { h: 'Дебет', k: 'dt' }, { h: 'Кредит', k: 'kt' }, { h: 'Сальдо', k: 'b' }, { h: 'Д/К', k: 'dk', w: 6 }, { h: 'Контрагент', k: 'cp', w: 26 }],
    [{ doc: 'Сальдо на начало', b: Math.abs(c.opening), dk: c.opening > 0 ? 'Д' : c.opening < 0 ? 'К' : '' }, ...c.rows.map(x => ({ d: ruDate(x.date), doc: x.doc_label, corr: x.corr + ' ' + x.corr_name, dt: num(x.debit), kt: num(x.credit), b: Math.abs(x.balance), dk: x.balance > 0 ? 'Д' : x.balance < 0 ? 'К' : '', cp: x.cp_name })), { doc: 'Обороты за период', dt: c.turn_dt, kt: c.turn_kt }, { doc: 'Сальдо на конец', b: Math.abs(c.closing), dk: c.closing > 0 ? 'Д' : c.closing < 0 ? 'К' : '' }], ['dt', 'kt', 'b']);
  ws.addRow([]); ws.addRow([`Счёт ${c.code} «${c.name}». Период: ${ruDate(c.from)} — ${ruDate(c.to)}`]); bold(ws); return buf(wb);
}
async function analysisXlsx(a) {
  const wb = wbOf();
  sheet(wb, 'Анализ ' + a.code, [{ h: 'Сторона', k: 's', w: 20 }, { h: 'Корр. счёт', k: 'c', w: 12 }, { h: 'Наименование', k: 'n', w: 44 }, { h: 'Сумма', k: 'v' }],
    [...a.debit.map(x => ({ s: 'Дт ' + a.code, c: x.corr, n: x.name, v: x.sum })), { s: 'Оборот Дт', v: a.turn_dt }, ...a.credit.map(x => ({ s: 'Кт ' + a.code, c: x.corr, n: x.name, v: x.sum })), { s: 'Оборот Кт', v: a.turn_kt }], ['v']);
  return buf(wb);
}
async function packXlsx(d) {
  const wb = wbOf(); addOsv(wb, d.osv); addEntries(wb, d.entries); addBalance(wb, d.balance); addPnl(wb, d.pnl); addSettle(wb, d.s60); addSettle(wb, d.s62);
  const ST = { bal: 'баланс', inc: 'доходы', exp: 'расходы' };
  sheet(wb, 'План счетов', [{ h: 'Код', k: 'c', w: 10 }, { h: 'Название', k: 'n', w: 54 }, { h: 'Раздел', k: 's', w: 12 }, { h: 'Группа', k: 'g', w: 8 }], d.coa.map(a => ({ c: a.code, n: a.name, s: ST[a.section] || a.section, g: a.grp ? 'да' : '' })), []);
  return buf(wb);
}
module.exports = { opsXlsx, reportXlsx, reconXlsx, settlementsXlsx, entriesXlsx, osvXlsx, balanceXlsx, pnlXlsx, settleLedgerXlsx, cardXlsx, analysisXlsx, packXlsx };
