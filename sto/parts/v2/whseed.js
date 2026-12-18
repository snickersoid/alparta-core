// Demo warehouses for "Demo STO (demo)": "Main" with zones "1st floor / 2nd floor" and "Tire shop", some goods in the second warehouse, one transfer.
// Idempotent: if the "Tire shop" warehouse already exists, does nothing.
module.exports = function seedWh(DB, C, V, t) {
  const W = C.W;
  if (!DB.prepare('SELECT 1 FROM sto_parts_items WHERE tenant_id=? LIMIT 1').get(t)) throw new Error('сначала загрузите демо-склад');
  if (DB.prepare("SELECT 1 FROM sto_parts_wh WHERE tenant_id=? AND archived=0 AND name='Шиномонтаж'").get(t)) return { ok: true, skipped: true };
  const main = W.mainWh(t); W.reconcile(t);
  DB.prepare("UPDATE sto_parts_wh SET name='Основной', note='Магазин и склад запчастей' WHERE id=?").run(main);
  const f1 = W.locSave(t, { whId: main, name: '1 этаж' }).id, f2 = W.locSave(t, { whId: main, name: '2 этаж' }).id;
  const zones = DB.prepare("SELECT id,name FROM sto_parts_loc WHERE tenant_id=? AND wh_id=? AND parent_id=0 AND archived=0 AND id NOT IN (?,?) ORDER BY name").all(t, main, f1, f2);
  zones.forEach((z, k) => DB.prepare('UPDATE sto_parts_loc SET parent_id=? WHERE id=?').run(k < Math.ceil(zones.length / 2) ? f1 : f2, z.id));
  const tire = W.whSave(t, { name: 'Шиномонтаж', note: 'Участок шиномонтажа: шины, диски, расходники', demo: 1 }).id;
  const s1 = W.locSave(t, { whId: tire, name: 'Стеллаж 1' }).id, s2 = W.locSave(t, { whId: tire, name: 'Стеллаж 2' }).id;
  const p1 = W.locSave(t, { whId: tire, parentId: s1, name: 'Полка 1' }).id, p2 = W.locSave(t, { whId: tire, parentId: s1, name: 'Полка 2' }).id, p3 = W.locSave(t, { whId: tire, parentId: s2, name: 'Полка 1' }).id;
  const cats = ['Шины и диски', 'Химия и автокосметика', 'Расходники мастерской', 'Щётка стеклоочистителя', 'Лампа', 'Антифриз', 'Масло трансмиссионное', 'Тормозная жидкость'];
  const items = DB.prepare(`SELECT * FROM sto_parts_items WHERE tenant_id=? AND archived=0 AND qty>=2 AND category IN (${cats.map(() => '?').join(',')}) ORDER BY category, id LIMIT 14`).all(t, ...cats);
  const locs = [p1, p2, p3, s2];
  const lines = items.map((it, k) => ({ itemId: it.id, qty: Math.max(1, Math.floor(it.qty / 2)), toLoc: locs[k % locs.length] }));
  let tr = null;
  if (lines.length) tr = W.transfer(t, { fromWh: main, toWh: tire, lines, comment: 'Демо: первичное пополнение участка шиномонтажа', demo: 1 });
  items.slice(0, 4).forEach(it => W.setMin(t, it.id, tire, 2));
  const posts = DB.prepare('SELECT id,name FROM sto_crm_posts WHERE tenant_id=? AND active=1 ORDER BY sort,id').all(t);
  if (posts[0]) W.setDefault(t, 'post', posts[0].id, main);
  if (posts[1]) W.setDefault(t, 'post', posts[1].id, tire);
  return { ok: true, main, tire, transfer: tr && tr.number, lines: lines.length };
};
