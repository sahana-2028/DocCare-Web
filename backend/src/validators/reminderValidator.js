const mongoose = require('mongoose');
const Reminder = require('../../../database/models/Reminder');

function validateReminderInput(body = {}, { isUpdate = false } = {}) {
  const errors = [];
  const sanitized = {};

  if (!isUpdate || body.title !== undefined) {
    const title = String(body.title || '').trim();
    if (!title) {
      errors.push({ field: 'title', message: 'Reminder title is required.' });
    } else if (title.length > 200) {
      errors.push({ field: 'title', message: 'Title cannot exceed 200 characters.' });
    } else {
      sanitized.title = title;
    }
  }

  if (!isUpdate || body.message !== undefined) {
    const message = String(body.message || '').trim();
    if (!message) {
      errors.push({ field: 'message', message: 'Reminder message is required.' });
    } else if (message.length > 1000) {
      errors.push({ field: 'message', message: 'Message cannot exceed 1000 characters.' });
    } else {
      sanitized.message = message;
    }
  }

  if (!isUpdate || body.scheduledDate !== undefined) {
    const scheduledDate = new Date(body.scheduledDate);
    if (!body.scheduledDate || Number.isNaN(scheduledDate.getTime())) {
      errors.push({ field: 'scheduledDate', message: 'A valid scheduled date is required.' });
    } else {
      sanitized.scheduledDate = scheduledDate;
    }
  }

  if (body.relatedRecordType !== undefined && body.relatedRecordType !== '') {
    const allowed = ['Document', 'Bill', 'Warranty', 'ServiceRecord', 'Custom'];
    if (!allowed.includes(body.relatedRecordType)) {
      errors.push({ field: 'relatedRecordType', message: `Record type must be one of: ${allowed.join(', ')}.` });
    } else {
      sanitized.relatedRecordType = body.relatedRecordType;
    }
  } else if (!isUpdate) {
    sanitized.relatedRecordType = 'Custom';
  }

  if (body.relatedRecordId !== undefined && body.relatedRecordId !== '') {
    if (!mongoose.Types.ObjectId.isValid(body.relatedRecordId)) {
      errors.push({ field: 'relatedRecordId', message: 'Invalid relatedRecordId.' });
    } else {
      sanitized.relatedRecordId = body.relatedRecordId;
    }
  }

  if (body.reminderType !== undefined && body.reminderType !== '') {
    if (!Reminder.REMINDER_TYPES.includes(body.reminderType)) {
      errors.push({ field: 'reminderType', message: 'Invalid reminderType.' });
    } else {
      sanitized.reminderType = body.reminderType;
    }
  } else if (!isUpdate) {
    sanitized.reminderType = 'custom';
  }

  if (body.notificationChannel !== undefined && body.notificationChannel !== '') {
    const channels = ['email', 'sms', 'inApp', 'all'];
    if (!channels.includes(body.notificationChannel)) {
      errors.push({ field: 'notificationChannel', message: `Channel must be one of: ${channels.join(', ')}.` });
    } else {
      sanitized.notificationChannel = body.notificationChannel;
    }
  }

  if (body.deliveryStatus !== undefined && body.deliveryStatus !== '') {
    if (!Reminder.DELIVERY_STATUSES.includes(body.deliveryStatus)) {
      errors.push({ field: 'deliveryStatus', message: 'Invalid delivery status.' });
    } else {
      sanitized.deliveryStatus = body.deliveryStatus;
    }
  }

  return { valid: errors.length === 0, errors, sanitized };
}

module.exports = {
  validateReminderInput,
};
