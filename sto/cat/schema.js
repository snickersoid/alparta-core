'use strict';
// sto/cat module tables (Goods, Works, Articles). Prefix sto_cat_, tenant_id everywhere. The works and masters reference - sto_wo_* tables (wo/schema.js).
module.exports = function migrate(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS sto_cat_groups(tenant_id INTEGER NOT NULL, scope TEXT NOT NULL, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(tenant_id,scope,name));
CREATE TABLE IF NOT EXISTS sto_cat_crosses(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, item_id INTEGER NOT NULL, article TEXT NOT NULL, article_norm TEXT NOT NULL,
  brand TEXT NOT NULL DEFAULT '', note TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
CREATE UNIQUE INDEX IF NOT EXISTS ux_sto_cat_crosses ON sto_cat_crosses(tenant_id, item_id, article_norm, brand);
CREATE INDEX IF NOT EXISTS ix_sto_cat_crosses_n ON sto_cat_crosses(tenant_id, article_norm);
`);
};
