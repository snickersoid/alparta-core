// parts v2 (09.12.2026): reservations, work order lines, cells, stocktaking, markup/auto-order settings. sto_parts_ prefix, tenant_id everywhere.
module.exports = function migrate(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS sto_parts_settings (
  tenant_id INTEGER PRIMARY KEY, markup_json TEXT DEFAULT "", round_to REAL DEFAULT 10, day_cost REAL DEFAULT 50,
  prefer TEXT DEFAULT "balance", auto_mode TEXT DEFAULT "propose", auto_cover REAL DEFAULT 2, updated_at TEXT DEFAULT (datetime("now")));
CREATE TABLE IF NOT EXISTS sto_parts_reserves (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, item_id INTEGER NOT NULL, workorder_id TEXT NOT NULL,
  qty REAL NOT NULL, status TEXT DEFAULT "active",  -- active | consumed | released
  created_at TEXT DEFAULT (datetime("now")), closed_at TEXT);
CREATE INDEX IF NOT EXISTS sto_parts_reserves_i ON sto_parts_reserves(tenant_id, item_id, status);
CREATE TABLE IF NOT EXISTS sto_parts_wo (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, workorder_id TEXT NOT NULL, client TEXT DEFAULT "", car TEXT DEFAULT "",
  status TEXT DEFAULT "open", act_id INTEGER, act_number TEXT DEFAULT "", parts_sum REAL DEFAULT 0, parts_cost REAL DEFAULT 0, demo INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime("now")), closed_at TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS sto_parts_wo_uq ON sto_parts_wo(tenant_id, workorder_id);
CREATE TABLE IF NOT EXISTS sto_parts_wo_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, workorder_id TEXT NOT NULL,
  status TEXT DEFAULT "reserved",   -- reserved | to_order | ordered | written_off | cancelled
  item_id INTEGER, reserve_id INTEGER, article TEXT, brand TEXT DEFAULT "", name TEXT DEFAULT "", qty REAL DEFAULT 1,
  buy_price REAL DEFAULT 0, sell_price REAL DEFAULT 0, supplier_id INTEGER, supplier_name TEXT DEFAULT "", days INTEGER DEFAULT 0,
  item_key TEXT DEFAULT "", supplier_code TEXT DEFAULT "", order_id INTEGER, demo INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime("now")), user_id INTEGER);
CREATE INDEX IF NOT EXISTS sto_parts_wo_lines_i ON sto_parts_wo_lines(tenant_id, workorder_id);
CREATE TABLE IF NOT EXISTS sto_parts_cells (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, code TEXT NOT NULL, zone TEXT DEFAULT "", note TEXT DEFAULT "");
CREATE UNIQUE INDEX IF NOT EXISTS sto_parts_cells_uq ON sto_parts_cells(tenant_id, code);
CREATE TABLE IF NOT EXISTS sto_parts_inv (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, title TEXT DEFAULT "", scope TEXT DEFAULT "all", scope_val TEXT DEFAULT "",
  status TEXT DEFAULT "open", short_sum REAL DEFAULT 0, over_sum REAL DEFAULT 0, posted INTEGER DEFAULT 0, demo INTEGER DEFAULT 0,
  user_id INTEGER, created_at TEXT DEFAULT (datetime("now")), closed_at TEXT);
CREATE TABLE IF NOT EXISTS sto_parts_inv_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT, inv_id INTEGER NOT NULL, tenant_id INTEGER NOT NULL, item_id INTEGER NOT NULL,
  expected REAL DEFAULT 0, counted REAL, note TEXT DEFAULT "");
CREATE INDEX IF NOT EXISTS sto_parts_inv_lines_i ON sto_parts_inv_lines(inv_id);
CREATE TABLE IF NOT EXISTS sto_parts_auto_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, at TEXT DEFAULT (datetime("now")), mode TEXT, orders TEXT DEFAULT "", items INTEGER DEFAULT 0, comment TEXT DEFAULT "");
CREATE TABLE IF NOT EXISTS sto_parts_carts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, name TEXT NOT NULL, is_main INTEGER DEFAULT 0,
  workorder_id TEXT DEFAULT "", invoice TEXT DEFAULT "", note TEXT DEFAULT "", user_id INTEGER, created_at TEXT DEFAULT (datetime("now")));
CREATE INDEX IF NOT EXISTS sto_parts_carts_i ON sto_parts_carts(tenant_id);
CREATE TABLE IF NOT EXISTS sto_parts_cart_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT, cart_id INTEGER NOT NULL, tenant_id INTEGER NOT NULL, kind TEXT DEFAULT "supplier",
  item_id INTEGER, article TEXT NOT NULL, brand TEXT DEFAULT "", name TEXT DEFAULT "", qty REAL DEFAULT 1,
  buy_price REAL DEFAULT 0, sell_price REAL DEFAULT 0, supplier_id INTEGER, supplier_name TEXT DEFAULT "", days INTEGER DEFAULT 0,
  item_key TEXT DEFAULT "", supplier_code TEXT DEFAULT "", status TEXT DEFAULT "new", done_note TEXT DEFAULT "",
  created_at TEXT DEFAULT (datetime("now")));
CREATE INDEX IF NOT EXISTS sto_parts_cart_lines_i ON sto_parts_cart_lines(cart_id, status);
`.replace(/"/g, "\x27"));
  require('./whschema')(db);   // warehouses (09.12): after the reservations/stocktaking/settings tables
};
