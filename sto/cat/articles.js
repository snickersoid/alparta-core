'use strict';
// ALPARTA STO - "Income and expense articles" - a configurable reference on top of sto_acc_categories (+ binding to a chart-of-accounts account).
// "Other income / expense" operations go through acc.addOperation -> double-entry postings (Dr/Cr by the article account). All functions take tenantId first.
const r2 = x => Math.round((Number(x) || 0) * 100) / 100;
const err = (msg, code) => ({ ok: false, code: code || 'bad', error: msg });

// Default article set (like a typical auto-shop accounting setup, simplified for a sole proprietor on simplified tax). auto = set by the system when acts/receipts are paid
const DEFAULTS = [
  { type: 'income', name: 'Оплата работ', gl: '90.1.1', auto: 1, note: 'Выручка от работ. Проводится автоматически при оплате акта или наряда.' },
  { type: 'income', name: 'Продажа запчастей', gl: '90.1.2', auto: 1, note: 'Выручка от запчастей. Проводится автоматически.' },
  { type: 'income', name: 'Аванс клиента', gl: '62', auto: 1, note: 'Предоплата клиента — это долг перед клиентом, а не доход, пока работа не выполнена.' },
  { type: 'income', name: 'Сдача металлолома', gl: '91.1', note: 'Сдали металлолом, старые детали. Покупка лома у клиентов — отдельная расходная статья «Покупка металлолома»; итог по ним виден в отчёте.' },
  { type: 'income', name: 'Сдача отработки и утиля (масло, АКБ, шины)', gl: '91.1', note: 'Приём отработанного масла, аккумуляторов, шин.' },
  { type: 'income', name: 'Сдача помещения или поста в аренду', gl: '91.1', note: 'Если часть площади сдаётся другому арендатору.' },
  { type: 'income', name: 'Возврат от поставщика', gl: '60', note: 'Поставщик вернул деньги за брак или переплату — уменьшает долг по счёту 60, это не доход.' },
  { type: 'income', name: 'Проценты банка, кэшбэк', gl: '91.1', note: 'Проценты на остаток по счёту и бонусы банка.' },
  { type: 'income', name: 'Взнос владельца', gl: '80', note: 'Владелец внёс свои деньги в кассу или на счёт (не доход).' },
  { type: 'income', name: 'Прочий приход', gl: '91.1', note: 'Любые прочие доходы, для которых нет отдельной статьи.' },
  { type: 'expense', name: 'Закупка запчастей', gl: '60', auto: 1, note: 'Оплата поставщикам запчастей. Проводится автоматически при оплате прихода.' },
  { type: 'expense', name: 'Зарплата', gl: '70', note: 'Весь ФОТ, включая уборщицу и разнорабочих. Сначала начисление (26.5), затем выплата (70).' },
  { type: 'expense', name: 'Налоги и взносы ИП', gl: '68.1', note: 'Патент или налог УСН и страховые взносы: начисление (26.6) и уплата (68.1).' },
  { type: 'expense', name: 'Аренда', gl: '26.1', note: 'Аренда помещения.' },
  { type: 'expense', name: 'ЖКХ', gl: '26.2', note: 'Электричество, вода, отопление, вывоз ТКО по коммунальному договору.' },
  { type: 'expense', name: 'Подписки и сервисы', gl: '26.2', note: 'Программы и сервисы, связь, интернет, телефония, облака.' },
  { type: 'expense', name: 'Вывоз мусора и утилизация', gl: '26.4', note: 'Услуги по вывозу мусора и отходов, утилизация (масла, шины, АКБ). Уборщица в штате — это «Зарплата».' },
  { type: 'expense', name: 'Хозтовары и канцелярия', gl: '26.7', note: 'Моющие средства, перчатки, ветошь, бумага, вода для кулера.' },
  { type: 'expense', name: 'Инструмент, расходники и подрядчики', gl: '26.3', note: 'Инструмент, оснастка, расходные материалы мастерской, работы сторонних исполнителей (покраска, расточка, шлифовка).' },
  { type: 'expense', name: 'Ремонт помещения и оборудования', gl: '26.8', note: 'Ремонт подъёмников, стендов, компрессора, помещения.' },
  { type: 'expense', name: 'Реклама', gl: '44.1', note: 'Реклама и маркетинг.' },
  { type: 'expense', name: 'Комиссия банка (обслуживание счёта)', gl: '91.2', note: 'Плата банку за ведение и обслуживание расчётного счёта.' },
  { type: 'expense', name: 'Эквайринг', gl: '91.2', note: 'Комиссия за приём оплаты картами и по QR.' },
  { type: 'expense', name: 'Комиссия за переводы и СБП', gl: '91.2', note: 'Комиссии за платежи, переводы и операции через СБП.' },
  { type: 'expense', name: 'Покупка металлолома', gl: '91.2', note: 'Купили металлолом у клиентов для сдачи. Сумма сопоставляется со статьёй дохода «Сдача металлолома» (в отчёте «Металлолом, итог»).' },
  { type: 'expense', name: 'Штрафы и пени', gl: '91.2', note: 'Штрафы, пени, неустойки.' },
  { type: 'expense', name: 'Вывод владельцем', gl: '80', note: 'Владелец забрал деньги себе (не расход бизнеса).' },
  { type: 'expense', name: 'Прочий расход', gl: '26.9', note: 'Прочие расходы, для которых нет отдельной статьи.' },
  // not everyone has them - archived (disabled), enabled with one "Enable" button
  { type: 'expense', name: 'Лизинг', gl: '26.9', off: 1, note: 'Лизинговые платежи за оборудование или авто.' },
  { type: 'expense', name: 'Кредит (платежи и проценты)', gl: '91.2', off: 1, note: 'Платежи по кредиту и проценты банку.' },
  { type: 'expense', name: 'Охрана', gl: '26.4', off: 1, note: 'Охрана помещения, сигнализация, пультовая.' }
];
// for a new tenant and existing ones (once, cat_v2) bring the set in line with the accountant's answers
const RENAMES = [
  ['expense', 'Уборка и вывоз мусора', 'Вывоз мусора и утилизация'], ['expense', 'Налоги и взносы', 'Налоги и взносы ИП'], ['expense', 'Коммунальные и связь', 'ЖКХ'],
  ['expense', 'Банковские услуги и эквайринг', 'Эквайринг'], ['income', 'Продажа металлолома', 'Сдача металлолома'], ['expense', 'Инструмент и расходники', 'Инструмент, расходники и подрядчики']
];
const MERGED_AWAY = ['Расходные материалы для работ', 'Услуги сторонних исполнителей'];   // merged into "Tools, consumables and contractors"
const OPTIONAL = new Set(DEFAULTS.filter(d => d.off).map(d => d.name.toLowerCase()));
const BANK = ['Комиссия банка (обслуживание счёта)', 'Эквайринг', 'Комиссия за переводы и СБП', 'Банковские услуги и эквайринг'];
const TAX_MODES = { patent: 'Патент', usn_income: 'УСН «доходы»', usn_dr: 'УСН «доходы − расходы»' };
const TAX_HINT = {
  patent: 'Патент: налог фиксированный (стоимость патента), с оборота не считается — считайте по патенту. В отчёте — доходы, расходы и взносы для управленческой картины.',
  usn_income: 'УСН «доходы» (6%): налог считается от доходов; страховые взносы ИП уменьшают налог. Расходы на налог не влияют. Расчёт налога здесь не ведётся.',
  usn_dr: 'УСН «доходы − расходы» (15%): налог считается с разницы, расходы нужно подтверждать документами (минимальный налог 1% от доходов). Расчёт налога здесь не ведётся.'
};
// new chart-of-accounts accounts for the articles (added to sto_acc_coa when the module is connected)
const COA_ADD = [
  ['26.4', 'Уборка, вывоз мусора, охрана', 'A', 'exp', '26', 0],
  ['26.7', 'Хозтовары и канцелярия', 'A', 'exp', '26', 0],
  ['26.8', 'Ремонт помещения и оборудования', 'A', 'exp', '26', 0]
];
const NONPNL = new Set(['60', '62', '76', '80']);   // cash movement that is not period income/expense: supplier purchases, advances, other settlements, owner contributions/withdrawals
const ALLOW_BAL = { income: ['60', '62', '76', '80'], expense: ['60', '70', '68.1', '76', '80'] };

module.exports = function articles(db, ledger, accApi) {
  db.function('ulower', s => (s == null ? null : String(s).toLowerCase()));   // SQLite lower() does not understand Cyrillic
  const q = (s, ...a) => db.prepare(s).all(...a), one = (s, ...a) => db.prepare(s).get(...a), run = (s, ...a) => db.prepare(s).run(...a);
  const L = ledger;
  const defByName = {}; for (const d of DEFAULTS) defByName[d.type + '|' + d.name.toLowerCase()] = d;

  // chart-of-accounts accounts required by the articles; safe to call many times
  function ensureCoa(t) {
    L.ensureCoa(t);
    const have = new Set(q('SELECT code FROM sto_acc_coa WHERE tenant_id=?', t).map(r => r.code));
    const mx = one('SELECT coalesce(max(sort),0) s FROM sto_acc_coa WHERE tenant_id=?', t).s;
    COA_ADD.forEach((a, i) => { if (!have.has(a[0])) run('INSERT INTO sto_acc_coa(tenant_id,code,name,kind,section,parent,grp,sort,system) VALUES (?,?,?,?,?,?,?,?,1)', t, a[0], a[1], a[2], a[3], a[4], a[5], mx + 10 * (i + 1)); });
  }
  // initial tenant setup: add the missing standard articles once, then the whole set is under the owner's control (sort>0 = "set configured")
  const getSet = t => { const r = one('SELECT data FROM sto_acc_settings WHERE tenant_id=?', t); try { return JSON.parse(r && r.data || '{}'); } catch { return {}; } };
  const putSet = (t, d) => run('INSERT INTO sto_acc_settings(tenant_id,data) VALUES (?,?) ON CONFLICT(tenant_id) DO UPDATE SET data=excluded.data', t, JSON.stringify(d));
  // one-time migration of a tenant's article set: renames (operations stay linked), new articles, archiving the unneeded. Postings are not touched.
  function migrateV2(t) {
    db.transaction(() => {
      const mx = () => one('SELECT coalesce(max(sort),0)+1 s FROM sto_acc_categories WHERE tenant_id=?', t).s;
      for (const [type, from, to] of RENAMES) {
        const o = one('SELECT * FROM sto_acc_categories WHERE tenant_id=? AND type=? AND ulower(name)=ulower(?)', t, type, from);
        if (!o || one('SELECT 1 x FROM sto_acc_categories WHERE tenant_id=? AND type=? AND ulower(name)=ulower(?)', t, type, to)) continue;
        const d = DEFAULTS.find(x => x.type === type && x.name === to);
        run('UPDATE sto_acc_categories SET name=?, note=? WHERE id=?', to, d.note, o.id);
        run('UPDATE sto_acc_ops SET category=? WHERE tenant_id=? AND type=? AND ulower(category)=ulower(?)', to, t, type, from);
      }
      for (const n of MERGED_AWAY) {
        const o = one("SELECT * FROM sto_acc_categories WHERE tenant_id=? AND type='expense' AND ulower(name)=ulower(?)", t, n); if (!o) continue;
        if (one("SELECT 1 x FROM sto_acc_ops WHERE tenant_id=? AND type='expense' AND ulower(category)=ulower(?)", t, n)) run('UPDATE sto_acc_categories SET archived=1 WHERE id=?', o.id);
        else run('DELETE FROM sto_acc_categories WHERE id=?', o.id);
      }
      for (const d of DEFAULTS) {
        const ex = one('SELECT * FROM sto_acc_categories WHERE tenant_id=? AND type=? AND ulower(name)=ulower(?)', t, d.type, d.name);
        if (!ex) run('INSERT INTO sto_acc_categories(tenant_id,name,type,gl,note,sort,archived) VALUES (?,?,?,?,?,?,?)', t, d.name, d.type, d.gl, d.note, mx(), d.off ? 1 : 0);
        else if (d.name === 'Зарплата' && /^Выплата сотрудникам/.test(ex.note || '')) run('UPDATE sto_acc_categories SET note=? WHERE id=?', d.note, ex.id);
      }
      // order as in the standard set, custom articles follow
      const pos = {}; DEFAULTS.forEach((d, i) => { pos[d.type + '|' + d.name.toLowerCase()] = i + 1; });
      for (const c of q('SELECT id,type,name,sort FROM sto_acc_categories WHERE tenant_id=?', t)) { const p = pos[c.type + '|' + c.name.toLowerCase()]; run('UPDATE sto_acc_categories SET sort=? WHERE id=?', p || 1000 + c.sort, c.id); }
      // unneeded 20.x accounts: remove from the chart only if there are no postings or articles on them
      for (const code of ['20.1', '20.2', '20']) {
        if (one('SELECT 1 x FROM sto_acc_entries WHERE tenant_id=? AND (dt=? OR kt=? OR dt LIKE ? OR kt LIKE ?)', t, code, code, code + '.%', code + '.%') || one('SELECT 1 x FROM sto_acc_categories WHERE tenant_id=? AND gl LIKE ?', t, code + '%')) continue;
        run('UPDATE sto_acc_coa SET archived=1 WHERE tenant_id=? AND code=?', t, code);
      }
      const st = getSet(t); st.cat_v2 = 1; if (!st.tax_mode) st.tax_mode = 'patent'; putSet(t, st);
    })();
  }
  function init(t) {
    ensureCoa(t);
    if (!getSet(t).cat_v2) { if (!one('SELECT 1 x FROM sto_acc_categories WHERE tenant_id=?', t)) { restoreDefaults(t, true); run('UPDATE sto_acc_categories SET sort=id WHERE tenant_id=? AND sort=0', t); const st = getSet(t); st.cat_v2 = 1; if (!st.tax_mode) st.tax_mode = 'patent'; putSet(t, st); } else migrateV2(t); }
    if (!one('SELECT 1 x FROM sto_acc_categories WHERE tenant_id=?', t)) { restoreDefaults(t, true); run('UPDATE sto_acc_categories SET sort=id WHERE tenant_id=? AND sort=0', t); return; }
    if (!one('SELECT 1 x FROM sto_acc_categories WHERE tenant_id=? AND sort>0', t)) { restoreDefaults(t, true); run('UPDATE sto_acc_categories SET sort=id WHERE tenant_id=? AND sort=0', t); }
  }
  function restoreDefaults(t, quiet) {
    ensureCoa(t); let added = 0;
    for (const d of DEFAULTS) {
      const ex = one('SELECT * FROM sto_acc_categories WHERE tenant_id=? AND type=? AND ulower(name)=ulower(?)', t, d.type, d.name);
      if (!ex) { run('INSERT INTO sto_acc_categories(tenant_id,name,type,gl,note,sort,archived) VALUES (?,?,?,?,?,?,?)', t, d.name, d.type, d.gl, d.note, quiet ? 0 : one('SELECT coalesce(max(sort),0)+1 s FROM sto_acc_categories WHERE tenant_id=?', t).s, d.off ? 1 : 0); if (!d.off) added++; }
      else { if (!ex.gl) run('UPDATE sto_acc_categories SET gl=? WHERE id=?', d.gl, ex.id); if (ex.archived && !quiet && !d.off) { run('UPDATE sto_acc_categories SET archived=0 WHERE id=?', ex.id); added++; } if (!ex.note) run('UPDATE sto_acc_categories SET note=? WHERE id=?', d.note, ex.id); }
    }
    if (!quiet) run('UPDATE sto_acc_categories SET sort=id WHERE tenant_id=? AND sort=0', t);
    return { ok: true, added };
  }
  const glName = (t, code) => { const a = code && one('SELECT name FROM sto_acc_coa WHERE tenant_id=? AND code=?', t, code); return a ? a.name : ''; };
  function shape(t, c, st) {
    const d = defByName[c.type + '|' + c.name.toLowerCase()], s = st && st[c.type + '|' + c.name.toLowerCase()];
    return { id: c.id, name: c.name, type: c.type, gl: c.gl || '', glName: glName(t, c.gl), note: c.note || '', archived: !!c.archived, sort: c.sort, standard: !!d, auto: !!(d && d.auto), optional: OPTIONAL.has(c.name.toLowerCase()), ops: s ? s.n : 0, sum: s ? r2(s.sum) : 0 };
  }
  function list(t, o) {
    init(t); o = o || {};
    const st = {}; for (const r of q('SELECT type, ulower(category) c, count(*) n, sum(amount) sum FROM sto_acc_ops WHERE tenant_id=? GROUP BY type, ulower(category)', t)) st[r.type + '|' + r.c] = r;
    const rows = q(`SELECT * FROM sto_acc_categories WHERE tenant_id=? ${o.archived === '1' ? '' : "AND (archived=0 OR ulower(name) IN ('" + [...OPTIONAL].join("','") + "'))"} ORDER BY type DESC, sort, id`, t);
    return { ok: true, articles: rows.map(c => shape(t, c, st)) };
  }
  // accounts available for binding an article
  function glOptions(t, type) {
    ensureCoa(t); const allow = ALLOW_BAL[type === 'income' ? 'income' : 'expense'], sec = type === 'income' ? 'inc' : 'exp';
    return q('SELECT code,name,section,grp FROM sto_acc_coa WHERE tenant_id=? AND archived=0 ORDER BY sort, code', t).filter(a => !a.grp && (a.section === sec || allow.includes(a.code))).map(a => ({ code: a.code, name: a.name }));
  }
  function save(t, d) {
    init(t); d = d || {};
    const name = String(d.name || '').trim().replace(/\s+/g, ' ').slice(0, 80); if (!name) return err('Укажите название статьи');
    const type = d.type === 'income' ? 'income' : d.type === 'expense' ? 'expense' : null; if (!type) return err('Выберите тип: приход или расход');
    const gl = String(d.gl || '').trim(); if (!gl) return err('Выберите счёт учёта'); if (!glOptions(t, type).some(a => a.code === gl)) return err(`Счёт ${gl} не подходит для ${type === 'income' ? 'прихода' : 'расхода'}`);
    const note = String(d.note || '').slice(0, 300);
    const dup = one('SELECT id FROM sto_acc_categories WHERE tenant_id=? AND type=? AND ulower(name)=ulower(?) AND id!=?', t, type, name, +d.id || 0); if (dup) return err('Статья с таким названием уже есть');
    if (d.id) {
      const c = one('SELECT * FROM sto_acc_categories WHERE id=? AND tenant_id=?', +d.id, t); if (!c) return err('Статья не найдена', 'not_found');
      const sd = defByName[c.type + '|' + c.name.toLowerCase()];
      if (sd && sd.auto && (c.name !== name || c.type !== type)) return err('Эту статью система использует сама (оплата актов, закупки) — переименовать нельзя; можно изменить счёт и описание');
      if (c.type !== type && one('SELECT 1 x FROM sto_acc_ops WHERE tenant_id=? AND type=? AND ulower(category)=ulower(?)', t, c.type, c.name)) return err('По статье уже есть операции — тип менять нельзя');
      db.transaction(() => {
        run('UPDATE sto_acc_categories SET name=?, type=?, gl=?, note=? WHERE id=?', name, type, gl, note, c.id);
        if (c.name !== name) run('UPDATE sto_acc_ops SET category=? WHERE tenant_id=? AND type=? AND ulower(category)=ulower(?)', name, t, c.type, c.name);   // operations stay linked to the article
      })();
      return { ok: true, id: c.id };
    }
    const sort = one('SELECT coalesce(max(sort),0)+1 s FROM sto_acc_categories WHERE tenant_id=?', t).s;
    return { ok: true, id: +run('INSERT INTO sto_acc_categories(tenant_id,name,type,gl,note,sort) VALUES (?,?,?,?,?,?)', t, name, type, gl, note, sort).lastInsertRowid };
  }
  // an article with operations and the standard ones are not physically deleted - archived only (postings are untouchable)
  function remove(t, id) {
    const c = one('SELECT * FROM sto_acc_categories WHERE id=? AND tenant_id=?', +id, t); if (!c) return err('Статья не найдена', 'not_found');
    const sd = defByName[c.type + '|' + c.name.toLowerCase()]; if (sd && sd.auto) return err('Эту статью система использует сама — её можно только скрыть через смену счёта, но не удалить');
    run('UPDATE sto_acc_categories SET archived=1 WHERE id=?', c.id); return { ok: true, archived: true };
  }
  function restore(t, id) { return run('UPDATE sto_acc_categories SET archived=0 WHERE id=? AND tenant_id=?', +id, t).changes ? { ok: true } : err('Статья не найдена', 'not_found'); }
  function reorder(t, ids) { (ids || []).forEach((id, i) => run('UPDATE sto_acc_categories SET sort=? WHERE id=? AND tenant_id=?', i + 1, +id, t)); return { ok: true }; }

  // ---------- list import (e.g. from an accountant): "Name; income/expense; account; note". The account may be omitted - we will pick one ----------
  const guessGl = (type, name) => {
    const s = name.toLowerCase();
    if (type === 'income') return /метал|утиль|лом|аренд|процент|кэшбэк|кешбэк|прочи/.test(s) ? '91.1' : /аванс|предоплат/.test(s) ? '62' : /работ|услуг/.test(s) ? '90.1.1' : /запчаст|товар/.test(s) ? '90.1.2' : '91.1';
    if (/зарплат|оплата труда|аванс.*сотруд|премия/.test(s)) return '70';
    if (/налог|взнос|усн|пфр|ндфл/.test(s)) return '68.1';
    if (/аренд/.test(s)) return '26.1'; if (/жкх|коммун|электр|вода|отоплен|связь|интернет|телефон|подписк|сервис/.test(s)) return '26.2';
    if (/убор|клининг|мусор|охран/.test(s)) return '26.4'; if (/хоз|канцел|моющ/.test(s)) return '26.7'; if (/ремонт/.test(s)) return '26.8';
    if (/реклам|маркетинг/.test(s)) return '44.1'; if (/банк|эквайр|комисс/.test(s)) return '91.2'; if (/штраф|пени|неустойк/.test(s)) return '91.2';
    if (/инструмент|расходник/.test(s)) return '26.3'; if (/закуп|запчаст|поставщик/.test(s)) return '60'; if (/субподряд|сторонн|подрядчик|материал/.test(s)) return '26.3';
    return '26.9';
  };
  function importRows(t, rows, { dry } = {}) {
    init(t); if (!rows || !rows.length) return err('Список пустой');
    let start = 0; const h = rows[0].map(x => String(x || '').toLowerCase());
    const hasHead = h.some(x => /назван|статья/.test(x)) && h.some(x => /тип|приход|расход|вид/.test(x)); if (hasHead) start = 1;
    const ci = hasHead ? { name: h.findIndex(x => /назван|статья/.test(x)), type: h.findIndex(x => /тип|вид/.test(x)), gl: h.findIndex(x => /счёт|счет|gl/.test(x)), note: h.findIndex(x => /примеч|коммент|описан/.test(x)) } : { name: 0, type: 1, gl: 2, note: 3 };
    const out = { created: 0, updated: 0, skipped: 0, errors: [], items: [] };
    db.transaction(() => {
      rows.slice(start).forEach((r, i) => {
        if (!r.some(x => String(x || '').trim())) return;
        const name = String(r[ci.name] || '').trim(), ts = String(r[ci.type] || '').toLowerCase();
        const type = /прих|доход|income|\+/.test(ts) ? 'income' : /расх|expense|-|−/.test(ts) ? 'expense' : null;
        if (!name || !type) { out.skipped++; out.errors.push(`Строка ${i + 1 + start}: нужны название и тип (приход/расход)`); return; }
        const given = ci.gl >= 0 ? String(r[ci.gl] || '').trim() : '', gl = given || guessGl(type, name);
        const ex = one('SELECT id,gl FROM sto_acc_categories WHERE tenant_id=? AND type=? AND ulower(name)=ulower(?)', t, type, name);
        const d = { id: ex && ex.id, name, type, gl: given || (ex && ex.gl) || gl, note: ci.note >= 0 ? String(r[ci.note] || '') : '' };
        if (ex && !given && !d.note) { out.skipped++; return; }
        if (dry) { out.items.push({ name, type, gl: d.gl, exists: !!ex }); ex ? out.updated++ : out.created++; return; }
        const s = save(t, d); if (!s.ok) { out.skipped++; out.errors.push(`Строка ${i + 1 + start}: ${s.error}`); return; }
        out.items.push({ name, type, gl: d.gl, exists: !!ex }); ex ? out.updated++ : out.created++;
      });
    })();
    return Object.assign({ ok: true, dry: !!dry }, out);
  }
  const HEAD = ['Название статьи', 'Тип (приход/расход)', 'Счёт учёта', 'Примечание'];
  const exportRows = t => list(t, {}).articles.map(a => [a.name, a.type === 'income' ? 'приход' : 'расход', a.gl, a.note]);

  // ---------- "other income / expense" operation ----------
  async function quickOp(t, d, receipt) {
    init(t); d = d || {};
    const c = one('SELECT * FROM sto_acc_categories WHERE id=? AND tenant_id=? AND archived=0', +d.articleId, t); if (!c) return err('Выберите статью');
    const amount = r2(String(d.amount || '').replace(',', '.')); if (!(amount > 0)) return err('Сумма должна быть больше нуля');
    // the counterparty is linked (settlements 60/62) only for articles on settlement accounts; for the rest (scrap metal, cleaning...) it is just a label so as not to distort settlements
    const cpName = String(d.counterparty || '').trim().slice(0, 150), link = ['60', '62'].includes(c.gl);
    const op = accApi.addOperation(t, { type: c.type, amount, date: d.date || undefined, account: d.account || undefined, category: c.name, gl: c.gl || undefined, counterparty: link && cpName ? cpName : undefined, comment: String(d.comment || '').slice(0, 500) || undefined, source: 'ui' });
    if (!link && cpName) { run('UPDATE sto_acc_ops SET cp_name=? WHERE id=?', cpName, op.id); op.cp_name = cpName; }
    if (receipt) run('UPDATE sto_acc_ops SET receipt=? WHERE id=?', receipt, op.id);
    return { ok: true, op };
  }
  function report(t, from, to) {
    init(t); const re = x => /^\d{4}-\d{2}-\d{2}$/.test(x || '');
    const d = new Date(); const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0');
    from = re(from) ? from : `${y}-${m}-01`; to = re(to) ? to : `${y}-${m}-31`;
    const rows = q(`SELECT o.type, o.category name, count(*) n, sum(o.amount) sum, (SELECT gl FROM sto_acc_categories c WHERE c.tenant_id=o.tenant_id AND c.type=o.type AND ulower(c.name)=ulower(o.category) LIMIT 1) gl
      FROM sto_acc_ops o WHERE o.tenant_id=? AND o.date>=? AND o.date<=? GROUP BY o.type, ulower(o.category) ORDER BY o.type DESC, sum DESC`, t, from, to);
    const mk = r => ({ name: r.name || 'Без статьи', type: r.type, gl: r.gl || '', n: r.n, sum: r2(r.sum), pnl: !NONPNL.has(r.gl || '') });
    const all = rows.map(mk), pnl = all.filter(x => x.pnl), other = all.filter(x => !x.pnl);
    const inc = pnl.filter(x => x.type === 'income'), exp = pnl.filter(x => x.type === 'expense');
    const sum = a => r2(a.reduce((s, x) => s + x.sum, 0));
    const find = (a, n) => a.find(x => x.name.toLowerCase() === n.toLowerCase()), g = [];
    const sc = find(inc, 'Сдача металлолома'), sb = find(exp, 'Покупка металлолома');
    if (sc || sb) g.push({ key: 'scrap', name: 'Металлолом, итог', sum: r2((sc ? sc.sum : 0) - (sb ? sb.sum : 0)), note: `сдача ${r2(sc ? sc.sum : 0)} − покупка ${r2(sb ? sb.sum : 0)}`, parts: [sc, sb].filter(Boolean).map(x => x.name) });
    const bk = exp.filter(x => BANK.some(b => b.toLowerCase() === x.name.toLowerCase()));
    if (bk.length) g.push({ key: 'bank', name: 'Банк, всего', sum: sum(bk), note: bk.map(x => x.name).join(' + '), parts: bk.map(x => x.name) });
    const tm = TAX_MODES[getSet(t).tax_mode] ? getSet(t).tax_mode : 'patent';
    return { ok: true, from, to, groups: g, taxMode: tm, taxModeName: TAX_MODES[tm], taxHint: TAX_HINT[tm], income: { rows: inc, total: sum(inc) }, expense: { rows: exp, total: sum(exp) }, profit: r2(sum(inc) - sum(exp)),
      other: { rows: other, in: sum(other.filter(x => x.type === 'income')), out: sum(other.filter(x => x.type === 'expense')) },
      note: 'Отчёт по денежным операциям (кассовый метод, как для ИП на УСН «доходы»). Закупка запчастей, взносы владельца и авансы клиентов показаны отдельно — это движение денег, а не доход или расход периода.' };
  }
  function ops(t, o) {
    o = o || {}; const w = ['o.tenant_id=?'], a = [t];
    if (o.from) { w.push('o.date>=?'); a.push(o.from); } if (o.to) { w.push('o.date<=?'); a.push(o.to); } if (o.article) { w.push('ulower(o.category)=ulower(?)'); a.push(o.article); } if (o.type) { w.push('o.type=?'); a.push(o.type); }
    const rows = q(`SELECT o.id,o.date,o.type,o.amount,o.category,o.cp_name,o.comment,o.receipt,o.source,ac.name account FROM sto_acc_ops o LEFT JOIN sto_acc_accounts ac ON ac.id=o.account_id WHERE ${w.join(' AND ')} ORDER BY o.date DESC, o.id DESC LIMIT ?`, ...a, Math.min(+o.limit || 100, 1000));
    return { ok: true, ops: rows.map(r => ({ ...r, hasReceipt: !!r.receipt, receipt: undefined })) };
  }
  const receiptOf = (t, opId) => { const r = one('SELECT receipt FROM sto_acc_ops WHERE id=? AND tenant_id=?', +opId, t); return r && r.receipt || null; };

  return { DEFAULTS, TAX_MODES, COA_ADD, init, ensureCoa, restoreDefaults, list, glOptions, save, remove, restore, reorder, importRows, HEAD, exportRows, quickOp, report, ops, receiptOf };
};
