"use strict";
// Staff auto-sync: core staff (core.listStaff) -> CRM masters (sto_crm_masters).
// Only inserts and updates rows; nothing is ever deleted.

const hasTable = (db, name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);

function normalizeStaff(r) {
  return {
    id: +r.id,
    tenantId: +r.tenant_id,
    name: String(r.name || "").trim(),
    role: String(r.role || "master").toLowerCase(),
    phone: String(r.phone || "").trim(),
    active: r.active == null ? 1 : (+r.active ? 1 : 0)
  };
}

// Reads staff of one tenant through core.listStaff; falls back to the table when core is not mounted.
function readStaff(db, core, tid) {
  let rows;
  if (core && typeof core.listStaff === "function") rows = core.listStaff(+tid);
  else if (hasTable(db, "sto_core_staff")) rows = db.prepare("SELECT * FROM sto_core_staff WHERE tenant_id=? ORDER BY id").all(+tid);
  else rows = [];
  return rows.map(normalizeStaff);
}

function listTenantIds(db) {
  if (!hasTable(db, "sto_core_staff")) return [];
  return db.prepare("SELECT DISTINCT tenant_id FROM sto_core_staff ORDER BY tenant_id").all().map(r => +r.tenant_id);
}

// Role -> CRM post mapping. "sync" tells whether the role becomes a CRM master;
// "post" is the position label written to sto_crm_masters.speciality when it is empty.
const ROLE_POSTS = {
  master: { sync: true, post: "Mechanic" },
  staff: { sync: false, post: "" },
  owner: { sync: false, post: "" }
};

// A tenant may override labels with the sto_crm_settings key "staff_role_posts" (JSON: {"master":"Electrician"}).
function tenantPosts(db, tid) {
  let over = {};
  try {
    const r = db.prepare("SELECT value FROM sto_crm_settings WHERE tenant_id=? AND key='staff_role_posts'").get(+tid);
    if (r && r.value) over = JSON.parse(r.value) || {};
  } catch (e) { over = {}; }
  return over;
}

function mapRole(role, over) {
  const base = ROLE_POSTS[role] || { sync: false, post: "" };
  const o = over && typeof over[role] === "string" ? over[role].trim().slice(0, 60) : null;
  return { sync: base.sync, post: o != null ? o : base.post };
}

// Builds the list of actions without writing anything (dry-run is the same code path).
function planSync(db, core, tid) {
  const staff = readStaff(db, core, tid);
  const over = tenantPosts(db, tid);
  const masters = db.prepare("SELECT * FROM sto_crm_masters WHERE tenant_id=?").all(+tid);
  const byUser = new Map(masters.filter(m => m.user_id).map(m => [+m.user_id, m]));
  const taken = new Set();
  const plan = [];
  for (const st of staff) {
    const cur = byUser.get(st.id);
    if (!st.active) {
      if (cur && cur.active) plan.push({ op: "deactivate", masterId: cur.id, staffId: st.id, set: { active: 0 } });
      continue;
    }
    const m = mapRole(st.role, over);
    if (!m.sync) continue;
    if (cur) {
      const set = {};
      if (!cur.active) set.active = 1;
      if (!cur.speciality && m.post) set.speciality = m.post;
      if (!cur.phone && st.phone) set.phone = st.phone;
      if (Object.keys(set).length) plan.push({ op: "update", masterId: cur.id, staffId: st.id, set });
      continue;
    }
    // link a hand-made master with the same name that has no user yet
    const same = masters.find(x => !x.user_id && !taken.has(x.id) && String(x.name).toLowerCase() === st.name.toLowerCase());
    if (same) {
      taken.add(same.id);
      const set = { user_id: st.id, active: 1 };
      if (!same.speciality && m.post) set.speciality = m.post;
      if (!same.phone && st.phone) set.phone = st.phone;
      plan.push({ op: "link", masterId: same.id, staffId: st.id, set });
    } else {
      plan.push({ op: "insert", staffId: st.id, set: { name: st.name, phone: st.phone, speciality: m.post, user_id: st.id } });
    }
  }
  return plan;
}

const COLS = new Set(["user_id", "active", "speciality", "phone", "name"]);

function applyPlan(db, tid, plan) {
  const upd = (id, set) => {
    const keys = Object.keys(set).filter(k => COLS.has(k));
    if (!keys.length) return;
    db.prepare("UPDATE sto_crm_masters SET " + keys.map(k => k + "=?").join(",") + " WHERE id=? AND tenant_id=?").run(...keys.map(k => set[k]), id, +tid);
  };
  const ins = db.prepare("INSERT INTO sto_crm_masters(tenant_id,name,phone,speciality,user_id) VALUES(?,?,?,?,?)");
  db.transaction(() => {
    for (const a of plan) {
      if (a.op === "insert") ins.run(+tid, a.set.name, a.set.phone || "", a.set.speciality || "", a.set.user_id);
      else upd(a.masterId, a.set);
    }
  })();
  return plan.length;
}

// Idempotent: a second run on unchanged data produces an empty plan. With opts.dry nothing is written.
function syncTenant(db, core, tid, opts) {
  if (!hasTable(db, "sto_crm_masters")) return { tenantId: +tid, plan: [], applied: 0 };
  const plan = planSync(db, core, tid);
  const applied = opts && opts.dry ? 0 : applyPlan(db, tid, plan);
  return { tenantId: +tid, plan, applied };
}

function syncAll(db, core, opts) {
  return listTenantIds(db).map(t => syncTenant(db, core, t, opts));
}

// Cheap change detector for one tenant: hash of the fields that matter for the sync.
function fingerprint(db, core, tid) {
  const s = readStaff(db, core, tid).map(x => [x.id, x.name, x.role, x.phone, x.active].join("|")).join(";");
  return require("crypto").createHash("sha1").update(s).digest("hex");
}

// Polls staff and syncs only tenants whose staff changed. Off unless started explicitly (see crm/index.js).
function startBackground(db, getCore, opts) {
  const every = Math.max(5000, +(opts && opts.intervalMs) || 60000);
  const log = (opts && opts.log) || (() => {});
  const seen = new Map();
  function tick() {
    const out = [];
    try {
      const core = getCore();
      for (const t of listTenantIds(db)) {
        const fp = fingerprint(db, core, t);
        if (seen.get(t) === fp) continue;
        const r = syncTenant(db, core, t);
        seen.set(t, fp);
        if (r.applied) log("staff sync tenant " + t + ": " + r.applied + " change(s)");
        out.push(r);
      }
    } catch (e) { log("staff sync failed: " + e.message); }
    return out;
  }
  const first = setTimeout(tick, 15000); if (first.unref) first.unref();
  const timer = setInterval(tick, every); if (timer.unref) timer.unref();
  return { tick, stop() { clearTimeout(first); clearInterval(timer); } };
}

module.exports = { readStaff, listTenantIds, normalizeStaff, ROLE_POSTS, mapRole, planSync, applyPlan, syncTenant, syncAll, fingerprint, startBackground };
