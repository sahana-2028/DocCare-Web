const mongoose = require('mongoose');
const Document = require('../../../database/models/Document');
const Bill = require('../../../database/models/Bill');
const Warranty = require('../../../database/models/Warranty');
const ServiceRecord = require('../../../database/models/ServiceRecord');
const AppError = require('../utils/AppError');
const { sendCreated } = require('../utils/apiResponse');
const { removeTempFile } = require('../middleware/uploadMiddleware');
const { uploadPdfToCloudinary, fetchPdfBufferFromCloudinary } = require('../services/storageService');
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

/**
 * GET /api/files/:recordType/:id
 * Authenticated PDF viewer & download proxy for Documents, Bills, Warranties, and Service Records.
 * Streams real `application/pdf` bytes from Cloudinary via authenticated API so PDFs ALWAYS display
 * cleanly inline in the browser (never returning a 401 Cloudinary ACL JSON screen).
 */
async function streamRecordPdf(req, res, next) {
  try {
    const { recordType, id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError('Invalid record ID.', 400, 'INVALID_ID');
    }

    let fileUrl = null;
    let publicId = null;
    let fileName = 'document.pdf';

    if (recordType === 'documents') {
      const doc = await Document.findOne({ _id: id, userId: req.user._id });
      if (!doc) throw new AppError('Document not found.', 404, 'DOCUMENT_NOT_FOUND');

      if (req.query.version === 'original' && doc.originalFileUrl) {
        fileUrl = doc.originalFileUrl;
        publicId = doc.originalPublicId;
        fileName = doc.originalFileName || doc.fileName || `${doc.documentName}.pdf`;
      } else if (req.query.versionIndex !== undefined && req.query.versionIndex !== '') {
        const idx = Number.parseInt(String(req.query.versionIndex), 10);
        const hist = Array.isArray(doc.versionHistory) ? doc.versionHistory[idx] : null;
        if (!hist || !hist.fileUrl) {
          throw new AppError('Requested previous version not found.', 404, 'VERSION_NOT_FOUND');
        }
        fileUrl = hist.fileUrl;
        publicId = hist.publicId;
        fileName = hist.fileName || `${doc.documentName}_v${idx + 1}.pdf`;
      } else {
        fileUrl = doc.fileUrl;
        publicId = doc.publicId;
        fileName = doc.fileName || `${doc.documentName}.pdf`;
      }
    } else if (recordType === 'bills') {
      const bill = await Bill.findOne({ _id: id, userId: req.user._id });
      if (!bill) throw new AppError('Bill not found.', 404, 'BILL_NOT_FOUND');
      fileUrl = bill.attachedFile?.fileUrl;
      publicId = bill.attachedFile?.publicId;
      fileName = bill.attachedFile?.fileName || `${bill.billName}.pdf`;
    } else if (recordType === 'warranties') {
      const warranty = await Warranty.findOne({ _id: id, userId: req.user._id });
      if (!warranty) throw new AppError('Warranty not found.', 404, 'WARRANTY_NOT_FOUND');
      fileUrl = warranty.attachedFile?.fileUrl;
      publicId = warranty.attachedFile?.publicId;
      fileName = warranty.attachedFile?.fileName || `${warranty.productName}_warranty.pdf`;
    } else if (recordType === 'service-records') {
      const record = await ServiceRecord.findOne({ _id: id, userId: req.user._id });
      if (!record) throw new AppError('Service record not found.', 404, 'SERVICE_RECORD_NOT_FOUND');
      fileUrl = record.attachedFile?.fileUrl;
      publicId = record.attachedFile?.publicId;
      fileName = record.attachedFile?.fileName || `${record.productName}_service.pdf`;
    } else {
      throw new AppError('Unsupported record type.', 400, 'INVALID_RECORD_TYPE');
    }

    if (!fileUrl) {
      throw new AppError('No PDF file is attached to this record.', 404, 'FILE_NOT_FOUND');
    }

    const { buffer } = await fetchPdfBufferFromCloudinary({ fileUrl, publicId });
    const isDownload = req.query.download === '1' || req.query.download === 'true';
    const cleanedName = String(fileName || 'document.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
    const safeFileName = cleanedName.toLowerCase().endsWith('.pdf') ? cleanedName : `${cleanedName}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${isDownload ? 'attachment' : 'inline'}; filename="${safeFileName}"`
    );
    res.setHeader('Cache-Control', 'private, max-age=60');
    return res.send(buffer);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  uploadFile,
  streamRecordPdf,
};
