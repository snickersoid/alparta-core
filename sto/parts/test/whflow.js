// End-to-end test of the parts v2 "Warehouses": node test/whflow.js [port] (on the test server test/v2server.js, DB copy)
const PORT = process.argv[2] || 3577, B = 'http://127.0.0.1:' + PORT + '/sto/api/parts';
const call = async (p, o = {}, role) => { const r = await fetch(B + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(role ? { 'x-role': role } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined }); return r.json().catch(() => ({ ok: false, error: 'bad json ' + r.status })); };
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const sumWh = async () => (await call('/v2/wh')).rows.reduce((a, w) => a + w.qty, 0);
(async () => {
  const stats0 = await call('/stats'), wh0 = await call('/v2/wh');
  ok(wh0.rows.length >= 1 && wh0.rows.some(w => w.is_main), 'есть основной склад: ' + wh0.rows.map(w => w.name + ' ' + w.qty));
  ok(Math.abs(await sumWh() - stats0.qty) < 0.01, 'сумма по складам = общий итог ' + stats0.qty);
  const stamp = Date.now() % 100000;
  const w2 = await call('/v2/wh', { body: { name: 'Шиномонтаж-' + stamp, note: 'тест' } }); ok(w2.ok && w2.id, 'склад создан #' + w2.id);
  const dup = await call('/v2/wh', { body: { name: 'шиномонтаж-' + stamp } }); ok(dup.ok === false, 'дубль названия запрещён: ' + dup.error);
  ok((await call('/v2/wh', { body: { id: w2.id, name: 'Шиномонтаж-' + stamp + 'Б' } })).ok, 'переименование склада');
  const mst = await call('/v2/wh', { body: { name: 'Чужой' } }, 'master'); ok(mst.ok === false, 'мастер не создаёт склад');
  const mw = await call('/v2/wh', {}, 'master'); ok(mw.rows && mw.rows.every(w => w.value === undefined), 'мастер не видит сумму закупки');
  // locations
  const z = await call('/v2/loc', { body: { whId: w2.id, name: 'Зона А' } }), s1 = await call('/v2/loc', { body: { whId: w2.id, parentId: z.id, name: 'Стеллаж 1' } }), c1 = await call('/v2/loc', { body: { whId: w2.id, parentId: s1.id, name: 'Полка 2' } });
  ok(z.ok && s1.ok && c1.ok, 'иерархия мест: зона → стеллаж → полка');
  ok((await call('/v2/loc', { body: { whId: w2.id, parentId: z.id, name: 'стеллаж 1' } })).ok === false, 'дубль места на уровне запрещён');
  ok((await call('/v2/loc/' + z.id, { body: { name: 'Зона Б' } })).ok, 'переименование места');
  const cyc = await call('/v2/loc/' + z.id, { body: { name: 'Зона Б', parentId: c1.id } }); ok(cyc.ok === false, 'нельзя вложить в потомка: ' + cyc.error);
  // items
  const onMain = new Set((await call('/v2/stock?limit=300&wh=' + wh0.main)).rows.filter(i => i.qty >= 10).map(i => i.id));   // all stock must sit in the main warehouse (in the production DB copy some items are in the "Tire shop")
  const items = (await call('/v2/stock?limit=300')).rows.filter(i => i.qty >= 10 && i.sell_price > 0 && onMain.has(i.id));
  const A = items[0], Bi = items[1], Ci = items[2];
  const before = (await call('/items/' + A.id)).item.qty;
  // receipt into the second warehouse, the location is created by name
  const inc = await call('/income', { body: { supplier: 'Тест', warehouseId: w2.id, items: [{ article: A.article, brand: A.brand, qty: 5, price: A.buy_price, cell: 'Зона Б / Стеллаж 1 / Полка 2' }] } }); ok(inc.ok, 'приход на склад «Шиномонтаж»');
  let st = (await call('/v2/items/' + A.id + '/stocks')); const r2 = st.rows.find(r => r.wh_id === w2.id);
  ok(r2 && r2.qty === 5 && r2.locs[0].loc_id === c1.id, 'остаток на новом складе 5 в месте «' + (r2 && r2.locs[0] && r2.locs[0].path) + '»');
  ok(st.total === before + 5 && (await call('/items/' + A.id)).item.qty === before + 5, 'общий итог вырос: ' + (before + 5));
  const newLoc = await call('/income', { body: { warehouseId: w2.id, items: [{ article: Bi.article, brand: Bi.brand, qty: 2, price: Bi.buy_price, cell: 'Новая полка Т' }] } }); ok(newLoc.ok, 'приход с новым местом (создаётся само)');
  ok((await call('/v2/wh/' + w2.id + '/loc')).rows.some(l => l.name === 'Новая полка Т'), 'новое место появилось в справочнике');
  // warehouse filter
  const f = await call('/items?wh=' + w2.id); ok(f.rows.length === 2 && f.rows.find(r => r.id === A.id).qty === 5 && f.rows.find(r => r.id === A.id).qty_all === before + 5, 'фильтр по складу: qty склада и qty_all');
  const f2 = await call('/v2/stock?wh=' + w2.id); ok(f2.rows.length === 2, 'остатки с резервом по складу');
  // transfer
  const tr = await call('/v2/transfers', { body: { fromWh: wh0.main, toWh: w2.id, comment: 'тест', lines: [{ itemId: Ci.id, qty: 4, toCell: 'Зона Б' }] } }); ok(tr.ok && /^ПМ-/.test(tr.number), 'перемещение проведено ' + tr.number);
  const sCi = await call('/v2/items/' + Ci.id + '/stocks'); ok(sCi.rows.find(r => r.wh_id === w2.id).qty === 4 && sCi.total === Ci.qty, 'после перемещения: на новом 4, итог без изменений ' + sCi.total);
  const mvs = (await call('/items/' + Ci.id)).moves; ok(mvs.some(m => m.type === 'transfer_out' && m.qty === -4) && mvs.some(m => m.type === 'transfer_in' && m.qty === 4), 'журнал движений: расход и приход');
  const tbad = await call('/v2/transfers', { body: { fromWh: w2.id, toWh: wh0.main, lines: [{ itemId: Ci.id, qty: 99 }] } }); ok(tbad.ok === false, 'нельзя переместить больше остатка: ' + tbad.error);
  const same = await call('/v2/transfers', { body: { fromWh: w2.id, toWh: w2.id, lines: [{ itemId: Ci.id, qty: 1 }] } }); ok(same.ok === false, 'то же место — нельзя: ' + same.error);
  const tl = await call('/v2/transfers'); ok(tl.rows[0].number === tr.number && (await call('/v2/transfers/' + tr.id)).lines.length === 1, 'журнал перемещений и документ');
  // reservation and protection of reserved stock from transfer
  const W1 = 'WH-' + stamp;
  const rs = await call('/v2/wo/' + W1 + '/lines', { body: { itemId: Ci.id, qty: 3, warehouseId: wh0.main } }); ok(rs.ok && rs.status === 'reserved', 'резерв на основном складе');
  const rbad = await call('/v2/wo/' + W1 + '/lines', { body: { itemId: Ci.id, qty: 5, warehouseId: w2.id } }); ok(rbad.ok === false, 'резерв больше остатка склада запрещён: ' + rbad.error);
  const free = (await call('/v2/items/' + Ci.id + '/stocks')).rows.find(r => r.wh_id === wh0.main).available;
  const tres = await call('/v2/transfers', { body: { fromWh: wh0.main, toWh: w2.id, lines: [{ itemId: Ci.id, qty: free + 1 }] } }); ok(tres.ok === false, 'зарезервированное перемещать нельзя: ' + tres.error);
  const rs2 = await call('/v2/wo/' + W1 + '/lines', { body: { itemId: Ci.id, qty: 2, warehouseId: w2.id } }); ok(rs2.ok, 'резерв на складе «Шиномонтаж»');
  const ws = await call('/v2/wo/' + W1); ok(ws.lines.some(l => l.wh_name && l.wh_name.startsWith('Шиномонтаж')) && ws.lines.some(l => l.wh_name === wh0.rows.find(w => w.is_main).name), 'в наряде видно склад каждой строки');
  const archBad = await call('/v2/wh/' + w2.id + '/archive', { body: {} }); ok(archBad.ok === false, 'архив склада с остатком запрещён: ' + archBad.error);
  const mainBad = await call('/v2/wh/' + wh0.main + '/archive', { body: {} }); ok(mainBad.ok === false, 'основной в архив нельзя: ' + mainBad.error);
  const locArchBad = await call('/v2/loc/' + c1.id + '/archive', { body: {} }); ok(locArchBad.ok === false, 'место с остатком в архив нельзя: ' + locArchBad.error);
  // closing a work order writes off from the reserved warehouses
  const cl = await call('/v2/wo/' + W1 + '/close', { body: { client: 'Тест Т.', works: [{ name: 'Работа', price: 500 }] } }); ok(cl.ok && cl.written === 2, 'наряд закрыт, списано ' + cl.written + ', акт ' + (cl.act && cl.act.number) + (cl.error ? ' ' + cl.error : ''));
  const sAfter = await call('/v2/items/' + Ci.id + '/stocks'); ok(sAfter.rows.find(r => r.wh_id === w2.id).qty === 2 && sAfter.rows.find(r => r.wh_id === wh0.main).qty === (Ci.qty - 4 - 3) && sAfter.total === Ci.qty - 5, 'списание с обоих складов по резервам; итог ' + sAfter.total);
  const v = await (await fetch('http://127.0.0.1:' + PORT + '/sto/api/acc/ledger/verify')).json(); ok(v.ok, 'ledger/verify ok=' + v.ok);
  // write-off without a warehouse: main by default -> others; with a post
  await call('/v2/wh-defaults', { body: { scope: 'post', ref: '1', whId: w2.id } });
  const wA = await call('/writeoff', { body: { itemId: A.id, qty: 3, postId: 1 } }); ok(wA.ok && wA.warehouses.length === 1 && wA.warehouses[0].id === w2.id, 'списание: склад по умолчанию у поста → Шиномонтаж');
  const wB = await call('/writeoff', { body: { itemId: A.id, qty: 4 } }); ok(wB.ok && wB.warehouses[0].id === wh0.main, 'списание без склада → основной');
  const wC = await call('/writeoff', { body: { itemId: A.id, qty: 1, warehouseId: w2.id } }); ok(wC.ok, 'списание с явным складом');
  const wD = await call('/writeoff', { body: { itemId: A.id, qty: 2, warehouseId: w2.id } }); ok(wD.ok === false, 'на складе нет — ошибка: ' + wD.error);
  // stocktaking by warehouse
  const inv = await call('/v2/inv', { body: { scope: 'all', warehouseId: w2.id, title: 'тест склада' } }); ok(inv.ok && inv.lines >= 2, 'инвентаризация по складу: позиций ' + inv.lines);
  const ig = await call('/v2/inv/' + inv.id); ok(ig.inv.wh_id === w2.id && ig.lines.every(l => l.expected >= 0), 'ожидаемое берётся со склада');
  const L = ig.lines.find(l => l.id && l.article === Bi.article); await call('/v2/inv/' + inv.id + '/count', { body: { lineId: L.id, counted: L.expected - 1 } });
  const mainBefore = (await call('/v2/items/' + Bi.id + '/stocks')).rows.find(r => r.wh_id === wh0.main).qty;
  const ic = await call('/v2/inv/' + inv.id + '/close', { body: {} }); ok(ic.ok && ic.corrected === 1 && ic.short_sum > 0, 'инвентаризация закрыта, недостача ' + ic.short_sum);
  const sB = await call('/v2/items/' + Bi.id + '/stocks'); ok(sB.rows.find(r => r.wh_id === w2.id).qty === L.expected - 1 && sB.rows.find(r => r.wh_id === wh0.main).qty === mainBefore, 'исправлен только склад инвентаризации');
  const v2 = await (await fetch('http://127.0.0.1:' + PORT + '/sto/api/acc/ledger/verify')).json(); ok(v2.ok, 'ledger/verify после инвентаризации ok=' + v2.ok);
  // auto-order: minimum per warehouse
  const sv = await call('/v2/settings', { body: { auto_scope: 'warehouse' } }); ok(sv.settings.auto_scope === 'warehouse', 'режим автозаказа «по складам»');
  const sA = (await call('/v2/items/' + A.id + '/stocks')).rows.find(r => r.wh_id === w2.id);
  await call('/v2/items/' + A.id + '/min', { body: { whId: w2.id, min: sA.qty + 5 } });
  const low = await call('/v2/low'); ok(low.rows.some(r => r.id === A.id && r.wh_id === w2.id && r.min_qty === sA.qty + 5), 'в «на исходе» позиция по складу «Шиномонтаж»');
  const pl = await call('/v2/auto/plan'); ok(pl.plan.length > 0 && pl.plan.every(x => x.wh_id), 'план автозаказа по складам: у каждой строки склад (' + pl.plan.length + ')');
  await call('/v2/settings', { body: { auto_scope: 'total' } }); await call('/v2/items/' + A.id + '/min', { body: { whId: w2.id, min: 0 } });
  const lowT = await call('/v2/low'); ok(!lowT.rows.some(r => r.id === A.id && r.wh_id === w2.id), 'в общем режиме склад не учитывается');
  // stock return and archive
  const left = (await call('/v2/wh')).rows.find(w => w.id === w2.id);
  const back = (await call('/v2/items/' + A.id + '/stocks')).rows.find(r => r.wh_id === w2.id);
  const lines = [];
  for (const it of [A, Bi, Ci]) { const q = (await call('/v2/items/' + it.id + '/stocks')).rows.find(r => r.wh_id === w2.id); if (q && q.qty > 0) lines.push({ itemId: it.id, qty: q.qty }); }
  const tb = await call('/v2/transfers', { body: { fromWh: w2.id, toWh: wh0.main, comment: 'возврат', lines } }); ok(tb.ok, 'возврат остатков на основной: ' + (tb.error || tb.number));
  const ar = await call('/v2/wh/' + w2.id + '/archive', { body: {} }); ok(ar.ok, 'склад без остатка архивируется ' + (ar.error || ''));
  ok(Math.abs((await sumWh()) - (await call('/stats')).qty) < 0.01, 'в конце: сумма по складам = общий итог');
})();
