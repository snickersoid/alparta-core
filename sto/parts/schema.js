// Tables of the STO "Parts" module: only the sto_parts_ prefix, tenant_id everywhere.
module.exports = function migrate(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS sto_parts_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL,
  article TEXT NOT NULL, article_norm TEXT NOT NULL, brand TEXT DEFAULT '', name TEXT DEFAULT '',
  category TEXT DEFAULT '', qty REAL DEFAULT 0, min_qty REAL DEFAULT 0, unit TEXT DEFAULT 'шт', cell TEXT DEFAULT '',
  buy_price REAL DEFAULT 0, sell_price REAL DEFAULT 0, archived INTEGER DEFAULT 0, demo INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
CREATE UNIQUE INDEX IF NOT EXISTS sto_parts_items_uq ON sto_parts_items(tenant_id, article_norm, brand);
CREATE INDEX IF NOT EXISTS sto_parts_items_t ON sto_parts_items(tenant_id, archived);
CREATE TABLE IF NOT EXISTS sto_parts_moves (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, item_id INTEGER NOT NULL,
  type TEXT NOT NULL, qty REAL NOT NULL, price REAL DEFAULT 0, ref_type TEXT DEFAULT '', ref_id TEXT DEFAULT '',
  supplier TEXT DEFAULT '', comment TEXT DEFAULT '', user_id INTEGER, at TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS sto_parts_moves_i ON sto_parts_moves(tenant_id, item_id);
CREATE TABLE IF NOT EXISTS sto_parts_suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'abcp',            -- abcp | price | manual
  host TEXT DEFAULT '', login_enc TEXT DEFAULT '', psw_enc TEXT DEFAULT '',
  markup_pct REAL DEFAULT 0, delivery_note TEXT DEFAULT '', contact TEXT DEFAULT '',
  api_orders INTEGER DEFAULT 0, active INTEGER DEFAULT 1, demo INTEGER DEFAULT 0,
  prices_at TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS sto_parts_price_rows (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, supplier_id INTEGER NOT NULL,
  article TEXT, article_norm TEXT, brand TEXT DEFAULT '', name TEXT DEFAULT '', price REAL DEFAULT 0, qty REAL DEFAULT 0, days INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS sto_parts_price_rows_i ON sto_parts_price_rows(tenant_id, article_norm);
CREATE TABLE IF NOT EXISTS sto_parts_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, supplier_id INTEGER, supplier_name TEXT DEFAULT '',
  client TEXT DEFAULT '', phone TEXT DEFAULT '', booking_id TEXT DEFAULT '', workorder_id TEXT DEFAULT '', car TEXT DEFAULT '',
  comment TEXT DEFAULT '', status TEXT DEFAULT 'new',   -- new | sent | confirmed | arrived | issued | cancelled
  mode TEXT DEFAULT 'request',                          -- api | demo | request
  external_id TEXT DEFAULT '', total REAL DEFAULT 0, request_text TEXT DEFAULT '', user_id INTEGER,
  created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS sto_parts_orders_t ON sto_parts_orders(tenant_id, status);
CREATE TABLE IF NOT EXISTS sto_parts_order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, tenant_id INTEGER NOT NULL,
  article TEXT, brand TEXT DEFAULT '', name TEXT DEFAULT '', qty REAL DEFAULT 1, price REAL DEFAULT 0,
  item_key TEXT DEFAULT '', supplier_code TEXT DEFAULT '', received REAL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sto_parts_order_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, tenant_id INTEGER NOT NULL,
  at TEXT DEFAULT (datetime('now')), status TEXT, comment TEXT DEFAULT '', user_id INTEGER);
`);
};
