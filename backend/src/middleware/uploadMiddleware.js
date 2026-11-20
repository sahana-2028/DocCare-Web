const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const AppError = require('../utils/AppError');

const MAX_PDF_SIZE_BYTES = 200 * 1024 * 1024; // 200 MB
const UPLOAD_TEMP_DIR = path.resolve(__dirname, '../../uploads');

// Ensure temporary uploads folder exists
if (!fs.existsSync(UPLOAD_TEMP_DIR)) {
  fs.mkdirSync(UPLOAD_TEMP_DIR, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOAD_TEMP_DIR);
  },
  filename: (req, file, cb) => {
    const randomPrefix = crypto.randomBytes(12).toString('hex');
    const safeBase = path
      .basename(file.originalname || 'document.pdf', path.extname(file.originalname || '.pdf'))
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 60);
    cb(null, `${Date.now()}-${randomPrefix}-${safeBase}.pdf`);
  },
});

function pdfFileFilter(req, file, cb) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const isPdfMime = file.mimetype === 'application/pdf';
  const isPdfExt = ext === '.pdf';

  if (!isPdfMime || !isPdfExt) {
    return cb(new AppError('Only PDF files (.pdf, application/pdf) are allowed.', 400, 'INVALID_FILE_TYPE'));
  }
  return cb(null, true);
}

const uploadPdf = multer({
  storage,
  fileFilter: pdfFileFilter,
  limits: {
    fileSize: MAX_PDF_SIZE_BYTES,
    files: 1,
  },
});

/**
 * Verifies the actual PDF magic header ("%PDF-") on disk so renamed non-PDF files are rejected.
 */
async function verifyPdfMagicBytes(filePath) {
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(5);
    const { bytesRead } = await fh.read(buffer, 0, 5, 0);
    if (bytesRead < 5 || buffer.toString('ascii') !== '%PDF-') {
      throw new AppError(
        'Uploaded file does not have a valid PDF signature (%PDF-). Only genuine PDF files are allowed.',
        400,
        'INVALID_PDF_SIGNATURE'
      );
    }
  } finally {
    await fh.close();
  }
}

/**
 * Safely deletes a temporary uploaded file from disk.
 */
async function removeTempFile(filePath) {
  if (!filePath) return;
  try {
    await fs.promises.unlink(filePath);
  } catch (err) {
    if (err.code !== 'ENOENT' && process.env.NODE_ENV !== 'test') {
      console.warn(`Could not remove temporary upload ${filePath}:`, err.message);
    }
  }
}

module.exports = {
  MAX_PDF_SIZE_BYTES,
  UPLOAD_TEMP_DIR,
  uploadPdf,
  verifyPdfMagicBytes,
  removeTempFile,
};
