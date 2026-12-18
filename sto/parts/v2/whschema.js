// parts v2 "Warehouses" (09.12.2026): warehouse directory, storage locations (hierarchy), stock per warehouse and location, transfers.
// A warehouse is analytics: sto_parts_items.qty stays the overall total (= sum of sto_parts_stock), acc postings (account 41) are unchanged.
module.exports = function migrate(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS sto_parts_wh (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, name TEXT NOT NULL, note TEXT DEFAULT '',
  is_main INTEGER DEFAULT 0, archived INTEGER DEFAULT 0, sort INTEGER DEFAULT 0, demo INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS sto_parts_wh_t ON sto_parts_wh(tenant_id, archived);
CREATE TABLE IF NOT EXISTS sto_parts_loc (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, wh_id INTEGER NOT NULL, parent_id INTEGER DEFAULT 0,
  name TEXT NOT NULL, note TEXT DEFAULT '', archived INTEGER DEFAULT 0, sort INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS sto_parts_loc_w ON sto_parts_loc(tenant_id, wh_id, parent_id);
CREATE TABLE IF NOT EXISTS sto_parts_stock (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, item_id INTEGER NOT NULL, wh_id INTEGER NOT NULL, loc_id INTEGER NOT NULL DEFAULT 0,
  qty REAL NOT NULL DEFAULT 0, updated_at TEXT DEFAULT (datetime('now')));
CREATE UNIQUE INDEX IF NOT EXISTS sto_parts_stock_uq ON sto_parts_stock(item_id, wh_id, loc_id);
CREATE INDEX IF NOT EXISTS sto_parts_stock_w ON sto_parts_stock(tenant_id, wh_id);
CREATE TABLE IF NOT EXISTS sto_parts_wh_min (
  tenant_id INTEGER NOT NULL, item_id INTEGER NOT NULL, wh_id INTEGER NOT NULL, min_qty REAL NOT NULL DEFAULT 0, PRIMARY KEY(item_id, wh_id));
CREATE TABLE IF NOT EXISTS sto_parts_wh_default (
  tenant_id INTEGER NOT NULL, scope TEXT NOT NULL, ref TEXT NOT NULL, wh_id INTEGER NOT NULL, PRIMARY KEY(tenant_id, scope, ref));
CREATE TABLE IF NOT EXISTS sto_parts_transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, number TEXT DEFAULT '', from_wh INTEGER NOT NULL, to_wh INTEGER NOT NULL,
  comment TEXT DEFAULT '', status TEXT DEFAULT 'done', demo INTEGER DEFAULT 0, user_id INTEGER, at TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS sto_parts_transfers_t ON sto_parts_transfers(tenant_id, id);
CREATE TABLE IF NOT EXISTS sto_parts_transfer_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT, transfer_id INTEGER NOT NULL, tenant_id INTEGER NOT NULL, item_id INTEGER NOT NULL, qty REAL NOT NULL,
  from_loc INTEGER DEFAULT 0, to_loc INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS sto_parts_transfer_lines_i ON sto_parts_transfer_lines(transfer_id);
`);
  const addCol = (tb, col, ddl) => { if (!db.prepare(`PRAGMA table_info(${tb})`).all().some(c => c.name === col)) db.exec(`ALTER TABLE ${tb} ADD COLUMN ${col} ${ddl}`); };
  addCol('sto_parts_moves', 'wh_id', 'INTEGER');
  addCol('sto_parts_moves', 'loc_id', 'INTEGER');
  try { addCol('sto_parts_reserves', 'wh_id', 'INTEGER'); } catch (e) { /* the table is created earlier by v2/schema.js */ }
  try { addCol('sto_parts_inv', 'wh_id', 'INTEGER'); } catch (e) { }
  try { addCol('sto_parts_settings', 'auto_scope', "TEXT DEFAULT 'total'"); } catch (e) { }
  addCol('sto_parts_orders', 'wh_id', 'INTEGER');
};
