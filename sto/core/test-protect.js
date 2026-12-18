'use strict';
// Staff permissions and PIN lock test. Run: node sto/core/test-protect.js (starts its own server on a temporary DB).
const path = require('path'), fs = require('fs'), os = require('os'), crypto = require('crypto');
const NM = process.env.STO_NM || '';
const express = require(NM + 'express'), cp = require(NM + 'cookie-parser'), Database = require(NM + 'better-sqlite3');
const tmp = path.join(os.tmpdir(), 'sto-protect-' + process.pid + '.db'); try { fs.unlinkSync(tmp); } catch { }
const db = new Database(tmp), app = express(); app.use(cp()); app.use(express.urlencoded({ extended: false })); app.use(express.json({ limit: '2mb' }));
const SECRET = 'test-secret-' + process.pid, PORT = 3400 + (process.pid % 300);
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
app.use('/', express.static(process.env.STO_PUBLIC || 'public'));
require(path.join(__dirname, '..', 'loader'))(app, { db, layout: (t, b) => b, esc, isAdmin: () => false, tgNotify: async () => { }, SECRET, BASE_URL: 'http://127.0.0.1:' + PORT, notFound: () => 'Not found' });
const B = 'http://127.0.0.1:' + PORT;
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const sha = c => crypto.createHash('sha256').update('stoc:' + c).digest('hex');
function sess(tid, sid, role, iat) { const p = Buffer.from(JSON.stringify({ tid, sid, role, iat: iat || Date.now(), exp: Date.now() + 864e5 })).toString('base64url'); return 'sto_sess=' + p + '.' + crypto.createHmac('sha256', SECRET).update('sto:' + p).digest('base64url'); }
class Cl {
  constructor(cookie) { this.jar = {}; if (cookie) this.set(cookie); }
  set(c) { const [k, v] = c.split(';')[0].split('='); this.jar[k] = v; }
  async req(m, u, body, json) {
    const h = { cookie: Object.entries(this.jar).map(([k, v]) => k + '=' + v).join('; ') }; let b;
    if (body !== undefined) { if (json) { h['content-type'] = 'application/json'; b = JSON.stringify(body); } else { h['content-type'] = 'application/x-www-form-urlencoded'; b = new URLSearchParams(body).toString(); } }
    const r = await fetch(B + u, { method: m, headers: h, body: b, redirect: 'manual' });
    for (const c of (r.headers.getSetCookie ? r.headers.getSetCookie() : [])) { if (/=;|Expires=Thu, 01 Jan 1970/.test(c)) delete this.jar[c.split('=')[0]]; else this.set(c); }
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { } return { s: r.status, t, j, loc: r.headers.get('location') };
  }
  get(u) { return this.req('GET', u); } post(u, b, json) { return this.req('POST', u, b, json); }
}
(async () => {
  await new Promise(r => app.listen(PORT, '127.0.0.1', r)); await new Promise(r => setTimeout(r, 2500));   // demo parts data is seeded in the background
  const demo = db.prepare('SELECT id FROM sto_core_tenants WHERE is_demo=1').get().id;
  ok(db.prepare('SELECT 1 FROM sto_core_protect WHERE tenant_id=? AND enabled=1').get(demo), 'демо: защита включена');
  ok(!/1234/.test(db.prepare('SELECT pin_hash FROM sto_core_protect WHERE tenant_id=?').get(demo).pin_hash), 'ПИН хранится хэшем, не открытым');
  ok(/^s1\$/.test(db.prepare('SELECT pin_hash FROM sto_core_protect WHERE tenant_id=?').get(demo).pin_hash), 'scrypt с солью');
  const owner = db.prepare("SELECT id FROM sto_core_staff WHERE tenant_id=? AND role='owner'").get(demo).id, master = db.prepare("SELECT id FROM sto_core_staff WHERE tenant_id=? AND role='master'").get(demo).id;
  const mk = (name, role, perms, tpl) => Number(db.prepare('INSERT INTO sto_core_staff(tenant_id,name,role,perms,tpl) VALUES(?,?,?,?,?)').run(demo, name, role, perms ? JSON.stringify(perms) : null, tpl || null).lastInsertRowid);
  const acct = mk('Бухгалтер Т', 'staff', ['acc', 'articles', 'payroll', 'reports'], 'accountant'), recv = mk('Приёмщик Т', 'staff', ['crm', 'wo', 'works', 'pick', 'stock', 'assist'], 'receiver'), keeper = mk('Кладовщик Т', 'staff', ['wo', 'pick', 'stock', 'income', 'orders', 'buy'], 'keeper');
  const O = new Cl(sess(demo, owner, 'owner')), M = new Cl(sess(demo, master, 'master')), A = new Cl(sess(demo, acct, 'staff')), R = new Cl(sess(demo, recv, 'staff')), K = new Cl(sess(demo, keeper, 'staff'));

  // --- 1. lock closed: all money unavailable, including via API and the address bar ---
  for (const u of ['/sto/api/acc/state', '/sto/api/acc/ops', '/sto/api/acc/reports', '/sto/api/acc/ledger/pnl', '/sto/api/wo/summary', '/sto/api/wo/payroll/preview', '/sto/api/wo/payroll/statements', '/sto/api/cat/articles', '/sto/api/parts/suppliers', '/sto/api/parts/supplier-search?q=x', '/sto/api/parts/export.csv', '/sto/api/cat/goods.csv', '/sto/api/cat/goods.xlsx']) {
    const r = await O.get(u); ok(r.s === 423 && (!r.j || r.j.code === 'locked'), 'владелец без ПИН: ' + u + ' -> ' + r.s);
  }
  for (const u of ['/sto/acc/', '/sto/acc/articles', '/sto/parts/suppliers', '/sto/parts/markup', '/sto/app/staff', '/sto/admin/', '/sto/app/protect']) { const r = await O.get(u); ok(r.s === 423 && /Раздел закрыт ПИН/.test(r.t) && /1234/.test(r.t), 'экран ПИН: ' + u + ' -> ' + r.s); }
  let r = await O.post('/sto/bot/code', { staff: String(owner) }); ok(r.s === 423, 'выдача кода привязки бота владельца закрыта замком: ' + r.s);
  r = await O.post('/sto/app/staff/' + owner + '/link'); ok(r.s === 423, 'ссылка входа владельца закрыта замком');
  // work without a PIN
  for (const u of ['/sto/app/', '/sto/crm/', '/sto/wo/', '/sto/parts/pick', '/sto/parts/', '/sto/api/wo/orders', '/sto/api/crm/state']) { const r = await O.get(u); ok(r.s !== 423 && r.s !== 403, 'без ПИН доступно: ' + u + ' -> ' + r.s); }
  r = await O.get('/sto/app/'); ok(/kpi locked/.test(r.t) && /Деньги скрыты/.test(r.t), 'дашборд: плашка «деньги скрыты»'); ok(!/Деньги за день<\/div><div class=kv>\d/.test(r.t), 'дашборд: сумма не выведена');
  ok(/id=lockbtn/.test(r.t), 'замок в шапке');
  // purchase prices hidden, sale prices visible
  r = await O.get('/sto/api/parts/items?limit=5'); ok(r.s === 200 && r.j && (r.j.rows || []).length > 0, 'склад отвечает: ' + r.s);
  const row = ((r.j || {}).rows || [])[0] || {}; ok(!('buy_price' in row) && !('margin' in row) && ('sell_price' in row), 'закупка скрыта, продажа видна (locked): ' + Object.keys(row).join(','));
  r = await O.get('/sto/api/cat/goods?limit=5'); ok(r.s === 200 && !/buyPrice|"margin"/.test(r.t), 'товары без buyPrice/margin пока замок закрыт');
  // --- 2. brute force ---
  for (let i = 1; i <= 4; i++) { r = await O.post('/sto/api/core/unlock', { pin: 'bad' + i }, true); ok(r.s === 403 && r.j.left === 5 - i, 'неверный ПИН ' + i + ' left=' + (r.j && r.j.left)); }
  r = await O.post('/sto/api/core/unlock', { pin: 'bad5' }, true); ok(r.s === 403 && r.j.wait >= 30, 'пятый неверный: пауза ' + (r.j && r.j.wait));
  r = await O.post('/sto/api/core/unlock', { pin: '1234' }, true); ok(r.s === 429, 'правильный ПИН во время паузы отклонён: ' + r.s);
  const w1 = db.prepare('SELECT wait_until, fails FROM sto_core_protect WHERE tenant_id=?').get(demo); ok(w1.fails === 5, 'счётчик 5');
  db.prepare('UPDATE sto_core_protect SET wait_until=? WHERE tenant_id=?').run(Date.now() - 1, demo);
  r = await O.post('/sto/api/core/unlock', { pin: 'bad6' }, true); ok(r.s === 403 && r.j.wait >= 60, 'пауза нарастает: ' + (r.j && r.j.wait));
  db.prepare('UPDATE sto_core_protect SET wait_until=0 WHERE tenant_id=?').run(demo);
  // --- 3. correct PIN ---
  r = await O.post('/sto/api/core/unlock', { pin: '1234' }, true); ok(r.s === 200 && r.j.ok && O.jar.sto_unl, 'ПИН принят, отметка выдана');
  ok(db.prepare('SELECT fails FROM sto_core_protect WHERE tenant_id=?').get(demo).fails === 0, 'счётчик сброшен');
  for (const u of ['/sto/api/acc/state', '/sto/api/wo/summary', '/sto/api/cat/articles', '/sto/api/parts/suppliers', '/sto/acc/', '/sto/app/staff', '/sto/admin/']) { r = await O.get(u); ok(r.s !== 423 && r.s !== 403, 'после ПИН доступно: ' + u + ' -> ' + r.s); }
  r = await O.get('/sto/app/'); ok(!/kpi locked/.test(r.t) && /Деньги за день/.test(r.t), 'дашборд: деньги видны после ПИН');
  r = await O.get('/sto/api/parts/items?limit=5'); ok('buy_price' in (((r.j || {}).rows || [])[0] || {}), 'закупка видна после ПИН');
  r = await O.get('/sto/api/cat/goods?limit=5'); ok(/buyPrice/.test(r.t), 'товары: buyPrice виден после ПИН');
  // --- 4. the mark is bound to the employee and signed on the server ---
  const stolen = O.jar.sto_unl; const A2 = new Cl(sess(demo, acct, 'staff')); A2.jar.sto_unl = stolen; r = await A2.get('/sto/api/acc/state'); ok(r.s === 423, 'чужая отметка не работает (другой сотрудник): ' + r.s);
  const F = new Cl(sess(demo, owner, 'owner')); F.jar.sto_unl = 'forged' + crypto.randomBytes(8).toString('hex'); r = await F.get('/sto/api/acc/state'); ok(r.s === 423, 'поддельная отметка не работает');
  const NC = new Cl(sess(demo, owner, 'owner')); r = await NC.get('/sto/api/acc/state'); ok(r.s === 423, 'новая сессия без отметки заперта');
  // --- 5. TTL: inactivity ---
  db.prepare('UPDATE sto_core_unlock SET expires_at=? WHERE id=?').run(Date.now() - 1000, O.jar.sto_unl); r = await O.get('/sto/api/acc/state'); ok(r.s === 423, 'TTL истёк -> закрыто');
  r = await O.post('/sto/api/core/unlock', { pin: '1234' }, true); ok(r.s === 200, 'повторный ввод');
  const u0 = db.prepare('SELECT expires_at FROM sto_core_unlock WHERE id=?').get(O.jar.sto_unl).expires_at; await new Promise(r => setTimeout(r, 30)); await O.get('/sto/api/acc/state'); ok(db.prepare('SELECT expires_at FROM sto_core_unlock WHERE id=?').get(O.jar.sto_unl).expires_at >= u0, 'доступ продлевает отметку');
  r = await O.post('/sto/api/core/lock/soft', {}, true); const u1 = db.prepare('SELECT expires_at FROM sto_core_unlock WHERE id=?').get(O.jar.sto_unl).expires_at; ok(u1 - Date.now() <= 71000, 'закрытие вкладки: короткая отсрочка ' + (u1 - Date.now()));
  r = await O.post('/sto/api/core/lock/touch', {}, true); ok(db.prepare('SELECT expires_at FROM sto_core_unlock WHERE id=?').get(O.jar.sto_unl).expires_at - Date.now() > 800000, 'активность на новой странице возвращает полный срок');
  r = await O.post('/sto/api/core/lock', {}, true); r = await O.get('/sto/api/acc/state'); ok(r.s === 423, 'кнопка «Закрыть замок»');
  // --- 6. staff permissions ---
  r = await M.get('/sto/api/acc/state'); ok(r.s === 403 && r.j.code === 'forbidden', 'мастер: бухгалтерия 403 (не 423)');
  r = await M.get('/sto/acc/'); ok(r.s === 403 && /Нет доступа/.test(r.t), 'мастер: экран «Нет доступа»');
  r = await M.get('/sto/api/wo/orders'); ok(r.s === 200, 'мастер: наряды как раньше ' + r.s);
  r = await M.get('/sto/api/wo/me/report?from=2026-12-01&to=2026-12-31'); ok(r.s !== 403 && r.s !== 423, 'мастер: свой отчёт по зарплате остался ' + r.s);
  r = await M.get('/sto/api/parts/items?limit=2'); ok(r.s === 200 && !('buy_price' in (((r.j || {}).rows || [])[0] || {})), 'мастер: склад без закупки');
  r = await M.get('/sto/parts/pick'); ok(r.s === 200, 'мастер: подбор доступен');
  r = await M.get('/sto/cams/'); ok(r.s === 403 || r.s === 302, 'мастер: камеры закрыты ' + r.s);
  // receptionist: bookings and work orders, no money and purchasing; PIN does not help
  r = await R.get('/sto/api/crm/state'); ok(r.s !== 403 && r.s !== 423, 'приёмщик: запись ' + r.s);
  r = await R.get('/sto/api/wo/orders'); ok(r.s === 200, 'приёмщик видит все наряды');
  r = await R.get('/sto/api/acc/state'); ok(r.s === 403, 'приёмщик: бухгалтерия 403');
  r = await R.get('/sto/api/wo/payroll/statements'); ok(r.s === 403, 'приёмщик: ведомость 403');
  r = await R.get('/sto/api/parts/suppliers'); ok(r.s === 403, 'приёмщик: поставщики 403');
  r = await R.get('/sto/api/parts/orders'); ok(r.s === 403, 'приёмщик: заказы поставщикам 403');
  r = await R.get('/sto/api/cams/list'); ok(r.s === 403, 'приёмщик: камеры 403');
  r = await R.post('/sto/api/core/unlock', { pin: '1234' }, true); r = await R.get('/sto/api/acc/state'); ok(r.s === 403, 'ПИН не даёт права, которого нет (403)');
  r = await R.get('/sto/app/staff'); ok(r.s !== 200 || /Нет доступа|закрыт|Только/.test(r.t), 'приёмщик не управляет сотрудниками');
  r = await R.get('/sto/app/'); ok(!/Деньги за день/.test(r.t) && !/href="\/sto\/acc\/"/.test(r.t), 'приёмщик: меню и дашборд без денег');
  r = await R.get('/sto/api/parts/items?limit=2'); ok(!('buy_price' in (((r.j || {}).rows || [])[0] || {})), 'приёмщик: закупка скрыта (нет права buy)');
  // accountant: money only
  r = await A.get('/sto/api/acc/state'); ok(r.s === 423, 'бухгалтер: деньги закрыты замком до ПИН');
  r = await A.post('/sto/api/core/unlock', { pin: '1234' }, true); r = await A.get('/sto/api/acc/state'); ok(r.s === 200, 'бухгалтер после ПИН: бухгалтерия открыта ' + r.s);
  r = await A.get('/sto/api/wo/orders'); ok(r.s === 403, 'бухгалтер: наряды 403');
  r = await A.get('/sto/api/wo/payroll/statements'); ok(r.s === 200, 'бухгалтер: ведомости (право payroll) ' + r.s);
  r = await A.get('/sto/wo/'); ok(r.s === 200, 'бухгалтер: страница зарплаты');
  r = await A.get('/sto/api/wo/summary'); ok(r.s === 200, 'бухгалтер: сводка денег');
  r = await A.get('/sto/api/crm/state'); ok(r.s === 403, 'бухгалтер: запись 403');
  r = await A.get('/sto/api/cams/list'); ok(r.s === 403, 'бухгалтер: камеры 403');
  r = await A.get('/sto/parts/pick'); ok(r.s === 403, 'бухгалтер: подбор 403');
  r = await A.get('/sto/app/'); ok(/href="\/sto\/acc\/"/.test(r.t) && !/href="\/sto\/crm\/"/.test(r.t) && !/href="\/sto\/cams\/"/.test(r.t), 'бухгалтер: в меню только его разделы');
  // storekeeper: stock and purchasing, but no money
  r = await K.get('/sto/api/parts/suppliers'); ok(r.s === 423, 'кладовщик: поставщики за замком (buy)');
  r = await K.post('/sto/api/core/unlock', { pin: '1234' }, true); r = await K.get('/sto/api/parts/suppliers'); ok(r.s === 200, 'кладовщик после ПИН: поставщики');
  r = await K.get('/sto/api/acc/state'); ok(r.s === 403, 'кладовщик: бухгалтерия 403');
  // --- 7. the owner edits permissions: effective immediately ---
  await O.post('/sto/api/core/unlock', { pin: '1234' }, true);
  r = await O.get('/sto/app/staff/' + recv + '/perms'); ok(r.s === 200 && /Права: Приёмщик Т/.test(r.t), 'страница прав');
  r = await O.post('/sto/app/staff/' + recv + '/perms', { tpl: 'custom', p_crm: '1', p_wo: '1', p_acc: '1' }); ok(r.s === 200 && /Права сохранены/.test(r.t), 'права сохранены');
  ok(db.prepare('SELECT role FROM sto_core_staff WHERE id=?').get(recv).role === 'staff', 'роль staff при расширенных правах');
  r = await R.get('/sto/api/acc/state'); ok(r.s === 200, 'выдано право «Бухгалтерия» -> доступ сразу (ПИН уже введён)'); await R.post('/sto/api/core/lock', {}, true); r = await R.get('/sto/api/acc/state'); ok(r.s === 423, 'а после закрытия замка — 423');
  r = await R.get('/sto/api/wo/orders'); ok(r.s === 200, 'wo остался');
  r = await R.get('/sto/api/parts/suppliers'); ok(r.s === 403, 'поставщики не выданы -> 403');
  r = await O.post('/sto/app/staff/' + recv + '/perms', { tpl: 'master', p_crm: '1', p_wo: '1' }); ok(db.prepare('SELECT role FROM sto_core_staff WHERE id=?').get(recv).role === 'master', 'шаблон Мастер -> роль master');
  r = await O.post('/sto/app/staff/' + owner + '/perms', { tpl: 'custom' }); ok(r.s === 302 && db.prepare('SELECT role FROM sto_core_staff WHERE id=?').get(owner).role === 'owner', 'права владельца не меняются');
  r = await R.post('/sto/app/staff/' + owner + '/perms', { tpl: 'manager', p_acc: '1' }); ok(r.s !== 200 || !/Права сохранены/.test(r.t), 'сотрудник не может менять права');
  r = await O.post('/sto/app/staff', { name: 'Новый Кладовщик', tpl: 'keeper' }); ok(r.s === 200 && db.prepare("SELECT perms,role FROM sto_core_staff WHERE name='Новый Кладовщик'").get().role === 'staff', 'создание сотрудника по шаблону');
  // --- 8. PIN change, disable, reset ---
  r = await O.post('/sto/app/protect', { action: 'change', cur: 'wrong', pin: '5555', pin2: '5555' }); ok(/Неверный текущий/.test(r.t), 'смена ПИН требует текущий');
  r = await O.post('/sto/app/protect', { action: 'change', cur: '1234', pin: '5555', pin2: '5555' }); ok(/ПИН изменён/.test(r.t), 'ПИН изменён');
  r = await K.get('/sto/api/parts/suppliers'); ok(r.s === 423, 'после смены ПИН старые разблокировки сброшены');
  r = await K.post('/sto/api/core/unlock', { pin: '1234' }, true); ok(r.s === 403, 'старый ПИН не подходит');
  r = await O.post('/sto/app/protect', { action: 'change', cur: '5555', pin: '12', pin2: '12' }); ok(/4–8 цифр/.test(r.t), 'короткий ПИН отклонён');
  // reset: only a "fresh" owner session
  const old = new Cl(sess(demo, owner, 'owner', Date.now() - 3 * 3600e3)); r = await old.post('/sto/app/protect/reset'); ok(r.s === 423 || r.s === 403, 'старая сессия не может сбросить ПИН: ' + r.s);
  ok(!!db.prepare('SELECT 1 FROM sto_core_protect WHERE tenant_id=? AND enabled=1').get(demo), 'ПИН остался');
  const fresh = new Cl(sess(demo, owner, 'owner')); r = await fresh.post('/sto/app/protect/reset'); ok(r.s === 302, 'свежая сессия владельца сбрасывает ПИН');
  r = await fresh.get('/sto/api/acc/state'); ok(r.s === 200, 'после сброса защита выключена');
  r = await M.post('/sto/app/protect/reset'); ok(r.s === 403 || r.s === 302, 'мастер: сброс отклонён/недоступен'); ok(true, '');
  // --- 9. setup from scratch ---
  r = await fresh.post('/sto/app/protect', { action: 'setup', pin: '9999', pin2: '8888' }); ok(/не совпадают/.test(r.t), 'ПИН-коды должны совпадать');
  r = await fresh.post('/sto/app/protect', { action: 'setup', pin: '9999', pin2: '9999', sec_acc: '1', sec_payroll: '1', ttl: '30' }); ok(/защита включена/i.test(r.t), 'включение защиты');
  const cf = db.prepare('SELECT * FROM sto_core_protect WHERE tenant_id=?').get(demo); ok(cf.ttl_min === 30 && JSON.parse(cf.sections).join() === 'acc,payroll', 'выбранные разделы и TTL сохранены');
  r = await fresh.get('/sto/api/acc/state'); ok(r.s === 200, 'сразу после настройки открыто для владельца');
  r = await fresh.get('/sto/api/cat/articles'); ok(r.s !== 423, 'не отмеченный раздел (статьи) не закрыт замком');
  const ne = new Cl(sess(demo, owner, 'owner')); r = await ne.get('/sto/api/acc/state'); ok(r.s === 423, 'отмеченный раздел закрыт'); r = await ne.get('/sto/api/cat/articles'); ok(r.s !== 423, 'статьи не отмечены -> открыты');
  r = await ne.get('/sto/api/parts/items?limit=2'); ok('buy_price' in (((r.j || {}).rows || [])[0] || {}), 'buy не выбран -> закупка видна');
  console.log(`\nГотово: ${pass} проверок прошло, ${fail} не прошло`);
  try { fs.unlinkSync(tmp); } catch { } process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ОШИБКА ТЕСТА', e); process.exit(2); });
