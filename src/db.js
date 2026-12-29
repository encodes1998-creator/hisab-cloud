const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const { adToBs } = require('./bsDate');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const hashBuf = Buffer.from(hash, 'hex');
  if (derived.length !== hashBuf.length) return false;
  return crypto.timingSafeEqual(derived, hashBuf);
}

const COMPANY_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS tax_settings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    effective_from TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS fiscal_periods (
    org_id INTEGER NOT NULL,
    fiscal_year TEXT NOT NULL,
    is_open INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (org_id, fiscal_year)
  );

  CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id INTEGER NOT NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('asset', 'liability', 'equity', 'income', 'expense')),
    opening_paisa INTEGER NOT NULL DEFAULT 0,
    UNIQUE (org_id, code)
  );

  CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('customer', 'supplier', 'both')),
    name TEXT NOT NULL,
    pan TEXT DEFAULT '',
    vat_registered INTEGER NOT NULL DEFAULT 0,
    phone TEXT DEFAULT '',
    email TEXT DEFAULT '',
    address TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id INTEGER NOT NULL,
    sku TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('goods', 'service')),
    unit TEXT NOT NULL DEFAULT 'pcs',
    sale_rate_paisa INTEGER NOT NULL DEFAULT 0,
    purchase_rate_paisa INTEGER NOT NULL DEFAULT 0,
    taxable INTEGER NOT NULL DEFAULT 1,
    valuation_method TEXT NOT NULL DEFAULT 'FIFO' CHECK (valuation_method IN ('FIFO', 'AVG')),
    on_hand REAL NOT NULL DEFAULT 0,
    stock_value_paisa INTEGER NOT NULL DEFAULT 0,
    UNIQUE (org_id, sku)
  );

  CREATE TABLE IF NOT EXISTS stock_layers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL REFERENCES products(id),
    warehouse TEXT NOT NULL DEFAULT 'Main Warehouse',
    qty REAL NOT NULL CHECK (qty >= 0),
    unit_cost_paisa INTEGER NOT NULL CHECK (unit_cost_paisa >= 0),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS number_counters (
    org_id INTEGER NOT NULL,
    location_id INTEGER NOT NULL DEFAULT 1,
    doc_type TEXT NOT NULL,
    fiscal_year TEXT NOT NULL,
    last_num INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (org_id, location_id, doc_type, fiscal_year)
  );

  CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id INTEGER NOT NULL,
    location_id INTEGER NOT NULL DEFAULT 1,
    type TEXT NOT NULL CHECK (type IN (
      'invoice', 'credit_note', 'bill', 'debit_note', 'expense',
      'payment', 'receipt', 'journal', 'pos_sale', 'quotation'
    )),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'void')),
    fiscal_year TEXT NOT NULL,
    number TEXT,
    doc_date TEXT NOT NULL,
    due_date TEXT,
    bs_date TEXT NOT NULL,
    contact_id INTEGER REFERENCES contacts(id),
    reference_doc_id INTEGER REFERENCES documents(id),
    bill_discount_paisa INTEGER NOT NULL DEFAULT 0,
    taxable_paisa INTEGER NOT NULL DEFAULT 0,
    exempt_paisa INTEGER NOT NULL DEFAULT 0,
    vat_paisa INTEGER NOT NULL DEFAULT 0,
    tds_paisa INTEGER NOT NULL DEFAULT 0,
    total_paisa INTEGER NOT NULL DEFAULT 0,
    paid_paisa INTEGER NOT NULL DEFAULT 0,
    payment_mode TEXT DEFAULT 'Cash',
    tds_kind TEXT DEFAULT '',
    contract_ref TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_by INTEGER,
    approved_by INTEGER,
    approved_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (org_id, location_id, type, fiscal_year, number),
    CHECK (status = 'draft' OR number IS NOT NULL)
  );

  CREATE TABLE IF NOT EXISTS document_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id INTEGER NOT NULL,
    document_id INTEGER NOT NULL REFERENCES documents(id),
    product_id INTEGER REFERENCES products(id),
    account_id INTEGER REFERENCES accounts(id),
    description TEXT NOT NULL DEFAULT '',
    qty REAL NOT NULL DEFAULT 1,
    rate_paisa INTEGER NOT NULL DEFAULT 0,
    discount_paisa INTEGER NOT NULL DEFAULT 0,
    taxable INTEGER NOT NULL DEFAULT 1,
    line_net_paisa INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS ledger_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id INTEGER NOT NULL,
    document_id INTEGER NOT NULL REFERENCES documents(id),
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    cost_centre TEXT DEFAULT 'Head Office',
    debit_paisa INTEGER NOT NULL DEFAULT 0 CHECK (debit_paisa >= 0),
    credit_paisa INTEGER NOT NULL DEFAULT 0 CHECK (credit_paisa >= 0),
    narration TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK ((debit_paisa > 0) <> (credit_paisa > 0))
  );

  CREATE TABLE IF NOT EXISTS stock_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id INTEGER NOT NULL,
    document_id INTEGER NOT NULL REFERENCES documents(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    warehouse TEXT NOT NULL DEFAULT 'Main Warehouse',
    qty_delta REAL NOT NULL,
    cost_paisa INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS allocations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id INTEGER NOT NULL,
    payment_doc_id INTEGER NOT NULL REFERENCES documents(id),
    invoice_doc_id INTEGER NOT NULL REFERENCES documents(id),
    amount_paisa INTEGER NOT NULL CHECK (amount_paisa > 0),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS bank_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id INTEGER NOT NULL,
    bank_name TEXT NOT NULL DEFAULT 'Nabil Bank',
    tx_date TEXT NOT NULL,
    amount_paisa INTEGER NOT NULL,
    reference TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    matched_doc_id INTEGER REFERENCES documents(id),
    status TEXT NOT NULL DEFAULT 'unmatched' CHECK (status IN ('unmatched', 'matched'))
  );

  CREATE TABLE IF NOT EXISTS cbms_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id INTEGER NOT NULL,
    document_id INTEGER NOT NULL UNIQUE REFERENCES documents(id),
    state TEXT NOT NULL DEFAULT 'QUEUED' CHECK (state IN ('QUEUED', 'SYNCED', 'FIX_LOGIN', 'NEEDS_REVIEW', 'RETRY')),
    reply_code INTEGER,
    attempts INTEGER NOT NULL DEFAULT 0,
    is_realtime INTEGER NOT NULL DEFAULT 1,
    next_try TEXT NOT NULL DEFAULT (datetime('now')),
    last_message TEXT DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id INTEGER NOT NULL,
    user_id INTEGER,
    user_name TEXT DEFAULT '',
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id INTEGER,
    details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS idempotency_keys (
    org_id INTEGER NOT NULL,
    idem_key TEXT NOT NULL,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    response_status INTEGER NOT NULL,
    response_body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (org_id, idem_key)
  );

  CREATE TABLE IF NOT EXISTS crm_deals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id INTEGER NOT NULL,
    contact_id INTEGER REFERENCES contacts(id),
    title TEXT NOT NULL,
    stage TEXT NOT NULL DEFAULT 'Lead' CHECK (stage IN ('Lead', 'Proposal', 'Negotiation', 'Won', 'Lost')),
    value_paisa INTEGER NOT NULL DEFAULT 0,
    due_date TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS workflow_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    assignee TEXT NOT NULL DEFAULT 'Accountant',
    status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'In Progress', 'Done')),
    due_date TEXT DEFAULT ''
  );

  CREATE TRIGGER IF NOT EXISTS prevent_approved_doc_delete
  BEFORE DELETE ON documents
  WHEN OLD.status != 'draft'
  BEGIN
    SELECT RAISE(ABORT, 'Cannot delete an approved or void document');
  END;

  CREATE TRIGGER IF NOT EXISTS prevent_approved_doc_edit
  BEFORE UPDATE ON documents
  WHEN OLD.status != 'draft' AND (
    NEW.status NOT IN ('void') OR
    OLD.status = 'void' OR
    NEW.number != OLD.number OR
    NEW.doc_date != OLD.doc_date OR
    NEW.taxable_paisa != OLD.taxable_paisa OR
    NEW.vat_paisa != OLD.vat_paisa OR
    NEW.total_paisa != OLD.total_paisa OR
    IFNULL(NEW.contact_id, -1) != IFNULL(OLD.contact_id, -1)
  )
  BEGIN
    SELECT RAISE(ABORT, 'Approved documents are immutable; use credit note or void');
  END;

  CREATE TRIGGER IF NOT EXISTS prevent_ledger_update
  BEFORE UPDATE ON ledger_entries
  BEGIN
    SELECT RAISE(ABORT, 'Ledger entries are immutable');
  END;

  CREATE TRIGGER IF NOT EXISTS prevent_ledger_delete
  BEFORE DELETE ON ledger_entries
  BEGIN
    SELECT RAISE(ABORT, 'Ledger entries cannot be deleted');
  END;

  CREATE TRIGGER IF NOT EXISTS prevent_audit_update
  BEFORE UPDATE ON audit_logs
  BEGIN
    SELECT RAISE(ABORT, 'Audit logs are append-only');
  END;

  CREATE TRIGGER IF NOT EXISTS prevent_audit_delete
  BEFORE DELETE ON audit_logs
  BEGIN
    SELECT RAISE(ABORT, 'Audit logs cannot be deleted');
  END;
`;

function seedTaxSettings(db) {
  const count = db.prepare('SELECT COUNT(*) AS c FROM tax_settings').get().c;
  if (count > 0) return;
  const insertSetting = db.prepare(
    'INSERT INTO tax_settings (effective_from, key, value, description) VALUES (?, ?, ?, ?)'
  );
  insertSetting.run('2020-07-16', 'vat_rate', '0.13', 'Standard Nepal VAT rate (13%)');
  insertSetting.run('2020-07-16', 'tds_service_vat', '0.015', 'TDS on service fee (VAT registered supplier)');
  insertSetting.run('2020-07-16', 'tds_service_pan', '0.15', 'TDS on service fee (PAN-only supplier)');
  insertSetting.run('2020-07-16', 'tds_rent_entity', '0.10', 'TDS on rent paid to an entity');
  insertSetting.run('2020-07-16', 'tds_contract', '0.015', 'TDS on contracts above Rs 50,000 in 10 days');
  insertSetting.run('2020-07-16', 'tds_contract_floor', '50000', '10-day contract TDS floor (NPR)');
  insertSetting.run('2020-07-16', 'tds_dividend', '0.05', 'TDS on dividend');
  insertSetting.run('2026-07-17', 'cbms_limit_retail', '200000000', 'CBMS turnover threshold (Rs 20 crore)');
}

function provisionCompanyDefaults(companyDb, orgId) {
  seedTaxSettings(companyDb);
  companyDb.prepare('INSERT OR IGNORE INTO fiscal_periods (org_id, fiscal_year, is_open) VALUES (?, ?, 1)').run(orgId, '2083.084');
  const existingAcc = companyDb.prepare('SELECT COUNT(*) AS c FROM accounts WHERE org_id = ?').get(orgId).c;
  if (existingAcc > 0) return;
  const defaultAccs = [
    ['1001', 'Cash in Hand', 'asset', 0],
    ['1010', 'Bank Account', 'asset', 0],
    ['1100', 'Accounts Receivable', 'asset', 0],
    ['1200', 'Inventory Asset', 'asset', 0],
    ['1300', 'VAT Receivable (Input)', 'asset', 0],
    ['1400', 'Customer Advance', 'liability', 0],
    ['2000', 'Accounts Payable', 'liability', 0],
    ['2100', 'VAT Payable (Output)', 'liability', 0],
    ['2200', 'TDS Payable', 'liability', 0],
    ['3000', 'Owner Capital', 'equity', 0],
    ['4000', 'Sales Revenue', 'income', 0],
    ['5000', 'Cost of Goods Sold', 'expense', 0],
    ['5100', 'Operating Expense', 'expense', 0],
  ];
  const insA = companyDb.prepare('INSERT INTO accounts (org_id, code, name, type, opening_paisa) VALUES (?, ?, ?, ?, ?)');
  for (const [c, n, t, o] of defaultAccs) insA.run(orgId, c, n, t, o);
}

function initDatabase(masterDbPath = path.join(__dirname, '..', 'hisabcloud.db')) {
  const dir = path.dirname(masterDbPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tenantDir = path.join(dir, `${path.basename(masterDbPath, '.db')}_companies`);
  if (!fs.existsSync(tenantDir)) fs.mkdirSync(tenantDir, { recursive: true });

  const masterDb = new DatabaseSync(masterDbPath);
  masterDb.exec('PRAGMA foreign_keys = ON;');
  masterDb.exec('PRAGMA journal_mode = WAL;');

  masterDb.exec(`
    CREATE TABLE IF NOT EXISTS organizations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      pan TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      business_type TEXT NOT NULL DEFAULT 'Trading & Retail',
      plan TEXT NOT NULL DEFAULT 'Standard',
      ebilling_enabled INTEGER NOT NULL DEFAULT 1,
      cbms_username TEXT DEFAULT 'ird_demo_user',
      db_file TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      two_step_enabled INTEGER NOT NULL DEFAULT 0,
      is_super_admin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS org_memberships (
      org_id INTEGER NOT NULL REFERENCES organizations(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      role TEXT NOT NULL CHECK (role IN ('owner', 'accountant', 'staff', 'auditor')),
      PRIMARY KEY (org_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      active_org_id INTEGER NOT NULL REFERENCES organizations(id),
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tax_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      effective_from TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT ''
    );
  `);

  seedTaxSettings(masterDb);

  try { masterDb.exec('ALTER TABLE users ADD COLUMN is_super_admin INTEGER NOT NULL DEFAULT 0;'); } catch {}
  try { masterDb.exec("ALTER TABLE organizations ADD COLUMN db_file TEXT DEFAULT '';"); } catch {}

  const companyDbs = new Map();

  function getCompanyDb(orgId) {
    const id = Number(orgId);
    if (companyDbs.has(id)) return companyDbs.get(id);
    const dbFile = path.join(tenantDir, `company_${id}.db`);
    const cdb = new DatabaseSync(dbFile);
    cdb.exec('PRAGMA foreign_keys = ON;');
    cdb.exec('PRAGMA journal_mode = WAL;');
    cdb.exec(COMPANY_SCHEMA_SQL);
    // Sync tax settings from masterDb if company has none yet
    const cCount = cdb.prepare('SELECT COUNT(*) AS c FROM tax_settings').get().c;
    if (cCount === 0) {
      const mRates = masterDb.prepare('SELECT effective_from, key, value, description FROM tax_settings ORDER BY id ASC').all();
      const ins = cdb.prepare('INSERT INTO tax_settings (effective_from, key, value, description) VALUES (?, ?, ?, ?)');
      for (const r of mRates) ins.run(r.effective_from, r.key, r.value, r.description);
    }
    masterDb.prepare('UPDATE organizations SET db_file = ? WHERE id = ?').run(`company_${id}.db`, id);
    companyDbs.set(id, cdb);
    return cdb;
  }

  function closeAll() {
    for (const cdb of companyDbs.values()) {
      try { cdb.close(); } catch {}
    }
    companyDbs.clear();
    try { masterDb.close(); } catch {}
  }

  seedMasterAndCompanies(masterDb, getCompanyDb);
  ensureSuperAdmin(masterDb);

  return { masterDb, getCompanyDb, tenantDir, closeAll, provisionCompanyDefaults };
}

function ensureSuperAdmin(db) {
  db.prepare("DELETE FROM users WHERE email = 'superadmin@endcodes.com.np'").run();
  const existing = db.prepare("SELECT id FROM users WHERE email = 'endcodes@hisabcloud.com'").get();
  if (!existing) {
    db.prepare(
      'INSERT INTO users (email, name, password_hash, is_super_admin) VALUES (?, ?, ?, 1)'
    ).run('endcodes@hisabcloud.com', 'End Codes Super Admin', hashPassword('9866822901'));
  } else {
    db.prepare(
      "UPDATE users SET password_hash = ?, is_super_admin = 1 WHERE email = 'endcodes@hisabcloud.com'"
    ).run(hashPassword('9866822901'));
  }
}

function seedMasterAndCompanies(masterDb, getCompanyDb) {
  const count = masterDb.prepare('SELECT COUNT(*) AS c FROM organizations').get().c;
  if (count > 0) {
    // Ensure all existing orgs have their dedicated company DB initialized
    const orgs = masterDb.prepare('SELECT id FROM organizations').all();
    for (const o of orgs) getCompanyDb(o.id);
    return;
  }

  const insertUser = masterDb.prepare(
    'INSERT INTO users (email, name, password_hash, two_step_enabled) VALUES (?, ?, ?, ?)'
  );
  const ownerPass = hashPassword('hisab123');
  const u1 = Number(insertUser.run('owner@himalayantraders.com.np', 'Aarav Shrestha (Owner)', ownerPass, 1).lastInsertRowid);
  const u2 = Number(insertUser.run('accountant@himalayantraders.com.np', 'Sita Adhikari (Accountant)', ownerPass, 0).lastInsertRowid);
  const u3 = Number(insertUser.run('pos@himalayantraders.com.np', 'Ramesh Tamang (Shop Staff)', ownerPass, 0).lastInsertRowid);

  const insertOrg = masterDb.prepare(
    'INSERT INTO organizations (name, pan, address, business_type, plan, ebilling_enabled, db_file) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const org1 = Number(insertOrg.run(
    'Himalayan Traders Pvt. Ltd.', '601234567', 'New Road, Kathmandu', 'Trading & Retail', 'Professional', 1, 'company_1.db'
  ).lastInsertRowid);
  const org2 = Number(insertOrg.run(
    'Everest Cafe & Bistro', '609876543', 'Lakeside, Pokhara', 'Restaurant & Cafe', 'Professional', 1, 'company_2.db'
  ).lastInsertRowid);

  const insertMember = masterDb.prepare('INSERT INTO org_memberships (org_id, user_id, role) VALUES (?, ?, ?)');
  insertMember.run(org1, u1, 'owner');
  insertMember.run(org1, u2, 'accountant');
  insertMember.run(org1, u3, 'staff');
  insertMember.run(org2, u1, 'owner');
  insertMember.run(org2, u2, 'accountant');

  // Seed Company 1 in its own company_1.db
  const db1 = getCompanyDb(org1);
  seedCompany1Data(db1, org1, u1, u2);

  // Seed Company 2 in its own company_2.db
  const db2 = getCompanyDb(org2);
  seedCompany2Data(db2, org2);
}

function seedCompany1Data(db, org1, u1, u2) {
  db.prepare('INSERT INTO fiscal_periods (org_id, fiscal_year, is_open) VALUES (?, ?, 1)').run(org1, '2083.084');
  const baseAccounts = [
    ['1001', 'Cash in Hand', 'asset', 25000000],
    ['1010', 'Nabil Bank Current', 'asset', 185000000],
    ['1100', 'Accounts Receivable', 'asset', 0],
    ['1200', 'Inventory Asset', 'asset', 0],
    ['1300', 'VAT Receivable (Input)', 'asset', 0],
    ['1400', 'Customer Advance', 'liability', 0],
    ['2000', 'Accounts Payable', 'liability', 0],
    ['2100', 'VAT Payable (Output)', 'liability', 0],
    ['2200', 'TDS Payable', 'liability', 0],
    ['3000', 'Share Capital', 'equity', -210000000],
    ['4000', 'Sales Revenue', 'income', 0],
    ['5000', 'Cost of Goods Sold', 'expense', 0],
    ['5100', 'Office & Rent Expense', 'expense', 0],
    ['5200', 'Professional & Service Fees', 'expense', 0],
  ];
  const insertAcc = db.prepare('INSERT INTO accounts (org_id, code, name, type, opening_paisa) VALUES (?, ?, ?, ?, ?)');
  const accMap = {};
  for (const [code, name, type, open] of baseAccounts) {
    accMap[code] = insertAcc.run(org1, code, name, type, open).lastInsertRowid;
  }

  const insertContact = db.prepare(
    'INSERT INTO contacts (org_id, kind, name, pan, vat_registered, phone, email, address) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const c1 = insertContact.run(org1, 'customer', 'Kathmandu Electronics', '602345678', 1, '9841234567', 'billing@ktmelec.com.np', 'Putalisadak, Kathmandu').lastInsertRowid;
  const c2 = insertContact.run(org1, 'customer', 'Pokhara Mart', '603456789', 1, '9856011223', 'accounts@pokharamart.com.np', 'Chipledhunga, Pokhara').lastInsertRowid;
  insertContact.run(org1, 'supplier', 'Sagarmatha IT Services', '604567890', 1, '9801122334', 'info@sagarmathait.com.np', 'Kupondole, Lalitpur');
  insertContact.run(org1, 'supplier', 'Lalitpur Logistics', '301122334', 0, '9849001122', 'dispatch@lalitpurlog.com.np', 'Satdobato, Lalitpur');

  const insertProd = db.prepare(
    'INSERT INTO products (org_id, sku, name, kind, unit, sale_rate_paisa, purchase_rate_paisa, taxable, valuation_method, on_hand, stock_value_paisa) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const p1 = insertProd.run(org1, 'SKU-101', 'Thermal POS Printer 80mm', 'goods', 'pcs', 1450000, 1000000, 1, 'FIFO', 20, 22000000).lastInsertRowid;
  const p2 = insertProd.run(org1, 'SKU-102', 'Barcode Scanner Wireless', 'goods', 'pcs', 650000, 450000, 1, 'AVG', 15, 6750000).lastInsertRowid;
  const p3 = insertProd.run(org1, 'SKU-201', 'Organic Ilam Green Tea (500g)', 'goods', 'pkt', 85000, 60000, 0, 'FIFO', 40, 2400000).lastInsertRowid;
  insertProd.run(org1, 'SRV-001', 'Annual Accounting Setup', 'service', 'hrs', 250000, 0, 1, 'FIFO', 0, 0);

  const insertLayer = db.prepare('INSERT INTO stock_layers (org_id, product_id, warehouse, qty, unit_cost_paisa) VALUES (?, ?, ?, ?, ?)');
  insertLayer.run(org1, p1, 'Main Warehouse', 10, 1000000);
  insertLayer.run(org1, p1, 'Main Warehouse', 10, 1200000);
  insertLayer.run(org1, p3, 'Main Warehouse', 40, 60000);

  const bs1 = adToBs('2026-12-20');
  const bs2 = adToBs('2026-12-26');
  const bs3 = adToBs('2026-12-28');

  const insDoc = db.prepare(`
    INSERT INTO documents (
      org_id, location_id, type, status, fiscal_year, number, doc_date, due_date, bs_date,
      contact_id, taxable_paisa, exempt_paisa, vat_paisa, total_paisa, paid_paisa, created_by, approved_by, approved_at
    ) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const d1 = insDoc.run(
    org1, 'invoice', 'approved', bs1.fiscalYear, 'INV-0001', '2026-12-20', '2026-12-27', bs1.formatted,
    c1, 2900000, 0, 377000, 3277000, 0, u2, u1, '2026-12-20 11:00:00'
  ).lastInsertRowid;
  const d2 = insDoc.run(
    org1, 'invoice', 'approved', bs2.fiscalYear, 'INV-0002', '2026-12-26', '2027-01-05', bs2.formatted,
    c2, 1300000, 85000, 169000, 1554000, 0, u2, u1, '2026-12-26 14:30:00'
  ).lastInsertRowid;
  const d3 = insDoc.run(
    org1, 'invoice', 'draft', bs3.fiscalYear, null, '2026-12-28', '2027-01-10', bs3.formatted,
    c1, 1450000, 0, 188500, 1638500, 0, u2, null, null
  ).lastInsertRowid;

  db.prepare('INSERT INTO number_counters (org_id, location_id, doc_type, fiscal_year, last_num) VALUES (?, 1, ?, ?, ?)').run(org1, 'invoice', bs1.fiscalYear, 2);

  const insLine = db.prepare(
    'INSERT INTO document_lines (org_id, document_id, product_id, description, qty, rate_paisa, discount_paisa, taxable, line_net_paisa) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)'
  );
  insLine.run(org1, d1, p1, 'Thermal POS Printer 80mm', 2, 1450000, 1, 2900000);
  insLine.run(org1, d2, p2, 'Barcode Scanner Wireless', 2, 650000, 1, 1300000);
  insLine.run(org1, d2, p3, 'Organic Ilam Green Tea (500g)', 1, 85000, 0, 85000);
  insLine.run(org1, d3, p1, 'Thermal POS Printer 80mm', 1, 1450000, 1, 1450000);

  const insLed = db.prepare('INSERT INTO ledger_entries (org_id, document_id, account_id, debit_paisa, credit_paisa, narration) VALUES (?, ?, ?, ?, ?, ?)');
  insLed.run(org1, d1, accMap['1100'], 3277000, 0, 'INV-0001 Receivable');
  insLed.run(org1, d1, accMap['4000'], 0, 2900000, 'INV-0001 Sales');
  insLed.run(org1, d1, accMap['2100'], 0, 377000, 'INV-0001 VAT 13%');

  insLed.run(org1, d2, accMap['1100'], 1554000, 0, 'INV-0002 Receivable');
  insLed.run(org1, d2, accMap['4000'], 0, 1385000, 'INV-0002 Sales');
  insLed.run(org1, d2, accMap['2100'], 0, 169000, 'INV-0002 VAT 13%');

  const insCbms = db.prepare('INSERT INTO cbms_jobs (org_id, document_id, state, reply_code, attempts, is_realtime, last_message) VALUES (?, ?, ?, ?, ?, ?, ?)');
  insCbms.run(org1, d1, 'SYNCED', 200, 1, 1, 'Accepted by IRD CBMS (200 OK)');
  insCbms.run(org1, d2, 'NEEDS_REVIEW', 102, 1, 1, 'CBMS Error 102: Buyer PAN verification mismatch — review buyer PAN');

  const insBank = db.prepare('INSERT INTO bank_lines (org_id, bank_name, tx_date, amount_paisa, reference, description) VALUES (?, ?, ?, ?, ?, ?)');
  insBank.run(org1, 'Nabil Bank', '2026-12-21', 3277000, 'IPS INV-0001', 'ConnectIPS Kathmandu Electronics');
  insBank.run(org1, 'Nabil Bank', '2026-12-27', 1554000, 'FONEPAY', 'QR Settlement Pokhara Mart');
  insBank.run(org1, 'Nabil Bank', '2026-12-28', 500000, 'CASH DEP', 'Counter cash deposit');

  db.prepare('INSERT INTO crm_deals (org_id, contact_id, title, stage, value_paisa, due_date) VALUES (?, ?, ?, ?, ?, ?)').run(
    org1, c1, 'Annual POS Hardware Rollout (15 Branches)', 'Proposal', 45000000, '2027-01-15'
  );
  db.prepare('INSERT INTO workflow_tasks (org_id, title, assignee, status, due_date) VALUES (?, ?, ?, ?, ?)').run(
    org1, 'Fix CBMS PAN mismatch on INV-0002 before Poush 25 VAT filing', 'Sita Adhikari (Accountant)', 'Open', '2027-01-02'
  );
  db.prepare('INSERT INTO audit_logs (org_id, user_id, user_name, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    org1, u1, 'Aarav Shrestha (Owner)', 'SYSTEM_SEED', 'organization', org1, 'Initialized isolated company database company_1.db'
  );
}

function seedCompany2Data(db, org2) {
  provisionCompanyDefaults(db, org2);
  db.prepare("UPDATE accounts SET opening_paisa = 25000000 WHERE org_id = ? AND code = '1001'").run(org2);
  db.prepare("UPDATE accounts SET opening_paisa = 185000000 WHERE org_id = ? AND code = '1010'").run(org2);
  db.prepare("UPDATE accounts SET opening_paisa = -210000000 WHERE org_id = ? AND code = '3000'").run(org2);
  db.prepare('INSERT INTO contacts (org_id, kind, name, address) VALUES (?, ?, ?, ?)').run(org2, 'customer', 'Walk-in Guest', 'Lakeside, Pokhara');
  const insertProd = db.prepare(
    'INSERT INTO products (org_id, sku, name, kind, unit, sale_rate_paisa, purchase_rate_paisa, taxable, valuation_method, on_hand, stock_value_paisa) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  insertProd.run(org2, 'CAFE-01', 'Himalayan Arabica Latte', 'goods', 'cup', 35000, 12000, 1, 'AVG', 100, 1200000);
  insertProd.run(org2, 'CAFE-02', 'Chicken Momo Platter', 'goods', 'plate', 28000, 11000, 1, 'AVG', 50, 550000);
}

module.exports = {
  initDatabase,
  provisionCompanyDefaults,
  hashPassword,
  verifyPassword,
};
