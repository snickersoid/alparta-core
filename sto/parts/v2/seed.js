// Demo parts v2 for "Demo STO (demo)": cells, work orders with reservations and "to order", stocktaking, settings. Everything is marked demo, re-running duplicates nothing.
module.exports = function seedV2(DB, C, V, t) {
  if (!DB.prepare('SELECT 1 FROM sto_parts_items WHERE tenant_id=? LIMIT 1').get(t)) throw new Error('сначала загрузите демо-склад (кнопка «демо-склад» в админке)');
  if (DB.prepare('SELECT 1 FROM sto_parts_wo WHERE tenant_id=? AND demo=1 LIMIT 1').get(t)) return { ok: true, skipped: true };
  V.saveSettings(t, { auto_mode: 'propose', prefer: 'balance', day_cost: 50 });
  const items = DB.prepare("SELECT * FROM sto_parts_items WHERE tenant_id=? AND archived=0 AND qty>=3 ORDER BY id LIMIT 60").all(t);
  const pick = i => items[i % items.length];
  const out = { cells: 0, wo: 0, inv: 0 };
  // running low: lower several items to the minimum (demo) so that auto-order has something to show
  const low = DB.prepare("SELECT id,min_qty FROM sto_parts_items WHERE tenant_id=? AND archived=0 AND min_qty>0 ORDER BY id LIMIT 6").all(t);
  for (const l of low) DB.prepare('UPDATE sto_parts_items SET qty=? WHERE id=?').run(Math.max(0, l.min_qty - 1), l.id);
  V.listCells(t); out.cells = DB.prepare('SELECT COUNT(*) c FROM sto_parts_cells WHERE tenant_id=?').get(t).c;
  const w1 = '1042', w2 = '1043';
  V.ensureWo(t, w1, { client: 'Иванов П. (демо)', car: 'Lada Vesta 2019', demo: 1 });
  V.addLine(t, w1, { itemId: pick(2).id, qty: 1, demo: 1 }); V.addLine(t, w1, { itemId: pick(7).id, qty: 2, demo: 1 });
  V.ensureWo(t, w2, { client: 'Смирнова А. (демо)', car: 'Kia Rio 2017', demo: 1 }); out.wo = 2;
  V.addLine(t, w2, { itemId: pick(11).id, qty: 1, demo: 1 });
  V.addLine(t, w2, { article: 'DEMO-4471', brand: 'DemoBrand', name: 'Рычаг подвески (под заказ, демо)', qty: 1, buy: 3200, supplierId: (DB.prepare("SELECT id FROM sto_parts_suppliers WHERE tenant_id=? ORDER BY id LIMIT 1").get(t) || {}).id, supplier: 'Автосклад Демо', days: 2, demo: 1 });
  const inv = V.invStart(t, { title: 'Демо: инвентаризация ряда A', scope: 'cell', value: 'A', demo: 1 }); out.inv = 1;
  const lines = DB.prepare('SELECT id, expected FROM sto_parts_inv_lines WHERE inv_id=? LIMIT 12').all(inv.id);
  lines.forEach((l, k) => V.invCount(t, inv.id, l.id, k === 3 ? l.expected - 1 : k === 7 ? l.expected + 2 : l.expected));
  return { ok: true, ...out, inv: inv.id };
};
