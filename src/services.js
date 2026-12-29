const { toPaisa, fromPaisa } = require('./money');
const { adToBs } = require('./bsDate');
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
} = require('./algorithms');

const ROLE_PERMISSIONS = {
  owner: new Set(['read', 'write', 'approve', 'void', 'admin', 'pos', 'reconcile']),
  accountant: new Set(['read', 'write', 'approve', 'void', 'reconcile']),
  staff: new Set(['read', 'write', 'pos']),
  auditor: new Set(['read']),
};

function requireOrgAccess(db, userId, orgId, action = 'read') {
  const membership = db
    .prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?')
    .get(orgId, userId);
  if (!membership) {
    const err = new Error('Organization not found');
    err.status = 404;
    throw err;
  }
  const perms = ROLE_PERMISSIONS[membership.role] || new Set();
  if (!perms.has(action)) {
    const err = new Error(`Forbidden: role '${membership.role}' cannot perform '${action}'`);
    err.status = 403;
    throw err;
  }
  return membership.role;
}

function getTaxSettingsForDate(db, adDate) {
  const rows = db
    .prepare(
      `SELECT key, value FROM tax_settings
       WHERE effective_from <= ?
       ORDER BY effective_from ASC, id ASC`
    )
    .all(adDate);
  const map = {};
  for (const r of rows) map[r.key] = r.value;
  return {
    vatRate: map.vat_rate || '0.13',
    tdsRates: {
      service_vat: map.tds_service_vat || '0.015',
      service_pan: map.tds_service_pan || '0.15',
      rent_entity: map.tds_rent_entity || '0.10',
      contract: map.tds_contract || '0.015',
      dividend: map.tds_dividend || '0.05',
    },
    contractFloor: map.tds_contract_floor || '50000',
    cbmsLimitRetail: map.cbms_limit_retail || '200000000',
  };
}

function getAccountByCode(db, orgId, code) {
  const acc = db.prepare('SELECT * FROM accounts WHERE org_id = ? AND code = ?').get(orgId, code);
  if (!acc) throw new Error(`Missing account code ${code} for org ${orgId}`);
  return acc;
}

const DOC_PREFIX = {
  invoice: 'INV',
  credit_note: 'CN',
  bill: 'BILL',
  debit_note: 'DN',
  expense: 'EXP',
  payment: 'PAY',
  receipt: 'REC',
  journal: 'JV',
  pos_sale: 'POS',
  quotation: 'QTN',
};

function previewLedgerForDocument(db, orgId, doc, lines) {
  const accReceivable = getAccountByCode(db, orgId, '1100');
  const accPayable = getAccountByCode(db, orgId, '2000');
  const accSales = getAccountByCode(db, orgId, '4000');
  const accVatOut = getAccountByCode(db, orgId, '2100');
  const accVatIn = getAccountByCode(db, orgId, '1300');
  const accCash = getAccountByCode(db, orgId, '1001');
  const accBank = getAccountByCode(db, orgId, '1010');
  const accExpense = getAccountByCode(db, orgId, '5100');
  const accCogs = getAccountByCode(db, orgId, '5000');
  const accInv = getAccountByCode(db, orgId, '1200');
  const accTds = getAccountByCode(db, orgId, '2200');

  const entries = [];
  const totalPaisa = BigInt(doc.total_paisa);
  const taxablePaisa = BigInt(doc.taxable_paisa);
  const exemptPaisa = BigInt(doc.exempt_paisa);
  const vatPaisa = BigInt(doc.vat_paisa);
  const tdsPaisa = BigInt(doc.tds_paisa || 0);
  const netSalesPaisa = taxablePaisa + exemptPaisa;

  if (doc.type === 'invoice' || doc.type === 'pos_sale') {
    const debitAcc = doc.type === 'pos_sale' ? accCash : accReceivable;
    if (totalPaisa > 0n) {
      entries.push({ accountId: debitAcc.id, accountName: debitAcc.name, debit: fromPaisa(totalPaisa), credit: '0.00', narration: `${doc.type} receivable/cash` });
    }
    if (netSalesPaisa > 0n) {
      entries.push({ accountId: accSales.id, accountName: accSales.name, debit: '0.00', credit: fromPaisa(netSalesPaisa), narration: 'Sales revenue' });
    }
    if (vatPaisa > 0n) {
      entries.push({ accountId: accVatOut.id, accountName: accVatOut.name, debit: '0.00', credit: fromPaisa(vatPaisa), narration: 'VAT Output 13%' });
    }
  } else if (doc.type === 'credit_note') {
    if (netSalesPaisa > 0n) {
      entries.push({ accountId: accSales.id, accountName: accSales.name, debit: fromPaisa(netSalesPaisa), credit: '0.00', narration: 'Sales return' });
    }
    if (vatPaisa > 0n) {
      entries.push({ accountId: accVatOut.id, accountName: accVatOut.name, debit: fromPaisa(vatPaisa), credit: '0.00', narration: 'VAT Output reversal' });
    }
    if (totalPaisa > 0n) {
      entries.push({ accountId: accReceivable.id, accountName: accReceivable.name, debit: '0.00', credit: fromPaisa(totalPaisa), narration: 'Customer credit' });
    }
  } else if (doc.type === 'bill' || doc.type === 'expense') {
    // Check if lines are inventory goods or expense
    let invPaisa = 0n;
    let expPaisa = 0n;
    for (const l of lines) {
      if (l.product_id) {
        const prod = db.prepare('SELECT kind FROM products WHERE id = ?').get(l.product_id);
        if (prod && prod.kind === 'goods') {
          invPaisa += BigInt(l.line_net_paisa);
          continue;
        }
      }
      expPaisa += BigInt(l.line_net_paisa);
    }
    // Adjust for bill discount proportionally if needed
    const sumLineNet = invPaisa + expPaisa;
    if (sumLineNet > 0n && sumLineNet !== netSalesPaisa) {
      expPaisa = netSalesPaisa - invPaisa;
    }
    if (invPaisa > 0n) {
      entries.push({ accountId: accInv.id, accountName: accInv.name, debit: fromPaisa(invPaisa), credit: '0.00', narration: 'Inventory purchase' });
    }
    if (expPaisa > 0n) {
      entries.push({ accountId: accExpense.id, accountName: accExpense.name, debit: fromPaisa(expPaisa), credit: '0.00', narration: 'Purchase / Expense' });
    }
    if (vatPaisa > 0n) {
      entries.push({ accountId: accVatIn.id, accountName: accVatIn.name, debit: fromPaisa(vatPaisa), credit: '0.00', narration: 'VAT Input 13%' });
    }
    const creditAcc = doc.type === 'expense' ? accCash : accPayable;
    const netPayable = totalPaisa - tdsPaisa;
    if (netPayable > 0n) {
      entries.push({ accountId: creditAcc.id, accountName: creditAcc.name, debit: '0.00', credit: fromPaisa(netPayable), narration: 'Supplier payable' });
    }
    if (tdsPaisa > 0n) {
      entries.push({ accountId: accTds.id, accountName: accTds.name, debit: '0.00', credit: fromPaisa(tdsPaisa), narration: 'TDS withheld' });
    }
  } else if (doc.type === 'debit_note') {
    if (totalPaisa > 0n) {
      entries.push({ accountId: accPayable.id, accountName: accPayable.name, debit: fromPaisa(totalPaisa), credit: '0.00', narration: 'Supplier debit note' });
    }
    if (netSalesPaisa > 0n) {
      entries.push({ accountId: accExpense.id, accountName: accExpense.name, debit: '0.00', credit: fromPaisa(netSalesPaisa), narration: 'Purchase return' });
    }
    if (vatPaisa > 0n) {
      entries.push({ accountId: accVatIn.id, accountName: accVatIn.name, debit: '0.00', credit: fromPaisa(vatPaisa), narration: 'VAT Input reversal' });
    }
  } else if (doc.type === 'receipt') {
    const payAcc = doc.payment_mode === 'Bank' ? accBank : accCash;
    entries.push({ accountId: payAcc.id, accountName: payAcc.name, debit: fromPaisa(totalPaisa), credit: '0.00', narration: 'Customer receipt' });
    entries.push({ accountId: accReceivable.id, accountName: accReceivable.name, debit: '0.00', credit: fromPaisa(totalPaisa), narration: 'Receivable settled' });
  } else if (doc.type === 'payment') {
    const payAcc = doc.payment_mode === 'Bank' ? accBank : accCash;
    const cashPaid = totalPaisa - tdsPaisa;
    entries.push({ accountId: accPayable.id, accountName: accPayable.name, debit: fromPaisa(totalPaisa), credit: '0.00', narration: 'Supplier payment' });
    if (cashPaid > 0n) {
      entries.push({ accountId: payAcc.id, accountName: payAcc.name, debit: '0.00', credit: fromPaisa(cashPaid), narration: 'Cash/Bank paid' });
    }
    if (tdsPaisa > 0n) {
      entries.push({ accountId: accTds.id, accountName: accTds.name, debit: '0.00', credit: fromPaisa(tdsPaisa), narration: 'TDS withheld' });
    }
  } else if (doc.type === 'journal') {
    for (const l of lines) {
      const acc = db.prepare('SELECT * FROM accounts WHERE id = ? AND org_id = ?').get(l.account_id, orgId);
      if (!acc) throw new Error('Invalid account on journal line');
      const amt = BigInt(l.line_net_paisa);
      if (amt >= 0n) {
        entries.push({ accountId: acc.id, accountName: acc.name, debit: fromPaisa(amt), credit: '0.00', narration: l.description || 'Journal' });
      } else {
        entries.push({ accountId: acc.id, accountName: acc.name, debit: '0.00', credit: fromPaisa(-amt), narration: l.description || 'Journal' });
      }
    }
  }

  // Note: COGS preview for goods sold is added during approval when stock is issued
  return { entries, accCogs, accInv };
}

function approveDocument(db, masterDb, orgId, docId, userId) {
  requireOrgAccess(masterDb, userId, orgId, 'approve');
  const userRow = masterDb.prepare('SELECT name FROM users WHERE id = ?').get(userId);
  const userName = userRow ? userRow.name : '';
  const orgRow = masterDb.prepare('SELECT ebilling_enabled FROM organizations WHERE id = ?').get(orgId);

  db.exec('BEGIN IMMEDIATE');
  try {
    const doc = db.prepare('SELECT * FROM documents WHERE id = ? AND org_id = ?').get(docId, orgId);
    if (!doc) throw Object.assign(new Error('Document not found'), { status: 404 });
    if (doc.status !== 'draft') {
      db.exec('ROLLBACK');
      return doc; // Idempotent if already approved
    }

    const period = db
      .prepare('SELECT is_open FROM fiscal_periods WHERE org_id = ? AND fiscal_year = ?')
      .get(orgId, doc.fiscal_year);
    if (period && !period.is_open) {
      throw Object.assign(new Error(`Fiscal year ${doc.fiscal_year} is closed`), { status: 400 });
    }

    const lines = db
      .prepare('SELECT * FROM document_lines WHERE document_id = ? AND org_id = ?')
      .all(docId, orgId);

    // Server-side recalculation for itemized docs
    if (['invoice', 'credit_note', 'bill', 'debit_note', 'expense', 'pos_sale'].includes(doc.type)) {
      const settings = getTaxSettingsForDate(db, doc.doc_date);
      const calc = invoiceTotals(
        lines.map((l) => ({
          qty: l.qty,
          rate: fromPaisa(l.rate_paisa),
          discount: fromPaisa(l.discount_paisa),
          taxable: Boolean(l.taxable),
        })),
        fromPaisa(doc.bill_discount_paisa),
        settings.vatRate
      );
      db.prepare(
        `UPDATE documents SET taxable_paisa = ?, exempt_paisa = ?, vat_paisa = ?, total_paisa = ?
         WHERE id = ? AND org_id = ?`
      ).run(
        Number(calc.taxablePaisa),
        Number(calc.exemptPaisa),
        Number(calc.vatPaisa),
        Number(calc.totalPaisa),
        docId,
        orgId
      );
      doc.taxable_paisa = Number(calc.taxablePaisa);
      doc.exempt_paisa = Number(calc.exemptPaisa);
      doc.vat_paisa = Number(calc.vatPaisa);
      doc.total_paisa = Number(calc.totalPaisa);
    }

    // Lock and increment sequential number counter
    db.prepare(
      `INSERT INTO number_counters (org_id, location_id, doc_type, fiscal_year, last_num)
       VALUES (?, ?, ?, ?, 0)
       ON CONFLICT (org_id, location_id, doc_type, fiscal_year) DO NOTHING`
    ).run(orgId, doc.location_id, doc.type, doc.fiscal_year);

    const counter = db
      .prepare(
        `SELECT last_num FROM number_counters
         WHERE org_id = ? AND location_id = ? AND doc_type = ? AND fiscal_year = ?`
      )
      .get(orgId, doc.location_id, doc.type, doc.fiscal_year);
    const nextNum = counter.last_num + 1;
    db.prepare(
      `UPDATE number_counters SET last_num = ?
       WHERE org_id = ? AND location_id = ? AND doc_type = ? AND fiscal_year = ?`
    ).run(nextNum, orgId, doc.location_id, doc.type, doc.fiscal_year);

    const prefix = DOC_PREFIX[doc.type] || 'DOC';
    const docNumber = `${prefix}-${String(nextNum).padStart(4, '0')}`;

    // Build ledger entries
    const { entries, accCogs, accInv } = previewLedgerForDocument(db, orgId, doc, lines);

    // Move stock for goods
    if (['invoice', 'pos_sale', 'bill', 'credit_note'].includes(doc.type)) {
      let totalCogsPaisa = 0n;
      for (const line of lines) {
        if (!line.product_id) continue;
        const prod = db.prepare('SELECT * FROM products WHERE id = ? AND org_id = ?').get(line.product_id, orgId);
        if (!prod || prod.kind !== 'goods') continue;

        if (doc.type === 'invoice' || doc.type === 'pos_sale') {
          let issuedCostPaisa = 0n;
          if (prod.valuation_method === 'FIFO') {
            const layers = db
              .prepare('SELECT id, qty, unit_cost_paisa FROM stock_layers WHERE org_id = ? AND product_id = ? AND qty > 0 ORDER BY id ASC')
              .all(orgId, prod.id);
            const res = fifoIssue(
              layers.map((l) => ({ id: l.id, qty: l.qty, unitCost: fromPaisa(l.unit_cost_paisa) })),
              line.qty
            );
            issuedCostPaisa = res.costPaisa;
            db.prepare('DELETE FROM stock_layers WHERE org_id = ? AND product_id = ?').run(orgId, prod.id);
            const insLayer = db.prepare(
              'INSERT INTO stock_layers (org_id, product_id, qty, unit_cost_paisa) VALUES (?, ?, ?, ?)'
            );
            for (const nl of res.layers) {
              insLayer.run(orgId, prod.id, nl.qty, Number(toPaisa(nl.unitCost)));
            }
            db.prepare('UPDATE products SET on_hand = on_hand - ?, stock_value_paisa = stock_value_paisa - ? WHERE id = ?')
              .run(line.qty, Number(issuedCostPaisa), prod.id);
          } else {
            const res = weightedAverageIssue(prod.on_hand, fromPaisa(prod.stock_value_paisa), line.qty);
            issuedCostPaisa = res.costPaisa;
            db.prepare('UPDATE products SET on_hand = ?, stock_value_paisa = ? WHERE id = ?')
              .run(res.newOnHand, Number(toPaisa(res.newValue)), prod.id);
          }
          totalCogsPaisa += issuedCostPaisa;
          db.prepare(
            'INSERT INTO stock_movements (org_id, document_id, product_id, qty_delta, cost_paisa) VALUES (?, ?, ?, ?, ?)'
          ).run(orgId, docId, prod.id, -line.qty, Number(issuedCostPaisa));
        } else if (doc.type === 'bill') {
          const lineCost = BigInt(line.line_net_paisa);
          const unitCostPaisa = line.qty > 0 ? lineCost / BigInt(Math.round(line.qty)) : 0n;
          db.prepare('INSERT INTO stock_layers (org_id, product_id, qty, unit_cost_paisa) VALUES (?, ?, ?, ?)')
            .run(orgId, prod.id, line.qty, Number(unitCostPaisa));
          db.prepare('UPDATE products SET on_hand = on_hand + ?, stock_value_paisa = stock_value_paisa + ? WHERE id = ?')
            .run(line.qty, Number(lineCost), prod.id);
          db.prepare(
            'INSERT INTO stock_movements (org_id, document_id, product_id, qty_delta, cost_paisa) VALUES (?, ?, ?, ?, ?)'
          ).run(orgId, docId, prod.id, line.qty, Number(lineCost));
        }
      }
      if (totalCogsPaisa > 0n) {
        entries.push({ accountId: accCogs.id, accountName: accCogs.name, debit: fromPaisa(totalCogsPaisa), credit: '0.00', narration: `${docNumber} COGS` });
        entries.push({ accountId: accInv.id, accountName: accInv.name, debit: '0.00', credit: fromPaisa(totalCogsPaisa), narration: `${docNumber} Inventory issue` });
      }
    }

    // Validate double-entry balance before posting
    checkBalanced(entries);

    const insLed = db.prepare(
      'INSERT INTO ledger_entries (org_id, document_id, account_id, debit_paisa, credit_paisa, narration) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const e of entries) {
      insLed.run(orgId, docId, e.accountId, Number(toPaisa(e.debit)), Number(toPaisa(e.credit)), e.narration);
    }

    // Mark document approved
    db.prepare(
      `UPDATE documents SET status = 'approved', number = ?, approved_by = ?, approved_at = datetime('now')
       WHERE id = ? AND org_id = ?`
    ).run(docNumber, userId, docId, orgId);

    // Enqueue CBMS job if e-billing enabled
    if (orgRow && orgRow.ebilling_enabled && ['invoice', 'credit_note', 'pos_sale'].includes(doc.type)) {
      db.prepare(
        `INSERT INTO cbms_jobs (org_id, document_id, state, attempts, is_realtime, last_message)
         VALUES (?, ?, 'QUEUED', 0, 1, 'Queued for IRD CBMS submission')`
      ).run(orgId, docId);
    }

    // Audit log
    db.prepare(
      'INSERT INTO audit_logs (org_id, user_id, user_name, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(orgId, userId, userName, 'APPROVE_DOCUMENT', 'document', docId, `Approved ${docNumber} (${fromPaisa(doc.total_paisa)})`);

    db.exec('COMMIT');
    return db.prepare('SELECT * FROM documents WHERE id = ?').get(docId);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function voidDocument(db, masterDb, orgId, docId, userId, reason = 'Voided by user') {
  requireOrgAccess(masterDb, userId, orgId, 'void');
  const userRow = masterDb.prepare('SELECT name FROM users WHERE id = ?').get(userId);
  const userName = userRow ? userRow.name : '';
  db.exec('BEGIN IMMEDIATE');
  try {
    const doc = db.prepare('SELECT * FROM documents WHERE id = ? AND org_id = ?').get(docId, orgId);
    if (!doc) throw Object.assign(new Error('Document not found'), { status: 404 });
    if (doc.status !== 'approved') {
      throw Object.assign(new Error('Only approved documents can be voided'), { status: 400 });
    }
    const origEntries = db
      .prepare('SELECT * FROM ledger_entries WHERE document_id = ? AND org_id = ?')
      .all(docId, orgId);
    const insLed = db.prepare(
      'INSERT INTO ledger_entries (org_id, document_id, account_id, debit_paisa, credit_paisa, narration) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const e of origEntries) {
      insLed.run(orgId, docId, e.account_id, e.credit_paisa, e.debit_paisa, `VOID REVERSAL: ${doc.number}`);
    }
    db.prepare("UPDATE documents SET status = 'void' WHERE id = ? AND org_id = ?").run(docId, orgId);
    db.prepare(
      'INSERT INTO audit_logs (org_id, user_id, user_name, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(orgId, userId, userName, 'VOID_DOCUMENT', 'document', docId, `Voided ${doc.number}: ${reason}`);
    db.exec('COMMIT');
    return db.prepare('SELECT * FROM documents WHERE id = ?').get(docId);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Algorithm 9: Monthly VAT summary + unsynced warning.
 */
function getVatSummary(db, orgId, bsMonth) {
  const docs = db
    .prepare(
      `SELECT d.*, c.name AS contact_name, c.pan AS contact_pan, j.state AS cbms_state
       FROM documents d
       LEFT JOIN contacts c ON c.id = d.contact_id
       LEFT JOIN cbms_jobs j ON j.document_id = d.id
       WHERE d.org_id = ? AND d.status = 'approved' AND substr(d.bs_date, 1, 7) = ?
       ORDER BY d.doc_date ASC, d.id ASC`
    )
    .all(orgId, bsMonth);

  let outputVat = 0n;
  let inputVat = 0n;
  const salesRegister = [];
  const purchaseRegister = [];
  const unsyncedBills = [];

  for (const d of docs) {
    if (d.type === 'invoice' || d.type === 'pos_sale') {
      outputVat += BigInt(d.vat_paisa);
      salesRegister.push(d);
      if (d.cbms_state && d.cbms_state !== 'SYNCED') unsyncedBills.push(d);
    } else if (d.type === 'credit_note') {
      outputVat -= BigInt(d.vat_paisa);
      salesRegister.push(d);
      if (d.cbms_state && d.cbms_state !== 'SYNCED') unsyncedBills.push(d);
    } else if (d.type === 'bill' || d.type === 'expense') {
      inputVat += BigInt(d.vat_paisa);
      purchaseRegister.push(d);
    } else if (d.type === 'debit_note') {
      inputVat -= BigInt(d.vat_paisa);
      purchaseRegister.push(d);
    }
  }

  const net = outputVat - inputVat;
  const payable = net > 0n ? net : 0n;
  const carryForward = net < 0n ? -net : 0n;

  return {
    bsMonth,
    outputVat: fromPaisa(outputVat),
    inputVat: fromPaisa(inputVat),
    payable: fromPaisa(payable),
    carryForward: fromPaisa(carryForward),
    unsyncedCount: unsyncedBills.length,
    unsyncedBills: unsyncedBills.map((u) => ({ id: u.id, number: u.number, state: u.cbms_state })),
    salesRegister,
    purchaseRegister,
  };
}

/**
 * Algorithm 11: HisabAI Bill Reader (data-only extraction, flags low confidence & duplicates).
 */
function scanBillWithAi(db, orgId, rawText, fileName = 'bill.jpg') {
  const cleanText = String(rawText || '').slice(0, 8000);
  const panMatch = cleanText.match(/\b(\d{9})\b/);
  const pan = panMatch ? panMatch[1] : '';
  const dateMatch = cleanText.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  const docDate = dateMatch ? dateMatch[1] : new Date().toISOString().slice(0, 10);
  const billNoMatch = cleanText.match(/(?:bill|inv|invoice|no\.?|#)\s*[:#-]?\s*([A-Za-z0-9-]+)/i);
  const billNo = billNoMatch ? billNoMatch[1] : '';

  // Match supplier by PAN first, then by name substring
  let matchedSupplier = null;
  if (pan) {
    matchedSupplier = db.prepare("SELECT * FROM contacts WHERE org_id = ? AND pan = ? AND kind IN ('supplier', 'both')").get(orgId, pan);
  }
  if (!matchedSupplier) {
    const suppliers = db.prepare("SELECT * FROM contacts WHERE org_id = ? AND kind IN ('supplier', 'both')").all(orgId);
    for (const s of suppliers) {
      if (cleanText.toLowerCase().includes(s.name.toLowerCase())) {
        matchedSupplier = s;
        break;
      }
    }
  }

  // Extract amount lines like "Paper Ream 5 x 450" or "Internet Service 2500"
  const lines = [];
  const rowRegex = /^([A-Za-z\u0900-\u097F][A-Za-z0-9\u0900-\u097F\s\-()]{2,40})\s+(\d+(?:\.\d+)?)\s*(?:x|\*)\s*(\d+(?:\.\d+)?)/gim;
  let m;
  while ((m = rowRegex.exec(cleanText)) !== null) {
    lines.push({
      description: m[1].trim(),
      qty: Number(m[2]),
      rate: Number(m[3]).toFixed(2),
      discount: '0.00',
      taxable: true,
      confidence: 0.92,
    });
  }
  if (lines.length === 0) {
    const amtMatch = cleanText.match(/(?:total|amount|rs\.?|npr)\s*[:.]?\s*([\d,]+(?:\.\d{1,2})?)/i);
    const rate = amtMatch ? amtMatch[1].replace(/,/g, '') : '1000.00';
    lines.push({
      description: `Scanned item from ${fileName}`,
      qty: 1,
      rate,
      discount: '0.00',
      taxable: true,
      confidence: 0.62,
    });
  }

  // Check duplicate
  let duplicateWarning = null;
  if (matchedSupplier && billNo) {
    const dup = db
      .prepare('SELECT id, number FROM documents WHERE org_id = ? AND contact_id = ? AND notes LIKE ?')
      .get(orgId, matchedSupplier.id, `%${billNo}%`);
    if (dup) duplicateWarning = `Possible duplicate of ${dup.number || 'Draft #' + dup.id}`;
  }

  const flaggedFields = [];
  if (!pan) flaggedFields.push({ field: 'pan', reason: '9-digit PAN not detected', confidence: 0.3 });
  if (!matchedSupplier) flaggedFields.push({ field: 'supplier', reason: 'Supplier not matched in contacts', confidence: 0.45 });
  if (lines.some((l) => l.confidence < 0.75)) {
    flaggedFields.push({ field: 'lines', reason: 'Low OCR confidence on line items — please verify', confidence: 0.62 });
  }

  return {
    fileName,
    supplierId: matchedSupplier ? matchedSupplier.id : null,
    supplierName: matchedSupplier ? matchedSupplier.name : 'Unknown Supplier',
    pan,
    docDate,
    bsDate: adToBs(docDate).formatted,
    billNo,
    lines,
    flaggedFields,
    duplicateWarning,
  };
}

/**
 * Process one CBMS job (Algorithm 8).
 */
function processCbmsJob(db, job, forcedReplyCode = null) {
  // In demo/sandbox mode, simulate IRD CBMS reply 200 unless forcedReplyCode is given
  const code = forcedReplyCode !== null ? forcedReplyCode : 200;
  const doc = db.prepare('SELECT type, number FROM documents WHERE id = ?').get(job.document_id);
  const isCreditNote = doc && doc.type === 'credit_note';
  const nextState = cbmsNextState(code, isCreditNote);
  const attempts = job.attempts + 1;

  const messages = {
    200: `Accepted by IRD CBMS (200 OK)${attempts > 1 ? ' [Delayed Sync]' : ''}`,
    100: 'The IRD did not accept your login. Your bills are safe, but they are not being sent. Update the password in IRD Sync.',
    101: isCreditNote
      ? 'CBMS Error 101: Referenced original bill does not exist on IRD.'
      : 'Already on file at IRD CBMS (101 OK).',
    102: 'CBMS Error 102: Buyer PAN or tax figure mismatch. Review bill details and re-sync.',
    103: 'CBMS Error 103: Temporary IRD gateway timeout. Will retry automatically.',
    104: 'CBMS Error 104: Invalid fiscal year or date format.',
    105: 'CBMS Error 105: Duplicate or invalid invoice sequence.',
  };

  const nextMinutes = Math.min(2 ** attempts, 60);
  db.prepare(
    `UPDATE cbms_jobs
     SET state = ?, reply_code = ?, attempts = ?, is_realtime = ?,
         last_message = ?, next_try = datetime('now', '+' || ? || ' minutes'),
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    nextState,
    code,
    attempts,
    attempts === 1 ? 1 : 0,
    messages[code] || 'Unknown CBMS response; scheduled for retry.',
    nextMinutes,
    job.id
  );

  return db.prepare('SELECT * FROM cbms_jobs WHERE id = ?').get(job.id);
}

module.exports = {
  requireOrgAccess,
  getTaxSettingsForDate,
  previewLedgerForDocument,
  approveDocument,
  voidDocument,
  getVatSummary,
  scanBillWithAi,
  processCbmsJob,
};
