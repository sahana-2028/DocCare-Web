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
  'Prestige', 'Bajaj', 'Havells', 'Crompton', 'Orient', 'Eureka Forbes', 'Aquaguard', 'Kent', 'Livpure',
];

const GENERIC_HEADINGS = /^(tax\s+invoice|invoice|receipt|bill|cash\s+memo|proforma\s+invoice|payment\s+receipt|gst\s+invoice|warranty\s+card|warranty\s+certificate|service\s+invoice|service\s+report|job\s+card|original\s+for\s+recipient|customer\s+copy)$/i;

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

function toIsoDate(date) {
  return date instanceof Date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

/**
 * Finds date expressions inside extracted PDF text along with surrounding context lines.
 */
function extractDatesFromText(text) {
  if (!text || typeof text !== 'string') return [];

  const matches = [];
  const patterns = [
    // YYYY-MM-DD or YYYY/MM/DD
    {
      regex: /\b(20\d{2}|19\d{2})[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])\b/g,
      parse: (m) => createValidUtcDate(m[1], Number(m[2]) - 1, m[3]),
    },
    // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY (common in Indian government/financial docs)
    {
      regex: /\b(0?[1-9]|[12]\d|3[01])[-/.](0?[1-9]|1[0-2])[-/.](20\d{2}|19\d{2})\b/g,
      parse: (m) => createValidUtcDate(m[3], Number(m[2]) - 1, m[1]),
    },
    // DD Mon YYYY (e.g. 15 Aug 2028 or 15 August, 2028)
    {
      regex: /\b(0?[1-9]|[12]\d|3[01])\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[,\s]+(20\d{2}|19\d{2})\b/gi,
      parse: (m) => createValidUtcDate(m[3], MONTHS_MAP[m[2].toLowerCase()], m[1]),
    },
    // Mon DD, YYYY (e.g. Aug 15, 2028)
    {
      regex: /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(0?[1-9]|[12]\d|3[01])[,\s]+(20\d{2}|19\d{2})\b/gi,
      parse: (m) => createValidUtcDate(m[3], MONTHS_MAP[m[1].toLowerCase()], m[2]),
    },
  ];

  const seenKeys = new Set();

  for (const { regex, parse } of patterns) {
    let match;
    while ((match = regex.exec(text)) !== null) {
      const date = parse(match);
      if (!date) continue;

      const prevNewline = text.lastIndexOf('\n', match.index);
      const nextNewline = text.indexOf('\n', match.index + match[0].length);
      const lineStart = prevNewline === -1 ? 0 : prevNewline + 1;
      const lineEnd = nextNewline === -1 ? text.length : nextNewline;
      const beforeDateOnLine = text.slice(Math.max(lineStart, match.index - 55), match.index).replace(/\s+/g, ' ').trim();
      const fullLineContext = text.slice(lineStart, lineEnd).replace(/\s+/g, ' ').trim();
      const key = `${date.toISOString().slice(0, 10)}:${match.index}`;

      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        matches.push({
          raw: match[0],
          date,
          iso: date.toISOString().slice(0, 10),
          context: (beforeDateOnLine || fullLineContext).toLowerCase(),
          line: fullLineContext.toLowerCase(),
        });
      }
    }
  }

  return matches;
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

  const highPriorityLabel = /(grand\s*total|net\s*payable|total\s*amount\s*due|amount\s*payable|total\s*payable|bill\s*amount|amount\s*paid|total\s*due|total\s*charges|final\s*amount|amount\s*due)/i;
  const mediumPriorityLabel = /(total|payable|amount|charges|fee|subtotal|paid)/i;
  const amountPattern = /(?:₹|rs\.?|inr|\$)?\s*(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d{1,7}(?:\.\d{1,2})?)/gi;

  const candidates = [];

  for (const line of lines) {
    const isHigh = highPriorityLabel.test(line);
    const isMedium = mediumPriorityLabel.test(line);
    const hasCurrency = /(₹|\brs\.?\b|\binr\b)/i.test(line);
    if (!isHigh && !isMedium && !hasCurrency) continue;

    // Strip dates and long IDs/phone numbers so they don't pollute amount matches
    const sanitized = line
      .replace(/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/g, ' ')
      .replace(/\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/g, ' ')
      .replace(/\b\d{10,}\b/g, ' ');

    let m;
    while ((m = amountPattern.exec(sanitized)) !== null) {
      const num = Number(m[1].replace(/,/g, ''));
      if (!Number.isFinite(num) || num <= 0 || num > 10000000) continue;
      // Avoid mistaking standalone 4-digit years (2020-2035) when no currency symbol is attached
      if (!hasCurrency && Number.isInteger(num) && num >= 1990 && num <= 2040 && !m[0].includes('.')) {
        continue;
      }
      let score = 0;
      if (isHigh) score += 100;
      else if (isMedium) score += 45;
      if (hasCurrency) score += 35;
      if (m[0].includes('.')) score += 10;
      candidates.push({ amount: num, score });
    }
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score || b.amount - a.amount);
  return candidates[0].amount;
}

function guessBillCategory(text) {
  const lower = String(text || '').toLowerCase();
  if (/(bescom|hescom|mescom|gescom|cescom|tata\s*power|adani\s*electricity|electricity|power\s*bill|kwh|units\s*consumed|electric)/i.test(lower)) {
    return 'Electricity';
  }
  if (/(bwssb|water\s*supply|water\s*bill|sewerage|jal\s*board|water\s*charges)/i.test(lower)) {
    return 'Water';
  }
  if (/(airtel|jio|vi\b|vodafone|bsnl|act\s*fibernet|broadband|fiber|internet|postpaid|mobile\s*bill|telecom|wifi)/i.test(lower)) {
    return 'Internet & Phone';
  }
  if (/(indane|bharat\s*gas|hp\s*gas|piped\s*gas|lpg|png|gas\s*bill|cylinder)/i.test(lower)) {
    return 'Gas';
  }
  if (/(credit\s*card|card\s*statement|minimum\s*amount\s*due|statement\s*balance)/i.test(lower)) {
    return 'Credit Card';
  }
  if (/(insurance|policy\s*premium|lic\b|health\s*plan|renewal\s*premium)/i.test(lower)) {
    return 'Insurance';
  }
  if (/(rent|house\s*rent|lease|mortgage|emi|maintenance\s*rent)/i.test(lower)) {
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
  if (/(laptop|macbook|desktop|monitor|phone|iphone|smartphone|tablet|ipad|tv|television|camera|printer|router|electronics)/i.test(lower)) {
    return 'Electronics';
  }
  return 'Electronics';
}

function computeEndDateFromWarrantyDuration(startDate, text) {
  if (!(startDate instanceof Date) || Number.isNaN(startDate.getTime()) || !text) return null;

  const yearMatch = text.match(/\b(\d{1,2})\s*(?:year|yr)s?\s*(?:limited\s+|standard\s+|manufacturer\s+|extended\s+)?warranty\b/i)
    || text.match(/\bwarranty(?:\s*period|\s*duration|\s*coverage)?\s*[:\-–]?\s*(\d{1,2})\s*(?:year|yr)s?\b/i);
  if (yearMatch) {
    const years = Number(yearMatch[1]);
    if (years >= 1 && years <= 25) {
      const end = new Date(Date.UTC(startDate.getUTCFullYear() + years, startDate.getUTCMonth(), startDate.getUTCDate()));
      end.setUTCDate(end.getUTCDate() - 1);
      return end;
    }
  }

  const monthMatch = text.match(/\b(\d{1,2})\s*(?:month|mo)s?\s*(?:limited\s+|standard\s+|manufacturer\s+)?warranty\b/i)
    || text.match(/\bwarranty(?:\s*period|\s*duration|\s*coverage)?\s*[:\-–]?\s*(\d{1,2})\s*(?:month|mo)s?\b/i);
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
 */
function analyzeExtractedText(rawText) {
  const cleaned = String(rawText || '').replace(/\r/g, '\n').trim();
  if (cleaned.length < 15) {
    return {
      status: 'no_text_detected',
      method: 'pdf-parse',
      detectedDocumentName: null,
      detectedIssueDate: null,
      detectedExpiryDate: null,
      detectedDates: [],
      textPreview: '',
      message:
        'No selectable text was found in this PDF. It appears to be a scanned/image-only PDF. ' +
        'Scanned PDFs require an external OCR engine (such as Tesseract OCR, Google Cloud Vision API, or AWS Textract). ' +
        'Please enter the details and dates manually below.',
    };
  }

  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 3 && l.length <= 120);

  const detectedDocumentName = lines[0] || null;
  const dateMatches = extractDatesFromText(cleaned);

  const expiryKeywords = /(expir|valid\s*up\s*to|valid\s*until|valid\s*thru|valid\s*till|due\s*date|end\s*date|renewal|validity)/i;
  const issueKeywords = /(issue|issued|date\s*of\s*issue|start\s*date|purchase|effective|created|dated|receipt\s*date|invoice\s*date|bill\s*date|payment\s*date|transaction\s*date|paid\s*on|\bdate\b)/i;

  let detectedExpiryDate = null;
  let detectedIssueDate = null;

  for (const m of dateMatches) {
    if (!detectedExpiryDate && expiryKeywords.test(m.context)) {
      detectedExpiryDate = m.date;
    } else if (!detectedIssueDate && issueKeywords.test(m.context)) {
      detectedIssueDate = m.date;
    }
  }

  const uniqueDates = Array.from(new Map(dateMatches.map((m) => [m.iso, m.date])).values()).sort(
    (a, b) => a.getTime() - b.getTime()
  );

  if (!detectedIssueDate && !detectedExpiryDate && uniqueDates.length === 1) {
    detectedIssueDate = uniqueDates[0];
  }
  if (!detectedIssueDate && uniqueDates.length >= 2) {
    detectedIssueDate = uniqueDates[0];
  }
  if (!detectedExpiryDate && uniqueDates.length >= 2) {
    detectedExpiryDate = uniqueDates[uniqueDates.length - 1];
  }

  return {
    status: 'extracted',
    method: 'pdf-parse',
    detectedDocumentName,
    detectedIssueDate: toIsoDate(detectedIssueDate),
    detectedExpiryDate: toIsoDate(detectedExpiryDate),
    detectedDates: uniqueDates.map((d) => toIsoDate(d)),
    textPreview: cleaned.slice(0, 500),
    rawText: cleaned.slice(0, 5000),
    message:
      uniqueDates.length > 0
        ? `Extracted ${uniqueDates.length} date(s) from the PDF text. Please review and confirm before saving.`
        : 'Text was extracted from the PDF, but no clear issue or expiry dates were detected. Please verify or enter dates manually.',
  };
}

/**
 * Bill-specific PDF text analyzer: bill name, category, amount, due date, and consumer/account notes.
 */
function analyzeBillText(rawText) {
  const base = analyzeExtractedText(rawText);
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
  const dateMatches = extractDatesFromText(cleaned);
  const uniqueDates = Array.from(new Map(dateMatches.map((m) => [m.iso, m.date])).values()).sort(
    (a, b) => a.getTime() - b.getTime()
  );

  const dueKeywords = /(due\s*date|payment\s*due|pay\s*by|last\s*date|payable\s*by|due\s*on|pay\s*before|expiry|valid\s*till)/i;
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
function analyzeWarrantyText(rawText) {
  const base = analyzeExtractedText(rawText);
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
  const dateMatches = extractDatesFromText(cleaned);
  const uniqueDates = Array.from(new Map(dateMatches.map((m) => [m.iso, m.date])).values()).sort(
    (a, b) => a.getTime() - b.getTime()
  );

  const purchaseKw = /(purchase\s*date|date\s*of\s*purchase|invoice\s*date|order\s*date|bill\s*date|bought\s*on)/i;
  const startKw = /(warranty\s*start|start\s*date|valid\s*from|coverage\s*start|effective\s*from)/i;
  const endKw = /(warranty\s*end|end\s*date|expir|valid\s*(?:until|till|up\s*to|thru)|coverage\s*end|valid\s*through)/i;

  let purchaseDate = null;
  let startDate = null;
  let endDate = null;

  for (const m of dateMatches) {
    if (!purchaseDate && purchaseKw.test(m.context)) purchaseDate = m.date;
    if (!startDate && startKw.test(m.context)) startDate = m.date;
    if (!endDate && endKw.test(m.context)) endDate = m.date;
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

  const serial = extractLabeledValue(lines, /^(?:serial\s*(?:no|number|#)|s\/n|imei|model\s*(?:no|number)|warranty\s*(?:no|id))\s*[:\-–]\s*(.+)$/i);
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
function analyzeServiceRecordText(rawText) {
  const base = analyzeExtractedText(rawText);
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
  const dateMatches = extractDatesFromText(cleaned);
  const uniqueDates = Array.from(new Map(dateMatches.map((m) => [m.iso, m.date])).values()).sort(
    (a, b) => a.getTime() - b.getTime()
  );

  const nextKw = /(next\s*service|next\s*due|next\s*visit|next\s*maintenance|recommended\s*next|upcoming\s*service|due\s*on)/i;
  const serviceKw = /(service\s*date|visit\s*date|job\s*date|date\s*of\s*service|invoice\s*date|completed\s*on|bill\s*date|\bdate\b)/i;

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
    extractLabeledValue(lines, /^(?:service\s*cent(?:re|er)|authorized\s*service(?:\s*cent(?:re|er))?|workshop|garage|dealer|service\s*provider|hub)\s*[:\-–]\s*(.+)$/i) ||
    lines.find((l) => /(service\s*cent(?:re|er)|motors|care\s*hub|authorized\s*care|workshop|garage)/i.test(l) && l.length <= 90) ||
    null;

  const detectedAmountPaid = extractAmountFromText(cleaned);

  const detectedDescription =
    extractLabeledValue(lines, /^(?:work\s*done|service\s*description|service\s*details|description|job\s*details|remarks|parts\s*replaced|maintenance\s*notes)\s*[:\-–]\s*(.+)$/i) ||
    null;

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

/**
 * Extracts text and dates from a PDF Buffer or file path.
 * Never pretends OCR succeeded when extraction fails or the PDF is image-only.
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

    if (recordType === 'bill') return analyzeBillText(rawText);
    if (recordType === 'warranty') return analyzeWarrantyText(rawText);
    if (recordType === 'service') return analyzeServiceRecordText(rawText);
    return analyzeExtractedText(rawText);
  } catch (err) {
    return {
      status: 'failed',
      method: 'pdf-parse',
      detectedDocumentName: null,
      detectedIssueDate: null,
      detectedExpiryDate: null,
      detectedDates: [],
      textPreview: '',
      message: `PDF text extraction could not process this file (${err.message}). Please enter the details manually.`,
    };
  }
}

async function extractPdfMetadata(filePathOrBuffer) {
  return extractRecordMetadata(filePathOrBuffer, 'document');
}

module.exports = {
  extractDatesFromText,
  extractAmountFromText,
  analyzeExtractedText,
  analyzeBillText,
  analyzeWarrantyText,
  analyzeServiceRecordText,
  extractRecordMetadata,
  extractPdfMetadata,
};
