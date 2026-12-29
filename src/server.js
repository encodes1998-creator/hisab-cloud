const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');

const { initDatabase, provisionCompanyDefaults, verifyPassword, hashPassword } = require('./db');
const { toPaisa, fromPaisa } = require('./money');
const { adToBs, bsToAd } = require('./bsDate');
const {
  invoiceTotals,
  calculateTds,
  checkBalanced,
  allocatePayment,
  ageingBucket,
  reconcileBank,
} = require('./algorithms');
const {
  requireOrgAccess,
  getTaxSettingsForDate,
  previewLedgerForDocument,
  approveDocument,
  voidDocument,
  getVatSummary,
  scanBillWithAi,
  processCbmsJob,
} = require('./services');

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

function createApp(dbPath) {
  const { masterDb, getCompanyDb, closeAll } = initDatabase(dbPath);
  const publicDir = path.join(__dirname, '..', 'public');

  function getAuthUser(req) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    if (!token) return null;
    const sess = masterDb
      .prepare(
        `SELECT s.*, u.email, u.name, u.is_super_admin
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token = ? AND s.expires_at > datetime('now')`
      )
      .get(token);
    if (sess) {
      // Slide 30-minute inactivity expiration forward on activity
      masterDb.prepare("UPDATE sessions SET expires_at = datetime('now', '+30 minutes') WHERE token = ?").run(token);
    }
    return sess || null;
  }

  function requireAuth(req) {
    const sess = getAuthUser(req);
    if (!sess) {
      throw Object.assign(new Error('Authentication required'), { status: 401 });
    }
    return sess;
  }

  function requireSuperAdmin(req) {
    const sess = requireAuth(req);
    if (!sess.is_super_admin) {
      throw Object.assign(new Error('Forbidden: Super Admin access required'), { status: 403 });
    }
    return sess;
  }

  async function handleRequest(req, res) {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = req.method.toUpperCase();

    // Serve static files
    if (!pathname.startsWith('/v1/') && !pathname.startsWith('/api/')) {
      let relPath = pathname === '/'
        ? '/index.html'
        : (pathname === '/superadmin' || pathname === '/superadmin/'
            ? '/superadmin.html'
            : (pathname === '/hisabcloud.com' || pathname === '/hisabcloud.com/'
                ? '/hisabcloud.html'
                : pathname));
      const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
      const filePath = path.join(publicDir, safePath);
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
        return;
      }
      // Fallback to index.html for SPA
      const idx = path.join(publicDir, 'index.html');
      if (fs.existsSync(idx)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        fs.createReadStream(idx).pipe(res);
        return;
      }
    }

    try {
      // --- Super Admin Endpoints (/v1/superadmin/*) ---
      if (method === 'POST' && pathname === '/v1/superadmin/login') {
        const body = await readJsonBody(req);
        const user = masterDb.prepare('SELECT * FROM users WHERE email = ?').get(body.email || '');
        if (!user || !verifyPassword(body.password || '', user.password_hash)) {
          return sendJson(res, 401, { error: 'Invalid Super Admin email or password' });
        }
        if (!user.is_super_admin) {
          return sendJson(res, 403, { error: 'Access denied: this account is not a Super Admin' });
        }
        const firstOrg = masterDb.prepare('SELECT id FROM organizations ORDER BY id ASC LIMIT 1').get();
        const token = crypto.randomBytes(24).toString('hex');
        masterDb.prepare(
          `INSERT INTO sessions (token, user_id, active_org_id, expires_at)
           VALUES (?, ?, ?, datetime('now', '+30 minutes'))`
        ).run(token, user.id, firstOrg ? firstOrg.id : 1);
        return sendJson(res, 200, {
          token,
          user: { id: user.id, email: user.email, name: user.name, isSuperAdmin: true },
        });
      }

      if (method === 'GET' && pathname === '/v1/superadmin/tax-settings') {
        requireSuperAdmin(req);
        const orgParam = url.searchParams.get('orgId');
        if (orgParam && orgParam !== 'all') {
          const cdb = getCompanyDb(Number(orgParam));
          const settings = cdb.prepare('SELECT * FROM tax_settings ORDER BY effective_from DESC, id DESC').all();
          return sendJson(res, 200, { scope: `company_${orgParam}`, settings });
        }
        const settings = masterDb.prepare('SELECT * FROM tax_settings ORDER BY effective_from DESC, id DESC').all();
        return sendJson(res, 200, { scope: 'all', settings });
      }

      if (method === 'POST' && pathname === '/v1/superadmin/tax-settings') {
        requireSuperAdmin(req);
        const body = await readJsonBody(req);
        if (!body.key || body.value === undefined || !body.effectiveFrom) {
          return sendJson(res, 400, { error: 'Tax key, value, and effectiveFrom date are required' });
        }
        const key = String(body.key).trim();
        const value = String(body.value).trim();
        const effectiveFrom = String(body.effectiveFrom).trim();
        const desc = String(body.description || `Updated ${key} to ${value} by Super Admin`).trim();
        const targetOrg = body.targetOrgId || 'all';

        if (targetOrg === 'all') {
          masterDb.prepare('INSERT INTO tax_settings (effective_from, key, value, description) VALUES (?, ?, ?, ?)')
            .run(effectiveFrom, key, value, desc);
          const orgs = masterDb.prepare('SELECT id FROM organizations').all();
          for (const o of orgs) {
            const cdb = getCompanyDb(o.id);
            cdb.prepare('INSERT INTO tax_settings (effective_from, key, value, description) VALUES (?, ?, ?, ?)')
              .run(effectiveFrom, key, value, desc);
          }
          return sendJson(res, 201, { ok: true, appliedTo: `all (${orgs.length} companies)` });
        } else {
          const cdb = getCompanyDb(Number(targetOrg));
          cdb.prepare('INSERT INTO tax_settings (effective_from, key, value, description) VALUES (?, ?, ?, ?)')
            .run(effectiveFrom, key, value, desc);
          return sendJson(res, 201, { ok: true, appliedTo: `company_${targetOrg}` });
        }
      }

      if (method === 'GET' && pathname === '/v1/superadmin/overview') {
        requireSuperAdmin(req);
        const organizations = masterDb.prepare('SELECT * FROM organizations ORDER BY id DESC').all();
        const users = masterDb
          .prepare('SELECT id, email, name, is_super_admin, created_at FROM users ORDER BY id DESC')
          .all();
        const memberships = masterDb
          .prepare(
            `SELECT m.org_id, m.user_id, m.role, o.name AS org_name, u.name AS user_name, u.email AS user_email
             FROM org_memberships m
             JOIN organizations o ON o.id = m.org_id
             JOIN users u ON u.id = m.user_id
             ORDER BY m.org_id DESC, m.user_id ASC`
          )
          .all();
        return sendJson(res, 200, { organizations, users, memberships });
      }

      if (method === 'POST' && pathname === '/v1/superadmin/organizations') {
        requireSuperAdmin(req);
        const body = await readJsonBody(req);
        if (!body.name || !body.pan) {
          return sendJson(res, 400, { error: 'Company name and 9-digit PAN are required' });
        }
        if (!/^\d{9}$/.test(String(body.pan))) {
          return sendJson(res, 400, { error: `A PAN has 9 digits. This one has ${String(body.pan).length}.` });
        }
        const orgId = Number(
          masterDb
            .prepare(
              'INSERT INTO organizations (name, pan, address, business_type, plan, ebilling_enabled) VALUES (?, ?, ?, ?, ?, ?)'
            )
            .run(
              body.name,
              String(body.pan),
              body.address || 'Kathmandu',
              body.businessType || 'Trading & Retail',
              body.plan || 'Standard',
              body.ebillingEnabled !== false ? 1 : 0
            ).lastInsertRowid
        );
        // Create dedicated isolated SQLite database for this company
        const companyDb = getCompanyDb(orgId);
        provisionCompanyDefaults(companyDb, orgId);

        let createdUser = null;
        if (body.ownerEmail && body.ownerPassword) {
          const exists = masterDb.prepare('SELECT id FROM users WHERE email = ?').get(body.ownerEmail);
          let uId;
          if (exists) {
            uId = exists.id;
          } else {
            uId = Number(
              masterDb
                .prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)')
                .run(body.ownerEmail, body.ownerName || body.ownerEmail, hashPassword(body.ownerPassword))
                .lastInsertRowid
            );
          }
          masterDb.prepare('INSERT OR REPLACE INTO org_memberships (org_id, user_id, role) VALUES (?, ?, ?)')
            .run(orgId, uId, 'owner');
          createdUser = { id: uId, email: body.ownerEmail };
        }
        const org = masterDb.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId);
        return sendJson(res, 201, { organization: org, assignedOwner: createdUser });
      }

      if (method === 'POST' && pathname === '/v1/superadmin/users') {
        requireSuperAdmin(req);
        const body = await readJsonBody(req);
        if (!body.email || !body.password || !body.name || !body.orgId) {
          return sendJson(res, 400, { error: 'Name, email, password, and target company are required' });
        }
        const exists = masterDb.prepare('SELECT id FROM users WHERE email = ?').get(body.email);
        if (exists) return sendJson(res, 409, { error: 'A user with this email already exists' });
        const org = masterDb.prepare('SELECT id FROM organizations WHERE id = ?').get(Number(body.orgId));
        if (!org) return sendJson(res, 404, { error: 'Target company not found' });

        const uId = Number(
          masterDb
            .prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)')
            .run(body.email, body.name, hashPassword(body.password)).lastInsertRowid
        );
        const role = ['owner', 'accountant', 'staff', 'auditor'].includes(body.role) ? body.role : 'owner';
        masterDb.prepare('INSERT INTO org_memberships (org_id, user_id, role) VALUES (?, ?, ?)').run(org.id, uId, role);
        return sendJson(res, 201, {
          user: { id: uId, email: body.email, name: body.name },
          assignedOrgId: org.id,
          role,
        });
      }

      if (method === 'PUT' && pathname === '/v1/superadmin/users') {
        requireSuperAdmin(req);
        const body = await readJsonBody(req);
        if (!body.userId) {
          return sendJson(res, 400, { error: 'userId is required' });
        }
        const user = masterDb.prepare('SELECT * FROM users WHERE id = ?').get(Number(body.userId));
        if (!user) return sendJson(res, 404, { error: 'User not found' });

        if (body.name) {
          masterDb.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(body.name).trim(), user.id);
        }
        if (body.email && body.email !== user.email) {
          const dup = masterDb.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(String(body.email).trim(), user.id);
          if (dup) return sendJson(res, 409, { error: 'Email already in use by another user' });
          masterDb.prepare('UPDATE users SET email = ? WHERE id = ?').run(String(body.email).trim(), user.id);
        }
        if (body.newPassword && String(body.newPassword).trim().length > 0) {
          masterDb.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(String(body.newPassword)), user.id);
          // Invalidate active sessions for this user when password is reset
          masterDb.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
        }
        if (body.orgId && body.role && ['owner', 'accountant', 'staff', 'auditor'].includes(body.role)) {
          masterDb.prepare('UPDATE org_memberships SET role = ? WHERE org_id = ? AND user_id = ?')
            .run(body.role, Number(body.orgId), user.id);
        }
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'POST' && pathname === '/v1/superadmin/assign') {
        requireSuperAdmin(req);
        const body = await readJsonBody(req);
        if (!body.orgId || !body.userId) {
          return sendJson(res, 400, { error: 'orgId and userId are required' });
        }
        const role = ['owner', 'accountant', 'staff', 'auditor'].includes(body.role) ? body.role : 'owner';
        masterDb.prepare('INSERT OR REPLACE INTO org_memberships (org_id, user_id, role) VALUES (?, ?, ?)')
          .run(Number(body.orgId), Number(body.userId), role);
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'DELETE' && pathname === '/v1/superadmin/assign') {
        requireSuperAdmin(req);
        const body = await readJsonBody(req);
        masterDb.prepare('DELETE FROM org_memberships WHERE org_id = ? AND user_id = ?')
          .run(Number(body.orgId), Number(body.userId));
        return sendJson(res, 200, { ok: true });
      }

      // --- Auth & Demo Sign-in ---
      if (method === 'POST' && pathname === '/v1/auth/login') {
        const body = await readJsonBody(req);
        const user = masterDb.prepare('SELECT * FROM users WHERE email = ?').get(body.email || '');
        if (!user || !verifyPassword(body.password || '', user.password_hash)) {
          return sendJson(res, 401, { error: 'Invalid email or password' });
        }
        const firstOrg = masterDb
          .prepare('SELECT org_id FROM org_memberships WHERE user_id = ? ORDER BY org_id ASC LIMIT 1')
          .get(user.id);
        if (!firstOrg && !user.is_super_admin) {
          return sendJson(res, 403, { error: 'No HisabCloud company system is assigned to this user. Contact your Super Admin.' });
        }
        const token = crypto.randomBytes(24).toString('hex');
        masterDb.prepare(
          `INSERT INTO sessions (token, user_id, active_org_id, expires_at)
           VALUES (?, ?, ?, datetime('now', '+30 minutes'))`
        ).run(token, user.id, firstOrg ? firstOrg.org_id : 1);
        return sendJson(res, 200, {
          token,
          user: { id: user.id, email: user.email, name: user.name },
          activeOrgId: firstOrg ? firstOrg.org_id : 1,
        });
      }

      if (method === 'POST' && pathname === '/v1/auth/logout') {
        const authHeader = req.headers.authorization || '';
        const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
        if (token) {
          masterDb.prepare('DELETE FROM sessions WHERE token = ?').run(token);
        }
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'POST' && pathname === '/v1/auth/demo') {
        const body = await readJsonBody(req);
        const email = body.email || 'owner@himalayantraders.com.np';
        const user = masterDb.prepare('SELECT * FROM users WHERE email = ?').get(email);
        if (!user) return sendJson(res, 404, { error: 'Demo user not found' });
        const firstOrg = masterDb
          .prepare('SELECT org_id FROM org_memberships WHERE user_id = ? ORDER BY org_id ASC LIMIT 1')
          .get(user.id);
        const token = crypto.randomBytes(24).toString('hex');
        masterDb.prepare(
          `INSERT INTO sessions (token, user_id, active_org_id, expires_at)
           VALUES (?, ?, ?, datetime('now', '+30 minutes'))`
        ).run(token, user.id, firstOrg ? firstOrg.org_id : 1);
        return sendJson(res, 200, {
          token,
          user: { id: user.id, email: user.email, name: user.name },
          activeOrgId: firstOrg ? firstOrg.org_id : 1,
        });
      }

      if (method === 'POST' && pathname === '/v1/auth/register') {
        return sendJson(res, 403, { error: 'Self-registration is disabled. Contact Super Admin at /superadmin.' });
      }

      // Calendar conversion utility
      if (method === 'GET' && pathname === '/v1/calendar/convert') {
        const ad = url.searchParams.get('ad');
        const bs = url.searchParams.get('bs');
        if (ad) return sendJson(res, 200, { ad, bs: adToBs(ad) });
        if (bs) {
          const outAd = bsToAd(bs);
          return sendJson(res, 200, { ad: outAd, bs: adToBs(outAd) });
        }
        return sendJson(res, 400, { error: 'Provide ad or bs query parameter' });
      }

      // All endpoints below require authentication
      const session = requireAuth(req);
      const orgId = Number(req.headers['x-org-id'] || url.searchParams.get('orgId') || session.active_org_id);

      if (method === 'GET' && pathname === '/v1/me') {
        const orgs = masterDb
          .prepare(
            `SELECT o.*, m.role
             FROM organizations o
             JOIN org_memberships m ON m.org_id = o.id
             WHERE m.user_id = ?
             ORDER BY o.id ASC`
          )
          .all(session.user_id);
        return sendJson(res, 200, {
          user: { id: session.user_id, email: session.email, name: session.name },
          activeOrgId: orgId,
          organizations: orgs,
        });
      }

      // Verify user has access to this organization in masterDb, then open isolated company database
      const userRole = requireOrgAccess(masterDb, session.user_id, orgId, 'read');
      const db = getCompanyDb(orgId);

      // Idempotency check on POST
      const idemKey = req.headers['idempotency-key'];
      if (method === 'POST' && idemKey) {
        const cached = db
          .prepare('SELECT response_status, response_body FROM idempotency_keys WHERE org_id = ? AND idem_key = ?')
          .get(orgId, String(idemKey));
        if (cached) {
          res.writeHead(cached.response_status, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(cached.response_body);
          return;
        }
      }

      if (method === 'GET' && pathname === '/v1/dashboard') {
        const role = userRole;
        const org = masterDb.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId);
        const todayAd = url.searchParams.get('today') || '2026-12-28';
        const todayBs = adToBs(todayAd);

        // Cash & Bank, Receivables, Payables, Sales, Profit
        const balances = db
          .prepare(
            `SELECT a.code, a.name, a.type,
                    a.opening_paisa + COALESCE(SUM(l.debit_paisa - l.credit_paisa), 0) AS bal_paisa
             FROM accounts a
             LEFT JOIN ledger_entries l ON l.account_id = a.id AND l.org_id = a.org_id
             WHERE a.org_id = ?
             GROUP BY a.id`
          )
          .all(orgId);

        let cashBank = 0n;
        let receivable = 0n;
        let payable = 0n;
        let sales = 0n;
        let expenses = 0n;
        for (const b of balances) {
          const v = BigInt(b.bal_paisa);
          if (b.code === '1001' || b.code === '1010') cashBank += v;
          if (b.code === '1100') receivable += v;
          if (b.code === '2000') payable += -v;
          if (b.type === 'income') sales += -v;
          if (b.type === 'expense') expenses += v;
        }

        const cbmsSummary = db
          .prepare(
            `SELECT state, COUNT(*) AS count
             FROM cbms_jobs WHERE org_id = ? GROUP BY state`
          )
          .all(orgId);
        const unsyncedJobs = db
          .prepare(
            `SELECT j.*, d.number, d.type, d.doc_date, d.bs_date, d.total_paisa, c.name AS contact_name
             FROM cbms_jobs j
             JOIN documents d ON d.id = j.document_id
             LEFT JOIN contacts c ON c.id = d.contact_id
             WHERE j.org_id = ? AND j.state != 'SYNCED'
             ORDER BY j.id DESC`
          )
          .all(orgId);
        const unmatchedBankCount = db
          .prepare("SELECT COUNT(*) AS c FROM bank_lines WHERE org_id = ? AND status = 'unmatched'")
          .get(orgId).c;
        const missingPanCount = db
          .prepare("SELECT COUNT(*) AS c FROM contacts WHERE org_id = ? AND (pan IS NULL OR pan = '')")
          .get(orgId).c;
        const vatSummary = getVatSummary(db, orgId, todayBs.bsMonth);
        const recentDocs = db
          .prepare(
            `SELECT d.*, c.name AS contact_name, j.state AS cbms_state
             FROM documents d
             LEFT JOIN contacts c ON c.id = d.contact_id
             LEFT JOIN cbms_jobs j ON j.document_id = d.id
             WHERE d.org_id = ?
             ORDER BY d.id DESC LIMIT 8`
          )
          .all(orgId);

        return sendJson(res, 200, {
          organization: org,
          role,
          todayAd,
          todayBs,
          kpis: {
            cashBank: fromPaisa(cashBank),
            receivable: fromPaisa(receivable),
            payable: fromPaisa(payable),
            sales: fromPaisa(sales),
            profit: fromPaisa(sales - expenses),
            vatPayable: vatSummary.payable,
          },
          cbmsSummary,
          unsyncedJobs,
          monthEndAlerts: {
            unsyncedBills: unsyncedJobs.length,
            unmatchedBankLines: unmatchedBankCount,
            missingPans: missingPanCount,
            filingDueDay: 25,
          },
          recentDocs,
        });
      }

      // --- Contacts ---
      if (method === 'GET' && pathname === '/v1/contacts') {
        const rows = db.prepare('SELECT * FROM contacts WHERE org_id = ? ORDER BY id DESC').all(orgId);
        return sendJson(res, 200, { contacts: rows });
      }
      if (method === 'POST' && pathname === '/v1/contacts') {
        requireOrgAccess(masterDb, session.user_id, orgId, 'write');
        const body = await readJsonBody(req);
        if (!body.name) return sendJson(res, 400, { error: 'Contact name is required' });
        if (body.pan && !/^\d{9}$/.test(String(body.pan))) {
          return sendJson(res, 400, { error: `A PAN has 9 digits. This one has ${String(body.pan).length}.` });
        }
        const info = db
          .prepare(
            'INSERT INTO contacts (org_id, kind, name, pan, vat_registered, phone, email, address) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .run(
            orgId,
            body.kind || 'customer',
            body.name,
            body.pan || '',
            body.vat_registered ? 1 : 0,
            body.phone || '',
            body.email || '',
            body.address || ''
          );
        const created = db.prepare('SELECT * FROM contacts WHERE id = ?').get(info.lastInsertRowid);
        return sendJson(res, 201, { contact: created });
      }

      // --- Products & Stock ---
      if (method === 'GET' && pathname === '/v1/products') {
        const products = db.prepare('SELECT * FROM products WHERE org_id = ? ORDER BY id ASC').all(orgId);
        const layers = db.prepare('SELECT * FROM stock_layers WHERE org_id = ? AND qty > 0 ORDER BY id ASC').all(orgId);
        const movements = db
          .prepare(
            `SELECT m.*, p.name AS product_name, d.number AS doc_number
             FROM stock_movements m
             JOIN products p ON p.id = m.product_id
             JOIN documents d ON d.id = m.document_id
             WHERE m.org_id = ? ORDER BY m.id DESC LIMIT 30`
          )
          .all(orgId);
        return sendJson(res, 200, { products, layers, movements });
      }
      if (method === 'POST' && pathname === '/v1/products') {
        requireOrgAccess(masterDb, session.user_id, orgId, 'write');
        const body = await readJsonBody(req);
        if (!body.name || !body.sku) return sendJson(res, 400, { error: 'SKU and name are required' });
        const qty = Number(body.on_hand || 0);
        const costPaisa = Number(toPaisa(body.purchase_rate || '0'));
        const info = db
          .prepare(
            `INSERT INTO products (org_id, sku, name, kind, unit, sale_rate_paisa, purchase_rate_paisa, taxable, valuation_method, on_hand, stock_value_paisa)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            orgId,
            body.sku,
            body.name,
            body.kind || 'goods',
            body.unit || 'pcs',
            Number(toPaisa(body.sale_rate || '0')),
            costPaisa,
            body.taxable !== false ? 1 : 0,
            body.valuation_method === 'AVG' ? 'AVG' : 'FIFO',
            qty,
            Math.round(qty * costPaisa)
          );
        if (qty > 0 && (body.kind || 'goods') === 'goods') {
          db.prepare('INSERT INTO stock_layers (org_id, product_id, qty, unit_cost_paisa) VALUES (?, ?, ?, ?)')
            .run(orgId, info.lastInsertRowid, qty, costPaisa);
        }
        return sendJson(res, 201, { product: db.prepare('SELECT * FROM products WHERE id = ?').get(info.lastInsertRowid) });
      }

      // --- Accounts ---
      if (method === 'GET' && pathname === '/v1/accounts') {
        const rows = db
          .prepare(
            `SELECT a.*, a.opening_paisa + COALESCE(SUM(l.debit_paisa - l.credit_paisa), 0) AS balance_paisa
             FROM accounts a
             LEFT JOIN ledger_entries l ON l.account_id = a.id AND l.org_id = a.org_id
             WHERE a.org_id = ?
             GROUP BY a.id
             ORDER BY a.code ASC`
          )
          .all(orgId);
        return sendJson(res, 200, { accounts: rows });
      }

      // --- Documents (Invoices, Bills, Journals, POS, Credit Notes) ---
      if (method === 'GET' && pathname === '/v1/documents') {
        const typeFilter = url.searchParams.get('type');
        const syncFilter = url.searchParams.get('sync');
        let sql = `
          SELECT d.*, c.name AS contact_name, c.pan AS contact_pan,
                 j.state AS cbms_state, j.reply_code AS cbms_reply_code, j.last_message AS cbms_message, j.attempts AS cbms_attempts
          FROM documents d
          LEFT JOIN contacts c ON c.id = d.contact_id
          LEFT JOIN cbms_jobs j ON j.document_id = d.id
          WHERE d.org_id = ?
        `;
        const params = [orgId];
        if (typeFilter) {
          sql += ' AND d.type = ?';
          params.push(typeFilter);
        }
        if (syncFilter === 'needs_review') {
          sql += " AND j.state IN ('NEEDS_REVIEW', 'FIX_LOGIN', 'RETRY', 'QUEUED')";
        }
        sql += ' ORDER BY d.id DESC';
        const docs = db.prepare(sql).all(...params);
        return sendJson(res, 200, { documents: docs });
      }

      const docDetailMatch = pathname.match(/^\/v1\/documents\/(\d+)$/);
      if (method === 'GET' && docDetailMatch) {
        const docId = Number(docDetailMatch[1]);
        const doc = db
          .prepare(
            `SELECT d.*, c.name AS contact_name, c.pan AS contact_pan,
                    j.state AS cbms_state, j.reply_code AS cbms_reply_code, j.last_message AS cbms_message
             FROM documents d
             LEFT JOIN contacts c ON c.id = d.contact_id
             LEFT JOIN cbms_jobs j ON j.document_id = d.id
             WHERE d.id = ? AND d.org_id = ?`
          )
          .get(docId, orgId);
        if (!doc) return sendJson(res, 404, { error: 'Document not found' });
        const lines = db.prepare('SELECT * FROM document_lines WHERE document_id = ? AND org_id = ?').all(docId, orgId);
        const ledger = db
          .prepare(
            `SELECT l.*, a.code AS account_code, a.name AS account_name
             FROM ledger_entries l
             JOIN accounts a ON a.id = l.account_id
             WHERE l.document_id = ? AND l.org_id = ?`
          )
          .all(docId, orgId);
        const preview = doc.status === 'draft' ? previewLedgerForDocument(db, orgId, doc, lines).entries : null;
        return sendJson(res, 200, { document: doc, lines, ledger, ledgerPreview: preview });
      }

      if (method === 'POST' && (pathname === '/v1/documents' || pathname === '/v1/invoices')) {
        requireOrgAccess(masterDb, session.user_id, orgId, 'write');
        const body = await readJsonBody(req);
        const type = pathname === '/v1/invoices' ? 'invoice' : (body.type || 'invoice');
        const docDate = body.docDate || '2026-12-28';
        const bsInfo = adToBs(docDate);
        const settings = getTaxSettingsForDate(db, docDate);

        let taxablePaisa = 0n;
        let exemptPaisa = 0n;
        let vatPaisa = 0n;
        let totalPaisa = 0n;
        let tdsPaisa = 0n;
        const lines = body.lines || [];

        if (type === 'journal') {
          if (lines.length < 2) return sendJson(res, 400, { error: 'Journal requires at least 2 lines' });
          checkBalanced(
            lines.map((l) => ({
              debit: l.debit || '0',
              credit: l.credit || '0',
            }))
          );
          for (const l of lines) {
            totalPaisa += toPaisa(l.debit || '0');
          }
        } else {
          const calc = invoiceTotals(
            lines.map((l) => ({
              qty: l.qty || 1,
              rate: l.rate || '0',
              discount: l.discount || '0',
              taxable: l.taxable !== false,
            })),
            body.billDiscount || '0',
            settings.vatRate
          );
          taxablePaisa = calc.taxablePaisa;
          exemptPaisa = calc.exemptPaisa;
          vatPaisa = calc.vatPaisa;
          totalPaisa = calc.totalPaisa;
          if (body.tdsKind) {
            tdsPaisa = toPaisa(
              calculateTds({
                kind: body.tdsKind,
                amountBeforeVat: fromPaisa(taxablePaisa + exemptPaisa),
                rates: settings.tdsRates,
                contractFloor: settings.contractFloor,
              })
            );
          }
        }

        const docId = db
          .prepare(
            `INSERT INTO documents (
              org_id, type, status, fiscal_year, doc_date, due_date, bs_date,
              contact_id, bill_discount_paisa, taxable_paisa, exempt_paisa, vat_paisa, tds_paisa, total_paisa,
              payment_mode, tds_kind, notes, created_by
            ) VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            orgId,
            type,
            bsInfo.fiscalYear,
            docDate,
            body.dueDate || docDate,
            bsInfo.formatted,
            body.contactId || null,
            Number(toPaisa(body.billDiscount || '0')),
            Number(taxablePaisa),
            Number(exemptPaisa),
            Number(vatPaisa),
            Number(tdsPaisa),
            Number(totalPaisa),
            body.paymentMode || 'Cash',
            body.tdsKind || '',
            body.notes || '',
            session.user_id
          ).lastInsertRowid;

        const insLine = db.prepare(
          `INSERT INTO document_lines (org_id, document_id, product_id, account_id, description, qty, rate_paisa, discount_paisa, taxable, line_net_paisa)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const l of lines) {
          if (type === 'journal') {
            const dr = toPaisa(l.debit || '0');
            const cr = toPaisa(l.credit || '0');
            insLine.run(
              orgId, docId, null, l.accountId, l.description || 'Journal entry',
              1, Number(dr > 0n ? dr : cr), 0, 0, Number(dr > 0n ? dr : -cr)
            );
          } else {
            const rateP = toPaisa(l.rate || '0');
            const discP = toPaisa(l.discount || '0');
            const netP = BigInt(Math.round(Number(l.qty || 1) * Number(rateP))) - discP;
            insLine.run(
              orgId, docId, l.productId || null, l.accountId || null, l.description || '',
              Number(l.qty || 1), Number(rateP), Number(discP), l.taxable !== false ? 1 : 0, Number(netP)
            );
          }
        }

        let created = db.prepare('SELECT * FROM documents WHERE id = ?').get(docId);
        if (body.approveNow) {
          created = approveDocument(db, masterDb, orgId, Number(docId), session.user_id);
        }
        const payload = { document: created };
        if (idemKey) {
          db.prepare('INSERT OR IGNORE INTO idempotency_keys (org_id, idem_key, method, path, response_status, response_body) VALUES (?, ?, ?, ?, ?, ?)')
            .run(orgId, String(idemKey), method, pathname, 201, JSON.stringify(payload));
        }
        return sendJson(res, 201, payload);
      }

      const approveMatch = pathname.match(/^\/v1\/(?:documents|invoices)\/(\d+)\/approve$/);
      if (method === 'POST' && approveMatch) {
        const docId = Number(approveMatch[1]);
        const approved = approveDocument(db, masterDb, orgId, docId, session.user_id);
        // Trigger immediate worker pass for this bill so UI gets instant feedback
        const job = db.prepare('SELECT * FROM cbms_jobs WHERE document_id = ?').get(docId);
        let cbmsJob = null;
        if (job && job.state === 'QUEUED') {
          cbmsJob = processCbmsJob(db, job);
        }
        return sendJson(res, 200, { document: approved, cbmsJob });
      }

      const voidMatch = pathname.match(/^\/v1\/(?:documents|invoices)\/(\d+)\/void$/);
      if (method === 'POST' && voidMatch) {
        const body = await readJsonBody(req);
        const voided = voidDocument(db, masterDb, orgId, Number(voidMatch[1]), session.user_id, body.reason);
        return sendJson(res, 200, { document: voided });
      }

      const cnMatch = pathname.match(/^\/v1\/invoices\/(\d+)\/credit-notes$/);
      if (method === 'POST' && cnMatch) {
        requireOrgAccess(masterDb, session.user_id, orgId, 'approve');
        const origId = Number(cnMatch[1]);
        const orig = db.prepare("SELECT * FROM documents WHERE id = ? AND org_id = ? AND status = 'approved'").get(origId, orgId);
        if (!orig) return sendJson(res, 404, { error: 'Approved invoice not found' });
        const origLines = db.prepare('SELECT * FROM document_lines WHERE document_id = ?').all(origId);
        const body = await readJsonBody(req);
        const docDate = body.docDate || '2026-12-28';
        const bsInfo = adToBs(docDate);

        const cnId = db
          .prepare(
            `INSERT INTO documents (
              org_id, type, status, fiscal_year, doc_date, due_date, bs_date,
              contact_id, reference_doc_id, bill_discount_paisa, taxable_paisa, exempt_paisa, vat_paisa, total_paisa,
              notes, created_by
            ) VALUES (?, 'credit_note', 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            orgId, bsInfo.fiscalYear, docDate, docDate, bsInfo.formatted,
            orig.contact_id, origId, orig.bill_discount_paisa, orig.taxable_paisa, orig.exempt_paisa, orig.vat_paisa, orig.total_paisa,
            body.reason || `Credit note for ${orig.number}`, session.user_id
          ).lastInsertRowid;

        const insL = db.prepare(
          'INSERT INTO document_lines (org_id, document_id, product_id, description, qty, rate_paisa, discount_paisa, taxable, line_net_paisa) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const l of origLines) {
          insL.run(orgId, cnId, l.product_id, l.description, l.qty, l.rate_paisa, l.discount_paisa, l.taxable, l.line_net_paisa);
        }
        const approvedCn = approveDocument(db, masterDb, orgId, Number(cnId), session.user_id);
        const job = db.prepare('SELECT * FROM cbms_jobs WHERE document_id = ?').get(cnId);
        if (job) processCbmsJob(db, job);
        return sendJson(res, 201, { creditNote: approvedCn });
      }

      // --- Payments & Allocations (Algorithm 3 & 6) ---
      if (method === 'POST' && pathname === '/v1/payments') {
        requireOrgAccess(masterDb, session.user_id, orgId, 'approve');
        const body = await readJsonBody(req);
        const docDate = body.docDate || '2026-12-28';
        const bsInfo = adToBs(docDate);
        const settings = getTaxSettingsForDate(db, docDate);
        const kind = body.direction === 'supplier' ? 'payment' : 'receipt';
        const amtPaisa = toPaisa(body.amount || '0');
        if (amtPaisa <= 0n) return sendJson(res, 400, { error: 'Payment amount must be positive' });

        let tdsPaisa = 0n;
        if (kind === 'payment' && body.tdsKind) {
          let recentContract = 0n;
          let withheldRecent = 0n;
          if (body.tdsKind === 'contract' && body.contractRef) {
            const recentRows = db
              .prepare(
                `SELECT total_paisa, tds_paisa FROM documents
                 WHERE org_id = ? AND type = 'payment' AND status = 'approved'
                   AND contract_ref = ? AND julianday(?) - julianday(doc_date) <= 10`
              )
              .all(orgId, body.contractRef, docDate);
            for (const r of recentRows) {
              recentContract += BigInt(r.total_paisa);
              withheldRecent += BigInt(r.tds_paisa);
            }
          }
          tdsPaisa = toPaisa(
            calculateTds({
              kind: body.tdsKind,
              amountBeforeVat: fromPaisa(amtPaisa),
              sameContractLast10Days: fromPaisa(recentContract),
              withheldOnRecent: fromPaisa(withheldRecent),
              rates: settings.tdsRates,
              contractFloor: settings.contractFloor,
            })
          );
        }

        const payDocId = db
          .prepare(
            `INSERT INTO documents (
              org_id, type, status, fiscal_year, doc_date, due_date, bs_date,
              contact_id, total_paisa, tds_paisa, payment_mode, tds_kind, contract_ref, notes, created_by
            ) VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            orgId, kind, bsInfo.fiscalYear, docDate, docDate, bsInfo.formatted,
            body.contactId || null, Number(amtPaisa), Number(tdsPaisa),
            body.paymentMode || 'Bank', body.tdsKind || '', body.contractRef || '', body.notes || '', session.user_id
          ).lastInsertRowid;

        const approvedPay = approveDocument(db, masterDb, orgId, Number(payDocId), session.user_id);

        // Allocate oldest due first if customer receipt
        let allocResult = { allocations: [], advance: fromPaisa(amtPaisa) };
        if (kind === 'receipt' && body.contactId) {
          const openInvoices = db
            .prepare(
              `SELECT id, number, due_date, (total_paisa - paid_paisa) AS outstanding_paisa
               FROM documents
               WHERE org_id = ? AND contact_id = ? AND type = 'invoice' AND status = 'approved'
                 AND total_paisa > paid_paisa`
            )
            .all(orgId, body.contactId);
          allocResult = allocatePayment(
            fromPaisa(amtPaisa),
            openInvoices.map((i) => ({
              id: i.id,
              number: i.number,
              dueDate: i.due_date,
              outstanding: fromPaisa(i.outstanding_paisa),
            }))
          );
          for (const a of allocResult.allocations) {
            db.prepare('INSERT INTO allocations (org_id, payment_doc_id, invoice_doc_id, amount_paisa) VALUES (?, ?, ?, ?)')
              .run(orgId, payDocId, a.invoiceId, Number(a.amountPaisa));
            db.prepare('UPDATE documents SET paid_paisa = paid_paisa + ? WHERE id = ?')
              .run(Number(a.amountPaisa), a.invoiceId);
          }
        }

        return sendJson(res, 201, {
          payment: approvedPay,
          tdsWithheld: fromPaisa(tdsPaisa),
          allocations: allocResult.allocations,
          advance: allocResult.advance,
        });
      }

      // --- Bank Reconciliation (Algorithm 7 + UX #4 date auto-detect) ---
      if (method === 'GET' && pathname === '/v1/banking') {
        const bankLines = db.prepare('SELECT * FROM bank_lines WHERE org_id = ? ORDER BY tx_date DESC, id DESC').all(orgId);
        const bookDocs = db
          .prepare(
            `SELECT id, number, type, doc_date, total_paisa, notes
             FROM documents
             WHERE org_id = ? AND status = 'approved'
             ORDER BY doc_date DESC`
          )
          .all(orgId);
        const unmatchedBank = bankLines.filter((b) => b.status === 'unmatched');
        const suggestions = reconcileBank(
          unmatchedBank.map((b) => ({ id: b.id, amount: fromPaisa(b.amount_paisa), date: b.tx_date, reference: `${b.reference} ${b.description}` })),
          bookDocs.map((d) => ({ id: d.id, amount: fromPaisa(d.total_paisa), date: d.doc_date, reference: d.number || '' }))
        );
        return sendJson(res, 200, { bankLines, bookDocs, suggestions });
      }

      if (method === 'POST' && pathname === '/v1/banking/reconcile') {
        requireOrgAccess(masterDb, session.user_id, orgId, 'reconcile');
        const body = await readJsonBody(req);
        if (body.autoApply) {
          const bankLines = db.prepare("SELECT * FROM bank_lines WHERE org_id = ? AND status = 'unmatched'").all(orgId);
          const bookDocs = db.prepare("SELECT id, number, doc_date, total_paisa FROM documents WHERE org_id = ? AND status = 'approved'").all(orgId);
          const resRec = reconcileBank(
            bankLines.map((b) => ({ id: b.id, amount: fromPaisa(b.amount_paisa), date: b.tx_date, reference: `${b.reference} ${b.description}` })),
            bookDocs.map((d) => ({ id: d.id, amount: fromPaisa(d.total_paisa), date: d.doc_date, reference: d.number || '' }))
          );
          for (const m of resRec.matched) {
            db.prepare("UPDATE bank_lines SET status = 'matched', matched_doc_id = ? WHERE id = ? AND org_id = ?")
              .run(m.bookId, m.bankId, orgId);
          }
          return sendJson(res, 200, { matchedCount: resRec.matched.length, reviewCount: resRec.review.length });
        }
        if (body.bankLineId && body.docId) {
          db.prepare("UPDATE bank_lines SET status = 'matched', matched_doc_id = ? WHERE id = ? AND org_id = ?")
            .run(body.docId, body.bankLineId, orgId);
          return sendJson(res, 200, { ok: true });
        }
        return sendJson(res, 400, { error: 'Specify autoApply or bankLineId + docId' });
      }

      if (method === 'POST' && pathname === '/v1/banking/import') {
        requireOrgAccess(masterDb, session.user_id, orgId, 'reconcile');
        const body = await readJsonBody(req);
        const rows = body.rows || [];
        const ins = db.prepare(
          'INSERT INTO bank_lines (org_id, bank_name, tx_date, amount_paisa, reference, description) VALUES (?, ?, ?, ?, ?, ?)'
        );
        let count = 0;
        for (const r of rows) {
          // Auto-normalize DD/MM/YYYY or YYYY-MM-DD (UX #4)
          let dt = String(r.date || '2026-12-28').trim();
          const dmy = dt.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
          if (dmy) dt = `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
          ins.run(orgId, r.bank || 'Nabil Bank', dt, Number(toPaisa(r.amount || '0')), r.reference || '', r.description || '');
          count++;
        }
        return sendJson(res, 201, { imported: count });
      }

      // --- CBMS E-billing queue & manual re-sync ---
      if (method === 'GET' && pathname === '/v1/cbms/jobs') {
        const jobs = db
          .prepare(
            `SELECT j.*, d.number, d.type, d.doc_date, d.bs_date, d.total_paisa, c.name AS contact_name, c.pan AS contact_pan
             FROM cbms_jobs j
             JOIN documents d ON d.id = j.document_id
             LEFT JOIN contacts c ON c.id = d.contact_id
             WHERE j.org_id = ?
             ORDER BY j.id DESC`
          )
          .all(orgId);
        return sendJson(res, 200, { jobs });
      }

      const cbmsSyncMatch = pathname.match(/^\/v1\/cbms\/jobs\/(\d+)\/sync$/);
      if (method === 'POST' && cbmsSyncMatch) {
        requireOrgAccess(masterDb, session.user_id, orgId, 'approve');
        const job = db.prepare('SELECT * FROM cbms_jobs WHERE id = ? AND org_id = ?').get(Number(cbmsSyncMatch[1]), orgId);
        if (!job) return sendJson(res, 404, { error: 'CBMS job not found' });
        const body = await readJsonBody(req);
        const updated = processCbmsJob(db, job, body.simulateCode !== undefined ? Number(body.simulateCode) : 200);
        return sendJson(res, 200, { job: updated });
      }

      // --- Reports: VAT Summary, TDS, Annex 13, Trial Balance, Ageing ---
      if (method === 'GET' && pathname === '/v1/reports/vat-summary') {
        const month = url.searchParams.get('month') || adToBs('2026-12-28').bsMonth;
        return sendJson(res, 200, getVatSummary(db, orgId, month));
      }

      if (method === 'GET' && pathname === '/v1/reports/trial-balance') {
        const rows = db
          .prepare(
            `SELECT a.code, a.name, a.type, a.opening_paisa,
                    COALESCE(SUM(l.debit_paisa), 0) AS debit_paisa,
                    COALESCE(SUM(l.credit_paisa), 0) AS credit_paisa
             FROM accounts a
             LEFT JOIN ledger_entries l ON l.account_id = a.id AND l.org_id = a.org_id
             WHERE a.org_id = ?
             GROUP BY a.id
             ORDER BY a.code ASC`
          )
          .all(orgId);
        let totalDebit = 0n;
        let totalCredit = 0n;
        const accounts = rows.map((r) => {
          const net = BigInt(r.opening_paisa) + BigInt(r.debit_paisa) - BigInt(r.credit_paisa);
          const dr = net >= 0n ? net : 0n;
          const cr = net < 0n ? -net : 0n;
          totalDebit += dr;
          totalCredit += cr;
          return {
            code: r.code,
            name: r.name,
            type: r.type,
            debit: fromPaisa(dr),
            credit: fromPaisa(cr),
          };
        });
        return sendJson(res, 200, {
          accounts,
          totalDebit: fromPaisa(totalDebit),
          totalCredit: fromPaisa(totalCredit),
          balanced: totalDebit === totalCredit,
        });
      }

      if (method === 'GET' && pathname === '/v1/reports/ageing') {
        const today = url.searchParams.get('today') || '2026-12-28';
        const open = db
          .prepare(
            `SELECT d.id, d.number, d.doc_date, d.due_date, (d.total_paisa - d.paid_paisa) AS outstanding_paisa,
                    c.name AS contact_name
             FROM documents d
             LEFT JOIN contacts c ON c.id = d.contact_id
             WHERE d.org_id = ? AND d.type = 'invoice' AND d.status = 'approved' AND d.total_paisa > d.paid_paisa`
          )
          .all(orgId);
        const buckets = { 'not due': '0.00', '1-30': '0.00', '31-60': '0.00', '61-90': '0.00', 'over 90': '0.00' };
        const items = open.map((inv) => {
          const bucket = ageingBucket(inv.due_date || inv.doc_date, today);
          buckets[bucket] = fromPaisa(toPaisa(buckets[bucket]) + BigInt(inv.outstanding_paisa));
          return { ...inv, outstanding: fromPaisa(inv.outstanding_paisa), bucket };
        });
        return sendJson(res, 200, { today, buckets, items });
      }

      if (method === 'GET' && pathname === '/v1/reports/annex13') {
        const rows = db
          .prepare(
            `SELECT c.name, c.pan, d.type,
                    SUM(d.taxable_paisa + d.exempt_paisa) AS amount_paisa,
                    SUM(d.vat_paisa) AS vat_paisa
             FROM documents d
             JOIN contacts c ON c.id = d.contact_id
             WHERE d.org_id = ? AND d.status = 'approved' AND d.type IN ('invoice', 'bill')
             GROUP BY c.id, d.type
             ORDER BY amount_paisa DESC`
          )
          .all(orgId);
        return sendJson(res, 200, { annex13: rows });
      }

      // --- HisabAI Bill Scan (Algorithm 11) ---
      if (method === 'POST' && pathname === '/v1/scans') {
        requireOrgAccess(masterDb, session.user_id, orgId, 'write');
        const body = await readJsonBody(req);
        const result = scanBillWithAi(db, orgId, body.rawText || '', body.fileName || 'bill.jpg');
        return sendJson(res, 200, { scan: result });
      }

      // --- CRM & Workflow ---
      if (method === 'GET' && pathname === '/v1/crm') {
        const deals = db
          .prepare(
            `SELECT d.*, c.name AS contact_name FROM crm_deals d
             LEFT JOIN contacts c ON c.id = d.contact_id
             WHERE d.org_id = ? ORDER BY d.id DESC`
          )
          .all(orgId);
        const tasks = db.prepare('SELECT * FROM workflow_tasks WHERE org_id = ? ORDER BY id DESC').all(orgId);
        return sendJson(res, 200, { deals, tasks });
      }

      // --- Audit Logs & Tax Settings ---
      if (method === 'GET' && pathname === '/v1/audit-logs') {
        const logs = db
          .prepare('SELECT * FROM audit_logs WHERE org_id = ? ORDER BY id DESC LIMIT 50')
          .all(orgId);
        const settings = db.prepare('SELECT * FROM tax_settings ORDER BY effective_from DESC, id ASC').all();
        return sendJson(res, 200, { logs, settings });
      }

      return sendJson(res, 404, { error: 'Endpoint not found' });
    } catch (err) {
      const status = err.status || 400;
      return sendJson(res, status, { error: err.message });
    }
  }

  const server = http.createServer(handleRequest);
  return { server, db: masterDb, masterDb, getCompanyDb, closeAll };
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3456);
  const { server, masterDb, getCompanyDb } = createApp();
  // Background CBMS worker loop across all isolated company databases
  const timer = setInterval(() => {
    try {
      const orgs = masterDb.prepare('SELECT id FROM organizations').all();
      for (const org of orgs) {
        const cdb = getCompanyDb(org.id);
        const dueJobs = cdb
          .prepare("SELECT * FROM cbms_jobs WHERE state IN ('QUEUED', 'RETRY') AND next_try <= datetime('now') LIMIT 5")
          .all();
        for (const job of dueJobs) {
          processCbmsJob(cdb, job);
        }
      }
    } catch {
      // keep worker alive
    }
  }, 15000);
  timer.unref();

  server.listen(port, () => {
    console.log(`HisabCloud (End Codes Pvt. Ltd.) running at http://localhost:${port}`);
  });
}

module.exports = { createApp };
