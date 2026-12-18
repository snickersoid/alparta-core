// PDF: work completion act, payment invoice, reconciliation act. pdfkit + DejaVu (Cyrillic). Layout lives in ../core/pdfui.js
'use strict';
const ui = require('../core/pdfui');
const { fmt, ruDate, rubWords } = require('./util');

function party(s) {
  const nm = [s.form, s.name].filter(Boolean).join(' ') || 'Исполнитель (заполните реквизиты в настройках)';
  const p = [nm]; if (s.inn) p.push('ИНН ' + s.inn + (s.kpp ? ', КПП ' + s.kpp : '')); if (s.ogrn) p.push('ОГРН(ИП) ' + s.ogrn); if (s.address) p.push(s.address); if (s.phone) p.push('тел. ' + s.phone);
  return p.join(', ');
}
function clientLine(a) { const p = [a.client_name]; if (a.client_inn) p.push('ИНН ' + a.client_inn); if (a.client_address) p.push(a.client_address); if (a.client_phone) p.push('тел. ' + a.client_phone); return p.join(', '); }
const COLS = [{ h: '№', w: 22, align: 'center' }, { h: 'Наименование', w: 250 }, { h: 'Кол-во', w: 44, align: 'right' }, { h: 'Ед.', w: 32 }, { h: 'Цена, ₽', w: 62, align: 'right' }, { h: 'Сумма, ₽', w: 68, align: 'right' }];
const vatLine = a => a.vat_rate > 0 ? { l: `В том числе НДС ${a.vat_rate}%`, v: fmt(a.total * a.vat_rate / (100 + a.vat_rate)) + ' ₽', muted: true } : { l: 'Без НДС', v: '', muted: true };

async function actPdf(a, st) {
  st = st || {}; const isInv = a.kind === 'invoice'; const { doc, done } = ui.mk((isInv ? 'Счёт ' : 'Акт ') + a.number, st);
  if (isInv) return invoicePdf(a, st, doc, done);
  ui.header(doc, { label: 'Акт выполненных работ', number: a.number, date: 'от ' + ruDate(a.date) });
  ui.title(doc, `Акт выполненных работ № ${a.number}`, `от ${ruDate(a.date)}`);
  const items = [{ l: 'Исполнитель', v: party(st), half: true }, { l: 'Заказчик', v: clientLine(a), half: true }];
  if (a.car || a.plate || a.vin) items.push({ l: 'Автомобиль', v: [a.car, a.plate && 'гос. номер ' + a.plate, a.vin && 'VIN ' + a.vin, a.mileage && 'пробег ' + a.mileage + ' км'].filter(Boolean).join(', ') });
  ui.card(doc, items);
  ui.note(doc, 'Исполнитель выполнил, а Заказчик принял следующие работы и материалы:', { size: 9, gap: 6 });
  let n = 0;
  if (a.works.length) { ui.section(doc, 'Работы'); ui.table(doc, COLS, [...a.works.map(w => [++n, w.name, w.qty, w.unit, fmt(w.price), fmt(w.sum)]), { cells: ['', 'Итого по работам', '', '', '', fmt(a.total_works)], bold: true }]); }
  if (a.parts.length) { ui.section(doc, 'Запчасти и материалы'); n = 0; ui.table(doc, COLS, [...a.parts.map(w => [++n, [w.brand, w.article].filter(Boolean).join(' ') ? `${w.name} (${[w.brand, w.article].filter(Boolean).join(' ')})` : w.name, w.qty, w.unit, fmt(w.price), fmt(w.sum)]), { cells: ['', 'Итого по запчастям', '', '', '', fmt(a.total_parts)], bold: true }]); }
  ui.totals(doc, [{ l: 'Всего к оплате, ₽', v: fmt(a.total), big: true }, vatLine(a)]);
  ui.note(doc, `Всего оказано услуг и поставлено материалов на сумму: ${rubWords(a.total)}.`, { size: 9, gap: 4 });
  ui.note(doc, 'Работы выполнены полностью и в срок. Заказчик претензий по объёму, качеству и срокам выполнения работ не имеет.', { size: 9, gap: 4 });
  if (a.comment) ui.note(doc, 'Примечание: ' + a.comment, { size: 9 });
  ui.signs(doc, [{ title: 'ИСПОЛНИТЕЛЬ' + (st.sign_name || st.director ? ': ' + (st.sign_name || st.director) : '') }, { title: 'ЗАКАЗЧИК: ' + a.client_name }]);
  ui.finish(doc); return done;
}
async function invoicePdf(a, st, doc, done) {
  ui.header(doc, { label: 'Счёт на оплату', number: a.number, date: 'от ' + ruDate(a.date) });
  ui.title(doc, `Счёт на оплату № ${a.number}`, `от ${ruDate(a.date)}`);
  // recipient bank details
  const x0 = doc.page.margins.left, W = doc.page.width - x0 - doc.page.margins.right; let y = doc.y;
  const bw = [W * 0.58, W * 0.14, W * 0.28], bh = 20;
  const cell = (x, yy, w, h, t, o) => { o = o || {}; doc.rect(x, yy, w, h).fill(o.fill || '#ffffff'); doc.rect(x, yy, w, h).lineWidth(0.5).strokeColor(ui.HAIR).stroke(); doc.font(o.bold ? 'b' : 'r').fontSize(8.5).fillColor(o.mut ? ui.MUT : ui.INK).text(t || '', x + 5, yy + 5, { width: w - 10 }); };
  const lab = { fill: ui.CARD, mut: true };
  cell(x0, y, bw[0], bh * 2, `${st.bank || 'Банк получателя не указан'}\nБанк получателя`, { bold: false });
  cell(x0 + bw[0], y, bw[1], bh, 'БИК', lab); cell(x0 + bw[0] + bw[1], y, bw[2], bh, st.bik || '');
  cell(x0 + bw[0], y + bh, bw[1], bh, 'Сч. №', lab); cell(x0 + bw[0] + bw[1], y + bh, bw[2], bh, st.corr || '');
  y += bh * 2; cell(x0, y, bw[0] * 0.5, bh, 'ИНН ' + (st.inn || '')); cell(x0 + bw[0] * 0.5, y, bw[0] * 0.5, bh, 'КПП ' + (st.kpp || '')); cell(x0 + bw[0], y, bw[1], bh * 2, 'Сч. №', lab); cell(x0 + bw[0] + bw[1], y, bw[2], bh * 2, st.account || '');
  cell(x0, y + bh, bw[0], bh, [st.form, st.name].filter(Boolean).join(' ') + '  (получатель)', { bold: true });
  doc.y = y + bh * 2 + 14; doc.x = x0;
  const items = [{ l: 'Поставщик', v: party(st), half: true }, { l: 'Покупатель', v: clientLine(a), half: true }];
  if (a.car || a.plate) items.push({ l: 'Автомобиль', v: [a.car, a.plate].filter(Boolean).join(', ') });
  ui.card(doc, items);
  const rows = []; let n = 0;
  for (const w of a.works) rows.push([++n, w.name, w.qty, w.unit, fmt(w.price), fmt(w.sum)]);
  for (const w of a.parts) rows.push([++n, w.name + ([w.brand, w.article].filter(Boolean).length ? ` (${[w.brand, w.article].filter(Boolean).join(' ')})` : ''), w.qty, w.unit, fmt(w.price), fmt(w.sum)]);
  ui.table(doc, COLS, rows);
  ui.totals(doc, [{ l: 'Итого к оплате, ₽', v: fmt(a.total), big: true }, vatLine(a)]);
  ui.note(doc, `Всего наименований ${rows.length}, на сумму ${fmt(a.total)} ₽.`, { size: 9, gap: 2 });
  doc.font('b').fontSize(9).fillColor(ui.INK).text(rubWords(a.total), x0, doc.y, { width: W }); doc.font('r'); doc.y += 8;
  ui.note(doc, 'Оплата по счёту означает согласие с условиями. Счёт действителен 5 банковских дней.', { size: 8.5 });
  ui.signs(doc, [{ title: 'Руководитель / ИП' + (st.sign_name || st.director ? ': ' + (st.sign_name || st.director) : '') }, { title: 'Главный бухгалтер', note: 'подпись (при наличии)' }]);
  ui.finish(doc); return done;
}
async function reconPdf(rc, st) {
  st = st || {}; const { doc, done } = ui.mk('Акт сверки', st); const sup = rc.side === 'supplier';
  const per = `за период ${rc.from ? ruDate(rc.from) : 'с начала учёта'} — ${ruDate(rc.to)}`;
  ui.header(doc, { label: 'Акт сверки', number: ruDate(rc.to), date: per });
  ui.title(doc, 'Акт сверки взаимных расчётов', per);
  ui.card(doc, [{ l: 'Между', v: `${party(st)} и ${rc.cp.name}${rc.cp.inn ? ' (ИНН ' + rc.cp.inn + ')' : ''}.` }]);
  ui.section(doc, sup ? 'Поставка товара (начисления) / оплата поставщику' : 'Выполненные работы (начисления) / оплата клиента');
  const rows = [{ cells: ['', 'Сальдо на начало периода', '', '', fmt(rc.opening)], bold: true }, ...rc.rows.map(r => [ruDate(r.date), r.label, r.debit ? fmt(r.debit) : '', r.credit ? fmt(r.credit) : '', fmt(r.balance)]), { cells: ['', 'Обороты за период', fmt(rc.turnDebit), fmt(rc.turnCredit), ''], bold: true }, { cells: ['', 'Сальдо на конец периода', '', '', fmt(rc.closing)], bold: true }];
  ui.table(doc, [{ h: 'Дата', w: 62 }, { h: 'Документ', w: 220 }, { h: sup ? 'Поставлено, ₽' : 'Начислено, ₽', w: 80, align: 'right' }, { h: 'Оплачено, ₽', w: 70, align: 'right' }, { h: 'Сальдо, ₽', w: 70, align: 'right' }], rows);
  const c = rc.closing; const txt = c === 0 ? 'Задолженности нет.' : sup ? (c > 0 ? `Задолженность ${st.name || 'Заказчика'} перед ${rc.cp.name}: ${fmt(c)} ₽` : `Переплата поставщику ${rc.cp.name}: ${fmt(-c)} ₽`) : (c > 0 ? `Задолженность ${rc.cp.name} перед ${st.name || 'Исполнителем'}: ${fmt(c)} ₽` : `Переплата (аванс) клиента ${rc.cp.name}: ${fmt(-c)} ₽`);
  doc.font('b').fontSize(10).fillColor(ui.INK).text('На ' + ruDate(rc.to) + ': ' + txt, 40, doc.y, { width: doc.page.width - 80 }); doc.font('r').fontSize(9).fillColor(ui.MUT).text(c ? rubWords(Math.abs(c)) : '').fillColor(ui.INK); doc.y += 6;
  ui.signs(doc, [{ title: 'От ' + ([st.form, st.name].filter(Boolean).join(' ') || 'СТО') }, { title: 'От ' + rc.cp.name }]);
  ui.finish(doc); return done;
}
module.exports = { actPdf, reconPdf };
