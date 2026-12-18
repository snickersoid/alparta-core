'use strict';
// ASSIST storage: sessions, messages, leads (funnel), settings. All queries carry tenant_id.
const crypto = require('crypto');
const STATUSES = ['new', 'work', 'booked', 'order', 'closed', 'lost'];
const STATUS_RU = { new: 'Новая', work: 'В работе', booked: 'Записан', order: 'Наряд', closed: 'Закрыта', lost: 'Отказ' };
const SOURCE_RU = { widget: 'Сайт', telegram: 'Telegram', max: 'MAX', manual: 'Вручную', phone: 'Звонок' };
const normPhone = p => { let d = String(p || '').replace(/\D/g, ''); if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1); if (d.length === 10) d = '7' + d; return d.length >= 10 ? d : ''; };
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n || 500);

module.exports = function (db) {
  const get = (t, k, d) => { const r = db.prepare('SELECT val FROM sto_ast_settings WHERE tenant_id=? AND key=?').get(+t, k); return r ? r.val : d; };
  const set = (t, k, v) => db.prepare('INSERT INTO sto_ast_settings(tenant_id,key,val) VALUES(?,?,?) ON CONFLICT(tenant_id,key) DO UPDATE SET val=excluded.val').run(+t, k, String(v == null ? '' : v));
  const allSettings = t => Object.fromEntries(db.prepare('SELECT key,val FROM sto_ast_settings WHERE tenant_id=?').all(+t).map(r => [r.key, r.val]));
  const widgetKey = t => { let k = get(t, 'widget_key'); if (!k) { k = 'w' + t + '_' + crypto.randomBytes(8).toString('hex'); set(t, 'widget_key', k); } return k; };
  const tenantByKey = k => { const r = db.prepare("SELECT tenant_id FROM sto_ast_settings WHERE key='widget_key' AND val=?").get(String(k || '')); return r ? r.tenant_id : 0; };

  const sessionId = (ch, t, ext) => `${ch}:${t}:${ext}`;
  function session(t, ch, ext, display) {
    const id = sessionId(ch, t, ext);
    let s = db.prepare('SELECT * FROM sto_ast_sessions WHERE id=?').get(id);
    if (!s) { db.prepare('INSERT INTO sto_ast_sessions(id,tenant_id,channel,ext_id,display) VALUES(?,?,?,?,?)').run(id, +t, ch, String(ext), clean(display, 80)); s = db.prepare('SELECT * FROM sto_ast_sessions WHERE id=?').get(id); }
    else if (display && !s.display) db.prepare('UPDATE sto_ast_sessions SET display=? WHERE id=?').run(clean(display, 80), id);
    s.st = {}; try { s.st = JSON.parse(s.state || '{}'); } catch { }
    return s;
  }
  const saveState = (id, st) => db.prepare("UPDATE sto_ast_sessions SET state=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(JSON.stringify(st || {}), id);
  function addMsg(t, sid, role, text, leadId, attach) {
    return db.prepare('INSERT INTO sto_ast_msgs(tenant_id,session_id,lead_id,role,text,attach) VALUES(?,?,?,?,?,?)').run(+t, sid, leadId || null, role, clean(text, 4000), attach ? JSON.stringify(attach) : '').lastInsertRowid;
  }
  const history = (sid, n) => db.prepare('SELECT role,text,ts FROM sto_ast_msgs WHERE session_id=? ORDER BY id DESC LIMIT ?').all(sid, n || 16).reverse();

  // ---- leads ----
  const event = (t, lid, kind, info) => { try { db.prepare('INSERT INTO sto_ast_events(tenant_id,lead_id,kind,info) VALUES(?,?,?,?)').run(+t, lid || null, kind, clean(typeof info === 'string' ? info : JSON.stringify(info || ''), 800)); } catch { } };
  function ensureLead(t, s, patch) {
    let lead = s.lead_id ? db.prepare('SELECT * FROM sto_ast_leads WHERE id=? AND tenant_id=?').get(s.lead_id, +t) : null;
    if (lead && ['closed', 'lost'].includes(lead.status) && patch && patch.__fresh) lead = null;   // closed lead + new request = new lead
    if (!lead) {
      const demo = (db.prepare('SELECT is_demo FROM sto_core_tenants WHERE id=?').get(+t) || {}).is_demo ? 1 : 0;
      const r = db.prepare('INSERT INTO sto_ast_leads(tenant_id,source,session_id,name,phone,phone_norm,phone_verified,demo) VALUES(?,?,?,?,?,?,?,?)')
        .run(+t, s.channel === 'telegram' ? 'telegram' : s.channel === 'max' ? 'max' : 'widget', s.id, s.display || '', s.phone || '', s.phone_norm || '', s.phone_verified ? 1 : 0, demo);
      lead = db.prepare('SELECT * FROM sto_ast_leads WHERE id=?').get(r.lastInsertRowid);
      db.prepare('UPDATE sto_ast_sessions SET lead_id=? WHERE id=?').run(lead.id, s.id); s.lead_id = lead.id;
      event(t, lead.id, 'created', s.channel);
    }
    return lead;
  }
  const FIELDS = { name: 80, phone: 30, car: 120, plate: 20, vin: 17, problem: 1500, wish: 120, vin_info: 600 };
  function updateLead(t, id, p) {
    const sets = [], vals = [];
    for (const [k, n] of Object.entries(FIELDS)) if (p[k] != null && String(p[k]).trim() !== '') { sets.push(k + '=?'); vals.push(clean(p[k], n)); if (k === 'phone') { sets.push('phone_norm=?'); vals.push(normPhone(p[k])); } }
    for (const k of ['status', 'booking_id', 'workorder_id', 'escalated', 'escalate_reason', 'assignee', 'note', 'phone_verified', 'photos']) if (p[k] !== undefined) { sets.push(k + '=?'); vals.push(p[k]); }
    if (!sets.length) return;
    sets.push('updated_at=CURRENT_TIMESTAMP'); db.prepare(`UPDATE sto_ast_leads SET ${sets.join(',')} WHERE id=? AND tenant_id=?`).run(...vals, id, +t);
  }
  function setStatus(t, id, st, who) {
    if (!STATUSES.includes(st)) return { ok: false, error: 'Неверный статус' };
    const cur = db.prepare('SELECT status FROM sto_ast_leads WHERE id=? AND tenant_id=?').get(id, +t); if (!cur) return { ok: false, error: 'Заявка не найдена' };
    updateLead(t, id, { status: st }); event(t, id, 'status', `${cur.status}->${st} ${who || ''}`); return { ok: true };
  }
  const getLead = (t, id) => { const l = db.prepare('SELECT * FROM sto_ast_leads WHERE id=? AND tenant_id=?').get(+id, +t); if (l) { try { l.photos = JSON.parse(l.photos || '[]'); } catch { l.photos = []; } } return l; };
  function listLeads(t, o) {
    o = o || {}; const w = ['tenant_id=?'], v = [+t];
    if (o.status) { w.push('status=?'); v.push(o.status); } if (o.source) { w.push('source=?'); v.push(o.source); }
    if (o.escalated) w.push('escalated=1'); if (o.q) { w.push("(name LIKE ? OR phone LIKE ? OR car LIKE ? OR problem LIKE ? OR vin LIKE ?)"); const q = '%' + o.q + '%'; v.push(q, q, q, q, q); }
    return db.prepare(`SELECT * FROM sto_ast_leads WHERE ${w.join(' AND ')} ORDER BY id DESC LIMIT ?`).all(...v, Math.min(+o.limit || 200, 500)).map(l => { try { l.photos = JSON.parse(l.photos || '[]'); } catch { l.photos = []; } return l; });
  }
  function funnel(t) {
    const r = Object.fromEntries(STATUSES.map(s => [s, 0]));
    for (const x of db.prepare('SELECT status, COUNT(*) c FROM sto_ast_leads WHERE tenant_id=? GROUP BY status').all(+t)) r[x.status] = x.c;
    const bySrc = db.prepare("SELECT source, COUNT(*) c FROM sto_ast_leads WHERE tenant_id=? GROUP BY source").all(+t);
    return { counts: r, bySource: Object.fromEntries(bySrc.map(x => [x.source, x.c])), total: Object.values(r).reduce((a, b) => a + b, 0), escalatedOpen: db.prepare("SELECT COUNT(*) c FROM sto_ast_leads WHERE tenant_id=? AND escalated=1 AND status IN ('new','work')").get(+t).c };
  }
  const leadMsgs = (t, lid) => db.prepare('SELECT id,role,text,attach,ts FROM sto_ast_msgs WHERE tenant_id=? AND lead_id=? ORDER BY id').all(+t, +lid);
  return { get, set, allSettings, widgetKey, tenantByKey, session, saveState, addMsg, history, ensureLead, updateLead, setStatus, getLead, listLeads, funnel, leadMsgs, event, STATUSES, STATUS_RU, SOURCE_RU, normPhone, clean };
};
