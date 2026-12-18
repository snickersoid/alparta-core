'use strict';
// ALPARTA Auto Shop · "Works" catalog (2026-12-09): groups, default masters, master skills, archive/delete, import/export.
// Loaded from wo/logic.js (defaultMaster, skillWarn) and from sto/cat ("Works" page). All functions take tenantId as the first argument.
const r2 = x => Math.round((Number(x) || 0) * 100) / 100;
const err = (code, msg) => ({ ok: false, code, error: msg });
const CLS = ['econ', 'mid', 'premium', 'suv', 'lcv'];

module.exports = function works(db, L) {
  db.function('ulower', s => (s == null ? null : String(s).toLowerCase()));   // SQLite lower() does not handle Cyrillic
  const q = (s, ...a) => db.prepare(s).all(...a), one = (s, ...a) => db.prepare(s).get(...a), run = (s, ...a) => db.prepare(s).run(...a);
  const hasTable = n => !!one("SELECT 1 x FROM sqlite_master WHERE type='table' AND name=?", n);
  const masters = (t, all) => hasTable('sto_crm_masters') ? q(`SELECT id,name,speciality,active FROM sto_crm_masters WHERE tenant_id=? ${all ? '' : 'AND active=1'} ORDER BY id`, t) : [];
  const activeMaster = (t, id) => hasTable('sto_crm_masters') ? one('SELECT id FROM sto_crm_masters WHERE id=? AND tenant_id=? AND active=1', +id, t) : null;

  // ---------- masters and skills ----------
  const skillsOf = (t, mid) => q('SELECT grp FROM sto_wo_master_skills WHERE tenant_id=? AND master_id=?', t, +mid).map(x => x.grp);
  function setSkills(t, mid, groups) {
    if (!one('SELECT 1 x FROM sto_crm_masters WHERE id=? AND tenant_id=?', +mid, t)) return err('no_master', 'Мастер не найден');
    const list = [...new Set((groups || []).map(x => String(x || '').trim()).filter(Boolean))];
    db.transaction(() => { run('DELETE FROM sto_wo_master_skills WHERE tenant_id=? AND master_id=?', t, +mid); for (const g of list) run('INSERT INTO sto_wo_master_skills(tenant_id,master_id,grp) VALUES (?,?,?)', t, +mid, g); })();
    return { ok: true, skills: list };
  }
  // a master without skills = generalist (can do anything). With skills - a work from another group gives a warning (or a refusal in strict mode)
  function skillWarn(t, mid, grp) {
    if (!mid || !grp) return null;
    const sk = skillsOf(t, mid); if (!sk.length || sk.includes(grp)) return null;
    const m = one('SELECT name FROM sto_crm_masters WHERE id=?', +mid);
    return `У мастера ${m ? m.name : '#' + mid} нет навыка «${grp}» (его навыки: ${sk.join(', ')})`;
  }
  const strict = t => { const r = one("SELECT value FROM sto_wo_settings WHERE tenant_id=? AND key='strict_skills'", t); return !!(r && r.value === '1'); };
  const setStrict = (t, on) => { run("INSERT INTO sto_wo_settings(tenant_id,key,value) VALUES (?,?,?) ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value", t, 'strict_skills', on ? '1' : '0'); return { ok: true, strict: !!on }; };
  // default master for a work: among assigned ones (active; if the order master is among them - that one; otherwise the least loaded)
  function defaultMaster(t, normId, orderMechId) {
    if (!normId) return null;
    const ids = q('SELECT master_id FROM sto_wo_norm_masters WHERE tenant_id=? AND norm_id=? AND is_default=1', t, +normId).map(x => x.master_id).filter(id => activeMaster(t, id));
    if (!ids.length) return null;
    if (orderMechId && ids.includes(+orderMechId)) return +orderMechId;
    if (ids.length === 1) return ids[0];
    const load = id => (one("SELECT count(*) c FROM sto_wo_works w JOIN sto_wo_orders o ON o.id=w.order_id WHERE w.tenant_id=? AND w.mechanic_id=? AND w.done=0 AND o.status NOT IN ('issued','cancelled')", t, id) || { c: 0 }).c;
    return ids.map(id => [id, load(id)]).sort((a, b) => a[1] - b[1] || a[0] - b[0])[0][0];
  }
  const normMasters = (t, normId) => q('SELECT master_id,is_default FROM sto_wo_norm_masters WHERE tenant_id=? AND norm_id=?', t, +normId);
  function setNormMasters(t, normId, ids) {
    const list = [...new Set((ids || []).map(Number).filter(x => x > 0))];
    db.transaction(() => { run('DELETE FROM sto_wo_norm_masters WHERE tenant_id=? AND norm_id=?', t, +normId); for (const m of list) if (one('SELECT 1 x FROM sto_crm_masters WHERE id=? AND tenant_id=?', m, t)) run('INSERT INTO sto_wo_norm_masters(tenant_id,norm_id,master_id,is_default) VALUES (?,?,?,1)', t, +normId, m); })();
  }

  // ---------- groups ----------
  function groups(t) {
    L.ensureTenant(t);
    const m = new Map();
    for (const g of q("SELECT grp name, count(*) n, sum(active) act FROM sto_wo_norms WHERE tenant_id=? AND make='' GROUP BY grp ORDER BY min(id)", t)) m.set(g.name, { name: g.name, n: g.n, active: g.act || 0 });
    for (const g of q('SELECT name FROM sto_wo_groups WHERE tenant_id=? ORDER BY sort,name', t)) if (!m.has(g.name)) m.set(g.name, { name: g.name, n: 0, active: 0 });
    return [...m.values()];
  }
  function addGroup(t, name) { name = String(name || '').trim().slice(0, 80); if (!name) return err('no_name', 'Укажите название группы'); run('INSERT OR IGNORE INTO sto_wo_groups(tenant_id,name,sort) VALUES (?,?,(SELECT coalesce(max(sort),0)+1 FROM sto_wo_groups WHERE tenant_id=?))', t, name, t); return { ok: true, name }; }
  function renameGroup(t, from, to) {
    to = String(to || '').trim().slice(0, 80); if (!to) return err('no_name', 'Укажите новое название'); if (!from) return err('no_name', 'Не указана группа');
    db.transaction(() => {
      run('UPDATE sto_wo_norms SET grp=? WHERE tenant_id=? AND grp=?', to, t, from);
      run('UPDATE sto_wo_rates SET grp=? WHERE tenant_id=? AND grp=?', to, t, from);
      run('UPDATE sto_wo_works SET grp=? WHERE tenant_id=? AND grp=?', to, t, from);
      run('INSERT OR IGNORE INTO sto_wo_master_skills(tenant_id,master_id,grp) SELECT tenant_id,master_id,? FROM sto_wo_master_skills WHERE tenant_id=? AND grp=?', to, t, from);
      run('DELETE FROM sto_wo_master_skills WHERE tenant_id=? AND grp=?', t, from);
      run('INSERT OR IGNORE INTO sto_wo_groups(tenant_id,name) VALUES (?,?)', t, to); run('DELETE FROM sto_wo_groups WHERE tenant_id=? AND name=?', t, from);
    })();
    return { ok: true };
  }
  function deleteGroup(t, name) {
    const n = one("SELECT count(*) c FROM sto_wo_norms WHERE tenant_id=? AND grp=? AND active=1", t, name).c;
    if (n) return err('not_empty', `В группе ещё ${n} работ — перенесите или архивируйте их`);
    run('DELETE FROM sto_wo_groups WHERE tenant_id=? AND name=?', t, name); return { ok: true };
  }

  // ---------- catalog ----------
  const usage = (t, id) => one('SELECT count(*) c FROM sto_wo_works WHERE tenant_id=? AND norm_id=?', t, +id).c;
  function shape(t, n, extra) {
    const rt = L.rateFor(t, n.grp, 'mid'), fixed = n.fixed_price || 0;
    return { id: n.id, grp: n.grp, name: n.name, hours: n.hours, rate: rt.rate, rateName: rt.rateName, fixedPrice: fixed, price: fixed > 0 ? r2(fixed) : r2(n.hours * rt.rate), priceMode: fixed > 0 ? 'fixed' : 'rate',
      classes: n.classes ? n.classes.split(',').filter(Boolean) : [], make: n.make, model: n.model, note: n.note || '', approx: !!n.approx, source: n.source, active: !!n.active,
      masterIds: normMasters(t, n.id).filter(x => x.is_default).map(x => x.master_id), used: extra ? extra.used : undefined };
  }
  function list(t, o) {
    L.ensureTenant(t); o = o || {};
    const w = ['tenant_id=?', "make=''"], a = [t];
    if (o.archived === '1' || o.archived === true) w.push('active=0'); else w.push('active=1');
    if (o.grp) { w.push('grp=?'); a.push(o.grp); }
    let rows = q(`SELECT * FROM sto_wo_norms WHERE ${w.join(' AND ')} ORDER BY id`, ...a);
    const words = String(o.q || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) rows = rows.filter(n => words.every(x => (n.name + ' ' + n.grp).toLowerCase().includes(x)));
    if (o.master) { const mid = +o.master; rows = rows.filter(n => one('SELECT 1 x FROM sto_wo_norm_masters WHERE tenant_id=? AND norm_id=? AND master_id=?', t, n.id, mid)); }
    const total = rows.length; rows = rows.slice(+o.offset || 0, (+o.offset || 0) + Math.min(+o.limit || 500, 2000));
    return { ok: true, total, works: rows.map(n => shape(t, n, { used: usage(t, n.id) })) };
  }
  function get(t, id) {
    const n = one('SELECT * FROM sto_wo_norms WHERE id=? AND tenant_id=?', +id, t); if (!n) return err('not_found', 'Работа не найдена');
    const s = shape(t, n, { used: usage(t, n.id) });
    s.overrides = q("SELECT id,make,model,hours,approx FROM sto_wo_norms WHERE tenant_id=? AND active=1 AND name=? AND make!='' ORDER BY make,model", t, n.name);
    return { ok: true, work: s };
  }
  function save(t, d) {
    L.ensureTenant(t); d = d || {};
    const name = String(d.name || '').trim().slice(0, 200); if (!name) return err('no_name', 'Укажите название работы');
    const hours = Number(d.hours); if (!(hours > 0 && hours <= 200)) return err('bad_hours', 'Нормо-часы: число от 0.05 до 200');
    const fixed = d.fixedPrice === '' || d.fixedPrice == null ? 0 : Number(d.fixedPrice); if (!(fixed >= 0 && fixed < 10000000)) return err('bad_price', 'Цена: число не меньше нуля');
    let classes = Array.isArray(d.classes) ? d.classes : String(d.classes || '').split(',');
    classes = classes.map(x => String(x).trim()).filter(x => CLS.includes(x)); if (classes.length === CLS.length) classes = [];
    const grp = String(d.grp || '').trim().slice(0, 80); if (!grp) return err('no_group', 'Выберите группу работ');
    const dup = one("SELECT id FROM sto_wo_norms WHERE tenant_id=? AND make='' AND ulower(name)=ulower(?) AND ulower(grp)=ulower(?) AND active=1 AND id!=?", t, name, grp, +d.id || 0);
    if (dup) return err('duplicate', 'Такая работа в этой группе уже есть');
    const note = String(d.note || '').slice(0, 300);
    let id;
    if (d.id) {
      const c = one('SELECT * FROM sto_wo_norms WHERE id=? AND tenant_id=?', +d.id, t); if (!c) return err('not_found', 'Работа не найдена');
      db.transaction(() => {
        run('UPDATE sto_wo_norms SET grp=?,name=?,hours=?,fixed_price=?,classes=?,note=?,approx=?,source=? WHERE id=?', grp, name, r2(hours), r2(fixed), classes.join(','), note, d.approx ? 1 : 0, c.source === 'base' ? 'edited' : c.source, c.id);
        if (c.name !== name) run("UPDATE sto_wo_norms SET name=?, grp=? WHERE tenant_id=? AND name=? AND make!=''", name, grp, t, c.name);   // exact make norms move together with the work
        else if (c.grp !== grp) run("UPDATE sto_wo_norms SET grp=? WHERE tenant_id=? AND name=? AND make!=''", grp, t, c.name);
      })(); id = c.id;
    } else {
      id = +run("INSERT INTO sto_wo_norms(tenant_id,grp,name,hours,make,model,note,approx,source,fixed_price,classes) VALUES (?,?,?,?,'','',?,?,'own',?,?)", t, grp, name, r2(hours), note, d.approx ? 1 : 0, r2(fixed), classes.join(',')).lastInsertRowid;
    }
    run('INSERT OR IGNORE INTO sto_wo_groups(tenant_id,name,sort) VALUES (?,?,(SELECT coalesce(max(sort),0)+1 FROM sto_wo_groups WHERE tenant_id=?))', t, grp, t);
    if (d.masterIds !== undefined) setNormMasters(t, id, d.masterIds);
    return { ok: true, id };
  }
  // exact make/model norms (row with the same name and a filled make)
  function saveOverride(t, normId, d) {
    const n = one("SELECT * FROM sto_wo_norms WHERE id=? AND tenant_id=? AND make=''", +normId, t); if (!n) return err('not_found', 'Работа не найдена');
    const make = String(d.make || '').trim().slice(0, 40), model = String(d.model || '').trim().slice(0, 40), hours = Number(d.hours);
    if (!make) return err('no_make', 'Укажите марку'); if (!(hours > 0 && hours <= 200)) return err('bad_hours', 'Нормо-часы: число от 0.05 до 200');
    const ex = one("SELECT id FROM sto_wo_norms WHERE tenant_id=? AND name=? AND ulower(make)=ulower(?) AND ulower(model)=ulower(?)", t, n.name, make, model);
    if (ex) { run('UPDATE sto_wo_norms SET hours=?, active=1, grp=? WHERE id=?', r2(hours), n.grp, ex.id); return { ok: true, id: ex.id }; }
    return { ok: true, id: +run("INSERT INTO sto_wo_norms(tenant_id,grp,name,hours,make,model,approx,source) VALUES (?,?,?,?,?,?,0,'own')", t, n.grp, n.name, r2(hours), make, model).lastInsertRowid };
  }
  const deleteOverride = (t, id) => (run("DELETE FROM sto_wo_norms WHERE id=? AND tenant_id=? AND make!=''", +id, t).changes ? { ok: true } : err('not_found', 'Не найдено'));
  // delete: if the work was already in orders - archive only (old orders do not break); otherwise it is deleted completely
  function remove(t, id) {
    const n = one('SELECT * FROM sto_wo_norms WHERE id=? AND tenant_id=?', +id, t); if (!n) return err('not_found', 'Работа не найдена');
    const u = usage(t, n.id);
    if (u > 0 || n.source === 'base') { run("UPDATE sto_wo_norms SET active=0 WHERE id=? OR (tenant_id=? AND name=? AND make!='')", n.id, t, n.name); return { ok: true, archived: true, used: u }; }
    db.transaction(() => { run("DELETE FROM sto_wo_norms WHERE tenant_id=? AND name=? AND make!=''", t, n.name); run('DELETE FROM sto_wo_norm_masters WHERE tenant_id=? AND norm_id=?', t, n.id); run('DELETE FROM sto_wo_norms WHERE id=?', n.id); })();
    return { ok: true, deleted: true };
  }
  function restore(t, id) { const n = one('SELECT * FROM sto_wo_norms WHERE id=? AND tenant_id=?', +id, t); if (!n) return err('not_found', 'Работа не найдена'); run("UPDATE sto_wo_norms SET active=1 WHERE id=? OR (tenant_id=? AND name=? AND make!='')", n.id, t, n.name); return { ok: true }; }
  function move(t, ids, grp) { grp = String(grp || '').trim(); if (!grp) return err('no_group', 'Укажите группу'); let c = 0; for (const id of ids || []) { const n = one('SELECT name FROM sto_wo_norms WHERE id=? AND tenant_id=?', +id, t); if (!n) continue; run('UPDATE sto_wo_norms SET grp=? WHERE tenant_id=? AND name=?', grp, t, n.name); c++; } addGroup(t, grp); return { ok: true, moved: c }; }

  // ---------- masters: skills matrix ----------
  function mastersInfo(t) {
    const gs = groups(t).map(g => g.name);
    return { ok: true, groups: gs, strict: strict(t), masters: masters(t, true).map(m => ({ id: m.id, name: m.name, speciality: m.speciality, active: !!m.active, skills: skillsOf(t, m.id),
      defaults: one('SELECT count(*) c FROM sto_wo_norm_masters WHERE tenant_id=? AND master_id=?', t, m.id).c })) };
  }

  // ---------- import / export (rows: Group; Work; Standard hours; Fixed price; Classes; Masters; Note) ----------
  const HEAD = ['Группа', 'Работа', 'Нормо-часы', 'Цена фикс., ₽', 'Классы авто', 'Мастера по умолчанию', 'Примечание'];
  function exportRows(t) {
    const nm = {}; masters(t, true).forEach(m => nm[m.id] = m.name);
    return list(t, { limit: 2000 }).works.map(w => [w.grp, w.name, w.hours, w.fixedPrice || '', w.classes.join(','), w.masterIds.map(i => nm[i]).filter(Boolean).join(', '), w.note]);
  }
  const col = (h, re) => h.findIndex(x => re.test(String(x || '')));
  function importRows(t, rows, { dry } = {}) {
    if (!rows || !rows.length) return err('empty', 'Файл пустой');
    const h = rows[0].map(x => String(x || '')), ci = { grp: col(h, /групп/i), name: col(h, /работ|наимен|назван/i), hours: col(h, /норм|час/i), price: col(h, /цена|стоим|фикс/i), cls: col(h, /класс/i), masters: col(h, /мастер|исполн/i), note: col(h, /примеч|коммент/i) };
    if (ci.name < 0 || ci.hours < 0) return err('bad_header', 'Не нашёл колонки «Работа» и «Нормо-часы» в первой строке');
    const mm = {}; masters(t, true).forEach(m => mm[m.name.toLowerCase()] = m.id);
    const out = { created: 0, updated: 0, skipped: 0, errors: [] }, g = (r, k) => ci[k] >= 0 ? r[ci[k]] : '';
    const seen = new Set();
    const num = v => Number(String(v == null ? '' : v).replace(/\s/g, '').replace(',', '.'));
    db.transaction(() => {
      rows.slice(1).forEach((r, i) => {
        if (!r.some(x => String(x || '').trim())) return;
        const name = String(g(r, 'name') || '').trim(), grp = String(g(r, 'grp') || '').trim() || 'Прочее', hours = num(g(r, 'hours'));
        if (!name || !(hours > 0)) { out.skipped++; out.errors.push(`Строка ${i + 2}: нет названия или нормо-часов`); return; }
        const ex = one("SELECT id FROM sto_wo_norms WHERE tenant_id=? AND make='' AND ulower(name)=ulower(?) AND ulower(grp)=ulower(?)", t, name, grp);
        const mids = String(g(r, 'masters') || '').split(/[,;]/).map(x => mm[x.trim().toLowerCase()]).filter(Boolean);
        const d = { id: ex && ex.id, grp, name, hours, fixedPrice: ci.price >= 0 && String(g(r, 'price')).trim() !== '' ? num(g(r, 'price')) : 0, classes: String(g(r, 'cls') || ''), note: String(g(r, 'note') || ''), masterIds: ci.masters >= 0 ? mids : undefined };
        const key = grp.toLowerCase() + '|' + name.toLowerCase();
        if (dry) { (ex || seen.has(key)) ? out.updated++ : out.created++; seen.add(key); return; }
        const s = save(t, d); if (!s.ok) { out.skipped++; out.errors.push(`Строка ${i + 2}: ${s.error}`); return; }
        if (ex) { run('UPDATE sto_wo_norms SET active=1 WHERE id=?', ex.id); out.updated++; } else out.created++;
      });
    })();
    return Object.assign({ ok: true, dry: !!dry }, out);
  }

  return { masters, skillsOf, setSkills, skillWarn, strict, setStrict, defaultMaster, normMasters, setNormMasters, groups, addGroup, renameGroup, deleteGroup, list, get, save, saveOverride, deleteOverride, remove, restore, move, mastersInfo, HEAD, exportRows, importRows, usage, CLS };
};
