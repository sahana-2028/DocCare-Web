const AppError = require('../utils/AppError');
const { sendCreated } = require('../utils/apiResponse');
const { removeTempFile } = require('../middleware/uploadMiddleware');
const { uploadPdfToCloudinary } = require('../services/storageService');
const { extractPdfMetadata } = require('../services/ocrService');

/**
 * POST /api/files/upload
 * Standalone PDF upload endpoint (validates PDF & 200MB max, uploads to Cloudinary,
 * and optionally extracts OCR dates if `?ocr=true`).
 */
async function uploadFile(req, res, next) {
  try {
    if (!req.file) {
      throw new AppError('Please attach a PDF file under the form field "file".', 400, 'FILE_REQUIRED');
    }

    const folder = ['documents', 'bills', 'warranties', 'service-records'].includes(req.body.folder)
      ? req.body.folder
      : 'documents';

    let ocr = null;
    if (req.query.ocr === 'true' || req.body.extractOcr === 'true') {
      ocr = await extractPdfMetadata(req.file.path);
    }

    const uploaded = await uploadPdfToCloudinary(req.file, {
      userId: req.user._id,
      folder,
    });

    return sendCreated(res, {
      message: 'PDF uploaded to Cloudinary successfully.',
      data: {
        file: uploaded,
        ...(ocr ? { ocr } : {}),
      },
    });
  } catch (err) {
    if (req.file?.path) {
      await removeTempFile(req.file.path);
    }
    return next(err);
  }
}

module.exports = {
  uploadFile,
};
