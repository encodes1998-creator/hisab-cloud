const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const { adToBs, bsToAd } = require('../src/bsDate');
const {
  invoiceTotals,
  calculateTds,
  checkBalanced,
  fifoIssue,
  weightedAverageIssue,
  allocatePayment,
  ageingBucket,
  reconcileBank,
  cbmsNextState,
} = require('../src/algorithms');
const { createApp } = require('../src/server');

test('Core accounting, tax, stock, and CBMS algorithms', () => {
  // 1. Invoice totals with proportional discount
  const inv = invoiceTotals(
    [
      { qty: 10, rate: '100', discount: '0', taxable: true },
      { qty: 2, rate: '500', discount: '0', taxable: false },
    ],
    '200',
    '0.13'
  );
  assert.equal(inv.taxable, '900.00');
  assert.equal(inv.exempt, '900.00');
  assert.equal(inv.vat, '117.00');
  assert.equal(inv.total, '1917.00');

  // 2. TDS rates & 10-day contract floor
  assert.equal(calculateTds({ kind: 'service_vat', amountBeforeVat: '100000' }), '1500.00');
  assert.equal(calculateTds({ kind: 'service_pan', amountBeforeVat: '100000' }), '15000.00');
  assert.equal(calculateTds({ kind: 'contract', amountBeforeVat: '50000' }), '0.00');
  assert.equal(
    calculateTds({ kind: 'contract', amountBeforeVat: '30000', sameContractLast10Days: '30000' }),
    '900.00'
  );

  // 3. Double-entry balance
  assert.throws(() =>
    checkBalanced([
      { debit: '100', credit: '0' },
      { debit: '0', credit: '90' },
    ])
  );

  // 4. FIFO & Weighted Average
  const fifo = fifoIssue(
    [
      { id: 1, qty: 10, unitCost: '100' },
      { id: 2, qty: 10, unitCost: '120' },
    ],
    15
  );
  assert.equal(fifo.cost, '1600.00');
  assert.deepEqual(fifo.layers, [{ id: 2, qty: 5, unitCost: '120' }]);

  const avg = weightedAverageIssue(20, '2200', 15);
  assert.equal(avg.cost, '1650.00');
  assert.equal(avg.newOnHand, 5);
  assert.equal(avg.newValue, '550.00');

  // 5. Payment allocation & ageing
  const alloc = allocatePayment('900', [
    { id: 2, dueDate: '2026-11-01', outstanding: '500' },
    { id: 1, dueDate: '2026-10-01', outstanding: '300' },
  ]);
  assert.equal(alloc.allocations.length, 2);
  assert.equal(alloc.advance, '100.00');
  assert.equal(ageingBucket('2026-12-28', '2026-12-28'), 'not due');
  assert.equal(ageingBucket('2026-11-28', '2026-12-28'), '1-30');
  assert.equal(ageingBucket('2026-09-01', '2026-12-28'), 'over 90');

  // 6. Bank reconciliation tie-breaking
  const rec = reconcileBank(
    [
      { id: 1, amount: '5000', date: '2026-12-02', reference: 'IPS INV-07' },
      { id: 2, amount: '700', date: '2026-12-03', reference: 'CASH' },
    ],
    [
      { id: 10, amount: '5000', date: '2026-12-01', reference: 'INV-07' },
      { id: 11, amount: '700', date: '2026-12-03', reference: 'X1' },
      { id: 12, amount: '700', date: '2026-12-03', reference: 'X2' },
    ]
  );
  assert.equal(rec.matched.length, 1);
  assert.equal(rec.review.length, 1);

  // 7. CBMS states
  assert.equal(cbmsNextState(200), 'SYNCED');
  assert.equal(cbmsNextState(101, false), 'SYNCED');
  assert.equal(cbmsNextState(101, true), 'NEEDS_REVIEW');
  assert.equal(cbmsNextState(100), 'FIX_LOGIN');
  assert.equal(cbmsNextState(103), 'RETRY');

  // 8. BS / AD calendar
  const bs = adToBs('2026-07-17');
  assert.equal(bs.formatted, '2083-04-01');
  assert.equal(bs.fiscalYear, '2083.084');
  assert.equal(bsToAd('2083-04-01'), '2026-07-17');
});

test('End-to-end API, RBAC, Immutability, and CBMS flow', async () => {
  const tmpDb = path.join(os.tmpdir(), `hisab-test-${Date.now()}.db`);
  const tenantDir = path.join(os.tmpdir(), `${path.basename(tmpDb, '.db')}_companies`);
  const { server, getCompanyDb, closeAll } = createApp(tmpDb);

  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // Login as Owner
    const loginRes = await fetch(`${base}/v1/auth/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@himalayantraders.com.np' }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = await loginRes.json();

    // Create & approve invoice with Idempotency-Key
    const idem = 'test-idem-key-1';
    const invRes = await fetch(`${base}/v1/invoices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Org-Id': '1',
        'Idempotency-Key': idem,
      },
      body: JSON.stringify({
        docDate: '2026-12-28',
        contactId: 1,
        approveNow: true,
        lines: [{ productId: 1, description: 'Thermal POS Printer', qty: 1, rate: '14500', taxable: true }],
      }),
    });
    assert.equal(invRes.status, 201);
    const invBody = await invRes.json();
    assert.equal(invBody.document.status, 'approved');
    assert.equal(invBody.document.number, 'INV-0003');

    // Duplicate Idempotency-Key returns same response without creating a second invoice
    const dupRes = await fetch(`${base}/v1/invoices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Org-Id': '1',
        'Idempotency-Key': idem,
      },
      body: JSON.stringify({ docDate: '2026-12-28', lines: [] }),
    });
    assert.equal(dupRes.status, 201);
    const dupBody = await dupRes.json();
    assert.equal(dupBody.document.id, invBody.document.id);

    // Immutability trigger: cannot delete or edit approved invoice in Company 1's isolated DB
    const db1 = getCompanyDb(1);
    assert.throws(() => {
      db1.prepare('DELETE FROM documents WHERE id = ?').run(invBody.document.id);
    });
    assert.throws(() => {
      db1.prepare('UPDATE documents SET total_paisa = 1 WHERE id = ?').run(invBody.document.id);
    });

    // Staff cannot approve invoices (403) and cannot access org 2 (404)
    const staffAuth = await fetch(`${base}/v1/auth/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pos@himalayantraders.com.np' }),
    }).then((r) => r.json());

    const draftRes = await fetch(`${base}/v1/invoices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staffAuth.token}`, 'X-Org-Id': '1' },
      body: JSON.stringify({
        docDate: '2026-12-28',
        contactId: 1,
        lines: [{ description: 'Test', qty: 1, rate: '100', taxable: true }],
      }),
    }).then((r) => r.json());

    const forbidRes = await fetch(`${base}/v1/invoices/${draftRes.document.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffAuth.token}`, 'X-Org-Id': '1' },
    });
    assert.equal(forbidRes.status, 403);

    const crossOrgRes = await fetch(`${base}/v1/dashboard`, {
      headers: { Authorization: `Bearer ${staffAuth.token}`, 'X-Org-Id': '2' },
    });
    assert.equal(crossOrgRes.status, 404);

    // Trial balance must remain balanced
    const tb = await fetch(`${base}/v1/reports/trial-balance`, {
      headers: { Authorization: `Bearer ${token}`, 'X-Org-Id': '1' },
    }).then((r) => r.json());
    assert.equal(tb.balanced, true);

    // Super Admin: regular user cannot access /v1/superadmin/overview (403)
    const nonSaRes = await fetch(`${base}/v1/superadmin/overview`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(nonSaRes.status, 403);

    // Super Admin login & provision isolated Company B + User B
    const saLogin = await fetch(`${base}/v1/superadmin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'endcodes@hisabcloud.com', password: '9866822901' }),
    });
    assert.equal(saLogin.status, 200);
    const { token: saToken } = await saLogin.json();

    const newOrgRes = await fetch(`${base}/v1/superadmin/organizations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${saToken}` },
      body: JSON.stringify({
        name: 'Mustang Apples Pvt. Ltd.',
        pan: '609988776',
        ownerName: 'Bikash Thakali',
        ownerEmail: 'bikash@mustangapples.com.np',
        ownerPassword: 'userpass123',
      }),
    });
    assert.equal(newOrgRes.status, 201);
    const { organization: orgB } = await newOrgRes.json();

    // User B signs in via /v1/auth/login and can access Company B, but NOT Company 1
    const userBLogin = await fetch(`${base}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bikash@mustangapples.com.np', password: 'userpass123' }),
    });
    assert.equal(userBLogin.status, 200);
    const userBData = await userBLogin.json();
    assert.equal(userBData.activeOrgId, orgB.id);

    const orgBDash = await fetch(`${base}/v1/dashboard`, {
      headers: { Authorization: `Bearer ${userBData.token}`, 'X-Org-Id': String(orgB.id) },
    });
    assert.equal(orgBDash.status, 200);

    const org1Blocked = await fetch(`${base}/v1/dashboard`, {
      headers: { Authorization: `Bearer ${userBData.token}`, 'X-Org-Id': '1' },
    });
    assert.equal(org1Blocked.status, 404);

    // Verify physical per-company database isolation on disk
    assert.equal(fs.existsSync(path.join(tenantDir, 'company_1.db')), true);
    assert.equal(fs.existsSync(path.join(tenantDir, `company_${orgB.id}.db`)), true);
    const dbB = getCompanyDb(orgB.id);
    assert.equal(dbB.prepare('SELECT COUNT(*) AS c FROM documents').get().c, 0);

    // Super Admin resets User B password & updates role
    const resetRes = await fetch(`${base}/v1/superadmin/users`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${saToken}` },
      body: JSON.stringify({
        userId: userBData.user.id,
        orgId: orgB.id,
        name: 'Bikash Thakali Updated',
        role: 'accountant',
        newPassword: 'newpassword456',
      }),
    });
    assert.equal(resetRes.status, 200);

    const newLoginRes = await fetch(`${base}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bikash@mustangapples.com.np', password: 'newpassword456' }),
    });
    assert.equal(newLoginRes.status, 200);

    // Super Admin updates country-wide VAT rate to 15% effective 2027-01-01
    const taxRes = await fetch(`${base}/v1/superadmin/tax-settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${saToken}` },
      body: JSON.stringify({
        key: 'vat_rate',
        value: '0.15',
        effectiveFrom: '2027-01-01',
        targetOrgId: 'all',
        description: 'Test VAT rate change',
      }),
    });
    assert.equal(taxRes.status, 201);

    const { token: userBToken } = await newLoginRes.json();
    const oldDateInv = await fetch(`${base}/v1/invoices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userBToken}`, 'X-Org-Id': String(orgB.id) },
      body: JSON.stringify({ docDate: '2026-12-28', lines: [{ description: 'Item', qty: 1, rate: '1000', taxable: true }] }),
    }).then((r) => r.json());
    assert.equal(oldDateInv.document.vat_paisa, 13000); // 13% on 2026-12-28

    const newDateInv = await fetch(`${base}/v1/invoices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userBToken}`, 'X-Org-Id': String(orgB.id) },
      body: JSON.stringify({ docDate: '2027-01-05', lines: [{ description: 'Item', qty: 1, rate: '1000', taxable: true }] }),
    }).then((r) => r.json());
    assert.equal(newDateInv.document.vat_paisa, 15000); // 15% on 2027-01-05
  } finally {
    server.close();
    closeAll();
    if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb);
    if (fs.existsSync(tenantDir)) fs.rmSync(tenantDir, { recursive: true, force: true });
  }
});
