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

      // Restrict context to the SAME line (and prioritize text immediately preceding the date)
      const prevNewline = text.lastIndexOf('\n', match.index);
      const nextNewline = text.indexOf('\n', match.index + match[0].length);
      const lineStart = prevNewline === -1 ? 0 : prevNewline + 1;
      const lineEnd = nextNewline === -1 ? text.length : nextNewline;
      const beforeDateOnLine = text.slice(Math.max(lineStart, match.index - 45), match.index).replace(/\s+/g, ' ').trim();
      const fullLineContext = text.slice(lineStart, lineEnd).replace(/\s+/g, ' ').trim();
      const key = `${date.toISOString().slice(0, 10)}:${match.index}`;

      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        matches.push({
          raw: match[0],
          date,
          iso: date.toISOString().slice(0, 10),
          context: (beforeDateOnLine || fullLineContext).toLowerCase(),
        });
      }
    }
  }

  return matches;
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
        'Please enter the document details and dates manually below.',
    };
  }

  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 3 && l.length <= 100);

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

  // Fallback heuristics when dates exist without explicit issue/expiry labels
  const uniqueDates = Array.from(new Map(dateMatches.map((m) => [m.iso, m.date])).values()).sort(
    (a, b) => a.getTime() - b.getTime()
  );

  if (!detectedIssueDate && !detectedExpiryDate && uniqueDates.length === 1) {
    // Single date on receipts/certificates/invoices -> suggest as Issue Date for confirmation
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
    detectedIssueDate: detectedIssueDate ? detectedIssueDate.toISOString().slice(0, 10) : null,
    detectedExpiryDate: detectedExpiryDate ? detectedExpiryDate.toISOString().slice(0, 10) : null,
    detectedDates: uniqueDates.map((d) => d.toISOString().slice(0, 10)),
    textPreview: cleaned.slice(0, 500),
    rawText: cleaned.slice(0, 5000),
    message:
      uniqueDates.length > 0
        ? `Extracted ${uniqueDates.length} date(s) from the PDF text. Please review and confirm before saving.`
        : 'Text was extracted from the PDF, but no clear issue or expiry dates were detected. Please verify or enter dates manually.',
  };
}

/**
 * Extracts text and dates from a PDF Buffer or file path.
 * Never pretends OCR succeeded when extraction fails or the PDF is image-only.
 */
async function extractPdfMetadata(filePathOrBuffer) {
  try {
    let buffer;
    if (Buffer.isBuffer(filePathOrBuffer)) {
      buffer = filePathOrBuffer;
    } else {
      await verifyPdfMagicBytes(filePathOrBuffer);
      buffer = await fs.promises.readFile(filePathOrBuffer);
    }

    const parsed = await pdfParse(buffer);
    return analyzeExtractedText(parsed.text || '');
  } catch (err) {
    return {
      status: 'failed',
      method: 'pdf-parse',
      detectedDocumentName: null,
      detectedIssueDate: null,
      detectedExpiryDate: null,
      detectedDates: [],
      textPreview: '',
      message: `PDF text extraction could not process this file (${err.message}). Please enter the document details manually.`,
    };
  }
}

module.exports = {
  extractDatesFromText,
  analyzeExtractedText,
  extractPdfMetadata,
};
