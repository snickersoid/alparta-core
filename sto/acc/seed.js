// Demo data "СТО Демо" - fictional, marked demo=1 ("Delete demo data" button)
'use strict';
const d = n => { const x = new Date(); x.setDate(x.getDate() - n); return x.toISOString().slice(0, 10); };

function run(s, t) {
  s.ensureDefaults(t); s.clearDemo(t);
  const st = s.getSettings(t);
  if (!st.name) s.saveSettings(t, { name: 'СТО Демо', form: 'ИП', inn: '920000000000', ogrn: '300920000000000', address: '299000, ул. Примерная, 1 (вымышленный адрес)', phone: '+7 978 000-00-00', director: 'Директор (демо)', bank: 'Демо-банк (вымышленный)', bik: '044500000', corr: '30101810000000000000', account: '40802810000000000000', vat: 0 });
  const accs = s.accounts(t); const cash = accs.find(a => a.kind === 'cash'), bank = accs.find(a => a.kind === 'bank'), card = accs.find(a => a.kind === 'card');
  s.setOpening(t, cash.id, 150000); s.setOpening(t, bank.id, 180000); s.setOpening(t, card.id, 12000);
  const D = { demo: 1 };
  // suppliers: goods receipts (debt)
  const sup = [
    { supplier: 'Автозапчасти-Юг (демо)', number: 'АЗ-1184', date: d(52), paidPart: 1, items: [['OC 90', 'MAHLE', 'Фильтр масляный', 10, 310], ['LX 1006', 'KNECHT', 'Фильтр воздушный', 6, 520], ['GDB1330', 'TRW', 'Колодки тормозные передние', 4, 2650]] },
    { supplier: 'Моторс Крым (демо)', number: 'МК-0521', date: d(38), paidPart: 0.5, items: [['5W40 4L', 'Castrol', 'Масло моторное 5W-40, 4 л', 8, 2480], ['K015578XS', 'Gates', 'Ремень ГРМ', 3, 3200]] },
    { supplier: 'Автозапчасти-Юг (демо)', number: 'АЗ-1302', date: d(21), paidPart: 0, items: [['AMD.SS1', 'AMD', 'Стойка стабилизатора', 6, 540], ['W 712/95', 'MANN', 'Фильтр масляный', 8, 380], ['BKR6E', 'NGK', 'Свеча зажигания', 16, 290]] },
    { supplier: 'Шины и диски ЮГ (демо)', number: 'ШД-77', date: d(9), paidPart: 0, items: [['205/55R16', 'Nokian', 'Шина зимняя 205/55 R16', 4, 5900]] }
  ];
  const supIds = [];
  for (const x of sup) {
    const items = x.items.map(([article, brand, name, qty, price]) => ({ article, brand, name, qty, price }));
    const total = items.reduce((a, i) => a + i.qty * i.price, 0);
    const sp = s.createSupply(t, { supplier: x.supplier, number: x.number, date: x.date, items, demo: 1 });
    s._run("UPDATE sto_acc_stock SET demo=1 WHERE tenant_id=? AND demo=0 AND article IN (" + items.map(() => '?').join(',') + ")", t, ...items.map(i => i.article));
    supIds.push(sp.id);
    if (x.paidPart) s.addOperation(t, { type: 'expense', amount: Math.round(total * x.paidPart), date: x.date, account: x.paidPart === 1 ? 'bank' : 'bank', category: 'Закупка запчастей', cp_id: sp.cp_id, comment: 'Оплата по накладной ' + x.number, doc_type: 'supply', doc_id: sp.id, source: 'demo', demo: 1 });
  }
  // clients and acts
  const acts = [
    { c: 'Иванов Пётр (демо)', phone: '+7 978 111-22-33', car: 'Toyota Camry 2015', plate: 'А001АА00', date: d(27), w: [['Замена масла и фильтра', 1, 1200], ['Диагностика ходовой', 1, 1500]], p: [['OC 90', 'MAHLE', 'Фильтр масляный', 1, 480], ['5W40 4L', 'Castrol', 'Масло моторное 5W-40, 4 л', 1, 3400]], paid: 1 },
    { c: 'Сидорова Анна (демо)', phone: '+7 978 222-33-44', car: 'Kia Rio 2018', plate: 'А002АА00', date: d(24), w: [['Замена передних колодок', 1, 1800]], p: [['GDB1330', 'TRW', 'Колодки тормозные передние', 1, 3600]], paid: 1 },
    { c: 'ООО «Автотранс» (демо)', phone: '+7 978 333-44-55', inn: '9200000001', car: 'Ford Transit 2016', plate: 'А003АА00', date: d(21), w: [['Замена ремня ГРМ', 1, 6500], ['Замена помпы', 1, 2500]], p: [['K015578XS', 'Gates', 'Ремень ГРМ', 1, 4300]], paid: 0.5 },
    { c: 'Петров Сергей (демо)', phone: '+7 978 444-55-66', car: 'Skoda Octavia 2012', plate: 'А004АА00', date: d(17), w: [['Замена стоек стабилизатора', 2, 900], ['Развал-схождение', 1, 2200]], p: [['AMD.SS1', 'AMD', 'Стойка стабилизатора', 2, 850]], paid: 1 },
    { c: 'ИП Демонстров (демо)', phone: '+7 978 555-66-77', inn: '920000000002', car: 'Renault Duster 2019', plate: 'А005АА00', date: d(12), w: [['Техобслуживание ТО-2', 1, 4500]], p: [['W 712/95', 'MANN', 'Фильтр масляный', 1, 560], ['LX 1006', 'KNECHT', 'Фильтр воздушный', 1, 780], ['BKR6E', 'NGK', 'Свеча зажигания', 4, 420]], paid: 0 },
    { c: 'Иванов Пётр (демо)', phone: '+7 978 111-22-33', car: 'Toyota Camry 2015', plate: 'А001АА00', date: d(8), w: [['Замена воздушного фильтра', 1, 400], ['Компьютерная диагностика', 1, 1000]], p: [['LX 1006', 'KNECHT', 'Фильтр воздушный', 1, 780]], paid: 1 },
    { c: 'Белова Ирина (демо)', phone: '+7 978 666-77-88', car: 'Hyundai Solaris 2017', plate: 'А006АА00', date: d(4), w: [['Шиномонтаж 4 колеса', 4, 700], ['Балансировка', 4, 300]], p: [['205/55R16', 'Nokian', 'Шина зимняя 205/55 R16', 4, 7800]], paid: 0.4 },
    { c: 'ООО «Автотранс» (демо)', phone: '+7 978 333-44-55', inn: '9200000001', car: 'Ford Transit 2016', plate: 'А003АА00', date: d(1), w: [['Замена тормозных колодок и дисков', 1, 5200]], p: [['GDB1330', 'TRW', 'Колодки тормозные передние', 1, 3600]], paid: 0 }
  ];
  for (const x of acts) {
    const a = s.createAct(t, { client: { name: x.c, phone: x.phone, inn: x.inn }, car: x.car, plate: x.plate, date: x.date, works: x.w.map(([name, qty, price]) => ({ name, qty, price })), parts: x.p.map(([article, brand, name, qty, price]) => ({ article, brand, name, qty, price })), demo: 1 });
    if (x.paid) s.addOperation(t, { type: 'income', amount: Math.round(a.total * x.paid), date: x.date, account: x.paid === 1 && a.total > 15000 ? 'bank' : (a.total > 10000 ? 'card' : 'cash'), category: 'Оплата работ', cp_id: a.cp_id, comment: 'Оплата по акту ' + a.number, doc_type: 'act', doc_id: a.id, source: 'demo', demo: 1 });
  }
  // payment invoice (demo) for the latest act
  const last = s._q("SELECT id FROM sto_acc_acts WHERE tenant_id=? AND demo=1 AND kind='act' ORDER BY id DESC LIMIT 1", t)[0]; if (last) { const inv = s.invoiceFromAct(t, last.id); s._run('UPDATE sto_acc_acts SET demo=1 WHERE id=?', inv.id); }
  // other operations
  const ops = [
    [d(55), 'expense', 25000, 'bank', 'Аренда', 'Арендодатель Помещение (демо)', 'Аренда бокса, ноябрь'], [d(25), 'expense', 25000, 'bank', 'Аренда', 'Арендодатель Помещение (демо)', 'Аренда бокса, декабрь'],
    [d(50), 'expense', 20000, 'cash', 'Зарплата', 'Мастер Алексей (демо)', 'Аванс'], [d(35), 'expense', 20000, 'cash', 'Зарплата', 'Мастер Алексей (демо)', 'Зарплата'], [d(20), 'expense', 20000, 'cash', 'Зарплата', 'Мастер Алексей (демо)', 'Аванс'],
    [d(30), 'expense', 6200, 'card', 'Инструмент и расходники', 'Инструмент-Маркет (демо)', 'Ключи, расходка'], [d(14), 'expense', 3400, 'card', 'Коммунальные и связь', '', 'Электричество, интернет'],
    [d(44), 'income', 5000, 'cash', 'Продажа запчастей', 'Розница (демо)', 'Продажа щёток стеклоочистителя'], [d(15), 'income', 8000, 'cash', 'Аванс клиента', 'Белова Ирина (демо)', 'Аванс на шины'],
    [d(8), 'expense', 9800, 'bank', 'Налоги и взносы', 'Налоговая (демо)', 'Страховые взносы'], [d(40), 'income', 30000, 'bank', 'Взнос владельца', '', 'Взнос владельца на закупку'], [d(3), 'expense', 2500, 'cash', 'Реклама', 'Листовки (демо)', 'Печать листовок']
  ];
  for (const [date, type, amount, account, category, cp, comment] of ops) s.addOperation(t, { type, amount, date, account, category, counterparty: cp || undefined, comment, source: 'demo', demo: 1 });
  s._run('UPDATE sto_acc_counterparties SET demo=1 WHERE tenant_id=? AND name LIKE ?', t, '%(демо)%');
  return { ok: true };
}
module.exports = { run };
