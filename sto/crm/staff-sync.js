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

module.exports = { readStaff, listTenantIds, normalizeStaff };
