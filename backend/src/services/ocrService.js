const fs = require('fs');
const pdfParse = require('pdf-parse');
const { verifyPdfMagicBytes } = require('../middleware/uploadMiddleware');

const MONTHS_MAP = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

const KNOWN_BRANDS = [
  'Apple', 'Samsung', 'LG', 'Sony', 'Dell', 'HP', 'Lenovo', 'Asus', 'Acer', 'MSI',
  'Daikin', 'Whirlpool', 'Bosch', 'Philips', 'Xiaomi', 'Redmi', 'OnePlus', 'Realme', 'Vivo', 'Oppo',
  'Nothing', 'Motorola', 'Google', 'Microsoft', 'Honda', 'Hyundai', 'Maruti', 'Suzuki', 'Tata', 'Mahindra',
  'TVS', 'Bajaj', 'Royal Enfield', 'Yamaha', 'Kia', 'Toyota', 'Godrej', 'Voltas', 'IFB', 'Panasonic',
  'Haier', 'Blue Star', 'Carrier', 'Hitachi', 'Canon', 'Nikon', 'Epson', 'Brother', 'Dyson', 'JBL', 'boAt',
  'Prestige', 'Havells', 'Crompton', 'Orient', 'Eureka Forbes', 'Aquaguard', 'Kent', 'Livpure',
];

const GENERIC_HEADINGS = /^(tax\s+invoice|invoice|receipt|bill|cash\s+memo|proforma\s+invoice|payment\s+receipt|gst\s+invoice|warranty\s+card|warranty\s+certificate|service\s+invoice|service\s+report|job\s+card|original\s+for\s+recipient|customer\s+copy)$/i;

const DOB_KEYWORDS = /\b(?:d\.?\s*o\.?\s*b\.?|date\s*of\s*birth|birth\s*date|born\s*on)\b/i;

const EXPIRY_KEYWORDS =
  /(expir|exp\.?\s*(?:date|dt|on)?\b|valid\s*(?:up\s*to|upto|until|till|thru|through|to|for)|validity|good\s*thru|best\s*before|use\s*by|due\s*(?:date|dt|on|by)|last\s*date|end\s*date|ends\s*on|closing\s*date|renew(?:al)?(?:\s*(?:date|dt|by|on|before|due))?|active\s*(?:till|until|up\s*to|upto)|period\s*(?:to|end|ending)|policy\s*end|cover(?:age)?\s*(?:end|till|until|up\s*to|upto)|maturity\s*date|terminate|termination|lapse|next\s*due|pay\s*by|payable\s*by|to\s*date|valid\s*date|\b(?:till|until|upto|up\s*to|thru)\b)/i;

const ISSUE_KEYWORDS =
  /(valid\s*from|effective\s*(?:date|dt|from)?|start\s*date|starts?\s*(?:on|from)|issue|issued|\bd\.?\s*o\.?\s*i\.?\b|date\s*of\s*issue|commence|inception|registration\s*date|reg\.?\s*date|date\s*of\s*reg|enrolled|purchase\s*date|bought|order\s*date|invoice\s*date|bill\s*date|receipt\s*date|payment\s*date|transaction\s*date|paid\s*on|generated\s*on|printed\s*on|created|dated|from\s*date|period\s*from|policy\s*start|\bdate\b)/i;

function createValidUtcDate(year, monthIndex, day) {
  const y = Number(year);
  const m = Number(monthIndex);
  const d = Number(day);
  if (y < 1950 || y > 2100 || m < 0 || m > 11 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m ||
    date.getUTCDate() !== d
  ) {
    return null;
  }
  return date;
}

function expandTwoDigitYear(yy) {
  const n = Number(yy);
  if (!Number.isFinite(n) || n < 0 || n > 99) return null;
  return n <= 69 ? 2000 + n : 1900 + n;
}

function lastDayOfMonthUtc(year, monthIndex) {
  const y = Number(year);
  const m = Number(monthIndex);
  if (y < 1950 || y > 2100 || m < 0 || m > 11) return null;
  return new Date(Date.UTC(y, m + 1, 0));
}

function toIsoDate(date) {
  return date instanceof Date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

function startOfTodayUtc() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Cleans common OCR recognition noise inside date expressions (e.g. "O5 / 12 / 2O28",
 * "15th Aug 2027", unicode dashes, spaces around slashes) without altering normal prose.
 */
function normalizeOcrTextForDates(text) {
  if (!text || typeof text !== 'string') return '';

  let normalized = text
    .replace(/\r/g, '\n')
    .replace(/[–—―−]/g, '-');

  // Separate glued PDF/HTML two-column labels from dates (e.g. "Start dateJune 29, 2025" -> "Start date June 29, 2025")
  normalized = normalized
    .replace(
      /([a-z:])((?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?=[\s.,\-/]+\d))/g,
      '$1 $2'
    )
    .replace(/([A-Za-z:])(\d{1,4}[-/.]\d{1,2}[-/.]\d{2,4}\b)/g, '$1 $2');

  // Fix common OCR digit confusions ONLY inside numeric date-like patterns (e.g. O5/12/2O28, l2-06-2027)
  normalized = normalized.replace(
    /(?<![A-Za-z0-9])([0-9OoIl]{1,4})\s*([/.\-])\s*([0-9OoIl]{1,2})\s*\2\s*([0-9OoIl]{2,4})(?![A-Za-z0-9])/g,
    (full, p1, sep, p2, p3) => {
      const fixDigits = (s) => s.replace(/[Oo]/g, '0').replace(/[Il]/g, '1');
      const d1 = fixDigits(p1);
      const d2 = fixDigits(p2);
      const d3 = fixDigits(p3);
      if (/^\d{1,4}$/.test(d1) && /^\d{1,2}$/.test(d2) && /^\d{2,4}$/.test(d3)) {
        return `${d1}${sep}${d2}${sep}${d3}`;
      }
      return full;
    }
  );

  // Fix spaces around separators in purely numeric dates: "15 / 06 / 2028" -> "15/06/2028"
  normalized = normalized.replace(
    /\b(\d{1,4})\s*([/.\-])\s*(\d{1,2})\s*\2\s*(\d{2,4})\b/g,
    '$1$2$3$2$4'
  );

  // Strip ordinal suffixes before/after month names: "15th Aug 2028" -> "15 Aug 2028"
  normalized = normalized.replace(/\b(0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)\b/gi, '$1');

  // Common scanned OCR month typos
  normalized = normalized
    .replace(/\b0ct\b/gi, 'Oct')
    .replace(/\bJau\b/gi, 'Jan')
    .replace(/\bFeh\b/gi, 'Feb');

  return normalized;
}

/**
 * Computes line context around a regex match, including the previous non-empty line
 * so vertical card/form layouts ("VALIDITY\n14/06/2035") are matched accurately.
 */
function buildMatchContext(text, matchIndex, matchLength) {
  const prevNewline = text.lastIndexOf('\n', matchIndex);
  const nextNewline = text.indexOf('\n', matchIndex + matchLength);
  const lineStart = prevNewline === -1 ? 0 : prevNewline + 1;
  const lineEnd = nextNewline === -1 ? text.length : nextNewline;

  const beforeDateOnLine = text
    .slice(Math.max(lineStart, matchIndex - 65), matchIndex)
    .replace(/\s+/g, ' ')
    .trim();
  const fullLineContext = text.slice(lineStart, lineEnd).replace(/\s+/g, ' ').trim();

  // Look back for the nearest non-empty line above the current line
  let prevLine = '';
  let cursor = lineStart - 1;
  while (cursor > 0) {
    const prevBreak = text.lastIndexOf('\n', cursor - 1);
    const candidate = text.slice(prevBreak === -1 ? 0 : prevBreak + 1, cursor).replace(/\s+/g, ' ').trim();
    if (candidate) {
      prevLine = candidate;
      break;
    }
    cursor = prevBreak;
  }

  // Only include prevLine in combined context when the same-line text before the date has no words
  const hasSameLineLabel = /[a-z]{2,}/i.test(beforeDateOnLine);
  const effectiveContext = hasSameLineLabel
    ? beforeDateOnLine
    : [prevLine, beforeDateOnLine].filter(Boolean).join(' ').trim() || fullLineContext;

  return {
    before: beforeDateOnLine.toLowerCase(),
    context: effectiveContext.toLowerCase(),
    line: fullLineContext.toLowerCase(),
    prevLine: prevLine.toLowerCase(),
    labelSnippet: (beforeDateOnLine || prevLine || fullLineContext).slice(0, 48),
  };
}

/**
 * Finds date expressions inside extracted PDF / OCR text along with surrounding context lines.
 * Supports DD/MM/YYYY, YYYY-MM-DD, MM/DD/YYYY, DD/MM/YY, DD Mon YYYY, Mon DD YYYY,
 * and month-year validity dates (e.g. "Valid Thru: 08/2029" or "Validity: Dec 2028").
 */
function extractDatesFromText(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return [];

  const text = normalizeOcrTextForDates(rawInput);
  const matches = [];
  const coveredRanges = [];

  const isRangeCovered = (start, end) =>
    coveredRanges.some((r) => start < r.end && end > r.start);

  const registerMatch = (match, date, { precision = 'day' } = {}) => {
    if (!date) return;
    const start = match.index;
    const end = start + match[0].length;
    if (isRangeCovered(start, end)) return;

    coveredRanges.push({ start, end });
    const ctx = buildMatchContext(text, start, match[0].length);
    const isDob = DOB_KEYWORDS.test(ctx.context) || DOB_KEYWORDS.test(ctx.line);

    matches.push({
      raw: match[0],
      date,
      iso: date.toISOString().slice(0, 10),
      index: start,
      endIndex: end,
      precision,
      isDob,
      before: ctx.before,
      context: ctx.context,
      line: ctx.line,
      prevLine: ctx.prevLine,
      labelSnippet: ctx.labelSnippet,
    });
  };

  const monthNames =
    'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';

  const fullDatePatterns = [
    // 1. YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
    {
      regex: /\b(20\d{2}|19\d{2})[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])\b/g,
      parse: (m) => createValidUtcDate(m[1], Number(m[2]) - 1, m[3]),
    },
    // 2. DD/MM/YYYY or MM/DD/YYYY (defaults to DD/MM/YYYY for Indian docs; falls back to MM/DD/YYYY if middle > 12)
    {
      regex: /\b(0?[1-9]|[12]\d|3[01])[-/.](0?[1-9]|[12]\d|3[01])[-/.](20\d{2}|19\d{2})\b/g,
      parse: (m) => {
        const a = Number(m[1]);
        const b = Number(m[2]);
        const y = Number(m[3]);
        if (b >= 1 && b <= 12) return createValidUtcDate(y, b - 1, a);
        if (a >= 1 && a <= 12 && b >= 13 && b <= 31) return createValidUtcDate(y, a - 1, b);
        return null;
      },
    },
    // 3. DD Mon YYYY / DD-Mon-YYYY (e.g. 15 Aug 2028, 15-Aug-2028, 15 August, 2028)
    {
      regex: new RegExp(`\\b(0?[1-9]|[12]\\d|3[01])[\\s,\\-/.]+(${monthNames})[.,\\s\\-/.]+(20\\d{2}|19\\d{2})\\b`, 'gi'),
      parse: (m) => createValidUtcDate(m[3], MONTHS_MAP[m[2].toLowerCase()], m[1]),
    },
    // 4. Mon DD, YYYY / Mon-DD-YYYY (e.g. Aug 15, 2028)
    {
      regex: new RegExp(`\\b(${monthNames})[.,\\s\\-/.]+(0?[1-9]|[12]\\d|3[01])[\\s,\\-/.]+(20\\d{2}|19\\d{2})\\b`, 'gi'),
      parse: (m) => createValidUtcDate(m[3], MONTHS_MAP[m[1].toLowerCase()], m[2]),
    },
    // 5. DD/MM/YY or DD-MM-YY (2-digit year, e.g. 15/06/28 or 31-12-27)
    {
      regex: /(?<![0-9/.\-])(0?[1-9]|[12]\d|3[01])[-/.](0?[1-9]|[12]\d|3[01])[-/.](\d{2})(?![0-9/.\-])/g,
      parse: (m) => {
        const a = Number(m[1]);
        const b = Number(m[2]);
        const y = expandTwoDigitYear(m[3]);
        if (!y) return null;
        if (b >= 1 && b <= 12) return createValidUtcDate(y, b - 1, a);
        if (a >= 1 && a <= 12 && b >= 13 && b <= 31) return createValidUtcDate(y, a - 1, b);
        return null;
      },
    },
    // 6. DD Mon YY (e.g. 15 Aug 28)
    {
      regex: new RegExp(`\\b(0?[1-9]|[12]\\d|3[01])[\\s,\\-/.]+(${monthNames})[.,\\s\\-/.]+(\\d{2})(?!\\d)`, 'gi'),
      parse: (m) => {
        const y = expandTwoDigitYear(m[3]);
        return y ? createValidUtcDate(y, MONTHS_MAP[m[2].toLowerCase()], m[1]) : null;
      },
    },
  ];

  for (const { regex, parse } of fullDatePatterns) {
    let match;
    while ((match = regex.exec(text)) !== null) {
      const date = parse(match);
      registerMatch(match, date, { precision: 'day' });
    }
  }

  // 7. Month + 4-digit Year (e.g. "Validity: Dec 2028", "Valid Thru: 08/2029", "May 2027")
  const monthYearWordRegex = new RegExp(`\\b(${monthNames})[.,\\s\\-/.]+(20\\d{2}|19\\d{2})\\b`, 'gi');
  let myMatch;
  while ((myMatch = monthYearWordRegex.exec(text)) !== null) {
    if (isRangeCovered(myMatch.index, myMatch.index + myMatch[0].length)) continue;
    const mIdx = MONTHS_MAP[myMatch[1].toLowerCase()];
    const y = Number(myMatch[2]);
    const ctx = buildMatchContext(text, myMatch.index, myMatch[0].length);
    const isStart = ISSUE_KEYWORDS.test(ctx.context) && !EXPIRY_KEYWORDS.test(ctx.context);
    const date = isStart ? createValidUtcDate(y, mIdx, 1) : lastDayOfMonthUtc(y, mIdx);
    registerMatch(myMatch, date, { precision: 'month' });
  }

  // 8. Numeric MM/YYYY (e.g. "08/2029" or "Valid Upto 12-2028")
  const mmYyyyRegex = /(?<![0-9/.\-])(0?[1-9]|1[0-2])[/\-](20\d{2}|19\d{2})(?![0-9/.\-])/g;
  let mmMatch;
  while ((mmMatch = mmYyyyRegex.exec(text)) !== null) {
    if (isRangeCovered(mmMatch.index, mmMatch.index + mmMatch[0].length)) continue;
    const mIdx = Number(mmMatch[1]) - 1;
    const y = Number(mmMatch[2]);
    const ctx = buildMatchContext(text, mmMatch.index, mmMatch[0].length);
    const isStart = ISSUE_KEYWORDS.test(ctx.context) && !EXPIRY_KEYWORDS.test(ctx.context);
    const date = isStart ? createValidUtcDate(y, mIdx, 1) : lastDayOfMonthUtc(y, mIdx);
    registerMatch(mmMatch, date, { precision: 'month' });
  }

  // Sort matches in document reading order
  matches.sort((a, b) => a.index - b.index);
  return matches;
}

/**
 * Detects explicit date ranges such as "01/04/2025 to 31/03/2028" or "15-06-2024 - 14-06-2029".
 */
function findDateRangePair(text, dateMatches) {
  if (!dateMatches || dateMatches.length < 2) return null;
  const normalized = normalizeOcrTextForDates(text);
  for (let i = 0; i < dateMatches.length - 1; i += 1) {
    const first = dateMatches[i];
    const second = dateMatches[i + 1];
    if (first.isDob || second.isDob) continue;
    const between = normalized.slice(first.endIndex, second.index).trim();
    if (/^(?:to|till|until|upto|up\s*to|thru|through|\-|–|—|and)$/i.test(between)) {
      if (second.date.getTime() >= first.date.getTime()) {
        return { start: first.date, end: second.date };
      }
    }
  }
  return null;
}

/**
 * Extracts a labeled text value on the same line, e.g. "Product Name: MacBook Air M3".
 */
function extractLabeledValue(lines, labelRegex) {
  for (const line of lines) {
    const match = line.match(labelRegex);
    if (match && match[1]) {
      const val = match[1].replace(/^[\s:–—-]+/, '').trim();
      if (val.length >= 2 && val.length <= 120) {
        return val;
      }
    }
  }
  return null;
}

/**
 * Picks the best meaningful title line from extracted lines, skipping generic labels like "TAX INVOICE".
 */
function pickHeadingLine(lines) {
  for (const line of lines.slice(0, 6)) {
    const cleaned = line.replace(/\s+/g, ' ').trim();
    if (cleaned.length < 3 || cleaned.length > 90) continue;
    if (GENERIC_HEADINGS.test(cleaned)) continue;
    if (/^\d[\d\s/.-]+$/.test(cleaned)) continue;
    return cleaned;
  }
  return lines[0] || null;
}

/**
 * Extracts the most likely payable/paid monetary amount from bill or service PDF text.
 */
function extractAmountFromText(text) {
  if (!text || typeof text !== 'string') return null;

  const lines = text
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const highPriorityLabel =
    /(grand\s*total|net\s*payable|net\s*amount|net\s*total|total\s*amount\s*due|amount\s*payable|total\s*payable|bill\s*amount|bill\s*total|invoice\s*total|amount\s*paid|received\s*amount|amount\s*received|gross\s*sale\s*value|total\s*due|total\s*charges|final\s*amount|amount\s*due|total\s*value)/i;
  const mediumPriorityLabel = /(total|payable|amount|charges|fee|subtotal|paid)/i;
  const excludeLineLabel =
    /(balance\s*(?:paid|due|returned|change)|change\s*due|discount|disc\b|qty\b|quantity|items\b|cgst|sgst|igst|cess|gst\s*\d|tax\s*summary|mrp\b|savings?\b)/i;
  const amountPattern =
    /(?:₹|rs\.?|inr|\$)?\s*(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d{1,7}(?:\.\d{1,2})?)(?!\s*%)/gi;

  const parseAmountsOnLine = (rawLine, hasCurrency) => {
    const sanitized = rawLine
      .replace(/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/g, ' ')
      .replace(/\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/g, ' ')
      .replace(/\b\d+(?:\.\d+)?\s*%/g, ' ')
      .replace(/\b\d{10,}\b/g, ' ');

    const found = [];
    let m;
    amountPattern.lastIndex = 0;
    while ((m = amountPattern.exec(sanitized)) !== null) {
      const num = Number(m[1].replace(/,/g, ''));
      if (!Number.isFinite(num) || num <= 0 || num > 10000000) continue;
      if (!hasCurrency && Number.isInteger(num) && num >= 1990 && num <= 2040 && !m[0].includes('.')) {
        continue;
      }
      found.push({ amount: num, hasDecimal: m[0].includes('.') });
    }
    return found;
  };

  const isStandaloneAmountLine = (rawLine) => {
    const stripped = rawLine.replace(/^(?:₹|rs\.?|inr|\$)\s*/i, '').trim();
    return /^\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?$|^\d{1,7}(?:\.\d{1,2})?$/.test(stripped);
  };

  const parseStandaloneAmount = (rawLine) => {
    const stripped = rawLine.replace(/^(?:₹|rs\.?|inr|\$)\s*/i, '').replace(/,/g, '').trim();
    const num = Number(stripped);
    return Number.isFinite(num) && num > 0 && num <= 10000000 ? num : null;
  };

  const candidates = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const isHigh = highPriorityLabel.test(line);
    const isMedium = mediumPriorityLabel.test(line);
    const isExcluded = excludeLineLabel.test(line);
    const hasCurrency = /(₹|\brs\.?\b|\binr\b)/i.test(line);

    if (!isHigh && !isMedium && !hasCurrency) continue;
    if (isExcluded && !isHigh) continue;

    // 1. Check numbers on the exact same line (highest confidence)
    const sameLineNums = parseAmountsOnLine(line, hasCurrency);
    if (sameLineNums.length > 0) {
      for (const item of sameLineNums) {
        let score = 0;
        if (isHigh) score += 110;
        else if (isMedium) score += 50;
        if (hasCurrency) score += 35;
        if (item.hasDecimal) score += 12;
        if (/net\s*payable|grand\s*total|total\s*payable|amount\s*payable/i.test(line)) score += 20;
        candidates.push({ amount: item.amount, score });
      }
      continue;
    }

    // 2. Multi-line / split two-column thermal receipt support:
    //    (a) Direct next-line value, e.g. "Amount:\n596.00" or "Net Payable :\n596.00"
    if (i + 1 < lines.length && isStandaloneAmountLine(lines[i + 1])) {
      const nextNum = parseStandaloneAmount(lines[i + 1]);
      if (nextNum !== null) {
        let score = isHigh ? 95 : 48;
        if (lines[i + 1].includes('.')) score += 12;
        if (/net\s*payable|grand\s*total|total\s*payable|amount\s*payable/i.test(line)) score += 18;
        candidates.push({ amount: nextNum, score });
      }
      continue;
    }

    //    (b) Stacked column block, e.g. 5 label lines ("Gross sale value :", "Tax :", "Net Payable :", ...)
    //        followed by 5 standalone amount lines ("596.00", "80.56", "596.00", ...)
    let labelBlockEnd = i;
    while (
      labelBlockEnd < lines.length &&
      labelBlockEnd - i < 8 &&
      !isStandaloneAmountLine(lines[labelBlockEnd]) &&
      parseAmountsOnLine(lines[labelBlockEnd], false).length === 0
    ) {
      labelBlockEnd += 1;
    }
    if (labelBlockEnd > i && labelBlockEnd < lines.length && isStandaloneAmountLine(lines[labelBlockEnd])) {
      // Find start of this contiguous label block above i
      let labelBlockStart = i;
      while (
        labelBlockStart > 0 &&
        i - labelBlockStart < 8 &&
        !isStandaloneAmountLine(lines[labelBlockStart - 1]) &&
        parseAmountsOnLine(lines[labelBlockStart - 1], false).length === 0 &&
        /[:\-]$|total|payable|amount|tax|gross|net|balance|value|paid|charges/i.test(lines[labelBlockStart - 1])
      ) {
        labelBlockStart -= 1;
      }
      const offsetInBlock = i - labelBlockStart;
      const pairedIdx = labelBlockEnd + offsetInBlock;
      if (pairedIdx < lines.length && isStandaloneAmountLine(lines[pairedIdx])) {
        const pairedNum = parseStandaloneAmount(lines[pairedIdx]);
        if (pairedNum !== null) {
          let score = isHigh ? 92 : 45;
          if (lines[pairedIdx].includes('.')) score += 12;
          if (/net\s*payable|grand\s*total|total\s*payable|amount\s*payable/i.test(line)) score += 18;
          candidates.push({ amount: pairedNum, score });
        }
      }
    }
  }

  // 3. Final fallback for receipts whose total label was obscured/split:
  //    pick the largest reasonable decimal monetary figure (excluding percentages/qty/tax-rate lines)
  if (!candidates.length) {
    for (const line of lines) {
      if (excludeLineLabel.test(line)) continue;
      const decimalPattern = /(?:^|\s)(?:₹|rs\.?|inr|\$)?\s*(\d{1,3}(?:,\d{2,3})*\.\d{2}|\d{1,6}\.\d{2})(?=$|\s)/gi;
      let dm;
      while ((dm = decimalPattern.exec(line)) !== null) {
        const num = Number(dm[1].replace(/,/g, ''));
        if (Number.isFinite(num) && num >= 1 && num <= 10000000) {
          candidates.push({ amount: num, score: 20 });
        }
      }
    }
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score || b.amount - a.amount);
  return candidates[0].amount;
}

function guessBillCategory(text) {
  const lower = String(text || '').toLowerCase();
  if (/(bescom|hescom|mescom|gescom|cescom|tata\s*power|adani\s*electricity|electricity|power\s*bill|\bkwh\b|units\s*consumed)/i.test(lower)) {
    return 'Electricity';
  }
  if (/(bwssb|water\s*supply|water\s*bill|sewerage|jal\s*board|water\s*charges)/i.test(lower)) {
    return 'Water';
  }
  if (/(airtel|\bjio\b|\bvi\b|vodafone|bsnl|act\s*fibernet|broadband|fiber|internet|postpaid|mobile\s*bill|telecom|\bwifi\b)/i.test(lower)) {
    return 'Internet & Phone';
  }
  if (/(indane|bharat\s*gas|hp\s*gas|piped\s*gas|\blpg\b|\bpng\b|gas\s*bill|cylinder)/i.test(lower)) {
    return 'Gas';
  }
  if (/(credit\s*card|card\s*statement|minimum\s*amount\s*due|statement\s*balance)/i.test(lower)) {
    return 'Credit Card';
  }
  if (/(\binsurance\b|policy\s*premium|\blic\b|health\s*plan|renewal\s*premium)/i.test(lower)) {
    return 'Insurance';
  }
  if (/(\brent\b|house\s*rent|\blease\b|\bmortgage\b|\bemi\b|maintenance\s*rent)/i.test(lower)) {
    return 'Rent / Mortgage';
  }
  if (/(netflix|spotify|amazon\s*prime|hotstar|youtube\s*premium|subscription|membership|plan\s*renewal)/i.test(lower)) {
    return 'Subscription';
  }
  if (/(hospital|clinic|pharmacy|diagnostic|medical|lab\s*bill|healthcare)/i.test(lower)) {
    return 'Healthcare';
  }
  return 'Others';
}

function guessWarrantyBrand(text, lines) {
  const labeled = extractLabeledValue(lines, /^(?:brand|manufacturer|make|company)\s*[:\-–]\s*(.+)$/i);
  if (labeled) return labeled;
  for (const brand of KNOWN_BRANDS) {
    const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(text)) {
      return brand;
    }
  }
  return null;
}

function guessWarrantyCategory(text) {
  const lower = String(text || '').toLowerCase();
  if (/(car|bike|scooter|activa|motorcycle|vehicle|tyre|battery|automotive|chassis|engine)/i.test(lower)) {
    return 'Automotive';
  }
  if (/(refrigerator|fridge|washing\s*machine|air\s*conditioner|\bac\b|microwave|dishwasher|geyser|purifier|chimney|appliance|mixer|grinder)/i.test(lower)) {
    return 'Home Appliances';
  }
  if (/(earbuds|smartwatch|watch|headphones|speaker|power\s*bank|mouse|keyboard|gadget|fitness\s*band|airpods)/i.test(lower)) {
    return 'Gadgets';
  }
  if (/(sofa|chair|table|bed|mattress|wardrobe|desk|furniture|cabinet)/i.test(lower)) {
    return 'Furniture';
  }
  if (/(laptop|macbook|phone|iphone|smartphone|tablet|ipad|tv|television|monitor|camera|printer|router|electronics)/i.test(lower)) {
    return 'Electronics';
  }
  return 'Others';
}

function computeEndDateFromWarrantyDuration(startDate, text) {
  if (!(startDate instanceof Date) || Number.isNaN(startDate.getTime()) || !text) return null;

  const yearMatch =
    text.match(/\b(\d{1,2})\s*(?:year|yr)s?\s*(?:limited\s+|standard\s+|manufacturer\s+|extended\s+)?(?:warranty|validity)\b/i) ||
    text.match(/\b(?:warranty|validity)(?:\s*period|\s*duration|\s*coverage)?\s*[:\-–]?\s*(\d{1,2})\s*(?:year|yr)s?\b/i);
  if (yearMatch) {
    const years = Number(yearMatch[1]);
    if (years >= 1 && years <= 25) {
      const end = new Date(Date.UTC(startDate.getUTCFullYear() + years, startDate.getUTCMonth(), startDate.getUTCDate()));
      end.setUTCDate(end.getUTCDate() - 1);
      return end;
    }
  }

  const monthMatch =
    text.match(/\b(\d{1,2})\s*(?:month|mo)s?\s*(?:limited\s+|standard\s+|manufacturer\s+)?(?:warranty|validity)\b/i) ||
    text.match(/\b(?:warranty|validity)(?:\s*period|\s*duration|\s*coverage)?\s*[:\-–]?\s*(\d{1,2})\s*(?:month|mo)s?\b/i);
  if (monthMatch) {
    const months = Number(monthMatch[1]);
    if (months >= 1 && months <= 120) {
      const end = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth() + months, startDate.getUTCDate()));
      end.setUTCDate(end.getUTCDate() - 1);
      return end;
    }
  }

  return null;
}

/**
 * Classifies extracted text into candidate document name, issue date, and expiry date.
 * Works with wide synonym labels ("Validity", "Valid Thru", "Due On", "Renew By", etc.)
 * AND automatically extracts dates even when NO matching label words exist on the page.
 */
function analyzeExtractedText(rawText, method = 'pdf-parse') {
  const cleaned = String(rawText || '').replace(/\r/g, '\n').trim();
  const dateMatches = extractDatesFromText(cleaned);

  // Even a very short scan (e.g. "Valid 20/08/2028") should succeed if it contains a valid date!
  if (cleaned.length < 15 && dateMatches.length === 0) {
    return {
      status: 'no_text_detected',
      method,
      detectedDocumentName: null,
      detectedIssueDate: null,
      detectedExpiryDate: null,
      detectedDates: [],
      detectedDateDetails: [],
      textPreview: '',
      message:
        'No selectable text was found in this PDF. It appears to be a scanned/image-only PDF. ' +
        'Scanned PDFs require an image OCR scan (or manual entry below).',
    };
  }

  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 3 && l.length <= 120);

  const detectedDocumentName = pickHeadingLine(lines);

  let detectedExpiryDate = null;
  let detectedIssueDate = null;
  let matchedByKeyword = false;

  // 1. Check explicit date ranges first (e.g., "01/04/2025 to 31/03/2028")
  const rangePair = findDateRangePair(cleaned, dateMatches);
  if (rangePair) {
    detectedIssueDate = rangePair.start;
    detectedExpiryDate = rangePair.end;
    matchedByKeyword = true;
  }

  // 2. Match expanded issue / expiry / validity synonyms (same line OR label on previous line)
  const nonDobMatches = dateMatches.filter((m) => !m.isDob);
  const workingMatches = nonDobMatches.length > 0 ? nonDobMatches : dateMatches;

  for (const m of workingMatches) {
    const isExplicitStart = /(valid\s*from|effective\s*from|start\s*date|from\s*date|period\s*from|date\s*of\s*issue|issue\s*date)/i.test(
      m.context
    );
    const hasExpiryCue = !isExplicitStart && EXPIRY_KEYWORDS.test(m.context);
    const hasIssueCue = ISSUE_KEYWORDS.test(m.context);

    if (!detectedExpiryDate && hasExpiryCue) {
      detectedExpiryDate = m.date;
      matchedByKeyword = true;
    } else if (!detectedIssueDate && hasIssueCue) {
      detectedIssueDate = m.date;
      matchedByKeyword = true;
    }
  }

  // Deduplicate and sort candidate dates chronologically
  const uniqueAllMap = new Map();
  for (const m of dateMatches) {
    if (!uniqueAllMap.has(m.iso)) {
      uniqueAllMap.set(m.iso, m);
    }
  }
  const uniqueAllSorted = Array.from(uniqueAllMap.values()).sort(
    (a, b) => a.date.getTime() - b.date.getTime()
  );

  const uniqueCandidateDates = Array.from(
    new Map(workingMatches.map((m) => [m.iso, m.date])).values()
  ).sort((a, b) => a.getTime() - b.getTime());

  // 3. Label-independent smart chronological fallback (works even if NO label words match!)
  if (uniqueCandidateDates.length >= 2) {
    if (!detectedIssueDate) {
      const earliest = uniqueCandidateDates[0];
      if (!detectedExpiryDate || earliest.getTime() < detectedExpiryDate.getTime()) {
        detectedIssueDate = earliest;
      }
    }
    if (!detectedExpiryDate) {
      const latest = uniqueCandidateDates[uniqueCandidateDates.length - 1];
      if (!detectedIssueDate || latest.getTime() > detectedIssueDate.getTime()) {
        detectedExpiryDate = latest;
      }
    }
  } else if (uniqueCandidateDates.length === 1 && !detectedIssueDate && !detectedExpiryDate) {
    // Single date with NO recognized keyword: future date -> Expiry/Validity; today/past -> Issue Date
    const singleDate = uniqueCandidateDates[0];
    if (singleDate.getTime() > startOfTodayUtc().getTime()) {
      detectedExpiryDate = singleDate;
    } else {
      detectedIssueDate = singleDate;
    }
  }

  // Ensure chronological sanity if both dates are set and inverted
  if (
    detectedIssueDate &&
    detectedExpiryDate &&
    detectedIssueDate.getTime() > detectedExpiryDate.getTime()
  ) {
    const tmp = detectedIssueDate;
    detectedIssueDate = detectedExpiryDate;
    detectedExpiryDate = tmp;
  }

  const detectedDateDetails = uniqueAllSorted.map((m) => ({
    iso: m.iso,
    raw: m.raw,
    label: m.labelSnippet || '',
    isDob: Boolean(m.isDob),
  }));

  const sourceLabel =
    method === 'browser-tesseract-ocr'
      ? 'scanned PDF (image OCR)'
      : method === 'ocr-space'
      ? 'scanned PDF (cloud OCR)'
      : 'PDF text';

  let message;
  if (uniqueAllSorted.length > 0) {
    message = matchedByKeyword
      ? `Extracted ${uniqueAllSorted.length} date(s) from the ${sourceLabel}. Please review and confirm before saving.`
      : `Extracted ${uniqueAllSorted.length} date(s) from the ${sourceLabel} (auto-assigned even without standard labels). You can also click any detected date below to assign it.`;
  } else {
    message = `Text was extracted from the ${sourceLabel}, but no valid dates were detected. Please enter dates manually.`;
  }

  return {
    status: 'extracted',
    method,
    detectedDocumentName,
    detectedIssueDate: toIsoDate(detectedIssueDate),
    detectedExpiryDate: toIsoDate(detectedExpiryDate),
    detectedDates: uniqueAllSorted.map((m) => m.iso),
    detectedDateDetails,
    textPreview: cleaned.slice(0, 500),
    rawText: cleaned.slice(0, 5000),
    message,
  };
}

/**
 * Bill-specific PDF text analyzer: bill name, category, amount, due date, and consumer/account notes.
 */
function analyzeBillText(rawText, method = 'pdf-parse') {
  const base = analyzeExtractedText(rawText, method);
  if (base.status !== 'extracted') {
    return {
      ...base,
      detectedBillName: null,
      detectedCategory: null,
      detectedAmount: null,
      detectedDueDate: null,
      detectedNotes: null,
    };
  }

  const cleaned = String(rawText || '').replace(/\r/g, '\n').trim();
  const lines = cleaned.split('\n').map((l) => l.trim()).filter(Boolean);
  const dateMatches = extractDatesFromText(cleaned).filter((m) => !m.isDob);
  const uniqueDates = Array.from(new Map(dateMatches.map((m) => [m.iso, m.date])).values()).sort(
    (a, b) => a.getTime() - b.getTime()
  );

  const dueKeywords =
    /(due\s*(?:date|dt|on|by)|payment\s*due|pay\s*by|last\s*date|payable\s*by|pay\s*before|expir|valid\s*(?:till|until|up\s*to|upto|thru)|validity|renew)/i;
  let dueDate = null;
  for (const m of dateMatches) {
    if (dueKeywords.test(m.context) || dueKeywords.test(m.line)) {
      dueDate = m.date;
      break;
    }
  }
  if (!dueDate && uniqueDates.length >= 1) {
    dueDate = uniqueDates[uniqueDates.length - 1];
  }

  const detectedBillName =
    extractLabeledValue(lines, /^(?:bill\s*name|biller|provider|merchant|vendor|company)\s*[:\-–]\s*(.+)$/i) ||
    pickHeadingLine(lines);
  const detectedCategory = guessBillCategory(cleaned);
  const detectedAmount = extractAmountFromText(cleaned);

  const refMatch = extractLabeledValue(
    lines,
    /^(?:consumer\s*(?:no|number|id)|account\s*(?:no|number|id)|rr\s*no|invoice\s*(?:no|number)|bill\s*(?:no|number)|ca\s*no)\s*[:\-–]\s*(.+)$/i
  );
  const detectedNotes = refMatch ? `Ref / Account No: ${refMatch}` : null;

  const foundBits = [];
  if (detectedBillName) foundBits.push('bill name');
  if (detectedAmount !== null) foundBits.push('amount');
  if (dueDate) foundBits.push('due date');

  return {
    ...base,
    detectedBillName,
    detectedCategory,
    detectedAmount,
    detectedDueDate: toIsoDate(dueDate),
    detectedNotes,
    message: foundBits.length
      ? `Detected ${foundBits.join(', ')} from the bill PDF. Please review and confirm before saving.`
      : 'Text was extracted from the PDF, but bill fields were not clearly labeled. Please enter them manually.',
  };
}

/**
 * Warranty-specific PDF text analyzer: product name, brand, category, purchase/start/end dates, and serial notes.
 */
function analyzeWarrantyText(rawText, method = 'pdf-parse') {
  const base = analyzeExtractedText(rawText, method);
  if (base.status !== 'extracted') {
    return {
      ...base,
      detectedProductName: null,
      detectedBrand: null,
      detectedCategory: null,
      detectedPurchaseDate: null,
      detectedWarrantyStartDate: null,
      detectedWarrantyEndDate: null,
      detectedNotes: null,
    };
  }

  const cleaned = String(rawText || '').replace(/\r/g, '\n').trim();
  const lines = cleaned.split('\n').map((l) => l.trim()).filter(Boolean);
  const dateMatches = extractDatesFromText(cleaned).filter((m) => !m.isDob);
  const uniqueDates = Array.from(new Map(dateMatches.map((m) => [m.iso, m.date])).values()).sort(
    (a, b) => a.getTime() - b.getTime()
  );

  const purchaseKw = /(purchase\s*date|date\s*of\s*purchase|invoice\s*date|order\s*date|bill\s*date|bought\s*on)/i;
  const startKw = /(warranty\s*start|start\s*date|valid\s*from|coverage\s*start|effective\s*from|from\s*date)/i;
  const endKw =
    /(warranty\s*end|end\s*date|expir|valid\s*(?:until|till|up\s*to|upto|thru|through)|validity|coverage\s*end|to\s*date)/i;

  let purchaseDate = null;
  let startDate = null;
  let endDate = null;

  const rangePair = findDateRangePair(cleaned, dateMatches);
  if (rangePair) {
    startDate = rangePair.start;
    endDate = rangePair.end;
  }

  for (const m of dateMatches) {
    if (!purchaseDate && purchaseKw.test(m.context)) purchaseDate = m.date;
    if (!startDate && startKw.test(m.context)) startDate = m.date;
    if (!endDate && endKw.test(m.context) && !startKw.test(m.context)) endDate = m.date;
  }

  if (!purchaseDate && uniqueDates.length >= 1) {
    purchaseDate = startDate || uniqueDates[0];
  }
  if (!startDate) {
    startDate = purchaseDate || (uniqueDates.length >= 1 ? uniqueDates[0] : null);
  }
  if (!endDate && uniqueDates.length >= 2) {
    const latest = uniqueDates[uniqueDates.length - 1];
    if (!startDate || latest.getTime() > startDate.getTime()) {
      endDate = latest;
    }
  }
  if (!endDate && startDate) {
    endDate = computeEndDateFromWarrantyDuration(startDate, cleaned);
  }

  const detectedProductName =
    extractLabeledValue(lines, /^(?:product(?:\s*name)?|model(?:\s*name)?|item(?:\s*name)?|appliance|device)\s*[:\-–]\s*(.+)$/i) ||
    pickHeadingLine(lines);
  const detectedBrand = guessWarrantyBrand(cleaned, lines);
  const detectedCategory = guessWarrantyCategory(cleaned);

  const serial = extractLabeledValue(
    lines,
    /^(?:serial\s*(?:no|number|#)|s\/n|imei|model\s*(?:no|number)|warranty\s*(?:no|id))\s*[:\-–]\s*(.+)$/i
  );
  const detectedNotes = serial ? `Serial / Model: ${serial}` : null;

  const foundBits = [];
  if (detectedProductName) foundBits.push('product');
  if (detectedBrand) foundBits.push('brand');
  if (startDate || purchaseDate) foundBits.push('start/purchase date');
  if (endDate) foundBits.push('warranty end date');

  return {
    ...base,
    detectedProductName,
    detectedBrand,
    detectedCategory,
    detectedPurchaseDate: toIsoDate(purchaseDate),
    detectedWarrantyStartDate: toIsoDate(startDate),
    detectedWarrantyEndDate: toIsoDate(endDate),
    detectedNotes,
    message: foundBits.length
      ? `Detected ${foundBits.join(', ')} from the warranty PDF. Please review and confirm before saving.`
      : 'Text was extracted from the PDF, but warranty fields were not clearly labeled. Please enter them manually.',
  };
}

/**
 * Service-record-specific PDF text analyzer: product name, service centre, service date, next service date, amount & notes.
 */
function analyzeServiceRecordText(rawText, method = 'pdf-parse') {
  const base = analyzeExtractedText(rawText, method);
  if (base.status !== 'extracted') {
    return {
      ...base,
      detectedProductName: null,
      detectedServiceCentre: null,
      detectedServiceDate: null,
      detectedNextServiceDate: null,
      detectedAmountPaid: null,
      detectedDescription: null,
    };
  }

  const cleaned = String(rawText || '').replace(/\r/g, '\n').trim();
  const lines = cleaned.split('\n').map((l) => l.trim()).filter(Boolean);
  const dateMatches = extractDatesFromText(cleaned).filter((m) => !m.isDob);
  const uniqueDates = Array.from(new Map(dateMatches.map((m) => [m.iso, m.date])).values()).sort(
    (a, b) => a.getTime() - b.getTime()
  );

  const nextKw =
    /(next\s*service|next\s*due|next\s*visit|next\s*maintenance|recommended\s*next|upcoming\s*service|due\s*(?:on|date|by)|valid\s*(?:till|until|up\s*to)|validity)/i;
  const serviceKw =
    /(service\s*date|visit\s*date|job\s*date|date\s*of\s*service|invoice\s*date|completed\s*on|bill\s*date|\bdate\b)/i;

  let nextServiceDate = null;
  let serviceDate = null;

  for (const m of dateMatches) {
    if (!nextServiceDate && (nextKw.test(m.context) || nextKw.test(m.line))) {
      nextServiceDate = m.date;
    } else if (!serviceDate && serviceKw.test(m.context)) {
      serviceDate = m.date;
    }
  }

  if (!serviceDate && uniqueDates.length >= 1) {
    serviceDate = uniqueDates[0];
  }
  if (!nextServiceDate && uniqueDates.length >= 2) {
    const latest = uniqueDates[uniqueDates.length - 1];
    if (!serviceDate || latest.getTime() > serviceDate.getTime()) {
      nextServiceDate = latest;
    }
  }

  const detectedProductName =
    extractLabeledValue(lines, /^(?:product(?:\s*name)?|vehicle|model|appliance|device|equipment|item)\s*[:\-–]\s*(.+)$/i) ||
    pickHeadingLine(lines);

  const detectedServiceCentre =
    extractLabeledValue(
      lines,
      /^(?:service\s*cent(?:re|er)|authorized\s*service(?:\s*cent(?:re|er))?|workshop|garage|dealer|service\s*provider|hub)\s*[:\-–]\s*(.+)$/i
    ) ||
    lines.find((l) => /(service\s*cent(?:re|er)|motors|care\s*hub|authorized\s*care|workshop|garage)/i.test(l) && l.length <= 90) ||
    null;

  const detectedAmountPaid = extractAmountFromText(cleaned);

  const detectedDescription =
    extractLabeledValue(
      lines,
      /^(?:work\s*done|service\s*description|service\s*details|description|job\s*details|remarks|parts\s*replaced|maintenance\s*notes)\s*[:\-–]\s*(.+)$/i
    ) || null;

  const foundBits = [];
  if (detectedProductName) foundBits.push('product');
  if (detectedServiceCentre) foundBits.push('service centre');
  if (serviceDate) foundBits.push('service date');
  if (nextServiceDate) foundBits.push('next service date');
  if (detectedAmountPaid !== null) foundBits.push('amount');

  return {
    ...base,
    detectedProductName,
    detectedServiceCentre,
    detectedServiceDate: toIsoDate(serviceDate),
    detectedNextServiceDate: toIsoDate(nextServiceDate),
    detectedAmountPaid,
    detectedDescription,
    message: foundBits.length
      ? `Detected ${foundBits.join(', ')} from the service PDF. Please review and confirm before saving.`
      : 'Text was extracted from the PDF, but service fields were not clearly labeled. Please enter them manually.',
  };
}

function analyzeTextByRecordType(rawText, recordType = 'document', method = 'pdf-parse') {
  if (recordType === 'bill') return analyzeBillText(rawText, method);
  if (recordType === 'warranty') return analyzeWarrantyText(rawText, method);
  if (recordType === 'service') return analyzeServiceRecordText(rawText, method);
  return analyzeExtractedText(rawText, method);
}

/**
 * Optional free cloud OCR fallback (OCR.space) when OCR_SPACE_API_KEY is configured in environment.
 * Enables server-side scanned PDF OCR for both Web & Android clients without taxing Render RAM.
 */
async function tryCloudOcrSpace(buffer) {
  const apiKey = (process.env.OCR_SPACE_API_KEY || '').trim();
  if (!apiKey || !buffer || buffer.length > 5 * 1024 * 1024 || typeof fetch !== 'function') {
    return null;
  }

  try {
    const form = new FormData();
    form.append('apikey', apiKey);
    form.append('language', 'eng');
    form.append('isOverlayRequired', 'false');
    form.append('isTable', 'true');
    form.append('detectOrientation', 'true');
    form.append('scale', 'true');
    form.append('OCREngine', '2');
    form.append('filetype', 'PDF');
    form.append('file', new Blob([buffer], { type: 'application/pdf' }), 'scanned.pdf');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    const resp = await fetch('https://api.ocr.space/parse/image', {
      method: 'POST',
      body: form,
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    if (!resp.ok) return null;
    const json = await resp.json();
    if (!json || json.IsErroredOnProcessing || !Array.isArray(json.ParsedResults)) return null;

    const text = json.ParsedResults.map((r) => r.ParsedText || '').join('\n').trim();
    return text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

/**
 * Extracts text and dates from a PDF Buffer or file path.
 * Uses pdf-parse first, optionally falls back to cloud OCR if configured, and flags scanned PDFs
 * cleanly so the web client can run instant in-browser image OCR (PDF.js + Tesseract.js).
 */
async function extractRecordMetadata(filePathOrBuffer, recordType = 'document') {
  try {
    let buffer;
    if (Buffer.isBuffer(filePathOrBuffer)) {
      buffer = filePathOrBuffer;
    } else {
      await verifyPdfMagicBytes(filePathOrBuffer);
      buffer = await fs.promises.readFile(filePathOrBuffer);
    }

    const parsed = await pdfParse(buffer);
    const rawText = parsed.text || '';

    const initialResult = analyzeTextByRecordType(rawText, recordType, 'pdf-parse');
    if (initialResult.status === 'extracted') {
      return initialResult;
    }

    // If pdf-parse found no embedded text layer, try optional server-side cloud OCR if configured
    const cloudText = await tryCloudOcrSpace(buffer);
    if (cloudText) {
      return analyzeTextByRecordType(cloudText, recordType, 'ocr-space');
    }

    return initialResult;
  } catch (err) {
    return {
      status: 'failed',
      method: 'pdf-parse',
      detectedDocumentName: null,
      detectedIssueDate: null,
      detectedExpiryDate: null,
      detectedDates: [],
      detectedDateDetails: [],
      textPreview: '',
      message: `PDF text extraction could not process this file (${err.message}). Please enter the details manually.`,
    };
  }
}

async function extractPdfMetadata(filePathOrBuffer) {
  return extractRecordMetadata(filePathOrBuffer, 'document');
}

module.exports = {
  normalizeOcrTextForDates,
  extractDatesFromText,
  extractAmountFromText,
  analyzeExtractedText,
  analyzeBillText,
  analyzeWarrantyText,
  analyzeServiceRecordText,
  analyzeTextByRecordType,
  extractRecordMetadata,
  extractPdfMetadata,
};
