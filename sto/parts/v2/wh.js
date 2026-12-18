// parts v2 "Warehouses" (09.12.2026): warehouse and storage location directory, per-warehouse stock, transfers, default warehouse per post/mechanic.
// Invariant: sto_parts_items.qty = sum of sto_parts_stock over all warehouses and locations (reconcile fixes a mismatch if someone changed items.qty directly).
const { norm, num } = require('../lib/util');
const R3 = v => Math.round((Number(v) || 0) * 1000) / 1000;
module.exports = function makeWh(db) {
  const tx = fn => db.transaction(fn);
  const one = (sql, ...p) => db.prepare(sql).get(...p), all = (sql, ...p) => db.prepare(sql).all(...p), run = (sql, ...p) => db.prepare(sql).run(...p);
  const hasTable = n => !!one("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", n);

  // ---------- warehouses ----------
  function mainWh(t) {
    let r = one('SELECT id FROM sto_parts_wh WHERE tenant_id=? AND is_main=1 AND archived=0', t);
    if (r) return r.id;
    r = one('SELECT id FROM sto_parts_wh WHERE tenant_id=? AND archived=0 ORDER BY id LIMIT 1', t);
    if (r) { run('UPDATE sto_parts_wh SET is_main=1 WHERE id=?', r.id); return r.id; }
    return Number(run("INSERT INTO sto_parts_wh (tenant_id,name,is_main) VALUES (?,'Основной склад',1)", t).lastInsertRowid);
  }
  const getWh = (t, id) => one('SELECT * FROM sto_parts_wh WHERE id=? AND tenant_id=?', +id, t);
  function needWh(t, id) { const w = getWh(t, id); if (!w) throw new Error('склад не найден'); if (w.archived) throw new Error(`склад «${w.name}» в архиве`); return w; }
  const whName = (t, id) => (getWh(t, id) || {}).name || '—';
  function whList(t, { archived = false } = {}) {
    mainWh(t);
    return all(`SELECT w.*,
      (SELECT COUNT(DISTINCT s.item_id) FROM sto_parts_stock s WHERE s.wh_id=w.id AND s.qty>0) items,
      (SELECT COALESCE(SUM(s.qty),0) FROM sto_parts_stock s WHERE s.wh_id=w.id) qty,
      (SELECT COALESCE(SUM(s.qty*i.buy_price),0) FROM sto_parts_stock s JOIN sto_parts_items i ON i.id=s.item_id WHERE s.wh_id=w.id) value,
      (SELECT COALESCE(SUM(r.qty),0) FROM sto_parts_reserves r WHERE r.wh_id=w.id AND r.status='active') reserved,
      (SELECT COUNT(*) FROM sto_parts_loc l WHERE l.wh_id=w.id AND l.archived=0) locs
      FROM sto_parts_wh w WHERE w.tenant_id=? AND w.archived=? ORDER BY w.is_main DESC, w.sort, w.id`, t, archived ? 1 : 0).map(w => ({ ...w, value: Math.round(w.value), qty: R3(w.qty), reserved: R3(w.reserved) }));
  }
  function whSave(t, b = {}) {
    const name = String(b.name || '').trim().slice(0, 80); if (!name) throw new Error('укажите название склада');
    const nl = name.toLowerCase(); if (all('SELECT id,name FROM sto_parts_wh WHERE tenant_id=? AND archived=0 AND id<>?', t, +b.id || 0).some(x => x.name.toLowerCase() === nl)) throw new Error('склад с таким названием уже есть');
    if (b.id) { if (!getWh(t, b.id)) throw new Error('склад не найден'); run('UPDATE sto_parts_wh SET name=?, note=? WHERE id=? AND tenant_id=?', name, String(b.note || ''), +b.id, t); return { ok: true, id: +b.id }; }
    mainWh(t);
    return { ok: true, id: Number(run('INSERT INTO sto_parts_wh (tenant_id,name,note,demo) VALUES (?,?,?,?)', t, name, String(b.note || ''), b.demo ? 1 : 0).lastInsertRowid) };
  }
  function whSetMain(t, id) { const w = needWh(t, id); tx(() => { run('UPDATE sto_parts_wh SET is_main=0 WHERE tenant_id=?', t); run('UPDATE sto_parts_wh SET is_main=1 WHERE id=?', w.id); })(); return { ok: true }; }
  function whArchive(t, id) {
    const w = getWh(t, id); if (!w) throw new Error('склад не найден'); if (w.is_main) throw new Error('основной склад в архив убрать нельзя: сначала назначьте основным другой склад');
    const s = one('SELECT COALESCE(SUM(qty),0) q, COUNT(DISTINCT item_id) n FROM sto_parts_stock WHERE wh_id=? AND qty>0', w.id);
    if (s.q > 0) throw new Error(`на складе «${w.name}» ещё ${R3(s.q)} шт. (${s.n} поз.) — перенесите остатки документом «Перемещение»`);
    const r = one("SELECT COUNT(*) c FROM sto_parts_reserves WHERE wh_id=? AND status='active'", w.id); if (r.c) throw new Error(`на складе «${w.name}» есть резервы под наряды (${r.c}) — снимите их или закройте наряды`);
    tx(() => { run('UPDATE sto_parts_wh SET archived=1 WHERE id=?', w.id); run('UPDATE sto_parts_loc SET archived=1 WHERE wh_id=?', w.id); run('DELETE FROM sto_parts_wh_default WHERE wh_id=?', w.id); })();
    return { ok: true };
  }
  function whRestore(t, id) { if (!getWh(t, id)) throw new Error('склад не найден'); run('UPDATE sto_parts_wh SET archived=0 WHERE id=?', +id); return { ok: true }; }

  // ---------- storage locations (zone -> rack -> shelf -> cell, free hierarchy) ----------
  const locMap = t => new Map(all('SELECT id,wh_id,parent_id,name,archived FROM sto_parts_loc WHERE tenant_id=?', t).map(r => [r.id, r]));
  function pathOf(map, id) { const out = []; let c = map.get(id), g = 0; while (c && g++ < 10) { out.unshift(c.name); c = c.parent_id ? map.get(c.parent_id) : null; } return out.join(' / '); }
  const locPath = (t, id) => id ? pathOf(locMap(t), +id) : '';
  function locList(t, whId, { archived = false } = {}) {
    const map = locMap(t), cnt = new Map(all('SELECT loc_id, SUM(qty) q, COUNT(DISTINCT item_id) n FROM sto_parts_stock WHERE tenant_id=? AND wh_id=? AND qty>0 GROUP BY loc_id', t, +whId).map(r => [r.loc_id, r]));
    const rows = [...map.values()].filter(l => l.wh_id === +whId && (archived || !l.archived)).map(l => ({ id: l.id, parent_id: l.parent_id || 0, name: l.name, archived: l.archived, path: pathOf(map, l.id), qty: R3((cnt.get(l.id) || {}).q), items: (cnt.get(l.id) || {}).n || 0 }));
    const kids = new Map(); rows.forEach(r => { const k = kids.get(r.parent_id) || []; k.push(r); kids.set(r.parent_id, k); });
    const out = [], walk = (pid, d) => { (kids.get(pid) || []).sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true })).forEach(r => { r.depth = d; r.total_qty = 0; out.push(r); walk(r.id, d + 1); }); };
    walk(0, 0); rows.filter(r => r.depth === undefined).forEach(r => { r.depth = 0; out.push(r); });   // orphans (parent is archived)
    for (const r of out) { let s = 0; for (const x of out) if (x.path === r.path || x.path.startsWith(r.path + ' / ')) s += x.qty; r.total_qty = R3(s); }
    const free = one('SELECT COALESCE(SUM(qty),0) q, COUNT(DISTINCT item_id) n FROM sto_parts_stock WHERE tenant_id=? AND wh_id=? AND loc_id=0 AND qty>0', t, +whId);
    return { rows: out, noLoc: { qty: R3(free.q), items: free.n } };
  }
  function locSave(t, b = {}) {
    const name = String(b.name || '').trim().slice(0, 60); if (!name) throw new Error('укажите название места');
    if (/[\/›]/.test(name)) throw new Error('в названии нельзя использовать «/»: вложенность задаётся родителем');
    let wh = +b.whId, cur = null;
    if (b.id) { cur = one('SELECT * FROM sto_parts_loc WHERE id=? AND tenant_id=?', +b.id, t); if (!cur) throw new Error('место не найдено'); wh = cur.wh_id; }
    needWh(t, wh);
    const parent = b.parentId !== undefined ? +b.parentId || 0 : (cur ? cur.parent_id : 0);
    if (parent) {
      const p = one('SELECT * FROM sto_parts_loc WHERE id=? AND tenant_id=?', parent, t); if (!p || p.wh_id !== wh) throw new Error('родительское место из другого склада');
      const map = locMap(t); let c = p, g = 0; while (c && g++ < 12) { if (cur && c.id === cur.id) throw new Error('нельзя вложить место в само себя'); c = c.parent_id ? map.get(c.parent_id) : null; }
      if (pathOf(map, parent).split(' / ').length >= 4) throw new Error('слишком глубокая вложенность (максимум 4 уровня)');
    }
    const nl = name.toLowerCase(); if (all('SELECT id,name FROM sto_parts_loc WHERE tenant_id=? AND wh_id=? AND parent_id=? AND archived=0 AND id<>?', t, wh, parent, cur ? cur.id : 0).some(x => x.name.toLowerCase() === nl)) throw new Error('на этом уровне такое место уже есть');
    if (cur) { run('UPDATE sto_parts_loc SET name=?, parent_id=?, note=? WHERE id=?', name, parent, b.note != null ? String(b.note) : cur.note, cur.id); return { ok: true, id: cur.id }; }
    return { ok: true, id: Number(run('INSERT INTO sto_parts_loc (tenant_id,wh_id,parent_id,name,note) VALUES (?,?,?,?,?)', t, wh, parent, name, String(b.note || '')).lastInsertRowid) };
  }
  function locArchive(t, id) {
    const l = one('SELECT * FROM sto_parts_loc WHERE id=? AND tenant_id=?', +id, t); if (!l) throw new Error('место не найдено');
    const map = locMap(t), ids = [l.id]; for (let i = 0; i < ids.length; i++) for (const c of map.values()) if (c.parent_id === ids[i] && !c.archived) ids.push(c.id);
    const s = one(`SELECT COALESCE(SUM(qty),0) q FROM sto_parts_stock WHERE wh_id=? AND loc_id IN (${ids.map(() => '?').join(',')})`, l.wh_id, ...ids);
    if (s.q > 0) throw new Error(`в месте «${pathOf(map, l.id)}» ещё ${R3(s.q)} шт. — перенесите их в другое место`);
    run(`UPDATE sto_parts_loc SET archived=1 WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids); return { ok: true };
  }
  // find/create a location by cell text: "A-1-3" or "1st floor / A / A-1-3"
  function locByName(t, whId, text, { create = true } = {}) {
    const parts = String(text || '').split(/[\/›>]/).map(s => s.trim()).filter(Boolean); if (!parts.length) return 0;
    const map = locMap(t); let parent = 0, id = 0;
    if (parts.length === 1) {
      const lc = parts[0].toLowerCase(); const f = [...map.values()].filter(l => l.wh_id === +whId && !l.archived && l.name.toLowerCase() === lc);
      if (f.length) return f.sort((a, b) => (b.parent_id ? 1 : 0) - (a.parent_id ? 1 : 0))[0].id;
      if (!create) return 0;
      // zone from the old cell directory (A-1-3 -> zone A)
      let zone = ''; try { if (hasTable('sto_parts_cells')) zone = (one('SELECT zone FROM sto_parts_cells WHERE tenant_id=? AND code=?', t, parts[0]) || {}).zone || ''; } catch (e) { }
      if (zone && zone.toLowerCase() !== lc) parts.unshift(zone);
    }
    for (const nm of parts) {
      const f = all('SELECT id,name FROM sto_parts_loc WHERE tenant_id=? AND wh_id=? AND parent_id=? AND archived=0', t, +whId, parent).filter(x => x.name.toLowerCase() === nm.toLowerCase())[0];
      if (f) { id = f.id; } else { if (!create) return 0; id = Number(run('INSERT INTO sto_parts_loc (tenant_id,wh_id,parent_id,name) VALUES (?,?,?,?)', t, +whId, parent, nm.slice(0, 60)).lastInsertRowid); }
      parent = id;
    }
    return id;
  }

  // ---------- stock ----------
  function stockAdd(t, itemId, whId, locId, delta) {
    delta = R3(delta); if (!delta) return; locId = +locId || 0;
    const r = one('SELECT id,qty FROM sto_parts_stock WHERE item_id=? AND wh_id=? AND loc_id=?', itemId, +whId, locId);
    if (r) { const nq = R3(r.qty + delta); if (nq < -0.0005) throw new Error('остаток в месте хранения не может быть отрицательным'); if (nq <= 0.0005) run('DELETE FROM sto_parts_stock WHERE id=?', r.id); else run("UPDATE sto_parts_stock SET qty=?, updated_at=datetime('now') WHERE id=?", nq, r.id); }
    else { if (delta < 0) throw new Error('на складе нет такого остатка'); run('INSERT INTO sto_parts_stock (tenant_id,item_id,wh_id,loc_id,qty) VALUES (?,?,?,?,?)', t, itemId, +whId, locId, delta); }
  }
  const qtyIn = (t, itemId, whId) => R3(one('SELECT COALESCE(SUM(qty),0) q FROM sto_parts_stock WHERE tenant_id=? AND item_id=? AND wh_id=?', t, itemId, +whId).q);
  const pinned = (t, itemId, whId) => R3(one("SELECT COALESCE(SUM(qty),0) q FROM sto_parts_reserves WHERE tenant_id=? AND item_id=? AND wh_id=? AND status='active'", t, itemId, +whId).q);
  const freeIn = (t, itemId, whId) => R3(qtyIn(t, itemId, whId) - pinned(t, itemId, whId));
  function qtyMap(t, ids, whId) {
    const m = new Map(); for (let i = 0; i < ids.length; i += 400) { const ch = ids.slice(i, i + 400); for (const r of all(`SELECT item_id, SUM(qty) q FROM sto_parts_stock WHERE tenant_id=? AND wh_id=? AND item_id IN (${ch.map(() => '?').join(',')}) GROUP BY item_id`, t, +whId, ...ch)) m.set(r.item_id, R3(r.q)); }
    return m;
  }
  function defaultLoc(t, itemId, whId) { const r = one('SELECT loc_id FROM sto_parts_stock WHERE item_id=? AND wh_id=? ORDER BY qty DESC LIMIT 1', itemId, +whId); return r ? r.loc_id : 0; }
  // warehouse order: preferred -> main -> the rest by descending stock
  function whOrder(t, itemId, prefer = []) {
    const ids = []; const add = id => { id = +id; if (id && !ids.includes(id)) ids.push(id); };
    prefer.forEach(add); add(mainWh(t));
    all('SELECT wh_id, SUM(qty) q FROM sto_parts_stock WHERE tenant_id=? AND item_id=? GROUP BY wh_id ORDER BY q DESC', t, itemId).forEach(r => add(r.wh_id));
    return ids;
  }
  // take qty from warehouse(s): whId - strictly this warehouse; otherwise prefer -> main -> the rest. Returns [{wh_id,loc_id,qty}]
  function take(t, itemId, qty, { whId, locId, prefer = [] } = {}) {
    let left = R3(qty); const parts = [];
    const whs = whId ? [+whId] : whOrder(t, itemId, prefer);
    for (const wh of whs) {
      const rows = all('SELECT wh_id,loc_id,qty FROM sto_parts_stock WHERE item_id=? AND wh_id=? AND qty>0 ' + (whId && locId ? 'AND loc_id=? ' : '') + 'ORDER BY qty DESC', ...[itemId, wh, ...(whId && locId ? [+locId] : [])]);
      for (const r of rows) { const tk = Math.min(left, r.qty); stockAdd(t, itemId, wh, r.loc_id, -tk); parts.push({ wh_id: wh, loc_id: r.loc_id, qty: R3(tk) }); left = R3(left - tk); if (left <= 0.0005) return parts; }
    }
    if (left > 0.0005) throw new Error('на складах не хватает ' + left + ' шт.');
    return parts;
  }
  // pull stock up to items.qty if someone changed items.qty directly (old code, seed, import)
  function reconcile(t, itemId) {
    const rows = all(`SELECT i.id, i.qty, i.cell, COALESCE((SELECT SUM(s.qty) FROM sto_parts_stock s WHERE s.item_id=i.id),0) s FROM sto_parts_items i WHERE i.tenant_id=? ${itemId ? 'AND i.id=?' : ''} AND ABS(i.qty - COALESCE((SELECT SUM(s.qty) FROM sto_parts_stock s WHERE s.item_id=i.id),0))>0.0005`, ...(itemId ? [t, +itemId] : [t]));
    if (!rows.length) return 0;
    const main = mainWh(t);
    tx(() => { for (const r of rows) {
      const d = R3(r.qty - r.s);
      if (d > 0) { const loc = defaultLoc(t, r.id, main) || (r.cell ? locByName(t, main, r.cell) : 0); stockAdd(t, r.id, main, loc, d); }
      else take(t, r.id, -d, { prefer: [main] });
    } })();
    return rows.length;
  }

  function stocksOf(t, itemId) {
    reconcile(t, itemId);
    const map = locMap(t), rows = all('SELECT wh_id,loc_id,qty FROM sto_parts_stock WHERE tenant_id=? AND item_id=? AND qty>0 ORDER BY qty DESC', t, +itemId);
    const res = new Map(all("SELECT wh_id, SUM(qty) q FROM sto_parts_reserves WHERE tenant_id=? AND item_id=? AND status='active' GROUP BY wh_id", t, +itemId).map(r => [r.wh_id || 0, R3(r.q)]));
    const mins = new Map(all('SELECT wh_id,min_qty FROM sto_parts_wh_min WHERE item_id=?', +itemId).map(r => [r.wh_id, r.min_qty]));
    const whs = all('SELECT id,name,is_main,archived FROM sto_parts_wh WHERE tenant_id=? ORDER BY is_main DESC, archived, sort, id', t);
    let total = 0; const out = [];
    for (const w of whs) {
      const mine = rows.filter(r => r.wh_id === w.id), q = R3(mine.reduce((a, r) => a + r.qty, 0)); total += q;
      if (w.archived && !q) continue;
      const rs = res.get(w.id) || 0;
      out.push({ wh_id: w.id, name: w.name, is_main: w.is_main, qty: q, reserved: rs, available: R3(q - rs), min_qty: mins.get(w.id) || 0, locs: mine.map(r => ({ loc_id: r.loc_id, path: r.loc_id ? pathOf(map, r.loc_id) : 'без места', qty: R3(r.qty) })) });
    }
    return { total: R3(total), reserved_unpinned: res.get(0) || 0, rows: out };
  }
  // short per-warehouse breakdown for lists: Map(item_id -> [{id,name,qty}]) - only if there is more than one warehouse
  function briefMap(t, ids) {
    const m = new Map(); if (!ids.length) return m;
    if (one('SELECT COUNT(*) c FROM sto_parts_wh WHERE tenant_id=? AND archived=0', t).c < 2) return m;
    const names = new Map(all('SELECT id,name FROM sto_parts_wh WHERE tenant_id=?', t).map(w => [w.id, w.name]));
    for (let i = 0; i < ids.length; i += 400) { const ch = ids.slice(i, i + 400); for (const r of all(`SELECT item_id, wh_id, SUM(qty) q FROM sto_parts_stock WHERE tenant_id=? AND item_id IN (${ch.map(() => '?').join(',')}) GROUP BY item_id, wh_id HAVING q>0 ORDER BY q DESC`, t, ...ch)) { const a = m.get(r.item_id) || []; a.push({ id: r.wh_id, name: names.get(r.wh_id) || '—', qty: R3(r.q) }); m.set(r.item_id, a); } }
    return m;
  }

  // ---------- default warehouse: per post / mechanic ----------
  function resolveWh(t, { warehouseId, postId, masterId, workorderId } = {}) {
    const out = []; const add = id => { id = +id; if (id && !out.includes(id) && one('SELECT 1 FROM sto_parts_wh WHERE id=? AND tenant_id=? AND archived=0', id, t)) out.push(id); };
    add(warehouseId);
    try { if (workorderId && !postId && !masterId) { const o = one('SELECT post_id, mechanic_id FROM sto_wo_orders WHERE tenant_id=? AND number=?', t, String(workorderId)); if (o) { postId = o.post_id; masterId = o.mechanic_id; } } } catch (e) { }
    if (postId) { const d = one("SELECT wh_id FROM sto_parts_wh_default WHERE tenant_id=? AND scope='post' AND ref=?", t, String(postId)); if (d) add(d.wh_id); }
    if (masterId) { const d = one("SELECT wh_id FROM sto_parts_wh_default WHERE tenant_id=? AND scope='master' AND ref=?", t, String(masterId)); if (d) add(d.wh_id); }
    return out;
  }
  function setDefault(t, scope, ref, whId) {
    if (!['post', 'master'].includes(scope)) throw new Error('неизвестная область');
    if (!whId) { run('DELETE FROM sto_parts_wh_default WHERE tenant_id=? AND scope=? AND ref=?', t, scope, String(ref)); return { ok: true }; }
    needWh(t, whId); run('INSERT INTO sto_parts_wh_default (tenant_id,scope,ref,wh_id) VALUES (?,?,?,?) ON CONFLICT(tenant_id,scope,ref) DO UPDATE SET wh_id=excluded.wh_id', t, scope, String(ref), +whId); return { ok: true };
  }
  function defaults(t) {
    const d = all('SELECT scope,ref,wh_id FROM sto_parts_wh_default WHERE tenant_id=?', t), g = (sc, rf) => (d.find(x => x.scope === sc && x.ref === String(rf)) || {}).wh_id || 0;
    let posts = [], masters = [];
    try { posts = all('SELECT id,name FROM sto_crm_posts WHERE tenant_id=? AND active=1 ORDER BY sort,id', t).map(p => ({ ...p, wh_id: g('post', p.id) })); } catch (e) { }
    try { masters = all('SELECT id,name FROM sto_crm_masters WHERE tenant_id=? AND active=1 ORDER BY id', t).map(p => ({ ...p, wh_id: g('master', p.id) })); } catch (e) { }
    return { posts, masters };
  }
  // which warehouse to reserve/write off from: preferences -> main
  function pickForReserve(t, itemId, qty, prefer = []) {
    for (const w of whOrder(t, itemId, prefer)) if (freeIn(t, itemId, w) >= qty - 0.0005) return w;
    return null;
  }

  // ---------- minimum stock per warehouse ----------
  function setMin(t, itemId, whId, min) {
    needWh(t, whId); min = Math.max(0, num(min)); if (!one('SELECT 1 FROM sto_parts_items WHERE id=? AND tenant_id=?', +itemId, t)) throw new Error('позиция не найдена');
    if (!min) run('DELETE FROM sto_parts_wh_min WHERE item_id=? AND wh_id=?', +itemId, +whId); else run('INSERT INTO sto_parts_wh_min (tenant_id,item_id,wh_id,min_qty) VALUES (?,?,?,?) ON CONFLICT(item_id,wh_id) DO UPDATE SET min_qty=excluded.min_qty', t, +itemId, +whId, min);
    return { ok: true };
  }
  const autoScope = t => { try { return (one('SELECT auto_scope s FROM sto_parts_settings WHERE tenant_id=?', t) || {}).s === 'warehouse' ? 'warehouse' : 'total'; } catch (e) { return 'total'; } };
  // item minimum in a warehouse: its own (wh_min) -> for the main warehouse, the general minimum of the item card
  function minFor(t, item, whId) { const r = one('SELECT min_qty FROM sto_parts_wh_min WHERE item_id=? AND wh_id=?', item.id, +whId); if (r && r.min_qty > 0) return r.min_qty; return +whId === mainWh(t) ? (item.min_qty || 0) : 0; }

  // ---------- transfers ----------
  function transfer(t, { fromWh, toWh, lines, comment = '', userId, demo = 0, at } = {}) {
    const a = needWh(t, fromWh), b = needWh(t, toWh);
    if (!Array.isArray(lines) || !lines.length) throw new Error('добавьте позиции в перемещение');
    const sameWh = a.id === b.id;
    return tx(() => {
      const n = one('SELECT COUNT(*) c FROM sto_parts_transfers WHERE tenant_id=?', t).c + 1, number = 'ПМ-' + String(n).padStart(4, '0');
      const id = Number(run('INSERT INTO sto_parts_transfers (tenant_id,number,from_wh,to_wh,comment,demo,user_id' + (at ? ',at' : '') + ') VALUES (?,?,?,?,?,?,?' + (at ? ',?' : '') + ')', ...[t, number, a.id, b.id, String(comment || ''), demo ? 1 : 0, userId || null, ...(at ? [at] : [])]).lastInsertRowid);
      for (const l of lines) {
        const it = one('SELECT * FROM sto_parts_items WHERE id=? AND tenant_id=?', +l.itemId, t); if (!it) throw new Error('позиция не найдена');
        const qty = R3(num(l.qty)); if (qty <= 0) throw new Error(`количество должно быть больше 0: ${it.article}`);
        reconcile(t, it.id);
        const fromLoc = +l.fromLoc || 0; let toLoc = +l.toLoc || 0;
        if (l.toCell && !toLoc) toLoc = locByName(t, b.id, l.toCell);
        if (toLoc) { const lc = one('SELECT wh_id FROM sto_parts_loc WHERE id=? AND tenant_id=?', toLoc, t); if (!lc || lc.wh_id !== b.id) throw new Error('место назначения не принадлежит складу «' + b.name + '»'); }
        if (sameWh && fromLoc === toLoc) throw new Error(`${it.article}: место отправления и назначения совпадают`);
        const have = fromLoc ? R3(one('SELECT COALESCE(SUM(qty),0) q FROM sto_parts_stock WHERE item_id=? AND wh_id=? AND loc_id=?', it.id, a.id, fromLoc).q) : qtyIn(t, it.id, a.id);
        if (have < qty - 0.0005) throw new Error(`на складе «${a.name}» ${fromLoc ? '(' + locPath(t, fromLoc) + ') ' : ''}только ${have} ${it.unit} (${it.article})`);
        if (!sameWh && R3(qtyIn(t, it.id, a.id) - pinned(t, it.id, a.id)) < qty - 0.0005) throw new Error(`${it.article}: на складе «${a.name}» часть остатка в резерве под наряды — свободно ${R3(qtyIn(t, it.id, a.id) - pinned(t, it.id, a.id))}`);
        const taken = take(t, it.id, qty, { whId: a.id, locId: fromLoc });
        const dest = toLoc || (sameWh ? 0 : defaultLoc(t, it.id, b.id));
        for (const p of taken) {
          stockAdd(t, it.id, b.id, dest, p.qty);
          const mv = (type, q, wh, loc) => run("INSERT INTO sto_parts_moves (tenant_id,item_id,type,qty,price,ref_type,ref_id,comment,user_id,wh_id,loc_id" + (at ? ',at' : '') + ") VALUES (?,?,?,?,?,'transfer',?,?,?,?,?" + (at ? ',?' : '') + ')', ...[t, it.id, type, q, it.buy_price || 0, String(id), `${number}: ${a.name} → ${b.name}`, userId || null, wh, loc || null, ...(at ? [at] : [])]);
          mv('transfer_out', -p.qty, a.id, p.loc_id); mv('transfer_in', p.qty, b.id, dest);
        }
        run('INSERT INTO sto_parts_transfer_lines (transfer_id,tenant_id,item_id,qty,from_loc,to_loc) VALUES (?,?,?,?,?,?)', id, t, it.id, qty, fromLoc, dest);
      }
      return { ok: true, id, number };
    })();
  }
  function transferList(t, { limit = 60 } = {}) {
    return all(`SELECT x.*, fw.name from_name, tw.name to_name, (SELECT COUNT(*) FROM sto_parts_transfer_lines l WHERE l.transfer_id=x.id) n, (SELECT COALESCE(SUM(qty),0) FROM sto_parts_transfer_lines l WHERE l.transfer_id=x.id) qty
      FROM sto_parts_transfers x LEFT JOIN sto_parts_wh fw ON fw.id=x.from_wh LEFT JOIN sto_parts_wh tw ON tw.id=x.to_wh WHERE x.tenant_id=? ORDER BY x.id DESC LIMIT ?`, t, limit);
  }
  function transferGet(t, id) {
    const x = one('SELECT x.*, fw.name from_name, tw.name to_name FROM sto_parts_transfers x LEFT JOIN sto_parts_wh fw ON fw.id=x.from_wh LEFT JOIN sto_parts_wh tw ON tw.id=x.to_wh WHERE x.id=? AND x.tenant_id=?', +id, t); if (!x) throw new Error('перемещение не найдено');
    const map = locMap(t);
    const lines = all('SELECT l.*, i.article, i.brand, i.name, i.unit FROM sto_parts_transfer_lines l JOIN sto_parts_items i ON i.id=l.item_id WHERE l.transfer_id=? ORDER BY l.id', x.id).map(l => ({ ...l, from_path: l.from_loc ? pathOf(map, l.from_loc) : '', to_path: l.to_loc ? pathOf(map, l.to_loc) : '' }));
    return { transfer: x, lines };
  }
  // moving an item to another cell of the main warehouse (old "Cells" screen)
  function relocate(t, itemId, cell) {
    const main = mainWh(t), loc = cell ? locByName(t, main, cell) : 0, rows = all('SELECT loc_id,qty FROM sto_parts_stock WHERE item_id=? AND wh_id=?', +itemId, main);
    tx(() => { for (const r of rows) { stockAdd(t, +itemId, main, r.loc_id, -r.qty); stockAdd(t, +itemId, main, loc, r.qty); } })();
  }
  function migrateAll() {
    let n = 0;
    for (const { t } of all('SELECT DISTINCT tenant_id t FROM sto_parts_items')) { mainWh(t); n += reconcile(t); }
    return n;
  }
  return { mainWh, getWh, needWh, whName, whList, whSave, whSetMain, whArchive, whRestore, locList, locSave, locArchive, locByName, locPath, locMap, pathOf, stockAdd, qtyIn, pinned, freeIn, qtyMap, defaultLoc, whOrder, take, reconcile, stocksOf, briefMap, resolveWh, setDefault, defaults, pickForReserve, setMin, autoScope, minFor, transfer, transferList, transferGet, relocate, migrateAll, R3 };
};
