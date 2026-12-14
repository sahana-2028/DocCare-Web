const Warranty = require('../../../database/models/Warranty');
const Reminder = require('../../../database/models/Reminder');
const ServiceRecord = require('../../../database/models/ServiceRecord');
const AppError = require('../utils/AppError');
const { sendSuccess, sendCreated } = require('../utils/apiResponse');
const { assertValid } = require('../middleware/validateMiddleware');
const { removeTempFile } = require('../middleware/uploadMiddleware');
const { validateWarrantyInput } = require('../validators/warrantyValidator');
const { uploadPdfToCloudinary, deletePdfFromCloudinary } = require('../services/storageService');
const { extractRecordMetadata, analyzeTextByRecordType } = require('../services/ocrService');
const { scheduleRecordReminders, cancelRecordReminders } = require('../services/reminderService');
const { startOfTodayUtc } = require('../utils/dateUtils');

/**
 * POST /api/warranties/extract-ocr
 * Extracts candidate product name, brand, category, purchase/start/end dates, and notes from a PDF.
 */
async function extractWarrantyOcr(req, res, next) {
  try {
    const clientText = typeof req.body?.extractedText === 'string' ? req.body.extractedText : '';
    if (!req.file && !clientText.trim()) {
      throw new AppError('Please select a PDF file to scan for warranty details.', 400, 'FILE_REQUIRED');
    }

    const ocrResult = req.file
      ? await extractRecordMetadata(req.file.path, 'warranty')
      : analyzeTextByRecordType(clientText, 'warranty', req.body?.method || 'browser-tesseract-ocr');

    return sendSuccess(res, {
      message: ocrResult.message,
      data: {
        ocr: {
          status: ocrResult.status,
          method: ocrResult.method,
          detectedProductName: ocrResult.detectedProductName || null,
          detectedBrand: ocrResult.detectedBrand || null,
          detectedCategory: ocrResult.detectedCategory || null,
          detectedPurchaseDate: ocrResult.detectedPurchaseDate || null,
          detectedWarrantyStartDate: ocrResult.detectedWarrantyStartDate || null,
          detectedWarrantyEndDate: ocrResult.detectedWarrantyEndDate || null,
          detectedNotes: ocrResult.detectedNotes || null,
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
 * POST /api/warranties
 */
async function createWarranty(req, res, next) {
  try {
    const data = assertValid(validateWarrantyInput(req.body, { isUpdate: false }));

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
        folder: 'warranties',
      });
    } else if (req.body.attachedFileUrl || req.body.fileUrl) {
      attachedFile = {
        fileUrl: String(req.body.attachedFileUrl || req.body.fileUrl).trim(),
        publicId: String(req.body.attachedPublicId || req.body.publicId || '').trim() || null,
        fileName: String(req.body.attachedFileName || req.body.fileName || 'warranty.pdf').trim(),
        fileSize: Number(req.body.attachedFileSize || req.body.fileSize || 0),
        mimeType: 'application/pdf',
      };
    }

    let status = data.status || 'Active';
    if (status === 'Active' && data.warrantyEndDate < startOfTodayUtc()) {
      status = 'Expired';
    }

    const warranty = await Warranty.create({
      userId: req.user._id,
      productName: data.productName,
      brand: data.brand || '',
      category: data.category || 'Electronics',
      purchaseDate: data.purchaseDate || null,
      warrantyStartDate: data.warrantyStartDate,
      warrantyEndDate: data.warrantyEndDate,
      status,
      attachedFile,
      description: data.description || '',
      reminderConfig: data.reminderConfig,
    });

    let remindersScheduled = 0;
    if (warranty.status === 'Active' && warranty.reminderConfig?.enabled !== false) {
      const reminders = await scheduleRecordReminders({
        user: req.user,
        relatedRecordType: 'Warranty',
        relatedRecordId: warranty._id,
        recordTitle: warranty.brand ? `${warranty.brand} ${warranty.productName}` : warranty.productName,
        targetDate: warranty.warrantyEndDate,
        intervals: warranty.reminderConfig?.intervals,
        enabled: true,
      });
      remindersScheduled = reminders.length;
    }

    return sendCreated(res, {
      message: 'Warranty created successfully.',
      data: { warranty, remindersScheduled },
    });
  } catch (err) {
    if (req.file?.path) await removeTempFile(req.file.path);
    return next(err);
  }
}

/**
 * GET /api/warranties
 */
async function getWarranties(req, res, next) {
  try {
    const {
      search = '',
      category = '',
      status = '',
      view = '', // 'upcoming' returns active warranties expiring in next 30 days
      sortBy = 'warrantyEndDate',
      sortOrder = 'asc',
      page = 1,
      limit = 50,
    } = req.query;

    const todayStart = startOfTodayUtc();
    const in30Days = new Date(todayStart.getTime() + 30 * 24 * 60 * 60 * 1000);

    // Sync expired warranties for this user
    await Warranty.updateMany(
      { userId: req.user._id, status: 'Active', warrantyEndDate: { $lt: todayStart } },
      { $set: { status: 'Expired' } }
    );

    const filter = { userId: req.user._id };
    if (category && Warranty.CATEGORIES.includes(category)) filter.category = category;
    if (status && Warranty.STATUSES.includes(status)) filter.status = status;

    if (view === 'upcoming') {
      filter.status = 'Active';
      filter.warrantyEndDate = { $gte: todayStart, $lte: in30Days };
    }

    if (search && search.trim()) {
      const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ productName: regex }, { brand: regex }, { description: regex }];
    }

    const allowedSorts = ['warrantyEndDate', 'warrantyStartDate', 'purchaseDate', 'productName', 'createdAt'];
    const safeSort = allowedSorts.includes(sortBy) ? sortBy : 'warrantyEndDate';
    const safeOrder = sortOrder === 'desc' ? -1 : 1;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const skip = (pageNum - 1) * limitNum;

    const [warranties, total, activeCount, expiredCount, upcomingCount] = await Promise.all([
      Warranty.find(filter)
        .sort({ [safeSort]: safeOrder })
        .skip(skip)
        .limit(limitNum),
      Warranty.countDocuments(filter),
      Warranty.countDocuments({ userId: req.user._id, status: 'Active' }),
      Warranty.countDocuments({ userId: req.user._id, status: 'Expired' }),
      Warranty.countDocuments({
        userId: req.user._id,
        status: 'Active',
        warrantyEndDate: { $gte: todayStart, $lte: in30Days },
      }),
    ]);

    return sendSuccess(res, {
      message: 'Warranties fetched successfully.',
      data: {
        warranties,
        summary: { activeCount, expiredCount, upcomingCount },
      },
      meta: { total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/warranties/:id
 */
async function getWarrantyById(req, res, next) {
  try {
    const warranty = await Warranty.findOne({ _id: req.params.id, userId: req.user._id });
    if (!warranty) {
      throw new AppError('Warranty not found.', 404, 'WARRANTY_NOT_FOUND');
    }

    const [reminders, serviceHistory] = await Promise.all([
      Reminder.find({
        userId: req.user._id,
        relatedRecordType: 'Warranty',
        relatedRecordId: warranty._id,
      }).sort({ scheduledDate: 1 }),
      ServiceRecord.find({
        userId: req.user._id,
        relatedWarrantyId: warranty._id,
      }).sort({ serviceDate: -1 }),
    ]);

    return sendSuccess(res, {
      message: 'Warranty retrieved successfully.',
      data: { warranty, reminders, serviceHistory },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/warranties/:id
 */
async function updateWarranty(req, res, next) {
  try {
    const warranty = await Warranty.findOne({ _id: req.params.id, userId: req.user._id });
    if (!warranty) {
      if (req.file?.path) await removeTempFile(req.file.path);
      throw new AppError('Warranty not found.', 404, 'WARRANTY_NOT_FOUND');
    }

    const data = assertValid(validateWarrantyInput(req.body, { isUpdate: true }));

    if (req.file) {
      const uploaded = await uploadPdfToCloudinary(req.file, {
        userId: req.user._id,
        folder: 'warranties',
      });
      if (warranty.attachedFile?.publicId) {
        await deletePdfFromCloudinary(warranty.attachedFile.publicId);
      }
      warranty.attachedFile = uploaded;
    }

    if (data.productName !== undefined) warranty.productName = data.productName;
    if (data.brand !== undefined) warranty.brand = data.brand;
    if (data.category !== undefined) warranty.category = data.category;
    if (data.purchaseDate !== undefined) warranty.purchaseDate = data.purchaseDate;
    if (data.warrantyStartDate !== undefined) warranty.warrantyStartDate = data.warrantyStartDate;
    if (data.warrantyEndDate !== undefined) warranty.warrantyEndDate = data.warrantyEndDate;
    if (data.description !== undefined) warranty.description = data.description;
    if (data.reminderConfig !== undefined) warranty.reminderConfig = data.reminderConfig;

    if (warranty.warrantyEndDate < warranty.warrantyStartDate) {
      throw new AppError('Warranty end date cannot be earlier than start date.', 400, 'VALIDATION_ERROR');
    }

    if (data.status !== undefined) {
      warranty.status = data.status;
    } else if (warranty.status !== 'Claimed') {
      warranty.status = warranty.warrantyEndDate < startOfTodayUtc() ? 'Expired' : 'Active';
    }

    await warranty.save();

    if (warranty.status === 'Active' && warranty.reminderConfig?.enabled !== false) {
      await scheduleRecordReminders({
        user: req.user,
        relatedRecordType: 'Warranty',
        relatedRecordId: warranty._id,
        recordTitle: warranty.brand ? `${warranty.brand} ${warranty.productName}` : warranty.productName,
        targetDate: warranty.warrantyEndDate,
        intervals: warranty.reminderConfig?.intervals,
        enabled: true,
      });
    } else {
      await cancelRecordReminders(req.user._id, 'Warranty', warranty._id);
    }

    return sendSuccess(res, {
      message: 'Warranty updated successfully.',
      data: { warranty },
    });
  } catch (err) {
    if (req.file?.path) await removeTempFile(req.file.path);
    return next(err);
  }
}

/**
 * DELETE /api/warranties/:id
 */
async function deleteWarranty(req, res, next) {
  try {
    const warranty = await Warranty.findOne({ _id: req.params.id, userId: req.user._id });
    if (!warranty) {
      throw new AppError('Warranty not found.', 404, 'WARRANTY_NOT_FOUND');
    }

    await cancelRecordReminders(req.user._id, 'Warranty', warranty._id);
    if (warranty.attachedFile?.publicId) {
      await deletePdfFromCloudinary(warranty.attachedFile.publicId);
    }

    await Warranty.deleteOne({ _id: warranty._id, userId: req.user._id });

    return sendSuccess(res, {
      message: 'Warranty and associated reminders deleted successfully.',
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  extractWarrantyOcr,
  createWarranty,
  getWarranties,
  getWarrantyById,
  updateWarranty,
  deleteWarranty,
};
