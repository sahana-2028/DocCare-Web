const crypto = require('crypto');
const Reminder = require('../../../database/models/Reminder');
const User = require('../../../database/models/User');
const Document = require('../../../database/models/Document');
const Bill = require('../../../database/models/Bill');
const Warranty = require('../../../database/models/Warranty');
const ServiceRecord = require('../../../database/models/ServiceRecord');
const {
  REMINDER_INTERVAL_MAP,
  DEFAULT_REMINDER_INTERVALS,
  computeScheduledDateForInterval,
  toIsoDateKey,
} = require('../utils/dateUtils');
const { dispatchNotification } = require('./notificationService');

const RECORD_TO_NOTIFICATION_TYPE = {
  Document: 'document_expiry',
  Bill: 'bill_due',
  Warranty: 'warranty_expiry',
  ServiceRecord: 'service_due',
  Custom: 'system',
};

/**
 * Generates a deterministic unique idempotency key for automatic reminders
 * so duplicate reminders for the exact same record, target date, and interval are impossible.
 */
function buildIdempotencyKey({ userId, relatedRecordType, relatedRecordId, targetDate, reminderType, uniqueSalt = '' }) {
  if (relatedRecordType === 'Custom' || !relatedRecordId) {
    return `custom:${String(userId)}:${toIsoDateKey(targetDate || new Date())}:${uniqueSalt || crypto.randomUUID()}`;
  }
  const dateKey = toIsoDateKey(targetDate);
  return `${String(userId)}:${relatedRecordType}:${String(relatedRecordId)}:${dateKey}:${reminderType}`;
}

function buildReminderCopy(relatedRecordType, recordTitle, daysBefore, targetDate) {
  const dateLabel = toIsoDateKey(targetDate);
  const timingLabel =
    daysBefore === 0
      ? 'today'
      : daysBefore === 1
        ? 'in 1 day (tomorrow)'
        : `in ${daysBefore} days`;

  switch (relatedRecordType) {
    case 'Document':
      return {
        title: `Document Expiry: ${recordTitle}`,
        message: `Your document "${recordTitle}" expires ${timingLabel} (${dateLabel}). Please renew or update it in time.`,
      };
    case 'Bill':
      return {
        title: `Bill Due: ${recordTitle}`,
        message: `Your bill "${recordTitle}" is due ${timingLabel} (${dateLabel}). Mark it paid once completed to stop reminders.`,
      };
    case 'Warranty':
      return {
        title: `Warranty Expiring: ${recordTitle}`,
        message: `The warranty for "${recordTitle}" expires ${timingLabel} (${dateLabel}).`,
      };
    case 'ServiceRecord':
      return {
        title: `Upcoming Service: ${recordTitle}`,
        message: `Next scheduled service for "${recordTitle}" is due ${timingLabel} (${dateLabel}).`,
      };
    default:
      return {
        title: recordTitle,
        message: `Reminder scheduled for ${dateLabel}.`,
      };
  }
}

/**
 * Creates persistent MongoDB Reminder records for a Document, Bill, Warranty, or ServiceRecord.
 * Automatically enforces idempotency keys and cancels stale pending reminders if targetDate changed.
 */
async function scheduleRecordReminders({
  user,
  relatedRecordType,
  relatedRecordId,
  recordTitle,
  targetDate,
  intervals = DEFAULT_REMINDER_INTERVALS,
  enabled = true,
  initialStatus = 'pending',
}) {
  // Always cancel outdated pending/paused reminders for this record before re-scheduling
  await Reminder.updateMany(
    {
      userId: user._id,
      relatedRecordType,
      relatedRecordId,
      deliveryStatus: { $in: ['pending', 'paused'] },
    },
    { $set: { deliveryStatus: 'cancelled' } }
  );

  if (!enabled || !targetDate) {
    return [];
  }

  const parsedTarget = new Date(targetDate);
  if (Number.isNaN(parsedTarget.getTime())) {
    return [];
  }

  const timezone = user.timezone || 'Asia/Kolkata';
  const validIntervals = (Array.isArray(intervals) && intervals.length > 0 ? intervals : DEFAULT_REMINDER_INTERVALS)
    .map(Number)
    .filter((d) => Object.prototype.hasOwnProperty.call(REMINDER_INTERVAL_MAP, d));

  const now = new Date();
  const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const createdOrExisting = [];

  for (const daysBefore of validIntervals) {
    const reminderType = REMINDER_INTERVAL_MAP[daysBefore];
    const scheduledDate = computeScheduledDateForInterval(parsedTarget, daysBefore, timezone);
    if (!scheduledDate) continue;

    // Skip reminder dates strictly in the past (before today) unless it is the due date itself and still today/future
    const scheduledDayUtc = new Date(
      Date.UTC(scheduledDate.getUTCFullYear(), scheduledDate.getUTCMonth(), scheduledDate.getUTCDate())
    );
    if (scheduledDayUtc < startOfToday) {
      continue;
    }

    const idempotencyKey = buildIdempotencyKey({
      userId: user._id,
      relatedRecordType,
      relatedRecordId,
      targetDate: parsedTarget,
      reminderType,
    });

    const copy = buildReminderCopy(relatedRecordType, recordTitle, daysBefore, parsedTarget);

    try {
      const reminder = await Reminder.findOneAndUpdate(
        { idempotencyKey },
        {
          $setOnInsert: {
            userId: user._id,
            relatedRecordType,
            relatedRecordId,
            targetDate: parsedTarget,
            reminderType,
            idempotencyKey,
            notificationChannel: 'all',
          },
          $set: {
            title: copy.title,
            message: copy.message,
            scheduledDate,
            timezone,
            // Only reactivate if previously cancelled (never re-send an already sent reminder!)
            ...(initialStatus ? {} : {}),
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      // If it already existed in 'cancelled' or 'paused' state (e.g. re-enabled for same date), restore to initialStatus
      if (reminder.deliveryStatus === 'cancelled' || (initialStatus === 'paused' && reminder.deliveryStatus === 'pending')) {
        reminder.deliveryStatus = initialStatus;
        await reminder.save();
      }

      createdOrExisting.push(reminder);
    } catch (err) {
      // Duplicate key race condition is safely ignored thanks to idempotencyKey unique index
      if (err.code !== 11000) {
        throw err;
      }
    }
  }

  // If any newly scheduled reminder is already due right now (e.g., expires today or tomorrow),
  // dispatch it immediately in the background so users receive alerts within seconds instead of waiting.
  const hasImmediatelyDue =
    initialStatus === 'pending' &&
    createdOrExisting.some(
      (r) => r.deliveryStatus === 'pending' && new Date(r.scheduledDate) <= new Date()
    );
  if (hasImmediatelyDue && process.env.NODE_ENV !== 'test') {
    setImmediate(() => {
      processDueReminders({ userId: user._id }).catch((err) => {
        console.error('[DocCare Immediate Reminder Error]:', err.message);
      });
    });
  }

  return createdOrExisting;
}

/**
 * Pause reminders for a record (e.g. Document marked "Under Updation").
 */
async function pauseRecordReminders(userId, relatedRecordType, relatedRecordId) {
  const res = await Reminder.updateMany(
    {
      userId,
      relatedRecordType,
      relatedRecordId,
      deliveryStatus: 'pending',
    },
    { $set: { deliveryStatus: 'paused' } }
  );
  return res.modifiedCount || 0;
}

/**
 * Resume paused reminders for a record.
 */
async function resumeRecordReminders(userId, relatedRecordType, relatedRecordId) {
  const res = await Reminder.updateMany(
    {
      userId,
      relatedRecordType,
      relatedRecordId,
      deliveryStatus: 'paused',
    },
    { $set: { deliveryStatus: 'pending' } }
  );
  return res.modifiedCount || 0;
}

/**
 * Cancel all pending/paused reminders (e.g. record deleted or Bill marked Paid).
 */
async function cancelRecordReminders(userId, relatedRecordType, relatedRecordId) {
  const res = await Reminder.updateMany(
    {
      userId,
      relatedRecordType,
      relatedRecordId,
      deliveryStatus: { $in: ['pending', 'paused'] },
    },
    { $set: { deliveryStatus: 'cancelled' } }
  );
  return res.modifiedCount || 0;
}

/**
 * Checks whether the underlying record is still eligible for reminder delivery.
 * Prevents reminding users about Paid bills, Under Updation/Archived documents, or deleted records.
 */
async function checkRecordEligibility(reminder) {
  if (reminder.relatedRecordType === 'Custom' || !reminder.relatedRecordId) {
    return { eligible: true };
  }

  if (reminder.relatedRecordType === 'Document') {
    const doc = await Document.findOne({ _id: reminder.relatedRecordId, userId: reminder.userId });
    if (!doc) return { eligible: false, action: 'cancel', reason: 'Document deleted' };
    if (doc.status === 'Under Updation') return { eligible: false, action: 'pause', reason: 'Document Under Updation' };
    if (doc.status === 'Archived') return { eligible: false, action: 'cancel', reason: 'Document Archived' };
    return { eligible: true };
  }

  if (reminder.relatedRecordType === 'Bill') {
    const bill = await Bill.findOne({ _id: reminder.relatedRecordId, userId: reminder.userId });
    if (!bill) return { eligible: false, action: 'cancel', reason: 'Bill deleted' };
    if (bill.paymentStatus === 'Paid') return { eligible: false, action: 'cancel', reason: 'Bill already paid' };
    return { eligible: true };
  }

  if (reminder.relatedRecordType === 'Warranty') {
    const warranty = await Warranty.findOne({ _id: reminder.relatedRecordId, userId: reminder.userId });
    if (!warranty) return { eligible: false, action: 'cancel', reason: 'Warranty deleted' };
    return { eligible: true };
  }

  if (reminder.relatedRecordType === 'ServiceRecord') {
    const record = await ServiceRecord.findOne({ _id: reminder.relatedRecordId, userId: reminder.userId });
    if (!record) return { eligible: false, action: 'cancel', reason: 'Service record deleted' };
    return { eligible: true };
  }

  return { eligible: true };
}

/**
 * Processes all due reminders stored in MongoDB (works even when website is closed / user logged out).
 * Safe to invoke from node-cron OR from Cloud Scheduler HTTP endpoint.
 */
async function processDueReminders({ userId = null, now = new Date() } = {}) {
  const query = {
    scheduledDate: { $lte: now },
    $or: [
      { deliveryStatus: 'pending' },
      { deliveryStatus: 'failed', $expr: { $lt: ['$retryCount', '$maxRetries'] } },
    ],
  };

  if (userId) {
    query.userId = userId;
  }

  const dueReminders = await Reminder.find(query).sort({ scheduledDate: 1 }).limit(200);

  const summary = {
    checked: dueReminders.length,
    sent: 0,
    failed: 0,
    cancelled: 0,
    paused: 0,
  };

  for (const reminder of dueReminders) {
    try {
      const user = await User.findById(reminder.userId);
      if (!user || user.status === 'suspended') {
        reminder.deliveryStatus = 'cancelled';
        reminder.failureReason = 'User account unavailable';
        await reminder.save();
        summary.cancelled += 1;
        continue;
      }

      const eligibility = await checkRecordEligibility(reminder);
      if (!eligibility.eligible) {
        reminder.deliveryStatus = eligibility.action === 'pause' ? 'paused' : 'cancelled';
        reminder.failureReason = eligibility.reason;
        await reminder.save();
        if (eligibility.action === 'pause') summary.paused += 1;
        else summary.cancelled += 1;
        continue;
      }

      const dispatchResult = await dispatchNotification({
        user,
        title: reminder.title,
        message: reminder.message,
        notificationType: RECORD_TO_NOTIFICATION_TYPE[reminder.relatedRecordType] || 'system',
        relatedRecordType: reminder.relatedRecordType,
        relatedRecordId: reminder.relatedRecordId,
        reminderId: reminder._id,
        channel: reminder.notificationChannel || 'all',
      });

      reminder.lastAttemptAt = new Date();
      reminder.channelsDelivered = dispatchResult.channelsDelivered;
      reminder.channelDetails = {
        inApp: dispatchResult.deliveryStatus.inApp.status,
        email: dispatchResult.deliveryStatus.email.status,
        sms: dispatchResult.deliveryStatus.sms.status,
      };

      if (dispatchResult.anyDelivered) {
        reminder.deliveryStatus = 'sent';
        reminder.sentDate = new Date();
        reminder.failureReason = null;
        summary.sent += 1;
      } else {
        reminder.retryCount = (reminder.retryCount || 0) + 1;
        reminder.deliveryStatus = 'failed';
        reminder.failureReason =
          dispatchResult.deliveryStatus.email.error ||
          dispatchResult.deliveryStatus.sms.error ||
          'No enabled notification channel could deliver this reminder.';
        summary.failed += 1;
      }

      await reminder.save();
    } catch (err) {
      reminder.retryCount = (reminder.retryCount || 0) + 1;
      reminder.lastAttemptAt = new Date();
      reminder.deliveryStatus = 'failed';
      reminder.failureReason = err.message;
      await reminder.save();
      summary.failed += 1;
    }
  }

  return summary;
}

module.exports = {
  buildIdempotencyKey,
  scheduleRecordReminders,
  pauseRecordReminders,
  resumeRecordReminders,
  cancelRecordReminders,
  processDueReminders,
};
