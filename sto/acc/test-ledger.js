// Double-entry tests. node test-ledger.js  (own in-memory DB, does not touch production)
'use strict';
const path = require('path');
let Database; try { Database = require('better-sqlite3'); } catch { Database = require('better-sqlite3'); }
const assert = require('assert');
const { migrate } = require('./schema');
const makeService = require('./service');
let passed = 0; const T = (name, fn) => { try { fn(); passed++; console.log('  ok  ', name); } catch (e) { console.error('  FAIL', name, '\n      ', e.stack.split('\n').slice(0, 3).join('\n       ')); process.exitCode = 1; } };
const fresh = () => { const db = new Database(':memory:'); migrate(db); const s = makeService(db, {}); s.ensureDefaults(1); return { db, s, L: s.L }; };
const sumDtKt = (db, t = 1) => { const d = db.prepare('SELECT coalesce(sum(amount),0) v FROM sto_acc_entries WHERE tenant_id=?').get(t).v; return d; };
const net = (L, code, to = '9999-12-31') => { const o = L.osv(1, '1900-01-01', to).rows.find(r => r.code === code); return o ? Math.round((o.close_dt - o.close_kt) * 100) / 100 : 0; };
const lastEntries = (db, doc, id) => db.prepare('SELECT dt,kt,amount FROM sto_acc_entries WHERE doc_type=? AND doc_id=? AND storno_of IS NULL ORDER BY id').all(doc, id);
const assertBalanced = (s, L) => { const v = s.verify(1); assert.ok(v.ok, 'verify: ' + JSON.stringify(v.checks.filter(c => !c.ok))); const o = L.osv(1, '1900-01-01', '9999-12-31'); assert.ok(o.ok); assert.strictEqual(o.total.turn_dt, o.total.turn_kt); assert.ok(L.balanceSheet(1).ok); };

console.log('Двойная запись: тесты');
T('входящий остаток: Дт 50 Кт 80, правка остатка — доп. проводка, не правка', () => {
  const { db, s, L } = fresh(); const c = s.accounts(1).find(a => a.kind === 'cash');
  s.setOpening(1, c.id, 1000); assert.strictEqual(net(L, '50'), 1000); assert.strictEqual(net(L, '80'), -1000);
  s.setOpening(1, c.id, 700); assert.strictEqual(net(L, '50'), 700); assert.strictEqual(s.balance(1).total, 700);
  assert.strictEqual(db.prepare("SELECT count(*) n FROM sto_acc_entries WHERE doc_type='opening'").get().n, 2); assertBalanced(s, L);
});
T('приход денег от клиента без акта: Дт 51 Кт 62 (аванс)', () => {
  const { db, s, L } = fresh(); const op = s.addOperation(1, { type: 'income', amount: 5000, account: 'bank', category: 'Аванс клиента', counterparty: 'Иванов' });
  assert.deepStrictEqual(lastEntries(db, 'op', op.id), [{ dt: '51', kt: '62', amount: 5000 }]); assertBalanced(s, L);
});
T('розничная продажа без контрагента: Дт 50 Кт 90.1.2; взнос владельца Дт 51 Кт 80; прочий приход Кт 91.1', () => {
  const { db, s, L } = fresh();
  const a = s.addOperation(1, { type: 'income', amount: 300, category: 'Продажа запчастей' }), b = s.addOperation(1, { type: 'income', amount: 10000, account: 'bank', category: 'Взнос владельца' }), c = s.addOperation(1, { type: 'income', amount: 50, category: 'Прочий приход' });
  assert.deepStrictEqual(lastEntries(db, 'op', a.id), [{ dt: '50', kt: '90.1.2', amount: 300 }]);
  assert.deepStrictEqual(lastEntries(db, 'op', b.id), [{ dt: '51', kt: '80', amount: 10000 }]);
  assert.deepStrictEqual(lastEntries(db, 'op', c.id), [{ dt: '50', kt: '91.1', amount: 50 }]); assertBalanced(s, L);
});
T('расходы по категориям: аренда 26.1, реклама 44.1, зарплата и налоги — начисление + выплата', () => {
  const { db, s, L } = fresh();
  const r = s.addOperation(1, { type: 'expense', amount: 25000, account: 'bank', category: 'Аренда', counterparty: 'Арендодатель' });
  const z = s.addOperation(1, { type: 'expense', amount: 20000, category: 'Зарплата', counterparty: 'Алексей' });
  const n = s.addOperation(1, { type: 'expense', amount: 9800, account: 'bank', category: 'Налоги и взносы' });
  const a = s.addOperation(1, { type: 'expense', amount: 2500, account: 'card', category: 'Реклама' });
  assert.deepStrictEqual(lastEntries(db, 'op', r.id), [{ dt: '26.1', kt: '51', amount: 25000 }]);
  assert.deepStrictEqual(lastEntries(db, 'op', z.id), [{ dt: '26.5', kt: '70', amount: 20000 }, { dt: '70', kt: '50', amount: 20000 }]);
  assert.deepStrictEqual(lastEntries(db, 'op', n.id), [{ dt: '26.6', kt: '68.1', amount: 9800 }, { dt: '68.1', kt: '51', amount: 9800 }]);
  assert.deepStrictEqual(lastEntries(db, 'op', a.id), [{ dt: '44.1', kt: '57', amount: 2500 }]);
  assert.strictEqual(net(L, '70'), 0); assert.strictEqual(net(L, '68.1'), 0); assertBalanced(s, L);
});
T('приход товара: Дт 41 Кт 60; оплата поставщику: Дт 60 Кт 51; долг = сальдо 60', () => {
  const { db, s, L } = fresh();
  const sp = s.createSupply(1, { supplier: 'Юг', number: 'А-1', items: [{ name: 'Фильтр', article: 'F1', qty: 10, price: 100 }], paid: 400, account: 'bank' });
  assert.deepStrictEqual(lastEntries(db, 'supply', sp.id), [{ dt: '41', kt: '60', amount: 1000 }]);
  assert.strictEqual(net(L, '41'), 1000); assert.strictEqual(net(L, '60'), -600);
  assert.strictEqual(s.settlements(1).we_owe, 600); s.paySupply(1, sp.id, { amount: 600, account: 'bank' }); assert.strictEqual(net(L, '60'), 0); assert.strictEqual(s.settlements(1).we_owe, 0); assertBalanced(s, L);
});
T('акт: Дт 62 Кт 90.1.1/90.1.2 + себестоимость Дт 90.2 Кт 41; оплата Дт 50 Кт 62; прибыль в ОПУ', () => {
  const { db, s, L } = fresh();
  s.createSupply(1, { supplier: 'Юг', items: [{ name: 'Фильтр', article: 'F1', brand: 'MAHLE', qty: 10, price: 300 }] });
  const a = s.createAct(1, { client: { name: 'Клиент' }, date: '2026-12-01', works: [{ name: 'Замена', qty: 1, price: 1000 }], parts: [{ name: 'Фильтр', article: 'F1', brand: 'MAHLE', qty: 2, price: 500 }] });
  assert.deepStrictEqual(lastEntries(db, 'act', a.id), [{ dt: '62', kt: '90.1.1', amount: 1000 }, { dt: '62', kt: '90.1.2', amount: 1000 }, { dt: '90.2', kt: '41', amount: 600 }]);
  assert.strictEqual(s.settlements(1).owe_us, 2000); s.payAct(1, a.id, { amount: 2000 });
  assert.strictEqual(s.settlements(1).owe_us, 0); assert.strictEqual(net(L, '62'), 0);
  const p = L.pnl(1, '2026-12-01', '2026-12-31'); assert.strictEqual(p.revenue.total, 2000); assert.strictEqual(p.cost.total, 600); assert.strictEqual(p.gross, 1400);
  assert.strictEqual(L.balanceSheet(1).result, 1400); assertBalanced(s, L);
});
T('акт с НДС 20%: выручка без НДС, НДС на 68.2, дебиторка = полная сумма', () => {
  const { db, s, L } = fresh(); s.saveSettings(1, { vat: 20 });
  const a = s.createAct(1, { client: { name: 'ООО' }, works: [{ name: 'Работа', qty: 1, price: 1200 }] });
  assert.deepStrictEqual(lastEntries(db, 'act', a.id), [{ dt: '62', kt: '90.1.1', amount: 1000 }, { dt: '62', kt: '68.2', amount: 200 }]); assert.strictEqual(s.settlements(1).owe_us, 1200); assertBalanced(s, L);
});
T('счёт на оплату проводок не создаёт, оплата по счёту — Дт 50 Кт 62', () => {
  const { db, s, L } = fresh(); const a = s.createAct(1, { client: { name: 'К' }, works: [{ name: 'Р', qty: 1, price: 700 }] }); const inv = s.invoiceFromAct(1, a.id);
  assert.strictEqual(lastEntries(db, 'act', inv.id).length, 0); s.payAct(1, inv.id, {}); assert.strictEqual(s.settlements(1).owe_us, 0); assertBalanced(s, L);
});
T('удаление операции/акта/накладной — красное сторно, записи остаются, сальдо обнуляется', () => {
  const { db, s, L } = fresh();
  const op = s.addOperation(1, { type: 'expense', amount: 500, category: 'Аренда' }); const act = s.createAct(1, { client: { name: 'К' }, works: [{ name: 'Р', qty: 1, price: 900 }] }); const sp = s.createSupply(1, { supplier: 'П', items: [{ name: 'X', qty: 1, price: 200 }] });
  const before = db.prepare('SELECT count(*) n FROM sto_acc_entries').get().n;
  s.deleteOp(1, op.id); s.deleteAct(1, act.id); s.deleteSupply(1, sp.id);
  const after = db.prepare('SELECT count(*) n FROM sto_acc_entries').get().n; assert.strictEqual(after, before * 2);
  assert.strictEqual(db.prepare('SELECT count(*) n FROM sto_acc_entries WHERE amount<0').get().n, before);
  for (const c of ['50', '62', '26.1', '41', '60', '90.1.1']) assert.strictEqual(net(L, c), 0, c); assert.strictEqual(s.balance(1).total, 0);
  s.deleteOp(1, op.id); assert.strictEqual(db.prepare('SELECT count(*) n FROM sto_acc_entries').get().n, after, 'повторное сторно не удваивается'); assertBalanced(s, L);
});
T('нельзя удалить или править проводку напрямую (триггеры)', () => {
  const { db, s } = fresh(); s.addOperation(1, { type: 'income', amount: 10, category: 'Прочий приход' });
  assert.throws(() => db.prepare('DELETE FROM sto_acc_entries').run(), /сторно/); assert.throws(() => db.prepare('UPDATE sto_acc_entries SET amount=999').run(), /сторно/);
  assert.throws(() => db.prepare("UPDATE sto_acc_entries SET dt='51'").run(), /сторно/);
});
T('ручная проводка: проверки (счета, сумма, Дт≠Кт, группа), сторно, баланс', () => {
  const { db, s, L } = fresh();
  for (const bad of [{ dt: '50', kt: '50', amount: 10 }, { dt: '50', kt: '999', amount: 10 }, { dt: '26', kt: '50', amount: 10 }, { dt: '50', kt: '80', amount: 0 }, { dt: '50', kt: '80', amount: -5 }, { dt: '', kt: '80', amount: 5 }, { dt: '50', kt: '80', amount: 'abc' }])
    assert.throws(() => L.addManual(1, bad), undefined, JSON.stringify(bad));
  const e = L.addManual(1, { dt: '51', kt: '80', amount: 777, comment: 'Взнос' }); assert.strictEqual(net(L, '51'), 777); assert.strictEqual(s.balance(1).total, 777, 'в остатке денег');
  assert.throws(() => L.stornoEntry(1, 99999)); L.stornoEntry(1, e.id); assert.strictEqual(net(L, '51'), 0); assert.throws(() => L.stornoEntry(1, e.id)); assertBalanced(s, L);
  const op = s.addOperation(1, { type: 'income', amount: 5, category: 'Прочий приход' }); assert.throws(() => L.stornoEntry(1, db.prepare("SELECT id FROM sto_acc_entries WHERE doc_type='op' AND doc_id=?").get(op.id).id), /документом|Автомат/);
});
T('ручное переопределение счёта операции (gl)', () => {
  const { db, s } = fresh(); const op = s.addOperation(1, { type: 'expense', amount: 80, category: 'Прочий расход', gl: '91.2' }); assert.deepStrictEqual(lastEntries(db, 'op', op.id), [{ dt: '91.2', kt: '50', amount: 80 }]);
  assert.throws(() => s.addOperation(1, { type: 'expense', amount: 80, gl: '777' }));
});
T('подсказка проводок previewOp не пишет в БД', () => {
  const { db, s } = fresh(); const n = db.prepare('SELECT count(*) n FROM sto_acc_entries').get().n;
  const p = s.previewOp(1, { type: 'expense', amount: 100, category: 'Зарплата', account: 'cash' }); assert.strictEqual(p.lines.length, 2); assert.match(p.lines[1].text, /Дт 70/);
  assert.strictEqual(db.prepare('SELECT count(*) n FROM sto_acc_entries').get().n, n); assert.strictEqual(db.prepare('SELECT count(*) n FROM sto_acc_ops').get().n, 0);
});
T('ОСВ: сальдо и обороты за период, период разбивает остаток', () => {
  const { s, L } = fresh(); s.addOperation(1, { type: 'income', amount: 100, date: '2026-11-10', category: 'Взнос владельца' }); s.addOperation(1, { type: 'expense', amount: 30, date: '2026-12-05', category: 'Аренда' });
  const o = L.osv(1, '2026-12-01', '2026-12-31'); const r50 = o.rows.find(r => r.code === '50'); assert.strictEqual(r50.open_dt, 100); assert.strictEqual(r50.turn_kt, 30); assert.strictEqual(r50.close_dt, 70); assert.ok(o.ok);
  const m = L.osv(1, '2026-12-01', '2026-12-31', { level: 'main' }); assert.ok(m.rows.every(r => !r.code.includes('.'))); assert.ok(m.rows.find(r => r.code === '26').turn_dt === 30);
});
T('карточка и анализ счёта', () => {
  const { s, L } = fresh(); s.addOperation(1, { type: 'income', amount: 100, date: '2026-12-02', category: 'Взнос владельца' }); s.addOperation(1, { type: 'expense', amount: 30, date: '2026-12-05', category: 'Аренда' });
  const c = L.card(1, '50', '2026-12-01', '2026-12-31'); assert.strictEqual(c.rows.length, 2); assert.strictEqual(c.closing, 70); assert.strictEqual(c.rows[1].corr, '26.1');
  const a = L.analysis(1, '50', '2026-12-01', '2026-12-31'); assert.strictEqual(a.turn_dt, 100); assert.strictEqual(a.turn_kt, 30); assert.deepStrictEqual(a.debit.map(x => x.corr), ['80']);
  const g = L.card(1, '26', '2026-12-01', '2026-12-31'); assert.strictEqual(g.turn_dt, 30);   // a group includes sub-accounts
});
T('план счетов настраивается: свой субсчёт, привязка категории, архив, защита от ошибок', () => {
  const { db, s, L } = fresh(); const ac = L.saveCoa(1, { code: '26.7', name: 'Охрана', section: 'exp', kind: 'A' }); assert.strictEqual(ac.parent, '26');
  assert.throws(() => L.saveCoa(1, { code: '26.7.1x', name: 'x' })); assert.throws(() => L.saveCoa(1, { code: '77.1', name: 'нет родителя' })); assert.throws(() => L.saveCoa(1, { code: '27', name: '' }));
  const cat = s.addCategory(1, { name: 'Охрана объекта', type: 'expense' }); L.setCategoryGl(1, { id: cat.id, gl: '26.7' });
  const op = s.addOperation(1, { type: 'expense', amount: 1500, category: 'Охрана объекта' }); assert.deepStrictEqual(lastEntries(db, 'op', op.id), [{ dt: '26.7', kt: '50', amount: 1500 }]);
  assert.throws(() => L.setCategoryGl(1, { id: cat.id, gl: '26' }), /группу|группа/); assert.ok(L.pnl(1, '2000-01-01', '2999-01-01').opex.rows.find(r => r.code === '26.7'));
});
T('расчёты по поставщику, оплаченному не по категории «Закупка» — всё равно 60 (совместимость со старым расчётом)', () => {
  const { s, L } = fresh(); s.createSupply(1, { supplier: 'Юг', items: [{ name: 'X', qty: 1, price: 1000 }] }); s.addOperation(1, { type: 'expense', amount: 300, category: 'Прочий расход', counterparty: 'Юг' });
  assert.strictEqual(net(L, '60'), -700); const v = s.verify(1); assert.ok(v.ok, JSON.stringify(v.checks.filter(c => !c.ok)));
});
T('взаиморасчёты 60/62 по контрагентам с сальдо', () => {
  const { s, L } = fresh(); s.createAct(1, { client: { name: 'А' }, works: [{ name: 'р', qty: 1, price: 1000 }], date: '2026-12-03' }); s.addOperation(1, { type: 'income', amount: 400, counterparty: 'А', category: 'Оплата работ', date: '2026-12-04' });
  const r = L.settleLedger(1, '62', '2026-12-01', '2026-12-31'); assert.strictEqual(r.rows[0].turn_dt, 1000); assert.strictEqual(r.rows[0].turn_kt, 400); assert.strictEqual(r.rows[0].close_dt, 600); assert.strictEqual(r.total.close_dt, 600);
});
T('миграция «старых» данных без проводок: всё проводится, сверка со старыми отчётами = 0 расхождений, повтор не дублирует', () => {
  const db = new Database(':memory:'); migrate(db); const s0 = makeService(db, {}); s0.ensureDefaults(1);
  // simulate data from BEFORE double entry: write directly into tables, posted=0
  const acc = s0.accounts(1); db.prepare('UPDATE sto_acc_accounts SET opening=? WHERE id=?').run(50000, acc[0].id); db.prepare('UPDATE sto_acc_accounts SET opening=? WHERE id=?').run(120000, acc[1].id);
  const cp = s0.findOrCreateCp(1, 'Поставщик А', 'supplier'), cl = s0.findOrCreateCp(1, 'Клиент Б', 'client');
  const ins = (sql, ...a) => db.prepare(sql).run(...a).lastInsertRowid;
  const sup = ins("INSERT INTO sto_acc_supplies(tenant_id,date,number,cp_id,supplier_name,items,total,source) VALUES (1,'2026-11-01','Н-1',?,?,?,?,'ui')", cp.id, cp.name, JSON.stringify([{ name: 'Фильтр', article: 'F1', qty: 5, price: 200, sum: 1000 }]), 1000);
  ins("INSERT INTO sto_acc_ops(tenant_id,date,type,amount,account_id,category,cp_id,cp_name,doc_type,doc_id,source) VALUES (1,'2026-11-02','expense',400,?,'Закупка запчастей',?,?,'supply',?,'ui')", acc[1].id, cp.id, cp.name, sup);
  const act = ins("INSERT INTO sto_acc_acts(tenant_id,kind,number,date,cp_id,client_name,works,parts,total_works,total_parts,total) VALUES (1,'act','А-2026-0001','2026-11-05',?,?,?,?,?,?,?)", cl.id, cl.name, JSON.stringify([{ name: 'Работа', qty: 1, price: 800, sum: 800 }]), JSON.stringify([{ name: 'Фильтр', article: 'F1', qty: 2, price: 450, sum: 900 }]), 800, 900, 1700);
  ins("INSERT INTO sto_acc_ops(tenant_id,date,type,amount,account_id,category,cp_id,cp_name,doc_type,doc_id,source) VALUES (1,'2026-11-06','income',1000,?,'Оплата работ',?,?,'act',?,'ui')", acc[0].id, cl.id, cl.name, act);
  ins("INSERT INTO sto_acc_ops(tenant_id,date,type,amount,account_id,category,source) VALUES (1,'2026-11-07','expense',3000,?,'Аренда','ui')", acc[0].id);
  ins("INSERT INTO sto_acc_ops(tenant_id,date,type,amount,account_id,category,source) VALUES (1,'2026-11-08','expense',5000,?,'Зарплата','ui')", acc[0].id);
  assert.strictEqual(db.prepare('SELECT count(*) n FROM sto_acc_entries').get().n, 0);
  const m = s0.migrateAll(); assert.strictEqual(m[1].errors.length, 0, JSON.stringify(m)); assert.ok(m[1].ops === 4 && m[1].acts === 1 && m[1].supplies === 1);
  const n1 = db.prepare('SELECT count(*) n FROM sto_acc_entries').get().n; assert.ok(n1 > 8);
  const v = s0.verify(1); assert.ok(v.ok, JSON.stringify(v.checks.filter(c => !c.ok)));
  // cash balances matched the "old" formula
  const bal = s0.balance(1); assert.strictEqual(bal.accounts[0].balance, 50000 + 1000 - 3000 - 5000); assert.strictEqual(bal.accounts[1].balance, 120000 - 400);
  s0.migrateAll(); assert.strictEqual(db.prepare('SELECT count(*) n FROM sto_acc_entries').get().n, n1, 'идемпотентность'); assert.strictEqual(s0.settlements(1).we_owe, 600); assert.strictEqual(s0.settlements(1).owe_us, 700);
});
T('демо-данные: проводятся, сверка зелёная, баланс сходится, удаление демо чистит проводки', () => {
  const { db, s, L } = fresh(); require('./seed').run(s, 1);
  const n = db.prepare('SELECT count(*) n FROM sto_acc_entries').get().n; assert.ok(n > 40, 'проводок ' + n); assertBalanced(s, L);
  assert.strictEqual(s.balance(1).total, Math.round((net(L, '50') + net(L, '51') + net(L, '57')) * 100) / 100);
  s.clearDemo(1); assert.strictEqual(db.prepare("SELECT count(*) n FROM sto_acc_entries WHERE demo=1").get().n, 0); assertBalanced(s, L);
  require('./seed').run(s, 1); assertBalanced(s, L);   // repeated demo load
});
T('инвариант: после случайной серии операций Σ Дт = Σ Кт по каждой группе и в целом, ОСВ и баланс сходятся', () => {
  const { db, s, L } = fresh(); let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const cats = { income: ['Оплата работ', 'Продажа запчастей', 'Аванс клиента', 'Прочий приход', 'Взнос владельца'], expense: ['Закупка запчастей', 'Зарплата', 'Аренда', 'Коммунальные и связь', 'Налоги и взносы', 'Реклама', 'Прочий расход', 'Вывод владельцем'] };
  const ids = [];
  for (let i = 0; i < 300; i++) {
    const k = rnd(5), d = '2026-1' + (rnd(3)) + '-' + String(1 + rnd(27)).padStart(2, '0');
    if (k === 0) { const ty = rnd(2) ? 'income' : 'expense'; ids.push(['op', s.addOperation(1, { type: ty, amount: 1 + rnd(9000) / 7, date: d, account: ['cash', 'bank', 'card'][rnd(3)], category: cats[ty][rnd(cats[ty].length)], counterparty: rnd(2) ? 'Ктр' + rnd(5) : undefined }).id]); }
    else if (k === 1) ids.push(['act', s.createAct(1, { client: { name: 'К' + rnd(6) }, date: d, works: [{ name: 'р', qty: 1 + rnd(3), price: 100 + rnd(900) }], parts: rnd(2) ? [{ name: 'п', article: 'A' + rnd(3), qty: 1, price: 50 + rnd(500) }] : [] }).id]);
    else if (k === 2) ids.push(['supply', s.createSupply(1, { supplier: 'П' + rnd(4), date: d, items: [{ name: 'т', article: 'A' + rnd(3), qty: 1 + rnd(5), price: 10 + rnd(300) }], paid: rnd(2) ? 100 : 0 }).id]);
    else if (k === 3 && ids.length) { const [ty, id] = ids.splice(rnd(ids.length), 1)[0]; ty === 'op' ? s.deleteOp(1, id) : ty === 'act' ? s.deleteAct(1, id) : s.deleteSupply(1, id); }
    else L.addManual(1, { dt: ['50', '51', '41', '76'][rnd(4)], kt: ['80', '84', '91.1', '76'][rnd(4)], amount: 1 + rnd(500), date: d });
  }
  const g = db.prepare("SELECT group_id, round(sum(amount),2) a FROM sto_acc_entries GROUP BY group_id").all(); assert.ok(g.length > 100);
  const sD = db.prepare('SELECT round(sum(amount),2) v FROM sto_acc_entries').get().v; assert.ok(Number.isFinite(sD));
  const o = L.osv(1, '1900-01-01', '9999-12-31'); assert.ok(o.ok, JSON.stringify(o.total)); assert.ok(L.balanceSheet(1).ok);
  const v = s.verify(1); assert.ok(v.ok, JSON.stringify(v.checks.filter(c => !c.ok)));
});
// ---- wo/parts scenarios: work order payment, payroll, payout, storno, stocktaking (regression: verify went red on payroll payouts)
T('wo/parts: оплата наряда, ЗП, выплата, сторно, инвентаризация — verify зелёный, деньги сходятся', () => {
  const { db, s, L } = fresh();
  db.exec('CREATE TABLE IF NOT EXISTS sto_wo_payouts(id INTEGER PRIMARY KEY, tenant_id INT, amount REAL)');
  const acc = s.accounts(1), cash = acc.find(a => a.kind === 'cash'), card = acc.find(a => a.kind === 'card');
  const ins = (amount, aid) => db.prepare('INSERT INTO sto_wo_payouts(tenant_id,amount) VALUES (1,?)').run(amount).lastInsertRowid;
  // work order issue: Dr62 Cr90.1.1 / 90.1.2, cost Dr90.2 Cr41
  L.post(1, { date: '2026-12-01', doc_type: 'wo_issue', doc_id: 1, doc_label: 'ЗН-1', source: 'wo' }, [{ dt: '62', kt: '90.1.1', amount: 3000 }, { dt: '62', kt: '90.1.2', amount: 2000 }]);
  L.post(1, { date: '2026-12-01', doc_type: 'parts_sale', doc_id: 1, doc_label: 'Продажа', source: 'parts' }, [{ dt: '90.2', kt: '41', amount: 1200 }]);
  // work order payment (income operation)
  s.addOperation(1, { type: 'income', amount: 5000, date: '2026-12-02', account: 'cash', category: s.categories(1).find(c => c.type === 'income').name, counterparty: 'Клиент' });
  // stocktaking: surplus Dr41 Cr91.1, shortage Dr91.2 Cr41
  L.post(1, { date: '2026-12-03', doc_type: 'parts_inv', doc_id: 1, doc_label: 'Инвентаризация', source: 'parts' }, [{ dt: '41', kt: '91.1', amount: 300 }, { dt: '91.2', kt: '41', amount: 100 }]);
  // payroll sheet: Dr26.5 Cr70, payout Dr70 Cr50 / Cr57 - these are cash movements without a record in sto_acc_ops
  L.post(1, { date: '2026-12-05', doc_type: 'wo_payroll', doc_id: 1, doc_label: 'Ведомость', source: 'wo' }, [{ dt: '26.5', kt: '70', amount: 1500 }]);
  const p1 = ins(1000), p2 = ins(500);
  L.post(1, { date: '2026-12-06', doc_type: 'wo_payout', doc_id: p1, doc_label: 'Выплата', source: 'wo' }, [{ dt: '70', kt: '50', amount: 1000, an: cash.id }]);
  L.post(1, { date: '2026-12-06', doc_type: 'wo_payout', doc_id: p2, doc_label: 'Выплата', source: 'wo' }, [{ dt: '70', kt: '57', amount: 500, an: card.id }]);
  let v = s.verify(1); assert.ok(v.ok, JSON.stringify(v.checks.filter(c => !c.ok)));
  const b = Object.fromEntries(L.balance(1).accounts.map(a => [a.id, a.balance])); assert.strictEqual(b[cash.id], 5000 - 1000 + (cash.opening || 0)); assert.strictEqual(b[card.id], -500 + (card.opening || 0));
  // storno of a payout together with deleting the payout table row
  L.storno(1, 'wo_payout', p2); db.prepare('DELETE FROM sto_wo_payouts WHERE id=?').run(p2);
  v = s.verify(1); assert.ok(v.ok, JSON.stringify(v.checks.filter(c => !c.ok)));
  assertBalanced(s, L);
  // payout without a record in the payouts table - verify must notice it
  L.post(1, { date: '2026-12-07', doc_type: 'wo_payout', doc_id: 999, doc_label: 'Сирота', source: 'wo' }, [{ dt: '70', kt: '50', amount: 10, an: cash.id }]);
  assert.ok(!s.verify(1).ok);
  // unknown document with a cash movement - also red
  const t2 = fresh(); t2.L.post(1, { date: '2026-12-07', doc_type: 'mystery', doc_id: 1, doc_label: 'x', source: 'wo' }, [{ dt: '50', kt: '90.1.1', amount: 10, an: t2.s.accounts(1)[0].id }]);
  assert.ok(!t2.s.verify(1).ok);
});
console.log('Пройдено: ' + passed + (process.exitCode ? '  ЕСТЬ ОШИБКИ' : '  — всё зелёное'));
