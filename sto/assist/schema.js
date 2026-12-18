'use strict';
// ASSIST module migrations (AI assistant and shop leads). Table prefix sto_ast_*, tenant_id everywhere.
module.exports = function migrate(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS sto_ast_settings(
  tenant_id INTEGER NOT NULL, key TEXT NOT NULL, val TEXT, PRIMARY KEY(tenant_id, key));
-- единый список заявок: все входящие (сайт, Telegram, MAX, ручные) с источником
CREATE TABLE IF NOT EXISTS sto_ast_leads(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'widget',            -- widget | telegram | max | manual | phone
  status TEXT NOT NULL DEFAULT 'new',               -- new | work | booked | order | closed | lost
  name TEXT DEFAULT '', phone TEXT DEFAULT '', phone_norm TEXT DEFAULT '', phone_verified INTEGER DEFAULT 0,
  car TEXT DEFAULT '', plate TEXT DEFAULT '', vin TEXT DEFAULT '', vin_info TEXT DEFAULT '',
  problem TEXT DEFAULT '', wish TEXT DEFAULT '', photos TEXT DEFAULT '[]',
  booking_id INTEGER, workorder_id TEXT, escalated INTEGER DEFAULT 0, escalate_reason TEXT DEFAULT '',
  assignee TEXT DEFAULT '', note TEXT DEFAULT '', demo INTEGER DEFAULT 0,
  session_id TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP, last_msg_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_ast_leads_t ON sto_ast_leads(tenant_id, status, id);
CREATE INDEX IF NOT EXISTS ix_sto_ast_leads_s ON sto_ast_leads(session_id);
CREATE TABLE IF NOT EXISTS sto_ast_sessions(
  id TEXT PRIMARY KEY, tenant_id INTEGER NOT NULL, channel TEXT NOT NULL, ext_id TEXT DEFAULT '',
  lead_id INTEGER, phone TEXT DEFAULT '', phone_norm TEXT DEFAULT '', phone_verified INTEGER DEFAULT 0,
  display TEXT DEFAULT '', state TEXT DEFAULT '{}', human INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_ast_sess_t ON sto_ast_sessions(tenant_id, channel, ext_id);
CREATE TABLE IF NOT EXISTS sto_ast_msgs(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, session_id TEXT NOT NULL, lead_id INTEGER,
  role TEXT NOT NULL,                                -- user | assistant | staff | system
  text TEXT NOT NULL, attach TEXT DEFAULT '', ts TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_ast_msgs_s ON sto_ast_msgs(session_id, id);
CREATE INDEX IF NOT EXISTS ix_sto_ast_msgs_l ON sto_ast_msgs(tenant_id, lead_id, id);
-- коды проверки телефона (хэш) для статуса ремонта
CREATE TABLE IF NOT EXISTS sto_ast_events(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER, lead_id INTEGER, kind TEXT, info TEXT, ts TEXT DEFAULT CURRENT_TIMESTAMP);
`);
};
