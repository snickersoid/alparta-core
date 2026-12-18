'use strict';
// Test of whole-order editing, custom fields, log, VIN/body number and car history. Server: node test/dbserver.js 3962 (DB copy). node test/edit.js [port]
const B = 'http://127.0.0.1:' + (process.argv[2] || 3962) + '/sto/api/wo';
const call = async (p, o = {}, role) => { const r = await fetch(B + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(role ? { cookie: 'worole=' + role } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined }); return r.json(); };
let fails = 0; const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) { fails++; process.exitCode = 1; } };
const S = Date.now() % 100000, VIN = 'JTMBFREV5HJ' + String(100000 + S % 899999);
(async () => {
  // ---- custom fields
  const f1 = await call('/fields', { body: { label: 'Источник клиента ' + S, type: 'list', options: 'Сарафан\nИнтернет\nПостоянный' } }); ok(f1.ok && f1.id, 'поле-список создано');
  const f2 = await call('/fields', { body: { label: 'Номер ключа ' + S, type: 'number', required: false } }); ok(f2.ok, 'поле-число создано');
  const f3 = await call('/fields', { body: { label: 'Дата подачи ' + S, type: 'date' } }); ok(f3.ok, 'поле-дата создано');
  const f4 = await call('/fields', { body: { label: 'Обязательное ' + S, type: 'text', required: true } }); ok(f4.ok, 'обязательное поле создано');
  ok((await call('/fields', { body: { label: 'Список ' + S, type: 'list', options: 'один' } })).ok === false, 'список из одного варианта отклонён');
  ok((await call('/fields', { body: { label: 'Источник клиента ' + S, type: 'text' } })).ok === false, 'дубль названия отклонён');
  const fl = await call('/fields'); ok(fl.ok && fl.fields.length >= 4 && fl.std.length > 10 && fl.types.number, 'список полей и стандартные настройки отдаются');
  ok((await call('/fields', { method: 'POST', body: { label: 'x' } }, 'master:501')).ok === false, 'мастеру настройка полей закрыта');
  const ids = fl.fields.map(f => f.id).reverse(); ok((await call('/fields/order', { body: { ids } })).ok, 'порядок полей меняется');
  // ---- order creation: VIN, custom fields, required fields
  const nf = { clientName: 'Тест Клиентов', clientPhone: '+7 978 555-' + String(1000 + S % 8999), make: 'Toyota', model: 'RAV4', year: 2017, plate: 'А' + String(100 + S % 899) + 'ВС82', vin: VIN, mileage: 100000, engine: '2.5 л', body: 'кроссовер', gearbox: 'автомат (АКПП)', complaint: 'Стук в подвеске' };
  const bad = await call('/orders', { body: Object.assign({}, nf, { status: 'accepted' }) }); ok(bad.ok === false && bad.code === 'required', 'обязательное свое поле требуется при создании: ' + bad.error);
  ok(!(await call('/orders?q=' + encodeURIComponent(nf.clientPhone))).orders.length, 'при отказе наряд не создан (откат)');
  const c1 = await call('/orders', { body: Object.assign({}, nf, { status: 'accepted', fields: { [f1.id]: 'Интернет', [f2.id]: '12', [f3.id]: '2026-12-10', [f4.id]: 'да' } }) }); ok(c1.ok, 'наряд создан со своими полями');
  const o1 = (await call('/orders/' + c1.id)).order;
  ok(o1.vin === VIN && o1.engine === '2.5 л' && o1.gearbox === 'автомат (АКПП)' && o1.body === 'кроссовер', 'VIN, двигатель, КПП, кузов сохранены');
  ok(o1.fields.find(f => f.id === f1.id).value === 'Интернет' && o1.fields.find(f => f.id === f2.id).value === '12', 'значения полей сохранены');
  ok((await call('/orders/' + c1.id, { method: 'PUT', body: { fields: { [f1.id]: 'Не из списка' } } })).code === 'bad_value', 'значение вне списка отклонено');
  ok((await call('/orders/' + c1.id, { method: 'PUT', body: { fields: { [f2.id]: 'abc' } } })).code === 'bad_value', 'не число отклонено');
  ok((await call('/orders/' + c1.id, { method: 'PUT', body: { fields: { [f3.id]: '10.12.2026' } } })).code === 'bad_value', 'дата не в формате отклонена');
  // ---- editing all fields + log
  const u1 = await call('/orders/' + c1.id, { method: 'PUT', body: { clientName: 'Иван Другой', clientPhone: '+7 978 000-00-01', make: 'Lexus', model: 'RX', year: 2018, plate: 'А048АА00', vin: VIN, mileage: 101000, engine: '3.5 л', body: 'внедорожник', gearbox: 'вариатор', complaint: 'Новая причина', diagnosis: 'Диагноз', comment: 'Коммент', discountPct: 5, fields: { [f1.id]: 'Сарафан' } } });
  ok(u1.ok && u1.changed.length >= 12, 'правка всех полей: изменено ' + (u1.changed || []).length);
  const o2 = u1.order; ok(o2.clientName === 'Иван Другой' && o2.make === 'Lexus' && o2.plate === 'А048АА00' && o2.gearbox === 'вариатор' && o2.discountPct === 5, 'значения обновились');
  ok(o2.changes.length >= 12 && o2.changes.some(c => c.field === 'clientName' && c.old_value === nf.clientName && c.new_value === 'Иван Другой'), 'журнал: было -> стало');
  ok(o2.changes.some(c => c.entity === 'field' && c.old_value === 'Интернет' && c.new_value === 'Сарафан'), 'журнал: свое поле');
  const u0 = await call('/orders/' + c1.id, { method: 'PUT', body: { clientName: 'Иван Другой' } }); ok(u0.ok && u0.changed.length === 0, 'без изменений — ничего не пишется');
  // add/remove a field: archive
  ok((await call('/fields/' + f3.id, { method: 'DELETE' })).ok, 'поле убрано (в архив)');
  const o3 = (await call('/orders/' + c1.id)).order; ok(o3.fields.some(f => f.id === f3.id && f.value === '2026-12-10' && !f.active), 'значение убранного поля сохранилось в наряде');
  ok(!(await call('/bootstrap')).fields.some(f => f.id === f3.id), 'убранного поля нет в форме');
  ok((await call('/fields/' + f3.id + '/restore', { body: {} })).ok, 'поле возвращено');
  // ---- lines: works and parts, log
  const w = await call('/orders/' + c1.id + '/works', { body: { name: 'Замена масла', hours: 1, rate: 1500 } }); ok(w.ok, 'работа добавлена');
  const pt = await call('/orders/' + c1.id + '/parts', { body: { name: 'Масло 5W30', qty: 4, price: 900, cost: 600, source: 'other' } }); ok(pt.ok, 'деталь добавлена');
  ok((await call('/orders/' + c1.id + '/works/' + w.id, { method: 'PUT', body: { name: 'Замена масла и фильтра', hours: 1.5, price: 2500 } })).ok, 'работа изменена (название, часы, цена)');
  ok((await call('/orders/' + c1.id + '/parts/' + pt.id, { method: 'PUT', body: { name: 'Масло 5W40', qty: 5, price: 1000, brand: 'Lukoil', article: 'L-540' } })).ok, 'деталь изменена');
  ok((await call('/orders/' + c1.id + '/parts/' + pt.id, { method: 'PUT', body: { source: 'stock' } })).code === 'bad_source', 'источник «склад» руками не меняется');
  const o4 = (await call('/orders/' + c1.id)).order;
  ok(o4.works[0].price === 2500 && o4.parts[0].qty === 5 && o4.parts[0].brand === 'Lukoil', 'правки строк применились');
  ok(Math.abs(o4.totalParts - 5000) < 0.01 && Math.abs(o4.totalWorks - 2375) < 0.01, 'суммы пересчитаны (работы со скидкой 5%): ' + o4.totalWorks + ' / ' + o4.totalParts);
  ok(o4.changes.some(c => c.entity === 'work' && /цена|сумма/.test(c.label)) && o4.changes.some(c => c.entity === 'part' && /количество/.test(c.label)), 'журнал строк есть');
  ok((await call('/orders/' + c1.id + '/works/' + w.id, { method: 'PUT', body: { price: -1 } })).code === 'bad_value', 'отрицательная цена отклонена');
  ok((await call('/orders/' + c1.id + '/parts/' + pt.id, { method: 'PUT', body: { qty: 1 } }, 'master:501')).ok === false, 'мастер детали не правит');
  // ---- issue: required fields and a closed order
  await call('/fields', { body: { id: f4.id, label: 'Обязательное ' + S, type: 'text', required: true } });
  await call('/orders/' + c1.id + '/status', { body: { status: 'in_work' } });
  await call('/orders/' + c1.id, { method: 'PUT', body: { fields: { [f4.id]: '' } } });
  const iss0 = await call('/orders/' + c1.id + '/status', { body: { status: 'issued' } }); ok(iss0.code === 'required' && iss0.missing.length, 'выдача без обязательного поля запрещена: ' + iss0.error);
  await call('/orders/' + c1.id, { method: 'PUT', body: { fields: { [f4.id]: 'ok' } } });
  const iss = await call('/orders/' + c1.id + '/status', { body: { status: 'issued' } }); ok(iss.ok, 'наряд выдан' + (iss.ok ? '' : ': ' + iss.error));
  const c2 = await call('/orders/' + c1.id, { method: 'PUT', body: { clientPhone: '+7 978 111-22-33' } }); ok(c2.code === 'reason', 'выданный: правка без причины отклонена');
  const c3 = await call('/orders/' + c1.id, { method: 'PUT', body: { clientPhone: '+7 978 111-22-33', mileage: 102000, reason: 'Клиент уточнил номер' } }); ok(c3.ok && c3.order.clientPhone === '+7 978 111-22-33', 'выданный: данные клиента с причиной правятся');
  ok(c3.order.changes.some(c => c.field === 'clientPhone' && c.reason === 'Клиент уточнил номер'), 'причина записана в журнал');
  ok((await call('/orders/' + c1.id, { method: 'PUT', body: { discountPct: 10, reason: 'хочу' } })).code === 'locked', 'выданный: скидка заблокирована');
  ok((await call('/orders/' + c1.id + '/works/' + w.id, { method: 'PUT', body: { price: 1 } })).code === 'locked', 'выданный: строки заблокированы');
  ok((await call('/orders/' + c1.id + '/works', { body: { name: 'х', hours: 1, rate: 1 } })).code === 'locked', 'выданный: нельзя добавить работу');
  const cm = await call('/orders/' + c1.id, { method: 'PUT', body: { comment: 'Позвонить через месяц' } }); ok(cm.ok, 'выданный: комментарий без причины (как раньше)');
  ok((await call('/orders/' + c1.id, { method: 'PUT', body: { fields: { [f4.id]: 'новое', } , reason: 'Исправление' } })).ok, 'выданный: свои поля с причиной');
  // ---- VIN and body number
  const d1 = await call('/vin/decode?vin=' + encodeURIComponent('JTMBFREV5HJ123456')); ok(d1.ok && d1.make === 'Toyota' && /RAV/.test(d1.model) && d1.year === 2017, 'VIN: ' + [d1.make, d1.model, d1.year, d1.engine, d1.body, d1.gearbox].join(' / '));
  const d2 = await call('/vin/decode?vin=GRX130-1234567'); ok(d2.ok && d2.kind === 'frame' && d2.make === 'Toyota' && /Mark/.test(d2.model) && d2.year === null, 'номер кузова GRX130: ' + [d2.make, d2.model, d2.yearHint, d2.engineOptions && d2.engineOptions.length].join(' / '));
  const d3 = await call('/vin/decode?vin=' + encodeURIComponent('grx130 1234567')); ok(d3.ok && d3.vin === 'GRX130-1234567', 'номер кузова с пробелом и строчными нормализуется');
  const d4 = await call('/vin/decode?vin=GD1-1600000'); ok(d4.ok && d4.make === 'Honda' && d4.engine === 'L13A' && /автомат/.test(d4.gearbox), 'Honda GD1: правила vin_data.vin_rule дают двигатель и КПП: ' + [d4.engine, d4.gearbox].join(' / '));
  const d5 = await call('/vin/decode?vin=KZ12345678901234X'); ok(d5.ok === false && d5.code === 'not_found', 'неизвестный VIN: пусто и «введите вручную»');
  const d6 = await call('/vin/decode?vin=12345'); ok(d6.ok === false && d6.code === 'bad_format', 'мусор вместо VIN отклонён');
  ok((await call('/vin/decode?vin=JTMBFREV5HJ123456', {}, 'master:501')).ok === false, 'мастеру расшифровка закрыта');
  // ---- car history and client
  const lk = await call('/vehicles/lookup?vin=' + encodeURIComponent(VIN.toLowerCase().replace(/(.{4})/g, '$1 ')));
  ok(lk.ok && lk.found && lk.matchedBy === 'vin' && lk.visits === 1 && lk.client.phone === '+7 978 111-22-33' && lk.client.name === 'Иван Другой', 'по VIN найдена машина и владелец (VIN с пробелами)');
  ok(lk.orders[0].works.length === 1 && lk.orders[0].parts.length === 1 && lk.lastMileage === 102000, 'в истории работы, запчасти, пробег');
  const lk2 = await call('/vehicles/lookup?plate=' + encodeURIComponent('к777кк82')); ok(lk2.found && lk2.matchedBy === 'plate' && lk2.car.vin === VIN, 'по госномеру (латиница/кириллица) найдена та же машина');
  const lk3 = await call('/vehicles/lookup?vin=ZZZ1234567890ABCD&plate=' + encodeURIComponent('к777кк82')); ok(lk3.found === false && lk3.plateOther && lk3.plateOther.vin === VIN, 'тот же госномер, но другой VIN: историю не подмешиваем, показываем подсказку');
  const lk3b = await call('/vehicles/lookup?plate=' + encodeURIComponent('к777кк82') + '&vin=' + VIN); ok(lk3b.found && lk3b.matchedBy === 'vin', 'VIN и госномер вместе — находит по VIN');
  ok((await call('/vehicles/lookup?vin=WBAFR9C50BC999999')).found === false, 'новая машина: found=false');
  ok((await call('/vehicles/lookup?vin=' + VIN, {}, 'master:501')).ok === false, 'мастеру lookup закрыт');
  const o5 = await call('/orders', { body: { clientName: lk.client.name, clientPhone: lk.client.phone, make: lk.car.make, model: lk.car.model, vin: VIN, status: 'accepted', fields: { [f4.id]: 'x' } } }); ok(o5.ok, 'повторный наряд по той же машине');
  const lk4 = await call('/vehicles/lookup?vin=' + VIN); ok(lk4.ordersCount === 2 && lk4.visits === 1, 'история: 2 наряда, 1 выданный');
  const cs = await call('/clients/search?q=' + encodeURIComponent('Иван Другой')); ok(cs.ok && cs.clients.some(c => c.phone === '+7 978 111-22-33' && c.cars.some(x => x.vin === VIN)), 'поиск клиента с его машинами');
  const o6 = await call('/orders/' + o5.id, { method: 'PUT', body: { clientName: 'Другой Человек', clientPhone: '+7 978 999-00-11' } }); ok(o6.ok && o6.order.clientName === 'Другой Человек', 'клиент в наряде меняется');
  const lk5 = await call('/vehicles/lookup?vin=' + VIN); ok(lk5.client.name === 'Другой Человек' && lk5.otherClients.length === 1, 'владелец — последний, прежний в списке прежних');
  const vh = await call('/vehicles/history?orderId=' + o5.id); ok(vh.ok && vh.orders.length === 2, 'история в карточке наряда по VIN: ' + (vh.orders || []).length);
  // ---- standard fields: hide/required
  const sc = await call('/fields/std', { body: { engine: { required: true }, body: { hidden: true } } }); ok(sc.ok && sc.std.engine.required && sc.std.body.hidden, 'стандартные поля: обязательное / скрытое');
  const nr = await call('/orders', { body: { clientName: 'Без двигателя', clientPhone: '+7 978 000-12-12', make: 'Kia', model: 'Rio', status: 'accepted', fields: { [f4.id]: 'x' } } }); ok(nr.code === 'required', 'обязательный двигатель требуется');
  await call('/fields/std', { body: { engine: { required: false }, body: { hidden: false } } });
  // cleanup of test fields
  for (const f of [f1, f2, f3, f4]) await call('/fields/' + f.id, { method: 'DELETE' });
  console.log(fails ? '\nПРОВАЛЕНО: ' + fails : '\nВсё зелёное');
})();
