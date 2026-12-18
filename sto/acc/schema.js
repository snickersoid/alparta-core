// ALPARTA STO - Simple accounting: DB schema (prefix sto_acc_, every row has tenant_id)
'use strict';
function migrate(db) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS sto_acc_settings (
    tenant_id INTEGER PRIMARY KEY,
    data TEXT NOT NULL DEFAULT '{}'
  );
  CREATE TABLE IF NOT EXISTS sto_acc_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'cash',          -- cash | bank | card
    opening REAL NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    demo INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS ix_sto_acc_accounts_t ON sto_acc_accounts(tenant_id);
  CREATE TABLE IF NOT EXISTS sto_acc_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL,                          -- income | expense
    demo INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS ix_sto_acc_cat_t ON sto_acc_categories(tenant_id);
  CREATE TABLE IF NOT EXISTS sto_acc_counterparties (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'client',         -- client | supplier
    inn TEXT, phone TEXT, address TEXT,
    demo INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS ix_sto_acc_cp_t ON sto_acc_counterparties(tenant_id);
  CREATE TABLE IF NOT EXISTS sto_acc_ops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL,
    date TEXT NOT NULL,                          -- YYYY-MM-DD
    type TEXT NOT NULL,                          -- income | expense
    amount REAL NOT NULL,
    account_id INTEGER,
    category TEXT,
    cp_id INTEGER,
    cp_name TEXT,
    comment TEXT,
    doc_type TEXT, doc_id INTEGER,               -- act | supply (оплата документа)
    source TEXT,                                 -- ui | api | bot | demo
    demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS ix_sto_acc_ops_t ON sto_acc_ops(tenant_id, date);
  CREATE INDEX IF NOT EXISTS ix_sto_acc_ops_cp ON sto_acc_ops(tenant_id, cp_id);
  CREATE TABLE IF NOT EXISTS sto_acc_acts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'act',            -- act | invoice
    number TEXT NOT NULL,
    date TEXT NOT NULL,
    booking_id INTEGER,
    cp_id INTEGER,
    client_name TEXT, client_inn TEXT, client_phone TEXT, client_address TEXT,
    car TEXT, plate TEXT, vin TEXT, mileage TEXT,
    works TEXT NOT NULL DEFAULT '[]',
    parts TEXT NOT NULL DEFAULT '[]',
    total_works REAL NOT NULL DEFAULT 0,
    total_parts REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL DEFAULT 0,
    vat_rate REAL NOT NULL DEFAULT 0,
    comment TEXT,
    base_act_id INTEGER,                         -- счёт, выписанный по акту
    demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS ix_sto_acc_acts_t ON sto_acc_acts(tenant_id, date);
  CREATE TABLE IF NOT EXISTS sto_acc_supplies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    number TEXT,
    cp_id INTEGER,
    supplier_name TEXT,
    items TEXT NOT NULL DEFAULT '[]',
    total REAL NOT NULL DEFAULT 0,
    comment TEXT,
    source TEXT,
    demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS ix_sto_acc_sup_t ON sto_acc_supplies(tenant_id, date);
  -- ЗАГЛУШКА склада (TODO: когда модуль parts готов — остатки берём из parts.api.searchStock, эта таблица не нужна)
  CREATE TABLE IF NOT EXISTS sto_acc_stock (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL,
    article TEXT, brand TEXT, name TEXT NOT NULL,
    qty REAL NOT NULL DEFAULT 0,
    cost REAL NOT NULL DEFAULT 0,               -- закупочная
    price REAL NOT NULL DEFAULT 0,              -- розница
    demo INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS ix_sto_acc_stock_t ON sto_acc_stock(tenant_id);
  CREATE TABLE IF NOT EXISTS sto_acc_coa (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL,
    code TEXT NOT NULL,                          -- 50, 51, 26.1 ...
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'A',              -- A | P | AP ('' для групп)
    section TEXT NOT NULL DEFAULT 'bal',         -- bal (баланс) | inc (доходы) | exp (расходы)
    parent TEXT,
    grp INTEGER NOT NULL DEFAULT 0,              -- 1 = группа (на неё не проводят)
    sort INTEGER NOT NULL DEFAULT 0,
    system INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    UNIQUE(tenant_id, code)
  );
  -- ЖУРНАЛ ПРОВОДОК (двойная запись). Не удаляется и не правится (см. триггеры) — только красное сторно (amount < 0, storno_of).
  CREATE TABLE IF NOT EXISTS sto_acc_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    doc_type TEXT, doc_id INTEGER, doc_label TEXT,   -- документ-основание: op | act | supply | manual | opening
    dt TEXT NOT NULL,                                -- Дт счёт
    kt TEXT NOT NULL,                                -- Кт счёт
    amount REAL NOT NULL,
    comment TEXT,
    cp_id INTEGER,                                   -- аналитика: контрагент
    an_account_id INTEGER,                           -- аналитика: денежный счёт (касса/р/с/карта) для 50/51/57
    kind TEXT NOT NULL DEFAULT 'auto',               -- auto | manual | opening | storno
    source TEXT NOT NULL DEFAULT 'auto',
    group_id INTEGER NOT NULL DEFAULT 0,             -- одна хозяйственная операция = группа проводок (Дт = Кт)
    storno_of INTEGER,
    demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS ix_sto_acc_ent_t ON sto_acc_entries(tenant_id, date);
  CREATE INDEX IF NOT EXISTS ix_sto_acc_ent_doc ON sto_acc_entries(tenant_id, doc_type, doc_id);
  CREATE INDEX IF NOT EXISTS ix_sto_acc_ent_dt ON sto_acc_entries(tenant_id, dt);
  CREATE INDEX IF NOT EXISTS ix_sto_acc_ent_kt ON sto_acc_entries(tenant_id, kt);
  CREATE TRIGGER IF NOT EXISTS sto_acc_ent_nodel BEFORE DELETE ON sto_acc_entries WHEN OLD.demo=0
    BEGIN SELECT RAISE(ABORT, 'Проводки не удаляются: используйте сторно'); END;
  CREATE TRIGGER IF NOT EXISTS sto_acc_ent_noupd BEFORE UPDATE OF date, dt, kt, amount, cp_id, an_account_id, tenant_id, storno_of ON sto_acc_entries WHEN OLD.demo=0
    BEGIN SELECT RAISE(ABORT, 'Проводки не правятся: используйте сторно'); END;
  `);
  // new columns in old tables (migration without data loss)
  const cols = t => db.prepare('PRAGMA table_info(' + t + ')').all().map(c => c.name);
  const addCol = (t, c, def) => { if (!cols(t).includes(c)) db.exec('ALTER TABLE ' + t + ' ADD COLUMN ' + c + ' ' + def); };
  addCol('sto_acc_ops', 'posted', 'INTEGER NOT NULL DEFAULT 0');
  addCol('sto_acc_acts', 'posted', 'INTEGER NOT NULL DEFAULT 0');
  addCol('sto_acc_supplies', 'posted', 'INTEGER NOT NULL DEFAULT 0');
  addCol('sto_acc_accounts', 'opening_posted', 'REAL NOT NULL DEFAULT 0');
  addCol('sto_acc_categories', 'gl', 'TEXT');
  addCol('sto_acc_categories', 'archived', 'INTEGER NOT NULL DEFAULT 0');   // articles (sto/cat)
  addCol('sto_acc_categories', 'sort', 'INTEGER NOT NULL DEFAULT 0');
  addCol('sto_acc_categories', 'note', 'TEXT');
  addCol('sto_acc_ops', 'receipt', 'TEXT');   // receipt photo (file name in acc/receipts/<tenant>/)
}
module.exports = { migrate };
