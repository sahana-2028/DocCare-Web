const Reminder = require('../../../database/models/Reminder');
const AppError = require('../utils/AppError');
const { sendSuccess, sendCreated } = require('../utils/apiResponse');
const { assertValid } = require('../middleware/validateMiddleware');
const { validateReminderInput } = require('../validators/reminderValidator');
const { buildIdempotencyKey, processDueReminders } = require('../services/reminderService');
const { runScheduledMaintenance } = require('../services/schedulerService');

/**
 * POST /api/reminders
 */
async function createReminder(req, res, next) {
  try {
    const data = assertValid(validateReminderInput(req.body, { isUpdate: false }));

    const idempotencyKey =
      req.body.idempotencyKey ||
      buildIdempotencyKey({
        userId: req.user._id,
        relatedRecordType: data.relatedRecordType || 'Custom',
        relatedRecordId: data.relatedRecordId || null,
        targetDate: data.scheduledDate,
        reminderType: data.reminderType || 'custom',
      });

    const reminder = await Reminder.create({
      userId: req.user._id,
      relatedRecordType: data.relatedRecordType || 'Custom',
      relatedRecordId: data.relatedRecordId || null,
      title: data.title,
      message: data.message,
      targetDate: data.scheduledDate,
      scheduledDate: data.scheduledDate,
      reminderType: data.reminderType || 'custom',
      idempotencyKey,
      timezone: req.user.timezone || 'Asia/Kolkata',
      notificationChannel: data.notificationChannel || 'all',
      deliveryStatus: 'pending',
    });

    // If custom reminder is already due right now, dispatch immediately in background
    if (new Date(reminder.scheduledDate) <= new Date() && process.env.NODE_ENV !== 'test') {
      setImmediate(() => {
        processDueReminders({ userId: req.user._id }).catch((err) => {
          console.error('[DocCare Immediate Custom Reminder Error]:', err.message);
        });
      });
    }

    return sendCreated(res, {
      message: 'Reminder scheduled successfully.',
      data: { reminder },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/reminders
 */
async function getReminders(req, res, next) {
  try {
    const {
      deliveryStatus = '',
      relatedRecordType = '',
      search = '',
      sortOrder = 'asc',
      page = 1,
      limit = 100,
    } = req.query;

    const filter = { userId: req.user._id };
    if (deliveryStatus && Reminder.DELIVERY_STATUSES.includes(deliveryStatus)) {
      filter.deliveryStatus = deliveryStatus;
    }
    if (relatedRecordType) {
      filter.relatedRecordType = relatedRecordType;
    }
    if (search && search.trim()) {
      const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ title: regex }, { message: regex }];
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit, 10) || 100));
    const skip = (pageNum - 1) * limitNum;

    const [reminders, total, counts] = await Promise.all([
      Reminder.find(filter)
        .sort({ scheduledDate: sortOrder === 'desc' ? -1 : 1 })
        .skip(skip)
        .limit(limitNum),
      Reminder.countDocuments(filter),
      Reminder.aggregate([
        { $match: { userId: req.user._id } },
        { $group: { _id: '$deliveryStatus', count: { $sum: 1 } } },
      ]),
    ]);

    const summary = { pending: 0, sent: 0, paused: 0, failed: 0, cancelled: 0 };
    for (const c of counts) {
      if (Object.prototype.hasOwnProperty.call(summary, c._id)) {
        summary[c._id] = c.count;
      }
    }

    return sendSuccess(res, {
      message: 'Reminders fetched successfully.',
      data: { reminders, summary },
      meta: { total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/reminders/:id
 */
async function updateReminder(req, res, next) {
  try {
    const reminder = await Reminder.findOne({ _id: req.params.id, userId: req.user._id });
    if (!reminder) {
      throw new AppError('Reminder not found.', 404, 'REMINDER_NOT_FOUND');
    }

    const data = assertValid(validateReminderInput(req.body, { isUpdate: true }));

    if (data.title !== undefined) reminder.title = data.title;
    if (data.message !== undefined) reminder.message = data.message;
    if (data.scheduledDate !== undefined) reminder.scheduledDate = data.scheduledDate;
    if (data.notificationChannel !== undefined) reminder.notificationChannel = data.notificationChannel;
    if (data.deliveryStatus !== undefined) {
      reminder.deliveryStatus = data.deliveryStatus;
      if (data.deliveryStatus === 'pending') {
        reminder.retryCount = 0;
        reminder.failureReason = null;
      }
    }

    await reminder.save();

    return sendSuccess(res, {
      message: 'Reminder updated successfully.',
      data: { reminder },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * DELETE /api/reminders/:id
 */
async function deleteReminder(req, res, next) {
  try {
    const reminder = await Reminder.findOneAndDelete({ _id: req.params.id, userId: req.user._id });
    if (!reminder) {
      throw new AppError('Reminder not found.', 404, 'REMINDER_NOT_FOUND');
    }

    return sendSuccess(res, {
      message: 'Reminder deleted successfully.',
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/reminders/process-due
 * Processes due reminders (called by Google Cloud Scheduler with x-cron-secret OR by logged-in user for their own reminders).
 */
async function processDueRemindersEndpoint(req, res, next) {
  try {
    const userId = req.isCronTrigger ? null : req.user._id;
    const result = await runScheduledMaintenance({ userId });

    return sendSuccess(res, {
      message: 'Due reminder processing completed.',
      data: result,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  createReminder,
  getReminders,
  updateReminder,
  deleteReminder,
  processDueRemindersEndpoint,
};
