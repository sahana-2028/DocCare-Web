const ServiceRecord = require('../../../database/models/ServiceRecord');
const Warranty = require('../../../database/models/Warranty');
const AppError = require('../utils/AppError');
const { sendSuccess, sendCreated } = require('../utils/apiResponse');
const { assertValid } = require('../middleware/validateMiddleware');
const { removeTempFile } = require('../middleware/uploadMiddleware');
const { validateServiceRecordInput } = require('../validators/serviceRecordValidator');
const { uploadPdfToCloudinary, deletePdfFromCloudinary } = require('../services/storageService');
const { extractRecordMetadata, analyzeTextByRecordType } = require('../services/ocrService');
const { scheduleRecordReminders, cancelRecordReminders } = require('../services/reminderService');

/**
 * POST /api/service-records/extract-ocr
 * Extracts candidate product name, service centre, service date, next service date, amount & notes from a PDF.
 */
async function extractServiceOcr(req, res, next) {
  try {
    const clientText = typeof req.body?.extractedText === 'string' ? req.body.extractedText : '';
    if (!req.file && !clientText.trim()) {
      throw new AppError('Please select a PDF file to scan for service details.', 400, 'FILE_REQUIRED');
    }

    const ocrResult = req.file
      ? await extractRecordMetadata(req.file.path, 'service')
      : analyzeTextByRecordType(clientText, 'service', req.body?.method || 'browser-tesseract-ocr');

    return sendSuccess(res, {
      message: ocrResult.message,
      data: {
        ocr: {
          status: ocrResult.status,
          method: ocrResult.method,
          detectedProductName: ocrResult.detectedProductName || null,
          detectedServiceCentre: ocrResult.detectedServiceCentre || null,
          detectedServiceDate: ocrResult.detectedServiceDate || null,
          detectedNextServiceDate: ocrResult.detectedNextServiceDate || null,
          detectedAmountPaid: ocrResult.detectedAmountPaid ?? null,
          detectedDescription: ocrResult.detectedDescription || null,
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
 * POST /api/service-records
 */
async function createServiceRecord(req, res, next) {
  try {
    const data = assertValid(validateServiceRecordInput(req.body, { isUpdate: false }));

    // Verify ownership of relatedWarrantyId if provided
    if (data.relatedWarrantyId) {
      const warranty = await Warranty.findOne({ _id: data.relatedWarrantyId, userId: req.user._id });
      if (!warranty) {
        throw new AppError('Related warranty not found for your account.', 404, 'WARRANTY_NOT_FOUND');
      }
    }

    let attachedFile = {
      fileUrl: null,
      publicId: null,
      fileName: null,
      fileSize: 0,
      mimeType: null,
    };

    if (req.file) {
      attachedFile = await uploadPdfToCloudinary(req.file, {
        userId: req.user._id,
        folder: 'service-records',
      });
    } else if (req.body.attachedFileUrl || req.body.fileUrl) {
      attachedFile = {
        fileUrl: String(req.body.attachedFileUrl || req.body.fileUrl).trim(),
        publicId: String(req.body.attachedPublicId || req.body.publicId || '').trim() || null,
        fileName: String(req.body.attachedFileName || req.body.fileName || 'service-receipt.pdf').trim(),
        fileSize: Number(req.body.attachedFileSize || req.body.fileSize || 0),
        mimeType: 'application/pdf',
      };
    }

    const serviceRecord = await ServiceRecord.create({
      userId: req.user._id,
      relatedWarrantyId: data.relatedWarrantyId || null,
      productName: data.productName,
      serviceDate: data.serviceDate,
      serviceCentre: data.serviceCentre,
      description: data.description,
      amountPaid: data.amountPaid || 0,
      nextServiceDate: data.nextServiceDate || null,
      attachedFile,
    });

    let remindersScheduled = 0;
    if (serviceRecord.nextServiceDate) {
      const reminders = await scheduleRecordReminders({
        user: req.user,
        relatedRecordType: 'ServiceRecord',
        relatedRecordId: serviceRecord._id,
        recordTitle: serviceRecord.productName,
        targetDate: serviceRecord.nextServiceDate,
        enabled: true,
      });
      remindersScheduled = reminders.length;
    }

    return sendCreated(res, {
      message: 'Service record added successfully.',
      data: { serviceRecord, remindersScheduled },
    });
  } catch (err) {
    if (req.file?.path) await removeTempFile(req.file.path);
    return next(err);
  }
}

/**
 * GET /api/service-records
 */
async function getServiceRecords(req, res, next) {
  try {
    const {
      search = '',
      relatedWarrantyId = '',
      hasNextService = '',
      sortBy = 'serviceDate',
      sortOrder = 'desc',
      page = 1,
      limit = 50,
    } = req.query;

    const filter = { userId: req.user._id };

    if (relatedWarrantyId) {
      filter.relatedWarrantyId = relatedWarrantyId;
    }
    if (hasNextService === 'true') {
      filter.nextServiceDate = { $ne: null };
    }
    if (search && search.trim()) {
      const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ productName: regex }, { serviceCentre: regex }, { description: regex }];
    }

    const allowedSorts = ['serviceDate', 'nextServiceDate', 'amountPaid', 'productName', 'createdAt'];
    const safeSort = allowedSorts.includes(sortBy) ? sortBy : 'serviceDate';
    const safeOrder = sortOrder === 'asc' ? 1 : -1;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const skip = (pageNum - 1) * limitNum;

    const [serviceRecords, total] = await Promise.all([
      ServiceRecord.find(filter)
        .populate('relatedWarrantyId', 'productName brand warrantyEndDate status')
        .sort({ [safeSort]: safeOrder })
        .skip(skip)
        .limit(limitNum),
      ServiceRecord.countDocuments(filter),
    ]);

    const totalSpent = serviceRecords.reduce((sum, r) => sum + (r.amountPaid || 0), 0);

    return sendSuccess(res, {
      message: 'Service records fetched successfully.',
      data: { serviceRecords, summary: { totalRecords: total, totalSpent } },
      meta: { total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/service-records/:id
 */
async function getServiceRecordById(req, res, next) {
  try {
    const record = await ServiceRecord.findOne({ _id: req.params.id, userId: req.user._id }).populate(
      'relatedWarrantyId',
      'productName brand warrantyEndDate status'
    );
    if (!record) {
      throw new AppError('Service record not found.', 404, 'SERVICE_RECORD_NOT_FOUND');
    }

    return sendSuccess(res, {
      message: 'Service record retrieved successfully.',
      data: { serviceRecord: record },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/service-records/:id
 */
async function updateServiceRecord(req, res, next) {
  try {
    const record = await ServiceRecord.findOne({ _id: req.params.id, userId: req.user._id });
    if (!record) {
      if (req.file?.path) await removeTempFile(req.file.path);
      throw new AppError('Service record not found.', 404, 'SERVICE_RECORD_NOT_FOUND');
    }

    const data = assertValid(validateServiceRecordInput(req.body, { isUpdate: true }));

    if (data.relatedWarrantyId) {
      const warranty = await Warranty.findOne({ _id: data.relatedWarrantyId, userId: req.user._id });
      if (!warranty) {
        throw new AppError('Related warranty not found for your account.', 404, 'WARRANTY_NOT_FOUND');
      }
    }

    if (req.file) {
      const uploaded = await uploadPdfToCloudinary(req.file, {
        userId: req.user._id,
        folder: 'service-records',
      });
      if (record.attachedFile?.publicId) {
        await deletePdfFromCloudinary(record.attachedFile.publicId);
      }
      record.attachedFile = uploaded;
    }

    if (data.productName !== undefined) record.productName = data.productName;
    if (data.serviceDate !== undefined) record.serviceDate = data.serviceDate;
    if (data.serviceCentre !== undefined) record.serviceCentre = data.serviceCentre;
    if (data.description !== undefined) record.description = data.description;
    if (data.amountPaid !== undefined) record.amountPaid = data.amountPaid;
    if (data.nextServiceDate !== undefined) record.nextServiceDate = data.nextServiceDate;
    if (data.relatedWarrantyId !== undefined) record.relatedWarrantyId = data.relatedWarrantyId;

    await record.save();

    if (record.nextServiceDate) {
      await scheduleRecordReminders({
        user: req.user,
        relatedRecordType: 'ServiceRecord',
        relatedRecordId: record._id,
        recordTitle: record.productName,
        targetDate: record.nextServiceDate,
        enabled: true,
      });
    } else {
      await cancelRecordReminders(req.user._id, 'ServiceRecord', record._id);
    }

    return sendSuccess(res, {
      message: 'Service record updated successfully.',
      data: { serviceRecord: record },
    });
  } catch (err) {
    if (req.file?.path) await removeTempFile(req.file.path);
    return next(err);
  }
}

/**
 * DELETE /api/service-records/:id
 */
async function deleteServiceRecord(req, res, next) {
  try {
    const record = await ServiceRecord.findOne({ _id: req.params.id, userId: req.user._id });
    if (!record) {
      throw new AppError('Service record not found.', 404, 'SERVICE_RECORD_NOT_FOUND');
    }

    await cancelRecordReminders(req.user._id, 'ServiceRecord', record._id);
    if (record.attachedFile?.publicId) {
      await deletePdfFromCloudinary(record.attachedFile.publicId);
    }

    await ServiceRecord.deleteOne({ _id: record._id, userId: req.user._id });

    return sendSuccess(res, {
      message: 'Service record deleted successfully.',
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  extractServiceOcr,
  createServiceRecord,
  getServiceRecords,
  getServiceRecordById,
  updateServiceRecord,
  deleteServiceRecord,
};
