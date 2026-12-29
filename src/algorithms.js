const {
  toPaisa,
  fromPaisa,
  mulRate,
  proportionalShare,
  qtyTimesRate,
} = require('./money');

/**
 * Algorithm 2: Invoice totals and VAT (using exact paisa and dated VAT rate).
 * lines: [{ qty, rate, discount, taxable }]
 */
function invoiceTotals(lines, billDiscount = '0', vatRate = '0.13') {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new Error('Invoice must have at least one line');
  }
  const nets = [];
  let subtotal = 0n;
  let taxableNet = 0n;

  for (const line of lines) {
    const qty = Number(line.qty);
    const ratePaisa = toPaisa(line.rate);
    const discPaisa = toPaisa(line.discount ?? '0');
    if (!(qty > 0) || ratePaisa < 0n) {
      throw new Error('Invalid line quantity or rate');
    }
    const gross = qtyTimesRate(qty, ratePaisa);
    if (discPaisa < 0n || discPaisa > gross) {
      throw new Error('Line discount cannot exceed line amount');
    }
    const net = gross - discPaisa;
    nets.push({ net, taxable: Boolean(line.taxable) });
    subtotal += net;
    if (line.taxable) {
      taxableNet += net;
    }
  }

  const billDiscPaisa = toPaisa(billDiscount);
  if (billDiscPaisa < 0n || billDiscPaisa > subtotal) {
    throw new Error('Bill discount must be between 0 and subtotal');
  }

  const share = subtotal === 0n ? 0n : proportionalShare(billDiscPaisa, taxableNet, subtotal);
  const taxable = taxableNet - share;
  const exempt = (subtotal - taxableNet) - (billDiscPaisa - share);
  const vat = mulRate(taxable, vatRate);
  const total = taxable + exempt + vat;

  return {
    subtotal: fromPaisa(subtotal),
    taxable: fromPaisa(taxable),
    exempt: fromPaisa(exempt),
    vat: fromPaisa(vat),
    total: fromPaisa(total),
    subtotalPaisa: subtotal,
    taxablePaisa: taxable,
    exemptPaisa: exempt,
    vatPaisa: vat,
    totalPaisa: total,
  };
}

/**
 * Algorithm 3: TDS on a payment (rates loaded from dated settings).
 */
function calculateTds({
  kind,
  amountBeforeVat,
  sameContractLast10Days = '0',
  withheldOnRecent = '0',
  rates = {
    service_vat: '0.015',
    service_pan: '0.15',
    rent_entity: '0.10',
    contract: '0.015',
    dividend: '0.05',
  },
  contractFloor = '50000',
}) {
  const rate = rates[kind];
  if (!rate) throw new Error(`Unknown TDS kind: ${kind}`);
  const amtPaisa = toPaisa(amountBeforeVat);
  if (amtPaisa < 0n) throw new Error('Amount cannot be negative');

  if (kind === 'contract') {
    const recentPaisa = toPaisa(sameContractLast10Days);
    const withheldPaisa = toPaisa(withheldOnRecent);
    const floorPaisa = toPaisa(contractFloor);
    const base = amtPaisa + recentPaisa;
    if (base <= floorPaisa) {
      return '0.00';
    }
    const tdsTotal = mulRate(base, rate) - withheldPaisa;
    return fromPaisa(tdsTotal > 0n ? tdsTotal : 0n);
  }
  return fromPaisa(mulRate(amtPaisa, rate));
}

/**
 * Algorithm 4: Double-entry ledger validation & trial balance.
 * entries: [{ accountId, accountName, debit, credit }]
 */
function checkBalanced(entries) {
  let totalDr = 0n;
  let totalCr = 0n;
  for (const e of entries) {
    const dr = toPaisa(e.debit ?? '0');
    const cr = toPaisa(e.credit ?? '0');
    if (dr < 0n || cr < 0n || (dr > 0n) === (cr > 0n)) {
      throw new Error('Each ledger entry must have either a debit or a credit, not both');
    }
    totalDr += dr;
    totalCr += cr;
  }
  if (totalDr !== totalCr) {
    throw new Error(
      `Entry not balanced: Debit (${fromPaisa(totalDr)}) != Credit (${fromPaisa(totalCr)})`
    );
  }
  return { totalDebit: fromPaisa(totalDr), totalCredit: fromPaisa(totalCr) };
}

/**
 * Algorithm 5: Stock valuation — FIFO & Weighted Average.
 * layers: [{ id, qty, unitCost }] oldest first. Mutates copy and returns issued cost + updated layers.
 */
function fifoIssue(layers, qty) {
  const reqQty = Number(qty);
  if (!(reqQty > 0)) throw new Error('Issue quantity must be positive');
  const available = layers.reduce((s, l) => s + Number(l.qty), 0);
  if (available < reqQty) {
    throw new Error(`Insufficient stock: wanted ${reqQty}, available ${available}`);
  }
  let remaining = reqQty;
  let costPaisa = 0n;
  const updated = [];
  for (const layer of layers) {
    const lQty = Number(layer.qty);
    const lCostPaisa = toPaisa(layer.unitCost);
    if (remaining > 0 && lQty > 0) {
      const take = Math.min(remaining, lQty);
      costPaisa += qtyTimesRate(take, lCostPaisa);
      const left = lQty - take;
      remaining -= take;
      if (left > 0) {
        updated.push({ ...layer, qty: left });
      }
    } else if (lQty > 0) {
      updated.push({ ...layer });
    }
  }
  return { cost: fromPaisa(costPaisa), costPaisa, layers: updated };
}

function weightedAverageIssue(onHandQty, totalValue, issueQty) {
  const onHand = Number(onHandQty);
  const qty = Number(issueQty);
  const valPaisa = toPaisa(totalValue);
  if (!(qty > 0) || qty > onHand) {
    throw new Error(`Insufficient stock: wanted ${qty}, available ${onHand}`);
  }
  let costPaisa;
  if (qty === onHand) {
    costPaisa = valPaisa; // leaves no stray paisa
  } else {
    // round2(value * qty / onHand)
    const num = valPaisa * BigInt(Math.round(qty * 10000));
    const den = BigInt(Math.round(onHand * 10000));
    costPaisa = num / den;
    if ((num % den) * 2n >= den) costPaisa += 1n;
  }
  return {
    cost: fromPaisa(costPaisa),
    costPaisa,
    newOnHand: onHand - qty,
    newValue: fromPaisa(valPaisa - costPaisa),
  };
}

/**
 * Algorithm 6: Payment allocation (oldest due date first) & ageing bucket.
 */
function allocatePayment(amount, invoices) {
  let left = toPaisa(amount);
  const sorted = [...invoices].sort((a, b) => {
    if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
    return String(a.number || a.id).localeCompare(String(b.number || b.id));
  });
  const allocations = [];
  for (const inv of sorted) {
    if (left <= 0n) break;
    const duePaisa = toPaisa(inv.outstanding);
    const part = left < duePaisa ? left : duePaisa;
    if (part > 0n) {
      allocations.push({ invoiceId: inv.id, amount: fromPaisa(part), amountPaisa: part });
      left -= part;
    }
  }
  return { allocations, advance: fromPaisa(left), advancePaisa: left };
}

function ageingBucket(dueDateStr, todayStr) {
  const due = Date.parse(dueDateStr);
  const today = Date.parse(todayStr);
  const late = Math.round((today - due) / 86400000);
  if (late <= 0) return 'not due';
  if (late <= 30) return '1-30';
  if (late <= 60) return '31-60';
  if (late <= 90) return '61-90';
  return 'over 90';
}

/**
 * Algorithm 7: Bank statement matching.
 */
function matchScore(bankLine, bookLine) {
  if (toPaisa(bankLine.amount) !== toPaisa(bookLine.amount)) return 0;
  const days = Math.abs(
    Math.round((Date.parse(bankLine.date) - Date.parse(bookLine.date)) / 86400000)
  );
  let score = 60 + Math.max(0, 20 - 4 * days);
  if (
    bookLine.reference &&
    bankLine.reference &&
    bankLine.reference.toLowerCase().includes(bookLine.reference.toLowerCase())
  ) {
    score += 20;
  }
  return score;
}

function reconcileBank(bankLines, bookLines, autoThreshold = 80) {
  const free = new Set(bookLines.map((_, idx) => idx));
  const matched = [];
  const review = [];
  for (let b = 0; b < bankLines.length; b++) {
    const ranked = [];
    for (const k of free) {
      ranked.push({ score: matchScore(bankLines[b], bookLines[k]), bookIdx: k });
    }
    ranked.sort((a, c) => c.score - a.score);
    const clear =
      ranked.length > 0 &&
      ranked[0].score >= autoThreshold &&
      (ranked.length === 1 || ranked[0].score > ranked[1].score);
    if (clear) {
      matched.push({
        bankId: bankLines[b].id,
        bookId: bookLines[ranked[0].bookIdx].id,
        score: ranked[0].score,
      });
      free.delete(ranked[0].bookIdx);
    } else {
      review.push({
        bankId: bankLines[b].id,
        topCandidates: ranked.slice(0, 3).map((r) => ({
          bookId: bookLines[r.bookIdx].id,
          score: r.score,
        })),
      });
    }
  }
  return { matched, review };
}

/**
 * Algorithm 8: IRD CBMS reply code state machine.
 */
function cbmsNextState(code, creditNote = false) {
  if (code === 200 || (code === 101 && !creditNote)) return 'SYNCED';
  if (code === 100) return 'FIX_LOGIN';
  if (code === 101 || code === 102 || code === 104 || code === 105) return 'NEEDS_REVIEW';
  return 'RETRY';
}

module.exports = {
  invoiceTotals,
  calculateTds,
  checkBalanced,
  fifoIssue,
  weightedAverageIssue,
  allocatePayment,
  ageingBucket,
  matchScore,
  reconcileBank,
  cbmsNextState,
};
