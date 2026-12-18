'use strict';
// BOOK module migrations (post grid, online booking, service reminders, client service book). Prefix sto_book_*, every row has tenant_id.
module.exports = function migrate(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS sto_book_settings(tenant_id INTEGER NOT NULL, key TEXT NOT NULL, value TEXT, PRIMARY KEY(tenant_id,key));
-- расширение справочника постов: тип поста (lift/alignment/tyre/paint/general)
CREATE TABLE IF NOT EXISTS sto_book_post_ext(tenant_id INTEGER NOT NULL, post_id INTEGER NOT NULL, type TEXT DEFAULT 'general', online INTEGER DEFAULT 1, PRIMARY KEY(tenant_id,post_id));
-- услуга: какие типы постов подходят и можно ли записываться онлайн; kind — для связи с правилами ТО
CREATE TABLE IF NOT EXISTS sto_book_service_ext(tenant_id INTEGER NOT NULL, service_id INTEGER NOT NULL, post_types TEXT DEFAULT '', online INTEGER DEFAULT 1, PRIMARY KEY(tenant_id,service_id));
CREATE TABLE IF NOT EXISTS sto_book_contacts(id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, client_id INTEGER NOT NULL, tg_id TEXT DEFAULT '', max_id TEXT DEFAULT '', email TEXT DEFAULT '', consent INTEGER DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(tenant_id,client_id));
CREATE TABLE IF NOT EXISTS sto_book_car_ext(tenant_id INTEGER NOT NULL, car_id INTEGER NOT NULL, mileage INTEGER DEFAULT 0, mileage_at TEXT, year INTEGER, tires TEXT DEFAULT '', tires_at TEXT, PRIMARY KEY(tenant_id,car_id));
CREATE TABLE IF NOT EXISTS sto_book_history(id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, client_id INTEGER, car_id INTEGER, date TEXT NOT NULL, mileage INTEGER DEFAULT 0, title TEXT NOT NULL, kind TEXT DEFAULT 'repair', works TEXT DEFAULT '[]', parts TEXT DEFAULT '[]', total REAL DEFAULT 0, master TEXT DEFAULT '', number TEXT DEFAULT '', wo_id TEXT, wo_url TEXT, booking_id INTEGER, demo INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_book_hist ON sto_book_history(tenant_id,car_id,date);
CREATE INDEX IF NOT EXISTS ix_sto_book_hist_c ON sto_book_history(tenant_id,client_id);
CREATE TABLE IF NOT EXISTS sto_book_recs(id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, client_id INTEGER, car_id INTEGER, text TEXT NOT NULL, service_id INTEGER, due_date TEXT, due_km INTEGER, status TEXT DEFAULT 'open', source TEXT DEFAULT 'manual', history_id INTEGER, demo INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_book_recs ON sto_book_recs(tenant_id,car_id,status);
CREATE TABLE IF NOT EXISTS sto_book_rules(id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, name TEXT NOT NULL, match TEXT DEFAULT '', service_id INTEGER, months INTEGER DEFAULT 0, km INTEGER DEFAULT 0, active INTEGER DEFAULT 1, sort INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_sto_book_rules ON sto_book_rules(tenant_id);
CREATE TABLE IF NOT EXISTS sto_book_outbox(id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, client_id INTEGER, car_id INTEGER, rec_id INTEGER, booking_id INTEGER, kind TEXT NOT NULL, channel TEXT DEFAULT '', to_addr TEXT DEFAULT '', text TEXT NOT NULL, link TEXT DEFAULT '', dedupe TEXT, status TEXT DEFAULT 'test', reason TEXT DEFAULT '', opened_at TEXT, booked_id INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP, sent_at TEXT, demo INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_sto_book_out ON sto_book_outbox(tenant_id,client_id,created_at);
CREATE INDEX IF NOT EXISTS ix_sto_book_out_d ON sto_book_outbox(tenant_id,dedupe);
CREATE TABLE IF NOT EXISTS sto_book_tokens(token_hash TEXT PRIMARY KEY, tenant_id INTEGER NOT NULL, client_id INTEGER NOT NULL, kind TEXT DEFAULT 'link', exp INTEGER NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP, last_used TEXT);
CREATE TABLE IF NOT EXISTS sto_book_codes(id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, phone_norm TEXT NOT NULL, code_hash TEXT NOT NULL, exp INTEGER NOT NULL, tries INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS sto_book_msgs(id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, client_id INTEGER NOT NULL, dir TEXT NOT NULL, author TEXT DEFAULT '', text TEXT NOT NULL, read_at TEXT, demo INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_book_msgs ON sto_book_msgs(tenant_id,client_id,id);
CREATE TABLE IF NOT EXISTS sto_book_extras(id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, client_id INTEGER NOT NULL, car_id INTEGER, booking_id INTEGER, title TEXT NOT NULL, details TEXT DEFAULT '', price REAL DEFAULT 0, status TEXT DEFAULT 'pending', asked_by TEXT DEFAULT '', answer_comment TEXT DEFAULT '', answered_at TEXT, demo INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_book_extras ON sto_book_extras(tenant_id,client_id,status);
-- онлайн-записи: токен управления записью (просмотр/отмена по ссылке)
CREATE TABLE IF NOT EXISTS sto_book_online(booking_id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, token TEXT NOT NULL, ref_outbox INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
`);
};
