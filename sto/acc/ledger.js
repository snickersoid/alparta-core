// ALPARTA STO - Simple accounting: DOUBLE ENTRY. Chart of accounts, postings journal, storno, reports based on postings.
// Principles: posting = (Dr account, Cr account, amount). Postings are never deleted or edited (DB triggers) - only a red storno
// (same account pair, negative amount). All simple-mode business operations create postings automatically.
'use strict';
const { r2, today, isDate } = require('./util');

// code, name, kind (A active / P passive / AP active-passive), section (bal balance / inc income / exp expenses), parent, group (1 = no direct postings)
const COA_DEFAULT = [
  ['50', 'Касса', 'A', 'bal', null, 0],
  ['51', 'Расчётный счёт', 'A', 'bal', null, 0],
  ['57', 'Переводы в пути (эквайринг, карта)', 'A', 'bal', null, 0],
  ['41', 'Товары (запчасти на складе)', 'A', 'bal', null, 0],
  ['60', 'Расчёты с поставщиками', 'AP', 'bal', null, 0],
  ['62', 'Расчёты с покупателями', 'AP', 'bal', null, 0],
  ['68', 'Налоги и сборы', 'AP', 'bal', null, 1],
  ['68.1', 'Налоги и страховые взносы', 'AP', 'bal', '68', 0],
  ['68.2', 'НДС', 'AP', 'bal', '68', 0],
  ['70', 'Расчёты с персоналом по оплате труда', 'AP', 'bal', null, 0],
  ['76', 'Прочие расчёты с дебиторами и кредиторами', 'AP', 'bal', null, 0],
  ['80', 'Капитал, взносы и изъятия владельца', 'P', 'bal', null, 0],
  ['84', 'Нераспределённая прибыль (убыток)', 'AP', 'bal', null, 0],
  ['99', 'Прибыли и убытки', 'AP', 'bal', null, 0],
  ['90', 'Продажи', '', 'inc', null, 1],
  ['90.1', 'Выручка', '', 'inc', '90', 1],
  ['90.1.1', 'Выручка: работы', 'P', 'inc', '90.1', 0],
  ['90.1.2', 'Выручка: запчасти', 'P', 'inc', '90.1', 0],
  ['90.2', 'Себестоимость продаж (списанные запчасти)', 'A', 'exp', '90', 0],
  ['91', 'Прочие доходы и расходы', '', 'inc', null, 1],
  ['91.1', 'Прочие доходы', 'P', 'inc', '91', 0],
  ['91.2', 'Прочие расходы', 'A', 'exp', '91', 0],
  ['44', 'Расходы на продажу', '', 'exp', null, 1],
  ['44.1', 'Реклама и маркетинг', 'A', 'exp', '44', 0],
  ['26', 'Общехозяйственные расходы', '', 'exp', null, 1],
  ['26.1', 'Аренда', 'A', 'exp', '26', 0],
  ['26.2', 'Коммунальные услуги и связь', 'A', 'exp', '26', 0],
  ['26.3', 'Инструмент и расходные материалы', 'A', 'exp', '26', 0],
  ['26.5', 'Зарплата (начислено)', 'A', 'exp', '26', 0],
  ['26.6', 'Налоги и страховые взносы (начислено)', 'A', 'exp', '26', 0],
  ['26.9', 'Прочие расходы', 'A', 'exp', '26', 0]
];
// default expense/income account for simple-mode categories
const DEFAULT_GL = {
  income: { 'Оплата работ': '90.1.1', 'Продажа запчастей': '90.1.2', 'Аванс клиента': '62', 'Прочий приход': '91.1', 'Взнос владельца': '80' },
  expense: { 'Закупка запчастей': '60', 'Зарплата': '70', 'Аренда': '26.1', 'Коммунальные и связь': '26.2', 'ЖКХ': '26.2', 'Подписки и сервисы': '26.2', 'Инструмент и расходники': '26.3', 'Налоги и взносы': '68.1', 'Реклама': '44.1', 'Прочий расход': '26.9', 'Вывод владельцем': '80' }
};
// settlements with staff/taxes: accrue the expense first, then pay
const PAIR = { '70': '26.5', '68.1': '26.6' };
const MONEY = { cash: '50', bank: '51', card: '57' };
const MONEY_CODES = ['50', '51', '57'];
const OPEN_DATE = '1900-01-01';

module.exports = function ledger(db) {
  const q = (sql, ...a) => db.prepare(sql).all(...a);
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const ensured = new Set();
  const fail = m => { const e = new Error(m); e.status = 400; throw e; };

  // ---------- chart of accounts
  function ensureCoa(t) {
    if (ensured.has(t)) return; ensured.add(t);
    const have = new Set(q('SELECT code FROM sto_acc_coa WHERE tenant_id=?', t).map(r => r.code));
    COA_DEFAULT.forEach((a, i) => { if (!have.has(a[0])) run('INSERT INTO sto_acc_coa(tenant_id,code,name,kind,section,parent,grp,sort,system) VALUES (?,?,?,?,?,?,?,?,1)', t, a[0], a[1], a[2], a[3], a[4], a[5], i * 10); });
    // default accounts for categories; missing owner categories
    if (one('SELECT 1 x FROM sto_acc_categories WHERE tenant_id=?', t) && !one('SELECT 1 x FROM sto_acc_categories WHERE tenant_id=? AND sort>0', t)) {   // the item set was configured by the owner (sort>0) - do not return the standard ones
      for (const ty of ['income', 'expense']) for (const [name, gl] of Object.entries(DEFAULT_GL[ty])) {
        const ex = one('SELECT id,gl FROM sto_acc_categories WHERE tenant_id=? AND type=? AND lower(name)=lower(?)', t, ty, name);
        if (!ex) run('INSERT INTO sto_acc_categories(tenant_id,name,type,gl) VALUES (?,?,?,?)', t, name, ty, gl);
        else if (!ex.gl) run('UPDATE sto_acc_categories SET gl=? WHERE id=?', gl, ex.id);
      }
    }
  }
  function coa(t, all) { ensureCoa(t); return q(`SELECT * FROM sto_acc_coa WHERE tenant_id=? ${all ? '' : 'AND archived=0'} ORDER BY sort, code`, t); }
  function accRow(t, code) { return one('SELECT * FROM sto_acc_coa WHERE tenant_id=? AND code=?', t, String(code || '').trim()); }
  const codeOk = c => /^\d{1,3}(\.\d{1,3}){0,3}$/.test(c);
  function saveCoa(t, b) {
    ensureCoa(t);
    const code = String(b.code || '').trim();
    if (!codeOk(code)) fail('Код счёта: цифры, субсчета через точку, например 26.7');
    const ex = accRow(t, code); const name = String(b.name || '').trim().slice(0, 120);
    const section = ['bal', 'inc', 'exp'].includes(b.section) ? b.section : (ex && ex.section) || 'exp';
    const kind = ['A', 'P', 'AP', ''].includes(b.kind) ? b.kind : (ex && ex.kind) || 'A';
    if (ex) {
      if (!name) fail('Укажите название счёта');
      run('UPDATE sto_acc_coa SET name=?, kind=?, section=?, archived=? WHERE id=?', name, kind, ex.system ? ex.section : section, b.archived ? 1 : 0, ex.id);
      if (b.archived && ex.system) { /* system ones can be hidden, but their postings remain */ }
      return accRow(t, code);
    }
    if (!name) fail('Укажите название счёта');
    const parent = code.includes('.') ? code.slice(0, code.lastIndexOf('.')) : null;
    if (parent && !accRow(t, parent)) fail('Сначала создайте родительский счёт ' + parent);
    const sort = (one('SELECT coalesce(max(sort),0)+1 s FROM sto_acc_coa WHERE tenant_id=?', t).s);
    run('INSERT INTO sto_acc_coa(tenant_id,code,name,kind,section,parent,grp,sort,system) VALUES (?,?,?,?,?,?,0,?,0)', t, code, name, kind, section, parent, sort);
    return accRow(t, code);
  }
  function setCategoryGl(t, { id, gl }) {
    ensureCoa(t);
    const c = one('SELECT * FROM sto_acc_categories WHERE id=? AND tenant_id=?', +id, t); if (!c) fail('Категория не найдена');
    const a = gl ? accRow(t, gl) : null; if (gl && (!a || a.grp)) fail('Выберите существующий счёт (не группу)');
    run('UPDATE sto_acc_categories SET gl=? WHERE id=?', gl || null, c.id); return one('SELECT * FROM sto_acc_categories WHERE id=?', c.id);
  }
  function glOfCategory(t, name, type) {
    const r = one('SELECT gl FROM sto_acc_categories WHERE tenant_id=? AND type=? AND lower(name)=lower(?)', t, type, String(name || ''));
    return (r && r.gl) || DEFAULT_GL[type][name] || (type === 'income' ? '91.1' : '26.9');
  }
  const names = t => { const m = {}; for (const a of coa(t, true)) m[a.code] = a.name; return m; };

  // ---------- posting
  function checkLines(t, lines) {
    if (!lines || !lines.length) fail('Нет проводок');
    let d = 0, c = 0;
    for (const l of lines) {
      const amt = Number(l.amount); if (!Number.isFinite(amt) || amt <= 0) fail('Сумма проводки должна быть больше нуля');
      const a = accRow(t, l.dt), b = accRow(t, l.kt);
      if (!a) fail('Нет счёта в плане счетов: ' + l.dt); if (!b) fail('Нет счёта в плане счетов: ' + l.kt);
      if (a.grp) fail('Счёт ' + a.code + ' — группа, выберите субсчёт'); if (b.grp) fail('Счёт ' + b.code + ' — группа, выберите субсчёт');
      if (a.code === b.code) fail('Дебет и кредит не могут быть одним счётом');
      d = r2(d + amt); c = r2(c + amt);
    }
    if (d !== c) fail('Проводка не сбалансирована: Дт ' + d + ' ≠ Кт ' + c);
  }
  const nextGroup = t => one('SELECT coalesce(max(group_id),0)+1 g FROM sto_acc_entries WHERE tenant_id=?', t).g;
  // meta: { date, doc_type, doc_id, doc_label, comment, cp_id, kind, source, demo }; lines: [{dt,kt,amount,cp_id?,an?,comment?}]
  function post(t, meta, lines) {
    return db.transaction(() => {
      ensureCoa(t); checkLines(t, lines);
      const g = nextGroup(t), ids = [];
      for (const l of lines) ids.push(run('INSERT INTO sto_acc_entries(tenant_id,date,doc_type,doc_id,doc_label,dt,kt,amount,comment,cp_id,an_account_id,kind,source,demo,group_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        t, isDate(meta.date) ? meta.date : today(), meta.doc_type || null, meta.doc_id == null ? null : meta.doc_id, meta.doc_label || null, String(l.dt), String(l.kt), r2(l.amount),
        (l.comment || meta.comment || null), (l.cp_id != null ? l.cp_id : meta.cp_id) || null, l.an || null, meta.kind || 'auto', meta.source || 'auto', meta.demo ? 1 : 0, g).lastInsertRowid);
      return ids;
    })();
  }
  // red storno of all postings of a document (or of a single posting)
  function storno(t, docType, docId, onlyId) {
    return db.transaction(() => {
      const rows = onlyId
        ? q('SELECT * FROM sto_acc_entries e WHERE tenant_id=? AND id=? AND storno_of IS NULL AND NOT EXISTS (SELECT 1 FROM sto_acc_entries s WHERE s.storno_of=e.id)', t, onlyId)
        : q('SELECT * FROM sto_acc_entries e WHERE tenant_id=? AND doc_type=? AND doc_id=? AND storno_of IS NULL AND NOT EXISTS (SELECT 1 FROM sto_acc_entries s WHERE s.storno_of=e.id) ORDER BY id', t, docType, docId);
      if (!rows.length) return 0;
      const g = nextGroup(t);
      for (const r of rows) run('INSERT INTO sto_acc_entries(tenant_id,date,doc_type,doc_id,doc_label,dt,kt,amount,comment,cp_id,an_account_id,kind,source,demo,group_id,storno_of) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        t, r.date, r.doc_type, r.doc_id, r.doc_label, r.dt, r.kt, -r.amount, 'Сторно: ' + (r.comment || r.doc_label || ''), r.cp_id, r.an_account_id, 'storno', r.source, r.demo, g, r.id);
      return rows.length;
    })();
  }

  // ---------- posting plan for simple-mode operations
  const cpHasSupplies = (t, cpId) => !!(cpId && one('SELECT 1 x FROM sto_acc_supplies WHERE tenant_id=? AND cp_id=? LIMIT 1', t, cpId));
  // o: { type, amount, doc_type, cp_id, category, gl(override), acc:{id,kind} } -> [{dt,kt,amount,an,cp_id}]
  function planOp(t, o) {
    ensureCoa(t);
    const amount = r2(o.amount), money = MONEY[o.acc.kind] || '51', an = o.acc.id, cp = o.cp_id || null;
    const hasGl = o.gl && String(o.gl).trim();
    if (hasGl && !accRow(t, o.gl)) fail('Нет счёта ' + o.gl);
    if (o.type === 'income') {
      let kt;
      if (hasGl) kt = String(o.gl).trim();
      else if (o.doc_type === 'act') kt = '62';
      else {
        const gl = glOfCategory(t, o.category, 'income');
        if (cp && gl !== '80') kt = cpHasSupplies(t, cp) ? '60' : '62'; else kt = gl;
      }
      return [{ dt: money, kt, amount, an, cp_id: cp }];
    }
    let dt;
    if (hasGl) dt = String(o.gl).trim();
    else if (o.doc_type === 'supply') dt = '60';
    else {
      const gl = glOfCategory(t, o.category, 'expense');
      dt = (cp && cpHasSupplies(t, cp) && gl !== '80') ? '60' : gl;
    }
    if (PAIR[dt]) return [{ dt: PAIR[dt], kt: dt, amount, cp_id: cp }, { dt, kt: money, amount, an, cp_id: cp }];
    return [{ dt, kt: money, amount, an, cp_id: cp }];
  }
  const sumTxt = n => r2(n).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function describe(t, lines) { const N = names(t); return lines.map(l => ({ dt: l.dt, kt: l.kt, dt_name: N[l.dt] || '', kt_name: N[l.kt] || '', amount: r2(l.amount), text: `Дт ${l.dt} ${N[l.dt] || ''} — Кт ${l.kt} ${N[l.kt] || ''}: ${sumTxt(l.amount)} ₽` })); }

  // ---------- opening balances: Dr cash Cr 80
  function syncOpening(t, accId) {
    const a = one('SELECT * FROM sto_acc_accounts WHERE id=? AND tenant_id=?', accId, t); if (!a) return;
    ensureCoa(t);
    const delta = r2((a.opening || 0) - (a.opening_posted || 0)); if (!delta) return;
    const money = MONEY[a.kind] || '51';
    const l = delta > 0 ? { dt: money, kt: '80', amount: delta, an: a.id } : { dt: '80', kt: money, amount: -delta, an: a.id };
    post(t, { date: OPEN_DATE, doc_type: 'opening', doc_id: a.id, doc_label: 'Входящий остаток: ' + a.name, kind: 'opening', source: 'opening', comment: 'Входящий остаток по счёту «' + a.name + '»' }, [l]);
    run('UPDATE sto_acc_accounts SET opening_posted=? WHERE id=?', a.opening, a.id);
  }

  // ---------- manual posting (for the accountant)
  function addManual(t, b) {
    ensureCoa(t);
    const amount = r2(b.amount); if (!(amount > 0)) fail('Сумма должна быть больше нуля');
    const dt = String(b.dt || '').trim(), kt = String(b.kt || '').trim();
    if (!dt || !kt) fail('Укажите счета Дт и Кт');
    const date = isDate(b.date) ? b.date : today();
    const accs = q('SELECT * FROM sto_acc_accounts WHERE tenant_id=? AND archived=0 ORDER BY id', t);
    const an = code => { const k = Object.keys(MONEY).find(x => MONEY[x] === code); if (!k) return null; const a = (b.account_id && accs.find(x => x.id === +b.account_id && x.kind === k)) || accs.find(x => x.kind === k); return a ? a.id : null; };
    let cp = null; if (b.cp_id) { cp = one('SELECT id FROM sto_acc_counterparties WHERE id=? AND tenant_id=?', +b.cp_id, t); if (!cp) fail('Контрагент не найден'); }
    const line = { dt, kt, amount, cp_id: cp && cp.id, an: an(dt) || an(kt) };
    const id = post(t, { date, doc_type: 'manual', doc_id: null, doc_label: 'Ручная проводка', kind: 'manual', source: 'manual', comment: String(b.comment || '').slice(0, 300) || 'Ручная проводка бухгалтера' }, [line])[0];
    run("UPDATE sto_acc_entries SET doc_id=? WHERE id=?", id, id);   // base document = the posting itself (for storno)
    return one('SELECT * FROM sto_acc_entries WHERE id=?', id);
  }
  function stornoEntry(t, id) {
    const e = one('SELECT * FROM sto_acc_entries WHERE id=? AND tenant_id=?', +id, t); if (!e) fail('Проводка не найдена');
    if (e.storno_of) fail('Это уже сторно-проводка');
    if (e.kind !== 'manual') fail('Автоматические проводки отменяются вместе с документом (удалите операцию, акт или накладную). Ручные — сторно здесь.');
    const n = storno(t, null, null, e.id); if (!n) fail('Проводка уже сторнирована');
    return { ok: true };
  }

  // ---------- journal
  function listEntries(t, f) {
    f = f || {}; const w = ['e.tenant_id=?'], a = [t];
    if (f.from) { w.push('e.date>=?'); a.push(f.from); } if (f.to) { w.push('e.date<=?'); a.push(f.to); }
    if (f.account) { w.push('(e.dt=? OR e.kt=? OR e.dt LIKE ? OR e.kt LIKE ?)'); a.push(f.account, f.account, f.account + '.%', f.account + '.%'); }
    if (f.cp) { w.push('e.cp_id=?'); a.push(+f.cp); }
    if (f.doc_type) { w.push('e.doc_type=?'); a.push(f.doc_type); } if (f.doc_id) { w.push('e.doc_id=?'); a.push(+f.doc_id); }
    if (f.kind) { w.push('e.kind=?'); a.push(f.kind); }
    if (f.q) { w.push('(e.comment LIKE ? OR e.doc_label LIKE ? OR e.dt LIKE ? OR e.kt LIKE ?)'); const s = '%' + f.q + '%'; a.push(s, s, s, s); }
    const where = w.join(' AND ');
    const tot = one(`SELECT count(*) n, coalesce(sum(amount),0) s FROM sto_acc_entries e WHERE ${where}`, ...a);
    const lim = Math.min(+f.limit || 300, 10000), off = Math.max(+f.offset || 0, 0);
    const N = names(t);
    const rows = q(`SELECT e.*, c.name cp_name, (SELECT 1 FROM sto_acc_entries s WHERE s.storno_of=e.id) stornoed FROM sto_acc_entries e LEFT JOIN sto_acc_counterparties c ON c.id=e.cp_id WHERE ${where} ORDER BY e.date DESC, e.id DESC LIMIT ${lim} OFFSET ${off}`, ...a)
      .map(r => ({ ...r, dt_name: N[r.dt] || '', kt_name: N[r.kt] || '', stornoed: !!r.stornoed }));
    return { entries: rows, total: tot.n, sum: r2(tot.s) };
  }

  // ---------- account turnovers
  function turn(t, cond, args) {   // Map code -> {d,k}
    const m = {}; const get = c => m[c] || (m[c] = { d: 0, k: 0 });
    for (const r of q(`SELECT dt code, sum(amount) s FROM sto_acc_entries WHERE tenant_id=? ${cond} GROUP BY dt`, t, ...args)) get(r.code).d = r2(r.s);
    for (const r of q(`SELECT kt code, sum(amount) s FROM sto_acc_entries WHERE tenant_id=? ${cond} GROUP BY kt`, t, ...args)) get(r.code).k = r2(r.s);
    return m;
  }
  const inTree = (code, root) => code === root || code.startsWith(root + '.');
  function osv(t, from, to, opt) {
    ensureCoa(t); opt = opt || {};
    from = isDate(from) ? from : today().slice(0, 8) + '01'; to = isDate(to) ? to : today();
    const before = turn(t, 'AND date<?', [from]), per = turn(t, 'AND date>=? AND date<=?', [from, to]);
    const accs = coa(t, true); const known = new Set(accs.map(a => a.code));
    const codes = new Set([...Object.keys(before), ...Object.keys(per)]);
    const raw = {}; for (const c of codes) { const b = before[c] || { d: 0, k: 0 }, p = per[c] || { d: 0, k: 0 }; raw[c] = { open: r2(b.d - b.k), d: p.d, k: p.k }; }
    const rowFor = (a, codesIn) => {
      let open = 0, d = 0, k = 0; for (const c of codesIn) { const x = raw[c]; if (x) { open += x.open; d += x.d; k += x.k; } }
      open = r2(open); d = r2(d); k = r2(k); const close = r2(open + d - k);
      return { code: a.code, name: a.name, grp: a.grp, depth: a.code.split('.').length - 1, open_dt: open > 0 ? open : 0, open_kt: open < 0 ? -open : 0, turn_dt: d, turn_kt: k, close_dt: close > 0 ? close : 0, close_kt: close < 0 ? -close : 0 };
    };
    let rows = [];
    for (const a of accs) {
      const inside = Object.keys(raw).filter(c => inTree(c, a.code));
      if (!inside.length) continue;
      const r = rowFor(a, inside); if (r.open_dt || r.open_kt || r.turn_dt || r.turn_kt || r.close_dt || r.close_kt) rows.push(r);
    }
    for (const c of Object.keys(raw)) if (!known.has(c)) rows.push(rowFor({ code: c, name: '(счёт не в плане)', grp: 0 }, [c]));
    if (opt.level === 'main') rows = rows.filter(r => !r.code.includes('.'));
    const tot = { open_dt: 0, open_kt: 0, turn_dt: 0, turn_kt: 0, close_dt: 0, close_kt: 0 };
    for (const c of Object.keys(raw)) { const r = rowFor({ code: c, name: '', grp: 0 }, [c]); for (const k of Object.keys(tot)) tot[k] = r2(tot[k] + r[k]); }
    const ok = tot.open_dt === tot.open_kt && tot.turn_dt === tot.turn_kt && tot.close_dt === tot.close_kt;
    return { from, to, level: opt.level === 'main' ? 'main' : 'sub', rows, total: tot, ok };
  }
  function match(code, prefix) { return `(${prefix}dt=? OR ${prefix}dt LIKE ?)`; }
  function card(t, code, from, to, cpId) {
    ensureCoa(t); const a = accRow(t, code); if (!a) fail('Выберите счёт');
    from = isDate(from) ? from : today().slice(0, 8) + '01'; to = isDate(to) ? to : today();
    const cp = cpId ? ' AND cp_id=' + (+cpId) : '';
    const inT = (c) => inTree(c, a.code);
    const sel = (cond, args) => q(`SELECT * FROM sto_acc_entries WHERE tenant_id=? AND (dt=? OR dt LIKE ? OR kt=? OR kt LIKE ?) ${cp} ${cond} ORDER BY date, id`, t, a.code, a.code + '.%', a.code, a.code + '.%', ...args);
    let open = 0; for (const e of sel('AND date<?', [from])) open += (inT(e.dt) ? e.amount : 0) - (inT(e.kt) ? e.amount : 0);
    open = r2(open); let bal = open, td = 0, tk = 0; const N = names(t);
    const cps = {}; for (const c of q('SELECT id,name FROM sto_acc_counterparties WHERE tenant_id=?', t)) cps[c.id] = c.name;
    const rows = sel('AND date>=? AND date<=?', [from, to]).map(e => {
      const d = inT(e.dt) ? e.amount : 0, k = inT(e.kt) ? e.amount : 0; bal = r2(bal + d - k); td = r2(td + d); tk = r2(tk + k);
      const corr = inT(e.dt) ? e.kt : e.dt;
      return { id: e.id, date: e.date, doc_label: e.doc_label, comment: e.comment, corr, corr_name: N[corr] || '', debit: d, credit: k, balance: bal, cp_name: e.cp_id ? cps[e.cp_id] || '' : '', storno: !!e.storno_of };
    });
    return { code: a.code, name: a.name, from, to, opening: open, rows, turn_dt: td, turn_kt: tk, closing: r2(open + td - tk) };
  }
  function analysis(t, code, from, to) {
    ensureCoa(t); const a = accRow(t, code); if (!a) fail('Выберите счёт');
    from = isDate(from) ? from : today().slice(0, 8) + '01'; to = isDate(to) ? to : today(); const N = names(t);
    const rows = q('SELECT * FROM sto_acc_entries WHERE tenant_id=? AND date>=? AND date<=? AND (dt=? OR dt LIKE ? OR kt=? OR kt LIKE ?)', t, from, to, a.code, a.code + '.%', a.code, a.code + '.%');
    const D = {}, K = {};
    for (const e of rows) { if (inTree(e.dt, a.code)) D[e.kt] = r2((D[e.kt] || 0) + e.amount); if (inTree(e.kt, a.code)) K[e.dt] = r2((K[e.dt] || 0) + e.amount); }
    const list = m => Object.entries(m).map(([c, s]) => ({ corr: c, name: N[c] || '', sum: s })).sort((x, y) => x.corr.localeCompare(y.corr, 'ru', { numeric: true }));
    const debit = list(D), credit = list(K);
    return { code: a.code, name: a.name, from, to, debit, credit, turn_dt: r2(debit.reduce((s, x) => s + x.sum, 0)), turn_kt: r2(credit.reduce((s, x) => s + x.sum, 0)) };
  }
  function netsAt(t, date) { const m = turn(t, 'AND date<=?', [date]); const o = {}; for (const c of Object.keys(m)) o[c] = r2(m[c].d - m[c].k); return o; }
  function balanceSheet(t, date) {
    ensureCoa(t); date = isDate(date) ? date : today(); const nets = netsAt(t, date); const A = {}; for (const a of coa(t, true)) A[a.code] = a;
    const assets = [], passives = []; let result = 0;
    for (const [c, v] of Object.entries(nets).sort((x, y) => x[0].localeCompare(y[0], 'ru', { numeric: true }))) {
      if (!v) continue; const a = A[c] || { name: '(счёт не в плане)', section: 'bal' };
      if (a.section === 'bal') (v > 0 ? assets : passives).push({ code: c, name: a.name, sum: Math.abs(v) }); else result = r2(result - v);
    }
    passives.push({ code: '', name: 'Финансовый результат текущей деятельности (прибыль +, убыток −)', sum: result, result: true });
    const totalA = r2(assets.reduce((s, x) => s + x.sum, 0)), totalP = r2(passives.reduce((s, x) => s + x.sum, 0));
    return { date, assets, passives, result, total_assets: totalA, total_passives: totalP, ok: totalA === totalP };
  }
  function pnl(t, from, to) {
    ensureCoa(t); from = isDate(from) ? from : today().slice(0, 8) + '01'; to = isDate(to) ? to : today();
    const m = turn(t, 'AND date>=? AND date<=?', [from, to]); const sec = {}; for (const a of coa(t, true)) sec[a.code] = a;
    const G = { revenue: [], cost: [], opex: [], oinc: [], oexp: [] };
    for (const [c, x] of Object.entries(m)) {
      const a = sec[c]; if (!a || a.section === 'bal' || a.grp) continue; const net = r2(x.k - x.d);   // income +, expense -
      if (!net) continue;
      if (a.section === 'inc') (inTree(c, '90.1') ? G.revenue : G.oinc).push({ code: c, name: a.name, sum: net });
      else { const s = r2(-net); (inTree(c, '90.2') ? G.cost : inTree(c, '91') ? G.oexp : G.opex).push({ code: c, name: a.name, sum: s }); }
    }
    const tot = a => r2(a.reduce((s, x) => s + x.sum, 0)); for (const k of Object.keys(G)) G[k].sort((x, y) => x.code.localeCompare(y.code, 'ru', { numeric: true }));
    const revenue = tot(G.revenue), cost = tot(G.cost), opex = tot(G.opex), oinc = tot(G.oinc), oexp = tot(G.oexp);
    const gross = r2(revenue - cost), operating = r2(gross - opex);
    return { from, to, revenue: { rows: G.revenue, total: revenue }, cost: { rows: G.cost, total: cost }, gross, opex: { rows: G.opex, total: opex }, operating, other_income: { rows: G.oinc, total: oinc }, other_expense: { rows: G.oexp, total: oexp }, profit: r2(operating + oinc - oexp) };
  }
  // settlements on account 60 or 62 (by counterparty): turnover with balance
  function settleLedger(t, account, from, to) {
    account = account === '60' ? '60' : '62'; ensureCoa(t);
    from = isDate(from) ? from : '2000-01-01'; to = isDate(to) ? to : today();
    const rowsDb = q('SELECT cp_id, date, dt, kt, amount FROM sto_acc_entries WHERE tenant_id=? AND date<=? AND (dt=? OR dt LIKE ? OR kt=? OR kt LIKE ?)', t, to, account, account + '.%', account, account + '.%');
    const by = {};
    for (const e of rowsDb) {
      const k = e.cp_id || 0; const r = by[k] || (by[k] = { cp_id: k || null, open: 0, d: 0, k: 0 });
      const d = inTree(e.dt, account) ? e.amount : 0, kk = inTree(e.kt, account) ? e.amount : 0;
      if (e.date < from) r.open += d - kk; else { r.d += d; r.k += kk; }
    }
    const cps = {}; for (const c of q('SELECT id,name FROM sto_acc_counterparties WHERE tenant_id=?', t)) cps[c.id] = c.name;
    const rows = Object.values(by).map(r => { const open = r2(r.open), d = r2(r.d), k = r2(r.k), close = r2(open + d - k); return { cp_id: r.cp_id, name: r.cp_id ? (cps[r.cp_id] || '№' + r.cp_id) : '(без контрагента)', open_dt: open > 0 ? open : 0, open_kt: open < 0 ? -open : 0, turn_dt: d, turn_kt: k, close_dt: close > 0 ? close : 0, close_kt: close < 0 ? -close : 0 }; })
      .filter(r => r.open_dt || r.open_kt || r.turn_dt || r.turn_kt || r.close_dt || r.close_kt).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    const tot = {}; for (const k of ['open_dt', 'open_kt', 'turn_dt', 'turn_kt', 'close_dt', 'close_kt']) tot[k] = r2(rows.reduce((s, r) => s + r[k], 0));
    return { account, name: (accRow(t, account) || {}).name, from, to, rows, total: tot };
  }
  // simple mode: "accrued / paid / balance" by counterparty (from postings 60 and 62, as of date to)
  function settlementsSimple(t, to) {
    to = to || '9999-12-31'; ensureCoa(t);
    const cps = {}; for (const c of q('SELECT id,name FROM sto_acc_counterparties WHERE tenant_id=?', t)) cps[c.id] = c.name;
    const out = { suppliers: [], clients: [], we_owe: 0, owe_us: 0 };
    for (const [acct, key] of [['60', 'suppliers'], ['62', 'clients']]) {
      const m = {};
      for (const e of q('SELECT cp_id, dt, kt, amount FROM sto_acc_entries WHERE tenant_id=? AND cp_id IS NOT NULL AND date<=? AND (dt=? OR dt LIKE ? OR kt=? OR kt LIKE ?)', t, to, acct, acct + '.%', acct, acct + '.%')) {
        const r = m[e.cp_id] || (m[e.cp_id] = { d: 0, k: 0 }); if (inTree(e.dt, acct)) r.d += e.amount; if (inTree(e.kt, acct)) r.k += e.amount;
      }
      for (const [id, r] of Object.entries(m)) {
        const charged = acct === '60' ? r2(r.k) : r2(r.d), paid = acct === '60' ? r2(r.d) : r2(r.k);
        if (acct === '60' ? !charged : !(charged || paid)) continue;
        out[key].push({ id: +id, name: cps[id] || '№' + id, charged, paid, balance: r2(charged - paid) });
      }
      out[key].sort((a, b) => b.balance - a.balance);
    }
    out.we_owe = r2(out.suppliers.reduce((s, x) => s + Math.max(0, x.balance), 0)); out.owe_us = r2(out.clients.reduce((s, x) => s + Math.max(0, x.balance), 0));
    return out;
  }
  // cash balance by account (from postings: Dr - Cr by the "cash account" analytics)
  function balance(t, today_) {
    const accs = q('SELECT * FROM sto_acc_accounts WHERE tenant_id=? AND archived=0 ORDER BY id', t);
    const m = {}; for (const r of q('SELECT an_account_id id, sum(CASE WHEN dt IN (\'50\',\'51\',\'57\') THEN amount ELSE 0 END) - sum(CASE WHEN kt IN (\'50\',\'51\',\'57\') THEN amount ELSE 0 END) v FROM sto_acc_entries WHERE tenant_id=? AND an_account_id IS NOT NULL GROUP BY an_account_id', t)) m[r.id] = r.v || 0;
    const list = accs.map(a => ({ id: a.id, name: a.name, kind: a.kind, opening: a.opening, balance: r2(m[a.id] || 0) }));
    return { accounts: list, total: r2(list.reduce((s, a) => s + a.balance, 0)), date: today_ || today() };
  }

  // ---------- checks (reconciliation of simple mode and postings)
  function verify(t) {
    ensureCoa(t); const checks = []; const add = (name, a, b, detail) => checks.push({ name, old: r2(a), now: r2(b), ok: r2(a) === r2(b), detail: detail || '' });
    const accs = q('SELECT * FROM sto_acc_accounts WHERE tenant_id=? AND archived=0', t);
    for (const a of accs) {
      const legacy = a.opening + (one("SELECT coalesce(sum(CASE WHEN type='income' THEN amount ELSE -amount END),0) v FROM sto_acc_ops WHERE tenant_id=? AND account_id=?", t, a.id).v);
      const now = one("SELECT coalesce(sum(CASE WHEN dt IN ('50','51','57') THEN amount ELSE 0 END)-sum(CASE WHEN kt IN ('50','51','57') THEN amount ELSE 0 END),0) v FROM sto_acc_entries WHERE tenant_id=? AND an_account_id=? AND source<>'manual' AND doc_type IN ('op','opening')", t, a.id).v;   // the "old" accounting (sto_acc_ops + opening balance) does not know about payroll payouts (wo_payout) - they are reconciled separately below
      add('Остаток: ' + a.name, legacy, now);
    }
    // cash movements from other documents: only payroll payouts (wo_payout) are known, reconciled against the payouts table; any other source = error
    const MN = "(dt IN ('50','51','57') OR kt IN ('50','51','57'))";
    const other = q(`SELECT doc_type, count(*) n FROM sto_acc_entries WHERE tenant_id=? AND ${MN} AND source<>'manual' AND doc_type NOT IN ('op','opening','wo_payout') GROUP BY doc_type`, t);
    checks.push({ name: 'Денежные проводки только из операций, остатков и выплат ЗП', old: 0, now: other.reduce((x, r) => x + r.n, 0), ok: other.length === 0, detail: other.map(r => r.doc_type + ' x' + r.n).join(', ') });
    if (one("SELECT count(*) n FROM sqlite_master WHERE type='table' AND name='sto_wo_payouts'").n) {
      const net = one(`SELECT coalesce(sum(CASE WHEN kt IN ('50','51','57') THEN amount ELSE 0 END)-sum(CASE WHEN dt IN ('50','51','57') THEN amount ELSE 0 END),0) v FROM sto_acc_entries WHERE tenant_id=? AND doc_type='wo_payout'`, t).v;
      add('Выплаты ЗП: таблица выплат = проводки (Кт 50/51/57)', one('SELECT coalesce(sum(amount),0) v FROM sto_wo_payouts WHERE tenant_id=?', t).v, net);
    }
    const money = c => `${c} IN ('50','51','57')`;
    add('Поступления денег (приход)', one("SELECT coalesce(sum(amount),0) v FROM sto_acc_ops WHERE tenant_id=? AND type='income'", t).v, one(`SELECT coalesce(sum(amount),0) v FROM sto_acc_entries WHERE tenant_id=? AND doc_type='op' AND ${money('dt')}`, t).v);
    add('Выплаты денег (расход)', one("SELECT coalesce(sum(amount),0) v FROM sto_acc_ops WHERE tenant_id=? AND type='expense'", t).v, one(`SELECT coalesce(sum(amount),0) v FROM sto_acc_entries WHERE tenant_id=? AND doc_type='op' AND ${money('kt')}`, t).v);
    add('Начислено клиентам по актам (Дт 62)', one("SELECT coalesce(sum(total),0) v FROM sto_acc_acts WHERE tenant_id=? AND kind='act'", t).v, one("SELECT coalesce(sum(amount),0) v FROM sto_acc_entries WHERE tenant_id=? AND doc_type='act' AND (dt='62' OR dt LIKE '62.%')", t).v);
    add('Поставлено поставщиками по накладным (Кт 60)', one('SELECT coalesce(sum(total),0) v FROM sto_acc_supplies WHERE tenant_id=?', t).v, one("SELECT coalesce(sum(amount),0) v FROM sto_acc_entries WHERE tenant_id=? AND doc_type='supply' AND kt='60'", t).v);
    const o = osv(t, '1900-01-01', '9999-12-31');
    checks.push({ name: 'ОСВ за всё время: Дт = Кт (обороты и сальдо)', old: o.total.turn_dt, now: o.total.turn_kt, ok: o.ok, detail: '' });
    const bs = balanceSheet(t, '9999-12-31'); checks.push({ name: 'Баланс: актив = пассив', old: bs.total_assets, now: bs.total_passives, ok: bs.ok, detail: '' });
    const bad = one("SELECT count(*) n FROM sto_acc_entries e WHERE tenant_id=? AND (amount=0 OR NOT EXISTS (SELECT 1 FROM sto_acc_coa c WHERE c.tenant_id=e.tenant_id AND c.code=e.dt) OR NOT EXISTS (SELECT 1 FROM sto_acc_coa c WHERE c.tenant_id=e.tenant_id AND c.code=e.kt))", t).n;
    checks.push({ name: 'Все проводки ссылаются на счета плана, нулевых нет', old: 0, now: bad, ok: bad === 0, detail: '' });
    const grp = q("SELECT group_id g, round(sum(CASE WHEN dt IS NOT NULL THEN amount ELSE 0 END),2) d, round(sum(CASE WHEN kt IS NOT NULL THEN amount ELSE 0 END),2) k FROM sto_acc_entries WHERE tenant_id=? GROUP BY group_id HAVING d<>k", t).length;
    checks.push({ name: 'Каждая операция (группа проводок): Дт = Кт', old: 0, now: grp, ok: grp === 0, detail: '' });
    const unp = one("SELECT (SELECT count(*) FROM sto_acc_ops WHERE tenant_id=? AND posted=0)+(SELECT count(*) FROM sto_acc_acts WHERE tenant_id=? AND kind='act' AND posted=0)+(SELECT count(*) FROM sto_acc_supplies WHERE tenant_id=? AND posted=0) n", t, t, t).n;
    checks.push({ name: 'Нет документов без проводок', old: 0, now: unp, ok: unp === 0, detail: '' });
    return { ok: checks.every(c => c.ok), checks, manual: one("SELECT count(*) n FROM sto_acc_entries WHERE tenant_id=? AND source='manual'", t).n };
  }
  return { COA_DEFAULT, DEFAULT_GL, MONEY, MONEY_CODES, OPEN_DATE, ensureCoa, coa, accRow, saveCoa, setCategoryGl, glOfCategory, post, storno, planOp, describe, syncOpening, addManual, stornoEntry, listEntries, osv, card, analysis, balanceSheet, pnl, settleLedger, settlementsSimple, balance, verify, names };
};
