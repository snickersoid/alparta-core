'use strict';
// Demo "Demo auto shop": payment schemes, 26 work orders (fictional clients and cars), payments, payroll sheet. All rows have demo=1. Idempotent (keyed by a setting).
const zlib = require('zlib');
const crcT = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = b => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function png(seed) {   // simple "signature" squiggle 220x70, transparent background
  const W = 220, H = 70, px = Buffer.alloc(W * H * 4); let s = seed * 7919 + 13; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const dot = (x, y) => { for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const X = Math.round(x) + dx, Y = Math.round(y) + dy; if (X >= 0 && X < W && Y >= 0 && Y < H) { const i = (Y * W + X) * 4; px[i] = 20; px[i + 1] = 30; px[i + 2] = 90; px[i + 3] = 255; } } };
  let x = 15, y = 40; for (let i = 0; i < 9; i++) { const nx = x + 14 + rnd() * 12, ny = 15 + rnd() * 45; for (let k = 0; k <= 20; k++) dot(x + (nx - x) * k / 20, y + (ny - y) * k / 20); x = nx; y = ny; }
  for (let k = 0; k <= 60; k++) dot(20 + k * 3, 55 - Math.sin(k / 6) * 3);
  const raw = Buffer.alloc((W * 4 + 1) * H); for (let r = 0; r < H; r++) { raw[r * (W * 4 + 1)] = 0; px.copy(raw, r * (W * 4 + 1) + 1, r * W * 4, (r + 1) * W * 4); }
  const ch = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
  return 'data:image/png;base64,' + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ch('IHDR', ihdr), ch('IDAT', zlib.deflateSync(raw)), ch('IEND', Buffer.alloc(0))]).toString('base64');
}
const D = (daysAgo) => { const d = new Date(Date.now() - daysAgo * 864e5); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

// [make, model, year, plate, client, phone, complaint, [works: substring], [parts: name, part number, brand, qty, price, purchase], status, days ago, payment (share)/method]
const SC = [
  ['Lada', 'Granta', 2019, 'А023АА00', 'Иван Петренко', '+7 978 100-01-01', 'Плановое ТО, замена масла', ['моторного масла', 'воздушного фильтра', 'салонного'], [['Масло 5W-40 4 л', 'OIL-5W40-4', 'Лукойл', 1, 2400, 1700], ['Фильтр масляный', 'OF-101', 'Sakura', 1, 450, 300], ['Фильтр воздушный', 'AF-202', 'Sakura', 1, 650, 430], ['Фильтр салонный', 'CF-303', 'Sakura', 1, 600, 380]], 'issued', 33, [1, 'cash']],
  ['Kia', 'Rio', 2017, 'А024АА00', 'Марина Соколова', '+7 978 100-01-02', 'Скрип при торможении', ['передних тормозных колодок', 'передних тормозных дисков'], [['Колодки передние', 'BP-4410', 'TRW', 1, 2800, 2000], ['Диски тормозные передние', 'BD-5520', 'Brembo', 2, 3100, 2400]], 'issued', 31, [1, 'card']],
  ['Volkswagen', 'Polo', 2015, 'А011АА00', 'Сергей Ковалёв', '+7 978 100-01-03', 'Стук в передней подвеске', ['Диагностика ходовой', 'шаровой', 'стойки стабилизатора'], [['Шаровая опора', 'BJ-77', 'Lemforder', 1, 2200, 1500], ['Стойка стабилизатора', 'SL-12', 'Lemforder', 2, 750, 520]], 'issued', 29, [1, 'cash']],
  ['Toyota', 'Camry', 2014, 'А025АА00', 'Олег Назаренко', '+7 978 100-01-04', 'Замена ремня ГРМ и помпы', ['ремня ГРМ', 'помпы'], [['Комплект ГРМ', 'TB-9001', 'Gates', 1, 9200, 7000], ['Помпа', 'WP-5', 'Aisin', 1, 4300, 3200], ['Антифриз 5 л', 'AF-5', 'Sintec', 1, 1100, 750]], 'issued', 27, [1, 'bank']],
  ['Hyundai', 'Solaris', 2018, 'А026АА00', 'Наталья Белова', '+7 978 100-01-05', 'Не заводится по утрам', ['Компьютерная диагностика', 'аккумулятор', 'стартер'], [['Аккумулятор 60Ач', 'AKB-60', 'Varta', 1, 6800, 5300]], 'issued', 26, [1, 'card']],
  ['Renault', 'Duster', 2016, 'А027АА00', 'Артём Гончар', '+7 978 100-01-06', 'Замена сцепления', ['сцепления (комплект)', 'выжимного'], [['Сцепление комплект', 'CL-770', 'Valeo', 1, 11800, 9100]], 'issued', 24, [1, 'bank']],
  ['BMW', '320i', 2013, 'А028АА00', 'Дмитрий Романов', '+7 978 100-01-07', 'Горит чек, троит двигатель', ['Углублённая диагностика', 'катушки зажигания', 'свечей зажигания'], [['Катушка зажигания', 'IC-320', 'Bosch', 4, 3600, 2900], ['Свечи зажигания', 'SP-320', 'NGK', 4, 900, 650]], 'issued', 22, [1, 'card']],
  ['Ford', 'Focus', 2012, 'А029АА00', 'Елена Фролова', '+7 978 100-01-08', 'Течёт антифриз', ['термостата', 'патрубков', 'Промывка'], [['Термостат', 'TH-88', 'Wahler', 1, 1500, 1050], ['Антифриз 5 л', 'AF-5', 'Sintec', 1, 1100, 750]], 'issued', 20, [1, 'cash']],
  ['Skoda', 'Octavia', 2016, 'А030АА00', 'Павел Шевченко', '+7 978 100-01-09', 'Стук при повороте руля, люфт', ['рулевых наконечников', 'Сход-развал'], [['Наконечник рулевой', 'TR-31', 'TRW', 2, 1800, 1300]], 'issued', 19, [1, 'card']],
  ['Chevrolet', 'Niva', 2011, 'А031АА00', 'Виктор Лысенко', '+7 978 100-01-10', 'Сильный шум моста', ['сальника редуктора', 'масла в заднем мосту'], [['Сальник полуоси', 'SO-9', 'Corteco', 2, 450, 280], ['Масло трансмиссионное', 'TM-75', 'Лукойл', 1, 1300, 900]], 'issued', 17, [1, 'cash']],
  ['Nissan', 'Qashqai', 2015, 'А032АА00', 'Ольга Тихонова', '+7 978 100-01-11', 'Не работает кондиционер', ['Диагностика кондиционера', 'Заправка кондиционера'], [['Хладагент R134a', 'R134', 'Errecom', 1, 1600, 1100]], 'issued', 15, [1, 'card']],
  ['Mazda', '6', 2013, 'А033АА00', 'Игорь Дьяченко', '+7 978 100-01-12', 'Замена передних амортизаторов', ['передних амортизаторов', 'опоры стойки', 'Сход-развал'], [['Амортизатор передний', 'SA-60', 'KYB', 2, 4800, 3700], ['Опора стойки', 'SM-61', 'KYB', 2, 1900, 1400]], 'issued', 14, [1, 'bank']],
  ['Mercedes-Benz', 'C200', 2012, 'А034АА00', 'Алексей Мельников', '+7 978 100-01-13', 'ТО по регламенту', ['Регламентное ТО', 'Замена тормозной жидкости'], [['Масло 5W-30 6 л', 'OIL-5W30-6', 'Mobil', 1, 5400, 4200], ['Комплект фильтров', 'FK-200', 'Mann', 1, 3100, 2300], ['Тормозная жидкость', 'BF-1', 'Liqui Moly', 1, 800, 540]], 'issued', 12, [1, 'card']],
  ['Lada', 'Vesta', 2020, 'А035АА00', 'Анна Кравец', '+7 978 100-01-14', 'Шиномонтаж на зиму', ['Шиномонтаж', 'Балансировка колеса'], [], 'issued', 10, [1, 'cash']],
  ['Hyundai', 'Tucson', 2019, 'А036АА00', 'Роман Захаров', '+7 978 100-01-15', 'Течь масла из-под клапанной крышки', ['прокладки клапанной крышки', 'моторного масла'], [['Прокладка клапанной крышки', 'VC-15', 'Elring', 1, 2300, 1600], ['Масло 5W-30 4 л', 'OIL-5W30-4', 'Mobil', 1, 3600, 2800], ['Фильтр масляный', 'OF-15', 'Mann', 1, 520, 350]], 'issued', 8, [0.5, 'card']],
  ['Toyota', 'RAV4', 2017, 'А037АА00', 'Светлана Орлова', '+7 978 100-01-16', 'Свист ремня, гул справа', ['ремня генератора', 'ступичного', 'Диагностика ходовой'], [['Ремень обвесной', 'DB-6', 'Gates', 1, 1500, 1050], ['Ступичный подшипник', 'HB-20', 'SKF', 1, 4600, 3500]], 'issued', 6, [1, 'bank']],
  ['Kia', 'Sportage', 2016, 'А038АА00', 'Владислав Борисов', '+7 978 100-01-17', 'Замена задних колодок', ['задних тормозных колодок', 'тормозной жидкости'], [['Колодки задние', 'BR-22', 'TRW', 1, 2200, 1600], ['Тормозная жидкость', 'BF-1', 'Liqui Moly', 1, 800, 540]], 'issued', 4, [0, 'cash']],
  ['Volkswagen', 'Passat', 2014, 'А039АА00', 'Татьяна Егорова', '+7 978 100-01-18', 'Диагностика перед продажей', ['Диагностика перед покупкой', 'Компьютерная диагностика'], [], 'issued', 2, [1, 'card']],
  ['Ford', 'Transit', 2015, 'А040АА00', 'ИП Мартынов А.В.', '+7 978 100-01-19', 'Замена катализатора, гул выхлопа', ['катализатор', 'лямбда-зонда'], [['Катализатор', 'KT-77', 'Bosal', 1, 14500, 11000], ['Лямбда-зонд', 'LZ-5', 'Bosch', 1, 4200, 3200]], 'ready', 1, [0, 'cash']],
  ['Renault', 'Logan', 2018, 'А041АА00', 'Галина Зайцева', '+7 978 100-01-20', 'Замена свечей и фильтров', ['свечей зажигания', 'воздушного фильтра', 'топливного фильтра'], [['Свечи', 'SP-4', 'NGK', 4, 400, 270], ['Фильтр воздушный', 'AF-9', 'Mann', 1, 600, 400], ['Фильтр топливный', 'FF-9', 'Mann', 1, 900, 600]], 'ready', 0, [0.3, 'cash']],
  ['Skoda', 'Rapid', 2019, 'А042АА00', 'Кирилл Давыденко', '+7 978 100-01-21', 'ТО-1', ['моторного масла', 'салонного'], [['Масло 5W-30 4 л', 'OIL-5W30-4', 'Castrol', 1, 3300, 2500], ['Фильтр масляный', 'OF-33', 'Mann', 1, 480, 320], ['Фильтр салонный', 'CF-33', 'Mann', 1, 520, 340]], 'ready', 0, [0, 'cash']],
  ['Hyundai', 'Creta', 2021, 'А043АА00', 'Руслан Якубов', '+7 978 100-01-22', 'Замена масла в вариаторе/АКПП', ['масла в АКПП', 'Диагностика'], [['Масло ATF 4 л', 'ATF-4', 'Mobil', 1, 4800, 3700]], 'in_work', 0, null],
  ['Nissan', 'Almera', 2016, 'А044АА00', 'Людмила Карпенко', '+7 978 100-01-23', 'Шум при торможении и вибрация руля', ['передних тормозных колодок', 'Проточка'], [['Колодки передние', 'BP-9', 'Ferodo', 1, 2400, 1750]], 'in_work', 0, null, 'extra'],
  ['Opel', 'Astra', 2011, 'А045АА00', 'Георгий Левченко', '+7 978 100-01-24', 'Троит, плавают обороты', ['Углублённая диагностика', 'дроссельной заслонки'], [], 'approval', 0, null],
  ['Honda', 'CR-V', 2014, 'А046АА00', 'Инна Мироненко', '+7 978 100-01-25', 'Стук сзади на кочках', ['Диагностика подвески'], [], 'diagnostics', 0, null],
  ['Lada', 'Largus', 2017, 'А047АА00', 'Станислав Руденко', '+7 978 100-01-26', 'Запись на ТО на завтра', ['моторного масла'], [], 'request', 0, null]
];
const SPEC = { 1: /масл|ГРМ|помп|прокладк|термостат|Промывк|свеч|топлив|генератор|ремня|двигател|воздушн|салон|Регламент/i, 2: /тормоз|подвес|ходов|амортиз|опор|стойк|шаров|ступич|Сход|колод|диск|сайлент/i, 3: /диагност|Диагност|стартер|аккумул|катуш|лямбда|кондиц|Заправк|электр/i, 4: /рулев|привод|ШРУС|сальник|мост|катализатор|выхлоп|сцеплен|КПП|АКПП/i, 5: /Шиномонтаж|Балансировка|колес/i };
const SCHEMES = [[1, { kind: 'percent', percent: 40 }], [2, { kind: 'salary_percent', salary: 30000, percent: 25 }], [3, { kind: 'hourly', hourlyRate: 600 }], [4, { kind: 'percent', percent: 35, partsPercent: 3 }], [5, { kind: 'salary', salary: 35000 }]];

function seed(L, db, t, o) {
  o = o || {}; L.ensureTenant(t);
  if (L.setting(t, 'demo_seeded', null) && !o.force) return { ok: true, skipped: 'уже залито', orders: db.prepare('SELECT count(*) n FROM sto_wo_orders WHERE tenant_id=? AND demo=1').get(t).n };
  const masters = L.masters(t, true); if (!masters.length) return { ok: false, error: 'Нет механиков в CRM: сначала crm.api.seedDemo(t)' };
  const mid = (k) => (masters[k - 1] || masters[0]).id;
  for (const [k, s] of SCHEMES) L.saveScheme(t, Object.assign({ masterId: mid(k) }, s));
  const U = { userId: 0, name: 'Демо' }, methods = ['cash', 'card', 'bank'];
  const norm = sub => L.searchNorms(t, { q: sub, limit: 1 })[0];
  const pick = name => { for (const k of [1, 2, 3, 4, 5]) if (SPEC[k].test(name)) return k; return 1; };
  const list = [];
  let stock = []; try { stock = db.prepare("SELECT id,article,brand,name,qty,sell_price,buy_price FROM sto_parts_items WHERE tenant_id=? AND archived=0 AND qty>=3 ORDER BY id LIMIT 8").all(t); } catch (e) { }
  SC.forEach((sc, i) => {
    const [make, model, year, plate, client, phone, complaint, works, parts, status, ago, pay, extra] = sc;
    const ws = works.map(sub => norm(sub)).filter(Boolean);
    const r = L.createOrder(t, { clientName: client, clientPhone: phone, make, model, year, plate, mileage: 40000 + i * 7300, complaint, mechanicId: mid(pick(ws[0] ? ws[0].name : '')), status: status === 'request' ? 'request' : 'accepted', demo: 1, discountPct: i % 9 === 4 ? 5 : 0, source: 'demo' }, U);
    if (!r.ok) return; const id = r.id;
    const init = (status === 'request') ? 'approved' : null;
    for (const n of ws) L.addWork(t, id, { normId: n.id, mechanicId: mid(pick(n.name)), approval: status === 'diagnostics' || status === 'approval' ? 'draft' : 'approved' }, U);
    if (stock[i] && ['issued', 'ready'].includes(status)) { const it = stock[i]; L.addPart(t, id, { itemId: it.id, name: it.name, article: it.article, brand: it.brand, qty: 1, price: it.sell_price > 0 ? it.sell_price : Math.round(it.buy_price * 1.3), cost: it.buy_price, source: 'stock' }, U); }
    for (const p of parts) L.addPart(t, id, { name: p[0], article: '', brand: p[2], qty: p[3], price: p[4], cost: p[5], source: 'other' }, U);
    const rows = db.prepare('UPDATE sto_wo_orders SET opened_at=?, accepted_at=? WHERE id=?'); const ts = D(ago) + ' 09:' + String(10 + i).padStart(2, '0') + ':00'; rows.run(ts, ts, id);
    if (i % 3 === 0) L.addSignature(t, id, { kind: 'intake', png: png(i + 1), name: client, user: U }, '');
    if (status === 'issued' || status === 'ready' || status === 'in_work') { L.setStatus(t, id, 'in_work', U, { force: true }); db.prepare('UPDATE sto_wo_orders SET in_work_at=? WHERE id=?').run(D(ago) + ' 10:30:00', id); }
    if (extra) { L.addWork(t, id, { normId: norm('Проточка') && norm('Проточка').id, mechanicId: mid(2), approval: 'draft' }, U); L.requestApproval(t, id, { message: 'Диски с износом — нужна проточка' }, U, ''); }
    if (status === 'ready' || status === 'issued') { L.setStatus(t, id, 'ready', U); db.prepare('UPDATE sto_wo_orders SET ready_at=? WHERE id=?').run(D(ago) + ' 16:00:00', id); }
    if (status === 'diagnostics') { L.setStatus(t, id, 'diagnostics', U); L.updateOrder(t, id, { diagnosis: 'Проверка ходовой на подъёмнике: износ втулок задних рычагов, люфт ступицы. Нужен расчёт.' }); L.addWork(t, id, { name: 'Замена сайлентблоков задних рычагов (комплект)', hours: 2.5, mechanicId: mid(2), approval: 'draft' }, U); }
    if (status === 'approval') { L.setStatus(t, id, 'diagnostics', U); L.addWork(t, id, { name: 'Замена датчика положения дроссельной заслонки', hours: 0.8, mechanicId: mid(3), approval: 'draft' }, U); L.addPart(t, id, { name: 'Датчик ДПДЗ', brand: 'Bosch', qty: 1, price: 2900, cost: 2100, source: 'other', approval: 'draft' }, U); L.requestApproval(t, id, { message: 'Найдена неисправность датчика — просим согласовать замену' }, U, ''); }
    if (status === 'issued') {
      if (i % 4 === 1) L.addPayment(t, id, { method: 'cash', amount: 1000, date: D(ago), comment: 'Предоплата' }, U);   // advance before handover
      const r2_ = L.setStatus(t, id, 'issued', U, { date: D(ago), force: true }); if (!r2_.ok) return console.error('[wo demo]', client, r2_.error);
      db.prepare('UPDATE sto_wo_orders SET issued_at=? WHERE id=?').run(D(ago) + ' 17:30:00', id);
      const frac = pay[0], ord = L.getOrder(t, id), due = Math.round((ord.total - ord.paid) * 100) / 100, amt = frac >= 1 ? due : Math.round(due * frac);
      if (amt > 0) L.addPayment(t, id, { method: pay[1], amount: amt, date: D(ago), comment: '' }, U);
      if (i % 3 === 0) L.addSignature(t, id, { kind: 'issue', png: png(i + 50), name: client, user: U }, '');
    } else if (status === 'ready' && pay[0] > 0) { const ord = L.getOrder(t, id); L.addPayment(t, id, { method: pay[1], amount: Math.round(ord.total * pay[0]), date: D(ago), comment: 'Аванс' }, U); }
    list.push(id);
  });
  // bonuses and fines
  L.addAdj(t, { masterId: mid(1), kind: 'bonus', amount: 3000, date: D(20), comment: 'Премия за ГРМ без возвратов' });
  L.addAdj(t, { masterId: mid(3), kind: 'bonus', amount: 1500, date: D(9), comment: 'Премия: сложная диагностика BMW' });
  L.addAdj(t, { masterId: mid(2), kind: 'fine', amount: 1000, date: D(13), comment: 'Штраф: возврат по колодкам (недотянул суппорт)' });
  L.addAdj(t, { masterId: mid(5), kind: 'fine', amount: 500, date: D(7), comment: 'Штраф: опоздание' });
  // payroll sheet for the previous period - approved, partly paid; the current period is left in preview
  let st = null;
  try {
    const r = L.createStatement(t, { from: D(36), to: D(16), demo: 1, force: true });
    if (r.ok) { st = r.id; L.approveStatement(t, r.id); const s = L.getStatement(t, r.id); s.lines.forEach((l, k) => { if (l.total > 0 && k < s.lines.length - 1) L.addPayout(t, { masterId: l.masterId, statementId: r.id, amount: l.total, method: methods[k % 3], date: D(15), demo: 1 }); else if (l.total > 0) L.addPayout(t, { masterId: l.masterId, statementId: r.id, amount: Math.round(l.total / 2), method: 'cash', date: D(15), demo: 1 }); }); }
  } catch (e) { console.error('[wo demo statement]', e.message); }
  L.setSetting(t, 'demo_seeded', new Date().toISOString());
  return { ok: true, orders: list.length, statement: st };
}
module.exports = { seed };
