"use strict";
// TEAM module migrations (mechanic app + team chat). Only sto_team_*, tenant_id everywhere.
module.exports = function migrate(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS sto_team_roles(tenant_id INTEGER NOT NULL, staff_id INTEGER NOT NULL, app_role TEXT NOT NULL DEFAULT 'mechanic', rate REAL DEFAULT 0, PRIMARY KEY(tenant_id,staff_id));
CREATE TABLE IF NOT EXISTS sto_team_assign(tenant_id INTEGER NOT NULL, ref TEXT NOT NULL, staff_id INTEGER, by_id INTEGER, ts TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(tenant_id,ref));
CREATE TABLE IF NOT EXISTS sto_team_state(tenant_id INTEGER NOT NULL, ref TEXT NOT NULL, status TEXT NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(tenant_id,ref));
CREATE TABLE IF NOT EXISTS sto_team_timers(id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, ref TEXT NOT NULL, staff_id INTEGER NOT NULL, started_at TEXT NOT NULL, stopped_at TEXT, sec INTEGER DEFAULT 0, demo INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS sto_team_timers_i ON sto_team_timers(tenant_id,staff_id,started_at);
CREATE INDEX IF NOT EXISTS sto_team_timers_r ON sto_team_timers(tenant_id,ref);
CREATE TABLE IF NOT EXISTS sto_team_check(tenant_id INTEGER NOT NULL, ref TEXT NOT NULL, kind TEXT NOT NULL, item_key TEXT NOT NULL, state TEXT NOT NULL, note TEXT DEFAULT '', staff_id INTEGER, ts TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(tenant_id,ref,kind,item_key));
CREATE TABLE IF NOT EXISTS sto_team_media(id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, ref TEXT NOT NULL, msg_id INTEGER, staff_id INTEGER, kind TEXT DEFAULT 'other', mime TEXT, size INTEGER, file TEXT NOT NULL, orig TEXT, note TEXT DEFAULT '', demo INTEGER DEFAULT 0, ts TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS sto_team_media_r ON sto_team_media(tenant_id,ref);
CREATE TABLE IF NOT EXISTS sto_team_partreq(id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, ref TEXT, staff_id INTEGER, article TEXT DEFAULT '', name TEXT DEFAULT '', qty REAL DEFAULT 1, note TEXT DEFAULT '', status TEXT DEFAULT 'new', resolved_by INTEGER, result_note TEXT DEFAULT '', demo INTEGER DEFAULT 0, ts TEXT DEFAULT CURRENT_TIMESTAMP, resolved_ts TEXT);
CREATE INDEX IF NOT EXISTS sto_team_partreq_t ON sto_team_partreq(tenant_id,status);
CREATE TABLE IF NOT EXISTS sto_team_extras(id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, ref TEXT NOT NULL, staff_id INTEGER, text TEXT NOT NULL, amount REAL DEFAULT 0, token TEXT UNIQUE, status TEXT DEFAULT 'pending', via TEXT DEFAULT '', client_note TEXT DEFAULT '', demo INTEGER DEFAULT 0, ts TEXT DEFAULT CURRENT_TIMESTAMP, decided_ts TEXT);
CREATE INDEX IF NOT EXISTS sto_team_extras_r ON sto_team_extras(tenant_id,ref);
CREATE TABLE IF NOT EXISTS sto_team_accept(id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, staff_id INTEGER, plate TEXT DEFAULT '', car TEXT DEFAULT '', client TEXT DEFAULT '', phone TEXT DEFAULT '', mileage INTEGER, fuel TEXT DEFAULT '', complaint TEXT DEFAULT '', date TEXT, norm_min INTEGER DEFAULT 0, order_ref TEXT, demo INTEGER DEFAULT 0, ts TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sto_team_msgs(id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, chat TEXT NOT NULL, staff_id INTEGER, text TEXT DEFAULT '', mentions TEXT DEFAULT '[]', sys INTEGER DEFAULT 0, demo INTEGER DEFAULT 0, ts TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS sto_team_msgs_c ON sto_team_msgs(tenant_id,chat,id);
CREATE TABLE IF NOT EXISTS sto_team_reads(tenant_id INTEGER NOT NULL, staff_id INTEGER NOT NULL, chat TEXT NOT NULL, last_id INTEGER DEFAULT 0, PRIMARY KEY(tenant_id,staff_id,chat));
CREATE TABLE IF NOT EXISTS sto_team_notif(id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER, staff_id INTEGER, text TEXT, status TEXT, ts TEXT DEFAULT CURRENT_TIMESTAMP);
`);
};
