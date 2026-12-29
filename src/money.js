/**
 * Exact decimal money arithmetic using BigInt paisa (1 NPR = 100 paisa).
 * Never uses IEEE 754 floating-point for monetary values.
 */

function toPaisa(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Invalid money value');
    return toPaisa(value.toFixed(2));
  }
  const str = String(value ?? '0').trim().replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(str)) {
    throw new Error(`Invalid decimal money string: ${value}`);
  }
  const neg = str.startsWith('-');
  const clean = neg ? str.slice(1) : str;
  const [whole, frac = ''] = clean.split('.');
  const padded = (frac + '000').slice(0, 3);
  let paisa = BigInt(whole) * 100n + BigInt(padded.slice(0, 2));
  // ROUND_HALF_UP on 3rd decimal digit
  if (Number(padded[2]) >= 5) {
    paisa += 1n;
  }
  return neg ? -paisa : paisa;
}

function fromPaisa(paisa) {
  const p = BigInt(paisa);
  const neg = p < 0n;
  const abs = neg ? -p : p;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

function fromPaisaNumber(paisa) {
  return Number(fromPaisa(paisa));
}

/**
 * Multiply paisa by a decimal rate string (e.g. "0.13", "0.015") with ROUND_HALF_UP.
 */
function mulRate(paisa, rateStr) {
  const p = BigInt(paisa);
  const neg = p < 0n;
  const abs = neg ? -p : p;
  const rStr = String(rateStr).trim();
  const [rWhole, rFrac = ''] = rStr.split('.');
  const scale = BigInt(10 ** rFrac.length);
  const rateScaled = BigInt(rWhole + rFrac);
  const numerator = abs * rateScaled;
  let result = numerator / scale;
  const remainder = numerator % scale;
  if (remainder * 2n >= scale) {
    result += 1n;
  }
  return neg ? -result : result;
}

/**
 * Proportional share: round2(total * part / whole) with ROUND_HALF_UP.
 */
function proportionalShare(totalPaisa, partPaisa, wholePaisa) {
  const total = BigInt(totalPaisa);
  const part = BigInt(partPaisa);
  const whole = BigInt(wholePaisa);
  if (whole === 0n) return 0n;
  const num = total * part;
  let res = num / whole;
  const rem = num % whole;
  if (rem * 2n >= whole) {
    res += 1n;
  }
  return res;
}

/**
 * Multiply quantity (number/decimal) * ratePaisa with ROUND_HALF_UP.
 */
function qtyTimesRate(qty, ratePaisa) {
  const qStr = String(qty).trim();
  if (!/^\d+(\.\d+)?$/.test(qStr)) throw new Error(`Invalid quantity: ${qty}`);
  const [qWhole, qFrac = ''] = qStr.split('.');
  const scale = BigInt(10 ** qFrac.length);
  const qScaled = BigInt(qWhole + qFrac);
  const num = qScaled * BigInt(ratePaisa);
  let res = num / scale;
  const rem = num % scale;
  if (rem * 2n >= scale) {
    res += 1n;
  }
  return res;
}

function formatNPR(paisa, devanagari = false) {
  const str = fromPaisa(paisa);
  const neg = str.startsWith('-');
  const [intPart, decPart] = (neg ? str.slice(1) : str).split('.');
  // Nepali/Indian comma grouping: 1,23,45,678.00
  let formattedInt = intPart;
  if (intPart.length > 3) {
    const last3 = intPart.slice(-3);
    const rest = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    formattedInt = `${rest},${last3}`;
  }
  const out = `${neg ? '-' : ''}Rs ${formattedInt}.${decPart}`;
  return devanagari ? toDevanagari(out) : out;
}

const DEVANAGARI_DIGITS = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];
function toDevanagari(str) {
  return String(str).replace(/\d/g, (d) => DEVANAGARI_DIGITS[Number(d)]);
}

module.exports = {
  toPaisa,
  fromPaisa,
  fromPaisaNumber,
  mulRate,
  proportionalShare,
  qtyTimesRate,
  formatNPR,
  toDevanagari,
};
