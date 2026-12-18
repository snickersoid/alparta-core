// End-to-end test of parts v2 on the test server: node test/v2flow.js [port]
const B = 'http://127.0.0.1:' + (process.argv[2] || 3577) + '/sto/api/parts';
const call = async (p, o = {}, role) => { const r = await fetch(B + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(role ? { 'x-role': role } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined }); return r.json(); };
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
(async () => {
  const items = (await call('/v2/stock?limit=200')).rows;
  const it = items.find(i => i.qty >= 6 && i.sell_price > 0);
  const pr = await call('/v2/pricing?q=' + encodeURIComponent(it.article));
  ok(pr.offers.length > 0 && pr.best.price, 'проценка: ' + pr.offers.length + ' предложений, лучшая цена ' + (pr.best.price && pr.best.price.price) + ' у ' + (pr.best.price && pr.best.price.supplier));
  ok(pr.offers.some(o => o.kind === 'stock') && pr.offers.some(o => o.kind === 'supplier'), 'есть склад и поставщики');
  const mp = await call('/v2/pricing?q=' + encodeURIComponent(it.article), {}, 'master'); ok(!mp.offers.some(o => o.buy != null), 'мастер не видит закупку');
  const W = 'T-' + Date.now() % 100000;
  const l1 = await call('/v2/wo/' + W + '/lines', { body: { itemId: it.id, qty: 2 } }); ok(l1.ok && l1.status === 'reserved', 'резерв на складе');
  const st = (await call('/v2/stock?q=' + encodeURIComponent(it.article))).rows.find(x => x.id === it.id); ok(st.reserved === 2 && st.available === it.qty - 2, 'свободно уменьшилось: ' + st.available);
  const e1 = await call('/v2/wo/' + W + '/lines', { body: { itemId: it.id, qty: 999 } }); ok(e1.ok === false, 'нельзя зарезервировать больше свободного: ' + e1.error);
  const off = pr.offers.find(o => o.kind === 'supplier' && o.qty > 0 && !o.analog);
  const l2 = await call('/v2/wo/' + W + '/lines', { body: { article: off.article, brand: off.brand, name: off.name, qty: 1, buy: off.buy, supplierId: off.supplierId, supplier: off.supplier, days: off.days } }); ok(l2.status === 'to_order', 'строка к заказу');
  const cl = await call('/v2/wo/' + W + '/close', { body: { client: 'Тест Т.', works: [{ name: 'Работа', price: 1000 }] } }); ok(cl.ok === false, 'закрыть с неполученной деталью нельзя: ' + cl.error);
  const od = await call('/v2/wo/' + W + '/order', { body: {} }); ok(od.ok && od.orders.length === 1, 'заявка поставщику создана: режим ' + (od.orders[0] && od.orders[0].mode));
  const orders = (await call('/orders')).rows; const o = orders.find(x => x.workorder_id === W); ok(!!o, 'заказ привязан к наряду');
  const rc = await call('/orders/' + o.id + '/receive', { body: {} }); ok(rc.ok, 'приход по заказу');
  const s2 = await call('/v2/wo/' + W); ok(s2.lines.every(l => l.status === 'reserved'), 'после прихода обе строки в резерве: ' + s2.lines.map(l => l.status));
  const before = (await call('/items/' + it.id)).item.qty;
  const cl2 = await call('/v2/wo/' + W + '/close', { body: { client: 'Тест Т.', works: [{ name: 'Замена', price: 1000 }] } }, 'master'); ok(cl2.ok === false, 'мастер закрыть наряд не может');
  const c3 = await call('/v2/wo/' + W + '/close', { body: { client: 'Тест Т.', car: 'Lada', works: [{ name: 'Замена', price: 1000 }] } });
  ok(c3.ok && c3.written === 2 && c3.act && c3.act.number, 'закрыт: списано ' + c3.written + ', акт ' + (c3.act && c3.act.number) + ', выручка деталей ' + c3.sum + ', себестоимость ' + c3.cost);
  const after = (await call('/items/' + it.id)).item.qty; ok(after === before - 2, 'остаток списан: ' + before + ' -> ' + after);
  const v = await (await fetch('http://127.0.0.1:' + (process.argv[2] || 3577) + '/sto/api/acc/ledger/verify')).json(); ok(v.ok, 'сверка бухгалтерии verify.ok=' + v.ok);
  const c4 = await call('/v2/wo/' + W + '/close', { body: { client: 'Тест Т.' } }); ok(c4.ok === false, 'повторное закрытие запрещено');
  // stocktaking
  const inv = await call('/v2/inv', { body: { scope: 'category', value: it.category, title: 'тест' } }); ok(inv.ok, 'инвентаризация начата: ' + inv.lines);
  const g = await call('/v2/inv/' + inv.id); const ln = g.lines[0]; await call('/v2/inv/' + inv.id + '/count', { body: { lineId: ln.id, counted: ln.expected - 1 } });
  const ic = await call('/v2/inv/' + inv.id + '/close', { body: {} }); ok(ic.ok && ic.corrected === 1 && ic.posted === 1, 'инвентаризация закрыта, недостача ' + ic.short_sum + ', проводок ' + ic.posted + ' ' + (ic.note || ''));
  const v2 = await (await fetch('http://127.0.0.1:' + (process.argv[2] || 3577) + '/sto/api/acc/ledger/verify')).json(); ok(v2.ok, 'сверка после инвентаризации ok=' + v2.ok);
  // auto-order
  const pl = await call('/v2/auto/plan'); ok(pl.ok && pl.plan.length > 0, 'автозаказ: ' + pl.plan.length + ' позиций в плане, с поставщиком ' + pl.plan.filter(x => x.offer).length);
  const sel = pl.plan.filter(x => x.offer).slice(0, 3); const ac = await call('/v2/auto/create', { body: { items: sel } }); ok(ac.ok && ac.orders.length >= 1, 'автозаявки созданы: ' + JSON.stringify(ac.orders));
  // cells
  const cs = await call('/v2/cells'); ok(cs.rows.length > 0, 'ячейки: ' + cs.rows.length);
  const mv = await call('/v2/items/' + it.id + '/move', { body: { cell: 'Z-99' } }); ok(mv.ok, 'перенос в ячейку');
  const vin = await call('/v2/vin?vin=XTA219010J0123456'); ok(vin.ok && vin.make === 'LADA', 'VIN: ' + JSON.stringify(vin));
  const sv = await call('/v2/settings', { body: { tiers: [{ upto: 1000, pct: 50 }, { upto: null, pct: 25 }], round_to: 5 } }); ok(sv.settings.tiers.length === 2, 'настройки наценки сохранены');
  const p2 = await call('/v2/pricing?q=' + encodeURIComponent(it.article)); const so = p2.offers.find(o => o.kind === 'supplier'); ok(so && so.price >= so.buy * 1.25, 'новая наценка применена: закупка ' + so.buy + ' -> ' + so.price);
})();
