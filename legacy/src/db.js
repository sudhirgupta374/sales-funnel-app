const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'sales' CHECK (role IN ('sales','manager','admin')),
  region TEXT NOT NULL DEFAULT '',
  cluster TEXT NOT NULL DEFAULT '',
  territory TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  family TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  account_type TEXT NOT NULL DEFAULT '',
  coverage TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  ho_location TEXT NOT NULL DEFAULT '',
  ro_location TEXT NOT NULL DEFAULT '',
  focused_sector TEXT NOT NULL DEFAULT '',
  annual_turnover_cr REAL,
  contracts_name TEXT NOT NULL DEFAULT '',
  contracts_phone TEXT NOT NULL DEFAULT '',
  contracts_email TEXT NOT NULL DEFAULT '',
  purchase_name TEXT NOT NULL DEFAULT '',
  purchase_phone TEXT NOT NULL DEFAULT '',
  purchase_email TEXT NOT NULL DEFAULT '',
  design_name TEXT NOT NULL DEFAULT '',
  design_phone TEXT NOT NULL DEFAULT '',
  design_email TEXT NOT NULL DEFAULT '',
  remarks TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS channel_partners (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  partner_type TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  ho_location TEXT NOT NULL DEFAULT '',
  major_segment TEXT NOT NULL DEFAULT '',
  annual_turnover_l REAL,
  annual_potential_l REAL,
  ly_sales_l REAL,
  cy_plan_l REAL,
  ytd_sales_l REAL,
  contact1_name TEXT NOT NULL DEFAULT '',
  contact1_phone TEXT NOT NULL DEFAULT '',
  contact2_name TEXT NOT NULL DEFAULT '',
  contact2_phone TEXT NOT NULL DEFAULT '',
  remarks TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS deals (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  client_name TEXT NOT NULL DEFAULT '',
  project_name TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  project_type TEXT NOT NULL DEFAULT '',
  project_cost_cr REAL,
  project_category TEXT NOT NULL DEFAULT '',
  business_segment TEXT NOT NULL DEFAULT '',
  sub_segment TEXT NOT NULL DEFAULT '',
  consultant TEXT NOT NULL DEFAULT '',
  pmc TEXT NOT NULL DEFAULT '',
  project_status TEXT NOT NULL DEFAULT '',
  spec_status TEXT NOT NULL DEFAULT '',
  competitors TEXT NOT NULL DEFAULT '',
  sales_status TEXT NOT NULL DEFAULT 'IN-PROCESS',
  epc_contractor TEXT NOT NULL DEFAULT '',
  applicator TEXT NOT NULL DEFAULT '',
  distributor TEXT NOT NULL DEFAULT '',
  product_segment TEXT NOT NULL DEFAULT '',
  product_name TEXT NOT NULL DEFAULT '',
  area_of_application TEXT NOT NULL DEFAULT '',
  qty REAL,
  unit TEXT NOT NULL DEFAULT '',
  material_value_l REAL NOT NULL DEFAULT 0,
  expected_conv TEXT NOT NULL DEFAULT '',
  probability REAL,
  remarks TEXT NOT NULL DEFAULT '',
  contact_person TEXT NOT NULL DEFAULT '',
  contact_number TEXT NOT NULL DEFAULT '',
  outcome_month TEXT NOT NULL DEFAULT '',
  quotation_value_l REAL,
  our_position TEXT NOT NULL DEFAULT '',
  won_lost_against TEXT NOT NULL DEFAULT '',
  competitor_position TEXT NOT NULL DEFAULT '',
  reason1 TEXT NOT NULL DEFAULT '',
  reason2 TEXT NOT NULL DEFAULT '',
  reason3 TEXT NOT NULL DEFAULT '',
  outcome_remarks TEXT NOT NULL DEFAULT '',
  must_win INTEGER NOT NULL DEFAULT 0,
  support_required TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS deals_owner ON deals(owner_id);
CREATE INDEX IF NOT EXISTS deals_status ON deals(sales_status);

CREATE TABLE IF NOT EXISTS deal_activity (
  id INTEGER PRIMARY KEY,
  deal_id INTEGER NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id),
  at TEXT NOT NULL DEFAULT (datetime('now')),
  note TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS activity_deal ON deal_activity(deal_id);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  deal_id INTEGER NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  product_name TEXT NOT NULL DEFAULT '',
  material_qty REAL NOT NULL DEFAULT 0,
  material_unit TEXT NOT NULL DEFAULT '',
  price_per_unit REAL NOT NULL DEFAULT 0,
  billed_qty REAL NOT NULL DEFAULT 0,
  cy_proj_qty REAL NOT NULL DEFAULT 0,
  next3_proj_qty REAL NOT NULL DEFAULT 0,
  remarks TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS orders_deal ON orders(deal_id);
`;

function openDb(file = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'app.db')) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  seed(db);
  return db;
}

function seed(db) {
  const insSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  insSetting.run('fy_start_month', '4');
  insSetting.run('company_name', 'Sales Funnel');

  if (db.prepare('SELECT COUNT(*) n FROM products').get().n === 0) {
    const products = require('./products.json');
    const ins = db.prepare('INSERT OR IGNORE INTO products (name, family, category) VALUES (?, ?, ?)');
    tx(db, () => products.forEach((p) => ins.run(p.name, p.family, p.category)));
  }
}

function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function getSettings(db) {
  const out = {};
  for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
  return out;
}

module.exports = { openDb, tx, getSettings };
