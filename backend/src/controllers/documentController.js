const Document = require('../../../database/models/Document');
const Reminder = require('../../../database/models/Reminder');
const AppError = require('../utils/AppError');
const { sendSuccess, sendCreated } = require('../utils/apiResponse');
const { assertValid } = require('../middleware/validateMiddleware');
const { removeTempFile } = require('../middleware/uploadMiddleware');
const { validateDocumentInput } = require('../validators/documentValidator');
const { uploadPdfToCloudinary, deletePdfFromCloudinary, buildDownloadUrl } = require('../services/storageService');
const { extractPdfMetadata, analyzeTextByRecordType } = require('../services/ocrService');
const {
  scheduleRecordReminders,
  pauseRecordReminders,
  resumeRecordReminders,
  cancelRecordReminders,
} = require('../services/reminderService');
const { startOfTodayUtc } = require('../utils/dateUtils');

/**
 * POST /api/documents/extract-ocr
 * Extracts PDF text & candidate issue/expiry dates for user confirmation BEFORE saving.
 */
async function extractDocumentOcr(req, res, next) {
  try {
    const clientText = typeof req.body?.extractedText === 'string' ? req.body.extractedText : '';
    if (!req.file && !clientText.trim()) {
      throw new AppError('Please select a PDF file to scan for dates.', 400, 'FILE_REQUIRED');
    }

    const ocrResult = req.file
      ? await extractPdfMetadata(req.file.path)
      : analyzeTextByRecordType(clientText, 'document', req.body?.method || 'browser-tesseract-ocr');

    return sendSuccess(res, {
      message: ocrResult.message,
      data: {
        ocr: {
          status: ocrResult.status,
          method: ocrResult.method,
          detectedDocumentName: ocrResult.detectedDocumentName,
          detectedIssueDate: ocrResult.detectedIssueDate,
          detectedExpiryDate: ocrResult.detectedExpiryDate,
          detectedDates: ocrResult.detectedDates || [],
          detectedDateDetails: ocrResult.detectedDateDetails || [],
          textPreview: ocrResult.textPreview || '',
          message: ocrResult.message,
        },
      },
    });
  } catch (err) {
    return next(err);
  } finally {
    if (req.file?.path) {
      await removeTempFile(req.file.path);
    }
  }
}

/**
 * POST /api/documents
 * Accepts multipart/form-data (with `file` PDF) OR JSON containing pre-uploaded Cloudinary `fileUrl` & `publicId`.
 */
async function createDocument(req, res, next) {
  try {
    const data = assertValid(validateDocumentInput(req.body, { isUpdate: false }));

    let fileInfo = null;
    let ocrMeta = {
      status: 'not_attempted',
      method: 'pdf-parse',
      message: '',
    };

    if (req.file) {
      // Optionally extract PDF text before uploading (while temp file is still on disk)
      const ocrExtract = await extractPdfMetadata(req.file.path);
      ocrMeta = {
        status: ocrExtract.status,
        method: ocrExtract.method,
        rawText: ocrExtract.rawText || '',
        detectedDocumentName: ocrExtract.detectedDocumentName,
        detectedIssueDate: ocrExtract.detectedIssueDate ? new Date(ocrExtract.detectedIssueDate) : null,
        detectedExpiryDate: ocrExtract.detectedExpiryDate ? new Date(ocrExtract.detectedExpiryDate) : null,
        message: ocrExtract.message,
      };

      fileInfo = await uploadPdfToCloudinary(req.file, {
        userId: req.user._id,
        folder: 'documents',
      });
    } else if (req.body.fileUrl) {
      const mimeType = req.body.mimeType || 'application/pdf';
      if (mimeType !== 'application/pdf') {
        throw new AppError('Only PDF files (application/pdf) are allowed.', 400, 'INVALID_FILE_TYPE');
      }
      const fileSize = Number(req.body.fileSize || 0);
      if (fileSize > Document.MAX_PDF_BYTES) {
        throw new AppError('PDF file size cannot exceed 200 MB.', 413, 'FILE_TOO_LARGE');
      }
      fileInfo = {
        fileUrl: String(req.body.fileUrl).trim(),
        publicId: String(req.body.publicId || '').trim(),
        fileName: String(req.body.fileName || 'document.pdf').trim(),
        fileSize,
        mimeType: 'application/pdf',
      };
    } else {
      throw new AppError('A PDF file is required to create a document.', 400, 'FILE_REQUIRED');
    }

    // Determine initial status
    let status = data.status || 'Active';
    if (status === 'Active' && data.expiryDate && data.expiryDate < startOfTodayUtc()) {
      status = 'Expired';
    }

    const doc = await Document.create({
      userId: req.user._id,
      documentName: data.documentName,
      category: data.category,
      description: data.description || '',
      issueDate: data.issueDate || null,
      expiryDate: data.expiryDate || null,
      uploadDate: new Date(),
      fileUrl: fileInfo.fileUrl,
      publicId: fileInfo.publicId,
      fileName: fileInfo.fileName,
      fileSize: fileInfo.fileSize,
      mimeType: fileInfo.mimeType,
      status,
      isEmergency: Boolean(data.isEmergency),
      reminderConfig: data.reminderConfig,
      ocrData: ocrMeta,
    });

    // Schedule persistent reminders if expiryDate is provided and document is Active
    let remindersScheduled = 0;
    if (doc.expiryDate && doc.reminderConfig?.enabled && doc.status !== 'Under Updation' && doc.status !== 'Archived') {
      const createdReminders = await scheduleRecordReminders({
        user: req.user,
        relatedRecordType: 'Document',
        relatedRecordId: doc._id,
        recordTitle: doc.documentName,
        targetDate: doc.expiryDate,
        intervals: doc.reminderConfig.intervals,
        enabled: true,
      });
      remindersScheduled = createdReminders.length;
    }

    return sendCreated(res, {
      message: 'Document uploaded and saved successfully.',
      data: {
        document: doc,
        remindersScheduled,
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
 * GET /api/documents
 * Supports: search, category, status, sortBy, sortOrder, page, limit
 */
async function getDocuments(req, res, next) {
  try {
    const {
      search = '',
      category = '',
      status = '',
      sortBy = 'createdAt',
      sortOrder = 'desc',
      page = 1,
      limit = 50,
    } = req.query;

    const filter = { userId: req.user._id };

    if (category && Document.CATEGORIES.includes(category)) {
      filter.category = category;
    }
    if (status && Document.STATUSES.includes(status)) {
      filter.status = status;
    }
    if (search && search.trim()) {
      const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ documentName: regex }, { description: regex }, { category: regex }];
    }

    const allowedSortFields = ['createdAt', 'documentName', 'expiryDate', 'uploadDate', 'issueDate', 'status'];
    const safeSortField = allowedSortFields.includes(sortBy) ? sortBy : 'createdAt';
    const safeOrder = sortOrder === 'asc' ? 1 : -1;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const skip = (pageNum - 1) * limitNum;

    const [documents, total] = await Promise.all([
      Document.find(filter)
        .sort({ [safeSortField]: safeOrder })
        .skip(skip)
        .limit(limitNum),
      Document.countDocuments(filter),
    ]);

    return sendSuccess(res, {
      message: 'Documents fetched successfully.',
      data: { documents },
      meta: {
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/documents/:id
 */
async function getDocumentById(req, res, next) {
  try {
    const doc = await Document.findOne({ _id: req.params.id, userId: req.user._id });
    if (!doc) {
      throw new AppError('Document not found.', 404, 'DOCUMENT_NOT_FOUND');
    }

    const reminders = await Reminder.find({
      userId: req.user._id,
      relatedRecordType: 'Document',
      relatedRecordId: doc._id,
    }).sort({ scheduledDate: 1 });

    return sendSuccess(res, {
      message: 'Document retrieved successfully.',
      data: { document: doc, reminders },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/documents/:id
 */
async function updateDocument(req, res, next) {
  try {
    const doc = await Document.findOne({ _id: req.params.id, userId: req.user._id });
    if (!doc) {
      throw new AppError('Document not found.', 404, 'DOCUMENT_NOT_FOUND');
    }

    const data = assertValid(validateDocumentInput(req.body, { isUpdate: true }));
    const previousStatus = doc.status;
    const previousExpiry = doc.expiryDate ? doc.expiryDate.toISOString() : null;

    if (data.documentName !== undefined) doc.documentName = data.documentName;
    if (data.category !== undefined) doc.category = data.category;
    if (data.description !== undefined) doc.description = data.description;
    if (data.issueDate !== undefined) doc.issueDate = data.issueDate;
    if (data.expiryDate !== undefined) doc.expiryDate = data.expiryDate;
    if (data.reminderConfig !== undefined) doc.reminderConfig = data.reminderConfig;
    if (data.isEmergency !== undefined) doc.isEmergency = data.isEmergency;

    // Validate date consistency after partial update
    if (doc.issueDate && doc.expiryDate && doc.expiryDate < doc.issueDate) {
      throw new AppError('Expiry date cannot be earlier than issue date.', 400, 'VALIDATION_ERROR');
    }

    // Handle status transitions cleanly (including Under Updation!)
    if (data.status !== undefined && data.status !== previousStatus) {
      if (data.status === 'Under Updation') {
        // Preserve original file backup & pause reminders
        doc.status = 'Under Updation';
        doc.originalFileUrl = doc.originalFileUrl || doc.fileUrl;
        doc.originalPublicId = doc.originalPublicId || doc.publicId;
        doc.originalFileName = doc.originalFileName || doc.fileName;
        doc.originalFileSize = doc.originalFileSize || doc.fileSize;
        doc.underUpdationDate = new Date();
        if (req.body.underUpdationNotes !== undefined) {
          doc.underUpdationNotes = String(req.body.underUpdationNotes).trim();
        }
        await doc.save();
        await pauseRecordReminders(req.user._id, 'Document', doc._id);
      } else {
        doc.status = data.status;
        if (previousStatus === 'Under Updation' && data.status === 'Active') {
          doc.underUpdationDate = null;
          await doc.save();
          await resumeRecordReminders(req.user._id, 'Document', doc._id);
        } else if (data.status === 'Archived') {
          await doc.save();
          await cancelRecordReminders(req.user._id, 'Document', doc._id);
        } else {
          await doc.save();
        }
      }
    } else {
      await doc.save();
    }

    const newExpiry = doc.expiryDate ? doc.expiryDate.toISOString() : null;
    if (
      doc.status !== 'Under Updation' &&
      doc.status !== 'Archived' &&
      (newExpiry !== previousExpiry || data.reminderConfig !== undefined)
    ) {
      await scheduleRecordReminders({
        user: req.user,
        relatedRecordType: 'Document',
        relatedRecordId: doc._id,
        recordTitle: doc.documentName,
        targetDate: doc.expiryDate,
        intervals: doc.reminderConfig?.intervals,
        enabled: doc.reminderConfig?.enabled !== false,
      });
    }

    return sendSuccess(res, {
      message: 'Document updated successfully.',
      data: { document: doc },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/documents/:id/under-updation
 * Enters or exits the "Under Updation" workflow:
 *  - Sets status to "Under Updation"
 *  - Pauses reminders
 *  - Preserves original file URL & keeps original file accessible
 */
async function toggleUnderUpdation(req, res, next) {
  try {
    const doc = await Document.findOne({ _id: req.params.id, userId: req.user._id });
    if (!doc) {
      throw new AppError('Document not found.', 404, 'DOCUMENT_NOT_FOUND');
    }

    const enable = req.body.enable !== undefined ? Boolean(req.body.enable) : doc.status !== 'Under Updation';

    if (enable) {
      doc.status = 'Under Updation';
      doc.originalFileUrl = doc.originalFileUrl || doc.fileUrl;
      doc.originalPublicId = doc.originalPublicId || doc.publicId;
      doc.originalFileName = doc.originalFileName || doc.fileName;
      doc.originalFileSize = doc.originalFileSize || doc.fileSize;
      doc.underUpdationDate = new Date();
      doc.underUpdationNotes = String(req.body.notes || '').trim();
      await doc.save();

      const pausedCount = await pauseRecordReminders(req.user._id, 'Document', doc._id);

      return sendSuccess(res, {
        message: 'Document marked as Under Updation. Reminders are paused and your original file remains accessible.',
        data: { document: doc, pausedReminders: pausedCount },
      });
    }

    // Revert back to Active (or Expired if expiryDate is past)
    doc.status = doc.expiryDate && doc.expiryDate < startOfTodayUtc() ? 'Expired' : 'Active';
    doc.underUpdationDate = null;
    await doc.save();

    const resumedCount = await resumeRecordReminders(req.user._id, 'Document', doc._id);

    return sendSuccess(res, {
      message: 'Document returned to Active status and paused reminders have been resumed.',
      data: { document: doc, resumedReminders: resumedCount },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/documents/:id/replace
 * Replaces the PDF of an existing logical Document record (especially after "Under Updation").
 *  - Uploads new PDF first; if upload fails, original document is 100% preserved.
 *  - Updates the SAME logical document record (no duplicate).
 *  - Saves previous file reference in versionHistory.
 *  - Updates metadata & dates, sets status to Active, and resets reminders.
 */
async function replaceDocument(req, res, next) {
  try {
    const doc = await Document.findOne({ _id: req.params.id, userId: req.user._id });
    if (!doc) {
      if (req.file?.path) await removeTempFile(req.file.path);
      throw new AppError('Document not found.', 404, 'DOCUMENT_NOT_FOUND');
    }

    // Validate optional updated metadata fields BEFORE uploading
    const metadataUpdate = assertValid(validateDocumentInput(req.body, { isUpdate: true }));

    let newFileInfo = null;
    if (req.file) {
      // Upload replacement file first — if Cloudinary fails, we throw and preserve original document untouched!
      newFileInfo = await uploadPdfToCloudinary(req.file, {
        userId: req.user._id,
        folder: 'documents',
      });
    } else if (req.body.fileUrl) {
      const mimeType = req.body.mimeType || 'application/pdf';
      if (mimeType !== 'application/pdf') {
        throw new AppError('Only PDF files (application/pdf) are allowed.', 400, 'INVALID_FILE_TYPE');
      }
      newFileInfo = {
        fileUrl: String(req.body.fileUrl).trim(),
        publicId: String(req.body.publicId || '').trim(),
        fileName: String(req.body.fileName || 'replacement.pdf').trim(),
        fileSize: Number(req.body.fileSize || 0),
        mimeType: 'application/pdf',
      };
    } else {
      throw new AppError('A replacement PDF file is required.', 400, 'FILE_REQUIRED');
    }

    // Record previous version in versionHistory before switching active fileUrl
    doc.versionHistory = doc.versionHistory || [];
    doc.versionHistory.push({
      fileUrl: doc.fileUrl,
      publicId: doc.publicId,
      fileName: doc.fileName,
      fileSize: doc.fileSize,
      replacedAt: new Date(),
      notes: String(req.body.notes || 'Replaced document PDF').trim(),
    });

    // Update the SAME logical document record
    doc.fileUrl = newFileInfo.fileUrl;
    doc.publicId = newFileInfo.publicId;
    doc.fileName = newFileInfo.fileName;
    doc.fileSize = newFileInfo.fileSize;
    doc.mimeType = newFileInfo.mimeType;
    doc.uploadDate = new Date();

    if (metadataUpdate.documentName !== undefined) doc.documentName = metadataUpdate.documentName;
    if (metadataUpdate.category !== undefined) doc.category = metadataUpdate.category;
    if (metadataUpdate.description !== undefined) doc.description = metadataUpdate.description;
    if (metadataUpdate.issueDate !== undefined) doc.issueDate = metadataUpdate.issueDate;
    if (metadataUpdate.expiryDate !== undefined) doc.expiryDate = metadataUpdate.expiryDate;
    if (metadataUpdate.reminderConfig !== undefined) doc.reminderConfig = metadataUpdate.reminderConfig;

    // Clear Under Updation state and mark Active
    doc.originalFileUrl = null;
    doc.originalPublicId = null;
    doc.originalFileName = null;
    doc.originalFileSize = 0;
    doc.underUpdationDate = null;
    doc.underUpdationNotes = '';
    doc.status = doc.expiryDate && doc.expiryDate < startOfTodayUtc() ? 'Expired' : 'Active';

    await doc.save();

    // Reset reminders for the updated document and dates
    const newReminders = await scheduleRecordReminders({
      user: req.user,
      relatedRecordType: 'Document',
      relatedRecordId: doc._id,
      recordTitle: doc.documentName,
      targetDate: doc.expiryDate,
      intervals: doc.reminderConfig?.intervals,
      enabled: doc.reminderConfig?.enabled !== false,
    });

    return sendSuccess(res, {
      message: 'Document replaced successfully. Status set to Active and reminders have been reset.',
      data: {
        document: doc,
        remindersScheduled: newReminders.length,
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
 * DELETE /api/documents/:id
 */
async function deleteDocument(req, res, next) {
  try {
    const doc = await Document.findOne({ _id: req.params.id, userId: req.user._id });
    if (!doc) {
      throw new AppError('Document not found.', 404, 'DOCUMENT_NOT_FOUND');
    }

    // Cancel reminders immediately
    await cancelRecordReminders(req.user._id, 'Document', doc._id);

    // Best-effort cleanup in Cloudinary for current and historical files
    const publicIds = new Set();
    if (doc.publicId) publicIds.add(doc.publicId);
    if (doc.originalPublicId) publicIds.add(doc.originalPublicId);
    for (const v of doc.versionHistory || []) {
      if (v.publicId) publicIds.add(v.publicId);
    }
    for (const pid of publicIds) {
      await deletePdfFromCloudinary(pid);
    }

    await Document.deleteOne({ _id: doc._id, userId: req.user._id });

    return sendSuccess(res, {
      message: 'Document and its scheduled reminders were deleted successfully.',
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/documents/:id/download
 */
async function downloadDocument(req, res, next) {
  try {
    const doc = await Document.findOne({ _id: req.params.id, userId: req.user._id });
    if (!doc) {
      throw new AppError('Document not found.', 404, 'DOCUMENT_NOT_FOUND');
    }

    const useOriginal = req.query.version === 'original' && doc.originalFileUrl;
    const targetUrl = useOriginal ? doc.originalFileUrl : doc.fileUrl;
    const targetPublicId = useOriginal ? doc.originalPublicId : doc.publicId;
    const targetFileName = useOriginal ? doc.originalFileName || doc.fileName : doc.fileName;

    const downloadUrl = buildDownloadUrl(targetUrl, targetPublicId, targetFileName);

    if (req.query.redirect === 'true') {
      return res.redirect(downloadUrl);
    }

    return sendSuccess(res, {
      message: 'Download link generated successfully.',
      data: {
        documentId: doc._id,
        documentName: doc.documentName,
        fileName: targetFileName,
        fileSize: useOriginal ? doc.originalFileSize : doc.fileSize,
        mimeType: doc.mimeType,
        viewUrl: targetUrl,
        downloadUrl,
      },
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  extractDocumentOcr,
  createDocument,
  getDocuments,
  getDocumentById,
  updateDocument,
  toggleUnderUpdation,
  replaceDocument,
  deleteDocument,
  downloadDocument,
};
