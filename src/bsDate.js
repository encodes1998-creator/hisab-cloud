/**
 * Algorithm 12: Bikram Sambat (BS) <-> AD calendar conversion & Nepali fiscal year helpers.
 * Anchor: BS 2070-01-01 = AD 2013-04-14 (verified: BS 2083-04-01 = AD 2026-07-17).
 */

const BS_MONTH_DAYS = {
  2070: [31, 31, 31, 32, 31, 31, 29, 30, 30, 29, 30, 30],
  2071: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2072: [31, 32, 31, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2073: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 31],
  2074: [31, 31, 31, 32, 31, 31, 30, 29, 30, 29, 30, 30],
  2075: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2076: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30],
  2077: [31, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31],
  2078: [31, 31, 31, 32, 31, 31, 30, 29, 30, 29, 30, 30],
  2079: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2080: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30],
  2081: [31, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31],
  2082: [31, 31, 31, 32, 31, 31, 30, 29, 30, 29, 30, 30],
  2083: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2084: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30],
  2085: [31, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31],
  2086: [31, 31, 31, 32, 31, 31, 30, 29, 30, 29, 30, 30],
  2087: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2088: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30],
  2089: [31, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31],
  2090: [31, 31, 31, 32, 31, 31, 30, 29, 30, 29, 30, 30],
};

const BS_MONTH_NAMES = [
  'Baisakh', 'Jestha', 'Ashadh', 'Shrawan', 'Bhadra', 'Ashwin',
  'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra',
];

const BS_MONTH_NAMES_NE = [
  'बैशाख', 'जेठ', 'असार', 'श्रावण', 'भाद्र', 'आश्विन',
  'कार्तिक', 'मंसिर', 'पुष', 'माघ', 'फाल्गुण', 'चैत्र',
];

const ANCHOR_AD_UTC = Date.UTC(2013, 3, 14); // 2013-04-14
const ANCHOR_BS_YEAR = 2070;

function parseAdDate(adStr) {
  const [y, m, d] = adStr.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function adToBs(adStr) {
  const targetUtc = parseAdDate(adStr);
  let remainingDays = Math.round((targetUtc - ANCHOR_AD_UTC) / 86400000);
  if (remainingDays < 0) {
    throw new Error(`Date ${adStr} is before BS 2070-01-01`);
  }
  let year = ANCHOR_BS_YEAR;
  while (BS_MONTH_DAYS[year]) {
    const months = BS_MONTH_DAYS[year];
    for (let m = 0; m < 12; m++) {
      if (remainingDays < months[m]) {
        const day = remainingDays + 1;
        const mm = String(m + 1).padStart(2, '0');
        const dd = String(day).padStart(2, '0');
        return {
          year,
          month: m + 1,
          day,
          monthName: BS_MONTH_NAMES[m],
          monthNameNe: BS_MONTH_NAMES_NE[m],
          formatted: `${year}-${mm}-${dd}`,
          bsMonth: `${year}-${mm}`,
          fiscalYear: getFiscalYearFromBs(year, m + 1),
        };
      }
      remainingDays -= months[m];
    }
    year++;
  }
  throw new Error(`Date ${adStr} exceeds supported BS calendar range`);
}

function bsToAd(bsStr) {
  const [year, month, day] = bsStr.split('-').map(Number);
  if (!BS_MONTH_DAYS[year] || month < 1 || month > 12 || day < 1 || day > BS_MONTH_DAYS[year][month - 1]) {
    throw new Error(`Invalid BS date: ${bsStr}`);
  }
  let days = 0;
  for (let y = ANCHOR_BS_YEAR; y < year; y++) {
    days += BS_MONTH_DAYS[y].reduce((a, b) => a + b, 0);
  }
  for (let m = 0; m < month - 1; m++) {
    days += BS_MONTH_DAYS[year][m];
  }
  days += day - 1;
  const dt = new Date(ANCHOR_AD_UTC + days * 86400000);
  return dt.toISOString().slice(0, 10);
}

/**
 * Nepali fiscal year runs from Shrawan (month 4) to Ashadh (month 3 of next year).
 * E.g. 2083-04-01 to 2084-03-32 => "2083.084"
 */
function getFiscalYearFromBs(bsYear, bsMonth) {
  const startYear = bsMonth >= 4 ? bsYear : bsYear - 1;
  const endShort = String(startYear + 1).slice(-3).padStart(3, '0');
  return `${startYear}.${endShort}`;
}

function getFiscalYearFromAd(adStr) {
  return adToBs(adStr).fiscalYear;
}

module.exports = {
  BS_MONTH_DAYS,
  BS_MONTH_NAMES,
  BS_MONTH_NAMES_NE,
  adToBs,
  bsToAd,
  getFiscalYearFromBs,
  getFiscalYearFromAd,
};
