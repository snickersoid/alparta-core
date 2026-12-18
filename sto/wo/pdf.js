'use strict';
// PDF of the work order, completion act and payroll sheet (pdfkit + DejaVu for Cyrillic). Styling is in ../core/pdfui.js.
// The client signature is embedded as an image. Shop color and logo come in settings s (brand_color, logo_data).
const ui = require('../core/pdfui');
const r2 = x => Math.round((Number(x) || 0) * 100) / 100;
const fmt = n => r2(n).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ruDate = s => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}.${m[2]}.${m[1]}` : ''; };

function party(s) { const p = [[s.form, s.name].filter(Boolean).join(' ') || 'Исполнитель (заполните реквизиты в настройках бухгалтерии)']; if (s.inn) p.push('ИНН ' + s.inn + (s.kpp ? ', КПП ' + s.kpp : '')); if (s.address) p.push(s.address); if (s.phone) p.push('тел. ' + s.phone); return p.join(', '); }
// o - getOrder(); s - acc settings (company details) + brand_color/logo_data; sig - { intake, approval, issue } (png), kind: 'order' | 'act'
function orderPdf(o, s, sig, kind) {
  s = s || {}; const isAct = kind === 'act', { doc, done } = ui.mk((isAct ? 'Акт ' : 'Заказ-наряд ') + o.number, s);
  ui.header(doc, { label: isAct ? 'Акт выполненных работ' : 'Заказ-наряд', number: o.number, date: 'от ' + ruDate(isAct ? (o.issuedDate || o.openedAt) : o.openedAt) });
  ui.title(doc, isAct ? `Акт выполненных работ к заказ-наряду № ${o.number}` : `Заказ-наряд № ${o.number}`, `от ${ruDate(isAct ? (o.issuedDate || o.openedAt) : o.openedAt)} · статус: ${o.statusRu}${o.actNumber ? ' · акт ' + o.actNumber : ''}`);
  const items = [{ l: 'Исполнитель', v: party(s), half: true, bold: false }, { l: 'Заказчик', v: [o.clientName, o.clientPhone && 'тел. ' + o.clientPhone].filter(Boolean).join(', '), half: true },
    { l: 'Автомобиль', v: [o.carTitle, o.plate && 'гос. номер ' + o.plate, o.vin && 'VIN ' + o.vin, o.mileage && 'пробег ' + o.mileage + ' км'].filter(Boolean).join(', ') }];
  if (!isAct && o.complaint) items.push({ l: 'Причина обращения', v: o.complaint });
  if (!isAct && o.diagnosis) items.push({ l: 'Результат диагностики', v: o.diagnosis });
  ui.card(doc, items);
  const k = 1 - (o.discountPct || 0) / 100, W_ = o.works.filter(w => w.approval === 'approved'), P_ = o.parts.filter(p => p.approval === 'approved' && p.source !== 'client');
  ui.section(doc, 'Работы');
  ui.table(doc, [{ h: '№', w: 3, align: 'center' }, { h: 'Наименование работы', w: 38 }, { h: 'Н/ч', w: 6, align: 'right' }, { h: 'Исполнитель', w: 16 }, { h: 'Сумма, ₽', w: 11, align: 'right' }],
    W_.map((w, i) => [i + 1, w.name, w.hours, o.mechanicNames[w.mechanicId] || o.mechanicName || '', fmt(w.price)]).concat([{ cells: ['', 'Итого работы', r2(W_.reduce((a, w) => a + w.hours, 0)), '', fmt(W_.reduce((a, w) => a + w.price, 0))], bold: true }]));
  if (P_.length || (!isAct && o.parts.length)) {
    ui.section(doc, 'Запчасти и материалы');
    ui.table(doc, [{ h: '№', w: 3, align: 'center' }, { h: 'Наименование', w: 34 }, { h: 'Артикул', w: 12 }, { h: 'Кол.', w: 6, align: 'right' }, { h: 'Цена', w: 9, align: 'right' }, { h: 'Сумма, ₽', w: 11, align: 'right' }],
      P_.map((p, i) => [i + 1, [p.brand, p.name].filter(Boolean).join(' '), p.article, p.qty, fmt(p.price), fmt(p.qty * p.price)]).concat([{ cells: ['', 'Итого запчасти', '', '', '', fmt(P_.reduce((a, p) => a + p.qty * p.price, 0))], bold: true }]));
    const own = o.parts.filter(p => p.source === 'client' && p.approval === 'approved'); if (own.length) ui.note(doc, 'Детали заказчика (давальческие, в сумму не входят): ' + own.map(p => p.name + ' × ' + p.qty).join('; '));
  }
  const L = [];
  if (o.discountPct) L.push({ l: `Скидка на работы ${o.discountPct}%`, v: '−' + fmt(W_.reduce((a, w) => a + w.price, 0) - W_.reduce((a, w) => a + r2(w.price * k), 0)), muted: true });
  L.push({ l: 'ВСЕГО К ОПЛАТЕ, ₽', v: fmt(o.total), big: true }); L.push({ l: 'Оплачено, ₽', v: fmt(o.paid) }); if (o.due > 0.009) L.push({ l: 'Остаток, ₽', v: fmt(o.due), bold: true });
  ui.totals(doc, L);
  ui.note(doc, isAct ? 'Работы выполнены в полном объёме и в срок. Заказчик претензий по объёму, качеству и срокам не имеет. Гарантия на работы — по условиям исполнителя.' : 'Заказчик согласен с перечнем и стоимостью работ, предварительно согласованных в настоящем заказ-наряде. Дополнительные работы выполняются только после согласования с заказчиком.', { gap: 10 });
  const exec = { title: 'Исполнитель:', who: [s.name, o.mechanicName].filter(Boolean).join(' / ') };
  if (!isAct) { const ss = [{ title: 'Заказчик (приёмка авто):', who: o.clientName, sig: sig && sig.intake }, exec]; if (sig && sig.approval) ss.push({ title: 'Согласование доп. работ:', who: o.clientName, sig: sig.approval }); ui.signs(doc, ss); }
  else ui.signs(doc, [{ title: 'Заказчик (авто получил, претензий нет):', who: o.clientName, sig: sig && sig.issue }, exec]);
  ui.finish(doc); return done;
}
// payroll sheet
function statementPdf(st, s) {
  s = s || {}; const { doc, done } = ui.mk('Ведомость ' + st.number, s);
  ui.header(doc, { label: 'Ведомость ЗП', number: st.number, date: ruDate(st.from) + ' — ' + ruDate(st.to) });
  ui.title(doc, `Ведомость заработной платы механиков № ${st.number}`, `Период: ${ruDate(st.from)} — ${ruDate(st.to)} · ${st.statusRu}`);
  ui.card(doc, [{ l: 'Организация', v: party(s) }]);
  ui.table(doc, [{ h: 'Механик', w: 14 }, { h: 'Схема', w: 14 }, { h: 'Нар.', w: 5, align: 'right' }, { h: 'Н/ч', w: 6, align: 'right' }, { h: 'Работы, ₽', w: 10, align: 'right' }, { h: 'Начислено', w: 10, align: 'right' }, { h: 'Премия', w: 8, align: 'right' }, { h: 'Штраф', w: 7, align: 'right' }, { h: 'К выплате', w: 10, align: 'right' }, { h: 'Выплачено', w: 11, align: 'right' }],
    st.lines.map(l => [l.name, l.schemeRu, l.ordersN, l.hours, fmt(l.worksBase), fmt(l.byPercent + l.byHours + l.byParts + l.salary), fmt(l.bonus), fmt(l.fine), fmt(l.total), fmt(l.paid)])
      .concat([{ cells: ['ИТОГО', '', '', '', '', '', '', '', fmt(st.total), fmt(st.paid)], bold: true }]), { px: 3, size: 7.6 });
  ui.section(doc, 'Получение выплат');
  ui.signs(doc, st.lines.map(l => ({ title: l.name, who: fmt(l.due > 0 ? l.due : l.total) + ' ₽', note: 'подпись о получении' })));
  ui.finish(doc); return done;
}
module.exports = { orderPdf, statementPdf };
