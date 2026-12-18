'use strict';
// Demo data "СТО Демо": goods groups, cross-references, default masters and skills, custom works, operations by articles. Safe to re-run.
const d = n => { const x = new Date(); x.setDate(x.getDate() - n); return x.toISOString().slice(0, 10); };

async function seed(ctx, t) {
  const db = ctx.db, cat = ctx.api.cat, W = ctx.api.wo.works, out = { goods: 0, crosses: 0, works: 0, ops: 0 };
  const one = (s, ...a) => db.prepare(s).get(...a), run = (s, ...a) => db.prepare(s).run(...a);
  // ----- goods: group and unit for items without a group; a few more items
  for (const [art, brand, grp, unit] of [['OC 90', 'MAHLE', 'Фильтр масляный', 'шт'], ['LX 1006', 'KNECHT', 'Фильтр воздушный', 'шт'], ['5W40 4L', 'Castrol', 'Масло моторное', 'шт'], ['K015578XS', 'Gates', 'Ремень ГРМ', 'шт'], ['AMD.SS1', 'AMD', 'Стойка стабилизатора', 'шт'], ['205/55R16', 'Nokian', 'Шины и диски', 'шт']])
    out.goods += run("UPDATE sto_parts_items SET category=?, unit=? WHERE tenant_id=? AND article=? AND brand=? AND category=''", grp, unit, t, art, brand).changes;
  for (const g of ['Шины и диски', 'Химия и автокосметика', 'Расходники мастерской']) cat.goods.addGroup(t, g);
  const ex = (a, b) => one('SELECT id FROM sto_parts_items WHERE tenant_id=? AND article=? AND brand=?', t, a, b);
  for (const it of [{ article: 'WS-1', brand: 'Valeo', name: 'Омыватель стекла зимний -25, 4 л', group: 'Химия и автокосметика', unit: 'шт', buyPrice: 190, sellPrice: 340, minQty: 4 }, { article: 'MG-5', brand: 'Liqui Moly', name: 'Очиститель тормозов 500 мл', group: 'Расходники мастерской', unit: 'шт', buyPrice: 260, sellPrice: 450, minQty: 3 }, { article: 'TR-10', brand: 'Dr.Marcus', name: 'Герметик силиконовый, 85 г', group: 'Расходники мастерской', unit: 'шт', buyPrice: 210, sellPrice: 380 }])
    if (!ex(it.article, it.brand)) { const r = cat.goods.save(t, it); if (r.ok) out.goods++; }
  // ----- cross-references: real ones from the ALPARTA catalog for several filters; skipped if the catalog is unavailable
  try {
    const rows = db.prepare("SELECT id,article,brand FROM sto_parts_items WHERE tenant_id=? AND archived=0 AND category IN ('Фильтр масляный','Фильтр воздушный','Фильтр салона') AND NOT EXISTS (SELECT 1 FROM sto_cat_crosses c WHERE c.item_id=sto_parts_items.id) ORDER BY qty DESC LIMIT 14").all(t);
    for (const r of rows) {
      let c; try { c = await ctx.api.parts.searchCatalog(r.article, { brand: r.brand, analogsLimit: 6, applLimit: 1 }); } catch { continue; }
      for (const a of (c.analogs || []).slice(0, 3)) { if (a.number && a.brand && a.brand !== r.brand) { const x = cat.goods.addCross(t, r.id, { article: a.number, brand: a.brand }); if (x.ok) out.crosses++; } }
    }
  } catch (e) { out.crossErr = e.message; }
  // ----- works: default skills and masters by group
  const masters = W.masters(t, true), M = n => (masters.find(m => m.name.startsWith(n)) || {}).id;
  const plan = [['Сергей', ['Двигатель', 'ГРМ и навесное', 'ТО и обслуживание', 'Топливная система', 'Охлаждение и отопление', 'Выпускная система']], ['Михаил', ['Ходовая (подвеска)', 'Тормозная система', 'Рулевое управление']], ['Андрей', ['Электрика и электроника', 'Диагностика', 'Кондиционер']], ['Виктор', ['Рулевое управление', 'Привод и трансмиссия', 'Сцепление и КПП']], ['Денис', ['Шины и колёса']]];
  W.addGroup(t, 'Мойка и химчистка');
  const own = [['Мойка двигателя', 'Мойка и химчистка', 0.7, 1200], ['Химчистка салона (комплекс)', 'Мойка и химчистка', 3, 6500], ['Полировка фар (комплект)', 'Кузов и прочее', 1.2, 2400], ['Антикор арок (комплект)', 'Кузов и прочее', 2.5, 5200]];
  for (const [n, g, h, p] of own) if (!db.prepare('SELECT 1 FROM sto_wo_norms WHERE tenant_id=? AND name=? AND make=\'\'').get(t, n)) { const r = W.save(t, { name: n, grp: g, hours: h, fixedPrice: p, classes: [], masterIds: [] }); if (r.ok) out.works++; }
  const byGroup = {};
  for (const [nm, groups] of plan) { const id = M(nm); if (!id) continue; if (!W.skillsOf(t, id).length) W.setSkills(t, id, groups); for (const g of groups) (byGroup[g] = byGroup[g] || []).push(id); }
  byGroup['Мойка и химчистка'] = [M('Денис')].filter(Boolean); byGroup['Кузов и прочее'] = [M('Виктор')].filter(Boolean);
  const dm = db.prepare("SELECT n.id, n.grp FROM sto_wo_norms n WHERE n.tenant_id=? AND n.make='' AND n.active=1 AND NOT EXISTS (SELECT 1 FROM sto_wo_norm_masters x WHERE x.tenant_id=n.tenant_id AND x.norm_id=n.id)").all(t);
  for (const n of dm) { const ids = byGroup[n.grp]; if (ids && ids.length) W.setNormMasters(t, n.id, ids); }
  // fixed prices for popular works
  for (const [n, p] of [['Замена моторного масла и масляного фильтра', 800], ['Шиномонтаж (4 колеса, снятие-установка)', 2400], ['Замена салонного фильтра', 450], ['Замена воздушного фильтра', 350], ['Балансировка колеса (1 шт.)', 350]])
    run("UPDATE sto_wo_norms SET fixed_price=? WHERE tenant_id=? AND make='' AND name=? AND fixed_price=0", p, t, n);
  // ----- articles: "other income/expense" operations
  const A = cat.articles; A.init(t);
  if (!db.prepare("SELECT 1 FROM sto_acc_ops WHERE tenant_id=? AND comment LIKE '%(демо статьи)%'").get(t)) {
    const acc = ctx.api.acc.accounts(t), by = k => (acc.find(a => a.kind === k) || acc[0]).id;
    const ops = [['Сдача металлолома', 8400, 31, 'cash', 'Сдали лом, 168 кг', 'Приёмка металла'], ['Сдача металлолома', 6200, 11, 'cash', 'Сдали лом, 124 кг', 'Приёмка металла'], ['Сдача отработки и утиля (масло, АКБ, шины)', 1800, 17, 'cash', 'Отработка 90 л, 4 АКБ', 'Эко-Крым'],
      ['Аренда', 45000, 36, 'bank', 'Аренда помещения за месяц', ''], ['Аренда', 45000, 6, 'bank', 'Аренда помещения за месяц', ''], ['ЖКХ', 6300, 9, 'bank', 'Электричество и вода', ''], ['ЖКХ', 1450, 5, 'card', 'Интернет и телефон', ''],
      ['Вывоз мусора и утилизация', 3500, 25, 'cash', 'Клининг помещения', ''], ['Вывоз мусора и утилизация', 3500, 4, 'cash', 'Клининг помещения', ''], ['Хозтовары и канцелярия', 1240, 14, 'card', 'Ветошь, перчатки, моющее', ''], ['Реклама', 7000, 20, 'card', 'Реклама на карте и в соцсетях', ''],
      ['Эквайринг', 1380, 8, 'bank', 'Эквайринг за месяц', ''], ['Налоги и взносы ИП', 18000, 12, 'bank', 'Налог УСН за квартал', ''], ['Зарплата', 8000, 10, 'cash', 'Уборщица, за месяц', ''], ['Ремонт помещения и оборудования', 4600, 18, 'cash', 'Ремонт компрессора', '']];
    for (const [name, amount, ago, kind, comment, cp] of ops) {
      const c = db.prepare('SELECT * FROM sto_acc_categories WHERE tenant_id=? AND name=?').get(t, name); if (!c) continue;
      const link = ['60', '62'].includes(c.gl);
      const op = ctx.api.acc.addOperation(t, { type: c.type, amount, date: d(ago), account: by(kind), category: name, gl: c.gl, counterparty: link && cp ? cp : undefined, comment: comment + ' (демо статьи)', source: 'demo', demo: 1 });
      if (cp && !link) run('UPDATE sto_acc_ops SET cp_name=? WHERE id=?', cp, op.id); out.ops++;
    }
  }
  return out;
}
module.exports = { seed };
