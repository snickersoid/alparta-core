'use strict';
// Shop bot migrations. Tables only sto_bot_*, tenant_id everywhere.
module.exports = function migrate(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS sto_bot_links (
  tg_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT, role TEXT NOT NULL DEFAULT 'master',
  post_id TEXT, name TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS sto_bot_links_t ON sto_bot_links(tenant_id);
CREATE TABLE IF NOT EXISTS sto_bot_pending (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, tg_id TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL,
  created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sto_bot_pending_u ON sto_bot_pending(tg_id);
CREATE TABLE IF NOT EXISTS sto_bot_settings (
  tenant_id TEXT NOT NULL, key TEXT NOT NULL, val TEXT, PRIMARY KEY (tenant_id, key));
`);
};
