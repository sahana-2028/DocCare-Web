const Bill = require('../../../database/models/Bill');
const Reminder = require('../../../database/models/Reminder');
const AppError = require('../utils/AppError');
const { sendSuccess, sendCreated } = require('../utils/apiResponse');
const { assertValid } = require('../middleware/validateMiddleware');
const { removeTempFile } = require('../middleware/uploadMiddleware');
const { validateBillInput } = require('../validators/billValidator');
const { uploadPdfToCloudinary, deletePdfFromCloudinary } = require('../services/storageService');
const { extractRecordMetadata, analyzeTextByRecordType } = require('../services/ocrService');
const { scheduleRecordReminders, cancelRecordReminders } = require('../services/reminderService');
const { calculateNextRecurringDate, startOfTodayUtc } = require('../utils/dateUtils');

/**
 * POST /api/bills/extract-ocr
 * Extracts candidate bill name, category, amount, due date, and notes from a PDF before saving.
 */
async function extractBillOcr(req, res, next) {
  try {
    const clientText = typeof req.body?.extractedText === 'string' ? req.body.extractedText : '';
    if (!req.file && !clientText.trim()) {
      throw new AppError('Please select a PDF file to scan for bill details.', 400, 'FILE_REQUIRED');
    }

    const ocrResult = req.file
      ? await extractRecordMetadata(req.file.path, 'bill')
      : analyzeTextByRecordType(clientText, 'bill', req.body?.method || 'browser-tesseract-ocr');

    return sendSuccess(res, {
      message: ocrResult.message,
      data: {
        ocr: {
          status: ocrResult.status,
          method: ocrResult.method,
          detectedBillName: ocrResult.detectedBillName || null,
          detectedCategory: ocrResult.detectedCategory || null,
          detectedAmount: ocrResult.detectedAmount ?? null,
          detectedDueDate: ocrResult.detectedDueDate || null,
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
 * POST /api/bills
 */
async function createBill(req, res, next) {
  try {
    const data = assertValid(validateBillInput(req.body, { isUpdate: false }));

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
        folder: 'bills',
      });
    } else if (req.body.attachedFileUrl || req.body.fileUrl) {
      attachedFile = {
        fileUrl: String(req.body.attachedFileUrl || req.body.fileUrl).trim(),
        publicId: String(req.body.attachedPublicId || req.body.publicId || '').trim() || null,
        fileName: String(req.body.attachedFileName || req.body.fileName || 'bill.pdf').trim(),
        fileSize: Number(req.body.attachedFileSize || req.body.fileSize || 0),
        mimeType: 'application/pdf',
      };
    }

    const nextDueDate = data.recurrence?.isRecurring
      ? calculateNextRecurringDate(data.dueDate, data.recurrence.frequency)
      : null;

    let paymentStatus = data.paymentStatus || 'Pending';
    if (paymentStatus === 'Pending' && data.dueDate < startOfTodayUtc()) {
      paymentStatus = 'Overdue';
    }

    const bill = await Bill.create({
      userId: req.user._id,
      billName: data.billName,
      category: data.category,
      amount: data.amount,
      currency: data.currency || 'INR',
      dueDate: data.dueDate,
      paymentDate: paymentStatus === 'Paid' ? data.paymentDate || new Date() : null,
      recurrence: {
        isRecurring: Boolean(data.recurrence?.isRecurring),
        frequency: data.recurrence?.frequency || 'None',
        nextDueDate,
      },
      paymentStatus,
      attachedFile,
      description: data.description || '',
      reminderConfig: data.reminderConfig,
    });

    // Do NOT schedule reminders for already Paid bills
    let remindersScheduled = 0;
    if (bill.paymentStatus !== 'Paid' && bill.reminderConfig?.enabled !== false) {
      const reminders = await scheduleRecordReminders({
        user: req.user,
        relatedRecordType: 'Bill',
        relatedRecordId: bill._id,
        recordTitle: `${bill.billName} (${bill.currency} ${bill.amount})`,
        targetDate: bill.dueDate,
        intervals: bill.reminderConfig?.intervals,
        enabled: true,
      });
      remindersScheduled = reminders.length;
    }

    return sendCreated(res, {
      message: 'Bill created successfully.',
      data: { bill, remindersScheduled },
    });
  } catch (err) {
    if (req.file?.path) await removeTempFile(req.file.path);
    return next(err);
  }
}

/**
 * GET /api/bills
 */
async function getBills(req, res, next) {
  try {
    const {
      search = '',
      category = '',
      paymentStatus = '',
      isRecurring = '',
      sortBy = 'dueDate',
      sortOrder = 'asc',
      page = 1,
      limit = 50,
    } = req.query;

    // Auto-mark pending bills past due date as Overdue for this user
    await Bill.updateMany(
      { userId: req.user._id, paymentStatus: 'Pending', dueDate: { $lt: startOfTodayUtc() } },
      { $set: { paymentStatus: 'Overdue' } }
    );

    const filter = { userId: req.user._id };
    if (category && Bill.CATEGORIES.includes(category)) filter.category = category;
    if (paymentStatus && Bill.STATUSES.includes(paymentStatus)) filter.paymentStatus = paymentStatus;
    if (isRecurring === 'true') filter['recurrence.isRecurring'] = true;
    if (isRecurring === 'false') filter['recurrence.isRecurring'] = false;

    if (search && search.trim()) {
      const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ billName: regex }, { category: regex }, { description: regex }];
    }

    const allowedSorts = ['dueDate', 'amount', 'createdAt', 'billName', 'paymentStatus'];
    const safeSort = allowedSorts.includes(sortBy) ? sortBy : 'dueDate';
    const safeOrder = sortOrder === 'desc' ? -1 : 1;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const skip = (pageNum - 1) * limitNum;

    const [bills, total, allUserBills] = await Promise.all([
      Bill.find(filter)
        .sort({ [safeSort]: safeOrder })
        .skip(skip)
        .limit(limitNum),
      Bill.countDocuments(filter),
      Bill.find({ userId: req.user._id }).select('paymentStatus amount'),
    ]);

    const summary = {
      pendingCount: 0,
      pendingTotal: 0,
      overdueCount: 0,
      overdueTotal: 0,
      paidCount: 0,
      paidTotal: 0,
    };

    for (const b of allUserBills) {
      if (b.paymentStatus === 'Pending') {
        summary.pendingCount += 1;
        summary.pendingTotal += b.amount;
      } else if (b.paymentStatus === 'Overdue') {
        summary.overdueCount += 1;
        summary.overdueTotal += b.amount;
      } else if (b.paymentStatus === 'Paid') {
        summary.paidCount += 1;
        summary.paidTotal += b.amount;
      }
    }

    return sendSuccess(res, {
      message: 'Bills fetched successfully.',
      data: { bills, summary },
      meta: { total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/bills/:id
 */
async function getBillById(req, res, next) {
  try {
    const bill = await Bill.findOne({ _id: req.params.id, userId: req.user._id });
    if (!bill) {
      throw new AppError('Bill not found.', 404, 'BILL_NOT_FOUND');
    }

    const reminders = await Reminder.find({
      userId: req.user._id,
      relatedRecordType: 'Bill',
      relatedRecordId: bill._id,
    }).sort({ scheduledDate: 1 });

    return sendSuccess(res, {
      message: 'Bill retrieved successfully.',
      data: { bill, reminders },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/bills/:id
 */
async function updateBill(req, res, next) {
  try {
    const bill = await Bill.findOne({ _id: req.params.id, userId: req.user._id });
    if (!bill) {
      if (req.file?.path) await removeTempFile(req.file.path);
      throw new AppError('Bill not found.', 404, 'BILL_NOT_FOUND');
    }

    const data = assertValid(validateBillInput(req.body, { isUpdate: true }));

    if (req.file) {
      const uploaded = await uploadPdfToCloudinary(req.file, {
        userId: req.user._id,
        folder: 'bills',
      });
      if (bill.attachedFile?.publicId) {
        await deletePdfFromCloudinary(bill.attachedFile.publicId);
      }
      bill.attachedFile = uploaded;
    }

    if (data.billName !== undefined) bill.billName = data.billName;
    if (data.category !== undefined) bill.category = data.category;
    if (data.amount !== undefined) bill.amount = data.amount;
    if (data.currency !== undefined) bill.currency = data.currency;
    if (data.dueDate !== undefined) bill.dueDate = data.dueDate;
    if (data.paymentDate !== undefined) bill.paymentDate = data.paymentDate;
    if (data.description !== undefined) bill.description = data.description;
    if (data.reminderConfig !== undefined) bill.reminderConfig = data.reminderConfig;

    if (data.recurrence !== undefined) {
      bill.recurrence = {
        isRecurring: data.recurrence.isRecurring,
        frequency: data.recurrence.frequency,
        nextDueDate: data.recurrence.isRecurring
          ? calculateNextRecurringDate(bill.dueDate, data.recurrence.frequency)
          : null,
      };
    } else if (data.dueDate && bill.recurrence?.isRecurring) {
      bill.recurrence.nextDueDate = calculateNextRecurringDate(bill.dueDate, bill.recurrence.frequency);
    }

    if (data.paymentStatus !== undefined) {
      bill.paymentStatus = data.paymentStatus;
      if (data.paymentStatus === 'Paid' && !bill.paymentDate) {
        bill.paymentDate = new Date();
      }
      if (data.paymentStatus !== 'Paid') {
        bill.paymentDate = null;
      }
    } else if (bill.paymentStatus !== 'Paid') {
      bill.paymentStatus = bill.dueDate < startOfTodayUtc() ? 'Overdue' : 'Pending';
    }

    await bill.save();

    if (bill.paymentStatus === 'Paid') {
      await cancelRecordReminders(req.user._id, 'Bill', bill._id);
    } else {
      await scheduleRecordReminders({
        user: req.user,
        relatedRecordType: 'Bill',
        relatedRecordId: bill._id,
        recordTitle: `${bill.billName} (${bill.currency} ${bill.amount})`,
        targetDate: bill.dueDate,
        intervals: bill.reminderConfig?.intervals,
        enabled: bill.reminderConfig?.enabled !== false,
      });
    }

    return sendSuccess(res, {
      message: 'Bill updated successfully.',
      data: { bill },
    });
  } catch (err) {
    if (req.file?.path) await removeTempFile(req.file.path);
    return next(err);
  }
}

/**
 * PUT /api/bills/:id/pay
 * Marks bill Paid, cancels reminders for this bill, removes any previous pending/overdue
 * duplicates for the same bill, and only creates a next recurring cycle if explicitly requested.
 */
async function markBillPaid(req, res, next) {
  try {
    const bill = await Bill.findOne({ _id: req.params.id, userId: req.user._id });
    if (!bill) {
      throw new AppError('Bill not found.', 404, 'BILL_NOT_FOUND');
    }

    if (bill.paymentStatus === 'Paid') {
      throw new AppError('This bill is already marked as Paid.', 400, 'ALREADY_PAID');
    }

    const paymentDate = req.body.paymentDate ? new Date(req.body.paymentDate) : new Date();
    if (Number.isNaN(paymentDate.getTime())) {
      throw new AppError('Invalid payment date.', 400, 'VALIDATION_ERROR');
    }

    bill.paymentStatus = 'Paid';
    bill.paymentDate = paymentDate;

    // Remove any previous Pending / Overdue entries for this same bill so no stale pending row lingers
    const escapedBillName = bill.billName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const previousPendingOrClause = [
      {
        billName: { $regex: new RegExp(`^${escapedBillName}$`, 'i') },
        category: bill.category,
        dueDate: { $lte: bill.dueDate },
      },
    ];
    if (bill.parentBillId) {
      previousPendingOrClause.push({ _id: bill.parentBillId });
    }

    const stalePendingBills = await Bill.find({
      userId: req.user._id,
      _id: { $ne: bill._id },
      paymentStatus: { $in: ['Pending', 'Overdue'] },
      $or: previousPendingOrClause,
    });

    let removedPreviousPendingCount = 0;
    for (const stale of stalePendingBills) {
      await cancelRecordReminders(req.user._id, 'Bill', stale._id);
      if (stale.attachedFile?.publicId && stale.attachedFile.publicId !== bill.attachedFile?.publicId) {
        await deletePdfFromCloudinary(stale.attachedFile.publicId);
      }
      await Bill.deleteOne({ _id: stale._id, userId: req.user._id });
      removedPreviousPendingCount += 1;
    }

    // Only spawn the next recurring cycle when explicitly requested (`createNextCycle: true`),
    // so marking a bill Paid cleanly removes it from Pending without creating a surprise Pending duplicate.
    let nextBill = null;
    const shouldCreateNext = req.body.createNextCycle === true;

    if (bill.recurrence?.isRecurring && bill.recurrence.frequency !== 'None') {
      const nextDueDate = calculateNextRecurringDate(bill.dueDate, bill.recurrence.frequency);
      bill.recurrence.nextDueDate = nextDueDate;

      if (nextDueDate && shouldCreateNext) {
        const followingDueDate = calculateNextRecurringDate(nextDueDate, bill.recurrence.frequency);
        nextBill = await Bill.create({
          userId: req.user._id,
          billName: bill.billName,
          category: bill.category,
          amount: bill.amount,
          currency: bill.currency,
          dueDate: nextDueDate,
          paymentDate: null,
          recurrence: {
            isRecurring: true,
            frequency: bill.recurrence.frequency,
            nextDueDate: followingDueDate,
          },
          paymentStatus: nextDueDate < startOfTodayUtc() ? 'Overdue' : 'Pending',
          description: bill.description,
          parentBillId: bill._id,
          reminderConfig: bill.reminderConfig,
        });

        if (nextBill.reminderConfig?.enabled !== false) {
          await scheduleRecordReminders({
            user: req.user,
            relatedRecordType: 'Bill',
            relatedRecordId: nextBill._id,
            recordTitle: `${nextBill.billName} (${nextBill.currency} ${nextBill.amount})`,
            targetDate: nextBill.dueDate,
            intervals: nextBill.reminderConfig?.intervals,
            enabled: true,
          });
        }
      }
    }

    await bill.save();

    // Never remind users about paid bills
    const cancelledReminders = await cancelRecordReminders(req.user._id, 'Bill', bill._id);

    let msg = 'Bill marked as Paid and removed from pending bills.';
    if (nextBill) {
      msg = 'Bill marked as Paid, reminders cancelled, and next recurring bill scheduled.';
    } else if (removedPreviousPendingCount > 0) {
      msg = `Bill marked as Paid and ${removedPreviousPendingCount} previous pending entry removed.`;
    }

    return sendSuccess(res, {
      message: msg,
      data: {
        bill,
        nextBill,
        cancelledReminders,
        removedPreviousPendingCount,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/bills/:id/next-cycle
 * Explicitly schedules the next cycle for a Paid recurring bill whenever the user chooses.
 */
async function scheduleNextCycle(req, res, next) {
  try {
    const bill = await Bill.findOne({ _id: req.params.id, userId: req.user._id });
    if (!bill) {
      throw new AppError('Bill not found.', 404, 'BILL_NOT_FOUND');
    }
    if (!bill.recurrence?.isRecurring || bill.recurrence.frequency === 'None') {
      throw new AppError('Only recurring bills can schedule a next cycle.', 400, 'NOT_RECURRING');
    }

    const nextDueDate = bill.recurrence.nextDueDate || calculateNextRecurringDate(bill.dueDate, bill.recurrence.frequency);
    if (!nextDueDate) {
      throw new AppError('Could not compute next due date for this bill.', 400, 'VALIDATION_ERROR');
    }

    const existingNext = await Bill.findOne({
      userId: req.user._id,
      parentBillId: bill._id,
      paymentStatus: { $in: ['Pending', 'Overdue'] },
    });
    if (existingNext) {
      throw new AppError('A pending next cycle for this bill is already scheduled.', 409, 'NEXT_CYCLE_EXISTS');
    }

    const followingDueDate = calculateNextRecurringDate(nextDueDate, bill.recurrence.frequency);
    const nextBill = await Bill.create({
      userId: req.user._id,
      billName: bill.billName,
      category: bill.category,
      amount: bill.amount,
      currency: bill.currency,
      dueDate: nextDueDate,
      paymentDate: null,
      recurrence: {
        isRecurring: true,
        frequency: bill.recurrence.frequency,
        nextDueDate: followingDueDate,
      },
      paymentStatus: nextDueDate < startOfTodayUtc() ? 'Overdue' : 'Pending',
      description: bill.description,
      parentBillId: bill._id,
      reminderConfig: bill.reminderConfig,
    });

    if (nextBill.reminderConfig?.enabled !== false) {
      await scheduleRecordReminders({
        user: req.user,
        relatedRecordType: 'Bill',
        relatedRecordId: nextBill._id,
        recordTitle: `${nextBill.billName} (${nextBill.currency} ${nextBill.amount})`,
        targetDate: nextBill.dueDate,
        intervals: nextBill.reminderConfig?.intervals,
        enabled: true,
      });
    }

    return sendCreated(res, {
      message: `Next ${bill.recurrence.frequency.toLowerCase()} cycle scheduled successfully.`,
      data: { bill: nextBill },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * DELETE /api/bills/:id
 */
async function deleteBill(req, res, next) {
  try {
    const bill = await Bill.findOne({ _id: req.params.id, userId: req.user._id });
    if (!bill) {
      throw new AppError('Bill not found.', 404, 'BILL_NOT_FOUND');
    }

    await cancelRecordReminders(req.user._id, 'Bill', bill._id);
    if (bill.attachedFile?.publicId) {
      await deletePdfFromCloudinary(bill.attachedFile.publicId);
    }

    await Bill.deleteOne({ _id: bill._id, userId: req.user._id });

    return sendSuccess(res, {
      message: 'Bill and associated reminders deleted successfully.',
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  extractBillOcr,
  createBill,
  getBills,
  getBillById,
  updateBill,
  markBillPaid,
  scheduleNextCycle,
  deleteBill,
};
