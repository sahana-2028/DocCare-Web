const Bill = require('../../../database/models/Bill');
const { parseReminderConfig } = require('./documentValidator');

function validateBillInput(body = {}, { isUpdate = false } = {}) {
  const errors = [];
  const sanitized = {};

  if (!isUpdate || body.billName !== undefined) {
    const billName = String(body.billName || '').trim();
    if (!billName) {
      errors.push({ field: 'billName', message: 'Bill name is required.' });
    } else if (billName.length > 150) {
      errors.push({ field: 'billName', message: 'Bill name cannot exceed 150 characters.' });
    } else {
      sanitized.billName = billName;
    }
  }

  if (!isUpdate || body.category !== undefined) {
    const category = String(body.category || 'Others').trim();
    if (!Bill.CATEGORIES.includes(category)) {
      errors.push({
        field: 'category',
        message: `Category must be one of: ${Bill.CATEGORIES.join(', ')}.`,
      });
    } else {
      sanitized.category = category;
    }
  }

  if (!isUpdate || body.amount !== undefined) {
    const amount = Number(body.amount);
    if (body.amount === undefined || body.amount === '' || Number.isNaN(amount)) {
      errors.push({ field: 'amount', message: 'Amount must be a valid number.' });
    } else if (amount < 0) {
      errors.push({ field: 'amount', message: 'Amount cannot be negative.' });
    } else {
      sanitized.amount = amount;
    }
  }

  if (body.currency !== undefined) {
    sanitized.currency = String(body.currency || 'INR').trim().toUpperCase().slice(0, 6);
  }

  if (!isUpdate || body.dueDate !== undefined) {
    const dueDate = new Date(body.dueDate);
    if (!body.dueDate || Number.isNaN(dueDate.getTime())) {
      errors.push({ field: 'dueDate', message: 'A valid due date is required.' });
    } else {
      sanitized.dueDate = dueDate;
    }
  }

  if (body.paymentDate !== undefined && body.paymentDate !== '') {
    const paymentDate = new Date(body.paymentDate);
    if (Number.isNaN(paymentDate.getTime())) {
      errors.push({ field: 'paymentDate', message: 'Payment date must be a valid date.' });
    } else {
      sanitized.paymentDate = paymentDate;
    }
  } else if (body.paymentDate === '') {
    sanitized.paymentDate = null;
  }

  // Recurrence handling (supports both flat FormData fields and nested recurrence object)
  const hasRecurrenceInput =
    !isUpdate ||
    body.isRecurring !== undefined ||
    body.frequency !== undefined ||
    body.recurrence !== undefined;

  if (hasRecurrenceInput) {
    const rawIsRecurring =
      body.recurrence?.isRecurring !== undefined ? body.recurrence.isRecurring : body.isRecurring;
    const isRecurring = rawIsRecurring === true || String(rawIsRecurring) === 'true';

    let frequency =
      body.recurrence?.frequency || body.frequency || (isRecurring ? 'Monthly' : 'None');
    frequency = String(frequency).trim();

    if (!isRecurring) {
      frequency = 'None';
    } else if (!Bill.FREQUENCIES.includes(frequency) || frequency === 'None') {
      errors.push({
        field: 'frequency',
        message: 'Recurring bills must specify a frequency: Weekly, Monthly, Quarterly, or Yearly.',
      });
    }

    sanitized.recurrence = {
      isRecurring,
      frequency,
    };
  }

  if (body.paymentStatus !== undefined && body.paymentStatus !== '') {
    const paymentStatus = String(body.paymentStatus).trim();
    if (!Bill.STATUSES.includes(paymentStatus)) {
      errors.push({
        field: 'paymentStatus',
        message: `Payment status must be one of: ${Bill.STATUSES.join(', ')}.`,
      });
    } else {
      sanitized.paymentStatus = paymentStatus;
    }
  }

  if (body.description !== undefined) {
    sanitized.description = String(body.description || '').trim().slice(0, 1000);
  }

  if (!isUpdate || body.reminderEnabled !== undefined || body.reminderConfig !== undefined) {
    sanitized.reminderConfig = parseReminderConfig(body);
  }

  return { valid: errors.length === 0, errors, sanitized };
}

module.exports = {
  validateBillInput,
};
