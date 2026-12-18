'use strict';
// Service-station CRM migrations. Only sto_crm_* tables; every row has a tenant_id.
module.exports = function migrate(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS sto_crm_settings(
  tenant_id INTEGER NOT NULL, key TEXT NOT NULL, value TEXT,
  PRIMARY KEY(tenant_id, key));
CREATE TABLE IF NOT EXISTS sto_crm_posts(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL,
  name TEXT NOT NULL, kind TEXT DEFAULT '', sort INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1, demo INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_crm_posts_t ON sto_crm_posts(tenant_id);
CREATE TABLE IF NOT EXISTS sto_crm_services(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL,
  name TEXT NOT NULL, norm_min INTEGER NOT NULL DEFAULT 60, price REAL DEFAULT 0,
  active INTEGER DEFAULT 1, demo INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_crm_services_t ON sto_crm_services(tenant_id);
-- сотрудники-исполнители (мастера). user_id — связь с пользователем кабинета СТО (core), TODO синхронизация с core.listStaff
CREATE TABLE IF NOT EXISTS sto_crm_masters(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL,
  user_id INTEGER, name TEXT NOT NULL, phone TEXT DEFAULT '', speciality TEXT DEFAULT '',
  active INTEGER DEFAULT 1, demo INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_crm_masters_t ON sto_crm_masters(tenant_id);
CREATE TABLE IF NOT EXISTS sto_crm_clients(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL,
  name TEXT DEFAULT '', phone TEXT DEFAULT '', phone_norm TEXT DEFAULT '', comment TEXT DEFAULT '',
  demo INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_crm_clients_t ON sto_crm_clients(tenant_id, phone_norm);
CREATE TABLE IF NOT EXISTS sto_crm_cars(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, client_id INTEGER,
  make TEXT DEFAULT '', model TEXT DEFAULT '', plate TEXT DEFAULT '', plate_norm TEXT DEFAULT '',
  vin TEXT DEFAULT '', demo INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_crm_cars_t ON sto_crm_cars(tenant_id, plate_norm);
CREATE TABLE IF NOT EXISTS sto_crm_bookings(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL,
  post_id INTEGER NOT NULL, date TEXT NOT NULL, start_min INTEGER NOT NULL, duration_min INTEGER NOT NULL,
  client_id INTEGER, car_id INTEGER, service_id INTEGER, service_name TEXT DEFAULT '',
  norm_min INTEGER DEFAULT 0, price REAL DEFAULT 0,
  master_id INTEGER, status TEXT NOT NULL DEFAULT 'planned',
  fact_min INTEGER, started_at TEXT, finished_at TEXT,
  comment TEXT DEFAULT '', source TEXT DEFAULT 'crm', reminder_at TEXT,
  demo INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT);
CREATE INDEX IF NOT EXISTS ix_sto_crm_bookings_td ON sto_crm_bookings(tenant_id, date);
CREATE INDEX IF NOT EXISTS ix_sto_crm_bookings_m ON sto_crm_bookings(tenant_id, master_id, date);
`);
};
