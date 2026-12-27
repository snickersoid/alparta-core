"use strict";
// node test/staff-sync.js - staff sync checks on an in-memory sqlite
const path = require("path"); const nm = process.env.ALPARTA_NM || "";
const Database = require(nm ? path.join(nm, "better-sqlite3") : "better-sqlite3");
const assert = require("assert");
const crm = require("..");
const S = require("../staff-sync");

const db = new Database(":memory:");
db.exec("CREATE TABLE sto_core_staff (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, name TEXT NOT NULL, role TEXT DEFAULT \x27master\x27, tg_id TEXT, phone TEXT, active INTEGER DEFAULT 1)");
crm.api.init(db);
const add = (t, name, role, phone, active) => db.prepare("INSERT INTO sto_core_staff(tenant_id,name,role,phone,active) VALUES(?,?,?,?,?)").run(t, name, role, phone || "", active == null ? 1 : active).lastInsertRowid;
const masters = t => db.prepare("SELECT * FROM sto_crm_masters WHERE tenant_id=? ORDER BY id").all(t);
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// reading: through a core-like object and through the table fallback
const fake = { listStaff: t => [{ id: 5, tenant_id: t, name: " Ann ", role: "MASTER", phone: "1", active: 1 }] };
ok(S.readStaff(db, fake, 1)[0].name === "Ann" && S.readStaff(db, fake, 1)[0].role === "master", "normalized via core.listStaff");
const a = add(1, "Alice", "master", "555"), o = add(1, "Boss", "owner"), s = add(1, "Desk", "staff"), g = add(1, "Gone", "master", "", 0);
ok(S.readStaff(db, null, 1).length === 4, "table fallback");
ok(S.readStaff(db, null, 2).length === 0, "tenant isolation on read");

// role mapping
ok(S.mapRole("master").sync && S.mapRole("master").post === "Mechanic", "master maps to a post");
ok(!S.mapRole("owner").sync && !S.mapRole("staff").sync && !S.mapRole("zzz").sync, "owner/staff/unknown are not masters");
ok(S.mapRole("master", { master: "Electrician" }).post === "Electrician", "tenant override");

// dry run writes nothing
let r = S.syncTenant(db, null, 1, { dry: true });
ok(r.plan.length === 1 && r.plan[0].op === "insert" && r.applied === 0 && masters(1).length === 0, "dry run only plans");

// real run: only the active master is added
r = S.syncTenant(db, null, 1);
ok(r.applied === 1 && masters(1).length === 1, "insert master");
ok(masters(1)[0].user_id === a && masters(1)[0].speciality === "Mechanic" && masters(1)[0].phone === "555", "fields filled");

// idempotent
ok(S.syncTenant(db, null, 1).plan.length === 0 && masters(1).length === 1, "second run is a no-op");

// manual edits are preserved, empty fields are filled
db.prepare("UPDATE sto_crm_masters SET speciality=\x27Body shop\x27, phone=\x27\x27 WHERE user_id=?").run(a);
db.prepare("UPDATE sto_core_staff SET phone=\x27777\x27 WHERE id=?").run(a);
S.syncTenant(db, null, 1);
ok(masters(1)[0].speciality === "Body shop" && masters(1)[0].phone === "777", "keeps speciality, fills empty phone");

// link a hand-made master by name instead of duplicating
db.prepare("INSERT INTO sto_crm_masters(tenant_id,name) VALUES(1,\x27bob\x27)").run();
add(1, "Bob", "master");
S.syncTenant(db, null, 1);
ok(masters(1).length === 2 && masters(1)[1].user_id > 0, "linked by name");

// deactivation is a flag, rows stay
db.prepare("UPDATE sto_core_staff SET active=0 WHERE id=?").run(a);
S.syncTenant(db, null, 1);
ok(masters(1).length === 2 && masters(1)[0].active === 0, "deactivated, not deleted");

// other tenants untouched
add(2, "Carl", "master");
ok(masters(2).length === 0, "tenant 2 untouched before its sync");
ok(S.syncAll(db, null).length === 2 && masters(2).length === 1, "syncAll covers every tenant");

// background: fingerprint-driven, applies only on change
const bg = S.startBackground(db, () => null, { intervalMs: 3600000 });
bg.stop();
ok(bg.tick().length === 2, "first tick checks every tenant");
ok(bg.tick().length === 0, "no change, no work");
add(2, "Dina", "master");
const t2 = bg.tick(); ok(t2.length === 1 && t2[0].tenantId === 2 && masters(2).length === 2, "change triggers sync of that tenant only");

// public api
ok(crm.api.syncStaff(2).plan.length === 0 && crm.api.planStaffSync(2).length === 0, "api wrappers");
console.log("staff-sync: " + n + " checks ok");
