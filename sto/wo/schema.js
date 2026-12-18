'use strict';
// Migrations of the "Work orders, standard hours, payroll" module (sto/wo). Table prefix sto_wo_, tenant_id everywhere.
module.exports = function migrate(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS sto_wo_settings(tenant_id INTEGER NOT NULL, key TEXT NOT NULL, value TEXT, PRIMARY KEY(tenant_id,key));
-- справочник работ (нормо-часы). make/model пусты = для всех марок; заполнены = точная норма для марки/модели
CREATE TABLE IF NOT EXISTS sto_wo_norms(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, grp TEXT NOT NULL DEFAULT '', name TEXT NOT NULL,
  hours REAL NOT NULL DEFAULT 1, make TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', note TEXT DEFAULT '',
  approx INTEGER NOT NULL DEFAULT 1, source TEXT NOT NULL DEFAULT 'base', active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_wo_norms_t ON sto_wo_norms(tenant_id, grp);
-- стоимость нормо-часа: по группе работ и/или классу авто ('' = любые). Побеждает самая точная строка.
CREATE TABLE IF NOT EXISTS sto_wo_rates(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, name TEXT NOT NULL DEFAULT '',
  grp TEXT NOT NULL DEFAULT '', car_class TEXT NOT NULL DEFAULT '', rate REAL NOT NULL, active INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS ix_sto_wo_rates_t ON sto_wo_rates(tenant_id);
CREATE TABLE IF NOT EXISTS sto_wo_orders(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, number TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'request',
  booking_id INTEGER, client_id INTEGER, car_id INTEGER, client_name TEXT DEFAULT '', client_phone TEXT DEFAULT '',
  make TEXT DEFAULT '', model TEXT DEFAULT '', year INTEGER, plate TEXT DEFAULT '', plate_norm TEXT DEFAULT '', vin TEXT DEFAULT '',
  mileage INTEGER, car_class TEXT DEFAULT 'mid', complaint TEXT DEFAULT '', diagnosis TEXT DEFAULT '', comment TEXT DEFAULT '',
  mechanic_id INTEGER, post_id INTEGER, discount_pct REAL NOT NULL DEFAULT 0,
  total_works REAL NOT NULL DEFAULT 0, total_parts REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0, paid REAL NOT NULL DEFAULT 0,
  hours_total REAL NOT NULL DEFAULT 0, pending_count INTEGER NOT NULL DEFAULT 0,
  act_id INTEGER, act_number TEXT, source TEXT DEFAULT 'crm', created_by INTEGER,
  opened_at TEXT DEFAULT CURRENT_TIMESTAMP, accepted_at TEXT, in_work_at TEXT, ready_at TEXT, issued_at TEXT, issued_date TEXT,
  demo INTEGER NOT NULL DEFAULT 0, updated_at TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS ux_sto_wo_orders_num ON sto_wo_orders(tenant_id, number);
CREATE INDEX IF NOT EXISTS ix_sto_wo_orders_st ON sto_wo_orders(tenant_id, status);
CREATE INDEX IF NOT EXISTS ix_sto_wo_orders_plate ON sto_wo_orders(tenant_id, plate_norm);
CREATE INDEX IF NOT EXISTS ix_sto_wo_orders_mech ON sto_wo_orders(tenant_id, mechanic_id);
-- approval: draft (предложено, ещё не отправлено клиенту) | pending (ждёт согласия) | approved | rejected
CREATE TABLE IF NOT EXISTS sto_wo_works(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, order_id INTEGER NOT NULL, norm_id INTEGER,
  grp TEXT DEFAULT '', name TEXT NOT NULL, hours REAL NOT NULL DEFAULT 1, rate REAL NOT NULL DEFAULT 0, price REAL NOT NULL DEFAULT 0,
  mechanic_id INTEGER, approval TEXT NOT NULL DEFAULT 'approved', approval_id INTEGER, done INTEGER NOT NULL DEFAULT 0, fact_min INTEGER,
  extra INTEGER NOT NULL DEFAULT 0, note TEXT DEFAULT '', sort INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_wo_works_o ON sto_wo_works(order_id);
CREATE INDEX IF NOT EXISTS ix_sto_wo_works_m ON sto_wo_works(tenant_id, mechanic_id);
-- source: stock (со склада parts) | order (заказано у поставщика через проценку) | client (давальческая) | other
CREATE TABLE IF NOT EXISTS sto_wo_parts(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, order_id INTEGER NOT NULL, item_id INTEGER,
  article TEXT DEFAULT '', brand TEXT DEFAULT '', name TEXT NOT NULL, qty REAL NOT NULL DEFAULT 1, price REAL NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'stock', supplier TEXT DEFAULT '', supplier_order_id INTEGER, approval TEXT NOT NULL DEFAULT 'approved', approval_id INTEGER,
  note TEXT DEFAULT '', sort INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_wo_parts_o ON sto_wo_parts(order_id);
CREATE TABLE IF NOT EXISTS sto_wo_history(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, order_id INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'status',
  from_status TEXT, to_status TEXT, user_id INTEGER, user_name TEXT, note TEXT DEFAULT '', at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_wo_hist_o ON sto_wo_history(order_id);
CREATE TABLE IF NOT EXISTS sto_wo_payments(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, order_id INTEGER NOT NULL, method TEXT NOT NULL DEFAULT 'cash',
  amount REAL NOT NULL, date TEXT NOT NULL, advance INTEGER NOT NULL DEFAULT 0, acc_op_id INTEGER, comment TEXT DEFAULT '', user_id INTEGER, demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_wo_pay_o ON sto_wo_payments(order_id);
CREATE TABLE IF NOT EXISTS sto_wo_signatures(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, order_id INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT DEFAULT '',
  png TEXT NOT NULL, ip TEXT DEFAULT '', at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_wo_sig_o ON sto_wo_signatures(order_id);
-- согласование доп. работ по ссылке
CREATE TABLE IF NOT EXISTS sto_wo_approvals(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, order_id INTEGER NOT NULL, token TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'pending',
  message TEXT DEFAULT '', client_comment TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP, expires_at TEXT, decided_at TEXT, decided_ip TEXT);
CREATE INDEX IF NOT EXISTS ix_sto_wo_appr_o ON sto_wo_approvals(order_id);
-- зарплата
CREATE TABLE IF NOT EXISTS sto_wo_pay_schemes(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, master_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'percent',      -- percent | hourly | salary | salary_percent | salary_hourly
  percent REAL NOT NULL DEFAULT 0, parts_percent REAL NOT NULL DEFAULT 0, hourly_rate REAL NOT NULL DEFAULT 0, salary REAL NOT NULL DEFAULT 0,
  note TEXT DEFAULT '', updated_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(tenant_id, master_id));
CREATE TABLE IF NOT EXISTS sto_wo_pay_adj(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, master_id INTEGER NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL,
  date TEXT NOT NULL, comment TEXT DEFAULT '', order_id INTEGER, statement_id INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_wo_adj_m ON sto_wo_pay_adj(tenant_id, master_id, date);
CREATE TABLE IF NOT EXISTS sto_wo_statements(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, number TEXT NOT NULL, date_from TEXT NOT NULL, date_to TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',      -- draft | approved | paid
  total REAL NOT NULL DEFAULT 0, paid REAL NOT NULL DEFAULT 0, comment TEXT DEFAULT '', demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, approved_at TEXT);
CREATE TABLE IF NOT EXISTS sto_wo_statement_lines(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, statement_id INTEGER NOT NULL, master_id INTEGER NOT NULL,
  scheme_kind TEXT, orders_n INTEGER DEFAULT 0, hours REAL DEFAULT 0, works_base REAL DEFAULT 0, parts_base REAL DEFAULT 0,
  by_percent REAL DEFAULT 0, by_hours REAL DEFAULT 0, by_parts REAL DEFAULT 0, salary REAL DEFAULT 0, bonus REAL DEFAULT 0, fine REAL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0, paid REAL NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_sto_wo_sl_s ON sto_wo_statement_lines(statement_id);
-- какие рабочие строки уже попали в ведомость (чтобы не платить дважды)
CREATE TABLE IF NOT EXISTS sto_wo_statement_items(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, statement_id INTEGER NOT NULL, master_id INTEGER NOT NULL,
  order_id INTEGER NOT NULL, work_id INTEGER, hours REAL DEFAULT 0, base REAL DEFAULT 0, amount REAL DEFAULT 0, kind TEXT DEFAULT 'work');
CREATE INDEX IF NOT EXISTS ix_sto_wo_si_s ON sto_wo_statement_items(statement_id);
CREATE INDEX IF NOT EXISTS ix_sto_wo_si_w ON sto_wo_statement_items(tenant_id, work_id);
CREATE TABLE IF NOT EXISTS sto_wo_payouts(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, master_id INTEGER NOT NULL, statement_id INTEGER, amount REAL NOT NULL,
  method TEXT NOT NULL DEFAULT 'cash', date TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'salary', comment TEXT DEFAULT '', demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_wo_po_m ON sto_wo_payouts(tenant_id, master_id);
`);
  try { db.exec('ALTER TABLE sto_wo_parts ADD COLUMN parts_line_id INTEGER'); } catch (e) { /* column already exists */ }
  try { db.exec('ALTER TABLE sto_wo_parts ADD COLUMN supplier_id INTEGER'); } catch (e) { /* column already exists */ }   // audit 2026-12-09: supplier by id
  // works catalog (2026-12-09, sto/cat): fixed price, applicability by classes, default masters, master skills
  try { db.exec("ALTER TABLE sto_wo_norms ADD COLUMN fixed_price REAL NOT NULL DEFAULT 0"); } catch (e) { /* column already exists */ }
  try { db.exec("ALTER TABLE sto_wo_norms ADD COLUMN classes TEXT NOT NULL DEFAULT ''"); } catch (e) { /* column already exists */ }
  db.exec(`
CREATE TABLE IF NOT EXISTS sto_wo_norm_masters(tenant_id INTEGER NOT NULL, norm_id INTEGER NOT NULL, master_id INTEGER NOT NULL, is_default INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(tenant_id,norm_id,master_id));
CREATE TABLE IF NOT EXISTS sto_wo_master_skills(tenant_id INTEGER NOT NULL, master_id INTEGER NOT NULL, grp TEXT NOT NULL, PRIMARY KEY(tenant_id,master_id,grp));
CREATE TABLE IF NOT EXISTS sto_wo_groups(tenant_id INTEGER NOT NULL, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(tenant_id,name));
`);

  // 2026-12-16: whole-order editing - configurable fields, change log; VIN/body number, engine/body/transmission
  try { db.exec("ALTER TABLE sto_wo_orders ADD COLUMN vin_norm TEXT NOT NULL DEFAULT ''"); db.exec("UPDATE sto_wo_orders SET vin_norm=upper(replace(replace(vin,'-',''),' ','')) WHERE vin!=''"); } catch (e) { /* column already exists */ }
  try { db.exec("ALTER TABLE sto_wo_orders ADD COLUMN engine TEXT NOT NULL DEFAULT ''"); } catch (e) { /* column already exists */ }
  try { db.exec("ALTER TABLE sto_wo_orders ADD COLUMN body TEXT NOT NULL DEFAULT ''"); } catch (e) { /* column already exists */ }
  try { db.exec("ALTER TABLE sto_wo_orders ADD COLUMN gearbox TEXT NOT NULL DEFAULT ''"); } catch (e) { /* column already exists */ }
  db.exec(`
CREATE INDEX IF NOT EXISTS ix_sto_wo_orders_vin ON sto_wo_orders(tenant_id, vin_norm);
-- свои поля наряда: type = text | textarea | number | date | list (options — JSON-массив вариантов); удаление = архив (active=0), значения не теряются
CREATE TABLE IF NOT EXISTS sto_wo_fields(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, label TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'text', options TEXT NOT NULL DEFAULT '[]',
  required INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, hint TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_wo_fields_t ON sto_wo_fields(tenant_id, active, sort);
CREATE TABLE IF NOT EXISTS sto_wo_field_values(order_id INTEGER NOT NULL, field_id INTEGER NOT NULL, tenant_id INTEGER NOT NULL, value TEXT NOT NULL DEFAULT '', PRIMARY KEY(order_id, field_id));
-- журнал изменений: что, было -> стало, кто, зачем (причина обязательна после выдачи)
CREATE TABLE IF NOT EXISTS sto_wo_changes(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, order_id INTEGER NOT NULL, entity TEXT NOT NULL DEFAULT 'order', entity_id INTEGER,
  field TEXT NOT NULL, label TEXT DEFAULT '', old_value TEXT, new_value TEXT, reason TEXT DEFAULT '', user_id INTEGER, user_name TEXT, at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_wo_chg_o ON sto_wo_changes(order_id, id);
`);
};
